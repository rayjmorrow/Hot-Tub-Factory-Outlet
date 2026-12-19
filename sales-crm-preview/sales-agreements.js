window.HTFO_AGREEMENT_MODELS=window.HTFO_SPA_CATALOG.models;
const HTFO_AGREEMENT_ACCESSORIES=[{"category":"Cover lifters","name":"Cover Roller","sku":"LFSE050","unit_price":6900},{"category":"Cover lifters","name":"SpaEase 100","sku":"LFSE100","unit_price":15900},{"category":"Cover lifters","name":"SpaEase 150","sku":"LFSE150","unit_price":19900},{"category":"Cover lifters","name":"SpaEase 175","sku":"LFSE175","unit_price":22900},{"category":"Cover lifters","name":"SpaEase 200","sku":"LFSE200","unit_price":34900},{"category":"Cover lifters","name":"ConvertALift","sku":"CLP100HT","unit_price":179500},{"category":"Steps & handrails","name":"Classic 2-Tier Step","sku":"STCS101","unit_price":9900},{"category":"Steps & handrails","name":"Designer Step","sku":"STDS201G","unit_price":16900},{"category":"Steps & handrails","name":"Side-Mount Rail","sku":"RASM102","unit_price":19900},{"category":"Steps & handrails","name":"Deck-Mount Rail","sku":"RADM054","unit_price":25900},{"category":"Steps & handrails","name":"Under-Mount Rail","sku":"RAUM054","unit_price":29900},{"category":"Steps & handrails","name":"Designer Step Drawers","sku":"STDSDRW","unit_price":5900},{"category":"Cover lifters","name":"VacuSeal 400 Cover Lifter","sku":"VSL400","unit_price":59900},{"category":"Cover lifters","name":"VacuSeal 200 → 400 Conversion Kit","sku":"VSLA201","unit_price":24900},{"category":"Cover lifters","name":"Swim Spa ConvertALift","sku":"CLP100SS","unit_price":279500},{"category":"Cover lifters","name":"Hot Tub → Swim Spa ConvertALift Upgrade","sku":"CLP100SS-UG","unit_price":129900},{"category":"Steps & handrails","name":"Deck-Mount Rail · up to 22 in","sku":"RADM036","unit_price":18900},{"category":"Booster seats","sku":"ACSP124","name":"Life Spa Booster Seat","unit_price":2999}];
/* Sales agreement stage one. Uses existing CRM authentication and server-stored drafts. */
(()=>{
const style=document.createElement('style');style.textContent=`
#agreementDialog [hidden]{display:none!important}#agreementDialog{width:min(1160px,97vw);max-height:94vh;border:0;border-radius:18px;padding:0;color:#172331}#agreementDialog::backdrop{background:#001a2d99}.sa-head{display:flex;justify-content:space-between;align-items:center;padding:20px 24px;border-bottom:1px solid #dbe4ea;gap:12px}.sa-body{padding:20px 24px}.sa-layout{display:grid;grid-template-columns:1fr 280px;gap:24px}.sa-section{border:1px solid #dbe4ea;border-radius:12px;padding:16px;margin-bottom:16px}.sa-section h3{margin:0;color:#082642}.sa-grid{display:grid;grid-template-columns:1fr 1fr;gap:0 14px}.sa-grid label{margin-top:12px}.sa-summary{background:#082642;color:white;border-radius:12px;padding:18px;position:sticky;top:0;align-self:start}.sa-summary dl{display:grid;grid-template-columns:1fr auto;gap:12px;font-size:14px}.sa-summary dd{margin:0;text-align:right}.sa-summary .sa-total{font-size:24px;font-weight:800;border-top:1px solid #ffffff40;padding-top:14px;grid-column:1/-1}.sa-option-menu{position:relative;margin-top:8px}.sa-option-menu summary{cursor:pointer;list-style:none;padding:13px;border:1px solid #bdcbd8;border-radius:9px;background:#fff;font-weight:600;min-height:44px}.sa-option-menu summary::-webkit-details-marker{display:none}.sa-option-menu summary:after{content:" ▾";float:right}.sa-option-menu[open] summary{border-radius:9px 9px 0 0}.sa-option-list{max-height:290px;overflow-y:auto;overscroll-behavior:contain;border:1px solid #bdcbd8;border-top:0;border-radius:0 0 9px 9px;padding:6px;background:#fff}.sa-option-list label{display:flex;align-items:center;gap:12px;padding:11px 9px;margin:0;border-bottom:1px solid #edf1f4;cursor:pointer;min-height:44px}.sa-option-list input[type=checkbox]{width:20px;height:20px;flex-shrink:0;margin:0}.sa-option-list label span{flex:1}.sa-note{background:#fff7e5;color:#73520c;padding:12px;border-radius:10px;font-size:13px;line-height:1.5;margin-bottom:16px}.sa-line{display:grid;grid-template-columns:2fr 65px 110px 75px 40px;gap:7px;align-items:end;padding:10px 0;border-bottom:1px solid #edf1f4}.sa-line label{font-size:11px;margin:0}.sa-line input,.sa-line select{padding:9px;min-width:0}.sa-payment{grid-template-columns:130px 1.3fr 110px 1.2fr 40px}.sa-controls{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.sa-log button{text-align:left;width:100%;margin-top:8px;padding:12px}.sa-print{display:none}@media(max-width:800px){.sa-layout{grid-template-columns:1fr}.sa-summary{position:static}.sa-grid{grid-template-columns:1fr}.sa-line,.sa-payment{grid-template-columns:1fr 1fr}.sa-line>label:first-child{grid-column:1/-1}}@media print{body>*{display:none!important}body>.sa-print{display:block!important;font:12px Arial;color:black}.sa-print h1{font-size:23px}.sa-print table{font-size:12px}.sa-print th,.sa-print td{padding:7px;border-bottom:1px solid #ddd}.sa-print .draft-mark{font-size:18px;color:#9a6700}.sa-print p{white-space:pre-wrap}}
`;document.head.append(style);
const dialog=document.createElement('dialog');dialog.id='agreementDialog';dialog.innerHTML=`<div class="sa-head"><div><h2 style="margin:0;color:#082642">Sales agreements</h2><div class="small">Create, sign and finalize sales</div></div><button class="close" id="saClose" aria-label="Close sales agreements">×</button></div><div class="sa-body"><div class="sa-controls"><button class="btn primary" id="saNew">New agreement</button><button class="btn secondary" id="saLog">Saved agreements</button><span id="saMessage" role="status" class="small"></span></div><div id="saLogList" class="sa-log"></div><form id="saForm" style="margin-top:18px"><div class="sa-note"><b>Complete the agreement, collect both signatures, then click Finalize.</b> Finalize saves the agreement, reserves in-stock inventory and links the Operations customer. It does not charge a card.</div><div class="sa-layout"><div>
<section class="sa-section"><h3>1. Customer & sale</h3><div class="sa-grid" id="saCustomer"></div></section>
<section class="sa-section"><h3>2. Spa configuration</h3><div class="small">Model suggestions come from the existing HTFO website. Type a different model or option when needed. Availability is not yet validated.</div><div class="sa-grid" id="saSpa"></div><datalist id="saModels"></datalist></section>
<section class="sa-section"><h3>3. MSRP & selling price</h3><div class="sa-grid"><label>HTFO list price / MSRP ($)<input id="saMsrp" type="number" min="0" step="0.01" required></label><label>Optional negotiated price before promo ($)<input id="saSalePrice" type="number" min="0" step="0.01" placeholder="Leave blank to sell at MSRP"></label><input id="saDiscount" type="hidden" value="0"><label>Promo code (optional)<input id="saPromoCode" maxlength="80" placeholder="Voucher number or staff code" autocomplete="off"></label><label>Duck Bucks offer<select id="saPromoKind"><option value="new_hot_tub">New hot tub</option><option value="new_swim_spa">New swim spa</option><option value="not_eligible">Not eligible / used spa</option></select></label></div><div class="small" id="saPromoNotice"></div><div class="small" id="saPricingNotice">MSRP is the selling price unless a lower sale price is entered. Only an actual discount appears on the customer agreement. Prices must come from approved model pricing.</div></section>
<section class="sa-section"><div id="saIncluded" style="padding:12px;background:#edf6fa;border-radius:10px;margin-bottom:14px"><strong>Included with your spa</strong><div id="saIncludedLines"></div></div><h3>4. Accessories, upgrades & services</h3><div class="small">Choose cover lifters, steps, handrails and booster seats from the online catalog. Check fit and compatibility. Chemicals and maintenance supplies are excluded.</div><div class="sa-grid"><label>Accessory category<select id="saAccessoryCategory"><option value="">All accessories</option><option>Cover lifters</option><option>Steps & handrails</option><option>Booster seats</option></select></label><label>Product<select id="saAccessoryProduct"></select></label><label>Quantity<input id="saAccessoryQty" type="number" min="1" max="100" step="1" value="1"></label></div><div class="sa-controls" style="margin-top:12px"><button type="button" class="btn secondary" id="saAddCatalogItem">+ Add selected accessory</button><button type="button" class="btn secondary" id="saAddItem">+ Other / Custom item</button></div><div id="saAccessoryNotice" class="small" role="status" style="margin-top:8px"></div><div id="saItems"></div><div class="small" style="margin-top:10px">Each line can be edited. $0 records an included item. Review taxable status and the tax rate for this sale. Catalog prices are a snapshot checked October 26, 2026.</div></section>
<section class="sa-section"><h3>5. Payments & financing</h3><div class="small">Record payments confirmed on HTFO’s existing terminal. Enter the authorization code from the terminal receipt. Never enter card numbers, expiration dates, CVV, or processor credentials. </div><div id="saLedger" hidden style="margin:12px 0;padding:14px;border:1px solid #8cb0c5;border-radius:10px">
 <h3>Payments on signed agreement</h3>
 <div id="saAccount" style="padding:12px;background:#eaf5fb;font-weight:700"></div>
 <p><button type="button" class="btn secondary" id="saCurrent">Download contract with current balance</button> <button type="button" class="btn secondary" id="saReload">Refresh payments</button></p>
 <div id="saHistory"></div>
 <details id="saReceive"><summary class="btn primary" style="cursor:pointer;display:inline-block;margin:12px 0">Receive payment</summary>
 <p class="small">Record funds already received. This does not charge a card. Use secure payment requests only when enabled.</p>
 <div class="sa-grid"><label>Amount received ($)<input type="number" min=".01" step=".01" inputmode="decimal" id="saReceived"></label>
 <label>Payment date<input type="date" id="saReceivedDate"></label>
 <label>Method<select id="saReceivedMethod"><option value="">Choose method</option><option>Cash</option><option>Check</option><option>Card — paid externally</option><option>Bank funding received</option><option>Other</option></select></label>
 <label><span id="saRefLabel">Payment reference</span><input maxlength="60" id="saReceivedRef" autocomplete="off"></label>
 <label id="saReceivedPhotoLabel" hidden>Front of check<input id="saReceivedPhoto" type="file" accept="image/*"></label></div>
 <p class="small">Never enter card or bank account numbers. Recording a payment changes the balance and may require a pending change order to be reissued.</p>
 <button type="button" class="btn primary" id="saPostPayment">Record received payment</button>
 </details>
 <p id="saLedgerStatus" role="status" style="font-weight:600"></p></div><div id="saPayments"></div><button type="button" class="btn secondary" id="saAddPayment">+ Record payment</button><div id="saRequestPanel" hidden style="margin:14px 0;padding:12px;border:1px solid #cbd7df;border-radius:9px"><b>Request payment — Authorize.Net</b><p class="small">The customer enters card details on Authorize.Net. Send one link at a time. A new request replaces the previous link.</p><div style="display:flex;flex-wrap:wrap;gap:10px;align-items:end"><label>Payment amount ($)<input type="number" min="1" step="0.01" id="saRemotePayAmount" placeholder="Enter amount" style="max-width:165px"></label><label>Send by<select id="saPayChannel"><option value="email">Email</option><option value="sms">Text</option></select></label><button type="button" class="btn secondary" id="saSendPayLink">Send secure payment link</button></div><p class="small" id="saPayLinkStatus">Payment is recorded only after Authorize.net confirms it.</p></div><div class="sa-grid"><label>Financing bank<input id="saBank" placeholder="Enter bank name"></label><label>Total financed amount ($)<input id="saFinanced" type="number" min="0" step="0.01" value="0"></label></div><label><input id="saFinanceComplete" type="checkbox" style="width:auto"> Financing agreements completed</label><div class="small">Financing is not cash received. Record the bank's actual payout separately as “Bank funding received.”</div></section>
<section class="sa-section"><h3>6. Notes</h3><label>Special instructions / discount explanation<textarea id="saNotes"></textarea></label><div class="small">Delivery and removal are performed by HTFO employees. Customer-approved changes are recorded with the agreement.</div></section>
<section class="sa-section" id="saSigningSection"><h3>7. Customer & salesperson signatures</h3><fieldset style="min-width:0;overflow-wrap:anywhere;border:1px solid #cbd5e1;border-radius:10px;padding:12px;margin:12px 0"><legend style="font-weight:700">How will the customer sign?</legend><label style="display:block;margin:8px 0"><input type="radio" name="saSigningMethod" value="inperson" checked style="width:auto;margin-right:8px">Sign in person on this device</label><label style="display:block;margin:8px 0"><input type="radio" name="saSigningMethod" value="email" style="width:auto;margin-right:8px">Email <span id="saToemail"></span></label><label style="display:block;margin:8px 0"><input type="radio" name="saSigningMethod" value="sms" style="width:auto;margin-right:8px">Text message <span id="saTosms"></span></label></fieldset><p class="small">Sign with a finger, Apple Pencil, mouse, or trackpad. Review the complete agreement and terms before signing. Signed copies are stored and emailed after the contract is finalized.</p><p style="font-size:17px;font-weight:800;color:#b82020;text-align:center">ALL SALES FINAL — NO REFUNDS — NO RETURNS — NO EXCHANGES</p><div id="saFullTerms" style="white-space:pre-wrap;max-height:260px;overflow-y:auto;border:1px solid #c7d2dd;border-radius:8px;padding:12px;margin:10px 0;background:#f7fafc">Loading final agreement terms…</div><div class="sa-grid"><div><label>Customer's printed name<input id="saCustomerSigner" autocomplete="name"></label><canvas id="saCustomerPad" aria-label="Customer signature" style="width:100%;height:135px;border:2px solid #aab8c5;border-radius:8px;touch-action:none;background:white"></canvas><div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0"><label style="flex:1 1 150px">Signature method<select id="saCustomerMethod"><option value="draw">Draw signature</option><option value="adopt">Adopt typed signature</option></select></label><label style="flex:1 1 150px" id="saCustomerStyleWrap" hidden>Signature style<select id="saCustomerStyle"><option value="script">Classic script</option><option value="italic">Elegant italic</option><option value="hand">Handwritten style</option></select></label></div><button type="button" class="btn secondary" id="saAdoptCustomer" hidden>Adopt signature</button> <button type="button" class="btn secondary" id="saClearCustomer">Clear customer signature</button></div><div><label>Salesperson's printed name<input id="saStaffSigner"></label><canvas id="saStaffPad" aria-label="Salesperson signature" style="width:100%;height:135px;border:2px solid #aab8c5;border-radius:8px;touch-action:none;background:white"></canvas><div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0"><label style="flex:1 1 150px">Signature method<select id="saStaffMethod"><option value="draw">Draw signature</option><option value="adopt">Adopt typed signature</option></select></label><label style="flex:1 1 150px" id="saStaffStyleWrap" hidden>Signature style<select id="saStaffStyle"><option value="script">Classic script</option><option value="italic">Elegant italic</option><option value="hand">Handwritten style</option></select></label></div><button type="button" class="btn secondary" id="saAdoptStaff" hidden>Adopt signature</button> <button type="button" class="btn secondary" id="saClearStaff">Clear salesperson signature</button></div></div><label style="display:flex;gap:10px;margin-top:15px;align-items:flex-start"><input id="saTermsAck" type="checkbox" style="width:20px;height:20px;flex-shrink:0"> Both parties have reviewed and agree to the complete final sales terms shown above, the pricing, and the spa configuration, and consent to electronic signatures.</label><div class="small" id="saSignStatus">Save your agreement, then sign here or send it to the customer for signature.</div><div id="saRemoteSigning" hidden style="padding:12px;background:#f3f7fa;border-radius:8px"><p id="saRemoteDestination" style="overflow-wrap:anywhere;font-weight:bold"></p><button type="button" id="saSendRemote" class="btn primary">Send</button> <button type="button" class="btn secondary" id="saRemoteCheck">Check signing status</button><p id="saRemoteResult" role="status"></p></div> <button id="saExecute" type="button" class="btn primary" style="margin-top:12px">Finalize Sale</button><button type="button" class="btn secondary" id="saCheckDelivery">Check signing and email status</button><button type="button" class="btn secondary" id="saRetryDelivery" hidden>Retry missing email copies</button><button type="button" class="btn secondary" id="saCheckEmailSetup">Check email configuration</button><button type="button" class="btn secondary" id="saVerifyGmail">Verify Gmail send access</button><p class="small" id="saDeliveryStatus"></p></section>
<section class="sa-section" id="saChangeSection" hidden><h3>7. Customer-authorized change order</h3><p class="small">Anyone on the sales team may propose a change. The current agreement and original salesperson stay in place until the customer signs. Payments, contact details and financing are not changed by this request.</p><label>What did the customer request?<textarea id="saChangeReason" maxlength="2000" placeholder="Example: Add factory Bluetooth and change shell color to Sterling."></textarea></label><label>Send approval request by<select id="saChangeChannel"><option value="email">Email</option><option value="sms">Text message</option></select></label><p class="small" id="saChangeRecipient"></p><div class="sa-controls"><button type="button" class="btn secondary" id="saRefreshChanges">Refresh agreement & change history</button><button type="button" class="btn secondary" id="saSavePayments">Save payment records only</button></div><div id="saChangeHistory" style="margin-top:12px"></div></section></div><aside class="sa-summary"><div style="font-size:11px;letter-spacing:.12em">AGREEMENT SUMMARY</div><h3 id="saNumber">Unsaved draft</h3><label style="color:white">Sales tax rate (%)<input id="saTaxRate" type="number" min="0" max="15" step="0.01" value="7" required></label><div style="font-size:12px;margin-top:6px">Enter and verify the applicable rate.</div><dl id="saTotals"></dl><div id="saEligibility" style="font-size:13px;line-height:1.5"></div><button class="btn primary" id="saSave" style="width:100%;margin-top:18px">Save draft</button><button type="button" class="btn secondary" id="saPrint" style="width:100%;margin-top:8px">Print draft / Save PDF</button><div style="font-size:12px;margin-top:12px" id="saSaved"></div></aside></div></form></div>`;document.body.append(dialog);
const button=document.createElement('button');button.className='btn secondary';button.textContent='Sales agreements';button.id='salesAgreementsBtn';button.onclick=()=>open();document.querySelector('.crm-tabs').append(button);
window.HTFOOpenAgreementFromShortcut=()=>{if(new URLSearchParams(location.search).get('new-agreement')==='1' && user){fill(null);open()}};
const quick=document.getElementById('newAgreementQuick');if(quick)quick.onclick=()=>{if(!busy&&discard()){fill(null);open()}};
const fromLead=document.createElement('button');fromLead.className='btn secondary';fromLead.textContent='Start sales agreement';fromLead.onclick=()=>open(currentDetail?.lead);document.querySelector('#drawerWrap .drawer-body').prepend(fromLead);
// Signature pads support pen, mouse and touch. Draft signatures are held only in memory.
const signaturePads={};
function setupSignaturePad(id,clearId){
 const el=dialog.querySelector('#'+id),ctx=el.getContext('2d');let down=false,ink=false,previous=null;
 const prepare=()=>{if(ink)return;const r=el.getBoundingClientRect(),d=window.devicePixelRatio||1;el.width=Math.max(1,Math.round(r.width*d));el.height=Math.max(1,Math.round(r.height*d));ctx.setTransform(d,0,0,d,0,0);ctx.strokeStyle='#162b42';ctx.fillStyle='#162b42';ctx.lineWidth=2.4;ctx.lineCap='round';ctx.lineJoin='round'};
 const point=e=>{const r=el.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top}};
 el.addEventListener('pointerdown',e=>{e.preventDefault();prepare();el.setPointerCapture(e.pointerId);previous=point(e);ctx.beginPath();ctx.arc(previous.x,previous.y,1.2,0,Math.PI*2);ctx.fill();down=true;ink=true});
 el.addEventListener('pointermove',e=>{if(!down)return;e.preventDefault();const p=point(e);ctx.beginPath();ctx.moveTo(previous.x,previous.y);ctx.lineTo(p.x,p.y);ctx.stroke();previous=p});
 ['pointerup','pointercancel','lostpointercapture'].forEach(name=>el.addEventListener(name,()=>{down=false}));
 const clear=()=>{ctx.clearRect(0,0,el.width,el.height);ink=false;previous=null;};
 const adopt=(name,style)=>{const label=String(name||'').trim();if(label.length<3||label.length>100)throw Error('Enter the signer’s full printed name first');
  clear();prepare();const r=el.getBoundingClientRect();ctx.save();ctx.fillStyle='#162b42';ctx.textBaseline='middle';ctx.textAlign='center';
  const fonts={script:'italic 44px cursive',italic:'italic 42px Georgia, serif',hand:'italic 40px "Brush Script MT", cursive'};
  const family=fonts[style]||fonts.script;ctx.font=family;
  let size=style==='hand'?40:style==='italic'?42:44;
  while(ctx.measureText(label).width>r.width-20&&size>17){size-=2;ctx.font=(style==='italic'?'italic ':'italic ')+size+'px '+(style==='italic'?'Georgia, serif':'cursive')}
  ctx.fillText(label,r.width/2,r.height/2);ctx.restore();ink=true;};
 dialog.querySelector('#'+clearId).onclick=clear;
 signaturePads[id]={hasInk:()=>ink,image:()=>ink?el.toDataURL('image/png'):null,clear,prepare,adopt};
}
setupSignaturePad('saCustomerPad','saClearCustomer');
setupSignaturePad('saStaffPad','saClearStaff');
for(const [id,printed] of [['Customer','saCustomerSigner'],['Staff','saStaffSigner']]){
 const field=dialog.querySelector('#'+printed),mode=dialog.querySelector('#sa'+id+'Method'),style=dialog.querySelector('#sa'+id+'Style'),
 adoptButton=dialog.querySelector('#saAdopt'+id),styleWrap=dialog.querySelector('#sa'+id+'StyleWrap'),
 pad=signaturePads['sa'+id+'Pad'];
 function updateMode(){const typing=mode.value==='adopt';adoptButton.hidden=!typing;styleWrap.hidden=!typing;pad.clear();dialog.querySelector('#sa'+id+'Pad').style.pointerEvents=typing?'none':'auto'}
 mode.addEventListener('change',updateMode);
 style.addEventListener('change',()=>pad.clear());
 field.addEventListener('input',()=>{if(mode.value==='adopt')pad.clear()});
 adoptButton.addEventListener('click',()=>{try{pad.adopt(field.value,style.value);dialog.querySelector('#saSignStatus').textContent=signingChannel()==='inperson'?'Typed signature adopted. Review the agreement and check the consent box before finalizing.':'Signature adopted. Check the destination and click Send.'}catch(e){dialog.querySelector('#saSignStatus').textContent=e.message}});
}

const Q=s=>dialog.querySelector(s),html=esc,money=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100),today=()=>new Date().toLocaleDateString('en-CA'),cents=v=>Math.round(Number(v||0)*100);
let record=null,dirty=false,busy=false;
const customerFields=[['first_name','Buyer 1 — first name'],['last_name','Buyer 1 — last name'],['phone','Buyer 1 — phone'],['email','Email'],['secondary_first_name','Buyer 2 — first name (optional)'],['secondary_last_name','Buyer 2 — last name (optional)'],['secondary_phone','Buyer 2 — phone (optional)'],['street','Street address'],['city','City'],['state','State'],['zip','ZIP code']];
Q('#saCustomer').innerHTML=customerFields.map(([k,n])=>`<label>${n}<input data-customer="${k}" ${k==='email'?'type="email"':''}></label>`).join('')+`<label>Contract date<input id="saDate" type="date" required></label><label>Salesperson (logged-in account)<input id="saSalesperson" readonly></label><label>Sales department<select id="saDepartment" required><option value="">Choose sales department</option><option value="monroeville_sales">Monroeville Sales</option><option value="wexford_sales">Wexford Sales</option><option value="online_sales">Online Sales</option></select></label><label>Store / event<input id="saLocation" placeholder="Wexford, Monroeville, event name…"></label>`;
const brands=['Cal Spas','American Whirlpool','Vita Spa','AquaSolus','Eco Spas','Innova Spas'];
Q('#saSpa').innerHTML=`<label>Brand<select id="saBrand"><option value="">Choose brand</option>${brands.map(x=>`<option>${x}</option>`).join('')}<option>Other</option></select></label><label><span id="saModelLabel">Model</span><select id="saModel"><option value="">Choose model</option></select><button type="button" class="btn secondary" id="saManualModel" style="margin-top:6px">Enter model manually</button></label><p class="small" id="saModelHelp" style="grid-column:1/-1"></p><div style="grid-column:1/-1;border:1px solid #bdccd7;padding:12px;border-radius:9px"><label>Inventory Status<select id="saInventoryMode"><option value="special_order">Special Order</option><option value="in_stock">In Stock</option></select></label><div id="saStockPanel" hidden><label>Available physical unit<select id="saStockSelect"><option value="">Choose an available unit</option></select></label><button type="button" class="btn secondary" id="saReloadStock">Refresh available units</button><button type="button" class="btn secondary" id="saReserveStock">Reserve selected unit to saved agreement</button><p id="saStockStatus" class="small">No unit reserved. Stock reservations remain disabled until inventory acceptance testing passes.</p></div><div id="saReceiveManager" hidden style="display:none"><button type="button" id="saReceiveSpa" hidden aria-hidden="true" tabindex="-1"></button></div></div><label>Serial number (if known)<input id="saSerial"></label><label>Acrylic / shell color<select id="saShell"></select><input id="saShellCustom" placeholder="Specify another color" hidden></label><label>Cabinet color<select id="saCabinet"></select><input id="saCabinetCustom" placeholder="Specify another color" hidden></label><label class="full">Factory options (choose any)<details id="saFactoryMenu" class="sa-option-menu"><summary id="saFactorySummary">Choose factory add-ons</summary><div id="saFactoryChoices" class="sa-option-list" role="group" aria-label="Available factory add-ons"></div></details><span class="small" id="saFactoryHint">Choose a model first. Checkboxes work on phones, tablets and computers.</span></label><label class="full">Other factory option<input id="saFactoryCustom" placeholder="Optional additional or custom factory option"></label><input type="hidden" id="saManufacturerAddOns">`;

