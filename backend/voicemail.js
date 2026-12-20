import express from 'express';
import { randomUUID, createHash } from 'node:crypto';
import { q, transaction } from './service-db.js';

const env = process.env;
export const schema = `
CREATE TABLE IF NOT EXISTS vm_audio(id uuid PRIMARY KEY,name text NOT NULL, data bytea NOT NULL, digest text NOT NULL UNIQUE, actor text NOT NULL);
CREATE TABLE IF NOT EXISTS vm_clearance(lead text,phone text, evidence text NOT NULL,screen text NOT NULL, checked timestamptz NOT NULL DEFAULT now(),actor text NOT NULL,PRIMARY KEY(lead,phone));
CREATE TABLE IF NOT EXISTS vm_block(phone text PRIMARY KEY,actor text NOT NULL,at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS vm_jobs(id uuid PRIMARY KEY,audio uuid REFERENCES vm_audio,actor text NOT NULL,due timestamptz NOT NULL,price numeric NOT NULL);
CREATE TABLE IF NOT EXISTS vm_targets(job uuid REFERENCES vm_jobs,lead text,phone text,status text DEFAULT 'queued',ticket uuid,expires timestamptz,sid text,checked timestamptz,PRIMARY KEY(job,phone));
ALTER TABLE vm_targets ADD COLUMN IF NOT EXISTS detail text;
CREATE INDEX IF NOT EXISTS vm_due ON vm_targets(status,job);
CREATE INDEX IF NOT EXISTS vm_phone ON vm_targets(phone);
CREATE INDEX IF NOT EXISTS vm_ticket ON vm_targets(ticket);`;
export const migrate = () => q(schema);
const phone = (v) =>
  String(v || '')
    .replace(/[ ().+-]/g, '')
    .replace(/^1(?=\d{10}$)/, '');
const valid = (n) => /^[2-9]\d{2}[2-9]\d{6}$/.test(n);
const caller = () => phone(env.TWILIO_SALES_PHONE_NUMBER);
const price = () => Number(env.SLYBROADCAST_USD_PER_CREDIT);
const allow = (n) =>
  !enabled() ||
  env.RVM_MODE === 'production' ||
  (env.RVM_MODE === 'test' &&
    (env.RVM_TEST_NUMBERS || '').split(',').map(phone).includes(n));
const configured = () =>
  Boolean(env.SLYBROADCAST_UID && env.SLYBROADCAST_PASSWORD);
const enabled = () =>
  configured() &&
  valid(caller()) &&
  env.RVM_VERIFIED_NUMBER === caller() &&
  env.RVM_COMPLIANCE_APPROVED === 'true' &&
  env.RVM_CALLBACK_TESTED === 'true' &&
  env.RVM_RECIPIENTS_VERIFIED === 'true' &&
  ['test', 'production'].includes(env.RVM_MODE) &&
  (env.RVM_MODE !== 'production' || env.RVM_TEST_PASSED === 'true') &&
  Number.isFinite(price()) &&
  price() > 0;
const selfNumber = () => phone(env.RVM_TEST_NUMBERS);
const selfMode = () => env.RVM_MODE === 'self-test' && configured() &&
  env.RVM_RECIPIENTS_VERIFIED === 'true' && valid(caller()) &&
  caller() === env.RVM_VERIFIED_NUMBER && valid(selfNumber()) &&
  caller() !== selfNumber() && Number.isFinite(price()) && price() > 0;

async function selfAllowed(run, actor, audio, job = null) {
  if (!selfMode()) return false;
  const id = await reviewerId(run);
  if (id == null) return false;
  const [user] = await rows(run,'SELECT username FROM service_users WHERE active AND id=$1',[id]);
  if (user?.username !== actor) return false;
  const blocked = await rows(run,`SELECT 1 WHERE
    EXISTS(SELECT FROM vm_block WHERE phone=$1) OR
    EXISTS(SELECT FROM crm_sms_messages WHERE lower(direction) LIKE 'inbound%'
      AND right(regexp_replace(from_number,'[^0-9]','','g'),10)= $1
      AND lower(trim(body)) ~ '^(stop|quit|end|cancel|unsubscribe|stopall|revoke|opt out|dnc|do not call)[.! ]*$') OR
    EXISTS(SELECT FROM vm_targets t JOIN vm_jobs j ON j.id=t.job WHERE t.phone=$1
      AND t.job IS DISTINCT FROM $3::uuid AND t.status NOT IN ('cancelled','suppressed')
      AND (j.audio=$2 OR t.status IN ('queued','sending','unknown','submitted')))`,
    [selfNumber(),audio,job]);
  return !blocked.length;
}

