import {verify,router as voicemailRouter,migrate as migrateVoicemail,startVoicemail} from './voicemail.js'
import mms,{initMms,processMms} from './mms.js';
import {ensure as ensureServiceMessages} from './service-messaging-routes.js';
import {ensureSmsTable} from './crm-routes.js';
import 'dotenv/config';
import express from 'express';
import {runServiceAuthorizationHoldAutomation} from './service-payment-followups.js';
import vegaAuth from './vega-auth.js';
import vegaSsoRoutes from './vega-sso-routes.js';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import path from 'path';
import { fileURLToPath } from 'url';
import serviceRoutes,{ensureBootstrapAdmin} from './service-routes.js';
import passwordRecoveryRoutes from './service-password-recovery.js';
import partsRoutes from './parts-routes.js';
import financialRoutes from './financial-routes.js';
import fieldRoutes from './field-routes.js';
import {initServiceEvidence} from './service-evidence.js';
import paymentMethodRoutes,{initServicePaymentMethods} from './service-payment-methods.js';
import operationsRoutes from './service-operations-routes.js';
import publicServiceRoutes from './public-service-routes.js';
import adminRoutes from './service-admin-routes.js';
import customerValueRoutes,{initServiceCustomerValue} from './service-customer-value.js';
import invoiceItemRoutes,{initServiceInvoiceItems} from './service-invoice-items.js';
import customerOrderControls,{initCustomerOrderControls} from './customer-order-controls.js';
import customerOrderRoutes,{initCustomerOrders} from './customer-orders-routes.js';
import fulfillmentRoutes,{initFulfillment,runFulfillmentAutomation} from './fulfillment-routes.js';
import commercialRulesRoutes,{initServiceCommercialRules} from './service-commercial-rules.js';
import customerImportRoutes,{initServiceCustomerImport} from './service-customer-import-routes.js';
import customerPrivacyRoutes,{initCustomerPrivacy} from './service-customer-privacy-routes.js';
import customerEditRoutes from './service-customer-edit-routes.js';
import equipmentEditRoutes from './service-equipment-edit-routes.js';
import workOrderDetailRoutes from './service-workorder-detail-routes.js';
import {promoteLatestStagedCustomers} from './service-customer-promote.js';
import {initServiceDb,q,transaction} from './service-db.js';
import {migrateSalesPayments} from './sales-payments-migrate.js';
import {initServiceFinancials} from './service-financials.js';
import {initServiceScheduling} from './service-scheduling.js';
import {initServiceTenancy} from './service-tenancy.js';
import {initServiceAudit} from './service-audit.js';
import {initServicePaymentGuard} from './service-payment-guard.js';
import crmRoutes,{syncTwilioMessages} from './crm-routes.js';
import crmV1Routes,{ensureCrmSchema} from './crm-v1-routes.js';
import htfoInventoryPosRoutes from './htfo-inventory-pos-routes.js';
import htfoCommissionPreviewRoutes from './htfo-commission-preview-routes.js';
import htfoDepartmentReportRoutes from './htfo-department-report-routes.js';
import htfoInventoryOperationsRoutes,{ensureInventoryOperations} from './htfo-inventory-operations-routes.js';
import crmHistoryRoutes from './crm-history-routes.js';
import crmSchedulingRoutes,{runCrmScheduledMessages} from './crm-scheduling-routes.js';
import crmEmailInboundRoutes from './crm-email-inbound-routes.js';
import { engagementRouter } from './crm-gmail-engagement.js';
import { deliverySyncMode,syncGoogleCampaignDelivery } from './crm-google-delivery.js';
import { runEmailCampaigns } from './crm-email-campaigns.js';
import { bubblesRouter, runBubblesNurture, ensureBubblesSchema } from './crm-bubbles-nurture.js';
import {syncGmailReplies} from './crm-gmail-sync.js';
import crmEmailTrackingRoutes,{ensureEmailTrackingSchema,ensureBrevoEmailTrackingWebhook} from './crm-email-tracking-routes.js';
import serviceMessagingRoutes,{syncServiceTwilioMessages} from './service-messaging-routes.js';
import serviceEmailRoutes,{ensureServiceCustomerEmails} from './service-email-routes.js';
import serviceBillingRoutes from './service-billing-routes.js';
import serviceDepartmentFinancials from './service-department-financials.js';
import serviceWarrantyReconciliation from './service-warranty-reconciliation-routes.js';
import legacySalesRoutes,{initLegacySales} from './service-legacy-sales-routes.js';

