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
    if v_legacy_issued then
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
$function$
