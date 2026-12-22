(()=>{
  const d=document.createElement('dialog');
  d.id='workOrderDetailDialog';
  d.innerHTML=`<div class="dialog-form" style="min-width:min(920px,94vw)"><div class="row between wrap"><div><h2 id="woDetailTitle">Work Order</h2><div id="woDetailStatus" class="muted"></div></div><button type="button" class="secondary" id="woDetailClose">Close</button></div><div id="woDetailBody"></div><div class="row end wrap" id="woDetailActions"></div></div>`;
  document.body.appendChild(d);
  $('#woDetailClose').onclick=()=>d.close();

  function detailLine(label,value){return value?`<div><b>${esc(label)}:</b> ${esc(value)}</div>`:''}
  function formatAddress(w){return [w.street,w.street2,w.city,w.state,w.zip].filter(Boolean).join(', ')}
  function val(v){return v==null?'':String(v)}
  function n(v){const x=Number(v);return Number.isFinite(x)?x:0}
  let currentId=null,currentDetail=null,partTimer=null;

  async function renderInvoiceItems(id){
    const box=$('#woPartsBox');
    if(!box)return;
    try{
      const x=await api(`/work-orders/${id}/invoice-items`);
      box.innerHTML=`<div class="row between wrap"><h3 style="margin:.2rem 0">Parts / Line Items</h3><button type="button" id="woAddPartBtn">+ Add Part</button></div>
        ${x.items.length?x.items.map(i=>`<div class="item"><div class="row between wrap"><div><b>${esc(i.description)}</b>${i.sku?`<div class="muted">${esc(i.sku)}</div>`:''}</div><div><b>${esc(i.quantity)} × ${money(i.unit_price)} = ${money(i.line_total)}</b> <button type="button" class="secondary" data-remove-item="${i.id}" style="padding:.35rem .55rem">Remove</button></div></div></div>`).join(''):'<p class="muted">No parts have been added to this work order yet.</p>'}
        <div class="row end wrap"><span>Parts subtotal: <b>${money(x.totals.parts_subtotal)}</b></span><span>Tax: <b>${money(x.totals.tax)}</b></span><span>Total: <b>${money(x.totals.total)}</b></span></div>
        <div id="woPartPicker" hidden style="margin-top:1rem;border-top:1px solid #dfe5ec;padding-top:1rem"><h3>Add Part</h3><input id="woPartSearch" placeholder="Search part number, description, brand…"><div id="woPartResults" class="list"></div></div>`;
      $('#woAddPartBtn').onclick=()=>{const p=$('#woPartPicker');p.hidden=!p.hidden;if(!p.hidden){$('#woPartSearch').focus();searchParts('')}};
      $$('[data-remove-item]').forEach(b=>b.onclick=async()=>{if(!confirm('Remove this part from the work order?'))return;try{await api(`/work-orders/${id}/invoice-items/${b.dataset.removeItem}`,{method:'DELETE'});await refreshWorkOrder(id)}catch(e){alert(e.message)}});
      $('#woPartSearch').oninput=()=>{clearTimeout(partTimer);partTimer=setTimeout(()=>searchParts($('#woPartSearch').value||''),250)};
    }catch(e){box.innerHTML=`<p class="error">${esc(e.message)}</p>`}
  }

  async function searchParts(term){
    const out=$('#woPartResults');if(!out)return;
    try{
      const rows=await api('/parts?q='+encodeURIComponent(term||''));
      out.innerHTML=rows.slice(0,30).map(p=>`<div class="item"><div class="row between wrap"><div><b>${esc(p.description)}</b><div class="muted">${esc([p.brand,p.manufacturer_part_number||p.supplier_part_number].filter(Boolean).join(' · '))}</div></div><div class="row"><b>${money(p.calculated_sell_price)}</b><input type="number" min="0.01" step="0.01" value="1" data-part-qty="${p.id}" style="width:85px"><button type="button" data-add-part="${p.id}">Add</button></div></div></div>`).join('')||'<p class="muted">No matching parts found.</p>';
      $$('[data-add-part]').forEach(b=>b.onclick=async()=>{const qty=$(`[data-part-qty="${b.dataset.addPart}"]`)?.value||1;try{await api(`/work-orders/${currentId}/invoice-items/part`,{method:'POST',body:JSON.stringify({part_id:b.dataset.addPart,quantity:qty})});await refreshWorkOrder(currentId)}catch(e){alert(e.message)}});
    }catch(e){out.innerHTML=`<p class="error">${esc(e.message)}</p>`}
  }

  function renderDeliveryOrder(x,w){
    if(String(w.job_type||'').toLowerCase()!=='delivery')return '';
    const actual=Array.isArray(x.deliveryOrderItems)?x.deliveryOrderItems:[];
    const statuses=Array.isArray(w.delivery_item_statuses)?w.delivery_item_statuses:[];
    const statusByKey=new Map(statuses.map(i=>[String(i.key),i]));
    const standard=[
      {key:'cover-lifter',description:'Cover lifter / accessory'+(w.delivery_cover_lifter?' — '+w.delivery_cover_lifter:''),quantity:1},
      {key:'promo-step',description:'Promo Step',quantity:1},
      {key:'frog-ease-kit',description:'Frog Ease Start-Up Kit (chem kit)',quantity:1}
    ];
    const items=[...standard,...actual.map(i=>({key:'order-'+i.id,description:String(i.description||'Order item'),quantity:Number(i.quantity)||1}))];
    const label=s=>s==='delivered'?'DELIVERED':s==='owed'?'OWED TO CUSTOMER':s==='backordered'?'BACKORDERED — OWED TO CUSTOMER':s==='not_included'?'NOT INCLUDED':'NOT CHECKED';
    return `<div class="card" id="woDeliveryOrderBox">
      <div class="row between wrap"><div><h3 style="margin:.2rem 0">Delivery Items & Follow-up</h3><div class="muted">${x.deliveryOrder?.order_number?esc(x.deliveryOrder.order_number):'Linked delivery package'}</div></div><span class="pill">DELIVERY</span></div>
      <div style="margin-top:.7rem"><b>Customer items</b></div>
      ${items.map(i=>{const s=statusByKey.get(i.key);return `<div class="item"><b>${esc(String(i.quantity))} × ${esc(i.description)} · ${esc(label(s?.status))}</b>${s?.note&&['owed','backordered'].includes(s.status)?`<div class="muted">Office follow-up: ${esc(s.note)}</div>`:''}</div>`}).join('')}
      ${statuses.length?'':'<p class="muted">Delivery item status has not been recorded yet.</p>'}
      <div class="muted" style="margin-top:.65rem">Items marked owed or backordered remain due to the customer and need office follow-up.</div>
    </div>`;
  }

  function renderServiceEditor(w){
    return `<div class="card" id="woServiceEditBox"><div class="row between wrap"><h3 style="margin:.2rem 0">Service / Labor</h3><button type="button" id="woEditServiceBtn">Edit Service</button></div>
      <div id="woServiceReadout">
        <div class="row wrap"><span>Labor hours: <b>${esc(val(w.labor_hours||0))}</b></span><span>Labor: <b>${money(w.labor_amount)}</b></span><span>Travel: <b>${esc(val(w.travel_minutes||0))} min</b></span><span>Trip: <b>${money(w.trip_amount)}</b></span></div>
      </div>
      <form id="woServiceForm" hidden>
        <div class="grid2">
          <label>Labor hours<input name="labor_hours" type="number" min="0" step="0.25" value="${esc(val(w.labor_hours||0))}"></label>
          <label>Travel minutes<input name="travel_minutes" type="number" min="0" step="1" value="${esc(val(w.travel_minutes||0))}"></label>
          <label>Status<select name="status"><option value="scheduled">scheduled</option><option value="in_progress">in progress</option><option value="waiting_parts">waiting parts</option><option value="completed">completed</option><option value="cancelled">cancelled</option></select></label>
          <label>Trip charge override ($)<input name="trip_charge_override" type="number" min="0" step="0.01" placeholder="Leave blank for automatic" value="${w.trip_charge_override==null?'':esc(val(w.trip_charge_override))}"></label>
        </div>
        <label>Diagnosis<textarea name="diagnosis">${esc(w.diagnosis||'')}</textarea></label>
        <label>Work performed<textarea name="work_performed">${esc(w.work_performed||'')}</textarea></label>

        <label>Override reason (only needed if changing an automatic charge)<input name="charge_override_reason" value="${esc(w.charge_override_reason||'')}"></label>
        <div class="row end"><button type="button" class="secondary" id="woCancelServiceEdit">Cancel</button><button type="submit">Save Service</button></div>
      </form>
    </div>`;
  }

  async function prepareBill(id){
    return await api('/work-orders/'+id+'/bill/prepare',{method:'POST',body:'{}'});
  }
  async function sendBill(id,channel){
    const label=channel==='sms'?'text message':'email';
    if(!confirm('Send this bill to the customer by '+label+'?'))return;
    try{
      const x=await api('/work-orders/'+id+'/bill/send',{method:'POST',body:JSON.stringify({channel})});
      alert('Bill sent. Balance due: '+money(x.balance));
      await refreshWorkOrder(id);
    }catch(e){alert(e.message)}
  }
  async function printBill(id){
    try{
      const x=await prepareBill(id),w=x.workOrder,i=x.invoice;
      const win=window.open('','_blank','width=800,height=900');
      if(!win)return alert('Please allow pop-ups to print the bill.');
      const rows=[['Diagnostic',w.diagnostic_amount],['Labor',w.labor_amount],...(x.lineItems||[]).map(li=>[(li.description||'Part')+(li.quantity?(' × '+li.quantity):''),li.line_total]),['Trip',w.trip_amount],['Tax',w.tax_amount]];
      const html='<!doctype html><html><head><title>'+esc(i.invoice_number)+'</title><style>body{font-family:Arial,sans-serif;color:#17202a;padding:32px;max-width:800px;margin:auto}h1{margin-bottom:0}.muted{color:#65717d}.row{display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid #ddd}.total{font-size:1.2rem;font-weight:700}.section{margin-top:24px}</style></head><body>'+
        '<h1>Hot Tub Factory Outlet</h1><div class="muted">Service Invoice '+esc(i.invoice_number)+' · Work Order '+esc(w.work_order_number)+'</div>'+
        '<div class="section"><b>'+esc(w.customer_name||'')+'</b><br>'+esc([w.street,w.street2,w.city,w.state,w.zip].filter(Boolean).join(', '))+'<br>'+esc(w.phone||'')+(w.email?' · '+esc(w.email):'')+'</div>'+
        '<div class="section"><h3>Service</h3><div>'+esc([w.equipment_type,w.brand,w.model].filter(Boolean).join(' '))+'</div>'+(w.complaint?'<p><b>Service request:</b> '+esc(w.complaint)+'</p>':'')+(w.diagnosis?'<p><b>Diagnosis:</b> '+esc(w.diagnosis)+'</p>':'')+(w.work_performed?'<p><b>Work performed:</b> '+esc(w.work_performed)+'</p>':'')+'</div>'+
        '<div class="section">'+rows.map(r=>'<div class="row"><span>'+esc(r[0])+'</span><b>'+money(r[1])+'</b></div>').join('')+'<div class="row total"><span>Total</span><b>'+money(i.total_amount)+'</b></div><div class="row"><span>Paid</span><b>'+money(i.amount_paid)+'</b></div><div class="row total"><span>'+(Number(x.balance||0)<=0?'PAID IN FULL':'Balance Due')+'</span><b>'+money(x.balance)+'</b></div></div></body></html>';
      win.document.write(html);win.document.close();win.focus();win.print();
    }catch(e){alert(e.message)}
  }
  async function finalizeBillAndCharge(id,w){
    if(String(w.payment_status||'')!=='card_on_file')return alert('This customer does not have a card on file.');
    try{
      const bill=await prepareBill(id),balance=Number(bill.balance||0);
      if(balance<=0)return alert('This work order is already paid in full.');
      const label=(w.card_brand||'Card')+' •••• '+(w.card_last_four||'');
      if(!confirm('Charge '+label+' '+money(balance)+' for this completed service work?'))return;
      const r=await api('/invoices/'+bill.invoice.id+'/charge-card-on-file',{method:'POST',body:JSON.stringify({amount:balance})});
      alert('Payment approved'+(r.transaction_id?' · Transaction '+r.transaction_id:'')+'.');
      await refreshWorkOrder(id);
    }catch(e){alert(e.message)}
  }
  async function finalizeCashCheckBill(id){
    try{
      const bill=await prepareBill(id);
      alert('Bill prepared. Amount to collect on site: '+money(bill.balance));
      await refreshWorkOrder(id);
    }catch(e){alert(e.message)}
  }
  async function refreshWorkOrder(id){
    const x=await api(`/work-orders/${id}/detail`),w=x.workOrder;
    currentId=String(id);currentDetail=x;
    $('#woDetailTitle').textContent=w.work_order_number||'Work Order';
    $('#woDetailStatus').textContent=`${w.status||''}${w.priority?` · ${w.priority} priority`:''}`;
    $('#woDetailBody').innerHTML=`
      <div class="detail-grid">
        <div class="card">
          <h3>Customer</h3>
          ${detailLine('Name',w.customer_name)}
          ${detailLine('Phone',w.phone)}
          ${detailLine('Email',w.email)}
          ${detailLine('Address',formatAddress(w))}
          <h3>Appointment</h3>
          ${detailLine('Scheduled',dt(w.scheduled_start))}
          ${detailLine('Assigned to',w.assigned_to)}
          ${detailLine('Team',w.assigned_team)}
          ${detailLine('Job type',w.job_type)}
          ${detailLine('Appointment length',w.appointment_minutes?`${w.appointment_minutes} minutes`:'')}
        </div>
        <div class="card">
          <h3>Product / Equipment</h3>
          ${detailLine('Type',w.equipment_type)}
          ${detailLine('Brand',w.brand)}
          ${detailLine('Model',w.model)}
          ${detailLine('Serial number',w.serial_number)}
          ${detailLine('Installed/Purchased',w.install_date)}
          ${detailLine('Warranty through',w.warranty_expires)}
          <h3>Service Information</h3>
          ${detailLine('Customer complaint',w.complaint)}
          ${detailLine('Diagnosis',w.diagnosis)}
          ${detailLine('Work performed',w.work_performed)}
          ${String(w.job_type||'').toLowerCase()==='delivery'?detailLine('Internal notes',w.internal_notes):''}
        </div>
      </div>
      ${String(w.job_type||'').toLowerCase()!=='delivery'?`<section class="card" id="woTechnicianPanel"><h3 style="margin:.2rem 0">Technician Notes & Photos</h3>
        <div id="woNoteHistory" style="white-space:pre-wrap;overflow-wrap:anywhere;margin:.65rem 0">${esc(w.internal_notes||'No notes yet.')}</div>
        <form id="woProgressNoteForm"><label>Add technician notes<textarea id="woProgressNote" rows="4" maxlength="4000" required placeholder="What did you find? What did you repair? What is still needed?"></textarea></label>
        <div class="row wrap"><button type="submit" id="woSaveProgressNote">Save Notes / Progress</button><button type="button" class="secondary" id="woCompleteService">Complete Work Order</button></div><p id="woProgressNoteStatus" role="status"></p></form>
        <div id="woEvidencePanel"></div></section>`:''}
      ${renderDeliveryOrder(x,w)}
      ${String(w.job_type||'').toLowerCase()==='delivery'?`<div class="card"><h3>Delivery Completion</h3><p class="muted">For a new delivery, use the full customer acceptance checklist. For deliveries performed before the digital process, owners can record historical completion without inventing missing signatures or photos.</p><button type="button" id="woOpenDeliveryChecklist" class="secondary">Open Full Delivery Checklist</button>${x.canCompleteHistoricalDelivery&&String(w.status||'').toLowerCase()!=='completed'?`<div style="margin-top:1rem"><h4>Already Delivered? (Historical Jobs Only)</h4><label>Actual delivery date<input id="woHistoricalDate" type="date" max="${new Date().toISOString().slice(0,10)}"></label><label>How was this delivery confirmed?<textarea id="woHistoricalReason" rows="3" placeholder="Example: Verified against the signed paper delivery receipt and office records."></textarea></label><button type="button" id="woCompleteHistorical">Record Historical Delivery Completion</button><p class="muted">Records your name, date, and explanation. Does not create a customer signature or delivery photos.</p></div>`:''}</div>`:renderServiceEditor(w)}
      <div class="card" id="woPartsBox"><p class="muted">Loading parts…</p></div>
      <div class="card"><div class="row between wrap"><div><h3 style="margin:.2rem 0">${String(w.job_type||'').toLowerCase()==='delivery'?'Delivery Charges':'Charges / Customer Receipt'}</h3><div class="muted">This work order is the detailed customer bill and receipt.</div></div><div class="row wrap"><button type="button" class="secondary" id="woPrintBill">Print</button><button type="button" class="secondary" id="woTextBill" ${w.phone?'':'disabled'}>Text Copy</button><button type="button" class="secondary" id="woEmailBill" ${w.email?'':'disabled'}>Email Copy</button></div></div>
        <div class="row wrap"><span>Diagnostic: <b>${money(w.diagnostic_amount)}</b></span><span>Labor: <b>${money(w.labor_amount)}</b></span><span>Parts: <b>${money(w.parts_amount)}</b></span><span>Trip: <b>${money(w.trip_amount)}</b></span><span>Tax: <b>${money(w.tax_amount)}</b></span><span>Total: <b>${money(w.total_amount)}</b></span></div>
        <div style="margin-top:.8rem;padding-top:.8rem;border-top:1px solid #e3e8ee">${w.payment_status==='card_on_file'?`<div class="row between wrap"><div><b>Payment method:</b> ${esc(w.card_brand||'Card')} •••• ${esc(w.card_last_four||'')}<div class="muted">Finalize the work order, then charge the authorized card on file.</div></div><button type="button" id="woChargeCard" ${String(w.status||'').toLowerCase()==='completed'?'':'disabled'}>${String(w.status||'').toLowerCase()==='completed'?'Charge Card on File':'Complete Work Order Before Charging'}</button></div>`:w.payment_status==='cash_check_approved'?`<div class="row between wrap"><div><b>Payment method:</b> Cash / Check<div class="muted">Prepare the final bill so the technician can collect the exact balance on site.</div></div><button type="button" id="woPrepareCashBill" ${String(w.status||'').toLowerCase()==='completed'?'':'disabled'}>${String(w.status||'').toLowerCase()==='completed'?'Prepare Bill for On-Site Payment':'Complete Work Order Before Final Bill'}</button></div>`:`<div class="payment-needed"><b>Payment method not ready.</b> Add a card on file or approve cash/check before final collection.</div>`}</div>
      </div>
      ${x.invoices.length?`<div class="card"><h3>Payment Status</h3>${x.invoices.map(i=>{const bal=Math.max(0,Number(i.total_amount||0)-Number(i.amount_paid||0));return `<div class="item"><div class="row between wrap"><div><b>${esc(i.invoice_number)}</b> · ${esc(i.status)}<div>Total ${money(i.total_amount)} · Paid ${money(i.amount_paid||0)}</div></div><strong>${bal>.001?'Balance '+money(bal):'PAID IN FULL'}</strong></div></div>`}).join('')}<p class="muted">The invoice record is kept for accounting; the work order is the detailed customer-facing bill/receipt.</p></div>`:''}
      ${x.estimates.length?`<div class="card"><h3>Estimates</h3>${x.estimates.map(i=>`<div>${esc(i.estimate_number)} · ${esc(i.status)} · ${money(i.total_amount)}</div>`).join('')}</div>`:''}
    `;
    const status=$('#woServiceForm [name="status"]');if(status)status.value=w.status||'scheduled';
    if($('#woEditServiceBtn'))$('#woEditServiceBtn').onclick=()=>{$('#woServiceReadout').hidden=true;$('#woEditServiceBtn').hidden=true;$('#woServiceForm').hidden=false};
    if($('#woCancelServiceEdit'))$('#woCancelServiceEdit').onclick=()=>{$('#woServiceForm').hidden=true;$('#woServiceReadout').hidden=false;$('#woEditServiceBtn').hidden=false};
    if($('#woServiceForm'))$('#woServiceForm').onsubmit=async e=>{
      e.preventDefault();const b=Object.fromEntries(new FormData(e.currentTarget));
      b.labor_hours=n(b.labor_hours);b.travel_minutes=n(b.travel_minutes);
      if(b.trip_charge_override==='')delete b.trip_charge_override;else b.trip_charge_override=n(b.trip_charge_override);
      try{await api(`/work-orders/${id}`,{method:'PATCH',body:JSON.stringify(b)});await refreshWorkOrder(id);await loadWorkOrders();if(activeCustomerId)try{await loadCustomer(activeCustomerId)}catch{}}catch(err){alert(err.message)}
    };
    if($('#woProgressNoteForm')){
      $('#woProgressNoteForm').onsubmit=async e=>{
        e.preventDefault();
        const input=$('#woProgressNote'),status=$('#woProgressNoteStatus'),btn=$('#woSaveProgressNote'),note=input.value.trim();
        if(!note){status.textContent='Enter a note first.';return}
        btn.disabled=true;status.textContent='Saving…';
        try{
          const saved=await api('/field/work-orders/'+id+'/notes',{method:'POST',body:JSON.stringify({note})});
          $('#woNoteHistory').textContent=saved.internal_notes||'';
          if(input.value.trim()===note)input.value='';
          status.textContent='Note saved. Work order status and charges unchanged.';
        }catch(error){status.textContent=error.message}
        finally{btn.disabled=false}
      };
      $('#woCompleteService').onclick=()=>{
        if($('#woProgressNote').value.trim()){alert('Save your technician note first.');return}
        $('#woEditServiceBtn').click();
        const status=$('#woServiceForm [name="status"]');status.value='completed';
        $('#woServiceForm').scrollIntoView({block:'start',behavior:'smooth'});
      };
      try{
        if(typeof window.mountServiceEvidence!=='function')throw Error('Photo upload unavailable. Reopen the page.');
        window.mountServiceEvidence($('#woEvidencePanel'),{jobId:id,token:()=>token});
      }catch(error){$('#woEvidencePanel').textContent=error.message}
    }
    $('#woDetailActions').innerHTML=x.canDelete?`<button type="button" class="secondary" id="woDeleteBtn">Delete Work Order</button>`:'';
    if($('#woOpenDeliveryChecklist'))$('#woOpenDeliveryChecklist').onclick=()=>{window.location.assign('/field?workOrder='+encodeURIComponent(id)+'&return=operations')};
    if($('#woCompleteHistorical'))$('#woCompleteHistorical').onclick=async()=>{
      const actual_delivery_date=$('#woHistoricalDate')?.value||'',reason=$('#woHistoricalReason')?.value?.trim()||'';
      if(!actual_delivery_date)return alert('Enter the actual delivery date.');
      if(reason.length<12)return alert('Explain how you verified this older delivery (at least 12 characters).');
      if(!confirm('Mark this historical delivery completed based on the date and explanation entered? No missing customer proof will be fabricated.'))return;
      const btn=$('#woCompleteHistorical');btn.disabled=true;
      try{
        await api('/work-orders/'+id+'/complete-historical-delivery',{method:'POST',body:JSON.stringify({actual_delivery_date,reason})});
        await refreshWorkOrder(id);await loadWorkOrders();if(typeof loadDashboard==='function')await loadDashboard();
        alert('Historical delivery completed and recorded in the work order audit notes.');
      }catch(e){alert(e.message)}finally{if(btn?.isConnected)btn.disabled=false}
    };
    if($('#woChargeCard'))$('#woChargeCard').onclick=()=>finalizeBillAndCharge(id,w);
    if($('#woPrepareCashBill'))$('#woPrepareCashBill').onclick=()=>finalizeCashCheckBill(id);
    if($('#woPrintBill'))$('#woPrintBill').onclick=()=>printBill(id);
    if($('#woTextBill'))$('#woTextBill').onclick=()=>sendBill(id,'sms');
    if($('#woEmailBill'))$('#woEmailBill').onclick=()=>sendBill(id,'email');
    if($('#woDeleteBtn')) $('#woDeleteBtn').onclick=async()=>{
      if(!confirm(`Delete work order ${w.work_order_number}? This is only for a mistaken/unneeded work order.`))return;
      try{await api(`/work-orders/${id}`,{method:'DELETE'});d.close();await loadWorkOrders();if(activeCustomerId)try{await loadCustomer(activeCustomerId)}catch{}}catch(e){alert(e.message)}
    };
    await renderInvoiceItems(id);
  }

  async function openWorkOrderDetail(id){
    try{await refreshWorkOrder(id);d.showModal()}catch(e){alert(e.message)}
  }
  window.openHtfoWorkOrderDetail=openWorkOrderDetail;

  const originalWorkCard=workCard;
  workCard=function(w){return `<button type="button" class="item work-order-row" data-work-id="${w.id}" style="width:100%;text-align:left;color:inherit;background:white">${originalWorkCard(w).replace(/^<div class="item">|<\/div>$/g,'')}</button>`};
  const originalLoadWorkOrders=loadWorkOrders;
  loadWorkOrders=async function(){await originalLoadWorkOrders();$$('[data-work-id]').forEach(b=>b.onclick=()=>openWorkOrderDetail(b.dataset.workId))};
  const originalLoadCustomer=loadCustomer;
  loadCustomer=async function(id){await originalLoadCustomer(id);$$('[data-work-id]').forEach(b=>b.onclick=()=>openWorkOrderDetail(b.dataset.workId))};
  document.addEventListener('click',e=>{const b=e.target.closest?.('[data-work-id]');if(b){e.preventDefault();openWorkOrderDetail(b.dataset.workId)}});
})();