const app=express();
const port=Number(process.env.PORT||process.env.SERVICE_PORT||8790);
const allowed=(process.env.ALLOWED_ORIGIN||'https://service.hottubfactoryoutlet.com,https://hottubfactoryoutlet.com,https://www.hottubfactoryoutlet.com').split(',').map(x=>x.trim()).filter(Boolean);
const __filename=fileURLToPath(import.meta.url);
const __dirname=path.dirname(__filename);
const portalRoot=path.resolve(__dirname,'..');

app.set('trust proxy',1);
app.disable('x-powered-by');
app.use((req,res,next)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','same-origin');
  res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  res.setHeader('Cache-Control',req.path.startsWith('/api/')?'no-store':'no-cache');
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self' https://accept.authorize.net https://test.authorize.net");
  next();
});
app.use(cors((req,cb)=>{
  const origin=req.get('Origin');
  const ownOrigin=origin&&(()=>{try{return new URL(origin).host===req.get('host')}catch{return false}})();
  cb(null,{origin:!origin||ownOrigin||allowed.includes(origin)});
}));
app.use(express.json({limit:'2mb',verify:(req,res,buf)=>{req.rawBody=buf}}));
app.use(express.urlencoded({extended:false,limit:'256kb'}));

const loginAttempts=new Map();
app.use('/api/service/auth/login',(req,res,next)=>{
  if(req.method!=='POST')return next();
  const key=req.ip||req.socket?.remoteAddress||'unknown';
  const now=Date.now(),windowMs=15*60*1000,maxAttempts=10;
  const recent=(loginAttempts.get(key)||[]).filter(t=>now-t<windowMs);
  if(recent.length>=maxAttempts){
    res.setHeader('Retry-After','900');
    return res.status(429).json({error:'Too many failed login attempts. Try again in 15 minutes.'});
  }
  res.on('finish',()=>{
    if(res.statusCode>=200&&res.statusCode<300)loginAttempts.delete(key);
    else if(res.statusCode===401){recent.push(Date.now());loginAttempts.set(key,recent)}
  });
  next();
});
setInterval(()=>{const cutoff=Date.now()-15*60*1000;for(const [k,v] of loginAttempts){const recent=v.filter(t=>t>cutoff);if(recent.length)loginAttempts.set(k,recent);else loginAttempts.delete(k)}},15*60*1000).unref();

app.get('/health',(req,res)=>res.json({ok:true,servicePortal:true,crm:true,liveWebsiteLeads:true,parts:true,quickSpaParts:true,estimates:true,tripCharges:true,warrantyReceivables:true,dispatchCalendar:true,fieldService:true,fieldPayments:true,cardOnFile:true,paymentAuthorization:true,paymentSchedulingGuard:true,operationsViews:true,publicServiceIntake:true,staffAdmin:true,auditTrail:true,customerValueHistory:true,invoiceLineItems:true,controlledDiscounts:true,customerOrders:true,autoShipManagement:true,orderPricebook:true,presetDiscountCodes:true,roleControlledOrderPricing:true,partsMargin50:true,diagnosticRepairWaiver:true,singleServiceOperationsLocation:true,protectedPortal:true,tenancyFoundation:true,secureCustomerImportStaging:true,customerPrivacyControls:true,customerProfileEditing:true,equipmentProfileEditing:true,workOrderDetailAndDelete:true,fulfillment:true,autoshipFulfillment:true,inventoryReservations:process.env.HTFO_INVENTORY_LIVE_RESERVATIONS==='true',pirateShipExport:true}));
app.get('/ready',async(req,res)=>{try{await q('SELECT 1');res.json({ok:true,database:true})}catch(e){res.status(503).json({ok:false,database:false,error:'Database unavailable'})}});

