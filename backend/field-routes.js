import express from 'express';
import jwt from 'jsonwebtoken';
import { q, transaction } from './service-db.js';
import { mountServiceEvidence } from './service-evidence.js';

const router=express.Router();

function secret(){
  if(!process.env.SERVICE_JWT_SECRET)throw new Error('SERVICE_JWT_SECRET is required');
  return process.env.SERVICE_JWT_SECRET;
}
function auth(req,res,next){
  try{
    const raw=(req.headers.authorization||'').replace(/^Bearer\s+/i,'');
    if(!raw)return res.status(401).json({error:'Login required'});
    req.user=jwt.verify(raw,secret());
    next();
  }catch{
    res.status(401).json({error:'Session expired or invalid'});
  }
}
function canManage(req){
  return ['admin','owner','manager','service_manager'].includes(String(req.user?.role||'').toLowerCase());
}
function canAccessWorkOrder(req,w){
  if(canManage(req))return true;
  const role=String(req.user?.role||'').toLowerCase();
  if(role==='sales')return true;
  if(role==='delivery')return String(w.job_type||'').toLowerCase()==='delivery';
  const who=String(req.user?.name||req.user?.username||'').trim().toLowerCase();
  return [w.assigned_to,w.assigned_team].some(v=>String(v||'').trim().toLowerCase()===who);
}
function clean(v){return v==null?null:String(v).trim()}
function bool(v){return v===true||v===1||v==='1'||String(v).toLowerCase()==='true'}
function normalizeDeliveryItems(value){
  if(!Array.isArray(value)||value.length>100)throw new Error('Choose a status for each delivery item.');
  const seen=new Set();
  return value.map(item=>{
    const key=String(item?.key||'').trim(),description=String(item?.description||'').trim().slice(0,240);
    const quantity=Math.max(1,Math.min(999,Number(item?.quantity)||1));
    const status=String(item?.status||'').trim().toLowerCase();
    const note=String(item?.note||'').trim().slice(0,500);
    if(!/^(promo-step|frog-ease-kit|cover-lifter|order-[1-9][0-9]*)$/.test(key)||!description||!['delivered','owed','backordered','not_included'].includes(status)||seen.has(key))throw new Error('Delivery item checklist is invalid. Review each item and try again.');
    if(status==='not_included'&&key!=='cover-lifter')throw new Error('Only the cover lifter can be marked not included.');
    if((status==='owed'||status==='backordered')&&!note)throw new Error('Add a follow-up note for every item marked owed or backordered.');
    seen.add(key);return {key,description,quantity,status,note};
  });
}

mountServiceEvidence(router,{auth,canManage,canAccessWorkOrder});

// Append an attributed progress note without changing labor, charges, or job status.
router.post('/field/work-orders/:id/notes',auth,async(req,res)=>{
  const id=String(req.params.id);
  const note=typeof req.body?.note==='string'?req.body.note.trim():'';
  if(!/^\d{1,15}$/.test(id))return res.status(404).json({error:'Work order not found'});
  if(!note||note.length>4000||note.includes('\0'))return res.status(400).json({error:'Enter a note of 1–4000 characters.'});
  try{
    const result=await transaction(async run=>{
      const {rows:[w]}=await run('SELECT id,job_type,assigned_to,assigned_team FROM service_work_orders WHERE id=$1 FOR UPDATE',[id]);
      if(!w)return {status:404,error:'Work order not found'};
      if((String(req.user.role||'').toLowerCase()==='sales'&&!canManage(req))||!canAccessWorkOrder(req,w))return {status:403,error:'This job is not assigned to you'};
      const actor=String(req.user.name||req.user.username||req.user.sub||'Staff').replace(/[\r\n]/g,' ').slice(0,160);
      const entry='['+new Date().toISOString()+' · '+actor+'] '+note;
      const {rows:[saved]}=await run("UPDATE service_work_orders SET internal_notes=concat_ws(E'\\n\\n',nullif(internal_notes,''),$2),updated_at=NOW() WHERE id=$1 RETURNING internal_notes",[id,entry]);
      return {status:201,internal_notes:saved.internal_notes};
    });
    if(result.error)return res.status(result.status).json({error:result.error});
    res.set('Cache-Control','private, no-store').status(201).json({internal_notes:result.internal_notes});
  }catch(err){console.error('Work order note save failed',err.code||err.name);res.status(500).json({error:'Unable to save note. Please try again.'})}
});

