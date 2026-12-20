import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { salesPayments } from '../sales-payments.js';
const db = new PGlite(),
  wrap =
    (db) =>
    async (sql, args = []) => {
      const r = args.length ? await db.query(sql, args) : (await db.exec(sql)).at(-1);
      return { ...r, rowCount: r.rows.length || r.affectedRows };
    };
const q = wrap(db),
  transaction = (fn) => db.transaction((tx) => fn(wrap(tx)));
mock.module('../service-db.js', { namedExports: { q, transaction } });

const routes = {},
  sent = [],
  calls = [];
let response = { paid: false };
const router = {
  get: (k, ...handlers) => (routes['GET ' + k] = handlers.at(-1)),
  post: (k, ...handlers) => (routes['POST ' + k] = handlers.at(-1)),
};
const payments = salesPayments({
  router,
  guard: [],
  wrap: (f) => f,
  q,
  transaction,
  storePayment: async (b) => {
    calls.push(b);
    return response;
  },
  sms: async (...a) => sent.push(a),
  email: async (...a) => sent.push(a),
  opted: async () => false,
  validateSalesDraft: (d) => {
    const paid = d.payments.reduce((s, p) => s + p.amount, 0);
    return { ...d, totals: { total: 10000, paid, balance: 10000 - paid } };
  },
});
const steve = { username: 'steve', sub: 1, role: 'sales' },
  rick = { username: 'rick', sub: 2, role: 'sales' },
  ray = { username: 'ray', sub: 3, role: 'owner' };
