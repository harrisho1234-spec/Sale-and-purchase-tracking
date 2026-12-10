-- Read native request histories without copying private notes, payloads, or contacts.
create function sales_audit_private.read_workflow(
 p_from timestamptz,p_to timestamptz,p_kind text,p_outcome text,p_reference text,p_actor text,p_before_at timestamptz,p_before_key text
) returns jsonb language plpgsql security definer stable set search_path=pg_catalog as $$
declare v_result jsonb; v_uid uuid:=auth.uid();
begin
 if v_uid is null or not exists(select 1 from public.app_users where user_id=v_uid and active and role::text='super_admin') then
   raise exception 'Audit Log is restricted to active Super Admins.' using errcode='42501';
 end if;
 if p_from is null or p_to is null or p_from>=p_to or p_to-p_from>interval '31 days'
   or coalesce(length(p_reference),0)>140 or coalesce(length(p_actor),0)>100
   or (p_before_at is null)<>(p_before_key is null) then
   raise exception 'Invalid request history filters.' using errcode='22023';
 end if;
 with requests as (
select 'sales_order_edit_requests'::text as kind,r.id::text as request_key,r.sales_order_id::text as record_key,nullif(concat_ws(' · ',d.sr_no,d.order_no,d.sales_invoice_no,d.invoice_no),'') as reference,null::text as subtype,r.status::text as outcome,r.requested_at as requested_at,r.requested_by as requested_by,r.reviewed_at as decided_at,r.reviewed_by as decided_by,null::timestamptz as second_at,null::uuid as second_by
 from public.sales_order_edit_requests r left join public.sales_orders d on d.id=r.sales_order_id
 where (r.requested_at>=p_from and r.requested_at<p_to) or (r.reviewed_at>=p_from and r.reviewed_at<p_to)
 union all
select 'sales_payment_requests'::text as kind,r.id::text as request_key,r.sales_order_id::text as record_key,nullif(concat_ws(' · ',d.sr_no,d.order_no,d.sales_invoice_no,d.invoice_no),'') as reference,null::text as subtype,r.status::text as outcome,r.requested_at as requested_at,r.requested_by as requested_by,r.reviewed_at as decided_at,r.reviewed_by as decided_by,null::timestamptz as second_at,null::uuid as second_by
 from public.sales_payment_requests r left join public.sales_orders d on d.id=r.sales_order_id
 where (r.requested_at>=p_from and r.requested_at<p_to) or (r.reviewed_at>=p_from and r.reviewed_at<p_to)
 union all
select 'sales_sr_conversion_requests'::text as kind,r.id::text as request_key,r.sales_order_id::text as record_key,nullif(concat_ws(' · ',r.invoice_no,concat_ws(' · ',d.sr_no,d.order_no,d.sales_invoice_no,d.invoice_no)),'') as reference,null::text as subtype,r.status::text as outcome,r.requested_at as requested_at,r.requested_by as requested_by,r.reviewed_at as decided_at,r.reviewed_by as decided_by,null::timestamptz as second_at,null::uuid as second_by
 from public.sales_sr_conversion_requests r left join public.sales_orders d on d.id=r.sales_order_id
 where (r.requested_at>=p_from and r.requested_at<p_to) or (r.reviewed_at>=p_from and r.reviewed_at<p_to)
 union all
select 'sales_sr_invoice_parts'::text as kind,r.id::text as request_key,r.sales_order_id::text as record_key,nullif(concat_ws(' · ',r.invoice_no,concat_ws(' · ',d.sr_no,d.order_no,d.sales_invoice_no,d.invoice_no)),'') as reference,null::text as subtype,r.status::text as outcome,r.requested_at as requested_at,r.requested_by as requested_by,r.reviewed_at as decided_at,r.reviewed_by as decided_by,null::timestamptz as second_at,null::uuid as second_by
 from public.sales_sr_invoice_parts r left join public.sales_orders d on d.id=r.sales_order_id
 where (r.requested_at>=p_from and r.requested_at<p_to) or (r.reviewed_at>=p_from and r.reviewed_at<p_to)
 union all
select 'sales_target_credit_requests'::text as kind,r.id::text as request_key,r.order_id::text as record_key,nullif(concat_ws(' · ',d.sr_no,d.order_no,d.sales_invoice_no,d.invoice_no),'') as reference,null::text as subtype,r.status::text as outcome,r.requested_at as requested_at,r.requested_by as requested_by,r.decided_at as decided_at,r.decided_by as decided_by,null::timestamptz as second_at,null::uuid as second_by
 from public.sales_target_credit_requests r left join public.sales_orders d on d.id=r.order_id
 where (r.requested_at>=p_from and r.requested_at<p_to) or (r.decided_at>=p_from and r.decided_at<p_to)
 union all
select 'delivery_order_edit_requests'::text as kind,r.id::text as request_key,r.delivery_request_id::text as record_key,nullif(d.do_no,'') as reference,null::text as subtype,r.status::text as outcome,r.requested_at as requested_at,r.requested_by as requested_by,r.reviewed_at as decided_at,r.reviewed_by as decided_by,null::timestamptz as second_at,null::uuid as second_by
 from public.delivery_order_edit_requests r left join public.delivery_requests d on d.id=r.delivery_request_id
 where (r.requested_at>=p_from and r.requested_at<p_to) or (r.reviewed_at>=p_from and r.reviewed_at<p_to)
 union all
select 'stock_action_requests'::text as kind,r.id::text as request_key,null::text as record_key,nullif(d.do_no,'') as reference,r.action_type::text as subtype,r.status::text as outcome,r.requested_at as requested_at,r.requested_by as requested_by,r.reviewed_at as decided_at,r.reviewed_by as decided_by,null::timestamptz as second_at,null::uuid as second_by
 from public.stock_action_requests r left join public.delivery_request_items x on x.id=case when r.payload->>'delivery_request_item_id' ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' then (r.payload->>'delivery_request_item_id')::uuid end left join public.delivery_requests d on d.id=x.delivery_request_id
 where (r.requested_at>=p_from and r.requested_at<p_to) or (r.reviewed_at>=p_from and r.reviewed_at<p_to)
 union all
select 'stock_change_requests'::text as kind,r.id::text as request_key,r.movement_id::text as record_key,nullif(concat_ws(' · ',d.delivery_order_no,d.reference_no),'') as reference,r.request_type::text as subtype,r.status::text as outcome,r.requested_at as requested_at,r.requested_by as requested_by,r.reviewed_at as decided_at,r.reviewed_by as decided_by,null::timestamptz as second_at,null::uuid as second_by
 from public.stock_change_requests r left join public.stock_movements d on d.id=r.movement_id
 where (r.requested_at>=p_from and r.requested_at<p_to) or (r.reviewed_at>=p_from and r.reviewed_at<p_to)
 union all
select 'stock_count_edit_requests'::text as kind,r.id::text as request_key,r.stock_count_id::text as record_key,nullif(d.period_month::text,'') as reference,null::text as subtype,r.status::text as outcome,r.requested_at as requested_at,r.requested_by as requested_by,r.reviewed_at as decided_at,r.reviewed_by as decided_by,null::timestamptz as second_at,null::uuid as second_by
 from public.stock_count_edit_requests r left join public.stock_counts d on d.id=r.stock_count_id
 where (r.requested_at>=p_from and r.requested_at<p_to) or (r.reviewed_at>=p_from and r.reviewed_at<p_to)
 union all
select 'customer_change_requests'::text as kind,r.id::text as request_key,r.customer_id::text as record_key,nullif(d.customer_code,'') as reference,r.request_type::text as subtype,r.status::text as outcome,r.requested_at as requested_at,r.requested_by as requested_by,r.reviewed_at as decided_at,r.reviewed_by as decided_by,null::timestamptz as second_at,null::uuid as second_by
 from public.customer_change_requests r left join public.customers d on d.id=r.customer_id
 where (r.requested_at>=p_from and r.requested_at<p_to) or (r.reviewed_at>=p_from and r.reviewed_at<p_to)
 union all
select 'customer_activity_assignment_requests'::text as kind,r.id::text as request_key,r.activity_id::text as record_key,nullif(concat_ws(' · ',d.business_code,d.activity_date::text),'') as reference,null::text as subtype,r.status::text as outcome,r.requested_at as requested_at,r.requested_by as requested_by,r.reviewed_at as decided_at,r.reviewed_by as decided_by,null::timestamptz as second_at,null::uuid as second_by
 from public.customer_activity_assignment_requests r left join public.customer_activity d on d.id=r.activity_id
 where (r.requested_at>=p_from and r.requested_at<p_to) or (r.reviewed_at>=p_from and r.reviewed_at<p_to)
 union all
select 'customer_lead_stage_change_requests'::text as kind,r.id::text as request_key,r.lead_id::text as record_key,nullif(d.customer_code,'') as reference,null::text as subtype,r.status::text as outcome,r.requested_at as requested_at,r.requested_by as requested_by,r.reviewed_at as decided_at,r.reviewed_by as decided_by,null::timestamptz as second_at,null::uuid as second_by
 from public.customer_lead_stage_change_requests r left join public.customer_leads d on d.id=r.lead_id
 where (r.requested_at>=p_from and r.requested_at<p_to) or (r.reviewed_at>=p_from and r.reviewed_at<p_to)
 union all
select 'cn_stock_receipt_requests'::text as kind,r.id::text as request_key,r.sales_return_id::text as record_key,nullif(d.cn_no,'') as reference,null::text as subtype,r.status::text as outcome,r.requested_at as requested_at,r.requested_by as requested_by,r.reviewed_at as decided_at,r.reviewed_by as decided_by,null::timestamptz as second_at,null::uuid as second_by
 from public.cn_stock_receipt_requests r left join public.sales_returns d on d.id=r.sales_return_id
 where (r.requested_at>=p_from and r.requested_at<p_to) or (r.reviewed_at>=p_from and r.reviewed_at<p_to)
 union all
select 'cn_exchange_hold_requests'::text as kind,r.id::text as request_key,r.sales_return_id::text as record_key,nullif(d.cn_no,'') as reference,null::text as subtype,r.status::text as outcome,r.requested_at as requested_at,r.requested_by as requested_by,r.reviewed_at as decided_at,r.reviewed_by as decided_by,null::timestamptz as second_at,null::uuid as second_by
 from public.cn_exchange_hold_requests r left join public.sales_returns d on d.id=r.sales_return_id
 where (r.requested_at>=p_from and r.requested_at<p_to) or (r.reviewed_at>=p_from and r.reviewed_at<p_to)
 union all
 select 'delivery_requests',r.id::text,r.sales_order_id::text,nullif(concat_ws(' · ',r.do_no,o.sales_invoice_no,o.invoice_no,o.order_no,array_to_string(r.combined_invoice_numbers,', ')),''),null,r.status,r.requested_at,r.requested_by,r.do_assigned_at,r.do_assigned_by,r.cancelled_at,r.cancelled_by
 from public.delivery_requests r left join public.sales_orders o on o.id=r.sales_order_id
 where (r.requested_at>=p_from and r.requested_at<p_to) or (r.do_assigned_at>=p_from and r.do_assigned_at<p_to) or (r.cancelled_at>=p_from and r.cancelled_at<p_to)
 union all
 select 'cn_case_workflows',r.sales_return_id::text,c.sales_order_id::text,c.cn_no,null,r.approval_status,coalesce(c.created_at,r.created_at),c.created_by,r.approved_at,r.approved_by,null,null
 from public.cn_case_workflows r join public.sales_returns c on c.id=r.sales_return_id
 where (coalesce(c.created_at,r.created_at)>=p_from and coalesce(c.created_at,r.created_at)<p_to) or (r.approved_at>=p_from and r.approved_at<p_to)
 union all
 select 'cn_finance',r.sales_return_id::text,c.sales_order_id::text,c.cn_no,null,r.financial_decision,r.approved_at,r.approved_by,r.financial_decided_at,r.financial_decided_by,null,null
 from public.cn_case_workflows r join public.sales_returns c on c.id=r.sales_return_id
 where r.financial_decided_at>=p_from and r.financial_decided_at<p_to
 union all
 select 'sales_invoice_admin_audit',r.id::text,r.sales_order_id::text,concat_ws(' · ',r.invoice_no,r.order_no),r.action,case when r.reviewed_at is null then 'awaiting_review' else 'reviewed' end,r.created_at,r.actor_user_id,r.reviewed_at,r.reviewed_by,null,null
 from public.sales_invoice_admin_audit r where (r.created_at>=p_from and r.created_at<p_to) or (r.reviewed_at>=p_from and r.reviewed_at<p_to)

 ), ranked as (
 select r.*,r.kind||':'||r.request_key as page_key,
 greatest(
   case when r.requested_at>=p_from and r.requested_at<p_to then r.requested_at end,
   case when r.decided_at>=p_from and r.decided_at<p_to then r.decided_at end,
   case when r.second_at>=p_from and r.second_at<p_to then r.second_at end
 ) as happened_at,
 ask.display_name as requester,
 rev.display_name as reviewer, last_actor.display_name as second_actor,
 case when lower(r.outcome) in ('pending','submitted','pending_approval','pending_review','awaiting_review','requested') then 'pending'
      when lower(r.outcome) in ('approved','issued','applied','ready','do_assigned','released','delivered','reviewed','credit_applied','refund_approved') then 'approved'
      when lower(r.outcome) in ('rejected','declined','changes_requested') then 'rejected'
      when lower(r.outcome) in ('cancelled','canceled','voided') then 'cancelled' else 'other' end as outcome_group
 from requests r
 left join public.app_users ask on ask.user_id=r.requested_by
 left join public.app_users rev on rev.user_id=r.decided_by
 left join public.app_users last_actor on last_actor.user_id=r.second_by
 where (p_kind is null or r.kind=p_kind)
   and (p_reference is null or strpos(lower(concat_ws(' ',r.reference,r.request_key,r.record_key)),lower(p_reference))>0)
 )
 select coalesce(jsonb_agg(to_jsonb(e) order by e.happened_at desc,e.page_key desc),'[]'::jsonb) into v_result
 from (select * from ranked r where (p_outcome is null or r.outcome_group=p_outcome)
 and (p_actor is null or strpos(lower(concat_ws(' ',r.requester,r.reviewer,r.second_actor,r.requested_by,r.decided_by,r.second_by)),lower(p_actor))>0)
 and (p_before_at is null or (r.happened_at,r.page_key)<(p_before_at,p_before_key))
 order by r.happened_at desc,r.page_key desc limit 51) e;
 return v_result;
end $$;
revoke all on function sales_audit_private.read_workflow(timestamptz,timestamptz,text,text,text,text,timestamptz,text) from public,anon,authenticated;
grant execute on function sales_audit_private.read_workflow(timestamptz,timestamptz,text,text,text,text,timestamptz,text) to authenticated;
create function public.get_sales_audit_workflows(
 p_from timestamptz,p_to timestamptz,p_kind text default null,p_outcome text default null,p_reference text default null,p_actor text default null,p_before_at timestamptz default null,p_before_key text default null
) returns jsonb language sql security invoker stable set search_path=pg_catalog as $$
 select sales_audit_private.read_workflow(p_from,p_to,p_kind,p_outcome,p_reference,p_actor,p_before_at,p_before_key)
$$;
revoke all on function public.get_sales_audit_workflows(timestamptz,timestamptz,text,text,text,text,timestamptz,text) from public,anon,authenticated;
grant execute on function public.get_sales_audit_workflows(timestamptz,timestamptz,text,text,text,text,timestamptz,text) to authenticated;
