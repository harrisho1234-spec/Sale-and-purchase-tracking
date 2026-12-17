/* L'Imperial Company Daily Work — add as a second file to the existing
 * Sales Daily Apps Script project. Uses isolated Google Sheets tabs.
 * Every entrypoint requires a verified active staff Supabase login. */
const CD_CATS={
 Sales:['Customer Follow-up','Showroom / Page','Online Inquiries','Product Content','Quotation / SR','Other'],
 Marketing:['Artwork / Poster','Video','Photo','Content Writing','Social Media','Promotion','Event','Catalog','Other'],
 Stock:['Stock Receiving','Stock Count','Stock Transfer','Delivery Preparation','DO Release','Stock Adjustment','Other'],
 Project:['Project Site Visit','Customer / Contractor Coordination','Installation Scheduling','Delivery Coordination','Project Progress Follow-up','Measurement / Site Inspection','Supplier / Technician Coordination','Documentation & Reporting','Mock-up','Proposal','3D Rendering','Drawing Revision','Other'],
 'Product Assistant':['Product Code Verification','Catalog Update','Product Photo','Price Verification','Product Selection','Quotation Support','Other'],
 Management:['Review','Coordination','Other']
};
const CD_HEADERS={
 tasks:['ID','Title','Department','Category','Description','Assignee ID','Assignee','Requester ID','Requester','Requester Department','Status','Request Status','Priority','Due Date','Progress','Result','Related Ref','Updated At','Created At','Created By','Dependency Party','Dependency Details','Reschedule Reason','Rescheduled To','Archived At','Archived By','Deleted At','Deleted By'],
 daily:['ID','Date','User ID','Department','AM Status','AM At','Task IDs JSON','PM Status','PM At','Results JSON','Review Status','Manager Comment','Reviewed By','Reviewed At','Late PM Allowed','Late Approved By','Late Approved At','Original Task IDs JSON','Plan Revisions JSON','Project AM Review Status','AM Reviewed By','AM Reviewed At','Project AM Edit Requests JSON','Project AM Manager Comment'],
 audit:['When','Actor ID','Action','Entity','Entity ID','Before JSON','After JSON']
};
function companyAuthenticate(token){
 token=String(token||'');if(!token||token.length>6000)throw Error('Sign in first');
 const props=PropertiesService.getScriptProperties(),url=props.getProperty('SUPABASE_URL'),key=props.getProperty('SUPABASE_ANON_KEY');
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url||'')||!key)throw Error('Authentication not configured');
 const headers={Authorization:'Bearer '+token,apikey:key};
 // Authorize through an authenticated SECURITY DEFINER RPC. It resolves
 // auth.uid() from the supplied JWT and requires an active app_users account.
 // Supabase's /auth/v1/user endpoint intermittently returns 403 for requests
 // originating in Google Apps Script even when this same user's RPC succeeds.
 // The browser->Edge function also checks get_company_daily_connection().
 const access=UrlFetchApp.fetch(url+'/rest/v1/rpc/get_company_daily_access',{method:'post',contentType:'application/json',headers,payload:'{}',muteHttpExceptions:true});
 if(access.getResponseCode()!==200)throw Error(access.getResponseCode()===401?'Session expired or invalid':'Daily Work access denied ('+access.getResponseCode()+')');
 const a=JSON.parse(access.getContentText());
 if(!a||!a.user_id||!a.department||!a.role)throw Error('Invalid Daily Work authorization response');
 return a;
}
function cdTab(ss,k){const name='Company Daily '+(k==='tasks'?'Tasks':k==='daily'?'Reports':'Audit');
 let sh=ss.getSheetByName(name);
 if(!sh){sh=ss.insertSheet(name);sh.appendRow(CD_HEADERS[k])}
 // Only the Company Daily Reports tab gains the three non-destructive late-approval columns.
 if((k==='daily'||k==='tasks') && sh.getLastColumn()<CD_HEADERS[k].length){
  const first=sh.getLastColumn()+1,missing=CD_HEADERS[k].slice(first-1);
  if(sh.getMaxColumns()<CD_HEADERS[k].length)sh.insertColumnsAfter(sh.getMaxColumns(),CD_HEADERS[k].length-sh.getMaxColumns());
  sh.getRange(1,first,1,missing.length).setValues([missing]);
 }
 return sh}
