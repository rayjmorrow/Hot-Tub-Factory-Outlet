import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { q } from './service-db.js';
import { SERVICE_RULES, canOverrideCharges, calculateLaborAmount, calculatePartsTax, defaultScheduledEnd } from './service-business-rules.js';

const router = express.Router();
const secret = () => {
  if(!process.env.SERVICE_JWT_SECRET) throw new Error('SERVICE_JWT_SECRET is required');
  return process.env.SERVICE_JWT_SECRET;
};
const clean = v => v == null ? null : String(v).trim();
const num = v => Number(v || 0);
const tokenFor = user => jwt.sign({sub:user.id,username:user.username,name:user.display_name,role:user.role}, secret(), {expiresIn:'12h'});
const canDispatch = req => ['admin','manager','service_manager','owner'].includes(req.user?.role);
const canViewReceivables = req => { const u=String(req.user?.username||'').trim().toLowerCase(), n=String(req.user?.name||'').trim().toLowerCase(), role=String(req.user?.role||'').toLowerCase(); return role==='owner'||u==='ray'||u==='rick'||n==='ray'||n.startsWith('ray ')||n==='rick'||n.startsWith('rick '); };

async function canonicalDispatchName(value){
  const name=clean(value);
  if(!name)return null;
  const r=await q('SELECT name FROM service_dispatch_resources WHERE active=true AND lower(name)=lower($1) LIMIT 1',[name]);
  if(!r.rowCount)throw new Error('Choose a valid assigned tech / team from the scheduling list.');
  return r.rows[0].name;
}

export async function ensureBootstrapAdmin(){
  const username=clean(process.env.SERVICE_ADMIN_USER), password=process.env.SERVICE_ADMIN_PASSWORD, display=clean(process.env.SERVICE_ADMIN_NAME)||'HTFO Administrator';
  if(!username || !password) return;
  // Bootstrap credentials create a missing administrator; never overwrite a user's password at restart.
  const hit=await q('SELECT id FROM service_users WHERE lower(username)=lower($1)',[username]);
  if(hit.rowCount)return;
  const hash=await bcrypt.hash(password,12);
  await q('INSERT INTO service_users(username,password_hash,display_name,role) VALUES($1,$2,$3,$4) ON CONFLICT(username) DO NOTHING',[username,hash,display,'admin']);
}

function auth(req,res,next){
  try{
    const raw=(req.headers.authorization||'').replace(/^Bearer\s+/i,'');
    if(!raw) return res.status(401).json({error:'Login required'});
    req.user=jwt.verify(raw,secret());
    next();
  }catch{ res.status(401).json({error:'Session expired or invalid'}); }
}
async function paymentReady(customerId){
  try{
    const r=await q('SELECT payment_status FROM service_customer_payment_settings WHERE customer_id=$1',[customerId]);
    return ['card_on_file','cash_check_approved'].includes(r.rows[0]?.payment_status);
  }catch{return false}
}
function nextServiceAuthorizationCutoff(from=new Date()){
  const zone=process.env.SERVICE_TIMEZONE||'America/New_York';
  const cutoff=Math.min(23,Math.max(12,Number(process.env.SERVICE_AUTHORIZATION_CUTOFF_HOUR)||17));
  const partsAt=(date)=>Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'}).formatToParts(date).filter(x=>x.type!=='literal').map(x=>[x.type,Number(x.value)]));
  const local=partsAt(from);let year=local.year,month=local.month,day=local.day;
  if(local.hour>=cutoff){const tomorrow=new Date(Date.UTC(year,month-1,day+1));year=tomorrow.getUTCFullYear();month=tomorrow.getUTCMonth()+1;day=tomorrow.getUTCDate();}
  const target=Date.UTC(year,month-1,day,cutoff,0,0);
  let instant=target;
  for(let i=0;i<3;i++){const p=partsAt(new Date(instant));const represented=Date.UTC(p.year,p.month-1,p.day,p.hour,0,0);instant+=target-represented;}
  return new Date(instant).toISOString();
}

