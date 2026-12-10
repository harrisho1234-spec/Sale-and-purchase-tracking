// Read-only Super Admin view. The database verifies authorization independently.
(function () {
'use strict';
const route='system-audit';
const modules=['Sales','Approvals','Delivery','Returns','Procurement','Inventory','Customers','Access'];
const actions={INSERT:'Created',UPDATE:'Changed',DELETE:'Deleted'};
const records={sales_orders:'Sales Order / Invoice',sales_order_items:'Sales line',sales_sr_invoice_parts:'Issued invoice part',delivery_requests:'Delivery Order',delivery_request_items:'Delivery line',supplier_pos:'Supplier PO',supplier_po_items:'PO line',sales_returns:'Credit Note / Return',stock_movements:'Stock movement',app_users:'User account'};
const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const label=k=>records[k]||String(k).replace(/_/g,' ').replace(/^./,s=>s.toUpperCase());
const allowed=()=>state?.profile?.role==='super_admin';
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Phnom_Penh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const nextDate=s=>new Date(Date.parse(s+'T00:00:00Z')+86400000).toISOString().slice(0,10);
const formatTime=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Phnom_Penh',dateStyle:'medium',timeStyle:'medium'});
const value=v=>v==null?'—':typeof v==='object'?JSON.stringify(v):String(v);
const opts=(list)=>list.map(([k,v])=>'<option value="'+escape(k)+'">'+escape(v)+'</option>').join('');
const input='class="mt-1 w-full px-3 py-2 border rounded-lg bg-white text-sm"';
let generation=0;
function renderEvent(row){
 const before=row.before_values||{}, after=row.after_values||{};
 const keys=[...new Set([...Object.keys(before),...Object.keys(after)])].sort();
 const fields=keys.map(k=>'<tr><td class="p-2 font-semibold align-top">'+escape(label(k))+'</td><td class="p-2 break-all align-top">'+escape(value(before[k]))+'</td><td class="p-2 break-all align-top">'+escape(value(after[k]))+'</td></tr>').join('');
 const actor=row.actor_name||row.actor_id||'System / integration';
 return '<details class="mb-2 border rounded-xl bg-white"><summary class="p-3 cursor-pointer"><span class="text-xs text-gray-500">'+escape(formatTime.format(new Date(row.happened_at)))+'</span> <b class="ml-2">'+escape(actor)+'</b> <span class="ml-2 text-xs rounded bg-amber-50 text-amber-900 px-2 py-1">'+escape(changeAction(row))+'</span><div class="mt-1 text-sm">'+escape(row.module)+' / '+escape(workflowKinds[row.record_type]||label(row.record_type))+(row.reference?' · '+escape(row.reference):'')+'</div></summary><div class="px-3 pb-3"><p class="mb-2 text-xs text-gray-600 break-all">Record: '+escape(row.record_key)+(row.actor_role?' · '+escape(row.actor_role):'')+'</p>'+
 (fields?'<div class="overflow-x-auto"><table class="w-full table-fixed text-left text-xs"><thead class="bg-gray-50"><tr><th class="p-2">Field</th><th class="p-2">Before</th><th class="p-2">After</th></tr></thead><tbody class="divide-y">'+fields+'</tbody></table></div>':'')+
 (row.hidden_fields?.length?'<p class="pt-2 text-xs text-gray-700">Values hidden for: '+escape(row.hidden_fields.map(label).join(', '))+'</p>':'')+'</div></details>';
}

const workflowKinds={"sales_order_edit_requests":"Invoice / order edit","sales_payment_requests":"Payment approval","sales_sr_conversion_requests":"SR to invoice conversion","sales_sr_invoice_parts":"Invoice issuance","sales_target_credit_requests":"Sales credit change","delivery_order_edit_requests":"Delivery order edit","stock_action_requests":"Stock action approval","stock_change_requests":"Stock movement edit","stock_count_edit_requests":"Stock count edit","customer_change_requests":"Customer record change","customer_activity_assignment_requests":"Sales assignment change","customer_lead_stage_change_requests":"Customer stage change","cn_stock_receipt_requests":"Return stock receipt","cn_exchange_hold_requests":"Return exchange hold","delivery_requests":"Delivery request","cn_case_workflows":"Return approval","cn_finance":"Return credit decision","sales_invoice_admin_audit":"Direct invoice change review"};
const outcomeNames={pending:'Pending',awaiting_review:'Awaiting review',pending_approval:'Pending approval',do_assigned:'DO assigned',approved:'Approved',rejected:'Rejected',cancelled:'Cancelled',delivered:'Delivered',issued:'Issued',reviewed:'Reviewed',changes_requested:'Changes requested'};
const shades={pending:'bg-amber-50 text-amber-900',approved:'bg-emerald-50 text-emerald-900',rejected:'bg-red-50 text-red-900',cancelled:'bg-gray-100 text-gray-800',other:'bg-blue-50 text-blue-900'};
const outcome=v=>outcomeNames[v]||label(v||'Not recorded');
const cleanRef=v=>[...new Set(String(v||'').split(' · ').map(t=>t.trim()).filter(Boolean))].join(' · ');
function changeAction(row){
 const r=row.record_type;
 if(!workflowKinds[r]||r==='sales_invoice_admin_audit')return actions[row.operation]||row.operation;
 if(row.operation==='INSERT')return 'Requested';
 const after=row.after_values||{};
 const v=after.status||after.approval_status||after.financial_decision;
 return row.operation==='UPDATE'&&v?outcome(v):actions[row.operation]||row.operation;
}
function workflowEvent(row){
 const title=workflowKinds[row.kind]||label(row.kind);
 const isDO=row.kind==='delivery_requests', admin=row.kind==='sales_invoice_admin_audit';
 const sentLabel=admin?'Changed by':row.kind==='cn_finance'?'Sent to finance by':'Requested by';
 const decision=isDO?'DO number assigned by':admin?'Reviewed by':row.kind==='cn_finance'?'Decided by':
    row.outcome_group==='approved'?(row.outcome==='issued'?'Issued by':'Approved by'):
    row.outcome_group==='rejected'?'Rejected by':'Decision by';
 const actor=(name,id)=>name||(id?'Staff '+String(id).slice(0,8):'Not recorded');
 const step=(name,who,id,at)=>'<div class="border-l-2 border-amber-200 pl-3"><p class="text-xs font-semibold text-gray-600">'+escape(name)+'</p><p class="text-sm font-semibold mt-0.5">'+escape(actor(who,id))+'</p><p class="text-xs text-gray-500">'+escape(at?formatTime.format(new Date(at)):'Time not recorded')+'</p></div>';
 const ref=cleanRef(row.reference);
 return '<article class="mb-3 border rounded-xl bg-white p-4"><div class="flex flex-wrap justify-between gap-2 items-start"><div><h3 class="font-bold">'+escape(title)+'</h3><p class="text-xs text-gray-600 break-words">'+escape([ref,row.subtype?label(row.subtype):''].filter(Boolean).join(' · ')||('Request '+String(row.request_key).slice(0,8)))+'</p></div><span class="rounded-full px-3 py-1 text-xs font-semibold '+(shades[row.outcome_group]||shades.other)+'">'+escape(outcome(row.outcome))+'</span></div>'+
 '<div class="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4">'+step(sentLabel,row.requester,row.requested_by,row.requested_at)+
 (row.decided_at||row.decided_by?step(decision,row.reviewer,row.decided_by,row.decided_at):
 '<div class="border-l-2 border-gray-200 pl-3"><p class="text-xs text-gray-600">'+(row.outcome_group==='pending'?'Waiting for review':'Reviewer or decision time not recorded')+'</p></div>')+
 (row.second_at||row.second_by?step('Cancelled by',row.second_actor,row.second_by,row.second_at):'')+'</div>'+
 '<details class="mt-3 text-xs text-gray-500"><summary class="cursor-pointer">Request details</summary><div class="mt-1 break-all">Request ID: '+escape(row.request_key)+(row.record_key?' · Record ID: '+escape(row.record_key):'')+'</div></details></article>';
}
function mount(view='requests'){
 const target=document.getElementById('content');
 const day=today(), requests=view==='requests';
 const startDay=requests?new Date(Date.parse(day+'T00:00:00Z')-6*86400000).toISOString().slice(0,10):day;
 const tabs='<nav aria-label="Audit views" class="flex gap-2 mb-3"><button type="button" id="auditRequestsView" aria-pressed="'+requests+'" class="border rounded-lg px-4 py-2 text-sm font-semibold '+(requests?'bg-[#211d18] text-white':'bg-white')+'">Requests &amp; Approvals</button><button type="button" id="auditChangesView" aria-pressed="'+(!requests)+'" class="border rounded-lg px-4 py-2 text-sm font-semibold '+(!requests?'bg-[#211d18] text-white':'bg-white')+'">All Recorded Changes</button></nav>';
 const intro=requests?'See who requested, approved, rejected, or cancelled each action. Includes older requests where records still exist. Sales and Project daily work reviews are kept separately in Approvals.':'Open a change to see its before-and-after values. Recording started when Audit Log went live; sensitive values are hidden.';

 target.innerHTML='<div class="max-w-6xl mx-auto">'+tabs+'<form id="systemAuditFilters" class="border rounded-xl bg-white p-4 mb-3"><p class="mb-3 text-sm">'+intro+' Times are Cambodia time.</p><div class="grid grid-cols-2 lg:grid-cols-3 gap-3">'+
 '<label class="text-xs font-semibold">From<input name="start" type="date" required value="'+startDay+'" '+input+'></label>'+
 '<label class="text-xs font-semibold">To<input name="end" type="date" required value="'+day+'" '+input+'></label>'+
 '<label class="text-xs font-semibold">'+(requests?'Request type':'Area')+'<select name="module" '+input+'><option value="">'+(requests?'All requests':'All areas')+'</option>'+opts(requests?Object.entries(workflowKinds).sort((a,b)=>a[1].localeCompare(b[1])):modules.map(x=>[x,x]))+'</select></label>'+
 '<label class="text-xs font-semibold">'+(requests?'Outcome':'Action')+'<select name="operation" '+input+'><option value="">'+(requests?'All outcomes':'All actions')+'</option>'+opts(requests?[['pending','Pending'],['approved','Approved, issued or reviewed'],['rejected','Rejected or changes requested'],['cancelled','Cancelled'],['other','Other']]:Object.entries(actions))+'</select></label>'+
 '<label class="text-xs font-semibold">Staff name or ID<input name="actor" maxlength="100" '+input+'></label>'+
 '<label class="text-xs font-semibold">Invoice, DO, PO, or record ID<input name="reference" maxlength="140" '+input+'></label></div>'+
 '<button type="submit" class="mt-3 rounded-lg bg-[#211d18] text-white px-4 py-2 text-sm font-semibold">Apply filters</button></form>'+
 '<p id="systemAuditStatus" class="text-sm text-gray-700 mb-2" role="status"></p><div id="systemAuditList"></div><button type="button" id="systemAuditMore" class="border rounded-lg bg-white px-3 py-2 text-sm mb-6" hidden>Load more</button></div>';
 const form=document.getElementById('systemAuditFilters'), list=document.getElementById('systemAuditList');
 const status=document.getElementById('systemAuditStatus'), more=document.getElementById('systemAuditMore');
 let params=null, cursor=null;
 async function load(reset){
   if(!allowed()||state.page!==route)return;
   const seq=++generation;
   if(reset){
     list.replaceChildren();cursor=null;more.hidden=true;more.disabled=false;
     const f=new FormData(form), start=f.get('start'), end=f.get('end');
     const days=(Date.parse(end)-Date.parse(start))/86400000;
     if(!Number.isFinite(days)||days<0||days>30){status.textContent='Select up to 31 consecutive days.';return;}
     params={p_from:start+'T00:00:00+07:00',p_to:nextDate(end)+'T00:00:00+07:00',
       ...(requests?{p_kind:f.get('module')||null,p_outcome:f.get('operation')||null}:{p_module:f.get('module')||null,p_operation:f.get('operation')||null}),
       p_reference:f.get('reference').trim()||null,p_actor:f.get('actor').trim()||null};
   }
   more.disabled=true;status.textContent='Loading audit events…';
   try{
     const result=await db.rpc(requests?'get_sales_audit_workflows':'get_sales_system_audit',{...params,p_before_at:cursor?.happened_at??null,...(requests?{p_before_key:cursor?.page_key??null}:{p_before_id:cursor?.id??null})});
     if(seq!==generation||state.page!==route||!allowed())return;
     if(result.error)throw result.error;
     if(!Array.isArray(result.data))throw Error('Unexpected audit response');
     const rows=result.data.slice(0,50);
     if(rows.length)list.insertAdjacentHTML('beforeend',rows.map(requests?workflowEvent:renderEvent).join(''));
     cursor=rows.at(-1)||null;more.hidden=result.data.length<=50;
     status.textContent=list.childElementCount?list.childElementCount+(requests?' requests shown.':' audit events shown.'):(requests?'No requests match these filters.':'No recorded changes match these filters.');
   } catch(err) {
     if(seq===generation&&state.page===route) status.textContent='Could not load the Audit Log. Check your access or try again.';
   } finally {if(seq===generation)more.disabled=false;}
 }
 document.getElementById('auditRequestsView').addEventListener('click',()=>{if(!requests)mount('requests');});
 document.getElementById('auditChangesView').addEventListener('click',()=>{if(requests)mount('changes');});
 form.addEventListener('submit',e=>{e.preventDefault();load(true);});
 more.addEventListener('click',()=>load(false));
 load(true);
}
const oldNav=window.navItems;
if(typeof oldNav==='function'){
 window.navItems=function(){
   const items=oldNav.apply(this,arguments)||[];
   if(!allowed()||items.some(x=>x[0]===route))return items;
   return [...items,[route,'Audit Log','▤']];
 };
}
const oldAllowed=window.canAccessAppPage;
window.canAccessAppPage=function(page){
 if(page===route)return allowed();
 return typeof oldAllowed==='function'?oldAllowed.apply(this,arguments):true;
};
const oldGo=window.go;
window.go=async function(page){
 if(page!==route){++generation;return oldGo.apply(this,arguments);}
 if(!allowed())return showToast('Audit Log is restricted to Super Admins.','err');
 state.page=route;renderNav();
 document.getElementById('pageTitle').textContent='Audit Log';
 document.getElementById('pageSubtitle').textContent='Management · Who changed what and when';
 mount();
};
})();
