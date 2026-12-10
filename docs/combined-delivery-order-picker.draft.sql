-- Staged read-only picker. Depends on combined-delivery-order-core.draft.sql.
create function public.get_combined_do_invoice_lines(p_invoice_no text)
returns table(invoice_no text, sales_order_item_id uuid, invoice_part_id uuid,
              product_code text, item_name text, available_qty numeric)
language plpgsql stable security definer set search_path to 'public', 'auth', 'pg_temp'
as $$
declare
  v_doc text:=upper(btrim(coalesce(p_invoice_no,'')));
  v_uid uuid:=auth.uid();
  v_role text:=coalesce(public.current_app_role(),'');
  v_part uuid;
begin
  if v_uid is null or v_role not in ('sales','manager','admin','super_admin') then
    raise exception 'Sales or Management access is required';
  end if;
  if v_doc !~ '^(TK|RK)[-_]?[0-9]+([-_/][0-9]+)*$' then
    raise exception 'Enter an official TK/RK invoice number';
  end if;

  select h.id into v_part from public.sales_sr_invoice_parts h where upper(btrim(h.invoice_no))=v_doc and h.status='issued';
  if v_part is not null then
    return query
      select v_doc,i.id,v_part,q.product_code,q.item_name,
             least(q.available_do_qty,
               greatest(l.qty-coalesce((select sum(di.requested_qty) from public.delivery_request_items di
                 join public.delivery_requests d on d.id=di.delivery_request_id
                 where di.sales_order_item_id=i.id and d.status<>'cancelled'
                   and coalesce(di.source_invoice_part_id,d.source_invoice_part_id)=v_part),0),0))
      from public.sales_sr_invoice_part_lines l
      join public.sales_order_items i on i.id=l.sales_order_item_id
      join public.sales_orders o on o.id=i.sales_order_id
      join public.sales_sr_invoice_sources src on src.invoice_part_id=v_part and src.sales_order_id=o.id
      cross join lateral public.get_sales_order_do_request_status(o.id) q
      where l.invoice_part_id=v_part and q.sales_order_item_id=i.id
        and o.status is distinct from 'cancelled'
        and (v_role<>'sales' or o.sales_rep_id=v_uid or o.created_by=v_uid);
  else
    return query
      select v_doc,q.sales_order_item_id,null::uuid,q.product_code,q.item_name,
          case when o.sales_flow_type='pre_order' then
           greatest(least(q.sold_qty,coalesce((select sum(fl.qty_allocated)
             from public.fulfillment_links fl join public.supplier_po_items pi on pi.id=fl.supplier_po_item_id
             join public.supplier_pos po on po.id=pi.supplier_po_id
             where fl.sales_order_item_id=q.sales_order_item_id and pi.product_id=q.product_id
               and lower(pi.procurement_status)='arrived' and lower(po.status) in ('arrived','closed')
               and po.actual_arrival is not null),0))-q.requested_qty-q.direct_delivered_qty-q.historical_delivered_qty-q.cancelled_qty,0)
          else q.available_do_qty end
      from public.sales_orders o cross join lateral public.get_sales_order_do_request_status(o.id) q
      where upper(btrim(coalesce(nullif(o.sales_invoice_no,''),nullif(o.invoice_no,''),o.order_no)))=v_doc
        and o.status is distinct from 'cancelled'
        and (v_role<>'sales' or o.sales_rep_id=v_uid or o.created_by=v_uid)
        and (o.sales_flow_type='stock_sale' or (
          o.sales_flow_type='pre_order' and o.invoice_request_status='issued'
            and o.invoice_issued_at<timestamptz '2026-12-10 00:00:00+07'
            and not exists(select 1 from public.sales_sr_invoice_sources x where x.sales_order_id=o.id)
        ));
  end if;
end;
$$;
revoke execute on function public.get_combined_do_invoice_lines(text) from public,anon,authenticated;
-- Grant authenticated execute alongside the combined request function once integration passes.
