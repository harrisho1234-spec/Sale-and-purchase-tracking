'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const gas=f=>read('google-apps-script/sales-daily-plan/'+f+'.gs');
const ID='00000000-0000-4000-8000-000000000001';
const OTHER='00000000-0000-4000-8000-000000000002';
const headers=['Kind','Account ID','Effective Date','Mon','Tue','Wed','Thu','Fri','Sat','Sun','Day Status'];
const begin=['START','*','2026-12-01'];
const weekly=(id,sunday='OFF',from='2026-12-01')=>['WEEK',id,from,'WORK','WORK','WORK','WORK','WORK','WORK',sunday];
const day=(id,date,kind)=>['DAY',id,date,'','','','','','','',kind];
function create(rows){
 let now=Date.parse('2026-12-19T01:00:00+07:00'),i=0;
 class Clock extends Date{constructor(...a){super(...(a.length?a:[now]))}static now(){return now}}
 class Sheet {
  constructor(rows=[[]]){this.rows=rows.map(r=>[...r])}
  getDataRange(){return {getValues:()=>this.rows.map(r=>[...r]),getDisplayValues:()=>this.rows.map(r=>r.map(v=>String(v??'')))}}
  getLastColumn(){return Math.max(0,...this.rows.map(r=>r.length))}
  getMaxColumns(){return 40}
  appendRow(r){this.rows.push([...r]);return this}
  deleteRow(n){this.rows.splice(n-1,1)}
  getRange(n,c,h,w){return {setValues:vals=>{assert.equal(vals.length,h);vals.forEach((v,j)=>{
    assert.equal(v.length,w);const r=this.rows[n+j-1]??(this.rows[n+j-1]=[]);v.forEach((x,z)=>{r[c+z-1]=x});
  })},setValue:x=>{this.rows[n-1][c-1]=x}}}
 }
 const maps=new Map(['Daily Reports','Plan Tasks','Manager Reviews','Audit Log'].map(x=>[x,new Sheet()]));
 if(rows)maps.set('Evening Work Calendar',new Sheet([headers,...rows]));
 const ss={getName:()=> 'Test Calendar',getSheetByName:n=>maps.get(n)||null,insertSheet:n=>{const sh=new Sheet();maps.set(n,sh);return sh}};
 const c={Date:Clock,Utilities:{getUuid:()=>String(++i),formatDate:d=>new Date(d.getTime()+7*3600000).toISOString().slice(0,10)},SpreadsheetApp:{flush(){}},LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})}};
 vm.createContext(c);vm.runInContext([gas('WorkingDeadline'),gas('Code'),gas('CompanyDaily')].join('\n'),c);
 return {c,ss,maps,at:t=>{now=Date.parse(t)}, cal:()=>c.wdLoadCalendar(ss)};
}
const planDate='2026-12-19'; // Saturday.
const sales={user_id:ID,display_name:'Synthetic employee',role:'sales',can_write:true,can_review:false};
const project={user_id:ID,name:'Synthetic employee',role:'project',department:'Project',can_review:false,staff:[{id:ID,department:'Project',name:'Synthetic employee'}]};
const manager={user_id:OTHER,name:'Manager',role:'manager',can_review:true,sales_people:[{user_id:ID}]};

test('Saturday cutoff is Monday unless the roster says this person works Sunday',()=>{
 const {c,cal}=create([begin,weekly(ID),weekly(OTHER,'WORK')]);
 assert.equal(c.wdResolve(cal(),ID,planDate).due,'2026-12-21T10:00:00+07:00');
 assert.equal(c.wdResolve(cal(),OTHER,planDate).due,'2026-12-20T10:00:00+07:00');
 assert.equal(c.wdResolve(cal(),ID,'2026-11-28').mode,'calendar_day');
 assert.equal(c.wdResolve(cal(),'00000000-0000-4000-8000-000000000003',planDate).mode,'schedule_unconfigured');
});

test('company closures and individual roster days apply in order, including across the year',()=>{
 const {c,cal}=create([begin,weekly(ID),day('*','2027-01-01','OFF'),day(ID,'2027-01-02','OFF')]);
 const r=c.wdResolve(cal(),ID,'2026-12-31');
 assert.equal(r.due,'2027-01-04T10:00:00+07:00');
 assert.equal(c.wdHasPassed(r,Date.parse('2027-01-04T03:00:00Z')),false);
 assert.equal(c.wdHasPassed(r,Date.parse('2027-01-04T03:00:01Z')),true);
 const override=create([begin,weekly(ID),day('*','2026-12-20','OFF'),day(ID,'2026-12-20','WORK')]);
 assert.equal(override.c.wdResolve(override.cal(),ID,planDate).due,'2026-12-20T10:00:00+07:00');
});

