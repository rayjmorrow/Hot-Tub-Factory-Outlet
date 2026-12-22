import {timingSafeEqual} from 'node:crypto';

const READ_ROUTES = [
  /^\/api\/service\/(?:me|business-rules|dashboard(?:\/receivables)?)$/,
  /^\/api\/service\/customers(?:\/archived\/list|\/\d+)?$/,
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
  return method==='POST'
    && path==='/api/service/work-orders'
    && confirmation==='work-order-create'
    && process.env.VEGA_ALLOW_SERVICE_REQUEST_CREATE==='true';
}