// Cashier permissions belong to the employee, never the physical workstation.
// Existing service and sales endpoints predate this role and must not be exposed to it.
app.use(vegaAuth);
app.use('/api/service',async(req,res,next)=>{
 const bearer=String(req.get('authorization')||'').match(/^Bearer\s+(.+)$/i);
 if(!bearer)return next();
 try{
  const claims=jwt.verify(bearer[1],process.env.SERVICE_JWT_SECRET);
  const row=(await q('SELECT role,active FROM service_users WHERE id=$1',[claims.sub])).rows[0];
  if(!row||!row.active)return res.status(401).json({error:'Active employee account required'});
  if(['cashier','retail'].includes(String(row.role).toLowerCase())){
   const permitted=req.path==='/auth/me'||req.path.startsWith('/htfo-pos/');
   if(!permitted)return res.status(403).json({error:'Retail cashier accounts cannot access sales leads, service administration or spa agreements'});
  }
  next();
 }catch(e){return res.status(401).json({error:'Session expired or invalid'})}
});
app.use('/api/service',publicServiceRoutes);
app.use('/api/service/mms',mms);
app.use('/api/service',commercialRulesRoutes);
app.use('/api/service',customerPrivacyRoutes);
app.use('/api/service',customerEditRoutes);
app.use('/api/service',equipmentEditRoutes);
app.use('/api/service',workOrderDetailRoutes);
app.use('/api/service',vegaSsoRoutes);
app.use('/api/service',serviceRoutes);
app.use('/api/service',partsRoutes);
app.use('/api/service',financialRoutes);
app.use('/api/service',fieldRoutes);
app.use('/api/service',paymentMethodRoutes);
app.use('/api/service',operationsRoutes);
app.use('/api/service',passwordRecoveryRoutes);
app.use('/api/service',adminRoutes);
app.use('/api/service',customerValueRoutes);
app.use('/api/service',invoiceItemRoutes);
app.use('/api/service',customerOrderControls);
app.use('/api/service',customerOrderRoutes);
app.use('/api/service',legacySalesRoutes);
app.use('/api/service',fulfillmentRoutes);
app.use('/api/service',customerImportRoutes);
app.use('/api/service',crmRoutes);
app.use('/api/service/crm/v1/voicemail',voicemailRouter(crmV1Routes.crmGuard));
app.use('/api/service',crmV1Routes);
app.use('/api/service/htfo-pos',htfoInventoryPosRoutes);
app.use('/api/service',htfoCommissionPreviewRoutes);
app.use('/api/service',htfoDepartmentReportRoutes);
app.use('/api/service/htfo-inventory',htfoInventoryOperationsRoutes);
app.use('/api/service',crmHistoryRoutes);
app.use('/api/service',crmSchedulingRoutes);
app.use('/api/service',crmEmailInboundRoutes);
app.use('/api/service',crmEmailTrackingRoutes);
app.use('/email-engagement',engagementRouter);
app.use('/bubbles',bubblesRouter);
app.use('/api/service',serviceMessagingRoutes);
app.use('/api/service',serviceEmailRoutes);
app.use('/api/service',serviceBillingRoutes);
app.use('/api/service',serviceDepartmentFinancials);
app.use('/api/service',serviceWarrantyReconciliation);

const portalAssets=new Set([
  'service-warranty-reconciliation-ui.js','service-portal.css','service-portal.js','mms-ui.js','htfo-retail-pos.js','htfo-retail-pos.css','htfo-inventory-admin.js','spa-configuration-shared.js','service-customer-click-fix.js','service-customer-profile-view.js','service-payment-ui.js','service-customer-value-ui.js','service-quickspa-ui.js',
  'service-operations-ui.js','service-invoice-items-ui.js','sales-payment-ui.js','customer-orders-ui.js','service-admin-ui.js','service-customer-import-ui.js','service-legacy-sales-ui.js','service-customer-edit-ui.js','service-workorder-detail-ui.js',
  'service-field.css','service-field.js','service-evidence-ui.js','service-field-manifest.webmanifest','order-payment.html','order-payment.js','fulfillment-ui.js','service-calendar-hotfix.js','vincent-helper.css','vincent-helper.js'
]);
app.get('/retail-pos',(req,res)=>res.sendFile(path.join(portalRoot,'htfo-retail-pos.html')));
app.get(['/', '/service-portal.html'],(req,res)=>res.sendFile(path.join(portalRoot,'service-portal.html')));
app.get('/field',(req,res)=>res.sendFile(path.join(portalRoot,'service-field.html')));
app.get('/assets/vincent-helper.webp',(req,res)=>res.sendFile(path.join(portalRoot,'assets','vincent-helper.webp')));
app.get('/:asset',(req,res,next)=>{
  if(!portalAssets.has(req.params.asset))return next();
  res.sendFile(path.join(portalRoot,req.params.asset));
});
app.use((req,res)=>res.status(404).send('Not found'));

