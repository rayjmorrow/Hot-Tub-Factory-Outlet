(()=>{
const esc=s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const slug=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const vita={
'Duet':'duet-small-couples-2-person-hot-tub','Image':'image-small-couples-4-person-hot-tub','Voeux':'voeux-medium-family-5-person-hot-tub',
'Trio':'trio-small-couple-3-person-hot-tub','Joli':'joli-small-couples-4-person-hot-tub','Prestige':'prestige-medium-family-6-person-hot-tub',
'Envie':'envie-large-family-6-person-hot-tub','Salon':'salon-large-family-5-person-hot-tub','Grand':'grand-large-family-7-person-hot-tub',
'Cabaret':'cabaret-large-family-7-person-hot-tub','Riviera':'riviera-large-family-7-person-hot-tub','Vivre':'vivre-large-family-6-person-hot-tub',
'Rendezvous':'rendezvous-large-family-7-person-hot-tub','Mystique':'mystique-large-family-7-person-hot-tub'
};
const cal={
'Aloha':['patio-plus','aloha-pz-614l'],'Balboa':['patio-plus','balboa-pz-516l'],'Kona':['patio-plus','kona-pz-519l'],'Hawaiian':['patio-plus','hawaiian-pz-620l'],'Maui':['patio-plus','maui-pz-620b'],
'Balboa Plus':['patio-plus','balboa-plus-ppz-524l'],'Kona Plus':['patio-plus','kona-plus-ppz-533l'],'Hawaiian Plus':['patio-plus','hawaiian-plus-ppz-634l'],'Maui Plus':['patio-plus','maui-plus-ppz-634b'],'Pacifica Plus':['patio-plus','pacifica-plus-ppz-743l'],'Tropical Plus':['patio-plus','tropical-plus-ppz-743b'],'Atlantic Plus':['patio-plus','atlantic-plus-ppz-843l'],'Bel Air Plus':['patio-plus','bel-air-plus-ppz-843b'],
'Costa':['escape','costa-ec-767l'],'Baja':['escape','baja-ec-767b'],'Avalon':['escape','avalon-ec-867l'],'Cancun':['escape','cancun-ec-867b'],'Atlantic':['escape','atlantic-ec-851l'],'Bel Air':['escape','belair-ec-851b'],'Malibu':['escape','malibu-ec-867dl'],
'Atlantic X':['escape-x-series','atlantic-x-series-ec-851lx'],'Bel Air X':['escape-x-series','belair-x-series-ec-851bx'],'Avalon X':['escape-x-series','avalon-x-series-ec-867lx'],'Cancun X':['escape-x-series','cancun-x-series-ec-867bx'],'Malibu X':['escape-x-series','malibu-x-series-ec-867dlx'],
'Arcata':['platinum','arcata-pl-760l'],'Pismo':['platinum','pismo-pl-760b'],'Avila':['platinum','avila-pl-860l'],'Ventura':['platinum','ventura-pl-860b'],
'El Grande':['deck','el-grande-ec-1166ex'],'Newporter':['deck','newporter-ec-1148lx']
};
function manufacturerUrl(brand,model){
 if(brand==='American Whirlpool') return `https://americanwhirlpool.com/product/american-whirlpool-${encodeURIComponent(model)}-spa/`;
 if(brand==='Vita Spa') return vita[model]?`https://vitaspa.com/product/${vita[model]}/`:`https://vitaspa.com/?s=${encodeURIComponent(model)}`;
 if(brand==='Cal Spas'){const x=cal[model];return x?`https://www.calspas.com/hot-tubs-spas-for-sale/${x[0]}/${x[1]}`:`https://www.calspas.com/view-all-spas`}
 if(brand==='AquaSolus') return `https://aquasolus.com/us/hot-tubs/${slug(model)}-hot-tub/`;
 if(brand==='Innova Spas'){let m=model.replace(/\s+(110V|220V)$/i,'');return `https://innovaspa.com/en_us/product/${slug(m)}`}
 if(brand==='Eco Spas'){
   const m=String(model||'').toUpperCase().match(/^E([1-6])/);
   return m?`https://ecospas.com/products/our-spas/e${m[1]}`:'https://ecospas.com/products/our-spas/';
 }
 return '#';
}
function awSeries(model){const n=String(model||'');if(n.startsWith('1'))return ['100 Series','Approachable American Whirlpool ownership with the essentials.'];if(n.startsWith('2'))return ['200 Series','A step up in performance and therapy choices.'];if(n.startsWith('4'))return ['400 Series','More performance and features for frequent spa users.'];return ['800 Series','Premium hydrotherapy and flagship-level configurations.']}
function awLocalHtml(model){const s=awSeries(model),img=`assets/hot-tubs/american-whirlpool/${slug(model)}.webp`;return `<div class="aw-local"><div class="aw-photo"><img src="${img}" alt="American Whirlpool ${esc(model)} spa"></div><div class="aw-copy"><span class="aw-kicker">American Whirlpool · ${s[0]}</span><h2>American Whirlpool ${esc(model)}</h2><p>${s[1]}</p><div class="aw-points"><div><b>Physician Designed Zone Therapy®</b><span>Targeted hydrotherapy is a hallmark of American Whirlpool seating and jet placement.</span></div><div><b>Northern Exposure® insulation</b><span>Built around four-season efficiency and cold-weather ownership.</span></div><div><b>Comfort-focused seating</b><span>Designed for everyday soaking, relaxation and therapy.</span></div></div><p class="aw-note">You’re still on Hot Tub Factory Outlet. Use the buttons above for HTFO pricing, the spa quiz, or the manufacturer’s full technical page.</p></div></div>`}
function buttonHtml(brand,model){return `<div class="model-actions"><button type="button" class="explore-spa" onclick="SpaExplorer.open('${esc(brand)}','${esc(model)}')">Explore This Spa →</button></div>`}
function loadLeadCapture(){return new Promise((resolve,reject)=>{if(window.HTFOLead)return resolve();let s=document.querySelector('script[data-htfo-lead]');if(s){s.addEventListener('load',resolve,{once:true});return}s=document.createElement('script');s.src='lead-capture.js?v=20261225-1';s.dataset.htfoLead='1';s.onload=resolve;s.onerror=reject;document.head.appendChild(s)})}
async function quickLead(brand,model){try{await loadLeadCapture();window.HTFOLead.open({source:'HTFO Spa Explorer Price Request',brand,model,title:`Get the HTFO price on ${model}`,subtitle:`Ask about pricing, availability, delivery timing or financing for the ${brand} ${model}.`})}catch(e){location.href=`spa-quiz.html?brand=${encodeURIComponent(brand)}&model=${encodeURIComponent(model)}`}}
function open(brand,model){const found=(window.HTFOModels||[]).find(x=>x.brand===brand&&x.model===model);location.href=found?.url||('/models/'+slug(brand)+'-'+slug(model)+'.html')}
function close(){}
window.SpaExplorer={open,close,buttonHtml,manufacturerUrl,quickLead};
})();