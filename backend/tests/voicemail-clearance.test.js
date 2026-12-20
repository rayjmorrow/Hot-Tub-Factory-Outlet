import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';
import { schema, audience, clearanceStatus, refreshExistingClearance } from '../voicemail.js';

test('reuse written consent; refresh only expired DNC with existing authorization', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`CREATE TABLE crm_website_leads(submission_id text,phone text,deleted_at timestamp);
    CREATE TABLE crm_lead_notes(submission_id text,note_type text,body text,created_by text);
    CREATE TABLE crm_sms_messages(direction text,from_number text,body text);` + schema);
  const run = db.query.bind(db);
  const tx = (fn) => db.transaction(x => fn(x.query.bind(x)));
  await db.exec(`INSERT INTO crm_website_leads VALUES
    ('fresh','4125550101',null),('stale','+1 (412) 555-0102',null),
    ('missing','4125550103',null),('changed','4125550104',null),
    ('stopped','4125550105',null),('blocked','4125550106',null),
    ('deleted','4125550107',now()),('inbound-dnc','4125550108',null);
    INSERT INTO vm_clearance VALUES
    ('fresh','4125550101','signed-1','current report',now(),'owner'),
    ('stale','4125550102','signed-2','old report',now()-interval '31 days','owner'),
    ('changed','4125550999','signed-3','old report',now()-interval '31 days','owner'),
    ('stopped','4125550105','signed-4','old report',now()-interval '31 days','owner'),
    ('blocked','4125550106','signed-5','old report',now()-interval '31 days','owner'),
    ('deleted','4125550107','signed-6','old report',now()-interval '31 days','owner'),
    ('inbound-dnc','4125550108','signed-7','current report',now(),'owner');
    INSERT INTO crm_sms_messages VALUES('inbound','+14125550105','STOP'),('inbound','+14125550108','Do not call');
    INSERT INTO vm_block(phone,actor) VALUES('4125550106','owner');`);
  const ids = ['fresh','stale','missing','changed','stopped','blocked','deleted','inbound-dnc'];
  const audio = randomUUID();
  assert.deepEqual(await clearanceStatus(run,ids),{recorded:1,stale:1,missing:2,optedOut:3});
  assert.deepEqual([...await audience(run,ids,audio)],[['4125550101','fresh']]);
  await assert.rejects(tx(r=>refreshExistingClearance(r,ids,'', 'steve')));
  assert.deepEqual(await tx(r=>refreshExistingClearance(r,ids,'2026-12-20 DNC report','steve')),{saved:1,skipped:7});
  assert.deepEqual(await clearanceStatus(run,ids),{recorded:2,stale:0,missing:2,optedOut:3});
  assert.deepEqual([...await audience(run,ids,audio)],[['4125550101','fresh'],['4125550102','stale']]);
  assert.deepEqual(await tx(r=>refreshExistingClearance(r,ids,'2026-12-20 DNC report','steve')),{saved:0,skipped:8});
  const saved = (await run("SELECT evidence,screen,actor FROM vm_clearance WHERE lead='stale'")).rows[0];
  assert.deepEqual(saved,{evidence:'signed-2',screen:'2026-12-20 DNC report',actor:'steve'});
  assert.equal((await run('SELECT count(*)::int AS count FROM vm_clearance')).rows[0].count,7);
  assert.equal((await run("SELECT count(*)::int AS count FROM crm_lead_notes WHERE submission_id='stale'")).rows[0].count,1);
  await db.exec("INSERT INTO crm_sms_messages VALUES('inbound','+14125550102','STOP')");
  assert.deepEqual([...await audience(run,ids,audio)],[['4125550101','fresh']]);
});
