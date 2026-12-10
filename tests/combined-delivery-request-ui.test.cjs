const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require('node:path').join(__dirname, '../combined-delivery-request.js'), 'utf8');

function setup({role='admin', result={data:'new-request'}}={}){
  const fields=Object.fromEntries(['Numbers','Load','Items','Submit','Date','Address','Note'].map(key=>['#combinedDo'+key, {
    value:'', disabled:false, textContent:'', addEventListener(_,fn){this.change=fn}, querySelectorAll(){return []}
  }]));
  const form={isConnected:true,querySelector:s=>fields[s]};
  fields['#combinedDoDate'].value='2027-01-02';
  fields['#combinedDoAddress'].value='Shared fictional delivery address';
  const calls=[],notices=[];
  const window={};
  const db={rpc:async(name,args)=>{
    calls.push([name,args]);
    if(name==='get_combined_do_invoice_lines')return {data:[{
      invoice_no:args.p_invoice_no,sales_order_item_id:'item-'+args.p_invoice_no,
      invoice_part_id:args.p_invoice_no.endsWith('2')?'invoice-part':null,
      product_code:'SAME-SKU',item_name:'Synthetic product',available_qty:5
    }]};
    if(name==='submit_combined_delivery_request')return result;
    return {data:'DO2701-001'};
  }};
  vm.runInNewContext(source,{window,document:{getElementById:()=>form},db,state:{profile:{role}},showToast:s=>notices.push(s),openModal(){},closeModal(){},crypto:{randomUUID:()=> 'draft-token'}});
  const select=(indexes, quantities)=>{fields['#combinedDoItems'].querySelectorAll=()=>indexes.map((index,i)=>({dataset:{combinedIndex:index},closest:()=>({querySelector:()=>({value:quantities[i]??5})})}));};
  const load=async(s='TK2701-001,TK2701-002')=>{fields['#combinedDoNumbers'].value=s;await fields['#combinedDoLoad'].onclick();};
  return {window,calls,notices,fields,form,select,load,submit:()=>form.onsubmit({preventDefault(){}})};
}

test('same SKU on two invoices submits once with both original invoice references',async()=>{
  const x=setup();x.window.openCombinedDeliveryRequest();await x.load();x.select([0,1],[1,3]);await x.submit();
  const submitted=x.calls.filter(c=>c[0]==='submit_combined_delivery_request');assert.equal(submitted.length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(submitted[0][1].p_items)),[
    {sales_order_item_id:'item-TK2701-001',invoice_part_id:null,qty:1},
    {sales_order_item_id:'item-TK2701-002',invoice_part_id:'invoice-part',qty:3}
  ]);
  assert.equal(submitted[0][1].p_client_token,'draft-token');
  assert.equal(submitted[0][1].p_delivery_address,'Shared fictional delivery address');
  assert.match(x.notices.at(-1),/DO2701-001/);
});

test('one invoice selected and excessive quantity both block submit',async()=>{
  const x=setup();x.window.openCombinedDeliveryRequest();await x.load();x.select([0],[1]);await x.submit();assert.match(x.notices.at(-1),/two different invoices/);
  x.select([0,1],[1,6]);await x.submit();assert.match(x.notices.at(-1),/against what is available/);
  assert.equal(x.calls.some(c=>c[0]==='submit_combined_delivery_request'),false);
});

test('editing invoice selection invalidates a loaded draft',async()=>{
  const x=setup();x.window.openCombinedDeliveryRequest();await x.load();x.select([0,1],[1,3]);
  x.fields['#combinedDoNumbers'].value='TK2701-003,TK2701-004';x.fields['#combinedDoNumbers'].change();await x.submit();
  assert.equal(x.fields['#combinedDoSubmit'].disabled,true);
  assert.equal(x.calls.some(c=>c[0]==='submit_combined_delivery_request'),false);
});

test('uncertain delivery stays disabled to avoid resubmitting',async()=>{
  const x=setup({result:{data:null}});x.window.openCombinedDeliveryRequest();await x.load();x.select([0,1],[1,3]);await x.submit();
  assert.equal(x.fields['#combinedDoSubmit'].disabled,true);assert.match(x.notices.at(-1),/Check DO Requests/);
});

test('outside Sales and Management cannot open the form',()=>{
  const x=setup({role:'accountant'});x.window.openCombinedDeliveryRequest();
  assert.match(x.notices.at(-1),/access required/i);assert.equal(x.form.onsubmit,undefined);
});
