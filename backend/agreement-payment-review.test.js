import {test} from 'node:test';
import assert from 'node:assert/strict';
import {reviewPaymentClassification} from './agreement-payment-review.js';
const input={invoice:'202612211',transactionId:'8584443',date:'2026-12-21',cents:800000,lastName:'Sample'};
const now=new Date('2026-12-21T20:00:00Z');
const mock=(extra={})=>async op=>{
 if(op==='getTransactionDetailsRequest')throw Object.assign(Error(),{code:'E00040'});
 if(op==='getSettledBatchListRequest')return {batchList:[{batchId:'1'}]};
 return {transactions:[],...extra};
};
test('negative review requires missing reference and full gateway reports',async()=>{
 const r=await reviewPaymentClassification(input,mock(),now);assert(r.clear);assert(r.referenceAbsent);assert.equal(r.batchCount,1);
});
test('authentication and network failures never prove absence',async()=>{
 for(const code of ['E00007','ETIMEDOUT']) await assert.rejects(reviewPaymentClassification(input,async()=>{throw Object.assign(Error(),{code})},now));
});
test('any matching invoice, surname or amount blocks correction',async()=>{
 for(const t of [{invoiceNumber:input.invoice},{lastName:'SAMPLE'},{settleAmount:'8000.00'}])assert.equal((await reviewPaymentClassification(input,mock({transactions:[t]}),now)).clear,false);
});
test('existing transaction and incomplete pages block correction',async()=>{
 assert.equal((await reviewPaymentClassification(input,async()=>({}),now)).clear,false);
 await assert.rejects(reviewPaymentClassification(input,mock({transactions:Array.from({length:1000},()=>({}))}),now));
 await assert.rejects(reviewPaymentClassification({...input,date:'2026-10-01'},mock(),now));
});