router.post('/auth/login', async(req,res)=>{
  const username=clean(req.body?.username), password=String(req.body?.password||'');
  const r=await q('SELECT * FROM service_users WHERE lower(username)=lower($1) AND active=true',[username]);
  const u=r.rows[0];
  const matched=Boolean(u && await bcrypt.compare(password,u.password_hash));
  if(!matched) return res.status(401).json({error:'Invalid username or password'});
  res.json({token:tokenFor(u),user:{id:u.id,username:u.username,name:u.display_name,role:u.role}});
});
router.get('/me',auth,(req,res)=>res.json({user:req.user}));
router.get('/business-rules',auth,(req,res)=>res.json({
  labor_rate_per_hour:SERVICE_RULES.laborRatePerHour,
  diagnostic_charge:SERVICE_RULES.diagnosticCharge,
  default_appointment_minutes:SERVICE_RULES.defaultAppointmentMinutes,
  parts_tax_rate:SERVICE_RULES.partsTaxRate,
  labor_taxable:SERVICE_RULES.laborTaxable,
  charge_override_allowed:canOverrideCharges(req)
}));

router.get('/dashboard',auth,async(req,res)=>{
  const [today,open,customers]=await Promise.all([
    q("SELECT count(*)::int n FROM service_work_orders WHERE scheduled_start::date=CURRENT_DATE"),
    q("SELECT count(*)::int n FROM service_work_orders WHERE lower(coalesce(status,'')) NOT IN ('completed','cancelled','canceled','closed')"),
    q('SELECT count(*)::int n FROM service_customers')
  ]);
  let unpaid=null;
  if(canViewReceivables(req)){
    const x=await q("SELECT coalesce(sum(total_amount-amount_paid),0)::numeric balance FROM service_invoices WHERE status<>'paid'");
    unpaid=Number(x.rows[0].balance);
  }
  res.json({today:today.rows[0].n,open:open.rows[0].n,unpaid,customers:customers.rows[0].n,can_view_receivables:canViewReceivables(req)});
});

router.get('/dashboard/receivables',auth,async(req,res)=>{
  if(!canViewReceivables(req))return res.status(403).json({error:'Receivables are restricted to Ray and Rick'});
  const serviceRows=(await q(`
    SELECT i.id,i.invoice_number,i.total_amount,i.amount_paid,
      GREATEST(0,i.total_amount-i.amount_paid) balance,
      i.status,i.created_at,
      c.id customer_id,concat_ws(' ',c.first_name,c.last_name) customer_name,c.phone
    FROM service_invoices i
    JOIN service_customers c ON c.id=i.customer_id
    WHERE i.status<>'paid' AND (i.total_amount-i.amount_paid)>0
    ORDER BY i.created_at DESC
    LIMIT 250
  `)).rows;
  let salesRows=[];
  try{
    salesRows=(await q(`
      SELECT d.id agreement_id,d.updated_at,e.executed_at,
        d.document->'customer'->>'first_name' first_name,
        d.document->'customer'->>'last_name' last_name,
        d.document->'customer'->>'phone' phone,
        d.document->'spa'->>'brand' brand,
        d.document->'spa'->>'model' model,
        COALESCE((d.document->'totals'->>'total')::bigint,0) total_cents,
        COALESCE((d.document->'totals'->>'paid')::bigint,0) paid_cents,
        COALESCE((d.document->'totals'->>'balance')::bigint,0) balance_cents
      FROM crm_sales_drafts d
      JOIN crm_sales_executed_contracts e ON e.draft_id=d.id
      WHERE d.archived_at IS NULL AND COALESCE((d.document->'totals'->>'balance')::bigint,0)>0
      ORDER BY d.updated_at DESC
      LIMIT 250
    `)).rows;
  }catch(e){
    if(e.code!=='42P01')throw e;
  }
  const serviceTotal=serviceRows.reduce((n,x)=>n+Number(x.balance||0),0);
  const salesTotal=salesRows.reduce((n,x)=>n+Number(x.balance_cents||0)/100,0);
  res.json({
    service_total:serviceTotal,
    sales_agreement_total:salesTotal,
    total_outstanding:serviceTotal+salesTotal,
    service_invoices:serviceRows,
    sales_agreements:salesRows.map(x=>({
      agreement_id:x.agreement_id,
      customer_name:[x.first_name,x.last_name].filter(Boolean).join(' ')||'Unnamed customer',
      phone:x.phone||'',
      brand:x.brand||'',
      model:x.model||'',
      total:Number(x.total_cents||0)/100,
      paid:Number(x.paid_cents||0)/100,
      balance:Number(x.balance_cents||0)/100,
      executed_at:x.executed_at,
      updated_at:x.updated_at
    }))
  });
});

