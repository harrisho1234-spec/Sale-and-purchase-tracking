import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const migration=name=>readFileSync(new URL('../supabase/migrations/'+name,import.meta.url),'utf8');
const auth=`
  create role anon; create role authenticated; create role service_role;
  create schema auth;
  create function auth.uid() returns uuid language sql as \$\$select '${id(90)}'::uuid\$\$;
`;

test('direct converted SR edits are locked but an open SR and a standalone invoice remain editable',async()=>{
  const db=new PGlite();
  try {
    await db.exec(auth+`
      create table sales_orders(id uuid primary key,order_no text,invoice_no text,sales_invoice_no text,sr_no text,sales_flow_type text,order_type text,invoice_request_status text,invoice_issued_at timestamptz,customer_id uuid,order_date date,sales_rep_id uuid,order_discount numeric,notes text,sales_category text,currency text);
      create table sales_order_items(id uuid primary key,sales_order_id uuid,product_id uuid,product_code_snapshot text,item_name_snapshot text,line_kind text,qty numeric,unit_price numeric,discount_amount numeric,line_total numeric,notes text);
      create table sales_sr_invoice_parts(id uuid primary key,sales_order_id uuid,invoice_no text,status text,issued_at timestamptz);
      create table sales_sr_invoice_sources(invoice_part_id uuid,sales_order_id uuid);
      create function public.can_view_sales_order(uuid) returns boolean language sql as \$\$select true\$\$;
      grant select,update on sales_orders,sales_order_items to authenticated;
    `);
    const file=migration('20261212015200_lock_converted_sr_edit_requests.sql');
    const end=file.indexOf('CREATE OR REPLACE FUNCTION public.submit_sales_order_edit_request');
    assert.ok(end>0);
    await db.exec(file.slice(0,end));
    await db.query(`insert into sales_orders(id,order_no,sr_no,sales_flow_type,sales_invoice_no,invoice_request_status,invoice_issued_at) values
      ($1,'SR-1','SR-1','pre_order',null,null,null),
      ($2,'SR-2','SR-2','pre_order',null,null,null),
      ($3,'SR-3','SR-3','pre_order','TK2601-003','issued',now()),
      ($4,'TK2601-004',null,'stock_sale','TK2601-004','issued',now())`,[id(1),id(2),id(3),id(4)]);
    await db.query("insert into sales_sr_invoice_parts values($1,$2,'RK2601-002','issued',now());",[id(20),id(2)]);
    await db.query('insert into sales_order_items(id,sales_order_id,qty) values($1,$2,1)',[id(30),id(2)]);
    await db.exec('set role authenticated');
    for(const k of [2,3]) await assert.rejects(db.query("update sales_orders set notes='correction' where id=$1",[id(k)]),/Use the invoice workflow/);
    await assert.rejects(db.query("update sales_order_items set qty=2 where id=$1",[id(30)]),/Use the invoice workflow/);
    for(const k of [1,4]) {
      const r=await db.query("update sales_orders set notes='allowed' where id=$1 returning notes",[id(k)]);
      assert.equal(r.rows[0].notes,'allowed');
    }
  } finally { await db.close(); }
});

test('a rejected CN can reuse its number once with audit history retained; active and posted CNs cannot',async()=>{
  const db=new PGlite();
  try {
    await db.exec(auth+`
      create table sales_orders(id uuid primary key,customer_id uuid);
      create table sales_order_items(id uuid primary key,sales_order_id uuid,product_id uuid,product_code_snapshot text,item_name_snapshot text,qty numeric,unit_price numeric);
      create table sales_returns(id uuid primary key default gen_random_uuid(),cn_no text unique,sales_order_id uuid,customer_id uuid,return_date date,action text,reason text,status text,financial_effect text,credit_amount numeric,notes text,created_by uuid);
      create table sales_return_items(id uuid primary key default gen_random_uuid(),sales_return_id uuid,sales_order_item_id uuid,product_id uuid,product_code_snapshot text,item_name_snapshot text,qty numeric,unit_price numeric,condition text,disposition text,notes text,source_invoice_part_id uuid,historical_stock_reconciled boolean default false,historical_stock_reconciled_qty numeric default 0);
      create table cn_case_workflows(sales_return_id uuid primary key,approval_status text,financial_decision text,approved_by uuid,approved_at timestamptz,approval_note text,financial_decided_by uuid,financial_decided_at timestamptz,closed_at timestamptz,updated_at timestamptz);
      create table sales_credit_applications(sales_return_id uuid);
      create table cn_undelivered_postings(sales_return_id uuid);
      create table cn_stock_receipt_requests(sales_return_id uuid);
      create table cn_exchange_hold_requests(sales_return_id uuid);
      create table cn_reservation_release_tasks(sales_return_id uuid);
      create table stock_movements(reference_id uuid,reference_item_id uuid,affects_balance boolean);
      create function public.can_edit_sales_order(uuid) returns boolean language sql as \$\$select true\$\$;
    `);
    await db.exec(migration('20261212025423_reuse_rejected_credit_note_number_with_audit_history.sql'));
    await db.query('insert into sales_orders values($1,$2)',[id(1),id(99)]);
    await db.query("insert into sales_order_items values($1,$2,$3,'TEST','Test item',5,10)",[id(2),id(1),id(3)]);
    for (const [n,status] of [[10,'rejected'],[11,'approved'],[12,'rejected']]) {
      await db.query("insert into sales_returns(id,cn_no,sales_order_id,customer_id,status,financial_effect,credit_amount) values ($1,$2,$3,$4,'confirmed','none',0)",[id(n),'CN-TEST-'+n,id(1),id(99)]);
      await db.query("insert into cn_case_workflows(sales_return_id,approval_status,financial_decision,approval_note) values ($1,$2,'pending','Original decision')",[id(n),status]);
    }
    await db.query('insert into sales_return_items(sales_return_id,sales_order_item_id,qty) values($1,$2,5)',[id(10),id(2)]);
    await db.query('insert into cn_stock_receipt_requests values($1)',[id(12)]);
    const replace=(n,qty)=>db.query("select * from public.create_sales_return_multi(array[$1::uuid],$2,date '2026-12-17','return_to_stock',null,null,$3)",[id(1),'CN-TEST-'+n,JSON.stringify([{sales_order_item_id:id(2),qty,disposition:'return_to_stock'}])]);
    await assert.rejects(replace(10,6),/cannot exceed/);
    assert.equal((await db.query('select cn_no from sales_returns where id=$1',[id(10)])).rows[0].cn_no,'CN-TEST-10');
    const newId=(await replace(10,5)).rows[0].return_id;
    const history=await db.query("select r.cn_no,r.archived_rejected_cn_no,w.approval_status,w.approval_note from sales_returns r join cn_case_workflows w on w.sales_return_id=r.id where r.id=$1",[id(10)]);
    assert.deepEqual(history.rows,[{cn_no:'CN-TEST-10-REJECTED-1',archived_rejected_cn_no:'CN-TEST-10',approval_status:'rejected',approval_note:'Original decision'}]);
    assert.equal((await db.query('select replaces_rejected_cn_id from sales_returns where id=$1',[newId])).rows[0].replaces_rejected_cn_id,id(10));
    await assert.rejects(replace(10,1),/already in use/);
    await assert.rejects(replace(11,1),/already in use/);
    await assert.rejects(replace(12,1),/financial or stock activity/);
    assert.equal((await db.query('select count(*)::int as n from stock_movements')).rows[0].n,0);
  } finally { await db.close(); }
});
