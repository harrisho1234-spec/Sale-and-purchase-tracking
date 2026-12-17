'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const M=require('../sales-next-action.js');
const read=file=>readFileSync(path.join(__dirname,'..',file),'utf8');
const order=(x={})=>({id:'o1',order_no:'TK-1001',customer_name:'Example Co',status:'confirmed',currency:'USD',
  amount_paid:100,balance_due:0,return_financial:{cn_count:0},return_workflows_available:true,
  items:[{id:'i1',line_kind:'product',fulfillment_status:'delivered',source_type:'stock'}],...x});
const meta=(x={})=>({delivery:[],payments:[],openDOs:[],deliveredDOs:[],...x});
const byLabel=(v,label)=>v.stages.find(x=>x.label===label)?.text;
const cn=(x={})=>({cn_no:'CN-TEST-1001',approval_status:'approved',action:'return_to_stock',financial_decision:'pending',stock_complete:false,...x});
function withCN(row,o={}){return order({return_financial:{cn_count:1},return_cn_cases:[row],...o})}

test('approved return with no warehouse receipt goes to Warehouse, not another approval',()=>{
 const out=M.summarize(withCN(cn()),meta());
 assert.deepEqual(out.actions[0],{owner:'Warehouse',label:'Confirm return receipt',reason:'CN-TEST-1001 · Record receipt only after the items physically come back.'});
 assert.match(byLabel(out,'Returns / CN'),/Warehouse receipt pending/);
 assert.ok(!out.actions.some(a=>a.owner==='Manager'||a.owner==='Accounting'));
});

test('CN moves from manager approval to warehouse to accounting; rejected and closed cases are not actionable',()=>{
 const pending=M.summarize(withCN(cn({approval_status:'pending'})),meta());
 assert.equal(pending.actions[0].owner,'Manager');
 const received=M.summarize(withCN(cn({stock_complete:true})),meta());
 assert.equal(received.actions[0].owner,'Accounting');
 const canceled=M.summarize(withCN(cn({action:'cancel_undelivered'})),meta());
 assert.equal(canceled.actions[0].label,'Check reservation release');
 for(const item of [cn({approval_status:'rejected'}),cn({closed_at:'2026-12-17'}),cn({stock_complete:true,financial_decision:'credit_ar'})]){
  assert.equal(M.summarize(withCN(item),meta()).actions.length,0);
 }
});

test('no financial decision is inferred from missing CN checks or a valid zero',()=>{
 const v=M.summarize(withCN(cn({stock_complete:null})),meta({payments:null,delivery:null}));
 assert.equal(v.actions.length,0);
 assert.match(byLabel(v,'Returns / CN'),/not verified/);
 assert.match(byLabel(v,'Payments'),/Request status unavailable/);
 assert.match(M.render(order({return_financial:null,amount_paid:null,balance_due:null}),meta({payments:null,delivery:null})),/Some statuses are unavailable/);
 assert.doesNotMatch(M.render(order({amount_paid:null,balance_due:null}),meta({payments:null})),/USD 0\.00/);
});

test('documents distinguish unissued SR, awaiting approval, partially issued SR, and linked TK/RK numbers',()=>{
 const sr=order({order_no:'SR-1001',sales_flow_type:'pre_order',items:[]});
 assert.equal(M.summarize(sr,meta()).actions[0].label,'Check invoice issuance');
 assert.equal(M.summarize({...sr,linked_pending_count:1},meta()).actions[0].owner,'Manager');
 assert.match(byLabel(M.summarize({...sr,linked_documents:[{status:'issued',invoice_no:'RK-1002'},{status:'pending',invoice_no:'TK-1003'}]},meta()),'Invoice'),/^RK-1002 · Partial issuance$/);
});

test('open delivery reuses the DO; does not ask for a duplicate DO or treat a combined quantity as an invoice quantity',()=>{
 const o=order({items:[{id:'i1',fulfillment_status:'arrived',source_type:'stock'}]});
 const status=meta({delivery:[{requested_qty:1,available_do_qty:1}],openDOs:[{do_no:'DO-TEST-1',total_requested_qty:80}]});
 const out=M.summarize(o,status);
 assert.equal(out.actions[0].owner,'Warehouse');
 assert.match(byLabel(out,'Delivery order'),/DO-TEST-1/);
 assert.doesNotMatch(byLabel(out,'Delivery order'),/\b80\b/);
 assert.equal(M.summarize(o,meta({delivery:[{available_do_qty:3,requested_qty:0}]})).actions[0].label,'Check eligible lines for a DO');
});

test('historical preorder issue without a line link goes to Admin, not to a duplicate release',()=>{
 const o=order({order_no:'SR-1002',sales_flow_type:'pre_order',sales_invoice_no:'TK-1003',linked_fully_issued:true,
  linked_documents:[{invoice_no:'TK-1003',status:'issued',kind:'legacy'}],items:[{id:'i1',source_type:'pre_order',fulfillment_status:'arrived'}]});
 const out=M.summarize(o,meta({delivery:[{requested_qty:24,available_do_qty:0}],openDOs:[{do_no:'DO-TEST-2'}]}));
 assert.equal(out.actions[0].owner,'Admin');
 assert.match(out.actions[0].reason,/earlier delivery/);
 assert.equal(M.summarize(order({_legacySrInvoiceMirror:true,balance_due:30}),meta()).actions.length,1);
 assert.equal(M.summarize(order({status:'cancelled'}),meta()).actions.length,0);
});

