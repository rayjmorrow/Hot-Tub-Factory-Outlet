import express from 'express';
import jwt from 'jsonwebtoken';
import {q,transaction} from './service-db.js';

const router=express.Router();
const clean=v=>String(v??'').trim();
const validMoney=v=>Number.isFinite(Number(v))&&Number(v)>=0&&Number(v)<=10000000;
function auth(req,res,next){
  try {
    const token=String(req.headers.authorization||'').replace(/^Bearer\s+/i,'');
    const user=jwt.verify(token,process.env.SERVICE_JWT_SECRET);
    if(!['owner','admin','manager','service_manager'].includes(String(user.role||'').toLowerCase()))
      return res.status(403).json({error:'Manager access required to import prior sales'});
    req.user=user;next();
  }catch(e){return res.status(401).json({error:'Login required'});}
}
export async function initLegacySales(){
  await q(`CREATE TABLE IF NOT EXISTS service_legacy_sale_imports (
    id BIGSERIAL PRIMARY KEY,
    customer_id BIGINT NOT NULL REFERENCES service_customers(id),
    order_id BIGINT NOT NULL UNIQUE REFERENCES service_customer_orders(id),
    equipment_id BIGINT NOT NULL REFERENCES service_equipment(id),
    original_agreement_ref TEXT NOT NULL UNIQUE,
    original_signed_date DATE NOT NULL,
    signed_document_location TEXT NOT NULL,
    previously_paid NUMERIC(12,2) NOT NULL DEFAULT 0,
    recorded_balance NUMERIC(12,2) NOT NULL DEFAULT 0,
    delivery_notes TEXT,
    imported_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await q('ALTER TABLE service_legacy_sale_imports ADD COLUMN IF NOT EXISTS inventory_spa_id BIGINT');
  await q('CREATE UNIQUE INDEX IF NOT EXISTS idx_service_legacy_inventory_spa ON service_legacy_sale_imports(inventory_spa_id) WHERE inventory_spa_id IS NOT NULL');
}
router.post('/customers/:id/import-existing-sale',auth,async(req,res)=>{
  const b=req.body||{},customerId=Number(req.params.id);
  const agreementRef=clean(b.agreement_ref),brand=clean(b.brand),model=clean(b.model);
  const originalDate=clean(b.original_date),documentLocation=clean(b.signed_document_location);
  const total=Number(b.total_amount),paid=Number(b.previously_paid),tax=Number(b.tax_amount||0);
  if(!Number.isSafeInteger(customerId)||customerId<=0)return res.status(400).json({error:'Invalid customer'});
  if(!agreementRef||agreementRef.length>140||!/^\d{4}-\d{2}-\d{2}$/.test(originalDate)||!documentLocation)
    return res.status(400).json({error:'Agreement reference, original signed date and location of signed original are required'});
  if(!brand||!model)return res.status(400).json({error:'Spa brand and model are required'});
  if(![total,paid,tax].every(validMoney)||paid>total||tax>total)return res.status(400).json({error:'Check contract total, tax, and previously paid amounts'});
  try{
    const result=await transaction(async exec=>{
      const cust=await exec('SELECT id FROM service_customers WHERE id=$1 AND archived_at IS NULL',[customerId]);
      if(!cust.rowCount)throw new Error('Customer not found');
      const old=await exec('SELECT id FROM service_legacy_sale_imports WHERE original_agreement_ref=$1',[agreementRef]);
      if(old.rowCount)throw new Error('This original agreement reference has already been imported');
      const serial=clean(b.serial_number);
      let stock=null;
      if(serial){
        const matches=await exec("SELECT id,brand,model,status FROM htfo_inventory_spa WHERE lower(serial)=lower($1) FOR UPDATE",[serial]);
        if(matches.rowCount>1)throw new Error('Multiple inventory units match serial; resolve before migration');
        stock=matches.rows[0]||null;
        if(stock&&(stock.brand.toLowerCase()!==brand.toLowerCase()||stock.model.toLowerCase()!==model.toLowerCase()))throw new Error('Inventory serial does not match manufacturer and model');
        if(stock&&stock.status!=='hold')throw new Error('Existing inventory serial must be held for this historical sale before importing');
      }
      // Reuse a customer's existing matching spa instead of duplicating equipment
      // that was manually entered before the historical contract was imported.
      const existingEquipment=await exec(`SELECT id,serial_number FROM service_equipment
        WHERE customer_id=$1 AND lower(trim(coalesce(brand,'')))=lower($2)
          AND lower(trim(coalesce(model,'')))=lower($3)
          AND (nullif(trim(coalesce(serial_number,'')),'') IS NULL OR lower(trim(serial_number))=lower($4))
        ORDER BY created_at DESC LIMIT 2`,[customerId,brand,model,clean(b.serial_number)]);
      let equipment;
      if(existingEquipment.rowCount===1){
        equipment=existingEquipment.rows[0];
        if(!clean(equipment.serial_number)&&clean(b.serial_number)){
          await exec('UPDATE service_equipment SET serial_number=$2,updated_at=NOW() WHERE id=$1',[equipment.id,clean(b.serial_number)]);
        }
      }else if(existingEquipment.rowCount>1){
        throw new Error('Multiple matching spas found. Resolve duplicate equipment before importing.');
      }else{
        equipment=(await exec(`INSERT INTO service_equipment(customer_id,equipment_type,brand,model,serial_number,notes)
          VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,[customerId,clean(b.equipment_type)||'Hot Tub',brand,model,clean(b.serial_number)||null,'Imported existing signed sale '+agreementRef])).rows[0];
      }
      const number='LEGACY-'+agreementRef;
      const order=(await exec(`INSERT INTO service_customer_orders(customer_id,external_order_id,order_number,status,order_type,source,subtotal,tax_amount,total_amount,amount_paid,notes)
        VALUES($1,$2,$3,'scheduled','delivery','legacy_signed_sale',$4,$5,$6,$7,$8) RETURNING id,order_number`,
        [customerId,'legacy:'+agreementRef,number,total-tax,tax,total,paid,'Historical signed sale; prior payment recorded for delivery eligibility; no new contract or charge. Original signed: '+originalDate+'. Original stored at: '+documentLocation+'. '+clean(b.delivery_notes)])).rows[0];
      await exec(`INSERT INTO service_customer_order_items(order_id,description,quantity,unit_price,line_total,item_scope)
        VALUES($1,$2,1,$3,$3,'one_time')`,[order.id,[brand,model,clean(b.serial_number)].filter(Boolean).join(' · '),total-tax]);
      await exec(`INSERT INTO service_legacy_sale_imports(customer_id,order_id,equipment_id,original_agreement_ref,original_signed_date,signed_document_location,previously_paid,recorded_balance,delivery_notes,imported_by,inventory_spa_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [customerId,order.id,equipment.id,agreementRef,originalDate,documentLocation,paid,total-paid,clean(b.delivery_notes),req.user?.name||req.user?.username||'staff',stock?.id||null]);
      if(stock){
        await exec("UPDATE htfo_inventory_spa SET status='sold',updated_at=NOW() WHERE id=$1 AND status='hold'",[stock.id]);
        await exec("INSERT INTO htfo_spa_events(spa_id,before_status,after_status,reason,actor_id) VALUES($1,'hold','sold',$2,$3)",[stock.id,'Historical signed sale '+agreementRef+'; order '+order.order_number,Number.isSafeInteger(Number(req.user?.sub))?Number(req.user.sub):null]);
      }
      await exec(`INSERT INTO service_order_change_log(customer_id,order_id,action,description,actor)
        VALUES($1,$2,'legacy_sale_imported',$3,$4)`,[customerId,order.id,'Imported pre-existing signed agreement '+agreementRef+'; recorded prior paid amount for delivery eligibility; no charge/email/signature request.',req.user?.name||req.user?.username||'staff']);
      return {order_id:order.id,order_number:order.order_number,equipment_id:equipment.id,recorded_balance:Math.round((total-paid)*100)/100,inventory_spa_id:stock?.id||null};
    });
    res.status(201).json({...result,communications_sent:false,charges_created:false,signature_requested:false});
  }catch(err){
    if(err.code==='23505')return res.status(409).json({error:'Agreement reference already imported'});
    if(err.code==='22007')return res.status(400).json({error:'Invalid agreement date'});
    console.error('Legacy sale import rejected',err);
    res.status(400).json({error:err.message||'Could not import sale'});
  }
});
export default router;
