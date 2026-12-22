const API=(localStorage.getItem('htfoServiceApi')||'').replace(/\/$/,'')+'/api/service';
let token=sessionStorage.getItem('htfoServiceToken')||'';
let activeCustomerId=null, workEquipmentRows=[], workCustomerRows=[], workCustomerSearchTimer=null, workSelectedCustomerId='', currentServiceUser=null, serviceUnreadTotal=null;
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
async function api(path,opts={}){const r=await fetch(API+path,{...opts,headers:{'Content-Type':'application/json',...(opts.headers||{}),...(token?{Authorization:`Bearer ${token}`}:{})}});const j=await r.json().catch(()=>({}));if(!r.ok){if(r.status===401) logout();throw new Error(j.error||`Request failed (${r.status})`)}return j}
function money(n){return Number(n||0).toLocaleString('en-US',{style:'currency',currency:'USD'})}
function htfoLocalToIso(v){
  if(!v)return v;
  if(/[zZ]$|[+-]\d\d:?\d\d$/.test(v))return new Date(v).toISOString();
  const m=String(v).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if(!m)return new Date(v).toISOString();
  const target=Date.UTC(Number(m[1]),Number(m[2])-1,Number(m[3]),Number(m[4]),Number(m[5]),Number(m[6]||0));
  const fmt=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  let guess=target;
  for(let i=0;i<3;i++){
    const p=Object.fromEntries(fmt.formatToParts(new Date(guess)).filter(x=>x.type!=='literal').map(x=>[x.type,x.value]));
    const shown=Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day),Number(p.hour),Number(p.minute),Number(p.second));
    const diff=target-shown;
    if(!diff)break;
    guess+=diff;
  }
  return new Date(guess).toISOString();
}
function dt(v){return v?new Date(v).toLocaleString('en-US',{timeZone:'America/New_York'}):''}
function esc(v=''){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function customerName(c){return [c.first_name,c.last_name].filter(Boolean).join(' ')||c.company||'Unnamed customer'}
function showApp(user){currentServiceUser=user||null;window.currentServiceUser=currentServiceUser;const role=String(user?.role||'').toLowerCase();const fulfillmentOnly=new URLSearchParams(location.search).get('fulfillment')==='1';if(role==='delivery'&&!fulfillmentOnly){location.replace('/field');return;}$('#login').hidden=true;$('#app').hidden=false;$('#userName').textContent=user?.name||user?.username||'';applyRoleUi();showView(role==='delivery'&&fulfillmentOnly?'fulfillment':'dashboard')}
function logout(){mms.clear();$('#customerDetail').replaceChildren();currentServiceUser=null;token='';sessionStorage.removeItem('htfoServiceToken');$('#app').hidden=true;$('#login').hidden=false}
async function boot(){if(!token)return;try{const x=await api('/me');showApp(x.user)}catch{logout()}}
function applyRoleUi(){const role=String(currentServiceUser?.role||'').toLowerCase(),sales=role==='sales',delivery=role==='delivery';const salesOrdersNav=$('#salesOrdersNav');if(salesOrdersNav)salesOrdersNav.hidden=!['admin','owner'].includes(role);const scheduleNav=$('nav [data-view="schedule"]');if(scheduleNav)scheduleNav.hidden=sales||delivery;if(delivery)$$('nav [data-view]').forEach(el=>el.hidden=el.dataset.view!=='fulfillment');['#newDeliveryBtn','#newWorkOrderBtn','#customerDeliveryBtn','#customerServiceBtn'].forEach(sel=>{const el=$(sel);if(el)el.hidden=sales||delivery});$$('[data-service-equipment]').forEach(el=>{if(sales||delivery)el.hidden=true})}
function showView(id){if(id==='schedule'&&String(currentServiceUser?.role||'').toLowerCase()==='sales')id='dashboard';$$('.view').forEach(v=>v.hidden=v.id!==id);if(id==='dashboard')loadDashboard();if(id==='messages'){refreshServiceInbox(true);loadServiceAlertSettings().catch(()=>{})}if(id==='customers')loadCustomers();if(id==='schedule'||id==='workorders')loadWorkOrders();if(id==='parts')loadParts();if(id==='orders')loadPartsQueue();if(id==='salesorders')loadSalesOrderLog();if(id==='fulfillment'&&window.loadFulfillment)window.loadFulfillment()}
$$('nav [data-view]').forEach(b=>b.onclick=()=>showView(b.dataset.view));$('#logout').onclick=logout;
$('#loginForm').onsubmit=async e=>{e.preventDefault();$('#loginError').textContent='';try{const x=await api('/auth/login',{method:'POST',body:JSON.stringify({username:$('#username').value,password:$('#password').value})});token=x.token;sessionStorage.setItem('htfoServiceToken',token);showApp(x.user)}catch(err){$('#loginError').textContent=err.message}};
const closeDialog=(id)=>{const d=document.getElementById(id);if(d?.open)d.close()};
const customerCancel=$('#customerForm .secondary');if(customerCancel)customerCancel.onclick=()=>closeDialog('customerDialog');
const equipmentCancel=$('#equipmentForm .secondary');if(equipmentCancel)equipmentCancel.onclick=()=>closeDialog('equipmentDialog');
const workCancel=$('#workForm .secondary');if(workCancel)workCancel.onclick=()=>closeDialog('workDialog');
async function loadDashboard(){
  const [d,w,u]=await Promise.all([api('/dashboard'),api('/work-orders'),api('/service-messaging/unmatched').catch(()=>[])]);
  $('#statToday').textContent=d.today;$('#statOpen').textContent=d.open;$('#statCustomers').textContent=d.customers;const arCard=$('#statReceivablesCard');if(arCard)arCard.hidden=!d.can_view_receivables;if(d.can_view_receivables){$('#statUnpaid').textContent=money(d.unpaid);loadReceivables().catch(()=>{})}
  $('#upcoming').innerHTML=w.slice(0,12).map(workCard).join('')||'<p class="muted">No upcoming calls.</p>';
  const box=$('#unmatchedServiceTexts');if(box)box.innerHTML=u.length?u.map(m=>`<div class="item"><b>${esc(m.from_number||'Unknown number')}</b><span>${esc(m.body||'(photo or attachment)')}</span><span class="muted">${dt(m.created_at)}</span></div>`).join(''):'<p class="muted">No unmatched service texts.</p>';
  await refreshServiceInbox(false).catch(()=>{});
}
async function spaBalancePanel(host,query){
 if(!host)return;
 const user=currentServiceUser;
 if(!['owner','admin','sales','manager','service_manager'].includes(user?.role)){host.replaceChildren();return}
 const container=document.createElement('div');host.replaceChildren(container);
 container.className='card';container.style.margin='12px 0';container.textContent='Checking signed spa agreements…';
 const valid=()=>container.isConnected&&user===currentServiceUser;
 try{
  const rows=await api('/crm/v1/operations/spa-balances?'+query);
  if(!valid())return;
  container.innerHTML='<div class="row between wrap"><strong>Signed spa agreements</strong><button type="button" class="secondary">Refresh balance</button></div>';
  container.querySelector('button').onclick=()=>spaBalancePanel(host,query);
  if(!rows.length)container.append('No matching signed agreement visible. Check Sales CRM before scheduling.');
  for(const d of rows){
   const box=document.createElement('div');box.style.cssText='padding:12px 0;border-top:1px solid #ccdce6;margin-top:10px';
   const saleItems=[d.manufacturer_add_ons,d.cover_lift_model,d.step_model,d.accessories].filter(Boolean);
   const saleDetails=[d.model,d.serial?'Serial '+d.serial:'',d.shell?'Shell '+d.shell:'',d.cabinet?'Cabinet '+d.cabinet:'',d.location?'Location '+d.location:'',...saleItems].filter(Boolean);
   box.innerHTML='<b>Invoice #'+esc(d.invoice_number||d.id)+' · '+esc(d.name)+' · '+esc(d.model)+'</b> '+esc(d.date)+'<p>Balance '+money(d.balance/100)+' · '+(d.balance===0?'Paid in full':d.covered?'Covered by completed financing':d.due>0?'Collect '+money(d.due/100)+' before delivery scheduling':'Verify financing before scheduling')+'</p>'+ (saleDetails.length?'<p><b>Product and delivery items:</b> '+saleDetails.map(esc).join(' · ')+'</p>':'');
   container.append(box);
   if($('#workDialog')?.open&&$('#workForm [name="job_type"]')?.value==='delivery'&&String($('#workDialog').dataset.customerId||'')===String(new URLSearchParams(query).get('customer')||'')){
    const use=document.createElement('button');use.type='button';use.className='secondary';use.textContent='Add sale details to delivery notes';
    use.onclick=()=>{const field=$('#workDescription');if(!field)return;const line=saleDetails.join(' · ');field.value=field.value.trim()?field.value.trim()+'\n'+line:line;field.focus();};
    box.append(use);
   }
   const view=document.createElement('button');
   view.type='button';view.className='secondary';view.textContent='View signed contract (PDF)';
   const original=view.cloneNode(false);
   original.textContent='Original signed PDF';
   view.textContent='Print agreement with invoice #';
   for(const btn of [view,original])btn.onclick=async()=>{
    const tab=window.open('','_blank');
    if(tab)tab.opener=null;
    btn.disabled=true;
    try{
     const response=await fetch(API+'/crm/v1/sales-drafts/'+encodeURIComponent(d.id)+'/executed-pdf'+(btn===view?'?print=duplex':''),{headers:{Authorization:'Bearer '+token},cache:'no-store'});
     if(!response.ok||!response.headers.get('content-type')?.includes('application/pdf'))throw Error();
     const pdf=await response.blob();
     if(!valid()){tab?.close();return}
     const url=URL.createObjectURL(pdf);
     if(tab&&!tab.closed)tab.location.replace(url);
     else{const a=document.createElement('a');a.href=url;a.download='HTFO-Signed-'+d.id+'.pdf';a.click()}
     setTimeout(()=>URL.revokeObjectURL(url),120000);
    }catch{tab?.close();alert('Unable to open the signed contract. Refresh the customer or check your access.')}
    finally{btn.disabled=false}
   };
   box.append(view,' ',original);
   const pay=document.createElement('button');pay.className='ht-pay';pay.type='button';pay.textContent='Make / Record Payment';
   pay.onclick=()=>{if(valid())htPayment('d'+d.id,api,()=>{if(valid())spaBalancePanel(host,query)})};
   box.append(' ',pay);

  }
 }catch(e){if(valid())container.textContent='Unable to verify spa balance. Check Sales CRM before scheduling.'}
}
async function loadReceivables(){
  const panel=$('#receivablesPanel');if(!panel)return;
  try{
    const x=await api('/dashboard/receivables');
    panel.hidden=false;
    const totals=$('#receivablesTotals');
    if(totals)totals.innerHTML=
      '<div class="stat"><b>'+money(x.total_outstanding)+'</b><span>Total Outstanding</span></div>'+
      '<div class="stat"><b>'+money(x.sales_agreement_total)+'</b><span>Sales Agreements</span></div>'+
      '<div class="stat"><b>'+money(x.service_total)+'</b><span>Service Invoices</span></div>';
    const sa=$('#salesAgreementReceivables');
    if(sa)sa.innerHTML=(x.sales_agreements||[]).map(a=>'<div class="item"><div class="row between wrap"><b>Agreement #'+esc(a.agreement_id)+'</b><span class="pill">'+money(a.balance)+'</span></div><span>'+esc(a.customer_name)+' · '+esc(a.phone||'')+'</span><span class="muted">'+esc([a.brand,a.model].filter(Boolean).join(' '))+' · Total '+money(a.total)+' · Paid '+money(a.paid)+'</span><button type="button" class="secondary" data-spa-balance="'+esc(a.agreement_id)+'">Request payment</button><div data-spa-panel></div></div>').join('')||'<p class="muted">No signed sales agreements with a balance due.</p>';
    if(sa)sa.querySelectorAll('[data-spa-balance]').forEach(btn=>btn.onclick=()=>spaBalancePanel(btn.nextElementSibling,'agreement='+btn.dataset.spaBalance));
    const si=$('#serviceInvoiceReceivables');
    if(si)si.innerHTML=(x.service_invoices||[]).map(i=>'<div class="item"><div class="row between wrap"><b>'+esc(i.invoice_number||('Invoice #'+i.id))+'</b><span class="pill">'+money(i.balance)+'</span></div><span>'+esc(i.customer_name||'')+' · '+esc(i.phone||'')+'</span><span class="muted">Total '+money(i.total_amount)+' · Paid '+money(i.amount_paid)+'</span></div>').join('')||'<p class="muted">No unpaid service invoices.</p>';
  }catch(e){
    if(e.message&&/403/.test(e.message)){panel.hidden=true;return}
    panel.hidden=false;
    const sa=$('#salesAgreementReceivables');if(sa)sa.innerHTML='<p class="error">'+esc(e.message)+'</p>';
  }
}
function renderServiceThreads(rows,targetId,unreadOnly=false){
  const target=$(targetId);if(!target)return;
  const list=unreadOnly?rows.filter(x=>Number(x.unread_count||0)>0):rows;
  target.innerHTML=list.length?list.map(t=>`<button type="button" class="item service-thread-row ${Number(t.unread_count||0)>0?'unread':''}" data-service-thread="${t.customer_id}" style="text-align:left;color:inherit;background:white;width:100%"><div class="row between wrap"><b>${esc(t.customer_name||'Unnamed customer')}</b>${Number(t.unread_count||0)>0?`<span class="msg-count">${Number(t.unread_count)} unread</span>`:''}</div><span>${esc(t.latest_body||'(photo or attachment)')}</span><span class="muted">${t.latest_direction==='inbound'?'Customer':'HTFO Service'} · ${dt(t.latest_at)} · ${esc(t.phone||'')}</span></button>`).join(''):(unreadOnly?'<p class="muted">No unread customer texts.</p>':'<p class="muted">No service text conversations yet.</p>');
  target.querySelectorAll('[data-service-thread]').forEach(b=>b.onclick=()=>openServiceThread(b.dataset.serviceThread));
}
async function openServiceThread(customerId){
  showView('customers');
  await loadCustomer(customerId);
  setTimeout(()=>document.getElementById('serviceConversation')?.scrollIntoView({behavior:'smooth',block:'start'}),50);
}
function showServiceToast(thread){
  const toast=$('#serviceMessageToast');if(!toast)return;
  const who=thread?.customer_name||'customer';
  toast.innerHTML=`<b>New service text from ${esc(who)}</b><div>${esc(thread?.latest_body||'(photo or attachment)')}</div>`;
  toast.hidden=false;
  clearTimeout(showServiceToast.timer);showServiceToast.timer=setTimeout(()=>{toast.hidden=true},6000);
}
async function refreshServiceInbox(renderAll=false){
  if(!token)return;
  const data=await api('/service-messaging/inbox');
  const rows=data.threads||[],total=Number(data.unread_total||0),badge=$('#serviceUnreadBadge');
  if(badge){badge.textContent=String(total);badge.hidden=total===0}
  document.title=total>0?`(${total}) HTFO Service Operations`:'HTFO Service Operations';
  renderServiceThreads(rows,'#unreadServiceThreads',true);
  if(renderAll||!$('#messages')?.hidden)renderServiceThreads(rows,'#serviceInboxThreads',false);
  if(serviceUnreadTotal!==null&&total>serviceUnreadTotal){
    const latestUnread=rows.find(x=>Number(x.unread_count||0)>0);
    showServiceToast(latestUnread);
  }
  serviceUnreadTotal=total;
  return data;
}
async function loadServiceAlertSettings(){
  const card=$('#serviceAlertSettingsCard');if(!card)return;
  const role=String(currentServiceUser?.role||'').toLowerCase();
  if(!['admin','owner','manager','service_manager'].includes(role)){card.hidden=true;return}
  card.hidden=false;
  const s=await api('/service-messaging/alert-settings');
  $('#serviceAlertEnabled').checked=Boolean(s.enabled);
  $('#serviceAlertPrimaryName').value=s.primary_name||'Rick';
  $('#serviceAlertPrimaryPhone').value=s.primary_phone||'';
  $('#serviceAlertBackupName').value=s.backup_name||'Ray';
  $('#serviceAlertBackupPhone').value=s.backup_phone||'';
  $('#serviceAlertRouteBackup').checked=Boolean(s.route_to_backup);
  $('#serviceAlertQuietStart').value=s.quiet_start||'20:00';
  $('#serviceAlertQuietEnd').value=s.quiet_end||'08:00';
  renderServiceAlertRouteStatus();
}
function renderServiceAlertRouteStatus(){
  const status=$('#serviceAlertStatus');if(!status)return;
  const enabled=$('#serviceAlertEnabled')?.checked;
  const backup=$('#serviceAlertRouteBackup')?.checked;
  const name=backup?($('#serviceAlertBackupName')?.value||'backup'):($('#serviceAlertPrimaryName')?.value||'primary');
  status.textContent=enabled?`Alerts currently route to ${name} outside quiet hours.`:'Phone alerts are currently off.';
}
async function saveServiceAlertSettings(){
  const status=$('#serviceAlertStatus');if(status)status.textContent='Saving…';
  try{
    await api('/service-messaging/alert-settings',{method:'PATCH',body:JSON.stringify({
      enabled:$('#serviceAlertEnabled').checked,
      primary_name:$('#serviceAlertPrimaryName').value,
      primary_phone:$('#serviceAlertPrimaryPhone').value,
      backup_name:$('#serviceAlertBackupName').value,
      backup_phone:$('#serviceAlertBackupPhone').value,
      route_to_backup:$('#serviceAlertRouteBackup').checked,
      quiet_start:$('#serviceAlertQuietStart').value,
      quiet_end:$('#serviceAlertQuietEnd').value
    })});
    if(status)status.textContent='Saved.';
    await loadServiceAlertSettings();
  }catch(e){if(status)status.textContent=e.message}
}
async function testServiceAlert(){
  const status=$('#serviceAlertStatus');if(status)status.textContent='Sending test…';
  try{
    await api('/service-messaging/alert-settings/test',{method:'POST',body:'{}'});
    if(status)status.textContent='Test alert sent.';
  }catch(e){if(status)status.textContent=e.message}
}
function workCard(w){const isDelivery=String(w.job_type||'').toLowerCase()==='delivery';return `<div class="item"><div class="row between"><b>${isDelivery?'DELIVERY':'SERVICE'} · ${esc(w.work_order_number)}</b><span class="pill">${esc(w.status)}</span></div><div>${esc(w.customer_name||'')} · ${esc(w.phone||'')}</div><div class="muted">${esc([w.equipment_type,w.brand,w.model].filter(Boolean).join(' ')||'No equipment selected')}${w.serial_number?` · S/N ${esc(w.serial_number)}`:''}</div><div><b>${dt(w.scheduled_start)}</b>${w.assigned_to?` · ${esc(w.assigned_to)}`:''}</div><div>${esc(w.complaint||'')}</div></div>`}
let searchTimer;$('#customerSearch').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(loadCustomers,250)};
async function loadCustomers(){const rows=await api('/customers?q='+encodeURIComponent($('#customerSearch').value||''));$('#customerList').innerHTML=rows.map(c=>`<button class="item customer-row" data-id="${c.id}" style="text-align:left;color:inherit;background:white"><b>${esc(customerName(c))}</b><span>${esc(c.phone||'')} ${c.email?`· ${esc(c.email)}`:''}</span><span class="muted">${esc([c.street,c.city,c.state,c.zip].filter(Boolean).join(', '))}</span></button>`).join('')||'<p class="muted">No customers found.</p>';$$('.customer-row').forEach(b=>b.onclick=()=>loadCustomer(b.dataset.id))}
function productCard(e,history){return `<div class="equipment-card"><div class="row between wrap"><div><h3>${esc(e.equipment_type)} · ${esc([e.brand,e.model].filter(Boolean).join(' ')||'Model not recorded')}</h3><div class="muted">Serial: <b>${esc(e.serial_number||'—')}</b></div></div><button data-service-equipment="${e.id}">Create Service Call</button></div><div class="equipment-meta"><span>Installed/Purchased: ${esc(e.install_date||'—')}</span><span>Warranty through: ${esc(e.warranty_expires||'—')}</span>${e.location_notes?`<span>Location: ${esc(e.location_notes)}</span>`:''}</div>${e.notes?`<p>${esc(e.notes)}</p>`:''}<details><summary>Service history for this product (${history.length})</summary>${history.length?history.map(workCard).join(''):'<p class="muted">No service history for this product yet.</p>'}</details></div>`}
async function loadServiceConversation(id){
  const box=$('#serviceConversation'),status=$('#serviceMessageStatus'),number=$('#serviceMessageNumber');
  if(!box)return;
  try{
    const data=await api('/customers/'+id+'/messages');
    await api('/customers/'+id+'/messages/read',{method:'POST'}).catch(()=>{});
    if(number)number.textContent=data.service_number?('Service number: '+data.service_number):'Service number pending activation';
    const rows=data.messages||[];
    box.innerHTML=rows.length?rows.map(m=>{
      const inbound=m.direction==='inbound',media=Array.isArray(m.media)?m.media:[];
      return `<div class="service-message ${inbound?'in':'out'}"><div>${esc(m.body||'')}</div><div data-mms-message="${esc(m.id)}">${media.length?'Photos pending or unavailable':''}</div><div class="meta">${inbound?'Customer':esc(m.sent_by||'HTFO Service')} · ${dt(m.created_at)}${m.status?' · '+esc(m.status):''}</div></div>`;
    }).join(''):'<p class="muted">No service text messages yet.</p>';
    box.scrollTop=box.scrollHeight;
    await mms.paint(box,'service',id,box.orders)
    box.scrollTop=box.scrollHeight;
    if(status)status.textContent='';
    refreshServiceInbox(false).catch(()=>{});
  }catch(e){box.innerHTML='<p class="error">'+esc(e.message)+'</p>'}
}
async function sendServiceMessage(id){
  const input=$('#serviceMessageBody'),status=$('#serviceMessageStatus');
  if(!input)return;
  const body=input.value.trim();
  if(!body&&!input.draft.photos.length)return;
  status.textContent='Sending…';
  try{
    if(input.draft.photos.length)await input.draft.send(body);
    else await api('/customers/'+id+'/messages',{method:'POST',body:JSON.stringify({body})});
    input.value='';
    status.textContent='Sent';
    if(input.isConnected)await loadServiceConversation(id);
  }catch(e){status.textContent=e.message}
}
async function loadServiceEmails(id){
  const box=$('#serviceEmailConversation'),status=$('#serviceEmailStatus');
  if(!box)return;
  try{
    const data=await api('/customers/'+id+'/emails');
    const rows=data.emails||[];
    box.innerHTML=rows.length?rows.map(m=>{
      const inbound=m.direction==='inbound';
      return '<div class="service-message '+(inbound?'in':'out')+'"><div><b>'+esc(m.subject||'(no subject)')+'</b></div><div style="white-space:pre-wrap;margin-top:.35rem">'+esc(m.body||'')+'</div><div class="meta">'+(inbound?'Customer':esc(m.sent_by||'HTFO Service'))+' · '+dt(m.created_at)+(m.status?' · '+esc(m.status):'')+'</div></div>';
    }).join(''):'<p class="muted">No emails on this customer file yet.</p>';
    box.scrollTop=box.scrollHeight;
    if(status)status.textContent='';
  }catch(e){box.innerHTML='<p class="error">'+esc(e.message)+'</p>'}
}
async function sendServiceEmail(id){
  const subject=$('#serviceEmailSubject'),body=$('#serviceEmailBody'),status=$('#serviceEmailStatus');
  if(!subject||!body)return;
  const message=body.value.trim();
  if(!message)return;
  status.textContent='Sending…';
  try{
    await api('/customers/'+id+'/emails',{method:'POST',body:JSON.stringify({subject:subject.value.trim()||'HTFO Service',body:message})});
    body.value='';
    status.textContent='Sent';
    await loadServiceEmails(id);
  }catch(e){status.textContent=e.message}
}
async function loadCustomer(id){
  activeCustomerId=String(id);
  const x=await api('/customers/'+id),c=x.customer;
  const unassigned=x.workOrders.filter(w=>!w.equipment_id);
  const emailCard=c.email?`<div class="card" style="margin-top:16px"><div class="service-message-head"><div><h3 style="margin:0">Email Conversation</h3><p class="muted" style="margin:.3rem 0 0">Emails sent here and customer replies are stored on this file · ${esc(c.email)}</p></div><button type="button" class="secondary" id="refreshServiceEmails">Refresh Emails</button></div><div class="service-conversation" id="serviceEmailConversation"><p class="muted">Loading emails…</p></div><div class="service-email-compose"><input id="serviceEmailSubject" placeholder="Subject" value="HTFO Service"><textarea id="serviceEmailBody" placeholder="Type an email to this customer…"></textarea><button type="button" id="sendServiceEmailBtn">Send Email</button></div><div class="muted" id="serviceEmailStatus"></div></div>`:`<div class="card" style="margin-top:16px"><h3 style="margin-top:0">Email Conversation</h3><p class="muted">No email address is on this customer file. Add an email address to enable email communication here.</p></div>`;
  $('#customerDetail').innerHTML=`<div class="customer-toolbar row between wrap"><div><h2>${esc(customerName(c))}</h2><div>${esc(c.phone||'')} ${c.email?`· ${esc(c.email)}`:''}</div></div><div class="row wrap"><button class="secondary" id="addEquipmentBtn">+ Add Product</button><button class="secondary" id="customerDeliveryBtn">+ Schedule Delivery</button><button id="customerServiceBtn">+ Create Service Call</button>${['owner','admin'].includes(String(currentServiceUser?.role||'').toLowerCase())?'<button class="secondary" id="archiveCustomerBtn">Archive customer</button>':''}</div></div><div id="customerSpaBalances"></div><div class="detail-grid"><div class="card"><h3>Customer Information</h3><p>${esc([c.street,c.street2,c.city,c.state,c.zip].filter(Boolean).join(', '))}</p>${c.notes?`<p>${esc(c.notes)}</p>`:''}<h3>Products / Equipment Owned</h3>${x.equipment.length?x.equipment.map(e=>productCard(e,x.workOrders.filter(w=>String(w.equipment_id)===String(e.id)))).join(''):'<p class="muted">No equipment recorded yet. Add the product once and its model, serial number and service history stay with this customer.</p>'}</div><div class="card"><h3>Complete Service History</h3>${x.workOrders.length?x.workOrders.map(workCard).join(''):'<p class="muted">No service calls yet.</p>'}${unassigned.length?`<p class="muted">${unassigned.length} service call(s) are not tied to a specific product.</p>`:''}<h3>Invoices</h3>${x.invoices.map(i=>`<div class="item"><b>${esc(i.invoice_number)}</b><span>${money(i.total_amount)} · ${esc(i.status)}</span><span class="muted">Paid ${money(i.amount_paid)} · Balance ${money(Number(i.total_amount)-Number(i.amount_paid))}</span><button type="button" class="secondary" data-service-payment-history="${i.id}">View payments / reconciliation</button><div data-service-payment-entries="${i.id}" class="muted"></div></div>`).join('')||'<p class="muted">No invoices yet.</p>'}</div></div><div class="card" style="margin-top:16px"><div class="service-message-head"><div><h3 style="margin:0">Service Text Conversation</h3><p class="muted" id="serviceMessageNumber" style="margin:.3rem 0 0">Service number pending activation</p></div><button type="button" class="secondary" id="refreshServiceMessages">Refresh Messages</button></div><div class="service-conversation" id="serviceConversation"><p class="muted">Loading messages…</p></div><div class="service-message-compose"><textarea id="serviceMessageBody" placeholder="Type a service text to this customer…"></textarea><button type="button" id="sendServiceMessageBtn">Send</button></div><div class="muted" id="serviceMessageStatus"></div></div>${emailCard}`;
  spaBalancePanel($('#customerSpaBalances'),'customer='+c.id);
  if(['admin','owner','manager','service_manager'].includes(String(currentServiceUser?.role||'').toLowerCase())){
    try{window.mountServiceEvidence?.($('#customerDetail'),{customerId:c.id,token:()=>token})}catch(error){console.warn('Customer evidence panel unavailable',error)}
  }
  const archiveBtn=$('#archiveCustomerBtn');
  if(archiveBtn)archiveBtn.onclick=async()=>{
    const reason=prompt('Reason for archiving '+customerName(c)+' (minimum 10 characters):','Customer requested account closure');
    if(!reason)return;
    if(!confirm('Archive this customer from active searches? Existing orders, payments, contracts and service history cannot be erased.'))return;
    try{
      await api('/customers/'+id+'/archive',{method:'POST',body:JSON.stringify({reason})});
      $('#customerDetail').innerHTML='<p>Customer archived. Existing records retained for audit.</p>';
      activeCustomerId=null;
      await loadCustomers();
    }catch(error){alert(error.message)}
  };
  $$('[data-service-payment-history]').forEach(b=>b.onclick=async()=>{
    const id=b.dataset.servicePaymentHistory,box=$('[data-service-payment-entries="'+id+'"]');
    b.disabled=true;box.textContent='Loading payment ledger…';
    try{
      const {invoice,payments}=await api('/invoices/'+id+'/field');
      const total=Number(invoice.total_amount||0),ledger=(payments||[]).reduce((sum,p)=>sum+Number(p.amount||0),0);
      const balanced=Math.abs(ledger-Number(invoice.amount_paid||0))<0.01;
      const items=payments.map(p=>'<div class="item"><b>'+money(p.amount)+' · '+esc(p.payment_method)+'</b><span>'+dt(p.received_at)+' · '+esc(p.collected_by_name||'')+'</span><span class="muted">Reference '+esc(p.authorize_transaction_id||p.reference_number||'not recorded')+'</span></div>').join('');
      box.innerHTML='<p><b>Payment ledger: '+money(ledger)+' | Invoice paid: '+money(invoice.amount_paid)+' | Balance: '+money(Math.max(0,total-Number(invoice.amount_paid)))+'</b></p><p class="'+(balanced?'payment-ready':'payment-needed')+'">'+(balanced?'✓ Ledger and invoice paid total agree':'⚠ Ledger and invoice paid total differ; review legacy payments')+'</p>'+(items||'<p>No payment entries in the ledger.</p>');
    }catch(e){box.textContent='Payment history unavailable: '+e.message}
    finally{b.disabled=false}
  });
  $('#addEquipmentBtn').onclick=()=>openEquipmentDialog(id);
  $('#customerDeliveryBtn').onclick=()=>openWorkDialog(id,'','delivery');
  $('#customerServiceBtn').onclick=()=>openWorkDialog(id,'','service');
  $$('[data-service-equipment]').forEach(b=>b.onclick=()=>openWorkDialog(id,b.dataset.serviceEquipment,'service'));
  $('#refreshServiceMessages').onclick=()=>loadServiceConversation(id);
  $('#serviceConversation').orders=x.workOrders;
  $('#serviceMessageBody').draft=mms.compose($('#serviceMessageBody'),$('#sendServiceMessageBtn'),$('#serviceMessageStatus'),'service',id);
  $('#sendServiceMessageBtn').onclick=()=>sendServiceMessage(id);
  loadServiceConversation(id);
  if(c.email){
    $('#refreshServiceEmails').onclick=()=>loadServiceEmails(id);
    $('#sendServiceEmailBtn').onclick=()=>sendServiceEmail(id);
    loadServiceEmails(id);
  }
  applyRoleUi();
}
$('#newCustomerBtn').onclick=()=>$('#customerDialog').showModal();$('#saveCustomer').onclick=async e=>{e.preventDefault();const button=$('#saveCustomer');button.disabled=true;try{const b=Object.fromEntries(new FormData($('#customerForm')));const c=await api('/customers',{method:'POST',body:JSON.stringify(b)});$('#customerDialog').close();$('#customerForm').reset();await loadCustomers();await loadCustomer(c.id)}catch(error){alert('Unable to save customer: '+error.message)}finally{button.disabled=false}};
function openEquipmentDialog(customerId){$('#equipmentForm').reset();$('#equipmentCustomerId').value=customerId;$('#equipmentDialog').showModal()}
$('#saveEquipment').onclick=async e=>{e.preventDefault();const button=$('#saveEquipment');button.disabled=true;try{const b=Object.fromEntries(new FormData($('#equipmentForm')));if(!b.customer_id)throw new Error('No customer selected');await api('/equipment',{method:'POST',body:JSON.stringify(b)});$('#equipmentDialog').close();await loadCustomer(b.customer_id)}catch(error){alert('Unable to save product: '+error.message)}finally{button.disabled=false}};
async function loadWorkOrders(){const rows=await api('/work-orders');const scheduleList=$('#scheduleList'),workOrderList=$('#workOrderList');if(scheduleList)scheduleList.innerHTML=rows.map(workCard).join('')||'<p class="muted">No scheduled calls.</p>';if(workOrderList)workOrderList.innerHTML=rows.map(workCard).join('')||'<p class="muted">No work orders.</p>';return rows}
async function populateWorkCustomerOrders(customerId){
  const spaHost=$('#workSpaBalances');
  if(spaHost){if(customerId)spaBalancePanel(spaHost,'customer='+customerId);else spaHost.replaceChildren()}
  const select=$('#workCustomerOrder');if(!select)return;
  select.innerHTML='<option value="">No existing order selected</option>';
  if(!customerId)return;
  try{
    const data=await api('/customers/'+customerId+'/orders');
    const orders=(data.orders||[]).filter(o=>!['shipped','cancelled'].includes(String(o.status||'').toLowerCase()));
    select.innerHTML='<option value="">No existing order selected</option>'+orders.map(o=>'<option value="'+esc(o.id)+'">'+esc(o.order_number||'Order #'+o.id)+' · '+esc(o.source||'sales')+' · '+money(o.total_amount)+'</option>').join('');
    if(orders.length===1)select.value=String(orders[0].id);
  }catch(e){console.warn('Unable to load existing sale orders',e);}
}
async function populateWorkEquipment(customerId,selected=''){workEquipmentRows=[];$('#workEquipment').innerHTML='<option value="">No product selected / general service</option>';$('#selectedEquipmentSummary').textContent='';if(!customerId)return;const x=await api('/customers/'+customerId);workEquipmentRows=x.equipment;$('#workEquipment').innerHTML+=$xEquipmentOptions(workEquipmentRows);if(selected)$('#workEquipment').value=String(selected);renderSelectedEquipment()}
function $xEquipmentOptions(rows){return rows.map(e=>`<option value="${e.id}">${esc([e.equipment_type,e.brand,e.model].filter(Boolean).join(' '))}${e.serial_number?` · S/N ${esc(e.serial_number)}`:''}</option>`).join('')}