test('payment awaiting approval is separate from posted amount and payment follow-up',()=>{
 const o=order({amount_paid:80,balance_due:25});
 const r=M.summarize(o,meta({payments:[{id:'p'}]}));
 assert.equal(r.actions[0].owner,'Accounting');
 assert.match(byLabel(r,'Payments'),/USD 80\.00 recorded as paid · USD 25\.00 balance · Approval pending/);
 assert.equal(M.summarize(o,meta()).actions[0].label,'Follow up on the balance');
 assert.equal(M.summarize(o,meta({payments:null})).actions.length,0);
});

test('service fees do not request a DO, and a cancelled order never asks for money',()=>{
 const srv=order({balance_due:15,items:[{line_kind:'fee',source_type:'service'}]});
 const r=M.summarize(srv,meta());
 assert.match(byLabel(r,'Delivery order'),/service-only/);
 assert.equal(r.actions[0].label,'Follow up on the balance');
 assert.equal(M.summarize({...srv,status:'cancelled'},meta()).actions.length,0);
});

test('only exact in-scope DO rows and invoice aliases are used',()=>{
 const o=order();
 assert.deepEqual(M.allowedDoRows([{sales_order_id:'o2',items:[{sales_order_item_id:'i2'}]},{sales_order_id:'o2',items:[{sales_order_item_id:'i1'}]}],o).map(r=>r.items[0].sales_order_item_id),['i1']);
 assert.deepEqual(M.allowedDoRows([
  {document_no:'TK-10010',customer_name:'Example Co',do_no:'wrong'},
  {document_no:'TK-1001',customer_name:'Another Co',do_no:'wrong customer'},
  {document_no:'RK-3000 / TK-1001',customer_name:'Example Co',do_no:'correct'}
 ],o,true).map(r=>r.do_no),['correct']);
});

test('loading a card uses current scoped readers only, with no inventory lookup if permission is absent',async()=>{
 const calls=[];
 const db={
  rpc:async(name,args)=>{calls.push({name,args});return {data:[]}},
  from(name){calls.push({name});return {select(field){calls.push({field});return this},eq(key,value){calls.push({key,value});return this},limit:async()=>({data:[]})}}
 };
 await M.load(db,order(),false);
 assert.deepEqual(calls.map(c=>c.name).filter(Boolean).sort(),['get_sales_order_do_request_status','sales_payment_requests']);
 assert.ok(calls.some(c=>c.key==='sales_order_id'&&c.value==='o1'));
 assert.ok(calls.some(c=>c.field==='id'));
 calls.length=0;
 await M.load(db,order(),true);
 assert.ok(calls.some(c=>c.name==='get_inventory_do_history'&&c.args.p_search==='TK-1001'));
 assert.ok(!calls.some(c=>/insert|update|delete|submit|approve/.test(c.name||'')));
 db.rpc=async()=>({error:new Error('scope denied')});
 assert.equal((await M.load(db,order(),false)).delivery,null);
});

test('Sales Tracking panel is lazy, permission-scoped, and will not show a stale result after account change',async()=>{
 const page=read('tracking-redesign.js');
 const start=page.indexOf('  const nextActionCache=');
 const end=page.indexOf('  function injectStyles()',start);
 assert.ok(start>0&&end>start);
 const o=order(),span={dataset:{salesNextAction:'o1'},isConnected:true,innerHTML:'Loading',removeAttribute(){}};
 const root={querySelectorAll:()=>[span]};
 let resolve,loads=0;
 const ctx={root,state:{user:{id:'u1'},profile:{role:'sales'}},ui:{salesOrders:[o]},db:{},
  repContextId:()=>null,SalesNextAction:{load:()=>{loads++;return new Promise(r=>{resolve=r})},render:(o,details)=>details.delivery===null?'Checking':'<b>old result</b>'}};
 ctx.window=ctx;
 vm.runInNewContext(page.slice(start,end)+'this.fill=populateSalesNextActions;',ctx);
 ctx.fill(root);ctx.fill(root);
 assert.equal(loads,1);
 ctx.state.user.id='u2';resolve(meta());
 await new Promise(setImmediate);
 assert.equal(span.innerHTML,'Checking');
 assert.match(page,/data-sales-next-action/);
 assert.match(page,/populateSalesNextActions\(root\);/);
 assert.match(read('index.html'),/sales-next-action\.js\?v=[^"]+"[\s\S]*tracking-redesign\.js\?v=[^"]+"/);
});

test('order and CN labels are rendered as text, not markup',()=>{
 const o=withCN(cn({cn_no:'<script>alert(1)</script>'}));
 const html=M.render(o,meta());
 assert.match(html,/&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
 assert.doesNotMatch(html,/<script>/);
});
