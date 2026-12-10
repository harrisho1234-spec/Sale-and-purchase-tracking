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
 return '<details class="mb-2 border rounded-xl bg-white"><summary class="p-3 cursor-pointer"><span class="text-xs text-gray-500">'+escape(formatTime.format(new Date(row.happened_at)))+'</span> <b class="ml-2">'+escape(actor)+'</b> <span class="ml-2 text-xs rounded bg-amber-50 text-amber-900 px-2 py-1">'+escape(actions[row.operation]||row.operation)+'</span><div class="mt-1 text-sm">'+escape(row.module)+' / '+escape(label(row.record_type))+(row.reference?' · '+escape(row.reference):'')+'</div></summary><div class="px-3 pb-3"><p class="mb-2 text-xs text-gray-600 break-all">Record: '+escape(row.record_key)+(row.actor_role?' · '+escape(row.actor_role):'')+'</p>'+
 (fields?'<div class="overflow-x-auto"><table class="w-full table-fixed text-left text-xs"><thead class="bg-gray-50"><tr><th class="p-2">Field</th><th class="p-2">Before</th><th class="p-2">After</th></tr></thead><tbody class="divide-y">'+fields+'</tbody></table></div>':'')+
 (row.hidden_fields?.length?'<p class="pt-2 text-xs text-gray-700">Values hidden for: '+escape(row.hidden_fields.map(label).join(', '))+'</p>':'')+'</div></details>';
}
function mount(){
 const target=document.getElementById('content');
 const day=today();
 target.innerHTML='<div class="max-w-6xl mx-auto"><form id="systemAuditFilters" class="border rounded-xl bg-white p-4 mb-3"><p class="mb-3 text-sm">Recorded changes since Audit Log went live. Times are Cambodia time. Sensitive values are hidden.</p><div class="grid grid-cols-2 lg:grid-cols-3 gap-3">'+
 '<label class="text-xs font-semibold">From<input name="start" type="date" required value="'+day+'" '+input+'></label>'+
 '<label class="text-xs font-semibold">To<input name="end" type="date" required value="'+day+'" '+input+'></label>'+
 '<label class="text-xs font-semibold">Area<select name="module" '+input+'><option value="">All areas</option>'+opts(modules.map(s=>[s,s]))+'</select></label>'+
 '<label class="text-xs font-semibold">Action<select name="operation" '+input+'><option value="">All actions</option>'+opts(Object.entries(actions))+'</select></label>'+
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
       p_module:f.get('module')||null,p_operation:f.get('operation')||null,
       p_reference:f.get('reference').trim()||null,p_actor:f.get('actor').trim()||null};
   }
   more.disabled=true;status.textContent='Loading audit events…';
   try{
     const result=await db.rpc('get_sales_system_audit',{...params,p_before_at:cursor?.happened_at??null,p_before_id:cursor?.id??null});
     if(seq!==generation||state.page!==route||!allowed())return;
     if(result.error)throw result.error;
     if(!Array.isArray(result.data))throw Error('Unexpected audit response');
     const rows=result.data.slice(0,50);
     if(rows.length)list.insertAdjacentHTML('beforeend',rows.map(renderEvent).join(''));
     cursor=rows.at(-1)||null;more.hidden=result.data.length<=50;
     status.textContent=list.childElementCount?list.childElementCount+' audit events shown.':'No recorded changes match these filters.';
   } catch(err) {
     if(seq===generation&&state.page===route) status.textContent='Could not load the Audit Log. Check your access or try again.';
   } finally {if(seq===generation)more.disabled=false;}
 }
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
