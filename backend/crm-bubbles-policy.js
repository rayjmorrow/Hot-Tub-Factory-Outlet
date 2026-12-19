export const emailOf = value => String(value||'').trim().toLowerCase();
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const stoppedStages = ['Two Way Conversation','Appointment Set','Showroom Visit','Quoted','Won','Lost'];

export function settings(env=process.env){
 const mode=['test','enabled'].includes(env.CRM_BUBBLES_MODE)?env.CRM_BUBBLES_MODE:'paused';
 const addresses=new Set(String(env.CRM_BUBBLES_TEST_EMAILS||'').split(',').map(emailOf).filter(Boolean));
 const sender=emailOf(env.CRM_BUBBLES_FROM_EMAIL);
 const postal=String(env.CRM_BUBBLES_POSTAL_ADDRESS||'').trim();
 const cutover=Date.parse(env.CRM_BUBBLES_CUTOVER_AT||'');
 let origin;
 try { const u=new URL(env.CRM_BUBBLES_ORIGIN||'https://htfo-service-operations.onrender.com'); if(u.protocol==='https:'&&!u.username&&!u.password)origin=u.origin; }catch{}
 const safe=validEmail(sender)&&postal&&origin;
 const enabled=mode==='enabled'&&safe&&env.CRM_BUBBLES_GHL_DISABLED==='true'&&Number.isFinite(cutover);
 const test=mode==='test'&&safe&&addresses.size>0&&addresses.size<=5;
 return {mode:enabled?'enabled':test?'test':'paused',addresses,sender,postal,origin,cutover};
}
export function enrollmentAllowed(lead,cfg){
 const address=emailOf(lead.email);
 if(!validEmail(address)||!Array.isArray(lead.tags)||!lead.tags.includes('website-lead'))return false;
 if(cfg.mode==='test')return cfg.addresses.has(address);
 // Do not backfill the imported database. Only authenticated new website submissions
 // arriving after the verified HighLevel cutover can enter the live sequence.
 return cfg.mode==='enabled'&&Number.isFinite(cfg.cutover)&&Date.parse(lead.received_at)>=cfg.cutover;
}
export function shouldStop(lead){
 const stage=String(lead.pipeline_stage||'').toLowerCase();
 return Boolean(lead.deleted_at)||stoppedStages.some(x=>x.toLowerCase()===stage)||
  /^(two.?way|appointment|showroom|quoted|won|lost|sold)/.test(stage)||
  ['customer','won','lost'].includes(String(lead.lifecycle_stage||'').toLowerCase());
}
