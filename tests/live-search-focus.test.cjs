const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const read=name=>fs.readFileSync(require('node:path').join(__dirname,'..',name),'utf8');
const helper=read('stable-live-search.js');
const markup=value=>'<input id="query" data-live-search="route" value="'+value+'" oninput="applyLiveSearch(event,route)">';
function fixture() {
  const {window}=new JSDOM('<main id="content">'+markup('')+'</main><button id="elsewhere">Other</button>',{runScripts:'dangerously'});
  window.eval(helper);
  const d=window.document,root=d.getElementById('content');
  return {window,d,root, field:()=>d.getElementById('query')};
}
function sendInput(window,input,isComposing=false){
  input.dispatchEvent(new window.InputEvent('input',{bubbles:true,isComposing}));
}
test('full-panel search keeps keyboard focus and caret through rapid typing and middle edits',()=>{
  const {window,d,root,field}=fixture();
  let filtered='';
  window.route=value=>{filtered=value;root.innerHTML=markup(value)};
  field().focus();
  for(const c of 'Chantha'){
    const active=d.activeElement;
    assert.equal(active,field());
    active.value+=c;active.setSelectionRange(active.value.length,active.value.length);
    sendInput(window,active);
  }
  assert.equal(filtered,'Chantha');
  const active=field();
  active.value='Chaantha';active.setSelectionRange(3,4,'backward');
  sendInput(window,active);
  assert.deepEqual([d.activeElement===field(),field().selectionStart,field().selectionEnd,field().selectionDirection],[true,3,4,'backward']);
  window.close();
});
test('IME leaves the original field mounted until composition commits',async()=>{
  const {window,d,root,field}=fixture();
  const calls=[];window.route=value=>{calls.push(value);root.innerHTML=markup(value)};
  const input=field();input.focus();
  input.dispatchEvent(new window.CompositionEvent('compositionstart',{bubbles:true}));
  input.value='ចាន់';sendInput(window,input,true);
  assert.equal(field(),input);assert.equal(d.activeElement,input);assert.deepEqual(calls,[]);
  input.dispatchEvent(new window.CompositionEvent('compositionend',{bubbles:true}));
  sendInput(window,input);
  await new Promise(resolve=>window.setTimeout(resolve,5));
  assert.deepEqual(calls,['ចាន់']);assert.equal(d.activeElement,field());
  window.close();
});
test('later paints restore the latest caret without taking focus from another control',()=>{
  const {window,d,root,field}=fixture();
  field().focus();field().value='Query';field().setSelectionRange(2,2);
  window.replaceLiveSearchContent(root,markup('Old'));
  assert.equal(field().value,'Query');assert.equal(field().selectionStart,2);
  const other=d.getElementById('elsewhere');other.focus();
  window.replaceLiveSearchContent(root,markup('Next'));
  assert.equal(d.activeElement,other);
  window.close();
});
test('the exact Online / Showroom filter updates results without replacing the field',()=>{
  const {window,d,root,field}=fixture();
  root.insertAdjacentHTML('beforeend','<div id="customerActivityResults"></div>');
  const live=read('customer-activity.js');
  const block=live.match(/window\.setActivitySearch=function\(v\)\{[\s\S]*?\n  \};/)[0];
  window.eval("let activityState={search:'',page:5};const filteredActivityRows=()=>[activityState.search];const activityPageRows=rows=>rows;const activityRowsHtml=rows=>rows[0];const activityPager=()=>':'+activityState.page;"+block);
  window.route=window.setActivitySearch;
  const input=field();input.focus();
  for(const c of 'Chantha'){input.value+=c;sendInput(window,input);assert.equal(field(),input);assert.equal(d.activeElement,input)}
  assert.equal(d.getElementById('customerActivityResults').textContent,'Chantha:1');
  window.close();
});
test('affected full-panel paths opt in and async procurement paints use the actual render helper',()=>{
  const checks={
    'customer-activity.js':'setActivitySearch','customer-database.js':'setLeadSearch',
    'tracking-redesign.js':'setSalesSearch','document-flow.js':'setTrackingSearch',
    'procurement-workspace.js':'setProcurementSearch','procurement-item-status.js':'setProcurementSearch','procurement-needs-ordering.js':'setProcurementSearch',
    'company-daily-work.js':'companyProjectTodoSearch','company-daily-legacy.js':'companyLegacySearch',
    'daily-task-lifecycle.js':'dailyTaskSearch','marketing-management.js':'marketingFilter',
    'granular-access-control.js':'setAccessBuilderSearch'
  };
  for(const [filename,handler] of Object.entries(checks)){
    const src=read(filename);
    assert.ok(src.includes('oninput="applyLiveSearch(event,'+handler+')"'),filename);
    if(filename.startsWith('procurement-'))assert.ok(src.includes('replaceLiveSearchContent('),filename);
  }
  assert.match(read('index.html'),/stable-live-search\.js\?v=20261219-live-search1/);
});
