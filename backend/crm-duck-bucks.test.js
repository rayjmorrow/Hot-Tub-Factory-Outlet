import {test} from 'node:test';
import assert from 'node:assert/strict';
import {duckBucksMessage,issueDate,DUCK_BUCKS_RENDERER,voucherNumber,voucherPrintPage} from './crm-duck-bucks.js';
test('GHL renderer and all three personalization fields are exact; HTML is safely escaped',()=>{
 const m=duckBucksMessage({firstName:'Ray & Co.',lastName:'Test',source:'Swim Spa',issuedAt:'2026-12-19T12:00:00Z'});
 const url=new URL(m.imageUrl);assert.equal(url.origin+url.pathname,DUCK_BUCKS_RENDERER);
 assert.equal(url.searchParams.get('name'),'Ray & Co. Test');
 assert.equal(url.searchParams.get('issued'),'2026-12-19');
 assert.equal(url.searchParams.get('source'),'Swim Spa');
 assert.match(m.html,/Ray &amp; Co\. Test/);
 assert.match(m.html,/img alt="Personalized Duck Bucks voucher/);
 assert.equal(m.senderName,'Hot Tub Factory Outlet');
 assert.match(m.body,/expires nine calendar days after issuance/);
 assert.ok(m.body.includes(m.imageUrl));
});
test('issue date is the Pittsburgh calendar date and remains fixed',()=>{
 assert.equal(issueDate('2026-12-19T03:30:00Z'),'2026-12-18');
 assert.equal(issueDate('2026-12-19T15:00:00Z'),'2026-12-19');
 assert.equal(issueDate('2027-01-01T02:00:00Z'),'2026-12-31');
 assert.equal(issueDate('2027-03-14T05:00:00Z'),'2027-03-14');
});
test('invalid name and issue date are rejected, not rendered as bad coupons',()=>{
 assert.throws(()=>duckBucksMessage({firstName:'{{contact.name}}',issuedAt:'2026-12-19'}));
 assert.throws(()=>duckBucksMessage({firstName:'Test',issuedAt:'invalid'}));
});

test('numbered voucher links to a standalone print page retaining original artwork and fixed issue date',()=>{
 const m=duckBucksMessage({firstName:'Test',lastName:'Buyer',source:'Swim Spa',issuedAt:'2026-12-19T12:00:00Z',submissionId:'test-id'});
 assert.match(m.code,/^DB-S-[A-F0-9]{12}$/);assert.equal(m.code,voucherNumber('test-id','Swim Spa'));assert.notEqual(m.code,voucherNumber('other','Swim Spa'));
 const q=Object.fromEntries(new URL(m.printUrl).searchParams), page=voucherPrintPage(q,'a'.repeat(32));
 assert.ok(m.html.includes(m.code));assert.ok(page.includes(m.code));assert.ok(page.includes('Print voucher'));assert.ok(page.includes('issued=2026-12-19'));assert.ok(page.includes('vouchers/duck-bucks.png'));
 assert.throws(()=>voucherPrintPage({...q,code:'<script>'},'a'.repeat(32)));
});