// Owner-only archival for unused customer profiles. Financial/service history is preserved.
router.post('/customers/:id/archive',auth,async(req,res)=>{
 try{
  if(!['owner','admin'].includes(String(req.user?.role||'').toLowerCase()))return res.status(403).json({error:'Owner-only customer archive'});
  const id=Number(req.params.id),reason=String(req.body?.reason||'').trim();
  if(!Number.isSafeInteger(id)||id<1||reason.length<10||reason.length>500)return res.status(400).json({error:'Customer ID and a reason of 10–500 characters are required'});
  const customer=(await q('SELECT id,email,archived_at FROM service_customers WHERE id=$1',[id])).rows[0];
  if(!customer)return res.status(404).json({error:'Customer not found'});
  if(customer.archived_at)return res.status(409).json({error:'Customer is already archived'});
  const related=await Promise.all([
   q("SELECT 1 FROM service_work_orders WHERE customer_id=$1 AND lower(coalesce(status,'')) NOT IN ('completed','cancelled','canceled','closed') LIMIT 1",[id]),
   q("SELECT 1 FROM service_invoices WHERE customer_id=$1 AND greatest(coalesce(total_amount,0)-coalesce(amount_paid,0),0)>0.009 AND lower(coalesce(status,'')) NOT IN ('void','voided','cancelled','canceled') LIMIT 1",[id]),
   q("SELECT 1 FROM service_customer_orders WHERE customer_id=$1 AND lower(coalesce(status,'')) NOT IN ('completed','fulfilled','shipped','cancelled','canceled','closed') LIMIT 1",[id]),
   q("SELECT 1 FROM service_recurring_orders WHERE customer_id=$1 AND lower(coalesce(status,'')) NOT IN ('cancelled','canceled','inactive','expired','completed','ended') LIMIT 1",[id]),
   q("SELECT 1 FROM htfo_pos_receipts WHERE customer_id=$1 AND payment_status='unpaid' LIMIT 1",[id]),
   q(`SELECT 1 FROM crm_sales_executed_contracts e JOIN crm_sales_drafts d ON d.id=e.draft_id
      WHERE d.archived_at IS NULL AND lower(e.customer_email)=lower($1) LIMIT 1`,[customer.email||''])
  ]);
  if(related.some(x=>x.rowCount))return res.status(409).json({error:'Customer has open orders, an outstanding invoice, an active AutoShip, pending work, an unpaid POS draft, or an active signed agreement. Close or reconcile those records first.'});
  const updated=(await q('UPDATE service_customers SET archived_at=NOW(),archived_by=$2,archive_reason=$3,updated_at=NOW() WHERE id=$1 AND archived_at IS NULL RETURNING id,archived_at,archived_by,archive_reason',[id,String(req.user?.name||req.user?.username||req.user?.sub),reason])).rows[0];
  if(!updated)return res.status(409).json({error:'Customer already archived'});
  res.json({ok:true,customer:updated});
 }catch(e){res.status(503).json({error:'Customer archive unavailable; profile was not changed'})}
});
router.get('/customers/archived/list',auth,async(req,res)=>{
 if(!['owner','admin'].includes(String(req.user?.role||'').toLowerCase()))return res.status(403).json({error:'Owner-only archive list'});
 try{const rows=(await q('SELECT id,first_name,last_name,email,archived_at,archived_by,archive_reason FROM service_customers WHERE archived_at IS NOT NULL ORDER BY archived_at DESC LIMIT 100')).rows;res.set('Cache-Control','no-store').json(rows)}
 catch{res.status(503).json({error:'Archive list unavailable'})}
});
router.get('/customers',auth,async(req,res)=>{
  const term=`%${clean(req.query.q)||''}%`;
  const r=await q(`SELECT * FROM service_customers WHERE archived_at IS NULL AND concat_ws(' ',first_name,last_name,company,email,phone,street,city,zip) ILIKE $1 ORDER BY last_name NULLS LAST, first_name NULLS LAST LIMIT 250`,[term]);
  res.json(r.rows);
});
router.post('/customers',auth,async(req,res)=>{
  const b=req.body||{};
  const r=await q(`INSERT INTO service_customers(first_name,last_name,company,email,phone,street,street2,city,state,zip,notes,source)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [clean(b.first_name),clean(b.last_name),clean(b.company),clean(b.email),clean(b.phone),clean(b.street),clean(b.street2),clean(b.city),clean(b.state),clean(b.zip),clean(b.notes),clean(b.source)||'manual']);
  res.status(201).json(r.rows[0]);
});
router.post('/customers/import',auth,async(req,res)=>{
  const rows=Array.isArray(req.body?.rows)?req.body.rows:[];
  let inserted=0, skipped=0;
  for(const b of rows){
    const email=clean(b.email), phone=clean(b.phone);
    let existing={rowCount:0};
    if(email) existing=await q('SELECT id FROM service_customers WHERE lower(email)=lower($1) LIMIT 1',[email]);
    if(!existing.rowCount && phone) existing=await q("SELECT id FROM service_customers WHERE regexp_replace(phone,'\\D','','g')=regexp_replace($1,'\\D','','g') LIMIT 1",[phone]);
    if(existing.rowCount){ skipped++; continue; }
    await q(`INSERT INTO service_customers(first_name,last_name,company,email,phone,street,street2,city,state,zip,notes,source) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'csv')`,
      [clean(b.first_name),clean(b.last_name),clean(b.company),email,phone,clean(b.street),clean(b.street2),clean(b.city),clean(b.state),clean(b.zip),clean(b.notes)]);
    inserted++;
  }
  res.json({inserted,skipped,total:rows.length});
});
router.get('/customers/:id',auth,async(req,res)=>{
  const [c,e,w,i]=await Promise.all([
    q('SELECT * FROM service_customers WHERE id=$1',[req.params.id]),
    q('SELECT * FROM service_equipment WHERE customer_id=$1 ORDER BY created_at DESC',[req.params.id]),
    q('SELECT * FROM service_work_orders WHERE customer_id=$1 ORDER BY scheduled_start DESC NULLS LAST,created_at DESC',[req.params.id]),
    q('SELECT * FROM service_invoices WHERE customer_id=$1 ORDER BY created_at DESC',[req.params.id])
  ]);
  if(!c.rowCount) return res.status(404).json({error:'Customer not found'});
  res.json({customer:c.rows[0],equipment:e.rows,workOrders:w.rows,invoices:i.rows});
});

router.post('/equipment',auth,async(req,res)=>{
  const b=req.body||{};
  const r=await q(`INSERT INTO service_equipment(customer_id,equipment_type,brand,model,serial_number,install_date,warranty_expires,location_notes,notes)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,[b.customer_id,clean(b.equipment_type)||'Hot Tub',clean(b.brand),clean(b.model),clean(b.serial_number),b.install_date||null,b.warranty_expires||null,clean(b.location_notes),clean(b.notes)]);
  res.status(201).json(r.rows[0]);
});

