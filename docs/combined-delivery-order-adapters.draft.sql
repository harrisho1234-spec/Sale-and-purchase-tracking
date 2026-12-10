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