/**
 * L'Imperial Sales Daily Plan & Results — Google Apps Script backend.
 * Data storage: Google Sheets ONLY. No Supabase database records or Storage buckets.
 *
 * Setup via Script Properties (Project Settings):
 *   SHEET_ID        = 1dDxwdTB59YZa1j3PilEjCTdfhG-zWWDgCMpQhdLmz9s
 *   SUPABASE_URL    = https://msxvnaintafqdgheutfu.supabase.co
 *   SUPABASE_ANON_KEY = public anon/publishable key from your existing app config
 *
 * Deploy > New deployment > Web App: Execute as ME; Who has access: Anyone.
 * This endpoint exposes NO unauthenticated access. Every request independently
 * verifies Supabase session and calls a permission-checked RPC.
 */
const TZ='Asia/Phnom_Penh';
const TAB={reports:'Daily Reports',tasks:'Plan Tasks',reviews:'Manager Reviews',audit:'Audit Log',edits:'Daily Edit Requests'};
const RESULT_SET=['Completed','Partially Completed','Pending','Rescheduled','Cancelled'];
const CATEGORY_SET=['Customer Follow-up','Showroom / Page','Online Inquiries','Product Content','Quotation / SR','Other'];
function respond(data){return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON)}
function doGet(){return respond({ok:false,error:'Use the authenticated Sales & Order Management app to access Daily Reports.'})}
function doPost(e){
 try{
  const raw=String(e&&e.postData&&e.postData.contents||'{}');
  if(raw.length>45000)throw Error('Daily report request is too large');
  const req=JSON.parse(raw);
  if(!req||typeof req!=='object'||Array.isArray(req))throw Error('Invalid request');
  const action=String(req.action||'');
  const payload=req.payload||{};
  if(action.startsWith('company_')){
   if(!["company_task_lifecycle","company_list","company_save_task","company_delete_task","company_decide_request","company_submit_am","company_submit_pm","company_review","company_allow_late_pm","company_amend_project_plan","company_project_am_review","company_project_request_am_edit","company_project_decide_am_edit","company_project_save_am_edit","company_project_task_history"].includes(action))throw Error('Unknown company action');
   if(!payload||typeof payload!=='object'||Array.isArray(payload))throw Error('Invalid payload');
   const actor=companyAuthenticate(req.token);
   const ss=SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
   return respond({ok:true,data:companyDispatch(ss,actor,action,payload)});
  }
  const actor=authenticate(req.token);
  actor._verifiedToken=String(req.token);
  if(typeof payload!=='object'||Array.isArray(payload))throw Error('Invalid payload');
  if(!['ping','read','save_am','submit_am','append_todo_am','save_pm','submit_pm','review','allow_late_pm','carry_forward','weekly','request_edit','decide_edit','acknowledge_am_revision','delete_report','todo_lifecycle','todo_list','todo_save','todo_delete','todo_history'].includes(action))throw Error('Unknown action');
  const ss=SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SHEET_ID'));
  const res=dispatch(ss,actor,action,payload);
  return respond({ok:true,data:res});
 }catch(err){
  return respond({ok:false,error:String(err&&err.message||err).slice(0,450)});
 }
}
function authenticate(token){
 token=String(token||'');
 if(!token||token.length>6000)throw Error('Your session has expired. Please sign in again.');
 const p=PropertiesService.getScriptProperties();
 const base=p.getProperty('SUPABASE_URL'),key=p.getProperty('SUPABASE_ANON_KEY');
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base||'')||!key)throw Error('Apps Script configuration is incomplete');
 const headers={Authorization:'Bearer '+token,apikey:key};
 const user=UrlFetchApp.fetch(base+'/auth/v1/user',{headers,muteHttpExceptions:true});
 if(user.getResponseCode()!==200)throw Error('Session expired or not authorized');
 const verified=JSON.parse(user.getContentText());
 const grant=UrlFetchApp.fetch(base+'/rest/v1/rpc/get_sales_daily_access',{
  method:'post',contentType:'application/json',headers,
  payload:'{}',muteHttpExceptions:true
 });
 if(grant.getResponseCode()!==200)throw Error('Daily Reports permission is not enabled for your account');
 const access=JSON.parse(grant.getContentText());
 if(String(access.user_id)!==String(verified.id))throw Error('Authentication mismatch');
 return access;
}
function dispatch(ss,actor,action,p){
 if(action==='ping')return{connected:true,sheet:ss.getName(),role:actor.role,policyVersion:wdPolicyVersion(wdLoadCalendar(ss))};
 if(action==='append_todo_am')return appendTodoAm(ss,actor,p);
 if(action==='todo_lifecycle')return todoLifecycle(ss,actor,p);
 if(action==='todo_list')return todoList(ss,actor,p);
 if(action==='todo_history')return todoHistory(ss,actor,p);
 if(action==='todo_save')return todoSave(ss,actor,p);
 if(action==='todo_delete')return todoDelete(ss,actor,p);
 if(action==='read')return readReports(ss,actor,p);
 if(action==='weekly')return weekly(ss,actor,p);
 if(action==='carry_forward')return carryForward(ss,actor,p);
 if(action==='request_edit'||action==='decide_edit')return editAction(ss,actor,action,p);
 if(action==='acknowledge_am_revision')return acknowledgeAmRevision(ss,actor,p);
 if(action==='delete_report')return deleteReport(ss,actor,p);
 const lock=LockService.getScriptLock();
 lock.waitLock(15000);
 try{
  if(action==='save_am'||action==='submit_am')return saveAm(ss,actor,p,action==='submit_am');
  if(action==='save_pm'||action==='submit_pm')return savePm(ss,actor,p,action==='submit_pm');
  if(action==='review')return reviewReport(ss,actor,p);
   if(action==='allow_late_pm')return allowLatePm(ss,actor,p);
  throw Error('Unsupported operation');
 }finally{try{SpreadsheetApp.flush()}finally{lock.releaseLock()}}
}
function editSheet(ss){return ss.getSheetByName(TAB.edits)||ss.insertSheet(TAB.edits).appendRow(['ID','Report ID','User ID','Section','Reason','Status','Requested At','Decided By','Decided At','Decision Note'])&&ss.getSheetByName(TAB.edits)}
function editRows(ss){return data(editSheet(ss)).map((row,i)=>({row,n:i+2})).filter(x=>x.row[0])}
function editState(ss,reportId){return editRows(ss).filter(x=>x.row[1]===reportId).map(x=>({id:x.row[0],section:x.row[3],reason:x.row[4],status:x.row[5],requestedAt:x.row[6],decisionNote:x.row[9]}))}
function tab(ss,key){const sheet=ss.getSheetByName(TAB[key]);if(!sheet)throw Error('Missing '+TAB[key]+' sheet. Verify the master workbook.');return sheet}
// Preserve physical row positions even when a workbook owner leaves blank rows.
function data(sheet){return sheet.getDataRange().getDisplayValues().slice(1)}
function now(){return new Date().toISOString()}
function today(){return Utilities.formatDate(new Date(),TZ,'yyyy-MM-dd')}
// Legacy reports retain their original calendar-day deadline. Calendar-enabled reports use WorkingDeadline.gs.
function pmDeadline(date){const d=new Date(iso(date)+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10)+'T10:00:00+07:00'}
function pmLate(report,deadline=pmDeadline(report[1])){return report[5]==='Submitted'&&report[7]!=='Submitted'&&report[9]!=='Changes Requested'&&wdHasPassed({due:deadline},Date.now())}
function pmSubmittedLate(report,deadline=pmDeadline(report[1])){return report[7]==='Submitted'&&!!report[8]&&wdHasPassed({due:deadline},Date.parse(report[8]))}
function iso(d){d=String(d||'');const parsed=new Date(d+'T00:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==d)throw Error('Select a valid date');return d}
function dayWindow(d){const td=today();if(Math.abs(Date.parse(d)-Date.parse(td))>1000*60*60*24*45)throw Error('Daily Report date must be within 45 days of today')}
function val(v,n=2000){v=String(v===null||v===undefined?'':v).trim();if(v.length>n)throw Error('Field exceeds '+n+' characters');return v}
function saveText(v,n){const out=val(v,n);return /^[=+\-@]/.test(out)?"'"+out:out}
function integer(v,min,max){const n=Number(v);if(!Number.isSafeInteger(n)||n<min||n>max)throw Error('Invalid number');return n}
function uid(){return Utilities.getUuid()}
function ensureWrite(a){if(!a.can_write||a.role!=='sales')throw Error('This account cannot submit Sales Daily Plans')}
function ensureReview(a){if(!a.can_review||!['manager','admin','super_admin'].includes(a.role))throw Error('Only authorized management can review Sales reports')}
function reportFor(sheet,date,id){const rows=data(sheet);const i=rows.findIndex(r=>r[1]===date&&r[2]===id);return{i:i<0?-1:i+2,row:i<0?null:rows[i]}}
function taskRows(sheet,reportId){return data(sheet).map((r,i)=>({rowNo:i+2,row:r})).filter(x=>x.row[1]===reportId)}
function taskOutput(r){return{id:r[0],reportId:r[1],date:r[2],userId:r[3],sort:Number(r[4]||0),category:r[5],plan:r[6],customerId:r[7],customerName:r[8],priority:r[9],plannedFollowup:r[10],status:r[11],result:r[12],nextFollowup:r[13],completedAt:r[14],todoTaskId:r[17]||''}}
function reportOutput(r,tasks,rule=wdLegacy(r[1])){return{id:r[0],date:r[1],userId:r[2],salesperson:r[3],amStatus:r[5],amSubmittedAt:r[6],pmStatus:r[7],pmSubmittedAt:r[8],reviewStatus:r[9],managerComment:r[10],reviewedBy:r[11],reviewedAt:r[12],pmDeadline:rule.due,pmDeadlineMode:rule.mode,pmOverdue:pmLate(r,rule.due),pmSubmittedLate:pmSubmittedLate(r,rule.due),tasks}}
function visibleActor(a,id){return a.can_review?true:String(id)===String(a.user_id)}
function fetchTeam(a){return new Set((a.sales_people||[]).map(x=>String(x.user_id)))}
function visibleReport(a,r){if(!a.can_review)return r[2]===a.user_id;return fetchTeam(a).has(String(r[2]))}
function latePmSheet(ss){
 let sh=ss.getSheetByName('Daily Late PM Permissions');
 if(!sh){sh=ss.insertSheet('Daily Late PM Permissions');sh.appendRow(['Report ID','Allowed By','Allowed At','Reason'])}
 return sh;
}
function allowedLatePmReports(ss){const sh=ss.getSheetByName('Daily Late PM Permissions');return sh?new Set(data(sh).filter(r=>r[0]).map(r=>String(r[0]))):new Set()}
function salesPmSnapshots(ss){return wdSnapshotIndex(data(tab(ss,'audit')),3,5,7,['PM_DEADLINE_RECORDED','PM_SUBMITTED','PM_SUBMITTED_LATE'])}
function salesPmReportPolicy(calendar,snapshots,row){return snapshots.get(String(row[0]))||(row[8]?wdLegacy(row[1]):wdResolve(calendar,row[2],row[1]))}
function salesPmPolicy(ss,row){return salesPmReportPolicy(wdLoadCalendar(ss),salesPmSnapshots(ss),row)}
function allowLatePm(ss,a,p){
 ensureReview(a);
 const id=val(p.reportId,80),reason=saveText(p.reason,750);
 if(!reason)throw Error('Enter a reason to allow an overdue Evening Result');
 const sh=tab(ss,'reports'),row=data(sh).find(r=>r[0]===id);
 if(!row)throw Error('Report not found');
 if(!fetchTeam(a).has(String(row[2])))throw Error('Not authorized for this salesperson');
 if(row[5]!=='Submitted'||row[7]==='Submitted'||row[9]==='Changes Requested')
  throw Error('Only missing initial Evening Results can receive this exception');
 if(!wdHasPassed(salesPmPolicy(ss,row),Date.now()))
  throw Error('This Evening Result is not past a confirmed deadline');
 if(allowedLatePmReports(ss).has(id))return {reportId:id,allowed:true,alreadyAllowed:true};
 latePmSheet(ss).appendRow([id,a.user_id,now(),reason]);
 audit(ss,a,id,'LATE_PM_ALLOWED',{date:row[1]},{reason});
 return{reportId:id,allowed:true};
}
function readReports(ss,a,p){
 const begin=iso(p.start||p.date||today()),end=iso(p.end||p.date||today());
 if(begin>end||Date.parse(end)-Date.parse(begin)>31*86400000)throw Error('Choose a date range of 31 days or less');
 const all=data(tab(ss,'reports')).filter(r=>r[1]>=begin&&r[1]<=end&&visibleReport(a,r)
  &&(!p.userId||String(p.userId)===String(r[2])));
 const taskIndex={};data(tab(ss,'tasks')).forEach(r=>(taskIndex[r[1]]||(taskIndex[r[1]]=[])).push(taskOutput(r)));
 const amended=new Set(data(tab(ss,'audit')).filter(r=>r[5]==='AM_TODO_APPENDED').map(r=>String(r[3])));
 const amRevisions=amRevisionStates(ss);
 const extraIndex={};data(additionalSheet(ss)).forEach(r=>(extraIndex[r[1]]||(extraIndex[r[1]]=[])).push({id:r[0],category:r[4],customerName:r[5],result:r[6],nextFollowup:r[7],sourceType:r[9]||'',sourceId:r[10]||''}));
 const editIndex={};editRows(ss).forEach(x=>(editIndex[x.row[1]]||(editIndex[x.row[1]]=[])).push({id:x.row[0],section:x.row[3],reason:x.row[4],status:x.row[5],requestedAt:x.row[6],decisionNote:x.row[9]}));
 const lateGrants=allowedLatePmReports(ss),calendar=wdLoadCalendar(ss),snapshots=salesPmSnapshots(ss);
 return{reports:all.map(r=>({...reportOutput(r,(taskIndex[r[0]]||[]).sort((x,y)=>x.sort-y.sort),salesPmReportPolicy(calendar,snapshots,r)),editRequests:editIndex[r[0]]||[],lateSubmissionAllowed:lateGrants.has(String(r[0])),amTodoAmended:amended.has(String(r[0])),amRevisionPending:!!amRevisions[String(r[0])]?.pending,
  amRevision:amRevisions[String(r[0])]||null,additionalActivities:extraIndex[r[0]]||[]})),
 salesPeople:a.can_review?a.sales_people||[]:[],today:today(),policyVersion:wdPolicyVersion(calendar)};
}
function buildTask(t,date,user,reportId,sort,old){
 if(!t||typeof t!=='object')throw Error('Invalid planned task');
 const plan=saveText(t.plan,1000);if(!plan)throw Error('Every morning task needs a description');
 const category=CATEGORY_SET.includes(t.category)?t.category:'Other';
 const priority=['High','Medium','Low'].includes(t.priority)?t.priority:'Medium';
 const due=t.plannedFollowup?iso(t.plannedFollowup):'';
 return[
  old?.[0]||uid(),reportId,date,user,sort,category,plan,
  saveText(t.customerId,64),saveText(t.customerName,140),priority,due,
  old?.[11]||'',old?.[12]||'',old?.[13]||'',old?.[14]||'',old?.[15]||now(),now(),old?.[17]||saveText(t.todoTaskId,80)
 ];
}
// Audit events are the source of truth for post-PM Morning Plan amendments.
function amRevisionStates(ss){
 const revisions={},changesByRequest={};
 data(tab(ss,'audit')).forEach(r=>{
  const id=String(r[3]||''),action=String(r[5]||'');
  if(!id)return;
  if(action==='AM_TASK_REVISED'){
   let before={},after={};
   try{before=JSON.parse(r[6]||'{}').task||{};after=JSON.parse(r[7]||'{}')}catch(_){}
   const requestId=String(after.requestId||'');
   if(requestId){
    if(!changesByRequest[requestId])changesByRequest[requestId]=[];
    if(changesByRequest[requestId].length<20)
     changesByRequest[requestId].push({taskId:r[4],before,after:after.task||{}});
   }
  }else if(action==='AM_REVISED_AFTER_PM'){
   let detail={};
   try{detail=JSON.parse(r[7]||'{}')}catch(_){}
   revisions[id]={pending:true,at:r[1],changedCount:Number(detail.changedCount||0),
     changedTaskIds:detail.changedTaskIds||[],reason:detail.reason||'',requestId:detail.requestId||'',
     revisedBy:r[2]||'',changes:changesByRequest[String(detail.requestId||'')]||[]};
  }else if(action==='AM_AMENDMENT_ACKNOWLEDGED'&&revisions[id]){
   revisions[id]={...revisions[id],pending:false,acknowledgedAt:r[1],acknowledgedBy:r[2]};
  }
 });
 return revisions;
}
function amTaskSnapshot(row){
 return {id:row[0],sort:Number(row[4]||0),category:row[5],plan:row[6],customerId:row[7],
  customerName:row[8],priority:row[9],plannedFollowup:row[10],todoTaskId:row[17]||''};
}
function audit(ss,actor,report,action,before,after,task=''){
 tab(ss,'audit').appendRow([uid(),now(),actor.user_id,report,task,action,
  JSON.stringify(before||{}).slice(0,7000),JSON.stringify(after||{}).slice(0,7000)]);
}
// Append-only amendment: never overwrite submitted Morning/Evening task content.
function appendTodoAm(ss,a,p){
 ensureWrite(a);
 const date=iso(p.date||today());dayWindow(date);
 const id=val(p.todoTaskId,80),reportSheet=tab(ss,'reports'),taskSheet=tab(ss,'tasks');
 const found=reportFor(reportSheet,date,a.user_id);
 if(!found.row||found.row[5]!=='Submitted')throw Error('Submit your Morning Plan before adding a To-Do amendment');
 const task=data(todoSheet(ss)).find(r=>String(r[0])===id&&String(r[3])===String(a.user_id));
 if(!task||task[15]||task[17])throw Error('This To-Do task is not available to your Sales account');
 const reportId=found.row[0],existing=taskRows(taskSheet,reportId);
 if(existing.some(x=>String(x.row[17]||'')===id))return{alreadyAdded:true,report:reportOutput(found.row,existing.map(x=>taskOutput(x.row)),salesPmPolicy(ss,found.row))};
 if(existing.length>=20)throw Error('Maximum 20 Morning Plan tasks');
 const plan={plan:task[1],category:'Other',priority:task[7],plannedFollowup:task[6],todoTaskId:id};
 const row=buildTask(plan,date,a.user_id,reportId,existing.length+1,null);
 const lock=LockService.getScriptLock();lock.waitLock(15000);
 try{
  const available=data(todoSheet(ss)).find(r=>String(r[0])===id&&String(r[3])===String(a.user_id));
  if(!available||available[15]||available[17])throw Error('Task no longer available');
  // Recheck under lock to avoid concurrent duplicate amendments.
  const latest=taskRows(taskSheet,reportId);
  if(latest.some(x=>String(x.row[17]||'')===id))return{alreadyAdded:true,report:reportOutput(found.row,latest.map(x=>taskOutput(x.row)),salesPmPolicy(ss,found.row))};
  if(latest.length>=20)throw Error('Maximum 20 Morning Plan tasks');
  row[4]=latest.length+1;
  taskSheet.appendRow(row);
  const stamp=now();
  reportSheet.getRange(found.i,15).setValue(stamp);
  audit(ss,a,reportId,'AM_TODO_APPENDED',{taskCount:latest.length,amSubmittedAt:found.row[6],pmStatus:found.row[7],reviewStatus:found.row[9]},{task:taskOutput(row),taskCount:latest.length+1,updatedAt:stamp});
  const updated=found.row.slice();updated[14]=stamp;
  return{added:true,report:reportOutput(updated,[...latest.map(x=>taskOutput(x.row)),taskOutput(row)],salesPmPolicy(ss,updated))};
 }finally{SpreadsheetApp.flush();lock.releaseLock()}
}
function saveAm(ss,a,p,submit){
 ensureWrite(a);
 const date=iso(p.date||today());dayWindow(date);
 if(!Array.isArray(p.tasks)||p.tasks.length<1||p.tasks.length>20)throw Error('Add between 1 and 20 planned tasks');
 const sh=tab(ss,'reports'),tasks=tab(ss,'tasks');
 const found=reportFor(sh,date,a.user_id),old=found.row;
 const approvedEntry=old&&editRows(ss).filter(x=>x.row[1]===old[0]&&x.row[3]==='AM'&&x.row[5]==='Approved').slice(-1)[0];
 const amApproved=!!approvedEntry,postPm=!!(old&&old[7]==='Submitted');
 if(old&&old[5]==='Submitted'&&!amApproved)throw Error('Request approval to edit the submitted Morning Plan.');
 if(postPm&&!amApproved)throw Error('Management approval is required for a post-Evening Morning Plan amendment.');
 // Post-PM edits must be atomic: never save an interim AM draft against a submitted PM.
 if(postPm&&!submit)throw Error('Submit the approved amendment directly; Evening Results stay submitted.');
 const reportId=old?old[0]:uid();
 const oldTasks=taskRows(tasks,reportId);
 const used=new Set();
 // Carry-forward sourceTaskId is a Daily Plan task ID, never a To-Do ID.
 // Validate both references independently without exposing another salesperson's records.
 const dayRows=data(tasks);
 const todoIds=[...new Set(p.tasks.map(t=>String(t.todoTaskId||'').trim()).filter(Boolean))];
 const ownedTodos=todoIds.length?new Set(data(todoSheet(ss)).filter(r=>!r[15]&&!r[17]&&String(r[3])===String(a.user_id)).map(r=>String(r[0]))):new Set();
 p.tasks.forEach((t,i)=>{
  const todoId=String(t.todoTaskId||'').trim(),dailyId=String(t.sourceTaskId||'').trim();
  if(todoId&&!ownedTodos.has(todoId)&&!oldTasks.some(x=>String(x.row[0])===String(t.id)&&String(x.row[17])===todoId))
   throw Error('Task '+(i+1)+' ("'+saveText(t.plan,70)+'"): its linked To-Do task is unavailable or belongs to another account. Remove and re-add this task manually, or import your own To-Do task again.');
  if(dailyId&&!dayRows.some(r=>String(r[0])===dailyId&&String(r[3])===String(a.user_id)&&String(r[2])<date))
   throw Error('Task '+(i+1)+' ("'+saveText(t.plan,70)+'"): its previous Daily Plan reference cannot be verified. Please preview and carry forward the task again.');
 });
 const rows=p.tasks.map((t,i)=>{
  const original=oldTasks.find(x=>String(x.row[0])===String(t.id||''))?.row;
  if(original){if(used.has(original[0]))throw Error('Duplicate task ID');used.add(original[0])}
  return buildTask(t,date,a.user_id,reportId,i+1,original);
 });
 if(postPm&&(rows.length!==oldTasks.length||
    rows.some((r,i)=>r[0]!==oldTasks[i]?.row[0])))
   throw Error('Once Evening Results are submitted, only corrections to existing Morning Plan tasks are allowed. Do not add, remove or reorder tasks.');
 if(old&&old[5]==='Submitted'&&oldTasks.some(x=>x.row[11]||x.row[12])&&
    (rows.length!==oldTasks.length||rows.some((r,i)=>r[0]!==oldTasks[i]?.row[0])))
   throw Error('Cannot add or remove tasks after evening outcomes exist. Contact Super Admin for reconciliation.');
 const changed=postPm?rows.map((r,i)=>({before:oldTasks[i].row,after:r}))
   .filter(x=>JSON.stringify(amTaskSnapshot(x.before))!==JSON.stringify(amTaskSnapshot(x.after))):[];
 if(postPm&&!changed.length)throw Error('No Morning Plan corrections were made. The original Evening Result is unchanged.');
 if(oldTasks.length)oldTasks.slice().sort((x,y)=>y.rowNo-x.rowNo).forEach(x=>tasks.deleteRow(x.rowNo));
 rows.forEach(row=>tasks.appendRow(row));
 const dateNow=now(),fresh=old?old.slice():new Array(15).fill('');
 fresh[0]=reportId;fresh[1]=date;fresh[2]=a.user_id;fresh[3]=saveText(a.display_name,200);fresh[4]=a.role;
 if(postPm){
  // Preserve original AM submission, PM submission, outcomes and original manager review.
  fresh[5]='Submitted';
 }else{
  fresh[5]=submit?'Submitted':'Draft';fresh[6]=submit?dateNow:'';
  fresh[7]='Not Started';fresh[9]='Pending';
 }
 fresh[13]=old?old[13]:dateNow;fresh[14]=dateNow;
 if(found.i<0)sh.appendRow(fresh);else sh.getRange(found.i,1,1,15).setValues([fresh]);
 if(postPm){
  // One append-only before/after event per corrected task; no PM outcome is edited.
  changed.forEach(x=>audit(ss,a,reportId,'AM_TASK_REVISED',
   {task:amTaskSnapshot(x.before),pm:{status:x.before[11],result:x.before[12],nextFollowup:x.before[13]}},
   {task:amTaskSnapshot(x.after),requestId:approvedEntry.row[0]},x.after[0]));
  audit(ss,a,reportId,'AM_REVISED_AFTER_PM',
   {requestId:approvedEntry.row[0],pmSubmittedAt:old[8],
    reviewStatus:old[9],reviewedBy:old[11],reviewedAt:old[12]},
   {requestId:approvedEntry.row[0],reason:approvedEntry.row[4],
    approvedBy:approvedEntry.row[7],changedCount:changed.length,
    changedTaskIds:changed.map(x=>x.after[0]),needsManagerReview:true});
 }else{
  audit(ss,a,reportId,amApproved?(submit?'AM_REVISED_SUBMITTED':'AM_REVISION_DRAFT'):submit?'AM_SUBMITTED':'AM_DRAFT_SAVED',
   {tasks:oldTasks.map(x=>taskOutput(x.row))},{tasks:rows.map(taskOutput),date});
 }
 if(amApproved&&submit)closeEditApproval(ss,reportId,'AM');
 return reportOutput(fresh,rows.map(taskOutput),salesPmPolicy(ss,fresh));
}
function additionalSheet(ss){let sh=ss.getSheetByName('Daily Additional Activities');if(!sh){sh=ss.insertSheet('Daily Additional Activities');sh.appendRow(['ID','Report ID','Date','User ID','Category','Customer','Outcome','Next Follow-up','Created At','Source Type','Source ID'])}return sh}
function additionalRows(ss,id){return data(additionalSheet(ss)).filter(r=>r[1]===id).map(r=>({id:r[0],category:r[4],customerName:r[5],result:r[6],nextFollowup:r[7]}))}
function verifyImportedActivities(a,entries,date){
 const links=entries.filter(x=>x[9]&&x[10]);if(!links.length)return;
 const settings=PropertiesService.getScriptProperties();
 const base=settings.getProperty('SUPABASE_URL'),key=settings.getProperty('SUPABASE_ANON_KEY');
 const headers={Authorization:'Bearer '+a._verifiedToken,apikey:key};
 const available=new Set();
 ['showroom_visit','online'].forEach(type=>{
  if(!links.some(x=>x[9]===type))return;
  const response=UrlFetchApp.fetch(base+'/rest/v1/rpc/get_customer_activity_rows',{
   method:'post',contentType:'application/json',headers,
   payload:JSON.stringify({p_activity_type:type}),muteHttpExceptions:true
  });
  if(response.getResponseCode()!==200)throw Error('Unable to verify linked customer activities');
  const records=JSON.parse(response.getContentText());
  if(!Array.isArray(records))throw Error('Unable to verify linked customer activities');
  records.forEach(r=>{
   // The app permits Sales to view these activity records regardless of PIC.
   // Verify real record ID, type and report date using the caller's own token.
   // Do not assign, modify or take ownership of any imported customer record.
   if(String(r.activity_date||'').slice(0,10)===date)
    available.add(type+':'+String(r.id));
  });
 });
 links.forEach(x=>{if(!available.has(x[9]+':'+x[10]))throw Error('Imported '+x[9]+' activity does not exist, is not visible to your account, or does not match the report date')});
}
function savePm(ss,a,p,submit){
 ensureWrite(a);
 const date=iso(p.date||today());dayWindow(date);
 const reports=tab(ss,'reports'),tasks=tab(ss,'tasks'),found=reportFor(reports,date,a.user_id);
 if(!found.row||found.row[5]!=='Submitted')throw Error('Submit the Morning Plan before entering Evening Results');
 if(found.row[9]==='Reviewed')throw Error('This report has been reviewed and closed by Manager');
 if(found.row[7]==='Submitted')throw Error('Evening results have already been submitted. Ask Manager to request changes.');
 // Initial submission: hard deadline. Resubmissions after manager corrections
 // or an approved PM edit are permitted; management can authorize late first PM.
 const previousDeadline=salesPmSnapshots(ss).get(String(found.row[0]));
 const deadline=previousDeadline||(found.row[8]?wdLegacy(date):wdResolve(wdLoadCalendar(ss),found.row[2],date));
 if(submit&&wdHasPassed(deadline,Date.now())&&
  found.row[9]!=='Changes Requested'&&
  !editState(ss,found.row[0]).some(x=>x.section==='PM'&&x.status==='Approved')&&
  !allowedLatePmReports(ss).has(String(found.row[0])))
  throw Error('Evening Result deadline passed (10:00 AM on '+deadline.due.slice(0,10)+', Phnom Penh time). Ask your Manager/Admin to allow a late submission.');
 const original=taskRows(tasks,found.row[0]),received=Array.isArray(p.results)?p.results:[];
 const categories=['Customer Visit','Customer Follow-up','Online Inquiry','Quotation','Sales Order','Showroom Work','Other'];
 const extras=Array.isArray(p.additionalActivities)?p.additionalActivities:[];
 if(extras.length>30)throw Error('Too many additional activities');
 const usedSources=new Set();
 const cleaned=extras.map((x,i)=>{
  const category=val(x.category||'Other',40),result=saveText(x.result,1500);
  if(!categories.includes(category))throw Error('Invalid activity category');
  if(submit&&!result)throw Error('Additional activity '+(i+1)+' requires an outcome');
  const sourceType=val(x.sourceType,40),sourceId=val(x.sourceId,100);
  if(sourceType&&!['online','showroom_visit'].includes(sourceType))throw Error('Invalid imported activity type');
  if(Boolean(sourceType)!==Boolean(sourceId))throw Error('Incomplete imported activity reference');
  if(sourceId){const key=sourceType+':'+sourceId;if(usedSources.has(key))throw Error('Duplicate imported activity');usedSources.add(key)}
  return [val(x.id,80)||uid(),found.row[0],date,a.user_id,category,saveText(x.customerName,150),result,x.nextFollowup?iso(x.nextFollowup):'',now(),sourceType,sourceId];
 });

 verifyImportedActivities(a,cleaned,date);
 if(received.length!==original.length)throw Error('Update every planned task');
 const byId=new Map(received.map(t=>[String(t.id),t]));
 // Validate the entire request before changing any task, so invalid later rows
 // cannot leave earlier rows saved while the UI reports failure.
 const updates=original.map(entry=>{
  const obj=byId.get(entry.row[0]);if(!obj)throw Error('Result missing for task '+entry.row[6]);
  const status=val(obj.status,35);if(status&&!RESULT_SET.includes(status))throw Error('Choose an allowed result status');
  if(submit&&!status)throw Error('All tasks need an evening status before submitting');
  const result=saveText(obj.result,1500),next=obj.nextFollowup?iso(obj.nextFollowup):'';
  if(submit&&!result.trim())throw Error('Write an actual evening outcome for every planned task');
  if(submit&&status==='Rescheduled'&&!next)throw Error('Rescheduled tasks require a next follow-up date');
  const row=entry.row.slice();
  row[11]=status;row[12]=result;row[13]=next;
  row[14]=status==='Completed'?now():'';row[16]=now();
  return{rowNo:entry.rowNo,row};
 });
 const extrasSheet=additionalSheet(ss),previous=data(extrasSheet).map((r,i)=>({r,n:i+2})).filter(x=>x.r[1]===found.row[0]);
 previous.reverse().forEach(x=>extrasSheet.deleteRow(x.n));
 cleaned.forEach(r=>extrasSheet.appendRow(r));
 updates.forEach(entry=>tasks.getRange(entry.rowNo,1,1,entry.row.length).setValues([entry.row]));
 const report=found.row.slice();
 const late=submit&&wdHasPassed(deadline,Date.now());
 report[7]=submit?'Submitted':'Draft';report[8]=submit?now():'';report[9]='Pending';
 if(submit){report[11]='';report[12]=''} // Each submitted revision needs a fresh manager review.
 report[14]=now();
 reports.getRange(found.i,1,1,15).setValues([report.slice(0,15)]);
 if(submit&&!previousDeadline) audit(ss,a,report[0],'PM_DEADLINE_RECORDED',{},{eveningDeadline:deadline});
 audit(ss,a,report[0],submit?(late?'PM_SUBMITTED_LATE':'PM_SUBMITTED'):'PM_DRAFT_SAVED',{tasks:original.map(x=>taskOutput(x.row))},{eveningDeadline:deadline,deadline:deadline.due,submittedAt:report[8],late,tasks:updates.map(x=>taskOutput(x.row))});
 if(submit)closeEditApproval(ss,report[0],'PM');
 return {...reportOutput(report,taskRows(tasks,report[0]).map(x=>taskOutput(x.row)),deadline),additionalActivities:additionalRows(ss,report[0])};
}
function reviewReport(ss,a,p){
 ensureReview(a);
 const id=val(p.reportId,80),decision=val(p.decision,35),comment=saveText(p.comment,1500);
 if(!['Reviewed','Changes Requested'].includes(decision))throw Error('Select Reviewed or Changes Requested');
 if(decision==='Changes Requested'&&!comment)throw Error('Add a reason for the requested changes');
 const sheet=tab(ss,'reports'),rows=data(sheet);
 const idx=rows.findIndex(r=>r[0]===id);
 if(idx<0)throw Error('Report not found');
 const report=rows[idx].slice();
 if(!fetchTeam(a).has(String(report[2])))throw Error('Manager can review Sales-role staff only');
 if(report[7]!=='Submitted')throw Error('The Salesperson has not submitted Evening Results');
 if(report[9]==='Reviewed')throw Error('This report was already reviewed');
 const old={reviewStatus:report[9],reviewedBy:report[11]};
 report[9]=decision;report[10]=comment;report[11]=saveText(a.display_name,200);
 report[12]=now();report[14]=now();
 if(decision==='Changes Requested'){report[7]='Draft';report[8]=''}
 sheet.getRange(idx+2,1,1,15).setValues([report]);
 tab(ss,'reviews').appendRow([uid(),id,report[1],a.user_id,saveText(a.display_name,200),decision,comment,now()]);
 audit(ss,a,id,'MANAGER_'+decision.toUpperCase().replace(' ','_'),old,{comment});
 return{reportId:id,decision,reviewedBy:a.display_name};
}
function closeEditApproval(ss,id,section){editRows(ss).filter(x=>x.row[1]===id&&x.row[3]===section&&x.row[5]==='Approved').forEach(x=>editSheet(ss).getRange(x.n,6).setValue('Used'))}
function editAction(ss,a,action,p){
 const lock=LockService.getScriptLock();lock.waitLock(15000);
 try{
  const sh=tab(ss,'reports'),records=data(sh);
  if(action==='request_edit'){
   ensureWrite(a);const section=val(p.section,2),reason=saveText(p.reason,750),id=val(p.reportId,80);
   if(!['AM','PM'].includes(section)||!reason)throw Error('Select a section and provide a reason');
   const found=records.find(x=>x[0]===id&&x[2]===a.user_id);
   if(!found)throw Error('Report not found for your account');
   if(section==='AM'&&found[5]!=='Submitted')throw Error('Morning Plan is still editable');
   if(section==='PM'&&found[7]!=='Submitted')throw Error('Evening Result is still editable');
   if(editState(ss,id).some(x=>x.section===section&&x.status==='Pending'))throw Error('An edit request is already pending');
   const requestId=uid();editSheet(ss).appendRow([requestId,id,a.user_id,section,reason,'Pending',now(),'','','']);
   audit(ss,a,id,'EDIT_REQUESTED',{section},{requestId,reason});
   return{requestId,status:'Pending'};
  }
  ensureReview(a);const requestId=val(p.requestId,80),decision=val(p.decision,10),note=saveText(p.note,750);
  if(!['Approved','Rejected'].includes(decision))throw Error('Invalid edit request decision');
  const entry=editRows(ss).find(x=>x.row[0]===requestId);
  if(!entry||entry.row[5]!=='Pending')throw Error('Pending request not found');
  const idx=records.findIndex(x=>x[0]===entry.row[1]);if(idx<0)throw Error('Report not found');
  const report=records[idx].slice();
  if(!fetchTeam(a).has(String(report[2])))throw Error('Not authorized to review this salesperson');
  // PM reopening a reviewed report remains restricted; AM amendments never reopen PM.
  if(report[9]==='Reviewed'&&entry.row[3]==='PM'&&a.role!=='super_admin')
   throw Error('Only Super Admin can reopen a reviewed Evening Result');
  if(decision==='Approved'&&entry.row[3]==='AM'&&
      editRows(ss).some(x=>x.row[1]===report[0]&&x.row[3]==='AM'&&x.row[5]==='Approved'))
   throw Error('An approved Morning Plan amendment already awaits submission');
  const row=entry.row.slice();row[5]=decision;row[7]=a.user_id;row[8]=now();row[9]=note;
  editSheet(ss).getRange(entry.n,1,1,10).setValues([row]);
  if(decision==='Approved'&&entry.row[3]==='PM'){
   // Existing PM correction procedure; keep separate from AM amendments.
   report[7]='Draft';report[8]='';
   if(report[9]==='Reviewed')report[9]='Changes Requested';
   report[14]=now();sh.getRange(idx+2,1,1,15).setValues([report]);
  }
  audit(ss,a,report[0],'EDIT_'+decision.toUpperCase(),{requestId,section:entry.row[3],reason:entry.row[4]},{note});
  return{requestId,status:decision};
 }finally{SpreadsheetApp.flush();lock.releaseLock()}
}
function acknowledgeAmRevision(ss,a,p){
 ensureReview(a);
 const reportId=val(p.reportId,80),note=saveText(p.note,750);
 if(!note)throw Error('Enter a brief amendment review note');
 const lock=LockService.getScriptLock();lock.waitLock(15000);
 try{
  const sh=tab(ss,'reports'),record=data(sh).find(r=>String(r[0])===reportId);
  if(!record)throw Error('Report not found');
  if(!fetchTeam(a).has(String(record[2])))throw Error('Not authorized to review this salesperson');
  const revision=amRevisionStates(ss)[reportId];
  if(!revision||!revision.pending)throw Error('No pending Morning Plan amendment to review');
  audit(ss,a,reportId,'AM_AMENDMENT_ACKNOWLEDGED',
   {requestId:revision.requestId,changedTaskIds:revision.changedTaskIds,
    originalReview:record[9],reviewedAt:record[12]},
   {note,reviewedBy:saveText(a.display_name,200),reviewedAt:now()});
  return {reportId,acknowledged:true,reviewStatus:record[9]};
 }finally{SpreadsheetApp.flush();lock.releaseLock()}
}
function deleteReport(ss,a,p){
 if(a.role!=='super_admin'||!a.can_review)throw Error('Only Super Admin can delete a daily report');
 const id=val(p.reportId,80),confirm=val(p.confirm,20);
 if(confirm!=='DELETE')throw Error('Type DELETE to confirm');
 const lock=LockService.getScriptLock();lock.waitLock(15000);
 try{
  const sh=tab(ss,'reports'),all=data(sh),index=all.findIndex(r=>r[0]===id);
  if(index<0)throw Error('Report not found');
  const report=all[index];
  if(!fetchTeam(a).has(String(report[2])))throw Error('Report is not associated with an authorized Sales account');
  const relatedTasks=taskRows(tab(ss,'tasks'),id),relatedReviews=data(tab(ss,'reviews')).map((r,i)=>({row:r,n:i+2})).filter(x=>x.row[1]===id),relatedEdits=editRows(ss).filter(x=>x.row[1]===id);
  // Log before deleting; keep audit entries as permanent trace without storing reports in Supabase.
  audit(ss,a,id,'REPORT_DELETED',{report:report,tasks:relatedTasks.map(x=>x.row),reviews:relatedReviews.map(x=>x.row),editRequests:relatedEdits.map(x=>x.row)},{deletedBy:a.user_id,deletedAt:now()});
  relatedTasks.sort((a,b)=>b.rowNo-a.rowNo).forEach(x=>tab(ss,'tasks').deleteRow(x.rowNo));
  relatedReviews.sort((a,b)=>b.n-a.n).forEach(x=>tab(ss,'reviews').deleteRow(x.n));
  relatedEdits.sort((a,b)=>b.n-a.n).forEach(x=>editSheet(ss).deleteRow(x.n));
  sh.deleteRow(index+2);
  return{deleted:true,reportId:id,date:report[1],salesperson:report[3]};
 }finally{SpreadsheetApp.flush();lock.releaseLock()}
}
function carryForward(ss,a,p){
 ensureWrite(a);
 const from=iso(p.from),to=iso(p.to||today());if(from>=to)throw Error('Select a previous day to carry forward');
 const found=reportFor(tab(ss,'reports'),from,a.user_id);
 if(!found.row)return{suggestions:[]};
 const tasks=taskRows(tab(ss,'tasks'),found.row[0]);
 const hidden=new Set(data(todoSheet(ss)).filter(r=>r[15]||r[17]).map(r=>String(r[0])));
 return{suggestions:tasks.filter(t=>!hidden.has(String(t.row[17]||''))&&!['Completed','Cancelled'].includes(t.row[11])).map(t=>({
  category:t.row[5],plan:t.row[6],customerId:t.row[7],customerName:t.row[8],
  priority:t.row[9],plannedFollowup:t.row[13]||t.row[10],
  sourceTaskId:t.row[0]
 }))};
}
function weekly(ss,a,p){
 const end=iso(p.end||today());const start=iso(p.start||today());
 if(start>end||Date.parse(end)-Date.parse(start)>42*86400000)throw Error('Choose a 42-day window or shorter');
 const reports=data(tab(ss,'reports')).filter(r=>r[1]>=start&&r[1]<=end&&visibleReport(a,r)&&(!p.userId||String(p.userId)===String(r[2])));
 const stats={reports:reports.length,amSubmitted:0,pmSubmitted:0,reviewed:0,
  plannedTasks:0,completed:0,partiallyCompleted:0,pending:0};
 const ids=new Set(reports.map(r=>r[0]));
 reports.forEach(r=>{if(r[5]==='Submitted')stats.amSubmitted++;if(r[7]==='Submitted')stats.pmSubmitted++;if(r[9]==='Reviewed')stats.reviewed++});
 data(tab(ss,'tasks')).filter(r=>ids.has(r[1])).forEach(r=>{
  stats.plannedTasks++;if(r[11]==='Completed')stats.completed++;
  else if(r[11]==='Partially Completed')stats.partiallyCompleted++;
  else if(['Pending','Rescheduled'].includes(r[11]))stats.pending++;
 });
 return stats;
}

function todoSheet(ss){
 let sh=ss.getSheetByName('Sales To-Do');
 if(!sh){sh=ss.insertSheet('Sales To-Do');sh.appendRow(['ID','Title','Description','Assignee ID','Assignee Name','Start Date','Due Date','Priority','Status','Progress','Remarks','Completed At','Created By','Created At','Updated At'])}
 if(typeof sh.getLastColumn==='function'&&sh.getLastColumn()<19){
  if(sh.getMaxColumns()<19)sh.insertColumnsAfter(sh.getMaxColumns(),19-sh.getMaxColumns());
  sh.getRange(1,16,1,4).setValues([['Archived At','Archived By','Deleted At','Deleted By']]);
 }
 return sh;
}
function todoList(ss,a,p={}){
 if(!a.can_write&&!a.can_review)throw Error('Sales task access denied');
 const people=(a.sales_people||[]).map(x=>({id:String(x.user_id),name:String(x.name||x.display_name||x.user_id)}));
 const items=data(todoSheet(ss)).filter(r=>r[0]&&!r[17]&&(p.includeArchived===true||!r[15])&&(a.can_review?fetchTeam(a).has(String(r[3])):String(r[3])===String(a.user_id))).map(r=>({
 id:r[0],title:r[1],description:r[2],assigneeId:r[3],assignee:r[4],startDate:r[5],dueDate:r[6],priority:r[7],status:r[8],progress:Number(r[9]||0),remarks:r[10],completedAt:r[11],createdBy:r[12],createdAt:r[13],updatedAt:r[14],archivedAt:r[15]||'',deletedAt:r[17]||''
 }));
 return{lifecycleVersion:1,canDelete:!!a.can_review&&['manager','admin','super_admin'].includes(a.role),items,people:a.can_review?people:[],today:today(),todoAuditVersion:'field-revisions-20261107'};
}
// Columns 1–9 preserve existing history; appended columns describe future revisions.
function todoHistorySheet(ss){
 let sh=ss.getSheetByName('Sales To-Do History');
 if(!sh){sh=ss.insertSheet('Sales To-Do History');sh.appendRow(['Task ID','Time','Actor ID','Actor Name','Status','Progress','Remarks','Previous Status','Previous Progress','History Version','Changes JSON','Revision Reason','Before Snapshot JSON','After Snapshot JSON'])}
 else if(sh.getLastColumn()<14)sh.getRange(1,10,1,5).setValues([['History Version','Changes JSON','Revision Reason','Before Snapshot JSON','After Snapshot JSON']]);
 return sh;
}
function todoSnapshot(r){
 if(!r)return null;
 return{title:String(r[1]||''),description:String(r[2]||''),assigneeId:String(r[3]||''),assignee:String(r[4]||''),startDate:String(r[5]||''),dueDate:String(r[6]||''),priority:String(r[7]||''),status:String(r[8]||''),progress:Number(r[9]||0),remarks:String(r[10]||''),completedAt:String(r[11]||'')};
}
function todoChanges(before,after){
 if(!before||!after)return [];
 return ['title','description','assigneeId','assignee','startDate','dueDate','priority','status','progress','remarks','completedAt']
 .filter(k=>String(before[k]??'')!==String(after[k]??''))
 .map(field=>({field,before:before[field]??'',after:after[field]??''}));
}
function todoReadJson(cell,fallback){
 try{if(!cell)return fallback;const v=JSON.parse(String(cell));return v===null?fallback:v}
 catch(_){return fallback}
}
function todoHistoryEvent(r){
 const oldStatus=String(r[7]||''),status=String(r[4]||''),oldProgress=Number(r[8]||0),progress=Number(r[5]||0);
 const base={timestamp:r[1],actorId:r[2],actor:r[3],status,progress,remarks:r[6],previousStatus:oldStatus,previousProgress:oldProgress};
 if(String(r[9]||'')==='v2'){
  const changes=todoReadJson(r[10],[]);
  return {...base,historyVersion:'v2',type:oldStatus?'updated':'created',changes:Array.isArray(changes)?changes:[],reason:String(r[11]||''),before:todoReadJson(r[12],null),after:todoReadJson(r[13],null),fieldsComplete:true};
 }
 // Old history proves only progress/status changes, not other field revisions.
 const changes=[];
 if(oldStatus&&oldStatus!==status)changes.push({field:'status',before:oldStatus,after:status});
 if(oldStatus&&oldProgress!==progress)changes.push({field:'progress',before:oldProgress,after:progress});
 return {...base,historyVersion:'legacy',type:oldStatus?'updated':'created',changes,reason:'',before:null,after:null,fieldsComplete:false};
}
function todoHistorySummary(events){
 const result={total:events.length,created:0,updates:0,progressIncreases:0,progressDecreases:0,startDateRevisions:0,deadlineRevisions:0,descriptionRevisions:0,otherDetailEdits:0,statusChanges:0,noChangeSaves:0,legacyUnverified:0};
 events.forEach(e=>{
  if(e.type==='created'){result.created++;return}
  result.updates++;
  const names=(e.changes||[]).map(x=>x.field);
  const progress=(e.changes||[]).find(x=>x.field==='progress');
  if(progress){
   if(Number(progress.after)>Number(progress.before))result.progressIncreases++;
   else if(Number(progress.after)<Number(progress.before))result.progressDecreases++;
  }
  if(names.includes('startDate'))result.startDateRevisions++;
  if(names.includes('dueDate'))result.deadlineRevisions++;
  if(names.includes('description'))result.descriptionRevisions++;
  if(names.includes('status'))result.statusChanges++;
  if(names.some(x=>['title','assigneeId','assignee','startDate','priority','remarks','completedAt'].includes(x)))result.otherDetailEdits++;
  if(!names.length){
   if(e.fieldsComplete)result.noChangeSaves++;
   else result.legacyUnverified++;
  }
 });
 return result;
}
// Recover verified pre-v2 task edits from the independent append-only Audit Log.
// Never guess field changes when an audit snapshot is missing or truncated.
function todoAuditLegacyRows(ss,id){
 const sh=tab(ss,'audit');
 // TextFinder searches a single ID column on Google's side. This avoids reading
 // thousands of unrelated Daily Plan snapshots (and their large JSON values).
 if(typeof sh.getLastRow==='function'&&sh.getLastRow()>1){
  const search=sh.getRange(2,4,sh.getLastRow()-1,1);
  if(typeof search.createTextFinder==='function'){
   const found=search.createTextFinder(id).matchEntireCell(true).findAll();
   return found.map(cell=>sh.getRange(cell.getRow(),1,1,8).getDisplayValues()[0]);
  }
 }
 // Small in-memory Sheets mocks, used only in automated tests.
 return data(sh).filter(r=>String(r[3]||'')===id);
}
function todoRecoverAudit(ss,id,events){
 if(!events.some(e=>e.historyVersion==='legacy'))return 0;
 const audits=todoAuditLegacyRows(ss,id).map(r=>{
  const type=r[5]==='TODO_CREATED'?'created':r[5]==='TODO_UPDATED'?'updated':'';
  if(!type)return null;
  const rawBefore=todoReadJson(r[6],{}),rawAfter=todoReadJson(r[7],{});
  if(!Array.isArray(rawAfter.task)||String(rawAfter.task[0])!==id)return null;
  if(type==='updated'&&(!Array.isArray(rawBefore.task)||String(rawBefore.task[0])!==id))return null;
  const before=type==='updated'?todoSnapshot(rawBefore.task):null;
  const after=todoSnapshot(rawAfter.task);
  return{type,actorId:String(r[2]||''),timestamp:r[1],before,after,changes:todoChanges(before,after)};
 }).filter(Boolean);
 const used=new Set();
 let recovered=0;
 events.forEach(event=>{
  if(event.historyVersion!=='legacy')return;
  const stamp=Date.parse(String(event.timestamp||''));
  if(!Number.isFinite(stamp))return;
  let selected=-1,best=30001;
  audits.forEach((audit,i)=>{
   if(used.has(i)||audit.type!==event.type||audit.actorId!==String(event.actorId||''))return;
   const distance=Math.abs(Date.parse(String(audit.timestamp||''))-stamp);
   if(Number.isFinite(distance)&&distance<best){selected=i;best=distance}
  });
  if(selected<0)return;
  const verified=audits[selected];used.add(selected);
  event.historyVersion='audit-recovered';
  event.auditVerified=true;
  event.fieldsComplete=true;
  event.before=verified.before;
  event.after=verified.after;
  event.changes=verified.changes;
  recovered++;
 });
 return recovered;
}
function todoHistoryCache(){
 return typeof CacheService==='undefined'?null:CacheService.getScriptCache();
}
function todoHistory(ss,a,p){
 if(!a.can_write&&!a.can_review)throw Error('Sales task access denied');
 const id=val(p.id,80),record=data(todoSheet(ss)).find(r=>r[0]===id);
 if(!record)throw Error('Task not found');
 const management=a.can_review&&['manager','admin','super_admin'].includes(a.role);
 if(!management&&String(record[3])!==String(a.user_id))throw Error('Task access denied');
 if(management&&!fetchTeam(a).has(String(record[3])))throw Error('Sales assignment is not authorized');
 // Authorization is checked before cache access; callers can never fetch another
 // salesperson's cached task history.
 const cache=todoHistoryCache(),key='todo-history-audit-v1:'+id;
 if(cache){
  const cached=cache.get(key);
  if(cached){try{return JSON.parse(cached)}catch(_){}}
 }
 const all=data(todoHistorySheet(ss)).filter(r=>r[0]===id).map(todoHistoryEvent);
 const auditRecoveredCount=todoRecoverAudit(ss,id,all);
 const result={events:all.slice().reverse().slice(0,100),summary:todoHistorySummary(all),
  totalEvents:all.length,historyLimited:all.length>100,auditRecoveredCount};
 if(cache){
  const json=JSON.stringify(result);
  if(json.length<90000)cache.put(key,json,120);
 }
 return result;
}
function todoSave(ss,a,p){
 if(!a.can_write&&!a.can_review)throw Error('Sales task access denied');
 const lock=LockService.getScriptLock();lock.waitLock(15000);
 try{
 const sh=todoSheet(ss),rows=data(sh),id=val(p.id,80),ix=rows.findIndex(r=>r[0]===id),existing=ix<0?null:rows[ix];
 if(!existing&&id&&!/^[0-9a-f-]{36}$/i.test(id)&&!/^todo-[0-9]+-[a-z0-9]+$/.test(id))throw Error('Invalid task identifier');
 const manager=!!a.can_review&&['manager','admin','super_admin'].includes(a.role);
 if(existing&&String(existing[3])!==String(a.user_id)&&!manager)throw Error('You may update only your own tasks');
 if(existing&&manager&&!fetchTeam(a).has(String(existing[3])))throw Error('Task outside your authorized team');
 if(existing&&(existing[15]||existing[17]))throw Error('Restore archived tasks before editing; deleted tasks cannot be edited');
 if(existing&&p.expectedUpdatedAt!==undefined&&String(p.expectedUpdatedAt)!==String(existing[14]||''))throw Error('This task changed since you opened it. Refresh before saving.');
 if(!existing&&!manager&&a.role!=='sales')throw Error('Only Sales or management can create tasks');
 const title=saveText(p.title||existing?.[1],200);if(!title)throw Error('Task title is required');
 const assigneeId=manager?val(p.assigneeId||existing?.[3],80):a.user_id;
 if(manager&&!fetchTeam(a).has(String(assigneeId)))throw Error('Choose an authorized Sales employee');
 if(!existing&&p.allowDuplicate!==true&&rows.some(r=>r[0]&&!r[17]&&String(r[3])===String(assigneeId)&&taskTitleKey(r[1])===taskTitleKey(title)))return {duplicateWarning:'A task with this title already exists for this employee, including archived tasks. Create another?'};
 const status=val(p.status||existing?.[8]||'Pending',30);
 if(!['Pending','In Progress','Completed','Cancelled'].includes(status))throw Error('Invalid status');
 const progress=integer(p.progress===undefined?(existing?.[9]||0):p.progress,0,100);
 const priority=val(p.priority||existing?.[7]||'Medium',20);
 if(!['High','Medium','Low'].includes(priority))throw Error('Invalid priority');
 const start=p.startDate?iso(p.startDate):existing?.[5]||today();
 const due=p.dueDate===undefined?(existing?.[6]||''):(p.dueDate?iso(p.dueDate):'');
 if(due&&start>due)throw Error('Deadline must be on or after start date');
 const remarks=saveText(p.remarks===undefined?existing?.[10]:p.remarks,1500);
 if(status==='Cancelled'&&!remarks.trim())throw Error('Cancellation reason is required in Remarks');
 const completed=status==='Completed'?(existing?.[11]||now()):'';
 const name=(a.sales_people||[]).find(x=>String(x.user_id)===String(assigneeId));
 const description=saveText(p.description===undefined?existing?.[2]:p.description,1500);
 const reason=saveText(p.revisionReason,750);
 if(existing&&(String(existing[6]||'')!==String(due)||String(existing[2]||'')!==String(description))&&!reason.trim())throw Error('Enter a reason for changing the task deadline or description');
 const row=[existing?.[0]||id||uid(),title,description,assigneeId,
 name?.name||name?.display_name||existing?.[4]||a.display_name,start,due,priority,status,status==='Completed'?100:progress,
 remarks,completed,existing?.[12]||a.user_id,existing?.[13]||now(),now()];
 const before=todoSnapshot(existing),after=todoSnapshot(row),changes=todoChanges(before,after);
 const eventTime=now();
 if(existing)sh.getRange(ix+2,1,1,15).setValues([row]);else sh.appendRow(row);
 todoHistorySheet(ss).appendRow([row[0],eventTime,a.user_id,saveText(a.display_name,200),row[8],row[9],row[10],existing?.[8]||'',existing?.[9]||'','v2',JSON.stringify(changes),reason,JSON.stringify(before),JSON.stringify(after)]);
 audit(ss,a,row[0],existing?'TODO_UPDATED':'TODO_CREATED',{task:existing||null},{task:row});
 const historyCache=todoHistoryCache();if(historyCache)historyCache.remove('todo-history-audit-v1:'+row[0]);
 return{id:row[0],saved:true};
 }finally{SpreadsheetApp.flush();lock.releaseLock()}
}

function taskTitleKey(value){return String(value||'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ')}
function todoDelete(ss,a,p){return todoLifecycle(ss,a,{...p,ids:[p.id],operation:'delete'})}
function todoLifecycle(ss,a,p){
 if(!a.can_write&&!a.can_review)throw Error('Sales task access denied');
 const op=String(p.operation||'');
 if(!['archive','restore','delete'].includes(op))throw Error('Invalid task action');
 const manager=!!a.can_review&&['manager','admin','super_admin'].includes(a.role);
 if(op==='delete'&&(!manager||p.confirm!=='DELETE'))throw Error('Management permission and DELETE confirmation required');
 const ids=Array.isArray(p.ids)?[...new Set(p.ids.map(String))]:[];
 if(!ids.length||ids.length>100)throw Error('Select 1–100 tasks');
 const lock=LockService.getScriptLock();lock.waitLock(15000);
 try{
  const sh=todoSheet(ss),rows=data(sh);
  const selected=ids.map(id=>{
   const ix=rows.findIndex(r=>String(r[0])===id),r=rows[ix];
   if(!r||r[17])throw Error('Task unavailable; refresh the list');
   if(manager?!fetchTeam(a).has(String(r[3])):String(r[3])!==String(a.user_id))throw Error('Task outside your authorized team');
   return {ix,r};
  });
  selected.forEach(({ix,r})=>{
   if(op==='archive'&&r[15]||op==='restore'&&!r[15])return;
   const row=r.slice();while(row.length<19)row.push('');
   row[14]=now();
   if(op==='delete'){row[17]=now();row[18]=a.user_id}
   else{row[15]=op==='archive'?now():'';row[16]=op==='archive'?a.user_id:''}
   audit(ss,a,row[0],'TODO_'+op.toUpperCase(),{task:r},{task:row});
   sh.getRange(ix+2,1,1,19).setValues([row]);
   todoHistorySheet(ss).appendRow([row[0],now(),a.user_id,saveText(a.display_name,200),row[8],row[9],row[10],r[8],r[9],'v2',JSON.stringify([{field:'availability',before:r[15]?'Archived':'Active',after:op==='delete'?'Deleted':op==='archive'?'Archived':'Active'}]),op,JSON.stringify(todoSnapshot(r)),JSON.stringify(todoSnapshot(row))]);
   const cache=todoHistoryCache();if(cache)cache.remove('todo-history-audit-v1:'+row[0]);
  });
  return {updated:ids.length};
 }finally{SpreadsheetApp.flush();lock.releaseLock()}
}
