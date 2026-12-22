import test from 'node:test';
import assert from 'node:assert/strict';
import {allowedRead,matchesSecret} from '../vega-policy.js';

test('service credential comparison requires a strong exact match',()=>{
  const secret='a'.repeat(48);
  assert.equal(matchesSecret(secret,secret),true);
  assert.equal(matchesSecret(secret,'b'.repeat(48)),false);
  assert.equal(matchesSecret('short','short'),false);
});

test('read gateway exposes operational records but not send or payment actions',()=>{
  for(const path of [
    '/api/service/customers',
    '/api/service/customers/42',
    '/api/service/work-orders/15/detail',
    '/api/service/crm/v1/leads/example-id',
    '/api/service/crm/v1/sales-drafts',
    '/api/service/crm/v1/operations/spa-balances',
    '/api/service/fulfillment/summary'
  ])assert.equal(allowedRead(path),true,path);

  for(const path of [
    '/api/service/crm/v1/campaigns/sms/send',
    '/api/service/crm/v1/sales-drafts/3/execute',
    '/api/service/crm/v1/secure-payment',
    '/api/service/work-orders/4/bill/send',
    '/api/service/admin'
  ])assert.equal(allowedRead(path),false,path);
});
