import {timingSafeEqual} from 'node:crypto';

const READ_ROUTES = [
  /^\/api\/service\/(?:me|business-rules|dashboard(?:\/receivables)?)$/,
  /^\/api\/service\/customers(?:\/archived\/list|\/\d+|\/\d+\/payment-method)?$/,
  /^\/api\/service\/payment-readiness\/\d+$/,
  /^\/api\/service\/work-orders(?:\/\d+\/detail)?$/,
  /^\/api\/service\/crm\/v1\/(?:me|dashboard|staff|today|payment-request-status)$/,
  /^\/api\/service\/crm\/v1\/leads(?:\/[^/]+)?$/,
  /^\/api\/service\/crm\/v1\/sales-drafts(?:\/\d+\/execution-status)?$/,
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
  if(path==='/api/service/work-orders')
    return confirmation==='work-order-create'&&process.env.VEGA_ALLOW_SERVICE_REQUEST_CREATE==='true';
  if(path==='/api/service/crm/v1/leads')
    return confirmation==='contact-create'&&process.env.VEGA_ALLOW_CONTACT_CREATE==='true';
  const noteParts=String(path||'').split('/');
  if(noteParts.length===7&&noteParts[1]==='api'&&noteParts[2]==='service'&&noteParts[3]==='field'&&noteParts[4]==='work-orders'&&/^[1-9][0-9]{0,14}$/.test(noteParts[5])&&noteParts[6]==='notes')
    return confirmation==='work-order-note'&&process.env.VEGA_ALLOW_WORK_ORDER_NOTES==='true';
  const parts=String(path||'').split('/');
  const customerPath=parts.length===6&&parts[1]==='api'&&parts[2]==='service'&&parts[3]==='customers'&&Number.isSafeInteger(Number(parts[4]))&&Number(parts[4])>0;
  if(customerPath&&parts[5]==='payment-authorization-link')
    return confirmation==='payment-auth-link-create'&&process.env.VEGA_ALLOW_SERVICE_AUTH_LINKS==='true';
  if(customerPath&&['messages','emails'].includes(parts[5]))
    return confirmation==='payment-auth-link-send'&&process.env.VEGA_ALLOW_SERVICE_AUTH_LINKS==='true';
  return false;
}
