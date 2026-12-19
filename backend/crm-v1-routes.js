import express from 'express';
import {randomBytes,createHash,randomUUID,timingSafeEqual} from 'node:crypto';
import jwt from 'jsonwebtoken';
import PDFDocument from 'pdfkit';
import {renderProfessionalSignedAgreement} from './crm-signed-pdf-layout.js';
import {sendSignedPdfWithGmail,sendCrmEmailWithGmail,gmailContractConfigured,verifyGmailSendAccess} from './crm-gmail-contract-send.js';
import {remoteAgreementRouter} from './crm-remote-agreement-routes.js';
import {remoteSigningCompletion} from './crm-remote-sign-completion.js';
import {authorizePaymentWebhook} from './crm-authorize-webhook.js';
import { proposedSalesTermsReference } from './proposed-sales-terms-inhouse.js';
import { q,transaction } from './service-db.js';
import { requireAgreementReservation } from './htfo-agreement-reservation.js';
import { engagementMode, engagementTestAudienceAllowed } from './crm-gmail-engagement.js';
import { campaignMode, enqueueEmailCampaign, testAudienceAllowed } from './crm-email-campaigns.js';
import { ensureEmailTrackingSchema } from './crm-email-tracking-routes.js';

const router=express.Router();
const clean=v=>v==null?null:String(v).trim();
const secret=()=>{if(!process.env.SERVICE_JWT_SECRET)throw new Error('SERVICE_JWT_SECRET is required');return process.env.SERVICE_JWT_SECRET};
function auth(req,res,next){try{const raw=(req.headers.authorization||'').replace(/^Bearer\s+/i,'');if(!raw)return res.status(401).json({error:'Login required'});req.user=jwt.verify(raw,secret());next()}catch{return res.status(401).json({error:'Session expired or invalid'})}}
function role(req,res,next){if(!['admin','owner','manager','service_manager','sales'].includes(String(req.user?.role||'').toLowerCase()))return res.status(403).json({error:'CRM access requires a sales or management role'});next()}
const guard=[auth,role];
router.crmGuard=guard;
const isManager=req=>['admin','owner','manager','service_manager'].includes(String(req.user?.role||'').toLowerCase());
const sid=()=>String(process.env.TWILIO_ACCOUNT_SID||'').trim();
const token=()=>String(process.env.TWILIO_AUTH_TOKEN||'').trim();
const salesNumber=()=>String(process.env.TWILIO_SALES_PHONE_NUMBER||process.env.TWILIO_PHONE_NUMBER||'').trim();

let crmSchemaPromise;
export function ensureCrmSchema(){
  crmSchemaPromise ??= initializeCrmSchema().catch(error=>{
    crmSchemaPromise=undefined;
    throw error;
  });
  return crmSchemaPromise;
}
const ensure=ensureCrmSchema;

async function ensureInvoiceNumbers(){
 await ensureSalesDrafts();
 await ensureExecutedContracts();
 await q(`CREATE TABLE IF NOT EXISTS crm_spa_invoice_days(sale_day text PRIMARY KEY, last_sale bigint NOT NULL);
ALTER TABLE crm_sales_executed_contracts ADD COLUMN IF NOT EXISTS invoice_number text;
CREATE UNIQUE INDEX IF NOT EXISTS crm_spa_invoice_unique ON crm_sales_executed_contracts(invoice_number);
CREATE OR REPLACE FUNCTION htfo_next_spa_invoice(signed_at timestamptz) RETURNS text LANGUAGE sql AS $invoice$
 INSERT INTO crm_spa_invoice_days(sale_day,last_sale)
 VALUES(to_char(signed_at AT TIME ZONE 'America/New_York','YYYYMMDD'),1)
 ON CONFLICT(sale_day) DO UPDATE SET last_sale=crm_spa_invoice_days.last_sale+1
 RETURNING sale_day||last_sale::text
$invoice$;
DO $backfill$
DECLARE rec record;
BEGIN
 FOR rec IN SELECT id,executed_at FROM crm_sales_executed_contracts WHERE invoice_number IS NULL ORDER BY executed_at,id LOOP
  UPDATE crm_sales_executed_contracts SET invoice_number=htfo_next_spa_invoice(rec.executed_at) WHERE id=rec.id;
 END LOOP;
END $backfill$;
CREATE OR REPLACE FUNCTION htfo_assign_spa_invoice() RETURNS trigger LANGUAGE plpgsql AS $assign$
BEGIN
 IF NEW.invoice_number IS NULL THEN NEW.invoice_number:=htfo_next_spa_invoice(NEW.executed_at); END IF;
 RETURN NEW;
END $assign$;
DROP TRIGGER IF EXISTS htfo_spa_invoice ON crm_sales_executed_contracts;
CREATE TRIGGER htfo_spa_invoice BEFORE INSERT ON crm_sales_executed_contracts
 FOR EACH ROW EXECUTE FUNCTION htfo_assign_spa_invoice();
ALTER TABLE crm_sales_executed_contracts ALTER COLUMN invoice_number SET NOT NULL;`);
 const audit=await q("SELECT count(*)::int AS signed,count(distinct invoice_number)::int AS numbered FROM crm_sales_executed_contracts");
 console.log('Spa invoice check',JSON.stringify(audit.rows[0]));
}
async function syncSignedCustomers(){
 await q(`CREATE TABLE IF NOT EXISTS crm_signed_customer_links(
 draft_id bigint PRIMARY KEY REFERENCES crm_sales_drafts(id),
 customer_id bigint NOT NULL REFERENCES service_customers(id)
);
CREATE OR REPLACE FUNCTION htfo_link_signed_customer(sale bigint, person jsonb) RETURNS text LANGUAGE plpgsql AS $sync$
DECLARE
 f text:=nullif(trim(person->>'first_name'),'');
 l text:=nullif(trim(person->>'last_name'),'');
 mail text:=nullif(lower(trim(person->>'email')),'');
 tel text:=right(regexp_replace(person->>'phone','[^0-9]','','g'),10);
 cid bigint;
 matches integer;
 outcome text:='matched';
BEGIN
 IF f IS NULL OR l IS NULL OR (mail IS NULL AND coalesce(length(tel),0)<10) THEN RETURN 'missing_contact'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(lower(f||' '||l),487));
 IF EXISTS(SELECT FROM crm_signed_customer_links WHERE draft_id=sale) THEN RETURN 'linked'; END IF;
 SELECT count(*),min(id) FILTER(WHERE active AND archived_at IS NULL) INTO matches,cid
 FROM service_customers WHERE lower(trim(first_name))=lower(f) AND lower(trim(last_name))=lower(l)
 AND (lower(trim(email))=mail OR (length(tel)=10 AND right(regexp_replace(phone,'[^0-9]','','g'),10)=tel));
 IF matches>1 OR (matches=1 AND cid IS NULL) THEN RETURN 'review'; END IF;
 IF matches=0 THEN
  INSERT INTO service_customers(first_name,last_name,email,phone,street,city,state,zip,source)
  VALUES(f,l,mail,person->>'phone',person->>'street',person->>'city',person->>'state',person->>'zip','signed_spa_agreement') RETURNING id INTO cid;
  outcome:='created';
 END IF;
 INSERT INTO crm_signed_customer_links VALUES(sale,cid);
 RETURN outcome;
END $sync$;
CREATE OR REPLACE FUNCTION htfo_after_spa_signature() RETURNS trigger LANGUAGE plpgsql AS $sync$
BEGIN
 IF EXISTS(SELECT FROM crm_sales_drafts WHERE id=NEW.draft_id AND archived_at IS NULL) THEN
  PERFORM htfo_link_signed_customer(NEW.draft_id,NEW.executed_document->'customer');
 END IF;
 RETURN NEW;
EXCEPTION WHEN OTHERS THEN
 RAISE WARNING 'Signed customer sync deferred: %',SQLSTATE;
 RETURN NEW;
END $sync$;
DROP TRIGGER IF EXISTS htfo_spa_signature ON crm_sales_executed_contracts;
CREATE TRIGGER htfo_spa_signature AFTER INSERT ON crm_sales_executed_contracts
 FOR EACH ROW EXECUTE FUNCTION htfo_after_spa_signature();`);
 const changes=await q(`SELECT outcome,count(*)::int AS total FROM (
 SELECT htfo_link_signed_customer(e.draft_id,e.executed_document->'customer') AS outcome
 FROM crm_sales_executed_contracts e JOIN crm_sales_drafts d ON d.id=e.draft_id
 WHERE d.archived_at IS NULL ORDER BY e.executed_at DESC
) s GROUP BY outcome`);
 const check=await q(`SELECT count(*)::int AS signed,count(c.id)::int AS searchable,
 count(c.id) FILTER(WHERE octet_length(e.pdf_data)>0)::int AS with_pdf
 FROM crm_sales_executed_contracts e JOIN crm_sales_drafts d ON d.id=e.draft_id
 LEFT JOIN crm_signed_customer_links m ON m.draft_id=d.id
 LEFT JOIN service_customers c ON c.id=m.customer_id AND c.active AND c.archived_at IS NULL
 AND lower(trim(c.first_name))=lower(trim(d.document->'customer'->>'first_name'))
 AND lower(trim(c.last_name))=lower(trim(d.document->'customer'->>'last_name'))
 WHERE d.archived_at IS NULL`);
 console.log('Signed spa customer sync',JSON.stringify({changes:changes.rows,...check.rows[0]}));
}

async function initializeCrmSchema(){
  await ensureInvoiceNumbers();
  await syncSignedCustomers().catch(e=>console.error('Signed spa customer sync failed',e.code));
  await q(`ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS product_interest TEXT;
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS brand_interest TEXT;
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS model_interest TEXT;
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS assigned_to TEXT;
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS showroom TEXT;
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS next_follow_up_at TIMESTAMPTZ;
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS last_contacted_at TIMESTAMPTZ;
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ;
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS deleted_by TEXT;
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS has_opportunity BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS ghl_pipeline_id TEXT;
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS ghl_pipeline_stage_id TEXT;
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS ghl_assigned_user_id TEXT;
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS ghl_assigned_user_name TEXT;
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS ghl_opportunity_value NUMERIC(12,2);
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS ghl_stage_probability NUMERIC(8,2);
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS ghl_last_stage_change_at TIMESTAMPTZ;
    ALTER TABLE crm_website_leads ADD COLUMN IF NOT EXISTS ghl_last_status_change_at TIMESTAMPTZ;
    CREATE TABLE IF NOT EXISTS crm_tasks(id BIGSERIAL PRIMARY KEY,submission_id TEXT REFERENCES crm_website_leads(submission_id) ON DELETE CASCADE,title TEXT NOT NULL,due_at TIMESTAMPTZ NOT NULL,assigned_to TEXT,status TEXT NOT NULL DEFAULT 'open',created_by TEXT,completed_at TIMESTAMPTZ,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
    CREATE TABLE IF NOT EXISTS crm_email_messages(id BIGSERIAL PRIMARY KEY,submission_id TEXT REFERENCES crm_website_leads(submission_id) ON DELETE CASCADE,to_email TEXT NOT NULL,subject TEXT NOT NULL,body TEXT NOT NULL,provider_id TEXT,status TEXT NOT NULL DEFAULT 'queued',created_by TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
    ALTER TABLE crm_email_messages ADD COLUMN IF NOT EXISTS direction TEXT NOT NULL DEFAULT 'outbound';
    ALTER TABLE crm_email_messages ADD COLUMN IF NOT EXISTS from_email TEXT;
    ALTER TABLE crm_email_messages ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ;
    CREATE INDEX IF NOT EXISTS idx_crm_tasks_due ON crm_tasks(status,due_at);
    CREATE INDEX IF NOT EXISTS idx_crm_email_submission ON crm_email_messages(submission_id,created_at DESC);`);
  await q("CREATE TABLE IF NOT EXISTS crm_highlevel_events(id BIGSERIAL PRIMARY KEY,external_id TEXT NOT NULL UNIQUE,submission_id TEXT REFERENCES crm_website_leads(submission_id) ON DELETE CASCADE,ghl_contact_id TEXT,ghl_conversation_id TEXT,event_type TEXT NOT NULL,direction TEXT,subject TEXT,body TEXT,author TEXT,status TEXT,occurred_at TIMESTAMPTZ NOT NULL,raw JSONB NOT NULL DEFAULT '{}'::jsonb,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())");
  await q(`UPDATE crm_website_leads SET pipeline_stage=CASE pipeline_stage
    WHEN 'Contacted' THEN 'Attempted Contact'
    WHEN 'Appointment' THEN 'Appointment Set'
    WHEN 'Visited Showroom' THEN 'Showroom Visit'
    WHEN 'Sold' THEN 'Won'
    ELSE pipeline_stage END
    WHERE pipeline_stage IN ('Contacted','Appointment','Visited Showroom','Sold')`);
}
function splitName(n){const p=String(n||'').trim().split(/\s+/).filter(Boolean);return{first:p.shift()||null,last:p.length?p.join(' '):null}}
function showroomFrom(tags=[]){const a=(Array.isArray(tags)?tags:[]).map(x=>String(x).toLowerCase());return a.includes('showroom-wexford')?'Wexford':a.includes('showroom-monroeville')?'Monroeville':a.includes('showroom-either')?'Either':null}
function merge(t,l){return String(t||'').replaceAll('{Name}',clean(l.first_name)||'there').replaceAll('{FirstName}',clean(l.first_name)||'there').replaceAll('{Product}',clean(l.product_interest)||'').replaceAll('{Brand}',clean(l.brand_interest)||'').replaceAll('{Model}',clean(l.model_interest)||'')}
async function sms(to,body){const a=sid(),b=token(),from=salesNumber();if(!a||!b||!from)throw new Error('Sales Twilio is not fully configured');const form=new URLSearchParams({To:String(to),From:from,Body:String(body)});const r=await fetch('https://api.twilio.com/2010-04-01/Accounts/'+encodeURIComponent(a)+'/Messages.json',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(a+':'+b).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:form});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.message||('Twilio returned '+r.status));return j}
async function opted(phone){if(!phone)return true;const d=String(phone).replace(/\D/g,'');return (await q(`SELECT 1 FROM crm_sms_messages WHERE regexp_replace(from_number,'\\D','','g')=$1 AND direction IN ('inbound','inbound-shadow') AND upper(trim(body)) IN ('STOP','STOPALL','UNSUBSCRIBE','CANCEL','END','QUIT') LIMIT 1`,[d])).rowCount>0}
function staffEmail(u){
  const username=String(u?.username||'').trim().toLowerCase();
  const display=String(u?.name||u?.display_name||'').trim().toLowerCase();
  const map={steve:'steve@hottubfactoryoutlet.com',rick:'rick@hottubfactoryoutlet.com',ray:'ray@hottubfactoryoutlet.com'};
  if(map[username])return map[username];
  if(display.startsWith('steve'))return map.steve;
  if(display.startsWith('rick'))return map.rick;
  if(display.startsWith('ray'))return map.ray;
  return String(process.env.CRM_FROM_EMAIL||process.env.FULFILLMENT_FROM_EMAIL||'').trim();
}
async function email(to,subject,body,name,user,submissionId,extraTags=[]){
  const from=staffEmail(user);
  if(!from)throw new Error('Salesperson sender address is not configured');
  // Match inbound replies using the sender/recipient addresses and Gmail message history.
  // CRM tracking IDs must never appear in a customer-visible email subject.
  const cleanSubject=String(subject||'Hot Tub Factory Outlet').replace(/\s*\[HTFO-CRM:[^\]]+\]/gi,'').trim();
  return sendCrmEmailWithGmail({from,to,recipient:name,subject:cleanSubject,message:body,replyTo:from});
}

function normalizePipelineStage(name,status){
  const s=String(status||'').toLowerCase(),n=String(name||'').trim().toLowerCase();
  if(s==='won')return 'Won';
  if(s==='lost'||s==='abandoned')return 'Lost';
  if(!n)return null;
  if(n.includes('new'))return 'New Lead';
  if(n.includes('attempt'))return 'Attempted Contact';
  if(n.includes('two way')||n.includes('2 way')||n.includes('conversation')||n.includes('engaged'))return 'Two Way Conversation';
  if(n.includes('appoint'))return 'Appointment Set';
  if(n.includes('visit')||n.includes('showroom'))return 'Showroom Visit';
  if(n.includes('quot')||n.includes('proposal')||n.includes('price'))return 'Quoted';
  if(n.includes('sold')||n.includes('won'))return 'Won';
  if(n.includes('contact'))return 'Attempted Contact';
  if(n.includes('lost')||n.includes('dead')||n.includes('closed'))return 'Lost';
  return null;
}
function stageFromHighLevel(status,probability){
  const s=String(status||'').toLowerCase(),p=Number(probability)||0;
  if(s==='won')return 'Won';
  if(s==='lost'||s==='abandoned')return 'Lost';
  if(p<=20)return 'New Lead';
  if(p<=30)return 'Attempted Contact';
  if(p<=40)return 'Two Way Conversation';
  if(p<=55)return 'Appointment Set';
  if(p<=70)return 'Showroom Visit';
  return 'Quoted';
}
function contactIdFromOpportunity(x){
  return clean(x?.contact?.id)||clean((x?.relations||[]).find(r=>r?.objectKey==='contact')?.recordId)||String(x?.contactId||'').replace(/^opportunities_/,'')||null;
}
async function importSource(path,params={}){
  const source=String(process.env.CRM_IMPORT_SOURCE_URL||'').trim(),secret=String(process.env.CRM_IMPORT_SECRET||'').trim();
  if(!source||!secret)throw new Error('HighLevel migration source is not configured');
  const u=new URL(path,new URL(source).origin);
  for(const [k,v] of Object.entries(params))if(v!==''&&v!=null)u.searchParams.set(k,String(v));
  const r=await fetch(u,{headers:{'x-htfo-import-secret':secret,Accept:'application/json'}}),j=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(j.message||j.error||('Migration source returned '+r.status));
  return j;
}

router.get('/crm/v1/me',...guard,(req,res)=>res.json({user:req.user}));
router.get('/crm/v1/dashboard',...guard,async(req,res)=>{try{
  await ensure();
  const r=(await q(`SELECT
    count(*)::int contacts,
    count(*) FILTER(WHERE has_opportunity=true AND lower(coalesce(ghl_opportunity_status,'open'))='open')::int open_opportunities,
    count(*) FILTER(WHERE has_opportunity=true AND lower(coalesce(ghl_opportunity_status,''))='won')::int won,
    count(*) FILTER(WHERE has_opportunity=true AND lower(coalesce(ghl_opportunity_status,''))='lost')::int lost,
    count(*) FILTER(WHERE has_opportunity=true)::int total_opportunities,
    count(*) FILTER(WHERE has_opportunity=false)::int contacts_without_opportunity
    FROM crm_website_leads WHERE deleted_at IS NULL`)).rows[0];
  res.json(r);
}catch(e){res.status(500).json({error:e.message})}});

router.get('/crm/v1/staff',...guard,async(req,res)=>{try{await ensure();res.json((await q(`SELECT id,username,display_name,role FROM service_users WHERE active=true AND role IN ('admin','owner','manager','service_manager','sales') ORDER BY display_name`)).rows)}catch(e){res.status(500).json({error:e.message})}});

