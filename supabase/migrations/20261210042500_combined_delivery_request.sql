-- Combined DO: one request number, invoice ownership on each line.

alter table public.delivery_requests
  add column combined_invoice_numbers text[],
  add column combined_client_token uuid,
  add column combined_payload_hash text;

create unique index delivery_requests_combined_client_token_idx
  on public.delivery_requests(requested_by,combined_client_token)
  where combined_client_token is not null;

alter table public.delivery_request_items
  add column source_invoice_part_id uuid references public.sales_sr_invoice_parts(id) on delete restrict,
  add column source_document_no text;

alter table public.delivery_request_items
  drop constraint delivery_request_items_delivery_request_id_sales_order_item_key,
  add constraint delivery_request_item_source_unique
  unique nulls not distinct (delivery_request_id, sales_order_item_id, source_invoice_part_id);

create index delivery_request_item_invoice_part_idx
  on public.delivery_request_items(source_invoice_part_id, sales_order_item_id)
  where source_invoice_part_id is not null;

create function public.submit_combined_delivery_request(
  p_requested_delivery_date date,
  p_delivery_address text,
  p_request_note text,
  p_items jsonb,
  p_client_token uuid
) returns uuid language plpgsql security definer
set search_path to 'public', 'auth', 'pg_temp'
as $$
declare
  v_user uuid:=auth.uid();
  v_role text:=coalesce(public.current_app_role(),'');
  v_order public.sales_orders%rowtype;
  v_item public.sales_order_items%rowtype;
  v_part public.sales_sr_invoice_parts%rowtype;
  v_entry record;
  v_customer uuid;
  v_currency text;
  v_issuer text;
  v_invoice text;
  v_invoices text[]:=array[]::text[];
  v_sold_cap numeric;
  v_available numeric;
  v_requested numeric;
  v_already_out numeric;
  v_cancelled numeric;
  v_part_available numeric;
  v_request_id uuid;
  v_anchor uuid;
  v_len integer;
  v_hash text;
  v_previous public.delivery_requests%rowtype;
