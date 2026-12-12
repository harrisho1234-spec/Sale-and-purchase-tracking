-- Preserve delivery and cancellation checks while accepting explicitly reserved stock on historical issued invoices.

create or replace function public.legacy_issued_do_stock_available(p_item_id uuid)
returns numeric language sql stable set search_path to 'public', 'pg_temp'
as $stock$
with target as (
  select i.id,i.product_id
  from public.sales_order_items i
  where i.id=p_item_id and i.product_id is not null and i.line_kind='product'
    and i.source_type='stock' and i.inventory_tracking_enabled=true
    and lower(coalesce(i.fulfillment_status,'')) not in ('cancelled','delivered','installed')
    and not exists (
      select 1 from public.fulfillment_links f
      join public.supplier_po_items pi on pi.id=f.supplier_po_item_id
      join public.supplier_pos po on po.id=pi.supplier_po_id
      where f.sales_order_item_id=i.id and f.qty_allocated>0
        and lower(coalesce(po.status,'')) not in ('cancelled','canceled')
        and lower(coalesce(pi.procurement_status,'')) not in ('cancelled','canceled')
    )
)
select coalesce((
  select greatest(
    coalesce((select sum(case when m.to_location_id is null then 0 else m.qty end
                             -case when m.from_location_id is null then 0 else m.qty end)
              from public.stock_movements m where m.product_id=t.product_id and m.affects_balance),0)
    - coalesce((select sum(r.reserved_qty) from public.inventory_reservation_lines() r
                where r.product_id=t.product_id and r.sales_order_item_id<>t.id),0)
    - coalesce((select sum(greatest(dri.requested_qty-coalesce((
         select sum(sm.qty) from public.stock_movements sm where sm.delivery_request_item_id=dri.id
          and sm.affects_balance and sm.movement_type='sale_delivery'),0),0))
        from public.delivery_request_items dri join public.delivery_requests dr on dr.id=dri.delivery_request_id
        where dri.sales_order_item_id=t.id and dr.status<>'cancelled'),0),0)
  from target t
  where exists (select 1 from public.inventory_reservation_lines() r
                where r.sales_order_item_id=t.id and r.reservation_source='stock_order')
),0)
$stock$;
revoke all on function public.legacy_issued_do_stock_available(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.submit_sales_delivery_request(p_sales_order_id uuid, p_requested_delivery_date date, p_delivery_address text, p_request_note text, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
declare
  v_role text:=public.current_app_role();
  v_order public.sales_orders%rowtype;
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
  v_legacy_issued boolean := false;
  v_arrived_qty numeric;
  v_count integer:=0;
begin
  if p_requested_delivery_date is null then
    raise exception 'Requested Delivery Date is required for a Delivery Order';
  end if;

  if auth.uid() is null or coalesce(v_role,'') not in ('sales','manager','admin','super_admin') then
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
  if coalesce(v_order.sales_flow_type,'')='pre_order'
     or coalesce(v_order.order_type,'')='pre_order'
     or upper(coalesce(v_order.sr_no,'')) like 'SR%' then
    v_legacy_issued := coalesce(v_order.sales_flow_type,'')='pre_order'
      and coalesce(v_order.invoice_request_status,'')='issued'
      and v_order.invoice_issued_at < timestamptz '2026-12-10 00:00:00+07'
      and upper(btrim(coalesce(v_order.sales_invoice_no,''))) ~ '^(TK|RK)[-_]?[0-9]+([-_/][0-9]+)*$'
      and not exists (select 1 from public.sales_sr_invoice_sources s where s.sales_order_id=v_order.id)
      and not exists (select 1 from public.sales_sr_invoice_parts h where h.sales_order_id=v_order.id or upper(btrim(h.invoice_no))=upper(btrim(v_order.sales_invoice_no)))
      and not exists (select 1 from public.sales_orders s where s.id<>v_order.id
        and upper(btrim(v_order.sales_invoice_no)) in (upper(btrim(s.order_no)),upper(btrim(s.invoice_no)),upper(btrim(s.sales_invoice_no))));
    if v_legacy_issued is not true then
      raise exception 'DO requests require an issued TK/RK invoice; an SR cannot request a DO';
    end if;
  end if;
  if upper(coalesce(v_order.sales_invoice_no,v_order.invoice_no,v_order.order_no,'')) !~ '^(TK|RK)[-_]?[0-9]' then
    raise exception 'DO requests require an official TK/RK invoice number';
  end if;

  if v_role='sales'
     and v_order.sales_rep_id is distinct from auth.uid()
     and v_order.created_by is distinct from auth.uid() then
    raise exception 'You can request delivery only for your own Sales Order';
  end if;

  if jsonb_typeof(coalesce(p_items,'[]'::jsonb))<>'array'
     or jsonb_array_length(coalesce(p_items,'[]'::jsonb))=0 then
    raise exception 'Select at least one product for DO request';
  end if;

  insert into public.delivery_requests(
    sales_order_id,
    requested_delivery_date,
    delivery_address,
    request_note,
    requested_by
  ) values(
    p_sales_order_id,
    p_requested_delivery_date,
    nullif(trim(coalesce(p_delivery_address,'')),''),
    nullif(trim(coalesce(p_request_note,'')),''),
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

    v_arrived_qty:=v_item.qty;
    if v_legacy_issued and v_item.source_type is distinct from 'stock' then
      select least(v_item.qty,coalesce(sum(fl.qty_allocated),0)) into v_arrived_qty
      from public.fulfillment_links fl
      join public.supplier_po_items pi on pi.id=fl.supplier_po_item_id
      join public.supplier_pos po on po.id=pi.supplier_po_id
      where fl.sales_order_item_id=v_item_id and pi.product_id=v_item.product_id
        and lower(coalesce(pi.procurement_status,''))='arrived'
        and lower(coalesce(po.status,'')) in ('arrived','closed') and po.actual_arrival is not null;
    end if;
    v_available:=greatest(
      v_arrived_qty
      - coalesce(v_prior,0)
      - coalesce(v_direct_delivered,0)
      - coalesce(v_historical,0)
      - coalesce(v_cancelled,0),
      0
    );

    if v_legacy_issued and v_item.source_type='stock' then
      v_available:=least(v_available,public.legacy_issued_do_stock_available(v_item.id));
    end if;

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

CREATE OR REPLACE FUNCTION public.submit_combined_delivery_request(p_requested_delivery_date date, p_delivery_address text, p_request_note text, p_items jsonb, p_client_token uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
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
  v_legacy_stock boolean;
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
    v_legacy_stock:=false;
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
      v_legacy_stock:=v_item.source_type='stock';
      if v_legacy_stock is not true then
      select least(v_sold_cap,coalesce(sum(fl.qty_allocated),0)) into v_sold_cap
      from public.fulfillment_links fl join public.supplier_po_items pi on pi.id=fl.supplier_po_item_id
      join public.supplier_pos po on po.id=pi.supplier_po_id
      where fl.sales_order_item_id=v_item.id and pi.product_id=v_item.product_id
        and lower(pi.procurement_status)='arrived' and lower(po.status) in ('arrived','closed')
        and po.actual_arrival is not null;
      end if;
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
    if v_legacy_stock is true then
      v_available:=least(v_available,public.legacy_issued_do_stock_available(v_item.id));
    end if;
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
$function$;

CREATE OR REPLACE FUNCTION public.get_sales_order_do_request_status(p_sales_order_id uuid)
 RETURNS TABLE(sales_order_item_id uuid, product_id uuid, product_code text, item_name text, image_url text, sold_qty numeric, requested_qty numeric, direct_delivered_qty numeric, historical_delivered_qty numeric, cancelled_qty numeric, available_do_qty numeric, fulfillment_status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
declare
  v_role text:=public.current_app_role();
  v_order public.sales_orders%rowtype;
  v_legacy_issued boolean:=false;
begin
  if auth.uid() is null or coalesce(v_role,'') not in ('sales','manager','admin','super_admin') then
    raise exception 'Sales, Manager or Admin access required';
  end if;

  select * into v_order
  from public.sales_orders
  where id=p_sales_order_id;

  if not found then raise exception 'Sales Order not found'; end if;

  if v_role='sales'
     and coalesce(v_order.sales_rep_id,v_order.created_by)<>auth.uid()
     and coalesce(v_order.created_by,v_order.sales_rep_id)<>auth.uid() then
    raise exception 'You can request delivery only for your own Sales Order';
  end if;

    v_legacy_issued := coalesce(v_order.sales_flow_type,'')='pre_order'
      and coalesce(v_order.invoice_request_status,'')='issued'
      and v_order.invoice_issued_at < timestamptz '2026-12-10 00:00:00+07'
      and upper(btrim(coalesce(v_order.sales_invoice_no,''))) ~ '^(TK|RK)[-_]?[0-9]+([-_/][0-9]+)*$'
      and not exists (select 1 from public.sales_sr_invoice_sources s where s.sales_order_id=v_order.id)
      and not exists (select 1 from public.sales_sr_invoice_parts h where h.sales_order_id=v_order.id or upper(btrim(h.invoice_no))=upper(btrim(v_order.sales_invoice_no)))
      and not exists (select 1 from public.sales_orders s where s.id<>v_order.id
        and upper(btrim(v_order.sales_invoice_no)) in (upper(btrim(s.order_no)),upper(btrim(s.invoice_no)),upper(btrim(s.sales_invoice_no))));

  return query
  with do_requested as (
    select
      dri.sales_order_item_id,
      coalesce(sum(dri.requested_qty),0)::numeric requested_qty
    from public.delivery_request_items dri
    join public.delivery_requests dr on dr.id=dri.delivery_request_id
    where dr.status<>'cancelled'
    group by dri.sales_order_item_id
  ),
  direct_delivered as (
    select
      sm.reference_item_id sales_order_item_id,
      coalesce(sum(sm.qty),0)::numeric delivered_qty
    from public.stock_movements sm
    where sm.affects_balance=true
      and sm.movement_type='sale_delivery'
      and sm.reference_type='sales_order_item'
      and sm.reference_item_id is not null
      and sm.delivery_request_item_id is null
    group by sm.reference_item_id
  ),
  cancelled as (
    select
      sq.sales_order_item_id,
      coalesce(sum(sq.qty),0)::numeric cancelled_qty
    from public.sales_item_status_quantities sq
    where lower(sq.status)='cancelled'
    group by sq.sales_order_item_id
  )
  select
    i.id,
    i.product_id,
    coalesce(pc.code,i.product_code_snapshot)::text,
    coalesce(pc.item_name,i.item_name_snapshot)::text,
    coalesce(pc.image_url,i.image_url_snapshot)::text,
    i.qty::numeric,
    coalesce(dr.requested_qty,0)::numeric,
    coalesce(dd.delivered_qty,0)::numeric,
    public.historical_customer_delivery_qty(i.id)::numeric,
    coalesce(cx.cancelled_qty,0)::numeric,
    least(
      greatest(i.qty-coalesce(dr.requested_qty,0)-coalesce(dd.delivered_qty,0)
        -public.historical_customer_delivery_qty(i.id)-coalesce(cx.cancelled_qty,0),0),
      case when v_legacy_issued and i.source_type='stock'
        then public.legacy_issued_do_stock_available(i.id)
        when v_legacy_issued then greatest(
          coalesce((select sum(fl.qty_allocated) from public.fulfillment_links fl
              join public.supplier_po_items pi on pi.id=fl.supplier_po_item_id
              join public.supplier_pos po on po.id=pi.supplier_po_id
              where fl.sales_order_item_id=i.id and pi.product_id=i.product_id
                and lower(pi.procurement_status)='arrived' and lower(po.status) in ('arrived','closed')
                and po.actual_arrival is not null),0)
          -coalesce(dr.requested_qty,0)-coalesce(dd.delivered_qty,0)
          -public.historical_customer_delivery_qty(i.id)-coalesce(cx.cancelled_qty,0),0)
        else i.qty end
    )::numeric,
    lower(coalesce(i.fulfillment_status,'ordered'))::text
  from public.sales_order_items i
  left join public.product_catalog pc on pc.id=i.product_id
  left join do_requested dr on dr.sales_order_item_id=i.id
  left join direct_delivered dd on dd.sales_order_item_id=i.id
  left join cancelled cx on cx.sales_order_item_id=i.id
  where i.sales_order_id=p_sales_order_id
    and coalesce(i.line_kind,'product')='product'
    and i.product_id is not null
    and coalesce(i.fulfillment_status,'')<>'cancelled'
  order by coalesce(i.line_position,999999),i.created_at,i.id;
end;
$function$;
