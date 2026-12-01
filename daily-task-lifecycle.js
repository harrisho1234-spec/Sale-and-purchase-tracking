// Task availability is independent of progress and submitted report snapshots.
(function(){
'use strict';
const h=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let model=null,serial=0;
async function request(source,action,payload={}){
 const r=await db.functions.invoke(source==='sales'?'sales-daily-google-proxy':'company-daily-google-proxy',{body:{action,payload}});
 if(r.error||!r.data?.ok)throw Error(r.data?.error||r.error?.message||'Task request failed');
 return r.data.data;
}
window.dailyTaskManagerButton=source=>'<button type="button" class="border rounded-lg px-3 py-2 text-xs font-semibold" onclick="openDailyTaskManager(&quot;'+source+'&quot;)">Manage Tasks · Archive / Restore</button>';
window.openDailyTaskManager=async source=>{
 if(!['sales','project'].includes(source))return;
 if(source==='sales'&&state.page==='sales-daily')window.prepareSalesTaskManager?.();
 const seq=++serial,account=state.user?.id;
 model={source,account,rows:[],selected:new Set(),archived:false,search:'',busy:true,canDelete:false};
 openModal('Manage '+(source==='sales'?'Sales':'Project')+' Tasks','<p role="status">Loading tasks…</p>');
 try{
  const data=await request(source,source==='sales'?'todo_list':'company_list',{includeArchived:true});
  if(seq!==serial||state.user?.id!==account)return;
  if(data.lifecycleVersion!==1)throw Error('Task archive service is not deployed yet. Existing tasks are unchanged.');
  model.rows=(source==='sales'?data.items:data.tasks.filter(t=>t.department==='Project'&&(data.actor.allDepartments||data.actor.canReview&&data.actor.department==='Project'||t.assigneeId===data.actor.id&&t.requestStatus==='Approved'))).filter(t=>!t.deletedAt);
  model.canDelete=source==='sales'?data.canDelete:['admin','super_admin'].includes(data.actor.role)&&data.actor.allDepartments;
  model.busy=false;draw();
 }catch(e){if(seq===serial)openModal('Manage Tasks','<p class="text-red-700">'+h(e.message)+'</p>')}
};
function visible(){return model.rows.filter(t=>!!t.archivedAt===model.archived&&[t.title,t.assignee].join(' ').toLowerCase().includes(model.search.toLowerCase()))}
function draw(){
 const m=model,rows=visible(),disabled=m.busy?'disabled':'';
 openModal('Manage '+(m.source==='sales'?'Sales':'Project')+' Tasks',
 '<div class="space-y-3"><p class="text-xs text-gray-600">Archive removes tasks from new Morning Plan selections. Submitted Morning Plans, Evening Results and history remain available. Delete is restricted to authorized management and cannot be restored here.</p>'+
 '<div class="flex flex-wrap gap-2"><button '+disabled+' onclick="dailyTaskView(false)" class="border rounded p-2 '+(!m.archived?'bg-amber-100':'')+'">Active tasks</button><button '+disabled+' onclick="dailyTaskView(true)" class="border rounded p-2 '+(m.archived?'bg-amber-100':'')+'">View archived tasks</button></div>'+
 '<input id="lifecycleSearch" aria-label="Search tasks" class="border rounded p-2 w-full" value="'+h(m.search)+'" oninput="dailyTaskSearch(this.value)">'+
 '<div class="flex flex-wrap gap-2"><button '+disabled+' onclick="dailyTaskSelectAll()" class="border rounded p-2">Select all shown (max 100)</button><button '+disabled+' onclick="dailyTaskClear()" class="border rounded p-2">Clear selection</button><button '+(m.busy||!m.selected.size?'disabled':'')+' onclick="dailyTaskAction(&quot;'+(m.archived?'restore':'archive')+'&quot;)" class="border rounded p-2">'+(m.archived?'Restore':'Bulk Archive')+' selected ('+m.selected.size+')</button></div>'+
 '<div class="max-h-80 overflow-auto space-y-2">'+(rows.map(t=>'<div class="border rounded p-3"><label class="flex gap-2"><input type="checkbox" aria-label="Select '+h(t.title)+'" '+disabled+' '+(m.selected.has(t.id)?'checked':'')+' onchange="dailyTaskSelect(&quot;'+h(t.id)+'&quot;,this.checked)"><span><b>'+h(t.title)+'</b><small class="block">'+h(t.assignee)+' · '+h(t.status)+'</small></span></label><div class="flex gap-2 mt-2"><button '+disabled+' class="border rounded px-2 py-1" onclick="dailyTaskAction(&quot;'+(m.archived?'restore':'archive')+'&quot;,&quot;'+h(t.id)+'&quot;)">'+(m.archived?'Restore Task':'Archive Task')+'</button>'+(m.canDelete?'<button '+disabled+' class="border rounded px-2 py-1 text-red-700" onclick="dailyTaskAction(&quot;delete&quot;,&quot;'+h(t.id)+'&quot;)">Delete</button>':'')+'</div></div>').join('')||'<p>No matching tasks.</p>')+'</div><button '+disabled+' class="border rounded p-2" onclick="closeModal()">Close</button></div>');
}
window.dailyTaskView=v=>{if(model.busy)return;model.archived=v;model.selected.clear();draw()};
window.dailyTaskSearch=v=>{if(model.busy)return;model.search=v;model.selected.clear();draw();const el=document.getElementById('lifecycleSearch');el?.focus();el?.setSelectionRange(v.length,v.length)};
window.dailyTaskSelectAll=()=>{if(model.busy)return;model.selected=new Set(visible().slice(0,100).map(t=>t.id));draw()};
window.dailyTaskClear=()=>{if(model.busy)return;model.selected.clear();draw()};
window.dailyTaskSelect=(id,checked)=>{if(model.busy)return;if(checked&&model.selected.size<100)model.selected.add(id);else model.selected.delete(id);draw()};
window.dailyTaskAction=async(op,id)=>{
 const m=model;if(!m||m.busy||m.account!==state.user?.id)return;
 const ids=id?[id]:[...m.selected];if(!ids.length)return;
 if(op==='delete'&&(!m.canDelete||!confirm('Delete this task from future task selection? Submitted plans, results and audit history will be retained.')) )return;
 if(op==='delete'&&prompt('Type DELETE to confirm')!=='DELETE')return;
 if(op!=='delete'&&!confirm((op==='archive'?'Archive':'Restore')+' '+ids.length+' task(s)? Submitted reports stay unchanged.'))return;
 m.busy=true;draw();
 try{
  await request(m.source,m.source==='sales'?'todo_lifecycle':'company_task_lifecycle',{ids,operation:op,...(op==='delete'?{confirm:'DELETE'}:{})});
  if(m.account!==state.user?.id)return;
  // Refresh derived lists while preserving unsaved Morning Plan input.
  await window.invalidateSalesTodoTasks?.();
  if(state.page==='company-daily')await window.refreshCompanyTaskAvailability?.(ids,op);
  await window.openDailyTaskManager(m.source);
  if(model){model.archived=m.archived;draw()}
 }catch(e){m.busy=false;draw();alert(e.message)}
};
})();
