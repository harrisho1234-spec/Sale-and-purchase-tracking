
-- Business-row audit, forward only. No raw rows, secrets or sensitive free text are retained.
set local lock_timeout = '3s';
create schema sales_audit_private;
revoke all on schema sales_audit_private from public, anon, authenticated;
grant usage on schema sales_audit_private to authenticated;

create table sales_audit_private.events (
 id bigint generated always as identity primary key,
 happened_at timestamptz not null default clock_timestamp(),
 actor_id uuid,
 actor_name text,
 actor_role text,
 module text not null,
 record_type text not null,
 record_key text not null,
 reference text,
 operation text not null check (operation in ('INSERT','UPDATE','DELETE')),
 before_values jsonb not null,
 after_values jsonb not null,
 hidden_fields text[] not null
);
alter table sales_audit_private.events enable row level security;
revoke all on table sales_audit_private.events from public, anon, authenticated;
create index sales_audit_time_idx on sales_audit_private.events(happened_at desc,id desc);
create index sales_audit_module_time_idx on sales_audit_private.events(module,happened_at desc,id desc);

create function sales_audit_private.capture() returns trigger language plpgsql security definer
set search_path = pg_catalog as $$
declare
 v_old jsonb := '{}'::jsonb;
 v_new jsonb := '{}'::jsonb;
 v_row jsonb;
 v_before jsonb := '{}'::jsonb;
 v_after jsonb := '{}'::jsonb;
 v_hidden text[] := array[]::text[];
 v_key text;
 v_identity text;
 v_ref text;
 v_parent text;
 v_uid uuid := auth.uid();
 v_actor_name text;
 v_actor_role text;
begin
 if TG_OP <> 'INSERT' then v_old:=to_jsonb(OLD); end if;
 if TG_OP <> 'DELETE' then v_new:=to_jsonb(NEW); end if;
 v_row:=case when TG_OP='DELETE' then v_old else v_new end;
 foreach v_key in array string_to_array(TG_ARGV[2], ',') loop
   if TG_OP <> 'UPDATE' or (v_old->v_key is distinct from v_new->v_key) then
     if TG_OP <> 'INSERT' then v_before:=v_before||jsonb_build_object(v_key,v_old->v_key); end if;
     if TG_OP <> 'DELETE' then v_after:=v_after||jsonb_build_object(v_key,v_new->v_key); end if;
   end if;
 end loop;
 foreach v_key in array string_to_array(TG_ARGV[3], ',') loop
   if (v_old->>v_key) is distinct from (v_new->>v_key) then
     v_hidden:=array_append(v_hidden,v_key);
   end if;
 end loop;
 if TG_OP='UPDATE' and v_before='{}'::jsonb and cardinality(v_hidden)=0 then return null; end if;
 select string_agg(coalesce(v_row->>k,'?'),' / ' order by n) into v_identity
 from unnest(string_to_array(TG_ARGV[1],',')) with ordinality as t(k,n);
 select string_agg(distinct val,' · ' order by val) into v_ref
 from (
  select nullif(v->>k,'') as val from unnest(array[v_old,v_new]) a(v)
  cross join unnest(array['order_no','invoice_no','sales_invoice_no','sr_no','do_no','source_document_no','delivery_order_no','po_number','cn_no','customer_code','vendor_code','product_code_snapshot','product_code','code','role_key']) b(k)
  union all
  select case when jsonb_typeof(v_row->'combined_invoice_numbers')='array' then v_row->>'combined_invoice_numbers' end
 ) refs;
 -- Resolve the human reference for common child records. The row key remains available if a parent was deleted.
 if v_row->>'sales_order_id' is not null then
   select concat_ws(' · ',o.order_no,o.sales_invoice_no,o.invoice_no) into v_parent from public.sales_orders o where o.id=(v_row->>'sales_order_id')::uuid;
 elsif v_row->>'supplier_po_id' is not null then
   select p.po_number into v_parent from public.supplier_pos p where p.id=(v_row->>'supplier_po_id')::uuid;
 elsif v_row->>'delivery_request_id' is not null then
   select d.do_no into v_parent from public.delivery_requests d where d.id=(v_row->>'delivery_request_id')::uuid;
 elsif v_row->>'sales_return_id' is not null then
   select c.cn_no into v_parent from public.sales_returns c where c.id=(v_row->>'sales_return_id')::uuid;
 elsif v_row->>'invoice_part_id' is not null then
   select p.invoice_no into v_parent from public.sales_sr_invoice_parts p where p.id=(v_row->>'invoice_part_id')::uuid;
 end if;
 if v_uid is not null then
   select u.display_name,u.role::text into v_actor_name,v_actor_role from public.app_users u where u.user_id=v_uid;
   if TG_TABLE_NAME='app_users' and (v_row->>'user_id')::uuid=v_uid and TG_OP<>'INSERT' then
     v_actor_name:=coalesce(v_old->>'display_name',v_actor_name);
     v_actor_role:=coalesce(v_old->>'role',v_actor_role);
   end if;
 end if;
 insert into sales_audit_private.events(actor_id,actor_name,actor_role,module,record_type,record_key,reference,operation,before_values,after_values,hidden_fields)
 values(v_uid,v_actor_name,v_actor_role,TG_ARGV[0],TG_TABLE_NAME,v_identity,
    nullif(left(concat_ws(' · ',nullif(v_ref,''),nullif(v_parent,'')),420),''),
    TG_OP,v_before,v_after,v_hidden);
 return null;
