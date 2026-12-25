(function(){
'use strict';
if(window.HTFOTrack)return;
const ads='AW-449611837',ga='G-0QYM8K61XX',lead=ads+'/3OsCCOGliMgaEL2QstYB';
window.dataLayer=window.dataLayer||[];
window.gtag=window.gtag||function(){window.dataLayer.push(arguments)};
gtag('js',new Date());gtag('config',ads);gtag('config',ga);
const script=document.createElement('script');script.async=true;script.src='https://www.googletagmanager.com/gtag/js?id='+ads;document.head.appendChild(script);
const once=new Set();
function event(name,opts={}){if(opts.once&&once.has(name))return;if(opts.once)once.add(name);gtag('event',name,{send_to:ga,page_path:location.pathname});if(opts.lead)gtag('event','conversion',{send_to:lead});}
window.HTFOTrack={event,ads,ga};
document.addEventListener('click',e=>{if(e.target.closest?.('a[href^="tel:"]'))event('click_to_call')});
function openPrice(el){const opts={source:'HTFO Website: '+location.pathname,brand:el?.dataset.brand||'',model:el?.dataset.model||'',title:el?.dataset.model?'Get the HTFO price on '+el.dataset.model:"Get today's price"};if(window.HTFOLead)return HTFOLead.open(opts);location.href='/spa-quiz.html'+(opts.model?'?brand='+encodeURIComponent(opts.brand)+'&model='+encodeURIComponent(opts.model):'');}
document.addEventListener('click',e=>{const el=e.target.closest?.('[data-htfo-price]');if(el){e.preventDefault();openPrice(el)}});
document.addEventListener('DOMContentLoaded',()=>{
 if(document.body.dataset.htfoSticky!=='true')return;
 const bar=document.createElement('div');bar.className='htfo-mobile-bar';bar.setAttribute('aria-label','Quick contact');bar.innerHTML='<a href="tel:4123260361">Call 412-326-0361</a><button type="button" data-htfo-price>Get Price</button>';document.body.append(bar);
});
})();
