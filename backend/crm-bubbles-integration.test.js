import {test,mock} from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
const db=new PGlite();
const q=async(sql,params=[])=>{
 const r=params.length?await db.query(sql,params):await db.exec(sql).then(rs=>rs.at(-1));
 return {...r,rowCount:r.rows?.length||r.affectedRows||0};
};
const transaction=async fn=>db.transaction(async tx=>fn(async(sql,args=[])=>{
 const r=await tx.query(sql,args);return {...r,rowCount:r.rows?.length||r.affectedRows||0};
}));
const sends=[];const sms=[];let fail=false;
mock.module('./crm-routes.js',{namedExports:{ensureSmsTable:async()=>{},sendTwilioSms:async(to,body)=>{sms.push({to,body});return {sid:'sms-'+sms.length,status:'queued',from:'+15555550101'}}}});
function failNext(){fail=true;}
mock.module('./service-db.js',{namedExports:{q,transaction}});
mock.module('./crm-gmail-contract-send.js',{namedExports:{sendCrmEmailWithGmail:async message=>{
 sends.push(message);if(fail){fail=false;throw Error('Simulated provider timeout')}
 return {messageId:'fake-'+sends.length,threadId:'thread',messageIdHeader:'msg'};
}}});
const {runBubblesNurture,enrollBubblesLead,ensureBubblesSchema}=await import('./crm-bubbles-nurture.js');
const schema=`
CREATE TABLE crm_website_leads(submission_id TEXT PRIMARY KEY,first_name TEXT,last_name TEXT,email TEXT,phone TEXT,source TEXT DEFAULT 'Hot Tub',tags JSONB,payload JSONB DEFAULT '{}',note TEXT,ghl_contact_status TEXT,ghl_opportunity_status TEXT,pipeline_stage TEXT DEFAULT 'New Lead',lifecycle_stage TEXT DEFAULT 'Prospect',deleted_at TIMESTAMPTZ,received_at TIMESTAMPTZ DEFAULT NOW(),assigned_to TEXT,has_opportunity BOOLEAN DEFAULT false,updated_at TIMESTAMPTZ DEFAULT NOW());
CREATE TABLE crm_tasks(submission_id TEXT,title TEXT,due_at TIMESTAMPTZ,assigned_to TEXT,created_by TEXT);
CREATE TABLE crm_email_messages(id BIGSERIAL PRIMARY KEY,submission_id TEXT,to_email TEXT,subject TEXT,body TEXT,created_by TEXT,direction TEXT,from_email TEXT,status TEXT,provider_id TEXT,gmail_thread_id TEXT,gmail_message_id_header TEXT,accepted_at TIMESTAMPTZ,last_event_at TIMESTAMPTZ,received_at TIMESTAMPTZ,unsubscribed_at TIMESTAMPTZ,complained_at TIMESTAMPTZ,created_at TIMESTAMPTZ DEFAULT NOW());
CREATE TABLE crm_email_events(email TEXT,event_type TEXT);
CREATE TABLE crm_sms_messages(twilio_sid TEXT UNIQUE,from_number TEXT,to_number TEXT,direction TEXT,body TEXT,status TEXT,lead_submission_id TEXT,created_at TIMESTAMPTZ DEFAULT NOW());
`;
test('database scheduler deduplication, delivery logging, suppressions, and uncertain send hold',async()=>{
 Object.assign(process.env,{CRM_BUBBLES_MODE:'test',CRM_BUBBLES_TEST_EMAILS:'one@example.com,two@example.com,three@example.com,four@example.com',CRM_BUBBLES_FROM_EMAIL:'steve@example.com',CRM_BUBBLES_POSTAL_ADDRESS:'Test postal address'});
 await db.exec(schema);await ensureBubblesSchema();
 const newLead=async(id,email,voucher=false)=>{
  await q("INSERT INTO crm_website_leads(submission_id,first_name,email,tags) VALUES($1,'Test',$2,'[\"website-lead\",\"duck-bucks-lead\"]')",[id,email]);
  return {submission_id:id,email,tags:voucher?['website-lead','duck-bucks-lead']:['website-lead'],received_at:new Date()};
 };
 const lead=await newLead('l1','one@example.com');
 assert.equal(await enrollBubblesLead(lead),true);
 assert.equal(await enrollBubblesLead(lead),false);
 const repeat=await newLead('l1repeat','one@example.com');
 assert.equal(await enrollBubblesLead(repeat),false);
 await runBubblesNurture();
 assert.equal(sends.length,1);
 assert.ok(sends[0].message.includes('Hi Test,'));
 assert.ok(sends[0].message.includes('Unsubscribe: https://'));
 assert.equal((await q("SELECT status FROM crm_email_messages WHERE submission_id='l1'")).rows[0].status,'accepted');
 assert.equal((await q("SELECT next_step FROM crm_bubbles_enrollments WHERE submission_id='l1'")).rows[0].next_step,2);
 await runBubblesNurture();assert.equal(sends.length,1);
 await q("INSERT INTO crm_email_messages(submission_id,to_email,direction,status) VALUES('l1','one@example.com','inbound','received')");
 await q("UPDATE crm_bubbles_enrollments SET next_due=NOW() WHERE submission_id='l1'");
 await runBubblesNurture();assert.equal(sends.length,1);
 assert.equal((await q("SELECT status FROM crm_bubbles_enrollments WHERE submission_id='l1'")).rows[0].status,'stopped');
 const lead2=await newLead('l2','two@example.com');await enrollBubblesLead(lead2);
 await q("INSERT INTO crm_bubbles_optouts(email) VALUES('two@example.com')");
 await runBubblesNurture();assert.equal(sends.length,1);
 const lead3=await newLead('l3','three@example.com');await enrollBubblesLead(lead3);failNext();
 await runBubblesNurture();assert.equal(sends.length,2);
 assert.equal((await q("SELECT status FROM crm_bubbles_enrollments WHERE submission_id='l3'")).rows[0].status,'review');
 await runBubblesNurture();assert.equal(sends.length,2);
 const lead4=await newLead('l4','four@example.com',true);await enrollBubblesLead(lead4);
 for(let step=1;step<=10;step++){
  // Accelerate the test clock by making just the current step due.
  await q("UPDATE crm_bubbles_enrollments SET next_due=NOW() WHERE submission_id='l4'");
  await runBubblesNurture();
  assert.equal(sends.length,3+step);
  assert.equal((await q("SELECT count(*)::int n FROM crm_bubbles_deliveries WHERE submission_id='l4' AND status='sent' AND step>0")).rows[0].n,step);
 }
 assert.equal((await q("SELECT status FROM crm_bubbles_enrollments WHERE submission_id='l4'")).rows[0].status,'completed');
 assert.equal(sends[2].subject,'Your personalized Duck Bucks voucher, Test');
 assert.ok(sends[2].html.includes('vouchers/duck-bucks.png'));
 assert.equal(sends[2].senderName,'Hot Tub Factory Outlet');
 assert.equal((await q("SELECT count(*)::int n FROM crm_bubbles_deliveries WHERE submission_id='l4' AND step=0 AND status='sent'")).rows[0].n,1);
 await runBubblesNurture();assert.equal(sends.length,13);
 process.env.CRM_BUBBLES_MODE='paused';await runBubblesNurture();assert.equal(sends.length,13);
 Object.assign(process.env,{CRM_BUBBLES_MODE:'test',CRM_BUBBLES_TEST_EMAILS:'internal@example.com',CRM_BUBBLES_TEST_RUN_ID:'htfo-test-local',CRM_BUBBLES_TEST_PHONE:'5555550102'});
 await runBubblesNurture();
 assert.equal(sends.length,15);
 assert.equal(sends[13].to,'internal@example.com');
 assert.equal(sends[14].to,'internal@example.com');
 assert.equal((await q("SELECT status FROM crm_bubbles_enrollments WHERE submission_id='htfo-test-local'")).rows[0].status,'completed');
 await runBubblesNurture();assert.equal(sends.length,15);
 assert.equal(sms.length,1);assert.equal(sms[0].to,'+15555550102');assert.match(sms[0].body,/Reply STOP/);
 Object.assign(process.env,{CRM_BUBBLES_MODE:'enabled',CRM_BUBBLES_GHL_DISABLED:'true',CRM_BUBBLES_CUTOVER_AT:'2020-01-01',CRM_BUBBLES_STAFF_EMAILS:'staff1@example.com,staff2@example.com',CRM_BUBBLES_STAFF_PHONES:'+15555550103'});
 const lead5=await newLead('l5','five@example.com',true);
 await q("UPDATE crm_website_leads SET phone='+15555550104' WHERE submission_id='l5'");
 const live={...lead5,phone:'+15555550104',payload:{smsConsent:true}};
 await enrollBubblesLead(live);await enrollBubblesLead(live);
 await runBubblesNurture();await runBubblesNurture();
 assert.equal(sms.length,3);assert.equal(sms.filter(x=>x.to==='+15555550104').length,1);
 assert.equal((await q("SELECT count(*)::int n FROM crm_bubbles_staff_alerts WHERE status='accepted'")).rows[0].n,3);
 assert.equal((await q("SELECT count(*)::int n FROM crm_tasks WHERE submission_id='l5'")).rows[0].n,1);
 assert.equal((await q("SELECT assigned_to FROM crm_website_leads WHERE submission_id='l5'")).rows[0].assigned_to,'Steve Wiseman');
 await db.close();
});