router.post('/crm/v1/leads',...guard,async(req,res)=>{try{
  await ensure();
  const b=req.body||{},first=clean(b.first_name),last=clean(b.last_name),phone=clean(b.phone),emailAddr=clean(b.email);
  if(!first&&!last)return res.status(400).json({error:'First or last name is required'});
  if(!phone&&!emailAddr)return res.status(400).json({error:'Phone or email is required'});
  const source=clean(b.source)||'Walk-In';
  if(!['Walk-In','Phone','Referral','Other'].includes(source))return res.status(400).json({error:'Choose a valid lead source'});
  let existing=null;
  if(emailAddr)existing=(await q("SELECT submission_id,first_name,last_name,email,phone FROM crm_website_leads WHERE deleted_at IS NULL AND lower(coalesce(email,''))=lower($1) ORDER BY received_at DESC LIMIT 1",[emailAddr])).rows[0]||null;
  if(!existing&&phone)existing=(await q("SELECT submission_id,first_name,last_name,email,phone FROM crm_website_leads WHERE deleted_at IS NULL AND regexp_replace(coalesce(phone,''),'\\D','','g')=regexp_replace($1,'\\D','','g') ORDER BY received_at DESC LIMIT 1",[phone])).rows[0]||null;
  if(existing)return res.status(409).json({error:'A lead with this phone or email already exists',existing});
  const who=clean(req.user?.name)||clean(req.user?.username)||null;
  const id='manual-'+Date.now()+'-'+Math.random().toString(36).slice(2,8);
  const assigned=clean(b.assigned_to)||who,showroom=clean(b.showroom),product=clean(b.product_interest),brand=clean(b.brand_interest),model=clean(b.model_interest),note=clean(b.note),follow=b.next_follow_up_at||null;
  const payload={manual_entry:true,entry_method:source,created_by:who};
  const r=await q(`INSERT INTO crm_website_leads(submission_id,first_name,last_name,email,phone,source,note,payload,product_interest,brand_interest,model_interest,assigned_to,showroom,next_follow_up_at,lifecycle_stage,pipeline_stage,has_opportunity,received_at,updated_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,'Prospect','New Lead',true,NOW(),NOW()) RETURNING *`,
    [id,first,last,emailAddr,phone,source,note,JSON.stringify(payload),product,brand,model,assigned,showroom,follow]);
  if(follow)await q(`INSERT INTO crm_tasks(submission_id,title,due_at,assigned_to,created_by) VALUES($1,$2,$3,$4,$5)`,[id,'Follow up with '+[first,last].filter(Boolean).join(' '),follow,assigned,who]).catch(()=>{});
  res.status(201).json(r.rows[0]);
}catch(e){res.status(500).json({error:e.message})}});

router.get('/crm/v1/leads',...guard,async(req,res)=>{try{
  await ensure();const term=clean(req.query.q)||'',stage=clean(req.query.stage),product=clean(req.query.product),brand=clean(req.query.brand),model=clean(req.query.model),assigned=clean(req.query.assigned_to),showroom=clean(req.query.showroom);
  const p=['%'+term+'%'];let w=`WHERE deleted_at IS NULL AND concat_ws(' ',first_name,last_name,email,phone,source,note,product_interest,brand_interest,model_interest,tags::text,payload::text) ILIKE $1`;
  if(stage){p.push(stage);w+=' AND pipeline_stage=$'+p.length}if(product){p.push(product);w+=' AND lower(coalesce(product_interest,\'\'))=lower($'+p.length+')'}if(brand){p.push('%'+brand+'%');w+=' AND coalesce(brand_interest,\'\') ILIKE $'+p.length}if(model){p.push('%'+model+'%');w+=' AND coalesce(model_interest,\'\') ILIKE $'+p.length}if(assigned){p.push(assigned);w+=' AND lower(coalesce(assigned_to,\'\'))=lower($'+p.length+')'}if(showroom){p.push(showroom);w+=' AND lower(coalesce(showroom,\'\'))=lower($'+p.length+')'}
  p.push(Math.min(1500,Math.max(1,Number(req.query.limit)||500)));
  res.json((await q(`SELECT * FROM (SELECT submission_id,first_name,last_name,email,phone,source,tags,note,payload,product_interest,brand_interest,model_interest,assigned_to,showroom,next_follow_up_at,last_contacted_at,last_activity_at,has_opportunity,ghl_opportunity_status,ghl_opportunity_id,ghl_pipeline_id,ghl_pipeline_stage_id,ghl_assigned_user_id,ghl_assigned_user_name,ghl_opportunity_value,ghl_stage_probability,ghl_last_stage_change_at,ghl_last_status_change_at,lifecycle_stage,pipeline_stage,ghl_contact_id,received_at,updated_at , GREATEST(
    (SELECT MAX(m.created_at) FROM crm_sms_messages m WHERE m.lead_submission_id=crm_website_leads.submission_id AND lower(m.direction) LIKE 'inbound%' AND m.status IS DISTINCT FROM 'historical-optout'),
    (SELECT MAX(COALESCE(e.received_at,e.created_at)) FROM crm_email_messages e WHERE e.submission_id=crm_website_leads.submission_id AND lower(e.direction)='inbound'),
    (SELECT MAX(h.occurred_at) FROM crm_highlevel_events h WHERE h.submission_id=crm_website_leads.submission_id AND lower(h.direction)='inbound')
  ) AS last_customer_reply_at FROM crm_website_leads ${w}) activity_leads ORDER BY GREATEST(received_at,last_customer_reply_at) DESC,submission_id LIMIT $${p.length}`,p)).rows);
}catch(e){res.status(500).json({error:e.message})}});

router.get('/crm/v1/conversations',...guard,async(req,res)=>{try{
  await ensure();
  const days=Math.min(365,Math.max(1,Number(req.query.days)||30));
  const limit=Math.min(1000,Math.max(1,Number(req.query.limit)||300));
  const channel=clean(req.query.channel)||'all',direction=clean(req.query.direction)||'all',term=clean(req.query.q)||'';
  const params=[String(days),String(limit),term?('%'+term+'%'):null,channel,direction];
  const rows=(await q(`
    WITH sms AS (
      SELECT m.id::text message_id,'sms'::text channel,m.direction,NULL::text subject,m.body,m.status,m.created_at occurred_at,
        COALESCE(m.lead_submission_id,match.submission_id) submission_id
      FROM crm_sms_messages m
      LEFT JOIN LATERAL (
        SELECT l.submission_id FROM crm_website_leads l
        WHERE l.deleted_at IS NULL
          AND regexp_replace(coalesce(l.phone,''),'\\D','','g')=regexp_replace(
            CASE WHEN lower(coalesce(m.direction,'')) LIKE 'inbound%' THEN coalesce(m.from_number,'') ELSE coalesce(m.to_number,'') END,
            '\\D','','g')
          AND regexp_replace(coalesce(l.phone,''),'\\D','','g')<>''
        ORDER BY l.received_at DESC LIMIT 1
      ) match ON true
      WHERE m.created_at >= NOW()-($1::text||' days')::interval
    ),
    email AS (
      SELECT e.id::text message_id,'email'::text channel,e.direction,e.subject,e.body,e.status,COALESCE(e.received_at,e.created_at) occurred_at,e.submission_id
      FROM crm_email_messages e
      WHERE COALESCE(e.received_at,e.created_at) >= NOW()-($1::text||' days')::interval
    ),
    messages AS (SELECT * FROM sms UNION ALL SELECT * FROM email)
    SELECT m.*,l.first_name,l.last_name,l.phone,l.email,l.assigned_to,l.showroom,l.pipeline_stage,l.product_interest,l.brand_interest,l.model_interest
    FROM messages m
    LEFT JOIN crm_website_leads l ON l.submission_id=m.submission_id AND l.deleted_at IS NULL
    WHERE ($4='all' OR m.channel=$4)
      AND ($5='all' OR CASE WHEN $5='inbound' THEN lower(coalesce(m.direction,'')) LIKE 'inbound%' ELSE lower(coalesce(m.direction,'')) NOT LIKE 'inbound%' END)
      AND ($3::text IS NULL OR concat_ws(' ',l.first_name,l.last_name,l.phone,l.email,l.assigned_to,m.subject,m.body) ILIKE $3)
    ORDER BY m.occurred_at DESC
    LIMIT $2::int
  `,params)).rows;
  const stats=rows.reduce((a,r)=>{a.total++;a[r.channel]=(a[r.channel]||0)+1;if(String(r.direction||'').toLowerCase().startsWith('inbound'))a.inbound++;else a.outbound++;return a},{total:0,sms:0,email:0,inbound:0,outbound:0});
  res.json({days,stats,conversations:rows});
}catch(e){res.status(500).json({error:e.message})}});

router.get('/crm/v1/leads/:id',...guard,async(req,res)=>{try{
  await ensure();const lead=(await q(`SELECT submission_id,first_name,last_name,email,phone,source,tags,note,payload,product_interest,brand_interest,model_interest,assigned_to,showroom,next_follow_up_at,last_contacted_at,last_activity_at,has_opportunity,ghl_opportunity_status,ghl_opportunity_id,ghl_pipeline_id,ghl_pipeline_stage_id,ghl_assigned_user_id,ghl_assigned_user_name,ghl_opportunity_value,ghl_stage_probability,ghl_last_stage_change_at,ghl_last_status_change_at,lifecycle_stage,pipeline_stage,ghl_contact_id,received_at,updated_at FROM crm_website_leads WHERE submission_id=$1 AND deleted_at IS NULL`,[req.params.id])).rows[0];if(!lead)return res.status(404).json({error:'Lead not found'});
  const [notes,smsRows,emails,tasks]=await Promise.all([q('SELECT id,note_type,body,quoted_price,financing_interest,created_by,created_at FROM crm_lead_notes WHERE submission_id=$1 ORDER BY created_at DESC',[req.params.id]),q(`SELECT id,direction,from_number,to_number,body,status,created_at FROM crm_sms_messages WHERE lead_submission_id=$2 OR (nullif(${threadPhoneSql('$1::text')},'') IS NOT NULL AND ${threadPhoneSql("CASE WHEN lower(coalesce(direction,'')) LIKE 'inbound%' THEN from_number ELSE to_number END")}=${threadPhoneSql('$1::text')}) ORDER BY created_at DESC LIMIT 500`,[lead.phone||'',req.params.id]),q('SELECT * FROM crm_email_messages WHERE submission_id=$1 ORDER BY created_at DESC LIMIT 250',[req.params.id]),q('SELECT * FROM crm_tasks WHERE submission_id=$1 ORDER BY due_at DESC',[req.params.id])]);
  res.json({lead,notes:notes.rows,sms:smsRows.rows,emails:emails.rows,tasks:tasks.rows});
}catch(e){res.status(500).json({error:e.message})}});

router.patch('/crm/v1/leads/:id/profile',...guard,async(req,res)=>{try{await ensure();const b=req.body||{};const r=await q(`UPDATE crm_website_leads SET assigned_to=$2,showroom=$3,next_follow_up_at=$4,last_contacted_at=CASE WHEN $5::boolean THEN NOW() ELSE last_contacted_at END,updated_at=NOW() WHERE submission_id=$1 RETURNING submission_id,assigned_to,showroom,next_follow_up_at,last_contacted_at`,[req.params.id,clean(b.assigned_to),clean(b.showroom),b.next_follow_up_at||null,Boolean(b.mark_contacted)]);if(!r.rowCount)return res.status(404).json({error:'Lead not found'});res.json(r.rows[0])}catch(e){res.status(500).json({error:e.message})}});

router.get('/crm/v1/today',...guard,async(req,res)=>{try{
  await ensure();const who=clean(req.query.assigned_to)||clean(req.user?.name)||clean(req.user?.username),mine=String(req.query.mine||'false')==='true',p=mine&&who?[who]:[],owner=mine&&who?' AND lower(coalesce(assigned_to,\'\'))=lower($1)':'';
  const [n,u,f,t]=await Promise.all([q(`SELECT submission_id,first_name,last_name,phone,email,source,assigned_to,pipeline_stage,received_at FROM crm_website_leads WHERE deleted_at IS NULL AND received_at>=CURRENT_DATE ${owner} ORDER BY received_at DESC LIMIT 100`,p),q(`SELECT submission_id,first_name,last_name,phone,email,source,assigned_to,pipeline_stage,received_at FROM crm_website_leads WHERE deleted_at IS NULL AND pipeline_stage='New Lead' AND last_contacted_at IS NULL ${owner} ORDER BY received_at ASC LIMIT 100`,p),q(`SELECT submission_id,first_name,last_name,phone,email,assigned_to,next_follow_up_at,pipeline_stage FROM crm_website_leads WHERE deleted_at IS NULL AND next_follow_up_at IS NOT NULL AND next_follow_up_at<CURRENT_DATE+INTERVAL '1 day' AND pipeline_stage NOT IN ('Won','Lost') ${owner} ORDER BY next_follow_up_at ASC LIMIT 100`,p),q(`SELECT t.*,concat_ws(' ',l.first_name,l.last_name) lead_name,l.phone,l.email FROM crm_tasks t LEFT JOIN crm_website_leads l ON l.submission_id=t.submission_id WHERE t.status='open' AND t.due_at<CURRENT_DATE+INTERVAL '1 day' ${mine&&who?'AND lower(coalesce(t.assigned_to,\'\'))=lower($1)':''} ORDER BY t.due_at ASC LIMIT 100`,p)]);
  res.json({new_leads:n.rows,uncontacted:u.rows,followups:f.rows,tasks:t.rows});
}catch(e){res.status(500).json({error:e.message})}});

router.post('/crm/v1/tasks',...guard,async(req,res)=>{try{await ensure();const title=clean(req.body?.title),due=req.body?.due_at;if(!title||!due)return res.status(400).json({error:'Task title and due date are required'});const r=await q(`INSERT INTO crm_tasks(submission_id,title,due_at,assigned_to,created_by) VALUES($1,$2,$3,$4,$5) RETURNING *`,[clean(req.body?.submission_id),title,due,clean(req.body?.assigned_to)||clean(req.user?.name),clean(req.user?.name)||clean(req.user?.username)]);if(r.rows[0].submission_id)await q('UPDATE crm_website_leads SET next_follow_up_at=$2,updated_at=NOW() WHERE submission_id=$1',[r.rows[0].submission_id,due]);res.status(201).json(r.rows[0])}catch(e){res.status(500).json({error:e.message})}});
router.patch('/crm/v1/tasks/:id',...guard,async(req,res)=>{try{await ensure();const s=clean(req.body?.status)||'completed',r=await q(`UPDATE crm_tasks SET status=$2,completed_at=CASE WHEN $2='completed' THEN NOW() ELSE NULL END WHERE id=$1 RETURNING *`,[req.params.id,s]);if(!r.rowCount)return res.status(404).json({error:'Task not found'});res.json(r.rows[0])}catch(e){res.status(500).json({error:e.message})}});

router.post('/crm/v1/leads/:id/email',...guard,async(req,res)=>{try{await ensure();const l=(await q('SELECT first_name,last_name,email FROM crm_website_leads WHERE submission_id=$1',[req.params.id])).rows[0];if(!l?.email)return res.status(400).json({error:'Lead has no email address'});const subject=clean(req.body?.subject),body=clean(req.body?.body);if(!subject||!body)return res.status(400).json({error:'Subject and message are required'});const sent=await email(l.email,subject,body,[l.first_name,l.last_name].filter(Boolean).join(' '),req.user,req.params.id);const r=await q(`INSERT INTO crm_email_messages(submission_id,to_email,subject,body,provider_id,status,created_by,direction,from_email) VALUES($1,$2,$3,$4,$5,'sent',$6,'outbound',$7) RETURNING *`,[req.params.id,l.email,subject,body,clean(sent.messageId),clean(req.user?.name)||clean(req.user?.username),clean(sent.from)]);await q('UPDATE crm_website_leads SET last_contacted_at=NOW(),updated_at=NOW() WHERE submission_id=$1',[req.params.id]);res.status(201).json(r.rows[0])}catch(e){res.status(502).json({error:e.message})}});

router.post('/crm/v1/campaigns/email/preview',...guard,async(req,res)=>{try{
  await ensure();
  const ids=Array.isArray(req.body?.submission_ids)?req.body.submission_ids.map(clean).filter(Boolean).slice(0,250):[];
  const subjectTpl=String(req.body?.subject||'').trim(),bodyTpl=String(req.body?.template||'').trim();
  if(!ids.length||!subjectTpl||!bodyTpl)return res.status(400).json({error:'Recipients, subject and template are required'});
  const rows=(await q(`SELECT submission_id,first_name,last_name,email,product_interest,brand_interest,model_interest FROM crm_website_leads WHERE deleted_at IS NULL AND submission_id=ANY($1::text[])`,[ids])).rows;
  const recipients=rows.map(l=>({submission_id:l.submission_id,email:l.email,name:[l.first_name,l.last_name].filter(Boolean).join(' '),subject:merge(subjectTpl,l),body:merge(bodyTpl,l),sendable:Boolean(l.email)}));
  const mode=campaignMode();
  const sendAllowed=mode==='enabled'||(mode==='test'&&isManager(req)&&testAudienceAllowed(rows.map(row=>row.email)));
  res.json({total:recipients.length,sendable:recipients.filter(x=>x.sendable).length,recipients,
    request_id:randomBytes(18).toString('hex'),mode,sendAllowed,
    engagementMode:engagementMode(),trackingTestAllowed:engagementMode()==='test'&&isManager(req)&&engagementTestAudienceAllowed(rows.map(row=>row.email))});
}catch(e){res.status(500).json({error:e.message})}});

router.post('/crm/v1/campaigns/email/send',...guard,async(req,res)=>{try{
  const mode=campaignMode();
  if(mode==='paused')return res.status(503).json({error:'Bulk email is paused.'});
  if(mode==='test'&&!isManager(req))return res.status(403).json({error:'Controlled email testing requires manager access.'});
  const ids=Array.isArray(req.body?.submission_ids)?[...new Set(req.body.submission_ids.map(clean).filter(Boolean))]:[];
  const subject=clean(req.body?.subject),template=clean(req.body?.template),requestId=clean(req.body?.request_id);
  if(req.body?.confirm!=='SEND')return res.status(400).json({error:'Campaign send requires confirmation.'});
  if(!ids.length||ids.length>250||!subject||!template||!/^[a-f0-9]{36}$/i.test(requestId||''))
    return res.status(400).json({error:'A preview request ID, 1–250 recipients, subject, and template are required.'});
  await ensure();
  await ensureEmailTrackingSchema();
  const rows=(await q(`SELECT submission_id,first_name,last_name,email,product_interest,brand_interest,model_interest
    FROM crm_website_leads WHERE deleted_at IS NULL AND submission_id=ANY($1::text[]) ORDER BY submission_id`,[ids])).rows;
  if(rows.length!==ids.length)return res.status(409).json({error:'The audience changed. Preview the campaign again.'});
  if(mode==='test'&&!testAudienceAllowed(rows.map(row=>row.email)))
    return res.status(403).json({error:'Controlled campaigns require up to five allowlisted test recipients.'});
  const tracking=engagementMode();
  if(req.body?.tracking_test===true&&(tracking!=='test'||!isManager(req)||!engagementTestAudienceAllowed(rows.map(row=>row.email))))
    return res.status(403).json({error:'Tracking tests require manager access and an approved internal audience.'});
  const engagement=tracking==='enabled'?'enabled':req.body?.tracking_test===true?'test':null;
  const actor=clean(req.user?.username)||clean(req.user?.name)||'HTFO Staff';
  const sender=staffEmail(req.user);
  if(!sender)return res.status(503).json({error:'Salesperson sender address is not configured.'});
  const campaignId='gmail-'+createHash('sha256').update(JSON.stringify([actor,requestId])).digest('hex');
  await enqueueEmailCampaign({id:campaignId,actor,sender,subject,mode,engagement,messages:rows.map(row=>({
    ...row,subject:merge(subject,row).replace(/\s*\[HTFO-CRM:[^\]]+\]/gi,'').trim(),body:merge(template,row)
  }))});
  res.status(202).json({ok:true,campaign_id:campaignId,total:rows.length,queued:true});
}catch(e){res.status(500).json({error:e.message})}});