async function loadWorkPaymentGate(customerId){
  const gate=$('#workPaymentGate'),status=$('#workPaymentStatus'),linkBox=$('#workPaymentLinkBox');
  if(!gate||!status)return;
  if(!customerId){gate.hidden=true;return}
  gate.hidden=false;linkBox.innerHTML='';status.textContent='Checking payment method…';
  try{
    const x=await api('/customers/'+customerId+'/payment-method'),p=x.payment||{},s=p.status||'needed';
    if(s==='card_on_file'){
      status.innerHTML='<span class="payment-ready">✓ '+esc(p.card_brand||'Card')+' •••• '+esc(p.card_last_four||'')+' on file</span>';
      $('#workApproveCashCheck').textContent='Approve Cash / Check';
    }else if(s==='cash_check_approved'){
      status.innerHTML='<span class="payment-ready">✓ Cash / Check approved</span>';
      $('#workApproveCashCheck').textContent='Remove Cash / Check Approval';
    }else{
      status.innerHTML='<span class="payment-needed">⚠ Payment method required before scheduling</span>';
      $('#workApproveCashCheck').textContent='Approve Cash / Check';
    }
    $('#workApproveCashCheck').dataset.customerId=customerId;
    $('#workApproveCashCheck').dataset.approved=s==='cash_check_approved'?'1':'0';
    $('#workSendCardAuth').dataset.customerId=customerId;
  }catch(e){status.textContent='Unable to load payment method: '+e.message}
}

