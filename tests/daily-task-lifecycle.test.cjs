const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
function fixture(){
 let counter=0;const sheets=new Map();
 class Sheet{
  rows=[];columns=26;
  appendRow(row){this.rows.push([...row]);return this}
  getLastColumn(){return Math.max(0,...this.rows.map(r=>r.length))}
  getMaxColumns(){return this.columns}
  insertColumnsAfter(_,n){this.columns+=n}
  getLastRow(){return this.rows.length}
  getDataRange(){return {getDisplayValues:()=>this.rows.map(r=>Array.from({length:this.getLastColumn()},(_,i)=>String(r[i]??'')))}}
  getRange(n,c,h=1,w=1){return {setValues:data=>{assert.equal(data.length,h);data.forEach((r,i)=>{assert.equal(r.length,w);this.rows[n+i-1]??=[];r.forEach((v,j)=>this.rows[n+i-1][c+j-1]=v)})},setValue:v=>{this.rows[n-1][c-1]=v},getDisplayValues:()=>this.rows.slice(n-1,n-1+h).map(r=>Array.from({length:w},(_,j)=>String(r[c+j-1]??'')))}}
  deleteRow(n){this.rows.splice(n-1,1)}
 }
 const ss={getSheetByName:n=>sheets.get(n),insertSheet:n=>{const s=new Sheet();sheets.set(n,s);return s}};
 class TestDate extends Date{constructor(...args){super(...(args.length?args:['2026-11-30T05:00:00Z']))}static now(){return Date.parse('2026-11-30T05:00:00Z')}}
 const c={Date:TestDate,JSON,Intl,Utilities:{getUuid:()=>`00000000-0000-0000-0000-${String(++counter).padStart(12,'0')}`,formatDate:()=> '2026-11-30'},LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})},SpreadsheetApp:{flush(){}}};
 vm.createContext(c);vm.runInContext(read('google-apps-script/sales-daily-plan/Code.gs')+'\n'+read('google-apps-script/sales-daily-plan/CompanyDaily.gs'),c);
 for(const name of ['Daily Reports','Plan Tasks','Manager Reviews','Audit Log'])ss.insertSheet(name).appendRow(['header']);
 const a={user_id:'sales',role:'sales',display_name:'Sales',can_write:true},b={...a,user_id:'other'};
 const manager={user_id:'mgr',role:'manager',can_review:true,sales_people:[{user_id:'sales'}]};
 const staff=[{id:'project',name:'Project',department:'Project'},{id:'other',name:'Other',department:'Project'}];
 const p={user_id:'project',role:'project',department:'Project',name:'Project',staff};
 const pm={user_id:'pm',role:'project_manager',department:'Project',can_review:true,staff};
 const admin={...pm,user_id:'admin',role:'admin',all_departments:true};
 const sales=(actor,action,payload={})=>c.dispatch(ss,actor,action,payload);
 const company=(actor,action,payload={})=>c.companyDispatch(ss,actor,action,payload);
 return {c,ss,sheets,a,b,manager,p,pm,admin,sales,company};
}
for(const source of ['sales','project']){
 test(source+': archive, bulk validation, restore, confirmed deletion preserve reports and history',()=>{
  const x=fixture(),sales=source==='sales',actor=sales?x.a:x.p,manager=sales?x.manager:x.pm,admin=sales?x.manager:x.admin;
  const call=sales?x.sales:x.company,save=sales?'todo_save':'company_save_task',list=sales?'todo_list':'company_list',life=sales?'todo_lifecycle':'company_task_lifecycle';
  const t=call(actor,save,{title:'Visit site'}),other=call(sales?x.b:{...x.p,user_id:'other'},save,{title:'Other task'});
  const report=call(actor,sales?'submit_am':'company_submit_am',sales?{date:'2026-11-30',tasks:[{plan:'Visit site',category:'Other',todoTaskId:t.id}]}:{date:'2026-11-30',taskIds:[t.id]});
  const reportSheet=x.sheets.get(sales?'Daily Reports':'Company Daily Reports'),before=JSON.stringify(reportSheet.rows);
  const planBefore=sales?JSON.stringify(x.sheets.get('Plan Tasks').rows):null;
  assert.throws(()=>call(actor,life,{ids:[t.id,other.id],operation:'archive'}),/authorized|access denied/);
  const rows=()=>{const data=call(actor,list,{includeArchived:true});return sales?data.items:data.tasks};
  assert.equal(rows().find(r=>r.id===t.id).archivedAt,'');
  call(actor,life,{ids:[t.id,t.id],operation:'archive'});
  assert.ok(rows().find(r=>r.id===t.id).archivedAt);
  if(sales)assert.equal(call(actor,list).items.length,0);
  assert.throws(()=>call(actor,sales?'submit_am':'company_submit_am',sales?{date:'2026-11-29',tasks:[{plan:'again',category:'Other',todoTaskId:t.id}]}:{date:'2026-12-01',taskIds:[t.id]}),/authorized|approved|available/);
  assert.equal(JSON.stringify(reportSheet.rows),before);
  if(sales)assert.equal(JSON.stringify(x.sheets.get('Plan Tasks').rows),planBefore);
  assert.throws(()=>call(actor,life,{ids:[t.id],operation:'delete',confirm:'DELETE'}),/permission|Admin/);
  call(manager,life,{ids:[t.id],operation:'restore'});
  assert.equal(rows().find(r=>r.id===t.id).archivedAt,'');
  assert.throws(()=>call(admin,life,{ids:[t.id],operation:'delete'}),/confirmation/);
  call(admin,life,{ids:[t.id],operation:'delete',confirm:'DELETE'});
  assert.equal(JSON.stringify(reportSheet.rows),before);
  assert.throws(()=>call(admin,life,{ids:[t.id],operation:'restore'}),/unavailable/);
  const taskSheet=x.sheets.get(sales?'Sales To-Do':'Company Daily Tasks');
  assert.ok(taskSheet.rows.some(r=>r[0]===t.id));
  const history=call(actor,sales?'todo_history':'company_project_task_history',{id:t.id});
  assert.ok(sales?history.totalEvents>=4:history.total>=4);
  // Evening completion remains possible for already-submitted work after deletion.
  call(actor,sales?'submit_pm':'company_submit_pm',{date:'2026-11-30',results:[{id:sales?report.tasks[0].id:t.id,status:'Completed',result:'Completed site visit'}]});
  if(!sales)assert.ok(rows().find(r=>r.id===t.id).deletedAt);
 });
 test(source+': duplicate title warning includes archived tasks and requires explicit override',()=>{
  const x=fixture(),sales=source==='sales',actor=sales?x.a:x.p,call=sales?x.sales:x.company;
  const save=sales?'todo_save':'company_save_task',life=sales?'todo_lifecycle':'company_task_lifecycle';
  const first=call(actor,save,{title:'Site   Visit'});
  call(actor,life,{ids:[first.id],operation:'archive'});
  assert.ok(call(actor,save,{title:' site visit '}).duplicateWarning);
  assert.ok(call(actor,save,{title:' site visit ',allowDuplicate:true}).id);
 });
}
test('modal hides archived tasks, isolates bulk selection, confirms deletion and sends correct operations',async()=>{
 const {JSDOM}=require('jsdom'),dom=new JSDOM('<div id="modal"></div>',{url:'https://example.test'}),w=dom.window;
 const calls=[],rows=[{id:'a',title:'Active',assignee:'Staff'},{id:'b',title:'Archived',archivedAt:'2026-11-30'}];
 const c={window:w,document:w.document,state:{user:{id:'sales'},page:'sales-todo'},confirm:()=>true,prompt:()=> 'DELETE',alert:()=>{},openModal:(_,html)=>w.document.getElementById('modal').innerHTML=html,db:{functions:{invoke:async(_,req)=>{calls.push(req.body);return {data:{ok:true,data:req.body.action==='todo_list'?{lifecycleVersion:1,items:rows,canDelete:true}:{updated:1}}}}}}};
 vm.createContext(c);vm.runInContext(read('daily-task-lifecycle.js'),c);
 await w.openDailyTaskManager('sales');
 assert.ok(w.document.querySelector('[aria-label="Select Active"]'));
 assert.equal(w.document.querySelector('[aria-label="Select Archived"]'),null);
 w.dailyTaskSelectAll();await w.dailyTaskAction('archive');
 assert.equal(calls.find(x=>x.action==='todo_lifecycle').payload.ids.join(','),'a');
 w.dailyTaskView(true);assert.ok(w.document.querySelector('[aria-label="Select Archived"]'));
 await w.dailyTaskAction('delete','b');
 assert.equal(calls.filter(x=>x.action==='todo_lifecycle').at(-1).payload.confirm,'DELETE');
});
test('HTTP entrypoint accepts lifecycle actions only after authenticating the caller',()=>{
 const x=fixture();let authenticated=0;
 x.c.respond=data=>data;
 x.c.companyAuthenticate=()=>{authenticated++;return x.p};
 x.c.authenticate=()=>{authenticated++;return x.a};
 x.c.PropertiesService={getScriptProperties:()=>({getProperty:()=> 'sheet'})};
 x.c.SpreadsheetApp.openById=()=>x.ss;
 for(const [actor,save,action] of [[x.a,'todo_save','todo_lifecycle'],[x.p,'company_save_task','company_task_lifecycle']]){
  const task=(action.startsWith('company')?x.company:x.sales)(actor,save,{title:'HTTP task'});
  const response=x.c.doPost({postData:{contents:JSON.stringify({token:'verified-test-token',action,payload:{ids:[task.id],operation:'archive'}})}});
  assert.equal(response.ok,true);assert.equal(response.data.updated,1);
 }
 assert.equal(authenticated,2);
 x.c.companyAuthenticate=()=>{throw Error('Access denied')};
 assert.equal(x.c.doPost({postData:{contents:JSON.stringify({action:'company_task_lifecycle',payload:{ids:['x'],operation:'archive'}})}}).ok,false);
});
