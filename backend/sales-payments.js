import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { merchantRouteForDepartment } from './htfo-merchant-routes.js';
const fail = (message, publicCode = 409) => {
  throw Object.assign(Error(message), { publicCode });
};
const card = 'Card — paid externally';
const today = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const part = (type) => parts.find((item) => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
};
const money = (n) => '$' + (n / 100).toFixed(2);
const hash = (v) => createHash('sha256').update(v).digest('hex');
const cents = (n) => Math.round(Number(n) * 100);
const valid = (n) => Number.isSafeInteger(n) && n > 0 && n <= 100000000;
const manager = (u) => ['admin', 'owner', 'manager', 'service_manager'].includes(u.role);
const across = (u) => manager(u) || /^(rick|steve|ray)(@hottubfactoryoutlet\.com)?$/i.test(u.username);
const safe = (v, max = 60) => {
  if (typeof v !== 'string' || v.length > max || /[\r\n]|cvv|cvc|security code|(?:\D*\d){13}/i.test(v))
    fail('Use a short reference or note without card details.');
  return v.trim();
};
const key = (a) => (a.order_id ? 'order_id' : 'draft_id');
const id = (a) => a.order_id || a.draft_id;
const received = (e) => ['received', 'funded', 'verified'].includes(e.kind);
const outstanding = (e) => e.kind === 'unverified';
const held = (a) =>
  a.events.find((e) => outstanding(e) && !a.events.some((x) => x.kind === 'verified' && x.parent === e.id));
const invoiceText = (a) => 'HTFO invoice ' + a.number;
const receipt = (a, e) =>
  'Hot Tub Factory Outlet • Receipt #' +
  e.id +
  ' • ' +
  invoiceText(a) +
  ' • ' +
  a.name +
  ' • ' +
  e.occurred +
  ' • ' +
  e.method +
  ' ' +
  money(e.cents) +
  ' • Balance ' +
  money(e.details.remaining);
