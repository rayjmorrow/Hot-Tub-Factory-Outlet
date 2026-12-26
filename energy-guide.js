(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else{root.HTFOEnergy=api;document.addEventListener('DOMContentLoaded',()=>api.bind(document))}})(typeof window==='undefined'?null:window,function(){
'use strict';
function calculate({price,kwh,rate,years,finance=0}){
  const inputs=[price,kwh,rate,years,finance];
  if(inputs.some(x=>typeof x!=='number'||!Number.isFinite(x)||x<0)||years<1)return null;
  const monthly=kwh*rate,annual=monthly*12,electric=annual*years,total=price+finance+electric;
  if(![monthly,annual,electric,total].every(Number.isFinite))return null;
  return {price,finance,monthly,annual,electric,total};
}
const currency=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0}).format(n);
const precise=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n);
function bind(doc){
 const form=doc.querySelector('#ownership-compare');
 if(form){
  const field=id=>doc.getElementById(id);const value=id=>Number(field(id).value);
  const write=(id,t)=>field(id).textContent=t;
  const bar=(id,r,largest)=>{const p=field(id);for(const [name,n] of [['cost',r.price],['finance',r.finance],['power',r.electric]])p.querySelector('.eg-'+name).style.width=largest?100*n/largest+'%':'0%'};
  const compare=()=>{
    if(!form.checkValidity()){write('ownership-summary','Enter valid values to compare.');field('ownership-results').hidden=true;return}
    const rate=value('comparison-rate'),years=value('ownership-years');
    const a=calculate({price:value('a-price'),kwh:value('a-kwh'),rate,years,finance:value('a-finance')});
    const b=calculate({price:value('b-price'),kwh:value('b-kwh'),rate,years,finance:value('b-finance')});
    if(!a||!b){write('ownership-summary','Enter valid numbers.');field('ownership-results').hidden=true;return}
    field('ownership-results').hidden=false;
    write('a-total',currency(a.total));write('b-total',currency(b.total));
    write('a-monthly',precise(a.monthly));write('b-monthly',precise(b.monthly));
    write('a-annual',precise(a.annual));write('b-annual',precise(b.annual));
    write('a-electric',currency(a.electric));write('b-electric',currency(b.electric));
    const big=Math.max(a.total,b.total);bar('a-bar',a,big);bar('b-bar',b,big);
    const difference=a.total-b.total;
    write('ownership-summary',Math.abs(difference)<.005?'Both scenarios have the same estimated combined cost.':(difference>0?'Scenario B':'Scenario A')+' is '+currency(Math.abs(difference))+' lower over '+years+' '+(years===1?'year':'years')+' in this example.');
    const higherInitial=(b.price+b.finance)-(a.price+a.finance),annualSavings=a.annual-b.annual;
    write('ownership-break-even',higherInitial>0&&annualSavings>0?'Scenario B’s higher purchase and financing cost is offset by projected electricity savings after approximately '+(higherInitial/annualSavings).toFixed(1)+' years under these assumptions.':higherInitial<0&&annualSavings<0?'Scenario A’s higher purchase and financing cost is offset by projected electricity savings after approximately '+(higherInitial/annualSavings).toFixed(1)+' years under these assumptions.':'Actual model performance, financing and all other ownership costs can change the result.');
  };
  form.addEventListener('input',compare);form.addEventListener('submit',e=>{e.preventDefault();compare()});
  form.addEventListener('reset',()=>setTimeout(compare,0));compare();
 }
 const quick=doc.querySelector('#energy-estimate');
 if(quick){const o=doc.getElementById('energy-cost'),k=doc.getElementById('monthly-kwh'),r=doc.getElementById('electric-rate');const update=()=>{if(!quick.checkValidity()){o.textContent='Enter valid values.';return}const result=calculate({price:0,kwh:Number(k.value),rate:Number(r.value),years:1});o.textContent=result?'Estimated monthly: '+precise(result.monthly)+' · Annual: '+precise(result.annual):'Enter valid values.'};quick.addEventListener('input',update);quick.addEventListener('submit',e=>{e.preventDefault();update()});update();}
}
return {calculate,bind};
});
