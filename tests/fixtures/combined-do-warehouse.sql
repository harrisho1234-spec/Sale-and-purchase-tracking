alter table delivery_requests add column cancelled_by uuid, add column cancelled_at timestamptz, add column updated_at timestamptz;
alter table stock_movements add column id uuid default gen_random_uuid(), add column delivery_request_id uuid, add column delivery_order_no text, add column reference_no text;
create table stock_action_requests(id uuid primary key,status text,action_type text,payload jsonb,requested_at timestamptz,reviewed_by uuid,reviewed_at timestamptz,reviewer_note text,applied_movement_id uuid);
create table delivery_request_rejection_audit(delivery_request_id uuid,do_no text,reason text,rejected_by uuid);
create function public.can_operate_inventory() returns boolean language sql stable as $$select public.current_app_role() in ('admin','super_admin','stock_controller')$$;
create function public.release_sales_stock(p_item uuid,p_qty numeric,p_location uuid,p_date date,p_note text) returns uuid language sql as $$
insert into public.stock_movements(reference_item_id,reference_type,movement_type,affects_balance,qty)
values(p_item,'sales_order_item','sale_delivery',true,p_qty) returning id
$$;
CREATE OR REPLACE FUNCTION public.admin_reject_delivery_request(p_delivery_request_id uuid, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
declare v_request public.delivery_requests%rowtype;
 v_number text;
 v_reason text:=btrim(coalesce(p_reason,''));
begin
 if auth.uid() is null or public.current_app_role() not in ('admin','super_admin') then
   raise exception 'Admin or Super Admin access required to reject DO';
 end if;
 if v_reason='' then raise exception 'A reason for rejecting this DO is required'; end if;
 select * into v_request from public.delivery_requests
  where id=p_delivery_request_id for update;
 if not found then raise exception 'DO request not found'; end if;
 if v_request.status='cancelled' then return true; end if;
 if v_request.status='delivered' then
   raise exception 'Delivered DO cannot be rejected; use a return or correction workflow';
 end if;
 v_number:=nullif(trim(coalesce(v_request.do_no,'')),'');
 if exists(select 1 from public.stock_movements sm
   where sm.delivery_request_id=v_request.id
      or sm.delivery_request_item_id in (
        select dri.id from public.delivery_request_items dri where dri.delivery_request_id=v_request.id
      )
      or (v_number is not null and
         (sm.delivery_order_no=v_number or
          (sm.reference_no=v_number and sm.movement_type='sale_delivery')))
 ) then
    raise exception 'DO already has Stock OUT history. Use a formal stock correction, not rejection.';
 end if;
 if exists(select 1 from public.stock_action_requests r
   where r.status in ('pending','approved') and (
     r.payload->>'delivery_request_id'=v_request.id::text
     or (v_number is not null and r.payload->>'delivery_order_no'=v_number)
     or r.payload->>'delivery_request_item_id' in (
       select dri.id::text from public.delivery_request_items dri
       where dri.delivery_request_id=v_request.id)
   )
 ) then
   raise exception 'Resolve the pending/approved Stock OUT approval before rejecting the DO';
 end if;
 update public.delivery_requests
  set status='cancelled',cancelled_by=auth.uid(),cancelled_at=now(),updated_at=now()
  where id=v_request.id;
 insert into public.delivery_request_rejection_audit(delivery_request_id,do_no,reason,rejected_by)
 values(v_request.id,v_number,left(v_reason,1000),auth.uid());
 return true;
end $function$;
CREATE OR REPLACE FUNCTION public.get_delivery_order_number(p_delivery_request_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
declare
  v_no text;
  v_role text:=public.current_app_role();
begin
  if v_role not in ('sales','manager','admin','super_admin','stock_controller') then
    raise exception 'Access denied';
  end if;

  select dr.do_no into v_no
  from public.delivery_requests dr
  join public.sales_orders so on so.id=dr.sales_order_id
  where dr.id=p_delivery_request_id
    and (
      v_role in ('manager','admin','super_admin','stock_controller')
      or so.sales_rep_id=auth.uid()
      or so.created_by=auth.uid()
    );

  if v_no is null then raise exception 'Delivery Order not found or access denied'; end if;
  return v_no;
end;
$function$;
CREATE OR REPLACE FUNCTION public.release_sales_stock_do(p_delivery_request_item_id uuid, p_qty numeric, p_location_id uuid, p_delivery_date date DEFAULT CURRENT_DATE, p_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
declare
  v_req public.delivery_requests%rowtype;
  v_req_item public.delivery_request_items%rowtype;
  v_already numeric:=0;
  v_movement uuid;
  v_all_done boolean;
  v_any_done boolean;
  v_pending public.stock_action_requests%rowtype;
  v_pending_sales uuid;
begin
  if not public.can_operate_inventory() then raise exception 'Stock Controller or Admin access required'; end if;
  if public.current_app_role()='stock_controller' then
    raise exception 'DO Stock OUT requires approval. Submit it for approval instead of releasing stock directly.';
  end if;
  if coalesce(p_qty,0)<=0 then raise exception 'Quantity must be greater than zero'; end if;
  if p_location_id is null then raise exception 'Stock location is required'; end if;

  select * into v_req_item
  from public.delivery_request_items
  where id=p_delivery_request_item_id
  for update;
  if not found then raise exception 'DO request item not found'; end if;

  select * into v_req
  from public.delivery_requests
  where id=v_req_item.delivery_request_id
  for update;
  if not found then raise exception 'DO request not found'; end if;
  if v_req.status='cancelled' then raise exception 'DO request is cancelled'; end if;
  if nullif(trim(coalesce(v_req.do_no,'')),'') is null then raise exception 'Assign the DO number before Stock OUT'; end if;

  perform pg_advisory_xact_lock(hashtextextended('stock-approval:sales:'||v_req_item.sales_order_item_id::text,0));

  select r.id into v_pending_sales
  from public.stock_action_requests r
  where r.status='pending'
    and r.action_type='sales_delivery'
    and r.payload->>'sales_order_item_id'=v_req_item.sales_order_item_id::text
  order by r.requested_at
  limit 1
  for update;

  if v_pending_sales is not null then
    raise exception 'A Customer Stock OUT approval is already pending for this Sales item. Review it before using DO Stock OUT.';
  end if;

  select r.* into v_pending
  from public.stock_action_requests r
  where r.status='pending'
    and r.action_type='do_delivery'
    and r.payload->>'delivery_request_item_id'=v_req_item.id::text
  order by r.requested_at
  limit 1
  for update;

  if v_pending.id is not null then
    if nullif(v_pending.payload->>'qty','')::numeric<>p_qty
       or coalesce(v_pending.payload->>'location_id','')<>p_location_id::text then
      raise exception 'A DO Stock OUT approval is already pending for this item. Review it before posting a different Stock OUT.';
    end if;
  end if;

  select coalesce(sum(qty),0)::numeric into v_already
  from public.stock_movements
  where affects_balance=true
    and movement_type='sale_delivery'
    and delivery_request_item_id=p_delivery_request_item_id;

  if v_already>=v_req_item.requested_qty-0.0001 then
    raise exception 'This DO item is already fully delivered. No Stock OUT is needed.';
  end if;

  if v_already+p_qty>v_req_item.requested_qty+0.0001 then
    raise exception 'Release quantity exceeds DO remaining quantity. Remaining: %',greatest(v_req_item.requested_qty-v_already,0);
  end if;

  perform set_config('app.stock_do_release','1',true);
  v_movement:=public.release_sales_stock(
    v_req_item.sales_order_item_id,
    p_qty,
    p_location_id,
    p_delivery_date,
    p_note
  );
  perform set_config('app.stock_do_release','',true);

  update public.stock_movements
  set delivery_request_id=v_req.id,
      delivery_request_item_id=v_req_item.id,
      delivery_order_no=v_req.do_no
  where id=v_movement;

  select not exists(
    select 1
    from public.delivery_request_items x
    left join lateral (
      select coalesce(sum(m.qty),0)::numeric delivered
      from public.stock_movements m
      where m.affects_balance=true
        and m.movement_type='sale_delivery'
        and m.delivery_request_item_id=x.id
    ) d on true
    where x.delivery_request_id=v_req.id
      and d.delivered+0.0001<x.requested_qty
  ) into v_all_done;

  select exists(
    select 1 from public.stock_movements m
    where m.delivery_request_id=v_req.id
      and m.affects_balance=true
      and m.movement_type='sale_delivery'
  ) into v_any_done;

  update public.delivery_requests
  set status=case when v_all_done then 'delivered' when v_any_done then 'partially_delivered' else 'do_assigned' end,
      updated_at=now()
  where id=v_req.id;

  if v_pending.id is not null then
    update public.stock_action_requests
    set status='approved',
        reviewed_by=auth.uid(),
        reviewed_at=now(),
        reviewer_note=coalesce(reviewer_note,'Approved through direct DO Stock OUT'),
        applied_movement_id=v_movement,
        updated_at=now()
    where id=v_pending.id and status='pending';
  end if;

  return v_movement;
end;
$function$;
alter table delivery_requests add column requested_at timestamptz default now();
alter table sales_orders add column sales_rep_name_snapshot text;
alter table sales_order_items add column product_code_snapshot text,add column item_name_snapshot text,add column image_url_snapshot text,add column line_position integer,add column created_at timestamptz default now(),add column inventory_tracking_enabled boolean default true,add column source_type text default 'stock',add column notes text;
alter table stock_movements add column movement_date date default current_date;
create table customers(id uuid primary key,name text,phone text,address text);
create table product_catalog(id uuid primary key,code text,item_name text,image_url text,description text);
insert into customers values('00000000-0000-0000-0000-000000000001','Synthetic customer','','');
insert into product_catalog values('00000000-0000-0000-0000-000000000050','MODEL','Synthetic product','','');
create function public.can_view_inventory() returns boolean language sql stable as $$select true$$;
CREATE OR REPLACE FUNCTION public.get_sales_order_do_request_status(p_sales_order_id uuid)
 RETURNS TABLE(sales_order_item_id uuid, product_id uuid, product_code text, item_name text, image_url text, sold_qty numeric, requested_qty numeric, direct_delivered_qty numeric, historical_delivered_qty numeric, cancelled_qty numeric, available_do_qty numeric, fulfillment_status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
declare
  v_role text:=public.current_app_role();
  v_order public.sales_orders%rowtype;
begin
  if v_role not in ('sales','manager','admin','super_admin') then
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
    greatest(
      i.qty
      - coalesce(dr.requested_qty,0)
      - coalesce(dd.delivered_qty,0)
      - public.historical_customer_delivery_qty(i.id)
      - coalesce(cx.cancelled_qty,0),
      0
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
$function$
;
create schema do_private;