import express from 'express';
import {transaction} from './service-db.js';
import {requireAgreementReservation} from './htfo-agreement-reservation.js';
import {createHash,randomBytes} from 'node:crypto';
import {remoteSignaturePage,remoteSignatureScript} from './remote-sign-page.js';
export function remoteSigningCompletion({q,ensureExecutedContracts,validateSalesDraft,signatureImage,signedPdf,sendContractPdf,ensure}){
 const router=express.Router(),sha=s=>createHash('sha256').update(s).digest('hex');
 router.get('/remote-customer.js',(_req,res)=>res.set('Cache-Control','no-store').type('application/javascript').send(remoteSignatureScript));
 router.get('/remote-customer',(_req,res)=>res.set('Cache-Control','no-store').set('Referrer-Policy','no-referrer').type('html').send(remoteSignaturePage));
 router.post('/remote-customer/decline',async(req,res)=>{
 res.set('Cache-Control','no-store');
 try{
  const token=String(req.body?.token||'');if(!/^[a-f0-9]{64}$/.test(token))return res.status(410).json({error:'Invalid link'});
  const record=(await q("SELECT r.draft_id,r.staff_email FROM crm_sales_remote_signatures r WHERE token_hash=$1 AND status='pending' AND expires_at>NOW()",[sha(token)])).rows[0];
  if(!record)return res.status(410).json({error:'Link expired or already processed'});
  await q("UPDATE crm_sales_remote_signatures SET status='declined',feedback='Customer declined agreement' WHERE draft_id=$1 AND token_hash=$2 AND status='pending'",[record.draft_id,sha(token)]);
  res.json({status:'declined'});
 }catch(e){res.status(500).json({error:'Unable to decline agreement'})}
 });
 router.post('/remote-customer/sign',async(req,res)=>{
  res.set('Cache-Control','no-store');
  try{
   const token=String(req.body?.token||'');if(!/^[a-f0-9]{64}$/.test(token))return res.status(410).json({error:'Invalid signing link'});
   const t=String(process.env.HTFO_APPROVED_SALES_TERMS||'').trim(),v=String(process.env.HTFO_SALES_TERMS_VERSION||'').trim();
   if(!t||!v||req.body.consent!==true||req.body.terms_version!==v)throw Error('Final sales terms must be reviewed and accepted');
   const rec=(await q("SELECT r.*,d.version current_version FROM crm_sales_remote_signatures r JOIN crm_sales_drafts d ON r.draft_id=d.id WHERE r.token_hash=$1 AND r.expires_at>NOW() AND r.status='pending'",[sha(token)])).rows[0];
   if(!rec||rec.version!==rec.current_version||rec.terms_version!==v)return res.status(410).json({error:'Agreement expired, changed or previously signed'});
   const d=validateSalesDraft(rec.frozen_document),name=String(req.body.name||'').trim();if(name.length<3)throw Error('Enter your full legal name');
   const png=signatureImage(req.body.signature,'Customer');await ensureExecutedContracts();
   await ensure();
   await requireAgreementReservation(q,rec.draft_id,d.spa);
   const executedAt=new Date();
   let pdf,invoiceNumber;
   await transaction(async run=>{
    const draft=(await run('SELECT version FROM crm_sales_drafts WHERE id=$1 FOR UPDATE',[rec.draft_id])).rows[0];
    if(draft?.version!==rec.current_version)throw Error('Agreement changed before signing. Request an updated link.');
    await requireAgreementReservation(run,rec.draft_id,d.spa,true);
    const accepted=await run("UPDATE crm_sales_remote_signatures SET status='signed',signed_at=NOW() WHERE draft_id=$1 AND status='pending' AND version=$2 AND token_hash=$3 AND expires_at>NOW() RETURNING draft_id",[rec.draft_id,rec.current_version,sha(token)]);
    if(!accepted.rowCount)throw Error('Link expired or already processed');
    let id=d.submission_id||null;
    if(id){
     if(!(await run('SELECT 1 FROM crm_website_leads WHERE submission_id=$1 AND deleted_at IS NULL',[id])).rowCount)throw Error('Linked customer profile not found');
    }else{
     const matches=d.customer.email
      ?(await run("SELECT submission_id FROM crm_website_leads WHERE deleted_at IS NULL AND lower(email)=lower($1) LIMIT 2",[d.customer.email])).rows
      :d.customer.phone?(await run("SELECT submission_id FROM crm_website_leads WHERE deleted_at IS NULL AND regexp_replace(coalesce(phone,''),'[^0-9]','','g')=regexp_replace($1,'[^0-9]','','g') LIMIT 2",[d.customer.phone])).rows:[];
     if(matches.length>1)throw Error('Please contact HTFO to verify your customer profile before signing');
     id=matches[0]?.submission_id;
     if(!id){
      id='signed-'+randomBytes(10).toString('hex');
      await run(`INSERT INTO crm_website_leads(submission_id,first_name,last_name,email,phone,source,note,payload,product_interest,brand_interest,model_interest,assigned_to,showroom,lifecycle_stage,pipeline_stage,has_opportunity,received_at,updated_at)
       VALUES($1,$2,$3,$4,$5,'Walk-In','Remote signed agreement',$6::jsonb,'Hot Tub',$7,$8,$9,$10,'Customer','Won',true,NOW(),NOW())`,
       [id,d.customer.first_name,d.customer.last_name,d.customer.email,d.customer.phone,JSON.stringify({remote_agreement:rec.draft_id}),d.spa.brand,d.spa.model,rec.staff_name,d.location]);
     }
    }
    invoiceNumber=(await run('SELECT htfo_next_spa_invoice($1) AS num',[executedAt])).rows[0].num;
    pdf=await signedPdf(d,invoiceNumber,{executed_at:executedAt,customer_name:name,salesperson_name:rec.staff_name,customer_png:png,salesperson_png:rec.staff_signature,terms_text:t,terms_version:v});
    await run(`INSERT INTO crm_sales_executed_contracts(draft_id,submission_id,customer_email,salesperson_email,executed_document,customer_name,salesperson_name,customer_signature,salesperson_signature,terms_text,terms_version,pdf_data,pdf_sha256,executed_at,invoice_number)
     VALUES($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,[rec.draft_id,id,d.customer.email,rec.staff_email,JSON.stringify(d),name,rec.staff_name,png,rec.staff_signature,t,v,pdf,sha(pdf),executedAt,invoiceNumber]);
   });
   let emailCopiesPending=false;
   for(const [column,to,recipient] of [['sent_customer_at',d.customer.email,name],['sent_salesperson_at',rec.staff_email,rec.staff_name],['sent_owner_at','ray@hottubfactoryoutlet.com','HTFO Owner']]){
    if(!to)continue;
    try{await sendContractPdf(to,recipient,'Signed HTFO Agreement - Invoice #'+invoiceNumber,'Signed sales agreement attached','HTFO-Signed-'+invoiceNumber+'.pdf',pdf,{username:'sales',name:'Hot Tub Factory Outlet'});await q('UPDATE crm_sales_executed_contracts SET '+column+'=NOW() WHERE draft_id=$1',[rec.draft_id])}
    catch(e){emailCopiesPending=true;await q('UPDATE crm_sales_executed_contracts SET last_error=$2 WHERE draft_id=$1',[rec.draft_id,String(e.message).slice(0,300)])}
   }
   res.json({signed:true,invoice_number:invoiceNumber,id:rec.draft_id,email_copies_pending:emailCopiesPending});
  }catch(e){res.status(400).json({error:e.message})}
 });
 return router;
}
