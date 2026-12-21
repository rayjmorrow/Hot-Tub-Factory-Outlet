// Reporting only: this module never requests a token, authorization, capture or refund.
export async function reviewPaymentClassification(input, request, now = new Date()) {
  const {invoice,transactionId,date,cents,lastName} = input;
  if(!/^[0-9]{8,20}$/.test(invoice)||!/^\d{1,12}$/.test(transactionId)||
    !/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isSafeInteger(cents)||cents<=0||
    typeof lastName!=='string'||!lastName.trim()||lastName.length>100) throw Error('Invalid review');
  const start=new Date(date+'T00:00:00Z');
  if(!Number.isFinite(+start)||start.toISOString().slice(0,10)!==date||+start>+now||+now-+start>29*86400000)throw Error('Review date outside supported window');
  start.setUTCDate(start.getUTCDate()-1);
  let referenceAbsent=false;
  try {await request('getTransactionDetailsRequest',{transId:transactionId});}
  catch(e){if(e.code!=='E00040')throw e;referenceAbsent=true;}
  if(!referenceAbsent)return {clear:false,reason:'Reference identifies a gateway transaction'};
  const arr=v=>!v?[]:Array.isArray(v)?v:[v];
  async function list(op,args={}){
    const result=[];
    for(let offset=1;offset<=100;offset++){
      const r=await request(op,{...args,sorting:{orderBy:'id',orderDescending:true},paging:{limit:1000,offset}});
      const rows=arr(r.transactions?.transaction||r.transactions);
      result.push(...rows);
      if(rows.length<1000)return result;
    }
    throw Error('Incomplete transaction report');
  }
  const unsettled=await list('getUnsettledTransactionListRequest');
  const r=await request('getSettledBatchListRequest',{includeStatistics:false,firstSettlementDate:start.toISOString(),lastSettlementDate:now.toISOString()});
  const batches=arr(r.batchList?.batch||r.batchList), settled=[];
  for(const batch of batches)settled.push(...await list('getTransactionListRequest',{batchId:batch.batchId}));
  const surname=lastName.trim().toLowerCase();
  const candidates=[...unsettled,...settled].filter(t=>String(t.invoiceNumber||t.order?.invoiceNumber||'')===invoice||
    String(t.lastName||'').trim().toLowerCase()===surname||
    Math.round(Number(t.settleAmount||t.authAmount||0)*100)===cents);
  return {clear:candidates.length===0,referenceAbsent,checkedAt:now.toISOString(),from:start.toISOString(),
    unsettledCount:unsettled.length,batchCount:batches.length,settledCount:settled.length,candidateCount:candidates.length};
}
