import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { randomUUID } from 'node:crypto';
import {
  schema,
  fingerprint,
  enqueue, queueSelf,
  dispatch,
  poll,
  audience,
  credits,
} from '../voicemail.js';
test('mock provider, screening, batching, history and no paid replay', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(
    `CREATE TABLE crm_website_leads(submission_id text,phone text,deleted_at timestamp);
 CREATE TABLE crm_lead_notes(submission_id text,note_type text,body text,created_by text);
 CREATE TABLE crm_sms_messages(direction text,from_number text,body text);
 ` +
      schema +
      schema,
  );
  const run = db.query.bind(db),
    tx = (fn) => db.transaction((x) => fn(x.query.bind(x)));
  const audio = randomUUID(),
    ids = Array.from({ length: 254 }, (_, i) => String(i));
  const b = { id: randomUUID(), audio, ids, count: 252, price: 0.05 };
  await run("INSERT INTO vm_audio VALUES($1,'test','a','h','test')", [audio]);
  await db.exec(`INSERT INTO crm_website_leads SELECT i::text,(4125550000+i)::text,null FROM generate_series(0,253) i;
 INSERT INTO vm_clearance SELECT submission_id,phone,'signed','checked',now(),'admin' FROM crm_website_leads WHERE submission_id!='0';
 INSERT INTO crm_sms_messages VALUES('inbound','+14125550001','STOP');`);
  Object.assign(process.env, {
    RVM_MODE: 'disabled',
    SLYBROADCAST_UID: 'mock',
    SLYBROADCAST_PASSWORD: 'mock',
    TWILIO_ACCOUNT_SID: 'mock',
    TWILIO_AUTH_TOKEN: 'mock',
    TWILIO_SALES_PHONE_NUMBER: '+14125559999',
    RVM_VERIFIED_NUMBER: '4125559999',
    RVM_COMPLIANCE_APPROVED: 'true',
    RVM_CALLBACK_TESTED: 'true',
    RVM_TEST_PASSED: 'true',
    RVM_RECIPIENTS_VERIFIED: 'true',
    SLYBROADCAST_USD_PER_CREDIT: '.05',
  });
  const paid = [];
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    if (url.startsWith('https://api.twilio.com/'))
      return Response.json({
        incoming_phone_numbers: [
          {
            phone_number: '+14125559999',
            capabilities: { voice: true },
            voice_url: 'https://example.org',
          },
        ],
      });
    if (body.has('remain_message'))
      return new Response('remaining messages=500\npending messages=2');
    if (body.has('session_id'))
      return new Response(
        '99 | 4125550002 | OK | |\n99 | 4125550003 | Failure | |',
      );
    paid.push(body.get('c_phone').split(','));
    if (paid.length > 1) throw Error('timeout');
    return new Response('OK session_id=99 number of phone=250');
  });
  await assert.rejects(tx((r) => enqueue(r, b, 'sales')));
  process.env.RVM_MODE='self-test';
  process.env.RVM_TEST_NUMBERS='4125550111';
  await db.exec("CREATE TABLE service_users(id int,username text,role text,active boolean);INSERT INTO service_users VALUES(1,'steve','sales',true)");
  const self = {audio,confirmed:true,destination:'4125550111',price:0.05};
  await assert.rejects(tx(r=>enqueue(r,b,'steve')));
  await assert.rejects(tx(r=>queueSelf(r,self,'other')));
  await assert.rejects(tx(r=>queueSelf(r,{...self,destination:'4125550222'},'steve')));
  await assert.rejects(tx(r=>queueSelf(r,{...self,confirmed:false},'steve')));
  await tx(r=>queueSelf(r,self,'steve'));
  await assert.rejects(tx(r=>queueSelf(r,self,'steve')));
  await dispatch(tx);
  assert.deepEqual(paid,[['4125550111']]);
  await db.exec('DELETE FROM vm_targets; DELETE FROM vm_jobs');
  paid.length=0;
  process.env.RVM_MODE = 'test';
  process.env.RVM_TEST_NUMBERS = '4125550002';
  assert.equal((await audience(run, ids, audio)).size, 1);
  b.due = new Date(Date.now()+3600000).toISOString();
  process.env.RVM_MODE = 'production';
  assert.equal(await credits(), 498);
  b.fingerprint = fingerprint(await audience(run, ids, audio));
  assert.equal((await audience(run, ids, audio)).size, 252);
  await tx((r) => enqueue(r, b, 'sales'));
  await tx((r) => enqueue(r, b, 'sales'));
  assert.equal((await audience(run, ids, audio)).size, 0);
  await dispatch(tx);
  assert.equal(paid.length, 0);
  await db.exec('UPDATE vm_jobs SET due=now()');
  await db.exec(
    "INSERT INTO vm_block(phone,actor) VALUES('4125550253','test')",
  );
  await dispatch(tx);
  await db.exec("UPDATE vm_targets SET checked=now()-interval '2 minutes'");
  await poll(tx);
  await dispatch(tx);
  await dispatch(tx);
  assert.deepEqual(
    paid.map((x) => x.length),
    [250, 1],
  );
  assert.deepEqual(
    (
      await run(
        "SELECT status FROM vm_targets WHERE status<>'submitted' ORDER BY status",
      )
    ).rows.map((x) => x.status),
    ['delivered', 'failed', 'suppressed', 'unknown'],
  );
  assert.equal(
    (await run("SELECT FROM crm_lead_notes WHERE body LIKE 'delivered%'")).rows
      .length,
    1,
  );
});
import express from 'express';
import { router } from '../voicemail.js';
test('role checks, audio round-trip, number block, cancellation', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(
    schema +
      `CREATE TABLE crm_website_leads(submission_id text,phone text,deleted_at timestamp);
 CREATE TABLE crm_lead_notes(submission_id text,note_type text,body text,created_by text);
 CREATE TABLE crm_sms_messages(direction text,from_number text,body text);
 CREATE TABLE service_users(id int,username text,role text,active boolean);
 INSERT INTO service_users VALUES(1,'rep','sales',true),(2,'owner','owner',true),(3,'Steve','sales',true),(4,'steve2','sales',true);
 INSERT INTO crm_website_leads VALUES('a','4125550111',null),('b','4125550111',null);`,
  );
  const query = db.query.bind(db),
    tx = (fn) => db.transaction((x) => fn(x.query.bind(x)));
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(
    router(
      [
        (req, res, next) => {
          req.user = { sub: req.get('actor') };
          next();
        },
      ],
      { query, tx },
    ),
  );
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());
  const request = async (path, data, actor = 1) => {
    const r = await fetch(
      'http://127.0.0.1:' + server.address().port + '/' + path,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', actor },
        body: JSON.stringify(data),
      },
    );
    return r.json();
  };
  process.env.RVM_MODE = 'disabled';
  delete process.env.SLYBROADCAST_UID;
  assert.equal((await request('library', {})).enabled, false);
  assert.ok((await request('verify', {})).error);
  const d = Buffer.alloc(96044);
  d.write('RIFF');
  d.write('WAVEfmt ', 8);
  d.write('data', 36);
  for (const [i, x] of [
    [4, 96036],
    [16, 16],
    [20, 1],
    [22, 1],
    [24, 8000],
    [34, 16],
    [40, 96000],
  ])
    i===34 ? d.writeUInt16LE(x,i) : d.writeUInt32LE(x, i);
  const data = d.toString('base64');
  const { id: audio } = await request('save', { name: 'demo', data });
  assert.ok(audio);
  assert.equal((await request('listen', { audio })).data, data);
  const evidence = {
    lead: 'a',
    evidence: 'signed document',
    screen: 'DNC evidence',
  };
  const bulk = {...evidence, attested:true, targets:['a','b'].map(id=>({id,phone:'4125550111'}))};
  const existing = {...bulk,existingAuthorization:true,evidence:undefined};
  assert.ok((await request('bulk-clearance',{...existing,attested:false},3)).error);
  assert.ok((await request('bulk-clearance',{...existing,screen:''},3)).error);
  assert.equal((await request('bulk-clearance',existing,3)).saved,2);
  assert.ok((await request('permission',existing,3)).ok);
  const steve = await request('library', {}, 3);
  assert.equal(steve.canReview, true);
  assert.equal(steve.admin, false);
  assert.ok((await request('verify', {}, 3)).error);
  assert.ok((await request('bulk-clearance', {...bulk,canReview:true}, 4)).error);
  assert.equal((await request('bulk-clearance', {...bulk,screen:'Separate DNC report'}, 3)).saved,2);
  assert.ok((await request('permission', {...evidence,screen:'Separate DNC report'}, 3)).ok);
  await query('UPDATE service_users SET active=false WHERE id=3');
  assert.ok((await request('bulk-clearance',bulk,3)).error);
  const record = (body=bulk) => request('bulk-clearance',body,2);
  assert.ok((await request('bulk-clearance',bulk)).error);
  assert.ok((await record({...bulk,screen:''})).error);
  assert.equal((await record({...bulk,targets:[{id:'a',phone:'4125550112'}]})).saved,0);
  assert.deepEqual(await record(),{saved:2,skipped:0});
  assert.equal((await record()).saved,0);
  await query("INSERT INTO crm_sms_messages VALUES('inbound','+14125550111','STOP')");
  assert.equal((await record({...bulk,screen:'New DNC report'})).saved,0);
  await query("DELETE FROM crm_sms_messages");
  assert.ok((await request('permission', evidence)).error);
  assert.ok((await request('permission', evidence, 2)).ok);
  assert.ok((await request('permission', { ...evidence, lead: 'b' }, 2)).ok);
  await record({...existing,screen:'New clearance review'});
  assert.equal((await query("SELECT evidence FROM vm_clearance WHERE lead='a'")).rows[0].evidence, evidence.evidence);
  const b = { ids: ['a', 'b'], audio };
  const review = await request('review', b);
  assert.equal(review.count, 1);
  assert.equal(review.ready, false);
  const id = randomUUID();
  await query(
    "INSERT INTO vm_jobs VALUES($1,$2,'rep',now()+interval '1 day',0.05)",
    [id, audio],
  );
  await query(
    "INSERT INTO vm_targets(job,phone,lead) VALUES($1,'4125550111','a')",
    [id],
  );
  assert.equal((await request('cancel', { id })).cancelled, 1);
  assert.ok((await request('permission', { lead: 'b', block: true })).ok);
  assert.equal((await record({...bulk,screen:'New DNC report'})).saved,0);
  assert.equal((await request('review', b)).count, 0);
  assert.ok((await request('permission', evidence, 2)).error);
});

test('balance variants and error handling', async () => {
  const { parseBalance } = await import('../voicemail.js');
  assert.equal(parseBalance('remaining messages=1,500<br>pending messages=50').balance, 1450);
  assert.equal(parseBalance('{"remaining_messages":150,"pending_messages":0}').balance, 150);
  assert.equal(parseBalance('remaining messages=0 | pending messages=0').balance, 0);
  assert.equal(parseBalance('Invalid login').balance, undefined);
  assert.equal(parseBalance('remaining messages=10').balance, undefined);
});

test('normalize provider reports and expose only safe failure categories',async()=>{
  const {deliveryRows}=await import('../voicemail.js');
  assert.deepEqual(deliveryRows('10 | 4125550100 | OK |<br/>11 | 4125550101 | Failure | Unable to Detect VM | private<br>11 | 4125550102 | OK |', '11'),[
    {number:'4125550101',status:'failed',detail:'voicemail not detected'},
    {number:'4125550102',status:'delivered',detail:'provider reported delivery'}]);
});