function cdRows(sh){return sh.getDataRange().getDisplayValues().slice(1).map((r,i)=>({r,n:i+2})).filter(x=>x.r[0])}
function cdText(v,n){const s=String(v==null?'':v).trim();if(s.length>n)throw Error('Field exceeds '+n+' characters');return /^[=+@\-]/.test(s)?"'"+s:s}
function cdRaw(v,n){const s=String(v==null?'':v).trim();if(s.length>n)throw Error('Field exceeds '+n+' characters');return s}
function cdPad(row,length){const out=row.slice(0,length);while(out.length<length)out.push('');return out}
function cdDate(v){const d=String(v||'');if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||new Date(d+'T00:00:00Z').toISOString().slice(0,10)!==d)throw Error('Invalid date');return d}
function cdManager(a,d){return a.all_departments===true||(a.can_review===true&&a.department===d)}
function cdTask(r){return{id:r[0],title:r[1],department:r[2],category:r[3],description:r[4],assigneeId:r[5],assignee:r[6],requestedBy:r[7],requester:r[8],requesterDepartment:r[9],status:r[10],requestStatus:r[11],priority:r[12],dueDate:r[13],progress:Number(r[14]||0),result:r[15],relatedRef:r[16],updatedAt:r[17],createdAt:r[18],dependencyParty:r[20]||'',dependencyDetails:r[21]||'',rescheduleReason:r[22]||'',rescheduledTo:r[23]||'',archivedAt:r[24]||'',deletedAt:r[26]||''}}
function cdDaily(r){let ids=[],results=[],originalTaskIds=[],planRevisions=[];
 try{ids=JSON.parse(r[6]||'[]')}catch(_){}
 try{results=JSON.parse(r[9]||'[]')}catch(_){}
 try{originalTaskIds=JSON.parse(r[17]||'[]')}catch(_){}
 try{planRevisions=JSON.parse(r[18]||'[]')}catch(_){}
 let amEditRequests=[];try{amEditRequests=JSON.parse(r[22]||'[]')}catch(_){}
 return{id:r[0],date:r[1],userId:r[2],department:r[3],amStatus:r[4],amAt:r[5],taskIds:ids,pmStatus:r[7],pmAt:r[8],results,reviewStatus:r[10],comment:r[11],reviewedBy:r[12],reviewedAt:r[13],latePmAllowed:String(r[14]||'').toUpperCase()==='TRUE',latePmApprovedBy:r[15]||'',latePmApprovedAt:r[16]||'',originalTaskIds:Array.isArray(originalTaskIds)&&originalTaskIds.length?originalTaskIds:ids,planRevisions:Array.isArray(planRevisions)?planRevisions:[],amReviewStatus:r[19]||((r[3]==='Project'&&r[4]==='Submitted')?'Pending Review':'Not Submitted'),amReviewedBy:r[20]||'',amReviewedAt:r[21]||'',amEditRequests:Array.isArray(amEditRequests)?amEditRequests:[],amManagerComment:r[23]||''}}
function cdAudit(ss,a,action,type,id,before,after){cdTab(ss,'audit').appendRow([new Date().toISOString(),a.user_id,action,type,id,JSON.stringify(before||{}).slice(0,6000),JSON.stringify(after||{}).slice(0,6000)])}
function cdPmSnapshots(ss){const sh=ss.getSheetByName('Company Daily Audit');return wdSnapshotIndex(sh?sh.getDataRange().getDisplayValues().slice(1):[],4,2,6,['PM_DEADLINE_RECORDED','EVENING_SUBMITTED'])}
function cdPmReportPolicy(calendar,snapshots,row){return snapshots.get(String(row[0]))||(row[8]?wdLegacy(row[1]):wdResolve(calendar,row[2],row[1]))}
function cdPmPolicy(ss,row){return cdPmReportPolicy(wdLoadCalendar(ss),cdPmSnapshots(ss),row)}
function cdWithDeadline(report,rule){return {...report,pmDeadline:rule.due,pmDeadlineMode:rule.mode,pmSubmittedLate:
 report.pmStatus==='Submitted'&&wdHasPassed(rule,Date.parse(report.pmAt))}}
