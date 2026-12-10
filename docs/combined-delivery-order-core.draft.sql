-- Staged combined delivery core. Do not apply to production before the
-- Stock, edit, export, and single-invoice allowance adapters ship together.
begin;

alter table public.delivery_requests
  add column combined_invoice_numbers text[];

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
  p_items jsonb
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
      insert into public.delivery_requests(sales_order_id,requested_delivery_date,delivery_address,request_note,requested_by)
      values(v_anchor,p_requested_delivery_date,btrim(p_delivery_address),nullif(btrim(p_request_note),''),v_user)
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

revoke execute on function public.submit_combined_delivery_request(date,text,text,jsonb) from public,anon,authenticated;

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
commit;