router.post('/crm/v1/campaigns/sms/send',...guard,async(req,res)=>{try{await ensure();const ids=Array.isArray(req.body?.submission_ids)?req.body.submission_ids.map(clean).filter(Boolean).slice(0,250):[],tpl=String(req.body?.template||'').trim();if(String(req.body?.confirm||'')!=='SEND')return res.status(400).json({error:'Campaign send requires confirmation'});if(!ids.length||!tpl)return res.status(400).json({error:'Recipients and template are required'});const rows=(await q(`SELECT submission_id,first_name,last_name,phone,product_interest,brand_interest,model_interest FROM crm_website_leads WHERE submission_id=ANY($1::text[])`,[ids])).rows;let sent=0,suppressed=0,failed=0;for(const l of rows){if(!l.phone||await opted(l.phone)){suppressed++;continue}try{const body=merge(tpl,l),m=await sms(l.phone,body);await q(`INSERT INTO crm_sms_messages(twilio_sid,direction,from_number,to_number,body,status,lead_submission_id) VALUES($1,'outbound',$2,$3,$4,$5,$6) ON CONFLICT(twilio_sid) DO NOTHING`,[m.sid,salesNumber(),l.phone,body,m.status||'queued',l.submission_id]);await q("UPDATE crm_website_leads SET last_contacted_at=NOW(),pipeline_stage=CASE WHEN pipeline_stage='New Lead' THEN 'Attempted Contact' ELSE pipeline_stage END,updated_at=NOW() WHERE submission_id=$1",[l.submission_id]);sent++}catch{failed++}}res.json({ok:true,total:rows.length,sent,suppressed,failed})}catch(e){res.status(500).json({error:e.message})}});

router.delete('/crm/v1/leads/:id',...guard,async(req,res)=>{try{
  if(!isManager(req))return res.status(403).json({error:'Manager access required'});
  await ensure();
  const who=clean(req.user?.name)||clean(req.user?.username)||'Manager';
  const r=await q(`UPDATE crm_website_leads SET deleted_at=NOW(),deleted_by=$2,updated_at=NOW() WHERE submission_id=$1 AND deleted_at IS NULL RETURNING submission_id,first_name,last_name`,[req.params.id,who]);
  if(!r.rowCount)return res.status(404).json({error:'Lead not found'});
  await q("UPDATE crm_tasks SET status='cancelled',completed_at=NOW() WHERE submission_id=$1 AND status='open'",[req.params.id]).catch(()=>{});
  res.json({ok:true,lead:r.rows[0]});
}catch(e){res.status(500).json({error:e.message})}});

router.get('/crm/v1/reports/summary',...guard,async(req,res)=>{try{await ensure();const days=Math.min(365,Math.max(1,Number(req.query.days)||30)),overall=(await q(`SELECT count(*)::int leads,count(*) FILTER(WHERE pipeline_stage='Appointment Set')::int appointments,count(*) FILTER(WHERE pipeline_stage='Showroom Visit')::int showroom_visits,count(*) FILTER(WHERE pipeline_stage='Quoted')::int quoted,count(*) FILTER(WHERE pipeline_stage='Won')::int sold,count(*) FILTER(WHERE pipeline_stage='Lost')::int lost FROM crm_website_leads WHERE received_at>=NOW()-($1::text||' days')::interval`,[String(days)])).rows[0];const grp=async col=>(await q('SELECT '+col+' label,count(*)::int leads,count(*) FILTER(WHERE pipeline_stage=\'Won\')::int sold FROM crm_website_leads WHERE received_at>=NOW()-($1::text||\' days\')::interval GROUP BY '+col+' ORDER BY leads DESC NULLS LAST LIMIT 50',[String(days)])).rows;const [sources,salespeople,products,brands,models]=await Promise.all([grp('source'),grp('assigned_to'),grp('product_interest'),grp('brand_interest'),grp('model_interest')]);res.json({days,overall,sources,salespeople,products,brands,models})}catch(e){res.status(500).json({error:e.message})}});

router.post('/crm/v1/reconcile/highlevel',...guard,async(req,res)=>{try{
  if(!isManager(req))return res.status(403).json({error:'Manager access required'});
  await ensure();
  let users={},stageNames={};
  try{
    const uj=await importSource('/internal/crm/highlevel-users');
    for(const u of (uj.users||[]))if(u?.id)users[String(u.id)]=clean(u.name)||clean(u.email)||String(u.id);
  }catch(e){console.warn('HighLevel user mapping unavailable:',e.message)}
  try{
    const pj=await importSource('/internal/crm/highlevel-pipelines');
    for(const p of (pj.pipelines||[]))for(const s of (p.stages||[]))if(s?.id)stageNames[String(s.id)]=clean(s.name);
  }catch(e){console.warn('HighLevel pipeline mapping unavailable:',e.message)}
  await q("UPDATE crm_website_leads SET has_opportunity=false WHERE note='Imported from HighLevel'");
  let afterId='',after='',pages=0,matched=0,unmatched=0,open=0,won=0,lost=0;
  do{
    const j=await importSource('/internal/crm/highlevel-opportunities',{startAfterId:afterId,startAfter:after});
    const opportunities=j.opportunities||[];
    for(const x of opportunities){
      const contactId=contactIdFromOpportunity(x);
      if(!contactId){unmatched++;continue}
      const exactStageName=stageNames[String(x.pipelineStageId||'')]||null;
      const stage=normalizePipelineStage(exactStageName,x.status)||stageFromHighLevel(x.status,x.effectiveProbability),assignedId=clean(x.assignedTo),assignedName=users[assignedId]||null;
      const r=await q(`UPDATE crm_website_leads SET
        has_opportunity=true,
        ghl_opportunity_id=$2,
        ghl_opportunity_status=$3,
        ghl_pipeline_id=$4,
        ghl_pipeline_stage_id=$5,
        ghl_assigned_user_id=$6,
        ghl_assigned_user_name=$7,
        assigned_to=COALESCE($7,assigned_to),
        ghl_opportunity_value=$8,
        ghl_stage_probability=$9,
        ghl_last_stage_change_at=$10,
        ghl_last_status_change_at=$11,
        pipeline_stage=$12,
        updated_at=NOW()
        WHERE ghl_contact_id=$1
        RETURNING submission_id`,[
          contactId,String(x.id||'').replace(/^opportunities_/,'')||null,clean(x.status),clean(x.pipelineId),clean(x.pipelineStageId),
          assignedId,assignedName,Number(x.monetaryValue)||0,Number(x.effectiveProbability)||0,
          x.lastStageChangeAt||null,x.lastStatusChangeAt||null,stage
        ]);
      if(r.rowCount)matched++;else unmatched++;
      if(String(x.status).toLowerCase()==='won')won++;else if(String(x.status).toLowerCase()==='lost')lost++;else open++;
    }
    pages++;
    afterId=clean(j.meta?.startAfterId)||'';
    after=clean(j.meta?.startAfter)||'';
    if(!opportunities.length||pages>=100)break;
  }while(afterId||after);
  const summary=(await q(`SELECT count(*)::int contacts,count(*) FILTER(WHERE has_opportunity=true)::int opportunities,count(*) FILTER(WHERE has_opportunity=false)::int contacts_without_opportunity FROM crm_website_leads`)).rows[0];
  res.json({ok:true,pages,matched,unmatched,open,won,lost,...summary});
}catch(e){res.status(502).json({error:e.message})}});

router.post('/crm/v1/import/highlevel',...guard,async(req,res)=>{try{
  if(!isManager(req))return res.status(403).json({error:'Manager access required'});await ensure();
  const key=String(process.env.GHL_API_TOKEN||'').trim(),loc=String(process.env.GHL_LOCATION_ID||'').trim(),source=String(process.env.CRM_IMPORT_SOURCE_URL||'').trim(),importSecret=String(process.env.CRM_IMPORT_SECRET||'').trim();
  if((!key||!loc)&&(!source||!importSecret))return res.status(503).json({error:'HighLevel import source is not configured'});
  let afterId='',after='',imported=0,updated=0,pages=0;do{
    let u,headers;
    if(key&&loc){u=new URL('https://services.leadconnectorhq.com/contacts/');u.searchParams.set('locationId',loc);u.searchParams.set('limit','100');headers={Authorization:'Bearer '+key,Version:'2021-07-28',Accept:'application/json'}}
    else{u=new URL(source);headers={'x-htfo-import-secret':importSecret,Accept:'application/json'}}
    if(afterId)u.searchParams.set('startAfterId',afterId);if(after)u.searchParams.set('startAfter',after);
    const r=await fetch(u,{headers}),j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.message||j.error||('HighLevel import returned '+r.status));const contacts=j.contacts||[];for(const x of contacts){const id=String(x.id||'').replace(/^contacts_/,'');if(!id)continue;const nm=splitName(x.name||[x.firstName,x.lastName].filter(Boolean).join(' '));if(!nm.first)nm.first=clean(x.phone)||clean(x.email)||'HighLevel Contact';const tags=Array.isArray(x.tags)?x.tags:[],showroom=showroomFrom(tags),hit=(await q('SELECT submission_id FROM crm_website_leads WHERE ghl_contact_id=$1 LIMIT 1',[id])).rows[0];if(hit){await q(`UPDATE crm_website_leads SET first_name=COALESCE($2,first_name),last_name=COALESCE($3,last_name),email=COALESCE($4,email),phone=COALESCE($5,phone),source=COALESCE($6,source),tags=CASE WHEN $7::jsonb='[]'::jsonb THEN tags ELSE $7::jsonb END,showroom=COALESCE($8,showroom),updated_at=NOW() WHERE submission_id=$1`,[hit.submission_id,nm.first,nm.last,clean(x.email),clean(x.phone),clean(x.source),JSON.stringify(tags),showroom]);updated++}else{await q(`INSERT INTO crm_website_leads(submission_id,first_name,last_name,email,phone,source,tags,note,payload,lifecycle_stage,pipeline_stage,ghl_contact_status,ghl_contact_id,received_at,updated_at,showroom) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,'Imported from HighLevel',$8::jsonb,'Prospect','New Lead','sent',$9,COALESCE($10::timestamptz,NOW()),NOW(),$11) ON CONFLICT(submission_id) DO NOTHING`,['ghl-'+id,nm.first,nm.last,clean(x.email),clean(x.phone),clean(x.source)||'HighLevel Import',JSON.stringify(tags),JSON.stringify({highlevel_import:true}),id,x.dateAdded||x.createdAt||null,showroom]);imported++}}pages++;afterId=clean(j.meta?.startAfterId)||'';after=clean(j.meta?.startAfter)||'';if(!contacts.length||pages>=50)break}while(afterId||after);res.json({ok:true,imported,updated,pages})
}catch(e){res.status(502).json({error:e.message})}});