end $$;
revoke all on function sales_audit_private.capture() from public,anon,authenticated;

create function sales_audit_private.read_events(
 p_from timestamptz,p_to timestamptz,p_module text,p_operation text,p_reference text,p_actor text,
 p_before_at timestamptz,p_before_id bigint
) returns jsonb language plpgsql security definer stable
set search_path=pg_catalog as $$
declare v_result jsonb; v_uid uuid:=auth.uid();
begin
 if v_uid is null or not exists(select 1 from public.app_users u where u.user_id=v_uid and u.active is true and u.role::text='super_admin') then
   raise exception 'Audit Log is restricted to active Super Admins.' using errcode='42501';
 end if;
 if p_from is null or p_to is null or p_from>=p_to or p_to-p_from>interval '31 days' then
   raise exception 'Choose a date range of 31 days or less.' using errcode='22023';
 end if;
 if coalesce(length(p_reference),0)>140 or coalesce(length(p_actor),0)>100 or (p_before_at is null)<>(p_before_id is null) then
   raise exception 'Invalid audit filter.' using errcode='22023';
 end if;
 select coalesce(jsonb_agg(to_jsonb(e) order by e.happened_at desc,e.id desc),'[]'::jsonb) into v_result
 from (
  select * from sales_audit_private.events a
  where a.happened_at>=p_from and a.happened_at<p_to
   and (p_module is null or a.module=p_module)
   and (p_operation is null or a.operation=p_operation)
   and (p_before_at is null or (a.happened_at,a.id)<(p_before_at,p_before_id))
   and (p_reference is null or strpos(lower(concat_ws(' ',a.reference,a.record_key,a.record_type)),lower(p_reference))>0)
   and (p_actor is null or strpos(lower(concat_ws(' ',a.actor_id,case when a.actor_id is null then 'System / integration' else a.actor_name end)),lower(p_actor))>0)
  order by a.happened_at desc,a.id desc limit 51
 ) e;
 return v_result;
end $$;
revoke all on function sales_audit_private.read_events(timestamptz,timestamptz,text,text,text,text,timestamptz,bigint) from public,anon,authenticated;
grant execute on function sales_audit_private.read_events(timestamptz,timestamptz,text,text,text,text,timestamptz,bigint) to authenticated;

create function public.get_sales_system_audit(
 p_from timestamptz,p_to timestamptz,p_module text default null,p_operation text default null,
 p_reference text default null,p_actor text default null,p_before_at timestamptz default null,p_before_id bigint default null
) returns jsonb language sql security invoker stable set search_path=pg_catalog
as $$ select sales_audit_private.read_events(p_from,p_to,p_module,p_operation,p_reference,p_actor,p_before_at,p_before_id) $$;
revoke all on function public.get_sales_system_audit(timestamptz,timestamptz,text,text,text,text,timestamptz,bigint) from public,anon,authenticated;
grant execute on function public.get_sales_system_audit(timestamptz,timestamptz,text,text,text,text,timestamptz,bigint) to authenticated;

