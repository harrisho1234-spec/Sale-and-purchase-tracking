CREATE OR REPLACE FUNCTION public.create_sales_return_multi(p_sales_order_ids uuid[], p_cn_no text, p_return_date date, p_action text, p_reason text, p_notes text, p_items jsonb)
 RETURNS TABLE(return_id uuid, cn_no text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_temp'
AS $function$
declare
  v_return_id uuid;
  v_customer_id uuid;
  v_order_id uuid;
  v_primary_order_id uuid;
  v_order_customer uuid;
  v_cn text;
  v_cn_prefix text;
  v_cn_sequence numeric;
  v_item jsonb;
  v_item_id uuid;
  v_qty numeric;
  v_original public.sales_order_items%rowtype;
  v_existing_returned numeric;
  v_count integer := 0;
  v_orders uuid[];
begin
  select array_agg(distinct x)
  into v_orders
  from unnest(coalesce(p_sales_order_ids,array[]::uuid[])) x
  where x is not null;

  if coalesce(array_length(v_orders,1),0)=0 then
    raise exception 'Select at least one original invoice';
  end if;

  v_primary_order_id:=v_orders[1];

  foreach v_order_id in array v_orders loop
    if not public.can_edit_sales_order(v_order_id) then
      raise exception 'You do not have permission to create a return for one of the selected invoices';
    end if;

    select customer_id into v_order_customer
    from public.sales_orders
    where id=v_order_id;

    if v_order_customer is null then
      raise exception 'Selected invoice not found';
    end if;

    if v_customer_id is null then
      v_customer_id:=v_order_customer;
    elsif v_customer_id<>v_order_customer then
      raise exception 'All invoices on one Credit Note must belong to the same customer';
    end if;
  end loop;

  if exists(
    select 1
    from (
      select nullif(value->>'sales_order_item_id','')::uuid item_id,count(*) c
      from jsonb_array_elements(coalesce(p_items,'[]'::jsonb))
      where coalesce(nullif(value->>'qty','')::numeric,0)>0
      group by 1
      having count(*)>1
    ) d
  ) then
    raise exception 'The same sales item cannot be added twice to one Credit Note';
  end if;

  -- Lock source items in deterministic order before checking remaining quantities.
  perform 1 from public.sales_order_items where id in
    (select (value->>'sales_order_item_id')::uuid from jsonb_array_elements(p_items))
    order by id for update;
  -- Serialize numbering across standard returns and undelivered cancellations.
  -- Rejected documents retain their numbers permanently for audit.
  perform pg_advisory_xact_lock(hashtext('sales-credit-note-numbering'));
  v_cn:=upper(trim(coalesce(p_cn_no,'')));
  if v_cn='' then
    v_cn_prefix:='CN-'||to_char(coalesce(p_return_date,(now() at time zone 'Asia/Phnom_Penh')::date),'YYYY')||'-';
    select coalesce(max(substring(r.cn_no from char_length(v_cn_prefix)+1)::numeric),0)+1
    into v_cn_sequence
    from public.sales_returns r
    where r.cn_no like v_cn_prefix||'%' and substring(r.cn_no from char_length(v_cn_prefix)+1) ~ '^[0-9]{1,18}$';
    v_cn:=v_cn_prefix||lpad(v_cn_sequence::text,greatest(3,length(v_cn_sequence::text)),'0');
  elsif v_cn ~* '^CN' then
    v_cn:='CN-'||regexp_replace(v_cn,'^CN[- ]*','','i');
  else
    v_cn:='CN-'||v_cn;
  end if;
  if exists (select 1 from public.sales_returns r where r.cn_no=v_cn) then
    raise exception 'Credit Note number % is already in use. Leave CN Number blank to assign a new number.',v_cn;
  end if;

  insert into public.sales_returns(
    cn_no,sales_order_id,customer_id,return_date,action,reason,status,
    financial_effect,credit_amount,notes,created_by
  )
  values(
    v_cn,v_primary_order_id,v_customer_id,coalesce(p_return_date,current_date),
    p_action,nullif(trim(coalesce(p_reason,'')),''),
    'confirmed','none',0,nullif(trim(coalesce(p_notes,'')),''),auth.uid()
  )
  returning id into v_return_id;

  if p_action not in ('return_only','return_to_stock','exchange','damaged_return','cancel_undelivered') then
    raise exception 'Invalid return action';
  end if;

  for v_item in
    select value from jsonb_array_elements(coalesce(p_items,'[]'::jsonb))
  loop
    v_item_id:=nullif(v_item->>'sales_order_item_id','')::uuid;
    v_qty:=coalesce(nullif(v_item->>'qty','')::numeric,0);
    if v_qty<=0 then continue; end if;

    select * into v_original
    from public.sales_order_items
    where id=v_item_id;

    if not found then
      raise exception 'Original sales item not found';
    end if;

    if not (v_original.sales_order_id=any(v_orders)) then
      raise exception 'Returned item is not part of a selected invoice';
    end if;

    if not public.can_edit_sales_order(v_original.sales_order_id) then
      raise exception 'You do not have permission to return one of the selected items';
    end if;

    select coalesce(sum(ri.qty),0)
    into v_existing_returned
    from public.sales_return_items ri
    join public.sales_returns r on r.id=ri.sales_return_id
    where ri.sales_order_item_id=v_item_id
      and r.status<>'cancelled'
      and not exists(select 1 from public.cn_case_workflows w where w.sales_return_id=r.id and w.approval_status='rejected');

    if v_qty>greatest(v_original.qty-v_existing_returned,0) then
      raise exception 'Return quantity for % cannot exceed remaining returnable quantity %',
        coalesce(v_original.item_name_snapshot,v_original.product_code_snapshot,'item'),
        greatest(v_original.qty-v_existing_returned,0);
    end if;

    insert into public.sales_return_items(
      sales_return_id,sales_order_item_id,product_id,product_code_snapshot,
      item_name_snapshot,qty,unit_price,condition,disposition,notes,source_invoice_part_id
    )
    values(
      v_return_id,v_original.id,v_original.product_id,v_original.product_code_snapshot,
      v_original.item_name_snapshot,v_qty,coalesce(v_original.unit_price,0),
      case when coalesce(v_item->>'condition','good') in ('good','damaged','defective','other')
        then coalesce(v_item->>'condition','good') else 'good' end,
      case when coalesce(v_item->>'disposition','no_stock_action') in ('return_to_stock','damaged_hold','exchange','no_stock_action')
        then coalesce(v_item->>'disposition','no_stock_action') else 'no_stock_action' end,
      nullif(trim(coalesce(v_item->>'notes','')),''),
      nullif(v_item->>'source_invoice_part_id','')::uuid
    );
    v_count:=v_count+1;
  end loop;

  if v_count=0 then
    raise exception 'Please select at least one item to return';
  end if;

  return query select v_return_id,v_cn;
end;
$function$;

CREATE OR REPLACE FUNCTION public.validate_sales_return_item_qty()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  v_parent_customer uuid;
  v_item_order uuid;
  v_item_customer uuid;
  v_sold_qty numeric;
  v_already_returned numeric:=0;
begin
  select customer_id
  into v_parent_customer
  from public.sales_returns
  where id=new.sales_return_id;

  if v_parent_customer is null then
    raise exception 'Return document not found';
  end if;

  select i.sales_order_id,o.customer_id,i.qty
  into v_item_order,v_item_customer,v_sold_qty
  from public.sales_order_items i
  join public.sales_orders o on o.id=i.sales_order_id
  where i.id=new.sales_order_item_id;

  if v_item_order is null then
    raise exception 'Original sales item not found';
  end if;

  if v_parent_customer is distinct from v_item_customer then
    raise exception 'All returned items on one Credit Note must belong to the same customer';
  end if;

  if tg_op='UPDATE' then
    select coalesce(sum(ri.qty),0)
    into v_already_returned
    from public.sales_return_items ri
    join public.sales_returns r on r.id=ri.sales_return_id
    where ri.sales_order_item_id=new.sales_order_item_id
      and r.status<>'cancelled'
      and not exists(select 1 from public.cn_case_workflows w where w.sales_return_id=r.id and w.approval_status='rejected')
      and ri.id<>old.id;
  else
    select coalesce(sum(ri.qty),0)
    into v_already_returned
    from public.sales_return_items ri
    join public.sales_returns r on r.id=ri.sales_return_id
    where ri.sales_order_item_id=new.sales_order_item_id
      and r.status<>'cancelled'
      and not exists(select 1 from public.cn_case_workflows w where w.sales_return_id=r.id and w.approval_status='rejected');
  end if;

  if v_already_returned+new.qty>v_sold_qty then
    raise exception 'Return quantity exceeds the quantity originally sold';
  end if;

  return new;
end;
$function$;