// Stage one: persisted drafts only. Signing, charging and Operations handoff are not enabled.
async function ensureSalesDrafts(){await q(`CREATE TABLE IF NOT EXISTS crm_sales_drafts(
 id BIGSERIAL PRIMARY KEY, document JSONB NOT NULL, version INTEGER NOT NULL DEFAULT 1,
 created_by TEXT, updated_by TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
 await q(`ALTER TABLE crm_sales_drafts ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;
 ALTER TABLE crm_sales_drafts ADD COLUMN IF NOT EXISTS archived_by TEXT;
 ALTER TABLE crm_sales_drafts ADD COLUMN IF NOT EXISTS archive_reason TEXT;
 ALTER TABLE crm_sales_drafts ADD COLUMN IF NOT EXISTS archive_kind TEXT;
 ALTER TABLE crm_sales_drafts ADD COLUMN IF NOT EXISTS owner_user_id BIGINT REFERENCES service_users(id);
 UPDATE crm_sales_drafts d SET owner_user_id=u.id FROM (SELECT d2.id draft_id,MIN(u2.id) id FROM crm_sales_drafts d2 JOIN service_users u2 ON lower(d2.created_by)=lower(u2.display_name) OR lower(d2.created_by)=lower(u2.username) WHERE d2.owner_user_id IS NULL GROUP BY d2.id HAVING COUNT(*)=1) u WHERE d.id=u.draft_id AND d.owner_user_id IS NULL`)}
function validateSalesDraft(input){
 const text=(v,max=500)=>String(v??'').trim().slice(0,max);
 const cents=(v,label)=>{if(!Number.isSafeInteger(v)||v<0||v>100000000)throw new Error('Invalid '+label);return v};
 const customer={};for(const k of ['first_name','last_name','email','phone','secondary_first_name','secondary_last_name','secondary_phone','street','city','state','zip'])customer[k]=text(input.customer?.[k]);
 const spa={};for(const k of ['brand','model','year','shell','cabinet','serial','manufacturer_add_ons'])spa[k]=text(input.spa?.[k]);
 spa.inventory_mode=input.spa?.inventory_mode==='in_stock'?'in_stock':'special_order';spa.inventory_unit_id=spa.inventory_mode==='in_stock'?(Number.isSafeInteger(Number(input.spa?.inventory_unit_id))?Number(input.spa.inventory_unit_id):0):0;
 const msrp=cents(input.msrp,'MSRP');
 const promo_code=text(input.promo_code,80),promo_kind=input.promo_kind==='new_swim_spa'?'new_swim_spa':input.promo_kind==='not_eligible'?'not_eligible':'new_hot_tub';
 const manual_discount=cents(input.manual_discount??input.discount,'discount');
 if(manual_discount>msrp)throw new Error('Spa discount cannot exceed MSRP');
 // Staff-authorized promo: no lookup, expiry, or one-time-code restriction. One per purchase.
 const promo_discount=promo_code&&spa.brand&&!/innova/i.test(spa.brand)&&promo_kind!=='not_eligible'?Math.min(msrp-manual_discount,promo_kind==='new_swim_spa'||msrp>=1000000?100000:50000):0;
 const discount=manual_discount+promo_discount;
 const packageCount=Array.isArray(input.items)?['Deluxe Locking Cover','Standard Delivery','Frog @Ease Start Up Package'].filter(name=>input.items.some(x=>x?.description===name+' (included)'&&x.unit_price===0&&x.quantity===1&&x.taxable===false)).length:0;
 if(!Array.isArray(input.items)||input.items.length>40+packageCount)throw new Error('Use no more than 40 accessory lines');
 const items=input.items.map(x=>{const quantity=Number(x.quantity);if(!Number.isInteger(quantity)||quantity<1||quantity>100)throw new Error('Accessory quantity must be 1–100');return {description:text(x.description),quantity,unit_price:cents(x.unit_price,'accessory price'),taxable:x.taxable!==false}});
 const rate=Number(input.tax_rate);if(!Number.isInteger(rate)||rate<0||rate>1500)throw new Error('Tax rate must be between 0% and 15%');
 if(!Array.isArray(input.payments)||input.payments.length>40)throw new Error('Use no more than 40 payment records');
 const payments=input.payments.map(x=>{if(!['Cash','Check','Card — paid externally','Bank funding received','Other'].includes(x.method))throw new Error('Invalid payment method');if(!/^\d{4}-\d{2}-\d{2}$/.test(x.date)||!Number.isFinite(Date.parse(x.date)))throw new Error('Invalid payment date');const reference=text(x.reference,120);if(x.method==='Card — paid externally'&&!reference)throw new Error('Terminal authorization code required for card payment');if(/(?:\d[ -]?){13,19}/.test(reference))throw new Error('Never enter credit card numbers in payment references');return{date:x.date,method:x.method,amount:cents(x.amount,'payment'),reference}});
 const finance={bank:text(input.finance?.bank),amount:cents(input.finance?.amount??0,'financed amount'),complete:input.finance?.complete===true};
 const spaNet=msrp-discount,accessories=items.reduce((n,x)=>n+x.unit_price*x.quantity,0),subtotal=spaNet+accessories;
 const taxable=spaNet+items.filter(x=>x.taxable).reduce((n,x)=>n+x.unit_price*x.quantity,0),tax=Math.round(taxable*rate/10000),total=subtotal+tax,paid=payments.reduce((n,x)=>n+x.amount,0),balance=Math.max(0,total-paid);
 // Received bank funds count as payments; only unfunded financing can cover the remaining balance.
 const funded=payments.filter(x=>x.method==='Bank funding received').reduce((n,x)=>n+x.amount,0),financeOutstanding=Math.max(0,finance.amount-funded);
 const paymentRequirementMet=total>0&&(paid>=total||(finance.complete&&finance.bank&&financeOutstanding>=balance));
 return {customer,spa,msrp,discount,manual_discount,promo_code,promo_kind,promo_discount,items,tax_rate:rate,payments,finance,submission_id:text(input.submission_id,150),salesperson:text(input.salesperson),location:text(input.location),sales_department:['monroeville_sales','wexford_sales','online_sales'].includes(input.sales_department)?input.sales_department:'unassigned',contract_date:text(input.contract_date,10),notes:text(input.notes,4000),totals:{subtotal,tax,total,paid,balance,overpayment:Math.max(0,paid-total),finance_outstanding:financeOutstanding,payment_requirement_met:Boolean(paymentRequirementMet)},status:'draft',terms_version:null};
}
const salesAdmin=req=>['admin','owner'].includes(String(req.user?.role||'').toLowerCase());
async function salesIdentity(req,res,next){try{const row=(await q('SELECT id,username,display_name,role FROM service_users WHERE id=$1 AND active=true',[req.user.sub])).rows[0];if(!row)return res.status(401).json({error:'Active staff login required'});if(!['admin','owner','manager','service_manager','sales'].includes(row.role))return res.status(403).json({error:'Sales access required'});req.user={...req.user,sub:row.id,username:row.username,name:row.display_name,role:row.role};next()}catch(e){res.status(500).json({error:'Unable to verify staff access'})}}
// Sensitive check images are stored separately from customer-facing agreement JSON.
// Only the original salesperson/owner or admins can read or upload them.
let checkImageSchemaPromise;
async function ensureCheckImages(){
 if(!checkImageSchemaPromise)checkImageSchemaPromise=q(`CREATE TABLE IF NOT EXISTS crm_sales_check_images(
   draft_id BIGINT NOT NULL REFERENCES crm_sales_drafts(id) ON DELETE CASCADE,
   payment_index INTEGER NOT NULL,
   payment_fingerprint TEXT NOT NULL,
   content BYTEA NOT NULL,
   mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
   created_by TEXT NOT NULL,
   created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
   PRIMARY KEY(draft_id,payment_index)
 )`).catch(e=>{checkImageSchemaPromise=null;throw e});
 return checkImageSchemaPromise;
}
const paymentFingerprint=p=>createHash('sha256').update(JSON.stringify([p.date,p.method,p.amount,p.reference])).digest('hex');
async function checkImageContext(req){
 await ensureSalesDrafts();await ensureCheckImages();
 const row=(await q('SELECT id,owner_user_id,document FROM crm_sales_drafts WHERE id=$1',[req.params.id])).rows[0];
 if(!row)return {error:404,message:'Agreement not found'};
 if(!salesAdmin(req)&&String(row.owner_user_id)!==String(req.user.sub))return {error:403,message:'Only the original salesperson or an administrator may access check images'};
 const index=Number(req.params.paymentIndex),p=row.document.payments?.[index];
 if(!Number.isInteger(index)||index<0||index>=40||!p||p.method!=='Check')return {error:400,message:'Choose a check payment saved on this agreement'};
 return {row,index,p,fingerprint:paymentFingerprint(p)};
}
router.get('/crm/v1/sales-drafts/:id/check-images/:paymentIndex',...guard,salesIdentity,async(req,res)=>{
 try{const c=await checkImageContext(req);if(c.error)return res.status(c.error).json({error:c.message});
 const image=(await q('SELECT content,mime_type FROM crm_sales_check_images WHERE draft_id=$1 AND payment_index=$2 AND payment_fingerprint=$3',[c.row.id,c.index,c.fingerprint])).rows[0];
 if(!image)return res.status(404).json({error:'No check image attached'});
 res.setHeader('Cache-Control','no-store, private');res.setHeader('Content-Disposition','inline; filename="check-record.jpg"');
 res.type('image/jpeg').send(image.content);
 }catch(e){res.status(500).json({error:'Unable to load check image'})}
});
router.post('/crm/v1/sales-drafts/:id/check-images/:paymentIndex',...guard,salesIdentity,async(req,res)=>{
 try{const c=await checkImageContext(req);if(c.error)return res.status(c.error).json({error:c.message});
 const encoded=String(req.body?.image||'');
 if(!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(encoded))return res.status(400).json({error:'Upload a JPEG image'});
 const b=Buffer.from(encoded.slice('data:image/jpeg;base64,'.length),'base64');
 if(b.length<100||b.length>850000||b[0]!==0xff||b[1]!==0xd8||b[b.length-2]!==0xff||b[b.length-1]!==0xd9)return res.status(400).json({error:'Invalid JPEG or image exceeds 850 KB'});
 await q(`INSERT INTO crm_sales_check_images(draft_id,payment_index,payment_fingerprint,content,created_by)
 VALUES($1,$2,$3,$4,$5) ON CONFLICT(draft_id,payment_index) DO UPDATE SET payment_fingerprint=EXCLUDED.payment_fingerprint,content=EXCLUDED.content,created_by=EXCLUDED.created_by,created_at=NOW()`,[c.row.id,c.index,c.fingerprint,b,req.user.name||req.user.username]);
 res.json({ok:true,payment_index:c.index});
 }catch(e){res.status(500).json({error:'Unable to save check image'})}
});
router.delete('/crm/v1/sales-drafts/:id/check-images/:paymentIndex',...guard,salesIdentity,async(req,res)=>{
 try{const c=await checkImageContext(req);if(c.error)return res.status(c.error).json({error:c.message});
 await q('DELETE FROM crm_sales_check_images WHERE draft_id=$1 AND payment_index=$2',[c.row.id,c.index]);res.json({ok:true})
 }catch(e){res.status(500).json({error:'Unable to remove check image'})}
});

// Confidential MSRP pricebook. Dealer cost never returned to sales users.
let salesPricebookSchema;
function ensureSalesPricebook(){
 if(!salesPricebookSchema)salesPricebookSchema=q(`CREATE TABLE IF NOT EXISTS crm_sales_pricebook (
 brand TEXT NOT NULL, model TEXT NOT NULL, wholesale_cents BIGINT NOT NULL CHECK (wholesale_cents>0),
 source TEXT NOT NULL DEFAULT '', updated_by TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(brand,model)
 )`).catch(e=>{salesPricebookSchema=null;throw e});
 return salesPricebookSchema;
}
// Factory-installed options use a separate retail rule: twice dealer cost, with no freight or financing adjustment.
const optionRetailFromWholesale=cents=>{if(!Number.isSafeInteger(cents)||cents<0)throw new Error('Invalid option cost');return cents*2};
router.post('/crm/v1/admin/sales-pricebook/option-preview',...guard,salesIdentity,(req,res)=>{
 if(!salesAdmin(req))return res.status(403).json({error:'Administrator access required'});
 const cost=Number(req.body?.wholesale_cents);
 if(!Number.isSafeInteger(cost)||cost<0||cost>100000000)return res.status(400).json({error:'Invalid factory-option wholesale cost'});
 res.json({retail_price_cents:optionRetailFromWholesale(cost),rule:'2x factory-option cost; no added fees or freight'});
});
const listFromWholesale=cents=>{
 const par=((cents/100+750)/0.6)+600;
 return Math.ceil((par/0.76)*1.33);
};
router.get('/crm/v1/sales-pricebook/quote',...guard,salesIdentity,async(req,res)=>{
 try{
  const brand=String(req.query.brand||'').trim(),model=String(req.query.model||'').trim();
  if(!brand||!model)return res.status(400).json({error:'Brand and model required'});
  await ensureSalesPricebook();
  const p=(await q('SELECT wholesale_cents FROM crm_sales_pricebook WHERE lower(brand)=lower($1) AND lower(model)=lower($2)',[brand,model])).rows[0];
  if(!p)return res.status(404).json({error:'No approved model price available'});
  res.json({brand,model,list_price_cents:listFromWholesale(Number(p.wholesale_cents))*100});
 }catch(e){res.status(500).json({error:'Unable to retrieve model price'})}
});
router.post('/crm/v1/admin/sales-pricebook/import',...guard,salesIdentity,async(req,res)=>{
 if(!salesAdmin(req))return res.status(403).json({error:'Administrator access required'});
 try{
  const rows=req.body?.prices;
  if(!Array.isArray(rows)||rows.length<1||rows.length>250)return res.status(400).json({error:'Provide 1–250 model prices'});
  const cleanRows=rows.map(x=>{
   const brand=String(x.brand||'').trim(),model=String(x.model||'').trim(),cost=Number(x.wholesale_cents),source=String(x.source||'').slice(0,160);
   if(!['American Whirlpool','Vita Spa','Cal Spas','AquaSolus','Eco Spas','Innova Spas'].includes(brand)||!model||model.length>80||!Number.isSafeInteger(cost)||cost<=0||cost>100000000)return null;
   return {brand,model,cost,source};
  });
  if(cleanRows.some(x=>!x))return res.status(400).json({error:'Invalid model or wholesale amount'});
  if(new Set(cleanRows.map(x=>x.brand.toLowerCase()+'|'+x.model.toLowerCase())).size!==cleanRows.length)return res.status(400).json({error:'Duplicate brand and model in import'});
  await ensureSalesPricebook();
  for(const x of cleanRows)await q(`INSERT INTO crm_sales_pricebook(brand,model,wholesale_cents,source,updated_by)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(brand,model) DO UPDATE SET wholesale_cents=excluded.wholesale_cents,
    source=excluded.source,updated_by=excluded.updated_by,updated_at=NOW()`,[x.brand,x.model,x.cost,x.source,req.user.name||req.user.username]);
  res.json({ok:true,imported:cleanRows.length});
 }catch(e){res.status(500).json({error:'Unable to import prices'})}
});
// Immutable signed agreements. Signed copies are stored separately from editable drafts.
async function ensureExecutedContracts(){
 await q(`CREATE TABLE IF NOT EXISTS crm_sales_executed_contracts (
 id BIGSERIAL PRIMARY KEY, draft_id BIGINT NOT NULL UNIQUE REFERENCES crm_sales_drafts(id),
 submission_id TEXT, customer_email TEXT NOT NULL, salesperson_email TEXT NOT NULL,
 executed_document JSONB NOT NULL, customer_name TEXT NOT NULL, salesperson_name TEXT NOT NULL,
 customer_signature BYTEA NOT NULL, salesperson_signature BYTEA NOT NULL,
 terms_text TEXT NOT NULL, terms_version TEXT NOT NULL,
 pdf_data BYTEA NOT NULL, pdf_sha256 TEXT NOT NULL,
 executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 sent_customer_at TIMESTAMPTZ, sent_salesperson_at TIMESTAMPTZ, sent_owner_at TIMESTAMPTZ,
 last_error TEXT
 )`);
}
const signatureImage=(value,label)=>{
 const match=String(value||'').match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
 if(!match)throw new Error(label+' signature image must be PNG');
 const bytes=Buffer.from(match[1],'base64');
 if(bytes.length<120||bytes.length>350000||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw new Error('Invalid '+label+' signature');
 return bytes;
};
const currency=c=>'$'+(Number(c||0)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const signedPdf=renderProfessionalSignedAgreement;
async function sendContractPdf(to,name,subject,body,fileName,pdf,author){
 const from=staffEmail(author);
 if(!from)throw new Error('Salesperson sender address is not configured');
 return sendSignedPdfWithGmail({from,to,recipient:name,subject,message:body,filename:fileName,pdf});
}
router.get('/crm/v1/email-authorization-test',...guard,salesIdentity,async(req,res)=>{try{
 const sender=staffEmail(req.user);if(!sender)throw Error('Salesperson sender address unavailable');
 await verifyGmailSendAccess(sender);
 res.json({authorized:true,sender,provider:'Google Workspace Gmail',message:'gmail.send token obtained; no email was sent'});
 }catch(e){res.status(409).json({authorized:false,error:String(e.message||'Gmail send authorization failed')})}
});
router.get('/crm/v1/email-configuration',...guard,salesIdentity,(req,res)=>{const sender=staffEmail(req.user);res.json({provider:'Google Workspace Gmail',google_service_account_present:gmailContractConfigured(),sender_present:Boolean(sender),sender_address:sender||null,ready:gmailContractConfigured()&&Boolean(sender),authorization_tested:false,notes:'Google Workspace gmail.send delegation requires verification'});});
router.get('/crm/v1/sales-terms',...guard,salesIdentity,(req,res)=>{
 const text=String(process.env.HTFO_APPROVED_SALES_TERMS||'').trim(),version=String(process.env.HTFO_SALES_TERMS_VERSION||'').trim();
 if(!text||!version)return res.json({ready:false,version:'legacy-reference',text:proposedSalesTermsReference,review_required:true});
 res.json({ready:true,version,text});
});
router.post('/crm/v1/sales-drafts/:id/execute',...guard,salesIdentity,async(req,res)=>{
 try{
  const terms=String(process.env.HTFO_APPROVED_SALES_TERMS||'').trim(),termsVersion=String(process.env.HTFO_SALES_TERMS_VERSION||'').trim();
  if(!terms||!termsVersion)return res.status(409).json({error:'Owner-approved final sales terms are not configured; agreement cannot be executed'});
  if(req.body?.consent!==true)return res.status(400).json({error:'Both signers must affirm the final contract terms'});
  if(String(req.body?.terms_version||'')!==termsVersion)return res.status(409).json({error:'Contract terms changed; review the latest version before signing'});
  await ensureSalesDrafts();await ensureExecutedContracts();
  const draft=(await q('SELECT * FROM crm_sales_drafts WHERE id=$1',[req.params.id])).rows[0];
  if(!draft)return res.status(404).json({error:'Agreement not found'});
  if(!salesAdmin(req)&&String(draft.owner_user_id)!==String(req.user.sub))return res.status(403).json({error:'Salesperson must own this agreement'});
  if((await q('SELECT 1 FROM crm_sales_executed_contracts WHERE draft_id=$1',[draft.id])).rowCount)return res.status(409).json({error:'Agreement is already executed; retrieve the signed copy'});
  const d=validateSalesDraft(draft.document);
  if(draft.archived_at)return res.status(409).json({error:'This agreement is archived.'});
  if(req.body.version!==undefined&&Number(req.body.version)!==draft.version)return res.status(409).json({error:'Agreement changed. Reopen it before signing.'});
  if(d.msrp<=0||!d.customer.email||!d.customer.first_name||!d.customer.last_name||!d.spa.brand||!d.spa.model)return res.status(400).json({error:'Complete customer email, name, spa and MSRP before signing'});
  const customerName=String(req.body.customer_name||'').trim(),salesName=String(req.body.salesperson_name||'').trim();
  if(customerName.length<3||salesName.length<3)return res.status(400).json({error:'Both printed signer names required'});
  const customer_png=signatureImage(req.body.customer_signature,'Customer'),salesperson_png=signatureImage(req.body.salesperson_signature,'Salesperson');
  const ownerEmail='ray@hottubfactoryoutlet.com',salesEmail=staffEmail(req.user);
  if(!salesEmail||!salesEmail.includes('@'))return res.status(409).json({error:'Salesperson email is not configured'});
  const executedAt=new Date();
  let hash,invoiceNumber,operationsCustomerId;
  await ensure();
  await transaction(async run=>{
  const locked=(await run('SELECT version,archived_at FROM crm_sales_drafts WHERE id=$1 FOR UPDATE',[draft.id])).rows[0];
  if(!locked||locked.version!==draft.version||locked.archived_at)throw Error('Agreement changed or was archived. Reopen it before signing.');
  if((await run('SELECT 1 FROM crm_sales_executed_contracts WHERE draft_id=$1',[draft.id])).rowCount)throw Error('Agreement is already finalized.');
  if(d.spa.inventory_mode==='in_stock'){
   const spa=d.spa;
   if(!spa.serial)throw Error('Enter the exact serial number of the in-stock spa.');
   let matches=(await run("SELECT id,serial,brand,model,shell,cabinet,options,status,reserved_draft_id FROM htfo_inventory_spa WHERE lower(trim(serial))=lower(trim($1)) FOR UPDATE",[spa.serial])).rows;
   if(matches.length>1)throw Error('Multiple inventory units have this serial. Contact management.');
   let unit=matches[0];
   if(!unit){
    if(spa.inventory_unit_id)throw Error('The selected physical spa no longer matches this serial.');
    if(process.env.HTFO_INVENTORY_LIVE_RESERVATIONS!=='true')throw Error('Inventory reservations are not enabled. Contact management.');
    const location=d.sales_department==='wexford_sales'?'Wexford':d.sales_department==='monroeville_sales'?'Monroeville':'Warehouse';
    // A signed in-stock sale can register its actual serial directly. Cost is unknown
    // until management enters it; do not create any separate sale or payment.
    unit=(await run(`INSERT INTO htfo_inventory_spa(serial,brand,model,shell,cabinet,options,location)
     VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(serial) DO NOTHING
     RETURNING id,serial,brand,model,shell,cabinet,options,status,reserved_draft_id`,
     [spa.serial,spa.brand,spa.model,spa.shell||'',spa.cabinet||'',spa.manufacturer_add_ons||'',location])).rows[0];
    if(!unit)throw Error('This stock serial was just registered by another sale. Recheck the agreement.');
    await run('INSERT INTO htfo_inventory_movements(spa_id,location,reason,actor_id) VALUES($1,$2,$3,$4)',[unit.id,location,'Registered actual serial during agreement '+draft.id+' finalization; wholesale cost not yet recorded',req.user.sub]);
   }
   if((spa.inventory_unit_id&&Number(unit.id)!==Number(spa.inventory_unit_id))||unit.brand!==spa.brand||unit.model!==spa.model||(unit.shell||'')!==(spa.shell||'')||(unit.cabinet||'')!==(spa.cabinet||'')||(unit.options||'')!==(spa.manufacturer_add_ons||''))throw Error('Stock serial and configuration must match inventory. Verify the spa or choose the listed physical unit.');
   spa.serial=unit.serial;
   if(unit.status==='available'&&!unit.reserved_draft_id){
    if(process.env.HTFO_INVENTORY_LIVE_RESERVATIONS!=='true')throw Error('Inventory reservations are not enabled. Contact management.');
    if((await run("SELECT id FROM htfo_inventory_spa WHERE reserved_draft_id=$1 AND id<>$2 FOR UPDATE",[draft.id,unit.id])).rowCount)throw Error('Another spa is already reserved to this agreement. Contact management before changing units.');
    await run("UPDATE htfo_inventory_spa SET status='reserved',reserved_draft_id=$2,updated_at=NOW() WHERE id=$1",[unit.id,draft.id]);
    await run('INSERT INTO htfo_inventory_movements(spa_id,reason,actor_id) VALUES($1,$2,$3)',[unit.id,'Reserved at finalization for agreement '+draft.id,req.user.sub]);
   }else if(unit.status!=='reserved'||String(unit.reserved_draft_id)!==String(draft.id))throw Error('This spa is already reserved or sold to another agreement.');
   spa.inventory_unit_id=Number(unit.id);
   await requireAgreementReservation(run,draft.id,spa,true);
   if(Number(draft.document.spa.inventory_unit_id)!==Number(unit.id)||draft.document.spa.serial!==spa.serial)await run('UPDATE crm_sales_drafts SET document=$2::jsonb WHERE id=$1',[draft.id,JSON.stringify(d)]);
  }
  // Customer profile association: retain the CRM lead ID if known, otherwise resolve unambiguously by email.
  let submissionId=d.submission_id||null;
  if(!submissionId){
   const matches=(await run("SELECT submission_id FROM crm_website_leads WHERE deleted_at IS NULL AND lower(email)=lower($1) ORDER BY received_at DESC LIMIT 2",[d.customer.email])).rows;
   if(matches.length===1)submissionId=matches[0].submission_id;
   else if(matches.length>1)throw Error('Multiple customer profiles have this email. Open the correct customer profile before executing');
  }
  if(submissionId){
   const found=(await run('SELECT submission_id FROM crm_website_leads WHERE submission_id=$1 AND deleted_at IS NULL',[submissionId])).rows;
   if(!found.length)throw Error('Linked customer profile was not found. Reopen the agreement from the customer profile');
  }else{
   submissionId='signed-'+randomBytes(10).toString('hex');
   await run(`INSERT INTO crm_website_leads(submission_id,first_name,last_name,email,phone,source,note,payload,product_interest,brand_interest,model_interest,assigned_to,showroom,lifecycle_stage,pipeline_stage,has_opportunity,received_at,updated_at)
     VALUES($1,$2,$3,$4,$5,'Walk-In','Sales agreement customer profile',$6::jsonb,$7,$8,$9,$10,$11,'Customer','Won',true,NOW(),NOW())`,
    [submissionId,d.customer.first_name,d.customer.last_name,d.customer.email,d.customer.phone,JSON.stringify({created_by_signed_agreement:draft.id}),'Hot Tub',d.spa.brand,d.spa.model,req.user.name||req.user.username,d.location]);
  }
  invoiceNumber=(await run('SELECT htfo_next_spa_invoice($1) AS num',[executedAt])).rows[0].num;
   const pdf=await signedPdf(d,invoiceNumber,{executed_at:executedAt,customer_name:customerName,salesperson_name:salesName,customer_png,salesperson_png,terms_text:terms,terms_version:termsVersion});
  hash=createHash('sha256').update(pdf).digest('hex');
  await run(`INSERT INTO crm_sales_executed_contracts
   (draft_id,submission_id,customer_email,salesperson_email,executed_document,customer_name,salesperson_name,customer_signature,salesperson_signature,terms_text,terms_version,pdf_data,pdf_sha256,executed_at,invoice_number)
   VALUES($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
   [draft.id,submissionId,d.customer.email,salesEmail,JSON.stringify(d),customerName,salesName,customer_png,salesperson_png,terms,termsVersion,pdf,hash,executedAt,invoiceNumber]);
  // Confirm the handoff even if the defensive trigger deferred it.
  const sync=(await run("SELECT htfo_link_signed_customer($1,$2::jsonb) AS outcome",[draft.id,JSON.stringify(d.customer)])).rows[0]?.outcome;
  const linked=(await run("SELECT c.id FROM crm_signed_customer_links l JOIN service_customers c ON c.id=l.customer_id WHERE l.draft_id=$1 AND c.active AND c.archived_at IS NULL",[draft.id])).rows[0];
  if(!linked)throw Error(sync==='review'?'Operations customer has duplicate or archived matches. Contact management to resolve.':'Operations customer could not be linked. No signed agreement was saved; contact management.');
  operationsCustomerId=linked.id;

  });
  res.status(201).json({ok:true,draft_id:draft.id,invoice_number:invoiceNumber,sha256:hash,stored:true,operations_customer_id:operationsCustomerId,document:d,delivery:'pending'});
 }catch(e){res.status(400).json({error:e.message||'Could not execute contract'})}
});
router.get('/crm/v1/leads/:submissionId/signed-contracts',...guard,salesIdentity,async(req,res)=>{
 try{await ensureExecutedContracts();const rows=(await q('SELECT draft_id,invoice_number,customer_name,executed_at,pdf_sha256,sent_customer_at,sent_salesperson_at,sent_owner_at FROM crm_sales_executed_contracts WHERE submission_id=$1 ORDER BY executed_at DESC',[req.params.submissionId])).rows;res.json(rows)}catch(e){res.status(500).json({error:'Could not load signed agreements'})}
});
router.get('/crm/v1/sales-drafts/:id/executed-pdf',...guard,salesIdentity,async(req,res)=>{
 try{
  await ensureExecutedContracts();
  const row=(await q('SELECT c.invoice_number,c.pdf_data,c.executed_document,c.executed_at,c.customer_signature,c.salesperson_signature,c.customer_name,c.salesperson_name,c.terms_text,c.terms_version,d.owner_user_id FROM crm_sales_executed_contracts c JOIN crm_sales_drafts d ON d.id=c.draft_id WHERE c.draft_id=$1',[req.params.id])).rows[0];
  if(!row)return res.status(404).json({error:'Executed contract not found'});
  if(!salesAdmin(req)&&String(row.owner_user_id)!==String(req.user.sub)){
   if(!mayRequestAcrossSales(req)||!(await q('SELECT 1 FROM crm_sales_drafts WHERE id=$1 AND archived_at IS NULL',[req.params.id])).rowCount)return res.status(403).json({error:'Not authorized'});
  }
  res.set('Cache-Control','private, no-store');
  if(req.query.print==='duplex'){
   if(!row.executed_at||!row.terms_text||!row.customer_signature||!row.salesperson_signature)return res.status(409).json({error:'Print copy unavailable. Download the original PDF.'});
   const printable=await signedPdf(row.executed_document,row.invoice_number,{
    customer_name:row.customer_name,salesperson_name:row.salesperson_name,
    customer_png:row.customer_signature,salesperson_png:row.salesperson_signature,
    terms_text:row.terms_text,terms_version:row.terms_version,executed_at:row.executed_at,print_copy:true
   });
   return res.type('application/pdf').set('Cache-Control','private, no-store').set('Content-Disposition','attachment; filename="HTFO-Print-'+row.invoice_number+'.pdf"').send(printable);
  }
  res.type('application/pdf').set('Content-Disposition','attachment; filename="HTFO-Signed-'+req.params.id+'.pdf"').send(row.pdf_data);
 }catch(e){res.status(500).json({error:'Unable to read signed contract'})}
});
router.get('/crm/v1/sales-drafts/:id/execution-status',...guard,salesIdentity,async(req,res)=>{try{
 await ensureSalesDrafts();await ensureExecutedContracts();
 const d=(await q('SELECT owner_user_id FROM crm_sales_drafts WHERE id=$1',[req.params.id])).rows[0];
 if(!d)return res.status(404).json({error:'Agreement not found'});
 if(!salesAdmin(req)&&String(d.owner_user_id)!==String(req.user.sub))return res.status(403).json({error:'Not authorized'});
 const signed=(await q('SELECT draft_id,invoice_number,executed_at,sent_customer_at,sent_salesperson_at,sent_owner_at,last_error FROM crm_sales_executed_contracts WHERE draft_id=$1',[req.params.id])).rows[0];
 res.json(signed?{executed:true,executed_at:signed.executed_at,customer_sent:!!signed.sent_customer_at,salesperson_sent:!!signed.sent_salesperson_at,owner_sent:!!signed.sent_owner_at,delivery_error:signed.last_error||null}:{executed:false,customer_sent:false,salesperson_sent:false,owner_sent:false});
 }catch(e){res.status(500).json({error:'Unable to read signing status'})}});