create trigger sales_audit_capture after insert or update or delete on public.sales_orders for each row execute function sales_audit_private.capture('Sales','id','status,currency,order_no,invoice_no,sales_invoice_no,sales_invoice_type,sr_no,customer_id,sales_rep_id,order_date,order_type,order_discount,sales_flow_type,invoice_request_status,invoice_issued_at,customer_review_status,sales_category,deposit_input_type,deposit_input_value','notes,invoice_request_note');
create trigger sales_audit_capture after insert or update or delete on public.sales_order_items for each row execute function sales_audit_private.capture('Sales','id','sales_order_id,product_id,product_code_snapshot,qty,unit_price,discount_amount,line_total,source_type,fulfillment_status,line_position,line_kind,inventory_tracking_enabled','item_name_snapshot,notes');
create trigger sales_audit_capture after insert or update or delete on public.sales_sr_invoice_parts for each row execute function sales_audit_private.capture('Sales','id','sales_order_id,invoice_type,invoice_no,sales_category,status,invoice_total,issued_at','request_note,review_note');
create trigger sales_audit_capture after insert or update or delete on public.sales_sr_invoice_part_lines for each row execute function sales_audit_private.capture('Sales','id','invoice_part_id,sales_order_item_id,qty,unit_price,discount_amount,line_total,product_code','item_name');
create trigger sales_audit_capture after insert or update or delete on public.sales_sr_invoice_free_gifts for each row execute function sales_audit_private.capture('Sales','id','invoice_part_id,product_id,product_code,qty,unit_price,sales_order_item_id','proposed_at');
create trigger sales_audit_capture after insert or update or delete on public.sales_sr_invoice_sources for each row execute function sales_audit_private.capture('Sales','invoice_part_id,sales_order_id','invoice_part_id,sales_order_id','');
create trigger sales_audit_capture after insert or update or delete on public.sales_payments for each row execute function sales_audit_private.capture('Sales','id','sales_order_id,payment_date,amount,method,received_by','reference_no,notes');
create trigger sales_audit_capture after insert or update or delete on public.sales_credit_applications for each row execute function sales_audit_private.capture('Sales','id','sales_return_id,customer_id,sales_order_id,amount','');
create trigger sales_audit_capture after insert or update or delete on public.showroom_quotation_imports for each row execute function sales_audit_private.capture('Sales','id','id','customer_name,customer_address');
create trigger sales_audit_capture after insert or update or delete on public.sales_target_plans for each row execute function sales_audit_private.capture('Sales','year','year,annual_target,business_alloc,rep_alloc,month_weights','');
create trigger sales_audit_capture after insert or update or delete on public.sales_target_credit_shares for each row execute function sales_audit_private.capture('Sales','order_id,person_id','order_id,person_id,percentage,request_id','');
create trigger sales_audit_capture after insert or update or delete on public.sales_target_shared_goals for each row execute function sales_audit_private.capture('Sales','id','year,scope,mode,annual_target,active','label');
create trigger sales_audit_capture after insert or update or delete on public.sales_target_shared_goal_members for each row execute function sales_audit_private.capture('Sales','goal_id,person_id','goal_id,person_id,percentage','');
create trigger sales_audit_capture after insert or update or delete on public.sales_target_staff_settings for each row execute function sales_audit_private.capture('Sales','person_id,source','person_id,source,showroom,project,include_in_targets,internal_account','notes');
create trigger sales_audit_capture after insert or update or delete on public.sales_target_people for each row execute function sales_audit_private.capture('Sales','id','id,status','full_name,notes');
create trigger sales_audit_capture after insert or update or delete on public.sales_order_edit_requests for each row execute function sales_audit_private.capture('Approvals','id','sales_order_id,status,reviewed_by,reviewed_at','request_note,original_order,original_items,requested_order,requested_items,review_note');
create trigger sales_audit_capture after insert or update or delete on public.sales_payment_requests for each row execute function sales_audit_private.capture('Approvals','id','sales_order_id,status,amount,payment_date,method,final_amount,final_payment_date,final_method,reviewed_by,reviewed_at,applied_payment_id','reference_no,notes,review_note');
create trigger sales_audit_capture after insert or update or delete on public.sales_sr_conversion_requests for each row execute function sales_audit_private.capture('Approvals','id','sales_order_id,status,invoice_no,invoice_type,sales_category,reviewed_by,reviewed_at','request_note,review_note');
create trigger sales_audit_capture after insert or update or delete on public.sales_target_credit_requests for each row execute function sales_audit_private.capture('Approvals','id','order_id,status,decided_by,decided_at','proposed,reason,decision_note');
create trigger sales_audit_capture after insert or update or delete on public.delivery_order_edit_requests for each row execute function sales_audit_private.capture('Approvals','id','delivery_request_id,status,reviewed_by,reviewed_at','original,proposed,reason,reviewer_note');
create trigger sales_audit_capture after insert or update or delete on public.stock_action_requests for each row execute function sales_audit_private.capture('Approvals','id','action_type,status,reviewed_by,reviewed_at,applied_movement_id','payload,reason,reviewer_note');
create trigger sales_audit_capture after insert or update or delete on public.stock_change_requests for each row execute function sales_audit_private.capture('Approvals','id','movement_id,request_type,status,reviewed_by,reviewed_at','proposed_changes,reason,reviewer_note');
create trigger sales_audit_capture after insert or update or delete on public.stock_count_edit_requests for each row execute function sales_audit_private.capture('Approvals','id','stock_count_id,status,reviewed_by,reviewed_at','reason,proposed,original,reviewer_note');
create trigger sales_audit_capture after insert or update or delete on public.customer_change_requests for each row execute function sales_audit_private.capture('Approvals','id','request_type,customer_id,status,reviewed_by,reviewed_at,applied_customer_id','request_note,original_customer,original_contacts,requested_customer,requested_contacts,review_note');
create trigger sales_audit_capture after insert or update or delete on public.customer_activity_assignment_requests for each row execute function sales_audit_private.capture('Approvals','id','activity_id,from_sales_id,to_sales_id,status,reviewed_by,reviewed_at','request_note,review_note');
create trigger sales_audit_capture after insert or update or delete on public.customer_lead_stage_change_requests for each row execute function sales_audit_private.capture('Approvals','id','lead_id,from_stage,to_stage,status,requested_follow_up_date,reviewed_by,reviewed_at','request_note,review_note');
create trigger sales_audit_capture after insert or update or delete on public.delivery_requests for each row execute function sales_audit_private.capture('Delivery','id','sales_order_id,do_no,requested_delivery_date,status,cancelled_at,source_invoice_part_id,combined_invoice_numbers','delivery_address,request_note');
create trigger sales_audit_capture after insert or update or delete on public.delivery_request_items for each row execute function sales_audit_private.capture('Delivery','id','delivery_request_id,sales_order_item_id,requested_qty,source_invoice_part_id,source_document_no','');
create trigger sales_audit_capture after insert or update or delete on public.customer_fulfillment_reconciliations for each row execute function sales_audit_private.capture('Delivery','id','sales_order_item_id,qty,delivery_date,stock_location_id,voided_at','note');
create trigger sales_audit_capture after insert or update or delete on public.sales_item_status_quantities for each row execute function sales_audit_private.capture('Delivery','id','sales_order_item_id,status,qty','');
create trigger sales_audit_capture after insert or update or delete on public.item_tracking for each row execute function sales_audit_private.capture('Delivery','sales_order_item_id','sales_order_item_id,status,estimated_arrival,actual_arrival,delivered_at','customer_visible_note');
create trigger sales_audit_capture after insert or update or delete on public.fulfillment_links for each row execute function sales_audit_private.capture('Delivery','id','sales_order_item_id,supplier_po_item_id,qty_allocated','');
create trigger sales_audit_capture after insert or update or delete on public.sales_returns for each row execute function sales_audit_private.capture('Returns','id','cn_no,sales_order_id,customer_id,return_date,action,status,financial_effect,credit_amount,approved_by','reason,notes');
create trigger sales_audit_capture after insert or update or delete on public.sales_return_items for each row execute function sales_audit_private.capture('Returns','id','sales_return_id,sales_order_item_id,product_id,product_code_snapshot,qty,unit_price,condition,disposition,source_invoice_part_id','item_name_snapshot,notes,historical_stock_reconciliation_note');
create trigger sales_audit_capture after insert or update or delete on public.cn_case_workflows for each row execute function sales_audit_private.capture('Returns','sales_return_id','sales_return_id,approval_status,approved_by,approved_at,financial_decision,financial_decided_by,financial_decided_at,closed_at','approval_note');
create trigger sales_audit_capture after insert or update or delete on public.cn_stock_receipt_requests for each row execute function sales_audit_private.capture('Returns','id','sales_return_item_id,sales_return_id,requested_qty,location_id,inspected_condition,status,reviewed_by,reviewed_at,applied_movement_id','note,reviewer_note');
create trigger sales_audit_capture after insert or update or delete on public.cn_exchange_hold_requests for each row execute function sales_audit_private.capture('Returns','id','sales_return_item_id,sales_return_id,held_qty,location_id,inspection_condition,status,reviewed_by,reviewed_at','note,reviewer_note');
create trigger sales_audit_capture after insert or update or delete on public.cn_cancellation_requests for each row execute function sales_audit_private.capture('Returns','request_id','request_id,sales_return_id','payload');
create trigger sales_audit_capture after insert or update or delete on public.cn_reservation_release_tasks for each row execute function sales_audit_private.capture('Returns','sales_return_id','sales_return_id,completed_by,completed_at','');
create trigger sales_audit_capture after insert or update or delete on public.supplier_pos for each row execute function sales_audit_private.capture('Procurement','id','po_number,vendor_id,order_date,currency,deposit_due_date,balance_due_date,estimated_arrival,actual_arrival,status','vendor_name,notes');
create trigger sales_audit_capture after insert or update or delete on public.supplier_po_items for each row execute function sales_audit_private.capture('Procurement','id','supplier_po_id,product_id,product_code_snapshot,qty,unit_cost,shipping_cost,procurement_status,shipping_currency,inventory_tracking_enabled','item_name_snapshot,historical_stock_reconciliation_note');
create trigger sales_audit_capture after insert or update or delete on public.supplier_po_shipments for each row execute function sales_audit_private.capture('Procurement','id','supplier_po_id,shipping_agent_id,shipment_method,status,etd,eta,actual_departure,actual_arrival,freight_cost_usd','tracking_number,container_number,bill_of_lading,notes');
create trigger sales_audit_capture after insert or update or delete on public.supplier_po_shipment_items for each row execute function sales_audit_private.capture('Procurement','id','shipment_id,supplier_po_item_id,qty','');
create trigger sales_audit_capture after insert or update or delete on public.supplier_payments for each row execute function sales_audit_private.capture('Procurement','id','supplier_po_id,payment_type,payment_date,amount,currency','reference_no,notes');
create trigger sales_audit_capture after insert or update or delete on public.vendors for each row execute function sales_audit_private.capture('Procurement','id','vendor_code,country,city,default_currency,lead_time_days,default_markup_percent,active,merged_into_vendor_id','name,legal_name,contact_person,phone,email,whatsapp,telegram,wechat,address,notes');
create trigger sales_audit_capture after insert or update or delete on public.shipping_agents for each row execute function sales_audit_private.capture('Procurement','id','origin_country,active','name,contact_person,phone,email,telegram,notes');
create trigger sales_audit_capture after insert or update or delete on public.stock_movements for each row execute function sales_audit_private.capture('Inventory','id','movement_date,product_id,movement_type,qty,from_location_id,to_location_id,reference_type,reference_id,reference_item_id,reference_no,affects_balance,delivery_request_id,delivery_request_item_id,delivery_order_no','note');
create trigger sales_audit_capture after insert or update or delete on public.stock_adjustments for each row execute function sales_audit_private.capture('Inventory','id','product_id,adjustment_qty,previous_qty,new_qty','reason,note');
create trigger sales_audit_capture after insert or update or delete on public.stock_counts for each row execute function sales_audit_private.capture('Inventory','id','period_month,location_id,status,submitted_by,reconciled_by,closed_by,submitted_at,reconciled_at,closed_at,count_date','note');
create trigger sales_audit_capture after insert or update or delete on public.stock_count_items for each row execute function sales_audit_private.capture('Inventory','id','stock_count_id,product_id,location_id,system_qty,physical_qty,qb_qty','note');
create trigger sales_audit_capture after insert or update or delete on public.stock_locations for each row execute function sales_audit_private.capture('Inventory','id','code,location_type,active,company_id','name');
create trigger sales_audit_capture after insert or update or delete on public.stock_location_groups for each row execute function sales_audit_private.capture('Inventory','id','code,active','name');
create trigger sales_audit_capture after insert or update or delete on public.stock_location_group_memberships for each row execute function sales_audit_private.capture('Inventory','location_id,group_id','location_id,group_id','');
create trigger sales_audit_capture after insert or update or delete on public.stock_location_companies for each row execute function sales_audit_private.capture('Inventory','id','code,active','name');
create trigger sales_audit_capture after insert or update or delete on public.product_catalog for each row execute function sales_audit_private.capture('Inventory','id','code,brand,class,stock_qty,sales_price,currency,active,tax_item,archived_at,catalog_role,official_stock_product_id','item_name,description,tax_note');
create trigger sales_audit_capture after insert or update or delete on public.product_costs for each row execute function sales_audit_private.capture('Inventory','product_id','product_id,vendor_id,cost_currency,unit_cost,shipping_cost,landed_cost','vendor_name,notes');
create trigger sales_audit_capture after insert or update or delete on public.product_vendors for each row execute function sales_audit_private.capture('Inventory','product_id,vendor_id','product_id,vendor_id,vendor_product_code,purchase_currency,is_primary','notes');
create trigger sales_audit_capture after insert or update or delete on public.tax_declared_codes for each row execute function sales_audit_private.capture('Inventory','id','code,tax_cost,tax_sale_price,tax_currency,active','name,tax_note,tax_pricing_note');
create trigger sales_audit_capture after insert or update or delete on public.customers for each row execute function sales_audit_private.capture('Customers','id','customer_code,assigned_sales_id,active,customer_since,review_status,merged_into_customer_id','name,phone,email,address,notes');
create trigger sales_audit_capture after insert or update or delete on public.customer_activity for each row execute function sales_audit_private.capture('Customers','id','activity_date,activity_type,business_code,customer_type,source_channel,status,follow_up_date,assigned_sales_id,linked_customer_id','customer_name,phone,interest,remark,contact_methods');
create trigger sales_audit_capture after insert or update or delete on public.customer_leads for each row execute function sales_audit_private.capture('Customers','id','customer_code,customer_category,business_code,stage,first_contact_date,last_contact_date,next_follow_up_date,assigned_sales_id,linked_customer_id','customer_name,normalized_name,phone,normalized_phone,interest,notes,latest_remark,contact_methods');
create trigger sales_audit_capture after insert or update or delete on public.customer_lead_followups for each row execute function sales_audit_private.capture('Customers','id','lead_id,follow_up_date,contact_method,next_follow_up_date,stage_snapshot','');
create trigger sales_audit_capture after insert or update or delete on public.customer_contacts for each row execute function sales_audit_private.capture('Customers','id','customer_id,contact_type,is_primary','label,contact_value');
create trigger sales_audit_capture after insert or update or delete on public.customer_aliases for each row execute function sales_audit_private.capture('Customers','id','customer_id,source','alias_name,normalized_alias');
create trigger sales_audit_capture after insert or update or delete on public.customer_activity_report_assignments for each row execute function sales_audit_private.capture('Customers','activity_id','activity_id,assigned_sales_id,approved_request_id,approved_by,approved_at','');
create trigger sales_audit_capture after insert or update or delete on public.app_users for each row execute function sales_audit_private.capture('Access','user_id','user_id,role,active,access_role_key','display_name,email');
create trigger sales_audit_capture after insert or update or delete on public.app_access_role_templates for each row execute function sales_audit_private.capture('Access','role_key','role_key,permissions,restrict_assigned_customers,active,base_role','display_name');
create trigger sales_audit_capture after insert or update or delete on public.app_user_access_overrides for each row execute function sales_audit_private.capture('Access','user_id','user_id,permissions,restrict_assigned_customers','');
create trigger sales_audit_capture after insert or update or delete on public.sales_access_grants for each row execute function sales_audit_private.capture('Access','id','sales_user_id,customer_id,sales_order_id,access_level,active,expires_at','reason');
