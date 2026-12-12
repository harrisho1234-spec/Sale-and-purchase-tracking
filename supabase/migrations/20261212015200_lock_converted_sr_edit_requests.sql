-- Lock source SR edits once an official TK/RK was issued; leave invoice and fulfillment paths intact.
create or replace function public.converted_sr_edit_document(p_order_id uuid)
returns text language sql stable security definer set search_path = public, pg_temp as $guard$
  select coalesce(
    (select ip.invoice_no
       from public.sales_sr_invoice_parts ip
       where ip.status='issued' and upper(btrim(coalesce(ip.invoice_no,''))) ~ '^(TK|RK)[-_]?[0-9]'
         and (ip.sales_order_id=p_order_id or exists(select 1 from public.sales_sr_invoice_sources l
                where l.invoice_part_id=ip.id and l.sales_order_id=p_order_id))
       order by ip.issued_at nulls last, ip.id limit 1),
    (select doc.no from public.sales_orders so
     cross join lateral (select coalesce(nullif(btrim(so.sales_invoice_no),''),nullif(btrim(so.invoice_no),''),btrim(so.order_no)) no) doc
     where so.id=p_order_id
       and (coalesce(so.sales_flow_type,'')='pre_order' or coalesce(so.order_type,'')='pre_order'
            or upper(btrim(coalesce(so.sr_no,''))) like 'SR%' or upper(btrim(coalesce(so.order_no,''))) like 'SR%')
       and (so.invoice_request_status='issued' or so.invoice_issued_at is not null)
       and upper(coalesce(doc.no,'')) ~ '^(TK|RK)[-_]?[0-9]')
  );
$guard$;
revoke execute on function public.converted_sr_edit_document(uuid) from public, anon, authenticated, service_role;

create or replace function public.get_sales_order_sr_edit_lock(p_order_id uuid)
returns text language sql stable security definer set search_path = public, pg_temp as $guard$
  select case when auth.uid() is not null and public.can_view_sales_order(p_order_id)
    then public.converted_sr_edit_document(p_order_id) else null end;