begin
  if v_user is null or v_role not in ('sales','manager','admin','super_admin') then
    raise exception 'Sales, Manager or Admin access required';
  end if;
  if p_requested_delivery_date is null or nullif(btrim(p_delivery_address),'') is null then
    raise exception 'A shared delivery date and address are required';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Select invoice items to request';
  end if;
  v_len:=jsonb_array_length(p_items);
  if v_len not between 2 and 200 then raise exception 'Select 2 to 200 invoice lines'; end if;

  if p_client_token is null then raise exception 'Open a fresh combined DO form'; end if;
  v_hash:=md5(jsonb_build_array(p_requested_delivery_date,btrim(p_delivery_address),nullif(btrim(p_request_note),''),p_items)::text);
  perform pg_advisory_xact_lock(hashtextextended('combined-do:'||v_user::text||':'||p_client_token::text,0));
  select * into v_previous from public.delivery_requests d where d.requested_by=v_user and d.combined_client_token=p_client_token;
  if found then
    if v_previous.combined_payload_hash is distinct from v_hash or v_previous.status='cancelled' then
      raise exception 'This request was already used; open a fresh combined DO form';
    end if;
    return v_previous.id;
  end if;

  -- Use the normal order → invoice part → sales item lock order.
  perform 1 from public.sales_orders o where o.id in (
    select i.sales_order_id from public.sales_order_items i
    join jsonb_to_recordset(p_items) e(sales_order_item_id uuid) on e.sales_order_item_id=i.id
  ) order by o.id for update;
  perform 1 from public.sales_sr_invoice_parts h where h.id in (
    select e.invoice_part_id from jsonb_to_recordset(p_items) e(invoice_part_id uuid)
  ) order by h.id for share;
  perform 1 from public.sales_order_items i where i.id in (
    select e.sales_order_item_id from jsonb_to_recordset(p_items) e(sales_order_item_id uuid)
  ) order by i.id for update;

  if exists (
    select 1 from jsonb_to_recordset(p_items) e(sales_order_item_id uuid, invoice_part_id uuid)
    group by e.sales_order_item_id,e.invoice_part_id having count(*)>1
  ) then raise exception 'Select each item only once per invoice'; end if;

  for v_entry in
    select * from jsonb_to_recordset(p_items)
       e(sales_order_item_id uuid, invoice_part_id uuid, qty numeric)
    order by e.sales_order_item_id,e.invoice_part_id nulls first
  loop
    if v_entry.qty is null or v_entry.qty<=0 or v_entry.qty::text in ('NaN','Infinity','-Infinity') then
      raise exception 'Each delivery line needs a valid positive quantity';
    end if;
    select * into v_item from public.sales_order_items where id=v_entry.sales_order_item_id;
    if not found or v_item.product_id is null
       or coalesce(v_item.line_kind,'product')<>'product'
       or coalesce(v_item.fulfillment_status,'')='cancelled' then
      raise exception 'Only valid, non-cancelled product lines can be requested';
    end if;
    select * into v_order from public.sales_orders where id=v_item.sales_order_id;
    if not found or v_order.customer_id is null or coalesce(v_order.status,'')='cancelled' then
      raise exception 'A combined DO requires active invoices linked to the same customer';
    end if;
    if v_role='sales' and v_order.sales_rep_id is distinct from v_user and v_order.created_by is distinct from v_user then
      raise exception 'One or more invoice lines are not available to your account';
    end if;

    v_sold_cap:=v_item.qty;
    if v_entry.invoice_part_id is not null then
      select * into v_part from public.sales_sr_invoice_parts where id=v_entry.invoice_part_id and status='issued';
      if not found or not exists(
        select 1 from public.sales_sr_invoice_sources s
        where s.invoice_part_id=v_entry.invoice_part_id and s.sales_order_id=v_order.id
      ) or public.issued_sr_invoice_legacy_do_conflict(v_entry.invoice_part_id) is not null then
        raise exception 'Select an issued invoice that has no conflicting historical delivery';
      end if;

      v_invoice:=upper(btrim(v_part.invoice_no));
      select coalesce(sum(l.qty),0) into v_part_available
      from public.sales_sr_invoice_part_lines l
      where l.invoice_part_id=v_entry.invoice_part_id and l.sales_order_item_id=v_item.id;
      select v_part_available-coalesce(sum(dri.requested_qty),0) into v_part_available
      from public.delivery_request_items dri join public.delivery_requests dr on dr.id=dri.delivery_request_id
      where coalesce(dri.source_invoice_part_id,dr.source_invoice_part_id)=v_entry.invoice_part_id
        and dri.sales_order_item_id=v_item.id and dr.status<>'cancelled';
      if v_entry.qty>v_part_available then raise exception 'Quantity exceeds the issued invoice allowance'; end if;
    elsif coalesce(v_order.sales_flow_type,'')='pre_order'
       or coalesce(v_order.order_type,'')='pre_order' or upper(coalesce(v_order.sr_no,'')) like 'SR%' then
      if coalesce(v_order.invoice_request_status,'')<>'issued'
        or v_order.invoice_issued_at is null
        or v_order.invoice_issued_at>=timestamptz '2026-12-10 00:00:00+07'
        or nullif(btrim(v_order.sales_invoice_no),'') is null
        or exists(select 1 from public.sales_sr_invoice_sources s where s.sales_order_id=v_order.id)
        or exists(select 1 from public.sales_sr_invoice_parts h where h.sales_order_id=v_order.id or upper(btrim(h.invoice_no))=upper(btrim(v_order.sales_invoice_no)))
        or exists(select 1 from public.sales_orders o where o.id<>v_order.id and upper(btrim(v_order.sales_invoice_no)) in
           (upper(btrim(o.order_no)),upper(btrim(o.invoice_no)),upper(btrim(o.sales_invoice_no)))) then
        raise exception 'Use the issued TK/RK invoice, not the SR';
      end if;
      v_invoice:=upper(btrim(v_order.sales_invoice_no));
      select least(v_sold_cap,coalesce(sum(fl.qty_allocated),0)) into v_sold_cap
      from public.fulfillment_links fl join public.supplier_po_items pi on pi.id=fl.supplier_po_item_id
      join public.supplier_pos po on po.id=pi.supplier_po_id
      where fl.sales_order_item_id=v_item.id and pi.product_id=v_item.product_id
        and lower(pi.procurement_status)='arrived' and lower(po.status) in ('arrived','closed')
        and po.actual_arrival is not null;
    else
      v_invoice:=upper(btrim(coalesce(nullif(v_order.sales_invoice_no,''),nullif(v_order.invoice_no,''),v_order.order_no)));
      if not exists(select 1 from public.sales_orders own where own.id=v_order.id and own.sales_flow_type='stock_sale') then
        raise exception 'One or more lines are not from an official invoice';
      end if;
    end if;

    if v_invoice is null or v_invoice !~ '^(TK|RK)[-_]?[0-9]+([-_/][0-9]+)*$' then
      raise exception 'Only issued TK/RK invoices can share a DO';
    end if;
    if v_customer is null then
      v_customer:=v_order.customer_id;
      v_currency:=v_order.currency;
      v_issuer:=left(v_invoice,2);
      v_anchor:=v_order.id;
    end if;
    if v_order.customer_id is distinct from v_customer
      or v_order.currency is distinct from v_currency
      or left(v_invoice,2) is distinct from v_issuer then
      raise exception 'Use the same customer, currency and issuing company for a combined DO';
    end if;
    if not (v_invoice=any(v_invoices)) then v_invoices:=array_append(v_invoices,v_invoice); end if;

    select coalesce(sum(dri.requested_qty),0) into v_requested
    from public.delivery_request_items dri join public.delivery_requests dr on dr.id=dri.delivery_request_id
    where dri.sales_order_item_id=v_item.id and dr.status<>'cancelled';

    select coalesce(sum(sm.qty),0) into v_already_out
    from public.stock_movements sm
    where sm.reference_item_id=v_item.id and sm.reference_type='sales_order_item'
      and sm.movement_type='sale_delivery' and sm.affects_balance and sm.delivery_request_item_id is null;
    select coalesce(sum(sq.qty),0) into v_cancelled
    from public.sales_item_status_quantities sq where sq.sales_order_item_id=v_item.id and lower(sq.status)='cancelled';
    v_available:=greatest(v_sold_cap-v_requested-v_already_out-v_cancelled-coalesce(public.historical_customer_delivery_qty(v_item.id),0),0);
    if v_entry.qty>v_available then raise exception 'Quantity exceeds what is still requestable on invoice %',v_invoice; end if;

    if v_request_id is null then
      insert into public.delivery_requests(sales_order_id,requested_delivery_date,delivery_address,request_note,requested_by,combined_client_token,combined_payload_hash)
      values(v_anchor,p_requested_delivery_date,btrim(p_delivery_address),nullif(btrim(p_request_note),''),v_user,p_client_token,v_hash)
      returning id into v_request_id;
    end if;
    insert into public.delivery_request_items(delivery_request_id,sales_order_item_id,requested_qty,source_invoice_part_id,source_document_no)
    values(v_request_id,v_item.id,v_entry.qty,v_entry.invoice_part_id,v_invoice);
  end loop;

  if cardinality(v_invoices)<2 then raise exception 'Select at least two different invoices'; end if;
  update public.delivery_requests set combined_invoice_numbers=v_invoices where id=v_request_id;
  return v_request_id;
