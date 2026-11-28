// Website inquiries go directly to HTFO's existing email intake.
// Acknowledgment means the request was accepted, not that a voucher was sent.
(function(){
  'use strict';
  async function submit(options){
    const lead=JSON.parse(options.body||'{}');
    const fields={};
    for(const [key,value] of Object.entries(lead)){
      if(!key.startsWith('_')) fields[key]=typeof value==='object'?JSON.stringify(value):String(value??'');
    }
    fields._subject='HTFO website inquiry: '+String(lead.source||'Website').replace(/[\r\n]/g,' ').slice(0,120);
    fields._template='table';
    fields._captcha='false';
    if(lead.email) fields._replyto=String(lead.email);
    const response=await fetch('https://formsubmit.co/ajax/ray@hottubfactoryoutlet.com',{
      method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},
      body:JSON.stringify(fields),signal:AbortSignal.timeout(45000)
    });
    const result=await response.json().catch(()=>({}));
    if(!response.ok||!(result.success===true||result.success==='true')){
      throw new Error('We could not confirm receipt. Please call 412-326-0361 before trying again.');
    }
    document.dispatchEvent(new CustomEvent('htfo:lead-received'));
    return {ok:true,json:async()=>({ok:true,saved:true})};
  }
  window.HTFOWebsiteLeads={submit};
})();
