(()=>{
 const root=document.createElement('dialog'),path='/crm/v1/specialty-drafts';
 root.id='specialty';
 document.body.append(root);
 root.innerHTML=`<style>
 #specialty{border:0;border-radius:16px;width:min(960px,94vw);max-height:92dvh;color:#113451;padding:22px;box-sizing:border-box}
 #specialty::backdrop{background:#08264299}
 #specialty .fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr));gap:10px;margin:10px 0}
 #specialty .fields label{min-width:0} #specialty label{font-size:13px;font-weight:600;display:block}
 #specialty :is(input,select,textarea){box-sizing:border-box;width:100%;padding:9px;border:1px solid #aac3d4;border-radius:6px;font:inherit;background:white;color:#123}
 #specialty input[type=checkbox]{width:auto}
 #specialty article{padding:12px;background:#eef6fb;margin-bottom:10px;border-radius:10px}
 #specialty output{display:block;padding:15px;background:#092d50;color:white;border-radius:8px;margin:12px 0}
 #specialty [hidden]{display:none!important}
 #specialty footer{position:sticky;bottom:0;background:white;padding:10px 0}
 </style>
 <button type="button" class="btn secondary" style="float:right" id="closeSpecial">Close</button>
 <h2>Outdoor kitchens & saunas</h2>
 <p>Draft only · Signing and payments are unavailable here.</p>
 <div id="chooser"><button class="btn primary">+ Outdoor kitchen</button> <button class="btn primary">+ Sauna</button>
 <h3>Recent drafts</h3><div id="recent"></div></div>
 <form hidden><h3></h3>
 <div class="fields">
 <label>Customer name<input name="name" required></label><label>Mobile<input name="phone" type="tel"></label>
 <label>Email<input type="email" name="email"></label><label>Site address<input name="address"></label>
 <label>Showroom<select name="store" required><option value="">Choose showroom</option><option>Monroeville</option><option>Wexford</option></select></label>
 <label>Salesperson<input name="seller"></label></div>
 <h3>Products & services</h3><div id="lines"></div>
 <button type="button" class="btn secondary" id="addSpecial">+ Add item</button>
 <datalist id="specialBrands"></datalist>
 <div class="fields"><label>Tax rate (%)<input type="number" name="rate" value="7" step=".01" min="0" max="15" required></label>
 <label>Fulfillment<select name="fulfillment"><option>To be confirmed</option><option>Pickup</option><option>Delivery</option><option>Delivery and assembly</option></select></label><label id="freightField" hidden>Freight ($)<input type="number" name="freight" min="0" max="1000000" step=".01" value="0" inputmode="decimal"><small>Leave at $0 for local delivery. Enter the quoted amount for drop shipping.</small></label></div>
 <label><span id="prompts"></span><textarea rows="3" name="details" maxlength="2000"></textarea></label>
 <label>Included work, exclusions and customer responsibilities<textarea rows="3" name="scope" maxlength="2000"></textarea></label>
 <output></output>
 <footer><button type="submit" class="btn primary">Save draft</button> <button type="button" class="btn secondary" id="backSpecial">All drafts</button> <span role="status"></span></footer></form>`;
 const Q=s=>root.querySelector(s),form=Q('form'),lines=Q('#lines'),chooser=Q('#chooser'),status=Q('[role=status]');
 const money=n=>(n/100).toLocaleString('en-US',{style:'currency',currency:'USD'}),cents=v=>Math.round(Number(v)*100);
 let row,kind,dirty=false,busy=false;
 const discard=()=>!busy&&(!dirty||confirm('Discard unsaved changes?'));
 const saunaModels={
  MAAX:['SR1 · 112001 · 1 person','SR2 · 112002 · 2 people','SL2 · 112014 · 2 people','SL3 · 112003 · 3 people','SL4 · 112004 · 4 people','SX2 · 112015 · Outdoor · 2 people','SX4 · 112016 · Outdoor · 4 people','SX6 · 112017 · Outdoor · 6 people'],
  'Cal Saunas':[...[2,3,4].map(n=>'Solara-'+n+' · Indoor · '+n+' people'),'Solara-Outdoor · Outdoor · 3 people','Cal Aura Red Light Therapy · Accessory','Hemlock Floor Mat · Accessory','Hemlock Backrest · Accessory']
 };
 // Customer-facing dollar amounts only. Never publish dealer costs here.
 // PittsburghSauna.com/cal-saunas/ retail snapshot, 2026-12-12.
 const saunaRetail=new Map([
  ['Cal Saunas|Solara-2',{msrp:5099,sale:3495}],
  ['Cal Saunas|Solara-3',{msrp:5799,sale:3795}],
  ['Cal Saunas|Solara-4',{msrp:6149,sale:4095}],
  ['Cal Saunas|Solara-Outdoor',{msrp:6799,sale:3990}],
  ['Cal Saunas|Cal Aura Red Light Therapy',{msrp:1849,sale:1094}],
  ['Cal Saunas|Hemlock Floor Mat',{msrp:294,sale:174}],
  ['Cal Saunas|Hemlock Backrest',{msrp:139,sale:84}]
 ]);
 function saunaPicker(brand,model,list,price){
  const custom='__manual__';
  const select=(input,label)=>{
   const box=document.createElement('select');
   box.required=true;
   box.setAttribute('aria-label',label);
   input.before(box);
   return box;
  };
  const brands=select(brand,'Sauna brand'),models=select(model,'Sauna model');
  brand.removeAttribute('list');
  brand.placeholder='Enter brand or service';
  model.placeholder='Enter model, SKU or description';
  const manual=(input,show)=>{input.hidden=input.disabled=!show;input.required=show};
  brands.replaceChildren(new Option('Choose brand',''),...Object.keys(saunaModels).map(v=>new Option(v,v)),new Option('Other / service',custom));
  brands.value=!brand.value?'':Object.hasOwn(saunaModels,brand.value)?brand.value:custom;
  function sync(){
   const other=brands.value===custom;
   manual(brand,other);
   const options=saunaModels[brands.value]||[];
   models.replaceChildren(new Option(brands.value?'Choose model':'Choose brand first',''),...options.map(v=>new Option(v,v)),new Option('Other / accessory',custom));
   models.hidden=other;
   models.disabled=other||!brands.value;
   models.value=!model.value?'':options.includes(model.value)?model.value:custom;
   manual(model,other||models.value===custom);
  }
  const note=document.createElement('small');
  price.parentElement.append(note);
  function resetPrices(){
   const key=brand.value+'|'+model.value.split(' · ')[0];
   const retail=saunaRetail.get(key);
   list.value=retail?.msrp??'';
   price.value=retail?.sale??'';
   note.textContent=model.value&&!retail?'Enter verified retail prices manually.':'';
   change();
  }
  brands.onchange=()=>{
   brand.value=brands.value===custom?'':brands.value;
   model.value='';
   sync();resetPrices();
  };
  models.onchange=()=>{
   model.value=models.value===custom?'':models.value;
   manual(model,models.value===custom);resetPrices();
  };
  sync();
 }
 function add(x={}){
  if(lines.children.length>=40)return alert('Maximum 40 items');
  const el=document.createElement('article');
  el.innerHTML=`<div class="fields"><label>Brand / service<input list="specialBrands" required></label><label>Model, SKU or description<input required></label>
  <label>Quantity<input type="number" min="1" max="100" required></label><label>MSRP each ($)<input type="number" step=".01" min="0" max="1000000"></label>
  <label>Selling price each ($)<input type="number" step=".01" min="0" max="1000000" required></label>
  <label><input type="checkbox"> Taxable</label></div><strong></strong> <button type="button" class="btn secondary">Remove</button>`;
  const [brand,model,qty,list,price,taxable]=el.querySelectorAll('input');
  brand.value=x.brand??'';model.value=x.model??'';qty.value=x.qty??1;list.value=x.list?x.list/100:'';price.value=x.price==null?'':x.price/100;taxable.checked=x.taxable??true;
  if(kind==='Sauna')saunaPicker(brand,model,list,price);
  el.read=()=>({brand:brand.value,model:model.value,qty:Number(qty.value),price:cents(price.value),list:cents(list.value),taxable:taxable.checked});
  el.querySelector('button').onclick=()=>{if(lines.children.length===1)return alert('Keep at least one item');el.remove();change()};
  lines.append(el);
 }
 function read(){
  const d=Object.fromEntries(new FormData(form));d.kind=kind;d.rate=cents(d.rate);
  let subtotal=0,base=0;
  d.items=Array.from(lines.children,el=>{const x=el.read(),amount=x.qty*x.price;subtotal+=amount;if(x.taxable)base+=amount;el.querySelector('strong').textContent=money(amount);return x});
  const freight=kind==='Sauna'?cents(d.freight||0):0;
  if(kind==='Sauna')d.freight=freight;
  const tax=Math.round((base+(d.items.some(x=>x.taxable)?freight:0))*d.rate/10000);
  Q('output').textContent='Subtotal '+money(subtotal)+(kind==='Sauna'?'   •   Freight '+money(freight):'')+'   •   Tax '+money(tax)+'   •   Total '+money(subtotal+freight+tax);
  return d;
 }
 function change(){dirty=true;status.textContent='Unsaved changes';read()}
 form.oninput=change;
 Q('#addSpecial').onclick=()=>{add();change()};
 function openDraft(category,r=null){
  row=r;kind=category;dirty=false;form.reset();lines.replaceChildren();chooser.hidden=true;form.hidden=false;
  const sauna=kind==='Sauna',d=r?.document;
  Q('form h3').textContent=kind+' draft'+(r?' #'+r.id:'');
  Q('#specialBrands').replaceChildren(...(sauna?['MAAX']:['Cal Flame','Primo']).map(x=>new Option(x,x)));
  Q('#prompts').textContent=sauna?'Indoor / outdoor, dimensions, capacity, wood, heater, controls and electrical needs':'Island layout, finish, countertop, grill size, fuel type, cutouts and appliance options';
  for(const el of form.elements)if(el.name)el.value=d?(el.name==='rate'?d.rate/100:d[el.name]):el.name==='seller'?(user.name||user.username):el.defaultValue??el.value;
  Q('#freightField').hidden=!sauna;
  form.elements.freight.disabled=!sauna;
  form.elements.freight.value=((d?.freight??0)/100).toFixed(2);
  const fulfillment=form.elements.fulfillment;
  fulfillment.querySelector('[value="Drop ship"]')?.remove();
  if(sauna)fulfillment.add(new Option('Drop ship','Drop ship'));
  fulfillment.value=d?.fulfillment??'To be confirmed';
  (d?.items||[{}]).forEach(add);status.textContent='';read();root.scrollTop=0;
 }
 chooser.querySelectorAll('button').forEach((b,i)=>b.onclick=()=>openDraft(i?'Sauna':'Outdoor kitchen'));
 async function list(){
  dirty=false;row=null;form.hidden=true;chooser.hidden=false;const dest=Q('#recent');dest.textContent='Loading…';
  try{const rows=await api(path);dest.textContent=rows.length?'':'No drafts yet';
   for(const r of rows){const b=document.createElement('button');b.className='btn secondary';b.style.display='block';b.style.marginBottom='8px';b.textContent='#'+r.id+' · '+r.document.kind+' · '+r.document.name+' · '+money(r.document.total);b.onclick=()=>openDraft(r.document.kind,r);dest.append(b)}
  }catch(e){dest.textContent=e.message}
 }
 form.onsubmit=async e=>{
  e.preventDefault();if(busy)return;
  const document=read();busy=true;form.inert=true;status.textContent='Saving…';
  try{row=await api(path,{method:'POST',body:JSON.stringify({document,id:row?.id,version:row?.version})});dirty=false;Q('form h3').textContent=kind+' draft #'+row.id;status.textContent='Saved #'+row.id+' · '+money(row.document.total)}
  catch(e){status.textContent=e.message}finally{busy=false;form.inert=false}
 };
 Q('#backSpecial').onclick=()=>{if(discard())list()};
 Q('#closeSpecial').onclick=()=>{if(discard())root.close()};
 root.oncancel=e=>{if(!discard())e.preventDefault()};
 document.getElementById('specialtyQuick').onclick=()=>{root.showModal();list()};
})();