end;
$$;

revoke execute on function public.submit_combined_delivery_request(date,text,text,jsonb,uuid) from public,anon,authenticated;

-- Anchor references exist for compatibility with old reads, not ownership:
-- never let deleting one invoice cascade-delete another invoice's delivery.
create function public.guard_combined_do_source_delete()
returns trigger language plpgsql security definer
set search_path to 'public', 'pg_temp'
as $guard$
begin
  if tg_table_name='sales_orders' then
    if exists(select 1 from public.sales_order_items i
      join public.delivery_request_items di on di.sales_order_item_id=i.id
      join public.delivery_requests d on d.id=di.delivery_request_id
      where i.sales_order_id=old.id and d.combined_invoice_numbers is not null) then
      raise exception 'This invoice is part of a combined DO; resolve that delivery before deleting the invoice';
    end if;
  elsif exists(select 1 from public.delivery_request_items di
      join public.delivery_requests d on d.id=di.delivery_request_id
      where di.sales_order_item_id=old.id and d.combined_invoice_numbers is not null) then
    raise exception 'This line is part of a combined DO; resolve that delivery before deleting the line';
  end if;
  return old;
end;
$guard$;

create trigger guard_combined_do_order_delete before delete on public.sales_orders
for each row execute function public.guard_combined_do_source_delete();
create trigger guard_combined_do_item_delete before delete on public.sales_order_items
for each row execute function public.guard_combined_do_source_delete();
revoke execute on function public.guard_combined_do_source_delete() from public,anon,authenticated;

-- The UI migration grants authenticated EXECUTE only after integration tests pass.

