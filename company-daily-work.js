/* L'Imperial Company Daily Work: shared work tracker alongside legacy Sales
 * Daily and Marketing calendars. Every read/write is server-authorized. */
(function(){
'use strict';
const PAGE='company-daily';
const authorizedRoles=new Set(['sales','manager','marketing','marketing_manager','stock_controller','stock_manager','project','project_manager','product_assistant','product_manager','admin','super_admin']);
const h=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const root=()=>document.getElementById('content');
const today=()=>{const dt=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Phnom_Penh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());return /^\d{4}-\d{2}-\d{2}$/.test(dt)?dt:new Date().toISOString().slice(0,10)};
const S={tasks:[],daily:[],staff:[],categories:{},actor:null,ready:false,loading:false,tab:'My Daily',date:today(),selected:[],reportDepartment:'All',reportYear:String(new Date().getFullYear()),reportQuarter:'All',reportMonth:'All',reportEmployee:'All',search:'',todoSearch:'',todoStatus:'Open',todoPriority:'All',todoSort:'Due date',managerDepartment:'All',reviewPerson:'All',reviewFrom:'',reviewTo:'',reviewPage:1,error:''};
const btn='rounded-lg border px-3 py-2 text-xs font-semibold hover:bg-stone-50';
const solid='rounded-lg px-3 py-2 text-xs font-semibold bg-[#211d18] text-white';
const projectMode=()=>String(state?.profile?.role||'')==='project';
const canAdminDelete=()=>['admin','super_admin'].includes(String(S.actor?.role||''))&&S.actor?.allDepartments===true;
const managerMode=()=>!!(S.actor&&(S.actor.canReview||S.actor.allDepartments));
const allowedDepartment=d=>d!=='Marketing'&&(!S.actor?.allDepartments?d===S.actor?.department:(S.managerDepartment==='All'||d===S.managerDepartment));
const availableDepartments=()=>S.actor?.allDepartments?[...new Set(['Sales','Project','Stock','Product Assistant',...(S.staff||[]).map(x=>x.department),...(S.daily||[]).map(x=>x.department)].filter(x=>x&&x!=='Marketing'))].sort():[S.actor?.department].filter(x=>x&&x!=='Marketing');

function projectDeadline(report){
 if(!report?.date)return null;
 if(report.pmDeadlineMode)return report.pmDeadline||null;
 const start=Date.parse(String(report.date)+'T10:00:00+07:00');
 return Number.isFinite(start)?new Date(start+86400000).toISOString().slice(0,10)+'T10:00:00+07:00':null;
}
function projectDue(report){return Date.parse(projectDeadline(report))}
function projectMissing(report){return report?.amStatus==='Submitted'&&report?.pmStatus!=='Submitted'&&report?.reviewStatus!=='Changes Requested'}
function projectPastDeadline(report){return projectMissing(report)&&Date.now()>projectDue(report)}

function projectSummary(){
 if(!projectMode())return '';
 const todayDate=today(),me=mine(),report=current();
 const outstanding=me.filter(t=>!['Completed','Cancelled'].includes(t.status));
 const overdue=outstanding.filter(t=>t.dueDate&&t.dueDate<todayDate);
 const deadline=projectDeadline(report),missing=projectMissing(report);
 const late=projectPastDeadline(report)&&!report?.latePmAllowed;
 return '<div class="grid sm:grid-cols-3 gap-2 mb-3">'+
 '<div class="border rounded-xl bg-white p-3 text-xs">My open To-Do<b class="block text-xl mt-1">'+outstanding.length+'</b></div>'+
 '<div class="border rounded-xl bg-white p-3 text-xs">Overdue To-Do<b class="block text-xl mt-1 '+(overdue.length?'text-red-600':'')+'">'+overdue.length+'</b></div>'+
 '<div class="border rounded-xl p-3 text-xs '+(late?'bg-red-50 border-red-200':'bg-white')+'">Evening Result<b class="block text-sm mt-1">'+(late?'Past 10:00 AM deadline':report?.latePmAllowed?'Late submission approved':report?.pmStatus==='Submitted'?'Submitted':missing?(deadline?'Due '+h(deadline.slice(0,10))+' by 10:00 AM'+(report.pmDeadlineMode==='schedule_unconfigured'?' · work calendar not configured':''):'Working day not confirmed'):'Awaiting morning plan')+'</b></div></div>'+
 (overdue.length?'<div class="border border-red-200 bg-red-50 rounded-xl px-3 py-2 text-sm mb-3"><b>Overdue tasks:</b> '+overdue.slice(0,3).map(t=>h(t.title)).join(' · ')+(overdue.length>3?' and '+(overdue.length-3)+' more':'')+'</div>':'');
}
function allowed(){return authorizedRoles.has(String(state.profile?.role||''))}
async function api(action,payload={}){
 const {data,error}=await db.functions.invoke('company-daily-google-proxy',{body:{action,payload}});
 if(error){
  let detail=data?.error;
  // supabase-js returns FunctionsHttpError with the HTTP response in
  // error.context; surface our own JSON error rather than generic non-2xx.
  if(!detail&&error.context&&typeof error.context.clone==='function'){
   try{const body=await error.context.clone().json();detail=body?.error}catch(_){}
  }
  throw Error(detail||error.message||'Company Daily Work connection failed');
 }
 if(!data||!data.ok)throw Error(data?.error||'Daily Work request unsuccessful');
 if(data.data?.duplicateWarning){if(!confirm(data.data.duplicateWarning))throw Error('Task creation cancelled');return api(action,{...payload,allowDuplicate:true})}
 return data.data;
}
function say(message,error=false){if(typeof toast==='function')toast(message,error);else alert(message)}
async function load(){
 if(S.loading)return;
 S.loading=true;S.error='';
 if(state.page===PAGE)root().innerHTML='<div class="p-8 text-sm text-stone-500">Loading Daily Work securely from Google Sheets…</div>';
 try{
  // Read the new Company Daily store and the original Sales/Marketing
  // stores independently. Legacy reads are never used to write/copy records.
  const bridge=window.LICompanyDailyLegacy?.load(S.date);
  const data=await api('company_list');
  S.tasks=data.tasks||[];S.daily=data.daily||[];S.staff=data.staff||[];S.categories=data.categories||{};S.actor=data.actor;
  if(!S.actor?.allDepartments)S.managerDepartment=S.actor?.department||'All';
  else if(S.managerDepartment!=='All'&&!availableDepartments().includes(S.managerDepartment))S.managerDepartment='All';
  if(managerMode()&&!['Team Daily Review','Tasks','Approvals'].includes(S.tab))S.tab='Team Daily Review';
  if(!managerMode()&&['Overview','Daily Plans & Results','Reports'].includes(S.tab))S.tab='My Daily';
  S.ready=true;
  if(bridge)await bridge;
 }catch(e){S.ready=false;S.error=e.message||String(e)}
 finally{S.loading=false;if(state.page===PAGE)render()}
}
function mine(){return S.tasks.filter(t=>!t.archivedAt&&!t.deletedAt&&String(t.assigneeId)===String(S.actor?.id)&&t.requestStatus==='Approved')}
function current(){return S.daily.find(r=>r.date===S.date&&String(r.userId)===String(S.actor?.id))}
function taskById(id){return S.tasks.find(x=>String(x.id)===String(id))}
function header(){
 const manager=managerMode();
 const tabs=manager?['Team Daily Review','Tasks','Approvals']:
  projectMode()?['My Daily','To-Do','Support Requests']:['My Daily','Tasks','Support Requests'];
 const dept=S.actor?.allDepartments?S.managerDepartment:S.actor?.department;
 const picker=manager&&S.actor.allDepartments?
  '<label class="text-xs font-semibold text-gray-600">Department <select aria-label="Department scope" class="'+btn+' ml-2" onchange="companyDailyDepartment(this.value)">'+
  ['All',...availableDepartments()].map(d=>'<option value="'+h(d)+'" '+(dept===d?'selected':'')+'>'+h(d==='All'?'All (Marketing excluded)':d)+'</option>').join('')+'</select></label>':
  manager?'<span class="rounded-lg bg-gray-100 px-3 py-2 text-xs font-semibold">'+h(dept)+' only · Department Manager</span>':'';
 return '<section class="max-w-7xl mx-auto space-y-4">'+
 '<div class="flex justify-between flex-wrap gap-3 items-end"><div><div class="text-[10px] font-bold tracking-[.15em] text-amber-700">L’IMPERIAL · DAILY OPERATIONS</div>'+
 '<h2 class="text-xl font-bold mt-1">'+(manager?'Daily Work Management':projectMode()?'Project Coordinator · Daily Plan & Result':'Daily Work')+'</h2>'+
 '<p class="text-xs text-slate-500">'+(manager?'Review plans, results, assignments and approvals from one place':'Morning Plan · Evening Result · To-Do')+'</p></div>'+
 '<div class="flex items-center flex-wrap gap-2">'+picker+
 '<button class="'+btn+'" onclick="companyDailyRefresh()">Refresh</button>'+(projectMode()||managerMode()&&allowedDepartment('Project')?(window.dailyTaskManagerButton?.('project')||''):'')+
 (!manager?'<button class="'+solid+'" onclick="companyDailyOpenTask()">+ New Task</button>':'')+'</div></div>'+
 '<div class="flex gap-1 overflow-x-auto bg-white p-1 rounded-xl border">'+tabs.map(t=>
 '<button class="shrink-0 px-3 py-2 rounded-lg text-xs font-bold '+(S.tab===t?'bg-[#211d18] text-white':'text-stone-600')+'" onclick="companyDailyTab(&quot;'+h(t)+'&quot;)">'+h(t)+'</button>').join('')+'</div>';
}
function managerTeamReview(){
 if(!managerMode())return '';
 const canSales=allowedDepartment('Sales')&&!!window.LICompanyDailyLegacy?.authorized?.().sales;
 const legacy=window.LICompanyDailyLegacy?.S;
 const sales=canSales?(legacy?.salesReports||[]).filter(r=>r.department==='Sales'):[];
 const project=S.daily.filter(r=>r.department==='Project'&&allowedDepartment('Project'));
 const managerName=id=>S.staff.find(x=>String(x.id)===String(id))?.name||'Project staff';
 const from=S.reviewFrom||S.date,to=S.reviewTo||S.date;
 const matches=(d,uid)=>d>=from&&d<=to&&(!S.reviewPerson||S.reviewPerson==='All'||String(uid)===String(S.reviewPerson));
 const daily=[...sales.filter(r=>matches(r.workDate,r.staffId)).map(r=>({
  key:'sales:'+r.sourceId,department:'Sales',name:r.staffName||'Sales staff',personId:r.staffId,
  date:r.workDate,am:r.morningDone,pm:r.eveningDone,overdue:r.pmDeadlineMode?r.pmOverdue===true:(r.morningDone&&!r.eveningDone&&r.workDate<today()),review:r.reviewStatus||'',tasks:r.results||[],source:'sales'
 })),...project.filter(r=>matches(r.date,r.userId)).map(r=>({
  key:'project:'+r.id,reportId:r.id,department:'Project',name:managerName(r.userId),personId:r.userId,
  date:r.date,am:r.amStatus==='Submitted',pm:r.pmStatus==='Submitted',overdue:projectPastDeadline(r),
  review:r.pmStatus==='Submitted'?(r.reviewStatus||'Not Reviewed'):(r.amReviewStatus||'Pending Review'),tasks:(r.taskIds||[]).map(id=>({title:taskById(id)?.title||'Archived task'})),source:'project'
 }))].sort((a,b)=>b.date.localeCompare(a.date)||a.department.localeCompare(b.department)||a.name.localeCompare(b.name));
 const recentEnd=to;const recentDate=new Date(recentEnd+'T12:00:00Z');recentDate.setUTCDate(recentDate.getUTCDate()-6);
 const last7=recentDate.toISOString().slice(0,10);
 const allRecent=[...sales.filter(r=>r.workDate>=last7&&r.workDate<=recentEnd).map(r=>({date:r.workDate,personId:r.staffId,am:r.morningDone,pm:r.eveningDone,department:'Sales'})),
  ...project.filter(r=>r.date>=last7&&r.date<=recentEnd).map(r=>({date:r.date,personId:r.userId,am:r.amStatus==='Submitted',pm:r.pmStatus==='Submitted',department:'Project'}))];
 const stats=[['Reports',daily.length],['Morning plans submitted',daily.filter(x=>x.am).length],['Evening results submitted',daily.filter(x=>x.pm).length],['PM overdue',daily.filter(x=>x.overdue).length],['PM submitted late','—'],['Manager reviewed',daily.filter(x=>x.review==='Reviewed').length]];
 const employees=[...new Map([...sales.map(r=>({id:r.staffId,name:r.staffName,department:'Sales'})),
 ...S.staff.filter(x=>x.department==='Project'&&allowedDepartment('Project'))].filter(x=>x.id).map(x=>[x.department+'|'+x.id,x])).values()].sort((a,b)=>a.name.localeCompare(b.name));
 const staffStats=employees.map(e=>{
  const rows=daily.filter(r=>r.personId===e.id&&r.department===e.department);
  const am=rows.filter(r=>r.am).length,pm=rows.filter(r=>r.pm).length;
  return {...e,am,pm,percentage:am?Math.round(pm/am*100):0};
 }).filter(x=>x.am||x.pm);
 const pagerSize=15,page=Math.max(1,Math.min(S.reviewPage||1,Math.max(1,Math.ceil(daily.length/pagerSize))));
 S.reviewPage=page;const shown=daily.slice((page-1)*pagerSize,page*pagerSize);
 const personOptions='<option value="All" '+(!S.reviewPerson||S.reviewPerson==='All'?'selected':'')+'>All Staff</option>'+employees.map(e=>'<option value="'+h(e.id)+'" '+(S.reviewPerson===e.id?'selected':'')+'>'+h(e.name)+' · '+h(e.department)+'</option>').join('');
 const originButton=canSales?'<button type="button" class="'+btn+'" onclick="companyDailyOpenSalesReview()">Open Full Sales Review</button>':'';
 const loadedText=canSales&&!legacy?.loaded?.salesReports?'<p class="text-xs text-amber-700">Sales records are still loading or unavailable. Project records are shown separately.</p>':canSales&&legacy?.errors?.salesReports?'<p class="text-xs text-red-700">Sales reports unavailable: '+h(legacy.errors.salesReports)+'</p>':'';
 return '<section class="space-y-3">'+
 '<div class="rounded-xl border bg-white p-4"><div class="flex gap-3 flex-wrap items-end">'+
 '<label class="text-xs font-semibold">From<input class="block border rounded-lg p-2 mt-1" type="date" value="'+h(from)+'" onchange="companyTeamReviewFilter(&quot;from&quot;,this.value)"></label>'+
 '<label class="text-xs font-semibold">To<input class="block border rounded-lg p-2 mt-1" type="date" value="'+h(to)+'" onchange="companyTeamReviewFilter(&quot;to&quot;,this.value)"></label>'+
 '<label class="text-xs font-semibold">Staff<select class="block border rounded-lg p-2 mt-1 min-w-[180px]" onchange="companyTeamReviewFilter(&quot;person&quot;,this.value)">'+personOptions+'</select></label>'+
 '<button class="'+solid+'" onclick="companyTeamReviewApply()" '+(S.reviewFetching?'disabled':'')+'>'+(S.reviewFetching?'Loading…':'Apply')+'</button>'+originButton+'</div>'+
 '<p class="text-xs text-gray-500 mt-2">Sales and Project · Source records remain in their original systems. Morning and evening totals reflect the selected period.</p>'+loadedText+'</div>'+
 '<div class="grid grid-cols-2 md:grid-cols-4 gap-3">'+stats.map(x=>'<div class="rounded-xl border bg-white p-4"><p class="text-xs text-gray-500">'+x[0]+'</p><b class="text-2xl">'+x[1]+'</b></div>').join('')+'</div>'+
 '<div class="border bg-white rounded-xl p-4"><h3 class="font-bold text-sm">Last 7 days · '+h(last7)+' – '+h(recentEnd)+'</h3>'+
 '<div class="grid grid-cols-3 gap-3 mt-3">'+[['Morning plans',allRecent.filter(x=>x.am).length],['Evening results',allRecent.filter(x=>x.pm).length],['Awaiting result',allRecent.filter(x=>x.am&&!x.pm).length]].map(x=>'<div><p class="text-xs text-gray-500">'+x[0]+'</p><b>'+x[1]+'</b></div>').join('')+'</div></div>'+
 '<div class="border bg-white rounded-xl p-4"><h3 class="font-bold text-sm mb-3">Staff Submission Compliance</h3>'+
 '<div class="overflow-x-auto"><table class="w-full text-xs text-left"><thead><tr class="border-b">'+['Staff','Department','AM Plans','PM Submitted','Submission Rate'].map(x=>'<th class="p-2">'+x+'</th>').join('')+'</tr></thead><tbody>'+
 (staffStats.length?staffStats.map(x=>'<tr class="border-b"><td class="p-2 font-semibold">'+h(x.name)+'</td><td class="p-2">'+h(x.department)+'</td><td class="p-2">'+x.am+'</td><td class="p-2">'+x.pm+'</td><td class="p-2">'+x.percentage+'%</td></tr>').join(''):'<tr><td colspan="5" class="p-3 text-gray-500">No submitted plans in this date range.</td></tr>')+
 '</tbody></table></div></div>'+
 '<div class="border bg-white rounded-xl overflow-hidden"><div class="p-4 border-b flex justify-between items-center"><h3 class="font-bold text-sm">Daily Reports · '+daily.length+'</h3><span class="text-xs text-gray-500">Page '+page+' of '+Math.max(1,Math.ceil(daily.length/pagerSize))+'</span></div>'+
 (shown.length?shown.map(r=>'<div class="p-4 border-b flex justify-between items-center gap-3 flex-wrap"><div><b class="text-sm">'+h(r.name)+'</b><p class="text-xs text-gray-500">'+h(r.date)+' · '+h(r.department)+' · '+r.tasks.length+' tasks</p>'+
 '<p class="text-xs">AM: '+(r.am?'Submitted':'Not submitted')+' · PM: '+(r.pm?'Submitted':'Pending')+'</p></div>'+
 '<button class="'+btn+'" onclick="'+(r.source==='sales'?'companyDailyOpenSalesReview()':'companyDailyViewProjectReport(this.dataset.reportId)')+'" data-report-id="'+h(r.reportId||'')+'">'+(r.source==='sales'?'View Sales Plan & Result':'View Project Plan & Result')+'</button></div>').join(''):'<p class="p-4 text-sm text-gray-500">No reports found in the selected dates.</p>')+
 '<div class="p-3 flex justify-between"><button class="'+btn+'" '+(page===1?'disabled':'')+' onclick="companyTeamReviewPage(-1)">Previous</button><button class="'+btn+'" '+(page*pagerSize>=daily.length?'disabled':'')+' onclick="companyTeamReviewPage(1)">Next</button></div></div>'+
 '</section>';
}
function render(){
 if(state.page!==PAGE)return;
 if(!S.ready){root().innerHTML='<div class="rounded-xl border bg-white p-6 text-sm text-red-700"><b>Daily Work is not ready.</b><p class="mt-2">'+h(S.error||'Connection unavailable')+'</p><p class="mt-2 text-slate-500">Your existing Sales, Project and Marketing records are unchanged. The Company Daily Apps Script extension must be published before this workspace can read or save tasks.</p><button onclick="companyDailyRefresh()" class="'+btn+' mt-3">Retry</button></div>';return}
 const legacy=window.LICompanyDailyLegacy;
 const body=managerMode()?(
   S.tab==='Team Daily Review'?managerTeamReview():
   S.tab==='Tasks'?((S.actor.allDepartments&&S.managerDepartment==='All'||!S.actor.allDepartments&&S.actor.department==='Sales')?(legacy?.tasksPanel()||''):'')+tasks():
   S.tab==='Support Requests'?requests():
   S.tab==='Approvals'?projectApprovals():
   reports()+((S.actor.allDepartments&&S.managerDepartment==='All'||!S.actor.allDepartments&&S.actor.department==='Sales')?(legacy?.reportPanel({department:S.actor.allDepartments?S.managerDepartment:S.actor.department,year:S.reportYear,month:S.reportMonth,quarter:S.reportQuarter,employee:S.reportEmployee})||''):'')
 ):(S.tab==='My Daily'?(legacy?.daily(S.date)||'')+projectSummary()+daily():
   S.tab==='To-Do'&&projectMode()?projectTodo():
   S.tab==='Tasks'?(legacy?.tasksPanel()||'')+tasks():
   requests());
 root().innerHTML=header()+body+'</section>';
}
function daily(){
 const report=current(),submitted=report?.amStatus==='Submitted';
 const my=mine().filter(t=>submitted||t.status!=='Cancelled');
 // New Project plans start with no tasks checked; avoid silently selecting old / duplicated To-Dos.
 if(!projectMode()&&!submitted&&!S.selected.length)S.selected=my.filter(t=>!['Completed','Cancelled'].includes(t.status)).map(x=>x.id);
 const chosen=submitted?report.taskIds:S.selected;
 const originalIds=new Set(report?.originalTaskIds||chosen);
 const approvedEdit=projectMode()&&submitted&&report.pmStatus!=='Submitted'&&(report.amEditRequests||[]).some(x=>x.status==='Approved'&&!x.usedAt);
 const pendingEdit=(report?.amEditRequests||[]).some(x=>x.status==='Pending');
 const addedProjectTasks=projectMode()&&submitted?my.filter(t=>!chosen.includes(t.id)&&!['Completed','Cancelled'].includes(t.status)):[];
 const selectedItems=projectMode()&&submitted?chosen.map(id=>taskById(id)||{id,title:'Archived task',category:'Other',department:'Project',priority:'Medium'}):[];
 const extraItems=projectMode()&&submitted?my.filter(t=>!chosen.includes(t.id)):[];
 const topShare=projectMode()&&submitted?'<div class="flex flex-wrap gap-2"><button type="button" class="'+solid+'" onclick="companyProjectDailyShare(&quot;AM&quot;)">One-Image Morning Share</button><button type="button" class="'+btn+'" onclick="companyProjectDailyShare(&quot;AM&quot;,&quot;detailed&quot;)">Detailed / PDF</button>'+(report.pmStatus==='Submitted'?'<button type="button" class="'+btn+'" onclick="companyProjectDailyShare(&quot;PM&quot;)">One-Image Evening Share</button>':'')+'</div>':'';
 const selectedCards=selectedItems.map((t,i)=>'<div class="flex gap-3 items-start rounded-lg border p-3 text-sm">'+(approvedEdit?'<input type="checkbox" class="mt-1" data-company-am value="'+h(t.id)+'" checked>':'<b class="text-amber-700">#'+(i+1)+'</b>')+'<span><b>'+h(t.title)+'</b><small class="block text-gray-500">'+h(t.category||'Other')+' · '+h(t.department||'Project')+' · '+h(t.priority||'Medium')+'</small></span></div>').join('');
 return '<div class="rounded-xl border bg-white p-4 flex flex-wrap gap-3 items-end justify-between"><label class="text-xs font-bold">Work date<input type="date" class="block rounded-lg border px-3 py-2 mt-1" value="'+h(S.date)+'" onchange="companyDailyDate(this.value)"></label><div class="flex flex-col gap-2 items-end">'+topShare+'<div class="flex flex-wrap gap-2 text-xs"><span class="bg-amber-50 rounded-lg px-3 py-2">Shared AM: <b>'+h(report?.amStatus||'Not Started')+'</b></span><span class="bg-blue-50 rounded-lg px-3 py-2">Shared PM: <b>'+h(report?.pmStatus||'Not Started')+'</b></span><span class="bg-gray-100 rounded-lg px-3 py-2">Shared Review: <b>'+h(report?.reviewStatus||'Not Reviewed')+'</b></span></div></div></div>'+
 (projectMode()?'<form id="projectQuickTask" onsubmit="companyProjectQuickTask(event)" class="border rounded-xl bg-white p-4 space-y-3"><div class="font-bold text-sm">'+(submitted?'Add Urgent / Unplanned Project Task':'Quick Add · Project Task')+'</div><div class="grid sm:grid-cols-3 gap-2"><input name="title" required maxlength="180" class="border rounded-lg px-3 py-2 text-sm sm:col-span-2" placeholder="Task / planned activity"><select name="category" class="border rounded-lg px-3 py-2 text-sm">'+(S.categories.Project||['Other']).map(cat=>'<option>'+h(cat)+'</option>').join('')+'</select></div><div class="flex items-center gap-2"><button class="'+solid+'" type="submit">+ Add to my tasks</button><small class="text-gray-500">Create a task, then select it in the Morning Plan or add it as an audited revision.</small></div></form>':'')+
 '<section class="rounded-xl border bg-white p-4 space-y-3"><div><h3 class="font-bold">'+(projectMode()?'Morning Daily Plan':'Company Shared-Work Morning Plan')+'</h3><p class="text-xs text-gray-500">'+(projectMode()?'Choose only the work planned for this date. Add a new task here or in To-Do; separate records are never deleted automatically.':'For new company support assignments only. Existing Sales or Marketing Morning Plans remain in their original department module. Do not submit the same work twice.')+' Requests awaiting approval cannot be submitted.</p></div>'+
 (projectMode()&&submitted?'<div class="rounded-lg border border-green-200 bg-green-50 p-3 text-sm"><b>Submitted Morning Plan · '+selectedItems.length+' tasks</b><p class="text-xs text-gray-600">Only these tasks appear in the Morning Plan export.</p></div><div class="grid gap-2">'+selectedCards+'</div><details id="companyAvailableTaskDetails" '+(approvedEdit?'':'hidden style="display:none"')+' class="border rounded-lg p-3"><summary class="cursor-pointer text-sm font-semibold">Select tasks for approved Morning Plan edit ('+extraItems.length+' available)</summary>':'')+
 (projectMode()?'<div class="flex flex-wrap items-center gap-2"><button type="button" class="'+btn+'" onclick="companyDailyOpenTask()">+ Add New Task</button><input type="search" id="companyDailyTaskFinder" class="border rounded-lg p-2 text-sm flex-1 min-w-[180px]" placeholder="Find an existing task" oninput="companyProjectFilterAMTasks(this.value)"></div>':'')+
 (projectMode()?(window.dailyTaskManagerButton?.('project')||''):'')+
 '<div id="companyDailyAMTaskList" class="grid gap-2">'+((submitted&&projectMode()?extraItems:my).length?(submitted&&projectMode()?extraItems:my).map(t=>'<label data-am-task-card data-search="'+h((t.title+' '+t.category+' '+(t.relatedRef||'')).toLowerCase())+'" class="flex gap-3 items-start rounded-lg border p-3 text-sm"><input type="checkbox" class="mt-1" data-company-am value="'+h(t.id)+'" '+(chosen.includes(t.id)?'checked':'')+' '+(submitted&&!approvedEdit?'disabled':'')+'><span><b>'+h(t.title)+'</b><small class="block text-gray-500">'+h(t.category)+' · '+h(t.department)+' · '+h(t.priority)+(projectMode()&&submitted&&chosen.includes(t.id)?' · '+(originalIds.has(t.id)?'Original':'Additional'):'')+'</small>'+(projectMode()?'<small class="block text-gray-400 text-[10px]">Task record '+h(String(t.id||'').slice(0,8))+'</small>':'')+'</span></label>').join(''):'<p class="text-sm text-gray-500">No approved tasks assigned. Create a task or request work support first.</p>')+'</div>'+(projectMode()&&submitted?'</details>':'')+
 (!submitted?'<button type="button" class="'+solid+'" onclick="companyDailySubmitAM(this)">Submit Morning Plan</button>':'<p class="text-xs text-green-700">Morning Plan submitted · '+chosen.length+' tasks linked</p>')+
 (projectMode()&&submitted?'<div class="flex flex-wrap gap-2 items-center text-xs"><span class="px-3 py-2 rounded-lg bg-amber-50"><b>Manager AM review:</b> '+h(!report.amReviewStatus||report.amReviewStatus==='Pending Review'?'Not reviewed (optional)':report.amReviewStatus)+'</span>'+
 (report.amManagerComment?'<span class="text-amber-800">Manager: '+h(report.amManagerComment)+'</span>':'')+
 (approvedEdit?'<button type="button" class="'+solid+'" onclick="companyProjectSaveAMEdit()">Save Approved Morning Plan Changes</button>':
 report.pmStatus==='Submitted'?'':
 '<button type="button" class="'+btn+'" onclick="companyProjectRequestAMEdit()" '+(pendingEdit?'disabled':'')+'>'+(pendingEdit?'Edit Request Pending':'Request Morning Plan Edit')+'</button>')+
 '</div>'+
 ((report.amEditRequests||[]).length?'<div class="text-xs border rounded-lg p-2"><b>Edit request history</b> · '+report.amEditRequests.map(x=>h(x.status)+' — '+h(x.reason)).join(' · ')+'</div>':''):'')+
 (projectMode()&&submitted?
   '<p class="text-xs">Original plan: '+originalIds.size+' · Additional work: '+Math.max(0,chosen.length-originalIds.size)+'</p>'+
   ((report?.planRevisions||[]).length?'<details class="border rounded-lg p-3 text-xs"><summary class="font-semibold cursor-pointer">Plan change history ('+report.planRevisions.length+')</summary>'+report.planRevisions.map(rev=>'<p class="border-t py-2">'+h(rev.at)+' · '+h(rev.reason)+' · '+(rev.taskIds||[]).map(id=>h(taskById(id)?.title||'Task')).join(', ')+'</p>').join('')+'</details>':'')+
   (S.date===today()&&report.pmStatus!=='Submitted'&&addedProjectTasks.length?
    '<details class="rounded-lg border bg-amber-50 p-3"><summary class="cursor-pointer text-sm font-semibold">Add unplanned work to submitted Morning Plan ('+addedProjectTasks.length+' available)</summary><form onsubmit="companyProjectAmendPlan(event)" class="space-y-2 mt-3"><p class="text-xs text-gray-600">Only add tasks that were actually performed. Each addition is recorded in the plan revision history.</p>'+
    addedProjectTasks.map(t=>'<label class="block text-sm"><input class="mr-2" type="checkbox" name="taskIds" value="'+h(t.id)+'">'+h(t.title)+'</label>').join('')+
    '<input name="reason" required maxlength="350" class="border rounded-lg p-2 w-full text-sm" placeholder="Why was this work added?"><button class="'+solid+'" type="submit">Add and record revision</button></form></details>':'')
 :'')+'</section>'+
 (submitted?'<section class="rounded-xl border bg-white p-4 space-y-3"><div class="flex flex-wrap gap-2 items-center justify-between"><h3 class="font-bold">'+(projectMode()?'Evening Result · Planned vs Actual':'Company Shared-Work Evening Result')+'</h3>'+(projectMode()&&report.pmStatus==='Submitted'?'<div class="flex flex-wrap gap-2"><button type="button" class="'+btn+'" onclick="companyProjectDailyShare(\'PM\')">One-Image Evening Share</button><button type="button" class="'+btn+'" onclick="companyProjectDailyShare(\'PM\',\'detailed\')">Detailed / PDF</button></div>':'')+'</div>'+
 (report.pmStatus==='Submitted'&&report.reviewStatus!=='Changes Requested'?'<p class="text-xs text-green-700">Evening Result submitted.</p>'+
 (report.results||[]).map(x=>'<div class="rounded-lg border p-3 text-sm"><b>'+h(taskById(x.id)?.title||'Task')+'</b><p>'+h(x.status)+' — '+h(x.result)+'</p><small>'+h(x.nextStep)+'</small></div>').join(''):
 '<div class="grid gap-3">'+chosen.map((id,i)=>'<div data-company-pm="'+h(id)+'" class="rounded-lg border p-3 space-y-2"><b class="text-sm">'+(i+1)+'. '+h(taskById(id)?.title||'Task')+'</b>'+
 '<select data-pm="status" class="w-full border rounded-lg px-3 py-2 text-sm">'+['Completed','Partially Completed','Pending',...(projectMode()?['Waiting on Others']:[]),'Rescheduled','Cancelled'].map(v=>'<option>'+v+'</option>').join('')+'</select>'+
 '<textarea data-pm="result" class="w-full border rounded-lg px-3 py-2 text-sm" rows="2" placeholder="What was actually completed?"></textarea>'+
 '<input data-pm="nextStep" class="w-full border rounded-lg px-3 py-2 text-sm" placeholder="Next action / blocker (optional)">'+
 (projectMode()?'<div class="grid sm:grid-cols-3 gap-2"><select data-pm="dependencyParty" class="border rounded-lg p-2 text-sm">'+['','Customer','Sales','Stock','Technician','Supplier','Contractor','Designer','Other'].map(v=>'<option value="'+h(v)+'">'+h(v||'No dependency')+'</option>').join('')+'</select><input data-pm="reason" maxlength="350" class="border rounded-lg p-2 text-sm" placeholder="Reason for waiting / delay"><label class="text-xs">Next follow-up date<input data-pm="nextDate" type="date" class="border rounded-lg p-2 text-sm w-full"></label></div>':'')+'</div>').join('')+'</div><button class="'+solid+'" onclick="companyDailySubmitPM()">Submit Evening Result</button>')+
 (report.comment?'<p class="text-sm bg-amber-50 p-3 rounded-lg"><b>Manager note: </b>'+h(report.comment)+'</p>':'')+'</section>':'')+
 '<section class="rounded-xl border bg-white p-4"><h3 class="font-bold mb-2">'+(projectMode()?'My Project To-Do':'New Company Support Tasks')+'</h3>'+my.filter(t=>!['Completed','Cancelled'].includes(t.status)).map(t=>'<div class="border-b py-2 text-sm flex flex-wrap justify-between gap-2"><span>'+h(t.title)+' <small class="text-gray-500">'+h(t.status)+'</small></span><button class="'+btn+'" onclick="companyDailyOpenTask(\''+h(t.id)+'\')">Update</button></div>').join('')+'</section>';
}

function companyProjectShareBody(report,section,mode){
 const pm=section==='PM',detailed=mode==='detailed';
 const ids=[...new Set((report.taskIds||[]).map(String))],original=new Set((report.originalTaskIds||report.taskIds||[]).map(String));
 const outcomes=new Map((report.results||[]).map(r=>[String(r.id),r]));
 const entries=ids.map((id,i)=>({id,index:i+1,task:taskById(id)||{},outcome:outcomes.get(id)||{},added:!original.has(id)}));
 const cell='border:1px solid #b8b8b8;padding:9px;vertical-align:top;overflow-wrap:anywhere;white-space:pre-wrap';
 const row=(item,i)=>{
   const t=item.task,o=item.outcome;
   const name=h(t.title||'Deleted/unavailable task');
   const subtitle=(t.relatedRef?'<div style="font-size:10px;color:#5c6570">Project: '+h(t.relatedRef)+'</div>':'')+
     (item.added?'<div style="font-size:10px;color:#986a22">Additional / unplanned task</div>':'');
   const plan='<b>#'+item.index+' '+name+'</b>'+subtitle+
     (detailed&&t.description?'<div style="font-size:11px">'+h(t.description)+'</div>':'');
   const result='<b>'+h(o.status||'Not updated')+'</b> — '+h(o.result||'No result recorded')+
     (o.nextStep?'<div style="font-size:11px;color:#475569">Next: '+h(o.nextStep)+'</div>':'')+
     (o.reason?'<div style="font-size:11px;color:#8a5a14">Reason: '+h(o.reason)+'</div>':'')+
     (o.dependencyParty?'<div style="font-size:11px;color:#475569">Waiting for: '+h(o.dependencyParty)+'</div>':'')+
     (o.nextDate?'<div style="font-size:11px;color:#475569">Follow-up: '+h(o.nextDate)+'</div>':'');
   const cat=i===0?'<th scope="rowgroup" rowspan="'+entries.length+'" style="'+cell+';width:'+(pm?'21':'29')+'%;background:#f7f8f4;text-align:left;font-size:12px">Project Tasks / To-Do</th>':'';
   return '<tr style="background:'+(i%2?'#fafaf8':'#fff')+';break-inside:avoid">'+cat+'<td style="'+cell+';font-size:12px">'+plan+'</td>'+
       (pm?'<td style="'+cell+';font-size:12px">'+result+'</td>':'')+'</tr>';
 };
 const name=S.staff.find(x=>String(x.id)===String(S.actor?.id))?.name||
   S.actor?.name||state.profile?.full_name||state.profile?.name||'Project Coordinator';
 const completed=entries.filter(e=>e.outcome.status==='Completed').length;
 const amended=(report.planRevisions||[]).length;
 const top='<header style="border:1px solid #b4cbb1;border-radius:7px;background:#e3eedf;padding:10px 12px;display:flex;justify-content:space-between;gap:10px">'+
 '<div><b style="font-size:17px">'+(pm?'Evening Result':'Morning Plan')+'</b>'+
 '<div style="font-size:12px;line-height:1.5">'+h(report.date||S.date)+' · '+h(name)+' · Project</div></div>'+
 '<div style="font-size:11px;text-align:right">'+entries.length+' planned'+(amended?' · '+amended+' plan changes':'')+
   (pm?'<div>'+completed+' completed</div>':'')+'</div></header>';
 const table='<table style="border-collapse:collapse;width:100%;table-layout:fixed;margin-top:10px">'+
 '<thead><tr style="background:#e3eedf"><th style="'+cell+';text-align:left;font-size:12px">Category</th>'+
 '<th style="'+cell+';text-align:left;font-size:12px">Morning Plan</th>'+
 (pm?'<th style="'+cell+';text-align:left;font-size:12px">Evening Result</th>':'')+'</tr></thead>'+
 '<tbody>'+(entries.length?entries.map(row).join(''):'<tr><td colspan="'+(pm?3:2)+'" style="'+cell+'">No tasks recorded</td></tr>')+'</tbody></table>';
 const submitted=pm?report.pmAt:report.amAt;
 const formDate=value=>{
   if(!value)return 'Not submitted';
   const x=new Date(value);return Number.isNaN(x.getTime())?String(value):new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Phnom_Penh',dateStyle:'medium',timeStyle:'short'}).format(x)+' (Phnom Penh)';
 };
 const review=pm?(report.reviewStatus||'Not Reviewed'):(report.amReviewStatus||'Pending Review');
 const footer='<footer style="font-size:10px;color:#56665b;margin-top:10px;border-top:1px solid #dbe2d8;padding-top:8px">Submitted: '+
  h(formDate(submitted))+' · Manager review: '+h(review)+
  (report.comment?'<div style="margin-top:5px">Manager note: '+h(report.comment)+'</div>':'')+'</footer>';
 if(detailed)return top+table+footer;
 // Compact one-image mode uses exactly the same column structure and
 // matching plan/result rows as the Sales compact share.
 return '<div data-share-compact>'+top+table+footer+'</div>';
}
window.closeCompanyProjectDailyShare=()=>document.getElementById('companyProjectShareOverlay')?.remove();
window.companyProjectDailyShare=(section,mode='compact')=>{
 if(!projectMode())return say('Project Coordinator role required',true);
 const report=current();
 if(!report||!(section==='AM'?report.amStatus==='Submitted':report.pmStatus==='Submitted'))
   return say('Submit '+(section==='AM'?'Morning Plan':'Evening Result')+' before exporting',true);
 window.closeCompanyProjectDailyShare();
 const compact=mode!=='detailed';
 const body=companyProjectShareBody(report,section,mode);
 const panel=document.createElement('div');
 panel.id='companyProjectShareOverlay';
 panel.style.cssText='position:fixed;inset:0;z-index:99999;background:#0009;overflow:auto;padding:16px';
 const actionStyle='border-radius:7px;padding:8px 11px;font-weight:700;font-size:12px;cursor:pointer;border:1px solid #b9c3b7';
 const green='background:#234033;color:white',white='background:#fff;color:#253528';
 panel.innerHTML='<div style="max-width:760px;width:100%;margin:auto">'+
 '<div data-share-tools style="display:flex;flex-wrap:wrap;justify-content:flex-end;gap:7px;margin-bottom:8px;position:sticky;top:0;z-index:2;padding:6px;background:rgba(24,34,26,.93);border-radius:9px">'+
 '<button type="button" style="'+actionStyle+';'+(compact?green:white)+'" onclick="companyProjectDailyShare(\''+section+'\',\'compact\')">One Image</button>'+
 '<button type="button" style="'+actionStyle+';'+(!compact?green:white)+'" onclick="companyProjectDailyShare(\''+section+'\',\'detailed\')">Detailed</button>'+
 '<button type="button" data-share-export style="'+actionStyle+';background:#dcefd3;color:#21432a" onclick="exportCompanyProjectDailyImage(true)">Share Image</button>'+
 '<button type="button" data-share-export style="'+actionStyle+';'+white+'" onclick="exportCompanyProjectDailyImage(false)">Save PNG</button>'+
 '<button type="button" style="'+actionStyle+';'+white+'" onclick="window.print()">Print / PDF</button>'+
 '<button type="button" style="'+actionStyle+';'+white+'" onclick="closeCompanyProjectDailyShare()">Close</button></div>'+
 '<div id="companyProjectShareCard" data-share-section="'+section+'" style="width:100%;box-sizing:border-box;background:white;color:#242424;padding:'+(compact?12:22)+'px;border-radius:11px;box-shadow:0 8px 32px #0002;font-family:Noto Sans Khmer,Arial,sans-serif;line-height:1.5">'+body+'</div></div>';
 document.body.appendChild(panel);
 panel.addEventListener('click',e=>{if(e.target===panel)window.closeCompanyProjectDailyShare()});
 if(!document.getElementById('companyProjectSharePrintStyle')){
   const style=document.createElement('style');style.id='companyProjectSharePrintStyle';
   style.textContent='@media print{body>*:not(#companyProjectShareOverlay){display:none!important}#companyProjectShareOverlay{position:static!important;background:white!important;overflow:visible!important;padding:0!important}#companyProjectShareOverlay [data-share-tools]{display:none!important}#companyProjectShareCard{box-shadow:none!important}}';
   document.head.appendChild(style);
 }
};
window.exportCompanyProjectDailyImage=async share=>{
 const card=document.getElementById('companyProjectShareCard');
 if(!card)return say('Open the Project daily share view first',true);
 if(typeof window.html2canvas!=='function')return say('Image capture unavailable; use Print / PDF',true);
 const buttons=[...document.querySelectorAll('#companyProjectShareOverlay [data-share-export]')];
 buttons.forEach(b=>{b.disabled=true});
 try{
  if(document.fonts?.ready)await document.fonts.ready;
  const canvas=await window.html2canvas(card,{scale:2,backgroundColor:'#fff',useCORS:true,logging:false,scrollX:0,scrollY:-window.scrollY,windowWidth:1050,
   onclone:d=>{const el=d.getElementById('companyProjectShareCard');if(el){el.style.width='760px';el.style.minWidth='760px';el.style.maxWidth='none';el.style.height='auto';el.style.boxSizing='border-box'}}});
  const blob=await new Promise(res=>canvas.toBlob(res,'image/png'));
  if(!blob)throw Error('Could not create PNG');
  const type=card.dataset.shareSection==='AM'?'Morning-Plan':'Evening-Result';
  const date=String(current()?.date||S.date).replace(/[^0-9-]/g,'');
  const filename='LImperial-Project-'+type+'-'+date+'.png';
  const file=new File([blob],filename,{type:'image/png'});
  if(share&&navigator.share&&(!navigator.canShare||navigator.canShare({files:[file]}))){
    try{await navigator.share({files:[file],title:type});return}catch(e){if(e.name==='AbortError')return}
  }
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
 }catch(e){say(e.message||'Cannot create image',true)}
 finally{buttons.forEach(b=>{if(b.isConnected)b.disabled=false})}
};

function projectTodo(){
 const all=mine().filter(t=>t.department==='Project');
 const active=t=>!['Completed','Cancelled'].includes(t.status);
 const date=t=>String(t.dueDate||t.rescheduledTo||'');
 const late=t=>active(t)&&date(t)&&date(t)<today();
 const priorityRank={Urgent:0,High:1,Medium:2,Low:3};
 const statuses=['Open','All','Not Started','In Progress','Waiting on Others','Rescheduled','Blocked','Completed','Cancelled'];
 const priorities=['All','Urgent','High','Medium','Low'];
 const sortLabels=['Due date','Priority','Recently updated','Title'];
 const linked=new Set(S.daily.filter(r=>String(r.userId)===String(S.actor?.id)).flatMap(r=>r.taskIds||[]).map(String));
 const search=S.todoSearch.trim().toLowerCase();
 const list=all.filter(t=>
  (!search||[t.title,t.description,t.category,t.relatedRef,t.dependencyParty,t.dependencyDetails].join(' ').toLowerCase().includes(search))&&
  (S.todoPriority==='All'||t.priority===S.todoPriority)&&
  (S.todoStatus==='All'||(S.todoStatus==='Open'?active(t):t.status===S.todoStatus))
 ).sort((a,b)=>{
  if(S.todoSort==='Priority')return (priorityRank[a.priority]??5)-(priorityRank[b.priority]??5)||date(a).localeCompare(date(b));
  if(S.todoSort==='Recently updated')return String(b.updatedAt||'').localeCompare(String(a.updatedAt||''));
  if(S.todoSort==='Title')return String(a.title||'').localeCompare(String(b.title||''));
  return (!date(a)?'9999':date(a)).localeCompare(!date(b)?'9999':date(b))||
    (priorityRank[a.priority]??5)-(priorityRank[b.priority]??5);
 });
 const picker=(field,vals)=>'<select aria-label="'+h(field)+'" class="border rounded-lg px-2 py-2 text-xs bg-white" onchange="companyProjectTodoFilter(\''+h(field)+'\',this.value)">'+
   vals.map(v=>'<option value="'+h(v)+'" '+(S[field]===v?'selected':'')+'>'+h(v)+'</option>').join('')+'</select>';
 const metric=(label,value)=>'<div class="border rounded-xl bg-white p-3"><div class="text-xs text-gray-500">'+label+'</div><b class="text-xl">'+value+'</b></div>';
 return '<section class="space-y-4">'+
  '<div class="flex flex-wrap justify-between items-center gap-2"><div><h3 class="font-bold text-lg">My Project To-Do</h3><p class="text-xs text-gray-500">Personal tasks · Linked to Morning Plan & Evening Result · Changes recorded in Company Daily Audit</p></div>'+
  '<button type="button" onclick="companyDailyOpenTask()" class="'+solid+'">+ New To-Do</button></div>'+
  '<div class="grid grid-cols-2 sm:grid-cols-4 gap-2">'+
    metric('Open',all.filter(active).length)+metric('Overdue',all.filter(late).length)+
    metric('Waiting on Others',all.filter(t=>t.status==='Waiting on Others').length)+
    metric('Completed',all.filter(t=>t.status==='Completed').length)+'</div>'+
  '<div class="border bg-white rounded-xl p-3 flex flex-wrap items-center gap-2">'+
    '<input id="projectTodoSearch" aria-label="Search project tasks" value="'+h(S.todoSearch)+'" placeholder="Search tasks, projects, people..." class="border rounded-lg px-3 py-2 text-sm flex-1 min-w-[180px]" data-live-search="companyProjectTodoSearch" oninput="applyLiveSearch(event,companyProjectTodoSearch)">'+
    picker('todoStatus',statuses)+picker('todoPriority',priorities)+picker('todoSort',sortLabels)+'</div>'+
  '<div class="space-y-2">'+(list.length?list.map(t=>{
    const due=date(t), overdue=late(t),progress=Math.max(0,Math.min(100,Number(t.progress)||0));
    const isLinked=linked.has(String(t.id));
    return '<div class="border rounded-xl bg-white p-3 sm:p-4 flex flex-wrap items-start justify-between gap-3">'+
      '<div class="min-w-0 flex-1 space-y-2"><div class="flex items-center gap-2 flex-wrap">'+
      '<b class="text-sm">'+h(t.title)+'</b>'+
      (overdue?'<span class="text-[10px] font-bold text-red-700 bg-red-50 px-2 py-1 rounded">OVERDUE</span>':'')+
      (isLinked?'<span class="text-[10px] text-blue-700 bg-blue-50 px-2 py-1 rounded">Daily Plan linked</span>':'')+'</div>'+
      '<div class="text-xs text-gray-500">'+h(t.category||'Other')+' · '+h(t.priority||'Medium')+' priority · '+h(t.status||'Not Started')+
      (due?' · Due '+h(due):' · No deadline')+'</div>'+
      (t.relatedRef?'<p class="text-xs text-gray-600">Project / order: '+h(t.relatedRef)+'</p>':'')+
      (t.dependencyParty||t.dependencyDetails?'<p class="text-xs text-amber-800">Depends on: '+h(t.dependencyParty||'Other')+(t.dependencyDetails?' — '+h(t.dependencyDetails):'')+'</p>':'')+
      (t.rescheduleReason?'<p class="text-xs text-gray-600">Reason: '+h(t.rescheduleReason)+'</p>':'')+
      '<div class="h-1.5 bg-gray-100 rounded-full overflow-hidden max-w-sm"><div class="h-full bg-amber-600 rounded-full" style="width:'+progress+'%"></div></div>'+
      '<p class="text-[10px] text-gray-400">'+progress+'% complete'+(t.updatedAt?' · Updated '+h(t.updatedAt.slice(0,16).replace('T',' ')):'')+'</p></div>'+
      '<div class="flex flex-wrap gap-2"><button class="'+solid+'" type="button" onclick="companyProjectOpenQuickUpdate(\''+h(t.id)+'\')">Quick Update</button><button class="'+btn+'" type="button" onclick="companyProjectOpenHistory(\''+h(t.id)+'\')">History</button><button class="'+btn+'" type="button" onclick="companyDailyOpenTask(\''+h(t.id)+'\')">Details</button></div>'+
      '</div>';
  }).join(''):'<div class="rounded-xl border bg-white p-6 text-sm text-gray-500">No Project To-Do tasks match these filters. Use + New To-Do to add a task.</div>')+'</div></section>';
}
function tasks(){
 const list=S.tasks.filter(t=>!t.archivedAt&&!t.deletedAt&&allowedDepartment(t.department)&&!['Completed','Cancelled'].includes(t.status)&&(S.actor.allDepartments||t.requestedBy===S.actor.id||t.assigneeId===S.actor.id||t.department===S.actor.department)&&[t.title,t.department,t.category,t.relatedRef].join(' ').toLowerCase().includes(S.search.toLowerCase()));
 return (projectMode()?(window.dailyTaskManagerButton?.('project')||''):'')+'<section class="rounded-xl border bg-white p-4 space-y-3"><div class="flex justify-between items-center"><h3 class="font-bold">New Company Shared-Work Tasks</h3><span class="text-xs text-slate-500">'+list.length+' visible</span></div><input id="companySearch" class="w-full border rounded-lg px-3 py-2 text-sm" placeholder="Search tasks" value="'+h(S.search)+'" data-live-search="companyDailySearch" oninput="applyLiveSearch(event,companyDailySearch)">'+
 (list.length?list.map(t=>'<div class="border rounded-lg p-3 flex flex-wrap justify-between items-center gap-3"><div><b class="text-sm">'+h(t.title)+'</b><p class="text-xs text-gray-500">'+h(t.department)+' · '+h(t.category)+' · '+h(t.assignee)+' · Due '+h(t.dueDate||'Not set')+'</p><p class="text-xs">'+h(t.requestStatus)+' · '+h(t.status)+' · '+h(t.progress)+'%</p>'+(t.relatedRef?'<p class="text-xs">Related: '+h(t.relatedRef)+'</p>':'')+'</div><div class="flex gap-2 flex-wrap"><button class="'+btn+'" onclick="companyDailyOpenTask(\''+h(t.id)+'\')">Details / Update</button>'+(canAdminDelete()?'<button class="border border-red-200 text-red-700 rounded-lg px-3 py-2 text-xs font-semibold" onclick="companyDailyDeleteTask(\''+h(t.id)+'\')">Delete</button>':'')+'</div></div>').join(''):'<p class="text-sm text-gray-500">No tasks match this search.</p>')+'</section>';
}
function requests(){
 const list=S.tasks.filter(t=>!t.archivedAt&&!t.deletedAt&&t.requestStatus==='Pending Approval'&&allowedDepartment(t.department)&&(S.actor?.allDepartments||S.actor?.canReview&&t.department===S.actor.department||t.requestedBy===S.actor.id));
 return '<section class="rounded-xl border bg-white p-4 space-y-3"><div class="flex flex-wrap justify-between items-center gap-2"><h3 class="font-bold">Cross-department Support Requests</h3>'+(projectMode()?'<button type="button" class="'+solid+'" onclick="companyDailyOpenSupportRequest()">+ New Support Request</button>':'')+'</div><p class="text-xs text-slate-500">A support request must be approved by the receiving department manager (or Admin) before appearing in the assignee’s daily plan.</p>'+
 (list.length?list.map(t=>'<div class="border rounded-xl p-3 space-y-2"><b>'+h(t.title)+'</b><div class="text-xs text-gray-500">From '+h(t.requester)+' → '+h(t.department)+' / '+h(t.assignee)+' · '+h(t.priority)+'</div><p class="text-sm">'+h(t.description)+'</p>'+
 (S.actor?.allDepartments||S.actor?.canReview&&t.department===S.actor.department?'<div class="flex gap-2"><button class="'+solid+'" onclick="companyDailyDecide(\''+h(t.id)+'\',\'Approve\')">Approve Assignment</button><button class="'+btn+'" onclick="companyDailyDecide(\''+h(t.id)+'\',\'Reject\')">Reject</button></div>':'<small class="text-amber-700">Awaiting receiving department approval</small>')+'</div>').join(''):'<p class="text-sm text-gray-500">No pending support requests.</p>')+'</section>';
}
function canReviewProjectReport(r){
 return !!r&&(S.actor?.canReview||S.actor?.allDepartments)&&r.department==='Project'&&allowedDepartment('Project')&&(S.actor.allDepartments||S.actor.department==='Project');
}
function projectEditActions(r){
 return (r.amEditRequests||[]).filter(x=>x.status==='Pending').map(x=>
  '<div class="mt-2 rounded-lg bg-amber-50 p-3 text-xs"><b>Morning Plan edit request</b> · '+h(x.reason)+
  '<div class="flex gap-2 mt-2"><button class="'+solid+'" onclick="companyProjectDecideAMEdit(\''+h(r.id)+'\',\''+h(x.id)+'\',\'Approved\')">Approve Edit</button><button class="'+btn+'" onclick="companyProjectDecideAMEdit(\''+h(r.id)+'\',\''+h(x.id)+'\',\'Rejected\')">Reject</button></div></div>').join('');
}
function projectApprovals(){
 if(!(S.actor?.canReview||S.actor?.allDepartments))return '<p>Manager/Admin approval access required.</p>';
 const pending=S.daily.filter(r=>canReviewProjectReport(r)&&String(r.userId)!==String(S.actor.id)&&
  (r.amEditRequests||[]).some(x=>x.status==='Pending')).sort((a,b)=>b.date.localeCompare(a.date));
 return '<section class="rounded-xl border bg-white p-4 space-y-3"><h3 class="font-bold">Project Daily Edit Requests</h3>'+
 '<p class="text-xs text-gray-500">Routine submissions stay in Team Daily Review. Only requested edits appear here.</p>'+
 (pending.length?pending.map(r=>'<div class="rounded-lg border p-3"><b class="text-sm">'+h(r.date)+' · '+h(S.staff.find(x=>String(x.id)===String(r.userId))?.name||'Project staff')+'</b>'+
  '<button class="'+btn+' ml-2" onclick="companyDailyViewProjectReport(this.dataset.reportId)" data-report-id="'+h(r.id)+'">View Plan &amp; Result</button>'+projectEditActions(r)+'</div>').join(''):
 '<p class="text-sm text-gray-500">No pending Project Daily edit requests.</p>')+'</section>';
}
window.companyDailyViewProjectReport=id=>{
 const r=S.daily.find(x=>String(x.id)===String(id));
 if(!canReviewProjectReport(r))return say('This Project report is unavailable for your department.',true);
 const self=String(r.userId)===String(S.actor.id);
 const results=new Map((r.results||[]).map(x=>[String(x.id),x]));
 const tasks=[...new Set([...(r.taskIds||[]),...(r.results||[]).map(x=>x.id)].map(String))];
 const details=tasks.map(id=>{
  const result=results.get(id);
  return '<div class="rounded-lg border p-3 text-xs"><b>'+h(taskById(id)?.title||'Archived task')+'</b>'+
   (result?'<div class="mt-1">'+h(result.status)+' · '+h(result.result)+'</div><div>'+h(result.nextStep||'')+'</div>':'')+'</div>';
 }).join('');
 const actionButton=(fn,status,label)=>'<button class="'+btn+'" onclick="'+fn+'(this.dataset.reportId,\''+status+'\')" data-report-id="'+h(r.id)+'">'+label+'</button>';
 const controls=self?'': '<div class="flex flex-wrap gap-2">'+
   (r.amStatus==='Submitted'&&r.amReviewStatus!=='Reviewed'?actionButton('companyProjectReviewAM','Reviewed','Mark Morning Plan Reviewed')+actionButton('companyProjectReviewAM','Changes Requested','Request Morning Changes'):'')+
   (r.pmStatus==='Submitted'&&r.reviewStatus!=='Reviewed'?actionButton('companyProjectReviewPM','Reviewed','Mark Evening Result Reviewed')+actionButton('companyProjectReviewPM','Changes Requested','Request Evening Changes'):'')+
   (projectPastDeadline(r)&&!r.latePmAllowed?
     '<button class="'+btn+'" onclick="companyDailyAllowLate(this.dataset.reportId)" data-report-id="'+h(r.id)+'">Allow Late Evening Result</button>':'')+'</div>';
 openModal('Project Plan & Result · '+h(r.date),'<div class="space-y-3"><p class="text-xs">Morning: '+h(r.amStatus)+' · Evening: '+h(r.pmStatus)+'</p>'+
  (projectDeadline(r)?'<p class="text-xs">Evening Result deadline: '+h(projectDeadline(r).slice(0,10))+' at 10:00 AM (Phnom Penh)</p>':r.pmDeadlineMode?'<p class="text-xs">Working day not confirmed.</p>':'')+
  (r.amManagerComment?'<p class="text-xs">Morning feedback: '+h(r.amManagerComment)+'</p>':'')+
  (r.comment?'<p class="text-xs">Evening feedback: '+h(r.comment)+'</p>':'')+details+
   (self?'':projectEditActions(r))+controls+'</div>');
};

function reports(){
 if(!S.actor?.canReview)return '<p>Department reports require manager access.</p>';
 const filters=['All','Sales','Project','Stock','Product Assistant'];
 const visible=S.daily.filter(r=>{
  if(!allowedDepartment(r.department))return false;
  if(S.reportDepartment!=='All'&&r.department!==S.reportDepartment)return false;
  if(S.reportEmployee!=='All'&&r.userId!==S.reportEmployee)return false;
  if(S.reportYear!=='All'&&!r.date.startsWith(S.reportYear))return false;
  if(S.reportMonth!=='All'&&r.date.slice(5,7)!==S.reportMonth)return false;
  if(S.reportQuarter!=='All'&&Math.ceil(Number(r.date.slice(5,7))/3)!==Number(S.reportQuarter))return false;
  return true;
 });
 return '<section class="rounded-xl border bg-white p-4 space-y-3"><h3 class="font-bold">Company Shared-Work Reports</h3><div class="flex gap-2 flex-wrap">'+
 '<select class="'+btn+'" onchange="companyDailyFilter(\'department\',this.value)">'+filters.filter(d=>S.actor.allDepartments&&(S.managerDepartment==='All'||d===S.managerDepartment)||!S.actor.allDepartments&&(d===S.actor.department)).map(d=>'<option '+(d===S.reportDepartment?'selected':'')+'>'+d+'</option>').join('')+'</select>'+
 '<select class="'+btn+'" onchange="companyDailyFilter(\'employee\',this.value)"><option value="All">All employees</option>'+S.staff.filter(x=>allowedDepartment(x.department)).map(x=>'<option value="'+h(x.id)+'" '+(x.id===S.reportEmployee?'selected':'')+'>'+h(x.name)+'</option>').join('')+'</select>'+
 '<input class="'+btn+'" style="width:110px" type="number" min="2020" max="2100" value="'+h(S.reportYear)+'" onchange="companyDailyFilter(\'year\',this.value)" aria-label="Year">'+
 '<select class="'+btn+'" onchange="companyDailyFilter(\'quarter\',this.value)">'+['All','1','2','3','4'].map(x=>'<option '+(x===S.reportQuarter?'selected':'')+' value="'+x+'">'+(x==='All'?'All quarters':'Q'+x)+'</option>').join('')+'</select>'+
 '<select class="'+btn+'" onchange="companyDailyFilter(\'month\',this.value)">'+['All',...Array.from({length:12},(_,i)=>String(i+1).padStart(2,'0'))].map(x=>'<option '+(x===S.reportMonth?'selected':'')+'>'+x+'</option>').join('')+'</select></div>'+
 '<div class="text-xs text-slate-500">'+visible.length+' reports · '+visible.filter(x=>x.pmStatus==='Submitted').length+' evening results submitted</div>'+
 visible.sort((a,b)=>b.date.localeCompare(a.date)).slice(0,250).map(r=>'<div class="border rounded-lg p-3 flex flex-wrap justify-between gap-3"><div><b>'+h(r.date)+' · '+h(S.staff.find(s=>s.id===r.userId)?.name||'Employee')+'</b><p class="text-xs text-gray-500">'+h(r.department)+' · AM '+h(r.amStatus)+' · PM '+h(r.pmStatus)+' · '+h(r.reviewStatus)+'</p><div class="text-xs">'+(r.results||[]).map(x=>h(taskById(x.id)?.title||'Task')+': '+h(x.status)).join(' · ')+'</div></div>'+
 (r.pmStatus==='Submitted'&&r.reviewStatus!=='Reviewed'?'<button class="'+btn+'" onclick="companyDailyReview(\''+h(r.id)+'\')">Review</button>':r.department==='Project'&&projectPastDeadline(r)&&!r.latePmAllowed?'<button class="'+btn+'" onclick="companyDailyAllowLate(\''+h(r.id)+'\')">Allow Late Result</button>':'')+'</div>').join('')+'</section>';
}
function selectOptions(values,chosen){return values.map(x=>'<option value="'+h(x)+'" '+(chosen===x?'selected':'')+'>'+h(x)+'</option>').join('')}

function projectPersonalTaskForm(id){
 const t=taskById(id)||{},cats=S.categories.Project||['Other'];
 const opts=(name,arr,value)=>'<select name="'+name+'" class="block w-full border rounded-lg p-2 mt-1">'+selectOptions(arr,value)+'</select>';
 const detail=!!(t.description||t.relatedRef||t.dependencyParty||t.dependencyDetails||t.rescheduledTo||t.rescheduleReason||t.result);
 return '<form id="companyDailyTaskForm" onsubmit="companyDailySave(event)" class="space-y-3">'+
 '<input type="hidden" name="id" value="'+h(t.id||'')+'"><input type="hidden" name="assigneeId" value="'+h(S.actor?.id||'')+'">'+
 '<div class="rounded-lg border bg-stone-50 p-3 text-xs">My personal Project To-Do · Assigned to <b>'+h(S.actor?.name||'me')+'</b>. For work assigned to others use <b>Support Requests</b>.</div>'+
 '<label class="block text-xs font-bold">Task / Deliverable<input required name="title" maxlength="180" class="block w-full border rounded-lg p-2 mt-1" placeholder="What needs to be done?" value="'+h(t.title||'')+'"></label>'+
 '<div class="grid sm:grid-cols-2 gap-3">'+
 '<label class="text-xs font-bold">Category'+opts('category',cats,t.category||cats[0])+'</label>'+
 '<label class="text-xs font-bold">Priority'+opts('priority',['Low','Medium','High','Urgent'],t.priority||'Medium')+'</label>'+
 '<label class="text-xs font-bold">Deadline<input name="dueDate" type="date" class="block w-full border rounded-lg p-2 mt-1" value="'+h(t.dueDate||'')+'"></label>'+
 '<label class="text-xs font-bold">Status'+opts('status',['Not Started','In Progress','Completed','Blocked','Waiting on Others','Rescheduled','Cancelled'],t.status||'Not Started')+'</label>'+
 '<label class="text-xs font-bold">Progress (%)<input name="progress" type="number" min="0" max="100" class="block w-full border rounded-lg p-2 mt-1" value="'+h(t.progress||0)+'"></label></div>'+
 '<details class="rounded-xl border p-3" '+(detail?'open':'')+'><summary class="text-sm font-semibold cursor-pointer">Additional details (optional) · Project, dependencies and follow-up</summary><div class="space-y-3 pt-3">'+
 '<label class="block text-xs font-bold">Description / Brief<textarea name="description" maxlength="1200" rows="2" class="block w-full border rounded-lg p-2 mt-1">'+h(t.description||'')+'</textarea></label>'+
 '<label class="block text-xs font-bold">Related customer / project / order<input name="relatedRef" maxlength="200" class="block w-full border rounded-lg p-2 mt-1" value="'+h(t.relatedRef||'')+'"></label>'+
 '<div class="grid sm:grid-cols-2 gap-3"><label class="text-xs font-bold">Depends on'+opts('dependencyParty',['','Customer','Sales','Stock','Technician','Supplier','Contractor','Designer','Other'],t.dependencyParty||'')+'</label>'+
 '<label class="text-xs font-bold">Next follow-up / rescheduled date<input name="rescheduledTo" type="date" class="block w-full border rounded-lg p-2 mt-1" value="'+h(t.rescheduledTo||'')+'"></label>'+
 '<label class="text-xs font-bold">Dependency details<input name="dependencyDetails" maxlength="350" class="block w-full border rounded-lg p-2 mt-1" value="'+h(t.dependencyDetails||'')+'"></label>'+
 '<label class="text-xs font-bold">Reason for delay / reschedule<input name="rescheduleReason" maxlength="350" class="block w-full border rounded-lg p-2 mt-1" value="'+h(t.rescheduleReason||'')+'"></label></div>'+
 '<label class="block text-xs font-bold">Work result / update<textarea name="result" maxlength="1200" rows="2" class="block w-full border rounded-lg p-2 mt-1">'+h(t.result||'')+'</textarea></label></div></details>'+
 '<div class="flex gap-2 justify-end"><button type="button" class="'+btn+'" onclick="closeModal()">Cancel</button><button class="'+solid+'" type="submit">'+(t.id?'Save Changes':'Save To-Do')+'</button></div></form>';
}
function taskForm(id,supportRequest=false){
 const t=taskById(id)||{},isEdit=!!t.id;
 const editable=!isEdit||S.actor.allDepartments||S.actor.canReview&&t.department===S.actor.department||t.department==='Project'&&String(t.assigneeId)===String(S.actor.id)&&t.requestStatus==='Approved';
 const others=supportRequest?S.staff.filter(x=>x.department!=='Project'&&S.categories[x.department]):[];
 const assigneeId=t.assigneeId||(supportRequest?others[0]?.id:S.actor.id),department=S.staff.find(x=>String(x.id)===String(assigneeId))?.department||S.actor.department;
 const cats=S.categories[department]||['Other'];
 return '<form id="companyDailyTaskForm" onsubmit="companyDailySave(event)" class="space-y-3">'+
 '<input type="hidden" name="id" value="'+h(t.id||'')+'"><label class="block text-xs font-bold">Task / Deliverable<input name="title" required maxlength="180" class="block w-full border rounded-lg p-2 mt-1" value="'+h(t.title||'')+'" '+(!editable?'readonly':'')+'></label>'+
 '<label class="block text-xs font-bold">Description / Brief<textarea name="description" maxlength="1200" rows="3" class="block w-full border rounded-lg p-2 mt-1" '+(!editable?'readonly':'')+'>'+h(t.description||'')+'</textarea></label>'+
 '<div class="grid grid-cols-2 gap-3"><label class="text-xs font-bold">Assignee<select id="companyAssignee" name="assigneeId" class="block w-full border rounded-lg p-2 mt-1" onchange="companyDailyAssigneeChange(this.value)" '+(isEdit?'disabled':'')+'>'+(supportRequest?others:S.staff.filter(s=>S.categories[s.department])).map(s=>'<option value="'+h(s.id)+'" '+(String(s.id)===String(assigneeId)?'selected':'')+'>'+h(s.name)+' · '+h(s.department)+'</option>').join('')+'</select></label>'+
 '<label class="text-xs font-bold">Category<select id="companyCategory" name="category" class="block w-full border rounded-lg p-2 mt-1" '+(!editable?'disabled':'')+'>'+selectOptions(cats,t.category||cats[0])+'</select></label>'+
 '<label class="text-xs font-bold">Priority<select name="priority" class="block w-full border rounded-lg p-2 mt-1" '+(!editable?'disabled':'')+'>'+selectOptions(['Low','Medium','High','Urgent'],t.priority||'Medium')+'</select></label>'+
 '<label class="text-xs font-bold">Deadline<input name="dueDate" type="date" class="block w-full border rounded-lg p-2 mt-1" value="'+h(t.dueDate||'')+'" '+(!editable?'readonly':'')+'></label>'+
 '<label class="text-xs font-bold">Status<select name="status" class="block w-full border rounded-lg p-2 mt-1">'+selectOptions(['Not Started','In Progress','Completed','Blocked','Cancelled',...(department==='Project'?['Waiting on Others','Rescheduled']:[])],t.status||'Not Started')+'</select></label>'+
 '<label class="text-xs font-bold">Progress (%)<input name="progress" type="number" min="0" max="100" class="block w-full border rounded-lg p-2 mt-1" value="'+h(t.progress||0)+'"></label></div>'+
 '<label class="block text-xs font-bold">Related customer / project / order<input name="relatedRef" maxlength="200" class="block w-full border rounded-lg p-2 mt-1" value="'+h(t.relatedRef||'')+'" '+(!editable?'readonly':'')+'></label>'+
 (department==='Project'?'<div class="grid sm:grid-cols-2 gap-3 border border-amber-200 bg-amber-50 rounded-lg p-3"><label class="text-xs font-bold">Depends on<select name="dependencyParty" class="block w-full border rounded-lg p-2 mt-1">'+selectOptions(['','Customer','Sales','Stock','Technician','Supplier','Contractor','Designer','Other'],t.dependencyParty||'')+'</select></label><label class="text-xs font-bold">Next follow-up / rescheduled date<input type="date" name="rescheduledTo" class="block w-full border rounded-lg p-2 mt-1" value="'+h(t.rescheduledTo||'')+'"></label><label class="text-xs font-bold">Dependency details<input name="dependencyDetails" maxlength="350" class="block border rounded-lg p-2 mt-1 w-full" value="'+h(t.dependencyDetails||'')+'"></label><label class="text-xs font-bold">Reason for delay / reschedule<input name="rescheduleReason" maxlength="350" class="block border rounded-lg p-2 mt-1 w-full" value="'+h(t.rescheduleReason||'')+'"></label></div>':'')+
 '<label class="block text-xs font-bold">Work result / update<textarea name="result" maxlength="1200" class="block w-full border rounded-lg p-2 mt-1">'+h(t.result||'')+'</textarea></label>'+
 (isEdit?'<p class="text-xs text-gray-500">Department: '+h(t.department)+' · Request: '+h(t.requestStatus)+'</p>':'<p class="text-xs text-amber-800">Cross-department tasks require the receiving manager’s approval before assignment.</p>')+
 '<div class="flex gap-2 justify-end"><button type="button" class="'+btn+'" onclick="closeModal()">Cancel</button><button class="'+solid+'" type="submit">Save Task</button></div></form>';
}
window.companyDailyOpenTask=id=>{
 const task=id?taskById(id):null;
 const personal=projectMode()&&S.actor?.department==='Project'&&(!task||task.department==='Project'&&String(task.assigneeId)===String(S.actor.id));
 openModal(personal?(id?'Update Project To-Do':'New Project To-Do'):(id?'Update Daily Work Task':'New Daily Work Task / Support Request'),
 personal?projectPersonalTaskForm(id):taskForm(id));
};
window.companyDailyOpenSupportRequest=()=>{
 if(!projectMode())return window.companyDailyOpenTask();
 if(!S.staff.some(x=>x.department!=='Project'&&S.categories[x.department]))return say('No other department staff available for support requests',true);
 openModal('Request Support from Another Department',taskForm(null,true));
};
window.companyDailyAssigneeChange=id=>{const dep=S.staff.find(x=>String(x.id)===String(id))?.department||'Sales',box=document.getElementById('companyCategory');if(box)box.innerHTML=selectOptions(S.categories[dep]||['Other'],'')};
function confirmProjectDuplicateTask(){return true} // Authoritative warning comes from company_save_task.
function projectQuickUpdateForm(t){
 const statuses=['Not Started','In Progress','Waiting on Others','Rescheduled','Blocked','Completed','Cancelled'];
 const party=['','Customer','Sales','Stock','Technician','Supplier','Contractor','Designer','Other'];
 const opts=(key,values,selected)=>'<select name="'+key+'" class="w-full border rounded-lg p-2 text-sm">'+selectOptions(values,selected)+'</select>';
 return '<form id="companyProjectQuickUpdateForm" onsubmit="companyProjectQuickUpdate(event)" class="space-y-3">'+
 '<input type="hidden" name="id" value="'+h(t.id)+'">'+
 '<p class="text-xs text-gray-500">Update status and progress without changing the task assignment, title or linked Morning Plan.</p>'+
 '<div class="rounded-lg bg-stone-50 border p-3 text-sm font-semibold">'+h(t.title)+'</div>'+
 '<div class="grid sm:grid-cols-2 gap-3">'+
 '<label class="block text-xs font-bold space-y-1">Status'+opts('status',statuses,t.status||'Not Started')+'</label>'+
 '<label class="block text-xs font-bold space-y-1">Progress (%)<input name="progress" min="0" max="100" type="number" class="w-full border rounded-lg p-2 text-sm" value="'+Math.max(0,Math.min(100,Number(t.progress)||0))+'"></label>'+
 '</div>'+
 '<label class="block text-xs font-bold space-y-1">Latest work update / result<textarea name="result" rows="3" maxlength="1200" class="w-full border rounded-lg p-2 text-sm" placeholder="What has changed or been completed?">'+h(t.result||'')+'</textarea></label>'+
 '<details class="border rounded-lg p-3" '+(['Waiting on Others','Rescheduled'].includes(t.status)?'open':'')+'><summary class="text-sm cursor-pointer font-semibold">Dependencies & follow-up (optional)</summary>'+
 '<div class="grid sm:grid-cols-2 gap-3 pt-3">'+
 '<label class="block text-xs font-semibold space-y-1">Waiting for'+opts('dependencyParty',party,t.dependencyParty||'')+'</label>'+
 '<label class="block text-xs font-semibold space-y-1">Next follow-up date<input class="w-full border rounded-lg p-2 text-sm" name="rescheduledTo" type="date" value="'+h(t.rescheduledTo||'')+'"></label>'+
 '<label class="block text-xs font-semibold space-y-1">Dependency details<input name="dependencyDetails" class="w-full border rounded-lg p-2 text-sm" maxlength="350" value="'+h(t.dependencyDetails||'')+'"></label>'+
 '<label class="block text-xs font-semibold space-y-1">Reason for delay<input name="rescheduleReason" class="w-full border rounded-lg p-2 text-sm" maxlength="350" value="'+h(t.rescheduleReason||'')+'"></label></div></details>'+
 '<p class="text-xs text-gray-500">Every saved update is recorded in the task history with the editor and timestamp.</p>'+
 '<div class="flex justify-end gap-2"><button type="button" class="'+btn+'" onclick="closeModal()">Cancel</button><button type="submit" class="'+solid+'">Save Quick Update</button></div></form>';
}
window.companyProjectOpenQuickUpdate=id=>{
 const t=taskById(id);
 if(!projectMode()||!t||t.department!=='Project'||String(t.assigneeId)!==String(S.actor?.id))return say('Project task not available',true);
 openModal('Quick Update · Project To-Do',projectQuickUpdateForm(t));
};
window.companyProjectQuickUpdate=async ev=>{
 ev.preventDefault();
 const form=ev.target, data=Object.fromEntries(new FormData(form).entries()),t=taskById(data.id);
 if(!projectMode()||!t||t.department!=='Project'||String(t.assigneeId)!==String(S.actor?.id))return say('Project task not available',true);
 const status=String(data.status||t.status),progress=Number(data.progress);
 if(!Number.isFinite(progress)||progress<0||progress>100)return say('Progress must be between 0 and 100',true);
 const next=String(data.rescheduledTo||'');
 if(status==='Rescheduled'&&!next)return say('A new follow-up date is required when rescheduling',true);
 if(['Waiting on Others','Rescheduled'].includes(status)&&!String(data.dependencyDetails||data.rescheduleReason||'').trim())return say('Add a dependency or reason for the delay',true);
 const payload={id:t.id,title:t.title,description:t.description||'',assigneeId:t.assigneeId,
  category:t.category||'Other',priority:t.priority||'Medium',dueDate:t.dueDate||'',
  relatedRef:t.relatedRef||'',status,progress,
  result:data.result||'',dependencyParty:data.dependencyParty||'',
  dependencyDetails:data.dependencyDetails||'',rescheduleReason:data.rescheduleReason||'',
  rescheduledTo:next};
 const save=form.querySelector('button[type="submit"]');
 if(save)save.disabled=true;
 try{await api('company_save_task',payload);closeModal();say('To-Do updated and recorded in history');await load()}
 catch(e){say(e.message,true);if(save?.isConnected)save.disabled=false}
};
window.companyProjectOpenHistory=async id=>{
 const t=taskById(id);
 if(!projectMode()||!t||t.department!=='Project'||String(t.assigneeId)!==String(S.actor?.id))return say('Project task not available',true);
 openModal('Task History · '+t.title,'<p class="text-sm text-gray-500 p-3">Loading saved task changes…</p>');
 try{
  const result=await api('company_project_task_history',{id});
  const history=Array.isArray(result.history)?result.history:[];
  const labels={title:'Task title',status:'Status',progress:'Progress',priority:'Priority',dueDate:'Deadline',result:'Work result',relatedRef:'Project / order',dependencyParty:'Waiting for',dependencyDetails:'Dependency',rescheduleReason:'Delay reason',rescheduledTo:'Next follow-up'};
  const staffById=new Map((S.staff||[]).map(x=>[String(x.id),x.name]));
  const card=entry=>{
   const when=String(entry.at||'').replace('T',' ').slice(0,19);
   const changes=Object.entries(entry.changes||{}).map(([key,c])=>
    '<div class="py-1 text-xs"><b>'+h(labels[key]||key)+'</b><div class="text-gray-500">'+h(c?.from??'—')+' → <span class="text-gray-900">'+h(c?.to??'—')+'</span></div></div>').join('');
   return '<div class="rounded-lg border p-3 space-y-2"><div class="flex flex-wrap gap-2 justify-between"><b class="text-sm">'+h(entry.action==='CREATE_TASK'?'Task created':entry.action==='UPDATE_TASK'?'Task updated':entry.action||'Task change')+'</b><span class="text-xs text-gray-500">'+h(when)+'</span></div>'+
    '<p class="text-xs text-gray-600">Updated by: '+h(staffById.get(String(entry.actorId))||entry.actorId||'Staff')+'</p>'+
    (changes||'<p class="text-xs text-gray-400">No tracked field differences recorded.</p>')+'</div>';
  };
  openModal('Task History · '+t.title,'<div class="space-y-3"><p class="text-xs text-gray-500">'+result.total+' recorded event(s)'+(result.limited?' · Showing latest 60':'')+' · Newest first</p>'+
   (history.length?history.map(card).join(''):'<p class="p-4 text-sm text-gray-500">No saved task changes found.</p>')+
   '<div class="flex justify-end"><button type="button" class="'+btn+'" onclick="closeModal()">Close</button></div></div>');
 }catch(e){openModal('Task History · '+t.title,'<p class="text-sm text-red-700 p-3">'+h(e.message)+'</p><button type="button" class="'+btn+'" onclick="closeModal()">Close</button>')}
};

window.companyDailySave=async ev=>{ev.preventDefault();const t=Object.fromEntries(new FormData(ev.target).entries());if(t.id&&!t.assigneeId)t.assigneeId=taskById(t.id)?.assigneeId;if(!t.id&&!confirmProjectDuplicateTask(t.title))return;try{await api('company_save_task',t);closeModal();say('Daily Work task saved');await load()}catch(e){say(e.message,true)}};
window.companyTeamReviewFilter=(key,value)=>{
 if(!managerMode())return;
 if(key==='from')S.reviewFrom=value;
 else if(key==='to')S.reviewTo=value;
 else if(key==='person')S.reviewPerson=value;
 S.reviewPage=1;
};
window.companyTeamReviewApply=async()=>{
 if(!managerMode())return;
 // Read the same effective values rendered in the date inputs: initial
 // values were previously blank in state, so comparing "2026-11-01" > ""
 // incorrectly rejected a valid November 1–30 range.
 const from=S.reviewFrom||S.date,to=S.reviewTo||S.date;
 const validDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value+'T12:00:00Z'));
 if(!validDate(from)||!validDate(to)){say('Select valid From and To dates',true);return}
 if(from>to){say('From date must be on or before To date',true);return}
 S.reviewFrom=from;S.reviewTo=to;S.reviewPage=1;
 const bridge=window.LICompanyDailyLegacy;
 const actor=S.actor;
 if(allowedDepartment('Sales')&&bridge?.authorized?.().sales&&bridge.loadRange){
  S.reviewFetching=true;render();
  try{await bridge.loadRange(from,to)}catch(e){say('Unable to load Sales reports for selected dates: '+(e.message||String(e)),true)}
  finally{S.reviewFetching=false}
 }
 if(state.page===PAGE&&S.actor===actor)render();
};
window.companyTeamReviewPage=offset=>{
 if(!managerMode())return;
 S.reviewPage=Math.max(1,(S.reviewPage||1)+offset);render();
};
window.companyDailyDeleteTask=async id=>{
 if(!canAdminDelete())return say('Only Admin or Super Admin can delete tasks',true);
 const task=taskById(id);
 if(!task)return say('Task not found',true);
 if(!confirm('Remove task from active work?\\n\\n'+task.title+'\\n\\nThis keeps submitted Morning Plans and history unchanged.'))return;
 const confirmation=prompt('Type DELETE to confirm removal of this task:');
 if(confirmation!=='DELETE')return;
 try{await api('company_delete_task',{id,confirm:'DELETE'});say('Task removed from active work; history preserved');await load()}
 catch(e){say(e.message,true)}
};
window.companyDailyTab=tab=>{
 const manager=managerMode();
 const valid=manager?['Team Daily Review','Tasks','Approvals']:
   projectMode()?['My Daily','To-Do','Support Requests']:['My Daily','Tasks','Support Requests'];
 if(!valid.includes(tab))return;
 // Use the same main Approvals center for Sales and Project.
 // For department reviewers without approvals.view, retain the existing
 // department-only review screen instead of granting new permissions.
 if(tab==='Approvals'&&manager&&typeof window.hasAppPermission==='function'&&
    window.hasAppPermission('approvals.view')&&typeof window.openApprovalType==='function'){
   window.openApprovalType('daily');return;
 }
 S.tab=tab;render();
};
window.companyDailyDepartment=value=>{
 if(!managerMode()||!S.actor?.allDepartments)return;
 if(value!=='All'&&!availableDepartments().includes(value))return;
 S.managerDepartment=value;S.reportDepartment=value==='All'?'All':value;S.reportEmployee='All';
 render();
};
window.companyDailyOpenSalesReview=()=>{
 if(!(managerMode()&&allowedDepartment('Sales')&&window.LICompanyDailyLegacy?.authorized?.().sales))return;
 window.go('sales-daily-review');
};
window.companyProjectTodoFilter=(field,value)=>{
 if(!projectMode()||!['todoStatus','todoPriority','todoSort'].includes(field))return;
 S[field]=String(value);render();
};
window.companyProjectTodoSearch=value=>{
 if(!projectMode())return;
 S.todoSearch=String(value);render();
};
window.companyProjectFilterAMTasks=text=>{
 const term=String(text||'').toLowerCase().trim();
 for(const el of document.querySelectorAll('#companyDailyAMTaskList [data-am-task-card]'))el.hidden=!!term&&!String(el.dataset.search||'').includes(term);
};
window.companyDailyDate=async value=>{S.date=value;S.selected=[];if(S.ready)await load();else render()};
window.companyDailySearch=value=>{S.search=value;render()};
window.companyProjectQuickTask=async ev=>{
 ev.preventDefault();
 if(!projectMode()||S.actor?.department!=='Project')return say('Project staff only',true);
 const form=ev.target, data=Object.fromEntries(new FormData(form).entries());
 if(!String(data.title||'').trim())return say('Enter a task title',true);
 if(!confirmProjectDuplicateTask(data.title))return;
 const button=form.querySelector('button[type="submit"]');if(button)button.disabled=true;
 try{
  await api('company_save_task',{title:data.title,category:data.category,assigneeId:S.actor.id,priority:'Medium',status:'Not Started',progress:0});
  S.selected=[];await load();say('Project task added. Select it in the Morning Plan below.');
 }catch(e){say(e.message,true);if(button?.isConnected)button.disabled=false}
};
window.companyProjectAmendPlan=async ev=>{
 ev.preventDefault();
 if(!projectMode())return;
 const form=ev.target,fd=new FormData(form),taskIds=fd.getAll('taskIds').map(String),reason=String(fd.get('reason')||'').trim();
 if(!taskIds.length)return say('Choose a task to add',true);
 if(!reason)return say('Enter the reason for the change',true);
 if(!confirm('Add '+taskIds.length+' task(s) to your Morning Plan and record the revision?'))return;
 const button=form.querySelector('button[type="submit"]');if(button)button.disabled=true;
 try{await api('company_amend_project_plan',{date:S.date,taskIds,reason});say('Morning Plan amended; original preserved');await load()}
 catch(e){say(e.message,true);if(button?.isConnected)button.disabled=false}
};
window.companyDailyAllowLate=async id=>{
 if(!S.actor?.canReview)return say('Project Manager/Admin permission required',true);
 if(!confirm('Allow late Evening Result for this Project report? This decision will be recorded in the audit.'))return;
 try{await api('company_allow_late_pm',{id});say('Late submission authorized');await load()}catch(e){say(e.message,true)}
};
let submittingCompanyAM=false;
window.companyDailySubmitAM=async(button)=>{
 if(submittingCompanyAM)return;
 const checks=[...root().querySelectorAll('#companyDailyAMTaskList [data-company-am]:checked:not(:disabled)')];
 const ids=[...new Set(checks.map(x=>x.value))];
 if(!ids.length)return say('Choose at least one approved task',true);
 if(ids.length>25)return say('Choose no more than 25 tasks',true);
 // A search can hide checked cards. Never send a selection the user cannot see.
 if(checks.some(x=>x.closest('[data-am-task-card]')?.hidden))
  return say('Some selected tasks are hidden by search. Clear the search and review the checked tasks before submitting.',true);
 const date=S.date,project=projectMode();
 submittingCompanyAM=true;
 if(button)button.disabled=true;
 try{
  let selected=ids.map(taskById);
  if(project){
   const fresh=await api('company_list');
   if(state.page!==PAGE||date!==S.date||(button&&!button.isConnected))return;
   if(String(fresh.actor?.id||'')!==String(S.actor?.id||'')||!fresh.actor?.id)
    throw Error('Your Daily Work session changed. Refresh before submitting.');
   if((fresh.daily||[]).some(r=>r.date===date&&String(r.userId)===String(fresh.actor.id)&&r.amStatus==='Submitted')){
    S.selected=[];await load();return say('A Morning Plan is already saved for '+date+'.');
   }
   const eligible=new Map((fresh.tasks||[]).filter(t=>String(t.assigneeId)===String(fresh.actor.id)&&t.requestStatus==='Approved'&&!t.archivedAt&&!t.deletedAt&&t.status!=='Cancelled').map(t=>[String(t.id),t]));
   const invalid=ids.filter(id=>!eligible.has(id));
   if(invalid.length){
    const labels=invalid.map(id=>taskById(id)?.title||'Unavailable task');
    S.selected=ids.filter(id=>eligible.has(id));await load();
    return say('Not submitted. These selected tasks are no longer eligible: '+labels.join(', ')+'. Review the refreshed list and submit again.',true);
   }
   selected=ids.map(id=>eligible.get(id));
  }
  const summary=selected.map(t=>t?.title||'Task').map(t=>'• '+t).join('\n');
  if(!confirm('Submit Morning Plan with '+ids.length+' task(s)?'+(project?'\n\n'+summary:'')))return;
  await api('company_submit_am',{date,taskIds:ids});
  say('Morning Plan submitted');S.selected=[];await load();
 }catch(e){
  if(project&&e.message==='Selected tasks must be approved and assigned to you'){
   S.selected=ids;await load();
   say('The server rejected the selected tasks even though they passed the latest task check. Nothing was submitted. Selected: '+ids.map(id=>taskById(id)?.title||'Unavailable task').join(', ')+'.',true);
  }else say(e.message,true);
 }finally{
  submittingCompanyAM=false;
  if(button?.isConnected)button.disabled=false;
 }
};
window.companyDailySubmitPM=async()=>{
 const results=[...root().querySelectorAll('[data-company-pm]')].map(row=>({id:row.dataset.companyPm,status:row.querySelector('[data-pm="status"]')?.value,result:row.querySelector('[data-pm="result"]')?.value,nextStep:row.querySelector('[data-pm="nextStep"]')?.value,...(projectMode()?{dependencyParty:row.querySelector('[data-pm="dependencyParty"]')?.value,reason:row.querySelector('[data-pm="reason"]')?.value,nextDate:row.querySelector('[data-pm="nextDate"]')?.value}:{})}));
 if(!results.length)return say('No planned tasks to report',true);
 if(projectMode()&&results.some(x=>!String(x.result||'').trim()))return say('Enter an actual outcome for every planned task',true);
 if(projectMode()&&!current()?.latePmAllowed&&projectPastDeadline(current()))return say('The 10:00 AM Evening Result deadline has passed. Ask your Project Manager/Admin for assistance.',true);
 if(projectMode()&&results.some(x=>['Waiting on Others','Rescheduled'].includes(x.status)&&(!String(x.reason||'').trim()||!x.nextDate)))return say('Explain the delay and enter a next follow-up date for waiting/rescheduled tasks',true);
 if(!confirm('Submit Evening Result for '+S.date+'?'))return;
 try{await api('company_submit_pm',{date:S.date,results});say('Evening Result submitted');await load()}catch(e){say(e.message,true)}
};
window.companyDailyDecide=async(id,decision)=>{if(!confirm(decision+' this support request?'))return;try{await api('company_decide_request',{id,decision});say('Support request '+decision.toLowerCase()+'d');await load()}catch(e){say(e.message,true)}};
window.companyProjectRequestAMEdit=async()=>{
 const r=current();if(!projectMode()||!r||r.amStatus!=='Submitted')return;
 const reason=prompt('Why do you need to edit the submitted Morning Plan?');
 if(reason===null)return;if(!reason.trim())return say('Enter the reason for requesting an edit',true);
 try{await api('company_project_request_am_edit',{id:r.id,reason:reason.trim()});say('Morning Plan edit request sent to management');await load();window.refreshApprovalNotifications?.()}catch(e){say(e.message,true)}
};
window.companyProjectSaveAMEdit=async()=>{
 const r=current();if(!r)return;
 const taskIds=[...root().querySelectorAll('[data-company-am]:checked')].map(x=>x.value);
 if(!taskIds.length)return say('Choose at least one task',true);
 if(!confirm('Save the manager-approved edit to this Morning Plan? Original tasks remain in revision history.'))return;
 try{await api('company_project_save_am_edit',{id:r.id,taskIds});S.selected=[];say('Approved Morning Plan edit saved');await load()}catch(e){say(e.message,true)}
};
window.companyProjectReviewAM=async(id,status)=>{
 if(!confirm(status+' this Project Morning Plan?'))return;
 const comment=prompt('Manager review note (optional)');if(comment===null)return;
 try{await api('company_project_am_review',{id,status,comment});say('Project Morning Plan '+status.toLowerCase());closeModal();await load()}catch(e){say(e.message,true)}
};
window.companyProjectDecideAMEdit=async(id,requestId,status)=>{
 if(!confirm(status+' this Morning Plan edit request?'))return;
 const comment=prompt('Decision note (optional)');if(comment===null)return;
 try{await api('company_project_decide_am_edit',{id,requestId,status,comment});say('Edit request '+status.toLowerCase());closeModal();await load();window.refreshApprovalNotifications?.()}catch(e){say(e.message,true)}
};
window.companyProjectReviewPM=async(id,status)=>{
 if(!confirm(status+' this Project Evening Result?'))return;
 const comment=prompt('Manager review note (optional)');if(comment===null)return;
 try{await api('company_review',{id,status,comment});say('Evening Result '+status.toLowerCase());closeModal();await load()}catch(e){say(e.message,true)}
};
window.companyDailyReview=async id=>{const decision=confirm('Mark this Evening Result as reviewed? Select Cancel to request changes.')?'Reviewed':'Changes Requested';const comment=prompt('Management comment (optional)');if(comment===null)return;try{await api('company_review',{id,status:decision,comment});say('Manager review saved');await load()}catch(e){say(e.message,true)}};
window.companyDailyFilter=(field,value)=>{if(field==='department')S.reportDepartment=value;if(field==='year')S.reportYear=value;if(field==='quarter')S.reportQuarter=value;if(field==='month')S.reportMonth=value;if(field==='employee')S.reportEmployee=value;render()};
window.companyDailyLegacyRender=()=>{if(state.page===PAGE&&S.ready)render()};
window.companyDailyRefresh=load;
window.refreshCompanyTaskAvailability=async(ids,op)=>{
 const pm=[...document.querySelectorAll('[data-company-pm]')].map(row=>({id:row.dataset.companyPm,fields:[...row.querySelectorAll('[data-pm]')].map(el=>({key:el.dataset.pm,value:el.value}))}));
 const checks=[...document.querySelectorAll('[data-company-am]:checked')].map(el=>el.value);
 if(!current()?.amStatus||current().amStatus!=='Submitted')S.selected=checks.filter(id=>op==='restore'||!ids.includes(id));
 const result=await api('company_list');S.tasks=result.tasks||[];
 await window.LICompanyDailyLegacy?.load(S.date);
 render();
 document.querySelectorAll('[data-company-am]').forEach(el=>{el.checked=checks.includes(el.value)&&(current()?.taskIds?.includes(el.value)||op==='restore'||!ids.includes(el.value))});
 document.querySelectorAll('[data-company-pm]').forEach(row=>{const saved=pm.find(x=>x.id===row.dataset.companyPm);row.querySelectorAll('[data-pm]').forEach(el=>{const field=saved?.fields.find(x=>x.key===el.dataset.pm);if(field)el.value=field.value})});
};
window.companyDailyLegacyLoadPeriod=async()=>{
 const bridge=window.LICompanyDailyLegacy;
 if(!bridge)return;
 const button=document.activeElement;
 if(button){button.disabled=true;button.textContent='Loading source reports…'}
 try{
  const result=await bridge.loadPeriod({year:S.reportYear,month:S.reportMonth,quarter:S.reportQuarter});
  render();
  if(result.errors.length)say('Some Sales months could not load: '+result.errors.join(' · '),true);
 }catch(e){say(e.message,true);render()}
};
const oldNav=window.navItems;
if(typeof oldNav==='function')window.navItems=function(){const items=(oldNav.apply(this,arguments)||[]).filter(x=>x[0]!=='sales-daily-review');const role=String(state.profile?.role||'');if(['project','project_manager','product_assistant','product_manager'].includes(role)){
 // Project / Product role determines the daily-work workflow, not an absolute
 // ban on every other navigation tab. Permission overrides remain authoritative.
 const rolePages=[
   ['customers','Customers','◉','customers.view'],
   ['sales-orders','Sales Orders','▤','sales_orders.view'],
   ['tracking','Order Tracking','◎','tracking.view'],
   ['quotation-imports','Quotation History','⇢','quotations.view'],
   ['products','Products','◇','products.view'],
   ['payments','Payments','＄','payments.view'],
   ['returns','Returns','↩','returns.view'],
   ['stock-inventory','Stock & Inventory','↔','inventory.view'],
   ['procurement','Procurement','▣','procurement.view'],
   ['supplier-pos','Supplier POs','⌑','procurement.view'],
   ['reports','Reports','▥','reports.view'],
   ['marketing','Marketing','✦','marketing.view']
 ];
 const access=key=>typeof window.hasAppPermission==='function'&&window.hasAppPermission(key);
 const seen=new Set(),visible=[];
 const add=item=>{if(!seen.has(item[0])){seen.add(item[0]);visible.push(item)}};
 // Include existing navigation entries only when page access is explicitly
 // enabled, never because a legacy navigation function happens to list them.
 for(const item of rolePages)if(access(item[3])&&
   (typeof window.canAccessAppPage!=='function'||window.canAccessAppPage(item[0])))
   add(item.slice(0,3));
 add([PAGE,'Daily Work Management','☷']);
 return visible;
}if(allowed()&&!items.some(x=>x[0]===PAGE)){const index=items.findIndex(x=>x[0]==='sales-daily');items.splice(index<0?items.length:index+1,0,[PAGE,'Daily Work Management','☷'])}return items};
const oldGo=window.go;
window.go=async function(page){
 if(page!==PAGE)return oldGo.apply(this,arguments);
 if(!allowed())return say('Daily Work access requires an authorized department account',true);
 state.page=PAGE;renderNav();
 document.getElementById('pageTitle').textContent='Daily Work Management';
 document.getElementById('pageSubtitle').textContent='Morning plans, results, tasks and reviews · scoped by department permissions';
 await load();
};
})();