function cdList(ss,a){
 const tasks=cdRows(cdTab(ss,'tasks')).map(x=>cdTask(x.r)).filter(t=>cdManager(a,t.department)||String(t.requestedBy)===String(a.user_id)||(String(t.assigneeId)===String(a.user_id)&&t.requestStatus==='Approved'));
 const calendar=wdLoadCalendar(ss),snapshots=cdPmSnapshots(ss);
 const daily=cdRows(cdTab(ss,'daily')).filter(x=>String(x.r[2])===String(a.user_id)||cdManager(a,x.r[3])).map(x=>x.r[3]==='Project'?cdWithDeadline(cdDaily(x.r),cdPmReportPolicy(calendar,snapshots,x.r)):cdDaily(x.r));
 return{lifecycleVersion:1,policyVersion:wdPolicyVersion(calendar),tasks,daily,staff:a.staff||[],categories:CD_CATS,actor:{id:a.user_id,name:a.name,department:a.department,role:a.role,canReview:a.can_review,allDepartments:a.all_departments}};
}
function cdProjectTaskHistory(ss,a,p){
 const id=cdRaw(p.id,80);
 if(!id)throw Error('Task ID required');
 const taskRow=cdRows(cdTab(ss,'tasks')).find(x=>x.r[0]===id);
 if(!taskRow)throw Error('Task not found');
 const task=cdTask(taskRow.r);
 if(task.department!=='Project')throw Error('Project task history only');
 if(!cdManager(a,'Project')&&!(task.requestStatus==='Approved'&&String(task.assigneeId)===String(a.user_id)))
   throw Error('No permission to view this task history');
 const sh=cdTab(ss,'audit'),last=sh.getLastRow();
 if(last<2)return {taskId:id,history:[],total:0};
 // Read only the action / target columns first; load full snapshots only for matches.
 const end=last-1,selected=[];
 const batch=600;
 for(let pos=end;pos>=1;pos-=batch){
  const count=Math.min(batch,pos),from=pos-count+1;
  const vals=sh.getRange(from+1,3,count,3).getDisplayValues();
  for(let i=count-1;i>=0;i--){
   if(vals[i][1]==='task'&&vals[i][2]===id)selected.push(from+i+1);
  }
 }
 const entries=selected.slice(0,60).map(n=>{
  const r=sh.getRange(n,1,1,7).getDisplayValues()[0];
  let before={},after={};
  try{before=JSON.parse(r[5]||'{}')}catch(_){}
  try{after=JSON.parse(r[6]||'{}')}catch(_){}
  const changes={};
  ['title','status','progress','priority','dueDate','result','relatedRef','dependencyParty','dependencyDetails','rescheduleReason','rescheduledTo','archivedAt','deletedAt'].forEach(field=>{
   const prev=before[field]??'',next=after[field]??'';
   if(String(prev)!==String(next))changes[field]={from:prev,to:next};
  });
  return {at:r[0],actorId:r[1],action:r[2],changes};
 });
 return {taskId:id,history:entries,total:selected.length,limited:selected.length>60};
}
function cdWithLock(callback){const lock=LockService.getScriptLock();lock.waitLock(15000);try{return callback()}finally{SpreadsheetApp.flush();lock.releaseLock()}}
function cdSaveTask(ss,a,p){return cdWithLock(function(){
 const id=cdRaw(p.id,80),sh=cdTab(ss,'tasks'),found=cdRows(sh).find(x=>x.r[0]===id);
 const title=cdText(p.title,180);if(!title)throw Error('Task title required');
 const priority=['Low','Medium','High','Urgent'].includes(p.priority)?p.priority:'Medium';
 const description=cdText(p.description,1200),ref=cdText(p.relatedRef,200);
 const due=p.dueDate?cdDate(p.dueDate):'';
 if(found){
  const old=cdTask(found.r);
  if(old.archivedAt||old.deletedAt)throw Error('Restore archived tasks before editing; deleted tasks cannot be edited');
  if(!cdManager(a,old.department)&&(String(old.assigneeId)!==String(a.user_id)||old.requestStatus!=='Approved'))throw Error('Only an approved assignee or department manager can update task');
  const row=found.r.slice();
  const projectOwner=old.department==='Project' && String(old.assigneeId)===String(a.user_id) && old.requestStatus==='Approved';
  if(cdManager(a,old.department)||projectOwner){
   row[1]=title;row[3]=CD_CATS[old.department].includes(p.category)?p.category:'Other';row[4]=description;row[12]=priority;row[13]=due;row[16]=ref;
  }
  if(old.department==='Project'){
   const party=cdRaw(p.dependencyParty||old.dependencyParty,60);
   if(party&&!['Customer','Sales','Stock','Technician','Supplier','Contractor','Designer','Other'].includes(party))throw Error('Invalid dependency party');
   const details=cdText(p.dependencyDetails!==undefined?p.dependencyDetails:old.dependencyDetails,350);
   const reason=cdText(p.rescheduleReason!==undefined?p.rescheduleReason:old.rescheduleReason,350);
   const next=p.rescheduledTo?cdDate(p.rescheduledTo):old.rescheduledTo||'';
   if((p.status==='Rescheduled'||p.status==='Waiting on Others')&& !reason && !details)throw Error('Explain the dependency or rescheduling reason');
   if(p.status==='Rescheduled'&&!next)throw Error('Rescheduled date required');
   row[20]=party;row[21]=details;row[22]=reason;row[23]=next;
  }
  const status=String(p.status||old.status);
  if(!['Not Started','In Progress','Completed','Blocked','Cancelled',...(old.department==='Project'?['Waiting on Others','Rescheduled']:[])].includes(status))throw Error('Invalid status');
  row[10]=status;row[14]=Math.min(100,Math.max(0,Number(p.progress)||0));row[15]=cdText(p.result,1200);row[17]=new Date().toISOString();
  sh.getRange(found.n,1,1,CD_HEADERS.tasks.length).setValues([cdPad(row,CD_HEADERS.tasks.length)]);cdAudit(ss,a,'UPDATE_TASK','task',id,old,cdTask(row));return cdTask(row);
 }
 const staff=(a.staff||[]).find(x=>String(x.id)===String(p.assigneeId||a.user_id));
 if(!staff||!CD_CATS[staff.department])throw Error('Assign to an active authorized employee');
 if(p.allowDuplicate!==true&&cdRows(sh).some(x=>!x.r[26]&&String(x.r[5])===String(staff.id)&&cdTitleKey(x.r[1])===cdTitleKey(title)))return {duplicateWarning:'A task with this title already exists for this employee, including archived tasks. Create another?'};
 const approval=String(staff.id)===String(a.user_id)||cdManager(a,staff.department)?'Approved':'Pending Approval';
 const stamp=new Date().toISOString(),key=Utilities.getUuid();
 const row=[key,title,staff.department,CD_CATS[staff.department].includes(p.category)?p.category:'Other',description,staff.id,cdText(staff.name,120),a.user_id,cdText(a.name,120),a.department,'Not Started',approval,priority,due,0,'',ref,stamp,stamp,a.user_id];
 if(staff.department==='Project'){
  const party=cdRaw(p.dependencyParty,60);
  if(party&&!['Customer','Sales','Stock','Technician','Supplier','Contractor','Designer','Other'].includes(party))throw Error('Invalid dependency party');
  row.push(party,cdText(p.dependencyDetails,350),cdText(p.rescheduleReason,350),p.rescheduledTo?cdDate(p.rescheduledTo):'');
 }
 sh.appendRow(row);cdAudit(ss,a,'CREATE_TASK','task',key,{},cdTask(row));return cdTask(row);
})}
// Admin-only task removal from active work. Preserve the row and audit trail,
// because submitted Morning Plans refer to immutable task IDs.
function cdDeleteTask(ss,a,p){return cdLifecycle(ss,a,{...p,ids:[p.id],operation:'delete'})}
function cdLifecycle(ss,a,p){return cdWithLock(function(){
 const op=String(p.operation||'');
 if(!['archive','restore','delete'].includes(op))throw Error('Invalid task action');
 if(op==='delete'&&(!['admin','super_admin'].includes(a.role)||a.all_departments!==true||p.confirm!=='DELETE'))throw Error('Only Admin or Super Admin can delete company tasks with DELETE confirmation');
 const ids=Array.isArray(p.ids)?[...new Set(p.ids.map(String))]:[];
 if(!ids.length||ids.length>100)throw Error('Select 1–100 tasks');
 const sh=cdTab(ss,'tasks'),rows=cdRows(sh);
 const selected=ids.map(id=>{
  const found=rows.find(x=>String(x.r[0])===id);
  if(!found||found.r[26])throw Error('Task unavailable; refresh the list');
  const t=cdTask(found.r);
  if(!cdManager(a,t.department)&&!(String(t.assigneeId)===String(a.user_id)&&t.requestStatus==='Approved'))throw Error('Task access denied');
  return found;
 });
 selected.forEach(found=>{
  const before=cdTask(found.r),row=cdPad(found.r,CD_HEADERS.tasks.length);
  if(op==='archive'&&before.archivedAt||op==='restore'&&!before.archivedAt)return;
  row[17]=new Date().toISOString();
  if(op==='delete'){row[26]=row[17];row[27]=a.user_id}
  else{row[24]=op==='archive'?row[17]:'';row[25]=op==='archive'?a.user_id:''}
  cdAudit(ss,a,op.toUpperCase()+'_TASK','task',row[0],before,cdTask(row));
  sh.getRange(found.n,1,1,CD_HEADERS.tasks.length).setValues([row]);
 });
 return {updated:ids.length};
})}
function cdDecide(ss,a,p){return cdWithLock(function(){
 const sh=cdTab(ss,'tasks'),f=cdRows(sh).find(x=>x.r[0]===String(p.id||''));
 if(!f)throw Error('Task not found');
 if(!cdManager(a,f.r[2]))throw Error('Receiving department manager approval required');
 if(f.r[11]!=='Pending Approval')throw Error('Request already processed');
 if(!['Approve','Reject'].includes(p.decision))throw Error('Invalid decision');
 const before=cdTask(f.r),row=f.r.slice();row[11]=p.decision==='Approve'?'Approved':'Rejected';row[17]=new Date().toISOString();
 sh.getRange(f.n,1,1,20).setValues([row]);cdAudit(ss,a,'SUPPORT_'+p.decision.toUpperCase(),'task',row[0],before,cdTask(row));return cdTask(row);
})}
function cdSubmitAM(ss,a,p){return cdWithLock(function(){
 const date=cdDate(p.date),ids=Array.isArray(p.taskIds)?[...new Set(p.taskIds.map(String))]:[];
 if(!ids.length||ids.length>25)throw Error('Choose 1–25 tasks');
 const tasks=cdRows(cdTab(ss,'tasks')).map(x=>cdTask(x.r));
 if(ids.some(id=>!tasks.some(t=>t.id===id&&String(t.assigneeId)===String(a.user_id)&&t.requestStatus==='Approved'&&!t.archivedAt&&!t.deletedAt&&t.status!=='Cancelled')))throw Error('Selected tasks must be approved and assigned to you');
 const sh=cdTab(ss,'daily'),found=cdRows(sh).find(x=>x.r[1]===date&&String(x.r[2])===String(a.user_id));
 if(found&&found.r[4]==='Submitted')throw Error('Morning Plan already submitted');
 const row=found?found.r.slice():[Utilities.getUuid(),date,a.user_id,a.department,'','','','Not Started','','[]','Not Reviewed','','','','FALSE','',''];
 row[4]='Submitted';row[5]=new Date().toISOString();row[6]=JSON.stringify(ids);
 if(a.department==='Project'){row[17]=JSON.stringify(ids);row[18]='[]';row[19]='Pending Review';row[22]='[]';}
 if(found)sh.getRange(found.n,1,1,CD_HEADERS.daily.length).setValues([cdPad(row,CD_HEADERS.daily.length)]);else sh.appendRow(cdPad(row,CD_HEADERS.daily.length));
 cdAudit(ss,a,'MORNING_SUBMITTED','daily',row[0],{},cdDaily(row));return row[3]==='Project'?cdWithDeadline(cdDaily(row),cdPmPolicy(ss,row)):cdDaily(row);
})}
function cdAmendProjectPlan(ss,a,p){return cdWithLock(function(){
 if(a.department!=='Project')throw Error('Project role required');
 const date=cdDate(p.date);
 const sh=cdTab(ss,'daily'),found=cdRows(sh).find(x=>x.r[1]===date&&String(x.r[2])===String(a.user_id));
 if(!found||found.r[3]!=='Project'||found.r[4]!=='Submitted')throw Error('Submit the Morning Plan first');
 if(found.r[7]==='Submitted')throw Error('Evening Result already submitted; request an amendment through your manager');
 // Project amendments are made on the work date; late reporting remains separate.
 const now=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Phnom_Penh'});
 const parts=new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Phnom_Penh',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
 const currentDate=parts.find(x=>x.type==='year').value+'-'+parts.find(x=>x.type==='month').value+'-'+parts.find(x=>x.type==='day').value;
 if(date!==currentDate)throw Error('Project plan amendments are allowed on the work day only');
 const added=Array.isArray(p.taskIds)?[...new Set(p.taskIds.map(String))]:[];
 const before=cdDaily(found.r),existing=before.taskIds,ids=[...new Set([...existing,...added])];
 if(ids.length>40)throw Error('Maximum 40 project tasks per day');
 const newIds=ids.filter(id=>!existing.includes(id));
 if(!newIds.length)throw Error('Choose at least one new task');
 const reason=cdText(p.reason,350);
 if(!reason)throw Error('Reason for additional work is required');
 const all=cdRows(cdTab(ss,'tasks')).map(x=>cdTask(x.r));
 if(newIds.some(id=>!all.some(t=>t.id===id&&t.department==='Project'&&String(t.assigneeId)===String(a.user_id)&&t.requestStatus==='Approved'&&!t.archivedAt&&!t.deletedAt&&t.status!=='Cancelled')))throw Error('Only approved Project tasks assigned to you may be added');
 const row=found.r.slice(),history=before.planRevisions;
 if(history.length>=100)throw Error('Plan revision limit reached; contact Admin');
 history.push({at:new Date().toISOString(),actor:a.user_id,action:'ADDED_TASKS',taskIds:newIds,reason});
 row[6]=JSON.stringify(ids);if(!row[17])row[17]=JSON.stringify(existing);row[18]=JSON.stringify(history);
 row[19]='Pending Review';row[20]='';row[21]='';row[23]='';
 sh.getRange(found.n,1,1,CD_HEADERS.daily.length).setValues([cdPad(row,CD_HEADERS.daily.length)]);
 cdAudit(ss,a,'PROJECT_PLAN_AMENDED','daily',row[0],before,cdDaily(row));
 return cdDaily(row);
})}
function cdSubmitPM(ss,a,p){return cdWithLock(function(){
 const date=cdDate(p.date),sh=cdTab(ss,'daily'),found=cdRows(sh).find(x=>x.r[1]===date&&String(x.r[2])===String(a.user_id));
 if(!found||found.r[4]!=='Submitted')throw Error('Submit Morning Plan first');
 if(found.r[7]==='Submitted'&&found.r[10]!=='Changes Requested')throw Error('Evening Result already submitted');
 // Same 10:00 AM Phnom Penh schedule as Sales, with manager-authorized override.
 const previousDeadline=a.department==='Project'?cdPmSnapshots(ss).get(String(found.r[0])):null;
 const deadline=a.department==='Project'?(previousDeadline||(found.r[8]?wdLegacy(date):wdResolve(wdLoadCalendar(ss),found.r[2],date))):null;
 // A reviewer-requested correction is not treated as the initial missing evening report.
 if(a.department==='Project' && found.r[10]!=='Changes Requested'){
  const allowedLate=String(found.r[14]||'').toUpperCase()==='TRUE';
  if(wdHasPassed(deadline,Date.now())&&!allowedLate)throw Error('Evening Result deadline passed (10:00 AM on '+deadline.due.slice(0,10)+', Cambodia time). Ask your Project Manager/Admin to allow a late submission.');
 }
 const ids=JSON.parse(found.r[6]||'[]'),res=Array.isArray(p.results)?p.results:[];
 if(ids.length!==res.length||new Set(res.map(x=>String(x.id))).size!==ids.length||ids.some(id=>!res.some(x=>String(x.id)===id)))throw Error('Result required for each planned task');
 const results=res.map(x=>{if(!['Completed','Partially Completed','Pending','Rescheduled','Cancelled',...(a.department==='Project'?['Waiting on Others']:[])].includes(x.status))throw Error('Invalid result status');
 if(a.department==='Project'&&!String(x.result||'').trim())throw Error('Enter the Evening Result for every planned Project task');
 const dependencyParty=a.department==='Project'?cdRaw(x.dependencyParty,60):'';
 if(dependencyParty&&!['Customer','Sales','Stock','Technician','Supplier','Contractor','Designer','Other'].includes(dependencyParty))throw Error('Invalid dependency');
 const reason=a.department==='Project'?cdText(x.reason,350):'';
 const nextDate=a.department==='Project'&&x.nextDate?cdDate(x.nextDate):'';
 if(a.department==='Project'&&['Waiting on Others','Rescheduled'].includes(x.status)&&(!reason||!nextDate))throw Error('Reason and next follow-up date required for waiting/rescheduled work');
 return{id:cdRaw(x.id,80),status:x.status,result:cdText(x.result,1000),nextStep:cdText(x.nextStep,500),...(a.department==='Project'?{dependencyParty,reason,nextDate}:{})}});
 const row=found.r.slice(),previous=cdDaily(found.r);
 row[7]='Submitted';row[8]=new Date().toISOString();row[9]=JSON.stringify(results);
 row[10]='Not Reviewed';row[11]='';row[12]='';row[13]='';
 sh.getRange(found.n,1,1,17).setValues([row.slice(0,17)]);
 // Keep the To-Do status synchronized with the evening result so a finished
 // task no longer appears as outstanding. Every change stays in the audit.
 const taskSheet=cdTab(ss,'tasks');
 for(const outcome of results){
  const match=cdRows(taskSheet).find(x=>x.r[0]===outcome.id&&String(x.r[5])===String(a.user_id));
  if(!match)continue;
  const before=cdTask(match.r),tr=match.r.slice();
  tr[10]=outcome.status==='Completed'?'Completed':outcome.status==='Cancelled'?'Cancelled':a.department==='Project'&&outcome.status==='Waiting on Others'?'Waiting on Others':a.department==='Project'&&outcome.status==='Rescheduled'?'Rescheduled':['Pending','Rescheduled'].includes(outcome.status)?'Not Started':'In Progress';
  if(a.department==='Project'&&['Waiting on Others','Rescheduled'].includes(outcome.status)){tr[20]=outcome.dependencyParty;tr[22]=outcome.reason;tr[23]=outcome.nextDate;}
  tr[14]=outcome.status==='Completed'?100:outcome.status==='Partially Completed'?Math.max(1,Number(tr[14]||0)):Number(tr[14]||0);
  tr[15]=outcome.result;tr[17]=new Date().toISOString();
  taskSheet.getRange(match.n,1,1,CD_HEADERS.tasks.length).setValues([cdPad(tr,CD_HEADERS.tasks.length)]);
  cdAudit(ss,a,'TASK_EVENING_RESULT','task',tr[0],before,cdTask(tr));
 }
 if(deadline&&!previousDeadline)cdAudit(ss,a,'PM_DEADLINE_RECORDED','daily',row[0],{},{eveningDeadline:deadline});
 const saved=deadline?cdWithDeadline(cdDaily(row),deadline):cdDaily(row);
 cdAudit(ss,a,'EVENING_SUBMITTED','daily',row[0],previous,{eveningDeadline:deadline,...saved});return saved;
})}
function cdAllowLatePM(ss,a,p){return cdWithLock(function(){
 const sh=cdTab(ss,'daily'),found=cdRows(sh).find(x=>x.r[0]===String(p.id||''));
 if(!found)throw Error('Report not found');
 if(found.r[3]!=='Project'||!cdManager(a,'Project'))throw Error('Project Manager/Admin permission required');
 if(found.r[4]!=='Submitted'||found.r[7]==='Submitted')throw Error('Only a missing Project Evening Result can be authorized');
 const rule=cdPmPolicy(ss,found.r);
 if(rule.mode!=='calendar_day'&&!wdHasPassed(rule,Date.now()))throw Error('This Evening Result is not past a confirmed deadline');
 const before=cdDaily(found.r),row=found.r.slice();
 row[14]='TRUE';row[15]=a.user_id;row[16]=new Date().toISOString();
 sh.getRange(found.n,1,1,17).setValues([row.slice(0,17)]);
 cdAudit(ss,a,'ALLOW_LATE_PM','daily',row[0],before,cdDaily(row));
 return cdDaily(row);
})}
function cdReview(ss,a,p){return cdWithLock(function(){
 const sh=cdTab(ss,'daily'),found=cdRows(sh).find(x=>x.r[0]===String(p.id||''));
 if(!found)throw Error('Report not found');
 if(!cdManager(a,found.r[3]))throw Error('Department review denied');
 if(found.r[7]!=='Submitted')throw Error('Evening Result required');
 if(found.r[10]==='Reviewed')throw Error('Already reviewed');
 if(!['Reviewed','Changes Requested'].includes(p.status))throw Error('Invalid review status');
 const before=cdDaily(found.r),row=found.r.slice();row[10]=p.status;row[11]=cdText(p.comment,1200);row[12]=a.user_id;row[13]=new Date().toISOString();
 sh.getRange(found.n,1,1,17).setValues([row.slice(0,17)]);cdAudit(ss,a,'DAILY_REVIEW','daily',row[0],before,cdDaily(row));return cdDaily(row);
})}
function cdProjectAmReview(ss,a,p){return cdWithLock(function(){
 const sh=cdTab(ss,'daily'),found=cdRows(sh).find(x=>x.r[0]===String(p.id||''));
 if(!found||found.r[3]!=='Project'||found.r[4]!=='Submitted')throw Error('Submitted Project plan not found');
 if(!cdManager(a,'Project'))throw Error('Project Manager/Admin permission required');
 if(!['Reviewed','Changes Requested'].includes(p.status))throw Error('Invalid AM review decision');
 const before=cdDaily(found.r),row=cdPad(found.r,CD_HEADERS.daily.length);
 row[19]=p.status;row[20]=a.user_id;row[21]=new Date().toISOString();row[23]=cdText(p.comment,1200);
 sh.getRange(found.n,1,1,CD_HEADERS.daily.length).setValues([row]);
 cdAudit(ss,a,'PROJECT_AM_REVIEW','daily',row[0],before,cdDaily(row));
 return cdDaily(row);
})}
function cdProjectRequestAmEdit(ss,a,p){return cdWithLock(function(){
 if(a.department!=='Project')throw Error('Project account required');
 const sh=cdTab(ss,'daily'),found=cdRows(sh).find(x=>x.r[0]===String(p.id||'')&&String(x.r[2])===String(a.user_id));
 if(!found||found.r[3]!=='Project'||found.r[4]!=='Submitted')throw Error('Submitted Project plan not found');
 if(found.r[7]==='Submitted')throw Error('Evening Result already submitted; contact your manager for corrections');
 const reason=cdText(p.reason,350);if(!reason)throw Error('Explain why an AM edit is needed');
 const before=cdDaily(found.r),row=cdPad(found.r,CD_HEADERS.daily.length),requests=before.amEditRequests;
 if(requests.some(x=>x.status==='Pending'))throw Error('An AM edit request is already awaiting review');
 if(requests.length>=30)throw Error('Too many prior edit requests; contact Admin');
 requests.push({id:Utilities.getUuid(),at:new Date().toISOString(),requestedBy:a.user_id,reason,status:'Pending'});
 row[22]=JSON.stringify(requests);
 sh.getRange(found.n,1,1,CD_HEADERS.daily.length).setValues([row]);
 cdAudit(ss,a,'PROJECT_AM_EDIT_REQUEST','daily',row[0],before,cdDaily(row));
 return cdDaily(row);
})}
function cdProjectDecideAmEdit(ss,a,p){return cdWithLock(function(){
 if(!cdManager(a,'Project'))throw Error('Project Manager/Admin permission required');
 const sh=cdTab(ss,'daily'),found=cdRows(sh).find(x=>x.r[0]===String(p.id||''));
 if(!found||found.r[3]!=='Project')throw Error('Project plan not found');
 if(!['Approved','Rejected'].includes(p.status))throw Error('Invalid request decision');
 const before=cdDaily(found.r),row=cdPad(found.r,CD_HEADERS.daily.length),requests=before.amEditRequests;
 const req=requests.find(x=>x.id===String(p.requestId||'')&&x.status==='Pending');
 if(!req)throw Error('Pending edit request not found');
 req.status=p.status;req.decidedBy=a.user_id;req.decidedAt=new Date().toISOString();req.decisionNote=cdText(p.comment,500);
 row[22]=JSON.stringify(requests);
 sh.getRange(found.n,1,1,CD_HEADERS.daily.length).setValues([row]);
 cdAudit(ss,a,'PROJECT_AM_EDIT_DECISION','daily',row[0],before,cdDaily(row));
 return cdDaily(row);
})}
function cdProjectSaveAmEdit(ss,a,p){return cdWithLock(function(){
 if(a.department!=='Project')throw Error('Project account required');
 const sh=cdTab(ss,'daily'),found=cdRows(sh).find(x=>x.r[0]===String(p.id||'')&&String(x.r[2])===String(a.user_id));
 if(!found||found.r[3]!=='Project'||found.r[4]!=='Submitted'||found.r[7]==='Submitted')throw Error('Editable Project AM plan not found');
 const before=cdDaily(found.r),requests=before.amEditRequests;
 const auth=requests.find(x=>x.status==='Approved'&&!x.usedAt);
 if(!auth)throw Error('Manager-approved edit request required');
 const ids=Array.isArray(p.taskIds)?[...new Set(p.taskIds.map(String))]:[];
 if(!ids.length||ids.length>40)throw Error('Choose 1–40 tasks');
 const tasks=cdRows(cdTab(ss,'tasks')).map(x=>cdTask(x.r));
 if(ids.some(id=>!before.taskIds.includes(id)&&!tasks.some(t=>t.id===id&&t.department==='Project'&&String(t.assigneeId)===String(a.user_id)&&t.requestStatus==='Approved'&&!t.archivedAt&&!t.deletedAt&&t.status!=='Cancelled')))throw Error('Only approved tasks assigned to you may be used');
 const row=cdPad(found.r,CD_HEADERS.daily.length);
 const history=before.planRevisions;if(history.length>=100)throw Error('Revision history full');
 history.push({at:new Date().toISOString(),actor:a.user_id,action:'MANAGER_APPROVED_AM_EDIT',beforeTaskIds:before.taskIds,taskIds:ids,requestId:auth.id,reason:auth.reason});
 auth.usedAt=new Date().toISOString();row[6]=JSON.stringify(ids);row[18]=JSON.stringify(history);row[22]=JSON.stringify(requests);
 row[19]='Pending Review';row[20]='';row[21]='';row[23]='';
 sh.getRange(found.n,1,1,CD_HEADERS.daily.length).setValues([row]);
 cdAudit(ss,a,'PROJECT_AM_EDIT_SAVED','daily',row[0],before,cdDaily(row));return cdDaily(row);
})}
function companyDispatch(ss,a,action,p){
 if(action==='company_list')return cdList(ss,a);
 if(action==='company_save_task')return cdSaveTask(ss,a,p);
 if(action==='company_task_lifecycle')return cdLifecycle(ss,a,p);
 if(action==='company_delete_task')return cdDeleteTask(ss,a,p);
 if(action==='company_project_task_history')return cdProjectTaskHistory(ss,a,p);
 if(action==='company_decide_request')return cdDecide(ss,a,p);
 if(action==='company_submit_am')return cdSubmitAM(ss,a,p);
 if(action==='company_amend_project_plan')return cdAmendProjectPlan(ss,a,p);
 if(action==='company_project_am_review')return cdProjectAmReview(ss,a,p);
 if(action==='company_project_request_am_edit')return cdProjectRequestAmEdit(ss,a,p);
 if(action==='company_project_decide_am_edit')return cdProjectDecideAmEdit(ss,a,p);
 if(action==='company_project_save_am_edit')return cdProjectSaveAmEdit(ss,a,p);
 if(action==='company_submit_pm')return cdSubmitPM(ss,a,p);
 if(action==='company_review')return cdReview(ss,a,p);
 if(action==='company_allow_late_pm')return cdAllowLatePM(ss,a,p);
 throw Error('Unknown company action');
}

function cdTitleKey(value){return String(value||'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ')}