// Product configuration starter lists, not guaranteed for every model/year.
// Explicit custom entry keeps the salesperson from being blocked on uncommon configurations.
// 2026 factory option compatibility. Retail option amounts only; dealer base costs remain on the server.
// Model-specific options are conservative: N/A / standard/included entries are intentionally omitted.
const FACTORY_OPTIONS_2026=window.HTFO_SPA_CATALOG.factoryOptions;
let configurationRevision=0;
const SPA_CONFIGURATION=window.HTFO_SPA_CATALOG.configuration;
// 2026 Cal Spas cabinet families from the factory guide; no blanket Cal-wide colors.
const calCabinetsForModel=window.HTFO_SPA_CATALOG.calCabinetsForModel;
// Innova's 2025 dealer sheet specifies door-panel colors by shell finish.
const innovaDoorPanels=window.HTFO_SPA_CATALOG.innovaDoorPanels;
function refreshInnovaDoors(){
 if(Q('#saBrand').value!=='Innova Spas')return;
 const field=Q('#saCabinet'),shell=Q('#saShell').value;
 const colors=innovaDoorPanels(Q('#saModel').value,shell);
 const current=field.value;
 field.innerHTML='<option value="">Select panel finish…</option>'+colors.map(v=>'<option value="'+html(v)+'">'+html(v)+'</option>').join('');
 field.value=colors.includes(current)?current:(colors[0]||'');
 Q('#saCabinetCustom').hidden=true;
}
function populateConfiguration(saved={}){
 const revision=++configurationRevision,brand=Q('#saBrand').value,model=Q('#saModel').value.trim();
 const baseSpec=SPA_CONFIGURATION[brand]||{shell:[],cabinet:[]};
 const spec=brand==='Cal Spas'?{...baseSpec,shell:/^(PZ-|PPZ-)/i.test(model)?['High Gloss White']:/^EC-/i.test(model)?['Sterling Silver','Glacier Mountain','Storm Clouds','Smoky Mountain','Tuscan Sun','Midnight Canyon']:baseSpec.shell,cabinet:calCabinetsForModel(model)}:brand==='Innova Spas'?{shell:/^Stream/i.test(model)?['Frost','Sand','Moka','Graphite']:/^Fantom/i.test(model)?['Dark Charcoal','Moka']:/^Storm/i.test(model)?['Frost','Sand','Midnight Grey','Moka']:/^Monsoon/i.test(model)?['Frost','Sand','Graphite','Moka']:[],cabinet:[]} :baseSpec;
 for(const [id,values,key] of [['saShell',spec.shell,'shell'],['saCabinet',spec.cabinet,'cabinet']]){
  const field=Q('#'+id),custom=Q('#'+id+'Custom'),value=saved[key]||'';
  field.innerHTML='<option value="">Select color…</option>'+values.map(v=>'<option value="'+html(v)+'">'+html(v)+'</option>').join('')+'<option value="__custom">Other / specify</option>';
  field.value=values.includes(value)?value:value?'__custom':'';
  custom.hidden=field.value!=='__custom';custom.value=field.value==='__custom'?value:'';
 }
 if(brand==='Innova Spas')refreshInnovaDoors();
 const choices=Q('#saFactoryChoices');
 choices.innerHTML='';
 Q('#saFactoryCustom').value=(saved.manufacturer_add_ons||'');
 Q('#saFactoryCustom').closest('label').hidden=true;
 const hint=Q('#saFactoryHint');
 Q('#saFactoryMenu').open=false;Q('#saFactorySummary').textContent='Choose factory add-ons';
 if(hint)hint.textContent='Select a factory model first to see verified compatible options.';
 FACTORY_OPTIONS_2026.then(catalog=>{
   if(configurationRevision!==revision||Q('#saBrand').value!==brand||Q('#saModel').value.trim()!==model)return;
   const options=catalog.models[brand+'|'+model]||[];
   const ecoExtras=brand==='Eco Spas'&&/^E[1-6](?: DLUX)?$/i.test(model)?[
    ['Wi-Fi control',400],['30-foot 110V GFCI cord',168],
    ...(/^E[34]$/i.test(model)?[['4 HP pump upgrade',1010]]:[])
   ]:[];
   const savedOptions=(saved.manufacturer_add_ons||'').split(',').map(x=>x.trim()).filter(Boolean);
   choices.innerHTML=[...options.map(i=>catalog.opt[i]),...ecoExtras].map(([label,retail])=>{const cleanLabel=String(label).replaceAll(',', ';');const checked=savedOptions.includes(cleanLabel)?' checked':'';return '<label><input type="checkbox" value="'+html(cleanLabel)+'" data-retail="'+Number(retail)+'"'+checked+'><span>'+html(cleanLabel)+' — $'+Number(retail).toLocaleString()+'</span></label>';}).join('');
   updateFactorySummary();
   const unverified=savedOptions.filter(x=>!Array.from(choices.querySelectorAll('input[type="checkbox"]')).some(o=>o.value===x));
   Q('#saFactoryCustom').value=unverified.join(', ');
   if(hint)hint.textContent=(options.length+ecoExtras.length)?'Only the factory-priced options for this exact 2026 model are shown. Verify final factory order.':'No verified factory add-ons found for this model; check with management before quoting upgrades.';
   syncConfig();
   if(brand==='Cal Spas'){window.HTFO_2026_CAL_MODEL_CODES=Object.keys(catalog.models).filter(k=>k.startsWith('Cal Spas|')).map(k=>k.slice('Cal Spas|'.length));modelOptions();}
 }).catch(()=>{if(hint)hint.textContent='Factory options could not load. Do not promise any unverified upgrades.'});
}
function updateFactorySummary(){const count=Q('#saFactoryChoices').querySelectorAll('input[type="checkbox"]:checked').length;Q('#saFactorySummary').textContent=count?count+' factory add-on'+(count===1?'':'s')+' selected':'Choose factory add-ons';}
function syncConfig(){
 for(const id of ['saShell','saCabinet'])Q('#'+id+'Custom').hidden=Q('#'+id).value!=='__custom';
 Q('#saManufacturerAddOns').value=[...Array.from(Q('#saFactoryChoices').querySelectorAll('input[type="checkbox"]:checked'),x=>x.value),...Q('#saFactoryCustom').value.split(',').map(s=>s.trim()).filter(Boolean)].join(', ');
}
for(const id of ['saShell','saCabinet'])Q('#'+id).addEventListener('change',()=>{if(id==='saShell')refreshInnovaDoors();syncConfig();changed()});
for(const id of ['saFactoryChoices','saFactoryCustom','saShellCustom','saCabinetCustom'])Q('#'+id).addEventListener('input',()=>{syncConfig();changed()});
// Factory options are actual quoted line items: retail = 2x 2026 factory cost, no surcharge.
// Do not modify historical agreements just because their model options load; only reconcile after a salesperson changes selections.
function reconcileFactoryOptionLines(){
 const selected=Array.from(Q('#saFactoryChoices').querySelectorAll('input[type="checkbox"]:checked'));
 const requested=new Map(selected.map(o=>[o.value,Number(o.dataset.retail)]));
 for(const row of Array.from(Q('#saItems').children)){
  const field=row.querySelector('[data-item="description"]');
  if(!field||!field.value.startsWith('Factory option: '))continue;
  const name=field.value.slice('Factory option: '.length);
  if(!requested.has(name))row.remove();
  else{
    const amount=requested.get(name);
    row.querySelector('[data-item="price"]').value=amount.toFixed(2);
    requested.delete(name);
  }
 }
 for(const [name,amount] of requested){
  if(Q('#saItems').children.length>=40){Q('#saPricingNotice').textContent='Too many agreement line items to add every factory option.';break;}
  itemRow({description:'Factory option: '+name,quantity:1,unit_price:Math.round(amount*100),taxable:true});
 }
 syncConfig();
 changed();
}
Q('#saFactoryChoices').addEventListener('change',e=>{if(e.target.matches('input[type="checkbox"]')){reconcileFactoryOptionLines();updateFactorySummary();}});