export async function queueSelf(run, b, actor) {
  await run('SELECT pg_advisory_xact_lock(793501)');
  requireOk(b.confirmed === true && b.destination === selfNumber() && b.price === price()
    && await selfAllowed(run,actor,b.audio), 'Test unavailable. Check the destination, opt-outs and recent campaigns.');
  requireOk(await verify() && await credits() >= 1, 'Check Twilio routing and available credits.');
  const id = randomUUID();
  await run('INSERT INTO vm_jobs VALUES($1,$2,$3,now(),$4)', [id,b.audio,actor,price()]);
  // NULL lead isolates internal tests from customer records and campaigns.
  await run('INSERT INTO vm_targets(job,lead,phone) VALUES($1,NULL,$2)', [id,selfNumber()]);
  return {id};
}

export async function verify() {
  const sid = env.TWILIO_ACCOUNT_SID,
    key = env.TWILIO_AUTH_TOKEN;
  if (!sid || !key || !valid(caller())) return false;
  const r = await fetch(
    'https://api.twilio.com/2010-04-01/Accounts/' +
      encodeURIComponent(sid) +
      '/IncomingPhoneNumbers.json?PhoneNumber=%2B1' +
      caller(),
    {
      headers: {
        Authorization:
          'Basic ' + Buffer.from(sid + ':' + key).toString('base64'),
      },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    },
  );
  return (
    r.ok &&
    (await r.json()).incoming_phone_numbers.some(
      (x) =>
        x.phone_number === '+1' + caller() &&
        x.capabilities?.voice &&
        !!(
          x.voice_application_sid ||
          x.trunk_sid ||
          /^https:\/\//.test(x.voice_url)
        ),
    )
  );
}
async function sly(fields) {
  if (!configured()) throw Error();
  const r = await fetch('https://api.slybroadcast.com/gateway/vmb.php', {
    method: 'POST',
    body: new URLSearchParams({
      ...fields,
      c_uid: env.SLYBROADCAST_UID,
      c_password: env.SLYBROADCAST_PASSWORD,
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw Error();
  return (await r.text()).trim();
}
export function parseBalance(raw) {
  const s = raw.replace(/<br\s*\/?\s*>/gi, ' ').replace(/&nbsp;/gi, ' ').trim();
  if (/invalid|unauthori|denied|incorrect|password|authentication|log[ -]?in|bad user/i.test(s))
    return { reason: 'authentication error' };
  if (/^\s*(error|fail)|blocked|disabled|not verified/i.test(s))
    return { reason: 'provider error' };
  const remaining = s.match(/\bremain(?:ing)?[ _-]*(?:messages?|credits?)["']?\s*[:=]\s*["']?([\d,]+)(?![\d.])/i);
  const pending = s.match(/\bpending[ _-]*(?:messages?|credits?)["']?\s*[:=]\s*["']?([\d,]+)(?![\d.])/i);
  const number = m => m && /^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(m[1].replace(/,$/, ''))
    ? Number(m[1].replaceAll(',', '')) : NaN;
  if (Number.isSafeInteger(number(remaining)) && Number.isSafeInteger(number(pending)))
    return { balance: Math.max(0, number(remaining) - number(pending)) };
  if (remaining) return { reason: 'pending count missing' };
  if (!s) return { reason: 'empty reply' };
  if (/remaining|pending|credits|messages/i.test(s)) return { reason: 'unexpected balance fields' };
  return { reason: s.startsWith('<') ? 'web page' : 'unexpected reply' };
}
async function lookupBalance() {
  return parseBalance(await sly({ remain_message: '1' }));
}
export async function credits() {
  return (await lookupBalance()).balance ?? null;
}
const rows = async (run, sql, args = []) => (await run(sql, args)).rows;
const requireOk = (condition, message) => {
  if (!condition) throw Object.assign(Error(), { safe: message });
};
const note = (run, id, body, actor) =>
  run(
    "INSERT INTO crm_lead_notes(submission_id,note_type,body,created_by) SELECT submission_id,'Ringless Voicemail',$2,$3 FROM crm_website_leads WHERE submission_id=$1",
    [id, body, actor],
  );
export async function audience(run, ids, audio, job = null) {
  const leads = await rows(
    run,
    `SELECT l.submission_id lead,l.phone,c.phone approved FROM crm_website_leads l
 LEFT JOIN vm_clearance c ON c.lead=l.submission_id AND c.checked>now()-interval '30 days'
 AND NOT EXISTS(SELECT FROM vm_block WHERE phone=c.phone)
 AND NOT EXISTS(SELECT FROM crm_sms_messages WHERE lower(direction) LIKE 'inbound%' AND right(regexp_replace(from_number,'[^0-9]','','g'),10)=c.phone AND lower(trim(body)) ~ '^(stop|quit|end|cancel|unsubscribe|stopall|revoke|opt out|dnc|do not call)[.! ]*$')
 AND NOT EXISTS(SELECT FROM vm_targets t JOIN vm_jobs j ON t.job=j.id WHERE t.phone=c.phone AND (t.status IN ('sending','unknown','submitted') OR (t.status='queued' AND ($3::uuid IS NULL OR t.job<>$3)) OR (j.audio=$2 AND t.status IN ('delivered','failed'))))
 WHERE l.deleted_at IS NULL AND l.submission_id=ANY($1::text[]) ORDER BY l.submission_id`,
    [ids, audio, job],
  );
  const result = new Map();
  for (const x of leads) {
    const n = phone(x.phone);
    if (
      valid(n) &&
      n !== caller() &&
      x.approved === n &&
      allow(n) &&
      !result.has(n)
    )
      result.set(n, x.lead);
  }
  return result;
}
export const fingerprint = (targets) =>
  createHash('sha256')
    .update(JSON.stringify([...targets]))
    .digest('hex');
export async function enqueue(run, b, actor) {
  await run('SELECT pg_advisory_xact_lock(793501)');
  const [prior] = await rows(run, 'SELECT id FROM vm_jobs WHERE id=$1', [b.id]);
  if (prior) return prior;
  requireOk(
    enabled() && (await verify()),
    'Sending locked or Twilio route unavailable',
  );
  const targets = await audience(run, b.ids, b.audio);
  const due = b.due ? new Date(b.due) : new Date();
  requireOk(
    targets.size &&
      targets.size === b.count &&
      b.fingerprint === fingerprint(targets) &&
      b.price === price() &&
      targets.size <= (await credits()) &&
      due.getTime() >= Date.now() - 60000,
    'Review audience, schedule and balance again',
  );
  await run('INSERT INTO vm_jobs VALUES($1,$2,$3,$4,$5)', [
    b.id,
    b.audio,
    actor,
    due,
    price(),
  ]);
  for (const [n, id] of targets) {
    await run('INSERT INTO vm_targets(job,lead,phone) VALUES($1,$2,$3)', [
      b.id,
      id,
      n,
    ]);
    await note(
      run,
      id,
      'Queued for ' + due.toISOString() + ' · ' + b.id,
      actor,
    );
  }
  return { id: b.id };
}
// Consent evidence is durable; DNC screening is time limited. Refreshing a
// screen must never manufacture new written authorization for a lead.
export async function refreshExistingClearance(run, ids, screen, actor) {
  requireOk(Array.isArray(ids) && ids.length > 0 && ids.length <= 1500,
    'Select between 1 and 1,500 leads');
  requireOk(typeof screen === 'string' && screen.trim().length >= 10 && screen.length <= 500,
    'Enter the current dated DNC clearance reference');
  const selected = [...new Set(ids.map(String))];
  const leads = await rows(run, `SELECT submission_id, phone FROM crm_website_leads
    WHERE submission_id=ANY($1::text[]) AND deleted_at IS NULL
    ORDER BY submission_id FOR UPDATE`, [selected]);
  const targets = leads.map(l => ({lead:l.submission_id, number:phone(l.phone)}))
    .filter(t => valid(t.number) && t.number !== caller());
  const result = await run(`WITH candidates AS (
    SELECT lead, number AS phone FROM jsonb_to_recordset($1::jsonb) AS t(lead text,number text)
  ), refreshed AS (
    UPDATE vm_clearance c SET screen=$2,checked=now(),actor=$3
    FROM candidates t WHERE c.lead=t.lead AND c.phone=t.phone
    AND c.checked<=now()-interval '30 days' AND c.screen<>$2
    AND NOT EXISTS(SELECT FROM vm_block WHERE phone=c.phone)
    AND NOT EXISTS(SELECT FROM crm_sms_messages WHERE lower(direction) LIKE 'inbound%'
      AND right(regexp_replace(from_number,'[^0-9]','','g'),10)=c.phone
      AND lower(trim(body)) ~ '^(stop|quit|end|cancel|unsubscribe|stopall|revoke|opt out|dnc|do not call)[.! ]*$')
    RETURNING c.lead
  ) INSERT INTO crm_lead_notes(submission_id,note_type,body,created_by)
    SELECT lead,'Ringless Voicemail','DNC clearance refreshed; existing written authorization retained',$3
    FROM refreshed RETURNING submission_id`, [JSON.stringify(targets), screen.trim(), actor]);
  return {saved:result.rows.length, skipped:selected.length-result.rows.length};
}

// Return counts only. A changed phone number must have its own authorization.
export async function clearanceStatus(run, ids) {
  const records = await rows(run, `SELECT l.phone,c.phone AS authorized,
    c.checked>now()-interval '30 days' AS current,
    (EXISTS(SELECT FROM vm_block WHERE phone=right(regexp_replace(l.phone,'[^0-9]','','g'),10))
      OR EXISTS(SELECT FROM crm_sms_messages WHERE lower(direction) LIKE 'inbound%'
        AND right(regexp_replace(from_number,'[^0-9]','','g'),10)=right(regexp_replace(l.phone,'[^0-9]','','g'),10)
        AND lower(trim(body)) ~ '^(stop|quit|end|cancel|unsubscribe|stopall|revoke|opt out|dnc|do not call)[.! ]*$')) AS blocked
    FROM crm_website_leads l LEFT JOIN vm_clearance c ON c.lead=l.submission_id
      AND c.phone=right(regexp_replace(l.phone,'[^0-9]','','g'),10)
    WHERE l.deleted_at IS NULL AND l.submission_id=ANY($1::text[])`, [ids]);
  const result = {recorded:0, stale:0, missing:0, optedOut:0};
  for (const r of records) {
    const n = phone(r.phone);
    if (!valid(n) || n===caller()) continue;
    if (r.blocked) result.optedOut++;
    else if (r.authorized !== n) result.missing++;
    else if (!r.current) result.stale++;
    else result.recorded++;
  }
  return result;
}

// Match only the dedicated CRM login, never a display name or prefix.
async function reviewerId(run) {
  const matches = await rows(run, `SELECT id FROM service_users WHERE active
    AND lower(username) IN ('steve','steve@hottubfactoryoutlet.com')
    AND role IN ('sales','manager','service_manager')`);
  return matches.length === 1 ? matches[0].id : null;
}
// A reviewer can confirm an existing authorization during DNC review.
const existingConsent = 'Reviewer confirmed existing signed HTFO prerecorded marketing call authorization';
function consentReference(b) {
  return b.existingAuthorization === true && b.attested === true
    ? existingConsent : b.evidence;
}
const storage = { query: q, tx: transaction };
export function router(guard, { query: q, tx: transaction } = storage) {
  const r = express.Router();
  r.get('/media/:ticket.wav', async (req, res) => {
    try {
      const [a] = await rows(
        q,
        `SELECT data FROM vm_audio a JOIN vm_jobs j ON j.audio=a.id JOIN vm_targets t ON t.job=j.id WHERE t.ticket=$1 AND t.expires>now() AND t.status IN ('sending','submitted','unknown') LIMIT 1`,
        [req.params.ticket],
      );
      if (a) return res.type('audio/wav').send(a.data);
    } catch {}
    res.sendStatus(404);
  });
  r.use(...guard);
  const route = (path, fn) =>
    r.post(path, async (req, res) => {
      try {
        const [u] = await rows(
          q,
          'SELECT username,role FROM service_users WHERE active AND id=$1',
          [req.user.sub],
        );
        requireOk(
          ['owner', 'admin', 'sales', 'manager', 'service_manager'].includes(
            u?.role,
          ),
          'CRM role required',
        );
        const admin = ['owner', 'admin'].includes(u.role);
        const canReview = admin || (['/library', '/permission', '/bulk-clearance', '/refresh-clearance'].includes(path)
          && String(await reviewerId(q)) === String(req.user.sub));
        res.json(await fn(req.body, u.username, admin, canReview));
      } catch (e) {
        res
          .status(400)
          .json({
            error:
              e.safe ||
              'Voicemail request unavailable. Check status before retrying.',
          });
      }
    });
  route('/library', async (b, user, admin, canReview) => ({
    canReview,
    selfTest: selfMode() && canReview && !admin ? selfNumber() : null,
    admin,
    enabled: enabled(),
    mode: enabled() ? env.RVM_MODE : 'disabled',
    caller: caller(),
    recordings: await rows(q, 'SELECT id,name FROM vm_audio ORDER BY name'),
    history: await rows(
      q,
      `SELECT j.id,j.due,a.name,t.status,t.detail,count(*) total FROM vm_jobs j JOIN vm_audio a ON j.audio=a.id JOIN vm_targets t ON t.job=j.id GROUP BY j.id,a.name,t.status,t.detail ORDER BY due DESC LIMIT 50`,
    ),
  }));
  route('/self-review', async (b,user) => {
    requireOk(await selfAllowed(q,user,b.audio), 'Check opt-outs and recent campaigns. Each recording can be tested once.');
    const balance = await credits();
    requireOk(balance >= 1, 'Insufficient or unavailable credits');
    return {balance, destination:selfNumber(), price:price()};
  });
  route('/self-send', (b,user) => transaction(run=>queueSelf(run,b,user)));
  route('/verify', async (b, user, admin) => {
    requireOk(admin, 'Administrator required');
    return { voice: await verify() };
  });
  route('/listen', async (b) => ({
    data: Buffer.from((
      await rows(q, 'SELECT data FROM vm_audio WHERE id=$1', [b.audio])
    )[0].data).toString('base64'),
  }));
  route('/save', async (b, user) => {
    const d = Buffer.from(b.data, 'base64');
    requireOk(
      b.name?.trim() &&
        b.name.length <= 80 &&
        d.length > 80044 &&
        d.length <= 1440044 &&
        d.toString('ascii', 0, 4) === 'RIFF' &&
        d.toString('ascii', 8, 16) === 'WAVEfmt ' &&
        d.readUInt32LE(16) === 16 &&
        d.readUInt16LE(20) === 1 &&
        d.readUInt16LE(22) === 1 &&
        d.readUInt32LE(24) === 8000 &&
        d.readUInt16LE(34) === 16 &&
        d.toString('ascii', 36, 40) === 'data' &&
        d.readUInt32LE(40) === d.length - 44,
      'Use a recording over 5 and up to 90 seconds',
    );
    return (
      await rows(
        q,
        'INSERT INTO vm_audio VALUES($1,$2,$3,$4,$5) ON CONFLICT(digest) DO UPDATE SET digest=excluded.digest RETURNING id',
        [
          randomUUID(),
          b.name.trim(),
          d,
          createHash('sha256').update(d).digest('hex'),
          user,
        ],
      )
    )[0];
  });
  route('/refresh-clearance', (b, user, admin, canReview) => {
    requireOk(canReview, 'Voicemail reviewer required');
    return transaction(run => refreshExistingClearance(run, b.ids, b.screen, user));
  });
  route('/bulk-clearance', (b, user, admin, canReview) => {
    requireOk(canReview, 'Voicemail reviewer required');
    requireOk(Array.isArray(b.targets) && b.targets.length > 0 && b.targets.length <= 1500,
      'Select between 1 and 1,500 leads');
    const selected = new Map(b.targets.map(t => [t.id, phone(t.phone)]));
    requireOk(b.attested === true && [consentReference(b), b.screen].every(v =>
      typeof v === 'string' && v.trim().length >= 10 && v.length <= 500),
      'Confirm qualifying call authorization and enter the dated DNC reference');
    return transaction(async run => {
      const leads = await rows(run, `SELECT submission_id, phone FROM crm_website_leads
        WHERE submission_id=ANY($1::text[]) AND deleted_at IS NULL
        ORDER BY submission_id FOR UPDATE`, [[...selected.keys()]]);
      const targets = leads.map(l => ({lead:l.submission_id, number:phone(l.phone)}))
        .filter(t => valid(t.number) && t.number !== caller() && t.number === selected.get(t.lead));
      const result = await run(`WITH candidates AS (
        SELECT lead, number AS phone FROM jsonb_to_recordset($1::jsonb) AS t(lead text,number text)
      ), saved AS (
        INSERT INTO vm_clearance(lead,phone,evidence,screen,checked,actor)
        SELECT c.lead,c.phone,$2,$3,now(),$4 FROM candidates c
        WHERE NOT EXISTS(SELECT FROM vm_block WHERE phone=c.phone)
        AND NOT EXISTS(SELECT FROM crm_sms_messages WHERE lower(direction) LIKE 'inbound%'
          AND right(regexp_replace(from_number,'[^0-9]','','g'),10)=c.phone
          AND lower(trim(body)) ~ '^(stop|quit|end|cancel|unsubscribe|stopall|revoke|opt out|dnc|do not call)[.! ]*$')
        ON CONFLICT(lead,phone) DO UPDATE SET evidence=CASE WHEN $2=$5 THEN vm_clearance.evidence ELSE $2 END,screen=$3,checked=now(),actor=$4
        WHERE ($2<>$5 AND vm_clearance.evidence<>$2) OR vm_clearance.screen<>$3
        RETURNING lead
      ) INSERT INTO crm_lead_notes(submission_id,note_type,body,created_by)
        SELECT lead,'Ringless Voicemail','Bulk review of signed prerecorded marketing consent and DNC clearance',$4
        FROM saved RETURNING submission_id`, [JSON.stringify(targets), consentReference(b).trim(), b.screen.trim(), user, existingConsent]);
      return {saved: result.rows.length, skipped: selected.size - result.rows.length};
    });
  });
  route('/permission', (b, user, admin, canReview) =>
    transaction(async (run) => {
      const [l] = await rows(
        run,
        'SELECT phone FROM crm_website_leads WHERE submission_id=$1 AND deleted_at IS NULL',
        [b.lead],
      );
      const n = phone(l?.phone);
      requireOk(valid(n), 'Valid US number required');
      if (b.block === true)
        await run(
          'INSERT INTO vm_block(phone,actor) VALUES($1,$2) ON CONFLICT DO NOTHING',
          [n, user],
        );
      else {
        requireOk(
          canReview &&
            consentReference(b)?.trim().length >= 10 &&
            b.screen?.trim().length >= 10,
          'Authorized reviewer, signed consent and DNC evidence required',
        );
        requireOk(
          !(await rows(run, 'SELECT FROM vm_block WHERE phone=$1', [n])).length,
          'Number opted out',
        );
        await run(
          'INSERT INTO vm_clearance VALUES($1,$2,$3,$4,now(),$5) ON CONFLICT(lead,phone) DO UPDATE SET evidence=CASE WHEN $3=$6 THEN vm_clearance.evidence ELSE $3 END,screen=$4,checked=now(),actor=$5',
          [b.lead, n, consentReference(b), b.screen, user, existingConsent],
        );
      }
      await note(
        run,
        b.lead,
        b.block
          ? 'Number opted out'
          : 'Written prerecorded marketing consent and DNC review recorded',
        user,
      );
      return { ok: true };
    }),
  );
  route('/cancel', (b, user, admin) =>
    transaction(async (run) => {
      await run('SELECT pg_advisory_xact_lock(793501)');
      const [job] = await rows(run, 'SELECT actor FROM vm_jobs WHERE id=$1', [
        b.id,
      ]);
      requireOk(
        job && (job.actor === user || admin),
        'Only the sender or an administrator can cancel',
      );
      const pending = await rows(
        run,
        "SELECT * FROM vm_targets WHERE job=$1 AND status='queued' FOR UPDATE",
        [b.id],
      );
      for (const t of pending) await finish(run, t, 'cancelled');
      return { cancelled: pending.length };
    }),
  );
  route('/review', async (b) => {
    const targets = await audience(q, b.ids, b.audio);
    const balance = await credits().catch(() => null);
    return {
      fingerprint: fingerprint(targets),
      count: targets.size,
      clearance: await clearanceStatus(q, b.ids),
      price: price() || null,
      balance,
      ready: enabled() && targets.size > 0 && balance >= targets.size,
    };
  });
  route('/send', (b, user) => transaction((run) => enqueue(run, b, user)));
  return r;
}

async function finish(run, t, status, sid = null) {
  await run(
    'UPDATE vm_targets SET status=$3,sid=coalesce($4,sid),checked=now() WHERE job=$1 AND phone=$2',
    [t.job, t.phone, status, sid],
  );
  await note(run, t.lead, status + ' · ' + t.job, 'Slybroadcast');
}
export async function dispatch(tx = transaction) {
  if (!enabled() && !selfMode()) return;
  const ticket = randomUUID();
  const batch = await tx(async (run) => {
    if (
      !(await rows(run, 'SELECT pg_try_advisory_xact_lock(793501) acquired'))[0]
        .acquired
    )
      return;
    if (
      (
        await rows(
          run,
          "SELECT FROM vm_targets WHERE status IN ('sending','unknown') LIMIT 1",
        )
      ).length
    )
      return;
    const [j] = await rows(
      run,
      `SELECT * FROM vm_jobs WHERE due<=now() AND EXISTS(SELECT FROM vm_targets WHERE job=id AND status='queued' AND (lead IS NULL)=$1) ORDER BY due LIMIT 1`, [selfMode()],
    );
    if (!j) return;
    if (+j.price !== price()) {
      for (const t of await rows(
        run,
        "SELECT * FROM vm_targets WHERE job=$1 AND status='queued'",
        [j.id],
      ))
        await finish(run, t, 'price changed');
      return;
    }
    if (!(await verify())) return;
    const list = await rows(
      run,
      "SELECT * FROM vm_targets WHERE job=$1 AND status='queued' ORDER BY phone LIMIT 250 FOR UPDATE",
      [j.id],
    );
    const balance = await credits();
    const targets = selfMode()
      ? (list.length === 1 && list[0].lead === null && await selfAllowed(run,j.actor,j.audio,j.id)
          ? new Map([[selfNumber(),null]]) : new Map())
      : await audience(
      run,
      list.map((t) => t.lead),
      j.audio,
      j.id,
    );
    const send = [];
    for (const t of list) {
      if (
        Date.now() - new Date(j.due).getTime() > 3600000 ||
        !targets.has(t.phone) || targets.get(t.phone) !== t.lead
      )
        await finish(run, t, 'suppressed');
      else send.push(t);
    }
    if (!send.length || balance < send.length) return;
    await run(
      "UPDATE vm_targets SET status='sending',ticket=$2,expires=now()+interval '24 hours' WHERE job=$1 AND status='queued' AND phone=ANY($3::text[])",
      [j.id, ticket, send.map((t) => t.phone)],
    );
    return send;
  });
  if (!batch) return;
  // Durable claim precedes the paid request. Never automatically replay an uncertain outcome.
  const reply = await sly({
    c_phone: batch.map((t) => t.phone).join(','),
    c_callerID: caller(),
    c_date: 'now',
    c_audio: 'wav',
    mobile_only: '1',
    c_title: ticket,
    c_url:
      'https://htfo-service-operations.onrender.com/api/service/crm/v1/voicemail/media/' +
      ticket +
      '.wav',
  }).catch(() => '');
  const m = reply.replace(/<br\s*\/?\s*>/gi,' ').trim().match(/^OK\s+session_id=(\d+)\s+number of phone=(\d+)$/i);
  const sid = m && +m[2] === batch.length ? m[1] : null;
  await tx(async (run) => {
    for (const t of batch)
      await finish(run, t, sid ? 'submitted' : 'unknown', sid);
  });
}
// Never log raw replies, session IDs, media tickets, phone numbers or credentials.
function failureCategory(reason) {
  if (/caller.?id/i.test(reason)) return 'caller ID rejected';
  if (/do not (dial|call)|opt.?out/i.test(reason)) return 'provider suppression';
  if (/full|not set.?up/i.test(reason)) return 'mailbox full or unavailable';
  if (/detect|no voice.?mail/i.test(reason)) return 'voicemail not detected';
  if (/cover|carrier|landline|wireless|mobile/i.test(reason)) return 'carrier or coverage';
  if (/audio|wav|file|url/i.test(reason)) return 'recording unavailable';
  if (/busy/i.test(reason)) return 'busy';
  return 'provider failure';
}

export function deliveryRows(report, sid) {
  const result = [];
  for (const line of report.replace(/<br\s*\/?\s*>/gi,'\n').split('\n')) {
    const [session,n,state,reason=''] = line.split('|').map(v=>v.trim());
    if (session !== sid || !/^(ok|failure)$/i.test(state) || !valid(phone(n))) continue;
    const delivered = /^ok$/i.test(state);
    result.push({number:phone(n), status:delivered?'delivered':'failed',
      detail:delivered?'provider reported delivery':failureCategory(reason)});
  }
  return result;
}

async function inspectSelfTest() {
  if (!selfMode()) return;
  const [t] = await rows(q,`SELECT t.status,t.sid,t.phone,j.due FROM vm_targets t
    JOIN vm_jobs j ON j.id=t.job WHERE t.lead IS NULL AND t.phone=$1 ORDER BY j.due DESC LIMIT 1`,[selfNumber()]);
  const report = detail => console.info('CRM self-test diagnostic',detail);
  if (!t) return report('no saved test');
  if (!['queued','sending','unknown','submitted','failed','delivered','price changed','suppressed','cancelled'].includes(t.status)) return;
  report(t.status);
  if (t.sid) {
    const raw = await sly({c_option:'campaign_result',session_id:t.sid});
    const row = deliveryRows(raw,t.sid).find(x=>x.number===t.phone);
    report(row?.detail || 'no matching provider result');
    if (row) {
      const updated = await q(`UPDATE vm_targets SET status=$3,detail=$4,checked=now()
        WHERE sid=$1 AND phone=$2 AND lead IS NULL AND status IN ('submitted',$3)
        RETURNING status`,[t.sid,t.phone,row.status,row.detail]);
      if (updated.rowCount === 1) report('saved ' + row.status);
    }
  } else if (t.status==='unknown' || t.status==='sending') {
    const date = new Date(t.due).toISOString().slice(0,10);
    const raw = await sly({c_option:'campaign_by_date',date});
    report(/\d{6,}/.test(raw)?'possible sessions on test date':/error/i.test(raw)?'session search error':'no session IDs found');
  }
}

export async function poll(tx = transaction) {
  if (!configured()) return;
  const sid = await tx(async (run) => {
    const [t] = await rows(
      run,
      "SELECT sid FROM vm_targets WHERE status='submitted' AND checked<now()-interval '1 minute' ORDER BY checked LIMIT 1 FOR UPDATE SKIP LOCKED",
    );
    if (!t) return;
    await run('UPDATE vm_targets SET checked=now() WHERE sid=$1', [t.sid]);
    return t.sid;
  });
  if (!sid) return;
  const report = await sly({ c_option: 'campaign_result', session_id: sid });
  await tx(async (run) => {
    for (const {number:n,status,detail} of deliveryRows(report,sid)) {
      const [t] = await rows(
        run,
        "SELECT * FROM vm_targets WHERE sid=$1 AND phone=$2 AND status='submitted' FOR UPDATE",
        [sid, phone(n)],
      );
      if (t) {
        await finish(run,t,status);
        await run('UPDATE vm_targets SET detail=$3 WHERE job=$1 AND phone=$2',[t.job,t.phone,detail]);
      }
    }
  });
}
export function startVoicemail() {
  reviewerId(q).then(
    id => console.info('CRM voicemail dedicated reviewer matched:', id !== null),
    () => console.warn('CRM voicemail reviewer lookup unavailable'),
  );
  // Report only fixed status labels. Never log credentials or provider responses.
  const report = (lookup) => console.info('CRM voicemail readiness', JSON.stringify({
    lookup,
    rateConfigured: Number.isFinite(price()) && price() > 0,
    sendingEnabled: enabled(),
    selfTestConfigured: selfMode(),
  }));
  if (!configured()) return report('missing credentials');
  inspectSelfTest().catch(()=>console.warn('CRM self-test diagnostic lookup unavailable'));
  lookupBalance().then(
    ({reason, balance}) => report(reason || (balance > 0 ? 'credits available' : 'zero available')),
    () => report('lookup failed'),
  );
  setInterval(() => {
    poll().catch(() => {});
    dispatch().catch(() => {});
  }, 30000).unref();
}