router.get('/field/work-orders/:id',auth,async(req,res)=>{
  const w=await q(`SELECT w.*,concat_ws(' ',c.first_name,c.last_name) customer_name,c.phone,c.email,c.street,c.street2,c.city,c.state,c.zip,e.equipment_type,e.brand,e.model,e.serial_number
    FROM service_work_orders w
    JOIN service_customers c ON c.id=w.customer_id
    LEFT JOIN service_equipment e ON e.id=w.equipment_id
    WHERE w.id=$1`,[req.params.id]);
  if(!w.rowCount)return res.status(404).json({error:'Work order not found'});
  if(!canAccessWorkOrder(req,w.rows[0]))return res.status(403).json({error:'This job is not assigned to you'});
  const inv=await q(`SELECT *,total_amount-amount_paid balance FROM service_invoices WHERE work_order_id=$1 ORDER BY created_at DESC LIMIT 1`,[req.params.id]);
  const payments=inv.rowCount?await q(`SELECT amount,payment_method,reference_number,collected_by_name,received_at FROM service_payments WHERE invoice_id=$1 ORDER BY received_at DESC`,[inv.rows[0].id]):{rows:[]};
  let deliveryOrderItems=[];
  let deliveryOrder=null;
  if(String(w.rows[0].job_type||'')==='delivery' && w.rows[0].customer_order_id){
    deliveryOrder=(await q('SELECT id,order_number,total_amount,amount_paid,delivery_exception_authorized,delivery_exception_reason FROM service_customer_orders WHERE id=$1',[w.rows[0].customer_order_id])).rows[0]||null;
    deliveryOrderItems=(await q('SELECT id,description,quantity,sku FROM service_customer_order_items WHERE order_id=$1 ORDER BY id',[w.rows[0].customer_order_id])).rows;
  }
  let customerMessages=[];
  try{customerMessages=(await q("SELECT id,twilio_sid,direction,from_number,to_number,body,status,media,created_at FROM service_customer_messages WHERE customer_id=$1 ORDER BY created_at ASC LIMIT 1000",[w.rows[0].customer_id])).rows}catch{}
  res.json({workOrder:w.rows[0],invoice:inv.rows[0]||null,payments:payments.rows,deliveryOrder,deliveryOrderItems,customerMessages});
});

router.patch('/field/deliveries/:id/progress',auth,async(req,res)=>{
  const w=(await q('SELECT * FROM service_work_orders WHERE id=$1',[req.params.id])).rows[0];
  if(!w)return res.status(404).json({error:'Delivery not found'});
  if(!canAccessWorkOrder(req,w))return res.status(403).json({error:'This delivery is not assigned to you'});
  if(String(w.job_type||'')!=='delivery')return res.status(400).json({error:'This work order is not a delivery'});
  const b=req.body||{};
  const r=(await q(`UPDATE service_work_orders SET
    delivery_serial_number=coalesce($2,delivery_serial_number),
    delivery_cover_lifter=coalesce($3,delivery_cover_lifter),
    delivery_exception_notes=coalesce($4,delivery_exception_notes),
    delivery_correct_spa=coalesce($5,delivery_correct_spa),
    delivery_package_confirmed=coalesce($6,delivery_package_confirmed),
    delivery_damage_reviewed=coalesce($7,delivery_damage_reviewed),
    delivery_customer_reviewed=coalesce($8,delivery_customer_reviewed),
    delivery_acceptance_confirmed=coalesce($9,delivery_acceptance_confirmed),
    delivery_signature_accepted=coalesce($10,delivery_signature_accepted),
    delivery_proof_photo=coalesce($11,delivery_proof_photo),
    delivery_happy_photo=coalesce($12,delivery_happy_photo),
    delivery_signature_data=coalesce($13,delivery_signature_data),
    delivery_item_statuses=coalesce($14::jsonb,delivery_item_statuses),
    updated_at=NOW()
    WHERE id=$1 RETURNING *`,[
      req.params.id,
      b.serial_number===undefined?null:clean(b.serial_number),
      b.cover_lifter===undefined?null:clean(b.cover_lifter),
      b.exception_notes===undefined?null:clean(b.exception_notes),
      b.correct_spa===undefined?null:bool(b.correct_spa),
      b.package_confirmed===undefined?null:bool(b.package_confirmed),
      b.damage_reviewed===undefined?null:bool(b.damage_reviewed),
      b.customer_reviewed===undefined?null:bool(b.customer_reviewed),
      b.acceptance_confirmed===undefined?null:bool(b.acceptance_confirmed),
      b.signature_accepted===undefined?null:bool(b.signature_accepted),
      b.proof_photo===undefined?null:String(b.proof_photo||''),
      b.happy_photo===undefined?null:String(b.happy_photo||''),
      b.signature_data===undefined?null:String(b.signature_data||''),
      b.item_statuses===undefined?null:JSON.stringify(normalizeDeliveryItems(b.item_statuses))
    ])).rows[0];
  res.json(r);
});