function renderSelectedEquipment(){const e=workEquipmentRows.find(x=>String(x.id)===String($('#workEquipment').value));$('#selectedEquipmentSummary').textContent=e?`${e.equipment_type} · ${[e.brand,e.model].filter(Boolean).join(' ')} · Serial ${e.serial_number||'not recorded'}${e.warranty_expires?' · Warranty through '+e.warranty_expires:''}`:'No specific product selected.'}
function selectWorkCustomer(c){workSelectedCustomerId=String(c.id);$('#workDialog').dataset.customerId=workSelectedCustomerId;$('#workCustomer').value=workSelectedCustomerId;$('#workSelectedCustomer').innerHTML=`<div class="item" style="background:white"><b>${esc(customerName(c))}</b><span>${esc(c.phone||'')} ${c.email?`· ${esc(c.email)}`:''}</span><span class="muted">${esc([c.street,c.city,c.state,c.zip].filter(Boolean).join(', '))}</span></div>`;$('#workCustomerMatches').innerHTML='';$('#workCustomerSearchStatus').textContent='Customer selected.';populateWorkEquipment(c.id,'');populateWorkCustomerOrders(c.id);const delivery=$('#workForm [name="job_type"]')?.value==='delivery';$('#workPaymentGate').hidden=delivery;if(!delivery)loadWorkPaymentGate(c.id)}
function renderWorkCustomerOptions(rows,selected=''){workCustomerRows=rows;$('#workCustomerMatches').innerHTML=rows.map(c=>`<button type="button" class="item work-customer-row" data-work-customer="${c.id}" style="text-align:left;color:inherit;background:white"><b>${esc(customerName(c))}</b><span>${esc(c.phone||'')} ${c.email?`· ${esc(c.email)}`:''}</span><span class="muted">${esc([c.street,c.city,c.state,c.zip].filter(Boolean).join(', '))}</span></button>`).join('');$('#workCustomerSearchStatus').textContent=rows.length?`${rows.length} customer${rows.length===1?'':'s'} found — click the customer below.`:'No customers found.';$$('[data-work-customer]').forEach(b=>b.onclick=()=>{const c=workCustomerRows.find(x=>String(x.id)===String(b.dataset.workCustomer));if(c)selectWorkCustomer(c)});if(selected){const c=rows.find(x=>String(x.id)===String(selected));if(c)selectWorkCustomer(c)}}
async function searchWorkCustomers(term,selected=''){const q=String(term||'').trim();if(!q&&selected){const x=await api('/customers/'+selected);renderWorkCustomerOptions([x.customer],selected);return}if(!q){renderWorkCustomerOptions([],'');$('#workCustomerSearchStatus').textContent='Type a name, phone, email or address.';return}$('#workCustomerSearchStatus').textContent='Searching…';const rows=await api('/customers?q='+encodeURIComponent(q));renderWorkCustomerOptions(rows.slice(0,50),selected)}
$('#workCustomerSearch').oninput=()=>{clearTimeout(workCustomerSearchTimer);workCustomerSearchTimer=setTimeout(()=>searchWorkCustomers($('#workCustomerSearch').value,''),200)};
$('#workEquipment').onchange=renderSelectedEquipment;
let workDispatchResources=[];
async function loadWorkDispatchResources(){
  try{
    workDispatchResources=await api('/dispatch-resources');
    const sel=$('#workAssigned');
    if(!sel)return;
    const current=sel.value;
    sel.innerHTML='<option value="">Unassigned</option>'+workDispatchResources.map(r=>'<option value="'+esc(r.name)+'">'+esc(r.name)+'</option>').join('');
    if(current&&workDispatchResources.some(r=>r.name===current))sel.value=current;
  }catch(e){console.warn('Unable to load dispatch resources',e)}
}
async function openWorkDialog(customerId='',equipmentId='',jobType='service'){if(String(currentServiceUser?.role||'').toLowerCase()==='sales'){alert('Sales users can view service and delivery information but cannot schedule jobs.');return;}$('#workForm').reset();const type=$('#workForm [name="job_type"]');type.value=jobType==='delivery'?'delivery':'service';$('#workSaveStatus').textContent='';if($('#workPaymentGate'))$('#workPaymentGate').hidden=type.value==='delivery';if($('#workPaymentLinkBox'))$('#workPaymentLinkBox').innerHTML='';workSelectedCustomerId=customerId?String(customerId):'';$('#workDialog').dataset.customerId=workSelectedCustomerId;$('#workCustomer').value=workSelectedCustomerId;$('#workSpaBalances')?.replaceChildren();$('#workSelectedCustomer').innerHTML='';$('#workCustomerMatches').innerHTML='';$('#workCustomerSearch').value='';await searchWorkCustomers('',customerId);if(customerId)await populateWorkEquipment(customerId,equipmentId);if(customerId)await populateWorkCustomerOrders(customerId);const delivery=type.value==='delivery';$('#workDialogTitle').textContent=delivery?'Schedule Delivery':'New Service Call';$('#workDescriptionLabel').textContent=delivery?'Delivery notes / items':'Customer complaint';$('#workDescription').placeholder=delivery?'Spa/model, accessories, access notes, special delivery instructions…':'Describe the service issue…';const assigned=$('#workForm [name="assigned_to"]');await loadWorkDispatchResources();if(delivery)assigned.value='Delivery';$('#saveWork').textContent=delivery?'Schedule Delivery':'Create Service Work Order';$('#workDialog').showModal()}
$('#newWorkOrderBtn').onclick=()=>openWorkDialog('','','service');const newDeliveryBtn=$('#newDeliveryBtn');if(newDeliveryBtn)newDeliveryBtn.onclick=()=>openWorkDialog('','','delivery');const orderLinkLabel=$('#workOrderLinkLabel');if(orderLinkLabel)orderLinkLabel.hidden=false;const jobTypeSelect=$('#workForm [name="job_type"]');if(jobTypeSelect)jobTypeSelect.onchange=()=>{const delivery=jobTypeSelect.value==='delivery';$('#workDialogTitle').textContent=delivery?'Schedule Delivery':'New Service Call';$('#workDescriptionLabel').textContent=delivery?'Delivery notes / items':'Customer complaint';$('#saveWork').textContent=delivery?'Schedule Delivery':'Create Service Work Order';$('#workPaymentGate').hidden=delivery||!workSelectedCustomerId;if(delivery)$('#workForm [name="assigned_to"]').value='Delivery';else{if($('#workForm [name="assigned_to"]').value==='Delivery')$('#workForm [name="assigned_to"]').value='';if(workSelectedCustomerId)loadWorkPaymentGate(workSelectedCustomerId)}};