test('unpublished or conflicting rotating dates do not invent a late flag',()=>{
 const unknown=create([begin,weekly(ID,'ROSTER')]);
 const r=unknown.c.wdResolve(unknown.cal(),ID,planDate);
 assert.equal(r.mode,'roster_pending');assert.equal(r.due,null);
 assert.equal(unknown.c.wdHasPassed(r,Date.parse('2026-12-22T05:00:00Z')),false);
 const published=create([begin,weekly(ID,'ROSTER'),day(ID,'2026-12-20','OFF')]);
 assert.equal(published.c.wdResolve(published.cal(),ID,planDate).due,'2026-12-21T10:00:00+07:00');
 const conflict=create([begin,weekly(ID),day(ID,'2026-12-20','OFF'),day(ID,'2026-12-20','WORK')]);
 assert.equal(conflict.c.wdResolve(conflict.cal(),ID,planDate).due,null);
});

test('Sales uses the roster in enforcement, manager late permission, and recorded history',()=>{
 const {c,ss,maps,at}=create([begin,weekly(ID)]);
 const am=c.dispatch(ss,sales,'submit_am',{date:planDate,tasks:[{plan:'Follow-up',category:'Other'}]});
 const req={date:planDate,results:[{id:am.tasks[0].id,status:'Completed',result:'Confirmed'}]};
 assert.equal(am.pmDeadline,'2026-12-21T10:00:00+07:00');
 at('2026-12-20T11:00:00+07:00');
 assert.equal(c.dispatch(ss,sales,'read',{date:planDate}).reports[0].pmOverdue,false);
 assert.throws(()=>c.dispatch(ss,manager,'allow_late_pm',{reportId:am.id,reason:'Verified'}),/not past a confirmed deadline/);
 at('2026-12-21T10:00:01+07:00');
 assert.throws(()=>c.dispatch(ss,sales,'submit_pm',req),/2026-12-21/);
 c.dispatch(ss,manager,'allow_late_pm',{reportId:am.id,reason:'Approved exception'});
 c.dispatch(ss,sales,'submit_pm',req);
 maps.get('Evening Work Calendar').appendRow(day(ID,'2026-12-20','WORK'));
 const history=c.dispatch(ss,sales,'read',{date:planDate}).reports[0];
 assert.equal(history.pmDeadline,'2026-12-21T10:00:00+07:00');
 assert.equal(history.pmSubmittedLate,true);
});

test('Project accepts the Monday morning result after a Sunday day off and preserves the deadline',()=>{
 const {c,ss,maps,at}=create([begin,weekly(ID)]);
 const task=c.companyDispatch(ss,project,'company_save_task',{title:'Job',category:'Proposal',assigneeId:ID});
 const am=c.companyDispatch(ss,project,'company_submit_am',{date:planDate,taskIds:[task.id]});
 assert.equal(am.pmDeadline,'2026-12-21T10:00:00+07:00');
 at('2026-12-21T09:59:00+07:00');
 const res=c.companyDispatch(ss,project,'company_submit_pm',{date:planDate,results:[{id:task.id,status:'Completed',result:'Sent'}]});
 assert.equal(res.pmSubmittedLate,false);
 maps.get('Evening Work Calendar').appendRow(day(ID,'2026-12-20','WORK'));
 assert.equal(c.companyDispatch(ss,project,'company_list',{}).daily[0].pmDeadline,'2026-12-21T10:00:00+07:00');
});

test('Sales reminders wait for the actual due date and do not restore routine daily approvals',async()=>{
 const src=read('sales-daily-plan.js');
 const partial=src.slice(src.indexOf('const dailyAttentionCache='),src.indexOf('function dailyAttentionPanel'));
 const reports=[
  {id:'future',date:'2026-12-19',userId:ID,pmDeadline:'2026-12-21T10:00:00+07:00',amStatus:'Submitted',pmStatus:'Not Started'},
  {id:'pending',date:'2026-12-19',userId:ID,pmDeadline:null,pmDeadlineMode:'roster_pending',amStatus:'Submitted',pmStatus:'Not Started'},
  {id:'today',date:'2026-12-19',userId:ID,pmDeadline:'2026-12-20T10:00:00+07:00',amStatus:'Submitted',pmStatus:'Not Started'}
 ];
 const ctx={window:{},state:{user:{id:ID},profile:{role:'sales'}},access:async()=>{},ui:{config:{configured:true}},
  sales:()=>true,review:()=>false,api:async()=>({reports}),rememberDailyReports:()=>{},today:()=> '2026-12-20',
  backDays:()=> '2026-12-13',P:'sales-daily',R:'sales-daily-review',
  initialPmMissing:r=>r.amStatus==='Submitted'&&r.pmStatus!=='Submitted',deadlineFor:r=>r.pmDeadline,isOverdue:()=>false};
 vm.runInNewContext(partial,ctx);
 assert.deepEqual(Array.from((await ctx.window.getSalesDailyAttention()).missing,r=>r.id),['today']);
});
