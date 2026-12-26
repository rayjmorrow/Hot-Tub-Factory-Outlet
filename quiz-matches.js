(()=>{
window.HTFOQuizMatches=function(people,features=[],goals=[]){
 const target=document.querySelector('[data-quiz-matches]');if(!target)return;
 const size=people?.startsWith('1')?[1,2]:people?.startsWith('3')?[3,4]:people?.startsWith('5')?[5,6]:[7,20];
 const wantsL=features.includes('Lounger'),wantsP=features.includes('110V plug and play');
 const matches=(window.HTFOModels||[]).flatMap(m=>{
  const n=m.spec.Seats.match(/\d+/g);if(!n)return [];const max=Number(n[n.length-1]),min=Number(n[0]);if(max<size[0]||min>size[1])return [];
  const l=/^(?:Yes|[1-9])/.test(m.spec.Loungers),p=/\b(?:110|120)V/i.test(m.spec.Voltage);
  if(wantsL&&!l||wantsP&&!p)return [];
  let score=10;const reason=[m.spec.Seats+' seats'];if(wantsL){score+=5;reason.push('lounger available')}if(wantsP){score+=5;reason.push('120V-capable; verify setup')}
  if(goals.includes('Entertaining')||goals.includes('Family time'))score+=Math.min(max-size[0],3);
  return [{m,score,reason}];
 }).sort((a,b)=>b.score-a.score);
 const result=[];for(const x of matches){if(!result.some(y=>y.m.brand===x.m.brand&&y.m.series===x.m.series)&&result.length<3)result.push(x)}
 target.replaceChildren();const h=document.createElement('h3');h.textContent=result.length?'Start with these matching series':'Let HTFO help find the right model';target.append(h);
 if(!result.length){const p=document.createElement('p');p.textContent='We could not confirm a catalog match for every selected seating, lounger and electrical requirement. An HTFO specialist can help verify options.';target.append(p);return}
 for(const x of result){const p=document.createElement('p'),a=document.createElement('a');a.href=x.m.url;a.target='_blank';a.rel='noopener';a.textContent=x.m.brand+' · '+x.m.series+' (example: '+x.m.model+')';p.append(a,document.createTextNode(' — '+x.reason.join(', ')));target.append(p)}
 const p=document.createElement('small');p.textContent='These are confirmed seating and selected layout/electrical matches, not a full recommendation. HTFO will review your therapy, care, energy, installation, budget and other preferences with you.';target.append(p)
};
})();
