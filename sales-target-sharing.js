// Additive cross-department target workspace. Does not modify invoices or financial totals.
(function(){
'use strict';
const X={S:null,year:null,uid:null,loaded:null,plan:null,busy:false,error:null,editorGoal:null};
const h=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;','\'':'&#39;'}[c]));
const n=v=>Number.isFinite(Number(v))?Number(v):0;
const money=v=>'$'+n(v).toLocaleString('en-US',{maximumFractionDigits:2});
const role=()=>String(state?.profile?.role||'');
const manager=()=>['manager','admin','super_admin'].includes(role());
const approver=()=>['admin','super_admin'].includes(role());
const people=()=>X.loaded?.people||[];
const eligible=()=>people().filter(p=>p.eligible&&!p.internal);
const msg=(s,err)=>showToast(s,err?'err':undefined);
const pmap=()=>new Map(people().map(p=>[String(p.id),p]));
const kind=r=>String(r.sales_category||'').toLowerCase()==='project'?'PJ':
  ['RK','TK'].includes(String(r.business_code||'').toUpperCase())?String(r.business_code).toUpperCase():'OTHER';
function months(S){
 if(S.view==='year')return new Set(Array.from({length:12},(_,i)=>i+1));
 if(S.view==='quarter'){
  const qs=S.selectedQuarters===null?[1,2,3,4]:[...S.selectedQuarters];
  return new Set(qs.flatMap(q=>[q*3-2,q*3-1,q*3]));
 }
 return new Set(S.selectedMonths===null?Array.from({length:12},(_,i)=>i+1):[...S.selectedMonths]);
}
function yearWeight(S){
 const weights=Array.isArray(X.plan?.months)&&X.plan.months.length===12
   ?X.plan.months:Array(12).fill(100/12);
 const ms=months(S);
 return weights.reduce((sum,val,i)=>sum+(ms.has(i+1)?n(val):0),0)/100;
}
function reportRows(){
 const S=X.S;if(!S)return [];
 const activeMonths=months(S);
 // All visible source rows, not only original seller. Credit can cross departments.
 return (S.rows||[]).filter(r=>String(r.order_date||'').slice(0,4)===String(S.year)
   &&activeMonths.has(Number(String(r.order_date||'').slice(5,7)))&&kind(r)!=='OTHER');
}

function matchingProjectGoal(row, staff) {
  if (kind(row) !== 'PJ' || !row.sales_rep_id) return null;

  const ownerId = String(row.sales_rep_id);

  const matches = (X.loaded?.goals || []).filter(goal => {
    if (!goal.active || goal.scope !== 'project' ||
        goal.mode !== 'split') return false;

    const members = goal.members || [];

    if (!members.some(m => String(m.id) === ownerId)) {
      return false;
    }

    const total = members.reduce(
      (sum, m) => sum + n(m.percentage), 0
    );

    return members.length >= 2 &&
      Math.abs(total - 100) < 0.0001 &&
      members.every(m => {
        const person = staff.get(String(m.id));
        return person?.eligible &&
          !person.internal &&
          n(m.percentage) > 0;
      });
  });

  // Never guess when multiple rules match the same seller.
  return matches.length === 1 ? matches[0] : null;
}

function earnedCredit() {
  const staff = pmap();
  const overrides = new Map();

  (X.loaded?.credits || []).forEach(a => {
    const key = String(a.order_id);
    if (!overrides.has(key)) overrides.set(key, []);
    overrides.get(key).push({
      id: String(a.id),
      percentage: n(a.percentage)
    });
  });

  const credits = new Map();
  const goalCredits = new Map();
  const categoryCredits = new Map();
  const rows = reportRows();

  let companyActual = 0;
  let attributed = 0;

  for (const r of rows) {
    const actual = n(r.actual_sales);
    companyActual += actual;

    const goal = matchingProjectGoal(r, staff);
    const override = overrides.get(String(r.order_id));

    const allocated = override ||
      (goal
        ? goal.members.map(m => ({
            id: String(m.id),
            percentage: n(m.percentage)
          }))
        : r.sales_rep_id
          ? [{
              id: String(r.sales_rep_id),
              percentage: 100
            }]
          : []);

    for (const share of allocated) {
      const person = staff.get(share.id);

      if (!person?.eligible || person.internal) continue;

      const value = actual * share.percentage / 100;

      credits.set(
        share.id,
        (credits.get(share.id) || 0) + value
      );

      attributed += value;
      if(!categoryCredits.has(share.id))categoryCredits.set(share.id,{project:0,showroom:0});
      categoryCredits.get(share.id)[kind(r)==='PJ'?'project':'showroom']+=value;

      // Track Project goal achievement separately
      // from the person's normal Showroom sales.
      if (goal && goal.members.some(
          m => String(m.id) === share.id
      )) {
        const key = String(goal.id);

        if (!goalCredits.has(key)) {
          goalCredits.set(key, new Map());
        }

        const memberCredits = goalCredits.get(key);

        memberCredits.set(
          share.id,
          (memberCredits.get(share.id) || 0) + value
        );
      }
    }
  }

  return {
    credits,
    goalCredits,
    categoryCredits,
    companyActual,
    attributed
  };
}

