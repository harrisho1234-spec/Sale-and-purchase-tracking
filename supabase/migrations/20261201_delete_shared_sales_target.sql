-- Safely remove an accidental shared-goal configuration only.
-- Existing sales orders, sales credit shares, and staff profiles remain unchanged.
create table if not exists public.sales_target_shared_goal_deletion_audit (
 id bigint generated always as identity primary key,
 goal_id uuid not null,
 target_year integer not null,
 deleted_goal jsonb not null,
 deleted_members jsonb not null,
 deleted_by uuid not null,
 deleted_at timestamptz not null default now()
);
alter table public.sales_target_shared_goal_deletion_audit enable row level security;
revoke all on public.sales_target_shared_goal_deletion_audit from public, anon, authenticated;
revoke all on sequence public.sales_target_shared_goal_deletion_audit_id_seq from public, anon, authenticated;

create or replace function public.delete_sales_target_shared_goal(
 p_goal_id uuid, p_year integer, p_expected_scope text
) returns boolean language plpgsql security definer
set search_path=public,auth,pg_temp as $body$
declare
 v_goal public.sales_target_shared_goals%rowtype;
 v_members jsonb;
begin
 if auth.uid() is null or not public.can_access_sales_targets('targets.manage') then
   raise exception 'Target management permission required';
 end if;
 if p_goal_id is null or p_year is null or p_expected_scope is null then
   raise exception 'Select an exact shared target';
 end if;
 select * into v_goal from public.sales_target_shared_goals
 where id=p_goal_id and year=p_year and scope=p_expected_scope for update;
 if not found then raise exception 'Shared target not found or changed; refresh and retry'; end if;
 select coalesce(jsonb_agg(to_jsonb(m)),'[]'::jsonb)
 into v_members from public.sales_target_shared_goal_members m
 where m.goal_id=v_goal.id;
 insert into public.sales_target_shared_goal_deletion_audit
   (goal_id,target_year,deleted_goal,deleted_members,deleted_by)
 values (v_goal.id,v_goal.year,to_jsonb(v_goal),v_members,auth.uid());
 -- Goal members cascade; invoices, order credit and staff have no FK to this goal.
 delete from public.sales_target_shared_goals where id=v_goal.id;
 return true;
end $body$;
revoke all on function public.delete_sales_target_shared_goal(uuid,integer,text) from public,anon;
grant execute on function public.delete_sales_target_shared_goal(uuid,integer,text) to authenticated;