router.post('/crm/v1/sales-drafts/:id/send-executed',...guard,salesIdentity,async(req,res)=>{
 try{
  await ensureExecutedContracts();
  const row=(await q('SELECT c.*,d.owner_user_id FROM crm_sales_executed_contracts c JOIN crm_sales_drafts d ON d.id=c.draft_id WHERE c.draft_id=$1',[req.params.id])).rows[0];
  if(!row)return res.status(404).json({error:'No executed contract to deliver'});
  if(!salesAdmin(req)&&String(row.owner_user_id)!==String(req.user.sub))return res.status(403).json({error:'Not authorized'});
  const list=[['customer',row.customer_email,row.customer_name,'sent_customer_at'],['salesperson',row.salesperson_email,row.salesperson_name,'sent_salesperson_at'],['owner','ray@hottubfactoryoutlet.com','HTFO Owner','sent_owner_at']];
  const sent=[];for(const [role,to,name,column] of list){
   if(row[column]){sent.push(role+': already sent');continue}
   const author={username:req.user.username,name:req.user.name};
   await sendContractPdf(to,name,'Signed HTFO Sales Agreement - Invoice #'+row.invoice_number,'Attached is the signed sales agreement for '+row.customer_name+'.', 'HTFO-Signed-'+row.invoice_number+'.pdf',row.pdf_data,author);
   await q('UPDATE crm_sales_executed_contracts SET '+column+'=NOW(),last_error=NULL WHERE draft_id=$1',[row.draft_id]);sent.push(role+': delivered');
  }
  res.json({ok:true,deliveries:sent});
 }catch(e){res.status(502).json({error:e.message||'Email delivery incomplete; retry will skip completed recipients'})}
});
function classifyOrderItems(items=[]){
 const liftRe=/(?:cover\s*lift|spa\s*lift|lift|roller|LFSE|CLP100|VSL400|VSLA201)/i;
 const stepRe=/(?:steps?|spa\s*step|STCS|STDS)/i;
 const lifts=[],steps=[],accessories=[];
 for(const raw of Array.isArray(items)?items:[]){
   const x={quantity:Number(raw?.quantity)||1,description:String(raw?.description||'').trim()};
   if(!x.description)continue;
   if(liftRe.test(x.description))lifts.push(x);
   else if(stepRe.test(x.description))steps.push(x);
   else accessories.push(x);
 }
 const fmt=xs=>xs.map(x=>x.quantity+' × '+x.description).join('; ');
 return {cover_lift_model:fmt(lifts),step_model:fmt(steps),accessories:fmt(accessories)};
}
function orderLogRow(r){
 const d=r.document||{},parts=classifyOrderItems(d.items||[]),customer=d.customer||{},spa=d.spa||{};
 return {
   agreement_id:r.id,invoice_number:r.invoice_number,
   status:'Signed',
   sale_date:d.contract_date||String(r.executed_at||'').slice(0,10),
   executed_at:r.executed_at||null,
   last_updated:r.updated_at||null,
   salesperson:d.salesperson||r.created_by||'',
   customer_name:[customer.first_name,customer.last_name].filter(Boolean).join(' '),
   customer_last_name:customer.last_name||'',
   customer_phone:customer.phone||'',
   brand:spa.brand||'',
   model:spa.model||'',
   sales_department:d.sales_department||'unassigned',
   serial:spa.serial||'',
   acrylic_color:spa.shell||'',
   cabinet_color:spa.cabinet||'',
   manufacturer_add_ons:spa.manufacturer_add_ons||'',
   cover_lift_model:parts.cover_lift_model,
   step_model:parts.step_model,
   accessories:parts.accessories,
   location:d.location||'',
   total:Number(d.totals?.total||0)/100,
   paid:Number(d.totals?.paid||0)/100,
   balance:Number(d.totals?.balance||0)/100
 };
}
async function signedOrderLogRows(){
 await ensureSalesDrafts();await ensureExecutedContracts();
 const rows=(await q(`SELECT d.id,d.document,d.created_by,d.updated_at,e.invoice_number,e.executed_at
   FROM crm_sales_drafts d
   JOIN crm_sales_executed_contracts e ON e.draft_id=d.id
   WHERE d.archived_at IS NULL
   ORDER BY e.executed_at DESC,d.id DESC
   LIMIT 2000`)).rows;
 return rows.map(orderLogRow);
}
router.get('/crm/v1/admin/order-list',...guard,salesIdentity,async(req,res)=>{
 if(!salesAdmin(req))return res.status(403).json({error:'Order list is restricted to the administrator'});
 try{res.json(await signedOrderLogRows())}catch(e){res.status(500).json({error:e.message})}
});
router.get('/crm/v1/admin/order-list.csv',...guard,salesIdentity,async(req,res)=>{
 if(!salesAdmin(req))return res.status(403).json({error:'Order list is restricted to the administrator'});
 try{
   const rows=await signedOrderLogRows();
   const cols=[
     ['Invoice #','invoice_number'],['Agreement ID','agreement_id'],['Sale Date','sale_date'],['Salesperson','salesperson'],['Customer','customer_name'],
     ['Sales Department','sales_department'],['Brand','brand'],['Model','model'],['Serial #','serial'],['Acrylic Color','acrylic_color'],
     ['Cabinet Color','cabinet_color'],['Manufacturer Add-ons','manufacturer_add_ons'],['Cover Lift','cover_lift_model'],
     ['Steps','step_model'],['Accessories','accessories'],['Location','location'],['Total','total'],['Paid','paid'],['Balance','balance']
   ];
   const csvCell=v=>'"'+String(v??'').replaceAll('"','""')+'"';
   const out=[cols.map(x=>csvCell(x[0])).join(','),...rows.map(row=>cols.map(x=>csvCell(row[x[1]])).join(','))].join('\n');
   res.setHeader('Content-Type','text/csv; charset=utf-8');
   res.setHeader('Content-Disposition','attachment; filename="HTFO-Sales-Order-Log.csv"');
   res.send('\ufeff'+out);
 }catch(e){res.status(500).json({error:e.message})}
});
// Owner-only archival keeps signed PDFs and payment evidence intact while excluding test records from active reports.
router.post('/crm/v1/admin/sales-drafts/:id/archive',...guard,salesIdentity,async(req,res)=>{
 if(!['owner','admin'].includes(String(req.user?.role||'').toLowerCase()))return res.status(403).json({error:'Owner or administrator access required'});
 const id=Number(req.params.id),reason=String(req.body?.reason||'').trim(),kind=String(req.body?.kind||'test');
 if(!Number.isSafeInteger(id)||id<1||reason.length<10||reason.length>500)return res.status(400).json({error:'Provide an agreement ID and a reason of at least 10 characters'});
 if(!['test','cancelled'].includes(kind))return res.status(400).json({error:'Choose test or cancelled'});
 try{
  await ensureSalesDrafts();await ensureExecutedContracts();
  const result=await transaction(async run=>{
   const row=(await run('SELECT * FROM crm_sales_drafts WHERE id=$1 FOR UPDATE',[id])).rows[0];
   if(!row)return {status:404,error:'Agreement not found'};
   if(row.archived_at)return {status:409,error:'Agreement has already been archived'};
   const doc=row.document||{};
   const signed=(await run('SELECT id FROM crm_sales_executed_contracts WHERE draft_id=$1',[id])).rowCount>0;
   const recorded=Array.isArray(doc.payments)&&doc.payments.some(p=>Number(p.amount)>0);
   const financed=Number(doc.finance?.amount||0)>0;
   // A genuine cancellation with payments must be refunded/reconciled before removing its receivable.
   if(financed)return {status:409,error:'This agreement has financing. Reconcile or cancel financing before archiving.'};
   if(kind==='cancelled'&&recorded)return {status:409,error:'A payment is recorded. Reconcile any real charge, cash or check before removing a cancelled agreement.'};
   // Test documents may contain simulated payment lines. Only the owner may attest no real funds.
   const testAttested=kind==='test'&&req.body?.test_data_confirmed===true;
   if((recorded||signed)&&kind==='test'&&!testAttested)
    return {status:409,error:'Signed or payment-recorded test agreement: owner must explicitly attest that no real payment or legal sale occurred.'};
   if(signed&&kind==='cancelled'&&req.body?.customer_cancelled!==true)
    return {status:409,error:'Confirm that the customer cancellation is documented before removing a signed agreement.'};
   // Never allow test removal to conceal an actual confirmed online transaction or paid commission.
   const gatewayTable=(await run("SELECT to_regclass('crm_authorize_payment_requests') AS name")).rows[0]?.name;
   if(gatewayTable){
    const confirmed=(await run("SELECT 1 FROM crm_authorize_payment_requests WHERE draft_id=$1 AND (status='confirmed' OR processor_transaction_id IS NOT NULL) LIMIT 1",[id])).rowCount;
    if(confirmed)return {status:409,error:'A processor-confirmed payment exists. Refund/reconcile it first; test deletion is unavailable.'};
   }
   const commissionTable=(await run("SELECT to_regclass('htfo_sales_commissions') AS name")).rows[0]?.name;
   if(commissionTable){
    const paidCommission=(await run('SELECT 1 FROM htfo_sales_commissions WHERE draft_id=$1 AND paid_at IS NOT NULL LIMIT 1',[id])).rowCount;
    if(paidCommission)return {status:409,error:'A paid commission is associated with this agreement. Payroll reconciliation is required.'};
   }
   const hasSoldColumn=(await run("SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='htfo_inventory_spa' AND column_name='sold_draft_id') AS present")).rows[0]?.present;
   const units=(await run(hasSoldColumn
    ?'SELECT id,status FROM htfo_inventory_spa WHERE reserved_draft_id=$1 OR sold_draft_id=$1'
    :'SELECT id,status FROM htfo_inventory_spa WHERE reserved_draft_id=$1',[id])).rows;
   if(units.some(unit=>['sold','delivered'].includes(unit.status)))
    return {status:409,error:'This agreement has a sold or delivered serialized spa. Reconcile the physical return before archiving.'};
   // Unsigned test agreements must not leave a spa reserved indefinitely.
   // Signed cancellations require separate inventory review and customer confirmation.
   if(!signed){
    const held=(await run("SELECT id,location FROM htfo_inventory_spa WHERE reserved_draft_id=$1 AND status='reserved' FOR UPDATE",[id])).rows;
    for(const unit of held){
     await run("UPDATE htfo_inventory_spa SET status='available',reserved_draft_id=NULL,updated_at=NOW() WHERE id=$1",[unit.id]);
     await run("INSERT INTO htfo_inventory_movements(spa_id,location,delta,reason,actor_id) VALUES($1,$2,0,$3,$4)",[unit.id,unit.location,'Released unsigned archived agreement '+id,Number(req.user.sub)]);
    }
   }
   // Signed agreements are retained permanently; archival does not cancel legal obligations.
   const updated=(await run('UPDATE crm_sales_drafts SET archived_at=NOW(),archived_by=$2,archive_reason=$3,archive_kind=$4,updated_at=NOW() WHERE id=$1 RETURNING id,archived_at,archived_by,archive_reason,archive_kind',[id,String(req.user.name||req.user.username||req.user.sub),reason+(testAttested?' | OWNER ATTESTATION: No real funds received and no genuine sale.':''),kind])).rows[0];
   return {status:200,agreement:updated,was_signed:signed,warning:signed?'Original signed record retained in audit history. Inventory reservations require separate review.':''};
  });
  res.status(result.status).json(result.error?{error:result.error}:{ok:true,...result});
 }catch(e){res.status(500).json({error:'Unable to archive agreement safely'})}
});
router.get('/crm/v1/admin/sales-drafts/archived',...guard,salesIdentity,async(req,res)=>{
 if(!['owner','admin'].includes(String(req.user?.role||'').toLowerCase()))return res.status(403).json({error:'Owner or administrator access required'});
 try{await ensureSalesDrafts();const rows=(await q('SELECT id,document,archived_at,archived_by,archive_reason,archive_kind FROM crm_sales_drafts WHERE archived_at IS NOT NULL ORDER BY archived_at DESC LIMIT 100')).rows;res.set('Cache-Control','no-store').json(rows)}
 catch{res.status(500).json({error:'Archived agreement list unavailable'})}
});

router.get('/crm/v1/sales-drafts',...guard,salesIdentity,async(req,res)=>{try{await ensureSalesDrafts();await ensureExecutedContracts();res.json((await q('SELECT d.*, e.invoice_number, (e.draft_id IS NOT NULL) AS executed FROM crm_sales_drafts d LEFT JOIN crm_sales_executed_contracts e ON e.draft_id=d.id WHERE d.archived_at IS NULL ORDER BY d.updated_at DESC LIMIT 200')).rows)}catch(e){res.status(500).json({error:e.message})}});
router.post('/crm/v1/sales-drafts',...guard,salesIdentity,async(req,res)=>{try{const document=validateSalesDraft(req.body);document.salesperson=req.user.name||req.user.username;await ensureSalesDrafts();const who=String(req.user.name||req.user.username);res.status(201).json((await q('INSERT INTO crm_sales_drafts(document,created_by,updated_by,owner_user_id) VALUES($1::jsonb,$2,$2,$3) RETURNING *',[JSON.stringify(document),who,req.user.sub])).rows[0])}catch(e){res.status(400).json({error:e.message})}});
router.put('/crm/v1/sales-drafts/:id',...guard,salesIdentity,async(req,res)=>{try{const document=validateSalesDraft(req.body);const version=Number(req.body.version);if(!Number.isInteger(version)||version<1)return res.status(400).json({error:'Draft version is required'});await ensureSalesDrafts();const existing=(await q('SELECT owner_user_id,document FROM crm_sales_drafts WHERE id=$1',[req.params.id])).rows[0];if(!existing||(!salesAdmin(req)&&String(existing.owner_user_id)!==String(req.user.sub)))return res.status(404).json({error:'Agreement not found'});await ensureExecutedContracts();if((await q('SELECT 1 FROM crm_sales_executed_contracts WHERE draft_id=$1',[req.params.id])).rowCount)return res.status(409).json({error:'Signed agreement is locked; use a customer-authorized change order'});if(existing.document.promo_code&&req.body.promo_code===undefined)return res.status(409).json({error:'Refresh the CRM before changing an agreement with a promo code.'});document.salesperson=existing.document.salesperson||'';const who=String(req.user.name||req.user.username);const params=[JSON.stringify(document),who,req.params.id,version];let access='';if(!salesAdmin(req)){params.push(req.user.sub);access=' AND owner_user_id=$5'}const row=(await q('UPDATE crm_sales_drafts SET document=$1::jsonb,version=version+1,updated_by=$2,updated_at=NOW() WHERE id=$3 AND version=$4'+access+' RETURNING *',params)).rows[0];if(!row)return res.status(409).json({error:'This draft changed or no longer exists. Reopen it from the log before saving.'});res.json(row)}catch(e){res.status(400).json({error:e.message})}});

// Customer-authorized revisions. Snapshots are retained; commission ownership is never reassigned.
let changeSchemaPromise;
async function ensureChangeOrders(){if(!changeSchemaPromise)changeSchemaPromise=(async()=>{await ensureSalesDrafts();await q(`CREATE TABLE IF NOT EXISTS crm_sales_change_orders(
 id BIGSERIAL PRIMARY KEY,draft_id BIGINT NOT NULL REFERENCES crm_sales_drafts(id),base_version INTEGER NOT NULL,
 base_document JSONB NOT NULL,proposed_document JSONB NOT NULL,document_hash TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending',reason TEXT NOT NULL,created_by TEXT NOT NULL,created_user JSONB NOT NULL,
 token_hash TEXT UNIQUE,expires_at TIMESTAMPTZ,delivery_channel TEXT,delivery_status TEXT,delivery_error TEXT,
 signed_name TEXT,signed_at TIMESTAMPTZ,signer_ip TEXT,signer_agent TEXT,consent_text TEXT,
 cancelled_by TEXT,cancelled_at TIMESTAMPTZ,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
 CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_change_pending ON crm_sales_change_orders(draft_id) WHERE status='pending'`)})().catch(e=>{changeSchemaPromise=null;throw e});return changeSchemaPromise}
