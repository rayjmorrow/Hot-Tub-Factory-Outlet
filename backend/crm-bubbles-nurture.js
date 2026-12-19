import { randomBytes } from 'node:crypto';
import express from 'express';
import { q, transaction } from './service-db.js';
import { sendTwilioSms, ensureSmsTable } from './crm-routes.js';
import { sendCrmEmailWithGmail } from './crm-gmail-contract-send.js';
import { BUBBLES_STEPS, dueAt, renderBubblesStep } from './crm-bubbles-templates.js';

import { duckBucksMessage, voucherPrintPage } from './crm-duck-bucks.js';
import { emailOf, settings, enrollmentAllowed, shouldStop } from './crm-bubbles-policy.js';
const token = () => randomBytes(24).toString('hex');
export const bubblesRouter = express.Router();
let initialized, running=false, cutoverReconciled=false;

export async function ensureBubblesSchema(){
 if(!initialized)initialized=q(`
 CREATE TABLE IF NOT EXISTS crm_bubbles_enrollments(
   submission_id TEXT PRIMARY KEY REFERENCES crm_website_leads(submission_id) ON DELETE CASCADE,
   email TEXT NOT NULL UNIQUE, mode TEXT NOT NULL CHECK(mode IN ('test','enabled')),
   started_at TIMESTAMPTZ NOT NULL, next_step INTEGER NOT NULL DEFAULT 1,
   next_due TIMESTAMPTZ NOT NULL, status TEXT NOT NULL DEFAULT 'active',
   unsubscribe_token TEXT NOT NULL UNIQUE, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
   last_error TEXT
 );
 CREATE TABLE IF NOT EXISTS crm_bubbles_optouts(email TEXT PRIMARY KEY, opted_out_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE TABLE IF NOT EXISTS crm_bubbles_deliveries(
   submission_id TEXT NOT NULL REFERENCES crm_bubbles_enrollments(submission_id) ON DELETE CASCADE,
   step INTEGER NOT NULL, status TEXT NOT NULL, attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
   sent_at TIMESTAMPTZ, provider_id TEXT, error TEXT, email_message_id BIGINT,
   PRIMARY KEY(submission_id,step)
 );
 CREATE INDEX IF NOT EXISTS idx_bubbles_due ON crm_bubbles_enrollments(mode,status,next_due);
 CREATE TABLE IF NOT EXISTS crm_bubbles_intro_sms(
 submission_id TEXT PRIMARY KEY REFERENCES crm_website_leads(submission_id) ON DELETE CASCADE,
 phone TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
 provider_id TEXT, provider_status TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), UNIQUE(phone,mode));
 CREATE TABLE IF NOT EXISTS crm_bubbles_staff_alerts(
 submission_id TEXT NOT NULL REFERENCES crm_website_leads(submission_id) ON DELETE CASCADE,
 channel TEXT NOT NULL, recipient TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued',
 provider_id TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),PRIMARY KEY(submission_id,channel,recipient));
 `).catch(error=>{initialized=null;throw error});
 return initialized;
}
const normalizedPhone=v=>{const n=String(v||'').replace(/\D/g,'');return n.length===10?'+1'+n:n.length===11&&n[0]==='1'?'+'+n:''};
const testPhone=()=>normalizedPhone(process.env.CRM_BUBBLES_TEST_PHONE);
export async function queueBubblesIntroSms(lead,cfg=settings()){
 const phone=normalizedPhone(lead.phone),p=lead.payload||{};
 if(!phone||!Array.isArray(lead.tags)||!lead.tags.includes('website-lead'))return;
 if(cfg.mode==='test'){
  if(!p.bubbles_internal_test||!cfg.addresses.has(emailOf(lead.email))||phone!==testPhone())return;
 }else if(cfg.mode!=='enabled'||Date.parse(lead.received_at)<cfg.cutover||!(p.smsConsent===true||(p.smsConsent!==false&&lead.tags.includes('quick-lead'))))return;
 await ensureBubblesSchema();
 await q("INSERT INTO crm_bubbles_intro_sms(submission_id,phone,mode) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",[lead.submission_id,phone,cfg.mode]);
}
function staffRecipients(){
 const emails=[...new Set(String(process.env.CRM_BUBBLES_STAFF_EMAILS||'').split(',').map(emailOf).filter(x=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)))].slice(0,5);
 const phones=[...new Set(String(process.env.CRM_BUBBLES_STAFF_PHONES||'').split(',').map(normalizedPhone).filter(Boolean))].slice(0,5);
 return [...emails.map(recipient=>['email',recipient]),...phones.map(recipient=>['sms',recipient])];
}
async function queueStaffAlerts(lead,cfg){
 if(cfg.mode!=='enabled'||!lead.tags?.includes('website-lead')||Date.parse(lead.received_at)<cfg.cutover)return;
 const recipients=staffRecipients();if(!recipients.length)return;
 await ensureBubblesSchema();
 await transaction(async query=>{
  const r=await query(`UPDATE crm_website_leads SET assigned_to=coalesce(nullif(trim(assigned_to),''),'Steve Wiseman'),has_opportunity=true,
   updated_at=NOW() WHERE submission_id=$1 AND deleted_at IS NULL RETURNING assigned_to,received_at`,[lead.submission_id]);
  if(!r.rowCount)return;
  await query(`INSERT INTO crm_tasks(submission_id,title,due_at,assigned_to,created_by)
  SELECT $1,'Respond to new lead within 5 minutes',$2::timestamptz+interval '5 minutes',$3,'Bubbles automation'
  WHERE NOT EXISTS(SELECT 1 FROM crm_tasks WHERE submission_id=$1 AND created_by='Bubbles automation' AND title='Respond to new lead within 5 minutes')`,[lead.submission_id,r.rows[0].received_at,r.rows[0].assigned_to]);
  for(const [channel,recipient] of recipients)await query("INSERT INTO crm_bubbles_staff_alerts(submission_id,channel,recipient) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",[lead.submission_id,channel,recipient]);
 });
}
async function runStaffAlerts(cfg){
 if(cfg.mode!=='enabled')return;
 for(let i=0;i<10;i++){
  if(settings().mode!==cfg.mode)break;
  const m=await transaction(async query=>{
   const r=await query(`SELECT s.*,l.first_name,l.last_name,l.phone,l.email,l.source,l.assigned_to,l.deleted_at
   FROM crm_bubbles_staff_alerts s JOIN crm_website_leads l ON l.submission_id=s.submission_id
   WHERE s.status='queued' ORDER BY s.updated_at LIMIT 1 FOR UPDATE OF s SKIP LOCKED`);
   const row=r.rows[0];if(!row)return null;
   await query("UPDATE crm_bubbles_staff_alerts SET status='sending',updated_at=NOW() WHERE submission_id=$1 AND channel=$2 AND recipient=$3",[row.submission_id,row.channel,row.recipient]);return row;
  });
  if(!m)break;
  const key=[m.submission_id,m.channel,m.recipient];
  try{
   if(m.deleted_at||!staffRecipients().some(([ch,dest])=>ch===m.channel&&dest===m.recipient)){await q("UPDATE crm_bubbles_staff_alerts SET status='suppressed',updated_at=NOW() WHERE submission_id=$1 AND channel=$2 AND recipient=$3",key);continue;}
   const name=[m.first_name,m.last_name].filter(Boolean).join(' ');
   const message=['NEW HTFO LEAD','Name: '+name,'Phone: '+(m.phone||'Not provided'),'Email: '+(m.email||'Not provided'),'Source: '+(m.source||'Website'),'Assigned to: '+(m.assigned_to||'Steve Wiseman')].join('\n');
   const result=m.channel==='sms'?await sendTwilioSms(m.recipient,message):await sendCrmEmailWithGmail({from:cfg.sender,replyTo:cfg.sender,to:m.recipient,subject:'New HTFO Lead - '+name,message,senderName:'Hot Tub Factory Outlet CRM'});
   await q("UPDATE crm_bubbles_staff_alerts SET status='accepted',provider_id=$4,updated_at=NOW() WHERE submission_id=$1 AND channel=$2 AND recipient=$3",[...key,result.sid||result.messageId||null]);
  }catch(e){await q("UPDATE crm_bubbles_staff_alerts SET status='review',updated_at=NOW() WHERE submission_id=$1 AND channel=$2 AND recipient=$3",key).catch(()=>{});console.error('Bubbles staff alert requires review',e.code||e.name);}
 }
}
export async function enrollBubblesLead(lead, cfg=settings()){
 await queueStaffAlerts(lead,cfg).catch(e=>console.error('Bubbles staff alert enrollment failed',e.code||e.name));
 await queueBubblesIntroSms(lead,cfg).catch(e=>console.error('Bubbles SMS enrollment failed',e.code||e.name));
 if(!enrollmentAllowed(lead,cfg))return false;
 await ensureBubblesSchema();
 const address=emailOf(lead.email);
 const now=new Date();
 const r=await q(`INSERT INTO crm_bubbles_enrollments(submission_id,email,mode,started_at,next_due,unsubscribe_token,next_step)
 SELECT $1,$2,$3,$4,$4,$5,$6 WHERE NOT EXISTS (SELECT 1 FROM crm_bubbles_optouts WHERE email=$2)
 AND NOT EXISTS (SELECT 1 FROM crm_email_messages WHERE lower(trim(to_email))=$2 AND (unsubscribed_at IS NOT NULL OR complained_at IS NOT NULL))
 ON CONFLICT DO NOTHING RETURNING submission_id`,[lead.submission_id,address,cfg.mode,now.toISOString(),token(),lead.tags.includes('duck-bucks-lead')?0:1]);
 return r.rowCount>0;
}
// Explicit one-shot internal delivery check. No website or GHL handoff.
async function seedInternalTest(cfg){
 const run=String(process.env.CRM_BUBBLES_TEST_RUN_ID||'');
 if(cfg.mode!=='test'||cfg.addresses.size!==1||!/^htfo-test-[a-z0-9-]{1,50}$/.test(run))return;
 const email=[...cfg.addresses][0];
 const phone=testPhone()||null;
 const tags=['website-lead','duck-bucks-lead'];
 const inserted=await q(`INSERT INTO crm_website_leads(submission_id,first_name,last_name,email,phone,source,tags,note,payload,ghl_contact_status,ghl_opportunity_status)
 VALUES($1,'Ray','Internal Test',$2,$4,'HTFO Internal Test - Hot Tub',$3::jsonb,'Internal delivery test only; exclude from sales metrics','{"bubbles_internal_test":true}'::jsonb,'test','test')
 ON CONFLICT DO NOTHING RETURNING submission_id,received_at`,[run,email,JSON.stringify(tags),phone]);
 if(!inserted.rowCount)return;
 const enrolled=await enrollBubblesLead({...inserted.rows[0],email,phone,tags,payload:{bubbles_internal_test:true}},cfg);
 console.log('BUBBLES_INTERNAL_TEST_SEEDED',JSON.stringify({run,enrolled}));
}
async function runIntroSms(cfg){
 await ensureSmsTable();
 const claimed=await transaction(async query=>{
 const r=await query(`SELECT s.*,l.first_name,l.phone current_phone,l.deleted_at,l.pipeline_stage,l.lifecycle_stage,l.payload,l.tags
 FROM crm_bubbles_intro_sms s JOIN crm_website_leads l ON l.submission_id=s.submission_id
 WHERE s.mode=$1 AND s.status='queued' ORDER BY s.updated_at LIMIT 1 FOR UPDATE OF s SKIP LOCKED`,[cfg.mode]);
 const m=r.rows[0];if(!m)return null;
 await query("UPDATE crm_bubbles_intro_sms SET status='sending',updated_at=NOW() WHERE submission_id=$1",[m.submission_id]);return m;
 });
 if(!claimed)return;
 const m=claimed;
 try{
 const opt=await q(`SELECT 1 FROM crm_sms_messages WHERE direction IN ('inbound','inbound-shadow')
 AND right(regexp_replace(from_number,'[^0-9]','','g'),10)=right($1,10)
 AND upper(trim(body)) IN ('STOP','STOPALL','UNSUBSCRIBE','CANCEL','END','QUIT') LIMIT 1`,[m.phone]);
 if(settings().mode!==cfg.mode||m.deleted_at||shouldStop(m)||normalizedPhone(m.current_phone)!==m.phone||opt.rowCount||(cfg.mode==='test'&&(!m.payload?.bubbles_internal_test||m.phone!==testPhone()))){
 await q("UPDATE crm_bubbles_intro_sms SET status='suppressed',updated_at=NOW() WHERE submission_id=$1",[m.submission_id]);return;}
 const first=String(m.first_name||'there').replace(/[\r\n]/g,' ').slice(0,80);
 const body='Hi '+first+', this is Hot Tub Factory Outlet. Thanks for reaching out! We received your request and Steve will be in touch shortly. You can reply to this text anytime if you have questions. Reply STOP to opt out.';
 const result=await sendTwilioSms(m.phone,body);
 if(!result.sid)throw Error('Missing provider ID');
 await q(`INSERT INTO crm_sms_messages(twilio_sid,direction,from_number,to_number,body,status,lead_submission_id)
 VALUES($1,'outbound',$2,$3,$4,$5,$6) ON CONFLICT (twilio_sid) DO NOTHING`,[result.sid,result.from||process.env.TWILIO_SALES_PHONE_NUMBER||process.env.TWILIO_PHONE_NUMBER,m.phone,body,result.status||'queued',m.submission_id]);
 await q("UPDATE crm_bubbles_intro_sms SET status='accepted',provider_id=$2,provider_status=$3,updated_at=NOW() WHERE submission_id=$1",[m.submission_id,result.sid,result.status||'queued']);
 console.log('BUBBLES_INTRO_SMS_ACCEPTED',JSON.stringify({run:m.submission_id,providerStatus:result.status||'queued'}));
 }catch(e){await q("UPDATE crm_bubbles_intro_sms SET status='review',updated_at=NOW() WHERE submission_id=$1",[m.submission_id]).catch(()=>{});console.error('Bubbles intro SMS requires review',e.code||e.name);}
}
async function claim(cfg){
 return transaction(async query=>{
   const r=await query(`SELECT e.*,l.first_name,l.last_name,l.phone,l.tags,l.source,l.payload,l.pipeline_stage,l.lifecycle_stage,l.deleted_at,l.email current_email
    FROM crm_bubbles_enrollments e JOIN crm_website_leads l ON l.submission_id=e.submission_id
    WHERE e.mode=$1 AND e.status='active' AND e.next_due<=NOW()
    ORDER BY next_due LIMIT 1 FOR UPDATE OF e SKIP LOCKED`,[cfg.mode]);
   const m=r.rows[0];if(!m)return null;
   // Claim and record the attempt atomically. Never auto-retry after an uncertain provider outcome.
   await query("UPDATE crm_bubbles_enrollments SET status='sending',updated_at=NOW() WHERE submission_id=$1",[m.submission_id]);
   const inserted=await query("INSERT INTO crm_bubbles_deliveries(submission_id,step,status) VALUES($1,$2,'sending') ON CONFLICT DO NOTHING RETURNING step",[m.submission_id,m.next_step]);
   if(!inserted.rowCount){await query("UPDATE crm_bubbles_enrollments SET status='review',last_error='Duplicate attempt prevented' WHERE submission_id=$1",[m.submission_id]);return null}
   return m;
 });
}
async function stopReason(m,cfg){
 if(m.deleted_at||(m.next_step!==0&&shouldStop(m))||emailOf(m.current_email)!==m.email)return 'Lead stage or email changed';
 if(cfg.mode==='test'&&!cfg.addresses.has(m.email))return 'Not in test allowlist';
 const r=await q(`SELECT 1 WHERE EXISTS (SELECT 1 FROM crm_bubbles_optouts WHERE email=$1)
 OR EXISTS (SELECT 1 FROM crm_email_messages WHERE lower(trim(to_email))=$1 AND (unsubscribed_at IS NOT NULL OR complained_at IS NOT NULL))
 OR EXISTS (SELECT 1 FROM crm_email_events WHERE lower(trim(email))=$1 AND event_type IN ('unsubscribed','complained'))
 OR ($4<>0 AND EXISTS (SELECT 1 FROM crm_email_messages x JOIN crm_website_leads l ON l.submission_id=x.submission_id
  WHERE lower(trim(l.email))=$1 AND x.direction='inbound' AND coalesce(x.received_at,x.created_at)>=$2))
 OR EXISTS (SELECT 1 FROM crm_sms_messages WHERE direction IN ('inbound','inbound-shadow')
  AND right(regexp_replace(from_number,'[^0-9]','','g'),10)=right(regexp_replace(coalesce($3,''),'[^0-9]','','g'),10)
  AND length(regexp_replace(coalesce($3,''),'[^0-9]','','g'))>=10
  AND (($4<>0 AND created_at >= $2) OR upper(trim(body)) IN ('STOP','STOPALL','UNSUBSCRIBE','CANCEL','END','QUIT')))`,[m.email,m.started_at,m.phone,m.next_step]);
 return r.rowCount?'Customer replied or opted out':null;
}
async function finish(m,status,error=null,providerId=null,logId=null){
 const next=m.next_step+1,completed=next>BUBBLES_STEPS.length||(m.mode==='test'&&m.payload?.bubbles_internal_test===true&&m.next_step===1);
 await transaction(async query=>{
  await query(`UPDATE crm_bubbles_deliveries SET status=$3,error=$4,provider_id=$5,email_message_id=$6,
   sent_at=CASE WHEN $3='sent' THEN NOW() ELSE NULL END WHERE submission_id=$1 AND step=$2`,[m.submission_id,m.next_step,status,error,providerId,logId]);
  const state=status==='sent'?(completed?'completed':'active'):status==='suppressed'?'stopped':'review';
  // Preserve explicit opt-out even if it raced an in-flight delivery.
  await query(`UPDATE crm_bubbles_enrollments SET status=CASE WHEN status='stopped' THEN status ELSE $2 END,
    next_step=$3,next_due=$4,last_error=$5,updated_at=NOW() WHERE submission_id=$1`,
    [m.submission_id,state,status==='sent'?next:m.next_step,status==='sent'&&!completed?
     new Date(m.next_step===0?Date.now():Math.max(dueAt(m.started_at,next).getTime(),Date.now()+86400000)).toISOString():m.next_due,error]);
 });
}
async function reconcileCutover(cfg){
 if(cfg.mode!=='enabled'||cutoverReconciled||Date.now()-cfg.cutover>15*60000)return;
 const r=await q(`SELECT submission_id,first_name,last_name,email,phone,tags,payload,received_at FROM crm_website_leads
 WHERE received_at >= $1 AND received_at <= NOW() AND deleted_at IS NULL AND tags ? 'website-lead'
 AND payload ? 'firstName' AND NOT (payload ? 'bubbles_internal_test') ORDER BY received_at LIMIT 200`,[new Date(cfg.cutover).toISOString()]);
 for(const l of r.rows)await enrollBubblesLead(l,cfg);
 cutoverReconciled=true;console.log('BUBBLES_CUTOVER_RECONCILED',JSON.stringify({count:r.rows.length}));
}
async function pollTestSms(cfg){
 if(cfg.mode!=='test')return;
 const r=await q("SELECT submission_id,provider_id,provider_status FROM crm_bubbles_intro_sms WHERE mode='test' AND status='accepted' AND provider_id IS NOT NULL AND provider_status NOT IN ('delivered','undelivered','failed') AND updated_at>NOW()-interval '1 day'");
 const sid=process.env.TWILIO_ACCOUNT_SID,auth=process.env.TWILIO_AUTH_TOKEN;
 if(!sid||!auth)return;
 for(const m of r.rows){
  const resp=await fetch('https://api.twilio.com/2010-04-01/Accounts/'+encodeURIComponent(sid)+'/Messages/'+encodeURIComponent(m.provider_id)+'.json',{signal:AbortSignal.timeout(8000),headers:{Authorization:'Basic '+Buffer.from(sid+':'+auth).toString('base64')}});
  if(!resp.ok)continue;const j=await resp.json();if(!j.status||j.status===m.provider_status)continue;
  await q("UPDATE crm_bubbles_intro_sms SET provider_status=$2,updated_at=NOW() WHERE submission_id=$1",[m.submission_id,j.status]);
  await q("UPDATE crm_sms_messages SET status=$2 WHERE twilio_sid=$1",[m.provider_id,j.status]);
  console.log('BUBBLES_TEST_SMS_PROVIDER_STATUS',JSON.stringify({run:m.submission_id,status:j.status}));
 }
}
export async function runBubblesNurture(){
 const cfg=settings();if(running||cfg.mode==='paused')return;
 running=true;
 try{
  await ensureBubblesSchema();
  await seedInternalTest(cfg);
  await reconcileCutover(cfg).catch(e=>console.error('Bubbles cutover reconciliation error',e.code||e.name));
  await runIntroSms(cfg).catch(e=>console.error('Bubbles SMS worker error',e.code||e.name));
  await runStaffAlerts(cfg).catch(e=>console.error('Bubbles staff alert worker error',e.code||e.name));
  await pollTestSms(cfg).catch(e=>console.error('Bubbles SMS status check error',e.code||e.name));
  // Crash or uncertain provider outcome: quarantine rather than sending twice.
  await q("UPDATE crm_bubbles_enrollments SET status='review',last_error='Interrupted send; inspect provider before retry' WHERE status='sending' AND updated_at < NOW()-interval '10 minutes'");
  for(let i=0;i<15;i++){
   if(settings().mode!==cfg.mode)break;
   const m=await claim(cfg);if(!m)break;
   let logId;
   try{
    const reason=await stopReason(m,cfg);
    if(reason){await finish(m,'suppressed',reason);continue;}
    const item=m.next_step===0?duckBucksMessage({firstName:m.first_name,lastName:m.last_name,source:m.source,issuedAt:m.started_at,submissionId:m.submission_id,origin:cfg.origin}):renderBubblesStep(m.next_step,m.first_name,{duckBucksEligible:Array.isArray(m.tags)&&m.tags.includes('duck-bucks-lead')});
    const body=item.body+'\n\n'+cfg.postal+'\nUnsubscribe: '+cfg.origin+'/bubbles/unsubscribe/'+m.unsubscribe_token;
    const log=await q(`INSERT INTO crm_email_messages(submission_id,to_email,subject,body,created_by,direction,from_email,status)
     VALUES($1,$2,$3,$4,'Bubbles automation','outbound',$5,'sending') RETURNING id`,[m.submission_id,m.email,item.subject,body,cfg.sender]);
    logId=log.rows[0].id;
    if(settings().mode!==cfg.mode||await stopReason(m,cfg)){
      await q("UPDATE crm_email_messages SET status='skipped' WHERE id=$1",[logId]);
      await finish(m,'suppressed','Sending paused or recipient became ineligible',null,logId);continue;
    }
    const esc=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
    const html=item.html?item.html+'<p>'+esc(cfg.postal)+'</p><p><a href="'+esc(cfg.origin+'/bubbles/unsubscribe/'+m.unsubscribe_token)+'">Unsubscribe</a></p>':undefined;
    const result=await sendCrmEmailWithGmail({from:cfg.sender,replyTo:cfg.sender,to:m.email,recipient:[m.first_name,m.last_name].filter(Boolean).join(' '),subject:item.subject,message:body,html,senderName:item.senderName||'Bubbles at Hot Tub Factory Outlet'});
    await q(`UPDATE crm_email_messages SET status='accepted',accepted_at=NOW(),last_event_at=NOW(),provider_id=$2,gmail_thread_id=$3,gmail_message_id_header=$4 WHERE id=$1`,
     [logId,result.messageId,result.threadId,result.messageIdHeader]);
    await finish(m,'sent',null,result.messageId,logId);
    if(m.mode==='test'&&m.payload?.bubbles_internal_test===true)console.log('BUBBLES_INTERNAL_TEST_ACCEPTED',JSON.stringify({run:m.submission_id,step:m.next_step}));
   }catch(e){
    // A provider may have accepted the email even if its response was interrupted.
    // Any error after claim is held for human reconciliation, not automatic retry.
    if(logId)await q("UPDATE crm_email_messages SET status=CASE WHEN status='accepted' THEN status ELSE 'unknown' END WHERE id=$1",[logId]).catch(()=>{});
    await finish(m,'review','Delivery requires reconciliation',null,logId||null).catch(()=>{});
    console.error('Bubbles delivery requires reconciliation',e.code||e.name);
   }
  }
 }finally{running=false;}
}
bubblesRouter.get('/voucher',(req,res)=>{
 const nonce=randomBytes(16).toString('hex');
 res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; img-src https://hot-tub-factory-outlet.onrender.com; style-src 'unsafe-inline'; script-src 'nonce-"+nonce+"'; frame-ancestors 'none'; base-uri 'none'"});
 try{res.type('html').send(voucherPrintPage(req.query,nonce))}catch(e){res.status(400).type('text').send('Invalid voucher link. Contact Hot Tub Factory Outlet for help.')}
});
const validToken=/^[a-f0-9]{48}$/;
bubblesRouter.get('/unsubscribe/:token',(req,res)=>{
 res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
 if(!validToken.test(req.params.token))return res.sendStatus(404);
 res.type('html').send('<!doctype html><html lang="en"><meta charset="utf-8"><title>HTFO email preferences</title><h1>Stop Bubbles email follow-ups?</h1><form method="post"><button type="submit">Unsubscribe</button></form></html>');
});
bubblesRouter.post('/unsubscribe/:token',async(req,res)=>{
 res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
 if(!validToken.test(req.params.token))return res.sendStatus(404);
 try{
  await ensureBubblesSchema();
  const found=await transaction(async query=>{
   const r=await query("SELECT email FROM crm_bubbles_enrollments WHERE unsubscribe_token=$1",[req.params.token]);
   if(!r.rowCount)return false;
   const address=r.rows[0].email;
   await query("INSERT INTO crm_bubbles_optouts(email) VALUES($1) ON CONFLICT DO NOTHING",[address]);
   await query("UPDATE crm_bubbles_enrollments SET status='stopped',updated_at=NOW() WHERE email=$1",[address]);
   await query("UPDATE crm_email_messages SET unsubscribed_at=COALESCE(unsubscribed_at,NOW()) WHERE lower(trim(to_email))=$1",[address]);
   return true;
  });
  if(!found)return res.sendStatus(404);
  res.type('text').send('You are unsubscribed from HTFO Bubbles emails.');
 }catch(e){res.status(503).type('text').send('Unable to process your request. Please reply to your email and ask us to unsubscribe you.');}
});
