/* Read-only Sales Tracking handoffs. No workflow or accounting writes. */
(function (root, factory) {
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.SalesNextAction=api;
})(typeof globalThis==='object'?globalThis:this,function(){
  'use strict';
  const list=v=>Array.isArray(v)?v:[];
  const norm=v=>String(v??'').trim().toLowerCase().replace(/[\s-]+/g,'_');
  const doc=v=>String(v??'').trim().toUpperCase();
  const official=v=>/^(?:TK|RK)[-_]?\d+(?:[-_/]\d+)*$/.test(doc(v));
  const qty=v=>typeof v==='number'||(typeof v==='string'&&v.trim())?(Number.isFinite(Number(v))?Number(v):null):null;
  const h=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money=(v,c)=>String(c||'USD')+' '+new Intl.NumberFormat('en',{minimumFractionDigits:2,maximumFractionDigits:2}).format(v);
  const isSR=o=>norm(o.sales_flow_type||o.order_type)==='pre_order'||/^SR/.test(doc(o.sr_no||o.order_no));
  const invoiceDocs=o=>[...new Set([o.sales_invoice_no,...list(o.linked_documents).filter(x=>norm(x.status)==='issued').map(x=>x.invoice_no),
    ...(!isSR(o)?[o.invoice_no,o.order_no]:[])].map(doc).filter(official))];
  const validLookup=v=>/^(?:TK|RK|SR)[-_]?\d+(?:[-_/]\d+)*$/.test(doc(v));
  const docTokens=v=>String(v??'').split(/\s+\/\s+/).map(doc);
  const isProduct=i=>{
    if(globalThis.SalesTrackingDisplayRules?.isServiceLine?.(i))return false;
    return !['service','service_fee','fee','discount'].includes(norm(i.line_kind))&&
      !['service','service_fee','fee','installation'].includes(norm(i.source_type));
  };
  const itemStatus=i=>norm(i.fulfillment_status);
  const completed=i=>['delivered','installed','cancelled','canceled'].includes(itemStatus(i))||
    ['delivered','installed'].includes(norm((Array.isArray(i.item_tracking)?i.item_tracking[0]:i.item_tracking)?.status));
  function allowedDoRows(rows,o,history=false){
    const docs=new Set([...invoiceDocs(o),doc(o.sr_no),doc(o.order_no)].filter(validLookup));
    const itemIds=new Set(list(o.items).map(x=>String(x.id||'')).filter(Boolean));
    return list(rows).filter(r=>{
      const lines=list(r.items);
      if(history) {
        if(r.customer_name&&o.customer_name&&doc(r.customer_name)!==doc(o.customer_name))return false;
        // No header-level quantity is used: a combined DO can include other invoices.
        return docTokens(r.document_no).some(d=>docs.has(d))||lines.some(i=>docs.has(doc(i.source_document_no)));
      }
      return String(r.sales_order_id||'')===String(o.id)||lines.some(i=>itemIds.has(String(i.sales_order_item_id||'')));
    });
  }

  async function load(db,o,inventoryOk=false){
    const attempt=async fn=>{
      let timer;
      try{
        const r=await Promise.race([Promise.resolve().then(fn),
          new Promise(resolve=>{timer=setTimeout(()=>resolve(null),7000)})]);
        return !r?.error&&Array.isArray(r?.data)?r.data:null;
      }catch(_){return null}finally{clearTimeout(timer)}
    };
    const hasPhysical=list(o.items).some(isProduct);
    const lookups=inventoryOk&&hasPhysical?[...new Set([...invoiceDocs(o),doc(o.sr_no||o.order_no)].filter(validLookup))].slice(0,2):[];
    const [delivery,payments,...doChecks]=await Promise.all([
      hasPhysical?attempt(()=>db.rpc('get_sales_order_do_request_status',{p_sales_order_id:o.id})):[],
      attempt(()=>db.from('sales_payment_requests').select('id').eq('sales_order_id',o.id).eq('status','pending').limit(1)),
      ...lookups.map(async key=>{
        const [open,history]=await Promise.all([
          attempt(()=>db.rpc('get_inventory_do_requests',{p_search:key})),
          attempt(()=>db.rpc('get_inventory_do_history',{p_search:key}))
        ]);
        return {open,history};
      })
    ]);
    const unique=rows=>[...new Map(rows.filter(r=>r.delivery_request_id).map(r=>[r.delivery_request_id,r])).values()];
    const openDOs=unique(allowedDoRows(doChecks.flatMap(x=>list(x.open)),o));
    const deliveredDOs=unique(allowedDoRows(doChecks.flatMap(x=>list(x.history)),o,true)
      .filter(r=>r.delivered_date&&qty(r.delivered_qty)>0));
    return {delivery,payments,openDOs,deliveredDOs};
  }

  function summarize(o,meta={}){
    const stages=[],actions=[];
    const stage=(label,text)=>stages.push({label,text});
    const action=(owner,label,reason)=>actions.push({owner,label,reason});
    if(['cancelled','canceled'].includes(norm(o.status))){
      stage('Order','Cancelled');
      return {stages,actions,closed:true};
    }
    const sr=isSR(o),docs=invoiceDocs(o),issued=docs.length>0,splitPending=qty(o.linked_pending_count)>0;
    const partial=sr&&issued&&o.linked_fully_issued!==true;
    if(sr)stage('Sales request',doc(o.sr_no||o.order_no)||'SR recorded');
    stage('Invoice',issued?docs.join(' · ')+(partial?' · Partial issuance':''):splitPending?'TK/RK approval pending':'No issued TK/RK shown');
    if(o._legacySrInvoiceMirror||o.is_consolidated_duplicate)
      action('Sales / Accounting','Use the original issued invoice','This is a historical duplicate. Do not request another delivery or record the same payment twice.');

    const canceled=new Set(['cancelled','canceled','rejected']);
    const relevantCN=list(o.return_cn_cases).filter(x=>x.cn_no&&!canceled.has(norm(x.approval_status)));
    const unknownCN=o.return_financial==null||o.return_workflows_available===false||
      (qty(o.return_financial?.cn_count)||0)>relevantCN.length;
    const caseStates=[];
    for(const cn of relevantCN){
      let text;
      if(cn.closed_at)text='Closed';
      else if(norm(cn.approval_status)==='pending'){
        text='Awaiting approval';action('Manager','Review '+cn.cn_no,'A credit note is awaiting the existing approval.');
      }else if(norm(cn.approval_status)==='approved'&&cn.stock_complete===false){
        const cancel=norm(cn.action)==='cancel_undelivered';
        text=cancel?'Reservation release pending':norm(cn.action)==='exchange'?'Stock confirmation pending':'Warehouse receipt pending';
        action('Warehouse',cancel?'Check reservation release':norm(cn.action)==='exchange'?'Verify exchange stock':'Confirm return receipt',cn.cn_no+
          (cancel?' · Release only the reserved, undelivered quantity.':' · Record receipt only after the items physically come back.'));
      }else if(norm(cn.approval_status)==='approved'&&cn.stock_complete===true&&norm(cn.financial_decision)==='pending'){
        text='Credit decision pending';action('Accounting','Review customer credit',cn.cn_no+' · Stock checks are complete; use the existing credit decision.');
      }else if(norm(cn.approval_status)==='approved'&&cn.stock_complete===true&&cn.financial_decision){
        text='Financial decision recorded';
      }else text='Status not verified';
      caseStates.push(cn.cn_no+' · '+text);
    }

    const pending=Array.isArray(meta.payments)&&meta.payments.length>0;
    const paid=qty(o.amount_paid),balance=qty(o.balance_due);
    let paymentText=paid===null?'Paid total unavailable':money(paid,o.currency)+' recorded as paid';
    if(balance!==null)paymentText+=' · '+money(balance,o.currency)+' balance';
    if(pending){
      paymentText+=' · Approval pending';
      action('Accounting','Review payment request','The request has not been posted to the invoice yet.');
    }else if(meta.payments===null)paymentText+=' · Request status unavailable';
    stage('Payments',paymentText);

    const products=list(o.items).filter(isProduct);
    const physicallyComplete=products.length>0&&products.every(completed);
    const open=list(meta.openDOs),posted=list(meta.deliveredDOs);
    const openRefs=[...new Set(open.map(x=>String(x.do_no||'').trim()).filter(Boolean))];
    const postedRefs=[...new Set(posted.map(x=>String(x.do_no||'').trim()).filter(Boolean))];
    const ready=list(meta.delivery).some(x=>qty(x.available_do_qty)>0);
    const requested=list(meta.delivery).some(x=>qty(x.requested_qty)>0);
    const activeProductIds=new Set(products.filter(i=>!completed(i)).map(i=>String(i.id||'')).filter(Boolean));
    const requestedForOpenLine=list(meta.delivery).some(x=>qty(x.requested_qty)>0&&
      (x.sales_order_item_id?activeProductIds.has(String(x.sales_order_item_id)):!completed(x)));
    const pendingLines=products.some(x=>!completed(x));
    const legacyPreorder=sr&&products.some(x=>!completed(x)&&norm(x.source_type)==='pre_order')&&
      list(o.linked_documents).some(d=>d.kind==='legacy')&&!list(o.linked_documents).some(d=>d.kind==='linked'&&norm(d.status)==='issued');
    let doText=products.length?'Status unavailable':Array.isArray(o.items)&&o.items.length?'Not needed for service-only order':'Item details unavailable';
    if(products.length&&open.length)doText=(openRefs.join(' · ')||'Request recorded')+' · Open';
    else if(products.length&&postedRefs.length)doText=postedRefs.join(' · ')+' · Stock OUT recorded';
    else if(products.length&&requested)doText='DO request recorded';
    else if(products.length&&ready&&!physicallyComplete)doText='Requestable quantity shown';
    else if(products.length&&Array.isArray(meta.delivery)&&issued)doText='No open DO confirmed here';
    else if(!issued&&products.length)doText='Issued TK/RK required';
    stage('Delivery order',doText);
    stage('Stock OUT',!products.length?'No physical item status shown':physicallyComplete?
      (products.every(x=>['cancelled','canceled'].includes(norm(x.fulfillment_status)))?'Items cancelled':'Delivery recorded on item history'):
      postedRefs.length?'At least one release is recorded; items remain open':
      requested||open.length?'DO exists; release not complete':'No release confirmed here');

    stage('Returns / CN',caseStates.length?caseStates.join(' • ')+(unknownCN?' • Some statuses unavailable':''):unknownCN?'Status unavailable':'No active CN shown');

    if(splitPending&&!(o._legacySrInvoiceMirror||o.is_consolidated_duplicate))action('Manager','Review invoice request','The SR has a TK/RK request awaiting the existing approval.');
    else if(sr&&!issued&&!(o._legacySrInvoiceMirror||o.is_consolidated_duplicate))action('Sales / Accounting','Check invoice issuance','Use the existing SR → TK/RK flow before requesting delivery.');
    if(issued&&pendingLines&&!(o._legacySrInvoiceMirror||o.is_consolidated_duplicate)){
      if(legacyPreorder&&(open.length||requestedForOpenLine||ready))action('Admin','Verify the older invoice link','Before releasing stock, confirm the issued invoice line and check for an earlier delivery.');
      else if(open.length||requestedForOpenLine)action('Warehouse','Check the open delivery','Use the existing DO and verify what has already left stock. Request a new DO only for additional eligible quantities.');
      else if(ready)action('Sales','Check eligible lines for a DO','Use the issued invoice and confirm the items and quantity in Request DO.');
      else if(Array.isArray(meta.delivery)&&products.some(x=>!completed(x)&&['ordered','production','shipping','pre_order'].includes(norm(x.fulfillment_status))))
        action('Purchasing / Warehouse','Check item arrival','Verify the PO and receiving status before requesting a release.');
    }
    if(!pending&&!unknownCN&&!caseStates.some(x=>/pending|awaiting/i.test(x))&&Array.isArray(meta.payments)&&balance>0&&issued&&!(o._legacySrInvoiceMirror||o.is_consolidated_duplicate)&&(physicallyComplete||(!products.length&&list(o.items).length)))
      action('Sales / Accounting','Follow up on the balance','Check pending receipts, posted payments and credits before contacting the customer.');
    return {stages,actions,partialData:meta.delivery===null||meta.payments===null||unknownCN};
  }

  function render(o,meta){
    const {stages,actions,closed,partialData}=summarize(o,meta);
    let main=closed?'<p class="text-xs text-gray-600">Cancelled order. No follow-up suggested.</p>':
      actions.length?'<div class="text-sm"><b>'+h(actions[0].owner)+' · '+h(actions[0].label)+'</b><p class="text-xs mt-1 text-gray-700">'+h(actions[0].reason)+'</p></div>':
      '<p class="text-xs text-gray-600">'+(partialData?'Some statuses are unavailable. Check the order before taking action.':'No follow-up flagged by the records shown.')+'</p>';
    if(actions.length>1)main+='<details class="mt-2 text-xs"><summary class="cursor-pointer font-semibold">Other handoffs ('+(actions.length-1)+')</summary><ul class="pt-1 space-y-1">'+actions.slice(1).map(x=>
      '<li><b>'+h(x.owner)+' · '+h(x.label)+'</b> '+h(x.reason)+'</li>').join('')+'</ul></details>';
    return '<div class="rounded-xl border border-[#e8dcc0] bg-[#fffaf0] p-3 md:p-4 mb-3">'+
      '<h4 class="uppercase tracking-wider text-[10px] font-bold text-[#87651b] mb-1">Next Action</h4>'+main+
      '<dl aria-label="Order handoff timeline" class="grid grid-cols-2 lg:grid-cols-3 gap-2 mt-3 pt-3 border-t border-[#e8dcc0]">'+stages.map(x=>
        '<div class="min-w-0 rounded-lg bg-white border border-[#efe4ce] p-2"><dt class="text-[10px] font-semibold text-gray-500">'+h(x.label)+'</dt><dd class="break-words text-xs text-gray-800 mt-0.5">'+h(x.text)+'</dd></div>'
      ).join('')+'</dl><p class="mt-2 text-[10px] text-gray-500">Read-only. Use the existing screens to request, approve, or post changes.</p></div>';
  }
  return {summarize,render,load,allowedDoRows};
});
