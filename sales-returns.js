// Customer return / Credit Note (CN) workflow.
// Keeps the original TK/RK/SR and payments intact; a CN records returned items separately.
(function(){
  function role(){return state.profile?.role||''}
  function allowed(){return ['sales','manager','admin','super_admin'].includes(role())}
  function canEditCN(){return allowed()}
  function canChangeCNStatus(){return ['manager','admin','super_admin'].includes(role())}
  function canDeleteCN(){return ['admin','super_admin'].includes(role())}
  function managerContext(){return typeof managerRepActive==='function'&&managerRepActive()}
  function fmtDate(v){if(!v)return '-';const d=new Date(String(v).length===10?v+'T00:00:00':v);return Number.isNaN(d.getTime())?String(v):d.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})}
  function today(){const d=new Date(),y=d.getFullYear(),m=String(d.getMonth()+1).padStart(2,'0'),day=String(d.getDate()).padStart(2,'0');return `${y}-${m}-${day}`}
  function actionLabel(v){return ({cancel_undelivered:'Cancel Undelivered Items',return_only:'Return Only / No Refund',return_to_stock:'Return to Stock',exchange:'Exchange',damaged_return:'Damaged / Defective Return'})[v]||titleCase(v||'')}
  function dispositionLabel(v){return ({return_to_stock:'Return to Stock',damaged_hold:'Damaged Hold',exchange:'Exchange',no_stock_action:'No Stock Action'})[v]||titleCase(v||'')}
  function conditionLabel(v){return ({good:'Good',damaged:'Damaged',defective:'Defective',other:'Other'})[v]||titleCase(v||'')}
  // Return-to-stock is an instruction on a CN, not a completed warehouse
  // receipt. The status is read from the stock ledger only when a movement
  // has been explicitly linked to this exact CN line.
  function pendingReceiptRows(){return window._cnPendingStockReceipts||[]}
  function pendingReceiptSummary(returnId){
    const list=pendingReceiptRows().filter(x=>String(x.return_id)===String(returnId));
    const qty=list.reduce((sum,x)=>sum+Number(x.pending_qty||0),0);
    return {items:list.length,qty};
  }
  function pendingReceiptBadge(returnId){
    const v=pendingReceiptSummary(returnId);
    return v.qty>0?'<span class="inline-flex items-center rounded-lg border border-amber-200 bg-amber-50 text-amber-800 px-2 py-1 text-[10px] font-bold">Pending Stock Receipt · '+v.qty+' pcs</span>':'';
  }
  function returnItemReceiptBadge(item,cnStatus){
    if(!['return_to_stock','exchange'].includes(item.disposition)||cnStatus==='cancelled')return '';
    if(window._cnReceiptStatusAvailable===false)
      return '<span class="inline-flex rounded-md border px-2 py-1 text-[10px] text-gray-600">Stock receipt status unavailable</span>';
    const row=pendingReceiptRows().find(x=>String(x.return_item_id)===String(item.return_item_id));
    const isExchange=item.disposition==='exchange';
    const pending=Number(row?.pending_qty||0);
    return pending>0
      ?'<span class="inline-flex rounded-md border border-amber-200 bg-amber-50 text-amber-800 px-2 py-1 text-[10px] font-bold">'+(isExchange?'Pending Exchange Inspection: ':'Pending Stock Receipt: ')+pending+' pcs</span>'
      :'<span class="inline-flex rounded-md border border-green-200 bg-green-50 text-green-800 px-2 py-1 text-[10px] font-bold">'+(isExchange?'Exchange Inspection Resolved':'No Pending Receipt · Check Stock')+'</span>';
  }
  function returnHandlingHint(value){
    return value==='return_to_stock'
      ?'<span class="text-amber-800 font-semibold">Pending Stock Receipt</span> · A separate, linked and posted warehouse receipt is required. Inventory is not increased by this CN.'
      :value==='damaged_hold'
        ?'Damaged Hold · Separate from saleable stock until inspected.'
        :value==='exchange'
          ?'Exchange · Process the replacement and warehouse movement separately.'
          :'No Stock Action · This CN does not request an inventory receipt.';
  }
  window.updateReturnHandlingHint=function(control){
    const row=control?.closest('.sales-return-item, .edit-return-item');
    const note=row?.querySelector('.return-handling-hint');
    if(note)note.innerHTML=returnHandlingHint(control.value);
  };
  function statusBadge(v,action){const label=action==='cancel_undelivered'?(v==='received'?'Cancellation Applied':v==='confirmed'?'Cancellation Requested':v):v;const cls=v==='received'?'bg-green-50 border-green-200 text-green-700':v==='cancelled'?'bg-gray-100 border-gray-200 text-gray-500':'bg-amber-50 border-amber-200 text-amber-700';return `<span class="inline-flex px-2 py-1 rounded-lg border text-[9px] uppercase tracking-wide font-bold ${cls}">${esc(label||'-')}</span>`}

  // Add Returns / CN to the same navigation system used by the rest of the app.
  const baseNavItems=window.navItems;
  if(typeof baseNavItems==='function')window.navItems=function(){
    const items=baseNavItems.apply(this,arguments)||[];
    if(allowed()&&!items.some(x=>x[0]==='returns')){
      const at=Math.max(0,items.findIndex(x=>x[0]==='payments')+1);
      items.splice(at,0,['returns','Returns / CN','↩']);
    }
    return items;
  };

  const baseGo=window.go;
  window.go=async function(page){
    if(page!=='returns')return baseGo.apply(this,arguments);
    if(!allowed())return showToast('You do not have access to Returns / CN.','err');
    state.page='returns';renderNav();
    document.getElementById('pageTitle').textContent='Returns / Credit Notes';
    document.getElementById('pageSubtitle').textContent='Customer returned items and CN tracking';
    document.getElementById('content').innerHTML='<div class="py-20 text-center text-gray-400">Loading...</div>';
    try{await renderReturnsPage()}catch(err){document.getElementById('content').innerHTML=`<div class="card rounded-xl p-5 text-red-600">Error: ${esc(err.message)}</div>`}
  };

  window.renderReturnsPage=async function(){
    const [returnsResult,receiptsResult]=await Promise.all([
      db.rpc('get_visible_sales_returns'),
      db.rpc('get_visible_cn_pending_stock_receipts')
    ]);
    const {data,error}=returnsResult;
    if(error)throw error;
    window._cnReceiptStatusAvailable=!receiptsResult.error;
    window._cnPendingStockReceipts=Array.isArray(receiptsResult.data)?receiptsResult.data:[];
    if(receiptsResult.error)console.warn('CN warehouse receipt statuses are temporarily unavailable:',receiptsResult.error);
    let rows=data||[];
    if(managerContext())rows=rows.filter(x=>x.sales_rep_id===managerRepId());
    window._visibleSalesReturns=rows;
    const current=rows.filter(x=>x.status==='confirmed').length;
    const received=rows.filter(x=>x.status==='received').length;
    const value=rows.filter(x=>x.status!=='cancelled').reduce((a,x)=>a+Number(x.return_value||0),0);
    document.getElementById('content').innerHTML=`
      ${managerContext()&&typeof managerRepBanner==='function'?managerRepBanner():''}
      <div id="salesReturnsRoot">
        <div class="grid grid-cols-2 xl:grid-cols-4 gap-3 mb-5">
          ${kpi('Credit Notes',rows.length,'Visible CN documents')}
          ${kpi('Awaiting Return',current,'Confirmed CN')}
          ${kpi('Received',received,'Physically returned')}
          ${kpi('Net Return Value',money(value),'After applicable sales discounts')}
        </div>
        <div class="card rounded-2xl p-4 mb-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div><h3 class="font-bold">Returns / Credit Notes</h3><p class="text-[11px] text-gray-400 mt-1">Original invoices and payments remain unchanged. One CN can include items from multiple invoices for the same customer.</p></div>
          <div class="flex flex-col sm:flex-row gap-2 w-full lg:w-auto">
            <input id="returnSearch" oninput="filterSalesReturns()" class="border rounded-xl px-4 py-2.5 min-w-[280px] bg-white" placeholder="Search CN, customer, invoice...">
            <button onclick="openNewSalesReturn()" class="px-4 py-2.5 bg-[#211d18] text-white rounded-xl text-sm font-semibold whitespace-nowrap">+ New CN</button>
          </div>
        </div>
        <div id="salesReturnRows" class="grid gap-2"></div>
      </div>`;
    renderSalesReturnRows(rows);
  };

  window.filterSalesReturns=function(){
    const q=(document.getElementById('returnSearch')?.value||'').trim().toLowerCase();
    const src=window._visibleSalesReturns||[];
    const rows=!q?src:src.filter(r=>[r.cn_no,r.customer_name,r.original_document_no,r.reason,r.action,r.status,r.notes].some(v=>String(v||'').toLowerCase().includes(q)));
    renderSalesReturnRows(rows);
  };

  function renderSalesReturnRows(rows){
    const root=document.getElementById('salesReturnRows');if(!root)return;
    if(!rows.length){root.innerHTML=empty('No Credit Notes yet.');return;}
    root.innerHTML=rows.map(r=>`<div class="bg-white border border-[#ece8e0] rounded-2xl px-4 py-3 shadow-[0_3px_14px_rgba(31,25,18,.025)]">
      <div class="grid md:grid-cols-2 xl:grid-cols-[150px_minmax(170px,1.3fr)_90px_minmax(180px,1.2fr)_120px_minmax(125px,auto)] gap-3 xl:gap-4 items-center">
        <div><div class="font-bold text-[12px] whitespace-nowrap tracking-tight">${esc(r.cn_no||'')}</div><div class="text-[10px] text-gray-400 mt-0.5">${esc(fmtDate(r.return_date))}</div></div>
        <div class="min-w-0"><div class="font-semibold text-sm truncate">${esc(r.customer_name||'')}</div><div class="text-[10px] text-gray-400 truncate">Invoice(s): ${esc(r.original_document_no||'-')}</div></div>
        <div><div class="text-[9px] uppercase font-bold text-gray-400">Action</div><div class="text-xs font-semibold mt-1">${esc(actionLabel(r.action))}</div></div>
        <div class="flex flex-col items-start gap-1">${statusBadge(r.status,r.action)}${pendingReceiptBadge(r.return_id)}${r.reason?`<div class="text-[10px] text-gray-400 truncate mt-1" title="${esc(r.reason)}">${esc(r.reason)}</div>`:''}</div>
        <div><div class="text-[9px] uppercase font-bold text-gray-400">Net Return Value</div><div class="text-sm font-bold mt-1">${money(r.return_value)}</div><div class="text-[9px] text-gray-400">${Number(r.item_count||0)} item(s) · after discount</div></div>
        <div class="flex justify-end gap-1 flex-wrap max-w-[190px] xl:ml-auto">
          <button onclick="viewSalesReturn('${r.return_id}')" class="px-3 py-2 border rounded-lg text-xs font-semibold">View</button>
          ${canEditCN()&&r.status!=='cancelled'?`<button onclick="openEditSalesReturn('${r.return_id}')" class="px-3 py-2 border border-amber-200 bg-amber-50 text-amber-800 rounded-lg text-xs font-semibold">Edit</button>`:''}
          ${canChangeCNStatus()&&r.status==='confirmed'?`<button onclick="setSalesReturnStatus('${r.return_id}','received')" class="px-3 py-2 border border-green-200 bg-green-50 text-green-700 rounded-lg text-xs font-semibold">Received</button><button onclick="setSalesReturnStatus('${r.return_id}','cancelled')" class="px-3 py-2 border border-red-100 text-red-500 rounded-lg text-xs font-semibold">Cancel</button>`:''}
          ${canDeleteCN()?`<button onclick="deleteSalesReturn('${r.return_id}')" class="px-3 py-2 border border-red-200 bg-red-50 text-red-600 rounded-lg text-xs font-semibold">Delete</button>`:''}
        </div>
      </div>
    </div>`).join('');
  }

  window.openNewSalesReturn=async function(){
    const {data,error}=await db.rpc('get_return_source_documents');if(error)return showToast(error.message,'err');
    let orders=(data||[]).map(x=>({...x,order_id:x.source_key}));
    if(managerContext())orders=orders.filter(x=>x.sales_rep_id===managerRepId());
    window._returnableSalesOrders=orders;
    openModal('Create Customer Return / CN',`<form id="salesReturnForm" class="grid md:grid-cols-2 gap-4">
      <div><label class="text-xs font-semibold">CN Number</label><input id="returnCnNo" class="mt-1 w-full border rounded-xl px-3 py-2.5" placeholder="Leave blank for automatic CN"><div class="text-[10px] text-gray-400 mt-1">For a corrected submission, enter the rejected CN number. Leave blank for a new number.</div></div>
      <div><label class="text-xs font-semibold">Return Date</label><input id="returnDate" type="date" value="${today()}" class="mt-1 w-full border rounded-xl px-3 py-2.5"></div>
      <div class="md:col-span-2 relative">
        <label class="text-xs font-semibold">Start With Invoice / Customer</label>
        <input id="returnOrderSearch" autocomplete="off" class="mt-1 w-full border rounded-xl px-3 py-2.5 bg-white" placeholder="Type issued TK / RK or SR cancellation number..." onfocus="showReturnOrderSuggestions(this.value)" oninput="returnOrderSearchChanged(this.value)">
        <input id="returnOrder" type="hidden">
        <div id="returnOrderSuggestions" class="hidden absolute z-[120] left-0 right-0 top-full mt-1 max-h-72 overflow-y-auto bg-white border rounded-xl shadow-xl"></div>
        <div class="text-[10px] text-gray-400 mt-1">Choose issued TK/RK for invoiced items. SR · Uninvoiced is available only for cancelling quantities not yet invoiced.</div>
      </div>
      <div class="md:col-span-2">
        <div class="flex items-center justify-between gap-3"><div><div class="font-bold text-sm">Source Invoices</div><div class="text-[10px] text-gray-400 mt-0.5">You may combine invoices for the same customer. If the same product row was split across invoices, create separate CNs.</div></div><div id="returnInvoiceCount" class="text-[10px] font-semibold text-gray-400"></div></div>
        <div id="returnAdditionalInvoicesArea" class="mt-2 rounded-xl border bg-gray-50 p-4 text-sm text-gray-400">Choose the first invoice above.</div>
      </div>
      <div><label class="text-xs font-semibold">Return Action</label><select id="returnAction" class="mt-1 w-full border rounded-xl px-3 py-2.5 bg-white"><option value="cancel_undelivered">Cancel Undelivered Items</option><option value="return_only" selected>Return Only / No Refund</option><option value="return_to_stock">Return to Stock</option><option value="damaged_return">Damaged / Defective Return</option></select><p class="mt-1 text-[11px] text-gray-600">For physical returns, choose Return to Stock or another normal return action. If the customer buys something else, create a separate new TK/RK invoice. Exchange is temporarily unavailable.</p></div>
      <div><label class="text-xs font-semibold">Reason</label><input id="returnReason" class="mt-1 w-full border rounded-xl px-3 py-2.5" placeholder="Changed model, wrong item, damaged..."></div>
      <div class="md:col-span-2 border-t pt-4"><div class="font-bold text-sm">Returned Items</div><div class="text-[11px] text-gray-600 mt-1">Use Cancel Undelivered Items only for goods never delivered. Approval applies the CN to source invoice balances and creates a Stock reservation release task; excess stays as customer credit. When a customer returns items and buys new products, record a Return/CN and a separate new sale. Exchange is temporarily disabled. <b>Handling</b> is per product: Return to Stock is marked <b>Pending Stock Receipt</b> until a separate warehouse receipt is recorded. CN creation does not increase stock.</div><div id="returnItemsArea" class="mt-3 rounded-xl border bg-gray-50 p-4 text-sm text-gray-800"><span class="text-gray-500">Select the original sale first.</span></div></div>
      <div class="md:col-span-2"><label class="text-xs font-semibold">CN Notes</label><textarea id="returnNotes" rows="3" class="mt-1 w-full border rounded-xl px-3 py-2.5" placeholder="Return details, replacement instruction, warehouse note..."></textarea></div>
      <div class="md:col-span-2 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-[11px] text-blue-700">Return value is calculated from the net sold value after applicable line and order discounts. Creating a CN does not change AR. Approving an undelivered cancellation applies its credit without changing deposits or payment history.</div>
      <button class="md:col-span-2 bg-[#211d18] text-white rounded-xl py-3 font-semibold">Create Credit Note</button>
    </form>`);
    document.getElementById('returnAction').onchange=async e=>{
      syncReturnDisposition(e.target.value);
      const primaryKey=document.getElementById('returnOrder')?.value||'';
      const primary=(window._returnableSalesOrders||[]).find(o=>o.order_id===primaryKey);
      if(primary?.source_kind==='sr_uninvoiced'&&e.target.value!=='cancel_undelivered'){
        document.getElementById('returnOrder').value='';
        document.getElementById('returnOrderSearch').value='';
        document.getElementById('returnAdditionalInvoicesArea').textContent='Choose an issued TK/RK invoice.';
      }else if(primary){
        renderAdditionalReturnInvoices(primary);
      }
      showReturnOrderSuggestions(document.getElementById('returnOrderSearch')?.value||'');
      await loadReturnableItemsMulti(selectedReturnOrderIds());
    };
    showReturnOrderSuggestions('');
    document.getElementById('salesReturnForm').onsubmit=saveSalesReturn;
    document.getElementById('salesReturnForm').dataset.cancellationRequestId=crypto.randomUUID();
  };

  function returnOrderLabel(o){
    return `${o.document_no||'Sale'} — ${o.customer_name||''} — ${fmtDate(o.order_date)}`;
  }

  function matchingReturnOrders(q){
    const s=String(q||'').trim().toLowerCase();
    const action=document.getElementById('returnAction')?.value||'return_only';
    const orders=(window._returnableSalesOrders||[]).filter(o=>action==='cancel_undelivered'||o.source_kind!=='sr_uninvoiced');
    if(!s)return orders.slice(0,30);
    return orders.filter(o=>{
      const hay=[o.document_no,o.customer_name,o.order_date,o.customer_code,o.source_kind]
        .filter(Boolean).join(' ').toLowerCase();
      return hay.includes(s);
    }).slice(0,30);
  }

  window.showReturnOrderSuggestions=function(q){
    const box=document.getElementById('returnOrderSuggestions');
    if(!box)return;
    const matches=matchingReturnOrders(q);
    box.innerHTML=matches.length?matches.map(o=>`
      <button type="button" class="w-full text-left px-4 py-3 border-b last:border-b-0 hover:bg-[#faf7f0]" onclick="chooseReturnOrder('${o.order_id}')">
        <div class="font-semibold text-sm">${esc(o.document_no||'Sale')} — ${esc(o.customer_name||'')}</div>
        <div class="text-[10px] text-gray-400 mt-0.5">${esc(fmtDate(o.order_date))}</div>
      </button>`).join(''):`<div class="px-4 py-3 text-sm text-gray-400">No matching returnable sale found.</div>`;
    box.classList.remove('hidden');
  };

  window.returnOrderSearchChanged=function(q){
    const hidden=document.getElementById('returnOrder');
    if(hidden)hidden.value='';
    const root=document.getElementById('returnItemsArea');
    const extra=document.getElementById('returnAdditionalInvoicesArea');
    const count=document.getElementById('returnInvoiceCount');
    if(root)root.innerHTML='Select one or more source invoices first.';
    if(extra)extra.innerHTML='Choose the first invoice above.';
    if(count)count.textContent='';
    showReturnOrderSuggestions(q);
  };

  window.chooseReturnOrder=async function(orderId){
    const order=(window._returnableSalesOrders||[]).find(o=>o.order_id===orderId);
    if(!order)return;
    if(order.source_kind==='sr_uninvoiced'&&document.getElementById('returnAction')?.value!=='cancel_undelivered'){
      return showToast('Use Cancel Undelivered Items for uninvoiced SR quantities.','err');
    }
    const hidden=document.getElementById('returnOrder');
    const input=document.getElementById('returnOrderSearch');
    const box=document.getElementById('returnOrderSuggestions');
    if(hidden)hidden.value=orderId;
    if(input)input.value=returnOrderLabel(order);
    if(box)box.classList.add('hidden');
    renderAdditionalReturnInvoices(order);
    await loadReturnableItemsMulti(selectedReturnOrderIds());
  };

  function selectedReturnOrderIds(){
    const primary=document.getElementById('returnOrder')?.value;
    const extras=[...document.querySelectorAll('.return-extra-invoice:checked')].map(x=>x.value);
    return [...new Set([primary,...extras].filter(Boolean))];
  }

  function renderAdditionalReturnInvoices(primary){
    const root=document.getElementById('returnAdditionalInvoicesArea');if(!root)return;
    const action=document.getElementById('returnAction')?.value||'return_only';
    const others=(window._returnableSalesOrders||[]).filter(o=>
      o.customer_id===primary.customer_id&&o.order_id!==primary.order_id&&
      (action==='cancel_undelivered'||o.source_kind!=='sr_uninvoiced'));
    root.innerHTML=`<div class="rounded-xl border border-amber-100 bg-amber-50/40 p-3 mb-2"><div class="text-[10px] uppercase font-bold text-amber-700">Primary Invoice</div><div class="font-semibold text-sm mt-1">${esc(primary.document_no||'Sale')} · ${esc(fmtDate(primary.order_date))}</div></div>`
      +(others.length?`<div class="grid sm:grid-cols-2 gap-2">${others.map(o=>`<label class="flex items-start gap-3 bg-white border rounded-xl p-3 cursor-pointer hover:border-amber-300"><input type="checkbox" class="return-extra-invoice mt-0.5 w-4 h-4" value="${o.order_id}" onchange="returnAdditionalInvoiceChanged()"><div><div class="font-semibold text-sm">${esc(o.document_no||'Sale')}</div><div class="text-[10px] text-gray-400 mt-0.5">${esc(fmtDate(o.order_date))}</div></div></label>`).join('')}</div>`:'<div class="text-xs text-gray-400">No other invoices for this customer.</div>');
    const count=document.getElementById('returnInvoiceCount');if(count)count.textContent='1 selected';
  }

  window.returnAdditionalInvoiceChanged=async function(){
    const ids=selectedReturnOrderIds();
    const count=document.getElementById('returnInvoiceCount');if(count)count.textContent=`${ids.length} selected`;
    await loadReturnableItemsMulti(ids);
  };

  // Keep all available return items readable. Selection changes the card
  // accent only; submission still includes only checked rows.
  window.returnItemSelectionChanged=function(checkbox){
    const row=checkbox?.closest('.sales-return-item');if(!row)return;
    const selected=!!checkbox.checked;
    row.classList.toggle('border-amber-400',selected);
    row.classList.toggle('bg-amber-50/30',selected);
    row.classList.toggle('ring-1',selected);
    row.classList.toggle('ring-amber-200',selected);
  };

  function syncReturnDisposition(action){
    const v=action==='return_to_stock'?'return_to_stock':action==='damaged_return'?'damaged_hold':'no_stock_action';
    document.querySelectorAll('.return-item-disposition').forEach(x=>{x.value=v;window.updateReturnHandlingHint(x)});
  }

  let returnItemsLoadVersion=0;
  async function loadReturnableItemsMulti(orderIds){
    const version=++returnItemsLoadVersion;
    const action=document.getElementById('returnAction')?.value||'return_only';
    const root=document.getElementById('returnItemsArea');if(!root)return;
    if(!orderIds?.length){root.innerHTML='Select one or more source invoices first.';return;}
    root.innerHTML='Loading items from selected invoices...';

    const results=await Promise.all(orderIds.map(async orderId=>{
      const order=(window._returnableSalesOrders||[]).find(o=>o.order_id===orderId);
      const res=order?await db.rpc('get_return_source_items',{
        p_source_kind:order.source_kind,p_source_id:order.source_id,p_action:action
      }):{data:[],error:{message:'Selected source is no longer available'}};

      return {order,res};
    }));

    if(version!==returnItemsLoadVersion)return;
    const failed=results.find(x=>x.res.error);
    if(failed){root.innerHTML=`<div class="text-red-500">${esc(failed.res.error.message)}</div>`;return;}

    const defaultDisp=action==='return_to_stock'?'return_to_stock':action==='damaged_return'?'damaged_hold':'no_stock_action';
    const groups=results.map(({order,res})=>({
      order,
      rows:(res.data||[]).filter(x=>Number(x.qty_available||0)>0)
    }));

    if(!groups.some(g=>g.rows.length)){
      root.innerHTML='<div class="text-amber-700">No quantity remains available for return on the selected invoices.</div>';
      return;
    }

    root.innerHTML=`<div class="grid gap-4">${groups.map(g=>`
      <div class="rounded-xl border bg-white overflow-hidden">
        <div class="px-4 py-3 bg-[#faf9f6] border-b flex items-center justify-between gap-3 text-gray-900">
          <div><div class="font-bold text-sm">${esc(g.order?.document_no||'Invoice')}</div><div class="text-[10px] text-gray-600">${esc(fmtDate(g.order?.order_date))}</div></div>
          <div class="text-[10px] text-gray-600">${g.rows.length} returnable item${g.rows.length===1?'':'s'}</div>
        </div>
        <div class="grid gap-2 p-3">
          ${g.rows.length?g.rows.map(x=>`<div class="sales-return-item bg-white text-gray-900 border border-gray-200 rounded-xl p-3 transition-colors" data-id="${x.sales_order_item_id}" data-order-id="${x.source_order_id||''}" data-source-invoice-part-id="${x.source_invoice_part_id||''}" data-max="${Number(x.qty_available||0)}">
            <div class="grid grid-cols-[30px_minmax(0,1fr)] lg:grid-cols-[30px_minmax(0,1.5fr)_100px_150px_170px] gap-3 items-center">
              <input type="checkbox" class="return-item-check w-4 h-4 accent-amber-600" aria-label="Select ${esc(x.item_name||'Item')} for return" onchange="returnItemSelectionChanged(this)">
              <div class="min-w-0"><div class="font-semibold text-sm text-gray-900 truncate">${esc(x.item_name||'Item')}</div><div class="text-[10px] text-gray-600">${esc(x.product_code||'')}${x.product_code?' • ':''}Sold ${Number(x.qty_sold||0)} • ${action==='cancel_undelivered'?'Unavailable':'Returned'} ${Number(x.qty_returned||0)} • Available ${Number(x.qty_available||0)}</div></div>
              <div><label class="text-[9px] uppercase font-bold text-gray-600">Qty</label><input type="number" min="1" max="${Number(x.qty_available||0)}" step="1" value="1" aria-label="Return quantity for ${esc(x.item_name||'Item')}" class="return-item-qty mt-1 w-full border border-gray-300 rounded-lg px-2 py-2 text-sm text-gray-900 bg-white"></div>
              <div><label class="text-[9px] uppercase font-bold text-gray-600">Condition</label><select aria-label="Condition of ${esc(x.item_name||'Item')}" class="return-item-condition mt-1 w-full border border-gray-300 rounded-lg px-2 py-2 bg-white text-gray-900 text-xs"><option value="good">Good</option><option value="damaged">Damaged</option><option value="defective">Defective</option><option value="other">Other</option></select></div>
              <div><label class="text-[9px] uppercase font-bold text-gray-600">Handling</label><select ${action==='cancel_undelivered'?'disabled':''} aria-label="Stock handling for ${esc(x.item_name||'Item')}" onchange="updateReturnHandlingHint(this)" class="return-item-disposition mt-1 w-full border border-gray-300 rounded-lg px-2 py-2 bg-white text-gray-900 text-xs"><option value="no_stock_action" ${defaultDisp==='no_stock_action'?'selected':''}>${action==='cancel_undelivered'?'Release Reservation':'No Stock Action'}</option><option value="return_to_stock" ${defaultDisp==='return_to_stock'?'selected':''}>Return to Stock</option><option value="damaged_hold" ${defaultDisp==='damaged_hold'?'selected':''}>Damaged Hold</option></select></div>
            </div>
            <div class="return-handling-hint text-[10px] text-gray-600 mt-2" aria-live="polite">${action==='cancel_undelivered'?'Cancellation · No physical receipt. Stock releases reservations after approval.':returnHandlingHint(defaultDisp)}</div>
            <input class="return-item-note mt-2 w-full border border-gray-300 rounded-lg px-3 py-2 text-xs text-gray-900 bg-white placeholder:text-gray-500" aria-label="Return note for ${esc(x.item_name||'Item')}" placeholder="Item return note (optional)">
          </div>`).join(''):`<div class="text-xs text-gray-500 p-2">No quantity remains available for return from this invoice.</div>`}
        </div>
      </div>`).join('')}</div>`;
  }

  async function saveSalesReturn(e){
    e.preventDefault();
    if(e.target.dataset.saving==='1')return;
    const orderIds=selectedReturnOrderIds();
    if(!orderIds.length)return showToast('Select at least one source invoice.','err');
    const selected=[...document.querySelectorAll('.sales-return-item')].filter(r=>r.querySelector('.return-item-check')?.checked);
    if(!selected.length)return showToast('Select at least one returned item.','err');
    const items=[];
    const usedOrderIds=[];
    for(const r of selected){
      const qty=Number(r.querySelector('.return-item-qty').value||0),max=Number(r.dataset.max||0);
      if(!Number.isFinite(qty)||!Number.isInteger(qty)||qty<=0||qty>max)return showToast(`Return quantity must be between 1 and ${max}.`,'err');
      if(r.dataset.orderId&&!usedOrderIds.includes(r.dataset.orderId))usedOrderIds.push(r.dataset.orderId);
      items.push({sales_order_item_id:r.dataset.id,source_invoice_part_id:r.dataset.sourceInvoicePartId||null,
        qty,condition:r.querySelector('.return-item-condition').value,
        disposition:r.querySelector('.return-item-disposition').value,
        notes:r.querySelector('.return-item-note').value.trim()||null});
    }
    if(!usedOrderIds.length)return showToast('Select returned items from at least one source invoice.','err');
    if(new Set(items.map(x=>x.sales_order_item_id)).size!==items.length)
      return showToast('The same SR product was issued on multiple TK/RK invoices. Create a separate CN for each invoice.','err');
    if(items.some(x=>x.disposition==='exchange'))return showToast('Exchange handling is temporarily disabled. Use Return/CN and a separate new TK/RK.','err');
    const btn=e.target.querySelector('button:not([type]),button[type="submit"]');if(btn){btn.disabled=true;btn.textContent='Creating CN...'}
    const action=document.getElementById('returnAction').value;
    if(action==='exchange')return showToast('Exchange is temporarily disabled. Use Return/CN and create a separate new TK/RK purchase.','err');
    const args={p_sales_order_ids:usedOrderIds,p_cn_no:document.getElementById('returnCnNo').value.trim()||null,p_return_date:document.getElementById('returnDate').value,p_reason:document.getElementById('returnReason').value.trim()||null,p_notes:document.getElementById('returnNotes').value.trim()||null,p_items:items};
    if(action==='cancel_undelivered')args.p_request_id=e.target.dataset.cancellationRequestId;
    else args.p_action=action;
    e.target.dataset.saving='1';
    let result;
    try{result=await db.rpc(action==='cancel_undelivered'?'create_undelivered_cancellation':'create_sales_return_multi',args)}
    catch(err){result={error:err}}
    e.target.dataset.saving='';
    const {data,error}=result;
    if(error){if(btn){btn.disabled=false;btn.textContent='Create Credit Note'}return showToast(error.message,'err')}
    const out=Array.isArray(data)?data[0]:data;closeModal();showToast(`${out?.cn_no||'Credit Note'} submitted for Manager/Admin approval from ${usedOrderIds.length} invoice${usedOrderIds.length===1?'':'s'}`);await renderReturnsPage();
  }

  window.viewSalesReturn=async function(id){
    const h=(window._visibleSalesReturns||[]).find(x=>x.return_id===id);
    const {data,error}=await db.rpc('get_sales_return_items_detail_v2',{p_return_id:id});if(error)return showToast(error.message,'err');
    const items=data||[];
    // Only offer receipt for CN lines with unrequested quantity. The warehouse
    // Approvals tab remains the main intake for Stock Controller accounts.
    const canReceive=typeof window.hasAppPermission==='function'
      ?window.hasAppPermission('inventory.operate')
      :['stock_controller','admin','super_admin'].includes(role());
    let receiptReady=new Set();
    if(canReceive){
      const receiptResult=await db.rpc('get_cn_stock_receipt_queue');
      if(!receiptResult.error&&Array.isArray(receiptResult.data)){
        receiptReady=new Set(receiptResult.data.filter(row=>
          String(row.return_id)===String(id)&&Number(row.available_to_request)>0&&!row.request_id
        ).map(row=>String(row.return_item_id)));
      }
    }
    openModal(h?.cn_no||'Credit Note',`<div class="space-y-4">
      <div class="grid grid-cols-2 lg:grid-cols-5 gap-3 rounded-xl border bg-[#faf9f6] p-4">
        <div><div class="text-[9px] uppercase font-bold text-gray-400">CN</div><div class="font-bold mt-1">${esc(h?.cn_no||'-')}</div></div>
        <div><div class="text-[9px] uppercase font-bold text-gray-400">Source Invoice(s)</div><div class="font-semibold mt-1">${esc(h?.original_document_no||'-')}</div></div>
        <div><div class="text-[9px] uppercase font-bold text-gray-400">Customer</div><div class="font-semibold mt-1">${esc(h?.customer_name||'-')}</div></div>
        <div><div class="text-[9px] uppercase font-bold text-gray-400">Return Date</div><div class="font-semibold mt-1">${esc(fmtDate(h?.return_date))}</div></div>
        <div><div class="text-[9px] uppercase font-bold text-gray-400">Status</div><div class="mt-1 flex flex-col items-start gap-1">${statusBadge(h?.status,h?.action)}${pendingReceiptBadge(id)}</div></div>
      </div>
      <div class="grid sm:grid-cols-2 gap-3"><div class="border rounded-xl p-3"><div class="text-[9px] uppercase font-bold text-gray-400">Action</div><div class="font-semibold mt-1">${esc(actionLabel(h?.action))}</div></div><div class="border rounded-xl p-3"><div class="text-[9px] uppercase font-bold text-gray-400">Net Return Value</div><div class="font-bold mt-1">${money(h?.return_value||0)}</div><div class="text-[9px] text-gray-400">After line + order discounts · no automatic refund</div></div></div>
      ${h?.reason?`<div class="border rounded-xl p-3"><div class="text-[9px] uppercase font-bold text-gray-400">Reason</div><div class="text-sm mt-1">${esc(h.reason)}</div></div>`:''}
      <div><div class="font-bold text-sm mb-2">Returned Items</div><div class="grid gap-2">${items.map(x=>{const gross=Number(x.qty||0)*Number(x.unit_price||0),net=Number(x.return_value||0),discount=Math.max(gross-net,0);return `<div class="border rounded-xl p-3 bg-white"><div class="flex flex-col md:flex-row md:justify-between gap-3"><div><div class="flex flex-wrap items-center gap-2"><div class="font-semibold">${esc(x.item_name||'Item')}</div>${x.source_document_no?`<span class="px-2 py-0.5 rounded-md border bg-gray-50 text-[9px] font-semibold text-gray-600">${esc(x.source_document_no)}</span>`:''}</div><div class="text-[10px] text-gray-600">${esc(x.product_code||'')}</div>${returnItemReceiptBadge(x,h?.status)}${receiptReady.has(String(x.return_item_id))?`<div class="mt-2"><button type="button" onclick="openCNStockReceiptForItem('${x.return_item_id}')" class="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">Receive Returned Items</button></div>`:''}${x.notes?`<div class="text-[10px] text-gray-500 mt-1">${esc(x.notes)}</div>`:''}</div><div class="flex flex-wrap gap-5"><div><div class="text-[9px] uppercase font-bold text-gray-400">Returned</div><b>${Number(x.qty||0)} of ${Number(x.qty_sold||0)}</b></div><div><div class="text-[9px] uppercase font-bold text-gray-400">Gross Value</div><b>${money(gross)}</b></div><div><div class="text-[9px] uppercase font-bold text-gray-400">Discount Applied</div><b class="text-amber-700">−${money(discount)}</b></div><div><div class="text-[9px] uppercase font-bold text-gray-400">Net Return Value</div><b>${money(net)}</b></div><div><div class="text-[9px] uppercase font-bold text-gray-400">Condition</div><b>${esc(conditionLabel(x.condition))}</b></div><div><div class="text-[9px] uppercase font-bold text-gray-400">Handling</div><b>${esc(dispositionLabel(x.disposition))}</b></div></div></div></div>`}).join('')}</div></div>
      ${h?.notes?`<div class="rounded-xl border bg-gray-50 p-3"><div class="text-[9px] uppercase font-bold text-gray-400">CN Notes</div><div class="text-sm mt-1">${esc(h.notes)}</div></div>`:''}
      <div class="rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-[11px] text-blue-700">${h?.action==='cancel_undelivered'?'This CN cancels undelivered items. Management approval applies invoice credit and creates a Release Reservation task for Stock. Excess stays as customer credit. Payments and physical stock are unchanged.':'This CN documents a physical return. Return-to-stock items remain pending until their warehouse stock receipt is posted and linked.'}</div>
      <div class="flex justify-end gap-2 flex-wrap">
        ${canEditCN()&&h?.status!=='cancelled'&&h?.action!=='exchange'?`<button onclick="openEditSalesReturn('${id}')" class="px-4 py-2 border border-amber-200 bg-amber-50 text-amber-800 rounded-lg text-xs font-semibold">Edit CN</button>`:''}
        ${canDeleteCN()?`<button onclick="deleteSalesReturn('${id}')" class="px-4 py-2 border border-red-200 bg-red-50 text-red-600 rounded-lg text-xs font-semibold">Delete CN</button>`:''}
      </div>
    </div>`);
  };

  window.openEditSalesReturn=async function(id){
    if(!canEditCN())return showToast('You do not have permission to edit Credit Notes.','err');
    const h=(window._visibleSalesReturns||[]).find(x=>x.return_id===id);
    if(!h)return showToast('Credit Note not found.','err');
    if(h.status==='cancelled')return showToast('Cancelled Credit Notes cannot be edited.','err');
    if(h.action==='exchange')return showToast('Existing Exchange CNs are locked for editing during the temporary pause. Their history is preserved.','err');

    const [detail,sourceLinks]=await Promise.all([
      db.rpc('get_sales_return_items_detail_v2',{p_return_id:id}),
      db.rpc('get_cn_return_item_sources',{p_return_id:id})
    ]);
    if(detail.error||sourceLinks.error)return showToast(detail.error?.message||sourceLinks.error?.message,'err');
    const items=detail.data||[];
    const sourceByItem=new Map((sourceLinks.data||[]).map(x=>[String(x.return_item_id),x.source_invoice_part_id||'']));
    if(items.some(x=>x.disposition==='exchange'))return showToast('This historical Exchange CN is locked for editing. Its history is preserved.','err');
    const condOptions=['good','damaged','defective','other'];
    const dispOptions=h.action==='cancel_undelivered'?['no_stock_action']:['no_stock_action','return_to_stock','damaged_hold'];

    openModal(`Edit ${h.cn_no||'Credit Note'}`,`
      <form id="editSalesReturnForm" class="grid md:grid-cols-2 gap-4">
        <div><label class="text-xs font-semibold">CN Number</label><input value="${esc(h.cn_no||'')}" disabled class="mt-1 w-full border rounded-xl px-3 py-2.5 bg-gray-50 text-gray-500"></div>
        <div><label class="text-xs font-semibold">Source Document(s)</label><input value="${esc(h.original_document_no||'')}" disabled class="mt-1 w-full border rounded-xl px-3 py-2.5 bg-gray-50 text-gray-500"></div>
        <div><label class="text-xs font-semibold">Return Date</label><input id="editReturnDate" type="date" value="${esc(h.return_date||today())}" class="mt-1 w-full border rounded-xl px-3 py-2.5"></div>
        <div><label class="text-xs font-semibold">Return Action</label><select id="editReturnAction" ${h.action==='cancel_undelivered'?'disabled':''} class="mt-1 w-full border rounded-xl px-3 py-2.5 bg-white">${h.action==='cancel_undelivered'?'<option value="cancel_undelivered" selected>Cancel Undelivered Items</option>':''}<option value="return_only" ${h.action==='return_only'?'selected':''}>Return Only / No Refund</option><option value="return_to_stock" ${h.action==='return_to_stock'?'selected':''}>Return to Stock</option><option value="damaged_return" ${h.action==='damaged_return'?'selected':''}>Damaged / Defective Return</option></select><p class="mt-1 text-[11px] text-gray-600">Overall customer return type; each item has separate Handling. No automatic stock movement.</p></div>
        <div class="md:col-span-2"><label class="text-xs font-semibold">Reason</label><input id="editReturnReason" value="${esc(h.reason||'')}" class="mt-1 w-full border rounded-xl px-3 py-2.5" placeholder="Reason for return"></div>

        <div class="md:col-span-2 border-t pt-4">
          <div class="font-bold text-sm">Returned Items</div>
          <div class="text-[10px] text-gray-400 mt-1">Change the returned quantity here. Example: if 3 were sold and only 1 came back, enter 1. Enter 0 to remove an item from this CN. Handling “Return to Stock” is a pending warehouse receipt instruction, not an inventory increase.</div>
          <div class="grid gap-2 mt-3">
            ${items.map(x=>`<div class="edit-return-item border rounded-xl p-3 bg-white" data-sales-order-item-id="${x.sales_order_item_id}" data-source-invoice-part-id="${sourceByItem.get(String(x.return_item_id))||''}" data-max="${Number(x.max_edit_qty||0)}">
              <div class="grid lg:grid-cols-[minmax(0,1.5fr)_110px_150px_180px] gap-3 items-end">
                <div><div class="flex flex-wrap items-center gap-2"><div class="font-semibold text-sm">${esc(x.item_name||'Item')}</div>${x.source_document_no?`<span class="px-2 py-0.5 rounded-md border bg-gray-50 text-[9px] font-semibold text-gray-600">${esc(x.source_document_no)}</span>`:''}</div><div class="text-[10px] text-gray-400">${esc(x.product_code||'')} · Sold ${Number(x.qty_sold||0)} · Other CN returns ${Number(x.qty_returned_other||0)} · Max for this CN ${Number(x.max_edit_qty||0)}</div></div>
                <div><label class="text-[9px] uppercase font-bold text-gray-400">Return Qty</label><input class="edit-return-qty mt-1 w-full border rounded-lg px-2 py-2" type="number" min="0" max="${Number(x.max_edit_qty||0)}" step="1" value="${Number(x.qty||0)}"></div>
                <div><label class="text-[9px] uppercase font-bold text-gray-400">Condition</label><select class="edit-return-condition mt-1 w-full border rounded-lg px-2 py-2 bg-white">${condOptions.map(v=>`<option value="${v}" ${x.condition===v?'selected':''}>${conditionLabel(v)}</option>`).join('')}</select></div>
                <div><label class="text-[9px] uppercase font-bold text-gray-400">Handling</label><select onchange="updateReturnHandlingHint(this)" class="edit-return-disposition mt-1 w-full border rounded-lg px-2 py-2 bg-white">${dispOptions.map(v=>`<option value="${v}" ${x.disposition===v?'selected':''}>${dispositionLabel(v)}</option>`).join('')}</select></div>
              </div>
              <div class="return-handling-hint text-[10px] text-gray-600 mt-2" aria-live="polite">${returnHandlingHint(x.disposition)}</div>
              <input class="edit-return-note mt-2 w-full border rounded-lg px-3 py-2 text-xs" value="${esc(x.notes||'')}" placeholder="Item return note (optional)">
            </div>`).join('')}
          </div>
        </div>

        <div class="md:col-span-2"><label class="text-xs font-semibold">CN Notes</label><textarea id="editReturnNotes" rows="3" class="mt-1 w-full border rounded-xl px-3 py-2.5">${esc(h.notes||'')}</textarea></div>
        <div class="md:col-span-2 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-[11px] text-blue-700">Editing the CN changes the return record only. It does not post a warehouse stock receipt or adjust payments / AR. Return-to-stock quantities stay pending until a linked stock receipt is posted.</div>
        <div class="md:col-span-2 flex justify-between gap-2 flex-wrap">
          ${canDeleteCN()?`<button type="button" onclick="deleteSalesReturn('${id}')" class="px-4 py-2 border border-red-200 bg-red-50 text-red-600 rounded-lg text-xs font-semibold">Delete CN</button>`:'<span></span>'}
          <div class="flex gap-2"><button type="button" onclick="closeModal()" class="px-4 py-2 border rounded-lg text-xs">Cancel</button><button class="px-5 py-2 bg-[#211d18] text-white rounded-lg text-xs font-semibold">Save CN Changes</button></div>
        </div>
      </form>`);

    document.getElementById('editSalesReturnForm').onsubmit=async e=>{
      e.preventDefault();
      const rows=[...document.querySelectorAll('.edit-return-item')];
      const payload=[];
      for(const r of rows){
        const qty=Number(r.querySelector('.edit-return-qty').value||0);
        const max=Number(r.dataset.max||0);
        if(qty<0||qty>max)return showToast(`Return quantity must be between 0 and ${max}.`,'err');
        payload.push({
          sales_order_item_id:r.dataset.salesOrderItemId,
          source_invoice_part_id:r.dataset.sourceInvoicePartId||null,
          qty,
          condition:r.querySelector('.edit-return-condition').value,
          disposition:r.querySelector('.edit-return-disposition').value,
          notes:r.querySelector('.edit-return-note').value.trim()||null
        });
      }
      if(!payload.some(x=>x.qty>0))return showToast('A Credit Note must contain at least one returned item.','err');
      if(payload.some(x=>x.disposition==='exchange')||document.getElementById('editReturnAction').value==='exchange')return showToast('Exchange is temporarily disabled. Use Return/CN and a separate new TK/RK.','err');
      const btn=e.target.querySelector('button[type="submit"]');if(btn){btn.disabled=true;btn.textContent='Saving...'}
      const res=await db.rpc('update_sales_return',{
        p_return_id:id,
        p_return_date:document.getElementById('editReturnDate').value,
        p_action:document.getElementById('editReturnAction').value,
        p_reason:document.getElementById('editReturnReason').value.trim()||null,
        p_notes:document.getElementById('editReturnNotes').value.trim()||null,
        p_items:payload
      });
      if(res.error){if(btn){btn.disabled=false;btn.textContent='Save CN Changes'}return showToast(res.error.message,'err')}
      closeModal();showToast('Credit Note updated');await renderReturnsPage();
    };
  };

  window.deleteSalesReturn=async function(id){
    if(!canDeleteCN())return showToast('Only Admin or Super Admin can delete a Credit Note.','err');
    const h=(window._visibleSalesReturns||[]).find(x=>x.return_id===id);
    const label=h?.cn_no||'this Credit Note';
    if(!confirm(`Delete ${label}?\n\nThis removes the CN and its returned-item records only. The original sale, products and payments remain unchanged. Returned quantities from this CN become available to return again.\n\nThis cannot be undone.`))return;
    const {data,error}=await db.rpc('delete_sales_return',{p_return_id:id});
    if(error)return showToast(error.message,'err');
    closeModal();showToast(`${data||label} deleted`);await renderReturnsPage();
  };

  window.setSalesReturnStatus=async function(id,status){
    const msg=status==='received'?'Mark this CN as physically received?':'Cancel this Credit Note?';if(!confirm(msg))return;
    const {error}=await db.rpc('update_sales_return_status',{p_return_id:id,p_status:status});if(error)return showToast(error.message,'err');
    showToast(status==='received'?'Return marked as received':'Credit Note cancelled');await renderReturnsPage();
  };

  // Re-render navigation now that navItems includes Returns / CN.
  try{if(state?.profile)renderNav()}catch(_e){}
})();
