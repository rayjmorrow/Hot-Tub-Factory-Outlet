// Run with node --test tests/mms.test.js after installing @electric-sql/pglite.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import sharp from 'sharp';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createHmac } from 'node:crypto';
import router, { initMms, processMms, download } from '../mms.js';
import service, { ensure } from '../service-messaging-routes.js';
import sales, { ensureSmsTable } from '../crm-routes.js';
test('private department MMS', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const query = async (sql, args = []) => {
    try {
      const r = args.length
        ? await db.query(sql, args)
        : (await db.exec(sql)).at(-1);
      return { ...r, rowCount: r.affectedRows || r.rows.length };
    } catch (e) {
      console.error(sql, e.message);
      throw e;
    }
  };
  t.mock.method(pg.Pool.prototype, 'query', query);
  t.mock.method(pg.Pool.prototype, 'connect', async () => ({
    query,
    release() {},
  }));
  const salesNum = '+12025550111',
    opNum = '+12025550112',
    phone = '+12025550113';
  Object.assign(process.env, {
    TWILIO_ACCOUNT_SID: 'AC' + '0'.repeat(32),
    TWILIO_AUTH_TOKEN: 'mock',
    TWILIO_SALES_PHONE_NUMBER: salesNum,
    TWILIO_SERVICE_PHONE_NUMBER: opNum,
    SERVICE_JWT_SECRET: 'test',
  });
  await db.exec(`CREATE TABLE service_tenants(id bigint,slug text,active boolean);
INSERT INTO service_tenants VALUES(1,'htfo',true);
CREATE TABLE service_users(id bigint,tenant_id bigint,username text,display_name text,role text,active boolean);
INSERT INTO service_users VALUES(1,1,'mock','Mock','admin',true),(2,2,'x','x','admin',true),(3,1,'x','x','sales',true);
CREATE TABLE service_customers(id bigint primary key,phone text,tenant_id bigint,active boolean);
ALTER TABLE service_customers ADD first_name text, ADD last_name text; INSERT INTO service_customers(id,phone,tenant_id,active) VALUES(1,'2025550113',1,true),(2,'other',1,true);
CREATE TABLE service_work_orders(id bigint primary key,customer_id bigint,tenant_id bigint);
INSERT INTO service_work_orders VALUES(1,1,1),(2,2,1);
CREATE TABLE crm_website_leads(submission_id text,phone text,deleted_at timestamp,received_at timestamp,last_activity_at timestamp,pipeline_stage text,updated_at timestamp);
INSERT INTO crm_website_leads(submission_id,phone) VALUES('1','2025550113'),('2','other')`);
  await ensure();
  await ensureSmsTable();
  await initMms();
  const app = express()
    .use(express.json({ limit: '2mb' }))
    .use('/mms', router)
    .use(service)
    .use(sales);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port,
    request = global.fetch;
  const call = (path, body, sub = 1, extra = {}) =>
    request(base + path, {
      headers: {
        ...(sub
          ? { Authorization: 'Bearer ' + jwt.sign({ sub }, 'test') }
          : {}),
        'Content-Type': 'application/json',
        ...extra,
      },
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
    });
  const jpeg = await sharp({
      create: { width: 8, height: 10, channels: 3, background: 'red' },
    })
      .jpeg()
      .toBuffer(),
    pic = 'data:image/jpeg;base64,' + jpeg.toString('base64');
  let counter = 0,
    form,
    mode;
  const sid = () => 'MM' + String(++counter).padStart(32, '0');
  const mids = [1, 2, 3, 4].map((i) => 'ME' + String(i).repeat(32));
  t.mock.method(global, 'fetch', async (url, opts) => {
    if (opts.method === 'POST') {
      form = opts.body;
      return mode === 'reject'
        ? Response.json({ code: 21610 }, { status: 400 })
        : Response.json({ sid: sid(), status: 'queued' });
    }
    if (String(url).includes('Media.json'))
      return Response.json({ media_list: mids.map((sid) => ({ sid })) });
    if (String(url).includes('Messages.json'))
      return Response.json({ messages: [] });
    if (String(url).startsWith('https://api.twilio.com'))
      return Response.redirect(
        mode === 'bad'
          ? 'http://127.0.0.1/'
          : 'https://mms.twiliocdn.com/image',
      );
    assert.equal(opts.headers.Authorization, undefined);
    return new Response(mode === 'html' ? 'error' : jpeg, {
      headers: { 'content-type': mode === 'mime' ? 'image/png' : 'image/jpeg' },
    });
  });
  for (mode of ['bad', 'html', 'mime'])
    await assert.rejects(download(sid(), mids[0]));
  mode = '';
  for (const [d, num, path, sms] of [
    [
      'service',
      opNum,
      '/service-messaging/twilio/incoming',
      '/customers/1/messages',
    ],
    ['sales', salesNum, '/crm/twilio/incoming', '/crm/sms/send'],
  ]) {
    const prefix = '/mms/' + d + '/',
      p = prefix + '1';
    assert.equal((await call(p, null, 0)).status, 401);
    assert.equal((await call(p, null, 2)).status, 403);
    if (d === 'service') assert.equal((await call(p, null, 3)).status, 403);
    const body = {
      From: phone,
      To: num,
      MessageSid: sid(),
      NumMedia: '4',
      Body: '',
    };
    mids.forEach(
      (m, i) => (body['MediaUrl' + i] = 'https://api.twilio.com/' + m),
    );
    const sign = () =>
      createHmac('sha1', 'mock')
        .update(
          Object.keys(body)
            .sort()
            .reduce((a, k) => a + k + body[k], base + path),
        )
        .digest('base64');
    assert.equal((await call(path, body, 0)).status, 403);
    assert.equal(
      (await call(path, body, 0, { 'X-Twilio-Signature': sign() })).status,
      200,
    );
    if (d === 'service')
      await db.exec("DELETE FROM htfo_mms_jobs WHERE department='service'");
    await initMms();
    await processMms();
    await initMms();
    await processMms();
    const files = await (await call(p)).json();
    assert.equal(files.length, 4);
    if(d==='service'){
      const before=global.fetch.mock.callCount()
      const messages=await (await call('/customers/1/messages')).json()
      assert.equal(messages.messages.length,1)
      assert.equal(global.fetch.mock.callCount(),before)
    }
    if (d === 'sales') {
      await db.exec('UPDATE crm_sms_messages SET lead_submission_id=NULL');
      assert.equal((await (await call(p)).json()).length, 4);
      await db.exec(
        "INSERT INTO crm_website_leads(submission_id,phone) VALUES('duplicate','2025550113')",
      );
      assert.equal((await (await call(p)).json()).length, 0);
      await db.exec("UPDATE crm_sms_messages SET lead_submission_id='1'");
    }
    const file = '/' + files[0].id;
    assert.equal((await call(prefix + '2' + file)).status, 404);
    assert.deepEqual(
      Buffer.from(await (await call(p + file)).arrayBuffer()),
      jpeg,
    );
    if (d === 'service') {
      assert.equal((await call(p + file + '/order', { order: 2 })).status, 400);
      assert.equal((await call(p + file + '/order', { order: 1 })).status, 200);
    }
    assert.equal(
      (await call(p, { photos: ['data:image/jpeg;base64,AAAA'] })).status,
      400,
    );
    mode = 'reject';
    assert.equal((await call(p, { photos: [pic] })).status, 502);
    mode = '';
    for (const text of ['', 'caption']) {
      const result = await call(p, { photos: [pic, pic], body: text });
      assert.equal(result.status, 200, await result.text());
      assert.equal(form.get('From'), num);
      assert.equal(form.getAll('MediaUrl').length, 2);
      assert.equal(form.get('Body'), text || null);
      const key = new URL(form.get('MediaUrl')).pathname.replace(
        '/api/service',
        '',
      );
      const image = await call(key, null, 0);
      assert.equal(image.headers.get('content-type'), 'image/jpeg');
      await sharp(Buffer.from(await image.arrayBuffer()))
        .raw()
        .toBuffer();
      await db.exec("UPDATE htfo_mms SET expires=now()-interval '1 hour'");
      assert.equal((await call(key, null, 0)).status, 404);
    }
    await initMms();
    assert.equal((await (await call(p)).json()).length, 8);
    const plain = await call(sms, {
      body: 'SMS',
      to: phone,
      lead_submission_id: '1',
    });
    assert.equal(plain.status, 200, await plain.text());
    assert.equal(form.get('Body'), 'SMS');
    assert.equal(form.has('MediaUrl'), false);
  }
});
