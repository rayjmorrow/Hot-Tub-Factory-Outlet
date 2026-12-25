(()=>{
window.HTFOQuizMatches=function(people){
 const target=document.querySelector('[data-quiz-matches]');if(!target)return;
 const size=people?.startsWith('1')?[1,2]:people?.startsWith('3')?[3,4]:people?.startsWith('5')?[5,6]:[7,20];
 const matches=(window.HTFOModels||[]).filter(m=>{const n=m.spec.Seats.match(/\d+/g);if(!n)return false;const max=Number(n[n.length-1]),min=Number(n[0]);return max>=size[0]&&min<=size[1]});
 const result=[];for(const m of matches){if(!result.some(x=>x.brand===m.brand&&x.series===m.series)&&result.length<3)result.push(m)}
 target.replaceChildren();const h=document.createElement('h3');h.textContent=result.length?'Start with these matching series':'Let HTFO help confirm the right size';target.append(h);
 if(!result.length){const p=document.createElement('p');p.textContent='We will check your seating and site needs before recommending a model.';target.append(p);return}
 for(const m of result){const p=document.createElement('p'),a=document.createElement('a');a.href=m.url;a.target='_blank';a.rel='noopener';a.textContent=m.brand+' · '+m.series+' (example: '+m.model+')';p.append(a);target.append(p)}const p=document.createElement('small');p.textContent='Based on confirmed seating capacity only; our specialist will also consider your other answers, budget and installation needs.';target.append(p)
};
})();