const changeConsent='I have reviewed the original and updated agreement details, including the pricing difference. I authorize these changes and agree to use my typed name as my electronic signature for this change order.';
const changeHash=value=>createHash('sha256').update(String(value)).digest('hex');
const customerReviewUrl=raw=>'https://htfo-service-operations.onrender.com/api/service/crm/v1/change-orders/customer#'+raw;
function changedSalesDocument(original,input){
 if(original.promo_code&&input.promo_code===undefined)throw Error('Refresh the CRM before changing an agreement with a promo code.');
 const proposed=validateSalesDraft({...original,spa:input.spa,msrp:input.msrp,discount:input.discount,manual_discount:input.manual_discount??input.discount,promo_code:input.promo_code??original.promo_code,promo_kind:input.promo_kind??original.promo_kind,items:input.items,tax_rate:input.tax_rate,notes:input.notes});
 // Contacts, payments, financing, salesperson and original terms cannot be changed through a change order.
 proposed.customer=original.customer;proposed.payments=original.payments;proposed.finance=original.finance;proposed.salesperson=original.salesperson;
 proposed.status=original.status;proposed.terms_version=original.terms_version;return proposed;
}
const changeFields=['spa','msrp','discount','manual_discount','promo_code','promo_kind','promo_discount','items','tax_rate','notes'];
const stableChangeJSON=v=>JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.entries(x).sort(([a],[b])=>a.localeCompare(b))):x);
const commercialChanged=(a,b)=>{const left=validateSalesDraft(a),right=validateSalesDraft(b);return changeFields.some(k=>stableChangeJSON(left[k])!==stableChangeJSON(right[k]))};
function agreementCopy(d){const money=n=>'$'+(Number(n||0)/100).toFixed(2);return[
 'HOT TUB FACTORY OUTLET — UPDATED DRAFT AGREEMENT',
 'This change approval does not replace the original purchase-contract signing step.',
 'Customer: '+[d.customer?.first_name,d.customer?.last_name].filter(Boolean).join(' '),
 'Address: '+[d.customer?.street,d.customer?.city,d.customer?.state,d.customer?.zip].filter(Boolean).join(', '),
 'Phone: '+(d.customer?.phone||''),'Email: '+(d.customer?.email||''),
 'Original salesperson: '+(d.salesperson||''),'Contract date: '+(d.contract_date||''),
 ...Object.entries(d.spa||{}).map(([k,v])=>k.replaceAll('_',' ')+': '+(v||'')),
 'Spa MSRP: '+money(d.msrp),'Manual discount: '+money(d.manual_discount??d.discount),...(d.promo_code?['Promo code: '+d.promo_code,'Duck Bucks savings: '+money(d.promo_discount)]:[]),
 ...(d.items||[]).map(x=>x.quantity+' × '+x.description+' @ '+money(x.unit_price)+' = '+money(x.quantity*x.unit_price)),
 'Subtotal: '+money(d.totals?.subtotal),'Tax ('+(d.tax_rate/100)+'%): '+money(d.totals?.tax),'Total: '+money(d.totals?.total),
 'Payments recorded: '+money(d.totals?.paid),'Balance: '+money(d.totals?.balance),
 'Financing bank: '+(d.finance?.bank||''),'Financed amount: '+money(d.finance?.amount),
 'Financing agreements completed: '+(d.finance?.complete?'Yes':'No'),
 ...(d.payments||[]).map(x=>'Payment: '+x.date+' · '+x.method+' · '+money(x.amount)+' · '+(x.reference||'')),
 'Notes: '+(d.notes||''),'Delivery and removal: HTFO in-house employees.'
 ].join('\n')}
async function dispatchChange(c,channel,staffUser){
 if(!['email','sms'].includes(channel))throw new Error('Choose email or text');
 const customer=c.base_document.customer||{},to=channel==='email'?customer.email:customer.phone;
 if(!to)throw new Error('The original agreement has no '+(channel==='email'?'email address':'phone number'));
 if(channel==='sms'&&await opted(to))throw new Error('Customer has opted out of text messages');
 const raw=randomBytes(32).toString('hex'),url=customerReviewUrl(raw),approved=c.status==='approved';
 await q("UPDATE crm_sales_change_orders SET token_hash=$2,expires_at=NOW()+INTERVAL '7 days',delivery_channel=$3,delivery_status='sending',delivery_error=NULL WHERE id=$1",[c.id,changeHash(raw),channel]);
 const subject=approved?'Your updated HTFO agreement — change order '+c.id:'Please review and sign HTFO change order '+c.id;
 const body=approved?('Your change order has been signed.\nSigned by '+c.signed_name+' on '+new Date(c.signed_at).toISOString()+'\n\n'+agreementCopy(c.proposed_document)+'\n\nView and print your signed change order and updated agreement:\n'+url):('Please review the requested changes to your HTFO agreement.\n\n'+c.reason+'\n\nOriginal total: $'+(c.base_document.totals.total/100).toFixed(2)+'\nUpdated total: $'+(c.proposed_document.totals.total/100).toFixed(2)+'\n\nReview both versions and sign here:\n'+url+'\n\nThis link expires in 7 days. No changes take effect until you approve.');
 try{if(channel==='email')await email(to,subject,body,[customer.first_name,customer.last_name].filter(Boolean).join(' '),staffUser,c.base_document.submission_id||null);else await sms(to,approved?'HTFO: Your signed change order and updated agreement are ready to view or print: '+url:'HTFO: Please review and sign your requested agreement changes: '+url);await q("UPDATE crm_sales_change_orders SET delivery_status='sent',delivery_error=NULL WHERE id=$1",[c.id]);return {sent:true,channel,to}}catch(e){await q("UPDATE crm_sales_change_orders SET delivery_status='failed',delivery_error=$2 WHERE id=$1",[c.id,String(e.message).slice(0,500)]);throw e}
}
router.get('/crm/v1/sales-drafts/:id/change-orders',...guard,salesIdentity,async(req,res)=>{try{await ensureChangeOrders();res.json((await q('SELECT id,draft_id,base_version,base_document,proposed_document,status,reason,created_by,created_at,delivery_channel,delivery_status,delivery_error,signed_name,signed_at,cancelled_by,cancelled_at FROM crm_sales_change_orders WHERE draft_id=$1 ORDER BY created_at DESC',[req.params.id])).rows)}catch(e){res.status(500).json({error:e.message})}});
router.post('/crm/v1/sales-drafts/:id/change-orders',...guard,salesIdentity,async(req,res)=>{try{await ensureChangeOrders();const base=(await q('SELECT * FROM crm_sales_drafts WHERE id=$1',[req.params.id])).rows[0];if(!base)return res.status(404).json({error:'Agreement not found'});if(Number(req.body.version)!==base.version)return res.status(409).json({error:'Reopen the latest agreement before proposing a change'});const reason=String(req.body.reason||'').trim().slice(0,2000);if(!reason)return res.status(400).json({error:'Describe the customer-requested change'});const proposed=changedSalesDocument(base.document,req.body);if(!commercialChanged(base.document,proposed))return res.status(400).json({error:'No agreement changes were entered'});const row=(await q(`INSERT INTO crm_sales_change_orders(draft_id,base_version,base_document,proposed_document,document_hash,reason,created_by,created_user) SELECT id,version,document,$3::jsonb,$4,$5,$6,$7::jsonb FROM crm_sales_drafts WHERE id=$1 AND version=$2 RETURNING id,status`,[base.id,base.version,JSON.stringify(proposed),changeHash(stableChangeJSON(proposed)),reason,req.user.name||req.user.username,JSON.stringify(req.user)])).rows[0];if(!row)return res.status(409).json({error:'Agreement changed. Reopen it and try again.'});res.status(201).json(row)}catch(e){res.status(e.code==='23505'?409:400).json({error:e.code==='23505'?'A pending change order already exists. Review or cancel it first.':e.message})}});
router.post('/crm/v1/change-orders/:id/send',...guard,salesIdentity,async(req,res)=>{try{await ensureChangeOrders();const c=(await q('SELECT c.*,d.version current_version FROM crm_sales_change_orders c JOIN crm_sales_drafts d ON d.id=c.draft_id WHERE c.id=$1',[req.params.id])).rows[0];if(!c||!['pending','approved'].includes(c.status))return res.status(404).json({error:'Active change order not found'});if(c.status==='pending'&&c.base_version!==c.current_version)return res.status(409).json({error:'Agreement changed. Cancel this request and create a new one.'});res.json(await dispatchChange(c,req.body.channel,req.user))}catch(e){res.status(502).json({error:e.message})}});
router.post('/crm/v1/change-orders/:id/cancel',...guard,salesIdentity,async(req,res)=>{try{await ensureChangeOrders();const c=(await q("UPDATE crm_sales_change_orders SET status='cancelled',cancelled_at=NOW(),cancelled_by=$2,token_hash=NULL WHERE id=$1 AND status='pending' RETURNING id",[req.params.id,req.user.name||req.user.username])).rows[0];if(!c)return res.status(409).json({error:'Change order is no longer pending'});res.json({ok:true})}catch(e){res.status(400).json({error:e.message})}});
async function publicChange(raw){if(!/^[a-f0-9]{64}$/.test(String(raw||'')))return null;await ensureChangeOrders();return(await q("SELECT c.*,d.version current_version FROM crm_sales_change_orders c JOIN crm_sales_drafts d ON d.id=c.draft_id WHERE token_hash=$1 AND expires_at>NOW() AND c.status IN ('pending','approved')",[changeHash(raw)])).rows[0]||null}
router.post('/crm/v1/change-orders/customer/review',async(req,res)=>{res.setHeader('Cache-Control','no-store');try{const c=await publicChange(req.body.token);if(!c)return res.status(410).json({error:'This link is invalid, cancelled or expired. Please contact HTFO.'});const stale=c.status==='pending'&&c.current_version!==c.base_version;res.json({id:c.id,draft_id:c.draft_id,status:c.status,reason:c.reason,original:c.base_document,updated:c.proposed_document,signed_name:c.signed_name,signed_at:c.signed_at,document_hash:c.document_hash,consent_text:changeConsent,can_sign:c.status==='pending'&&!stale,stale,original_copy:agreementCopy(c.base_document),updated_copy:agreementCopy(c.proposed_document)})}catch(e){res.status(500).json({error:'Unable to load this change order'})}});
router.post('/crm/v1/change-orders/customer/sign',async(req,res)=>{res.setHeader('Cache-Control','no-store');try{if(req.body.consent!==true)return res.status(400).json({error:'Please confirm your approval and electronic signature consent'});const name=String(req.body.name||'').trim().slice(0,150);if(name.length<2)return res.status(400).json({error:'Enter your full name to sign'});const c=await publicChange(req.body.token);if(!c)return res.status(410).json({error:'This link has expired or is unavailable'});if(c.status==='approved')return res.json({ok:true,already_signed:true});const result=(await q(`WITH candidate AS (
 SELECT * FROM crm_sales_change_orders WHERE id=$1 AND token_hash=$2 AND status='pending' AND expires_at>NOW() FOR UPDATE
 ), changed AS (
 UPDATE crm_sales_drafts d SET document=c.proposed_document,version=d.version+1,updated_by=$3,updated_at=NOW() FROM candidate c WHERE d.id=c.draft_id AND d.version=c.base_version RETURNING d.id
 ) UPDATE crm_sales_change_orders c SET status='approved',signed_name=$4,signed_at=NOW(),signer_ip=$5,signer_agent=$6,consent_text=$7 FROM changed d WHERE c.id=$1 AND c.draft_id=d.id AND c.status='pending' RETURNING c.*`,[c.id,changeHash(req.body.token),'Customer-approved change order '+c.id,name,String(req.ip||'').slice(0,100),String(req.get('user-agent')||'').slice(0,500),changeConsent])).rows[0];if(!result)return res.status(409).json({error:'The agreement or change request has changed. Contact HTFO for an updated request.'});let notification='sent';try{const channel=result.base_document.customer?.email?'email':'sms';const customer=result.base_document.customer||{},url=customerReviewUrl(req.body.token);if(channel==='email')await email(customer.email,'Your signed HTFO change order '+result.id,'Signed by '+name+'\n\n'+agreementCopy(result.proposed_document)+'\n\nView and print the signed change order and updated copy:\n'+url,[customer.first_name,customer.last_name].filter(Boolean).join(' '),result.created_user,result.base_document.submission_id||null);else{if(await opted(customer.phone))throw new Error('Customer opted out of texts');await sms(customer.phone,'HTFO: Your signed change order and updated agreement are available to view and print: '+url)}await q("UPDATE crm_sales_change_orders SET delivery_status='receipt_sent',delivery_error=NULL WHERE id=$1",[result.id])}catch(e){notification='failed';await q("UPDATE crm_sales_change_orders SET delivery_status='receipt_failed',delivery_error=$2 WHERE id=$1",[result.id,String(e.message).slice(0,500)])}res.json({ok:true,notification})}catch(e){res.status(500).json({error:'Unable to apply this change order. Please reload before trying again.'})}});