CREATE OR REPLACE FUNCTION public.get_inventory_do_requests(p_search text DEFAULT NULL::text)
 RETURNS TABLE(delivery_request_id uuid, sales_order_id uuid, document_no text, customer_name text, sales_rep_name text, requested_delivery_date date, delivery_address text, request_note text, request_status text, do_no text, requested_at timestamp with time zone, total_requested_qty numeric, total_delivered_qty numeric, items jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
  with delivered as (
    select delivery_request_item_id,sum(qty)::numeric qty
    from public.stock_movements
    where affects_balance=true
      and movement_type='sale_delivery'
      and delivery_request_item_id is not null
    group by delivery_request_item_id
  ),
  item_roll as (
    select
      dr.id request_id,
      sum(dri.requested_qty)::numeric requested_qty,
      sum(coalesce(d.qty,0))::numeric delivered_qty,
      jsonb_agg(
        jsonb_build_object(
          'delivery_request_item_id',dri.id,
          'sales_order_item_id',i.id,
          'source_document_no',dri.source_document_no,
          'product_id',i.product_id,
          'product_code',coalesce(pc.code,i.product_code_snapshot),
          'item_name',coalesce(pc.item_name,i.item_name_snapshot),
          'image_url',coalesce(pc.image_url,i.image_url_snapshot),
          'requested_qty',dri.requested_qty,
          'delivered_qty',coalesce(d.qty,0),
          'remaining_qty',greatest(dri.requested_qty-coalesce(d.qty,0),0),
          'fulfillment_status',i.fulfillment_status,
          'inventory_tracking_enabled',i.inventory_tracking_enabled,
          'source_type',i.source_type
        )
        order by i.line_position nulls last,i.created_at
      ) items
    from public.delivery_requests dr
    join public.delivery_request_items dri on dri.delivery_request_id=dr.id
    join public.sales_order_items i on i.id=dri.sales_order_item_id
    left join public.product_catalog pc on pc.id=i.product_id
    left join delivered d on d.delivery_request_item_id=dri.id
    group by dr.id
  )
  select
    dr.id,
    o.id,
    coalesce(nullif(array_to_string(dr.combined_invoice_numbers, ' / '),''), coalesce(nullif(o.sales_invoice_no,''),nullif(o.invoice_no,''),nullif(o.order_no,''),nullif(o.sr_no,''),'Sales Order'))::text,
    c.name::text,
    nullif(trim(coalesce(o.sales_rep_name_snapshot,'')),'')::text,
    dr.requested_delivery_date,
    dr.delivery_address,
    dr.request_note,
    dr.status,
    dr.do_no,
    dr.requested_at,
    ir.requested_qty,
    ir.delivered_qty,
    ir.items
  from public.delivery_requests dr
  join public.sales_orders o on o.id=dr.sales_order_id
  join public.customers c on c.id=o.customer_id
  join item_roll ir on ir.request_id=dr.id
  where public.can_view_inventory()
    and dr.status<>'cancelled'
    and dr.status<>'delivered'
    and (
      nullif(trim(coalesce(p_search,'')),'') is null
      or lower(coalesce(dr.do_no,'')) like '%'||lower(trim(p_search))||'%'
      or lower(coalesce(array_to_string(dr.combined_invoice_numbers,' '),o.sales_invoice_no,o.invoice_no,o.order_no,o.sr_no,'')) like '%'||lower(trim(p_search))||'%'
      or lower(c.name) like '%'||lower(trim(p_search))||'%'
      or exists(
        select 1
        from jsonb_array_elements(ir.items) x
        where lower(coalesce(x->>'product_code','')) like '%'||lower(trim(p_search))||'%'
           or lower(coalesce(x->>'item_name','')) like '%'||lower(trim(p_search))||'%'
      )
    )
  order by coalesce(dr.requested_delivery_date,current_date),dr.requested_at;
$function$;

CREATE OR REPLACE FUNCTION public.get_inventory_do_history(p_search text DEFAULT NULL::text)
 RETURNS TABLE(delivery_request_id uuid, do_no text, document_no text, customer_name text, requested_delivery_date date, delivered_date date, delivered_qty numeric, items jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
  select
    dr.id,
    dr.do_no,
    coalesce(nullif(array_to_string(dr.combined_invoice_numbers, ' / '),''), coalesce(nullif(o.sales_invoice_no,''),nullif(o.invoice_no,''),nullif(o.order_no,''),nullif(o.sr_no,''),'Sales Order'))::text,
    c.name::text,
    dr.requested_delivery_date,
    max(m.movement_date)::date,
    coalesce(sum(m.qty),0)::numeric,
    jsonb_agg(
      distinct jsonb_build_object(
        'product_code',coalesce(pc.code,i.product_code_snapshot),
        'source_document_no',dri.source_document_no,
        'item_name',coalesce(pc.item_name,i.item_name_snapshot)
      )
    )
  from public.delivery_requests dr
  join public.sales_orders o on o.id=dr.sales_order_id
  join public.customers c on c.id=o.customer_id
  join public.delivery_request_items dri on dri.delivery_request_id=dr.id
  join public.sales_order_items i on i.id=dri.sales_order_item_id
  left join public.product_catalog pc on pc.id=i.product_id
  left join public.stock_movements m on m.delivery_request_item_id=dri.id
    and m.affects_balance=true and m.movement_type='sale_delivery'
  where public.can_view_inventory()
    and dr.do_no is not null
    and (
      nullif(trim(coalesce(p_search,'')),'') is null
      or lower(dr.do_no) like '%'||lower(trim(p_search))||'%'
      or lower(coalesce(array_to_string(dr.combined_invoice_numbers,' '),o.sales_invoice_no,o.invoice_no,o.order_no,o.sr_no,'')) like '%'||lower(trim(p_search))||'%'
      or lower(c.name) like '%'||lower(trim(p_search))||'%'
    )
  group by dr.id,dr.do_no,o.sales_invoice_no,o.invoice_no,o.order_no,o.sr_no,c.name,dr.requested_delivery_date
  order by max(m.movement_date) desc nulls last,dr.requested_at desc;
$function$;

CREATE OR REPLACE FUNCTION public.get_inventory_do_export(p_delivery_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
declare
  v_document jsonb;
begin
  -- A DO contains customer contact details: restrict this to authenticated
  -- inventory readers. Never expose order prices, costs or bank data.
  if auth.uid() is null or not public.can_view_inventory() then
    raise exception 'Inventory access is required to export this Delivery Order';
  end if;

  select jsonb_build_object(
    'delivery_request_id', dr.id,
    'do_no', dr.do_no,
    'sales_order_id', o.id,
    'document_no', coalesce(
      nullif(array_to_string(dr.combined_invoice_numbers,' / '),''),nullif(o.sales_invoice_no,''),nullif(o.invoice_no,''),
      nullif(o.order_no,''),nullif(o.sr_no,''),'Sales Order'),
    'issued_at', dr.requested_at,
    'requested_delivery_date', dr.requested_delivery_date,
    'customer_name', c.name,
    'customer_phone', coalesce(c.phone,''),
    'delivery_address', coalesce(nullif(btrim(dr.delivery_address),''),c.address,''),
    'sales_rep_name', coalesce(o.sales_rep_name_snapshot,''),
    'request_note', coalesce(dr.request_note,''),
    'status', dr.status,
    'items', (
      select coalesce(
        jsonb_agg(
          jsonb_build_object(
            'item_name', coalesce(nullif(i.item_name_snapshot,''),pc.item_name,''),
            'product_code', coalesce(nullif(i.product_code_snapshot,''),pc.code,''),
            'description', coalesce(nullif(pc.description,''),''),
            'remarks', coalesce(i.notes,''),
            'image_url', coalesce(nullif(i.image_url_snapshot,''),pc.image_url,''),
            'qty', dri.requested_qty,
            'source_type', i.source_type,
            'source_document_no', dri.source_document_no
          ) order by i.line_position nulls last, i.created_at, dri.id
        ),
        '[]'::jsonb
      )
      from public.delivery_request_items dri
      join public.sales_order_items i on i.id=dri.sales_order_item_id
      left join public.product_catalog pc on pc.id=i.product_id
      where dri.delivery_request_id=dr.id
    )
  )
  into v_document
  from public.delivery_requests dr
  join public.sales_orders o on o.id=dr.sales_order_id
  join public.customers c on c.id=o.customer_id
  where dr.id=p_delivery_request_id and dr.status<>'cancelled';

  if v_document is null then
    raise exception 'Delivery Order not found or is not available';
  end if;

  return v_document;
end;
$function$;

CREATE OR REPLACE FUNCTION public.submit_issued_sr_invoice_delivery_request(p_invoice_part_id uuid, p_sales_order_id uuid, p_requested_delivery_date date, p_delivery_address text, p_request_note text, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
declare
  v_role text:=public.current_app_role();
  v_order public.sales_orders%rowtype;
  v_invoice public.sales_sr_invoice_parts%rowtype;
  v_request_id uuid;
  v_entry jsonb;
  v_item public.sales_order_items%rowtype;
  v_item_id uuid;
  v_qty numeric;
  v_prior numeric;
  v_direct_delivered numeric;
  v_historical numeric;
  v_cancelled numeric;
  v_available numeric;
  v_invoice_qty numeric;
  v_invoice_requested numeric;
  v_count integer:=0;
begin
  if p_requested_delivery_date is null then
    raise exception 'Requested Delivery Date is required for a Delivery Order';
  end if;

  if v_role not in ('sales','manager','admin','super_admin') then
    raise exception 'Sales, Manager or Admin access required';
  end if;

  select * into v_order
  from public.sales_orders
  where id=p_sales_order_id
  for update;

  if not found then raise exception 'Sales Order not found'; end if;
  if coalesce(v_order.status,'')='cancelled' then
    raise exception 'Cancelled Sales Order cannot request delivery';
  end if;
  if coalesce(v_order.sales_flow_type,'')<>'pre_order' then
    raise exception 'This invoice-linked DO action is only for SR converted to TK/RK';
  end if;
  select * into v_invoice from public.sales_sr_invoice_parts
  where id=p_invoice_part_id and status='issued' for share;
  if not found then
    raise exception 'Select an officially issued TK/RK invoice before requesting a DO';
  end if;
  if not exists(select 1 from public.sales_sr_invoice_sources
     where invoice_part_id=p_invoice_part_id and sales_order_id=p_sales_order_id) then
    raise exception 'The issued TK/RK invoice is not linked to this SR';
  end if;

  if v_role='sales'
     and coalesce(v_order.sales_rep_id,v_order.created_by)<>auth.uid()
     and coalesce(v_order.created_by,v_order.sales_rep_id)<>auth.uid() then
    raise exception 'You can request delivery only for your own Sales Order';
  end if;

  if jsonb_typeof(coalesce(p_items,'[]'::jsonb))<>'array'
     or jsonb_array_length(coalesce(p_items,'[]'::jsonb))=0 then
    raise exception 'Select at least one product for DO request';
  end if;

  insert into public.delivery_requests(
    source_invoice_part_id,
    sales_order_id,
    requested_delivery_date,
    delivery_address,
    request_note,
    requested_by
  ) values(
    p_invoice_part_id,
    p_sales_order_id,
    p_requested_delivery_date,
    nullif(trim(coalesce(p_delivery_address,'')),''),
    ('Issued TK/RK '||v_invoice.invoice_no||coalesce(' - '||nullif(trim(coalesce(p_request_note,'')),''),'')),
    auth.uid()
  )
  returning id into v_request_id;

  for v_entry in select value from jsonb_array_elements(p_items)
  loop
    v_item_id:=nullif(v_entry->>'sales_order_item_id','')::uuid;
    v_qty:=nullif(v_entry->>'qty','')::numeric;

    if v_item_id is null or v_qty is null or v_qty<=0 then
      raise exception 'Each DO item needs a valid quantity';
    end if;

    select * into v_item
    from public.sales_order_items
    where id=v_item_id
      and sales_order_id=p_sales_order_id
    for update;

    if not found then
      raise exception 'DO item does not belong to this Sales Order';
    end if;

    select coalesce(sum(l.qty),0) into v_invoice_qty
    from public.sales_sr_invoice_part_lines l
    where l.invoice_part_id=p_invoice_part_id and l.sales_order_item_id=v_item_id;
    select coalesce(sum(dri.requested_qty),0) into v_invoice_requested
    from public.delivery_request_items dri
    join public.delivery_requests dr on dr.id=dri.delivery_request_id
    where coalesce(dri.source_invoice_part_id,dr.source_invoice_part_id)=p_invoice_part_id
      and dr.status<>'cancelled' and dri.sales_order_item_id=v_item_id;
    if v_invoice_qty<=0 or v_qty>v_invoice_qty-v_invoice_requested+0.0001 then
      raise exception 'DO quantity exceeds the uninvoiced delivery allowance for % on issued TK/RK %',
        coalesce(v_item.product_code_snapshot,v_item.item_name_snapshot),v_invoice.invoice_no;
    end if;

    if coalesce(v_item.line_kind,'product')<>'product' or v_item.product_id is null then
      raise exception 'Service / fee lines cannot be requested for DO';
    end if;

    if coalesce(v_item.fulfillment_status,'')='cancelled' then
      raise exception 'Cancelled Sales item cannot be requested for DO';
    end if;

    select coalesce(sum(dri.requested_qty),0)::numeric
    into v_prior
    from public.delivery_request_items dri
    join public.delivery_requests dr on dr.id=dri.delivery_request_id
    where dri.sales_order_item_id=v_item_id
      and dr.status<>'cancelled';

    select coalesce(sum(sm.qty),0)::numeric
    into v_direct_delivered
    from public.stock_movements sm
    where sm.affects_balance=true
      and sm.movement_type='sale_delivery'
      and sm.reference_type='sales_order_item'
      and sm.reference_item_id=v_item_id
      and sm.delivery_request_item_id is null;

    v_historical:=public.historical_customer_delivery_qty(v_item_id);

    select coalesce(sum(sq.qty),0)::numeric
    into v_cancelled
    from public.sales_item_status_quantities sq
    where sq.sales_order_item_id=v_item_id
      and lower(sq.status)='cancelled';

    v_available:=greatest(
      v_item.qty
      - coalesce(v_prior,0)
      - coalesce(v_direct_delivered,0)
      - coalesce(v_historical,0)
      - coalesce(v_cancelled,0),
      0
    );

    if v_available<=0 then
      raise exception 'No remaining quantity is available for a new DO request for %',
        coalesce(v_item.product_code_snapshot,v_item.item_name_snapshot);
    end if;

    if v_qty>v_available+0.0001 then
      raise exception 'DO quantity exceeds remaining requestable quantity for %. Available: %',
        coalesce(v_item.product_code_snapshot,v_item.item_name_snapshot),
        v_available;
    end if;

    insert into public.delivery_request_items(
      delivery_request_id,
      sales_order_item_id,
      requested_qty
    )
    values(v_request_id,v_item_id,v_qty);

    v_count:=v_count+1;
  end loop;

  if v_count=0 then
    raise exception 'Select at least one product for DO request';
  end if;

  return v_request_id;

exception when others then
  if v_request_id is not null then
    delete from public.delivery_requests where id=v_request_id;
  end if;
  raise;
end;
$function$;

CREATE OR REPLACE FUNCTION do_private.validate(p_id uuid, p_input jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'do_private', 'pg_temp'
AS $function$
declare
 v_do public.delivery_requests%rowtype;
 v_order public.sales_orders%rowtype;
 v_date date;
 v_addr text;
 v_note text;
 v_items jsonb;
 v_canon jsonb:='[]'::jsonb;
 v_entry jsonb;
 v_sale_item public.sales_order_items%rowtype;
 v_existing public.delivery_request_items%rowtype;
 v_item_id uuid;
 v_qty numeric;
 v_other numeric;
 v_direct numeric;
 v_hist numeric;
 v_cancelled numeric;
 v_delivered numeric;
 v_cap numeric;
 v_seen uuid[]:=array[]::uuid[];
 v_active_movements boolean;
 v_current jsonb;
 v_proposed jsonb;
begin
 if exists(select 1 from public.delivery_requests d where d.id=p_id and d.combined_invoice_numbers is not null) then
   raise exception 'Combined DO lines cannot be changed in the single-invoice editor. Reject and recreate an unreleased DO.';
 end if;
 select * into v_do from public.delivery_requests where id=p_id;
 if not found then raise exception 'Delivery Order not found'; end if;
 if v_do.status='cancelled' then raise exception 'Cancelled Delivery Orders cannot be edited'; end if;
 select * into v_order from public.sales_orders where id=v_do.sales_order_id;
 if not found or v_order.status='cancelled' then raise exception 'Sales Order is missing or cancelled'; end if;
 if jsonb_typeof(coalesce(p_input,'{}'::jsonb))<>'object' then raise exception 'Invalid DO edit payload'; end if;
 if not(p_input ? 'requested_delivery_date') then raise exception 'Requested Delivery Date is required'; end if;
 if nullif(trim(p_input->>'requested_delivery_date'),'') is null then raise exception 'Requested Delivery Date is required'; end if;
 v_date:=(p_input->>'requested_delivery_date')::date;
 v_addr:=btrim(coalesce(p_input->>'delivery_address',''));
 v_note:=btrim(coalesce(p_input->>'request_note',''));
 if length(v_addr)>800 or length(v_note)>2000 then raise exception 'Delivery address or remark is too long'; end if;
 v_items:=p_input->'items';
 if jsonb_typeof(v_items) is distinct from 'array' then raise exception 'Supply the complete DO item list'; end if;
 if jsonb_array_length(v_items)<1 or jsonb_array_length(v_items)>250 then raise exception 'A Delivery Order must have 1 to 250 items'; end if;
 -- Serialize with new requests for the same Sales Order.
 perform 1 from public.sales_orders where id=v_do.sales_order_id for update;

 for v_entry in select value from jsonb_array_elements(v_items) loop
  if jsonb_typeof(v_entry)<>'object' then raise exception 'Invalid DO item'; end if;
  v_item_id:=nullif(v_entry->>'sales_order_item_id','')::uuid;
  v_qty:=nullif(v_entry->>'qty','')::numeric;
  if v_item_id is null or v_item_id=any(v_seen) then raise exception 'Duplicate or missing Sales Order item'; end if;
  v_seen:=array_append(v_seen,v_item_id);
  if v_qty is null or v_qty<=0 or v_qty<>trunc(v_qty) then
    raise exception 'DO quantities must be positive whole numbers';
  end if;
  select * into v_sale_item from public.sales_order_items where id=v_item_id and sales_order_id=v_do.sales_order_id;
  if not found then raise exception 'A selected product is not in the associated Sales Order'; end if;
  if v_sale_item.line_kind<>'product' or v_sale_item.product_id is null or v_sale_item.fulfillment_status='cancelled' then
    raise exception 'Service, missing, or cancelled Sales Order items cannot be added to a DO';
  end if;

  select * into v_existing from public.delivery_request_items
    where delivery_request_id=p_id and sales_order_item_id=v_item_id;
  select coalesce(sum(di.requested_qty),0) into v_other
   from public.delivery_request_items di
   join public.delivery_requests d on d.id=di.delivery_request_id
   where di.sales_order_item_id=v_item_id and di.delivery_request_id<>p_id and d.status<>'cancelled';
  select coalesce(sum(qty),0) into v_direct
   from public.stock_movements sm
   where sm.affects_balance and sm.movement_type='sale_delivery'
     and sm.reference_type='sales_order_item' and sm.reference_item_id=v_item_id
     and sm.delivery_request_item_id is null;
  v_hist:=public.historical_customer_delivery_qty(v_item_id);
  select coalesce(sum(qty),0) into v_cancelled
   from public.sales_item_status_quantities
   where sales_order_item_id=v_item_id and lower(status)='cancelled';
  v_cap:=greatest(v_sale_item.qty-v_other-v_direct-v_hist-v_cancelled,0);
  if (v_existing.id is null or v_qty is distinct from v_existing.requested_qty) and v_qty>v_cap+0.0001 then
    raise exception 'DO qty exceeds the remaining Sales Order quantity for %. Maximum: %',
       coalesce(v_sale_item.product_code_snapshot,v_sale_item.item_name_snapshot),v_cap;
  end if;
  if v_existing.id is not null and v_qty is distinct from v_existing.requested_qty then
    if exists(select 1 from public.stock_movements sm
      where sm.delivery_request_item_id=v_existing.id or sm.delivery_request_id=p_id and sm.reference_item_id=v_item_id)
      or exists(select 1 from public.stock_action_requests ar
        where ar.action_type='do_delivery' and ar.status in ('pending','approved')
          and ar.payload->>'delivery_request_item_id'=v_existing.id::text) then
      raise exception 'Item % has Stock OUT or approval history. Its DO quantity cannot be changed; use an audited stock correction.',
       coalesce(v_sale_item.product_code_snapshot,v_sale_item.item_name_snapshot);
    end if;
  end if;
  if v_do.status='delivered' and (v_existing.id is null or v_qty is distinct from v_existing.requested_qty) then
    raise exception 'Completed DO items are locked. Only delivery date, address and notes can be corrected.';
  end if;
  v_canon:=v_canon||jsonb_build_array(jsonb_build_object(
    'sales_order_item_id',v_item_id,'qty',v_qty,
    'product_code',v_sale_item.product_code_snapshot,'item_name',v_sale_item.item_name_snapshot
  ));
 end loop;
 -- Prevent removal of a line that was already released or approved.
 for v_existing in select * from public.delivery_request_items where delivery_request_id=p_id loop
  if not(v_existing.sales_order_item_id=any(v_seen)) then
    if v_do.status='delivered'
      or exists(select 1 from public.stock_movements sm where sm.delivery_request_item_id=v_existing.id or sm.delivery_request_id=p_id and sm.reference_item_id=v_existing.sales_order_item_id)
      or exists(select 1 from public.stock_action_requests ar where ar.action_type='do_delivery'
        and ar.status in ('pending','approved') and ar.payload->>'delivery_request_item_id'=v_existing.id::text) then
      raise exception 'An already-released or approved DO item cannot be removed.';
    end if;
  end if;
 end loop;
 select coalesce(jsonb_agg(e order by e->>'sales_order_item_id'),'[]'::jsonb) into v_canon
 from jsonb_array_elements(v_canon) e;
 v_proposed:=jsonb_build_object(
   'requested_delivery_date',v_date,
   'delivery_address',v_addr,
   'request_note',v_note,
   'items',v_canon
 );
 v_current:=do_private.snapshot(p_id);
 -- Compare only user-editable fields; status and number are separate controls.
 if jsonb_build_object(
   'requested_delivery_date',v_current->'requested_delivery_date',
   'delivery_address',v_current->'delivery_address',
   'request_note',v_current->'request_note',
   'items',v_current->'items'
 )=v_proposed then
   raise exception 'No changes to submit. Modify the delivery details or an item first.';
 end if;
 return v_proposed;
end $function$;

-- Staged read-only picker. Depends on combined-delivery-order-core.draft.sql.
create function public.get_combined_do_invoice_lines(p_invoice_no text)
returns table(invoice_no text, sales_order_item_id uuid, invoice_part_id uuid,
              product_code text, item_name text, available_qty numeric)
language plpgsql stable security definer set search_path to 'public', 'auth', 'pg_temp'
as $$
declare
  v_doc text:=upper(btrim(coalesce(p_invoice_no,'')));
  v_uid uuid:=auth.uid();
  v_role text:=coalesce(public.current_app_role(),'');
  v_part uuid;
begin
  if v_uid is null or v_role not in ('sales','manager','admin','super_admin') then
    raise exception 'Sales or Management access is required';
  end if;
  if v_doc !~ '^(TK|RK)[-_]?[0-9]+([-_/][0-9]+)*$' then
    raise exception 'Enter an official TK/RK invoice number';
  end if;

  select h.id into v_part from public.sales_sr_invoice_parts h where upper(btrim(h.invoice_no))=v_doc and h.status='issued';
  if v_part is not null then
    return query
      select v_doc,i.id,v_part,q.product_code,q.item_name,
             least(q.available_do_qty,
               greatest(l.qty-coalesce((select sum(di.requested_qty) from public.delivery_request_items di
                 join public.delivery_requests d on d.id=di.delivery_request_id
                 where di.sales_order_item_id=i.id and d.status<>'cancelled'
                   and coalesce(di.source_invoice_part_id,d.source_invoice_part_id)=v_part),0),0))
      from public.sales_sr_invoice_part_lines l
      join public.sales_order_items i on i.id=l.sales_order_item_id
      join public.sales_orders o on o.id=i.sales_order_id
      join public.sales_sr_invoice_sources src on src.invoice_part_id=v_part and src.sales_order_id=o.id
      cross join lateral public.get_sales_order_do_request_status(o.id) q
      where l.invoice_part_id=v_part and q.sales_order_item_id=i.id
        and o.status is distinct from 'cancelled'
        and (v_role<>'sales' or o.sales_rep_id=v_uid or o.created_by=v_uid);
  else
    return query
      select v_doc,q.sales_order_item_id,null::uuid,q.product_code,q.item_name,
          case when o.sales_flow_type='pre_order' then
           greatest(least(q.sold_qty,coalesce((select sum(fl.qty_allocated)
             from public.fulfillment_links fl join public.supplier_po_items pi on pi.id=fl.supplier_po_item_id
             join public.supplier_pos po on po.id=pi.supplier_po_id
             where fl.sales_order_item_id=q.sales_order_item_id and pi.product_id=q.product_id
               and lower(pi.procurement_status)='arrived' and lower(po.status) in ('arrived','closed')
               and po.actual_arrival is not null),0))-q.requested_qty-q.direct_delivered_qty-q.historical_delivered_qty-q.cancelled_qty,0)
          else q.available_do_qty end
      from public.sales_orders o cross join lateral public.get_sales_order_do_request_status(o.id) q
      where upper(btrim(coalesce(nullif(o.sales_invoice_no,''),nullif(o.invoice_no,''),o.order_no)))=v_doc
        and o.status is distinct from 'cancelled'
        and (v_role<>'sales' or o.sales_rep_id=v_uid or o.created_by=v_uid)
        and (o.sales_flow_type='stock_sale' or (
          o.sales_flow_type='pre_order' and o.invoice_request_status='issued'
            and o.invoice_issued_at<timestamptz '2026-12-10 00:00:00+07'
            and not exists(select 1 from public.sales_sr_invoice_sources x where x.sales_order_id=o.id)
        ));
  end if;
end;
$$;
revoke execute on function public.get_combined_do_invoice_lines(text) from public,anon,authenticated;
-- Grant authenticated execute alongside the combined request function once integration passes.

GRANT EXECUTE ON FUNCTION public.get_combined_do_invoice_lines(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_combined_delivery_request(date,text,text,jsonb,uuid) TO authenticated;