const workSendCardAuth=$('#workSendCardAuth');
if(workSendCardAuth)workSendCardAuth.onclick=async()=>{
  const customerId=workSendCardAuth.dataset.customerId||$('#workDialog').dataset.customerId;
  if(!customerId)return alert('Select a customer first.');
  const channel=$('#workCardAuthDeliveryChannel')?.value||'copy';
  const linkBox=$('#workPaymentLinkBox');
  workSendCardAuth.disabled=true;
  linkBox.replaceChildren();
  const status=document.createElement('p');status.setAttribute('role','status');status.textContent='Preparing secure authorization link…';linkBox.append(status);
  try{
    const details=await api('/customers/'+customerId+'/payment-method');
    const customer=details.customer||{};
    if(channel==='email'&&!customer.email)throw Error('Customer has no email address. Add one or choose Copy Link.');
    if(channel==='sms'&&!customer.phone)throw Error('Customer has no mobile phone number. Add one or choose Copy Link.');
    const x=await api('/customers/'+customerId+'/payment-authorization-link',{method:'POST',body:JSON.stringify({expires_days:7})});
    // Always provide a manual fallback, including when the email or SMS provider rejects delivery.
    const panel=document.createElement('div');panel.className='sourcebox';
    const heading=document.createElement('b');heading.textContent='Secure card authorization link';
    const detail=document.createElement('p');detail.className='muted';
    detail.textContent='Link expires in '+x.expires_days+' days. Do not send it to anyone other than the intended customer.';
    const input=document.createElement('input');input.id='workPaymentAuthUrl';input.readOnly=true;input.value=x.url;
    const copy=document.createElement('button');copy.type='button';copy.className='secondary';copy.textContent='Copy Link';
    copy.onclick=async()=>{
      try{await navigator.clipboard.writeText(x.url);status.textContent='Authorization link copied.'}
      catch{input.focus();input.select();status.textContent='Link selected. Copy it manually.'}
    };
    panel.append(heading,detail,input,copy);linkBox.append(panel);
    if(channel==='copy'){status.textContent='Link generated, not sent. Copy it and share securely with the customer.';return}
    status.textContent='Link generated. Sending by '+(channel==='sms'?'text':'email')+'…';
    if(channel==='email'){
      const subject='Hot Tub Factory Outlet — secure service card authorization';
      const body='Hello '+(customer.first_name||'')+',\n\nTo authorize a card securely for future approved service invoices, please review the authorization and enter your card directly with our payment processor using this link:\n\n'+x.url+'\n\nThis link expires in '+x.expires_days+' days. If you did not request this, please contact Hot Tub Factory Outlet at 412-326-0361.\n\nHot Tub Factory Outlet';
      await api('/customers/'+customerId+'/emails',{method:'POST',body:JSON.stringify({subject,body})});
      status.textContent='Email submitted successfully to '+customer.email+'. Delivery to the inbox is not guaranteed; check the customer email conversation for status.';
    }else{
      const body='Hot Tub Factory Outlet: Please review your secure service card authorization link: '+x.url+' (expires in '+x.expires_days+' days). Questions? 412-326-0361';
      const r=await api('/customers/'+customerId+'/messages',{method:'POST',body:JSON.stringify({body})});
      status.textContent='Text accepted by provider for '+customer.phone+' (status: '+(r.status||'queued')+'). Delivery to the phone is not yet confirmed.';
    }
  }catch(e){status.textContent='Authorization link not sent: '+e.message+'.'+(linkBox.querySelector('#workPaymentAuthUrl')?' Use the Copy Link option above.':'')}
  finally{workSendCardAuth.disabled=false}
};
const workApproveCashCheck=$('#workApproveCashCheck');
if(workApproveCashCheck)workApproveCashCheck.onclick=async()=>{
  const customerId=workApproveCashCheck.dataset.customerId||$('#workDialog').dataset.customerId;
  if(!customerId)return alert('Select a customer first.');
  const remove=workApproveCashCheck.dataset.approved==='1';
  const note=remove?'':(prompt('Optional note for cash/check arrangement (example: customer will leave a check):','')||'');
  try{
    await api('/customers/'+customerId+'/payment-cash-check',{method:'PATCH',body:JSON.stringify({approved:!remove,note})});
    await loadWorkPaymentGate(customerId);
  }catch(e){alert(e.message)}
};