function itemRow(x={description:'',quantity:1,unit_price:0,taxable:true}){const el=document.createElement('div');el.className='sa-line';el.innerHTML=`<label>Description<input data-item="description" value="${html(x.description)}" list="saItemNames"></label><label>Qty<input data-item="quantity" type="number" min="1" max="100" step="1" value="${x.quantity}"></label><label>Unit price ($)<input data-item="price" type="number" min="0" step="0.01" value="${x.unit_price/100}"></label><label>Taxable<input data-item="taxable" type="checkbox" style="width:auto" ${x.taxable?'checked':''}></label><button type="button" class="btn danger" aria-label="Remove accessory">×</button>`;el.querySelector('button').onclick=()=>{el.remove();changed()};Q('#saItems').append(el);return el}
function accessoryOptions(){const category=Q('#saAccessoryCategory').value;Q('#saAccessoryProduct').innerHTML='<option value="">Choose an accessory…</option>'+HTFO_AGREEMENT_ACCESSORIES.filter(x=>!category||x.category===category).map(x=>`<option value="${html(x.sku)}">${html(x.name)} · ${html(x.sku)} · ${money(x.unit_price)}</option>`).join('');Q('#saAccessoryNotice').textContent=''}
Q('#saAccessoryCategory').onchange=accessoryOptions;
Q('#saAddCatalogItem').onclick=()=>{const item=HTFO_AGREEMENT_ACCESSORIES.find(x=>x.sku===Q('#saAccessoryProduct').value),quantity=Number(Q('#saAccessoryQty').value);if(!item){Q('#saAccessoryNotice').textContent='Choose an accessory first.';return}if(!Number.isInteger(quantity)||quantity<1||quantity>100){Q('#saAccessoryNotice').textContent='Enter a quantity from 1 to 100.';return}if(Q('#saItems').children.length>=40){Q('#saAccessoryNotice').textContent='An agreement can have up to 40 accessory lines.';return}itemRow({description:item.name+' · '+item.sku,quantity,unit_price:item.unit_price,taxable:true});changed();Q('#saAccessoryNotice').textContent=quantity+' × '+item.name+' added at '+money(item.unit_price)+' each.'};
accessoryOptions();
const choices=document.createElement('datalist');choices.id='saItemNames';choices.innerHTML=['Lighting package','Sanitizer','Stereo / Bluetooth','Delivery','Steps','Cover','Removal','Cover lifter','Other'].map(x=>`<option value="${x}">`).join('');dialog.append(choices);
// Check photographs live in a private attachment endpoint, never in agreement JSON.
async function checkPhotoData(file){
 if(!file.type.startsWith('image/'))throw new Error('Select a photo of the front of the check');
 const bitmap=await createImageBitmap(file),canvas=document.createElement('canvas');
 const factor=Math.min(1,1250/Math.max(bitmap.width,bitmap.height));
 canvas.width=Math.round(bitmap.width*factor);canvas.height=Math.round(bitmap.height*factor);
 const g=canvas.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,canvas.width,canvas.height);g.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close?.();
 let data=canvas.toDataURL('image/jpeg',0.72);
 if(data.length>1100000)data=canvas.toDataURL('image/jpeg',0.48);
 if(data.length>1100000)throw new Error('Image is too large. Retake the picture closer to the check.');
 return data;
}
function paymentRow(x={date:today(),method:'Cash',amount:0,reference:''},index=-1){
 const el=document.createElement('div');el.className='sa-line sa-payment';el.style.cssText='display:flex;flex-wrap:wrap;align-items:end';
 el.innerHTML=`<label style="flex:1 1 125px">Date<input data-pay="date" type="date" value="${html(x.date)}" required></label><label style="flex:1 1 130px">Method<select data-pay="method">${['Cash','Check','Card — paid externally','Bank funding received','Other'].map(m=>`<option ${m===x.method?'selected':''}>${m}</option>`).join('')}</select></label><label style="flex:1 1 115px">Amount ($)<input data-pay="amount" type="number" min="0.01" step="0.01" value="${x.amount/100}" required></label><label style="flex:1 1 155px"><span data-pay-label>Reference / receipt #</span><input data-pay="reference" value="${html(x.reference)}" placeholder="Receipt / check #"></label><button type="button" class="btn danger" aria-label="Remove payment record">×</button><div data-check style="display:none;width:100%;border:1px solid #dbe4ea;border-radius:10px;padding:12px;margin-top:8px"><b>Check photo — internal record only</b><p class="small">Photograph the front of the check using the camera or upload a picture. This is not proof the check has cleared and will not be included in customer copies.</p><label>Take photo / Upload check<input data-check-file type="file" accept="image/*" capture="environment"></label><img data-check-preview alt="Check attachment preview" hidden style="max-width:100%;max-height:240px;object-fit:contain;border:1px solid #dbe4ea;border-radius:8px;margin-top:8px"><div class="sa-controls"><button type="button" class="btn secondary" data-check-remove>Remove / replace image</button><span class="small" data-check-status>Check image required before saving.</span></div></div>`;
 const method=el.querySelector('[data-pay="method"]'),panel=el.querySelector('[data-check]'),photo=el.querySelector('[data-check-file]'),preview=el.querySelector('[data-check-preview]'),status=el.querySelector('[data-check-status]');
 function mode(){const check=method.value==='Check';panel.style.display=check?'block':'none';el.querySelector('[data-pay-label]').textContent=check?'Check number / reference':method.value==='Card — paid externally'?'Terminal authorization code':'Reference / receipt #';el.querySelector('[data-pay="reference"]').placeholder=method.value==='Card — paid externally'?'Required: terminal approval code':'Receipt / check #';if(check&&!el.checkPhoto&&!el.checkPhotoSaved)status.textContent='Check image required before saving.'}
 method.addEventListener('change',()=>{mode();changed()});
 photo.onchange=async()=>{if(!photo.files?.[0])return;try{status.textContent='Preparing photo…';el.checkPhoto=await checkPhotoData(photo.files[0]);el.checkPhotoSaved=false;preview.src=el.checkPhoto;preview.hidden=false;status.textContent='Photo ready; save agreement to store securely.';changed()}catch(err){status.textContent=err.message;el.checkPhoto=null;photo.value=''}};
 el.querySelector('[data-check-remove]').onclick=()=>{el.checkPhoto=null;el.checkPhotoSaved=false;el.checkPhotoRemoved=true;preview.removeAttribute('src');preview.hidden=true;photo.value='';status.textContent='Image removed from this draft; retake before saving.';changed()};
 el.querySelector('button[aria-label="Remove payment record"]').onclick=()=>{el.remove();changed()};
 Q('#saPayments').append(el);mode();
 if(record?.id&&index>=0&&x.method==='Check'){
  const id=record.id;fetch(API+'/crm/v1/sales-drafts/'+id+'/check-images/'+index,{headers:{Authorization:'Bearer '+token},cache:'no-store'}).then(async r=>{if(!r.ok)throw Error('Not attached or not accessible');const blob=await r.blob();if(record?.id!==id||!el.isConnected)return;el.checkPhotoSaved=true;el.checkPhotoFingerprint=[x.date,x.method,x.amount,x.reference].join('|');const reader=new FileReader();reader.onload=()=>{if(el.isConnected){preview.src=reader.result;preview.hidden=false}};reader.readAsDataURL(blob);status.textContent='Private check image saved.'}).catch(()=>{if(el.isConnected)status.textContent='No saved image found. Take a photo to attach one.'});
 }
 return el;
}
function checkPaymentPhotosRequired(){
 for(const [i,el] of Array.from(Q('#saPayments').children).entries()){
  if(el.querySelector('[data-pay="method"]').value==='Card — paid externally'&&!el.querySelector('[data-pay="reference"]').value.trim()){Q('#saMessage').textContent='Enter the terminal authorization code for card payment '+(i+1);return false}
  if(el.querySelector('[data-pay="method"]').value!=='Check')continue;
  const date=el.querySelector('[data-pay="date"]').value,amount=cents(el.querySelector('[data-pay="amount"]').value),ref=el.querySelector('[data-pay="reference"]').value.trim();
  if(!ref){Q('#saMessage').textContent='Enter the check number / reference for check payment '+(i+1);return false}
  const matches=el.checkPhotoSaved&&el.checkPhotoFingerprint===[date,'Check',amount,ref].join('|');
  if(!el.checkPhoto&&!matches){Q('#saMessage').textContent='Take a photo of the check for payment '+(i+1)+' before saving.';return false}
 }
 return true;
}
async function uploadCheckPhotos(saved){
 const rows=Array.from(Q('#saPayments').children);
 for(let index=0;index<rows.length;index++){
  const el=rows[index],method=el.querySelector('[data-pay="method"]').value;
  if(method!=='Check'||!el.checkPhoto)continue;
  await api('/crm/v1/sales-drafts/'+saved.id+'/check-images/'+index,{method:'POST',body:JSON.stringify({image:el.checkPhoto})});
 }
}
// Approved pricing is keyed by exact factory model number. No invented wholesale values.
let quoteRequest=0;
function applyModelPrice(){
 const brand=Q('#saBrand').value,model=Q('#saModel').value.trim();
 const approved=window.HTFO_APPROVED_MSRP_2026?.[brand];
 const entry=approved&&Object.entries(approved).find(([k])=>k.toLowerCase()===model.toLowerCase());
 if(!entry){
  Q('#saPricingNotice').textContent='No owner-approved 2026 MSRP for this model. Ask management before quoting.';
  return;
 }
 Q('#saMsrp').value=Number(entry[1]).toFixed(2);
 Q('#saSalePrice').value='';
 synchronizeDiscount();changed();
 Q('#saPricingNotice').textContent='Owner-approved 2026 MSRP loaded. Optional discounted price may be entered below.';
}
function synchronizeDiscount(){
 const msrp=cents(Q('#saMsrp').value);
 const raw=Q('#saSalePrice').value.trim();
 const sale=raw===''?msrp:cents(raw);
 Q('#saDiscount').value=String(Math.max(0,msrp-sale)/100);
 Q('#saSalePrice').setCustomValidity(raw!==''&&sale>msrp?'Sale price cannot exceed MSRP':'');
}
Q('#saSalePrice').addEventListener('input',()=>{synchronizeDiscount();changed()});
Q('#saMsrp').addEventListener('input',synchronizeDiscount);
Q('#saPromoCode').addEventListener('input',()=>{const code=Q('#saPromoCode').value.trim();if(/^DB-S-/i.test(code))Q('#saPromoKind').value='new_swim_spa';else if(/^DB-H-/i.test(code))Q('#saPromoKind').value='new_hot_tub'});
function duckBucksDiscount(msrp,manual,code,kind,brand){return code&&brand&&!/innova/i.test(brand)&&kind!=='not_eligible'?Math.min(Math.max(0,msrp-manual),kind==='new_swim_spa'||msrp>=1000000?100000:50000):0}
const standardSpaItems=['Deluxe Locking Cover','Standard Delivery','Frog @Ease Start Up Package'].map(name=>({description:name+' (included)',quantity:1,unit_price:0,taxable:false}));
function standardItem(x){
 return x.quantity===1&&x.unit_price===0&&x.taxable===false&&standardSpaItems.some(y=>y.description===x.description);
}
function withSpaItems(items){
 const extras=items.filter(x=>{
  if(x.quantity!==1||x.unit_price!==0)return true;
  const label=x.description.trim().toLowerCase().replace(/\s*\(included\)$/,'').replace(/[- ]+/g,' ');
  return !['cover','spa cover','deluxe locking cover','local delivery','standard delivery','frog @ease start up package','start up chemical kit','startup chemical kit'].includes(label);
 });
 return [...standardSpaItems,...extras];
}
function spaLines(items){
 if(!record?.executed)return withSpaItems(items);
 return [...(record.document.items||[]).filter(standardItem),...items];
}
function data(){synchronizeDiscount();const promo_code=Q('#saPromoCode').value.trim(),promo_kind=Q('#saPromoKind').value,manual_discount=cents(Q('#saDiscount').value),promo_discount=duckBucksDiscount(cents(Q('#saMsrp').value),manual_discount,promo_code,promo_kind,Q('#saBrand').value);const customer={};dialog.querySelectorAll('[data-customer]').forEach(e=>customer[e.dataset.customer]=e.value.trim());return{customer,submission_id:record?.document?.submission_id||'',contract_date:Q('#saDate').value,salesperson:Q('#saSalesperson').value,location:Q('#saLocation').value,sales_department:Q('#saDepartment').value,spa:{brand:Q('#saBrand').value,model:Q('#saModel').value,year:record?.document?.spa?.year||'',serial:Q('#saSerial').value,shell:Q('#saShell').value==='__custom'?Q('#saShellCustom').value.trim():Q('#saShell').value,cabinet:Q('#saCabinet').value==='__custom'?Q('#saCabinetCustom').value.trim():Q('#saCabinet').value,manufacturer_add_ons:Q('#saManufacturerAddOns').value,inventory_mode:Q('#saInventoryMode').value,inventory_unit_id:Number(Q('#saStockSelect').value||Q('#saStockSelect').dataset.savedId)||0},msrp:cents(Q('#saMsrp').value),discount:manual_discount+promo_discount,manual_discount,promo_code,promo_kind,promo_discount,tax_rate:cents(Q('#saTaxRate').value),items:spaLines(Array.from(Q('#saItems').children,e=>({description:e.querySelector('[data-item="description"]').value,quantity:Number(e.querySelector('[data-item="quantity"]').value),unit_price:cents(e.querySelector('[data-item="price"]').value),taxable:e.querySelector('[data-item="taxable"]').checked}))),payments:Array.from(Q('#saPayments').children,e=>({date:e.querySelector('[data-pay="date"]').value,method:e.querySelector('[data-pay="method"]').value,amount:cents(e.querySelector('[data-pay="amount"]').value),reference:e.querySelector('[data-pay="reference"]').value})),finance:{bank:Q('#saBank').value.trim(),amount:cents(Q('#saFinanced').value),complete:Q('#saFinanceComplete').checked},notes:Q('#saNotes').value}}
function totals(d){const net=d.msrp-d.discount,subtotal=net+d.items.reduce((s,x)=>s+x.unit_price*x.quantity,0),tax=Math.round((net+d.items.filter(x=>x.taxable).reduce((s,x)=>s+x.unit_price*x.quantity,0))*d.tax_rate/10000),total=subtotal+tax,paid=d.payments.reduce((s,x)=>s+x.amount,0),funded=d.payments.filter(x=>x.method==='Bank funding received').reduce((s,x)=>s+x.amount,0),outstanding=Math.max(0,d.finance.amount-funded),balance=Math.max(0,total-paid);return{subtotal,tax,total,paid,balance,overpayment:Math.max(0,paid-total),outstanding,eligible:total>0&&(paid>=total||(d.finance.complete&&d.finance.bank&&outstanding>=balance))}}
function update(){const d=data(),t=totals(d);Q('#saMsrp').setCustomValidity(d.discount>d.msrp?'Discount exceeds MSRP':'');Q('#saDiscount').setCustomValidity(d.discount>d.msrp?'Discount cannot exceed MSRP':'');Q('#saTotals').innerHTML=[['Spa MSRP',d.msrp],...(d.manual_discount>0?[['Negotiated discount',-d.manual_discount]]:[]),...(d.promo_discount>0?[['Duck Bucks savings',-d.promo_discount]]:[]),...(d.discount>0?[['Discounted spa sale price',d.msrp-d.discount]]:[]),['Subtotal',t.subtotal],['Sales tax',t.tax],['Total price',t.total],['Payments recorded',t.paid],['Balance due',t.balance],['Unfunded financing',t.outstanding],...(t.overpayment?[['Overpayment / credit',t.overpayment]]:[])].map(([k,v])=>`<dt>${k}</dt><dd>${money(v)}</dd>`).join('');Q('#saPromoNotice').textContent=!d.promo_code?'One promo code per eligible new spa purchase. Staff codes and expired voucher numbers are accepted.':d.promo_discount?'Duck Bucks applied: '+money(d.promo_discount):'Code recorded; this item or price is not eligible for Duck Bucks savings.';Q('#saEligibility').textContent=t.eligible?'Payment requirement met. After finalization, Operations can review the sale for delivery.':'Payment prerequisite not met: full payment or completed financing covering the remaining balance is required before scheduling.';}
function changed(){dirty=true;Q('#saSaved').textContent='Unsaved changes';update()}
const CAL_VERIFIED_CODES=[{code:'EC-855B',name:'Cancun — Escape Plus'},{code:'EC-849B',name:'Cancun — Escape'},{code:'EC-867BX',name:'Cancun — Escape X-Series'}];
function modelOptions(selectedModel){
 const brand=Q('#saBrand').value,cal=brand==='Cal Spas',field=Q('#saModel');
 const previous=selectedModel===undefined?field.value:String(selectedModel||'');
 Q('#saModelLabel').textContent=cal?'Cal Spas model number':'Model';
 const list=cal?(window.HTFO_2026_CAL_MODEL_CODES||CAL_VERIFIED_CODES.map(x=>x.code)):(window.HTFO_AGREEMENT_MODELS?.[brand]||[]);
 const codes=[...new Set(list.map(x=>String(typeof x==='string'?x:(x?.code||'')).trim()).filter(Boolean))];
 if(previous&&!codes.includes(previous))codes.push(previous);
 field.innerHTML='<option value="">Choose model</option>'+codes.map(x=>'<option value="'+html(x)+'">'+html(x)+'</option>').join('');
 field.value=previous||'';
 Q('#saManualModel').hidden=!brand;
 Q('#saModelHelp').textContent=cal?'Choose the exact Cal Spas factory model code. Use “Enter model manually” if the code is not listed.':'Choose a model, or enter one manually if it is missing.';
}
Q('#saManualModel').onclick=()=>{
 const val=prompt('Enter the exact factory model name or code:','');
 if(!val||!val.trim())return;
 const model=val.trim().slice(0,100),field=Q('#saModel');
 if(![...field.options].some(o=>o.value===model)){const o=document.createElement('option');o.value=model;o.textContent=model;field.append(o)}
 field.value=model;field.dispatchEvent(new Event('change',{bubbles:true}));
};

