import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

test('pre-order Stock OUT requests use the same invoice rule as release, without touching stock',async()=>{
  const db=new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table sales_order_items(id uuid primary key, source_type text, sales_order_id uuid not null);
      create table delivery_request_items(id uuid primary key, sales_order_item_id uuid references sales_order_items);
      create table stock_action_requests(id bigint generated always as identity primary key, status text not null default 'pending', action_type text not null, payload jsonb not null);
      create table stock_movements(id bigint primary key, qty numeric);
      create table invoice_evidence(item_id uuid, order_id uuid, document text, issued_line boolean, shadow boolean);
      create function public.has_issued_sr_invoice_item(uuid) returns boolean language sql as \$\$select exists(select 1 from invoice_evidence where item_id=\$1 and issued_line)\$\$;
      create function public.is_issued_sr_invoice_shadow_item(uuid) returns boolean language sql as \$\$select exists(select 1 from invoice_evidence where item_id=\$1 and shadow)\$\$;
      create function public.converted_sr_edit_document(uuid) returns text language sql as \$\$select document from invoice_evidence where order_id=\$1\$\$;
    `);
    const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
    for (const [n,src] of [[1,'pre_order'],[2,'pre_order'],[3,'pre_order'],[4,'stock'],[5,'stock']]) {
      await db.query('insert into sales_order_items values ($1,$2,$3)',[id(n),src,id(n+10)]);
      await db.query('insert into delivery_request_items values ($1,$2)',[id(n+20),id(n)]);
    }
    await db.query("insert into invoice_evidence values ($1,$2,'TK-2601',false,false),($3,$4,'TK-2602',true,false),($5,$6,'TK-2602',false,true)",
      [id(2),id(12),id(3),id(13),id(5),id(15)]);
    const insert=(type,payload)=>db.query('insert into stock_action_requests(action_type,payload) values($1,$2) returning id',[type,payload]);
    const byDO=n=>insert('do_delivery',{delivery_request_item_id:id(n+20)});
    const bySale=n=>insert('sales_delivery',{sales_order_item_id:id(n)});
    // Existing stuck approval remains visible and can be rejected, rather than silently rewritten.
    const legacy=(await byDO(2)).rows[0].id;
    await db.exec(readFileSync(new URL('../supabase/migrations/20261217022946_stock_out_approval_preflight.sql',import.meta.url),'utf8'));
    assert.equal((await db.query('select status from stock_action_requests where id=$1',[legacy])).rows[0].status,'pending');
    await db.query("update stock_action_requests set status='rejected' where id=$1",[legacy]);
    await assert.rejects(byDO(1),/needs an issued TK\/RK invoice/);
    await assert.rejects(byDO(2),/Invoice TK-2601 is issued, but this line has no issued invoice link/);
    await assert.rejects(bySale(2),/verify the invoice line and any earlier delivery/);
    await assert.rejects(byDO(5),/Converted invoice duplicate/);
    await assert.rejects(byDO(9),/valid delivery item/);
    await byDO(3);
    await bySale(3);
    await byDO(4);
    await insert('manual_movement',{movement_type:'adjustment_out'});
    assert.equal((await db.query("select count(*)::int as n from stock_action_requests where status='pending'")).rows[0].n,4);
    assert.equal((await db.query("select count(*)::int as n from stock_movements")).rows[0].n,0);
    assert.equal((await db.query("select has_function_privilege('authenticated','public.guard_stock_delivery_approval_invoice()','execute') as allowed")).rows[0].allowed,false);
  } finally { await db.close(); }
});
