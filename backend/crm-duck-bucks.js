import { createHash } from 'node:crypto';
// Same first-party renderer and parameters as the existing GHL Lead Intake email.
// Do not recreate the underlying voucher artwork or calculate a new expiration on open.
export const DUCK_BUCKS_RENDERER='https://hot-tub-factory-outlet.onrender.com/vouchers/duck-bucks.png';
const escapeHtml=value=>String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
export function issueDate(issuedAt,timeZone='America/New_York'){
 const dt=new Date(issuedAt);if(!Number.isFinite(dt.getTime()))throw Error('Invalid voucher issue date');
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(dt).map(p=>[p.type,p.value]));
 return [parts.year,parts.month,parts.day].join('-');
}
export function voucherNumber(submissionId,source){
 const kind=/swim[\s_-]*spa/i.test(String(source||''))?'S':'H';
 return 'DB-'+kind+'-'+createHash('sha256').update(String(submissionId)).digest('hex').slice(0,12).toUpperCase();
}
const validCode=/^DB-[HS]-[A-F0-9]{12}$/;
export function duckBucksMessage({firstName,lastName,source,issuedAt,submissionId,origin='https://htfo-service-operations.onrender.com'}){
 const first=String(firstName||'').replace(/[\r\n]/g,' ').trim()||'there';
 const name=[firstName,lastName].map(s=>String(s||'').trim()).filter(Boolean).join(' ').replace(/\s+/g,' ');
 if(!name||name.length>160||/[{}\x00-\x1f]/.test(name))throw Error('Invalid voucher name');
 const issued=issueDate(issuedAt);
 const url=new URL(DUCK_BUCKS_RENDERER);
 url.searchParams.set('name',name);url.searchParams.set('issued',issued);url.searchParams.set('source',String(source||'').slice(0,300));
 const paragraphs=[
  'Hi '+first+',',
  'Thanks for requesting your Duck Bucks. Your personalized voucher is below.',
  'It is issued to '+name+' and expires nine calendar days after issuance. Please present it at the time of purchase.',
  'Your Duck Bucks terms are printed on the voucher. The voucher is valid for the offer shown and has no cash value.',
  'If you have questions or want help choosing a hot tub or swim spa, reply to this email and our team will help.',
  '— Hot Tub Factory Outlet'
 ];
 const imageUrl=url.href;
 const code=submissionId?voucherNumber(submissionId,source):'';
 const printUrl=code?new URL('/bubbles/voucher',origin):null;
 if(printUrl){for(const [k,v] of url.searchParams)printUrl.searchParams.set(k,v);printUrl.searchParams.set('code',code);paragraphs.splice(2,0,'Voucher number: '+code);}
 const link=printUrl?printUrl.href:imageUrl;
 const body=paragraphs.join('\n\n')+'\n\n'+link;
 const html=paragraphs.map(p=>'<p>'+escapeHtml(p)+'</p>').join('')+
  '<p><a href="'+escapeHtml(link)+'" target="_blank" rel="noopener noreferrer">Open full-size voucher to enlarge, save or print</a></p><a href="'+escapeHtml(link)+'" target="_blank" rel="noopener noreferrer"><img alt="Personalized Duck Bucks voucher for '+escapeHtml(name)+'" src="'+escapeHtml(imageUrl)+'" width="836" style="display:block;max-width:100%;height:auto;clear:both;"></a>';
 return {subject:'Your personalized Duck Bucks voucher, '+first,body,html,imageUrl,issued,code,printUrl:link,senderName:'Hot Tub Factory Outlet'};
}

export function voucherPrintPage(query,nonce){
 const name=String(query.name||'').trim(),issued=String(query.issued||''),source=String(query.source||''),code=String(query.code||'');
 if(!validCode.test(code)||!/^\d{4}-\d{2}-\d{2}$/.test(issued)||!/^[a-f0-9]{32}$/.test(nonce))throw Error('Invalid voucher');
 const date=new Date(issued+'T12:00:00Z');
 if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==issued)throw Error('Invalid voucher date');
 const item=duckBucksMessage({firstName:name,source,issuedAt:date});
 return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Duck Bucks voucher</title><style>body{font-family:Arial,sans-serif;margin:18px;color:#061b36;text-align:center}main{max-width:1200px;margin:0 auto}img{display:block;width:100%;height:auto}button{padding:12px 24px;font:inherit;font-weight:bold;cursor:pointer}p{font-size:18px;font-weight:bold}@media print{body{margin:0}button{display:none}main{max-width:none}p{margin:8px 0}img{max-height:80vh;object-fit:contain}} </style><main><button type="button" id="print">Print voucher</button><p>Voucher number: '+escapeHtml(code)+'</p><img alt="Personalized Duck Bucks voucher" src="'+escapeHtml(item.imageUrl)+'"></main><script nonce="'+nonce+'">document.getElementById("print").addEventListener("click",()=>window.print())</script></html>';
}
