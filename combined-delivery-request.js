/* One DO number, with the original invoice reference on each line. */
(function(){
  'use strict';
  let busy=false;
  function esc(value){
    return String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  }

  window.openCombinedDeliveryRequest=function(){
    if(!['sales','manager','admin','super_admin'].includes(String(state?.profile?.role||'')))return showToast('Sales or Management access required.','err');
    openModal('Request one DO for multiple invoices',`
      <form id="combinedDoForm" class="space-y-3">
        <p class="text-xs text-gray-600">Use issued invoices for the same customer, issuing company and address. Each item stays linked to its invoice.</p>
        <label class="block text-xs font-semibold">Invoice numbers (comma, space or new line)
          <textarea id="combinedDoNumbers" class="w-full border rounded p-2" required></textarea>
        </label>
        <button id="combinedDoLoad" type="button" class="px-4 py-2 border rounded">Load invoice items</button>
        <div id="combinedDoItems" class="space-y-2" aria-live="polite"></div>
        <label class="block text-xs font-semibold">Delivery date <input id="combinedDoDate" type="date" required class="border rounded p-2"></label>
        <label class="block text-xs font-semibold">Shared delivery address <input id="combinedDoAddress" required maxlength="500" class="w-full border rounded p-2"></label>
        <label class="block text-xs font-semibold">Note <input id="combinedDoNote" maxlength="500" class="w-full border rounded p-2"></label>
        <button id="combinedDoSubmit" type="submit" disabled class="px-4 py-2 bg-[#211d18] text-white rounded disabled:opacity-40">Submit one DO request</button>
      </form>`);
    const form=document.getElementById('combinedDoForm');
    const clientToken=crypto.randomUUID();
    const input=form.querySelector('#combinedDoNumbers'), load=form.querySelector('#combinedDoLoad');
    const list=form.querySelector('#combinedDoItems'), submit=form.querySelector('#combinedDoSubmit');
    let rows=[], generation=0, loadedSignature='';
    const docs=()=>[...new Set(input.value.trim().toUpperCase().split(/[\s,;]+/).filter(Boolean))].sort();
    input.addEventListener('input',()=>{generation++;rows=[];loadedSignature='';submit.disabled=true;list.textContent='Reload items after changing the invoice numbers.';});
    load.onclick=async()=>{
      const numbers=docs();
      if(numbers.length<2||numbers.length>10||numbers.some(s=>!/^(TK|RK)[-_]?[0-9]+([-_/][0-9]+)*$/.test(s)))return showToast('Enter 2–10 distinct TK/RK invoice numbers.','err');
      const epoch=++generation;
      load.disabled=true;submit.disabled=true;rows=[];list.textContent='Loading invoice items…';
      try{
        const all=await Promise.all(numbers.map(invoice=>db.rpc('get_combined_do_invoice_lines',{p_invoice_no:invoice})));
        if(epoch!==generation||!form.isConnected)return;
        if(all.some(x=>x.error))throw new Error(all.find(x=>x.error).error.message);
        let missing=[];
        rows=all.flatMap((res,i)=>{
          const good=(res.data||[]).filter(x=>Number(x.available_qty)>0);
          if(!good.length)missing.push(numbers[i]);
          return good;
        });
        if(missing.length)throw new Error('No requestable items found for: '+missing.join(', '));
        list.innerHTML=rows.map((x,i)=>`<label class="flex items-center gap-2 rounded border p-2 text-xs">
          <input type="checkbox" data-combined-index="${i}">
          <span class="flex-1"><b>${esc(x.invoice_no)}</b> · ${esc(x.product_code)} · ${esc(x.item_name)}</span>
          <span>Available: ${esc(x.available_qty)}</span>
          <input aria-label="Requested quantity" type="number" min="0.01" step="0.01" max="${esc(x.available_qty)}" value="${esc(x.available_qty)}" class="w-24 border rounded px-2 py-1">
        </label>`).join('');
        loadedSignature=numbers.join(',');
        submit.disabled=false;
      }catch(e){if(epoch===generation&&form.isConnected){rows=[];list.textContent=e.message||'Could not load items.';}}
      finally{load.disabled=false;}
    };
    form.onsubmit=async e=>{
      e.preventDefault();
      if(busy||!rows.length||loadedSignature!==docs().join(','))return;
      const lines=[...list.querySelectorAll('input[type=checkbox]:checked')].map(c=>{
        const x=rows[Number(c.dataset.combinedIndex)];
        return {row:x,qty:Number(c.closest('label').querySelector('input[type=number]').value)};
      });
      if(new Set(lines.map(y=>y.row.invoice_no)).size<2)return showToast('Select at least one item from two different invoices.','err');
      if(lines.some(y=>!Number.isFinite(y.qty)||y.qty<=0||y.qty>Number(y.row.available_qty)))return showToast('Check each requested quantity against what is available.','err');
      busy=true;submit.disabled=true;
      try{
        const resp=await db.rpc('submit_combined_delivery_request',{
          p_requested_delivery_date:form.querySelector('#combinedDoDate').value,
          p_delivery_address:form.querySelector('#combinedDoAddress').value.trim(),
          p_request_note:form.querySelector('#combinedDoNote').value.trim(),
          p_client_token:clientToken,
          p_items:lines.map(y=>({sales_order_item_id:y.row.sales_order_item_id,invoice_part_id:y.row.invoice_part_id,qty:y.qty}))
        });
        if(resp.error||!resp.data){
          if(resp.error?.code&&String(resp.status||'').startsWith('4')){
            showToast(resp.error.message||'The request was rejected.','err');
            submit.disabled=false;
          }else showToast('Request not confirmed. Check DO Requests before trying again.','err');
          return;
        }
        let number;
        try{const lookup=await db.rpc('get_delivery_order_number',{p_delivery_request_id:resp.data});number=lookup.data;}catch(_){}
        closeModal();
        showToast(number?'Combined DO '+number+' sent to Stock.':'Combined DO saved. Check DO Requests for the official number.');
      }catch(_){showToast('Request not confirmed. Check DO Requests before trying again.','err');}
      finally{busy=false;}
    };
  };
})();