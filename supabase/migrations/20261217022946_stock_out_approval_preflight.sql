-- Match the invoice checks in release_sales_stock before adding pending requests.
-- This only rejects requests that normal approval cannot post. No changes to
-- inventory, existing requests, invoice records, or who may approve a release.
create function public.guard_stock_delivery_approval_invoice()
returns trigger
language plpgsql
set search_path = pg_catalog, public, pg_temp
as $guard$
declare
  v_item_id uuid;
  v_source_type text;
  v_order_id uuid;
  v_document text;
begin
  if new.status is distinct from 'pending' or new.action_type not in ('sales_delivery','do_delivery') then
    return new;
  end if;

  if new.action_type = 'do_delivery' then
    select i.id, i.source_type, i.sales_order_id into v_item_id, v_source_type, v_order_id
    from public.delivery_request_items d
    join public.sales_order_items i on i.id=d.sales_order_item_id
    where d.id=nullif(new.payload->>'delivery_request_item_id','')::uuid;
  else
    select i.id, i.source_type, i.sales_order_id into v_item_id, v_source_type, v_order_id
    from public.sales_order_items i
    where i.id=nullif(new.payload->>'sales_order_item_id','')::uuid;
  end if;

  if v_item_id is null then
    raise exception 'A valid delivery item is required for a Stock OUT approval.';
  end if;
  if public.is_issued_sr_invoice_shadow_item(v_item_id) then
    raise exception 'Converted invoice duplicate: request Stock OUT for the original SR-linked item through the issued invoice.';
  end if;

  if v_source_type='pre_order' and not public.has_issued_sr_invoice_item(v_item_id) then
    v_document := public.converted_sr_edit_document(v_order_id);
    if v_document is not null then
      raise exception 'Invoice % is issued, but this line has no issued invoice link. Ask Admin to verify the invoice line and any earlier delivery before requesting Stock OUT.', v_document;
    end if;
    raise exception 'This SR line needs an issued TK/RK invoice before you can request Stock OUT.';
  end if;
  return new;
end
$guard$;

revoke all on function public.guard_stock_delivery_approval_invoice() from public, anon, authenticated, service_role;

create trigger guard_stock_delivery_approval_invoice
before insert or update of status, action_type, payload on public.stock_action_requests
for each row execute function public.guard_stock_delivery_approval_invoice();