router.get('/work-orders',auth,async(req,res)=>{
  const from=req.query.from||new Date(Date.now()-7*86400000).toISOString(), to=req.query.to||new Date(Date.now()+30*86400000).toISOString();
  const manager=canDispatch(req),who=String(req.user?.name||req.user?.username||'').trim();
  const role=String(req.user?.role||'').toLowerCase();
  const r=manager
    ? await q(`SELECT w.*,concat_ws(' ',c.first_name,c.last_name) customer_name,c.phone,c.city,c.state,e.brand,e.model,e.equipment_type,e.serial_number
      FROM service_work_orders w JOIN service_customers c ON c.id=w.customer_id LEFT JOIN service_equipment e ON e.id=w.equipment_id
      WHERE (w.scheduled_start BETWEEN $1 AND $2) OR lower(coalesce(w.status,'')) NOT IN ('completed','cancelled','canceled','closed') ORDER BY w.scheduled_start NULLS LAST`,[from,to])
    : role==='delivery'
      ? await q(`SELECT w.*,concat_ws(' ',c.first_name,c.last_name) customer_name,c.phone,c.city,c.state,e.brand,e.model,e.equipment_type,e.serial_number
        FROM service_work_orders w JOIN service_customers c ON c.id=w.customer_id LEFT JOIN service_equipment e ON e.id=w.equipment_id
        WHERE (((w.scheduled_start BETWEEN $1 AND $2) OR lower(coalesce(w.status,'')) NOT IN ('completed','cancelled','canceled','closed')) AND lower(coalesce(w.job_type,'')) IN ('delivery','delivery_followup')) ORDER BY w.scheduled_start NULLS LAST`,[from,to])
      : await q(`SELECT w.*,concat_ws(' ',c.first_name,c.last_name) customer_name,c.phone,c.city,c.state,e.brand,e.model,e.equipment_type,e.serial_number
        FROM service_work_orders w JOIN service_customers c ON c.id=w.customer_id LEFT JOIN service_equipment e ON e.id=w.equipment_id
        WHERE (((w.scheduled_start BETWEEN $1 AND $2) OR lower(coalesce(w.status,'')) NOT IN ('completed','cancelled','canceled','closed')) AND (lower(coalesce(w.assigned_to,''))=lower($3) OR lower(coalesce(w.assigned_team,''))=lower($3))) ORDER BY w.scheduled_start NULLS LAST`,[from,to,who]);
  res.json(r.rows);
});
router.post('/work-orders',auth,async(req,res)=>{
  try{
    console.log('Scheduling work order request', {customer_id:req.body?.customer_id,job_type:req.body?.job_type,scheduled_start:req.body?.scheduled_start,assigned_to:req.body?.assigned_to});
    if(!canDispatch(req)) return res.status(403).json({error:'Dispatch permission required'});
    const b=req.body||{};
    const customerId=clean(b.customer_id);
    const customerIdNumber=Number(customerId);
    if(!Number.isInteger(customerIdNumber) || customerIdNumber<=0) return res.status(400).json({error:'Select a customer before scheduling this job.'});
    const equipmentId=clean(b.equipment_id);
    let customerOrderId=clean(b.customer_order_id);
    if(equipmentId){const n=Number(equipmentId);if(!Number.isInteger(n)||n<=0)return res.status(400).json({error:'Invalid equipment selection.'});}
    if(customerOrderId){
      const n=Number(customerOrderId);
      if(!Number.isSafeInteger(n)||n<=0)return res.status(400).json({error:'Invalid customer order selection.'});
      const link=await q('SELECT id FROM service_customer_orders WHERE id=$1 AND customer_id=$2 AND status NOT IN (\'cancelled\',\'shipped\')',[n,customerId]);
      if(!link.rowCount)return res.status(400).json({error:'The selected sale does not belong to this customer or is already closed.'});
    }
    if(equipmentId){
      const linked=await q('SELECT id FROM service_equipment WHERE id=$1 AND customer_id=$2',[equipmentId,customerId]);
      if(!linked.rowCount)return res.status(400).json({error:'The selected spa does not belong to this customer.'});
    }
    const jobType=clean(b.job_type)||'service';
    const assignedTo=await canonicalDispatchName(jobType==='delivery'?(clean(b.assigned_to)||'Delivery'):b.assigned_to);
    if(!assignedTo)return res.status(400).json({error:'Choose an assigned tech / team before scheduling.'});
    if(jobType==='delivery' && !customerOrderId){
      const existing=(await q(`SELECT id,order_number FROM service_customer_orders
        WHERE customer_id=$1 AND status NOT IN ('shipped','cancelled')
        ORDER BY created_at DESC LIMIT 1`,[customerId])).rows[0];
      return res.status(409).json({error:existing
        ? 'Select the customer’s actual sales order before scheduling this delivery.'
        : 'A delivery cannot be scheduled until its sales order is linked. Create or import the signed sale first.'});
    }
    if(jobType==='delivery' && customerOrderId){
      const order=(await q(`SELECT id,order_number,total_amount,amount_paid,delivery_exception_authorized,
        delivery_exception_reason,sales_finance_eligible(id,total_amount-amount_paid) AS finance_eligible
        FROM service_customer_orders WHERE id=$1 AND customer_id=$2 AND status NOT IN ('shipped','cancelled')`,[customerOrderId,customerId])).rows[0];
      if(!order)return res.status(409).json({error:'The linked sales order is unavailable. Refresh the customer record.'});
      const balance=Math.max(0,Number(order.total_amount||0)-Number(order.amount_paid||0));
      if(balance>0&&!order.finance_eligible&&!order.delivery_exception_authorized){
        return res.status(409).json({error:'Delivery scheduling is locked until the balance is paid or a manager records a collect-at-delivery exception.'});
      }
      if(balance>0&&order.delivery_exception_authorized&&!String(order.delivery_exception_reason||'').trim()){
        return res.status(409).json({error:'The delivery exception has no collection instructions. Ask a manager to update it.'});
      }
    }
    const requestedStatus=clean(b.status)||'scheduled';
    const authHold=requestedStatus==='authorization_pending'&&req.user?.source==='vega';
    if(requestedStatus==='authorization_pending'&&!authHold) return res.status(403).json({error:'Only the confirmed VEGA service intake can create a temporary authorization hold.'});
    if(jobType==='service' && b.scheduled_start && !(await paymentReady(customerId)) && !authHold) return res.status(409).json({error:'Payment method must be secured before this service call can be scheduled. Add a card on file or approve cash/check first.'});
    const authDueAt=authHold?nextServiceAuthorizationCutoff():null;
    const number=`WO-${new Date().getFullYear()}-${Date.now().toString().slice(-7)}`;
    const scheduledEnd=b.scheduled_end||defaultScheduledEnd(b.scheduled_start,b.appointment_minutes||SERVICE_RULES.defaultAppointmentMinutes);
    const appointmentMinutes=Math.max(15,Number(b.appointment_minutes)||SERVICE_RULES.defaultAppointmentMinutes);
    const r=await q(`INSERT INTO service_work_orders(work_order_number,customer_id,equipment_id,customer_order_id,assigned_to,assigned_team,job_type,status,priority,scheduled_start,scheduled_end,appointment_minutes,complaint,warranty,internal_notes,diagnostic_amount,labor_rate,parts_tax_rate,payment_authorization_due_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING *`,[number,customerId,equipmentId||null,customerOrderId||null,assignedTo,jobType==='delivery'?'Delivery':null,jobType,requestedStatus,clean(b.priority)||'normal',b.scheduled_start||null,scheduledEnd,appointmentMinutes,clean(b.complaint),Boolean(b.warranty),clean(b.internal_notes),SERVICE_RULES.diagnosticCharge,SERVICE_RULES.laborRatePerHour,SERVICE_RULES.partsTaxRate,authDueAt]);
    res.status(201).json(r.rows[0]);
  }catch(e){
    console.error('Create work order failed:',e);
    res.status(400).json({error:e.message||'Unable to schedule job'});
  }
});
router.patch('/work-orders/:id',auth,async(req,res)=>{
  const current=(await q('SELECT * FROM service_work_orders WHERE id=$1',[req.params.id])).rows[0];
  if(!current) return res.status(404).json({error:'Work order not found'});
  const b=req.body||{},dispatch=canDispatch(req),override=canOverrideCharges(req);
  if(dispatch && (clean(b.job_type)||current.job_type||'service')==='service' && b.scheduled_start && !(await paymentReady(current.customer_id))) return res.status(409).json({error:'Payment method must be secured before this service call can be scheduled.'});
  const laborHours=b.labor_hours==null?num(current.labor_hours):Math.max(0,num(b.labor_hours));
  const labor=override&&b.labor_amount!=null?Math.max(0,num(b.labor_amount)):calculateLaborAmount(laborHours);
  const parts=override&&b.parts_amount!=null?Math.max(0,num(b.parts_amount)):num(current.parts_amount);
  const diagnostic=override&&b.diagnostic_amount!=null?Math.max(0,num(b.diagnostic_amount)):num(current.diagnostic_amount||SERVICE_RULES.diagnosticCharge);
  const tax=calculatePartsTax(parts);
  const tripOverride=override&&b.trip_charge_override!=null?Math.max(0,num(b.trip_charge_override)):current.trip_charge_override;
  const overrideReason=override&&b.charge_override_reason!=null?clean(b.charge_override_reason):current.charge_override_reason;
  const overrideBy=override&&(b.labor_amount!=null||b.parts_amount!=null||b.diagnostic_amount!=null||b.trip_charge_override!=null)?(req.user?.name||req.user?.username):current.charge_override_by;
  const jobType=dispatch?clean(b.job_type):null;
  const requestedJobType=jobType||current.job_type||'service';
  const assigned=dispatch&&b.assigned_to!==undefined?await canonicalDispatchName(requestedJobType==='delivery'?(clean(b.assigned_to)||'Delivery'):b.assigned_to):null;
  const assignedTeam=dispatch&&requestedJobType==='delivery'?'Delivery':(dispatch?clean(b.assigned_team):null);
  const priority=dispatch?clean(b.priority):null,scheduledStart=dispatch?(b.scheduled_start||null):null;
  const appointmentMinutes=dispatch&&b.appointment_minutes!=null?Math.max(15,Number(b.appointment_minutes)||SERVICE_RULES.defaultAppointmentMinutes):null;
  const scheduledEnd=dispatch?(b.scheduled_end||((b.scheduled_start||current.scheduled_start)?defaultScheduledEnd(b.scheduled_start||current.scheduled_start,appointmentMinutes||current.appointment_minutes||SERVICE_RULES.defaultAppointmentMinutes):null)):null;
  const updated=await q(`UPDATE service_work_orders SET assigned_to=coalesce($2,assigned_to),assigned_team=coalesce($3,assigned_team),job_type=coalesce($4,job_type),status=coalesce($5,status),priority=coalesce($6,priority),scheduled_start=coalesce($7,scheduled_start),scheduled_end=coalesce($8,scheduled_end),appointment_minutes=coalesce($9,appointment_minutes),complaint=coalesce($10,complaint),diagnosis=coalesce($11,diagnosis),work_performed=coalesce($12,work_performed),parts_used=coalesce($13,parts_used),labor_hours=$14,labor_amount=$15,parts_amount=$16,diagnostic_amount=$17,tax_amount=$18,parts_tax_rate=$19,trip_charge_override=$20,charge_override_reason=$21,charge_override_by=$22,warranty=coalesce($23,warranty),internal_notes=coalesce($24,internal_notes),customer_signature=coalesce($25,customer_signature),travel_minutes=coalesce($26,travel_minutes),completed_at=CASE WHEN $5='completed' THEN coalesce(completed_at,NOW()) ELSE completed_at END,updated_at=NOW() WHERE id=$1 RETURNING *`,
    [req.params.id,assigned,assignedTeam,jobType,clean(b.status),priority,scheduledStart,scheduledEnd,appointmentMinutes,clean(b.complaint),clean(b.diagnosis),clean(b.work_performed),clean(b.parts_used),laborHours,labor,parts,diagnostic,tax,SERVICE_RULES.partsTaxRate,tripOverride,overrideReason,overrideBy,b.warranty==null?null:Boolean(b.warranty),clean(b.internal_notes),clean(b.customer_signature),b.travel_minutes==null?null:Math.max(0,num(b.travel_minutes))]);
  const finalRow=(await q('UPDATE service_work_orders SET total_amount=diagnostic_amount+labor_amount+parts_amount+trip_amount+tax_amount WHERE id=$1 RETURNING *',[req.params.id])).rows[0];
  res.json(finalRow||updated.rows[0]);
});