const changeCustomerPage=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>HTFO change order</title><style>
*{box-sizing:border-box}body{margin:0;background:#f3f6f8;color:#172331;font:16px system-ui,-apple-system,sans-serif}main{max-width:960px;margin:auto;padding:22px}header{background:#082642;color:white;padding:24px}h1{font-size:26px;margin:4px 0}section,details{background:white;border:1px solid #dbe4ea;border-radius:12px;padding:18px;margin:16px 0}.note{background:#fff7e5;border:1px solid #ead9a4;padding:14px;border-radius:10px}table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;vertical-align:top;padding:10px;border-bottom:1px solid #dbe4ea;white-space:pre-wrap;overflow-wrap:anywhere}th{color:#082642}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.6 system-ui}label{display:block;margin:14px 0}input[type=text]{display:block;width:100%;padding:13px;border:1px solid #8ba5b8;border-radius:8px;font:inherit;margin-top:8px}input[type=checkbox]{width:22px;height:22px;vertical-align:middle;margin-right:8px}button{padding:13px 18px;min-height:46px;border:0;border-radius:8px;background:#0b79b7;color:white;font:700 16px system-ui;cursor:pointer}button:disabled{opacity:.55}summary{cursor:pointer;font-weight:700;padding:6px}#status{white-space:pre-wrap;line-height:1.6}#signed{background:#eaf4ec;padding:15px;border-radius:10px;white-space:pre-wrap}small{color:#617181}@media(max-width:600px){main{padding:12px}th,td{padding:7px;font-size:13px}h1{font-size:22px}}@media print{header{background:white;color:black}body{background:white}#signForm,#printButton{display:none}section,details{break-inside:avoid;border:0;padding:0}main{max-width:none}pre{font-size:11px}}
</style><script src="/api/service/crm/v1/change-orders/customer.js" defer></script></head><body><header><div>HOT TUB FACTORY OUTLET</div><h1>Review your change order</h1></header><main><p id="status" role="status">Loading your secure change order…</p><div id="content" hidden><p id="draftNote" class="note">This approves changes to a draft agreement. Initial purchase-contract signing is a separate step.</p><h2 id="title"></h2><p id="reason"></p><section><h3>What changes</h3><table><thead><tr><th>Item</th><th>Original</th><th>Updated</th></tr></thead><tbody id="changes"></tbody></table><p id="price"></p></section><details><summary>Original agreement copy</summary><pre id="original"></pre></details><details open><summary>Updated agreement copy</summary><pre id="updated"></pre></details><div id="signed" hidden></div><form id="signForm"><section><h3>Customer authorization</h3><p id="consentText"></p><label>Full name — electronic signature<input id="signature" type="text" autocomplete="name" maxlength="150" minlength="2" required></label><label><input id="consent" type="checkbox" required>I approve the changes shown and consent to sign electronically.</label><button id="signButton">Sign and authorize changes</button><p><small>Anyone with this private link can view the agreement. Keep it private. Please contact HTFO if anything is incorrect.</small></p></section></form><button id="printButton" type="button">Print / Save PDF</button></div></main></body></html>`;
const changeCustomerScript=String.raw`(()=>{
const root='/api/service/crm/v1/change-orders/customer',token=location.hash.slice(1),Q=s=>document.querySelector(s),money=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(n||0)/100);
async function request(path,data){const r=await fetch(root+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,token})}),j=await r.json();if(!r.ok)throw new Error(j.error||'Unable to complete this request');return j}
function row(label,old,value){if(String(old??'')===String(value??''))return;const tr=document.createElement('tr');for(const v of [label,old??'',value??'']){const td=document.createElement('td');td.textContent=String(v);tr.append(td)}Q('#changes').append(tr)}
const items=d=>(d.items||[]).map(x=>x.quantity+' × '+x.description+' @ '+money(x.unit_price)+' = '+money(x.quantity*x.unit_price)).join('\n');
async function load(){try{const c=await request('/review',{});Q('#content').hidden=false;Q('#title').textContent='Change order '+c.id+' · Agreement '+c.draft_id;Q('#reason').textContent=c.reason;Q('#draftNote').hidden=c.original.status!=='draft';Q('#original').textContent=c.original_copy;Q('#updated').textContent=c.updated_copy;Q('#consentText').textContent=c.consent_text;Q('#changes').replaceChildren();const a=c.original,b=c.updated;for(const key of new Set([...Object.keys(a.spa||{}),...Object.keys(b.spa||{})]))row(key.replaceAll('_',' '),a.spa?.[key],b.spa?.[key]);for(const [key,label]of [['msrp','Spa MSRP'],['discount','Manual discount']])row(label,money(a[key]),money(b[key]));row('Accessories / services',items(a),items(b));row('Sales tax rate',a.tax_rate/100+'%',b.tax_rate/100+'%');row('Notes',a.notes,b.notes);row('Total price',money(a.totals.total),money(b.totals.total));row('Balance',money(a.totals.balance),money(b.totals.balance));const difference=b.totals.total-a.totals.total;Q('#price').textContent='Original total: '+money(a.totals.total)+' · Updated total: '+money(b.totals.total)+' · Difference: '+money(difference);Q('#signForm').hidden=!c.can_sign;Q('#signed').hidden=c.status!=='approved';if(c.status==='approved')Q('#signed').textContent='APPROVED CHANGE ORDER\nElectronically signed by '+c.signed_name+'\n'+new Date(c.signed_at).toLocaleString()+'\nDocument reference: '+c.document_hash;Q('#status').textContent=c.stale?'This request has been superseded by an agreement update. Please contact HTFO for a new request.':c.status==='approved'?'Your approved changes have been saved. You can print or save your updated copy below.':'Please review all changes and updated pricing before signing.'}catch(e){Q('#status').textContent=e.message;Q('#content').hidden=true}}
Q('#signForm').onsubmit=async e=>{e.preventDefault();Q('#signButton').disabled=true;Q('#status').textContent='Saving your authorization…';try{const r=await request('/sign',{name:Q('#signature').value,consent:Q('#consent').checked});await load();if(r.notification==='failed')Q('#status').textContent+=' Your changes are approved, but the confirmation message could not be sent. Please save this copy or contact HTFO.'}catch(e){Q('#status').textContent=e.message}finally{Q('#signButton').disabled=false}};Q('#printButton').onclick=()=>{document.querySelectorAll('details').forEach(d=>d.open=true);window.print()};load();
})();`;
router.get('/crm/v1/change-orders/customer',(_req,res)=>{res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');res.type('html').send(changeCustomerPage)});
router.get('/crm/v1/change-orders/customer.js',(_req,res)=>{res.setHeader('Cache-Control','no-store');res.type('application/javascript').send(changeCustomerScript)});

// Group by verified contact identifiers, never by display name.
const threadPhoneSql=column=>{const d=`regexp_replace(coalesce(${column},''),'[^0-9]','','g')`;return `(CASE WHEN length(${d})=11 AND left(${d},1)='1' THEN substring(${d} from 2) ELSE ${d} END)`};
let threadSchemaPromise;
async function ensureThreadSchema(){if(!threadSchemaPromise)threadSchemaPromise=(async()=>{await ensure();await q(`
 CREATE INDEX IF NOT EXISTS idx_crm_thread_lead_phone ON crm_website_leads ((${threadPhoneSql('phone')})) WHERE deleted_at IS NULL;
 CREATE INDEX IF NOT EXISTS idx_crm_thread_lead_email ON crm_website_leads ((lower(trim(coalesce(email,''))))) WHERE deleted_at IS NULL;
 CREATE INDEX IF NOT EXISTS idx_crm_thread_sms_date ON crm_sms_messages(created_at DESC);
 CREATE INDEX IF NOT EXISTS idx_crm_thread_email_date ON crm_email_messages((COALESCE(received_at,created_at)) DESC);`);})().catch(e=>{threadSchemaPromise=null;throw e});return threadSchemaPromise}
function conversationThreadCte(detail=false){const contacts=detail?`key_contacts AS (SELECT submission_id,${threadPhoneSql('phone')} phone,lower(trim(coalesce(email,''))) email FROM crm_website_leads WHERE deleted_at IS NULL AND ('phone:'||${threadPhoneSql('phone')}=$2 OR 'email:'||lower(trim(coalesce(email,'')))=$2 OR 'lead:'||submission_id=$2)),`:'';
 const smsKey=detail?` AND ('phone:'||${threadPhoneSql("CASE WHEN lower(coalesce(m.direction,'')) LIKE 'inbound%' THEN m.from_number ELSE m.to_number END")}=$2 OR m.lead_submission_id IN (SELECT submission_id FROM key_contacts) OR ${threadPhoneSql("CASE WHEN lower(coalesce(m.direction,'')) LIKE 'inbound%' THEN m.from_number ELSE m.to_number END")} IN (SELECT phone FROM key_contacts WHERE phone<>'') OR 'unknown:sms:'||m.id::text=$2)`:'';
 const emailKey=detail?` AND (e.submission_id IN (SELECT submission_id FROM key_contacts) OR lower(trim(coalesce(CASE WHEN lower(coalesce(e.direction,'')) LIKE 'inbound%' THEN e.from_email ELSE e.to_email END,''))) IN (SELECT email FROM key_contacts WHERE email<>'') OR 'email:'||lower(trim(coalesce(CASE WHEN lower(coalesce(e.direction,'')) LIKE 'inbound%' THEN e.from_email ELSE e.to_email END,'')))=$2 OR 'unknown:email:'||e.id::text=$2)`:'';
 return `WITH ${contacts}raw_messages AS (
 SELECT m.id::text message_id,'sms'::text channel,m.direction,NULL::text subject,m.body,m.status,m.created_at occurred_at,m.lead_submission_id original_lead,
 CASE WHEN lower(coalesce(m.direction,'')) LIKE 'inbound%' THEN m.from_number ELSE m.to_number END peer,
 ${threadPhoneSql("CASE WHEN lower(coalesce(m.direction,'')) LIKE 'inbound%' THEN m.from_number ELSE m.to_number END")} peer_phone,NULL::text peer_email
 FROM crm_sms_messages m WHERE m.created_at >= $1::timestamptz ${smsKey}
 UNION ALL
 SELECT e.id::text,'email'::text,e.direction,e.subject,e.body,e.status,COALESCE(e.received_at,e.created_at),e.submission_id,
 CASE WHEN lower(coalesce(e.direction,'')) LIKE 'inbound%' THEN e.from_email ELSE e.to_email END,
 NULL::text,lower(trim(coalesce(CASE WHEN lower(coalesce(e.direction,'')) LIKE 'inbound%' THEN e.from_email ELSE e.to_email END,'')))
 FROM crm_email_messages e WHERE COALESCE(e.received_at,e.created_at) >= $1::timestamptz ${emailKey}
 ), resolved AS (
 SELECT m.*,l.submission_id,l.first_name,l.last_name,l.phone,l.email,l.assigned_to,l.pipeline_stage,
 CASE WHEN coalesce(nullif(${threadPhoneSql('l.phone')},''),nullif(m.peer_phone,'')) IS NOT NULL THEN 'phone:'||coalesce(nullif(${threadPhoneSql('l.phone')},''),nullif(m.peer_phone,''))
 WHEN coalesce(nullif(lower(trim(l.email)),''),nullif(m.peer_email,'')) IS NOT NULL THEN 'email:'||coalesce(nullif(lower(trim(l.email)),''),nullif(m.peer_email,''))
 WHEN l.submission_id IS NOT NULL THEN 'lead:'||l.submission_id ELSE 'unknown:'||m.channel||':'||m.message_id END thread_key
 FROM raw_messages m
 LEFT JOIN LATERAL (
 SELECT x.submission_id,x.first_name,x.last_name,x.phone,x.email,x.assigned_to,x.pipeline_stage
 FROM crm_website_leads x WHERE x.deleted_at IS NULL AND (
 x.submission_id=m.original_lead OR (m.peer_phone<>'' AND ${threadPhoneSql('x.phone')}=m.peer_phone)
 OR (m.peer_email<>'' AND lower(trim(coalesce(x.email,'')))=m.peer_email))
 ORDER BY (trim(concat_ws(' ',x.first_name,x.last_name))<>'') DESC,(x.submission_id=m.original_lead) DESC NULLS LAST,x.received_at DESC,x.submission_id LIMIT 1
 ) l ON true
 )`}
router.get('/crm/v1/conversation-threads',...guard,async(req,res)=>{try{await ensureThreadSchema();const days=Math.min(365,Math.max(1,Number(req.query.days)||30)),limit=Math.min(500,Math.max(1,Number(req.query.limit)||300));
 const photos=req.query.channel==='photos';
 const channel=photos?'sms':['sms','email'].includes(req.query.channel)?req.query.channel:'all',direction=['inbound','outbound'].includes(req.query.direction)?req.query.direction:'all',term=String(req.query.q||'').trim().slice(0,300);
 const cutoff=new Date(Date.now()-days*86400000).toISOString();const rows=(await q(conversationThreadCte()+`, filtered AS (
 SELECT * FROM resolved WHERE ($2='all' OR channel=$2)
 ${photos?`AND EXISTS (SELECT 1 FROM htfo_mms a JOIN crm_sms_messages msg ON msg.twilio_sid=a.message_sid
 WHERE a.department='sales' AND msg.id::text=resolved.message_id)`:''} AND ($3='all' OR CASE WHEN $3='inbound' THEN lower(coalesce(direction,'')) LIKE 'inbound%' ELSE lower(coalesce(direction,'')) NOT LIKE 'inbound%' END)
 AND ($4::text IS NULL OR concat_ws(' ',first_name,last_name,phone,email,peer,subject,body,assigned_to) ILIKE $4)
 ), ranked AS (
 SELECT *,row_number() OVER(PARTITION BY thread_key ORDER BY occurred_at DESC,channel,message_id DESC) rn,
 count(*) OVER(PARTITION BY thread_key)::int message_count,
 count(*) FILTER(WHERE lower(coalesce(direction,'')) LIKE 'inbound%') OVER(PARTITION BY thread_key)::int inbound_count,
 count(*) FILTER(WHERE channel='sms') OVER(PARTITION BY thread_key)::int sms_count,
 max(occurred_at) FILTER(WHERE lower(coalesce(direction,'')) LIKE 'inbound%') OVER(PARTITION BY thread_key) last_inbound_at,
 count(*) FILTER(WHERE channel='email') OVER(PARTITION BY thread_key)::int email_count
 FROM filtered)
 SELECT thread_key,submission_id,first_name,last_name,phone,email,peer,assigned_to,pipeline_stage,channel,direction,subject,left(body,180) body,occurred_at,message_count,inbound_count,sms_count,email_count,last_inbound_at,count(*) OVER()::int total_threads
 FROM ranked WHERE rn=1 ORDER BY occurred_at DESC,thread_key LIMIT $5`,[cutoff,channel,direction,term?'%'+term+'%':null,limit])).rows;
 const stats=rows.reduce((a,r)=>{a.total++;a.inbound+=r.inbound_count;a.outbound+=r.message_count-r.inbound_count;a.sms+=r.sms_count;a.email+=r.email_count;a.messages+=r.message_count;return a},{total:0,messages:0,inbound:0,outbound:0,sms:0,email:0});res.json({days,stats,total_threads:rows[0]?.total_threads||0,threads:rows})
}catch(e){res.status(500).json({error:e.message})}});
router.get('/crm/v1/conversation-threads/messages',...guard,async(req,res)=>{try{await ensureThreadSchema();const key=String(req.query.key||'');if(!/^(phone|email|lead|unknown):.{1,240}$/.test(key))return res.status(400).json({error:'Choose a valid conversation'});
 const beforeAt=req.query.before_at?new Date(String(req.query.before_at)):null;if(beforeAt&&!Number.isFinite(beforeAt.getTime()))return res.status(400).json({error:'Invalid history cursor'});
 const rows=(await q(conversationThreadCte(true)+` SELECT message_id,channel,direction,subject,body,status,occurred_at,submission_id,peer FROM resolved WHERE thread_key=$2 AND ($3::timestamptz IS NULL OR (occurred_at,channel||':'||message_id)<($3::timestamptz,$4::text)) ORDER BY occurred_at DESC,channel||':'||message_id DESC LIMIT 101`,['1970-01-01T00:00:00.000Z',key,beforeAt?.toISOString()||null,String(req.query.before_key||'')])).rows;
 const hasMore=rows.length>100,items=rows.slice(0,100),last=items.at(-1);res.json({messages:items.reverse(),has_more:hasMore,next:hasMore?{at:last.occurred_at,key:last.channel+':'+last.message_id}:null})
}catch(e){res.status(500).json({error:e.message})}});

router.use('/crm/v1',remoteAgreementRouter({q,guard,salesIdentity,ensureSalesDrafts,validateSalesDraft,signatureImage,staffEmail,email,sms,opted,signedPdf,ensureExecutedContracts,sendContractPdf}));

router.use('/crm/v1',remoteSigningCompletion({q,ensureExecutedContracts,validateSalesDraft,signatureImage,signedPdf,sendContractPdf,ensure}));
router.use('/crm/v1',authorizePaymentWebhook({q,validateSalesDraft}));

// Separate kitchen and sauna drafts never enter spa reservations or execution.
function specialtyDraft(raw){
 const clean=(v,n=300)=>{
  if(typeof v!=='string'||v.length>n)throw Error('Check text field length');
  return v.trim();
 };
 const number=(v,max=100000000)=>{
  if(!Number.isSafeInteger(v)||v<0||v>max)throw Error('Invalid amount or quantity');
  return v;
 };
 const fields=['name','phone','email','address','store','seller','fulfillment','scope','details'];
 const d={kind:raw.kind};
 if(!['Outdoor kitchen','Sauna'].includes(d.kind))throw Error('Choose category');
 for(const k of fields)d[k]=clean(raw[k],['scope','details'].includes(k)?2000:300);
 if(!d.name||!['Monroeville','Wexford'].includes(d.store))throw Error('Enter customer and showroom');
 if(!Array.isArray(raw.items)||!raw.items.length||raw.items.length>40)throw Error('Enter 1 to 40 items');
 d.items=raw.items.map(x=>{
  const brand=clean(x.brand),model=clean(x.model),qty=number(x.qty,100),price=number(x.price),list=number(x.list);
  if(!brand||!model||!qty||typeof x.taxable!=='boolean')throw Error('Check item details');
  return {brand,model,qty,price,list,taxable:x.taxable};
 });
 d.rate=number(raw.rate,1500);
 d.subtotal=d.items.reduce((a,x)=>a+x.qty*x.price,0);
 const freight=d.kind==='Sauna'?number(raw.freight??0):0;
 if(d.kind==='Sauna')d.freight=freight;
 const taxableFreight=d.items.some(x=>x.taxable)?freight:0;
 d.tax=Math.round(d.items.reduce((a,x)=>a+(x.taxable?x.qty*x.price:0),taxableFreight)*d.rate/10000);
 d.total=d.subtotal+freight+d.tax;
 return d;
}
const specialtyPath='/crm/v1/specialty-drafts';
router.use(specialtyPath,...guard,salesIdentity,async(req,res,next)=>{
 try{
  await q(`CREATE TABLE IF NOT EXISTS crm_specialty_drafts(
    id BIGSERIAL PRIMARY KEY,staff_id BIGINT NOT NULL,document JSONB NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  res.set('Cache-Control','no-store');
  res.locals.specialty=[req.user.sub,['owner','admin'].includes(req.user.role)];
  next();
 }catch{res.status(500).json({error:'Draft storage unavailable'})}
});
router.get(specialtyPath,async(req,res)=>{
 try{res.json((await q('SELECT id,version,document FROM crm_specialty_drafts WHERE staff_id=$1 OR $2::boolean ORDER BY updated_at DESC LIMIT 150',res.locals.specialty)).rows)}
 catch{res.status(500).json({error:'Cannot load drafts'})}
});
router.post(specialtyPath,async(req,res)=>{
 let d;
 try{d=specialtyDraft(req.body.document)}catch(e){return res.status(400).json({error:e.message})}
 const [uid,admin]=res.locals.specialty;
 try{
 const result=req.body.id==null?
 await q('INSERT INTO crm_specialty_drafts(staff_id,document) VALUES ($1,$2) RETURNING id,version,document',[uid,JSON.stringify(d)]):
 await q('UPDATE crm_specialty_drafts SET document=$3,version=version+1,updated_at=now() WHERE id=$4 AND version=$5 AND (staff_id=$1 OR $2::boolean) RETURNING id,version,document',[uid,admin,JSON.stringify(d),req.body.id,req.body.version]);
 if(!result.rows.length)return res.status(409).json({error:'Draft changed or unavailable. Reopen before editing.'});
 res.json(result.rows[0]);
 }catch{res.status(500).json({error:'Draft could not be saved'})}
});

// Signed sales: append to the working ledger only. Never update the executed snapshot.

