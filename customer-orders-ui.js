(()=>{
  const originalLoadCustomer=loadCustomer;
  const moneySafe=n=>Number(n||0).toLocaleString('en-US',{style:'currency',currency:'USD'});
  const dateSafe=v=>v?new Date(String(v).length===10?v+'T12:00:00':v).toLocaleDateString():'—';
  const fullRoles=['admin','owner','manager','service_manager'];
  let currentRole='',exceptionAccess=false,generation=0;
  const canFullOps=()=>fullRoles.includes(String(currentRole||'').toLowerCase());
  const style=document.createElement('style');
  style.textContent=`.customer-orders{margin:1rem 0}.customer-orders .value-tabs{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0}.customer-orders button.value-tab{background:transparent;color:#435a72;font-size:14px;padding:8px}.customer-orders .value-tab.active{background:#e8f2ff;color:#1159a0}.customer-orders button:disabled{opacity:.53;cursor:not-allowed}.customer-orders summary{font-weight:600;color:#405b75;cursor:pointer}.customer-orders .order-card{border:1px solid #dfe5ec;border-radius:10px;padding:.8rem;background:#fff;margin:.65rem 0}.customer-orders .order-item{display:grid;grid-template-columns:1fr auto;gap:.5rem;padding:.45rem 0;border-bottom:1px solid #edf1f5}.customer-orders .scope{font-size:.76rem;font-weight:800}.customer-orders .scope.recurring{color:#166534}.customer-orders .scope.one{color:#475467}.customer-orders .change-row{border-left:3px solid #d0d5dd;padding:.3rem 0 .3rem .65rem;margin:.4rem 0}.customer-orders .perm-note{background:#f8fafc;border:1px solid #dfe5ec;border-radius:8px;padding:.55rem .7rem;margin:.55rem 0}`;
  document.head.appendChild(style);

  loadCustomer=async function(id){const seq=++generation;await originalLoadCustomer(id);if(seq!==generation)return;try{const me=await api('/me');currentRole=me?.user?.role||'';exceptionAccess=canFullOps()||/^(ray|rick)(@hottubfactoryoutlet\.com)?$/i.test(me?.user?.username);await renderOrders(id,seq)}catch(e){console.warn('Customer orders unavailable',e)}};

  async function renderOrders(customerId,seq){
    const detail=$('#customerDetail');if(!detail)return;
    const x=await api(`/customers/${customerId}/orders`);
    const panel=document.createElement('div');panel.className='card customer-orders';
    const upcoming=(x.orders||[]).filter(o=>!o.already_delivered&&!['delivered','shipped','cancelled'].includes(o.status));
    const past=(x.orders||[]).filter(o=>o.already_delivered||['delivered','shipped','cancelled'].includes(o.status));
    panel.innerHTML=`<div class="row between wrap"><h3 style="margin:.1rem 0">Sales Orders & Auto-Ship</h3>
      <details><summary style="cursor:pointer">Create…</summary><button class="secondary" id="newSaleOrder">New Sales Order</button>${canFullOps()?'<button class="secondary" id="newDiscountCode">Discount Code</button><button class="secondary" id="newAutoship">Auto-Ship</button>':''}</details></div>
      <div class="value-tabs"><button class="value-tab active" data-order-tab="upcoming">Open Sales Orders (${upcoming.length})</button><button class="value-tab" data-order-tab="autoship">Auto-Ship (${(x.recurringOrders||[]).length})</button><button class="value-tab" data-order-tab="past">Past Orders (${past.length})</button><button class="value-tab" data-order-tab="changes">Change History</button></div>
      <div id="ordersUpcoming"></div><div id="ordersAutoship" hidden></div><div id="ordersPast" hidden></div><div id="ordersChanges" hidden></div>`;
    if(seq!==generation)return;
    detail.querySelectorAll('.customer-orders').forEach(el=>el.remove());
    detail.appendChild(panel);
    $('#ordersUpcoming').innerHTML=upcoming.map(o=>orderCard(o,x.recurringOrders||[])).join('')||'<p class="muted">No open sales orders.</p>';
    $('#ordersPast').innerHTML=past.map(o=>orderCard(o,x.recurringOrders||[],true)).join('')||'<p class="muted">No past sales orders yet.</p>';
    $('#ordersAutoship').innerHTML=(x.recurringOrders||[]).map(s=>autoshipCard(s)).join('')||'<p class="muted">No auto-ship plan on this customer.</p>';
    $('#ordersChanges').innerHTML=(x.changes||[]).map(c=>`<div class="change-row"><b>${dateSafe(c.created_at)} · ${esc(c.action.replaceAll('_',' '))}</b><div>${esc(c.description)}</div><div class="muted">${esc(c.actor||'System')}</div></div>`).join('')||'<p class="muted">No order changes yet.</p>';
    $$('[data-order-tab]').forEach(b=>b.onclick=()=>{const tab=b.dataset.orderTab;$$('[data-order-tab]').forEach(el=>el.classList.toggle('active',el===b));$$('[data-order-tab]').forEach(x=>x.classList.toggle('active',x===b));$('#ordersUpcoming').hidden=tab!=='upcoming';$('#ordersAutoship').hidden=tab!=='autoship';$('#ordersPast').hidden=tab!=='past';$('#ordersChanges').hidden=tab!=='changes'});
    bindOrderButtons(customerId,x);
  }

  function orderCard(o,subs,readOnly=false){
    const linked=subs.find(s=>String(s.id)===String(o.recurring_order_id));
    const balance=Math.max(0,Number(o.total_amount||0)-Number(o.amount_paid||0));
    const ready=balance<.005||o.finance_eligible||o.delivery_exception_authorized===true;
    const payState=balance<.005?'<span class="pill" style="background:#dcfce7;color:#166534">PAID IN FULL</span>':`<span class="pill" style="background:#fff7ed;color:#9a3412">${moneySafe(balance)} BALANCE</span>`;
    const exception=o.delivery_exception_authorized?`<div class="muted"><b>Delivery exception:</b> ${esc(o.delivery_exception_reason||'Authorized')} · ${esc(o.delivery_exception_by||'Manager')}</div>`:'';
    return `<div class="order-card"><div class="row between wrap"><div><b>${esc(o.order_number||`Order #${o.id}`)}</b><div>${o.already_delivered?'Delivered':o.scheduled_ship_date?`Ships ${dateSafe(o.scheduled_ship_date)}`:'No delivery date'} · <span class="pill">${esc(o.already_delivered?'completed':o.status)}</span> ${payState}</div></div><b>${moneySafe(o.total_amount)}</b></div>
      <div class="muted">Paid ${moneySafe(o.amount_paid||0)} · Balance ${moneySafe(balance)}</div>
      ${exception}
      ${linked?`<div class="muted">Generated from auto-ship · every ${linked.frequency_value} ${esc(linked.frequency_unit)}</div>`:''}
      <div>${(o.items||[]).map(i=>`<div class="order-item"><div><b>${Number(i.quantity)} × ${esc(i.description)}</b><div class="muted">${esc(i.sku||'No SKU')} · ${moneySafe(i.unit_price)} each · <span class="scope ${i.item_scope==='recurring'?'recurring':'one'}">${i.item_scope==='recurring'?'Recurring':'This shipment only'}</span></div></div><div>${moneySafe(i.line_total)}</div></div>`).join('')||'<p class="muted">No items.</p>'}</div>
      ${o.status==='cancelled'?'':`<div class="row wrap" style="margin-top:.8rem;gap:9px">
        <button class="ht-pay" data-sale="${o.id}">Make / Record Payment</button>
        ${readOnly?'':`${canFullOps()?`<button class="secondary" data-schedule-delivery="${o.id}" ${ready?'':'disabled'}>Schedule Delivery</button>`:''}
        <button class="secondary" data-toggle-order="${o.id}" aria-expanded="false">Edit Order</button>
        ${canFullOps()?`<button class="secondary" data-edit-order="${o.id}">Edit Delivery</button>`:''}`}
      </div>`}
      ${readOnly?'':`<div hidden id="edit-sale-${o.id}" style="padding:12px 0">
        <button class="secondary" data-add-order-item="${o.id}">Add Product</button>
        ${(o.items||[]).map(i=>`<button class="secondary" data-edit-order-item="${i.id}" data-order-id="${o.id}">Edit Qty · ${esc(i.description)}</button>`).join('')}
        <button class="secondary" data-discount-code="${o.id}">Apply Discount Code</button></div>
        ${ready?'':`<p class="muted">Scheduling locked · ${moneySafe(balance)} outstanding. Payment, qualifying financing or an authorized exception is required.</p>
        ${exceptionAccess?`<details><summary style="cursor:pointer">Management</summary><button class="secondary" data-delivery-exception="${o.id}">Authorize Delivery Exception</button></details>`:''}`}`}</div>`;
  }
  function autoshipCard(s){return `<div class="order-card"><div class="row between wrap"><div><b>Auto-Ship #${s.id}</b><div><span class="pill">${esc(s.status)}</span> · Every ${s.frequency_value} ${esc(s.frequency_unit)} · Next ${dateSafe(s.next_ship_date)}</div></div>${canFullOps()?`<button class="secondary" data-edit-autoship="${s.id}" ${s.status==='cancelled'?'disabled':''}>${s.external_subscription_id?'Cancel AutoShip':'Edit Auto-Ship'}</button>`:''}</div>${(s.items||[]).map(i=>`<div class="order-item"><div><b>${Number(i.quantity)} × ${esc(i.description)}</b><div class="muted">${esc(i.sku||'No SKU')} · ${moneySafe(i.unit_price)} each</div></div><b>${moneySafe(Number(i.quantity)*Number(i.unit_price))}</b></div>`).join('')||'<p class="muted">No recurring items.</p>'}</div>`}

  async function chooseCatalogProduct(){
    const term=prompt('Search hot tub by brand or model (example: 867, Vivre, 261, Cal Spas):','');if(term===null)return null;
    const rows=await api('/order-product-catalog?q='+encodeURIComponent(term));
    if(!rows.length){alert('No matching HTFO hot tub model found. Try the brand name or model number.');return null}
    const menu=rows.slice(0,10).map((p,i)=>`${i+1}. ${p.description} · ${p.sku||'No SKU'} · ${moneySafe(p.unit_price)}`).join('\n');
    const pick=Number(prompt(`Choose product number:\n\n${menu}`,'1')||0);return rows[pick-1]||null;
  }

  function bindOrderButtons(customerId,x){
    if($('#newSaleOrder'))$('#newSaleOrder').onclick=async()=>{
      try{
        const order=await api(`/customers/${customerId}/orders`,{method:'POST',body:JSON.stringify({order_type:'spa_sale',source:'in_store',status:'open'})});
        const product=await chooseCatalogProduct();
        if(!product)throw new Error('Choose a hot tub model for the sales order.');
        const salePrice=Math.max(0,Number(prompt(`Sale price for ${product.description}:`,Number(product.unit_price||0)>0?Number(product.unit_price).toFixed(2):'')||0));
        if(salePrice<=0)throw new Error('Enter the actual sale price.');
        await api(`/orders/${order.id}/add-item`,{method:'POST',body:JSON.stringify({catalog_id:product.id,unit_price:salePrice,quantity:1,scope:'one_time'})});
        for(const description of ['Cover Lifter — Spa Ease 100','Promo Step','Frog Ease Start-Up Kit']){
          await api(`/orders/${order.id}/add-item`,{method:'POST',body:JSON.stringify({description,unit_price:0,quantity:1,scope:'one_time'})});
        }
        await loadCustomer(customerId);
      }catch(e){alert(e.message)}
    };

    $$('[data-add-order-item]').forEach(b=>b.onclick=async()=>{const orderId=b.dataset.addOrderItem,order=(x.orders||[]).find(o=>String(o.id)===String(orderId));let product;try{product=await chooseCatalogProduct()}catch(e){return alert(e.message)}if(!product)return;const quantity=Math.max(.01,Number(prompt('Quantity:','1')||1));const recurring=confirm('Add this product to FUTURE AUTO-SHIPMENTS too?\n\nOK = recurring\nCancel = this shipment only');let recurringOrderId=order?.recurring_order_id||null;if(recurring&&!recurringOrderId){const active=(x.recurringOrders||[]).find(s=>s.status==='active');if(active)recurringOrderId=active.id;else return alert('This customer does not have an active auto-ship yet. Ray or Rick can create one.')}try{await api(`/orders/${orderId}/add-item`,{method:'POST',body:JSON.stringify({catalog_id:product.id,quantity,scope:recurring?'recurring':'one_time',recurring_order_id:recurringOrderId})});await loadCustomer(customerId)}catch(e){alert(e.message)}});
    $$('[data-discount-code]').forEach(b=>b.onclick=async()=>{const code=prompt('Approved discount code:','');if(!code)return;try{await api(`/orders/${b.dataset.discountCode}/apply-discount-code`,{method:'POST',body:JSON.stringify({code})});await loadCustomer(customerId)}catch(e){alert(e.message)}});
    $$('[data-edit-order-item]').forEach(b=>b.onclick=async()=>{const o=(x.orders||[]).find(v=>String(v.id)===b.dataset.orderId),i=o?.items?.find(v=>String(v.id)===b.dataset.editOrderItem);if(!i)return;const quantity=Math.max(.01,Number(prompt('Quantity:',i.quantity)||i.quantity));let updateRecurring=false;if(i.recurring_order_item_id)updateRecurring=confirm('Apply quantity change to FUTURE AUTO-SHIPMENTS too?');const body={quantity,update_recurring:updateRecurring};if(canFullOps()){const price=prompt('Unit price (manager override allowed):',i.unit_price);if(price!==null&&price!=='')body.unit_price=Math.max(0,Number(price)||0)}try{await api(`/orders/${o.id}/items/${i.id}`,{method:'PATCH',body:JSON.stringify(body)});await loadCustomer(customerId)}catch(e){alert(e.message)}});
    $$('[data-sale]').forEach(b=>b.onclick=()=>htPayment('o'+b.dataset.sale,api,()=>loadCustomer(customerId)));
    $$('[data-toggle-order]').forEach(b=>b.onclick=()=>{const box=$('#edit-sale-'+b.dataset.toggleOrder);box.hidden=!box.hidden;b.setAttribute('aria-expanded',String(!box.hidden))});
    $$('[data-schedule-delivery]').forEach(b=>b.onclick=async()=>{const o=(x.orders||[]).find(v=>String(v.id)===String(b.dataset.scheduleDelivery));if(!o)return;const balance=Math.max(0,Number(o.total_amount||0)-Number(o.amount_paid||0));if(balance>.005&&!o.finance_eligible&&!o.delivery_exception_authorized)return alert('Delivery is locked until the spa is paid in full or Rick/Ray authorizes an exception.');const date=prompt('Delivery date (YYYY-MM-DD):','');if(!date)return;const time=prompt('Delivery time (HH:MM):','09:00')||'09:00';try{const scheduled=new Date(`${date}T${time}:00`).toISOString();await api('/work-orders',{method:'POST',body:JSON.stringify({customer_id:customerId,customer_order_id:o.id,assigned_to:'Delivery',assigned_team:'Delivery',job_type:'delivery',scheduled_start:scheduled,complaint:`Spa delivery — ${o.order_number||('Order '+o.id)}`,status:'scheduled'})});alert('Delivery scheduled. It is now on the Delivery calendar.');await loadCustomer(customerId)}catch(e){alert(e.message)}});
    $$('[data-delivery-exception]').forEach(b=>b.onclick=async()=>{const reason=prompt('Reason for delivery payment exception (example: Cash due on delivery):','Cash due on delivery');if(!reason)return;try{await api(`/orders/${b.dataset.deliveryException}/delivery-exception`,{method:'POST',body:JSON.stringify({authorized:true,reason})});await loadCustomer(customerId)}catch(e){alert(e.message)}});

    if(canFullOps()){
      $$('[data-edit-order]').forEach(b=>b.onclick=async()=>{const o=(x.orders||[]).find(v=>String(v.id)===b.dataset.editOrder);if(!o)return;const ship=prompt('Scheduled ship date (YYYY-MM-DD):',o.scheduled_ship_date||'')??o.scheduled_ship_date;const status=prompt('Status (scheduled, processing, held, cancelled):',o.status)||o.status;try{await api(`/orders/${o.id}`,{method:'PATCH',body:JSON.stringify({scheduled_ship_date:ship,status})});await loadCustomer(customerId)}catch(e){alert(e.message)}});
      $$('[data-edit-autoship]').forEach(b=>b.onclick=async()=>{const s=(x.recurringOrders||[]).find(v=>String(v.id)===b.dataset.editAutoship);if(!s)return;if(s.external_subscription_id){
        if(!confirm('Cancel all future charges for this AutoShip?'))return;
        try{await api(`/recurring-orders/${s.id}`,{method:'PATCH',body:JSON.stringify({status:'cancelled'})});await loadCustomer(customerId)}catch(e){alert(e.message)}
        return;
      }const status=prompt('Auto-ship status (active, paused, cancelled):',s.status)||s.status;const frequency=Math.max(1,Number(prompt(`Frequency in ${s.frequency_unit}:`,s.frequency_value)||s.frequency_value));const next=prompt('Next ship date (YYYY-MM-DD):',s.next_ship_date||'')??s.next_ship_date;try{await api(`/recurring-orders/${s.id}`,{method:'PATCH',body:JSON.stringify({status,frequency_value:frequency,frequency_unit:s.frequency_unit,next_ship_date:next})});await loadCustomer(customerId)}catch(e){alert(e.message)}});
      if($('#newAutoship'))$('#newAutoship').onclick=async()=>{const frequency=Math.max(1,Number(prompt('How many days between shipments?','60')||60));const next=prompt('Next ship date (YYYY-MM-DD):','');if(!next)return;try{await api(`/customers/${customerId}/recurring-orders`,{method:'POST',body:JSON.stringify({frequency_value:frequency,frequency_unit:'days',next_ship_date:next,status:'active'})});await loadCustomer(customerId)}catch(e){alert(e.message)}};
      if($('#newDiscountCode'))$('#newDiscountCode').onclick=async()=>{const code=String(prompt('New discount code:','')||'').trim().toUpperCase();if(!code)return;const kind=confirm('OK = percentage discount\nCancel = fixed dollar discount')?'percent':'fixed';const value=Math.max(0,Number(prompt(kind==='percent'?'Discount percent:':'Discount dollars:','10')||0));const description=prompt('Description / reason:','Approved customer discount')||'';const minimum=Math.max(0,Number(prompt('Minimum order subtotal:','0')||0));try{await api('/order-discount-codes',{method:'POST',body:JSON.stringify({code,description,discount_type:kind,discount_value:value,minimum_subtotal:minimum})});alert(`Discount code ${code} created.`)}catch(e){alert(e.message)}};
    }
  }
})();