router.post('/work-orders/:id/invoice',auth,async(req,res)=>{
  const w=(await q('SELECT * FROM service_work_orders WHERE id=$1',[req.params.id])).rows[0];
  if(!w) return res.status(404).json({error:'Work order not found'});
  const existing=await q('SELECT * FROM service_invoices WHERE work_order_id=$1',[w.id]);
  if(existing.rowCount) return res.json(existing.rows[0]);
  const equipment=w.equipment_id?(await q('SELECT brand,serial_number FROM service_equipment WHERE id=$1',[w.equipment_id])).rows[0]:null;
  const aquaPartsOnly=Boolean(w.warranty)&&/^aquasolus/i.test(String(equipment?.brand||'').replace(/[^a-z0-9]/gi,''));
  const customerParts=aquaPartsOnly?0:num(w.parts_amount);
  const diagnostic=num(w.diagnostic_amount), subtotal=diagnostic+num(w.labor_amount)+customerParts+num(w.trip_amount), tax=calculatePartsTax(customerParts), total=subtotal+tax, inv=`SVC-${new Date().getFullYear()}-${Date.now().toString().slice(-7)}`;
  const r=await q(`INSERT INTO service_invoices(invoice_number,work_order_id,customer_id,status,subtotal,tax_amount,total_amount) VALUES($1,$2,$3,'open',$4,$5,$6) RETURNING *`,[inv,w.id,w.customer_id,subtotal,tax,total]);
  res.status(201).json(r.rows[0]);
});
// Retired: old balance-only path bypassed the service payment ledger.
router.patch('/invoices/:id/payment',auth,(req,res)=>{
 res.status(410).json({error:'This legacy payment action is retired. Use the cash/check payment-record workflow so the invoice and payment ledger are updated together.'});
});

export default router;