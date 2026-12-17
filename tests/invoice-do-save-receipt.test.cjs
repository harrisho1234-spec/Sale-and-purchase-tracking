const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const script=fs.readFileSync(path.join(__dirname,'..','sales-do-save-confirmation.js'),'utf8');

function setup(){
  const result={html:'',events:[]};
  const api={
    openModal(title,html){result.html=html;},closeModal(){result.events.push('close');},
    showToast(message){result.events.push(message);},async go(route){result.events.push(route);},
    async openExistingSalesDoRequest(id){result.events.push('open:'+id);}
  };
  api.window=api;
  vm.runInNewContext(script,api);
  return {api,result};
}

test('invoice save does not claim a DO was submitted without a confirmed result',()=>{
  const {api,result}=setup();
  api.showSavedSalesDoConfirmation({orderId:'1',documentNo:'TK-TEST'});
  assert.match(result.html,/No DO requested/);
  assert.doesNotMatch(result.html,/DO Request Created/);
  api.showSavedSalesDoConfirmation({orderId:'1',documentNo:'TK-TEST',doError:'Timeout',doUnconfirmed:true});
  assert.match(result.html,/Check Stock .* before submitting again/);
  assert.doesNotMatch(result.html,/Request DO Now|DO Request Created/);
  api.showSavedSalesDoConfirmation({orderId:'1',documentNo:'TK-TEST',hasDo:true,doNo:'DO-TEST'});
  assert.match(result.html,/DO Request Created[\s\S]*DO-TEST/);
  assert.doesNotMatch(result.html,/Request DO Now/);
});

test('retry uses the saved invoice, not a new order; an unissued SR cannot retry',async()=>{
  const {api,result}=setup();
  api.showSavedSalesDoConfirmation({orderId:'8',documentNo:'TK-TEST',doError:'Request rejected'});
  assert.match(result.html,/Request DO Now/);
  await api.requestDoFromOrderConfirmation();
  assert.deepEqual(result.events,['close','sales-orders','open:8']);
  api.showSavedSalesDoConfirmation({orderId:'9',documentNo:'SR-TEST',flowType:'pre_order'});
  assert.match(result.html,/TK\/RK invoice required for DO/);
  assert.doesNotMatch(result.html,/Request DO Now/);
  await api.requestDoFromOrderConfirmation();
  assert.match(result.events.at(-1),/official TK\/RK/);
  assert.ok(!result.events.includes('open:9'));
});
