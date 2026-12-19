// Same first-party renderer and parameters as the existing GHL Lead Intake email.
// Do not recreate the underlying voucher artwork or calculate a new expiration on open.
export const DUCK_BUCKS_RENDERER='https://hot-tub-factory-outlet.onrender.com/vouchers/duck-bucks.png';
const escapeHtml=value=>String(value).replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch]);
export function issueDate(issuedAt,timeZone='America/New_York'){
 const dt=new Date(issuedAt);if(!Number.isFinite(dt.getTime()))throw Error('Invalid voucher issue date');
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(dt).map(p=>[p.type,p.value]));
 return [parts.year,parts.month,parts.day].join('-');
}
export function duckBucksMessage({firstName,lastName,source,issuedAt}){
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
 const body=paragraphs.join('\n\n')+'\n\n'+imageUrl;
 const html=paragraphs.map(p=>'<p>'+escapeHtml(p)+'</p>').join('')+
  '<p><a href="'+escapeHtml(imageUrl)+'" target="_blank" rel="noopener noreferrer">Open full-size voucher to enlarge, save or print</a></p><a href="'+escapeHtml(imageUrl)+'" target="_blank" rel="noopener noreferrer"><img alt="Personalized Duck Bucks voucher for '+escapeHtml(name)+'" src="'+escapeHtml(imageUrl)+'" width="836" style="display:block;max-width:100%;height:auto;clear:both;"></a>';
 return {subject:'Your personalized Duck Bucks voucher, '+first,body,html,imageUrl,issued,senderName:'Hot Tub Factory Outlet'};
}