async function call(sale, b, user = steve) {
  let result;
  await routes[
    (b ? 'POST ' : 'GET ') + '/crm/v1/payments/' + (['historical', 'report'].includes(sale) ? sale : ':sale')
  ](
    {
      params: { sale },
      user,
      body: {
        version: 0,
        balance: 10000,
        date: '2025-01-01',
        request: randomUUID(),
        confirmed: true,
        action: 'record',
        method: 'Cash',
        amount: 10000,
        ...b,
      },
    },
    { json: (x) => (result = x) },
  );
  return result;
}
test('sales payments isolated SQL', async (t) => {
  t.after(() => db.close());
  await db.exec(`CREATE TABLE service_users(id bigint primary key,username text);
 INSERT INTO service_users VALUES(1,'steve'),(2,'rick'),(3,'ray');
 CREATE TABLE service_customers(id bigint primary key,first_name text,last_name text,email text,phone text,active boolean default true,archived_at timestamptz,notes text);
 INSERT INTO service_customers(id,first_name,last_name,email,phone) VALUES(1,'Test','Sample','test@example.invalid','5550100');
 CREATE TABLE service_customer_orders(id bigint primary key,customer_id bigint,order_number text,sales_department text,total_amount numeric,amount_paid numeric,status text,updated_at timestamptz,delivery_exception_reason text,delivery_exception_authorized boolean default false);
 INSERT INTO service_customer_orders SELECT i,1,'S'||i,'wexford_sales',100,0,'open' FROM generate_series(1,14)i;
 CREATE TABLE service_equipment(id bigint,customer_id bigint,serial_number text);
 CREATE TABLE service_legacy_sale_imports(order_id bigint,customer_id bigint,original_agreement_ref text,equipment_id bigint,original_signed_date date,delivery_notes text);
 INSERT INTO service_legacy_sale_imports SELECT i,1,'S'||i,i,current_date,NULL FROM generate_series(1,4)i;
 CREATE TABLE service_order_card_payments(order_id bigint,authorize_transaction_id text unique,amount numeric,raw_event_type text);
 CREATE TABLE service_order_change_log(customer_id bigint,order_id bigint,action text,description text,actor text);
 CREATE TABLE crm_sales_drafts(id bigint primary key,document jsonb,version int,archived_at timestamptz,owner_user_id bigint,updated_by text,updated_at timestamptz);
 INSERT INTO crm_sales_drafts VALUES(1,'{"customer":{"first_name":"Example"},"payments":[],"sales_department":"online_sales","totals":{"paid":0,"balance":10000,"total":10000}}',0,null,99);
 CREATE TABLE crm_sales_executed_contracts(draft_id bigint,invoice_number text);
 INSERT INTO crm_sales_executed_contracts VALUES(1,'A1');
 CREATE TABLE crm_sales_receipts(draft_id bigint,payment_index int,request_id uuid unique,posted_by bigint,payment jsonb,totals jsonb);
 CREATE TABLE crm_store_payment_links(invoice text primary key,draft_id bigint not null,actor bigint,token_hash text unique,amount integer,draft_version integer,status text default 'pending',opened_at timestamptz,expires_at timestamptz default now()+interval '7 days',transaction_id text unique,paid_at timestamptz);`);
  const { migrateSalesPayments } = await import('../sales-payments-migrate.js');
  await migrateSalesPayments(transaction);
  await migrateSalesPayments(transaction);
  assert.equal((await q('SELECT * FROM payment_backup_20261220.orders')).rowCount, 14);
  await t.test('four linked historical orders, read-only case balances', async () => {
    await db.exec(
      "UPDATE service_customer_orders SET total_amount=11499,amount_paid=5749.50 WHERE id=3;UPDATE service_customer_orders SET total_amount=12305,amount_paid=805,status='delivered' WHERE id=4",
    );
    assert.equal((await call('historical')).length, 4);
    assert.equal((await call('o3')).balance, 574950);
    assert.equal((await call('o4')).balance, 1150000);
  });
  await t.test('concurrent partial cash, duplicate, check, receipt and full balance', async () => {
    const b = { amount: 3000, request: randomUUID() };
    const result = await Promise.allSettled([call('o1', b), call('o1', b, rick)]);
    assert.equal(result.filter((x) => x.status === 'fulfilled').length, 1);
    await assert.rejects(call('o1', { ...b, balance: 7000 }));
    const a = await call('o1', null, rick);
    assert.equal(a.balance, 7000);
    assert.match(a.events[0].receipt, /30.00/);
    await call('o1', { balance: 7000, method: 'Check', reference: '123', amount: 7000 });
    assert.equal((await call('o1')).balance, 0);
    await assert.rejects(db.exec('DELETE FROM sales_payment_events'));
  });
  await t.test('shared agreement and receipt, owner boundary', async () => {
    await call('d1', {}, rick);
    assert.equal((await call('d1')).balance, 0);
    assert.equal((await q('select * from crm_sales_receipts')).rowCount, 1);
    await assert.rejects(call('d1', null, { ...steve, username: 'other' }));
  });
  await t.test('external lookup only, unverified amount held, duplicate reference', async () => {
    const b = { method: 'Card — paid externally', reference: '123456' };
    await call('o5', b);
    assert.equal((await call('o5')).balance, 10000);
    await assert.rejects(call('o6', b));
    response = {
      paid: true,
      invoice: 'S6',
      transactionId: '9123',
      utc: '2025-01-01T15:00Z',
      status: 'settledSuccessfully',
      cents: 10000,
    };
    await call('o6', { ...b, reference: '9123' });
    assert.equal((await call('o6')).balance, 0);
    assert(calls.every((b) => b.op === 'lookup'));
    await assert.rejects(call('o7', { notes: '4111 1111 1111 1111' }));
  });
  const link = async (n) =>
    (await q("select * from crm_store_payment_links where order_id=$1 and status='pending'", [n])).rows[0];
  await t.test('text and email share one link, single claim and verified completion', async () => {
    await call('o7', { action: 'request', amount: 5000, channel: 'both' });
    assert.equal(sent.length, 2);
    assert.equal(sent[0][1], sent[1][2]);
    const l = await link(7);
    await transaction((run) => payments.claim(run, l, true));
    await assert.rejects(transaction((run) => payments.claim(run, l, true)));
    await assert.rejects(call('o7', {}));
    const v = { paid: true, invoice: l.invoice, cents: 5000, transactionId: '789', utc: '2025-01-01T17:00Z' };
    await payments.capture(l, v);
    await payments.capture(l, v);
    assert.equal((await call('o7')).balance, 5000);
    await assert.rejects(transaction((run) => payments.claim(run, l, true)));
  });
  await t.test('expired, interrupted, pending and declined', async () => {
    await call('o8', { action: 'process' });
    const l = await link(8);
    await q("update crm_store_payment_links set expires_at=now()-interval '1 day' where order_id=8");
    await assert.rejects(transaction((run) => payments.claim(run, l, true)));
    await call('o9', { action: 'process' });
    const opened = await link(9);
    await transaction((run) => payments.claim(run, opened, true));
    response = { paid: false };
    assert.match((await call('o9', { action: 'check' })).message, /Uncertain/);
    await assert.rejects(call('o9', { action: 'process' }));
    response = { paid: false, declined: true };
    await call('o9', { action: 'check' });
    assert.equal((await call('o9')).balance, 10000);
    assert(!(await call('o9')).open);
  });
  await t.test('management financing and manual bank match', async () => {
    const b = { provider: 'Test Bank', reference: 'TEST', fees: 100 };
    await assert.rejects(call('o10', { ...b, action: 'approved' }));
    for (const action of ['approved', 'submitted', 'funded']) {
      await call('o10', { ...b, action }, ray);
      assert.equal((await call('o10')).balance, action === 'funded' ? 0 : 10000);
    }
    const parent = (await call('o10')).events[0].id;
    await call(
      'o10',
      { action: 'bank reconciled', amount: 9900, balance: 0, reference: 'deposit', parent },
      ray,
    );
    await assert.rejects(call('report'));
    assert((await call('report', null, ray)).events.some((e) => e.deposited));
  });
  await t.test('existing service invoice and retail tender validation', async () => {
    const { default: financial } = await import('../financial-routes.js');
    const route = financial.stack
      .find((l) => l.route?.path === '/invoices/:id/payments')
      .route.stack.at(-1).handle;
    let code;
    await route(
      { body: { payment_method: 'check', amount: 20 } },
      {
        status(n) {
          code = n;
          return this;
        },
        json() {},
      },
    );
    assert.equal(code, 400);
    const { recordRetailTender } = await import('../htfo-retail-tender.js');
    await assert.rejects(
      recordRetailTender(1, { method: 'external_card', amount_cents: 200, confirmed_received: true }, 1),
      /reference/,
    );
  });

  await t.test('recheck withheld payment, settlement and management-only correction', async () => {
    const held = (await call('o5')).hold;
    await assert.rejects(call('o5', { action: 'process' }));
    response = {
      paid: true,
      invoice: 'S5',
      transactionId: '123456',
      utc: '2025-01-01T15:00Z',
      status: 'settledSuccessfully',
      cents: 10000,
    };
    await assert.rejects(call('o5', { action: 'recheck', parent: held }));
    await call('o5', { action: 'recheck', parent: held }, ray);
    const a = await call('o5');
    assert.equal(a.balance, 0);
    assert(!a.hold);
    const parent = a.events[0].id;
    await call('o5', { action: 'settlement', parent }, ray);
    const b = {
      action: 'refund',
      parent,
      balance: 0,
      reference: 'Refund-1',
      notes: 'External refund documented',
      amount: 2000,
    };
    await assert.rejects(call('o5', b, rick));
    await call('o5', b, ray);
    assert.equal((await call('o5')).balance, 2000);
    await assert.rejects(call('o5', { ...b, balance: 2000 }, ray));
  });
  await t.test('delivery trigger blocks unpaid and allows qualifying paperwork only', async () => {
    await db.exec(
      'CREATE TABLE service_work_orders(customer_id bigint,customer_order_id bigint,job_type text,scheduled_start timestamptz); CREATE TABLE service_customer_payment_settings(customer_id bigint,payment_status text)',
    );
    const { initServicePaymentGuard } = await import('../service-payment-guard.js');
    await initServicePaymentGuard();
    const schedule = (n) => q("INSERT INTO service_work_orders VALUES(1,$1,'delivery',now())", [n]);
    await assert.rejects(schedule(11));
    await schedule(1);
    const b = { provider: 'Test Bank', reference: 'DOC11', fees: 100 };
    await call('o11', { ...b, action: 'approved' }, ray);
    await assert.rejects(schedule(11));
    await call('o11', { ...b, action: 'submitted', paperwork: true }, ray);
    await schedule(11);
    assert.equal((await call('o11')).balance, 10000);
    await q('UPDATE service_customer_orders SET delivery_exception_authorized=true WHERE id=12');
    await schedule(12);
  });
  await t.test('service check receipt and retail cash inventory post once', async () => {
    await db.exec(`CREATE TABLE service_invoices(id bigint,customer_id bigint,work_order_id bigint,total_amount numeric,amount_paid numeric,payment_method text,status text,paid_at timestamptz,updated_at timestamptz);
 INSERT INTO service_invoices VALUES(1,1,1,100,0);
 CREATE TABLE service_payments(id bigserial,invoice_id bigint,work_order_id bigint,customer_id bigint,amount numeric,payment_method text,reference_number text,collected_by_user_id bigint,collected_by_name text,collected_in_field boolean,notes text);
 CREATE TABLE htfo_pos_receipts(id bigint,department text,payment_status text,total_cents bigint);
 INSERT INTO htfo_pos_receipts VALUES(1,'wexford_sales','unpaid',2500);
 CREATE TABLE htfo_pos_part_lines(receipt_id bigint,part_id bigint,qty numeric);
 INSERT INTO htfo_pos_part_lines VALUES(1,12,1);
 CREATE TABLE service_parts(id bigint,quantity_on_hand numeric,quantity_committed numeric,updated_at timestamptz);
 INSERT INTO service_parts VALUES(12,4,0);
 CREATE TABLE htfo_inventory_part_locations(part_id bigint,location text,on_hand numeric);
 INSERT INTO htfo_inventory_part_locations VALUES(12,'Wexford',4);
 CREATE TABLE htfo_inventory_part_movements(part_id bigint,location text,delta numeric,reason text,actor_id bigint);
 CREATE TABLE htfo_pos_external_tenders(receipt_id bigint,method text,reference text,amount_cents bigint,recorded_by bigint);`);
    const { default: financial } = await import('../financial-routes.js');
    const route = financial.stack
      .find((l) => l.route?.path === '/invoices/:id/payments')
      .route.stack.at(-1).handle;
    const invoke = async () => {
      let code;
      await route(
        {
          user: steve,
          params: { id: 1 },
          body: { payment_method: 'check', reference_number: 'ABC', amount: 20 },
        },
        {
          status(n) {
            code = n;
            return this;
          },
          json() {},
        },
      );
      return code;
    };
    assert.equal(await invoke(), 201);
    assert.equal(await invoke(), 409);
    const { recordRetailTender } = await import('../htfo-retail-tender.js');
    const pay = () =>
      recordRetailTender(1, { method: 'cash', amount_cents: 2500, confirmed_received: true }, 1);
    assert.equal((await pay()).payment_status, 'paid');
    assert((await pay()).already_recorded);
    assert.equal(Number((await q('SELECT quantity_on_hand FROM service_parts')).rows[0].quantity_on_hand), 3);
  });

  await t.test(
    'paper sale without order, prior-payment review and delivered financing stay protected',
    async () => {
      await db.exec(`INSERT INTO service_customers(id,first_name,last_name,notes) VALUES(2,'Sample','Unlinked','Historical signed paper spa sale dated 09/03/2026; test');
 UPDATE service_legacy_sale_imports SET delivery_notes='verify any later payments before scheduling' WHERE order_id=3;
 UPDATE service_legacy_sale_imports SET delivery_notes='GreenSky financing initially outstanding; funding not independently verified; do not dispatch another delivery' WHERE order_id=4`);
      const rows = await call('historical');
      assert.equal(rows.length, 5);
      assert.equal(rows.find((x) => x.customer_id == 2).id, null);
      assert((await call('o3')).reviewPrior);
      await assert.rejects(call('o3', { action: 'process', balance: 574950 }));
      assert.equal((await call('o4')).reserved, 1150000);
      await assert.rejects(call('o4', { action: 'request', channel: 'sms', balance: 1150000 }));
      await assert.rejects(q("INSERT INTO service_work_orders VALUES(1,4,'delivery',now())"));
      assert.equal((await call('report', null, ray)).financingReview.length, 1);
      assert.equal((await q('select * from sales_payment_events where order_id in (3,4)')).rowCount, 0);
    },
  );
});