$guard$;
revoke execute on function public.get_sales_order_sr_edit_lock(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_sales_order_sr_edit_lock(uuid) to authenticated;

create or replace function public.assert_source_sr_editable(p_order_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $guard$
declare
  v_invoice text;
begin
  perform 1 from public.sales_orders where id=p_order_id for update;
  v_invoice:=public.converted_sr_edit_document(p_order_id);
  if v_invoice is not null then
    raise exception 'SR is locked because TK/RK invoice % has been issued. Use the invoice workflow for corrections.', v_invoice;
  end if;
end
$guard$;
revoke execute on function public.assert_source_sr_editable(uuid) from public, anon, authenticated, service_role;

-- Apply to ordinary direct browser edits; operational/fulfillment writes and
-- existing controlled definer workflows are not routed through this guard.
create or replace function public.guard_direct_converted_sr_edit()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $guard$
begin
  if current_setting('role',true)='authenticated' then
    -- SECURITY DEFINER cannot distinguish an originating definer caller via
    -- current_user here, so the attached trigger WHEN handles that distinction.
    if TG_TABLE_NAME='sales_orders' then
      if row(OLD.order_no,OLD.invoice_no,OLD.sr_no,OLD.customer_id,OLD.order_date,OLD.sales_rep_id,OLD.order_discount,OLD.notes,OLD.sales_category,OLD.currency,OLD.order_type,OLD.sales_flow_type)
         is distinct from row(NEW.order_no,NEW.invoice_no,NEW.sr_no,NEW.customer_id,NEW.order_date,NEW.sales_rep_id,NEW.order_discount,NEW.notes,NEW.sales_category,NEW.currency,NEW.order_type,NEW.sales_flow_type) then
        perform public.assert_source_sr_editable(OLD.id);
      end if;
    elsif TG_OP='UPDATE' then
      if row(OLD.sales_order_id,OLD.product_id,OLD.product_code_snapshot,OLD.item_name_snapshot,OLD.line_kind,OLD.qty,OLD.unit_price,OLD.discount_amount,OLD.line_total,OLD.notes)
         is distinct from row(NEW.sales_order_id,NEW.product_id,NEW.product_code_snapshot,NEW.item_name_snapshot,NEW.line_kind,NEW.qty,NEW.unit_price,NEW.discount_amount,NEW.line_total,NEW.notes) then
        perform public.assert_source_sr_editable(OLD.sales_order_id);
        if NEW.sales_order_id is distinct from OLD.sales_order_id then
          perform public.assert_source_sr_editable(NEW.sales_order_id);
        end if;
      end if;
    elsif TG_OP='INSERT' then
      perform public.assert_source_sr_editable(NEW.sales_order_id);
    else
      perform public.assert_source_sr_editable(OLD.sales_order_id);
    end if;
  end if;
  if TG_OP='DELETE' then return OLD; end if;
  return NEW;
end
$guard$;
revoke execute on function public.guard_direct_converted_sr_edit() from public, anon, authenticated, service_role;

create trigger sales_orders_guard_direct_converted_sr_edit before update
on public.sales_orders for each row when (current_user='authenticated') execute function public.guard_direct_converted_sr_edit();
create trigger sales_order_items_guard_direct_converted_sr_edit before insert or update or delete
on public.sales_order_items for each row when (current_user='authenticated') execute function public.guard_direct_converted_sr_edit();

CREATE OR REPLACE FUNCTION public.submit_sales_order_edit_request(p_order_id uuid, p_requested_order jsonb, p_requested_items jsonb, p_request_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
declare
  v_id uuid;
  v_item jsonb;
  v_item_id uuid;
begin
  if public.current_app_role()<>'sales' then
    raise exception 'Only Sales users submit edit requests through this workflow';
  end if;

  if not public.can_edit_sales_order(p_order_id) then
    raise exception 'You do not have edit access to this order';
  end if;

  perform public.assert_source_sr_editable(p_order_id);

  if p_requested_order is null
     or p_requested_items is null
     or jsonb_typeof(p_requested_items)<>'array'
     or jsonb_array_length(p_requested_items)=0 then
    raise exception 'Order edit request must include at least one item';
  end if;

  if exists(
    select 1
    from public.sales_order_edit_requests
    where sales_order_id=p_order_id and status='pending'
  ) then
    raise exception 'This order already has a pending edit request';
  end if;

  for v_item in select value from jsonb_array_elements(p_requested_items)
  loop
    if coalesce((v_item->>'qty')::numeric,0)<=0 then
      raise exception 'Item quantity must be greater than zero';
    end if;
    if coalesce((v_item->>'unit_price')::numeric,0)<0
       or coalesce((v_item->>'discount_amount')::numeric,0)<0 then
      raise exception 'Item price and discount cannot be negative';
    end if;
    if coalesce(v_item->>'line_kind','product')<>'service'
       and nullif(v_item->>'product_id','') is null then
      raise exception 'A product item must have a product selected';
    end if;

    v_item_id:=nullif(v_item->>'id','')::uuid;
    if v_item_id is not null
       and not exists(
         select 1 from public.sales_order_items
         where id=v_item_id and sales_order_id=p_order_id
       ) then
      raise exception 'One requested item does not belong to this order';
    end if;
  end loop;

  insert into public.sales_order_edit_requests(
    sales_order_id,requested_by,request_note,
    original_order,original_items,requested_order,requested_items
  )
  values(
    p_order_id,auth.uid(),nullif(trim(coalesce(p_request_note,'')),''),
    public.sales_order_edit_order_snapshot(p_order_id),
    public.sales_order_edit_items_snapshot(p_order_id),
    p_requested_order,p_requested_items
  )
  returning id into v_id;

  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.submit_accountant_sales_order_edit_request(p_order_id uuid, p_requested_order jsonb, p_requested_items jsonb, p_request_note text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
declare
  v_id uuid;
  v_item jsonb;
  v_item_id uuid;
begin
  if public.current_app_role()<>'accountant' then
    raise exception 'Accountant access required';
  end if;

  if not public.can_view_sales_order(p_order_id) then
    raise exception 'You do not have view access to this order';
  end if;

  perform public.assert_source_sr_editable(p_order_id);

  if p_requested_order is null
     or p_requested_items is null
     or jsonb_typeof(p_requested_items)<>'array'
     or jsonb_array_length(p_requested_items)=0 then
    raise exception 'Order edit request must include at least one item';
  end if;

  if exists(
    select 1 from public.sales_order_edit_requests
    where sales_order_id=p_order_id and status='pending'
  ) then
    raise exception 'This order already has a pending edit request';
  end if;

  for v_item in select value from jsonb_array_elements(p_requested_items)
  loop
    if coalesce((v_item->>'qty')::numeric,0)<=0 then
      raise exception 'Item quantity must be greater than zero';
    end if;
    if coalesce((v_item->>'unit_price')::numeric,0)<0
       or coalesce((v_item->>'discount_amount')::numeric,0)<0 then
      raise exception 'Item price and discount cannot be negative';
    end if;
    if coalesce(v_item->>'line_kind','product')<>'service'
       and nullif(v_item->>'product_id','') is null then
      raise exception 'A product item must have a product selected';
    end if;

    v_item_id:=nullif(v_item->>'id','')::uuid;
    if v_item_id is not null
       and not exists(
         select 1 from public.sales_order_items
         where id=v_item_id and sales_order_id=p_order_id
       ) then
      raise exception 'One requested item does not belong to this order';
    end if;
  end loop;

  insert into public.sales_order_edit_requests(
    sales_order_id,requested_by,request_note,
    original_order,original_items,requested_order,requested_items
  )
  values(
    p_order_id,auth.uid(),nullif(trim(coalesce(p_request_note,'')),''),
    public.sales_order_edit_order_snapshot(p_order_id),
    public.sales_order_edit_items_snapshot(p_order_id),
    p_requested_order,p_requested_items
  )
  returning id into v_id;

  return v_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.review_sales_order_edit_request(p_request_id uuid, p_action text, p_review_note text DEFAULT NULL::text, p_final_order jsonb DEFAULT NULL::jsonb, p_final_items jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
declare
  v_req public.sales_order_edit_requests%rowtype;
  v_order public.sales_orders%rowtype;
  v_role text;
  v_final_order jsonb;
  v_final_items jsonb;
  v_item jsonb;
  v_item_id uuid;
  v_current public.sales_order_items%rowtype;
  v_subtotal numeric := 0;
  v_discount numeric := 0;
  v_total numeric := 0;
  v_paid numeric := 0;
  v_returned_qty numeric := 0;
  v_allocated_qty numeric := 0;
  v_doc text;
  v_type text;
  v_flow text;
  v_links_removed integer := 0;
  v_rows_removed integer := 0;
  v_old_qty numeric;
  v_product_changed boolean;
  v_inserted_ids uuid[] := ARRAY[]::uuid[];
begin
  v_role:=public.current_app_role();
  if v_role not in ('manager','admin','super_admin') then
    raise exception 'Manager, Admin or Super Admin access required';
  end if;

  select * into v_req
  from public.sales_order_edit_requests
  where id=p_request_id
  for update;

  if not found then raise exception 'Edit request not found'; end if;
  if v_req.status<>'pending' then raise exception 'This edit request is no longer pending'; end if;
  if not public.can_view_sales_order(v_req.sales_order_id) then
    raise exception 'You cannot review this order';
  end if;

  if p_action='reject' then
    update public.sales_order_edit_requests
    set status='rejected',
        reviewed_by=auth.uid(),
        reviewed_at=now(),
        review_note=nullif(trim(coalesce(p_review_note,'')),''),
        updated_at=now()
    where id=p_request_id;

    return jsonb_build_object('status','rejected','request_id',p_request_id);
  end if;

  if p_action<>'approve' then
    raise exception 'Action must be approve or reject';
  end if;

  select * into v_order
  from public.sales_orders
  where id=v_req.sales_order_id
  for update;

  if not found then raise exception 'Sales order not found'; end if;
  perform public.assert_source_sr_editable(v_order.id);

  if public.sales_order_edit_order_snapshot(v_req.sales_order_id)
       is distinct from v_req.original_order
     or public.sales_order_edit_items_snapshot(v_req.sales_order_id)
       is distinct from v_req.original_items then
    raise exception 'The live order changed after this request was submitted. Reject this request and ask Sales to submit a new edit.';
  end if;



  v_final_order:=coalesce(p_final_order,v_req.requested_order);
  v_final_items:=coalesce(p_final_items,v_req.requested_items);

  if v_final_order is null
     or v_final_items is null
     or jsonb_typeof(v_final_items)<>'array'
     or jsonb_array_length(v_final_items)=0 then
    raise exception 'Approved order must contain at least one item';
  end if;

  for v_item in select value from jsonb_array_elements(v_final_items)
  loop
    if coalesce((v_item->>'qty')::numeric,0)<=0 then
      raise exception 'Item quantity must be greater than zero';
    end if;
    if coalesce((v_item->>'unit_price')::numeric,0)<0
       or coalesce((v_item->>'discount_amount')::numeric,0)<0 then
      raise exception 'Item price and discount cannot be negative';
    end if;
    if coalesce(v_item->>'line_kind','product')<>'service'
       and nullif(v_item->>'product_id','') is null then
      raise exception 'A product item must have a product selected';
    end if;

    v_item_id:=nullif(v_item->>'id','')::uuid;
    if v_item_id is not null then
      select * into v_current
      from public.sales_order_items
      where id=v_item_id
        and sales_order_id=v_req.sales_order_id
      for update;

      if not found then
        raise exception 'One approved item does not belong to this order';
      end if;

      select coalesce(sum(ri.qty),0)
      into v_returned_qty
      from public.sales_return_items ri
      join public.sales_returns r on r.id=ri.sales_return_id
      where ri.sales_order_item_id=v_item_id
        and r.status<>'cancelled';

      if coalesce((v_item->>'qty')::numeric,0)+0.0001 < v_returned_qty then
        raise exception 'Item % cannot be reduced below already-returned quantity %',
          coalesce(v_current.product_code_snapshot,v_current.item_name_snapshot,'item'),
          v_returned_qty;
      end if;

      select coalesce(sum(fl.qty_allocated),0)
      into v_allocated_qty
      from public.fulfillment_links fl
      where fl.sales_order_item_id=v_item_id;

      v_product_changed :=
        coalesce(v_item->>'line_kind','product') is distinct from coalesce(v_current.line_kind,'product')
        or nullif(v_item->>'product_id','')::uuid is distinct from v_current.product_id;

      if v_allocated_qty>0
         and (
           v_product_changed
           or coalesce((v_item->>'qty')::numeric,0)+0.0001 < v_allocated_qty
         ) then
        delete from public.fulfillment_links
        where sales_order_item_id=v_item_id;
        get diagnostics v_rows_removed = row_count;
        v_links_removed:=v_links_removed+v_rows_removed;
      end if;
    end if;

    v_subtotal:=v_subtotal+greatest(
      coalesce((v_item->>'qty')::numeric,0)
        * coalesce((v_item->>'unit_price')::numeric,0)
      - coalesce((v_item->>'discount_amount')::numeric,0),
      0
    );
  end loop;

  v_discount:=greatest(coalesce((v_final_order->>'order_discount')::numeric,0),0);
  if v_discount>v_subtotal then v_discount:=v_subtotal; end if;
  v_total:=greatest(v_subtotal-v_discount,0);

  select coalesce(sum(p.amount),0)
  into v_paid
  from public.sales_payments p
  where p.sales_order_id=v_req.sales_order_id;

  if v_total+0.001<v_paid then
    raise exception 'Approved order total cannot be lower than payments already received (%)',v_paid;
  end if;

  v_flow:=coalesce(v_order.sales_flow_type,v_order.order_type);
  v_doc:=upper(regexp_replace(trim(coalesce(v_final_order->>'order_no','')),'\s+','','g'));
  if v_doc='' then raise exception 'Document number is required'; end if;

  if v_flow='pre_order' or v_order.order_type='pre_order' then
    if left(v_doc,2)<>'SR' then
      v_doc:='SR-'||regexp_replace(v_doc,'^[-:]+','','g');
    end if;
    update public.sales_orders
    set customer_id=(v_final_order->>'customer_id')::uuid,
        order_date=(v_final_order->>'order_date')::date,
        order_discount=v_discount,
        notes=nullif(v_final_order->>'notes',''),
        sales_category=case when lower(coalesce(v_final_order->>'sales_category','standard'))='project' then 'project' else 'standard' end,
        order_no=v_doc,
        sr_no=v_doc,
        updated_at=now()
    where id=v_req.sales_order_id;
  else
    v_type:=upper(coalesce(nullif(v_final_order->>'sales_invoice_type',''),'TK'));
    if v_type not in ('TK','RK') then
      raise exception 'Invoice type must be TK or RK';
    end if;
    if left(v_doc,2)<>v_type then
      v_doc:=v_type||regexp_replace(v_doc,'^[-:]+','','g');
    end if;
    update public.sales_orders
    set customer_id=(v_final_order->>'customer_id')::uuid,
        order_date=(v_final_order->>'order_date')::date,
        order_discount=v_discount,
        notes=nullif(v_final_order->>'notes',''),
        sales_category=case when lower(coalesce(v_final_order->>'sales_category','standard'))='project' then 'project' else 'standard' end,
        order_no=v_doc,
        invoice_no=v_doc,
        sales_invoice_no=v_doc,
        sales_invoice_type=v_type,
        updated_at=now()
    where id=v_req.sales_order_id;
  end if;

  for v_item in select value from jsonb_array_elements(v_final_items)
  loop
    v_item_id:=nullif(v_item->>'id','')::uuid;

    if v_item_id is not null then
      select * into v_current
      from public.sales_order_items
      where id=v_item_id
      for update;

      v_old_qty:=v_current.qty;

      update public.sales_order_items
      set line_kind=coalesce(v_item->>'line_kind','product'),
          product_id=nullif(v_item->>'product_id','')::uuid,
          product_code_snapshot=coalesce(v_item->>'product_code_snapshot',''),
          item_name_snapshot=coalesce(v_item->>'item_name_snapshot',''),
          image_url_snapshot=nullif(v_item->>'image_url_snapshot',''),
          product_class_snapshot=nullif(v_item->>'product_class_snapshot',''),
          product_type_snapshot=nullif(v_item->>'product_type_snapshot',''),
          qty=(v_item->>'qty')::numeric,
          unit_price=(v_item->>'unit_price')::numeric,
          discount_amount=(v_item->>'discount_amount')::numeric,
          source_type=coalesce(v_item->>'source_type',source_type),
          notes=nullif(v_item->>'notes',''),
          updated_at=now()
      where id=v_item_id;

      if v_old_qty is distinct from (v_item->>'qty')::numeric then
        delete from public.sales_item_status_quantities
        where sales_order_item_id=v_item_id;
      end if;
    else
      insert into public.sales_order_items(
        sales_order_id,line_kind,product_id,
        product_code_snapshot,item_name_snapshot,
        image_url_snapshot,product_class_snapshot,product_type_snapshot,
        qty,unit_price,discount_amount,source_type,
        fulfillment_status,notes
      )
      values(
        v_req.sales_order_id,
        coalesce(v_item->>'line_kind','product'),
        nullif(v_item->>'product_id','')::uuid,
        coalesce(v_item->>'product_code_snapshot',''),
        coalesce(v_item->>'item_name_snapshot',''),
        nullif(v_item->>'image_url_snapshot',''),
        nullif(v_item->>'product_class_snapshot',''),
        nullif(v_item->>'product_type_snapshot',''),
        (v_item->>'qty')::numeric,
        (v_item->>'unit_price')::numeric,
        (v_item->>'discount_amount')::numeric,
        coalesce(v_item->>'source_type',
          case when v_flow='pre_order' then 'pre_order' else 'stock' end),
        case
          when coalesce(v_item->>'line_kind','product')='service' then 'arrived'
          when v_flow='pre_order' then 'ordered'
          else 'arrived'
        end,
        nullif(v_item->>'notes','')
      ) returning id into v_item_id;
      v_inserted_ids := array_append(v_inserted_ids,v_item_id);
    end if;
  end loop;

  for v_current in
    select *
    from public.sales_order_items i
    where i.sales_order_id=v_req.sales_order_id
      and not (i.id = any(v_inserted_ids))
      and not exists(
        select 1
        from jsonb_array_elements(v_final_items) j
        where nullif(j->>'id','')::uuid=i.id
      )
  loop
    select coalesce(sum(ri.qty),0)
    into v_returned_qty
    from public.sales_return_items ri
    join public.sales_returns r on r.id=ri.sales_return_id
    where ri.sales_order_item_id=v_current.id
      and r.status<>'cancelled';

    if v_returned_qty>0 then
      raise exception 'Item % has Return/CN history and cannot be removed. Keep the item with quantity at least %.',
        coalesce(v_current.product_code_snapshot,v_current.item_name_snapshot,'item'),
        v_returned_qty;
    end if;

    delete from public.fulfillment_links
    where sales_order_item_id=v_current.id;
    get diagnostics v_rows_removed = row_count;
    v_links_removed:=v_links_removed+v_rows_removed;

    delete from public.sales_order_items
    where id=v_current.id;
  end loop;

  update public.sales_order_edit_requests
  set status='approved',
      reviewed_by=auth.uid(),
      reviewed_at=now(),
      review_note=nullif(trim(coalesce(p_review_note,'')),''),
      applied_order=public.sales_order_edit_order_snapshot(v_req.sales_order_id),
      applied_items=public.sales_order_edit_items_snapshot(v_req.sales_order_id),
      updated_at=now()
  where id=p_request_id;

  return jsonb_build_object(
    'status','approved',
    'request_id',p_request_id,
    'sales_order_id',v_req.sales_order_id,
    'document_no',v_doc,
    'order_total',v_total,
    'po_links_removed',v_links_removed
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.super_admin_update_sales_invoice(p_order_id uuid, p_order jsonb, p_items jsonb DEFAULT '[]'::jsonb, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_order public.sales_orders%rowtype;
  v_old jsonb;
  v_new jsonb;
  v_item jsonb;
  v_item_id uuid;
  v_existing public.sales_order_items%rowtype;
  v_has_return boolean;
  v_actor_email text;
begin
  if not (public.is_super_admin() or public.current_app_role() = 'admin') then
    raise exception 'Admin or Super Admin only' using errcode = '42501';
  end if;

  if coalesce(btrim(p_reason),'') = '' then
    raise exception 'Correction reason is required';
  end if;

  if p_order is null or jsonb_typeof(p_order) <> 'object' then
    raise exception 'Invalid invoice data';
  end if;

  if p_items is not null and jsonb_typeof(p_items) <> 'array' then
    raise exception 'Invalid invoice item data';
  end if;

  select *
  into v_order
  from public.sales_orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Invoice not found' using errcode = 'P0002';
  end if;

  perform public.assert_source_sr_editable(v_order.id);

  select email
  into v_actor_email
  from public.app_users
  where user_id = auth.uid();

  select jsonb_build_object(
    'order', to_jsonb(v_order),
    'items', coalesce((
      select jsonb_agg(to_jsonb(i) order by i.created_at, i.id)
      from public.sales_order_items i
      where i.sales_order_id = p_order_id
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(to_jsonb(p) order by p.created_at, p.id)
      from public.sales_payments p
      where p.sales_order_id = p_order_id
    ), '[]'::jsonb),
    'returns', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.created_at, r.id)
      from public.sales_returns r
      where r.sales_order_id = p_order_id
    ), '[]'::jsonb)
  )
  into v_old;

  if (p_order ? 'order_no') and coalesce(btrim(p_order->>'order_no'),'') = '' then
    raise exception 'Order number cannot be blank';
  end if;

  update public.sales_orders
  set
    order_no = case
      when p_order ? 'order_no' then btrim(p_order->>'order_no')
      else order_no
    end,
    invoice_no = case
      when p_order ? 'invoice_no' then nullif(btrim(p_order->>'invoice_no'),'')
      else invoice_no
    end,
    customer_id = case
      when p_order ? 'customer_id' then (p_order->>'customer_id')::uuid
      else customer_id
    end,
    order_date = case
      when p_order ? 'order_date' then (p_order->>'order_date')::date
      else order_date
    end,
    order_type = case
      when p_order ? 'order_type' then p_order->>'order_type'
      else order_type
    end,
    status = case
      when p_order ? 'status' then p_order->>'status'
      else status
    end,
    order_discount = case
      when p_order ? 'order_discount' then greatest(coalesce((p_order->>'order_discount')::numeric,0),0)
      else order_discount
    end,
    notes = case
      when p_order ? 'notes' then nullif(p_order->>'notes','')
      else notes
    end,
    updated_at = now()
  where id = p_order_id;

  if p_items is not null then
    for v_item in
      select value from jsonb_array_elements(p_items)
    loop
      if coalesce(v_item->>'id','') = '' then
        raise exception 'Invoice item id is required';
      end if;

      v_item_id := (v_item->>'id')::uuid;

      select *
      into v_existing
      from public.sales_order_items
      where id = v_item_id
        and sales_order_id = p_order_id
      for update;

      if not found then
        raise exception 'Invoice item % does not belong to this invoice', v_item_id;
      end if;

      select exists (
        select 1
        from public.sales_return_items sri
        where sri.sales_order_item_id = v_item_id
      )
      into v_has_return;

      if v_has_return and (
        coalesce((v_item->>'qty')::numeric, v_existing.qty) <> v_existing.qty
        or coalesce((v_item->>'unit_price')::numeric, v_existing.unit_price) <> v_existing.unit_price
        or coalesce((v_item->>'discount_amount')::numeric, v_existing.discount_amount) <> v_existing.discount_amount
      ) then
        raise exception 'This item already has a Return/CN. Quantity, price, and discount can no longer be changed.';
      end if;

      update public.sales_order_items
      set
        qty = case
          when v_item ? 'qty' then greatest((v_item->>'qty')::numeric, 0.01)
          else qty
        end,
        unit_price = case
          when v_item ? 'unit_price' then greatest((v_item->>'unit_price')::numeric, 0)
          else unit_price
        end,
        discount_amount = case
          when v_item ? 'discount_amount' then greatest((v_item->>'discount_amount')::numeric, 0)
          else discount_amount
        end,
        source_type = case
          when v_item ? 'source_type' then v_item->>'source_type'
          else source_type
        end,
        fulfillment_status = case
          when v_item ? 'fulfillment_status' then v_item->>'fulfillment_status'
          else fulfillment_status
        end,
        notes = case
          when v_item ? 'notes' then nullif(v_item->>'notes','')
          else notes
        end,
        updated_at = now()
      where id = v_item_id
        and sales_order_id = p_order_id;
    end loop;
  end if;

  select jsonb_build_object(
    'order', to_jsonb(so),
    'items', coalesce((
      select jsonb_agg(to_jsonb(i) order by i.created_at, i.id)
      from public.sales_order_items i
      where i.sales_order_id = p_order_id
    ), '[]'::jsonb),
    'payments', coalesce((
      select jsonb_agg(to_jsonb(p) order by p.created_at, p.id)
      from public.sales_payments p
      where p.sales_order_id = p_order_id
    ), '[]'::jsonb),
    'returns', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.created_at, r.id)
      from public.sales_returns r
      where r.sales_order_id = p_order_id
    ), '[]'::jsonb)
  )
  into v_new
  from public.sales_orders so
  where so.id = p_order_id;

  insert into public.sales_invoice_admin_audit (
    sales_order_id, order_no, invoice_no, action,
    actor_user_id, actor_email, actor_role, reason, old_data, new_data
  )
  values (
    p_order_id,
    v_order.order_no,
    v_order.invoice_no,
    'edit',
    auth.uid(),
    v_actor_email,
    public.current_app_role(),
    nullif(btrim(coalesce(p_reason,'')),''),
    v_old,
    v_new
  );

  return jsonb_build_object(
    'ok', true,
    'sales_order_id', p_order_id,
    'action', 'edit'
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.delete_sales_order_item_safe(p_item_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_order_id uuid;
begin
  select sales_order_id into v_order_id
  from public.sales_order_items
  where id = p_item_id;

  if v_order_id is null then
    raise exception 'Sales order item not found';
  end if;

  if not public.can_edit_sales_order(v_order_id) then
    raise exception 'You do not have edit access to this order';
  end if;

  perform public.assert_source_sr_editable(v_order_id);

  if exists(select 1 from public.fulfillment_links where sales_order_item_id = p_item_id) then
    raise exception 'This item is linked to a supplier PO. Unlink it in Procurement before removing it.';
  end if;

  delete from public.sales_order_items where id = p_item_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.merge_sales_order_document(p_order_id uuid, p_customer_id uuid, p_expected_doc_no text, p_flow_type text, p_order_discount_add numeric DEFAULT 0, p_items jsonb DEFAULT '[]'::jsonb, p_payment_amount numeric DEFAULT 0, p_payment_date date DEFAULT CURRENT_DATE, p_payment_method text DEFAULT 'Deposit'::text, p_payment_note text DEFAULT 'Additional deposit from merged entry'::text)
 RETURNS TABLE(order_id uuid, item_count bigint, order_total numeric, amount_paid numeric, balance_due numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_role text := public.current_app_role();
  v_uid uuid := auth.uid();
  v_order public.sales_orders%rowtype;
  v_customer_assigned uuid;
  v_doc text := upper(regexp_replace(coalesce(p_expected_doc_no,''), '\s+', '', 'g'));
  v_existing_doc text;
  v_base_pos int;
  v_line_sum numeric;
  v_new_discount numeric;
  v_total numeric;
  v_paid numeric;
begin
  select * into v_order from public.sales_orders where id=p_order_id for update;
  if not found then raise exception 'Existing sales order not found.'; end if;

  select assigned_sales_id into v_customer_assigned from public.customers where id=v_order.customer_id;

  if v_role not in ('super_admin','admin','manager') and not (
    v_role='sales' and v_order.customer_id=p_customer_id and (v_order.sales_rep_id=v_uid or v_customer_assigned=v_uid)
  ) then
    raise exception 'You do not have permission to merge into this order.';
  end if;

  if v_order.customer_id is distinct from p_customer_id then raise exception 'The existing document belongs to a different customer.'; end if;
  if v_order.status='cancelled' then raise exception 'Cannot merge into a cancelled order.'; end if;

  perform public.assert_source_sr_editable(v_order.id);

  v_existing_doc := upper(regexp_replace(coalesce(v_order.invoice_no,v_order.sr_no,v_order.order_no,v_order.sales_invoice_no,''), '\s+', '', 'g'));
  if v_doc='' or v_existing_doc<>v_doc then raise exception 'Document number changed. Please check again before merging.'; end if;
  -- Merging normal TK/RK copies into an already issued SR invoice would
  -- silently alter amounts/products on the wrong document. Block it server-side.
  if exists(select 1 from public.sales_sr_invoice_parts h
    where upper(btrim(h.invoice_no))=v_doc and h.status in ('pending','issued'))
  then
    raise exception 'TK/RK % already belongs to an SR conversion. Open the source SR and linked invoice; do not merge into a separate order.',v_doc;
  end if;

  if p_flow_type='pre_order' and coalesce(v_order.sales_flow_type,'')<>'pre_order' and coalesce(v_order.order_type,'')<>'pre_order' then
    raise exception 'Cannot merge a pre-order entry into a stock-sale document.';
  end if;
  if p_flow_type='stock_sale' and (coalesce(v_order.sales_flow_type,'')='pre_order' or coalesce(v_order.order_type,'')='pre_order') then
    raise exception 'Cannot merge a stock-sale entry into an SR pre-order document.';
  end if;

  if coalesce(p_order_discount_add,0)<0 then raise exception 'Order discount cannot be negative.'; end if;
  if coalesce(p_payment_amount,0)<0 then raise exception 'Payment amount cannot be negative.'; end if;
  if jsonb_typeof(coalesce(p_items,'[]'::jsonb))<>'array' then raise exception 'Items payload must be an array.'; end if;
  if jsonb_array_length(coalesce(p_items,'[]'::jsonb))=0 then raise exception 'Add at least one item to merge.'; end if;

  if exists (
    select 1 from jsonb_array_elements(p_items) x
    where coalesce((x->>'qty')::numeric,0)<=0
       or coalesce((x->>'unit_price')::numeric,-1)<0
       or coalesce((x->>'discount_amount')::numeric,-1)<0
  ) then raise exception 'Please check item quantity, price and discount.'; end if;

  select greatest(coalesce(max(line_position),0),count(*)::int) into v_base_pos
  from public.sales_order_items where sales_order_id=p_order_id;

  insert into public.sales_order_items(
    sales_order_id,product_id,product_code_snapshot,item_name_snapshot,image_url_snapshot,
    qty,unit_price,discount_amount,source_type,fulfillment_status,notes,line_position
  )
  select
    p_order_id,
    nullif(x.item->>'product_id','')::uuid,
    nullif(x.item->>'product_code_snapshot',''),
    nullif(x.item->>'item_name_snapshot',''),
    nullif(x.item->>'image_url_snapshot',''),
    (x.item->>'qty')::numeric,
    (x.item->>'unit_price')::numeric,
    coalesce((x.item->>'discount_amount')::numeric,0),
    coalesce(nullif(x.item->>'source_type',''),case when p_flow_type='pre_order' then 'pre_order' else 'stock' end),
    coalesce(nullif(x.item->>'fulfillment_status',''),case when p_flow_type='pre_order' then 'pending' else 'ready' end),
    nullif(x.item->>'notes',''),
    v_base_pos + x.ord::int
  from jsonb_array_elements(p_items) with ordinality as x(item,ord);

  update public.sales_orders
  set order_discount=coalesce(order_discount,0)+coalesce(p_order_discount_add,0), updated_at=now()
  where id=p_order_id;

  select coalesce(sum(line_total),0) into v_line_sum from public.sales_order_items where sales_order_id=p_order_id;
  select coalesce(order_discount,0) into v_new_discount from public.sales_orders where id=p_order_id;
  if v_new_discount>v_line_sum then raise exception 'Total order discount cannot exceed the item subtotal.'; end if;

  select coalesce(order_total,0),coalesce(amount_paid,0) into v_total,v_paid from public.sales_order_summary where id=p_order_id;
  if coalesce(p_payment_amount,0)>greatest(v_total-v_paid,0)+0.001 then
    raise exception 'Additional payment cannot exceed the remaining balance after the merged items are added.';
  end if;

  if coalesce(p_payment_amount,0)>0 then
    insert into public.sales_payments(sales_order_id,payment_date,amount,method,notes,received_by)
    values(p_order_id,coalesce(p_payment_date,current_date),p_payment_amount,coalesce(nullif(trim(p_payment_method),''),'Deposit'),coalesce(nullif(trim(p_payment_note),''),'Additional deposit from merged entry'),v_uid);
  end if;

  return query
  select s.id,
         (select count(*) from public.sales_order_items soi where soi.sales_order_id=s.id)::bigint,
         coalesce(s.order_total,0)::numeric,
         coalesce(s.amount_paid,0)::numeric,
         coalesce(s.balance_due,0)::numeric
  from public.sales_order_summary s where s.id=p_order_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.review_sr_split_invoice(p_request_id uuid, p_approve boolean, p_note text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
declare v_h public.sales_sr_invoice_parts%rowtype; v_o public.sales_orders%rowtype;
 v_qty_bad integer; v_total numeric;
begin
 if public.current_app_role() not in ('manager','admin','super_admin')
   or not public.current_user_has_permission('sales_orders.convert_approve') then
  raise exception 'Sales Manager/Admin conversion approval required';
 end if;
 select * into v_h from public.sales_sr_invoice_parts where id=p_request_id for update;
 if not found or v_h.status<>'pending' then raise exception 'Split invoice request is no longer pending'; end if;
 if v_h.requested_by=auth.uid() then raise exception 'Cannot approve own request'; end if;
 -- Serialize the issued-state boundary with edits on all SRs in this invoice.
 perform so.id from public.sales_orders so
   where so.id=v_h.sales_order_id or exists(select 1 from public.sales_sr_invoice_sources src
     where src.invoice_part_id=v_h.id and src.sales_order_id=so.id)
   order by so.id for update;
 select * into v_o from public.sales_orders where id=v_h.sales_order_id;
 if v_o.sales_flow_type<>'pre_order' or v_o.status='cancelled' or v_o.sales_invoice_no is not null then
  raise exception 'SR is no longer eligible for additional invoicing';
 end if;
 if exists(select 1 from public.sales_sr_invoice_sources src join public.sales_orders linked on linked.id=src.sales_order_id where src.invoice_part_id=v_h.id and (linked.customer_id is distinct from v_o.customer_id or linked.currency is distinct from v_o.currency or linked.status='cancelled' or linked.sales_invoice_no is not null)) then raise exception 'Linked SRs must stay active with the same customer and currency'; end if;
 if p_approve then
  if exists(select 1 from public.sales_orders so where upper(btrim(coalesce(so.invoice_no,'')))=upper(v_h.invoice_no)
     or upper(btrim(coalesce(so.sales_invoice_no,'')))=upper(v_h.invoice_no)
     or upper(btrim(coalesce(so.order_no,'')))=upper(v_h.invoice_no)
     or upper(btrim(coalesce(so.sr_no,'')))=upper(v_h.invoice_no)) then
     raise exception 'Invoice number already in use';
  end if;
  select count(*) into v_qty_bad from public.sales_sr_invoice_part_lines l
   left join public.sales_order_items i on i.id=l.sales_order_item_id
   left join public.item_tracking it on it.sales_order_item_id=i.id
   where l.invoice_part_id=v_h.id and
   (not exists(select 1 from public.sales_sr_invoice_sources src where src.invoice_part_id=v_h.id and src.sales_order_id=i.sales_order_id)
      or lower(coalesce(it.status,i.fulfillment_status,'ordered')) not in ('arrived','ready','delivered')
      or l.qty>i.qty);
  if v_qty_bad>0 then raise exception 'One or more SR items are no longer valid/ready'; end if;
  if exists(
   select 1 from public.sales_sr_invoice_part_lines il
   join public.sales_order_items si on si.id=il.sales_order_item_id
   where il.invoice_part_id=v_h.id
    and (select coalesce(sum(l.qty),0) from public.sales_sr_invoice_part_lines l
         join public.sales_sr_invoice_parts h on h.id=l.invoice_part_id
         where l.sales_order_item_id=si.id and h.status in ('pending','issued'))>si.qty
  ) then raise exception 'SR item has more than total quantity allocated to invoices'; end if;
  perform public.finalize_sr_invoice_free_gifts(p_request_id);
  update public.sales_sr_invoice_parts
     set status='issued',reviewed_by=auth.uid(),reviewed_at=now(),issued_at=now(),
         review_note=nullif(left(btrim(coalesce(p_note,'')),2000),'')
     where id=v_h.id;
  insert into public.sales_document_events(sales_order_id,event_type,document_no,note,actor_user_id,metadata)
   values(v_h.sales_order_id,'invoice_issued',v_h.invoice_no,p_note,auth.uid(),
     jsonb_build_object('split_invoice_id',v_h.id,'invoice_type',v_h.invoice_type,
      'sales_category',v_h.sales_category,'total',v_h.invoice_total,
      'partial',true,'no_duplicate_sales_booking',true));
 else
  update public.sales_sr_invoice_parts
    set status='rejected',reviewed_by=auth.uid(),reviewed_at=now(),
        review_note=nullif(left(btrim(coalesce(p_note,'')),2000),'')
    where id=v_h.id;
 end if;
 if p_approve then
 insert into public.sales_document_events(sales_order_id,event_type,document_no,note,actor_user_id,metadata)
 select src.sales_order_id,'invoice_issued',v_h.invoice_no,p_note,auth.uid(),jsonb_build_object('split_invoice_id',v_h.id,'consolidated',true,'primary_sr_id',v_h.sales_order_id)
 from public.sales_sr_invoice_sources src where src.invoice_part_id=v_h.id and src.sales_order_id<>v_h.sales_order_id;
 end if;
return case when p_approve then 'issued' else 'rejected' end;
end
$function$;
notify pgrst, 'reload schema';