function fill(row){signaturePads.saCustomerPad.clear();signaturePads.saStaffPad.clear();dialog.querySelector('#saTermsAck').checked=false;for(const id of ['Customer','Staff']){dialog.querySelector('#sa'+id+'Method').value='draw';dialog.querySelector('#sa'+id+'StyleWrap').hidden=true;dialog.querySelector('#saAdopt'+id).hidden=true;dialog.querySelector('#sa'+id+'Pad').style.pointerEvents='auto'}dialog.querySelector('#saCustomerSigner').value='';dialog.querySelector('#saStaffSigner').value=user?.name||user?.username||'';record=row;const d=row?.document||{customer:{},spa:{},msrp:0,discount:0,tax_rate:0,items:[],payments:[],finance:{}};Q('#saForm').reset();Q('#saInventoryMode').value=d.spa?.inventory_mode==='in_stock'?'in_stock':'special_order';Q('#saStockSelect').dataset.savedId=String(d.spa?.inventory_unit_id||'');Q('#saStockPanel').hidden=Q('#saInventoryMode').value!=='in_stock';Q('#saReceiveManager').hidden=!canReceiveInventory();Q('#saStaffSigner').value=user?.name||user?.username||'';dialog.querySelectorAll('[data-customer]').forEach(e=>e.value=d.customer?.[e.dataset.customer]||'');refreshSigningMethod();for(const [id,v]of Object.entries({saDate:d.contract_date||today(),saSalesperson:d.salesperson||user?.name||user?.username||'',saLocation:d.location||'',saDepartment:d.sales_department||(/wexford/i.test(d.location||'')?'wexford_sales':/monroeville/i.test(d.location||'')?'monroeville_sales':''),saBrand:d.spa?.brand||'',saModel:d.spa?.model||'',saSerial:d.spa?.serial||'',saShell:d.spa?.shell||'',saCabinet:d.spa?.cabinet||'',saManufacturerAddOns:d.spa?.manufacturer_add_ons||'',saMsrp:(d.msrp||0)/100,saDiscount:(d.manual_discount??d.discount??0)/100,saSalePrice:(d.manual_discount??d.discount??0)>0?(d.msrp-(d.manual_discount??d.discount))/100:'',saPromoCode:d.promo_code||'',saPromoKind:d.promo_kind||'new_hot_tub',saTaxRate:row?(d.tax_rate||0)/100:7,saBank:d.finance?.bank||'',saFinanced:(d.finance?.amount||0)/100,saNotes:d.notes||''}))Q('#'+id).value=v;modelOptions(d.spa?.model||'');populateConfiguration(d.spa||{});synchronizeDiscount();Q('#saFinanceComplete').checked=!!d.finance?.complete;Q('#saAccessoryQty').value='1';accessoryOptions();Q('#saItems').innerHTML='';Q('#saPayments').innerHTML='';const originalLines=d.items||[],shownLines=row?.executed?originalLines:withSpaItems(originalLines);
 const included=shownLines.filter(standardItem);
 Q('#saIncluded').hidden=!included.length;
 Q('#saIncludedLines').innerHTML=included.map(x=>'<div style="display:flex;justify-content:space-between;margin-top:6px"><span>'+html(x.description.replace(' (included)',''))+'</span><span>$0.00</span></div>').join('');
 shownLines.filter(x=>!standardItem(x)).forEach(itemRow);(d.payments||[]).forEach((p,i)=>paymentRow(p,i));Q('#saNumber').textContent=row?.id?'DRAFT-'+String(row.id).padStart(5,'0'):'Unsaved draft';Q('#saSaved').textContent=row?.id?'Saved '+new Date(row.updated_at).toLocaleString():'';Q('#saLogList').innerHTML='';dirty=Boolean(row?.id&&!row.executed&&originalLines.filter(standardItem).length!==3);
 if(dirty)Q('#saSaved').textContent='Standard spa items will be included when you finalize.';
 update();agreementEditingMode();if(d.spa?.inventory_mode==='in_stock')refreshStock();if(!row){api('/htfo-inventory/settings').then(config=>{
 if(record===null&&!dirty&&Q('#saTaxRate').value==='7'&&Number.isFinite(Number(config.tax_rate_bps))){Q('#saTaxRate').value=(Number(config.tax_rate_bps)/100).toFixed(2);update()}
 }).catch(()=>{})}}