function refreshCampaignDelivery(){
  if(deliverySyncMode()==='paused')return;
  syncGoogleCampaignDelivery().then(result=>{
    if(result.matched||deliverySyncMode()==='test')console.log('Workspace delivery sync:',result);
  }).catch(error=>console.error('Workspace delivery sync error:',error.message));
}

try{
  await initServiceDb();
  await initServiceEvidence();
  await initServiceFinancials();
  await initCustomerOrders();
  await initLegacySales();
  await initFulfillment();
  await initServiceScheduling();
  await initServiceTenancy();
  await initServicePaymentMethods();
  await initServiceCustomerValue();
  await initServiceInvoiceItems();
  await initCustomerOrderControls();
  await initServiceCommercialRules();
  await initServiceAudit();
  await initServiceCustomerImport();
  await initCustomerPrivacy();
  await ensureServiceCustomerEmails();
  await ensureSmsTable();
  await ensureServiceMessages();
  await initMms();
  await ensureCrmSchema();
  await migrateSalesPayments(transaction);
  await initServicePaymentGuard();
  await migrateVoicemail();
  startVoicemail();
  verify().then(ok=>console.log('CRM sales voice route configured:',ok)).catch(()=>console.warn('CRM sales voice route check unavailable'));
  await ensureEmailTrackingSchema();
  await ensureBubblesSchema();
  await ensureBootstrapAdmin();
  await ensureInventoryOperations().then(()=>console.log('HTFO inventory schema checked')).catch(e=>console.error('HTFO inventory schema needs attention:',e));
  await q("UPDATE service_users SET role='technician' WHERE active=true AND (lower(username)='bill' OR lower(display_name)='bill' OR lower(display_name) LIKE 'bill %')");
  await runFulfillmentAutomation();
  await runCrmScheduledMessages();
  await ensureBrevoEmailTrackingWebhook().catch(e=>console.error('Brevo tracking webhook setup error:',e));
  await promoteLatestStagedCustomers();
  app.listen(port,()=>{
    // Serve persisted conversations immediately, even during provider delays.
    // Keep one catch-up per department in flight across timer ticks.
    for(const [department,sync] of [['sales',()=>syncTwilioMessages(3,500)],['service',()=>syncServiceTwilioMessages(14,500)]]){
      let active=false;
      const refresh=async()=>{
        if(active)return;
        active=true;
        try{await sync()}catch(e){console.error('Twilio sync failed',department,e.code||e.name)}
        finally{active=false}
      };
      refresh();
      setInterval(refresh,60000).unref();
    }
    processMms();
    setInterval(processMms,15000).unref();
    console.log(`HTFO service backend listening on ${port}`);
    refreshCampaignDelivery();
    syncGmailReplies(Number(process.env.GMAIL_SYNC_DAYS||30),150).then(r=>console.log('Initial Gmail reply sync:',r)).catch(e=>console.error('Initial Gmail reply sync error:',e));
  });
  runServiceAuthorizationHoldAutomation().catch(e=>console.error('Service authorization hold error:',e));
  setInterval(()=>runServiceAuthorizationHoldAutomation().catch(e=>console.error('Service authorization hold error:',e)),60*1000).unref();
  setInterval(()=>runFulfillmentAutomation().catch(e=>console.error('Fulfillment automation error:',e)),60*60*1000).unref();
  setInterval(refreshCampaignDelivery,10*60*1000).unref();
  setInterval(()=>runEmailCampaigns().catch(e=>console.error('Gmail campaign worker error:',e)),5000).unref();
  setInterval(()=>runBubblesNurture().catch(e=>console.error('Bubbles worker error:',e.code||e.name)),15000).unref();
  setInterval(()=>runCrmScheduledMessages().catch(e=>console.error('CRM scheduled-message error:',e)),60*1000).unref();
  setInterval(()=>syncGmailReplies(Number(process.env.GMAIL_SYNC_DAYS||30),150).then(r=>{if(r.saved_sales||r.saved_service||r.errors?.length)console.log('Gmail reply sync:',r)}).catch(e=>console.error('Gmail reply sync error:',e)),2*60*1000).unref();
}catch(err){
  console.error('Unable to start HTFO service backend:',err);
  process.exit(1);
}
