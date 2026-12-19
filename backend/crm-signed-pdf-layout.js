import PDFDocument from 'pdfkit';

const USD=cents=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(cents||0)/100);
const ink='#14283d',muted='#556578',line='#d7e0e8',blue='#11648b';
export async function renderProfessionalSignedAgreement(d,id,sign){
 return new Promise((resolve,reject)=>{
  const pdf=new PDFDocument({size:'LETTER',margin:0,autoFirstPage:false,bufferPages:true,info:{Title:'HTFO Executed Sales Agreement '+id,Author:'Hot Tub Factory Outlet'}});
  const parts=[];pdf.on('data',x=>parts.push(x));pdf.on('error',reject);pdf.on('end',()=>resolve(Buffer.concat(parts)));
  const font=(size,bold=false)=>pdf.font(bold?'Helvetica-Bold':'Helvetica').fontSize(size);
  const text=(value,x,y,size=9,bold=false,color=ink)=>font(size,bold).fillColor(color).text(String(value),x,y,{lineBreak:false});
  const end=(value,x,y,size=9,bold=false,color=ink)=>text(value,x-font(size,bold).widthOfString(value),y,size,bold,color);
  const rule=y=>pdf.moveTo(30,y).lineTo(582,y).lineWidth(.6).strokeColor(line).stroke();
  const stamp=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'}).format(new Date(sign.executed_at??Date.now()));
  function page(label,contact=false){
   pdf.addPage();
   text('HOT TUB FACTORY OUTLET',30,contact?17:26,14,true,blue);
   end(label+'   /   INVOICE #'+id,582,contact?20:29,10,true);
   if(contact){
    text('Monroeville',30,38,8.5,true,blue);
    text('4680 Old William Penn Hwy, Suite 205',30,49,8.5);
    text('Monroeville, PA 15146',30,60,8.5);
    text('Wexford',265,38,8.5,true,blue);
    text('10269 Perry Highway',265,49,8.5);
    text('Wexford, PA 15090',265,60,8.5);
    end('412-326-0361',582,48,13,true,blue);
   }
   rule(contact?74:48);
  }
  function wrap(value,width,size,bold=false){
   const f=font(size,bold),out=[];
   for(const p of String(value||'').split(/\r\n?|\n/)){
    let current='';
    for(const word of p.match(/\S+/g)||[]){
     if(current&&f.widthOfString(current+' '+word)>width){out.push(current);current=''}
     if(f.widthOfString(word)>width){
      for(const ch of word){
       if(f.widthOfString(current+ch)>width){out.push(current);current=''}
       current+=ch;
      }
     }else current=current?current+' '+word:word;
    }
    if(current)out.push(current);
   }
   return out;
  }
  const rows=[];
  const band=label=>rows.push({label});
  const pair=(a,av,b,bv)=>rows.push({a,av:av||'—',b,bv:bv||'—'});
  const charge=(a,c,bold=false)=>rows.push({a,amount:USD(c),bold});
  band('Customer & sale');
  pair('Buyer 1',[d.customer.first_name,d.customer.last_name].filter(Boolean).join(' ')||sign.customer_name,'Buyer 1 phone',d.customer.phone);
  pair('Email',d.customer.email,'Salesperson',sign.salesperson_name);
  const buyer2=[d.customer.secondary_first_name,d.customer.secondary_last_name].filter(Boolean).join(' ');
  if(buyer2||d.customer.secondary_phone)pair('Buyer 2',buyer2,buyer2?'Buyer 2 phone':'Other phone',d.customer.secondary_phone);
  pair('Address',[d.customer.street,d.customer.city,d.customer.state,d.customer.zip].filter(Boolean).join(', '));
  pair('Store / event',d.location,'Agreement date',d.contract_date);
  band('Spa configuration');
  pair('Manufacturer',d.spa.brand,'Model',d.spa.model);
  pair('Acrylic / shell',d.spa.shell,'Cabinet',d.spa.cabinet);
  pair('Serial number',d.spa.serial||'Not yet assigned','Financing',d.finance?.bank||'None');
  if(d.spa.manufacturer_add_ons)pair('Factory add-ons',d.spa.manufacturer_add_ons);
  band('Purchase details');
  charge('Spa MSRP / list price',d.msrp);
  if(d.manual_discount??d.discount)charge('Negotiated sale discount',-(d.manual_discount??d.discount));
  if(d.promo_code){if(d.promo_discount)charge('Duck Bucks savings',-d.promo_discount);pair('Promo code',d.promo_code);}
  charge('Spa selling price',d.msrp-d.discount,true);
  if(d.items?.length)band('Accessories & options');
  for(const item of d.items||[])charge((item.quantity||1)+' × '+item.description,(item.quantity||1)*item.unit_price);
  charge('Subtotal',d.totals.subtotal);
  charge('Sales tax',d.totals.tax);
  charge('TOTAL PURCHASE PRICE',d.totals.total,true);
  if(sign.current){
   charge('Payments at signing',d.totals.paid);
   charge('Balance at signing',d.totals.balance);
   band('Account update as of '+sign.current.date+'  /  Separate from signed terms');
   charge('Current total including approved changes',sign.current.total);
   charge('Total payments received',sign.current.paid);
   charge('CURRENT BALANCE DUE',sign.current.balance,true);
   if(sign.current.overpayment)charge('Overpayment',sign.current.overpayment);
  }else{
   charge('Payments recorded',d.totals.paid);
   charge('BALANCE DUE',d.totals.balance,true);
  }
  if(d.notes){band('Sale notes');rows.push({notes:d.notes})}
  function layout(size){
   const result=[];
   for(const r of rows){
    if(r.label){result.push({band:r.label,h:size*2.15});continue}
    const cols=r.notes?[[r.notes,36,540]]:r.amount?[[r.a,36,424]]:
      [[r.av,122,r.b?183:452],...(r.b?[[r.bv,404,170]]:[])];
    const parts=cols.map(([v,x,w])=>({x,lines:wrap(v,w,size,r.bold)}));
    const n=Math.max(1,...parts.map(p=>p.lines.length));
    for(let i=0;i<n;i++)result.push({r,i,parts,h:size*(i===n-1?1.65:1.18)});
   }
   return result;
  }
  const names=[sign.customer_name,sign.salesperson_name].map(v=>wrap(v,258,8,true));
  const bottom=630-10*Math.max(...names.map(a=>a.length));
  let size=10,lines;
  for(;size>=8;size-=.25){
   lines=layout(size);
   if(lines.reduce((a,v)=>a+v.h,0)<=bottom-82||size===8)break;
  }
  page('SIGNED SALES AGREEMENT',true);
  let y=81;
  for(const l of lines){
   if(y+l.h>bottom){page('AGREEMENT CONTINUED');y=57}
   if(l.band){
    pdf.rect(30,y,552,l.h-2).fill('#e8f1f6');
    text(l.band.toUpperCase(),36,y+4,size-1,true,blue);
   }else{
    const {r,i,parts}=l;
    if(r.bold)pdf.rect(30,y,552,l.h).fill('#edf5f8');
    if(!i&&r.amount)end(r.amount,576,y+2,size,r.bold);
    if(!i&&r.av){text(r.a,36,y+3,size-1,false,muted);if(r.b)text(r.b,312,y+3,size-1,false,muted)}
    for(const p of parts)if(p.lines[i])text(p.lines[i],p.x,y+2,size,r.bold);
   }
   y+=l.h;
  }
  rule(bottom+3);
  text('ALL SALES FINAL — NO REFUNDS, RETURNS OR EXCHANGES',32,bottom+11,10,true,'#a92b30');
  end('Executed '+stamp,580,bottom+11,8,true);
  text('The attached Terms & Conditions are incorporated into this signed purchase agreement.',32,bottom+28,8);
  for(const [i,png] of [sign.customer_png,sign.salesperson_png].entries()){
   const x=31+i*280;
   text(i?'SALESPERSON SIGNATURE':'CUSTOMER SIGNATURE',x,bottom+46,8,true,muted);
   if(!i)end('Signed '+stamp.replace(/, \d+:.*$/,''),x+263,bottom+46,8,true);
   pdf.roundedRect(x,bottom+59,268,50,4).strokeColor(line).stroke();
   pdf.image(png,x+4,bottom+62,{fit:[260,44],valign:'center'});
   names[i].forEach((v,j)=>text(v,x+2,bottom+114+j*10,8,true));
  }
  // Reflow the complete signed wording. Never truncate long agreements.
  function terms(pt){
   const result=[];
   for(const p of String(sign.terms_text).split(/\r\n?|\n/).map(v=>v.trim()).filter(Boolean)){
    const bold=/^(?:[IVX]+\.\s|PURCHASE AGREEMENT TERMS)/i.test(p)&&p.length<125;
    wrap(p,550,pt,bold).forEach((v,j)=>result.push({v,bold,gap:j?0:bold?2:.25}));
   }
   return result;
  }
  let pt=10,body;
  for(;pt>=6.89;pt=Math.round((pt-.1)*10)/10){
   pt=Math.round(pt*10)/10;body=terms(pt);
   if(body.reduce((a,l)=>a+l.gap+pt*1.095,0)<=689||pt<=6.9)break;
  }
  page('TERMS & CONDITIONS');y=55;
  for(const l of body){
   if(y+l.gap+pt*1.095>745){page('TERMS CONTINUED');y=55}
   y+=l.gap;text(l.v,31,y,pt,l.bold);y+=pt*1.095;
  }
  const count=pdf.bufferedPageRange().count;
  for(let i=0;i<count;i++){
   pdf.switchToPage(i);rule(750);
   text((sign.print_copy?'PRINT COPY   /   ':'')+'INVOICE #'+id+'   /   Terms version '+sign.terms_version,30,756,7.5,false,muted);
   end('Page '+(i+1)+' of '+count,582,756,7.5,false,muted);
  }
  pdf.end();
 });
}