const cancelWork=$('#cancelWork');
if(cancelWork)cancelWork.onclick=e=>{
  e.preventDefault();
  e.stopPropagation();
  const dialog=$('#workDialog');
  if(dialog?.open)dialog.close();
  $('#workForm')?.reset();
  $('#workSpaBalances')?.replaceChildren();workSelectedCustomerId='';
  if(dialog)dialog.dataset.customerId='';
  const status=$('#workSaveStatus');if(status)status.textContent='';
};
$('#workForm').onsubmit=e=>e.preventDefault();
$('#saveWork').onclick=async e=>{e.preventDefault();e.stopPropagation();const status=$('#workSaveStatus');status.className='muted';status.textContent='Scheduling…';const save=$('#saveWork');save.disabled=true;try{const b=Object.fromEntries(new FormData($('#workForm')));b.customer_id=$('#workDialog').dataset.customerId||$('#workCustomer').value||workSelectedCustomerId||activeCustomerId||'';if(!b.customer_id)throw new Error('Select a customer before scheduling.');if(!b.scheduled_start)throw new Error('Choose a delivery/service date and time.');b.scheduled_start=htfoLocalToIso(b.scheduled_start);if(!String(b.complaint||'').trim())throw new Error(b.job_type==='delivery'?'Add delivery notes/items before scheduling.':'Add the customer complaint before scheduling.');if(!b.assigned_to)throw new Error('Choose an assigned tech / team before scheduling.');b.warranty=b.warranty==='true';b.equipment_id=b.equipment_id||null;b.customer_order_id=b.job_type==='delivery'?(b.customer_order_id||null):null;if(b.job_type==='delivery'&&!b.assigned_to)b.assigned_to='Delivery';b.assigned_team=b.job_type==='delivery'?'Delivery':null;const created=await api('/work-orders',{method:'POST',body:JSON.stringify(b)});status.className='ok';status.textContent=(b.job_type==='delivery'?'Delivery':'Service call')+' scheduled successfully · '+(created.work_order_number||'work order created');await loadWorkOrders();setTimeout(()=>{if($('#workDialog').open)$('#workDialog').close();$('#workForm').reset();workSelectedCustomerId='';$('#workDialog').dataset.customerId='';status.textContent='';if(activeCustomerId&&String(b.customer_id)===activeCustomerId){showView('customers');loadCustomer(activeCustomerId)}else showView('schedule')},500)}catch(err){status.className='error';status.textContent=err.message||'Unable to schedule. Please try again.';alert(status.textContent)}finally{save.disabled=false}}
let partsTimer;$('#partsSearch').oninput=()=>{clearTimeout(partsTimer);partsTimer=setTimeout(loadParts,250)};
async function loadParts(){const q=$('#partsSearch').value||'';const rows=await api('/parts?q='+encodeURIComponent(q));$('#partsList').innerHTML=rows.map(p=>`<div class="item"><div class="row between"><div><b>${esc(p.description)}</b><div class="muted">${esc(p.brand||'')} ${p.category?`· ${esc(p.category)}`:''}</div></div><strong>${money(p.calculated_sell_price)}</strong></div><div>Supplier #: ${esc(p.supplier_part_number||'—')} · Mfg #: ${esc(p.manufacturer_part_number||'—')}</div><div class="muted">Supplier: ${esc(p.supplier||'—')} · Cost ${money(p.cost)}</div></div>`).join('')||'<p class="muted">No matching parts found.</p>'}
async function loadPartsQueue(){const rows=await api('/part-requests');$('#partsQueue').innerHTML=rows.map(r=>`<div class="item"><div class="row between"><b>${esc(r.work_order_number)} · ${esc(r.customer_name)}</b><span class="pill">${esc(r.status)}</span></div><div>${esc(r.description)}</div><div>Qty ${esc(r.requested_quantity)} · Supplier # ${esc(r.supplier_part_number||'—')} · Cost ${money(r.cost)}</div><div class="muted">Requested by ${esc(r.requested_by||'—')} ${r.manager_approved_by?`· Approved by ${esc(r.manager_approved_by)}`:''}</div>${r.status==='requested'?`<button data-approve="${r.id}">Manager Approve</button>`:''}${r.status==='approved'?`<div class="row"><input data-order-no="${r.id}" placeholder="Supplier order #"><button data-order="${r.id}">Mark Ordered</button></div>`:''}${r.status==='ordered'?`<button data-receive="${r.id}">Mark Received</button>`:''}${['approved','received'].includes(r.status)?`<button data-issue-stock="${r.id}" data-max-qty="${esc(r.requested_quantity)}">Issue from inventory</button>`:''}</div>`).join('')||'<p class="muted">No part requests.</p>';$$('[data-approve]').forEach(b=>b.onclick=async()=>{try{await api(`/part-requests/${b.dataset.approve}/approve`,{method:'PATCH'});loadPartsQueue()}catch(e){alert(e.message)}});$$('[data-order]').forEach(b=>b.onclick=async()=>{try{const input=$(`[data-order-no="${b.dataset.order}"]`);await api(`/part-requests/${b.dataset.order}/order`,{method:'PATCH',body:JSON.stringify({supplier_order_number:input?.value||''})});loadPartsQueue()}catch(e){alert(e.message)}});$$('[data-receive]').forEach(b=>b.onclick=async()=>{try{await api(`/part-requests/${b.dataset.receive}/receive`,{method:'PATCH'});loadPartsQueue()}catch(e){alert(e.message)}});$$('[data-issue-stock]').forEach(b=>b.onclick=async()=>{
 const qty=prompt('Quantity actually used on this service call (maximum '+b.dataset.maxQty+')','1');
 if(qty===null)return;const loc=prompt('Stock location: Monroeville, Wexford or Warehouse','Warehouse');if(!loc)return;
 if(!confirm('Deduct '+qty+' unit(s) from '+loc+' for this approved service part request?'))return;
 try{await api('/htfo-inventory/service-part-requests/'+b.dataset.issueStock+'/issue',{method:'POST',body:JSON.stringify({quantity:Number(qty),location:loc,reference_key:crypto.randomUUID()})});await loadPartsQueue();alert('Part usage recorded and stock deducted.')}catch(e){alert(e.message)}
 })}
