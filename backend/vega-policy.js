import {timingSafeEqual} from 'node:crypto';

const READ_ROUTES = [
  /^\/api\/service\/(?:me|business-rules|dashboard(?:\/receivables)?)$/,
  /^\/api\/service\/customers(?:\/archived\/list|\/\d+)?$/,
  /^\/api\/service\/parts\/knowledge$/,
  /^\/api\/service\/work-orders(?:\/\d+\/detail)?$/,
  /^\/api\/service\/dispatch-availability$/,
  /^\/api\/service\/service-messaging\/attention$/,
  /^\/api\/service\/service-messaging\/interaction-notes$/
  /^\/api\/service\/customers\/\d+\/(?:messages|emails)$/,
  /^\/api\/service\/crm\/v1\/(?:me|dashboard|staff|today|payment-request-status)$/,
  /^\/api\/service\/crm\/v1\/leads(?:\/[^/]+)?$/,
  /^\/api\/service\/crm\/v1\/sales-drafts(?:\/\d+\/execution-status)?$/,
  /^\/api\/service\/crm\/v1\/available-spas$/,
  /^\/api\/service\/crm\/v1\/operations\/spa-balances$/,
  /^\/api\/service\/fulfillment\/(?:queue|summary)$/
];

export function matchesSecret(received,expected){
  const a=Buffer.from(String(received||''));
  const b=Buffer.from(String(expected||''));
  return a.length===b.length && a.length>=32 && timingSafeEqual(a,b);
}

export function allowedRead(path){
  return READ_ROUTES.some(pattern=>pattern.test(path));
}

export function allowedAction(method,path,confirmation){
  if(method!=='POST')return false;
  if(process.env.VEGA_ALLOW_CONTACT_CREATE==='true' && path==='/api/service/crm/v1/leads' && confirmation==='contact-create')return true;
  if(process.env.VEGA_ALLOW_SERVICE_MESSAGES==='true' && /^\/api\/service\/customers\/\d+\/(?:messages|emails)$/.test(path) && confirmation==='service-message')return true;
  if(process.env.VEGA_ALLOW_INTERACTION_NOTES==='true' && path==='/api/service/service-messaging/interaction-notes' && confirmation==='interaction-note')return true;
  if(process.env.VEGA_ALLOW_INTERACTION_NOTES==='true' && /^\/api\/service\/service-messaging\/interaction-notes\/\d+\/complete$/.test(path) && confirmation==='interaction-note-complete')return true;
  if(process.env.VEGA_ALLOW_FOLLOWUP_TASKS==='true' && path==='/api/service/crm/v1/tasks' && confirmation==='follow-up-task')return true;
  if(process.env.VEGA_ALLOW_WORK_ORDER_NOTES==='true' &&
    /^\/api\/service\/field\/work-orders\/\d{1,15}\/notes$/.test(path) && confirmation==='work-order-note')return true;
  return false;
}