function discard(){return !dirty||confirm('Discard unsaved changes to this agreement?')}
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}});
const originalLogout=$('#logout').onclick;$('#logout').onclick=()=>{adminOrderRows=[];orderButton.hidden=true;fill(null);record=null;dirty=false;dialog.close();Q('#saForm').reset();Q('#saLogList').innerHTML='';document.querySelector('.sa-print')?.remove();originalLogout()};
const isSalesAdmin=()=>['admin','owner'].includes(String(user?.role||'').toLowerCase());
const canReceiveInventory=()=>['admin','owner','manager'].includes(String(user?.role||'').toLowerCase());
const priceImportButton=document.createElement('button');
priceImportButton.type='button';priceImportButton.className='btn secondary';priceImportButton.textContent='Admin · Import factory pricing';priceImportButton.hidden=true;
Q('.sa-controls').insertBefore(priceImportButton,Q('#saMessage'));
const priceImportFile=document.createElement('input');priceImportFile.type='file';priceImportFile.accept='.json,application/json';priceImportFile.hidden=true;dialog.append(priceImportFile);
priceImportButton.onclick=()=>priceImportFile.click();
priceImportFile.onchange=async()=>{
 const file=priceImportFile.files?.[0];if(!file)return;
 try{
  if(file.size>180000)throw Error('Price import file exceeds 180 KB');
  const data=JSON.parse(await file.text());
  if(!Array.isArray(data.prices)||!data.prices.length)throw Error('Invalid price import file');
  if(!confirm('Import '+data.prices.length+' confidential wholesale model costs into the administrator-only database? The source file will not be published.'))return;
  const result=await api('/crm/v1/admin/sales-pricebook/import',{method:'POST',body:JSON.stringify({prices:data.prices})});
  Q('#saMessage').textContent=result.imported+' confidential model prices imported. Select a model to load MSRP.';
  await applyModelPrice();
 }catch(e){Q('#saMessage').textContent='Price import failed: '+e.message}
 finally{priceImportFile.value=''}
};
const orderButton=document.createElement('button');orderButton.type='button';orderButton.className='btn secondary';orderButton.textContent='Admin · Order list';orderButton.hidden=true;Q('.sa-controls').insertBefore(orderButton,Q('#saMessage'));
let adminOrderRows=[];
const orderColumns=[['Agreement','id'],['Status','status'],['Sale date','sale_date'],['Salesperson','salesperson'],['Brand','brand'],['Serial number','serial'],['Spa model','model'],['Shell color','shell'],['Cabinet color','cabinet'],['Manufacturer add-ons','manufacturer_add_ons'],['Customer last name','customer_last_name'],['Other accessory / custom lines','other_items'],['Cover lift model','cover_lift_model'],['Step model','step_model']];
function csvCell(v){let text=String(v??'');if(/^[\s]*[=+@\-\t\r]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"'}
orderButton.onclick=async()=>{if(busy||!discard())return;try{adminOrderRows=await api('/crm/v1/admin/order-list');Q('#saLogList').innerHTML='<h3>Admin order list</h3><p class="small">Draft agreements only. These entries are not completed sales or manufacturer orders. Up to 1,000 most recently updated agreements.</p><button type="button" class="btn secondary" id="saExportOrders">Download for Numbers (CSV)</button><div style="overflow:auto;margin-top:12px"><table><thead><tr>'+orderColumns.map(([label])=>'<th>'+html(label)+'</th>').join('')+'</tr></thead><tbody>'+adminOrderRows.map(r=>'<tr>'+orderColumns.map(([,key])=>'<td>'+html(key==='id'?'DRAFT-'+String(r[key]).padStart(5,'0'):r[key])+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';if(!adminOrderRows.length)Q('#saLogList').insertAdjacentHTML('beforeend','<p>No agreements saved yet.</p>');Q('#saExportOrders').onclick=()=>{const csv='\uFEFF'+[orderColumns.map(([label])=>label),...adminOrderRows.map(r=>orderColumns.map(([,key])=>key==='id'?'DRAFT-'+String(r[key]).padStart(5,'0'):r[key]))].map(row=>row.map(csvCell).join(',')).join('\r\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8;'})),a=document.createElement('a');a.href=url;a.download='HTFO_Admin_Order_List.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}}catch(e){Q('#saMessage').textContent=e.message}};

function clientCommercialChanged(a,b){const stable=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);return ['brand','model','year','shell','cabinet','serial','manufacturer_add_ons'].some(k=>String(a.spa?.[k]||'').trim()!==String(b.spa?.[k]||'').trim())||['msrp','discount','tax_rate'].some(k=>Number(a[k]||0)!==Number(b[k]||0))||String(a.promo_code||'')!==String(b.promo_code||'')||String(a.promo_kind||'new_hot_tub')!==String(b.promo_kind||'new_hot_tub')||String(a.notes||'').trim()!==String(b.notes||'').trim()||stable(a.items||[])!==stable(b.items||[])}
async function loadChangeHistory(){const id=record?.id;if(!id){Q('#saChangeHistory').innerHTML='';return}try{const rows=await api('/crm/v1/sales-drafts/'+id+'/change-orders');if(record?.id!==id)return;Q('#saChangeHistory').innerHTML=rows.length?rows.map(c=>`<div class="sa-section"><b>Change order ${c.id} · ${html(c.status)}</b><p>${html(c.reason)}</p><p class="small">Requested by ${html(c.created_by)} · ${new Date(c.created_at).toLocaleString()}<br>Original total ${money(c.base_document.totals.total)} · Proposed total ${money(c.proposed_document.totals.total)}<br>${c.signed_name?'Signed by '+html(c.signed_name)+' · '+new Date(c.signed_at).toLocaleString():''}<br>${html(c.delivery_status||'Not sent')}${c.delivery_error?' · '+html(c.delivery_error):''}</p>${['pending','approved'].includes(c.status)?`<div class="sa-controls"><button type="button" class="btn secondary" data-change-email="${c.id}">${c.status==='approved'?'Email updated copy':'Send / resend email'}</button><button type="button" class="btn secondary" data-change-sms="${c.id}">${c.status==='approved'?'Text updated copy':'Send / resend text'}</button>${c.status==='pending'?`<button type="button" class="btn danger" data-change-cancel="${c.id}">Cancel request</button>`:''}</div>`:''}<details><summary>View original and proposed details</summary><pre style="white-space:pre-wrap;font-size:12px">${html(JSON.stringify({original:c.base_document,proposed:c.proposed_document},null,2))}</pre></details></div>`).join(''):'<p class="small">No change orders yet.</p>';for(const [attr,channel]of [['email','email'],['sms','sms']])Q('#saChangeHistory').querySelectorAll('[data-change-'+attr+']').forEach(b=>b.onclick=async()=>{const id=b.getAttribute('data-change-'+attr),c=rows.find(x=>String(x.id)===id),to=channel==='email'?c.base_document.customer.email:c.base_document.customer.phone;if(!to){alert('No '+channel+' contact on the original agreement.');return}if(!confirm('Send this change order to '+to+' by '+channel+'?'))return;b.disabled=true;try{await api('/crm/v1/change-orders/'+id+'/send',{method:'POST',body:JSON.stringify({channel})});Q('#saMessage').textContent='Customer message sent.'}catch(e){Q('#saMessage').textContent=e.message}finally{await loadChangeHistory()}});Q('#saChangeHistory').querySelectorAll('[data-change-cancel]').forEach(b=>b.onclick=async()=>{if(!confirm('Cancel this pending request? Its signing link will stop working.'))return;try{await api('/crm/v1/change-orders/'+b.dataset.changeCancel+'/cancel',{method:'POST',body:'{}'});await loadChangeHistory()}catch(e){Q('#saMessage').textContent=e.message}})}catch(e){Q('#saChangeHistory').textContent=e.message}}
const ledgerUrl=id=>'/crm/v1/sales-drafts/'+id+'/ledger';
const ledgerDay=()=>new Date().toLocaleDateString('en-CA',{timeZone:'America/New_York'});
const ledgerStatus=msg=>{Q('#saLedgerStatus').textContent=msg};
function paymentMethod(){
 const m=Q('#saReceivedMethod').value;
 Q('#saReceivedPhotoLabel').hidden=m!=='Check';
 Q('#saRefLabel').textContent=m==='Cash'?'Reference (optional)':m==='Check'?'Check number':m.startsWith('Card')?'Terminal approval code':'Reference';
}
Q('#saReceivedMethod').onchange=paymentMethod;
function displayLedger(active,allowed){
 Q('#saLedger').hidden=!active;
 Q('#saPayments').hidden=active;Q('#saAddPayment').hidden=active;
 const requestButton=Q('#saSendPayLink');
 requestButton.disabled=true;
 const target=record;
 Q('#saRequestPanel').hidden=!active||!allowed||!record?.document?.totals?.balance;
 if(active&&allowed&&record?.id)api('/crm/v1/payment-request-status').then(r=>{
  if(record!==target)return;
  requestButton.disabled=!r.enabled||!target.document.totals?.balance;
  if(!r.enabled)Q('#saPayLinkStatus').textContent='At-home payment requests are not enabled. Use Receive payment for funds already collected.';
 }).catch(()=>{if(record===target)Q('#saPayLinkStatus').textContent='Payment requests unavailable.'});
 Q('#saReceive').hidden=!allowed;
 Q('#saReceive').open=false;
 Q('#saHistory').replaceChildren();ledgerStatus('');
 Q('#saCurrent').hidden=Q('#saReload').hidden=!allowed;
 if(!active)return;
 const d=record.document,t=d.totals;
 Q('#saAccount').textContent='Total '+money(t.total)+'   •   Paid '+money(t.paid)+'   •   Balance '+money(t.balance);
 if(!allowed){ledgerStatus('Ask the original salesperson or an administrator to manage payments.');return}
 for(const id of ['saReceived','saReceivedMethod','saReceivedRef','saReceivedPhoto','saRemotePayAmount'])Q('#'+id).value='';
 Q('#saReceivedDate').value=Q('#saReceivedDate').max=ledgerDay();
 paymentMethod();
 Q('#saReceive').hidden=t.balance<=0;

 Q('#saPayLinkStatus').textContent='After Authorize.Net verifies the payment, refresh payments to see it here. Never enter a hosted payment twice.';
 d.payments.forEach((p,i)=>{
  const el=document.createElement('div');el.style.cssText='padding:10px 0;border-bottom:1px solid #d3e0e7';
  const title=document.createElement('div');
  title.textContent='Receipt #'+record.id+'-'+String(i+1).padStart(2,'0')+' · '+p.date+' · '+p.method+' · '+money(p.amount);
  el.append(title);
  for(const [mode,label] of [['pdf','Print / PDF'],['email','Email receipt'],['sms','Text receipt']]){
   const button=document.createElement('button');button.type='button';button.className='btn secondary';button.style.margin='6px 5px 0 0';button.textContent=label;
   button.onclick=()=>receiptAction(i,mode);el.append(button);
  }
  Q('#saHistory').prepend(el);
 });
}
async function ledgerAction(action){
 if(busy||!record?.executed)return;
 const id=record.id;
 busy=true;Q('#saForm').inert=true;ledgerStatus('Working…');
 try{await action(id)}catch(e){ledgerStatus(e.message)}
 finally{busy=false;Q('#saForm').inert=false}
}
async function ledgerFile(path,name){
 const response=await fetch(API+path,{headers:{Authorization:'Bearer '+token},cache:'no-store'});
 if(!response.ok||!response.headers.get('content-type')?.includes('application/pdf'))throw Error('PDF unavailable. Refresh payments and retry.');
 const href=URL.createObjectURL(await response.blob()),a=document.createElement('a');
 a.href=href;a.download=name+'.pdf';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(href),60000);
 ledgerStatus('PDF downloaded. Open the file to print.');
}
function receiptAction(index,channel){
 return ledgerAction(async id=>{
  const path=ledgerUrl(id)+'/'+index+'/receipt';
  if(channel==='pdf')return ledgerFile(path,'HTFO-Receipt-'+id+'-'+String(index+1).padStart(2,'0'));
  const d=record.document,to=channel==='email'?d.customer.email:d.customer.phone;
  if(!to)throw Error('No saved destination. Use Print / PDF.');
  if(!confirm('Send the '+money(d.payments[index].amount)+' receipt for agreement #'+id+' to '+to+'?'))return ledgerStatus('Receipt not sent.');
  await api(path,{method:'POST',body:JSON.stringify({channel,destination:to})});
  ledgerStatus('Receipt submitted to '+to+'. Delivery is not yet confirmed.');
 });
}
Q('#saCurrent').onclick=()=>ledgerAction(id=>ledgerFile(ledgerUrl(id)+'/statement','HTFO-Balance-'+id));
Q('#saReload').onclick=()=>{if(discard()&&(!Q('#saReceived').value||confirm('Clear the unrecorded payment entry and refresh?')))ledgerAction(async id=>{fill(await api(ledgerUrl(id)));ledgerStatus('Payment history refreshed.')})};
Q('#saPostPayment').onclick=()=>ledgerAction(async id=>{
 if(dirty)throw Error('Save or discard other agreement edits first.');
 const input=Q('#saReceived'),amount=cents(input.value),method=Q('#saReceivedMethod').value,date=Q('#saReceivedDate').value,reference=Q('#saReceivedRef').value.trim();
 if(!input.checkValidity()||!Number.isSafeInteger(amount)||amount<=0||amount>record.document.totals.balance)throw Error('Enter an amount up to the remaining balance.');
 if(!method||!date||date>ledgerDay()||(method!=='Cash'&&!reference))throw Error('Check the payment date, method and reference.');
 const payload={request_id:crypto.randomUUID(),version:record.version,amount,method,date,reference};
 if(method==='Check'){
  const file=Q('#saReceivedPhoto').files[0];if(!file)throw Error('Please attach a check photo.');
  payload.image=await checkPhotoData(file);
 }
 const customer=record.document.customer;
 if(record.document.payments.some(p=>p.amount===amount&&p.method===method&&p.date===date)&&!confirm('Another payment with this date, method and amount already exists. Did you receive a second payment?'))return ledgerStatus('No additional payment recorded.');
 if(!confirm('Record '+money(amount)+' already received by '+method+' from '+customer.first_name+' '+customer.last_name+' on agreement #'+id+'? This does not charge a card.'))return ledgerStatus('Payment not recorded.');
 let result;
 try{result=await api(ledgerUrl(id),{method:'POST',body:JSON.stringify(payload)})}
 catch(e){throw Error(e.message+' Refresh payments before retrying.')}
 fill(result.row);
 ledgerStatus('Recorded '+money(amount)+'. Balance '+money(result.row.document.totals.balance)+'. Choose Print / PDF, Email receipt or Text receipt above.');
});

function agreementEditingMode(){const saved=Boolean(record?.id),executed=Boolean(record?.executed),canPayments=!saved||isSalesAdmin()||String(record.owner_user_id)===String(user?.sub||user?.id);Q('#saChangeSection').hidden=!executed;Q('#saSave').textContent=executed?'Request customer approval':saved?'Save changes':'Save draft';Q('#saChangeReason').required=executed;Q('#saChangeReason').value='';Q('#saChangeRecipient').textContent=saved?'Email: '+(record.document.customer.email||'not recorded')+' · Text: '+(record.document.customer.phone||'not recorded')+' · Original salesperson: '+(record.document.salesperson||''):'';Q('#saChangeChannel').value=record?.document?.customer?.email?'email':'sms';dialog.querySelectorAll('[data-customer],#saDate,#saLocation').forEach(e=>e.readOnly=executed);displayLedger(executed,canPayments);Q('#saSavePayments').hidden=executed||!saved||!canPayments;Q('#saAddPayment').disabled=!canPayments;Q('#saBank').readOnly=executed||!canPayments;Q('#saFinanced').readOnly=executed||!canPayments;Q('#saFinanceComplete').disabled=executed||!canPayments;Q('#saPayments').querySelectorAll('input').forEach(e=>e.readOnly=!canPayments);Q('#saPayments').querySelectorAll('select,button').forEach(e=>e.disabled=!canPayments);loadChangeHistory()}
Q('#saRefreshChanges').onclick=async()=>{if(!discard())return;try{const rows=await api('/crm/v1/sales-drafts'),latest=rows.find(r=>r.id===record?.id);if(latest){fill(latest);Q('#saMessage').textContent='Latest agreement loaded.'}}catch(e){Q('#saMessage').textContent=e.message}};
Q('#saSavePayments').onclick=async()=>{if(busy||!record?.id)return;const d=data();if(clientCommercialChanged(record.document,d)){alert('Submit or discard the agreement changes before saving payment records.');return}Q('#saChangeReason').required=false;const validPaymentForm=Q('#saForm').reportValidity();Q('#saChangeReason').required=true;if(!validPaymentForm||!checkPaymentPhotosRequired())return;busy=true;Q('#saForm').inert=true;try{const r=await api('/crm/v1/sales-drafts/'+record.id,{method:'PUT',body:JSON.stringify({...record.document,payments:d.payments,finance:d.finance,version:record.version})});fill(r);Q('#saMessage').textContent='Payment records saved.'}catch(e){Q('#saMessage').textContent=e.message}finally{busy=false;Q('#saForm').inert=false}};

function open(lead){loadApprovedSalesTerms();orderButton.hidden=!isSalesAdmin();priceImportButton.hidden=!isSalesAdmin();Q('#saLog').textContent='All saved agreements';if(!discard())return;if(lead){fill({document:{customer:Object.fromEntries(customerFields.map(([k])=>[k,lead[k]||''])),spa:{brand:lead.brand_interest||'',model:lead.model_interest||''},submission_id:lead.submission_id,msrp:0,discount:0,items:[],payments:[],finance:{}}})}else if(!record)fill(null);if(!dialog.open)dialog.showModal()}
let signedTermsVersion=null;
async function loadApprovedSalesTerms(){
 const panel=Q('#saFullTerms'),submit=Q('#saExecute');
 submit.disabled=true;signedTermsVersion=null;panel.textContent='Checking approved contract terms…';
 try{
  const terms=await api('/crm/v1/sales-terms');
  if(!terms.ready){panel.textContent='Final sales agreement terms are awaiting owner approval. This form cannot execute a contract or send emails yet.';return}
  signedTermsVersion=terms.version;panel.textContent=terms.text;submit.disabled=false;
 }catch(e){panel.textContent='Final terms unavailable: '+e.message}
}
function signingChannel(){return Q('input[name="saSigningMethod"]:checked')?.value}
function refreshSigningMethod(){
 const channel=signingChannel(),remote=channel==='email'||channel==='sms';
 const email=Q('[data-customer="email"]').value.trim(),phone=Q('[data-customer="phone"]').value.trim();
 Q('#saToemail').textContent=email||'(missing email)';
 Q('#saTosms').textContent=phone||'(missing mobile number)';
 Q('#saRemoteSigning').hidden=!remote;
 Q('#saExecute').hidden=remote;
 Q('#saCustomerPad').closest('div').hidden=remote;
 Q('#saTermsAck').closest('label').style.display=remote?'none':'flex';
 Q('#saRemoteDestination').textContent='Send a 7-day signing link by '+(channel==='email'?'email to '+(email||'—'):'text to '+(phone||'—'));
 Q('#saRemoteResult').textContent='';
 Q('#saSignStatus').textContent=remote?'Sign as the salesperson, then click Send. The agreement is saved automatically and the customer signs on their device.':'Review the agreement together, sign and confirm consent before finalizing.';
}
dialog.querySelectorAll('input[name="saSigningMethod"]').forEach(el=>el.addEventListener('change',refreshSigningMethod));
Q('#saForm').addEventListener('input',e=>{if(e.target.matches('[data-customer="email"],[data-customer="phone"]'))refreshSigningMethod()});
 Q('#saRemoteCheck').onclick=async()=>{const out=Q('#saRemoteResult');if(!record?.id){out.textContent='Save agreement first';return}try{const r=await api('/crm/v1/sales-drafts/'+record.id+'/remote-status');out.textContent='Signing status: '+(r.status||'not sent')+(r.delivery_status?' · Last send: '+r.delivery_status:'')+(r.delivery_error?' · Send error: '+r.delivery_error:'')+(r.feedback?' · Requested correction: '+r.feedback:'')}catch(e){out.textContent=e.message}};
Q('#saSendRemote').onclick=async()=>{
 const status=Q('#saRemoteResult');
 status.setAttribute('role','status');
 if(!signedTermsVersion){status.textContent='Final contract terms must be owner-approved before sending.';return}
 if(record?.executed){status.textContent='This agreement is already finalized.';return}
 if(!Q('#saForm').reportValidity()){status.textContent='Complete the highlighted agreement field.';return}
 if(!checkPaymentPhotosRequired()){status.textContent=Q('#saMessage').textContent;return}
 if(!signaturePads.saStaffPad.hasInk()){status.textContent='Salesperson must draw or adopt their signature before sending.';return}
 const staff_name=Q('#saStaffSigner').value.trim();
 if(staff_name.length<3){status.textContent='Enter the salesperson’s full name.';return}
 const channel=signingChannel();
 if(!['email','sms'].includes(channel)||busy||Q('#saSendRemote').disabled)return;
 const to=Q('[data-customer="'+(channel==='email'?'email':'phone')+'"]').value.trim();
 if(!to){status.textContent='Enter a customer '+(channel==='email'?'email address':'mobile number')+'.';return}
 const staff_signature=signaturePads.saStaffPad.image();
 busy=true;Q('#saForm').inert=true;Q('#saSendRemote').disabled=true;status.textContent='Saving and sending secure review link…';
 try{
  const d=data();
  if(d.spa.inventory_mode==='in_stock'){
   const units=await api('/htfo-pos/spas');
   const unit=units.find(x=>Number(x.id)===d.spa.inventory_unit_id)||units.find(x=>x.serial===d.spa.serial);
   if(!unit||unit.serial!==d.spa.serial)throw Error('Select the matching physical spa or enter its exact inventory serial.');
   if(d.spa.inventory_unit_id!==Number(unit.id)){dirty=true;d.spa.inventory_unit_id=Number(unit.id)}
  }
  if(!record?.id||dirty){
   const previous=record;
   record=await api(previous?.id?'/crm/v1/sales-drafts/'+previous.id:'/crm/v1/sales-drafts',{method:previous?.id?'PUT':'POST',body:JSON.stringify(previous?.id?{...d,version:previous.version}:d)});
   dirty=false;Q('#saNumber').textContent='DRAFT-'+String(record.id).padStart(5,'0');Q('#saSaved').textContent='Saved';
  }
  await uploadCheckPhotos(record);
  if(d.spa.inventory_mode==='in_stock'){
   await api('/htfo-pos/spas/'+d.spa.inventory_unit_id+'/reserve',{method:'POST',body:JSON.stringify({draft_id:Number(record.id)})});
   Q('#saStockSelect').dataset.savedId=String(d.spa.inventory_unit_id);
  }
  const result=await api('/crm/v1/sales-drafts/'+record.id+'/send-for-signing',{method:'POST',body:JSON.stringify({channel,terms_version:signedTermsVersion,staff_name,staff_signature})});
  status.textContent='Review request submitted by '+result.channel+' to '+result.destination+'. The provider accepted it; customer delivery is not yet confirmed. Customer can sign or request corrections.';
 }catch(e){status.textContent='Not sent: '+e.message}
 finally{busy=false;Q('#saForm').inert=false;Q('#saSendRemote').disabled=false}
};
Q('#saSendPayLink').onclick=async()=>{
 const status=Q('#saPayLinkStatus');if(busy)return;
 if(!record?.executed||dirty){status.textContent='Open a signed agreement and clear unsaved edits first.';return}
 const amount=Math.round(Number(Q('#saRemotePayAmount').value)*100);
 if(!Number.isSafeInteger(amount)||amount<100){status.textContent='Enter a payment amount of at least $1.';return}
 const destination=Q('#saPayChannel').value==='email'?record.document.customer.email:record.document.customer.phone;
 if(!destination){status.textContent='Customer destination missing.';return}
 if(amount>record.document.totals.balance||!Q('#saRemotePayAmount').checkValidity()){status.textContent='Enter an amount up to '+money(record.document.totals.balance);return}
 if(!confirm('Send a '+money(amount)+' payment request for signed agreement #'+record.id+' to '+destination+'? This replaces any earlier unused link.'))return;
 const button=Q('#saSendPayLink');button.disabled=true;busy=true;Q('#saForm').inert=true;status.textContent='Preparing secure payment request…';
 try{const result=await api('/crm/v1/sales-drafts/'+record.id+'/payment-link',{method:'POST',body:JSON.stringify({amount_cents:amount,channel:Q('#saPayChannel').value,destination,version:record.version})});status.textContent=money(amount)+' request submitted to '+result.to+'. Link expires in 7 days. After payment, click Refresh payments. Do not record the payment manually.';Q('#saRemotePayAmount').value=''}
 catch(e){status.textContent='Payment request not sent: '+e.message}
 finally{busy=false;Q('#saForm').inert=false;button.disabled=false}
};
Q('#saCheckDelivery').onclick=async()=>{
 const status=Q('#saDeliveryStatus'),retry=Q('#saRetryDelivery');retry.hidden=true;
 if(!record?.id){status.textContent='Save this draft first.';return}
 try{const r=await api('/crm/v1/sales-drafts/'+record.id+'/execution-status');
 if(!r.executed){status.textContent='Not finalized: this agreement is still a draft. No signed PDF or email copies exist.';return}
 status.textContent='Signed PDF stored. Customer email: '+(r.customer_sent?'sent':'not confirmed')+'; salesperson email: '+(r.salesperson_sent?'sent':'not confirmed')+'; owner email: '+(r.owner_sent?'sent':'not confirmed')+(r.delivery_error?' · Delivery error: '+r.delivery_error:'');
 retry.hidden=Boolean(r.customer_sent&&r.salesperson_sent&&r.owner_sent);
 }catch(e){status.textContent='Cannot check delivery: '+e.message}
};
Q('#saVerifyGmail').onclick=async()=>{const out=Q('#saDeliveryStatus');try{const r=await api('/crm/v1/email-authorization-test');out.textContent='Gmail send permission verified for '+r.sender+'. No message was sent.'}catch(e){out.textContent='Gmail authorization failed: '+e.message}};
Q('#saCheckEmailSetup').onclick=async()=>{
 const status=Q('#saDeliveryStatus');
 try{
  const v=await api('/crm/v1/email-configuration');
  status.textContent='Email setup — '+v.provider+': Google service account '+(v.google_service_account_present?'present':'MISSING')+
   '; sender: '+(v.sender_present?v.sender_address:'MISSING')+
   (v.ready?'. Gmail sending authorization still needs a delivery test.':'. Configuration required before sending.');
 }catch(e){status.textContent='Email setup check failed: '+e.message}
};
Q('#saRetryDelivery').onclick=async()=>{
 if(!record?.id||!confirm('Retry only missing signed agreement emails? Already marked sent recipients will be skipped.'))return;
 const status=Q('#saDeliveryStatus');status.textContent='Attempting missing email deliveries…';
 try{const r=await api('/crm/v1/sales-drafts/'+record.id+'/send-executed',{method:'POST',body:'{}'});status.textContent=r.deliveries.join('; ');Q('#saCheckDelivery').click()}
 catch(e){status.textContent='Retry failed: '+e.message}
};
Q('#saExecute').onclick=async()=>{
 const status=Q('#saSignStatus');
 if(busy)return;
 if(signingChannel()!=='inperson'){status.textContent='Use Send for email or text signing.';return;}
 if(!signedTermsVersion){status.textContent='Approved sales terms must load before collecting final signatures.';return;}
 if(record?.executed){status.textContent='This agreement is already finalized.';return;}
 if(!Q('#saForm').reportValidity()){status.textContent='Complete the highlighted field before finalizing.';return;}
 if(!checkPaymentPhotosRequired()){status.textContent=Q('#saMessage').textContent;return;}
 if(!Q('#saTermsAck').checked||!signaturePads.saCustomerPad.hasInk()||!signaturePads.saStaffPad.hasInk()){
  status.textContent='Both signatures (drawn or adopted) and the acknowledgment are required.';return;
 }
 const customer_name=Q('#saCustomerSigner').value.trim(),salesperson_name=Q('#saStaffSigner').value.trim();
 if(!customer_name||!salesperson_name){status.textContent='Enter both printed signer names.';return;}
 const signatures={customer_name,salesperson_name,customer_signature:signaturePads.saCustomerPad.image(),salesperson_signature:signaturePads.saStaffPad.image(),terms_version:signedTermsVersion,consent:true};
 busy=true;Q('#saExecute').disabled=true;Q('#saForm').inert=true;status.textContent='Finalizing and linking Operations customer…';
 try{
  if(!record?.id||dirty){
   const d=data(),previous=record;
   record=await api(previous?.id?'/crm/v1/sales-drafts/'+previous.id:'/crm/v1/sales-drafts',{method:previous?.id?'PUT':'POST',body:JSON.stringify(previous?.id?{...d,version:previous.version}:d)});
   dirty=false;Q('#saNumber').textContent='DRAFT-'+String(record.id).padStart(5,'0');Q('#saSaved').textContent='Saved';
  }
  await uploadCheckPhotos(record);
  const signed=await api('/crm/v1/sales-drafts/'+record.id+'/execute',{method:'POST',body:JSON.stringify({...signatures,version:record.version})});
  record.executed=true;record.invoice_number=signed.invoice_number;record.document=signed.document||record.document;dirty=false;Q('#saNumber').textContent='Invoice '+signed.invoice_number;agreementEditingMode();status.textContent='Finalized. Operations customer linked. Sending signed copies…';
  try{
   const deliveries=await api('/crm/v1/sales-drafts/'+record.id+'/send-executed',{method:'POST',body:'{}'});
   status.textContent='Finalized · Invoice '+signed.invoice_number+' · Operations customer linked. '+deliveries.deliveries.join(', ');
  }catch(deliveryError){status.textContent='Finalized · Operations customer linked. Email delivery incomplete: '+deliveryError.message+'. Check signing and email status to retry missing emails.'}
 }catch(e){
  let confirmed=false;
  if(record?.id){try{const latest=await api('/crm/v1/sales-drafts/'+record.id+'/execution-status');if(latest.executed){confirmed=true;record.executed=true;dirty=false;agreementEditingMode();status.textContent='Agreement finalized. Check signing and email status for delivery details.'}}catch{}}
  if(!confirmed){status.textContent='Not finalized: '+e.message+' Your signatures are retained on this screen.';Q('#saExecute').disabled=false}
 }
 finally{busy=false;Q('#saForm').inert=false}
};
Q('#saNew').onclick=()=>{if(!busy&&discard())fill(null)};Q('#saClose').onclick=()=>{if(!busy&&discard()){fill(record);dialog.close()}};dialog.addEventListener('cancel',e=>{if(busy||!discard())e.preventDefault();else fill(record)});
function removeFactoryOptionLinesForNewSpa(){
 for(const row of Array.from(Q('#saItems').children)){
  const description=row.querySelector('[data-item="description"]')?.value||'';
  if(description.startsWith('Factory option: '))row.remove();
 }
 Q('#saManufacturerAddOns').value='';
 Q('#saFactoryCustom').value='';
}
let availableSpas=[];
async function refreshStock(){
 const result=Q('#saStockStatus'),select=Q('#saStockSelect');
 try{
  availableSpas=await api('/htfo-pos/spas');
  const prior=Number(select.value||select.dataset.savedId)||0;
  select.innerHTML='<option value="">Choose available physical unit</option>'+availableSpas.filter(x=>x.status==='available'||Number(x.id)===prior).map(x=>'<option value="'+Number(x.id)+'">'+html(x.brand+' '+x.model+' · '+x.shell+' / '+x.cabinet+' · Serial '+x.serial+' · '+x.location+' · '+x.status)+'</option>').join('');
  select.value=prior?String(prior):'';
  result.textContent='Choose an available physical spa or enter its exact serial number. Finalize reserves the unit automatically.';
 }catch(e){result.textContent='Inventory lookup failed: '+e.message}
}
Q('#saInventoryMode').onchange=()=>{
 const stock=Q('#saInventoryMode').value==='in_stock';
 Q('#saStockPanel').hidden=!stock;
 if(stock)refreshStock();
 else {Q('#saStockSelect').value='';Q('#saStockSelect').dataset.savedId='';Q('#saStockStatus').textContent='Special order / not assigned to physical inventory.'}
 changed();
};
Q('#saReloadStock').onclick=refreshStock;
Q('#saStockSelect').onchange=()=>{
 const unit=availableSpas.find(x=>Number(x.id)===Number(Q('#saStockSelect').value));
 if(!unit)return;
 const sameModel=Q('#saBrand').value===unit.brand&&Q('#saModel').value===unit.model;
 Q('#saBrand').value=unit.brand;modelOptions(unit.model);Q('#saModel').value=unit.model;
 populateConfiguration({shell:unit.shell,cabinet:unit.cabinet,manufacturer_add_ons:unit.options});
 Q('#saSerial').value=unit.serial;Q('#saStockSelect').dataset.savedId=String(unit.id);
 if(!sameModel)applyModelPrice();changed();
 Q('#saStockStatus').textContent='Selected serial '+unit.serial+'. Finalize reserves this unit automatically.';
};
Q('#saReserveStock').onclick=async()=>{
 if(!record?.id||dirty)return Q('#saStockStatus').textContent='Save this draft with the selected unit before reservation.';
 const id=Number(Q('#saStockSelect').value);
 if(!id)return Q('#saStockStatus').textContent='Choose a unit first.';
 try{const r=await api('/htfo-pos/spas/'+id+'/reserve',{method:'POST',body:JSON.stringify({draft_id:Number(record.id)})});Q('#saStockStatus').textContent='Reserved serial '+r.serial+' to agreement #'+record.id+'. Other salespeople cannot reserve it.';await refreshStock()}
 catch(e){Q('#saStockStatus').textContent='Reservation not completed: '+e.message}
};
Q('#saReceiveSpa').onclick=async()=>{
 if(!canReceiveInventory())return;
 const serial=Q('#saSerial').value.trim(),brand=Q('#saBrand').value,model=Q('#saModel').value;
 if(!serial||!brand||!model)return alert('Select a brand/model and enter the actual spa serial number first.');
 const location=prompt('Where is this unit? Enter Monroeville, Wexford, Warehouse, or In Transit.','Warehouse');
 if(!location)return;
 const wholesale=prompt('Confidential wholesale cost for inventory valuation ($). Enter 0 if unknown.','0');
 if(wholesale===null)return;
 const centsWholesale=Math.round(Number(wholesale)*100);if(!Number.isSafeInteger(centsWholesale)||centsWholesale<0)return alert('Invalid wholesale cost.');
 syncConfig();
 try{const r=await api('/htfo-pos/spas',{method:'POST',body:JSON.stringify({serial,brand,model,shell:Q('#saShell').value==='__custom'?Q('#saShellCustom').value:Q('#saShell').value,cabinet:Q('#saCabinet').value==='__custom'?Q('#saCabinetCustom').value:Q('#saCabinet').value,options:Q('#saManufacturerAddOns').value,location,wholesale_cents:centsWholesale})});Q('#saStockStatus').textContent='Received unit '+r.serial+'. It is now listed in inventory.';alert('Serialized spa received: '+r.serial)}
 catch(e){alert('Not received: '+e.message)}
};
Q('#saBrand').onchange=()=>{Q('#saModel').value='';removeFactoryOptionLinesForNewSpa();populateConfiguration();Q('#saMsrp').value='0';Q('#saSalePrice').value='';synchronizeDiscount();modelOptions();changed()};Q('#saModel').onchange=()=>{removeFactoryOptionLinesForNewSpa();populateConfiguration();Q('#saMsrp').value='0';Q('#saSalePrice').value='';synchronizeDiscount();changed();applyModelPrice()};
const commercialInputChanged=e=>{if(e.target.closest('#saSigningSection,#saLedger,#saRemotePayAmount,#saPayChannel'))return;changed()};Q('#saForm').addEventListener('input',commercialInputChanged);Q('#saForm').addEventListener('change',commercialInputChanged);Q('#saAddItem').onclick=()=>{if(Q('#saItems').children.length>=40){Q('#saAccessoryNotice').textContent='An agreement can have up to 40 accessory lines.';return}const line=itemRow();changed();line.querySelector('[data-item="description"]').focus()};Q('#saAddPayment').onclick=()=>{if(Q('#saPayments').children.length>=40)return;paymentRow();changed()};
Q('#saForm').onsubmit=async e=>{e.preventDefault();if(busy)return;const d=data();if(!record?.id&&!checkPaymentPhotosRequired())return;if(record?.executed){const original=record.document.customer||{},channel=Q('#saChangeChannel').value,to=channel==='email'?original.email:original.phone;if(!to){Q('#saMessage').textContent='No customer '+channel+' contact on the original agreement.';return}if(!confirm('Send the proposed changes to '+to+' by '+channel+' for customer signature? The agreement will not change until approved.'))return}busy=true;Q('#saForm').inert=true;Q('#saSave').disabled=true;Q('#saMessage').textContent=record?.executed?'Creating customer approval request…':'Saving draft…';try{if(record?.executed){const original=record,channel=Q('#saChangeChannel').value;const c=await api('/crm/v1/sales-drafts/'+record.id+'/change-orders',{method:'POST',body:JSON.stringify({...d,version:record.version,reason:Q('#saChangeReason').value})});fill(original);try{await api('/crm/v1/change-orders/'+c.id+'/send',{method:'POST',body:JSON.stringify({channel})});Q('#saMessage').textContent='Change order '+c.id+' sent. Waiting for customer signature.'}catch(err){Q('#saMessage').textContent='Change order saved but message was not sent: '+err.message+' Use Send / resend below.'}await loadChangeHistory()}else{const r=await api(record?.id?'/crm/v1/sales-drafts/'+record.id:'/crm/v1/sales-drafts',{method:record?.id?'PUT':'POST',body:JSON.stringify(record?.id?{...d,version:record.version}:d)});try{await uploadCheckPhotos(r);Q('#saMessage').textContent='Draft and check photos saved securely.'}catch(photoError){Q('#saMessage').textContent='Draft saved, but check photo upload failed: '+photoError.message+'. Retake or reattach the photo before using this agreement.'}fill(r);}}catch(err){Q('#saMessage').textContent=err.message;await loadChangeHistory()}finally{busy=false;Q('#saForm').inert=false;Q('#saSave').disabled=false}};
Q('#saLog').onclick=async()=>{if(busy||!discard())return;try{const rows=await api('/crm/v1/sales-drafts');Q('#saLogList').innerHTML='<h3>Active saved agreements</h3><div class="small">Up to 200 active agreements. Signed records remain available in the audit archive.</div><p id="saArchiveNotice" role="status" aria-live="polite"></p>'+rows.map(r=>`<div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:6px 0"><button type="button" class="btn secondary" data-draft="${r.id}"><b>${r.executed?'SIGNED':'DRAFT'}-${String(r.id).padStart(5,'0')} · ${html([r.document.customer?.first_name,r.document.customer?.last_name].filter(Boolean).join(' ')||'Customer not entered')}</b><br>${html([r.document.spa?.brand,r.document.spa?.model].filter(Boolean).join(' '))} · ${money(r.document.totals?.total||0)} · Balance ${money(r.document.totals?.balance||0)}<br><span class="small">${html(r.updated_by)} · ${new Date(r.updated_at).toLocaleString()}</span></button>${isSalesAdmin()?`<button type="button" class="btn danger" data-archive-agreement="${r.id}" title="Remove from active agreements and reporting">Remove test / Cancel agreement</button>`:''}</div>`).join('');if(!rows.length)Q('#saLogList').innerHTML+='<p>No saved drafts yet.</p>';Q('#saLogList').querySelectorAll('[data-draft]').forEach(b=>b.onclick=()=>{if(!busy&&discard())fill(rows.find(r=>String(r.id)===b.dataset.draft))});Q('#saLogList').querySelectorAll('[data-archive-agreement]').forEach(b=>b.onclick=async()=>{
 const id=String(b.dataset.archiveAgreement),row=rows.find(r=>String(r.id)===id);
 const notice=Q('#saArchiveNotice');
 if(!row){notice.textContent='Agreement #'+id+' not found. Reload the list.';return}
 const response=prompt('Type TEST for a test agreement or CANCELLED for a genuine customer cancellation.','TEST');
 if(response===null)return;
 const kind=response.trim().toLowerCase();
 if(!['test','cancelled'].includes(kind)){notice.textContent='Type TEST or CANCELLED.';return}
 const reason=prompt('Reason for removing agreement #'+id+' from active reporting:',kind==='test'?'Test agreement; no real sale':'Customer requested cancellation');
 if(!reason)return;
 const recorded=Array.isArray(row.document?.payments)&&row.document.payments.some(p=>Number(p.amount)>0);
 let test_data_confirmed=false;
 if(recorded&&kind==='test'){
  const phrase=prompt('This agreement shows a payment. ONLY if no real money was received or charged, type NO REAL FUNDS:','');
  if(phrase!=='NO REAL FUNDS'){notice.textContent='Not removed; payment confirmation required.';return}
  test_data_confirmed=true;
 }
 if(recorded&&kind==='cancelled'){notice.textContent='A payment is recorded; reconcile or refund it before cancelling.';return}
 if(!confirm('Remove agreement #'+id+' from ACTIVE lists, balances, and reports? Signed records remain in the audit archive.'))return;
 b.disabled=true;notice.textContent='Checking agreement and recording removal…';
 try{
  const result=await api('/crm/v1/admin/sales-drafts/'+id+'/archive',{method:'POST',body:JSON.stringify({reason,kind,customer_cancelled:kind==='cancelled',test_data_confirmed})});
  b.closest('div')?.remove();
  if(record?.id!=null&&String(record.id)===id)fill(null);
  notice.textContent='Agreement #'+id+' removed from active records.'+(result.warning?' '+result.warning:'');
  Q('#saMessage').textContent=notice.textContent;
 }catch(e){b.disabled=false;notice.textContent='Agreement #'+id+' NOT removed: '+e.message;Q('#saMessage').textContent=e.message}
})}catch(e){Q('#saMessage').textContent=e.message}};
Q('#saPrint').onclick=()=>{if(!Q('#saForm').reportValidity())return;const d=data(),t=totals(d);if(d.msrp<=0){Q('#saMessage').textContent='Enter the approved MSRP before printing this customer agreement.';Q('#saMsrp').focus();return;}let sheet=document.querySelector('.sa-print');if(!sheet){sheet=document.createElement('div');sheet.className='sa-print';document.body.append(sheet)}sheet.innerHTML=`<h1>HOT TUB FACTORY OUTLET</h1><p>Monroeville &amp; Wexford</p><p class="draft-mark">DRAFT — NOT A SIGNED PURCHASE AGREEMENT</p><p>${html(Q('#saNumber').textContent)} · ${html(d.contract_date)} · ${html(d.salesperson)} · ${html(d.location)}</p><h2>Customer</h2><p><strong>Buyer 1:</strong> ${html([d.customer.first_name,d.customer.last_name].filter(Boolean).join(' '))} · ${html(d.customer.phone)} · ${html(d.customer.email)}</p>${(d.customer.secondary_first_name||d.customer.secondary_last_name||d.customer.secondary_phone)?`<p><strong>${d.customer.secondary_first_name||d.customer.secondary_last_name?'Buyer 2:':'Other phone:'}</strong> ${html([d.customer.secondary_first_name,d.customer.secondary_last_name].filter(Boolean).join(' '))} ${html(d.customer.secondary_phone)}</p>`:''}<p>${html([d.customer.street,d.customer.city,d.customer.state,d.customer.zip].filter(Boolean).join(', '))}</p><h2>Spa configuration</h2><p>${html(Object.entries(d.spa).filter(([,v])=>v).map(([k,v])=>k+': '+v).join('\n'))}</p><h2 style="margin-bottom:4px">Spa MSRP / HTFO list price: ${money(d.msrp)}</h2>${d.discount>0?`<p>Approved discounted spa price: <strong>${money(d.msrp-d.discount)}</strong></p>`:""}<table><thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Amount</th></tr></thead><tbody><tr><td>Spa MSRP</td><td>1</td><td>${money(d.msrp)}</td><td>${money(d.msrp)}</td></tr>${d.manual_discount>0?`<tr><td>Negotiated discount</td><td></td><td></td><td>${money(-d.manual_discount)}</td></tr>`:""}${d.promo_code?`<tr><td>Duck Bucks (${html(d.promo_code)})</td><td></td><td></td><td>${money(-d.promo_discount)}</td></tr>`:""}${d.discount>0?`<tr><td>Discounted spa sale price</td><td></td><td></td><td>${money(d.msrp-d.discount)}</td></tr>`:""}${d.items.map(x=>`<tr><td>${html(x.description)}</td><td>${x.quantity}</td><td>${money(x.unit_price)}</td><td>${money(x.unit_price*x.quantity)}</td></tr>`).join('')}</tbody></table><p>Subtotal: ${money(t.subtotal)}\nSales tax (${d.tax_rate/100}%): ${money(t.tax)}\nTotal: ${money(t.total)}\nPayments recorded: ${money(t.paid)}\nBalance: ${money(t.balance)}</p><h2>Payment records</h2><p>${html(d.payments.map(x=>x.date+' · '+x.method+' · '+money(x.amount)+' · '+x.reference).join('\n')||'None')}</p><p>Financing bank: ${html(d.finance.bank||'None')} · Amount: ${money(d.finance.amount)} · Agreements completed: ${d.finance.complete?'Yes':'No'}\nUnfunded financing: ${money(t.outstanding)}</p><h2>Notes</h2><p>${html(d.notes)}</p><p>This draft has no signatures or finalized terms. Delivery and removal are performed in-house. No payment is processed by this document.</p>`;dialog.close();window.print();dialog.showModal()};
})();