// Shared merchant. Card details stay on Authorize.Net. Only the store holds gateway credentials.
let setupAgreementPayments;
async function initAgreementPayments(){
 return setupAgreementPayments??=q(`CREATE TABLE IF NOT EXISTS crm_store_payment_links(
 invoice TEXT PRIMARY KEY, draft_id BIGINT NOT NULL REFERENCES crm_sales_drafts(id),actor BIGINT NOT NULL,
 token_hash TEXT NOT NULL UNIQUE, amount INTEGER NOT NULL CHECK(amount>=100),draft_version INTEGER NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW()+INTERVAL '7 days',
 status TEXT NOT NULL DEFAULT 'pending', opened_at TIMESTAMPTZ, transaction_id TEXT UNIQUE, paid_at TIMESTAMPTZ)`).catch(e=>{setupAgreementPayments=null;throw e});
}
async function storePayment(body){
 const secret=process.env.FULFILLMENT_WEBHOOK_SECRET;
 if(!secret)throw Error('Store connection unavailable');
 const response=await fetch('https://hot-tub-factory-outlet.onrender.com/internal/agreement-payments',{
  method:'POST',redirect:'error',headers:{'Content-Type':'application/json','x-htfo-fulfillment-secret':secret},
  body:JSON.stringify(body),signal:AbortSignal.timeout(55000)});
 if(!response.ok)throw Error('Store response '+response.status);
 return response.json();
}
let readyUntil=0,checkingStore;
async function checkStore(){
 if(Date.now()<readyUntil)return true;
 if(!checkingStore)checkingStore=(async()=>{
  try{
   await initAgreementPayments();await ensureLedger();
   const r=await storePayment({op:'ready'});
   if(!r.ready)throw Error('not ready');
   readyUntil=Date.now()+600000;
   console.log('Agreement checkout verified: store form and reporting ready');
   return true;
  }catch(e){console.warn('Agreement checkout unavailable',/^Store response \d+$/.test(e.message)?e.message:'connection or setup');return false}
  finally{checkingStore=null}
 })();
 return checkingStore;
}
router.get('/crm/v1/payment-request-status',...guard,salesIdentity,async(_req,res)=>res.set('Cache-Control','no-store').json({enabled:await checkStore()}));
const agreementDigest=s=>createHash('sha256').update(s).digest('hex');
const activeForm=async(run,id)=>(await run("SELECT invoice FROM crm_store_payment_links WHERE draft_id=$1 AND status='opened' AND opened_at>NOW()-INTERVAL '30 minutes'",[id])).rowCount>0;
// Cross-salesperson access is limited to requesting payment on signed agreements.
function mayRequestAcrossSales(req){
 return salesAdmin(req)||['rick','rick@hottubfactoryoutlet.com'].includes(String(req.user.username||'').trim().toLowerCase());
}
function spaRequestDue(doc){
 const t=doc.totals,f=doc.finance;
 return Math.max(0,t.balance-(f?.complete&&f.bank?Number(t.finance_outstanding||0):0));
}
router.get('/crm/v1/operations/spa-balances',...guard,salesIdentity,ledgerHandler(async(req,res)=>{
 const {customer,agreement}=req.query;
 if(!/^[1-9]\d{0,17}$/.test(customer||agreement)||Boolean(customer)===Boolean(agreement))ledgerError('Choose a customer or agreement.',400);
 const rows=(await q(`SELECT d.id,d.document,d.version,e.invoice_number FROM crm_sales_drafts d
 JOIN crm_sales_executed_contracts e ON e.draft_id=d.id
 WHERE d.archived_at IS NULL AND ($1::boolean OR d.owner_user_id=$2)
 AND ($3::bigint=d.id OR EXISTS(
 SELECT 1 FROM service_customers c WHERE c.id=$4 AND c.active AND c.archived_at IS NULL
 AND EXISTS(SELECT FROM crm_signed_customer_links m WHERE m.draft_id=d.id AND m.customer_id=c.id)
 AND lower(trim(c.first_name))=lower(trim(d.document->'customer'->>'first_name'))
 AND lower(trim(c.last_name))=lower(trim(d.document->'customer'->>'last_name'))
 AND ((trim(c.email)<>'' AND lower(trim(c.email))=lower(trim(d.document->'customer'->>'email')))
 OR (length(regexp_replace(c.phone,'[^0-9]','','g'))>=10 AND right(regexp_replace(c.phone,'[^0-9]','','g'),10)=right(regexp_replace(d.document->'customer'->>'phone','[^0-9]','','g'),10)))))
 ORDER BY d.updated_at DESC`,[mayRequestAcrossSales(req),req.user.sub,agreement||null,customer||null])).rows;
 res.json(rows.map(({id,version,invoice_number,document:d})=>({id,version,invoice_number,name:[d.customer.first_name,d.customer.last_name].join(' '),model:[d.spa.brand,d.spa.model].join(' '),date:d.contract_date,phone:d.customer.phone,email:d.customer.email,balance:d.totals.balance,due:spaRequestDue(d),covered:!!d.totals.payment_requirement_met})));
}));
router.post('/crm/v1/sales-drafts/:id/payment-link',...guard,salesIdentity,ledgerHandler(async(req,res)=>{
 if(!await checkStore())ledgerError('Store checkout is unavailable. No payment request sent.');
 const {channel,amount_cents:amount,destination,version}=req.body;
 if(!['email','sms'].includes(channel)||!Number.isSafeInteger(amount)||amount<100||amount>100000000)ledgerError('Choose email or text and enter at least $1.');
 const token=randomBytes(32).toString('hex'),invoice='SA'+randomBytes(9).toString('hex');
 const row=await transaction(async run=>{
  const d=await signedAccount(run,req,true,true);
  const doc=d.document;
  if((req.body.operations||(!salesAdmin(req)&&String(d.owner_user_id)!==String(req.user.sub)))&&amount>spaRequestDue(doc))ledgerError('Payment exceeds the amount due after financing. Refresh the balance.');
  if(d.version!==version)ledgerError('Refresh payments before sending.');
  if(!destination||destination!==(channel==='email'?doc.customer.email:doc.customer.phone))ledgerError('Verify the saved customer destination.');
  if(amount>doc.totals.balance||doc.payments.length>=40)ledgerError('Check the outstanding balance and payment history.');
  if(await activeForm(run,d.id))ledgerError('A card checkout is in progress. Refresh payments before requesting again.');
  await run("UPDATE crm_store_payment_links SET status='replaced' WHERE draft_id=$1 AND status IN ('pending','opened')",[d.id]);
  await run('INSERT INTO crm_store_payment_links(invoice,draft_id,actor,token_hash,amount,draft_version) VALUES($1,$2,$3,$4,$5,$6)',[invoice,d.id,req.user.sub,agreementDigest(token),amount,d.version]);
  return d;
 });
 const body='Hot Tub Factory Outlet: Pay '+receiptMoney(amount)+' toward invoice #'+row.invoice_number+' through Authorize.Net. This private link expires in 7 days. https://htfo-service-operations.onrender.com/api/service/crm/v1/secure-payment#'+token;
 try{
  if(channel==='sms'){
   if(await opted(destination))ledgerError('Customer opted out of texts. Use email instead.');
   await sms(destination,body);
  }else await email(destination,'HTFO payment request for invoice #'+row.invoice_number,body,row.document.customer.first_name,req.user,row.document.submission_id||null);
 }catch(e){
  await q("UPDATE crm_store_payment_links SET status='failed' WHERE invoice=$1 AND status='pending'",[invoice]);
  if(e.publicCode)throw e;
  ledgerError('Delivery failed. Verify the contact and try again.',502);
 }
 res.json({channel,to:destination,invoice});
}));
router.get('/crm/v1/secure-payment',(_req,res)=>res.set('Cache-Control','no-store').set('Referrer-Policy','no-referrer').type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>HTFO | Agreement payment</title><style>body{font:17px/1.5 system-ui;background:#edf5fb;color:#103450;margin:0}main{margin:10vh auto;max-width:420px;background:white;padding:28px;border-radius:18px}button{background:#075e86;color:white;font:inherit;padding:14px;border:0;border-radius:10px;width:100%}h1{font-size:24px}a{color:#075e86}</style></head><body><main><b>HOT TUB FACTORY OUTLET</b><h1>Agreement payment</h1><p role="status" id="status">Checking your payment request…</p><button id="go" hidden>Continue to Authorize.Net</button><p>Enter card details only on Authorize.Net. If you already paid, contact us before trying again.</p><a href="tel:+14123260361">412-326-0361</a></main><script src="/api/service/crm/v1/secure-payment.js"></script></body></html>`));
router.get('/crm/v1/secure-payment.js',(_req,res)=>res.type('application/javascript').send(`
const statusBox=document.getElementById('status'),button=document.getElementById('go'),key=location.hash.slice(1);
async function request(start){
 const r=await fetch('/api/service/crm/v1/secure-payment',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key,start})});
 const data=await r.json();if(!r.ok)throw Error(data.error||'Payment unavailable. Please call HTFO.');return data
}
function failed(e){button.hidden=true;statusBox.textContent=e.message}
request(false).then(d=>{statusBox.textContent='Invoice #'+d.id+' • Amount due on this request '+d.amount;button.hidden=false}).catch(failed);
button.onclick=async()=>{button.disabled=true;try{
 const d=await request(true),form=document.createElement('form'),input=document.createElement('input');
 form.method='post';form.action=d.action;input.type='hidden';input.name='token';input.value=d.token;
 form.append(input);document.body.append(form);form.submit()
}catch(e){failed(e)}};
`));
router.post('/crm/v1/secure-payment',ledgerHandler(async(req,res)=>{
 const {key,start}=req.body;
 if(!/^[a-f0-9]{64}$/.test(key))ledgerError('Invalid link.',410);
 await initAgreementPayments();
 const hash=agreementDigest(key);
 const link=(await q("SELECT * FROM crm_store_payment_links WHERE token_hash=$1 AND expires_at>NOW() AND status='pending'",[hash])).rows[0];
 if(!link)ledgerError('Link already opened, expired or replaced. Contact HTFO for help.',410);
 const session=await transaction(async run=>{
  const d=(await run('SELECT document,version FROM crm_sales_drafts WHERE id=$1 AND archived_at IS NULL FOR UPDATE',[link.draft_id])).rows[0];
  if(!d||link.draft_version!==d.version||link.amount>d.document.totals.balance)ledgerError('Balance changed. Contact HTFO for a new link.');
  if(start!==true)return {id:(await run('SELECT invoice_number FROM crm_sales_executed_contracts WHERE draft_id=$1',[link.draft_id])).rows[0].invoice_number,amount:receiptMoney(link.amount)};
  const claimed=await run("UPDATE crm_store_payment_links SET status='opened',opened_at=NOW() WHERE invoice=$1 AND status='pending' AND expires_at>NOW()",[link.invoice]);
  if(!claimed.rowCount)ledgerError('Checkout was already opened.');
  return null;
 });
 if(session)return res.json(session);
 try{
  const r=await storePayment({op:'form',invoice:link.invoice,cents:link.amount});
  if(!r.token||r.action!=='https://accept.authorize.net/payment/payment')throw Error();
  res.json({token:r.token,action:r.action});
 }catch{
  await q("UPDATE crm_store_payment_links SET status='pending',opened_at=NULL WHERE invoice=$1 AND status='opened'",[link.invoice]);
  ledgerError('Checkout unavailable. Please reopen the link later.',503);
 }
}));
async function creditAgreement(invoice,transactionId){
 await initAgreementPayments();await ensureLedger();
 const link=(await q('SELECT * FROM crm_store_payment_links WHERE invoice=$1',[invoice])).rows[0];
 if(!link||!link.opened_at)return false;
 if(link.transaction_id&&(!transactionId||transactionId===link.transaction_id))return true;
 const verified=await storePayment({op:'verify',invoice,transactionId});
 if(!verified.paid)return false;
 if(verified.invoice!==invoice||verified.cents!==link.amount||!/^\d{1,20}$/.test(verified.transactionId)||transactionId&&transactionId!==verified.transactionId)throw Error('Payment verification mismatch');
 return transaction(async run=>{
  const row=(await run('SELECT * FROM crm_sales_drafts WHERE id=$1 FOR UPDATE',[link.draft_id])).rows[0];
  const current=(await run('SELECT * FROM crm_store_payment_links WHERE invoice=$1 FOR UPDATE',[invoice])).rows[0];
  if(current.transaction_id===verified.transactionId)return true;
  if(current.transaction_id||!row||link.amount>row.document.totals.balance)throw Error('Review payment before posting');
  const when=verified.utc?new Date(verified.utc):new Date();
  const entry={date:when.toLocaleDateString('en-CA',{timeZone:'America/New_York'}),method:'Card — paid externally',reference:verified.transactionId,amount:link.amount};
  const payments=row.document.payments;
  if(payments.some(p=>p.method===entry.method&&p.reference===entry.reference))throw Error('Review duplicate transaction');
  const next=validateSalesDraft({...row.document,payments:[...payments,entry]});
  const doc={...row.document,payments:next.payments,totals:next.totals};
  await run('INSERT INTO crm_sales_receipts(draft_id,payment_index,request_id,posted_by,payment,totals) VALUES($1,$2,$3,$4,$5,$6)',[row.id,payments.length,randomUUID(),link.actor,JSON.stringify(entry),JSON.stringify(next.totals)]);
  await run("UPDATE crm_sales_drafts SET document=$1,version=version+1,updated_by='Authorize.Net store',updated_at=NOW() WHERE id=$2",[JSON.stringify(doc),row.id]);
  await run("UPDATE crm_store_payment_links SET status='paid',transaction_id=$1,paid_at=NOW() WHERE invoice=$2",[entry.reference,invoice]);
  return true;
 });
}
router.post('/crm/v1/agreement-payments/capture',async(req,res)=>{
 const a=Buffer.from(process.env.FULFILLMENT_WEBHOOK_SECRET||''),b=Buffer.from(req.get('x-htfo-fulfillment-secret')||'');
 if(!a.length||a.length!==b.length||!timingSafeEqual(a,b))return res.sendStatus(404);
 const {invoice,transactionId}=req.body;
 if(!/^SA[0-9a-f]{18}$/.test(invoice)||!/^\d{1,20}$/.test(transactionId))return res.sendStatus(400);
 try{if(await creditAgreement(invoice,transactionId))return res.json({ok:true})}catch{}
 console.warn('Agreement capture needs reconciliation',invoice);res.sendStatus(503);
});
let polling=false;
async function reconcileAgreements(){
 if(polling)return;
 polling=true;
 try{
  await initAgreementPayments();
  const rows=(await q("SELECT invoice FROM crm_store_payment_links WHERE status='opened' AND opened_at>NOW()-INTERVAL '24 hours' ORDER BY opened_at DESC")).rows;
  for(const row of rows)try{await creditAgreement(row.invoice)}catch{console.warn('Agreement reconciliation retry',row.invoice)}
 }catch{console.warn('Agreement payment reconciliation unavailable')}
 finally{polling=false}
}
setTimeout(checkStore,4500).unref();
setInterval(reconcileAgreements,90000).unref();

const ledgerPath='/crm/v1/sales-drafts/:id/ledger';
const receiptMoney=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(n/100);
const paymentDay=()=>new Date().toLocaleDateString('en-CA',{timeZone:'America/New_York'});
function ledgerError(message,code=409){throw Object.assign(new Error(message),{publicCode:code})}
function ledgerHandler(fn){
 return async(req,res)=>{
  res.set('Cache-Control','private, no-store');
  try{await fn(req,res)}
  catch(e){res.status(e.publicCode||500).json({error:e.publicCode?e.message:'Unable to complete this action. Refresh the payment history before retrying.'})}
 };
}
async function signedAccount(run,req,lock=false,requestOnly=false){
 const row=(await run('SELECT d.*,c.invoice_number,true AS executed FROM crm_sales_drafts d JOIN crm_sales_executed_contracts c ON c.draft_id=d.id WHERE d.id=$1 AND d.archived_at IS NULL'+(lock?' FOR UPDATE OF d':''),[req.params.id])).rows[0];
 if(!row)ledgerError('Open an active signed agreement.',404);
 if(!(requestOnly&&mayRequestAcrossSales(req))&&!salesAdmin(req)&&String(row.owner_user_id)!==String(req.user.sub))ledgerError('Only the original salesperson or an administrator may manage payments.',403);
 return row;
}
let ledgerSchema;
function ensureLedger(){
 return ledgerSchema??=q(`CREATE TABLE IF NOT EXISTS crm_sales_receipts(
 draft_id BIGINT NOT NULL REFERENCES crm_sales_drafts(id), payment_index INTEGER NOT NULL,
 request_id UUID NOT NULL UNIQUE, posted_by BIGINT NOT NULL, recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 payment JSONB NOT NULL, totals JSONB NOT NULL, PRIMARY KEY(draft_id,payment_index))`).catch(e=>{ledgerSchema=null;throw e});
}
router.get(ledgerPath,...guard,salesIdentity,ledgerHandler(async(req,res)=>{
 res.json(await signedAccount(q,req));
}));
router.post(ledgerPath,...guard,salesIdentity,ledgerHandler(async(req,res)=>{
 const {request_id,version,amount,method,date,reference='',image}=req.body;
 if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(request_id))ledgerError('Invalid payment request ID.');
 if(!Number.isSafeInteger(amount)||amount<1||!['Cash','Check','Card — paid externally','Bank funding received','Other'].includes(method))ledgerError('Enter a valid amount and payment method.');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||date>paymentDay())ledgerError('Choose a valid payment date through today.');
 if(typeof reference!=='string'||reference.length>60||/(?:\d[ -]?){13,}/.test(reference)||/[\r\n]/.test(reference))ledgerError('Use a short reference. Never enter a card number.');
 const entry={amount,method,date,reference:reference.trim()};
 if(method!=='Cash'&&!entry.reference)ledgerError('Enter the payment reference or approval code.');
 let photo;
 if(method==='Check'){
  if(!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(image||''))ledgerError('Attach a photo of the check.');
  photo=Buffer.from(image.split(',')[1],'base64');
  if(photo.length<100||photo.length>850000||photo.readUInt16BE(0)!==65496||photo.readUInt16BE(photo.length-2)!==65497)ledgerError('Choose a valid check image up to 850 KB.');
  await ensureCheckImages();
 }
 await ensureLedger();await initAgreementPayments();
 const result=await transaction(async run=>{
  const row=await signedAccount(run,req,true);
  const prior=(await run('SELECT payment_index,payment FROM crm_sales_receipts WHERE draft_id=$1 AND request_id=$2',[row.id,request_id])).rows[0];
  if(prior){
   if(paymentFingerprint(prior.payment)!==paymentFingerprint(entry))ledgerError('Payment request already used. Refresh history.');
   return {row,index:prior.payment_index,replayed:true};
  }
  if(await activeForm(run,row.id))ledgerError('Card checkout in progress. Refresh payments before recording other funds.');
  if(version!==row.version)ledgerError('Agreement changed. Refresh payments and verify the balance before recording.');
  const d=validateSalesDraft(row.document),index=d.payments.length;
  if(index>=40)ledgerError('Payment history is full. Contact management.');
  if(amount>d.totals.balance)ledgerError('Payment exceeds the remaining balance.');
  if(d.payments.some(p=>p.method===method&&entry.reference&&p.reference===entry.reference&&p.amount===amount&&p.date===date))ledgerError('Matching reference, date and amount already recorded. Verify payment history.');
  const next=validateSalesDraft({...d,payments:[...d.payments,entry]});
  const document={...row.document,payments:next.payments,totals:next.totals};
  await run('INSERT INTO crm_sales_receipts(draft_id,payment_index,request_id,posted_by,payment,totals) VALUES($1,$2,$3,$4,$5,$6)',[row.id,index,request_id,req.user.sub,JSON.stringify(entry),JSON.stringify(next.totals)]);
  if(photo)await run('INSERT INTO crm_sales_check_images(draft_id,payment_index,payment_fingerprint,content,created_by) VALUES($1,$2,$3,$4,$5)',[row.id,index,paymentFingerprint(entry),photo,req.user.username]);
  const updated=(await run('UPDATE crm_sales_drafts SET document=$1,version=version+1,updated_by=$2,updated_at=NOW() WHERE id=$3 RETURNING *',[JSON.stringify(document),req.user.name||req.user.username,row.id])).rows[0];
  return {row:{...updated,executed:true},index};
 });
 res.json(result);
}));
function receiptFile(r){
 return new Promise((resolve,reject)=>{
  const pdf=new PDFDocument({size:'LETTER',margin:46}),buffers=[];
  pdf.on('data',b=>buffers.push(b));pdf.on('error',reject);pdf.on('end',()=>resolve(Buffer.concat(buffers)));
  pdf.fillColor('#10628d').font('Helvetica-Bold').fontSize(14).text('HOT TUB FACTORY OUTLET');
  pdf.moveDown().fontSize(24).fillColor('#132e48').text('Payment receipt #'+r.number);
  pdf.fontSize(12).moveDown().text(r.name).font('Helvetica').text('Invoice #'+r.id+'   /   '+r.p.date);
  pdf.moveDown().fontSize(14).text('Payment received by '+r.method.toLowerCase());
  pdf.font('Helvetica-Bold').fontSize(28).fillColor('#10628d').text(receiptMoney(r.p.amount));
  pdf.moveDown().fontSize(11).fillColor('#132e48').text(r.snapshot?'Account after this payment':'Account at time of issue • '+paymentDay());
  for(const [label,n] of [['Contract total',r.t.total],['Total paid',r.t.paid],['Remaining balance',r.t.balance]]){
   pdf.moveDown().fontSize(13).text(label+'     '+receiptMoney(n));
  }
  pdf.moveDown(2).font('Helvetica').fontSize(10).text('Keep this receipt with your signed agreement. Check payments are subject to clearance.').text('Questions? Call 412-326-0361.');
  pdf.end();
 });
}
async function getReceipt(req){
 const row=await signedAccount(q,req),i=Number(req.params.index),d=row.document,p=d.payments?.[i];
 if(!Number.isInteger(i)||i<0||!p||p.amount<=0)ledgerError('Payment not found.',404);
 await ensureLedger();
 const snapshot=(await q('SELECT payment,totals FROM crm_sales_receipts WHERE draft_id=$1 AND payment_index=$2',[row.id,i])).rows[0];
 if(snapshot&&paymentFingerprint(snapshot.payment)!==paymentFingerprint(p))ledgerError('Receipt does not match payment. Contact management.');
 return {id:row.invoice_number,number:row.id+'-'+String(i+1).padStart(2,'0'),p,method:p.method==='Card — paid externally'?'Card':p.method,customer:d.customer,name:[d.customer.first_name,d.customer.last_name].filter(Boolean).join(' '),snapshot:!!snapshot,t:snapshot?.totals||d.totals};
}
router.get(ledgerPath+'/:index/receipt',...guard,salesIdentity,ledgerHandler(async(req,res)=>{
 const r=await getReceipt(req);
 res.type('application/pdf').attachment('HTFO-Receipt-'+r.number+'.pdf').send(await receiptFile(r));
}));
router.post(ledgerPath+'/:index/receipt',...guard,salesIdentity,ledgerHandler(async(req,res)=>{
 const r=await getReceipt(req),channel=req.body.channel;
 if(!['email','sms'].includes(channel))ledgerError('Select email or text.');
 const to=channel==='sms'?r.customer.phone:r.customer.email;
 if(!to||to!==req.body.destination)ledgerError('Verify the saved customer contact and refresh.');
 if(channel==='sms'&&await opted(to))ledgerError('Customer opted out of texts. Use email or print.');
 const message='Hot Tub Factory Outlet receipt #'+r.number+' for invoice #'+r.id+': '+receiptMoney(r.p.amount)+' received '+r.p.date+' ('+r.method+'). '+(r.snapshot?'After payment':'As of '+paymentDay())+': paid '+receiptMoney(r.t.paid)+', balance '+receiptMoney(r.t.balance)+'.'+(r.p.method==='Check'?' Subject to clearance.':'');
 try{
  if(channel==='sms')await sms(to,message);
  else await sendContractPdf(to,r.name,'HTFO payment receipt #'+r.number,message,'HTFO-Receipt-'+r.number+'.pdf',await receiptFile(r),req.user);
 }catch{ledgerError('Receipt delivery unconfirmed. Payment remains recorded. Print or retry the receipt only.',502)}
 res.json({submitted:true,to});
}));
router.get(ledgerPath+'/statement',...guard,salesIdentity,ledgerHandler(async(req,res)=>{
 const row=await signedAccount(q,req);
 const c=(await q('SELECT invoice_number,executed_document,customer_name,salesperson_name,customer_signature,salesperson_signature,terms_text,terms_version,executed_at FROM crm_sales_executed_contracts WHERE draft_id=$1',[row.id])).rows[0];
 const pdf=await signedPdf(c.executed_document,c.invoice_number,{...c,customer_png:Buffer.from(c.customer_signature),salesperson_png:Buffer.from(c.salesperson_signature),print_copy:true,current:{date:paymentDay(),...row.document.totals}});
 res.type('application/pdf').attachment('HTFO-Balance-'+c.invoice_number+'.pdf').send(pdf);
}));

export default router;
