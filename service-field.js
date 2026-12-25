const API=(localStorage.getItem('htfoServiceApi')||'').replace(/\/$/,'')+'/api/service';
let token=sessionStorage.getItem('htfoServiceToken')||'',user=null,currentJob=null,currentInvoice=null,fieldMonth=new Date(new Date().getFullYear(),new Date().getMonth(),1),lastCalendarRows=[];
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)],money=n=>Number(n||0).toLocaleString('en-US',{style:'currency',currency:'USD'}),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(path,opts={}){const r=await fetch(API+path,{...opts,headers:{'Content-Type':'application/json',...(opts.headers||{}),...(token?{Authorization:`Bearer ${token}`}:{})}}),j=await r.json().catch(()=>({}));if(!r.ok){if(r.status===401)logout();throw new Error(j.error||`Request failed (${r.status})`)}return j}
function logout(){token='';user=null;sessionStorage.removeItem('htfoServiceToken');$('#app').hidden=true;$('#login').hidden=false}
function localYmd(d=new Date()){return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}
function time(v){return v?new Date(v).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'}):'Unscheduled'}
function addr(w){return [w.street,w.street2,w.city,w.state,w.zip].filter(Boolean).join(', ')}
function wazeUrl(w){const a=addr(w);return a?`https://waze.com/ul?q=${encodeURIComponent(a)}&navigate=yes`:''}
function wazeLink(w,label='Open in Waze'){const u=wazeUrl(w);return u?`<a class=\"waze-link\" href=\"${u}\" target=\"_blank\" rel=\"noopener\">${esc(label)}</a>`:''}
function mine(rows){if(!user?.name&&!user?.username)return rows;const who=String(user?.name||user?.username||'').trim().toLowerCase(),role=String(user?.role||'').toLowerCase();return rows.filter(w=>role==='delivery'?['delivery','delivery_followup'].includes(String(w.job_type||'').toLowerCase()):[w.assigned_to,w.assigned_team].some(v=>String(v||'').trim().toLowerCase()===who))}
function canManageCalendar(){return ['admin','owner','manager','service_manager'].includes(String(user?.role||'').toLowerCase())}
function isTechnician(){return String(user?.role||'').toLowerCase()==='technician'}
function visibleRows(rows){return canManageCalendar()?rows:mine(rows)}
async function boot(){if(!token)return;try{const x=await api('/me');user=x.user;showApp()}catch{logout()}}
function showApp(){$('#login').hidden=true;$('#app').hidden=false;$('#who').textContent=user?.name||user?.username||'';const deliveryUser=String(user?.role||'').toLowerCase()==='delivery'||/delivery/i.test(String(user?.name||user?.username||''));if(deliveryUser){const h=$('#jobsView h1');if(h)h.textContent='Delivery Loop';const w=$('#weekView h1');if(w)w.textContent='Upcoming Deliveries';}$('[data-manager-only]').forEach(x=>x.hidden=!canManageCalendar());$('#todayLabel').textContent=new Date().toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'});$('#showAll').checked=canManageCalendar();const showAllWrap=$('#showAll')?.closest?.('label');if(showAllWrap)showAllWrap.hidden=!canManageCalendar();$('#showAll').disabled=!canManageCalendar();$('#weekSubtitle').textContent=canManageCalendar()?'Full dispatch view. Tap a job to open it.':'Your assigned calls for the next 7 days.';$('#calendarSubtitle').textContent=canManageCalendar()?'Full dispatch calendar — tap a day to schedule, edit, or reassign.':'Your assigned calendar — tap a day, then tap an appointment to open it.';showFieldView('jobsView');const requestedId=new URLSearchParams(location.search).get('workOrder');if(requestedId){openJob(requestedId).catch(e=>{alert('Unable to open this work order: '+e.message);showFieldView('jobsView')})}}
function showFieldView(id){if(id==='calendarView'&&!canManageCalendar())id='jobsView';$('.fieldview').forEach(v=>v.hidden=v.id!==id);$('[data-field-view]').forEach(b=>b.classList.toggle('active',b.dataset.fieldView===id));if(id==='jobsView')loadJobs();if(id==='weekView')loadWeek();if(id==='partsView')loadFieldParts();if(id==='calendarView')loadFieldCalendar()}
$$('[data-field-view]').forEach(b=>b.onclick=()=>showFieldView(b.dataset.fieldView));
async function fieldLogin(e){if(e)e.preventDefault();const errBox=$('#loginError');const btn=$('#fieldSignIn');errBox.textContent='Signing in…';if(btn){btn.disabled=true;btn.textContent='Signing in…'}try{const username=$('#username').value.trim(),password=$('#password').value;if(!username||!password)throw new Error('Enter username and password.');const x=await api('/auth/login',{method:'POST',body:JSON.stringify({username,password})});token=x.token;user=x.user;sessionStorage.setItem('htfoServiceToken',token);errBox.textContent='';showApp()}catch(err){const msg=err?.message||'Unable to sign in.';errBox.textContent=msg;alert(msg)}finally{if(btn){btn.disabled=false;btn.textContent='Sign in'}}}
$('#loginForm').onsubmit=fieldLogin;
$('#logout').onclick=logout;$('#backJobs').onclick=()=>showFieldView('jobsView');$('#showAll').onchange=()=>{if(!canManageCalendar()){$('#showAll').checked=false}loadJobs()};
async function loadJobs(){const rows=await api('/work-orders');const today=localYmd();let items=rows.filter(w=>w.scheduled_start&&localYmd(new Date(w.scheduled_start))===today);if(!canManageCalendar()||!$('#showAll').checked)items=mine(items);items.sort((a,b)=>new Date(a.scheduled_start)-new Date(b.scheduled_start));$('#jobs').innerHTML=items.map(w=>`<article class="job"><div class="row"><span class="pill">${esc(w.status)}</span><span class="muted">${esc(w.assigned_to||'Unassigned')}</span></div><h3>${time(w.scheduled_start)} · ${esc(w.customer_name||'Customer')}</h3><div>${esc(w.complaint||'Service call')}</div><div class="muted">${esc([w.city,w.state].filter(Boolean).join(', '))}</div><div>${wazeLink(w,'Navigate with Waze')}</div><button class="primary" data-open="${w.id}">${w.job_type==='delivery'?'Open Delivery':'Open Job'}</button></article>`).join('')||'<div class="card"><b>No jobs shown.</b><p class="muted">Use “Show all techs” if you need to see the full dispatch schedule.</p></div>';$$('[data-open]').forEach(b=>b.onclick=()=>openJob(b.dataset.open))}
async function loadWeek(){const start=new Date();start.setHours(0,0,0,0);const end=new Date(start);end.setDate(end.getDate()+7);const rows=visibleRows(await api(`/work-orders?from=${encodeURIComponent(start.toISOString())}&to=${encodeURIComponent(end.toISOString())}`)).filter(w=>w.scheduled_start).sort((a,b)=>new Date(a.scheduled_start)-new Date(b.scheduled_start));let last='';$('#weekJobs').innerHTML=rows.map(w=>{const d=new Date(w.scheduled_start),key=localYmd(d);let head='';if(key!==last){last=key;head=`<h3>${d.toLocaleDateString('en-US',{weekday:'long',month:'short',day:'numeric'})}</h3>`}return `${head}<article class="job"><div class="row"><span class="pill">${esc(w.status)}</span><span class="muted">${esc(w.assigned_to||'')}</span></div><h3>${time(w.scheduled_start)} · ${esc(w.customer_name||'Customer')}</h3><div>${esc(w.complaint||'Service call')}</div><div class="muted">${esc([w.city,w.state].filter(Boolean).join(', '))}</div><div>${wazeLink(w,'Navigate with Waze')}</div><button class="primary" data-open-week="${w.id}">${w.job_type==='delivery'?'Open Delivery':'Open Job'}</button></article>`}).join('')||'<div class="card"><b>No jobs scheduled in the next 7 days.</b></div>';$$('[data-open-week]').forEach(b=>b.onclick=()=>openJob(b.dataset.openWeek))}
function monthBounds(d){const start=new Date(d.getFullYear(),d.getMonth(),1);const end=new Date(d.getFullYear(),d.getMonth()+1,1);return{start,end}}
async function loadFieldCalendar(){const {start,end}=monthBounds(fieldMonth);lastCalendarRows=visibleRows(await api(`/work-orders?from=${encodeURIComponent(start.toISOString())}&to=${encodeURIComponent(end.toISOString())}`)).filter(w=>w.scheduled_start);$('#fieldMonthLabel').textContent=(canManageCalendar()?'Dispatch Calendar — ':'My Calendar — ')+fieldMonth.toLocaleDateString('en-US',{month:'long',year:'numeric'});const first=new Date(fieldMonth.getFullYear(),fieldMonth.getMonth(),1),gridStart=new Date(first);gridStart.setDate(first.getDate()-first.getDay());let html=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d=>`<div class="calhead">${d}</div>`).join('');for(let i=0;i<42;i++){const d=new Date(gridStart);d.setDate(gridStart.getDate()+i);const key=localYmd(d),items=lastCalendarRows.filter(w=>localYmd(new Date(w.scheduled_start))===key);html+=`<button type="button" class="calday ${d.getMonth()!==fieldMonth.getMonth()?'other':''} ${items.length?'hasjobs':''}" data-cal-date="${key}"><span class="date">${d.getDate()}</span>${items.length?`<span class="count">${items.length} job${items.length===1?'':'s'}</span>`:''}</button>`}$('#fieldCalendar').innerHTML=html;$$('[data-cal-date]').forEach(b=>b.onclick=()=>showCalendarDay(b.dataset.calDate));$('#calendarDayDetail').hidden=true}
function fieldAssigneeClass(w){const who=String(w.assigned_to||w.assigned_team||'Unassigned').trim().toLowerCase();if(String(w.job_type||'').toLowerCase()==='delivery'||who==='delivery')return'delivery';if(who==='bill')return'bill';if(who==='rick')return'rick';if(who==='ray')return'ray';if(who==='dave')return'dave';return'unassigned'}
function showCalendarDay(key){
  const items=lastCalendarRows.filter(w=>localYmd(new Date(w.scheduled_start))===key).sort((a,b)=>new Date(a.scheduled_start)-new Date(b.scheduled_start));
  const d=new Date(key+'T12:00:00');
  $('#calendarDayDetail').hidden=false;
  $('#calendarDayDetail').innerHTML=`<div class="row between"><h2>${d.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'})}</h2>${canManageCalendar()?'<button class="primary" id="calendarAddJob">+ Schedule</button>':''}</div>`+
    (items.length?items.map(w=>`<button type="button" class="job calendar-job cal-${fieldAssigneeClass(w)}" data-calendar-open="${w.id}" style="width:100%;text-align:left"><div class="row"><span class="pill">${esc(w.status)}</span><span class="muted">${esc(w.assigned_to||w.assigned_team||'')}</span></div><h3>${time(w.scheduled_start)} · ${esc(w.customer_name||'Customer')}</h3><div>${esc(w.complaint||'Service call')}</div><div class="muted">${esc(w.job_type==='delivery'?'Delivery':'Service')}</div></button>`).join(''):'<p class="muted">No assigned appointments on this day.</p>');
  $$('[data-calendar-open]').forEach(b=>b.onclick=()=>openJob(b.dataset.calendarOpen));
  if(canManageCalendar()&&$('#calendarAddJob'))$('#calendarAddJob').onclick=()=>openDispatch(key);
}
async function openDispatchEditor({date='',work=null}={}){if(!canManageCalendar())return;$('#dispatchWorkId').value=work?.id||'';$('#dispatchTitle').textContent=work?'Edit / Reassign Job':'Schedule Job';$('#dispatchCustomerWrap').hidden=Boolean(work);if(!work){const customers=await api('/customers');$('#dispatchCustomer').innerHTML='<option value="">Select customer…</option>'+customers.map(c=>`<option value="${c.id}">${esc([c.first_name,c.last_name].filter(Boolean).join(' ')||c.company||c.email||c.phone||'Customer')}</option>`).join('')}const when=work?.scheduled_start?new Date(work.scheduled_start):null;$('#dispatchDate').value=work?localYmd(when):date;$('#dispatchTime').value=work?`${String(when.getHours()).padStart(2,'0')}:${String(when.getMinutes()).padStart(2,'0')}`:'09:00';$('#dispatchType').value=work?.job_type||'service';$('#dispatchAssigned').value=work?.assigned_to||($('#dispatchType').value==='delivery'?'Delivery':'Bill');$('#dispatchDescription').value=work?.complaint||'';$('#dispatchDialog').showModal()}
$('#dispatchType').onchange=()=>{if($('#dispatchType').value==='delivery')$('#dispatchAssigned').value='Delivery'};
$('#saveDispatch').onclick=async e=>{e.preventDefault();if(!canManageCalendar())return;const id=$('#dispatchWorkId').value,date=$('#dispatchDate').value,timeValue=$('#dispatchTime').value;if(!date||!timeValue)return alert('Date and time are required.');const scheduled=new Date(`${date}T${timeValue}:00`).toISOString();try{if(id){const w=lastCalendarRows.find(x=>String(x.id)===String(id));await api(`/work-orders/${id}`,{method:'PATCH',body:JSON.stringify({assigned_to:$('#dispatchAssigned').value,job_type:$('#dispatchType').value,scheduled_start:scheduled,complaint:$('#dispatchDescription').value,status:w?.status||'scheduled',labor_hours:Number(w?.labor_hours||0),labor_amount:Number(w?.labor_amount||0),parts_amount:Number(w?.parts_amount||0),trip_amount:Number(w?.trip_amount||0),tax_amount:Number(w?.tax_amount||0),warranty:Boolean(w?.warranty)})})}else{const customer=$('#dispatchCustomer').value;if(!customer)return alert('Select a customer.');await api('/work-orders',{method:'POST',body:JSON.stringify({customer_id:customer,assigned_to:$('#dispatchAssigned').value,assigned_team:$('#dispatchAssigned').value==='Delivery'?'Delivery':null,job_type:$('#dispatchType').value,scheduled_start:scheduled,complaint:$('#dispatchDescription').value,status:'scheduled'})})}$('#dispatchDialog').close();fieldMonth=new Date(Number(date.slice(0,4)),Number(date.slice(5,7))-1,1);await loadFieldCalendar();showCalendarDay(date)}catch(err){alert(err.message)}};
async function openJob(id){const x=await api('/field/work-orders/'+id);currentJob=x.workOrder;currentInvoice=x.invoice;$$('.fieldview').forEach(v=>v.hidden=true);$('#jobView').hidden=false;$('#backJobs').textContent=String(currentJob.job_type)==='delivery'?'← Back to Delivery Loop':'← Today’s Jobs';renderJob(x)}

function renderFieldCustomerMessages(rows=[]){
  if(!rows.length)return '<div class="panel"><h2>Customer Messages</h2><p class="muted">No service text conversation yet.</p></div>';
  return '<div class="panel"><h2>Customer Messages</h2><p class="muted">Full service text history for this customer. Review this before starting work.</p><div class="stack">'+rows.map(m=>{const inbound=m.direction==='inbound';const media=Array.isArray(m.media)?m.media:[];return `<div class="job" style="background:${inbound?'#fff':'#eef6ff'}"><div class="row"><b>${inbound?'Customer':'HTFO Service'}</b><span class="muted">${new Date(m.created_at).toLocaleString()}</span></div><div>${esc(m.body||'')}</div>${media.length?`<div class="muted">${media.length} attachment(s) saved in the customer file.</div>`:''}</div>`}).join('')+'</div></div>';
}
function renderJob(x){
  const kind=String(x.workOrder?.job_type||'').toLowerCase();
  if(kind==='delivery')return renderDeliveryWizard(x);
  if(kind==='delivery_followup')return renderDeliveryFollowup(x);
  renderServiceJob(x);
  if(String(user?.role||'').toLowerCase()!=='sales'){
    window.mountServiceEvidence($('#jobDetail'),{jobId:x.workOrder.id,token:()=>token});
  }
}

function renderDeliveryFollowup(x){
  const w=x.workOrder,waiting=String(w.status||'').toLowerCase()==='waiting_parts';
  $('#jobDetail').innerHTML='<div class="panel"><span class="pill">'+esc(w.status||'Open')+'</span><div class="muted">'+esc(w.work_order_number||'')+'</div><h1>'+esc(w.customer_name||'Customer')+'</h1><div><a href="tel:'+esc(w.phone||'')+'">'+esc(w.phone||'No phone')+'</a></div><div>'+esc(addr(w))+'</div></div>'+
    '<div class="panel"><h2>Owed delivery item</h2><p>'+esc(w.complaint||'Delivery follow-up')+'</p><p class="muted">'+esc(w.internal_notes||'')+'</p>'+
    (waiting?'<p class="error"><b>Backordered:</b> leave this follow-up open until the item is physically available for delivery.</p>':'<p>When the item is with you and delivered to the customer, record the completion below.</p>')+
    '<label><input type="checkbox" id="followupItemDelivered"> I confirm this item was delivered to the customer</label><label>Completion note<textarea id="followupCompletionNote" rows="3" placeholder="Example: Chem kit delivered with the spa start-up instructions."></textarea></label><button type="button" class="primary" id="completeDeliveryFollowup" '+(String(w.status||'').toLowerCase()==='completed'?'disabled':'')+'>Mark Item Delivered</button></div>'+(String(w.status||'').toLowerCase()==='completed'?'<p class="ok">This follow-up is complete.</p>':'');
  $('#completeDeliveryFollowup').onclick=async()=>{
    if(!$('#followupItemDelivered').checked)return alert('Confirm the owed item was delivered to the customer.');
    const note=$('#followupCompletionNote').value.trim();if(note.length<8)return alert('Add a short completion note.');
    const button=$('#completeDeliveryFollowup');button.disabled=true;
    try{await api('/field/delivery-followups/'+w.id+'/complete',{method:'POST',body:JSON.stringify({item_delivered:true,note})});await openJob(w.id);alert('Follow-up completed. The original delivery now shows this item as delivered.')}
    catch(e){alert(e.message)}finally{if(button.isConnected)button.disabled=false}
  };
}
function renderServiceJob(x){const w=x.workOrder,i=x.invoice,balance=i?Number(i.balance||0):0;$('#jobDetail').innerHTML=renderFieldCustomerMessages(x.customerMessages||[])+`<div class="panel"><div class="row"><span class="pill">${esc(w.status)}</span><span class="muted">${esc(w.work_order_number)}</span></div><h1>${esc(w.customer_name)}</h1><div><a href="tel:${esc(w.phone||'')}">${esc(w.phone||'No phone')}</a></div><div>${esc(addr(w))}</div><div class="muted">${esc([w.equipment_type,w.brand,w.model,w.serial_number&&('S/N '+w.serial_number)].filter(Boolean).join(' · '))}</div></div><div class="panel"><h2>Work</h2><label>Status<select id="fieldStatus"><option>scheduled</option><option>confirmed</option><option>en route</option><option>on site</option><option>awaiting parts</option><option>return visit needed</option><option>completed</option></select></label><label>Diagnosis<textarea id="fieldDiagnosis" rows="3">${esc(w.diagnosis||'')}</textarea></label><label>Work performed<textarea id="fieldWork" rows="3">${esc(w.work_performed||'')}</textarea></label><div class="grid2"><label>Labor hours<input id="fieldHours" type="number" min="0" step="0.25" value="${Number(w.labor_hours||0)}"></label><label>Parts used<input id="fieldParts" value="${esc(w.parts_used||'')}"></label></div><button id="saveFieldWork" class="primary">Save Job Update</button></div><div class="panel"><h2>Invoice</h2>${i?`<div class="money">${money(i.total_amount)}</div><div>Paid ${money(i.amount_paid)} · <b>${money(balance)} balance</b></div><div class="muted">${esc(i.invoice_number)} · ${esc(i.status)}</div>${x.payments.length?`<h3>Payments</h3>${x.payments.map(p=>`<div>${money(p.amount)} · ${esc(p.payment_method)}${p.reference_number?` #${esc(p.reference_number)}`:''}<span class="muted"> · ${esc(p.collected_by_name||'')}</span></div>`).join('')}`:''}${balance>0?'<div class="paybar"><button id="collectPayment" class="primary">Collect Payment</button></div>':'<p class="ok">PAID IN FULL</p>'}`:`<p>No invoice yet.</p><button id="createInvoice" class="primary">Create Invoice</button>`}</div>`;$('#fieldStatus').value=w.status||'scheduled';$('#saveFieldWork').onclick=saveWork;if($('#createInvoice'))$('#createInvoice').onclick=createInvoice;if($('#collectPayment'))$('#collectPayment').onclick=()=>openPayment(i)}


function deliveryReadyStep(w){
  if(!w.delivery_correct_spa||!String(w.delivery_serial_number||'').trim())return 2;
  if(!w.delivery_package_confirmed)return 3;
  if(!w.delivery_damage_reviewed)return 4;
  if(!w.delivery_proof_photo)return 5;
  if(!w.delivery_happy_photo)return 6;
  if(!w.delivery_customer_reviewed)return 7;
  if(!w.delivery_acceptance_confirmed)return 8;
  if(!w.delivery_signature_accepted||!w.delivery_signature_data)return 9;
  return 10;
}
async function imageDataFromFile(file){
  if(!file)return null;
  return await new Promise((resolve,reject)=>{
    const fr=new FileReader();
    fr.onerror=reject;
    fr.onload=()=>{
      const img=new Image();
      img.onerror=reject;
      img.onload=()=>{
        const max=1024,scale=Math.min(1,max/Math.max(img.width,img.height));
        const c=document.createElement('canvas');c.width=Math.round(img.width*scale);c.height=Math.round(img.height*scale);
        c.getContext('2d').drawImage(img,0,0,c.width,c.height);
        resolve(c.toDataURL('image/jpeg',.65));
      };
      img.src=fr.result;
    };
    fr.readAsDataURL(file);
  });
}
async function saveDeliveryProgress(payload){
  const r=await api('/field/deliveries/'+currentJob.id+'/progress',{method:'PATCH',body:JSON.stringify(payload)});
  currentJob={...currentJob,...r};
  return r;
}
function renderDeliveryWizard(x){
  const w=x.workOrder, brand=String(w.brand||''), model=String(w.model||''), addrText=addr(w), defaultLifter=!/innova|eco/i.test(brand)?'Spa Ease 100':'';
  const lifter=w.delivery_cover_lifter||defaultLifter;
  const orderItems=Array.isArray(x.deliveryOrderItems)?x.deliveryOrderItems:[];
  const order=x.deliveryOrder||null;
  const deliveryBalance=Number(order?.balance||0);
  const balancePanel=!order
    ? '<div class="panel error"><b>Sales order missing.</b><p>Call the office before unloading. The spa sale is not linked to this delivery.</p></div>'
    : deliveryBalance<=0
      ? '<div class="panel ok"><b>PAID IN FULL</b><p>Do not collect a spa-sale balance.</p></div>'
      : order.finance_eligible
        ? '<div class="panel"><b>FINANCING APPROVED</b><p>Balance covered by the approved financing. Do not collect this amount.</p></div>'
        : order.delivery_exception_authorized
          ? '<div class="panel"><b>COLLECT AT DELIVERY: '+money(deliveryBalance)+'</b><p>'+esc(order.delivery_exception_reason||'Manager-approved collection')+'</p><p>Record the cash/check with the office before closing out.</p></div>'
          : '<div class="panel error"><b>UNPAID BALANCE: '+money(deliveryBalance)+'</b><p>Scheduling should be blocked. Contact the office before unloading or collecting money.</p></div>';
  const savedItemStatuses=Array.isArray(w.delivery_item_statuses)?w.delivery_item_statuses:[];
  const savedStatusByKey=new Map(savedItemStatuses.map(i=>[String(i.key),i]));
  const deliveryItems=[
    {key:'promo-step',description:'Promo Step',quantity:1},
    {key:'frog-ease-kit',description:'Frog Ease Start-Up Kit (chem kit)',quantity:1},
    {key:'cover-lifter',description:'Cover lifter / accessory'+(lifter?' — '+lifter:''),quantity:1,allowNotIncluded:true},
    ...orderItems.map(i=>({key:'order-'+i.id,description:i.description||'Order item',quantity:Number(i.quantity)||1}))
  ];
  const statusLabel=s=>s==='delivered'?'Delivered':s==='owed'?'Owed to customer':s==='backordered'?'Backordered — owed to customer':s==='not_included'?'Not included':'Not checked';
  const itemReview=()=>deliveryItems.map(i=>{const s=savedStatusByKey.get(i.key)||{};return `${esc(String(i.quantity))} × ${esc(i.description)} — <b>${esc(statusLabel(s.status))}</b>${s.note&&['owed','backordered'].includes(s.status)?' · '+esc(s.note):''}`}).join('<br>');
  const itemInputs=deliveryItems.map(i=>{const s=savedStatusByKey.get(i.key)||{};const noItem=i.allowNotIncluded?'<option value="not_included">Not included</option>':'';const note=String(s.note||'');return `<div class="panel delivery-item-card" style="margin:.6rem 0;padding:.8rem"><b>${esc(String(i.quantity))} × ${esc(i.description)}</b><label>Item status<select class="deliveryItemStatus" data-item-key="${esc(i.key)}" data-item-description="${esc(i.description)}" data-item-quantity="${esc(String(i.quantity))}"><option value="">Choose one…</option><option value="delivered" ${s.status==='delivered'?'selected':''}>Delivered to customer</option><option value="owed" ${s.status==='owed'?'selected':''}>Owed to customer — not on truck</option><option value="backordered" ${s.status==='backordered'?'selected':''}>Backordered — owed to customer</option>${noItem}</select></label><label class="deliveryItemNoteWrap" data-note-wrap="${esc(i.key)}" ${['owed','backordered'].includes(s.status)?'':'hidden'}>Follow-up note<input class="deliveryItemNote" data-item-note="${esc(i.key)}" value="${esc(note)}" placeholder="Who should follow up, or when it is expected"></label></div>`}).join('');
  const owedSummary=items=>items.filter(i=>['owed','backordered'].includes(i.status)).map(i=>`${i.quantity} × ${i.description} — ${i.status==='backordered'?'backordered':'owed to customer'}: ${i.note}`).join(' · ');
  const initialOwedSummary=owedSummary(savedItemStatuses);
  const existingExceptionNotes=String(w.delivery_exception_notes||'').trim();
  const exceptionNotes=initialOwedSummary&&existingExceptionNotes.includes(initialOwedSummary)?existingExceptionNotes:[existingExceptionNotes,initialOwedSummary].filter(Boolean).join(' · ');
  const startStep=1;
  $('#jobDetail').innerHTML=`
  <div class="delivery-wizard">
    ${balancePanel}
    ${order?'<div class="panel"><b>Sales order '+esc(order.order_number||'')+'</b><div>Paid '+money(order.amount_paid)+' of '+money(order.total_amount)+'</div></div>':''}
    <div class="delivery-topline"><button type="button" class="ghost dark" id="loopBack">← BACK TO DELIVERY LOOP</button><span class="pill">${esc(w.status)}</span></div>
    <div class="wizard-progress"><b id="deliveryStepLabel">STEP ${startStep} OF 11</b><div class="wizard-track"><div id="deliveryStepBar"></div></div></div>
    <section class="delivery-step" data-dstep="1">
      <div class="panel wizard-card"><div class="step-kicker">STEP 1 · BEFORE YOU LEAVE</div><h1>Review the site and loadout</h1>
      <p>Check the office notes before the truck leaves. If an obstacle is listed, make sure the right gear is loaded. If notes are blank or unclear, call Rick before leaving.</p>
      <div class="panel" id="deliveryPreflightNotes" style="margin:.7rem 0;padding:.8rem">
        <p><b>Delivery notes:</b> ${esc(w.complaint||'None recorded.')}</p>
        <p><b>Site access and loadout notes:</b> ${esc(w.internal_notes||'No special site or gear notes recorded. Confirm with the office if you are unsure.')}</p>
      </div>
      <label class="confirm-tile"><input type="checkbox" id="deliveryPreflightConfirmed"> I reviewed the site notes and have the listed gear.</label>
      <button type="button" class="primary huge" data-dnext>CONFIRM LOADOUT → CONTINUE</button></div>
    </section>

    <section class="delivery-step" data-dstep="2">
      <div class="panel wizard-card"><div class="step-kicker">STEP 2 · GET THERE</div><h1>TODAY'S DELIVERY</h1>
      <h2>${esc(w.customer_name||'Customer')}</h2><p><b>${esc([brand,model].filter(Boolean).join(' ')||w.complaint||'Spa delivery')}</b></p>
      <p>${esc(addrText)}<br><a href="tel:${esc(w.phone||'')}">${esc(w.phone||'No phone')}</a></p>
      ${wazeLink(w,'OPEN IN WAZE')}
      <button type="button" class="primary huge" data-dnext>I'M AT THE CUSTOMER → CONTINUE</button></div>
    </section>

    <section class="delivery-step" data-dstep="3">
      <div class="panel wizard-card"><div class="step-kicker">STEP 3 · VERIFY SPA</div><h1>Is this the correct spa?</h1>
      <p><b>Expected:</b> ${esc([brand,model].filter(Boolean).join(' ')||'Spa')}</p>
      <label class="confirm-tile"><input type="checkbox" id="deliveryCorrectSpa" ${w.delivery_correct_spa?'checked':''}> YES — THIS IS THE CORRECT SPA</label>
      <label>ENTER SERIAL NUMBER FROM THE SPA<input id="deliverySerial" value="${esc(w.delivery_serial_number||w.serial_number||'')}" autocomplete="off"></label>
      <button type="button" class="primary huge" data-dnext>SAVE & CONTINUE</button>
      <button type="button" class="ghost dark huge" id="wrongSpa">NO — REPORT A PROBLEM</button></div>
    </section>

    <section class="delivery-step" data-dstep="4">
      <div class="panel wizard-card"><div class="step-kicker">STEP 4 · CHECK THE ITEMS</div><h1>Tell us what happened to each item.</h1>
      <p>Mark each item delivered, owed, or backordered. If something is missing, mark it owed so the office can follow up. You can still complete the delivery.</p>
      <div id="deliveryItemChecklist">${itemInputs}</div>
      <label>Cover lifter / accessory details<input id="deliveryLifter" value="${esc(lifter)}" placeholder="Name the cover lifter, or leave blank if none"></label>
      <button type="button" class="primary huge" data-dnext>SAVE ITEM STATUS → CONTINUE</button></div>
    </section>

    <section class="delivery-step" data-dstep="5">
      <div class="panel wizard-card"><div class="step-kicker">STEP 5 · DAMAGE / BACKORDERS</div><h1>Stop and look around.</h1>
      <p>Check the spa and customer property. Missing items marked owed above will be included in this follow-up.</p>
      <label class="confirm-tile"><input type="radio" name="deliveryDamage" value="no" ${initialOwedSummary?'':'checked'}> NO OTHER PROBLEMS</label>
      <label class="confirm-tile"><input type="radio" name="deliveryDamage" value="yes" ${initialOwedSummary?'checked':''}> YES — DAMAGE OR ITEM FOLLOW-UP</label>
      <label>NOTES FOR THE OFFICE<textarea id="deliveryNotes" rows="5">${esc(exceptionNotes)}</textarea></label>
      <button type="button" class="primary huge" data-dnext>SAVE REVIEW → CONTINUE</button></div>
    </section>

    <section class="delivery-step" data-dstep="6">
      <div class="panel wizard-card"><div class="step-kicker">STEP 6 · DELIVERY PHOTO</div><h1>Take the proof-of-delivery photo.</h1>
      <p>Take a clear picture showing the spa delivered and in place.</p>
      <input type="file" id="deliveryProofFile" accept="image/*" capture="environment">
      <div id="deliveryProofStatus" class="photo-status ${w.delivery_proof_photo?'ok':''}">${w.delivery_proof_photo?'PHOTO STORED ✓':'NO PHOTO YET'}</div>
      <button type="button" class="primary huge" data-dnext>PHOTO TAKEN → CONTINUE</button></div>
    </section>

    <section class="delivery-step" data-dstep="7">
      <div class="panel wizard-card"><div class="step-kicker">STEP 7 · HAPPY PICTURE</div><h1>Ask the customer to stand beside the spa.</h1>
      <p><b>Say:</b> “We need one quick happy picture with your new spa.”</p>
      <input type="file" id="deliveryHappyFile" accept="image/*" capture="environment">
      <div id="deliveryHappyStatus" class="photo-status ${w.delivery_happy_photo?'ok':''}">${w.delivery_happy_photo?'PHOTO STORED ✓':'NO PHOTO YET'}</div>
      <button type="button" class="primary huge" data-dnext>HAPPY PICTURE TAKEN → CONTINUE</button></div>
    </section>

    <section class="delivery-step customer-screen" data-dstep="8">
      <div class="panel wizard-card"><div class="handoff">HAND THE PHONE TO THE CUSTOMER</div><div class="step-kicker">STEP 8 · CUSTOMER REVIEW</div>
      <h1>Please review your delivery.</h1>
      <p><b>Customer:</b> ${esc(w.customer_name||'')}<br><b>Address:</b> ${esc(addrText)}<br><b>Spa:</b> ${esc([brand,model].filter(Boolean).join(' '))}</p>
      <p><b>Serial:</b> <span id="deliveryReviewSerial"></span><br><b>Cover lifter:</b> <span id="deliveryReviewLifter"></span><br><b>Item status:</b><br><span id="deliveryReviewItems">${itemReview()}</span><br><b>Notes:</b> <span id="deliveryReviewNotes"></span></p>
      <label class="confirm-tile"><input type="checkbox" id="deliveryCustomerReviewed" ${w.delivery_customer_reviewed?'checked':''}> I HAVE REVIEWED THIS DELIVERY INFORMATION</label>
      <button type="button" class="primary huge" data-dnext>I HAVE REVIEWED → CONTINUE</button></div>
    </section>

    <section class="delivery-step customer-screen" data-dstep="9">
      <div class="panel wizard-card"><div class="step-kicker">STEP 9 · CUSTOMER ACKNOWLEDGEMENT</div><h1>Please read this statement.</h1>
      <div class="acceptance-box">I acknowledge receipt of items marked Delivered. Items marked Owed to customer or Backordered were not delivered and remain due to me. I have reviewed the delivery information and any follow-up notes shown above.</div>
      <label class="confirm-tile"><input type="checkbox" id="deliveryAcceptance" ${w.delivery_acceptance_confirmed?'checked':''}> I ACKNOWLEDGE ITEMS DELIVERED AND ITEMS STILL OWED</label>
      <button type="button" class="primary huge" data-dnext>ACCEPT & CONTINUE</button></div>
    </section>

    <section class="delivery-step customer-screen" data-dstep="10">
      <div class="panel wizard-card"><div class="step-kicker">STEP 10 · CUSTOMER SIGNATURE</div><h1>SIGN HERE WITH YOUR FINGER</h1>
      <canvas id="deliverySignature" width="700" height="280" class="signature-pad"></canvas>
      <div class="actions"><button type="button" class="ghost dark" id="clearDeliverySignature">CLEAR SIGNATURE</button><button type="button" class="primary" id="acceptDeliverySignature">ACCEPT SIGNATURE</button></div>
      <div id="deliverySignatureStatus" class="photo-status ${w.delivery_signature_accepted?'ok':''}">${w.delivery_signature_accepted?'SIGNATURE ACCEPTED ✓':'SIGNATURE NOT ACCEPTED'}</div>
      <button type="button" class="primary huge" data-dnext>SIGNATURE ACCEPTED → CONTINUE</button></div>
    </section>

    <section class="delivery-step" data-dstep="11">
      <div class="panel wizard-card"><div class="step-kicker">STEP 11 · FINAL CHECK</div><h1>Do not leave until every item is green.</h1>
      <div id="deliveryFinalChecks"></div>
      <button type="button" id="completeDelivery" class="primary huge" disabled>COMPLETE DELIVERY</button>
      <button type="button" class="ghost dark huge" id="loopBackBottom">BACK TO DELIVERY LOOP WITHOUT COMPLETING</button></div>
    </section>
  </div>`;

  let step=startStep, signatureMoved=false, signatureAccepted=Boolean(w.delivery_signature_accepted&&w.delivery_signature_data);
  const steps=[...document.querySelectorAll('.delivery-step')];
  $('.deliveryItemStatus').forEach(select=>select.addEventListener('change',()=>{
    const wrap=$('[data-note-wrap="'+select.dataset.itemKey+'"]');
    if(wrap)wrap.hidden=!['owed','backordered'].includes(select.value);
  }));
  function showStep(n){
    step=Math.max(1,Math.min(11,n));
    steps.forEach(el=>el.classList.toggle('active',Number(el.dataset.dstep)===step));
    $('#deliveryStepLabel').textContent='STEP '+step+' OF 11';
    $('#deliveryStepBar').style.width=(step/11*100)+'%';
    if(step===7){
      $('#deliveryReviewSerial').textContent=$('#deliverySerial').value||'Missing';
      $('#deliveryReviewLifter').textContent=$('#deliveryLifter').value||'None';
      $('#deliveryReviewItems').innerHTML=itemReview();
      $('#deliveryReviewNotes').textContent=$('#deliveryNotes').value||'No issues noted.';
    }
    if(step===11)renderDeliveryFinal();
    window.scrollTo({top:0,behavior:'smooth'});
  }
  async function next(){
    try{
      if(step===1){if(!$('#deliveryPreflightConfirmed').checked)return alert('Review the site notes and confirm the listed gear is loaded.');showStep(2);return}
      if(step===2){showStep(deliveryReadyStep(currentJob)+1);return}
      if(step===3){if(!$('#deliveryCorrectSpa').checked)return alert('Confirm this is the correct spa.');const serial=$('#deliverySerial').value.trim();if(!serial)return alert('Enter the spa serial number.');await saveDeliveryProgress({correct_spa:true,serial_number:serial});showStep(4);return}
      if(step===4){
        const statuses=$('.deliveryItemStatus').map(select=>{const status=select.value,key=select.dataset.itemKey,noteField=$('[data-item-note="'+key+'"]');let note=noteField?.value.trim()||'';if(!status)return null;if(status==='owed'&&!note)note='Not on the delivery truck. Office follow-up required.';if(status==='backordered'&&!note)note='Backordered. Arrange delivery when received.';return {key,description:select.dataset.itemDescription,quantity:Number(select.dataset.itemQuantity)||1,status,note};});
        if(statuses.some(s=>!s))return alert('Choose a status for every item: delivered, owed, backordered, or not included.');
        const summary=owedSummary(statuses),prior=String(currentJob.delivery_exception_notes||'').trim(),notes=summary&&!prior.includes(summary)?[prior,summary].filter(Boolean).join(' · '):prior;
        await saveDeliveryProgress({package_confirmed:true,cover_lifter:$('#deliveryLifter').value.trim(),item_statuses:statuses,exception_notes:notes});savedStatusByKey.clear();statuses.forEach(s=>savedStatusByKey.set(s.key,s));if(summary){const yes=$('[name=deliveryDamage][value="yes"]');if(yes)yes.checked=true;$('#deliveryNotes').value=notes}showStep(5);return;
      }
      if(step===5){const choice=document.querySelector('[name=deliveryDamage]:checked');if(!choice)return alert('Choose NO PROBLEMS or YES.');if(choice.value==='yes'&&!$('#deliveryNotes').value.trim())return alert('Enter the damage / missing item / backorder details.');await saveDeliveryProgress({damage_reviewed:true,exception_notes:$('#deliveryNotes').value.trim()});showStep(6);return}
      if(step===6){if(!currentJob.delivery_proof_photo)return alert('Take the proof-of-delivery photo before continuing.');showStep(7);return}
      if(step===7){if(!currentJob.delivery_happy_photo)return alert('Take the happy picture before continuing.');showStep(8);return}
      if(step===8){if(!$('#deliveryCustomerReviewed').checked)return alert('Customer must review the delivery and check the box.');await saveDeliveryProgress({customer_reviewed:true});showStep(9);return}
      if(step===9){if(!$('#deliveryAcceptance').checked)return alert('Customer must accept the acknowledgement.');await saveDeliveryProgress({acceptance_confirmed:true});showStep(10);return}
      if(step===10){if(!signatureAccepted)return alert('Customer must sign and tap ACCEPT SIGNATURE.');showStep(11);return}
    }catch(e){alert(e.message)}
  }
  $$('[data-dnext]').forEach(b=>b.onclick=next);
  const backLoop=()=>showFieldView('jobsView');
  $('#loopBack').onclick=backLoop;$('#loopBackBottom').onclick=backLoop;
  $('#wrongSpa').onclick=async()=>{const notes=($('#deliveryNotes')?.value||'')+'\nWrong spa / model';await saveDeliveryProgress({exception_notes:notes.trim()});showStep(5)};

  async function persistPhoto(kind,file){
    if(!file)return;
    const st=$(kind==='proof'?'#deliveryProofStatus':'#deliveryHappyStatus');st.textContent='SAVING PHOTO…';
    try{
      const data=await imageDataFromFile(file);
      const payload=kind==='proof'?{proof_photo:data}:{happy_photo:data};
      await saveDeliveryProgress(payload);
      st.textContent='PHOTO STORED ✓';st.classList.add('ok');
    }catch(e){st.textContent='PHOTO FAILED — TRY AGAIN';alert(e.message)}
  }
  $('#deliveryProofFile').onchange=e=>persistPhoto('proof',e.target.files[0]);
  $('#deliveryHappyFile').onchange=e=>persistPhoto('happy',e.target.files[0]);

  const canvas=$('#deliverySignature'),ctx=canvas.getContext('2d');ctx.lineWidth=3;ctx.lineCap='round';ctx.strokeStyle='#111827';let drawing=false;
  function spos(e){const r=canvas.getBoundingClientRect(),t=e.touches?e.touches[0]:e;return{x:(t.clientX-r.left)*(canvas.width/r.width),y:(t.clientY-r.top)*(canvas.height/r.height)}}
  function sstart(e){e.preventDefault();drawing=true;const p=spos(e);ctx.beginPath();ctx.moveTo(p.x,p.y)}
  function smove(e){if(!drawing)return;e.preventDefault();const p=spos(e);ctx.lineTo(p.x,p.y);ctx.stroke();signatureMoved=true;signatureAccepted=false;$('#deliverySignatureStatus').textContent='SIGNATURE DRAWN — TAP ACCEPT SIGNATURE';$('#deliverySignatureStatus').classList.remove('ok')}
  function sstop(e){if(drawing){if(e)e.preventDefault();drawing=false}}
  ['mousedown','touchstart'].forEach(ev=>canvas.addEventListener(ev,sstart,{passive:false}));
  ['mousemove','touchmove'].forEach(ev=>canvas.addEventListener(ev,smove,{passive:false}));
  ['mouseup','mouseleave','touchend','touchcancel'].forEach(ev=>canvas.addEventListener(ev,sstop,{passive:false}));
  $('#clearDeliverySignature').onclick=()=>{ctx.clearRect(0,0,canvas.width,canvas.height);signatureMoved=false;signatureAccepted=false;$('#deliverySignatureStatus').textContent='SIGNATURE NOT ACCEPTED';$('#deliverySignatureStatus').classList.remove('ok')};
  $('#acceptDeliverySignature').onclick=async()=>{
    if(!signatureMoved&&!currentJob.delivery_signature_data)return alert('Customer needs to sign first.');
    const data=signatureMoved?canvas.toDataURL('image/png'):currentJob.delivery_signature_data;
    await saveDeliveryProgress({signature_data:data,signature_accepted:true});
    signatureAccepted=true;$('#deliverySignatureStatus').textContent='SIGNATURE ACCEPTED ✓';$('#deliverySignatureStatus').classList.add('ok');
  };
  function renderDeliveryFinal(){
    const itemStatuses=Array.isArray(currentJob.delivery_item_statuses)?currentJob.delivery_item_statuses:[];
    const itemsAccounted=deliveryItems.every(item=>itemStatuses.some(status=>String(status.key)===item.key));
    const checks=[
      ['Correct spa verified',Boolean(currentJob.delivery_correct_spa)],
      ['Serial number entered',Boolean(String(currentJob.delivery_serial_number||'').trim())],
      ['Every item marked delivered or owed',Boolean(currentJob.delivery_package_confirmed&&itemsAccounted)],
      ['Damage / backorder review',Boolean(currentJob.delivery_damage_reviewed)],
      ['Proof photo',Boolean(currentJob.delivery_proof_photo)],
      ['Happy picture',Boolean(currentJob.delivery_happy_photo)],
      ['Customer reviewed delivery',Boolean(currentJob.delivery_customer_reviewed)],
      ['Customer acknowledgement',Boolean(currentJob.delivery_acceptance_confirmed)],
      ['Customer signature accepted',Boolean(currentJob.delivery_signature_accepted&&currentJob.delivery_signature_data)]
    ];
    $('#deliveryFinalChecks').innerHTML=checks.map(([label,ok])=>'<div class="final-check '+(ok?'ok':'bad')+'">'+(ok?'✓':'✕')+' '+esc(label)+'</div>').join('');
    $('#completeDelivery').disabled=checks.some(x=>!x[1]);
  }
  $('#completeDelivery').onclick=async()=>{
    renderDeliveryFinal();if($('#completeDelivery').disabled)return alert('Finish every required step first.');
    try{
      await api('/field/deliveries/'+currentJob.id+'/complete',{method:'POST',body:'{}'});
      $('#jobDetail').innerHTML='<div class="panel delivery-complete"><h1>DELIVERY COMPLETE ✓</h1><p>Do not leave until you see this screen.</p><button id="doneToLoop" class="primary huge">BACK TO DELIVERY LOOP</button></div>';
      $('#doneToLoop').onclick=()=>showFieldView('jobsView');
    }catch(e){alert(e.message)}
  };
  showStep(startStep);
}
async function saveWork(){try{await api('/work-orders/'+currentJob.id,{method:'PATCH',body:JSON.stringify({status:$('#fieldStatus').value,diagnosis:$('#fieldDiagnosis').value,work_performed:$('#fieldWork').value,labor_hours:Number($('#fieldHours').value||0),parts_used:$('#fieldParts').value,labor_amount:Number(currentJob.labor_amount||0),parts_amount:Number(currentJob.parts_amount||0),trip_amount:Number(currentJob.trip_amount||0),tax_amount:Number(currentJob.tax_amount||0)})});await openJob(currentJob.id)}catch(e){alert(e.message)}}
async function createInvoice(){try{const i=await api(`/work-orders/${currentJob.id}/invoice`,{method:'POST'});currentInvoice=i;await openJob(currentJob.id)}catch(e){alert(e.message)}}
function openPayment(i){currentInvoice=i;const balance=Number(i.balance??(Number(i.total_amount)-Number(i.amount_paid)));$('#paymentInvoice').innerHTML=`<div class="money">${money(balance)}</div><div class="muted">${esc(i.invoice_number)} remaining balance</div>`;$('#payAmount').value=balance.toFixed(2);$('#payMethod').value='card';$('#checkNo').value='';$('#payNote').value='';toggleCheck();$('#paymentDialog').showModal()}
function toggleCheck(){$('#checkWrap').hidden=$('#payMethod').value!=='check';$('#submitPayment').textContent=$('#payMethod').value==='card'?'Open Secure Card Payment':'Record Payment'}$('#payMethod').onchange=toggleCheck;
$('#submitPayment').onclick=async e=>{e.preventDefault();const method=$('#payMethod').value,amount=Number($('#payAmount').value||0);if(amount<=0)return alert('Enter a payment amount.');try{if(method==='cash'||method==='check'){await api(`/invoices/${currentInvoice.id}/payments`,{method:'POST',body:JSON.stringify({payment_method:method,amount,reference_number:$('#checkNo').value,notes:$('#payNote').value})});$('#paymentDialog').close();await openJob(currentJob.id);return}const c=await api(`/invoices/${currentInvoice.id}/card-checkout`,{method:'POST',body:JSON.stringify({amount})});const f=document.createElement('form');f.method='POST';f.action=c.form_url;f.innerHTML=`<input type="hidden" name="token" value="${esc(c.token)}">`;document.body.appendChild(f);f.submit()}catch(err){alert(err.message)}};

let fieldPartTimer=null;
async function loadFieldParts(){
  clearTimeout(fieldPartTimer);
  const qv=$('#fieldPartSearch')?.value||'';
  const [parts,requests,workOrders]=await Promise.all([
    api('/parts?q='+encodeURIComponent(qv)),
    api('/part-requests'),
    api('/work-orders')
  ]);
  const mineOpen=visibleRows(workOrders).filter(w=>!['completed','cancelled'].includes(String(w.status||'').toLowerCase()));
  const options=mineOpen.map(w=>'<option value="'+w.id+'">'+esc(w.work_order_number+' · '+(w.customer_name||'Customer'))+'</option>').join('');
  const result=$('#fieldPartResults');
  if(result)result.innerHTML=parts.slice(0,40).map(p=>'<div class="item"><b>'+esc(p.description)+'</b><span class="muted">'+esc([p.manufacturer_part_number,p.supplier_part_number,p.brand].filter(Boolean).join(' · '))+'</span><div class="row wrap"><select data-part-work="'+p.id+'"><option value="">Choose assigned call</option>'+options+'</select><input data-part-qty="'+p.id+'" type="number" min="1" step="1" value="1" style="max-width:80px"><button class="secondary" data-part-request="'+p.id+'">Send to Rick</button></div></div>').join('')||'<p class="muted">No matching parts.</p>';
  const mineName=String(user?.name||user?.username||'').toLowerCase();
  const req=$('#fieldPartRequests');
  if(req)req.innerHTML=requests.filter(r=>String(r.requested_by||'').toLowerCase()===mineName).map(r=>'<div class="item"><b>'+esc(r.description)+'</b><span>'+esc(r.work_order_number||'')+' · '+esc(r.status||'requested')+'</span><span class="muted">Qty '+Number(r.requested_quantity||1)+'</span></div>').join('')||'<p class="muted">No part requests yet.</p>';
  $('[data-part-request]').forEach(b=>b.onclick=async()=>{
    const partId=b.dataset.partRequest,workId=$('[data-part-work="'+partId+'"]').value,qty=Number($('[data-part-qty="'+partId+'"]').value||1);
    if(!workId)return alert('Choose the service call this part is for.');
    const notes=prompt('Anything Rick should know about this part?','')||'';
    try{await api('/work-orders/'+workId+'/part-request',{method:'POST',body:JSON.stringify({part_id:partId,quantity:qty,notes})});alert('Part request sent to Rick.');await loadFieldParts()}catch(e){alert(e.message)}
  });
}
if($('#fieldPartSearch'))$('#fieldPartSearch').oninput=()=>{clearTimeout(fieldPartTimer);fieldPartTimer=setTimeout(loadFieldParts,250)};

boot();