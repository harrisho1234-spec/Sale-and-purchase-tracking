const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {JSDOM}=require('jsdom');
const source=readFileSync(require('node:path').join(__dirname,'../company-daily-work.js'),'utf8');
const task=(id,title,overrides={})=>({id,title,assigneeId:'project',department:'Project',category:'Other',priority:'Medium',status:'In Progress',requestStatus:'Approved',...overrides});
async function fixture(t){
 const {window:w}=new JSDOM('<h1 id="pageTitle"></h1><p id="pageSubtitle"></p><main id="content"></main>',{runScripts:'dangerously'});
 t.after(()=>w.close());
 w.state={profile:{role:'project'}};w.renderNav=()=>{};
 const a=task('arredoluce','Arredoluce training'), b=task('mockup','Bedroom mockup');
 const calls=[],messages=[],confirmations=[];
 const fresh={actor:{id:'project',department:'Project',role:'project'},staff:[],tasks:[a,b,task('cancelled','Visit LP Home',{status:'Cancelled'})],daily:[]};
 let hook;
 w.db={functions:{invoke:async(_,{body})=>{
  calls.push(JSON.parse(JSON.stringify(body)));
  if(hook){const result=await hook(body);if(result)return result;}
  return {data:{ok:true,data:body.action==='company_list'?fresh:{}}};
 }}};
 w.toast=(msg,error)=>messages.push({msg,error});
 w.confirm=msg=>{confirmations.push(msg);return true;};
 w.eval(source);await w.go('company-daily');
 calls.length=0;
 const d=w.document;
 const choose=(...ids)=>{for(const el of d.querySelectorAll('[data-company-am]'))el.checked=ids.includes(el.value)};
 const submit=()=>w.companyDailySubmitAM(d.querySelector('button[onclick="companyDailySubmitAM(this)"]'));
 return {w,d,fresh,calls,messages,confirmations,choose,submit,onRequest:fn=>{hook=fn}};
}
test('cancelled task absent; approved in-progress task alone submits after a fresh check',async t=>{
 const x=await fixture(t);
 assert.equal(x.d.querySelector('[data-company-am][value="cancelled"]'),null);
 x.choose('arredoluce');await x.submit();
 assert.deepEqual(x.calls.map(c=>c.action),['company_list','company_submit_am','company_list']);
 assert.deepEqual(x.calls[1].payload.taskIds,['arredoluce']);
 assert.match(x.confirmations[0],/1 task.*\n\n• Arredoluce training/s);
});
test('a checked task hidden by search cannot be silently included or dropped',async t=>{
 const x=await fixture(t);x.choose('arredoluce','mockup');
 x.w.companyProjectFilterAMTasks('Arredoluce');await x.submit();
 assert.equal(x.calls.length,0);assert.equal(x.confirmations.length,0);
 assert.match(x.messages.at(-1).msg,/hidden by search/);
});
test('a stale task changed on the server blocks the entire save and names the task',async t=>{
 const x=await fixture(t);x.choose('arredoluce','mockup');
 x.fresh.tasks[1]={...x.fresh.tasks[1],status:'Cancelled'};
 await x.submit();
 assert.ok(x.calls.every(c=>c.action==='company_list'));
 assert.match(x.messages.at(-1).msg,/Bedroom mockup/);
 assert.deepEqual([...x.d.querySelectorAll('[data-company-am]:checked')].map(el=>el.value),['arredoluce']);
});
test('a recovered existing plan is shown without sending another write',async t=>{
 const x=await fixture(t);x.choose('arredoluce');
 x.fresh.daily=[{date:x.d.querySelector('input[type=date]').value,userId:'project',amStatus:'Submitted',taskIds:['arredoluce']}];
 await x.submit();
 assert.ok(x.calls.every(c=>c.action==='company_list'));
 assert.match(x.messages.at(-1).msg,/already saved/);
});
test('rapid clicks and a backend rejection never trigger a second write',async t=>{
 const x=await fixture(t);x.choose('arredoluce');
 x.onRequest(body=>body.action==='company_submit_am'?{data:{ok:false,error:'Selected tasks must be approved and assigned to you'}}:null);
 await Promise.all([x.submit(),x.submit(),x.submit()]);
 assert.equal(x.calls.filter(c=>c.action==='company_submit_am').length,1);
 assert.match(x.messages.at(-1).msg,/passed the latest task check.*Arredoluce training/);
});
