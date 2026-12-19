// L'Imperial Sales + Order Tracking redesign
// Load AFTER app.js, product-admin.js, roles-access.js, roles-init.js, manager-rep-view.js.

(function () {
  const ui = {
    salesTab: 'invoices',
    salesStatus: 'active',
    salesSearch: '',
    salesDate: 'all',
    salesClass: 'all',
    salesRep: 'all',
    salesCustomer: 'all',
    salesBusiness: 'all',
    salesSort: 'newest',
    salesExpanded: new Set(),
    salesOrders: [],
    salesItems: [],
    trackingTab: 'timeline',
    trackingSearch: '',
    trackingOrders: [],
    trackingExpanded: new Set(),
    trackingPOItems: [],
    trackingPOStatus: 'all',
    trackingPOExpanded: new Set()
  };
  window.trackingRedesign = ui;
  const nextActionCache=new Map();
  let nextActionScope='';
  function salesNextActionKey(){
    return [state.user?.id||'',state.profile?.role||'',repContextId()||''].join('|');
  }
  function populateSalesNextActions(root){
    const integration=window.SalesNextAction;
    if(!integration||!state.user?.id)return;
    const scope=salesNextActionKey();
    if(nextActionScope!==scope){nextActionCache.clear();nextActionScope=scope}
    for(const panel of root.querySelectorAll('[data-sales-next-action]')){
      const o=ui.salesOrders.find(x=>String(x.id)===panel.dataset.salesNextAction);
      if(!o)continue;
      const cached=nextActionCache.get(o.id);
      const resolved=cached?.order===o&&Date.now()-cached.at<45000?cached:null;
      const inventoryOk=typeof window.hasAppPermission==='function'&&window.hasAppPermission('inventory.view')===true;
      let job=resolved?.job;
      if(!job){
        panel.innerHTML=integration.render(o,{delivery:null,payments:null});
        job=integration.load(db,o,inventoryOk).catch(()=>({delivery:null,payments:null}));
        nextActionCache.set(o.id,{order:o,at:Date.now(),job});
      }
      job.then(meta=>{
        if(!panel.isConnected||salesNextActionKey()!==scope||!ui.salesOrders.includes(o))return;
        panel.innerHTML=integration.render(o,meta);
        panel.removeAttribute('aria-busy');
      }).catch(()=>{
        if(!panel.isConnected||salesNextActionKey()!==scope)return;
        panel.textContent='Next Action is unavailable. Other invoice details are unaffected.';
        panel.removeAttribute('aria-busy');
      });
    }
  }

  function injectStyles() {
    if (document.getElementById('limperial-tracking-redesign-css')) return;
    const style = document.createElement('style');
    style.id = 'limperial-tracking-redesign-css';
    style.textContent = `
      .lr-shell{max-width:1500px;margin:0 auto}
      .lr-panel{background:#fff;border:1px solid #ece8e0;border-radius:18px;box-shadow:0 4px 16px rgba(31,25,18,.035)}
      .lr-kpi{background:#fff;border:1px solid #eee9e1;border-radius:16px;padding:18px;min-height:112px;position:relative;overflow:hidden}
      .lr-kpi:after{content:"";position:absolute;left:0;right:0;bottom:0;height:2px;background:var(--kpi-line,#d8d3ca)}
      .lr-kpi-label{font-size:10px;letter-spacing:.09em;text-transform:uppercase;font-weight:800;color:#71717a}
      .lr-kpi-value{font-size:27px;font-weight:800;line-height:1.15;margin-top:8px;color:#171717}
      .lr-kpi-sub{font-size:10px;color:#8b8b95;margin-top:7px}
      .lr-tabs{display:flex;gap:26px;border-bottom:1px solid #e5e7eb;overflow:auto}
      .lr-tab{white-space:nowrap;padding:13px 1px 11px;font-size:13px;font-weight:600;color:#9ca3af;border-bottom:2px solid transparent}
      .lr-tab.active{color:#151515;border-bottom-color:#151515}
      .lr-switch{display:inline-flex;background:#f7f5f1;border:1px solid #eee9e0;border-radius:10px;padding:3px}
      .lr-switch button{padding:8px 22px;border-radius:8px;font-size:12px;font-weight:700;color:#7c7c88}
      .lr-switch button.active{background:#fff;color:#b3871e;box-shadow:0 1px 4px rgba(0,0,0,.06)}
      .lr-input,.lr-select{width:100%;background:#fff;border:1px solid #e4e4e7;border-radius:10px;padding:10px 12px;font-size:12px;outline:none}
      .lr-input:focus,.lr-select:focus{border-color:#c8a64d;box-shadow:0 0 0 3px rgba(200,166,77,.11)}
      .lr-chip-row{display:flex;gap:5px;overflow:auto;padding-bottom:2px}
      .lr-chip{white-space:nowrap;padding:8px 14px;border-radius:9px;font-size:11px;color:#596173;border:1px solid transparent}
      .lr-chip.active{background:#fffaf0;color:#b3871e;border-color:#f1dfad;font-weight:700}
      .lr-summary{display:flex;gap:28px;flex-wrap:wrap;padding-top:13px;border-top:1px solid #eee9e0}
      .lr-summary-item{min-width:110px}
      .lr-summary-label{font-size:9px;font-weight:800;letter-spacing:.06em;color:#a1a1aa;text-transform:uppercase}
      .lr-summary-value{font-size:15px;font-weight:800;margin-top:3px}
      .lr-order-card{background:#fff;border:1px solid #ece8e0;border-radius:16px;box-shadow:0 3px 12px rgba(31,25,18,.025);overflow:hidden}
      .lr-order-main{padding:18px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:18px;align-items:center}
      .lr-badge{display:inline-flex;align-items:center;gap:4px;padding:4px 7px;border-radius:6px;font-size:9px;font-weight:800;letter-spacing:.03em;text-transform:uppercase;border:1px solid}
      .lr-badge-red{color:#ef4444;background:#fff5f5;border-color:#fecaca}
      .lr-badge-green{color:#15803d;background:#f0fdf4;border-color:#bbf7d0}
      .lr-badge-blue{color:#2563eb;background:#eff6ff;border-color:#bfdbfe}
      .lr-badge-amber{color:#b45309;background:#fffbeb;border-color:#fde68a}
      .lr-badge-gray{color:#52525b;background:#fafafa;border-color:#e4e4e7}
      .lr-money-label{font-size:9px;color:#a1a1aa;text-transform:uppercase;letter-spacing:.06em;font-weight:800}
      .lr-money{font-size:15px;font-weight:800}
      .lr-detail{border-top:1px solid #f0ede8;padding:14px 18px;background:#fff}
      .lr-item-row{display:grid;grid-template-columns:58px minmax(0,1fr) auto;gap:12px;align-items:center;padding:10px 0;border-bottom:1px solid #f3f1ed}
      .lr-item-row:last-child{border-bottom:0}
      .lr-thumb{width:58px;height:58px;border-radius:9px;background:#f4f4f5;overflow:hidden;display:flex;align-items:center;justify-content:center}
      .lr-board{display:grid;grid-template-columns:repeat(4,minmax(240px,1fr));gap:14px;overflow-x:auto;padding-bottom:5px}
      .lr-col{min-width:245px;background:#f8fafc;border:1px solid #e8edf2;border-radius:15px;overflow:hidden}
      .lr-col-head{padding:14px;border-bottom:1px solid #e8edf2;display:flex;justify-content:space-between;align-items:center;background:#fff}
      .lr-col-body{padding:10px;display:grid;gap:10px}
      .lr-track-card{background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:13px;box-shadow:0 2px 7px rgba(0,0,0,.025)}
      .lr-track-card:hover{border-color:#bfdbfe;box-shadow:0 4px 14px rgba(37,99,235,.08)}
      .lr-eta-line{position:relative;margin-left:20px;padding-left:30px;padding-bottom:22px;border-left:2px solid #e5e7eb}
      .lr-eta-line:before{content:"";position:absolute;width:12px;height:12px;background:#0ea5e9;border:3px solid #e0f2fe;border-radius:50%;left:-7px;top:8px}
      .lr-track-order{background:#fff;border:1px solid #e8e8eb;border-radius:14px;overflow:hidden}
      .lr-track-order.open{border-color:#93c5fd;box-shadow:0 4px 14px rgba(59,130,246,.06)}
      .lr-track-order-head{padding:16px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;cursor:pointer}
      .lr-track-item{display:grid;grid-template-columns:70px minmax(0,1fr);gap:14px;background:#fff;border:1px solid #eceef1;border-radius:13px;padding:14px}
      .lr-empty{padding:32px;text-align:center;color:#9ca3af;font-size:12px}
      @media(max-width:900px){
        .lr-order-main{grid-template-columns:1fr}
        .lr-order-main>div:last-child{text-align:left!important}
        .lr-board{grid-template-columns:repeat(4,270px)}
      }
      @media(max-width:640px){
        .lr-kpi-value{font-size:22px}
        .lr-switch{width:100%}.lr-switch button{flex:1}
        .lr-track-item{grid-template-columns:58px minmax(0,1fr)}
      }
    `;
    document.head.appendChild(style);
  }

  // Admin may operate invoices; Super Admin alone manages the review queue.
  function canOperateInvoice() {return ['admin','super_admin'].includes(state.profile?.role)}

  function roleCanSeeAllSales() {
    return ['super_admin','admin','manager'].includes(state.profile?.role);
  }

  function repContextActive() {
    return typeof managerRepActive === 'function' && managerRepActive();
  }

  function repContextId() {
    return repContextActive() && typeof managerRepId === 'function' ? managerRepId() : null;
  }

  function repContextBanner() {
    return repContextActive() && typeof managerRepBanner === 'function' ? managerRepBanner() : '';
  }

  function cleanStatus(v='') {
    return String(v||'').trim().toLowerCase().replace(/[\s-]+/g,'_');
  }

  function formatDate(v) {
    if (!v) return 'TBD';
    const d = new Date(v + (String(v).length <= 10 ? 'T00:00:00' : ''));
    if (Number.isNaN(d.getTime())) return String(v);
    return d.toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
  }

  function dateKey(v) {
    if (!v) return 'TBD';
    return String(v).slice(0,10);
  }

  function imageHtml(url, cls='w-full h-full object-cover') {
    const u = normalizeGoogleImageUrl ? normalizeGoogleImageUrl(url||'') : (url||'');
    if(!u) return `<div class="w-full h-full bg-gray-100 flex items-center justify-center text-[9px] text-gray-400">No image</div>`;
    return `<img src="${esc(u)}" class="${cls}" onerror="this.style.display='none';this.nextElementSibling.style.display='flex'"><div style="display:none" class="w-full h-full bg-gray-100 items-center justify-center text-[9px] text-gray-400">No image</div>`;
  }

  const displayRules=window.SalesTrackingDisplayRules;
  const isServiceLine=i=>displayRules?.isServiceLine(i)===true;
  const physicalStatus=i=>displayRules?.itemStatus(i)||'ordered';

  function salesStatusBadge(o) {
    const pay = cleanStatus(o.payment_status);
    const type = cleanStatus(o.order_type);
    const status = cleanStatus(o.status);
    if (status === 'cancelled') return `<span class="lr-badge lr-badge-gray">Cancelled</span>`;
    if (pay === 'paid') return `<span class="lr-badge lr-badge-green">Settled</span>`;
    if ((type === 'pre_order' || type === 'mixed') && !displayRules?.hasIssuedTkRk(o)) return `<span class="lr-badge lr-badge-blue">Pre-Order</span>`;
    if (Number(o.balance_due||0) > 0) return `<span class="lr-badge lr-badge-red">Balance Due</span>`;
    return `<span class="lr-badge lr-badge-amber">${esc(titleCase(status||'Active'))}</span>`;
  }

  function stageMeta(stage) {
    const map = {
      placed:{label:'Order Placed',dot:'#9ca3af',badge:'lr-badge-gray'},
      production:{label:'In Production',dot:'#f59e0b',badge:'lr-badge-amber'},
      shipping:{label:'Shipping',dot:'#3b82f6',badge:'lr-badge-blue'},
      completed:{label:'Arrived / Completed',dot:'#10b981',badge:'lr-badge-green'}
    };
    return map[stage] || map.placed;
  }

  function itemStage(item, order) {
    const t = Array.isArray(item.item_tracking) ? item.item_tracking[0] : item.item_tracking;
    const s = isServiceLine(item)?'':cleanStatus(physicalStatus(item));
    if (['delivered','ready','arrived','completed','paid'].includes(s)) return 'completed';
    if (['shipping','shipped','in_transit','transit'].includes(s)) return 'shipping';
    if (['production','in_production','processing','manufacturing'].includes(s)) return 'production';
    return 'placed';
  }

  function orderStage(order) {
    const items = order.items || [];
    if (!items.length) {
      const s = cleanStatus(order.status);
      if (['completed','paid'].includes(s)) return 'completed';
      if (['processing'].includes(s)) return 'production';
      return 'placed';
    }
    const stages = items.filter(i=>!isServiceLine(i)).map(i => itemStage(i,order));
    if(!stages.length)return 'placed';
    if (stages.every(s=>s==='completed')) return 'completed';
    if (stages.includes('shipping')) return 'shipping';
    if (stages.includes('production')) return 'production';
    if (stages.includes('completed')) return 'completed';
    return 'placed';
  }

  function itemEta(item) {
    const t = Array.isArray(item.item_tracking) ? item.item_tracking[0] : item.item_tracking;
    return t?.estimated_arrival || null;
  }

  function orderEta(order) {
    const dates = (order.items||[]).map(itemEta).filter(Boolean).sort();
    return dates[0] || null;
  }

  function repName(o) {
    return o.sales_rep_name_snapshot || o.rep_name || '';
  }

  function returnInfo(i){
    return i?.return_info||null;
  }

  function returnBadge(i){
    const r=returnInfo(i);
    if(!r||Number(r.qty_returned||0)<=0)return '';
    const returned=Number(r.qty_returned||0);
    const sold=Number(r.qty_sold||i.qty||0);
    const full=sold>0&&returned>=sold;
    const label=full?`Returned ${returned} of ${sold}`:`Partial Return ${returned} of ${sold}`;
    const cls=full?'border-red-200 bg-red-50 text-red-700':'border-amber-200 bg-amber-50 text-amber-800';
    const cn=r.cn_numbers?` · ${esc(r.cn_numbers)}`:'';
    return `<span class="inline-flex px-2 py-1 rounded-lg border text-[9px] font-bold ${cls}">↩ ${label}${cn}</span>`;
  }

  async function loadSalesTrackingData() {
    let summaryQ = db.from('sales_order_summary').select('*').order('created_at',{ascending:false});
    let ordersQ = db.from('sales_orders').select(`
      id,order_no,invoice_no,customer_id,sales_rep_id,sales_rep_name_snapshot,order_date,order_type,status,currency,order_discount,notes,created_at,updated_at,
      customers(id,name,customer_code,phone),
      sales_order_items(
        id,product_id,product_code_snapshot,item_name_snapshot,image_url_snapshot,qty,unit_price,discount_amount,line_total,source_type,line_kind,fulfillment_status,notes,
        item_tracking(status,estimated_arrival,actual_arrival,delivered_at),
        product_catalog(code,item_name,brand,class,image_url)
      )
    `).order('created_at',{ascending:false});

    if(repContextActive()){
      summaryQ = summaryQ.eq('sales_rep_id',repContextId());
      ordersQ = ordersQ.eq('sales_rep_id',repContextId());
    }

    const [sr,or,rr,linked,financialReturns,cnWorkflows] = await Promise.all([
      summaryQ,
      ordersQ,
      db.rpc('get_sales_tracking_return_summary'),
      db.rpc('get_visible_sr_split_invoice_list'),
      db.rpc('get_sales_tracking_return_financial_breakdown'),
      db.rpc('get_visible_cn_case_workflows')
    ]);
    if(sr.error) throw sr.error;
    if(or.error) throw or.error;
    if(rr.error) throw rr.error;

    const returnMap=new Map((rr.data||[]).map(x=>[x.sales_order_item_id,x]));
    if(financialReturns.error)console.warn('Invoice return financial breakdown unavailable:',financialReturns.error.message);
    const returnFinancialMap=new Map((financialReturns.data||[]).map(x=>[String(x.sales_order_id),x]));
    // Reuse the existing permission-checked CN workflow RPC. A recorded
    // return is not automatically a finance approval; status must be read.
    if(cnWorkflows.error)console.warn('CN financial decision status unavailable:',cnWorkflows.error.message);
    const visibleCNs=Array.isArray(cnWorkflows.data)?cnWorkflows.data:[];
    const caseByCN=new Map(visibleCNs.map(c=>[String(c.cn_no||'').trim().toUpperCase(),c]));
    // Original SR remains the single accounting record. Invoice aliases are display/search metadata.
    if(linked.error)console.warn('TK/RK reference lookup:',linked.error.message);
    const splitBySr=new Map((Array.isArray(linked.data)?linked.data:[]).map(x=>[String(x.sr_id),x]));
    const detailMap = new Map((or.data||[]).map(o=>[o.id,o]));
    const merged = (sr.data||[]).map(s => {
      const d = detailMap.get(s.id) || {};
      const items = (d.sales_order_items || []).map(i=>({
        ...i,
        return_info:returnMap.get(i.id)||null
      }));
      const split=splitBySr.get(String(s.id))||null;
      const finance=financialReturns.error?null:(returnFinancialMap.get(String(s.id))||{recorded_return_value:0,received_return_value:0,cn_count:0,cn_numbers:''});
      const associatedCNs=String(finance?.cn_numbers||'').split(',').map(x=>x.trim().toUpperCase()).filter(Boolean);
      const financeCases=associatedCNs.map(no=>caseByCN.get(no)).filter(Boolean);
      const legacy=String(s.sales_invoice_no||'').trim();
      const docs=[
        ...(legacy?[{invoice_no:legacy,type:legacy.slice(0,2).toUpperCase(),status:'issued',kind:'legacy'}]:[]),
        ...(split?.issued_numbers||[]).map(x=>({
          invoice_no:String(x.no||''),type:String(x.no||'').slice(0,2).toUpperCase(),
          status:'issued',kind:'linked',invoice_total:Number(x.total||0)
        })).filter(x=>x.invoice_no && x.invoice_no.toUpperCase()!==legacy.toUpperCase())
      ];
      return {
        ...s,
        ...d,
        return_financial:finance,
        return_cn_cases:financeCases,
        return_workflows_available:!cnWorkflows.error&&Array.isArray(cnWorkflows.data),
        linked_documents:docs,
        linked_issued_count:docs.length,
        linked_pending_count:Number(split?.pending_count||0),
        linked_fully_issued:!!legacy||!!(split&&Number(split.total_qty)>0&&
          Number(split.issued_qty)>=Number(split.total_qty)&&!Number(split.pending_qty)),
        customer_name: s.customer_name || d.customers?.name || '',
        customer_code: d.customers?.customer_code || '',
        customer_phone: d.customers?.phone || '',
        items
      };
    });

    // Preserve the original SR in history, but reconcile its financial
    // contribution when a TK/RK counterpart has been issued and is visible.
    let reconciled=merged;
    try{
      const portfolio=await window.CustomerSrFinancials.load(db,merged,Array.isArray(linked.data)?linked.data:[]);
      reconciled=portfolio.rows;
    }catch(err){console.warn('Tracking SR financial reconciliation unavailable:',err?.message||err);}
    // Identify pre-existing standalone TK/RK copies of officially issued SR
    // invoices. Keep them visible (some hold real DO/stock history), but make
    // their relationship and cash-reconciliation risk unmistakable.
    const srById=new Map(reconciled.map(o=>[String(o.id),o]));
    const linkedInvoiceOwners=new Map();
    (Array.isArray(linked.data)?linked.data:[]).forEach(x=>{
      const sr=srById.get(String(x.sr_id));
      if(!sr)return;
      (x.issued_numbers||[]).forEach(i=>{
        const doc=String(i.no||'').trim().toUpperCase();
        if(doc)linkedInvoiceOwners.set(String(sr.customer_id||'')+'::'+doc,sr);
      });
    });
    reconciled.forEach(o=>{
      if(o.is_consolidated_duplicate&&o.consolidated_sr_id){
        const canonical=srById.get(String(o.consolidated_sr_id));
        if(canonical){
          if(!canonical._consolidatedIssuedTkDocs)canonical._consolidatedIssuedTkDocs=[];
          canonical._consolidatedIssuedTkDocs.push(String(o.sales_invoice_no||o.invoice_no||o.order_no||''));
        }
      }
      if(String(o.sales_flow_type||o.order_type||'')==='pre_order')return;
      const doc=String(o.sales_invoice_no||o.invoice_no||o.order_no||'').trim().toUpperCase();
      const sr=linkedInvoiceOwners.get(String(o.customer_id||'')+'::'+doc);
      if(sr&&sr.id!==o.id){
        o._legacySrInvoiceMirror={
          srId:sr.id,srNo:sr.sr_no||sr.order_no,
          srPaid:Number(sr.amount_paid||0),tkPaid:Number(o.amount_paid||0)
        };
      }
    });
    nextActionCache.clear();
    ui.salesOrders = reconciled;
    ui.salesItems = reconciled.flatMap(o => (o.items||[]).map(i=>({...i,order:o})));
    return reconciled;
  }

  function salesFilterOptions() {
    const classes = new Set(), reps = new Set(), customers = new Map();
    ui.salesOrders.forEach(o=>{
      if(repName(o)) reps.add(repName(o));
      if(o.customer_id) customers.set(o.customer_id,o.customer_name||o.customers?.name||'Customer');
      (o.items||[]).forEach(i=>{
        const c = i.product_catalog?.class;
        if(c) classes.add(c);
      });
    });
    return {
      classes:[...classes].sort(),
      reps:[...reps].sort(),
      customers:[...customers.entries()].sort((a,b)=>a[1].localeCompare(b[1]))
    };
  }

  function withinDateFilter(dateStr, filter) {
    if(filter==='all' || !dateStr) return true;
    const d = new Date(dateStr+'T00:00:00');
    const now = new Date();
    const startMonth = new Date(now.getFullYear(),now.getMonth(),1);
    const startLast = new Date(now.getFullYear(),now.getMonth()-1,1);
    const endLast = new Date(now.getFullYear(),now.getMonth(),0,23,59,59);
    if(filter==='this_month') return d>=startMonth;
    if(filter==='last_month') return d>=startLast && d<=endLast;
    if(filter==='30') return d>=new Date(now.getTime()-30*86400000);
    if(filter==='90') return d>=new Date(now.getTime()-90*86400000);
    if(filter==='year') return d.getFullYear()===now.getFullYear();
    return true;
  }

  function orderMatchesStatus(o) {
    const status = ui.salesStatus;
    const items = o.items||[];
    if(status==='active') return cleanStatus(o.status)!=='cancelled';
    if(status==='uncleared') return Number(o.balance_due||0)>0 && cleanStatus(o.status)!=='cancelled';
    if(status==='preorder') return ['pre_order','mixed'].includes(cleanStatus(o.order_type)) && cleanStatus(o.status)!=='cancelled';
    if(status==='not_taken') return items.some(i=>!isServiceLine(i)&&physicalStatus(i)==='arrived');
    if(status==='taken_unpaid') return Number(o.balance_due||0)>0 && items.some(i=>!isServiceLine(i)&&physicalStatus(i)==='delivered');
    if(status==='settled') return cleanStatus(o.payment_status)==='paid';
    return true;
  }

  function salesBusinessCode(o){
    const doc=String(o.sales_invoice_no||o.linked_documents?.[0]?.invoice_no||o.invoice_no||o.order_no||'').toUpperCase();
    const type=String(o.sales_invoice_type||'').toUpperCase();
    if(type==='RK'||doc.startsWith('RK'))return 'RK';
    if(type==='TK'||doc.startsWith('TK'))return 'TK';
    return 'OTHER';
  }

  function orderMatchesBusinessFilter(o){
    const filter=ui.salesBusiness||'all';
    if(filter==='all')return true;
    if(filter==='PJ')return String(o.sales_category||'standard')==='project';
    if(filter==='RK'||filter==='TK')return salesBusinessCode(o)===filter||
      (o.linked_documents||[]).some(x=>x.type===filter&&x.status==='issued');
    if(filter==='OTHER')return salesBusinessCode(o)==='OTHER';
    return true;
  }

  function filteredSalesOrders() {
    const q = ui.salesSearch.toLowerCase().trim();
    let list = ui.salesOrders.filter(o=>{
      // Legacy TK copies remain archived in the database for audit, but the
      // SR → issued TK/RK is now the only active Sales Tracking transaction.
      if(o.is_consolidated_duplicate)return false;
      if(!withinDateFilter(o.order_date,ui.salesDate)) return false;
      if(window.salesTrackingPeriodMatch && !window.salesTrackingPeriodMatch(o.order_date)) return false;
      if(ui.salesRep!=='all' && repName(o)!==ui.salesRep) return false;
      if(ui.salesCustomer!=='all' && o.customer_id!==ui.salesCustomer) return false;
      if(!orderMatchesBusinessFilter(o)) return false;
      if(ui.salesClass!=='all' && !(o.items||[]).some(i=>i.product_catalog?.class===ui.salesClass)) return false;
      if(!orderMatchesStatus(o)) return false;
      if(q){
        const hay = [
          o.order_no,o.invoice_no,o.sr_no,o.sales_invoice_no,
          ...(o.linked_documents||[]).map(x=>x.invoice_no),
          o.customer_name,o.customer_code,o.customer_phone,o.status,o.order_type,
          salesBusinessCode(o),o.sales_category==='project'?'Project PJ':'Standard',
          ...(o.items||[]).flatMap(i=>[
            i.product_code_snapshot,i.item_name_snapshot,i.product_catalog?.brand,i.product_catalog?.class
          ])
        ].filter(Boolean).join(' ').toLowerCase();
        if(!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a,b)=>{
      if(ui.salesSort==='oldest') return String(a.order_date||'').localeCompare(String(b.order_date||''));
      if(ui.salesSort==='balance') return Number(b.balance_due||0)-Number(a.balance_due||0);
      if(ui.salesSort==='total') return Number(b.order_total||0)-Number(a.order_total||0);
      return String(b.order_date||'').localeCompare(String(a.order_date||''));
    });
    return list;
  }

  function salesKpis(orders) {
    const active = orders.filter(o=>cleanStatus(o.status)!=='cancelled'&&!o.is_consolidated_duplicate);
    const fin=(o,key,raw)=>Number(o._srFinancial?.[key]??o[raw]??0);
    const total = active.reduce((a,o)=>a+fin(o,'total','order_total'),0);
    const paid = active.reduce((a,o)=>a+fin(o,'received','amount_paid'),0);
    const balance = active.reduce((a,o)=>a+fin(o,'balance','balance_due'),0);
    const uncleared = active.filter(o=>fin(o,'balance','balance_due')>0.001);
    const readyItems = active.flatMap(o=>(o.items||[]).filter(i=>!isServiceLine(i)&&physicalStatus(i)==='arrived'));
    const readyQty = readyItems.reduce((a,i)=>a+Number(i.qty||0),0);
    const readyValue = readyItems.reduce((a,i)=>a+Number(i.line_total||0),0);
    // Fully issued SR invoices are AR, never pending pre-order balances.
    const pre = active.filter(o=>o._srFinancial
      ?o._srFinancial.pending
      :['pre_order','mixed'].includes(cleanStatus(o.order_type))&&!o.linked_fully_issued);
    const prePaid = pre.reduce((a,o)=>a+fin(o,'received','amount_paid'),0);
    const preBal = pre.reduce((a,o)=>a+fin(o,'balance','balance_due'),0);
    const preQty = pre.reduce((a,o)=>a+(o.items||[]).reduce((x,i)=>x+Number(i.qty||0),0),0);
    return {total,paid,balance,uncleared:uncleared.length,readyQty,readyValue,prePaid,preBal,preQty};
  }

  function invoiceItemSummary(o) {
    const items=o.items||[];
    if(!items.length) return 'No item detail';
    const names=items.slice(0,4).map(i=>i.product_code_snapshot||i.item_name_snapshot).filter(Boolean);
    return `${items.length} Item${items.length===1?'':'s'}: ${names.join(', ')}${items.length>4?'…':''}`;
  }

  function srTkRkLabel(o){
    const sr=String(o.sr_no||o.order_no||'').trim();
    const isSr=(o.sales_flow_type||o.order_type)==='pre_order'||sr.toUpperCase().startsWith('SR');
    if(!isSr)return String(o.sales_invoice_no||o.invoice_no||o.order_no||'Order');
    const docs=[o.sales_invoice_no,...(o.linked_documents||[]).filter(x=>x.status==='issued').map(x=>x.invoice_no)]
      .map(x=>String(x||'').trim()).filter(Boolean);
    const issued=[...new Map(docs.map(x=>[x.toUpperCase(),x])).values()];
    return sr+(issued.length?' → '+issued.join(' · '):'');
  }
  function hasOfficialDoInvoice(o){
    const flow=String(o.sales_flow_type||o.order_type||'').toLowerCase();
    const sr=String(o.sr_no||o.order_no||'').toUpperCase();
    const invoice=String(o.sales_invoice_no||o.invoice_no||o.order_no||'').trim().toUpperCase();
    return flow!=='pre_order'&&!sr.startsWith('SR')&&/^(TK|RK)[-_]?[0-9]/.test(invoice);
  }

  // Only display calculations: discount_amount is a LINE discount, not a
  // discount per piece. Final invoice total remains the stored order_total.
  function salesInvoiceItemPrice(i,currency){
    const p=window.InvoicePriceBreakdown.line(i);
    const hasDiscount=Number(p.discount||0)>0.001;
    return '<div class="text-xs sm:text-right sm:min-w-[205px] space-y-1">'+
      (p.fullUnit!==null
        ?'<div class="text-gray-500">Original unit: <b>'+money(p.fullUnit,currency)+'</b></div>'+
         '<div class="'+(hasDiscount?'line-through text-gray-400':'text-gray-500')+'">Full line: '+p.qty+' × '+money(p.fullUnit,currency)+' = '+money(p.fullTotal,currency)+'</div>'
        :'<div class="text-gray-400">Original unit price not recorded</div>')+
      (hasDiscount
        ?'<div class="font-semibold text-amber-700">Item discount: −'+money(p.discount,currency)+
          (p.discountPercent!==null?' ('+window.InvoicePriceBreakdown.percent(p.discountPercent)+')':'')+'</div>'
        :'<div class="text-gray-400">Item discount: '+(p.discountKnown?'0%':'Not recorded')+'</div>')+
      (p.finalUnit!==null?'<div class="text-gray-600">Unit after discount: <b>'+money(p.finalUnit,currency)+'</b></div>':'')+
      '<div class="font-bold text-green-700">After item discount: '+(p.finalTotal!==null?money(p.finalTotal,currency):'Not available')+'</div></div>';
  }
  function salesInvoicePriceSummary(o){
    const p=window.InvoicePriceBreakdown.invoice(o.items||[],o.order_discount,o.order_total);
    const currency=o.currency;
    const summaryRow=(label,value,style='')=>
      '<div class="flex justify-between gap-3"><span class="text-gray-600">'+label+'</span><b class="'+style+'">'+value+'</b></div>';
    return '<section class="mt-4 rounded-xl border border-[#e6dfd0] bg-[#fffcf6] p-3 text-xs">'+
      '<h4 class="text-sm font-bold mb-2">Price &amp; Discount Breakdown</h4>'+
      (p.complete
        ?summaryRow('Full price before discounts',money(p.original,currency))+
         summaryRow('Item discounts','−'+money(p.itemsDiscount,currency),'text-amber-700')+
         summaryRow('Subtotal after item discounts',money(p.afterItems,currency))
        :'<div class="text-gray-500 mb-2">Original item prices are incomplete. Only recorded amounts are displayed.</div>')+
      summaryRow('Additional invoice discount',p.orderDiscount>0?'−'+money(p.orderDiscount,currency):'None',p.orderDiscount>0?'text-amber-700':'')+
      (p.adjustment!==null&&Math.abs(p.adjustment)>0.01
        ?summaryRow('Other recorded adjustment',((p.adjustment<0?'−':'+')+money(Math.abs(p.adjustment),currency)),'text-amber-700'):'')+
      '<div class="border-t border-[#e6dfd0] mt-2 pt-2">'+summaryRow('Final recorded total',money(p.finalTotal,currency),'text-green-700 text-sm')+'</div>'+
      '<p class="text-[10px] text-gray-500 mt-2">Item discounts apply to the full quantity of each line. Any additional invoice discount is separate.</p>'+
    '</section>';
  }


  function salesInvoiceReturnBalanceSummary(o){
    // Only approved credit ALLOCATED to this invoice reduces its saved AR.
    // A recorded CN value is informational, never subtracted from AR twice.
    const rf=o.return_financial;
    const m=v=>money(Number(v||0),o.currency);
    const row=(label,value,style='')=>
      '<div class="flex justify-between items-baseline gap-3 py-0.5"><span class="text-gray-600">'+label+'</span><b class="'+style+'">'+value+'</b></div>';
    const returnValue=rf?Number(rf.recorded_return_value||0):null;
    const applied=Number(o.credit_applied||0);
    const ar=Number(o.balance_due||0);
    const beforeCredit=Number(o.gross_balance_due??Math.max(0,Number(o.order_total||0)-Number(o.amount_paid||0)));
    const cnCount=Number(rf?.cn_count||0);
    const cases=Array.isArray(o.return_cn_cases)?o.return_cn_cases:[];
    // Don't infer approval from a zero-dollar credit. A CN may be pending,
    // declined, or its credit may have been allocated to another invoice.
    const decision=!rf?'Status unavailable':cnCount===0?'Not applicable'
      :cases.length<cnCount?'Status unavailable'
      :cases.some(c=>c.approval_status==='pending')?'CN approval pending'
      :cases.some(c=>c.financial_decision==='pending')?'Pending'
      :cases.every(c=>c.financial_decision==='no_credit')?'No customer credit'
      :cases.every(c=>c.financial_decision==='credit_ar')?'Customer credit approved'
      :'Multiple CN decisions';
    const pending=decision==='Pending'||decision==='CN approval pending';
    const projectedCredit=(cnCount===1&&pending&&applied<=0&&Number(returnValue)>0)
      ?window.CnArPreview?.calculate({
        invoiceTotal:o.order_total,
        paymentsReceived:o.amount_paid,
        otherCreditApplied:o.credit_applied,
        netReturnValue:returnValue
      }):null;
    return '<section class="mt-3 rounded-xl border border-blue-100 bg-blue-50/40 p-3 text-xs">'+
      '<div class="flex flex-wrap items-center justify-between gap-2 mb-2"><h4 class="text-sm font-bold text-blue-950">Return / CN &amp; AR Breakdown</h4>'+
        (cnCount?'<span class="text-[10px] font-semibold text-blue-700">'+cnCount+' recorded CN'+(cnCount===1?'':'s')+'</span>':'')+'</div>'+
      row('Original invoice amount',m(o.order_total))+
      row('Actual payments / deposits','−'+m(o.amount_paid),'text-green-700')+
      row('AR before customer credit',m(beforeCredit))+
      ((cnCount||!rf)?row('Return value (reference only)',returnValue===null?'Unavailable':m(returnValue)+' <span class="font-normal text-[10px] text-amber-700">(not deducted)</span>','text-amber-700'):'')+
      ((cnCount||!rf)?row('Financial decision',esc(decision),pending?'text-amber-700':'text-blue-700'):'')+
      row('Approved credit applied to this invoice',applied>0?'−'+m(applied):m(0),'text-blue-700')+
      '<div class="border-t border-blue-200 mt-2 pt-2">'+row('Current AR / Balance Due',m(ar),ar>0?'text-red-600 text-sm':'text-green-700 text-sm')+'</div>'+
      (projectedCredit?'<div class="mt-2 p-2 rounded-lg border border-amber-200 bg-amber-50 text-[11px] text-amber-900">'+
         '<b>If this return credit is approved (estimate only):</b> Invoice after return '+m(projectedCredit.invoiceAfterReturn)+
         ' · Expected outstanding AR '+m(projectedCredit.projectedAR)+
         ' · Potential excess customer credit '+m(projectedCredit.creditRemaining)+
         '. Existing balance will not change until financial approval; credit could also be applied to other outstanding invoices.'+
       '</div>':'')+
      (rf?.cn_numbers?'<div class="text-[10px] text-gray-500 mt-1">CN: '+esc(rf.cn_numbers)+'</div>':'')+
      '<p class="text-[10px] text-gray-500 mt-2">'+
        (pending?'The CN has not completed all approval/financial steps. ':'')+
        'The return value is for reference and is NOT deducted from AR. Only approved customer credit actually applied to this invoice reduces its balance. Credit from a CN may be used on another outstanding invoice. Actual cash payments are unchanged.</p>'+
      '</section>';
  }

  function invoiceCard(o) {
    const open = ui.salesExpanded.has(o.id);
    const items = o.items||[];
    return `
      <div class="lr-order-card" id="sales-order-${o.id}">
        <div class="lr-order-main">
          <div class="min-w-0 flex gap-3">
            <button onclick="toggleSalesInvoice('${o.id}')" class="shrink-0 w-9 h-9 rounded-lg border bg-[#fffdf9] flex items-center justify-center text-[#b3871e]">▤</button>
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <button onclick="toggleSalesInvoice('${o.id}')" class="font-extrabold text-[14px] hover:text-[#b3871e]">${esc(srTkRkLabel(o))}</button>
                ${salesStatusBadge(o)}
                ${o._consolidatedIssuedTkDocs?.length?'<span class="lr-badge lr-badge-blue">Main SR → issued '+esc(o._consolidatedIssuedTkDocs.join(' · '))+'</span>':''}
                ${o._legacySrInvoiceMirror?'<span class="lr-badge lr-badge-amber">Historical duplicate TK · linked '+esc(o._legacySrInvoiceMirror.srNo)+'</span>':''}
                ${o.sales_category==='project'?'<span class="lr-badge lr-badge-blue">PJ · Project</span>':''}
                ${items.some(i=>Number(returnInfo(i)?.qty_returned||0)>0)?`<span class="lr-badge lr-badge-amber">↩ Return Recorded</span>`:''}
                ${repName(o)?`<span class="lr-badge lr-badge-gray">▣ ${esc(repName(o))}</span>`:''}
              </div>
              <div class="flex flex-wrap items-center gap-2 mt-1">
                <div class="font-serif text-[16px] font-bold truncate">${esc(o.customer_name||'Customer')}</div>
                ${o.customer_phone?`<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border bg-gray-50 text-[10px] text-gray-600 whitespace-nowrap">☎ ${esc(o.customer_phone)}</span>`:''}
              </div>
              <div class="text-[10px] text-gray-400 mt-1 truncate">◇ ${esc(invoiceItemSummary(o))}</div>
              ${o._legacySrInvoiceMirror?'<div class="mt-1.5 rounded-lg bg-amber-50 border border-amber-200 p-2 text-[10px] text-amber-900"><b>Existing issued SR invoice:</b> '+esc(o._legacySrInvoiceMirror.srNo)+' → '+esc(o.sales_invoice_no||o.invoice_no||o.order_no)+'. This separately created TK is retained for delivery/stock audit. <b>Do not delete or release stock again.</b> SR recorded '+money(o._legacySrInvoiceMirror.srPaid)+' and this TK recorded '+money(o._legacySrInvoiceMirror.tkPaid)+' in payments; verify cash evidence before treating them as separate receipts. <button type="button" class="underline font-bold" onclick="event.stopPropagation();openSrInvoiceOverview(\''+esc(o._legacySrInvoiceMirror.srId)+'\')">Open original SR invoice</button></div>':''}
            </div>
          </div>
          <div class="grid grid-cols-2 gap-7 text-right min-w-[245px]">
            <div>
              <div class="lr-money-label">${['pre_order','mixed'].includes(cleanStatus(o.order_type))?'Deposit Paid':'Amount Paid'}</div>
              <div class="lr-money text-green-600">${money(o.amount_paid,o.currency)}</div>
            </div>
            <div>
              <div class="lr-money-label">${cleanStatus(o.payment_status)==='paid'?'Balance':'Active Balance'}</div>
              <div class="lr-money ${Number(o.balance_due||0)>0?'text-red-500':'text-green-600'}">${money(o.balance_due,o.currency)}</div>
              <button onclick="toggleSalesInvoice('${o.id}')" class="text-[10px] font-semibold text-[#b3871e] mt-1">${open?'Hide details ↑':'View details →'}</button>
            </div>
          </div>
        </div>
        ${open?`
          <div class="lr-detail">
            ${window.SalesNextAction?`<div data-sales-next-action="${esc(o.id)}" aria-busy="true" aria-live="polite" class="text-xs"><p class="p-3 text-gray-500">Checking next action…</p></div>`:''}
            <div class="grid sm:grid-cols-4 gap-3 mb-3 text-xs">
              <div><span class="text-gray-400">Order:</span><br><b>${esc(o.order_no||'-')}</b></div>
              <div><span class="text-gray-400">Date:</span><br><b>${esc(formatDate(o.order_date))}</b></div>
              <div><span class="text-gray-400">Type:</span><br><b>${esc(titleCase(o.order_type||'-'))}${o.sales_category==='project'?' · Project (PJ)':''}</b></div>
              <div><span class="text-gray-400">Total:</span><br><b>${money(o.order_total,o.currency)}</b></div>
            </div>
            ${(items.length?items.map(i=>`
              <div class="lr-item-row">
                <div class="lr-thumb">${imageHtml(i.image_url_snapshot||i.product_catalog?.image_url)}</div>
                <div class="min-w-0">
                  <div class="flex flex-wrap gap-2 items-center"><b>${esc(i.product_code_snapshot||'No Code')}</b>${!isServiceLine(i)?`<span class="lr-badge lr-badge-gray lr-fulfillment-badge">${esc(titleCase(physicalStatus(i)))}</span>`:''}</div>
                  <div class="text-sm mt-0.5 truncate">${esc(i.item_name_snapshot||i.product_catalog?.item_name||'Item')}</div>
                  <div class="text-[10px] text-gray-400">${esc(i.product_catalog?.brand||'')} ${i.product_catalog?.class?'· '+esc(i.product_catalog.class):''}</div>
                  ${returnInfo(i)?`<div class="mt-1.5 flex flex-wrap items-center gap-2">${returnBadge(i)}<span class="text-[10px] text-gray-500">Remaining with customer: <b>${Number(returnInfo(i).remaining_with_customer||0)}</b></span></div>`:''}
                </div>
                ${salesInvoiceItemPrice(i,o.currency)}
              </div>`).join(''):`<div class="lr-empty">No line-item detail available.</div>`)}
            ${items.length?salesInvoicePriceSummary(o):''}
            ${salesInvoiceReturnBalanceSummary(o)}
            ${((['sales','manager','admin','super_admin'].includes(state.profile?.role)&&cleanStatus(o.status)!=='cancelled')||isSuper())?`
              <div class="mt-4 pt-4 border-t flex flex-wrap gap-2 justify-end">
                ${(['sales','manager','admin','super_admin'].includes(state.profile?.role)&&cleanStatus(o.status)!=='cancelled'&&hasOfficialDoInvoice(o))
                  ?`<button onclick="openExistingSalesDoRequest(\'${o.id}\')" class="px-3 py-2 border border-blue-200 bg-blue-50 text-blue-700 rounded-lg text-[10px] font-bold">▣ REQUEST DO</button>`
                  :''}
                ${canOperateInvoice()?`<button onclick="openSuperAdminInvoiceEdit(\'${o.id}\')" class="px-3 py-2 border border-[#d8c28a] bg-[#fffaf0] text-[#8a6a1f] rounded-lg text-[10px] font-bold">✎ EDIT INVOICE</button>
                <button onclick="openSuperAdminInvoiceDelete(\'${o.id}\')" class="px-3 py-2 border border-red-200 bg-red-50 text-red-700 rounded-lg text-[10px] font-bold">DELETE INVOICE</button>`:''}
              </div>`:'' }
          </div>`:'' }
      </div>`;
  }

  function salesItemCard(i) {
    const o=i.order;
    return `<div class="lr-track-item">
      <div class="lr-thumb" style="width:70px;height:70px">${imageHtml(i.image_url_snapshot||i.product_catalog?.image_url)}</div>
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <b>${esc(srTkRkLabel(o))}</b>
          <span class="font-bold">${Number(i.qty||0)}x</span>
          <span class="lr-badge lr-badge-gray">${esc(i.product_code_snapshot||'No Code')}</span>
          ${!isServiceLine(i)?`<span class="lr-badge lr-fulfillment-badge ${physicalStatus(i)==='delivered'?'lr-badge-green':physicalStatus(i)==='arrived'?'lr-badge-blue':'lr-badge-amber'}">${esc(titleCase(physicalStatus(i)))}</span>`:''}
          ${returnBadge(i)}
        </div>
        <div class="text-sm font-semibold mt-1">${esc(i.item_name_snapshot||i.product_catalog?.item_name||'Item')}</div>
        ${returnInfo(i)?`<div class="text-[10px] text-gray-500 mt-1">Sold ${Number(returnInfo(i).qty_sold||i.qty||0)} · Returned ${Number(returnInfo(i).qty_returned||0)} · Remaining with customer ${Number(returnInfo(i).remaining_with_customer||0)}</div>`:''}
        <div class="text-[11px] text-gray-400 mt-1">${esc(o.customer_name||'Customer')}${repName(o)?' · '+esc(repName(o)):''}</div>
      </div>
    </div>`;
  }

function invoiceById(id) {
  return ui.salesOrders.find(o=>o.id===id) || null;
}

window.existingSalesDoToggle=function(cb){
  const row=cb?.closest('[data-existing-do-row]');
  if(!row)return;
  const input=row.querySelector('.existing-do-qty');
  if(input){
    input.disabled=!cb.checked;
    input.classList.toggle('bg-gray-100',!cb.checked);
    if(cb.checked){
      const max=Number(input.dataset.max||0);
      const current=Number(input.value||0);
      input.value=String(current>0&&current<=max?current:max);
      input.focus();
      input.select?.();
    }
  }
};

window.openExistingSalesDoRequest=async function(orderId,{legacyInvoice=null}={}){
  // The new-order receipt may be opened immediately after navigation.
  // Refresh order details once if they have not reached this view yet.
  let o=invoiceById(orderId);
  if(!o){
    try{await loadSalesTrackingData();o=invoiceById(orderId);}catch(error){
      return showToast(error.message||'Could not refresh Sales Tracking.','err');
    }
  }
  if(!o)return showToast('Sales Order not found. Refresh Sales Tracking and try again.','err');
  if(!['sales','manager','admin','super_admin'].includes(state.profile?.role)){
    return showToast('Sales, Manager or Admin access required.','err');
  }
  if(cleanStatus(o.status)==='cancelled'){
    return showToast('Cancelled Sales Order cannot request delivery.','err');
  }
  if(!hasOfficialDoInvoice(o)&&!legacyInvoice){
    return showToast('Delivery Orders can only be requested from an official TK/RK invoice, not an SR.','err');
  }

  try{
    const sr=await db.rpc('get_sales_order_do_request_status',{p_sales_order_id:orderId});
    if(sr.error)throw sr.error;
    const rows=sr.data||[];
    const availableRows=rows.filter(x=>Number(x.available_do_qty||0)>0);

    const itemHtml=rows.length?rows.map(x=>{
      const available=Number(x.available_do_qty||0);
      const sold=Number(x.sold_qty||0);
      const requested=Number(x.requested_qty||0);
      const direct=Number(x.direct_delivered_qty||0)+Number(x.historical_delivered_qty||0);
      const cancelled=Number(x.cancelled_qty||0);
      const disabled=available<=0;
      const statusText=disabled?'No Qty Available':'Available '+available;
      return `<div data-existing-do-row class="rounded-xl border ${disabled?'bg-gray-50':'bg-white'} p-3">
        <div class="flex gap-3 items-start">
          <div class="w-14 h-14 rounded-xl overflow-hidden border bg-white shrink-0">${imageHtml(x.image_url||'')}</div>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap gap-2 items-center">
              <b class="text-xs text-[#a77d1a]">${esc(x.product_code||'No Code')}</b>
              <span class="lr-badge ${disabled?'lr-badge-gray':'lr-badge-blue'}">${esc(statusText)}</span>
            </div>
            <div class="text-sm font-semibold mt-1">${esc(x.item_name||'Item')}</div>
            <div class="text-[10px] text-gray-500 mt-1">Sold <b>${sold}</b> · Already DO Requested <b>${requested}</b>${direct>0?` · Already delivered outside DO <b>${direct}</b>`:''}${cancelled>0?` · Cancelled <b>${cancelled}</b>`:''}</div>
          </div>
        </div>
        <div class="mt-3 flex flex-wrap items-center justify-between gap-3">
          <label class="flex items-center gap-2 text-xs font-semibold ${disabled?'text-gray-400':'text-blue-800 cursor-pointer'}">
            <input type="checkbox" class="existing-do-check w-4 h-4" onchange="existingSalesDoToggle(this)" ${disabled?'disabled':''}>
            Request this item
          </label>
          <div class="flex items-center gap-2">
            <span class="text-[10px] text-gray-500">DO Qty</span>
            <input type="number" min="0.01" step="0.01" value="${available>0?available:0}" data-max="${available}" disabled class="existing-do-qty w-24 border rounded-lg px-2.5 py-2 text-xs bg-gray-100" data-item-id="${esc(x.sales_order_item_id)}">
          </div>
        </div>
      </div>`;
    }).join(''):'<div class="rounded-xl border bg-gray-50 p-5 text-center text-sm text-gray-400">No physical product items are available on this Sales Order.</div>';

    const invoiceLabel=legacyInvoice||o.sales_invoice_no||o.invoice_no||o.order_no||'Sales Order';
    openModal('Request Delivery Order · '+esc(invoiceLabel),`
      <form id="existingSalesDoForm" class="space-y-4">
        <div class="rounded-xl border border-blue-100 bg-blue-50 p-3 text-xs text-blue-800">
          <b>Create a new DO request from this existing Sales Order.</b> Only quantities not already requested, delivered outside a DO, or cancelled can be requested. The system generates an official DO number immediately (DOYYMM-NNN). Stock can use it when preparing the release.
        </div>
        <div class="rounded-xl border bg-[#fcfbf8] p-4">
          <div class="font-bold">${esc(invoiceLabel)}</div>
          <div class="text-xs text-gray-500 mt-1">${esc(o.customer_name||'Customer')}${o.customer_phone?' · '+esc(o.customer_phone):''}</div>
        </div>
        <div class="space-y-2">${itemHtml}</div>
        <div class="grid md:grid-cols-2 gap-3 border-t pt-4">
          <div><label for="existingDoRequestedDate" class="text-xs font-semibold">Requested Delivery Date <span class="text-red-600">*</span></label><input id="existingDoRequestedDate" type="date" required aria-label="Required requested delivery date" class="mt-1 w-full border rounded-xl px-3 py-2.5 bg-white"><div class="mt-1 text-[10px] text-red-600">Required before sending DO to Stock.</div></div>
          <div><label class="text-xs font-semibold">Delivery Address</label><input id="existingDoAddress" class="mt-1 w-full border rounded-xl px-3 py-2.5 bg-white" placeholder="Optional delivery address"></div>
          <div class="md:col-span-2"><label class="text-xs font-semibold">Delivery Note / Remark</label><textarea id="existingDoNote" rows="2" class="mt-1 w-full border rounded-xl px-3 py-2.5 bg-white" placeholder="Preferred time, access instructions, delivery note..."></textarea></div>
        </div>
        <button id="existingDoSubmit" ${availableRows.length?'':'disabled'} class="w-full bg-[#211d18] text-white rounded-xl py-3 font-semibold disabled:opacity-40">Submit DO Request</button>
      </form>
    `);

    document.getElementById('existingSalesDoForm').onsubmit=async e=>{
      e.preventDefault();
      const selected=[...document.querySelectorAll('[data-existing-do-row]')].map(row=>{
        const cb=row.querySelector('.existing-do-check');
        const input=row.querySelector('.existing-do-qty');
        if(!cb?.checked)return null;
        return {
          sales_order_item_id:input?.dataset.itemId||'',
          qty:Number(input?.value||0),
          max:Number(input?.dataset.max||0),
          input
        };
      }).filter(Boolean);

      if(!selected.length)return showToast('Select at least one product for the DO request.','err');
      const bad=selected.find(x=>!x.sales_order_item_id||x.qty<=0||x.qty>x.max+0.0001);
      if(bad){
        bad.input?.focus();
        return showToast('DO Qty must be greater than 0 and cannot exceed the available quantity.','err');
      }

      const dateInput=document.getElementById('existingDoRequestedDate');
      if(!dateInput?.value){
        dateInput?.focus();
        dateInput?.reportValidity?.();
        return showToast('Enter a Requested Delivery Date before submitting the DO.','err');
      }
      const btn=document.getElementById('existingDoSubmit');
      if(btn.disabled)return; // Blocks duplicate submissions.
      btn.disabled=true;btn.textContent='Submitting DO Request...';

      const rr=await db.rpc('submit_sales_delivery_request',{
        p_sales_order_id:orderId,
        p_requested_delivery_date:dateInput.value,
        p_delivery_address:document.getElementById('existingDoAddress')?.value.trim()||null,
        p_request_note:document.getElementById('existingDoNote')?.value.trim()||null,
        p_items:selected.map(x=>({sales_order_item_id:x.sales_order_item_id,qty:x.qty}))
      });

      if(rr.error){
        btn.disabled=false;btn.textContent='Submit DO Request';
        return showToast(rr.error.message,'err');
      }

      // Get the official number generated server-side in the same DO request.
      let assignedNo='';
      try{
        const lookup=await db.rpc('get_delivery_order_number',{p_delivery_request_id:rr.data});
        if(!lookup.error)assignedNo=String(lookup.data||'');
      }catch(_){}
      closeModal();
      showToast((assignedNo?'DO '+assignedNo+' created. ':'DO request created. ')+'Sent to Stock for '+selected.length+' item'+(selected.length===1?'':'s')+'.');
      await loadSalesTrackingData();
      ui.salesExpanded.add(orderId);
      renderSalesTrackingBody();
    };
  }catch(err){
    showToast(err.message||'Could not prepare the DO request.','err');
  }
};

function invoiceAdminStatusOptions(selected) {
  const values=['draft','confirmed','partially_paid','paid','processing','ready','completed','cancelled'];
  return values.map(v=>`<option value="${v}" ${cleanStatus(selected)===v?'selected':''}>${esc(titleCase(v))}</option>`).join('');
}

function invoiceAdminFulfillmentOptions(selected) {
  const values=['ordered','production','shipping','arrived','delivered'];
  const current=cleanStatus(selected);
  const canonical=current==='pending'||current==='reserved'?'ordered':current==='ready'?'arrived':current==='installed'?'delivered':current;
  const legacy=current==='cancelled'?'<option value="cancelled" selected disabled>Cancelled (historical)</option>':'';
  return legacy+values.map(v=>`<option value="${v}" ${canonical===v?'selected':''}>${esc(titleCase(v))}</option>`).join('');
}

function invoiceAdminItemEditor(item, currency) {
  const r=returnInfo(item);
  const returnLocked=Number(r?.qty_returned||0)>0;
  return `<div class="invoice-admin-item border rounded-xl p-3 bg-[#fffdf9]" data-id="${esc(item.id)}" data-return-locked="${returnLocked?'1':'0'}">
    <div class="flex flex-col md:flex-row md:items-start md:justify-between gap-2 mb-3">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <b class="text-sm">${esc(item.product_code_snapshot||'No Code')}</b>
          ${returnLocked?`<span class="lr-badge lr-badge-amber">Return/CN Locked</span>`:''}
        </div>
        <div class="text-xs text-gray-600 mt-1">${esc(item.item_name_snapshot||item.product_catalog?.item_name||'Item')}</div>
        <div class="text-[10px] text-gray-400 mt-1">Product/Code is fixed here to protect PO, delivery and return links.</div>
      </div>
      <div class="text-xs font-bold">${money(item.line_total,currency)}</div>
    </div>
    <div class="grid sm:grid-cols-2 lg:grid-cols-5 gap-2">
      <label class="text-[10px] font-bold text-gray-500">Qty
        <input class="invoice-admin-qty lr-input mt-1" type="number" min="0.01" step="0.01" value="${Number(item.qty||0)}" ${returnLocked?'disabled':''}>
      </label>
      <label class="text-[10px] font-bold text-gray-500">Unit Price
        <input class="invoice-admin-price lr-input mt-1" type="number" min="0" step="0.01" value="${Number(item.unit_price||0)}" ${returnLocked?'disabled':''}>
      </label>
      <label class="text-[10px] font-bold text-gray-500">Discount
        <input class="invoice-admin-discount lr-input mt-1" type="number" min="0" step="0.01" value="${Number(item.discount_amount||0)}" ${returnLocked?'disabled':''}>
      </label>
      <label class="text-[10px] font-bold text-gray-500">Source
        <select class="invoice-admin-source lr-select mt-1">
          <option value="stock" ${cleanStatus(item.source_type)==='stock'?'selected':''}>Stock</option>
          <option value="pre_order" ${cleanStatus(item.source_type)==='pre_order'?'selected':''}>Pre-Order</option>
        </select>
      </label>
      ${!isServiceLine(item)?`<label class="text-[10px] font-bold text-gray-500">Fulfillment
        <select class="invoice-admin-fulfillment lr-select mt-1">${invoiceAdminFulfillmentOptions(physicalStatus(item))}</select>
      </label>`:''}
    </div>
    <textarea class="invoice-admin-item-notes lr-input mt-2" rows="2" placeholder="Item notes">${esc(item.notes||'')}</textarea>
    ${returnLocked?`<div class="mt-2 text-[10px] text-amber-700 bg-amber-50 border border-amber-100 rounded-lg p-2">Quantity, unit price and discount are locked because this item already has a Return/Credit Note.</div>`:''}
  </div>`;
}

async function openSuperAdminInvoiceEdit(id) {
  if(!canOperateInvoice()) return showToast('Admin or Super Admin only','err');
  if(typeof window.openEditSalesOrder==='function') return window.openEditSalesOrder(id);
  const o=invoiceById(id);
  if(!o) return showToast('Invoice not found','err');

  let customers=[];
  try{
    const {data,error}=await db.from('customers').select('id,name,customer_code,active').order('name');
    if(error) throw error;
    customers=data||[];
  }catch(err){
    return showToast(err.message||'Could not load customers','err');
  }

  const currentCustomerExists=customers.some(c=>c.id===o.customer_id);
  if(!currentCustomerExists && o.customer_id){
    customers.unshift({id:o.customer_id,name:o.customer_name||'Current Customer',customer_code:o.customer_code||'',active:false});
  }

  openModal(`Edit Invoice · ${o.invoice_no||o.order_no||'Order'}`,`
    <form id="superAdminInvoiceEditForm" class="space-y-5">
      <div class="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        <b>Admin invoice correction.</b> Every save requires a reason and is recorded for Super Admin review.
      </div>

      <div class="grid md:grid-cols-2 xl:grid-cols-4 gap-3">
        <label class="text-xs font-semibold text-gray-600">Order No.
          <input id="invoiceAdminOrderNo" class="lr-input mt-1" required value="${esc(o.order_no||'')}">
        </label>
        <label class="text-xs font-semibold text-gray-600">Invoice No.
          <input id="invoiceAdminInvoiceNo" class="lr-input mt-1" value="${esc(o.invoice_no||'')}" placeholder="Optional">
        </label>
        <label class="text-xs font-semibold text-gray-600">Order Date
          <input id="invoiceAdminDate" type="date" class="lr-input mt-1" required value="${esc(String(o.order_date||'').slice(0,10))}">
        </label>
        <label class="text-xs font-semibold text-gray-600">Customer
          <select id="invoiceAdminCustomer" class="lr-select mt-1" required>
            ${customers.map(c=>`<option value="${esc(c.id)}" ${c.id===o.customer_id?'selected':''}>${esc(c.name||'Customer')}${c.customer_code?' · '+esc(c.customer_code):''}${c.active===false?' (Inactive)':''}</option>`).join('')}
          </select>
        </label>
        <label class="text-xs font-semibold text-gray-600">Order Type
          <select id="invoiceAdminType" class="lr-select mt-1">
            <option value="in_stock" ${cleanStatus(o.order_type)==='in_stock'?'selected':''}>In Stock</option>
            <option value="pre_order" ${cleanStatus(o.order_type)==='pre_order'?'selected':''}>Pre-Order</option>
            <option value="mixed" ${cleanStatus(o.order_type)==='mixed'?'selected':''}>Mixed</option>
          </select>
        </label>
        <label class="text-xs font-semibold text-gray-600">Status
          <select id="invoiceAdminStatus" class="lr-select mt-1">${invoiceAdminStatusOptions(o.status)}</select>
        </label>
        <label class="text-xs font-semibold text-gray-600">Order Discount
          <input id="invoiceAdminOrderDiscount" type="number" min="0" step="0.01" class="lr-input mt-1" value="${Number(o.order_discount||0)}">
        </label>
        <label class="text-xs font-semibold text-gray-600">Sales Rep
          <input class="lr-input mt-1 bg-gray-50" disabled value="${esc(repName(o)||'—')}">
        </label>
      </div>

      <label class="block text-xs font-semibold text-gray-600">Invoice / Order Notes
        <textarea id="invoiceAdminNotes" class="lr-input mt-1" rows="2">${esc(o.notes||'')}</textarea>
      </label>

      <div>
        <div class="flex items-end justify-between gap-3 mb-2">
          <div>
            <div class="font-bold text-sm">Invoice Items</div>
            <div class="text-[10px] text-gray-400">You can correct quantity, selling price, discount, source and fulfillment status.</div>
          </div>
          <span class="lr-badge lr-badge-gray">${(o.items||[]).length} item${(o.items||[]).length===1?'':'s'}</span>
        </div>
        <div class="space-y-3">
          ${(o.items||[]).map(i=>invoiceAdminItemEditor(i,o.currency)).join('')||'<div class="lr-empty">No invoice items.</div>'}
        </div>
      </div>

      <label class="block text-xs font-semibold text-gray-600">Reason for correction
        <textarea id="invoiceAdminReason" class="lr-input mt-1" rows="2" required placeholder="Example: Wrong invoice number / duplicate entry / incorrect quantity"></textarea>
      </label>

      <div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 border-t pt-4">
        <button type="button" onclick="closeModal()" class="px-4 py-2.5 border rounded-xl text-sm font-semibold">Cancel</button>
        <button id="invoiceAdminSaveBtn" class="px-5 py-2.5 bg-[#211d18] text-white rounded-xl text-sm font-semibold">Save Invoice Changes</button>
      </div>
    </form>
  `);

  document.getElementById('superAdminInvoiceEditForm').onsubmit=e=>saveSuperAdminInvoiceEdit(e,id);
}

async function saveSuperAdminInvoiceEdit(e,id) {
  e.preventDefault();
  if(!canOperateInvoice()) return showToast('Admin or Super Admin only','err');

  const btn=document.getElementById('invoiceAdminSaveBtn');
  const itemRows=[...document.querySelectorAll('.invoice-admin-item')];
  const originalItems=invoiceById(id)?.items||[];
  const items=itemRows.map(row=>({
    id:row.dataset.id,
    qty:Number(row.querySelector('.invoice-admin-qty')?.value||0),
    unit_price:Number(row.querySelector('.invoice-admin-price')?.value||0),
    discount_amount:Number(row.querySelector('.invoice-admin-discount')?.value||0),
    source_type:row.querySelector('.invoice-admin-source')?.value||'stock',
    fulfillment_status:row.querySelector('.invoice-admin-fulfillment')?.value||originalItems.find(x=>String(x.id)===String(row.dataset.id))?.fulfillment_status||'ordered',
    notes:row.querySelector('.invoice-admin-item-notes')?.value||''
  }));

  const order={
    order_no:document.getElementById('invoiceAdminOrderNo').value.trim(),
    invoice_no:document.getElementById('invoiceAdminInvoiceNo').value.trim(),
    customer_id:document.getElementById('invoiceAdminCustomer').value,
    order_date:document.getElementById('invoiceAdminDate').value,
    order_type:document.getElementById('invoiceAdminType').value,
    status:document.getElementById('invoiceAdminStatus').value,
    order_discount:Number(document.getElementById('invoiceAdminOrderDiscount').value||0),
    notes:document.getElementById('invoiceAdminNotes').value
  };
  const reason=document.getElementById('invoiceAdminReason').value.trim();

  if(!order.order_no || !order.order_date || !order.customer_id || !reason){
    return showToast('Complete the required fields and correction reason.','err');
  }

  btn.disabled=true;
  btn.textContent='Saving...';
  try{
    const {data,error}=await db.rpc('super_admin_update_sales_invoice',{
      p_order_id:id,
      p_order:order,
      p_items:items,
      p_reason:reason
    });
    if(error) throw error;
    closeModal();
    showToast('Invoice updated successfully');
    await loadSalesTrackingData();
    ui.salesExpanded.add(id);
    renderSalesTrackingBody();
  }catch(err){
    showToast(err.message||'Could not update invoice','err');
    btn.disabled=false;
    btn.textContent='Save Invoice Changes';
  }
}

async function openSuperAdminInvoiceDelete(id) {
  if(!canOperateInvoice()) return showToast('Admin or Super Admin only','err');
  const o=invoiceById(id);
  if(!o) return showToast('Invoice not found','err');

  let paymentCount=0;
  let returns=[];
  try{
    const [p,r]=await Promise.all([
      db.from('sales_payments').select('id',{count:'exact',head:true}).eq('sales_order_id',id),
      db.from('sales_returns').select('id,cn_no,status').eq('sales_order_id',id).order('created_at')
    ]);
    if(p.error) throw p.error;
    if(r.error) throw r.error;
    paymentCount=p.count||0;
    returns=r.data||[];
  }catch(err){
    return showToast(err.message||'Could not inspect invoice links','err');
  }

  const blocked=returns.length>0;
  openModal(`Delete Invoice · ${o.invoice_no||o.order_no||'Order'}`,`
    <div class="space-y-4">
      <div class="rounded-xl border ${blocked?'border-red-200 bg-red-50':'border-amber-200 bg-amber-50'} p-4">
        <div class="font-bold ${blocked?'text-red-800':'text-amber-900'}">${blocked?'Deletion blocked':'Permanent invoice deletion'}</div>
        <div class="text-xs mt-1 ${blocked?'text-red-700':'text-amber-800'}">
          ${blocked
            ? `This invoice has linked Return/Credit Note record(s): <b>${returns.map(r=>esc(r.cn_no||r.id)).join(', ')}</b>. Resolve or cancel those records first.`
            : `This removes the invoice/order plus its linked item rows, payment rows and tracking links. A full audit snapshot is kept for Super Admin review.`
          }
        </div>
      </div>

      <div class="grid sm:grid-cols-2 gap-3 text-xs">
        <div class="border rounded-xl p-3"><div class="text-gray-400">Invoice / Order</div><b>${esc(o.invoice_no||o.order_no||'-')}</b></div>
        <div class="border rounded-xl p-3"><div class="text-gray-400">Customer</div><b>${esc(o.customer_name||'Customer')}</b></div>
        <div class="border rounded-xl p-3"><div class="text-gray-400">Items that will be deleted</div><b>${(o.items||[]).length}</b></div>
        <div class="border rounded-xl p-3"><div class="text-gray-400">Payment records that will be deleted</div><b>${paymentCount}</b></div>
      </div>

      ${blocked
        ? `<div class="flex justify-end"><button type="button" onclick="closeModal()" class="px-4 py-2.5 bg-[#211d18] text-white rounded-xl text-sm font-semibold">Close</button></div>`
        : `<form id="superAdminInvoiceDeleteForm" class="space-y-3">
            <label class="block text-xs font-semibold text-gray-600">Reason for deletion
              <textarea id="invoiceAdminDeleteReason" class="lr-input mt-1" rows="2" required placeholder="Why is this invoice being removed?"></textarea>
            </label>
            <label class="block text-xs font-semibold text-gray-600">Type DELETE to confirm
              <input id="invoiceAdminDeletePhrase" class="lr-input mt-1" autocomplete="off" required placeholder="DELETE">
            </label>
            <div class="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 border-t pt-4">
              <button type="button" onclick="closeModal()" class="px-4 py-2.5 border rounded-xl text-sm font-semibold">Cancel</button>
              <button id="invoiceAdminDeleteBtn" class="px-5 py-2.5 bg-red-600 text-white rounded-xl text-sm font-semibold">Delete Invoice Permanently</button>
            </div>
          </form>`
      }
    </div>
  `);

  if(!blocked){
    document.getElementById('superAdminInvoiceDeleteForm').onsubmit=e=>confirmSuperAdminInvoiceDelete(e,id);
  }
}

async function confirmSuperAdminInvoiceDelete(e,id) {
  e.preventDefault();
  if(!canOperateInvoice()) return showToast('Admin or Super Admin only','err');
  const reason=document.getElementById('invoiceAdminDeleteReason').value.trim();
  const phrase=document.getElementById('invoiceAdminDeletePhrase').value.trim();
  if(!reason) return showToast('Deletion reason is required.','err');
  if(phrase!=='DELETE') return showToast('Type DELETE exactly to confirm.','err');

  const btn=document.getElementById('invoiceAdminDeleteBtn');
  btn.disabled=true;
  btn.textContent='Deleting...';
  try{
    const {data,error}=await db.rpc('super_admin_delete_sales_invoice',{
      p_order_id:id,
      p_reason:reason
    });
    if(error) throw error;
    closeModal();
    ui.salesExpanded.delete(id);
    showToast('Invoice deleted');
    await loadSalesTrackingData();
    renderSalesTrackingBody();
  }catch(err){
    showToast(err.message||'Could not delete invoice','err');
    btn.disabled=false;
    btn.textContent='Delete Invoice Permanently';
  }
}
  window.openSuperAdminInvoiceEdit = openSuperAdminInvoiceEdit;
  window.saveSuperAdminInvoiceEdit = saveSuperAdminInvoiceEdit;
  window.openSuperAdminInvoiceDelete = openSuperAdminInvoiceDelete;
  window.confirmSuperAdminInvoiceDelete = confirmSuperAdminInvoiceDelete;


  window.setSalesTab = function(tab){ ui.salesTab=tab; renderSalesTrackingBody(); };
  window.setSalesStatus = function(v){ ui.salesStatus=v; renderSalesTrackingBody(); };
  window.setSalesFilter = function(key,v){ if(key==='salesDate'&&v!=='all')window.salesTrackingPeriodReset?.(); ui[key]=v; renderSalesTrackingBody(); };
  window.setSalesSearch = function(v){ ui.salesSearch=v; renderSalesTrackingBody(); };
  window.toggleSalesInvoice = function(id){
    ui.salesExpanded.has(id)?ui.salesExpanded.delete(id):ui.salesExpanded.add(id);
    renderSalesTrackingBody();
  };

  window.renderSalesTrackingBody = function() {
    const root=document.getElementById('salesTrackingRoot');
    if(!root) return;
    const options=salesFilterOptions();
    const filtered=filteredSalesOrders();
    const k=salesKpis(filtered);
    const visibleItems=filtered.flatMap(o=>(o.items||[]).map(i=>({...i,order:o})));

    root.innerHTML=`
      ${repContextBanner()}
      <div class="grid sm:grid-cols-2 xl:grid-cols-4 gap-3 mb-4">
        <div class="lr-kpi" style="--kpi-line:#ef4444">
          <div class="lr-kpi-label text-red-500">Balance Due (AR)</div>
          <div class="lr-kpi-value text-red-600">${money(k.balance)}</div>
          <div class="lr-kpi-sub">Total visible sales: <b class="text-gray-600">${money(k.total)}</b></div>
        </div>
        <div class="lr-kpi">
          <div class="lr-kpi-label">Uncleared</div>
          <div class="lr-kpi-value">${k.uncleared}</div>
          <div class="lr-kpi-sub">Invoices with outstanding balance</div>
        </div>
        <div class="lr-kpi" style="--kpi-line:#f59e0b">
          <div class="lr-kpi-label text-orange-500">Not Taken Items</div>
          <div class="lr-kpi-value">${k.readyQty.toLocaleString()}</div>
          <div class="lr-kpi-sub">Arrived value: <b class="text-gray-600">${money(k.readyValue)}</b></div>
        </div>
        <div class="lr-kpi" style="--kpi-line:#3b82f6">
          <div class="lr-kpi-label text-blue-500">Pre-Order Deposits</div>
          <div class="lr-kpi-value">${money(k.prePaid)}</div>
          <div class="lr-kpi-sub">${k.preQty.toLocaleString()} qty · <b>${money(k.preBal)}</b> pending</div>
        </div>
      </div>

      <div class="lr-panel p-3 md:p-4 mb-4">
        <div class="lr-switch mb-4">
          <button class="${ui.salesTab==='invoices'?'active':''}" onclick="setSalesTab('invoices')">Invoices</button>
          <button class="${ui.salesTab==='items'?'active':''}" onclick="setSalesTab('items')">Items (Products)</button>
        </div>

        <div class="relative mb-3">
          <input class="lr-input pl-10" value="${esc(ui.salesSearch)}" data-live-search="setSalesSearch" oninput="applyLiveSearch(event,setSalesSearch)" placeholder="Search Invoice, Customer, Item Name, Code...">
          <span class="absolute left-3 top-2.5 text-gray-400">⌕</span>
        </div>

        <div class="grid sm:grid-cols-2 xl:grid-cols-6 gap-2 mb-3">
          <select class="lr-select" onchange="setSalesFilter('salesDate',this.value)">
            <option value="all" ${ui.salesDate==='all'?'selected':''}>All Dates</option>
            <option value="this_month" ${ui.salesDate==='this_month'?'selected':''}>This Month</option>
            <option value="last_month" ${ui.salesDate==='last_month'?'selected':''}>Last Month</option>
            <option value="30" ${ui.salesDate==='30'?'selected':''}>Last 30 Days</option>
            <option value="90" ${ui.salesDate==='90'?'selected':''}>Last 90 Days</option>
            <option value="year" ${ui.salesDate==='year'?'selected':''}>This Year</option>
          </select>
          <select class="lr-select" onchange="setSalesFilter('salesBusiness',this.value)">
            <option value="all" ${ui.salesBusiness==='all'?'selected':''}>All TK / RK / PJ</option>
            <option value="RK" ${ui.salesBusiness==='RK'?'selected':''}>LP Home (RK)</option>
            <option value="TK" ${ui.salesBusiness==='TK'?'selected':''}>L'Imperial Luxury (TK)</option>
            <option value="PJ" ${ui.salesBusiness==='PJ'?'selected':''}>Project (PJ)</option>
            <option value="OTHER" ${ui.salesBusiness==='OTHER'?'selected':''}>Pre-Order / Other</option>
          </select>
          <select class="lr-select" onchange="setSalesFilter('salesClass',this.value)">
            <option value="all">All Classes</option>
            ${options.classes.map(v=>`<option value="${esc(v)}" ${ui.salesClass===v?'selected':''}>${esc(v)}</option>`).join('')}
          </select>
          <select class="lr-select" onchange="setSalesFilter('salesRep',this.value)">
            <option value="all">All Sales Reps</option>
            ${options.reps.map(v=>`<option value="${esc(v)}" ${ui.salesRep===v?'selected':''}>${esc(v)}</option>`).join('')}
          </select>
          <select class="lr-select" onchange="setSalesFilter('salesCustomer',this.value)">
            <option value="all">All Customers</option>
            ${options.customers.map(([id,n])=>`<option value="${id}" ${ui.salesCustomer===id?'selected':''}>${esc(n)}</option>`).join('')}
          </select>
          <select class="lr-select" onchange="setSalesFilter('salesSort',this.value)">
            <option value="newest" ${ui.salesSort==='newest'?'selected':''}>Newest First</option>
            <option value="oldest" ${ui.salesSort==='oldest'?'selected':''}>Oldest First</option>
            <option value="balance" ${ui.salesSort==='balance'?'selected':''}>Highest Balance</option>
            <option value="total" ${ui.salesSort==='total'?'selected':''}>Highest Total</option>
          </select>
        </div>

        ${window.salesTrackingPeriodControls?.()||''}

        <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div class="lr-chip-row">
            ${[
              ['active','All Active'],['uncleared','Uncleared'],['preorder','Pre-Orders'],
              ['not_taken','Not Taken'],['taken_unpaid','Taken & Unpaid'],['settled','Settled']
            ].map(([v,l])=>`<button class="lr-chip ${ui.salesStatus===v?'active':''}" onclick="setSalesStatus('${v}')">${l}</button>`).join('')}
          </div>
          <div class="flex gap-2 flex-wrap justify-end">
            ${state.profile?.role==='super_admin'?`<button onclick="openInvoiceAdminAuditReview()" class="px-3 py-2 border border-amber-200 bg-amber-50 text-amber-900 rounded-lg text-[10px] font-bold">ADMIN CHANGE REVIEW</button>`:''}
            ${window.enableCombinedDelivery===true?'<button type="button" onclick="openCombinedDeliveryRequest()" class="px-3 py-2 rounded-lg border border-blue-300 bg-blue-50 text-blue-900 font-bold text-xs">Combined DO</button>':''}
          <button onclick="openNewOrder()" class="px-3 py-2 bg-[#211d18] text-white rounded-lg text-[10px] font-bold shadow-sm">+ NEW ORDER</button>
            <button onclick="exportSalesTrackingCsv()" class="px-3 py-2 border border-green-200 bg-green-50 text-green-700 rounded-lg text-[10px] font-bold">CSV</button>
            <button onclick="window.print()" class="px-3 py-2 border border-red-200 bg-red-50 text-red-600 rounded-lg text-[10px] font-bold">PRINT / PDF</button>
          </div>
        </div>

        <div class="lr-summary mt-3">
          <div class="lr-summary-item"><div class="lr-summary-label" title="Includes sales requests (SR) as well as issued invoices">Filtered Records</div><div class="lr-summary-value">${filtered.length}</div></div>
          <div class="lr-summary-item"><div class="lr-summary-label">Total Value</div><div class="lr-summary-value">${money(k.total)}</div></div>
          <div class="lr-summary-item"><div class="lr-summary-label">Deposit Paid</div><div class="lr-summary-value text-green-600">${money(k.paid)}</div></div>
          <div class="lr-summary-item"><div class="lr-summary-label">Active Balance Due</div><div class="lr-summary-value text-red-500">${money(k.balance)}</div></div>
        </div>
      </div>

      <div class="grid gap-3">
        ${ui.salesTab==='invoices'
          ? (filtered.map(invoiceCard).join('') || `<div class="lr-panel lr-empty">No invoices match the selected filters.</div>`)
          : (visibleItems.map(salesItemCard).join('') || `<div class="lr-panel lr-empty">No items match the selected filters.</div>`)
        }
      </div>`;
    populateSalesNextActions(root);
  };

  window.exportSalesTrackingCsv = function() {
    const rows=filteredSalesOrders();
    const csv=[
      ['Original SR/Order','TK/RK Invoice(s)','Business','Category','Customer','Sales Rep','Date','Type','Status','Total','Paid','Balance'],
      ...rows.map(o=>[
        o.sr_no||o.order_no||o.invoice_no||'',(o.linked_documents||[]).map(x=>x.invoice_no).join(' | '),salesBusinessCode(o),o.sales_category==='project'?'Project (PJ)':'Standard',o.customer_name||'',repName(o),o.order_date||'',o.order_type||'',o.status||'',
        Number(o.order_total||0),Number(o.amount_paid||0),Number(o.balance_due||0)
      ])
    ].map(r=>r.map(v=>`"${String(v??'').replaceAll('"','""')}"`).join(',')).join('\n');
    const blob=new Blob([csv],{type:'text/csv;charset=utf-8;'});
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='limperial-sales-tracking.csv';a.click();URL.revokeObjectURL(a.href);
  };

  async function renderSalesTracking() {
    injectStyles();
    document.getElementById('content').innerHTML=`<div class="lr-shell"><div id="salesTrackingRoot"><div class="py-20 text-center text-gray-400">Loading sales tracking...</div></div></div>`;
    await loadSalesTrackingData();
    renderSalesTrackingBody();
  }

  function stockTrackingViewer(){return (state.profile?.role||'')==='stock_controller'}

  async function loadOrderTrackingData() {
    if(stockTrackingViewer()){
      const [customerRes,poRes]=await Promise.all([
        db.rpc('get_stock_controller_customer_items'),
        db.rpc('get_sales_po_ordered_items')
      ]);
      if(customerRes.error)throw customerRes.error;
      if(poRes.error)throw poRes.error;

      const grouped=new Map();
      for(const r of customerRes.data||[]){
        const key=String(r.sales_order_id||'');
        if(!grouped.has(key)){
          grouped.set(key,{
            id:r.sales_order_id,
            order_no:r.order_ref,
            invoice_no:r.order_ref,
            customer_id:r.customer_id,
            customer_name:r.customer_name||'',
            customers:{id:r.customer_id,name:r.customer_name||'',customer_code:r.customer_code||''},
            order_type:r.order_type,
            status:r.order_status,
            sales_rep_name_snapshot:'',
            items:[]
          });
        }
        grouped.get(key).items.push({
          id:r.item_id,
          product_id:r.product_id,
          product_code_snapshot:r.product_code,
          item_name_snapshot:r.item_name,
          image_url_snapshot:r.image_url,
          qty:r.qty,
          source_type:r.source_type,
          fulfillment_status:r.fulfillment_status,
          product_catalog:{code:r.product_code,item_name:r.item_name,brand:r.brand,class:r.product_class,image_url:r.image_url},
          item_tracking:{
            status:r.tracking_status,
            estimated_arrival:r.estimated_arrival,
            actual_arrival:r.actual_arrival,
            delivered_at:r.delivered_at,
            customer_visible_note:r.customer_visible_note
          }
        });
      }
      ui.trackingOrders=[...grouped.values()];
      ui.trackingPOItems=poRes.data||[];
      if(!['po_items','items'].includes(ui.trackingTab))ui.trackingTab='po_items';
      return;
    }

    let q=db.from('sales_orders').select(`
      id,order_no,invoice_no,customer_id,sales_rep_id,sales_rep_name_snapshot,order_date,order_type,status,currency,notes,created_at,updated_at,
      customers(id,name,customer_code),
      sales_order_items(
        id,product_id,product_code_snapshot,item_name_snapshot,image_url_snapshot,qty,source_type,line_kind,fulfillment_status,notes,created_at,
        product_catalog(code,item_name,brand,class,image_url),
        item_tracking(status,estimated_arrival,actual_arrival,delivered_at,customer_visible_note,updated_at)
      )
    `).order('created_at',{ascending:false});
    if(repContextActive()) q=q.eq('sales_rep_id',repContextId());

    const [orderRes,poRes]=await Promise.all([
      q,
      db.rpc('get_sales_po_ordered_items')
    ]);

    if(orderRes.error) throw orderRes.error;
    if(poRes.error) throw poRes.error;

    ui.trackingOrders=(orderRes.data||[]).map(o=>({...o,customer_name:o.customers?.name||'',items:o.sales_order_items||[]}));
    ui.trackingPOItems=poRes.data||[];
  }

  function trackingMatches(order) {
    const q=ui.trackingSearch.toLowerCase().trim();
    if(!q) return true;
    const hay=[
      order.order_no,order.invoice_no,order.sr_no,order.sales_invoice_no,
      ...(order.linked_documents||[]).map(x=>x.invoice_no),order.customer_name,repName(order),order.order_type,order.status,
      ...(order.items||[]).flatMap(i=>[
        i.product_code_snapshot,i.item_name_snapshot,i.product_catalog?.brand,i.product_catalog?.class
      ])
    ].filter(Boolean).join(' ').toLowerCase();
    return hay.includes(q);
  }

  function trackingCard(order, compact=false) {
    const stage=orderStage(order),m=stageMeta(stage),eta=orderEta(order);
    const qty=(order.items||[]).reduce((a,i)=>a+Number(i.qty||0),0);
    const contents=(order.items||[]).slice(0,3).map(i=>i.item_name_snapshot||i.product_code_snapshot).filter(Boolean).join(', ');
    return `<button onclick="openTrackingOrder('${order.id}')" class="lr-track-card text-left w-full">
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0">
          <div class="flex flex-wrap gap-2 items-center">
            <b class="text-[14px]">${esc(srTkRkLabel(order))}</b>
            <span class="lr-badge ${m.badge}">${esc(m.label)}</span>
          </div>
          <div class="text-[11px] text-gray-500 mt-1 truncate">${esc(order.customer_name||'Customer')}</div>
          ${!compact?`<div class="text-[10px] text-gray-400 mt-2 truncate">${esc(contents||'No item detail')}</div>`:''}
        </div>
        <span class="lr-badge lr-badge-gray">${esc(titleCase(order.order_type||'Order'))}</span>
      </div>
      <div class="flex items-center justify-between gap-3 mt-4 pt-3 border-t text-[10px]">
        <span class="text-gray-400 font-bold">QTY: ${qty}</span>
        <span class="lr-badge ${eta?'lr-badge-blue':'lr-badge-gray'}">▣ ${esc(eta?formatDate(eta):'TBD')}</span>
      </div>
    </button>`;
  }

  function trackingOrderCard(order) {
    const open=ui.trackingExpanded.has(order.id);
    const stage=orderStage(order),m=stageMeta(stage),eta=orderEta(order);
    const qty=(order.items||[]).reduce((a,i)=>a+Number(i.qty||0),0);
    const contents=(order.items||[]).slice(0,5).map(i=>i.item_name_snapshot||i.product_code_snapshot).filter(Boolean).join(', ');
    return `<div class="lr-track-order ${open?'open':''}">
      <div class="lr-track-order-head" onclick="toggleTrackingOrder('${order.id}')">
        <div class="min-w-0 flex gap-3">
          <button class="w-8 h-8 rounded-lg border bg-gray-50 shrink-0">${open?'⌃':'⌄'}</button>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <b class="text-[15px]">${esc(srTkRkLabel(order))}</b>
              <span class="lr-badge ${m.badge}">${esc(m.label)}</span>
              <span class="lr-badge lr-badge-gray">${esc(titleCase(order.order_type||'Order'))}</span>
              <span class="lr-badge lr-badge-gray">Total Qty: ${qty}</span>
            </div>
            <div class="text-[11px] mt-2"><span class="text-gray-400">Client:</span> <b>${esc(order.customer_name||'Customer')}</b></div>
            <div class="text-[10px] text-gray-400 mt-1 truncate">Contents: ${esc(contents||'No item detail')}</div>
            <div class="mt-3"><span class="lr-badge ${eta?'lr-badge-blue':'lr-badge-gray'}">▣ ETA: ${esc(eta?formatDate(eta):'TBD')}</span></div>
          </div>
        </div>
        <div class="text-right text-[10px] text-gray-400">${repName(order)?esc(repName(order)):''}</div>
      </div>
      ${open?`<div class="lr-detail grid gap-3">${(order.items||[]).map(trackingItemRow).join('')||'<div class="lr-empty">No item details.</div>'}</div>`:''}
    </div>`;
  }

  function trackingItemRow(item) {
    const o=item._order||{};
    const t=Array.isArray(item.item_tracking)?item.item_tracking[0]:item.item_tracking;
    const stage=itemStage(item,o),m=stageMeta(stage);
    const eta=t?.estimated_arrival;
    return `<div class="lr-track-item">
      <div class="lr-thumb" style="width:70px;height:70px">${imageHtml(item.image_url_snapshot||item.product_catalog?.image_url)}</div>
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          ${o.order_no?`<b>${esc(o.order_no)}</b>`:''}
          <b>${Number(item.qty||0)}x</b>
          <span class="lr-badge lr-badge-gray">${esc(item.product_code_snapshot||'No Code')}</span>
          <span class="lr-badge ${m.badge}">${esc(m.label)}</span>
          ${eta?`<span class="lr-badge lr-badge-blue">ETA ${esc(formatDate(eta))}</span>`:''}
        </div>
        <div class="text-sm font-semibold mt-1">${esc(item.item_name_snapshot||item.product_catalog?.item_name||'Item')}</div>
        <div class="text-[11px] text-gray-400 mt-1">${esc(o.customer_name||'')}${item.product_catalog?.brand?' · '+esc(item.product_catalog.brand):''}</div>
      </div>
    </div>`;
  }

  function poItemStage(v){
    const s=cleanStatus(v||'placed');
    if(['arrived','closed','completed','delivered'].includes(s))return 'completed';
    if(s==='shipping')return 'shipping';
    if(s==='production')return 'production';
    return 'placed';
  }

  function poItemStatusLabel(v){
    const s=poItemStage(v);
    return s==='placed'?'Ordered':s==='production'?'In Production':s==='shipping'?'Shipping':'Arrived';
  }

  function poQty(v){
    const n=Number(v||0);
    return n.toLocaleString(undefined,{maximumFractionDigits:2});
  }

  function filteredPOItems(){
    const q=ui.trackingSearch.toLowerCase().trim();
    return (ui.trackingPOItems||[]).filter(i=>{
      const stage=poItemStage(i.item_status||i.po_status);
      if(ui.trackingPOStatus!=='all'&&stage!==ui.trackingPOStatus)return false;
      if(!q)return true;
      const allocationSearch=(Array.isArray(i.allocations)?i.allocations:[]).flatMap(a=>[
        a.customer_name,a.customer_code,a.order_ref,a.sales_rep_name
      ]);
      const hay=[
        i.po_number,i.po_pending_reference,i.vendor_name,i.product_code,i.item_name,
        i.brand,i.product_class,i.item_status,i.po_status,...allocationSearch
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }

  function poOrderedItemRow(i){
    const stage=poItemStage(i.item_status||i.po_status),m=stageMeta(stage);
    const qty=Number(i.qty||0);
    const allocated=Number(i.allocated_qty||0);
    const unallocated=Number(i.unallocated_qty||0);
    const allocations=Array.isArray(i.allocations)?i.allocations:[];
    const allocationRows=allocations.map(a=>`<div class="flex items-start justify-between gap-3 py-1.5 border-b last:border-0">
      <div class="min-w-0">
        <div class="text-[11px] font-semibold text-gray-800">${esc(a.customer_name||'Customer')}${a.customer_code?` <span class="text-[9px] text-[#b3871e]">${esc(a.customer_code)}</span>`:''}</div>
        <div class="text-[9px] text-gray-400 mt-0.5">${esc(a.order_ref||'Sales Order')}${a.sales_rep_name?' · '+esc(a.sales_rep_name):''}</div>
      </div>
      <div class="text-[11px] font-bold whitespace-nowrap">${poQty(a.qty_allocated)} pcs</div>
    </div>`).join('');

    return `<div class="lr-track-item items-start">
      <div class="lr-thumb" style="width:70px;height:70px">${imageHtml(i.image_url)}</div>
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-center gap-2">
          <b>${poQty(qty)}x</b>
          <span class="lr-badge lr-badge-gray">${esc(i.product_code||'No Code')}</span>
          <span class="lr-badge ${m.badge}">${esc(poItemStatusLabel(i.item_status||i.po_status))}</span>
          ${allocated>0?`<span class="lr-badge lr-badge-blue">Allocated ${poQty(allocated)} / ${poQty(qty)}</span>`:''}
          ${unallocated>0?`<span class="lr-badge lr-badge-gray">Stock ${poQty(unallocated)}</span>`:''}
          ${i.estimated_arrival?`<span class="lr-badge lr-badge-blue">ETA ${esc(formatDate(i.estimated_arrival))}</span>`:''}
        </div>
        <div class="text-sm font-semibold mt-1">${esc(i.item_name||'Item')}</div>
        <div class="text-[11px] text-gray-400 mt-1">${[i.brand,i.product_class].filter(Boolean).map(esc).join(' · ')||'Ordered item'}</div>

        <div class="mt-3 rounded-xl border bg-[#faf9f6] px-3 py-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <div class="text-[10px] uppercase tracking-wide font-bold text-gray-500">Customer Allocation</div>
            <div class="text-[10px] text-gray-500">${poQty(allocated)} allocated · ${poQty(unallocated)} stock/unallocated</div>
          </div>
          ${allocationRows||'<div class="text-[10px] text-gray-400 py-1">No customer allocation yet. Entire quantity is available as stock / unallocated.</div>'}
          ${unallocated>0?`<div class="flex items-center justify-between gap-3 pt-1.5 mt-1 border-t border-dashed"><div class="text-[11px] font-semibold text-gray-600">Unallocated / Stock</div><div class="text-[11px] font-bold text-gray-700">${poQty(unallocated)} pcs</div></div>`:''}
        </div>
      </div>
    </div>`;
  }

  function poOrderedItemsBody(){
    const rows=filteredPOItems();
    const groups=new Map();

    rows.forEach(i=>{
      const key=i.po_id||i.po_number||i.po_pending_reference||'unknown';
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(i);
    });

    const totals={
      all:(ui.trackingPOItems||[]).length,
      placed:(ui.trackingPOItems||[]).filter(i=>poItemStage(i.item_status||i.po_status)==='placed').length,
      production:(ui.trackingPOItems||[]).filter(i=>poItemStage(i.item_status||i.po_status)==='production').length,
      shipping:(ui.trackingPOItems||[]).filter(i=>poItemStage(i.item_status||i.po_status)==='shipping').length,
      completed:(ui.trackingPOItems||[]).filter(i=>poItemStage(i.item_status||i.po_status)==='completed').length
    };

    const chips=[['all','All',totals.all],['placed','Ordered',totals.placed],['production','Production',totals.production],['shipping','Shipping',totals.shipping],['completed','Arrived',totals.completed]]
      .map(([v,l,n])=>`<button class="lr-chip ${ui.trackingPOStatus===v?'active':''}" onclick="setTrackingPOStatus('${v}')">${l} <b class="ml-1">${n}</b></button>`).join('');

    const cards=[...groups.entries()].map(([key,items])=>{
      const p=items[0]||{};
      const stage=poItemStage(p.po_status),m=stageMeta(stage);
      const qty=items.reduce((a,x)=>a+Number(x.qty||0),0);
      const allocatedQty=items.reduce((a,x)=>a+Number(x.allocated_qty||0),0);
      const unallocatedQty=items.reduce((a,x)=>a+Number(x.unallocated_qty||0),0);
      const poName=p.po_number||p.po_pending_reference||'PO Pending';
      const open=ui.trackingPOExpanded.has(String(key));
      return `<div class="lr-track-order ${open?'open':''}">
        <button type="button" class="lr-track-order-head w-full text-left" onclick="toggleTrackingPO('${esc(String(key))}')">
          <div class="min-w-0 flex gap-3">
            <span class="w-8 h-8 rounded-lg border bg-gray-50 shrink-0 flex items-center justify-center text-gray-500">${open?'⌃':'⌄'}</span>
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <b class="text-[15px]">${esc(poName)}</b>
                <span class="lr-badge ${m.badge}">${esc(poItemStatusLabel(p.po_status))}</span>
                <span class="lr-badge lr-badge-gray">${items.length} item line${items.length===1?'':'s'}</span>
                <span class="lr-badge lr-badge-gray">Total Qty: ${poQty(qty)}</span>
                ${allocatedQty>0?`<span class="lr-badge lr-badge-blue">Allocated: ${poQty(allocatedQty)}</span>`:''}
                ${unallocatedQty>0?`<span class="lr-badge lr-badge-gray">Stock: ${poQty(unallocatedQty)}</span>`:''}
              </div>
              <div class="text-[11px] mt-2"><span class="text-gray-400">Supplier:</span> <b>${esc(p.vendor_name||'-')}</b></div>
              <div class="text-[10px] text-gray-400 mt-1">Ordered: ${esc(p.order_date?formatDate(p.order_date):'-')} · ETA: ${esc(p.estimated_arrival?formatDate(p.estimated_arrival):'TBD')}${p.actual_arrival?' · Arrived: '+esc(formatDate(p.actual_arrival)):''}</div>
            </div>
          </div>
          <div class="text-right text-[10px] text-gray-400 whitespace-nowrap">${open?'Hide items':'View items'}</div>
        </button>
        ${open?`<div class="lr-detail grid gap-3">${items.map(poOrderedItemRow).join('')}</div>`:''}
      </div>`;
    }).join('');

    return `<div class="lr-panel p-3 mb-4">
      <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div class="font-bold text-sm">All Supplier PO Ordered Items</div>
          <div class="text-[10px] text-gray-400 mt-1">Shared operational view for Sales and Stock Controller. Customer allocation is shown by quantity; supplier cost, shipping cost and payment information remain hidden.</div>
        </div>
        <div class="lr-chip-row">${chips}</div>
      </div>
    </div>
    <div class="grid gap-3">${cards||'<div class="lr-panel lr-empty">No PO ordered items match the selected filter.</div>'}</div>`;
  }

  window.toggleTrackingPO=function(key){
    const id=String(key||'');
    if(!id)return;
    if(ui.trackingPOExpanded.has(id))ui.trackingPOExpanded.delete(id);
    else ui.trackingPOExpanded.add(id);
    renderOrderTrackingBody();
  };

  window.setTrackingPOStatus=function(v){
    ui.trackingPOStatus=v;
    renderOrderTrackingBody();
  };

  function salesTrackingTimelineOnly(){return (state.profile?.role||'')==='sales'}
  window.setTrackingTab=function(tab){
    if(salesTrackingTimelineOnly()&&!['timeline','po_items'].includes(tab))return;
    if(stockTrackingViewer()&&!['po_items','items'].includes(tab))return;
    ui.trackingTab=tab;
    renderOrderTrackingBody();
  };
  window.setTrackingSearch=function(v){ui.trackingSearch=v;renderOrderTrackingBody();};
  window.toggleTrackingOrder=function(id){
    ui.trackingExpanded.has(id)?ui.trackingExpanded.delete(id):ui.trackingExpanded.add(id);
    renderOrderTrackingBody();
  };
  window.openTrackingOrder=function(id){
    if(salesTrackingTimelineOnly()||stockTrackingViewer())return;
    ui.trackingTab='orders';
    ui.trackingExpanded.add(id);
    renderOrderTrackingBody();
    setTimeout(()=>document.getElementById('track-order-'+id)?.scrollIntoView({behavior:'smooth',block:'center'}),50);
  };

  window.renderOrderTrackingBody=function(){
    const root=document.getElementById('orderTrackingRoot');if(!root)return;
    if(salesTrackingTimelineOnly()&&!['timeline','po_items'].includes(ui.trackingTab))ui.trackingTab='timeline';
    if(stockTrackingViewer()&&!['po_items','items'].includes(ui.trackingTab))ui.trackingTab='po_items';
    const orders=ui.trackingOrders.filter(trackingMatches);
    const flat=orders.flatMap(o=>(o.items||[]).map(i=>({...i,_order:o})));
    const stages=['placed','production','shipping','completed'];

    let body='';
    if(ui.trackingTab==='timeline'){
      body=`<div class="lr-board">${stages.map(stage=>{
        const list=orders.filter(o=>orderStage(o)===stage),m=stageMeta(stage);
        return `<div class="lr-col"><div class="lr-col-head"><div class="flex items-center gap-2"><span style="width:8px;height:8px;border-radius:50%;background:${m.dot}"></span><b class="text-sm">${esc(m.label)}</b></div><span class="lr-badge lr-badge-gray">${list.length}</span></div><div class="lr-col-body">${list.map(o=>trackingCard(o,true)).join('')||'<div class="lr-empty">No orders</div>'}</div></div>`;
      }).join('')}</div>`;
    } else if(ui.trackingTab==='eta'){
      const groups=new Map();
      orders.forEach(o=>{const k=dateKey(orderEta(o));if(!groups.has(k))groups.set(k,[]);groups.get(k).push(o);});
      const keys=[...groups.keys()].sort((a,b)=>a==='TBD'?1:b==='TBD'?-1:a.localeCompare(b));
      body=keys.map(k=>`<div class="lr-eta-line"><div class="flex items-center gap-3 mb-3"><span class="lr-badge lr-badge-blue">${esc(k==='TBD'?'TBD':formatDate(k))}</span><span class="text-[10px] text-gray-400">${groups.get(k).length} order${groups.get(k).length===1?'':'s'}</span></div><div class="grid gap-3">${groups.get(k).map(trackingOrderCard).join('')}</div></div>`).join('')||'<div class="lr-panel lr-empty">No ETA records.</div>';
    } else if(ui.trackingTab==='orders'){
      body=`<div class="grid gap-3">${orders.map(o=>`<div id="track-order-${o.id}">${trackingOrderCard(o)}</div>`).join('')||'<div class="lr-panel lr-empty">No orders found.</div>'}</div>`;
    } else if(ui.trackingTab==='po_items'){
      body=poOrderedItemsBody();
    } else {
      body=`<div class="grid gap-3">${flat.map(trackingItemRow).join('')||'<div class="lr-panel lr-empty">No items found.</div>'}</div>`;
    }

    root.innerHTML=`
      ${repContextBanner()}
      <div class="lr-tabs mb-4">
        ${(stockTrackingViewer()
          ?[['po_items','PO Ordered Items'],['items','Customer Items']]
          :(salesTrackingTimelineOnly()
            ?[['timeline','Status Timeline'],['po_items','PO Ordered Items']]
            :[['timeline','Status Timeline'],['eta','ETA Schedule'],['orders','Orders'],['items','Items']]
          )
        ).map(([v,l])=>`<button class="lr-tab ${ui.trackingTab===v?'active':''}" onclick="setTrackingTab('${v}')">${l}</button>`).join('')}
      </div>
      <div class="relative mb-5">
        <input class="lr-input pl-10" value="${esc(ui.trackingSearch)}" data-live-search="setTrackingSearch" oninput="applyLiveSearch(event,setTrackingSearch)" placeholder="${ui.trackingTab==='po_items'?'Search PO, customer, supplier, item, brand, Code...':'Search Order, Client, Item, Brand, Code...'}">
        <span class="absolute left-3 top-2.5 text-gray-400">⌕</span>
      </div>
      ${body}`;
  };

  async function renderOrderTracking() {
    injectStyles();
    document.getElementById('content').innerHTML=`<div class="lr-shell"><div id="orderTrackingRoot"><div class="py-20 text-center text-gray-400">Loading order tracking...</div></div></div>`;
    await loadOrderTrackingData();
    renderOrderTrackingBody();
  }

  // Wrap current navigation so "Sales Orders" becomes "Sales Tracking" without
  // disturbing role/manager workspace logic loaded by earlier scripts.
  const previousNavItems = window.navItems;
  window.navItems = function(){
    const items=previousNavItems();
    return items.map(x=>x[0]==='sales-orders'?[x[0],'Sales Tracking',x[2]]:x);
  };

  // Override only the two screens requested by the user.
  window.renderSalesOrders = renderSalesTracking;
  window.renderTracking = renderOrderTracking;

  // Refresh sidebar if app is already loaded.
  try { if(state?.profile) renderNav(); } catch(_){}
  injectStyles();
})();