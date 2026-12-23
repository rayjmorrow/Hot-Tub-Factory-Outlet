(() => {
  if (document.getElementById('vincentHelper')) return;
  const fieldMode = location.pathname === '/field';
  const helper = document.createElement('aside');
  helper.id = 'vincentHelper';
  helper.className = 'vincent-helper';
  helper.setAttribute('aria-label', 'Vincent assistant shortcut');
  helper.innerHTML = `
    <section class="vincent-helper-panel" id="vincentHelperPanel" hidden aria-labelledby="vincentHelperTitle">
      <div class="vincent-helper-panel-head">
        <strong id="vincentHelperTitle">${fieldMode ? "Vincent · Delivery guide" : "Vincent · Service guide"}</strong>
        <button type="button" class="vincent-helper-close" aria-label="Close Vincent panel">×</button>
      </div>
      <p id="vincentGuideIntro">${fieldMode ? "Open a delivery first, then Vincent can clarify each step. Missing items can be marked owed or backordered so the office can follow up." : "I can walk you through the service call in this screen. You stay in control of each entry and the final save."}</p>
      <div id="vincentGuide" hidden>
        <div class="vincent-guide-progress" id="vincentGuideProgress"></div>
        <h3 id="vincentGuideTitle"></h3>
        <p id="vincentGuideText"></p>
        <div class="vincent-guide-actions">
          <button type="button" class="vincent-helper-open" id="vincentGuideStart">${fieldMode ? "Guide this delivery" : "Start a service call"}</button>
          <button type="button" class="vincent-helper-open" id="vincentGuidePoint" hidden>Point me to this part</button>
          <div class="vincent-guide-nav" id="vincentGuideNav" hidden>
            <button type="button" class="vincent-guide-secondary" id="vincentGuideBack">Back</button>
            <button type="button" class="vincent-helper-open" id="vincentGuideNext">Next step</button>
          </div>
        </div>
      </div>
      <button type="button" class="vincent-guide-restart" id="vincentGuideRestart" hidden>Start over</button>
      <a class="vincent-helper-open vincent-helper-vega" href="https://vega-os.onrender.com/" target="_blank" rel="noopener noreferrer">Open Vincent chat in Vega</a>
      <small id="vincentHelperStatus">The guide points to the existing CRM fields. It does not save, schedule or send anything for you.</small>
    </section>
    <button type="button" class="vincent-helper-launch" aria-label="Ask Vincent for help" aria-expanded="false" aria-controls="vincentHelperPanel">
      <img src="assets/vincent-helper.webp" alt="" width="62" height="82">
      <span class="vincent-helper-label">Need a hand?</span>
    </button>`;
  document.body.append(helper);
  const launch = helper.querySelector('.vincent-helper-launch');
  const panel = helper.querySelector('.vincent-helper-panel');
  const close = helper.querySelector('.vincent-helper-close');
  const guide = fieldMode ? [
    {title:'Review the site and loadout',text:'Before leaving the shop, read the office notes. Make sure the truck has any listed gear, such as ramps or PVC pipe. If notes are blank or unclear, call Rick before leaving.',target:'#deliveryPreflightNotes'},
    {title:'Get to the right home',text:'Check the customer name and address in the delivery card. Use the map button if you need directions.',target:'.delivery-step[data-dstep="2"] .wizard-card'},
    {title:'Match the spa',text:'Make sure this is the right spa, then enter the serial number from its label. Stop and report it if the spa is wrong.',target:'#deliverySerial'},
    {title:'Check every included item',text:'Choose Delivered, Owed, or Backordered for each item. If the chem kit or anything else is missing, mark it owed or backordered and add the note. You can continue; the office will see what is still due.',target:'#deliveryItemChecklist'},
    {title:'Record damage or missing items',text:'Look over the spa and the customer’s property. Choose the right answer and leave clear notes for the office.',target:'#deliveryNotes'},
    {title:'Take the delivery photo',text:'Take a clear picture of the spa in place. Wait for PHOTO STORED before continuing.',target:'#deliveryProofFile'},
    {title:'Take the happy picture',text:'Ask the customer to stand beside the new spa and take the photo. Wait for PHOTO STORED.',target:'#deliveryHappyFile'},
    {title:'Let the customer review',text:'Hand the phone to the customer and let them check the delivery details.',target:'#deliveryCustomerReviewed'},
    {title:'Confirm delivered and owed items',text:'The customer acknowledges what arrived and what remains owed or backordered.',target:'#deliveryAcceptance'},
    {title:'Get the customer signature',text:'Have the customer sign with a finger, then tap ACCEPT SIGNATURE and confirm it says SIGNATURE ACCEPTED.',target:'#deliverySignature'},
    {title:'Finish the delivery',text:'Check that every item is green. If an item is owed or backordered, the CRM keeps it visible for office follow-up. Tap COMPLETE DELIVERY only after the customer steps are done.',target:'#completeDelivery'}
  ] : [
    {title:'Find and select the customer',text:'Search by name, phone, email or address. Select the matching customer and confirm it is the right person before continuing.',target:'#workCustomerSearch'},
    {title:'Check payment authorization',text:'Use the Payment Method box. Send the card authorization by text or email, or use cash/check only when it has manager approval. If authorization is pending, keep the appointment tentative.',target:'#workCardAuthDeliveryChannel'},
    {title:'Describe the problem',text:'Enter the customer’s description, choose their spa or equipment if known, and mark warranty only when the customer reports it may apply.',target:'#workDescription'},
    {title:'Choose the time and tech',text:'Set the proposed appointment time and assign the technician. Add priority and internal notes when useful.',target:'#workForm [name="scheduled_start"]'},
    {title:'Review before creating',text:'Read the customer, problem, equipment and appointment details back. Rick creates the work order when everything is correct.',target:'#saveWork'}
  ];
  let step=-1, highlighted=null;
  const introText='I can walk you through the service call in this screen. You stay in control of each entry and the final save.';
  const setOpen = (open) => { panel.hidden = !open; launch.setAttribute('aria-expanded', String(open)); };
  function clearHighlight(){if(highlighted){highlighted.classList.remove('vincent-highlight');highlighted=null;}}
  function paint(){
    const active=step>=0&&step<guide.length;
    const done=step===guide.length;
    helper.querySelector('#vincentGuide').hidden=false;
    helper.querySelector('#vincentGuideIntro').hidden=active;
    helper.querySelector('#vincentGuideIntro').textContent=done?'Nice work. You completed the service-call walkthrough. The work order is ready for Rick to review and create.':introText;
    helper.querySelector('#vincentGuideStart').hidden=active||done;
    helper.querySelector('#vincentGuidePoint').hidden=!active;
    helper.querySelector('#vincentGuideNav').hidden=!active||fieldMode;
    helper.querySelector('#vincentGuideRestart').hidden=!done;
    if(active){
      helper.querySelector('#vincentGuideProgress').textContent='Step '+(step+1)+' of '+guide.length;
      helper.querySelector('#vincentGuideTitle').textContent=guide[step].title;
      helper.querySelector('#vincentGuideText').textContent=guide[step].text;
      helper.querySelector('#vincentGuideBack').disabled=step===0;
      helper.querySelector('#vincentGuideNext').textContent=step===guide.length-1?'Finish guide':'Next step';
    }else if(done){
      helper.querySelector('#vincentGuideTitle').textContent='Service call walkthrough complete';
      helper.querySelector('#vincentGuideText').textContent='Review the form, then Rick can create the work order.';
    }else{
      helper.querySelector('#vincentGuideTitle').textContent='';
      helper.querySelector('#vincentGuideText').textContent='';
    }
  }
  launch.addEventListener('click', () => { setOpen(panel.hidden); if(!panel.hidden)paint(); });
  close.addEventListener('click', () => { setOpen(false); launch.focus(); });
  helper.querySelector('#vincentGuideStart').addEventListener('click', () => {
    if(fieldMode){const label=document.querySelector('#deliveryStepLabel');if(!label){helper.querySelector('#vincentHelperStatus').textContent='Open a delivery from your list first. Vincent will be ready when its checklist is open.';return;}const match=label.textContent.match(/STEP\s+(\d+)/i);step=Math.max(0,Math.min(guide.length-1,Number(match?.[1]||1)-1));paint();pointToStep();return;}
    const schedule=document.querySelector('[data-view="schedule"]');
    if(schedule)schedule.click();
    window.setTimeout(()=>{
      const button=document.getElementById('newWorkOrderBtn');
      if(button&&!button.hidden)button.click();
      step=0;paint();pointToStep();
    },80);
  });
  function pointToStep(){
    clearHighlight();
    const target=document.querySelector(guide[step]?.target||'');
    if(!target||target.hidden)return;
    target.scrollIntoView({behavior:'smooth',block:'center'});
    target.classList.add('vincent-highlight');highlighted=target;
  }
  helper.querySelector('#vincentGuidePoint').addEventListener('click',pointToStep);
  helper.querySelector('#vincentGuideBack').addEventListener('click',()=>{if(step>0){step--;paint();pointToStep();}});
  helper.querySelector('#vincentGuideNext').addEventListener('click',()=>{
    clearHighlight();
    if(step>=guide.length-1){step=guide.length;paint();return;}
    step++;paint();pointToStep();
  });
  helper.querySelector('#vincentGuideRestart').addEventListener('click',()=>{clearHighlight();step=-1;paint();});
  helper.querySelector('.vincent-helper-vega').addEventListener('click', async (event) => {
    event.preventDefault();
    const token=sessionStorage.getItem('htfoServiceToken')||'';
    if(!token){window.location.assign('/');return;}
    const button=event.currentTarget;
    const handoff=window.open('about:blank','_blank');
    if(!handoff){helper.querySelector('#vincentHelperStatus').textContent='Allow pop-ups for Operations to open Vincent.';return;}
    handoff.opener=null;
    button.textContent='Opening Vincent…';button.setAttribute('aria-disabled','true');
    try{
      const response=await fetch('/api/service/auth/vega-sso/issue',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'}});
      const data=await response.json().catch(()=>({}));
      if(!response.ok||!data.url)throw new Error(data.error||'Could not open Vincent.');
      handoff.location.href=data.url;
    }catch(error){
      handoff.close();
      helper.querySelector('#vincentHelperStatus').textContent=error.message;
    }finally{
      button.textContent='Open Vincent chat in Vega';button.removeAttribute('aria-disabled');
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !panel.hidden) { clearHighlight();setOpen(false); launch.focus(); }
  });
  document.addEventListener('focusin', (event) => {
    if (event.target.matches('input, textarea, select')) helper.classList.add('vincent-helper-editing');
  });
  document.addEventListener('focusout', (event) => {
    if (event.target.matches('input, textarea, select')) {
      window.setTimeout(() => {
        if (!document.activeElement?.matches('input, textarea, select')) helper.classList.remove('vincent-helper-editing');
      }, 0);
    }
  });
  paint();
})();