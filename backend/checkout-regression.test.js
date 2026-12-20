import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {readFileSync} from 'node:fs';
test('store checkout and agreement merchant lookup are isolated',async t=>{
 const calls=[];
 Object.assign(process.env,{AUTHORIZE_API_LOGIN_ID:'fixture',AUTHORIZE_TRANSACTION_KEY:'fixture',FULFILLMENT_WEBHOOK_SECRET:'fixture',AUTHORIZE_SANDBOX:'false'});
 t.mock.method(globalThis,'fetch',async(url,opts)=>{
  const b=JSON.parse(opts.body);calls.push(b);
  return Response.json({messages:{resultCode:'Ok'},token:'test-only',transaction:{transactionStatus:'settledSuccessfully',responseCode:'1',transId:'701',order:{invoiceNumber:'S6'},settleAmount:'25.25',submitTimeUTC:'2025-01-01T12:00:00Z'}})
 });
 let app;t.mock.method(express.application,'listen',function(){app=this});
 await import('./server.js');
 const run=async(path,body,secret='fixture')=>{
  const layer=(app._router||app.router).stack.find(l=>l.route?.path===path);
  let data,code=200;
  await layer.route.stack.at(-1).handle({body,get:()=>secret},{set(){return this},json(x){data=x},status(x){code=x;return this},sendStatus(x){code=x}});
  return {data,code}
 };
 const p=JSON.parse(readFileSync(new URL('../retail-catalog.json',import.meta.url))).products[0];
 const {data}=await run('/checkout/session',{fulfillment:'pickup-wexford',items:[{sku:p.sku,qty:1,quantity:1,price:0.01}],first:'Test',last:'Sample',email:'test@example.invalid',shippingAddress:{street:'1 Test',city:'Test',state:'PA',zip:'15090'}});
 assert.equal(data.token,'test-only',data.error);assert.equal(data.merchandise,p.price_cents/100);
 const path='/internal/agreement-payments';
 assert.equal((await run(path,{op:'lookup',transactionId:'701'},'invalid')).code,404);
 assert.equal((await run(path,{op:'lookup',transactionId:'701'})).data.cents,2525);
 assert.deepEqual(Object.keys(calls.at(-1)),['getTransactionDetailsRequest']);
 assert.equal((await run(path,{op:'verify',invoice:'SA'+'a'.repeat(18),transactionId:'701'})).data.paid,false);
 assert.equal(calls.length,3)
})