// A person's Project shared subgoal is a component of their existing annual quota.
// Do not silently add a second quota or double-count credited revenue.
function categoryAchievement(personalAnnual,projectAnnual,actuals,periodFactor){
 const personal=n(personalAnnual),project=n(projectAnnual),factor=n(periodFactor);
 const showroom=Math.max(0,personal-project);
 const targets={project:project*factor,showroom:showroom*factor,overall:personal*factor};
 const credited={project:n(actuals?.project),showroom:n(actuals?.showroom)};
 credited.overall=credited.project+credited.showroom;
 const status=(amount,target)=>target<=0?'No target':
   amount+0.005>=target?'Target Achieved (100%+)':
   (Math.max(0,amount/target*100)).toFixed(1)+'% achieved';
 return {targets,credited,status,valid:project<=personal+0.005};
}
function panel(){
 const root=document.getElementById('salesTargetsPanel');
 if(!root)return null;
 let el=document.getElementById('salesTargetSharingPanel');
 if(!el){el=document.createElement('div');el.id='salesTargetSharingPanel';root.after(el)}
 return el;
}
function button(text,onclick,style){
 return '<button type="button" onclick="'+h(onclick)+'" class="rounded-lg border px-3 py-2 text-xs font-semibold '+(style||'bg-white')+'">'+h(text)+'</button>';
}
function draw(){
 const el=panel();if(!el||!manager())return;
 if(X.busy&&!X.loaded){el.innerHTML='<section class="card rounded-2xl p-4 mb-4 text-xs text-gray-500">Loading shared targets and sales credit…</section>';return}
 if(X.error){el.innerHTML='<section class="card rounded-2xl p-4 mb-4 text-xs text-amber-800">'+h(X.error)+' '+button('Retry','reloadSalesTargetSharing()')+'</section>';return}
 const data=X.loaded;if(!data)return;
 const summary=earnedCredit(),annualFactor=yearWeight(X.S),staff=pmap();
 const goals=data.goals||[];
 const goalCards=goals.map(g=>{
   const members=g.members||[];
   const goalMemberCredits =
  g.scope === 'project' && g.mode === 'split'
    ? summary.goalCredits.get(String(g.id)) || new Map()
    : summary.credits;

const earned = members.reduce(
  (sum, m) => sum + (goalMemberCredits.get(String(m.id)) || 0),
  0
);
   const annualTarget=n(g.annual_target);
   const target=annualTarget*annualFactor;
   const memberRows=g.mode==='split'?'<div class="mt-2 space-y-1">'+members.map(m=>{
    const person=staff.get(String(m.id));
    const t = target * n(m.percentage) / 100;
const actual = goalMemberCredits.get(String(m.id)) || 0;
    return '<div class="flex justify-between gap-2 text-[11px] border-t pt-1"><span>'+
      h(person?.name||'Staff')+' · '+n(m.percentage)+'%</span><span>'+money(actual)+' / '+money(t)+'</span></div>';
   }).join('')+'</div>':
   '<p class="text-[11px] text-gray-600 mt-2">'+members.map(m=>h(staff.get(String(m.id))?.name||'Staff')).join(' · ')+'</p>';
   return '<section class="border rounded-xl p-3 bg-white">'+
      '<div class="flex flex-wrap justify-between items-start gap-2"><div><b class="text-sm">'+h(g.label)+'</b>'+
      '<p class="text-[10px] text-gray-500">'+h(g.scope.replaceAll('_',' '))+' · '+(g.mode==='pooled'?'Combined goal':'Percentage split')+(g.active?'':' · Inactive')+'</p></div>'+
      button('Edit','openSharedSalesGoal('+JSON.stringify(g.id)+')')+'</div>'+
      '<div class="flex justify-between mt-2 gap-2 text-sm"><span>'+money(earned)+' period credit</span><b>'+money(target)+' period goal</b></div>'+ 
      '<p class="text-[11px] text-gray-500 mt-1">Annual shared goal: '+money(annualTarget)+' · Reporting subgoal, not added to personal or company targets</p>'+
      '<div class="bg-gray-100 h-2 rounded-full overflow-hidden mt-2"><div class="bg-[#b58a36] h-full" style="width:'+Math.max(0,Math.min(100,target>0?earned/target*100:0))+'%"></div></div>'+
      '<p class="text-xs text-gray-600 mt-1">'+(target>0?(earned/target*100).toFixed(1)+'%':'—')+' achieved</p>'+memberRows+'</section>';
 }).join('');
 const planned=new Map((X.plan?.reps||[]).map(r=>[String(r.id),n(r.annual_target)]));
 const projectSubgoals=new Map();
 for(const goal of goals){
   if(!goal.active || goal.scope!=='project' || goal.mode!=='split')continue;
   for(const member of goal.members||[]){
     const id=String(member.id);
     projectSubgoals.set(id,(projectSubgoals.get(id)||0)+n(goal.annual_target)*n(member.percentage)/100);
   }
 }
 const achievementCards=eligible().filter(p=>projectSubgoals.has(String(p.id)) && planned.has(String(p.id)))
  .map(p=>{
   const id=String(p.id),annual=planned.get(id)||0,projectAnnual=projectSubgoals.get(id)||0;
   const result=categoryAchievement(annual,projectAnnual,summary.categoryCredits.get(id),annualFactor);
   const line=(title,actual,target)=>
     '<div class="flex flex-wrap justify-between gap-2 border-t pt-2 text-xs"><span class="font-semibold">'+title+
     '</span><span>'+money(actual)+' / '+money(target)+' · <b>'+h(result.status(actual,target))+'</b></span></div>';
   return '<article class="rounded-xl border bg-white p-3 space-y-2">'+
      '<div class="font-semibold text-sm">'+h(p.name)+'</div>'+
      (!result.valid?'<p class="text-xs text-amber-700">Project subgoal is greater than the personal target; review allocations.</p>':'')+
      line('Project',result.credited.project,result.targets.project)+
      line('Showroom (RK / TK, non-Project)',result.credited.showroom,result.targets.showroom)+
      line('Overall Personal',result.credited.overall,result.targets.overall)+
      '<p class="text-[11px] text-gray-500">Annual quota '+money(annual)+
       ' = Project '+money(projectAnnual)+' + Showroom '+money(Math.max(0,annual-projectAnnual))+
       '. Period progress uses selected months/quarters. No extra company target.</p></article>';
  }).join('');
 const staffRows=eligible().filter(p=>planned.has(String(p.id))||summary.credits.has(String(p.id))||projectSubgoals.has(String(p.id)))
  .sort((a,b)=>(summary.credits.get(String(b.id))||0)-(summary.credits.get(String(a.id))||0))
  .map(p=>'<tr class="border-t"><td class="p-2">'+h(p.name)+'<div class="text-[10px] text-gray-500">'+
    (p.showroom?'Showroom ':'')+(p.project?'Project':'')+(p.source==='target_only'?' · No login':'')+'</div></td>'+
    '<td class="p-2 text-right">'+money(planned.get(String(p.id))||0)+'</td>'+
    '<td class="p-2 text-right">'+money((planned.get(String(p.id))||0)*annualFactor)+'</td>'+
    '<td class="p-2 text-right">'+(projectSubgoals.has(String(p.id))?money(projectSubgoals.get(String(p.id))):'—')+'</td>'+
    '<td class="p-2 text-right font-semibold">'+money(summary.credits.get(String(p.id))||0)+'</td></tr>').join('');
 const pending=data.requests||[];
 el.innerHTML='<section class="card rounded-2xl p-4 mb-4 space-y-4" id="sharedTargetWorkspace">'+
  '<div class="flex flex-wrap justify-between items-start gap-3"><div><h3 class="font-bold text-lg">Shared Targets & Sales Credit · '+h(X.year)+'</h3>'+
  '<p class="text-xs text-gray-600 mt-1">Individual quotas and Project shared goals are different views of the SAME company target. Never add them together. Project sales credit is split by the active Project rule; showroom sales stay with their seller unless an approved order override applies.</p>'+
  '</div><div class="flex flex-wrap gap-2">'+button('Staff & Departments','openSharedTargetPeople()')+
  button('+ Shared Target','openSharedSalesGoal(null)')+
  button('Share a Sale','openTargetCreditProposal()')+'</div></div>'+
  '<div class="grid sm:grid-cols-3 gap-2">'+
  [['Recognized company actual',summary.companyActual],['Allocated staff credit',summary.attributed],
   ['Unattributed / internal',summary.companyActual-summary.attributed]]
   .map(x=>'<div class="border rounded-xl bg-[#faf9f6] p-3"><p class="text-[10px] text-gray-500">'+h(x[0])+'</p><b>'+money(x[1])+'</b></div>').join('')+'</div>'+
  '<p class="text-[11px] text-gray-500">Using the selected months or quarters, across the authorized report data. Staff attribution is based on the existing Actual Sales events (including returns), not a new invoice calculation. Shared target results are not added together for the company total.</p>'+
  '<div><div class="flex items-center justify-between"><h4 class="font-semibold text-sm">Shared Goals</h4><span class="text-xs text-gray-500">'+goals.length+' active</span></div>'+
  '<div class="grid md:grid-cols-2 gap-2 mt-2">'+(goalCards||'<p class="text-xs text-gray-500">No shared goals set for this year.</p>')+'</div></div>'+
  '<div><h4 class="font-semibold text-sm mb-2">Separate Project & Showroom Target Achievement</h4>'+
  '<div class="grid md:grid-cols-2 gap-2">'+(achievementCards||'<p class="text-xs text-gray-500">No staff currently have a Project subgoal within an allocated personal target.</p>')+'</div></div>'+
  '<div><h4 class="font-semibold text-sm mb-1">Personal quota vs Project shared subgoal</h4>'+
  '<p class="text-[11px] text-gray-500 mb-2">Annual personal quota is the salesperson’s allocation from the company 100%. Project shared subgoal is a separate breakdown (not another target). A staff member with 0 personal quota can still receive Project credit and have a shared subgoal. Period goals use the selected months/quarters.</p>'+
  '<div class="overflow-auto max-h-64"><table class="w-full text-xs"><thead><tr class="bg-gray-50"><th class="text-left p-2">Staff</th><th class="text-right p-2">Annual personal quota</th><th class="text-right p-2">Period personal goal</th><th class="text-right p-2">Annual Project subgoal (not additive)</th><th class="text-right p-2">Period credited actual</th></tr></thead><tbody>'+
  (staffRows||'<tr><td colspan="5" class="p-3 text-gray-500">No individual target or credited sale.</td></tr>')+'</tbody></table></div></div>'+
  (pending.length?'<div><h4 class="font-semibold text-sm mb-2">Pending Sales Credit Approvals · '+pending.length+'</h4><div class="space-y-2">'+pending.map(r=>{
    const peopleLabel=(r.proposed||[]).map(a=>(staff.get(String(a.id))?.name||'Staff')+' '+n(a.percentage)+'%').join(' + ');
    return '<div class="flex flex-wrap justify-between gap-2 p-3 rounded-lg border text-xs"><div><b>'+h(r.order_id?.slice(0,8))+'</b> · '+h(peopleLabel)+
       '<div class="text-gray-500 mt-1">'+h(r.reason)+'</div></div>'+
       (approver()&&String(r.requested_by)!==String(state?.user?.id)
        ?'<div class="flex gap-1">'+button('Approve','decideTargetCredit('+JSON.stringify(r.id)+',true)')+
          button('Reject','decideTargetCredit('+JSON.stringify(r.id)+',false)')+'</div>'
        :'<span class="text-amber-700">Awaiting Admin review</span>')+'</div>';
  }).join('')+'</div></div>':'')+
  '</section>';
}
async function load(force){
 if(!manager())return;
 const year=Number(X.S?.year),uid=String(state?.user?.id||'');
 if(!year||!uid)return;
 if(X.uid!==uid||X.year!==year){X.uid=uid;X.year=year;X.loaded=null;X.plan=null;X.error=null;X.busy=false}
 if(!force&&(X.loaded||X.busy)){draw();return}
 X.busy=true;X.error=null;draw();
 try{
  const [workspace,plan]=await Promise.all([
    db.rpc('get_sales_target_sharing_workspace',{p_year:year}),
    db.rpc('get_sales_target_plan',{p_year:year})
  ]);
  if(workspace.error)throw workspace.error;
  if(plan.error)throw plan.error;
  if(X.year!==year||X.uid!==uid)return;
  X.loaded=workspace.data||{people:[],goals:[],credits:[],requests:[]};
  X.plan=plan.data||{};
 }catch(err){
  if(X.uid===uid&&X.year===year)X.error=err.message||'Cannot load shared targets';
 }finally{if(X.uid===uid&&X.year===year){
   X.busy=false;
   // Refresh the upper Sales Rep Allocation table when shared credit finishes loading.
   if(typeof oldRender==='function'&&X.S)oldRender(X.S);
   draw();
 }}
}
// One credit source for the management report and shared-goal workspace.
// Do not disclose the management-only workspace to sales-only accounts.
window.getSharedSalesTargetCredits=function(S){
 if(!manager())return null;
 const uid=String(state?.user?.id||'');
 if(!uid||X.uid!==uid||X.year!==Number(S?.year)||!X.loaded||X.error)
   return {ready:false};
 const previous=X.S;
 X.S=S;
 try{return {ready:true,credits:earnedCredit().credits}}
 finally{X.S=previous}
};
const oldRender=window.renderSalesTargetsPanel;
window.renderSalesTargetsPanel=function(S){
 X.S=S;
 if(typeof oldRender==='function')oldRender(S);
 if(!manager())return;
 load(false);
};
window.reloadSalesTargetSharing=function(){X.loaded=null;X.error=null;load(true)};
function editPeopleHtml(){
 const list=people().slice().sort((a,b)=>a.name.localeCompare(b.name));
 return '<div class="space-y-3"><p class="text-xs text-gray-600">One person may belong to both departments. LP1/internal accounts are excluded from default target achievement. No login is created for project-only staff.</p>'+
  '<div class="flex flex-wrap gap-2"><input id="targetAddNoLoginName" maxlength="150" placeholder="New Project staff name (no login)" class="border rounded-lg px-3 py-2 text-sm flex-1">'+button('Add staff','createTargetNoLoginStaff()')+'</div>'+
  '<div class="max-h-[55vh] overflow-auto space-y-1">'+list.map(p=>
   '<div class="flex justify-between items-center gap-2 border-b py-2 text-xs"><div><b>'+h(p.name)+'</b>'+
    '<p class="text-gray-500">'+(p.source==='target_only'?'No login':'System account')+
    (p.showroom?' · Showroom':'')+(p.project?' · Project':'')+(p.internal?' · Internal':'')+'</p></div>'+
    button('Settings','openTargetStaffSettings('+JSON.stringify(p.id)+')')+'</div>').join('')+'</div></div>';
}
window.openSharedTargetPeople=function(){window.openModal('Target Staff & Departments',editPeopleHtml())};
window.createTargetNoLoginStaff=async function(){
 const el=document.getElementById('targetAddNoLoginName'),name=String(el?.value||'').trim();
 if(name.length<2)return msg('Enter a staff name.',true);
 const r=await db.rpc('add_sales_target_person',{p_name:name});
 if(r.error)return msg(r.error.message,true);
 await load(true);window.openSharedTargetPeople();msg('Target-only staff added; no login created.');
};
window.openTargetStaffSettings=function(id){
 const p=people().find(x=>String(x.id)===String(id));if(!p)return;
 window.openModal('Staff Departments · '+p.name,
   '<div class="space-y-3 text-sm"><p>One staff profile can contribute in both departments.</p>'+
   '<label class="flex gap-2"><input type="checkbox" id="targetStaffShowroom" '+(p.showroom?'checked':'')+'> Showroom</label>'+
   '<label class="flex gap-2"><input type="checkbox" id="targetStaffProject" '+(p.project?'checked':'')+'> Project</label>'+
   '<label class="flex gap-2"><input type="checkbox" id="targetStaffInternal" '+(p.internal?'checked':'')+'> Internal/test account (exclude from target credit)</label>'+
   '<label class="flex gap-2"><input type="checkbox" id="targetStaffEligible" '+(p.eligible?'checked':'')+'> Include in staff target achievement</label>'+
   '<p class="text-xs text-gray-500">Disabling a person does not erase past invoices, goals, or audit history.</p>'+
   button('Save Profile','saveTargetStaffSettings('+JSON.stringify(id)+')','bg-[#211d18] text-white')+'</div>');
};
window.saveTargetStaffSettings=async function(id){
 const p=people().find(x=>String(x.id)===String(id));if(!p)return;
 const get=k=>!!document.getElementById(k)?.checked;
 const internal=get('targetStaffInternal'),eligible=internal?false:get('targetStaffEligible');
 const r=await db.rpc('save_sales_target_staff_settings',{
  p_person_id:id,p_source:p.source,p_showroom:get('targetStaffShowroom'),
  p_project:get('targetStaffProject'),p_internal:internal,p_eligible:eligible,p_notes:null
 });
 if(r.error)return msg(r.error.message,true);
 window.closeModal();await load(true);msg('Staff target profile saved.');
};
window.openSharedSalesGoal=function(id){
 const g=(X.loaded?.goals||[]).find(x=>String(x.id)===String(id))||null;
 X.editorGoal=g;
 const p=eligible().filter(p=>p.active||g?.members?.some(m=>String(m.id)===String(p.id)));
 const selected=new Map((g?.members||[]).map(m=>[String(m.id),n(m.percentage)]));
 const list=p.map(x=>'<div class="flex flex-wrap items-center gap-2 border-b py-1 text-xs">'+
    '<label class="flex-1 min-w-32"><input type="checkbox" class="targetGoalPerson" value="'+h(x.id)+'" '+(selected.has(String(x.id))?'checked':'')+'> '+h(x.name)+
    (x.showroom?' · Showroom':'')+(x.project?' · Project':'')+'</label>'+
    '<input type="number" min="0" max="100" step="0.0001" class="targetGoalPercent border rounded-lg px-2 py-1 w-20 text-right" data-id="'+h(x.id)+'" value="'+(selected.get(String(x.id))||0)+'" aria-label="Target percentage for '+h(x.name)+'"></div>').join('');
 window.openModal(g?'Edit Shared Target':'Add Shared Target',
  '<form id="targetGoalForm" class="space-y-3" onsubmit="event.preventDefault();saveSharedSalesGoal()">'+
  '<label class="block text-xs font-bold">Target name<input id="targetGoalName" required maxlength="120" class="border rounded-lg p-2 w-full mt-1" value="'+h(g?.label||'')+'" placeholder="Showroom + Project"></label>'+
  '<div class="grid grid-cols-2 gap-2"><label class="block text-xs">Scope<select id="targetGoalScope" class="border rounded-lg p-2 w-full">'+
   [['cross_department','Cross Department'],['showroom','Showroom'],['project','Project'],['shared_people','Shared Salespeople']]
    .map(([v,t])=>'<option value="'+v+'" '+((g?.scope||'cross_department')===v?'selected':'')+'>'+t+'</option>').join('')+
  '</select></label><label class="block text-xs">Method<select id="targetGoalMode" class="border rounded-lg p-2 w-full">'+
    '<option value="pooled" '+(!g||g.mode==='pooled'?'selected':'')+'>One combined goal</option>'+
    '<option value="split" '+(g?.mode==='split'?'selected':'')+'>Percentage split</option></select></label></div>'+
  '<label class="block text-xs">Annual shared target (USD)<input id="targetGoalAmount" min="0.01" step="0.01" type="number" required class="border rounded-lg p-2 w-full" value="'+h(g?.annual_target||'')+'"></label>'+
  '<label class="block text-xs"><input type="checkbox" id="targetGoalActive" '+(!g||g.active?'checked':'')+'> Active</label>'+
  '<p class="text-xs text-gray-600">Choose one or more people. For percentage split, selected member percentages must add up to 100%; for combined goals they are ignored. A person serving both teams is selected once.</p>'+
  '<div class="max-h-60 overflow-y-auto space-y-1">'+list+'</div>'+
  '<div class="flex flex-wrap justify-between gap-2">'+(g?button('Delete Shared Target','deleteSharedSalesGoal()','bg-red-50 text-red-700 border-red-300'):'<span></span>')+button('Save Shared Target','saveSharedSalesGoal()','bg-[#211d18] text-white')+'</div></form>');
};
window.deleteSharedSalesGoal=async function(){
 const g=X.editorGoal;
 if(!g || !manager())return;
 const description=g.label+' ('+g.scope.replaceAll('_',' ')+', '+g.year+')';
 if(!window.confirm('Delete shared target: '+description+'?\\nOnly this goal and its participants will be removed. Invoices and credited sales are preserved.'))return;
 const r=await db.rpc('delete_sales_target_shared_goal',{
   p_goal_id:g.id,p_year:g.year,p_expected_scope:g.scope
 });
 if(r.error)return msg(r.error.message||'Cannot delete shared target',true);
 window.closeModal();
 X.editorGoal=null;
 await load(true);
 msg('Shared target deleted; sales and staff records preserved.');
};
window.saveSharedSalesGoal=async function(){
 const id=X.editorGoal?.id||null;
 const selected=[...document.querySelectorAll('.targetGoalPerson:checked')];
 const mode=document.getElementById('targetGoalMode')?.value;
 const members=selected.map(ch=>{
   const percent=document.querySelector('.targetGoalPercent[data-id="'+ch.value+'"]');
   return {id:ch.value,percentage:mode==='split'?n(percent?.value):null};
 });
 if(!members.length||members.length>30)return msg('Select 1–30 participants.',true);
 if(mode==='split'&&Math.abs(members.reduce((sum,m)=>sum+m.percentage,0)-100)>0.0001)
    return msg('Selected percentages must total 100%.',true);
 const name=String(document.getElementById('targetGoalName')?.value||'').trim();
 const scope=document.getElementById('targetGoalScope')?.value;
 const duplicate=(X.loaded?.goals||[]).find(g=>String(g.id)!==String(id||'') &&
   String(g.label||'').trim().toLowerCase()===name.toLowerCase() && g.scope===scope);
 if(duplicate)return msg('A shared target with this name and scope already exists. Edit that target instead.',true);
 const args={p_goal_id:id,p_year:X.year,p_label:name,
 p_scope:document.getElementById('targetGoalScope')?.value,
 p_mode:mode,p_annual_target:n(document.getElementById('targetGoalAmount')?.value),
 p_members:members,p_active:!!document.getElementById('targetGoalActive')?.checked};
 const r=await db.rpc('save_sales_target_shared_goal',args);
 if(r.error)return msg(r.error.message,true);
 window.closeModal();await load(true);msg('Shared target saved. Company target remains unchanged.');
};
function orders(){
 const byId=new Map();
 for(const r of reportRows()){
  const key=String(r.order_id||'');if(!key)continue;
  if(!byId.has(key))byId.set(key,{id:key,number:r.document_no||key.slice(0,8),date:r.order_date,amount:0});
  byId.get(key).amount+=n(r.actual_sales);
 }
 return [...byId.values()].sort((a,b)=>String(b.date).localeCompare(String(a.date))).slice(0,300);
}
function renderTargetCreditProposal(list,participants){
 if(!manager())return msg('Manager or Admin access required.',true);
 if(!list.length)return msg('No sales orders found for sharing.',true);
 if(!participants.length)return msg('No eligible staff found for sharing.',true);
 const opts=participants.map(p=>'<option value="'+h(p.id)+'">'+h(p.name)+(p.source==='target_only'?' (no login)':'')+'</option>').join('');
 X.creditPersonOptions=opts;
 window.openModal('Propose Shared Sales Credit',
 '<div class="space-y-3 text-xs">'+
 '<p class="text-gray-600"><b>Order-wide sales credit allocation.</b> This applies to all recognized invoice, payment and return events for the selected order. This does not split individual invoices separately if an SR contains multiple issued invoices. Company revenue is unchanged. Admin approval is required.</p>'+
 '<label class="block font-semibold">Sale / Order<select id="targetCreditOrder" class="border rounded-lg p-2 w-full mt-1">'+
 list.map(o=>'<option value="'+h(o.id)+'">'+h(o.number)+' · '+h(o.date)+' · '+money(o.amount)+'</option>').join('')+'</select></label>'+
 '<div id="targetCreditRows" class="space-y-2"></div>'+
 button('+ Add person','addTargetCreditPerson()')+
 '<label class="block mt-2">Reason for sharing<input id="targetCreditReason" minlength="5" maxlength="500" class="border rounded-lg p-2 w-full mt-1" placeholder="Who contributed to the sale and why"></label>'+
 '<div class="flex justify-end">'+button('Submit for approval','submitTargetCreditProposal()','bg-[#211d18] text-white')+'</div></div>');
 window.addTargetCreditPerson();
 window.addTargetCreditPerson();
}
window.openTargetCreditProposal=function(){
 const list=orders();
 renderTargetCreditProposal(list,eligible().filter(p=>p.active));
};
// From a regular invoice card: use the existing audited, approval-based
// ORDER allocation. Never pretend this is a per-part split of multiple SR invoices.
window.openTargetCreditProposalForOrder=async function(orderId){
 if(!manager())return msg('Manager or Admin access required.',true);
 const order=(window.trackingRedesign?.salesOrders||[]).find(o=>String(o.id)===String(orderId));
 if(!order)return msg('Invoice not available. Refresh Sales Tracking.',true);
 if(String(order.sales_flow_type||order.order_type)==='pre_order')
   return msg('This SR may contain multiple issued invoices. Use order-wide Share a Sale only if all invoices have the same credit allocation.',true);
 try{
   const year=Number(String(order.order_date||'').slice(0,4))||new Date().getFullYear();
   const workspace=await db.rpc('get_sales_target_sharing_workspace',{p_year:year});
   if(workspace.error)throw workspace.error;
   const participants=(workspace.data?.people||[]).filter(p=>p.eligible&&!p.internal&&p.active);
   const label=order.sales_invoice_no||order.invoice_no||order.order_no||String(orderId).slice(0,8);
   renderTargetCreditProposal([{id:String(orderId),number:label,date:order.order_date,amount:order.order_total}],participants);
 }catch(err){msg(err.message||'Could not open sales sharing',true)}
};
window.addTargetCreditPerson=function(){
 const root=document.getElementById('targetCreditRows');if(!root)return;
 const count=root.querySelectorAll('.targetCreditPerson').length;
 if(count>=15)return msg('Maximum 15 people per sale.',true);
 const row=document.createElement('div');
 row.className='targetCreditPerson flex gap-2 items-center';
 row.innerHTML='<select class="targetCreditId min-w-0 flex-1 border rounded-lg p-2">'+(X.creditPersonOptions||'')+'</select>'+
  '<input type="number" min="0.0001" max="100" step="0.0001" value="'+(count===0?50:count===1?50:0)+'" class="targetCreditPercent w-20 border rounded-lg p-2" aria-label="Credit percentage">'+
  button('Remove','this.closest(\'.targetCreditPerson\').remove()');
 root.appendChild(row);
 // Default to two different people when possible.
 if(count===1){const el=row.querySelector('select');if(el?.options?.length>1)el.selectedIndex=1}
};
window.submitTargetCreditProposal=async function(){
 if(!manager())return msg('Manager or Admin access required.',true);
 const order=document.getElementById('targetCreditOrder')?.value;
 const reason=String(document.getElementById('targetCreditReason')?.value||'').trim();
 const entries=[...document.querySelectorAll('.targetCreditPerson')].map(row=>({
   id:row.querySelector('.targetCreditId')?.value,
   percentage:n(row.querySelector('.targetCreditPercent')?.value)
 }));
 if(!order||reason.length<5||!entries.length||new Set(entries.map(x=>x.id)).size!==entries.length||
    entries.some(x=>x.percentage<=0)||Math.abs(entries.reduce((s,x)=>s+x.percentage,0)-100)>0.0001){
   return msg('Choose unique staff, total 100% credit, and enter a reason (5+ characters).',true);
 }
 const r=await db.rpc('propose_sales_target_credit',{p_order_id:order,p_shares:entries,p_reason:reason});
 if(r.error)return msg(r.error.message,true);
 window.closeModal();await load(true);msg('Sales credit proposal submitted for Admin approval.');
};
window.decideTargetCredit=async function(id,approve){
 if(!approver())return;
 const note=window.prompt(approve?'Optional approval note:':'Reason for rejection:','');
 if(note===null)return;
 const r=await db.rpc('decide_sales_target_credit',{p_request_id:id,p_approve:approve,p_note:note});
 if(r.error)return msg(r.error.message,true);
 await load(true);msg(approve?'Credit sharing approved.':'Credit sharing rejected.');
};
// Pure helpers exposed solely to facilitate deterministic regression testing.
window.__sharedTargetMath={months,kind,earnedCredit,yearWeight,categoryAchievement,
 setState:(S,workspace,plan)=>{X.S=S;X.loaded=workspace;X.plan=plan;X.year=S.year}};
})();