async function loadSalesOrderLog(){
  const body=$('#salesOrderLogBody'),summary=$('#salesOrderLogSummary');if(!body)return;
  body.innerHTML='<tr><td colspan="11" class="muted">Loading signed sales agreements…</td></tr>';
  try{
    const rows=await api('/crm/v1/admin/order-list');
    if(summary){
      const balance=rows.reduce((n,x)=>n+Number(x.balance||0),0);
      summary.textContent=rows.length+' signed agreement'+(rows.length===1?'':'s')+' · '+money(balance)+' total balance due';
    }
    body.innerHTML=rows.length?rows.map(x=>{
      const extras=[x.manufacturer_add_ons,x.accessories].filter(Boolean).join('; ');
      return '<tr>'+
        '<td><b>Invoice #'+esc(x.invoice_number||x.agreement_id)+'</b><div class="muted">'+esc(x.sale_date||'')+'</div></td>'+
        '<td>'+esc(x.customer_name||'')+'<div class="muted">'+esc(x.customer_phone||'')+'</div></td>'+
        '<td>'+esc(x.salesperson||'')+'</td>'+
        '<td><b>'+esc([x.brand,x.model].filter(Boolean).join(' '))+'</b><div class="muted">'+esc(x.year||'')+'</div></td>'+
        '<td>'+esc(x.acrylic_color||'')+'</td>'+
        '<td>'+esc(x.cabinet_color||'')+'</td>'+
        '<td>'+esc(x.cover_lift_model||'')+'</td>'+
        '<td>'+esc(x.step_model||'')+'</td>'+
        '<td>'+esc(extras||'')+'</td>'+
        '<td>'+esc(x.serial||'')+'</td>'+
        '<td>'+money(x.balance||0)+'</td>'+
      '</tr>';
    }).join(''):'<tr><td colspan="11" class="muted">No signed sales agreements yet.</td></tr>';
  }catch(e){
    body.innerHTML='<tr><td colspan="11" class="error">'+esc(e.message)+'</td></tr>';
    if(summary)summary.textContent='';
  }
}
async function downloadSalesOrderLog(){
  try{
    const r=await fetch(API+'/crm/v1/admin/order-list.csv',{headers:{Authorization:'Bearer '+token}});
    if(!r.ok){const j=await r.json().catch(()=>({}));throw new Error(j.error||'Unable to download order log')}
    const blob=await r.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='HTFO-Sales-Order-Log.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch(e){alert(e.message)}
}
const refreshSalesOrderLogBtn=$('#refreshSalesOrderLog');if(refreshSalesOrderLogBtn)refreshSalesOrderLogBtn.onclick=loadSalesOrderLog;
const downloadSalesOrderLogBtn=$('#downloadSalesOrderLog');if(downloadSalesOrderLogBtn)downloadSalesOrderLogBtn.onclick=downloadSalesOrderLog;
function parseCsv(text){const lines=text.replace(/\r/g,'').split('\n').filter(Boolean);if(!lines.length)return[];const split=line=>{let a=[],s='',q=false;for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'){if(q&&line[i+1]==='"'){s+='"';i++}else q=!q}else if(c===','&&!q){a.push(s);s=''}else s+=c}a.push(s);return a};const headers=split(lines.shift()).map(h=>h.trim().toLowerCase());const key=h=>{if(/first.*name/.test(h))return'first_name';if(/last.*name/.test(h))return'last_name';if(/company/.test(h))return'company';if(/e-?mail/.test(h))return'email';if(/phone|mobile|cell/.test(h))return'phone';if(/address 2|street 2|apt|suite/.test(h))return'street2';if(/address|street/.test(h))return'street';if(/city/.test(h))return'city';if(/^state$|province/.test(h))return'state';if(/zip|postal/.test(h))return'zip';if(/note/.test(h))return'notes';return null};const map=headers.map(key);return lines.map(line=>{const vals=split(line),o={};map.forEach((k,i)=>{if(k&&!o[k])o[k]=vals[i]?.trim()||''});return o}).filter(o=>Object.values(o).some(Boolean))}
$('#importCsvBtn').onclick=async()=>{const f=$('#csvFile').files[0];if(!f)return $('#importResult').textContent='Choose a CSV file first.';try{const rows=parseCsv(await f.text());const x=await api('/customers/import',{method:'POST',body:JSON.stringify({rows})});$('#importResult').textContent=`Imported ${x.inserted} customer(s). Skipped ${x.skipped} likely duplicate(s). ${x.total} row(s) processed.`}catch(e){$('#importResult').textContent=e.message}};
const saveServiceAlertSettingsBtn=$('#saveServiceAlertSettings');if(saveServiceAlertSettingsBtn)saveServiceAlertSettingsBtn.onclick=saveServiceAlertSettings;
const testServiceAlertBtn=$('#testServiceAlert');if(testServiceAlertBtn)testServiceAlertBtn.onclick=testServiceAlert;
['#serviceAlertEnabled','#serviceAlertRouteBackup','#serviceAlertPrimaryName','#serviceAlertBackupName'].forEach(sel=>{const el=$(sel);if(el)el.onchange=renderServiceAlertRouteStatus});
const refreshReceivablesBtn=$('#refreshReceivables');if(refreshReceivablesBtn)refreshReceivablesBtn.onclick=()=>loadReceivables();
const refreshServiceInboxBtn=$('#refreshServiceInbox');if(refreshServiceInboxBtn)refreshServiceInboxBtn.onclick=()=>refreshServiceInbox(true);
setInterval(()=>{if(token&&$('#app')&&!$('#app').hidden)refreshServiceInbox(false).catch(()=>{})},15000);
boot();

let vincentServiceGuide=false,vincentServiceVoice=false,vincentServiceCompleted=false,vincentServiceCustomerId='';
const vincentServicePrompts={
  0:'STEP 1 · Find and select the customer who needs service.',
  1:'STEP 2 · Card authorization. Choose text or email, then tap Create & Send Card Authorization Link. The customer must complete the secure form before a service call can be scheduled.',
  2:'STEP 3 · Record the customer’s description of the problem in Customer Complaint. Type it while you speak with them, or use the optional dictation button.',
  3:'STEP 4 · Choose a service date and time, assign the technician, and confirm equipment, priority, and warranty. Vincent will recheck authorization before saving.',
  4:'Waiting for authorization. You can finish entering the complaint and appointment details, but the CRM will not schedule the service call until the customer completes the card form or a manager approves cash/check.'
};
function vincentServiceSay(text){
  if(!vincentServiceVoice||!('speechSynthesis' in window))return;
  window.speechSynthesis.cancel();
  const u=new SpeechSynthesisUtterance(text);u.lang='en-US';u.rate=.96;window.speechSynthesis.speak(u);
}
function vincentServiceStage(n,text){
  const panel=$('#vincentServiceGuide');if(!panel)return;
  panel.dataset.stage=String(n);
  const labels=['Find customer','Card authorization','Problem description','Schedule service','Authorization pending'];
  $('#vincentServiceGuideStep').textContent=n===4?'WAITING · '+labels[n]:'STEP '+(n+1)+' OF 4 · '+labels[n];
  $('#vincentServiceGuideStatus').textContent=text||vincentServicePrompts[n];
  const corner=$('#vincentCornerStep');if(corner)corner.textContent=text||vincentServicePrompts[n];
  const next=$('#vincentServiceGuideNext');
  next.hidden=n===0||n===4;
  next.textContent=n===1?'NEXT · ENTER PROBLEM':n===2?'NEXT · SCHEDULE':n===3?'CHECK AUTHORIZATION':'NEXT';
  vincentServiceSay($('#vincentServiceGuideStatus').textContent);
}
async function vincentCheckServicePayment(){
  if(!vincentServiceCustomerId)throw Error('Select the customer first.');
  const result=await api('/customers/'+vincentServiceCustomerId+'/payment-method');
  return String(result.payment?.status||'needed');
}
async function vincentCustomerPicked(customer){
  if(!vincentServiceGuide||!customer)return;
  vincentServiceCustomerId=String(customer.id);
  try{
    const state=await vincentCheckServicePayment();
    if(state==='card_on_file')vincentServiceStage(1,'A card is already on file, so no form is needed. Continue to the customer’s problem description.');
    else if(state==='cash_check_approved')vincentServiceStage(1,'Cash/check has manager approval, so no card form is needed. Continue to the customer’s problem description.');
    else vincentServiceStage(1);
  }catch(e){vincentServiceStage(1,'Customer selected. Payment status could not be checked. Choose text or email and send the form, then check authorization before scheduling.')}
}
function startVincentServiceCall(){
  vincentServiceGuide=true;vincentServiceVoice=false;vincentServiceCustomerId='';
  openWorkDialog('','','service').then(()=>{
    let panel=$('#vincentServiceGuide');
    if(!panel){
      panel=document.createElement('section');panel.id='vincentServiceGuide';panel.className='vincent-service-guide';
      panel.innerHTML='<div class="row between wrap"><b id="vincentServiceGuideStep"></b><div class="row wrap"><button type="button" class="secondary" id="vincentServiceVoice">Optional voice prompts: off</button><button type="button" class="secondary" id="vincentServiceRepeat">Repeat</button></div></div><p id="vincentServiceGuideStatus"></p><div class="row wrap"><button type="button" class="secondary" id="vincentServiceCheckAuth">Check authorization</button><button type="button" class="secondary" id="vincentServiceGuideNext" hidden>Next</button></div><p class="muted">The customer’s card details stay with the secure payment provider. Vincent never asks Rick to take or enter card numbers.</p>';
      $('#workDialogTitle').after(panel);
      $('#vincentServiceVoice').onclick=()=>{
        if(!('speechSynthesis' in window)){alert('Spoken prompts are not supported in this browser. The on-screen guide remains available.');return}
        vincentServiceVoice=!vincentServiceVoice;
        $('#vincentServiceVoice').textContent=vincentServiceVoice?'Optional voice prompts: on':'Optional voice prompts: off';
        if(vincentServiceVoice)vincentServiceSay($('#vincentServiceGuideStatus').textContent);
        else window.speechSynthesis.cancel();
      };
      $('#vincentServiceRepeat').onclick=()=>vincentServiceSay($('#vincentServiceGuideStatus').textContent);
      $('#vincentServiceCheckAuth').onclick=async()=>{
        try{
          const state=await vincentCheckServicePayment();
          if(state==='card_on_file')vincentServiceStage(2,'Card authorization is complete. Now enter the customer’s problem description.');
          else if(state==='cash_check_approved')vincentServiceStage(2,'Cash/check has manager approval. Now enter the customer’s problem description.');
          else vincentServiceStage(4);
        }catch(e){vincentServiceStage(4,'Could not check authorization: '+e.message)}
      };
      $('#vincentServiceGuideNext').onclick=async()=>{
        const stage=Number(panel.dataset.stage||0);
        if(stage===1){vincentServiceStage(2);$('#workDescription').focus()}
        else if(stage===2){vincentServiceStage(3);$('#workForm [name="scheduled_start"]').focus()}
        else if(stage===3){
          try{const state=await vincentCheckServicePayment();if(state==='card_on_file'||state==='cash_check_approved')vincentServiceStage(3,'Authorization is secured. Confirm the appointment details, then tap Create Service Work Order.');else vincentServiceStage(4)}
          catch(e){vincentServiceStage(4,'Could not check authorization: '+e.message)}
        }else if(stage===4)$('#vincentServiceCheckAuth').click();
      };
    }
    panel.hidden=false;
    $('#workForm [name="job_type"]').value='service';
    $('#workDescriptionLabel').textContent='Customer complaint';
    $('#workDescription').placeholder='Type the customer’s description of the problem…';
    vincentServiceStage(0);$('#workCustomerSearch').focus();
  }).catch(e=>alert('Vincent could not open the service call: '+e.message));
}
function dictateVincentComplaint(){
  const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!Recognition){alert('Browser dictation is unavailable. Tap the microphone on the iPad keyboard to dictate.');return}
  if(!sessionStorage.getItem('vincentServiceDictationNotice')){
    if(!confirm('Browser voice dictation may process audio outside HTFO. Continue?'))return;
    sessionStorage.setItem('vincentServiceDictationNotice','1');
  }
  const target=$('#workDescription'),button=$('#vincentDictateComplaint'),rec=new Recognition();
  rec.lang='en-US';rec.interimResults=false;rec.maxAlternatives=1;button.disabled=true;button.textContent='Listening…';
  rec.onresult=e=>{const heard=e.results?.[0]?.[0]?.transcript?.trim()||'';if(heard)target.value=target.value.trim()?target.value.trim()+' '+heard:heard;target.dispatchEvent(new Event('input',{bubbles:true}))};
  rec.onerror=e=>{if(e.error!=='no-speech'&&e.error!=='aborted')alert('Dictation could not start: '+e.error+'. Use the keyboard microphone instead.')};
  rec.onend=()=>{button.disabled=false;button.textContent='🎙 Dictate customer problem'};
  try{rec.start()}catch{button.disabled=false;button.textContent='🎙 Dictate customer problem';alert('Dictation could not start. Use the keyboard microphone.')}
}
(function initVincentServiceCall(){
  if($('#vincentServiceCallBtn'))$('#vincentServiceCallBtn').onclick=startVincentServiceCall;
  if($('#vincentDictateComplaint'))$('#vincentDictateComplaint').onclick=dictateVincentComplaint;
  const originalSelect=selectWorkCustomer;
  selectWorkCustomer=function(customer){originalSelect(customer);vincentCustomerPicked(customer)};
  const channel=$('#workCardAuthDeliveryChannel');
  if(channel)channel.addEventListener('change',()=>{if(vincentServiceGuide)vincentServiceSay(channel.value==='sms'?'Text selected. Tap Create and Send Card Authorization Link to send the secure form by text.':'Email selected. Tap Create and Send Card Authorization Link to send the secure form by email.')});
  const sender=$('#workSendCardAuth');
  if(sender&&sender.onclick){
    const send=sender.onclick;
    sender.onclick=async function(event){
      await send.call(this,event);
      if(!vincentServiceGuide)return;
      const result=$('#workPaymentLinkBox')?.textContent||'';
      if(/submitted successfully|accepted by provider/i.test(result))vincentServiceStage(2,'The authorization form was submitted by '+($('#workCardAuthDeliveryChannel').value==='sms'?'text':'email')+'. While the customer completes it, enter the problem and requested appointment details. Scheduling remains blocked until authorization is complete.');
      else vincentServiceStage(1,'The system has not confirmed that the authorization form was sent. Review the status above.');
    };
  }
  const save=$('#saveWork');
  if(save&&save.onclick){
    const originalSave=save.onclick;
    save.onclick=async function(event){
      if(vincentServiceGuide){
        try{
          const state=await vincentCheckServicePayment();
          if(state!=='card_on_file'&&state!=='cash_check_approved'){
            event.preventDefault();vincentServiceStage(4);
            alert('Service call not scheduled. The customer must complete card authorization, or a manager must approve cash/check.');return;
          }
        }catch{
          event.preventDefault();vincentServiceStage(4,'Authorization could not be verified. Nothing was scheduled. Check payment status and try again.');
          alert('Service call not scheduled because authorization could not be verified.');return;
        }
      }
      await originalSave.call(this,event);
      const status=$('#workSaveStatus')?.textContent||'';
      if(vincentServiceGuide&&/scheduled successfully/i.test(status)){
        vincentServiceCompleted=true;
        vincentServiceSay('Service call scheduled. '+status.replace(/·/g,'. '));
        vincentServiceGuide=false;
      }
    };
  }
  $('#workDialog')?.addEventListener('close',()=>{
    vincentServiceGuide=false;vincentServiceCustomerId='';
    if('speechSynthesis' in window&&!vincentServiceCompleted)window.speechSynthesis.cancel();
    vincentServiceCompleted=false;
    if($('#vincentServiceGuide'))$('#vincentServiceGuide').hidden=true;
  });
})();

function mountVincentCorner(){
  if($('#vincentCornerToggle'))return;
  const root=document.createElement('aside');root.className='vincent-corner';root.hidden=Boolean($('#app')?.hidden);
  root.innerHTML='<section class="vincent-corner-panel" id="vincentCornerPanel" hidden aria-label="Vincent service help"><div class="row between"><b>Vincent · Service guide</b><button type="button" class="secondary" id="vincentCornerClose" aria-label="Close Vincent help">×</button></div><p id="vincentCornerStep">I can guide the next service call step by step.</p><button type="button" class="primary" id="vincentCornerStart">Start a service call</button><p class="muted">You can type while you talk with the customer. Dictation and spoken prompts are optional.</p></section><button type="button" class="vincent-corner-toggle" id="vincentCornerToggle" aria-expanded="false" aria-controls="vincentCornerPanel"><span class="vincent-corner-v" aria-hidden="true">V</span><span>Vincent</span></button>';
  document.body.append(root);
  const panel=$('#vincentCornerPanel'),toggle=$('#vincentCornerToggle');
  toggle.onclick=()=>{const open=panel.hidden;panel.hidden=!open;toggle.setAttribute('aria-expanded',String(open));if(open&&vincentServiceGuide)$('#vincentCornerStep').textContent=$('#vincentServiceGuideStatus')?.textContent||'Continue with the current service step.'};
  $('#vincentCornerClose').onclick=()=>{panel.hidden=true;toggle.setAttribute('aria-expanded','false')};
  $('#vincentCornerStart').onclick=()=>{if($('#workDialog')?.open){alert('Finish or close the current service form before starting another.');return}panel.hidden=true;toggle.setAttribute('aria-expanded','false');startVincentServiceCall()};
}
mountVincentCorner();
const vincentWorkDialog=$('#workDialog');
vincentWorkDialog?.addEventListener('close',()=>{const root=$('#vincentCornerToggle')?.closest('.vincent-corner');if(root)root.hidden=Boolean($('#app')?.hidden)});
const vincentOriginalOpenWorkDialog=openWorkDialog;
openWorkDialog=async function(...args){const root=$('#vincentCornerToggle')?.closest('.vincent-corner');if(root)root.hidden=true;try{return await vincentOriginalOpenWorkDialog(...args)}catch(e){if(root)root.hidden=Boolean($('#app')?.hidden);throw e}};
const vincentOriginalShowApp=showApp;
showApp=function(...args){vincentOriginalShowApp(...args);const root=$('#vincentCornerToggle')?.closest('.vincent-corner');if(root)root.hidden=false};
const vincentOriginalLogout=logout;
logout=function(...args){vincentOriginalLogout(...args);const root=$('#vincentCornerToggle')?.closest('.vincent-corner');if(root)root.hidden=true};