router.post('/field/deliveries/:id/complete',auth,async(req,res)=>{
  const w=(await q('SELECT * FROM service_work_orders WHERE id=$1',[req.params.id])).rows[0];
  if(!w)return res.status(404).json({error:'Delivery not found'});
  if(!canAccessWorkOrder(req,w))return res.status(403).json({error:'This delivery is not assigned to you'});
  if(String(w.job_type||'')!=='delivery')return res.status(400).json({error:'This work order is not a delivery'});

  const missing=[];
  if(!clean(w.delivery_serial_number))missing.push('serial number');
  if(!w.delivery_correct_spa)missing.push('correct spa verification');
  if(!w.delivery_package_confirmed)missing.push('included items verification');
  if(!w.delivery_damage_reviewed)missing.push('damage/backorder review');
  if(!w.delivery_proof_photo)missing.push('proof-of-delivery photo');
  if(!w.delivery_happy_photo)missing.push('happy picture');
  if(!w.delivery_customer_reviewed)missing.push('customer review');
  if(!w.delivery_acceptance_confirmed)missing.push('customer acknowledgement');
  if(!w.delivery_signature_accepted||!w.delivery_signature_data)missing.push('accepted customer signature');
  const itemStatuses=Array.isArray(w.delivery_item_statuses)?w.delivery_item_statuses:[];
  if(itemStatuses.length){
    const byKey=new Map(itemStatuses.map(item=>[String(item.key),item]));
    const required=[['promo-step','Promo Step'],['frog-ease-kit','Frog Ease Start-Up Kit'],['cover-lifter','Cover lifter / accessory']];
    if(w.customer_order_id){
      const orderRows=(await q('SELECT id,description,quantity FROM service_customer_order_items WHERE order_id=$1 ORDER BY id',[w.customer_order_id])).rows;
      for(const item of orderRows)required.push(['order-'+item.id,String(item.description||'Order item')]);
    }
    const unresolved=required.filter(([key])=>!byKey.has(key));
    if(unresolved.length)missing.push('status for '+unresolved.map(x=>x[1]).join(', '));
    if(itemStatuses.some(item=>(item.status==='owed'||item.status==='backordered')&&!String(item.note||'').trim()))missing.push('follow-up note for owed items');
  }
  if(missing.length)return res.status(409).json({error:'Delivery cannot be completed. Missing: '+missing.join(', '),missing});

  const actor=req.user?.name||req.user?.username||'Delivery';
  const updated=(await q(`UPDATE service_work_orders
    SET status='completed',completed_at=NOW(),delivery_completed_by=$2,customer_signature=delivery_signature_data,updated_at=NOW()
    WHERE id=$1 RETURNING *`,[req.params.id,actor])).rows[0];

  if(updated.equipment_id && clean(updated.delivery_serial_number)){
    await q('UPDATE service_equipment SET serial_number=$2,updated_at=NOW() WHERE id=$1',[updated.equipment_id,clean(updated.delivery_serial_number)]);
  }
  res.json({ok:true,workOrder:updated});
});

export default router;