export function salesPayments({
  router,
  guard,
  wrap,
  q,
  transaction,
  storePayment,
  sms,
  email,
  opted,
  validateSalesDraft,
  paymentFingerprint,
  ensureCheckImages,
}) {
  const root = '/crm/v1/payments';
  async function account(run, scope, user, lock = false) {
    if (!/^[od][1-9]\d{0,17}$/.test(scope)) fail('Invalid sale', 400);
    const n = scope.slice(1);
    let a;
    if (scope.startsWith('o')) {
      const o = (
        await run(
          `SELECT o.*,c.first_name,c.last_name,c.phone,c.email,l.original_agreement_ref,pr.delivered,(coalesce(pr.verify_prior,false) AND NOT EXISTS(SELECT FROM sales_payment_events x WHERE x.order_id=o.id AND x.kind='received' AND x.details->>'source'='manager_attested_legacy_card_payment')) AS verify_prior,pr.financing_review,pr.original_lender
   FROM service_customer_orders o JOIN service_customers c ON c.id=o.customer_id
   LEFT JOIN service_legacy_sale_imports l ON l.order_id=o.id LEFT JOIN sales_paper_review pr ON pr.order_id=o.id
   WHERE o.id=$1 AND c.active AND c.archived_at IS NULL` + (lock ? ' FOR UPDATE OF o' : ''),
          [n],
        )
      ).rows[0];
      if (!o || o.status === 'cancelled' || (user && !across(user) && !o.original_agreement_ref))
        fail('Order unavailable', 403);
      a = {
        order_id: n,
        customer_id: o.customer_id,
        number: o.original_agreement_ref || o.order_number || n,
        department: o.sales_department,
        customer: o,
        total: cents(o.total_amount),
        paid: cents(o.amount_paid),
        version: 0,
      };
    } else {
      const d = (
        await run(
          `SELECT d.*,e.invoice_number FROM crm_sales_drafts d JOIN crm_sales_executed_contracts e ON e.draft_id=d.id WHERE d.id=$1 AND d.archived_at IS NULL` +
            (lock ? ' FOR UPDATE OF d' : ''),
          [n],
        )
      ).rows[0];
      if (!d || (user && !across(user) && String(d.owner_user_id) !== String(user.sub)))
        fail('Signed agreement unavailable', 403);
      const doc = d.document;
      a = {
        draft_id: n,
        number: d.invoice_number || n,
        department: doc.sales_department,
        customer: doc.customer,
        total: doc.totals.total,
        paid: doc.totals.paid,
        version: d.version,
        doc,
      };
    }
    a.name = [a.customer.first_name, a.customer.last_name].filter(Boolean).join(' ');
    a.balance = a.total - a.paid;
    a.events = (
      await run(
        'SELECT *,occurred::text AS day FROM sales_payment_events WHERE ' + key(a) + '=$1 ORDER BY id DESC',
        [n],
      )
    ).rows.map((e) => ({ ...e, occurred: e.day }));
    if (a.department === 'unassigned')
      a.department =
        a.events.find((e) => merchantRouteForDepartment(e.department) === 'sales')?.department ||
        'unassigned';
    a.finance = a.events.find((e) => ['approved', 'submitted', 'funded'].includes(e.kind));
    a.reserved = a.finance
      ? a.finance.kind === 'funded'
        ? 0
        : Number(a.finance.cents)
      : a.doc?.finance?.complete && a.doc?.finance?.bank
        ? Number(a.doc.totals.finance_outstanding || 0)
        : 0;
    if (a.customer.financing_review && !a.finance) a.reserved = Math.max(0, a.balance);
    a.open = (
      await run(
        'SELECT invoice FROM crm_store_payment_links WHERE ' +
          key(a) +
          "=$1 AND status='opened' ORDER BY opened_at DESC LIMIT 1",
        [n],
      )
    ).rows[0];
    return a;
  }
  async function log(run, a, actor, b) {
    const { kind, method, reference, amount, verification, settlement, details, request, parent, date } = b;
    return (
      await run(
        `INSERT INTO sales_payment_events(order_id,draft_id,customer_id,actor,occurred,department,merchant,kind,method,reference,cents,verification,settlement,details,request_id,parent)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *,occurred::text AS day`,
        [
          a.order_id,
          a.draft_id,
          a.customer_id,
          actor,
          date || today(),
          a.department,
          method === card ? 'sales' : null,
          kind,
          method,
          reference || null,
          amount,
          verification || 'pending',
          settlement || 'pending',
          JSON.stringify(details || {}),
          request || randomUUID(),
          parent,
        ],
      )
    ).rows[0];
  }
  async function post(run, a, actor, b) {
    if (b.amount > a.balance) fail('Amount exceeds balance');
    const entry = {
      date: b.date,
      method: b.method === 'Bank transfer' ? 'Other' : b.method,
      reference: b.reference || '',
      amount: b.amount,
    };
    if (b.method === card) {
      await run('SELECT pg_advisory_xact_lock(hashtext($1))', [b.reference]);
      if (
        (
          await run(
            `SELECT 1 FROM service_order_card_payments WHERE authorize_transaction_id=$1
   UNION ALL SELECT 1 FROM crm_sales_receipts WHERE payment->>'reference'=$1 AND payment->>'method'=$2 LIMIT 1`,
            [b.reference, card],
          )
        ).rowCount
      )
        fail('Transaction already recorded');
    }
    const e = await log(run, a, actor, { ...b, details: { ...b.details, remaining: a.balance - b.amount } });
    if (!received(b)) return e;
    if (a.order_id) {
      if (b.method === card)
        await run(
          'INSERT INTO service_order_card_payments(order_id,authorize_transaction_id,amount,raw_event_type) VALUES($1,$2,$3,$4)',
          [a.order_id, b.reference, b.amount / 100, 'verified_sales'],
        );
      await run(
        `UPDATE service_customer_orders SET amount_paid=amount_paid+$2,status=CASE WHEN amount_paid+$2=total_amount AND status NOT IN ('shipped','delivered') THEN 'paid' ELSE status END,updated_at=now() WHERE id=$1`,
        [a.order_id, b.amount / 100],
      );
      await run(
        `INSERT INTO service_order_change_log(customer_id,order_id,action,description,actor) VALUES($1,$2,'payment_recorded',$3,$4)`,
        [a.customer_id, a.order_id, 'Receipt #' + e.id + ' ' + money(b.amount), String(actor)],
      );
    } else {
      const payments = a.doc.payments,
        index = payments.length;
      if (
        index >= 40 ||
        payments.some((p) => p.method === entry.method && entry.reference && entry.reference === p.reference)
      )
        fail('Check payment history for duplicates or limits');
      const next = validateSalesDraft({ ...a.doc, payments: [...payments, entry] });
      if (next.totals.balance !== a.balance - b.amount) fail('Agreement totals changed');
      await run(
        'INSERT INTO crm_sales_receipts(draft_id,payment_index,request_id,posted_by,payment,totals) VALUES($1,$2,$3,$4,$5,$6)',
        [a.draft_id, index, e.request_id, actor, JSON.stringify(entry), JSON.stringify(next.totals)],
      );
      if (b.photo)
        await run(
          'INSERT INTO crm_sales_check_images(draft_id,payment_index,payment_fingerprint,content,created_by) VALUES($1,$2,$3,$4,$5)',
          [a.draft_id, index, paymentFingerprint(entry), b.photo, String(actor)],
        );
      await run(
        'UPDATE crm_sales_drafts SET document=$1,version=version+1,updated_by=$2,updated_at=now() WHERE id=$3',
        [
          JSON.stringify({ ...a.doc, payments: next.payments, totals: next.totals }),
          String(actor),
          a.draft_id,
        ],
      );
      // Keep the Operations delivery order's live balance in lockstep with the signed agreement ledger.
      const opsOrder=(await run('SELECT id,status FROM service_customer_orders WHERE external_order_id=$1 FOR UPDATE',['crm-sale-'+a.draft_id])).rows[0];
      if(opsOrder){
        const total=Number(next.totals.total||0)/100,paid=Number(next.totals.paid||0)/100;
        await run(`UPDATE service_customer_orders SET total_amount=$2,amount_paid=$3,
          status=CASE WHEN $3>=$2 AND status NOT IN ('shipped','delivered') THEN 'paid'
                      WHEN $3<$2 AND status='paid' THEN 'open' ELSE status END,
          updated_at=NOW() WHERE id=$1`,[opsOrder.id,total,paid]);
      }
    }
    await run(
      "UPDATE crm_store_payment_links SET status='replaced' WHERE " + key(a) + "=$1 AND status='pending'",
      [id(a)],
    );
    return e;
  }
  const scopeOf = (l) => (l.order_id ? 'o' + l.order_id : 'd' + l.draft_id);
  async function claim(run, l, start) {
    const a = await account(run, scopeOf(l), null, true);
    if (
      a.customer.verify_prior ||
      a.open ||
      held(a) ||
      a.version !== l.draft_version ||
      a.balance !== Number(l.balance_before) ||
      a.balance - a.reserved < l.amount ||
      (a.department !== 'unassigned' && a.department !== l.department)
    )
      fail('Balance or checkout changed. Contact HTFO.');
    if (!start) return { id: a.number, amount: money(l.amount) };
    if (
      !(
        await run(
          "UPDATE crm_store_payment_links SET status='opened',opened_at=now() WHERE invoice=$1 AND status='pending' AND expires_at>now()",
          [l.invoice],
        )
      ).rowCount
    )
      fail('Expired or already used');
    return null;
  }
  async function capture(l, v) {
    return transaction(async (run) => {
      const a = await account(run, scopeOf(l), null, true);
      const row = (
        await run('SELECT * FROM crm_store_payment_links WHERE invoice=$1 FOR UPDATE', [l.invoice])
      ).rows[0];
      if (row.transaction_id === v.transactionId) return true;
      if (
        row.status !== 'opened' ||
        !/^\d{1,20}$/.test(v.transactionId) ||
        !Number.isFinite(Date.parse(v.utc)) ||
        v.invoice !== l.invoice ||
        v.cents !== l.amount ||
        !v.paid ||
        !v.utc ||
        a.balance !== Number(l.balance_before) ||
        a.version !== l.draft_version
      )
        fail('Review gateway transaction');
      a.department = l.department;
      await post(run, a, l.actor, {
        kind: 'received',
        method: card,
        amount: v.cents,
        reference: v.transactionId,
        date: today(new Date(v.utc)),
        verification: 'verified',
        settlement: v.status || 'unknown',
        details: { invoice: l.invoice, utc: v.utc },
      });
      await run(
        "UPDATE crm_store_payment_links SET status='paid',transaction_id=$1,paid_at=now() WHERE invoice=$2",
        [v.transactionId, l.invoice],
      );
      return true;
    });
  }
  async function deliver(a, user, channel, body, parent, amount, invoice) {
    const results = [];
    for (const ch of channel === 'both' ? ['sms', 'email'] : [channel]) {
      let ok = false;
      try {
        if (ch === 'sms' && a.customer.phone && !(await opted(a.customer.phone)))
          await sms(a.customer.phone, body);
        else if (ch === 'email' && a.customer.email)
          await email(a.customer.email, invoiceText(a), body, a.customer.first_name, user);
        else throw Error();
        ok = true;
      } catch {}
      await log(q, a, user.sub, {
        kind: ok ? 'sent' : 'delivery uncertain',
        method: ch,
        amount,
        parent,
        reference: invoice,
      });
      results.push(ch + (ok ? ' sent' : ' unconfirmed'));
    }
    return results.join(' · ');
  }
  router.get(
    root + '/historical',
    ...guard,
    wrap(async (req, res) => {
      res.json(
        (
          await q(`SELECT o.id,l.original_agreement_ref AS number,l.original_signed_date AS signed,c.first_name,c.last_name,e.serial_number,CASE WHEN pr.delivered THEN 'delivered' ELSE o.status END status,o.total_amount-o.amount_paid AS balance,c.id customer_id,NULL::text AS note
   FROM service_legacy_sale_imports l JOIN service_customer_orders o ON o.id=l.order_id AND o.customer_id=l.customer_id
   JOIN service_customers c ON c.id=l.customer_id LEFT JOIN service_equipment e ON e.id=l.equipment_id AND e.customer_id=c.id
   LEFT JOIN sales_paper_review pr ON pr.order_id=o.id
   WHERE c.active AND c.archived_at IS NULL
   UNION ALL SELECT NULL,NULL,NULL,c.first_name,c.last_name,NULL,'Paper sale • order missing',NULL,c.id,
   substring(c.notes from '^Historical signed paper spa sale dated [0-9/]+')
   FROM service_customers c WHERE c.active AND c.archived_at IS NULL AND c.notes ILIKE 'Historical signed paper spa sale dated %'
    AND NOT EXISTS(SELECT FROM service_customer_orders o WHERE o.customer_id=c.id)
   ORDER BY signed DESC NULLS LAST`)
        ).rows,
      );
    }),
  );

  router.get(
    root + '/report',
    ...guard,
    wrap(async (req, res) => {
      if (!manager(req.user)) fail('Management only', 403);
      const events = (
        await q(
          `SELECT e.*,u.username,e.occurred::text AS day,EXISTS(SELECT FROM sales_payment_events b WHERE b.parent=e.id AND b.kind='bank reconciled') deposited FROM sales_payment_events e JOIN service_users u ON u.id=e.actor ORDER BY e.id DESC`,
        )
      ).rows;
      const balances = (
        await q(`SELECT 'o'||id sale,order_number invoice,round((total_amount-amount_paid)*100) due,delivery_exception_reason exception FROM service_customer_orders WHERE status<>'cancelled' AND (total_amount>amount_paid OR delivery_exception_authorized)
   UNION ALL SELECT 'd'||d.id,e.invoice_number,(d.document->'totals'->>'balance')::numeric,NULL FROM crm_sales_drafts d JOIN crm_sales_executed_contracts e ON e.draft_id=d.id WHERE d.archived_at IS NULL AND (d.document->'totals'->>'balance')::numeric>0`)
      ).rows;
      const pending = (
        await q(
          "SELECT invoice,order_id,draft_id,amount,opened_at FROM crm_store_payment_links WHERE status='opened'",
        )
      ).rows;
      let unmatched = null;
      try {
        const result = await storePayment({ op: 'unsettled' });
        if (Array.isArray(result.transactions)) {
          const known = (
            await q(
              "SELECT invoice,transaction_id,amount FROM crm_store_payment_links WHERE invoice=ANY($1::text[]) AND status='paid'",
              [result.transactions.map((t) => t.invoice)],
            )
          ).rows;
          unmatched = result.transactions.filter(
            (t) =>
              !known.some(
                (l) => l.invoice === t.invoice && l.transaction_id === t.reference && l.amount === t.cents,
              ),
          );
        }
      } catch {}
      const financingReview = (
        await q(
          `SELECT o.order_number,o.total_amount-o.amount_paid due,pr.original_lender FROM sales_paper_review pr JOIN service_customer_orders o ON o.id=pr.order_id WHERE pr.financing_review AND o.total_amount>o.amount_paid AND NOT EXISTS(SELECT FROM sales_payment_events e WHERE e.order_id=o.id AND e.kind IN ('approved','submitted','funded'))`,
        )
      ).rows;
      res.json({ events, balances, pending, unmatched, financingReview });
    }),
  );
  router.get(
    root + '/:sale',
    ...guard,
    wrap(async (req, res) => {
      const a = await transaction((run) => account(run, req.params.sale, req.user, true));
      res.json({
        name: a.name,
        number: a.number,
        department: a.department,
        total: a.total,
        paid: a.paid,
        balance: a.balance,
        version: a.version,
        reserved: a.reserved,
        reviewPrior: a.customer.verify_prior,
        financingReview: a.customer.financing_review && !a.finance,
        originalLender: a.doc?.finance?.bank || a.customer.original_lender,
        phone: a.customer.phone,
        email: a.customer.email,
        manager: manager(req.user),
        open: a.open?.invoice,
        hold: held(a)?.id,
        prior: a.doc?.payments || [],
        events: a.events.map((e) => ({ ...e, receipt: received(e) ? receipt(a, e) : null })),
      });
    }),
  );
  router.post(
    root + '/:sale',
    ...guard,
    wrap(async (req, res) => {
      const b = req.body,
        user = req.user,
        actor = user.sub,
        scope = req.params.sale;
      const { action, amount, date, channel, request } = b;
      if (action === 'record' && b.method === card && typeof b.reference !== 'string')
        fail('Transaction ID required');
      if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(request)) fail('Missing request ID');
      if (['request', 'receipt'].includes(action) && !['sms', 'email', 'both'].includes(channel))
        fail('Select delivery');
      if (
        ![
          'request',
          'receipt',
          'process',
          'record',
          'check',
          'recheck',
          'settlement',
          'refund',
          'reversal',
          'adjustment',
          'approved',
          'submitted',
          'funded',
          'bank reconciled',
          'attest',
        ].includes(action)
      )
        fail('Unknown action');
      const finance = ['approved', 'submitted', 'funded', 'bank reconciled'].includes(action);
      const correction = ['refund', 'reversal', 'adjustment'].includes(action);
      if ((finance || correction || action === 'recheck' || action === 'settlement' || action === 'attest') && !manager(user))
        fail('Management only', 403);
      if (action === 'check') {
        const a = await account(q, scope, user);
        if (!a.open) return res.json({ message: 'Refresh history to confirm the result.' });
        const invoice = a.open.invoice;
        const l = (await q('SELECT * FROM crm_store_payment_links WHERE invoice=$1', [invoice])).rows[0];
        const v = await storePayment({ op: 'verify', invoice });
        if (v.paid && l.department) {
          await capture(l, v);
          return res.json({ message: 'Successful • ' + v.transactionId });
        }
        if (v.declined && l.department) {
          await transaction(async (run) => {
            const current = await account(run, scope, user, true);
            if (current.open?.invoice !== invoice) fail('Refresh history');
            await run(
              "UPDATE crm_store_payment_links SET status='declined' WHERE invoice=$1 AND status='opened'",
              [invoice],
            );
            await log(run, current, actor, {
              kind: 'declined',
              method: card,
              reference: invoice,
              amount: l.amount,
              verification: 'declined',
            });
          });
          return res.json({ message: 'Declined. No funds posted.' });
        }
        return res.json({ message: 'Uncertain or pending. Do not retry until verified.' });
      }
      // Verify sale access before any external lookups.
      if (action === 'record' && b.method === card) await account(q, scope, user);
      let proof, photo;
      if (action === 'recheck' || action === 'settlement') {
        const a = await account(q, scope, user);
        const e = a.events.find((e) => String(e.id) === String(b.parent) && e.method === card);
        if (!e || (action === 'recheck' ? e !== held(a) : !received(e)))
          fail('Choose an eligible card entry');
        const v = await storePayment({ op: 'lookup', transactionId: e.reference });
        if (
          !v.paid ||
          v.transactionId !== e.reference ||
          v.cents !== Number(e.cents) ||
          !v.utc ||
          today(new Date(v.utc)) !== e.occurred ||
          String(v.invoice) !== String(e.details.invoice || a.number)
        )
          fail('Transaction, date, invoice or amount mismatch. Contact management.');
        await transaction(async (run) => {
          const current = await account(run, scope, user, true);
          const entry = {
            method: card,
            reference: e.reference,
            date: e.occurred,
            amount: v.cents,
            verification: 'verified',
            settlement: v.status,
            details: { utc: v.utc },
            parent: e.id,
            request,
          };
          if (action === 'settlement') await log(run, current, actor, { ...entry, kind: 'processor status' });
          else {
            if (held(current)?.id !== e.id || current.open || current.balance - current.reserved < v.cents)
              fail('Refresh and review the account');
            await post(run, current, actor, { ...entry, kind: 'verified' });
          }
        });
        return res.json({ message: 'Verified • ' + v.status });
      }
      if (action === 'record' && b.method === card && /^\d{1,12}$/.test(b.reference)) {
        try {
          proof = await storePayment({ op: 'lookup', transactionId: b.reference });
        } catch {}
      }
      if (action === 'record' && b.method === 'Check' && scope.startsWith('d')) {
        if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(b.image || '')) fail('Attach a check image');
        photo = Buffer.from(b.image.split(',')[1], 'base64');
        if (
          photo.length < 100 ||
          photo.length > 850000 ||
          photo.readUInt16BE(0) !== 65496 ||
          photo.readUInt16BE(photo.length - 2) !== 65497
        )
          fail('Invalid check image');
        await ensureCheckImages();
      }
      const result = await transaction(async (run) => {
        const a = await account(run, scope, user, true);
        if (action === 'receipt') {
          const e = a.events.find((e) => String(e.id) === String(b.parent) && received(e));
          if (!e) fail('Receipt unavailable');
          return { a, body: receipt(a, e), parent: e.id, value: e.cents };
        }
        if (a.customer.verify_prior && action !== 'attest')
          fail(
            'Read-only review. A manager must confirm an already-processed payment before the order can be edited.',
          );
        if (a.department === 'unassigned') a.department = b.department;
        if (merchantRouteForDepartment(a.department) !== 'sales') fail('Confirm the sales department');
        if (a.version !== b.version || a.balance !== b.balance) fail('Refresh balance before continuing');
        if (action === 'attest') {
          if (!manager(user) || !a.order_id || !a.customer.verify_prior || a.open || held(a) || !valid(amount) || amount !== a.balance || !safe(b.notes, 240) || !String(b.notes || '').trim() || b.confirmed !== true)
            fail('Manager confirmation must cover the full remaining legacy balance and include a note.');
          const paymentDate = date || today();
          if (!/^\d{4}-\d\d-\d\d$/.test(paymentDate) || paymentDate > today() || !Number.isFinite(Date.parse(paymentDate)) || new Date(paymentDate).toISOString().slice(0, 10) !== paymentDate)
            fail('Check the payment date.');
          const reference = safe(b.reference || '');
          const e = await log(run, a, actor, {
            kind: 'received', method: card, amount, date: paymentDate, reference, request,
            verification: 'owner_attested', settlement: 'pending processor reconciliation',
            details: { notes: safe(b.notes, 240), source: 'manager_attested_legacy_card_payment', payment_date_not_provided: !date, processor_reference_provided: Boolean(reference), authorized_by: actor, remaining: 0 },
          });
          await run(
            "UPDATE service_customer_orders SET amount_paid=amount_paid+$2,status=CASE WHEN amount_paid+$2=total_amount AND status NOT IN ('shipped','delivered') THEN 'paid' ELSE status END,updated_at=now() WHERE id=$1",
            [a.order_id, amount / 100],
          );
          await run("UPDATE crm_store_payment_links SET status='replaced' WHERE order_id=$1 AND status='pending'", [a.order_id]);
          return { message: 'Payment recorded as received • Receipt #' + e.id + '. No card charge was made.' };
        }
        if (correction) {
          const e = a.events.find((e) => String(e.id) === String(b.parent) && received(e));
          if (
            !a.order_id ||
            !e ||
            e.kind === 'funded' ||
            a.open ||
            held(a) ||
            !valid(amount) ||
            amount > a.paid ||
            !safe(b.reference) ||
            !safe(b.notes, 240) ||
            b.confirmed !== true
          )
            fail('Review refund evidence, reference and balance');
          if (
            !/^\d{4}-\d\d-\d\d$/.test(date) ||
            date > today() ||
            !Number.isFinite(Date.parse(date)) ||
            new Date(date).toISOString().slice(0, 10) !== date
          )
            fail('Actual date required');
          const reversed = a.events
            .filter((x) => x.parent === e.id && ['refund', 'reversal', 'adjustment'].includes(x.kind))
            .reduce((s, x) => s + Number(x.cents), 0);
          if (amount + reversed > Number(e.cents)) fail('Correction exceeds original receipt');
          await log(run, a, actor, {
            kind: action,
            amount,
            method: e.method,
            reference: safe(b.reference),
            date,
            request,
            parent: e.id,
            verification: 'manual',
            details: { reason: safe(b.notes, 240), authorized_by: actor, remaining: a.balance + amount },
          });
          await run(
            "UPDATE service_customer_orders SET amount_paid=amount_paid-$2,status=CASE WHEN status='paid' THEN 'open' ELSE status END,updated_at=now() WHERE id=$1",
            [a.order_id, amount / 100],
          );
          await run(
            "UPDATE crm_store_payment_links SET status='replaced' WHERE order_id=$1 AND status='pending'",
            [a.order_id],
          );
          return { message: 'External correction recorded. No processor action initiated.' };
        }
        if (action === 'bank reconciled') {
          const e = a.events.find((e) => String(e.id) === String(b.parent) && received(e));
          if (
            !e ||
            !safe(b.reference) ||
            !valid(amount) ||
            !/^\d{4}-\d\d-\d\d$/.test(date) ||
            date > today() ||
            date < e.occurred ||
            !Number.isFinite(Date.parse(date)) ||
            new Date(date).toISOString().slice(0, 10) !== date
          )
            fail('Match the bank amount and deposit reference');
          if (amount !== Number(e.details.expected ?? e.cents)) {
            await log(run, a, actor, {
              kind: 'discrepancy',
              method: e.method,
              reference: safe(b.reference),
              date,
              amount,
              parent: e.id,
              request,
              verification: 'unmatched',
              details: { expected: e.details.expected ?? Number(e.cents), actual: amount },
            });
            return { message: 'Deposit discrepancy recorded. Bank match remains open.' };
          }
          await log(run, a, actor, {
            kind: action,
            method: e.method,
            reference: safe(b.reference),
            date,
            amount,
            parent: e.id,
            request,
            verification: 'manual',
            settlement: 'bank reconciled',
            details: { actual: amount },
          });
          return { message: 'Manual bank deposit recorded' };
        }
        if (a.open) fail('Pending checkout. Verify first.');
        if (held(a)) fail('Unverified payment requires management review before further collection.');
        if (!valid(amount) || amount > a.balance || (!finance && amount > a.balance - a.reserved))
          fail('Check the balance and outstanding financing');
        if (action === 'process' || action === 'request') {
          if (a.doc?.payments?.length >= 40) fail('Receipt history limit reached. Contact management.');
          if (amount < 100 || b.confirmed !== true) fail('Confirm at least $1');
          const token = randomBytes(32).toString('hex'),
            invoice = 'SA' + randomBytes(9).toString('hex');
          await run(
            "UPDATE crm_store_payment_links SET status='replaced' WHERE " +
              key(a) +
              "=$1 AND status='pending'",
            [id(a)],
          );
          await run(
            `INSERT INTO crm_store_payment_links(invoice,draft_id,order_id,actor,token_hash,amount,draft_version,department,balance_before) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
            [invoice, a.draft_id, a.order_id, actor, hash(token), amount, a.version, a.department, a.balance],
          );
          const e = await log(run, a, actor, {
            kind: action,
            method: card,
            reference: invoice,
            amount,
            request,
          });
          const url =
            'https://htfo-service-operations.onrender.com/api/service/crm/v1/secure-payment#' + token;
          if (action === 'process')
            return { url, message: 'Pending • complete the hosted form, then verify.' };
          return {
            a,
            body:
              invoiceText(a) +
              ' • Pay ' +
              money(amount) +
              ' securely through Authorize.Net within 7 days. ' +
              url,
            parent: e.id,
            value: amount,
            invoice,
          };
        }
        if (
          !/^\d{4}-\d\d-\d\d$/.test(date) ||
          date > today() ||
          !Number.isFinite(Date.parse(date)) ||
          new Date(date).toISOString().slice(0, 10) !== date
        )
          fail('Enter the actual payment date');
        const method = finance ? 'Bank funding received' : b.method;
        if (
          ![card, 'Cash', 'Check', 'Bank transfer', 'Other', 'Bank funding received'].includes(method) ||
          (!finance && method === 'Bank funding received') ||
          (method === 'Other' && !manager(user))
        )
          fail('Payment method unavailable', 403);
        const reference = safe(b.reference || ''),
          details = { notes: safe(b.notes || '', 240) };
        if (/^\d{3,4}$/.test(details.notes) || /\b(?:cvv|csc|cid|cvc)\b/i.test(details.notes))
          fail('Do not enter a security code');
        if (!reference && method !== 'Cash') fail('Enter the payment reference');
        if (finance) {
          const provider = safe(b.provider),
            fees = b.fees;
          if (!provider || !Number.isSafeInteger(fees) || fees < 0 || fees >= amount)
            fail('Verify provider and fees');
          const prev = a.finance;
          if (
            (prev ? { approved: 'submitted', submitted: 'funded' }[prev.kind] : 'approved') !== action ||
            (prev && (Number(prev.cents) !== amount || provider !== prev.details.provider))
          )
            fail('Check financing stage, provider and gross amount');
          Object.assign(details, {
            provider,
            fees,
            paperwork: b.paperwork === true || prev?.details.paperwork === true,
            expected: amount - fees,
            original: a.doc?.finance?.bank || a.customer.original_lender || null,
          });
          if (action !== 'funded') {
            await log(run, a, actor, { kind: action, method, amount, date, reference, details, request });
            await run(
              "UPDATE crm_store_payment_links SET status='replaced' WHERE " +
                key(a) +
                "=$1 AND status='pending'",
              [id(a)],
            );
            return { message: 'Financing ' + action + ' • no funds posted' };
          }
        }
        const verified =
          method === card &&
          proof?.paid &&
          proof.transactionId === reference &&
          proof.cents === amount &&
          proof.utc &&
          today(new Date(proof.utc)) === date &&
          String(proof.invoice) === String(a.number);
        const kind = finance ? 'funded' : method === card && !verified ? 'unverified' : 'received';
        const e = await post(run, a, actor, {
          kind,
          amount,
          date,
          method,
          reference,
          details,
          request,
          photo,
          verification: verified ? 'verified' : kind === 'unverified' ? 'unverified' : 'documented',
          settlement: verified ? proof.status : 'pending',
        });
        return {
          message: received(e)
            ? 'Successful • Receipt #' + e.id
            : 'Unverified • reconciliation required. Balance unchanged.',
        };
      });
      if (result.body)
        return res.json({
          message: await deliver(
            result.a,
            user,
            channel,
            result.body,
            result.parent,
            result.value,
            result.invoice,
          ),
        });
      res.json(result);
    }),
  );
  return { claim, capture };
}