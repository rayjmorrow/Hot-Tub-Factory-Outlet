import express from 'express';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { q, transaction } from './service-db.js';
const env = process.env;
const number = (d) =>
  String(
    d === 'sales'
      ? env.TWILIO_SALES_PHONE_NUMBER || env.TWILIO_PHONE_NUMBER || ''
      : env.TWILIO_SERVICE_PHONE_NUMBER || '',
  ).trim();
const account = () =>
  'https://api.twilio.com/2010-04-01/Accounts/' +
  encodeURIComponent(env.TWILIO_ACCOUNT_SID);
const auth = () => ({
  Authorization:
    'Basic ' +
    Buffer.from(env.TWILIO_ACCOUNT_SID + ':' + env.TWILIO_AUTH_TOKEN).toString(
      'base64',
    ),
});
const digest = (t) => createHash('sha256').update(t).digest('hex');
const valid = (s) => /^(SM|MM)[a-f0-9]{32}$/i.test(s);
const config = {
  service: ['service_customer_messages', 'customer_id'],
  sales: ['crm_sms_messages', 'lead_submission_id'],
};
export async function initMms() {
  await q(`CREATE TABLE IF NOT EXISTS htfo_mms(
 id uuid PRIMARY KEY, department text NOT NULL, message_sid text, media_sid text,
 data bytea NOT NULL, mime text NOT NULL, preview bytea NOT NULL, capability text UNIQUE,
 expires timestamptz, work_order bigint REFERENCES service_work_orders(id) ON DELETE SET NULL,
 UNIQUE(department,message_sid,media_sid));
 CREATE TABLE IF NOT EXISTS htfo_mms_jobs(department text,message_sid text,expected int, retry timestamptz DEFAULT now(), attempts int DEFAULT 0,PRIMARY KEY(department,message_sid));
 CREATE TABLE IF NOT EXISTS htfo_mms_cursor(id int PRIMARY KEY,path text);
 INSERT INTO htfo_mms_jobs(department,message_sid,expected)
 SELECT 'service',twilio_sid,jsonb_array_length(media) FROM service_customer_messages WHERE jsonb_array_length(media)>0 ON CONFLICT DO NOTHING`);
}
export async function queueMedia(dept, sid, count) {
  if (valid(sid) && Number(count) > 0)
    await q(
      'INSERT INTO htfo_mms_jobs(department,message_sid,expected) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
      [dept, sid, Number(count)],
    );
}
const fail = (msg, status = 400) => {
  throw Object.assign(Error(msg), { publicStatus: status });
};
export async function picture(data, upload = false) {
  const img = sharp(data, { limitInputPixels: 32000000, failOn: 'warning' });
  const meta = await img.metadata();
  if (
    !(upload ? ['jpeg'] : ['jpeg', 'png', 'gif', 'webp']).includes(meta.format)
  )
    fail('Unsupported photo format');
  const preview = await img
    .rotate()
    .resize(320, 320, { fit: 'inside', withoutEnlargement: true })
    .jpeg()
    .toBuffer();
  if (upload)
    data = await sharp(data).rotate().jpeg({ quality: 85 }).toBuffer();
  return { data, preview, mime: 'image/' + meta.format };
}
export async function download(sid, mid) {
  if (!valid(sid) || !/^ME[a-f0-9]{32}$/i.test(mid))
    throw Error('Invalid media identifier');
  let url = account() + '/Messages/' + sid + '/Media/' + mid;
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, {
      headers: i ? {} : auth(),
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      const next = new URL(r.headers.get('location'), url);
      if (
        next.protocol !== 'https:' ||
        next.username ||
        next.password ||
        next.port ||
        !/(^|\.)(twilio\.com|twiliocdn\.com|twilio\.us)$/.test(next.hostname)
      )
        throw Error('Blocked media redirect');
      url = next.href;
      continue;
    }
    if (!r.ok) throw Error('Twilio media ' + r.status);
    const chunks = [];
    let size = 0;
    for await (const chunk of r.body) {
      size += chunk.length;
      if (size > 5250000) throw Error('Oversized media');
      chunks.push(chunk);
    }
    const file = await picture(Buffer.concat(chunks));
    const type = r.headers.get('content-type')?.split(';')[0].toLowerCase();
    if (
      type &&
      type !== 'application/octet-stream' &&
      type.replace('image/jpg', 'image/jpeg') !== file.mime
    )
      throw Error('Media type mismatch');
    return file;
  }
  throw Error('Too many redirects');
}
async function list(url) {
  const r = await fetch(url, {
    headers: auth(),
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw Error('Twilio list ' + r.status);
  return r.json();
}
// Walk historical account pages once. Only queue records already present in the matching department.
async function history() {
  const cursor = (await q('SELECT path FROM htfo_mms_cursor WHERE id=1'))
    .rows[0];
  if (cursor && !cursor.path) return;
  const url = new URL(
    cursor ? cursor.path : account() + '/Messages.json?PageSize=500',
    account(),
  );
  if (url.origin !== 'https://api.twilio.com') throw Error('Invalid cursor');
  const page = await list(url);
  for (const d of Object.keys(config)) {
    const ids = page.messages
      .filter(
        (m) =>
          Number(m.num_media) > 0 &&
          number(d) &&
          [m.from, m.to].includes(number(d)) &&
          valid(m.sid),
      )
      .map((m) => m.sid);
    if (ids.length)
      await q(
        `INSERT INTO htfo_mms_jobs(department,message_sid,expected) SELECT $1,twilio_sid,1 FROM ${config[d][0]} WHERE twilio_sid=ANY($2::text[]) AND (from_number=$3 OR to_number=$3) ON CONFLICT DO NOTHING`,
        [d, ids, number(d)],
      );
  }
  await q(
    'INSERT INTO htfo_mms_cursor VALUES(1,$1) ON CONFLICT(id) DO UPDATE SET path=excluded.path',
    [page.next_page_uri || null],
  );
}
export async function recover(job) {
  const { department: d, message_sid: s } = job;
  if (!valid(s)) throw Error('Bad SID');
  const [table] = config[d];
  const row = (
    await q(
      `SELECT created_at,${d === 'service' ? 'media' : "'[]'::jsonb media"} FROM ${table} WHERE twilio_sid=$1 AND (from_number=$2 OR to_number=$2)`,
      [s, number(d)],
    )
  ).rows[0];
  if (!row) return false;
  const stored = (
    await q(
      'SELECT media_sid FROM htfo_mms WHERE department=$1 AND message_sid=$2',
      [d, s],
    )
  ).rows.map((x) => x.media_sid);
  if (stored.includes(null)) return true;
  const items = row.media.length
    ? row.media
    : (await list(account() + '/Messages/' + s + '/Media.json?PageSize=50'))
        .media_list;
  let ok = items.length >= job.expected;
  for (const { sid: mid } of items) {
    if (stored.includes(mid)) continue;
    try {
      const { data, mime, preview } = await download(s, mid);
      await q(
        'INSERT INTO htfo_mms(id,department,message_sid,media_sid,data,mime,preview) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',
        [randomUUID(), d, s, mid, data, mime, preview],
      );
      console.info('MMS archived', d, row.created_at, mime, data.length);
    } catch (e) {
      ok = false;
      console.warn(
        'MMS unavailable',
        d,
        row.created_at,
        /^(Twilio media|Blocked media|Media type|Oversized|Unsupported photo)/.test(
          e.message,
        )
          ? e.message
          : 'download or decode failed',
      );
    }
  }
  return ok;
}
let running = false;
export async function processMms() {
  if (running || !env.TWILIO_ACCOUNT_SID || !env.TWILIO_AUTH_TOKEN) return;
  running = true;
  try {
    await q(
      "DELETE FROM htfo_mms WHERE message_sid IS NULL AND expires<now()-interval '1 day'",
    );
    for (const job of (
      await q(
        'SELECT * FROM htfo_mms_jobs WHERE retry<=now() ORDER BY retry LIMIT 12',
      )
    ).rows) {
      const done = await recover(job).catch(() => false);
      await q(
        "UPDATE htfo_mms_jobs SET attempts=attempts+1,retry=CASE WHEN $3 THEN NULL ELSE now()+interval '1 minute'*power(2,least(attempts,10)) END WHERE department=$1 AND message_sid=$2",
        [job.department, job.message_sid, done],
      );
    }
    await history();
  } catch (e) {
    console.warn('MMS retry pending', e.code || e.name);
  } finally {
    running = false;
  }
}
const router = express.Router();
const wrap = (fn) => async (req, res, next) => {
  try {
    await fn(req, res, next);
  } catch (e) {
    res.status(e.publicStatus || 500).json({
      error: e.publicStatus
        ? e.message
        : 'Photo storage unavailable. Refresh before retrying.',
    });
  }
};
function serve(res, file, small = false) {
  if (!file) return res.sendStatus(404);
  res
    .set({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Type': small ? 'image/jpeg' : file.mime,
    })
    .send(Buffer.from(file.data));
}
router.get(
  '/fetch/:key',
  wrap(async (req, res) => {
    const file = (
      await q(
        'SELECT mime,data FROM htfo_mms WHERE capability=$1 AND expires>now()',
        [digest(req.params.key)],
      )
    ).rows[0];
    serve(res, file);
  }),
);
export const access = wrap(async (req, res, next) => {
  let user;
  try {
    user = jwt.verify(
      (req.headers.authorization || '').replace(/^Bearer /i, ''),
      env.SERVICE_JWT_SECRET,
    );
  } catch {
    fail('Login required', 401);
  }
  const d = req.params.dept || 'service',
    id = req.params.id;
  const staff = (
    await q(
      `SELECT u.role,t.id FROM service_users u JOIN service_tenants t ON t.slug=$2 AND t.active AND (u.tenant_id=t.id OR u.tenant_id IS NULL) WHERE u.id=$1 AND u.active`,
      [user.sub, env.SERVICE_TENANT_SLUG || 'htfo'],
    )
  ).rows[0];
  const roles = [
    'owner',
    'admin',
    'manager',
    'service_manager',
    ...(d === 'sales'
      ? ['sales']
      : ['staff', 'technician', 'dispatcher', 'service']),
  ];
  if (!staff || !roles.includes(staff.role))
    fail('Department access required', 403);
  const owner = (
    await (d === 'sales'
      ? q(
          'SELECT phone FROM crm_website_leads WHERE submission_id=$1 AND deleted_at IS NULL',
          [id],
        )
      : q(
          'SELECT phone FROM service_customers WHERE id=$1 AND active AND (tenant_id=$2 OR tenant_id IS NULL)',
          [id, staff.id],
        ))
  ).rows[0];
  if (!owner) fail('Contact unavailable', 404);
  req.contact = {
    d,
    id,
    phone: owner.phone,
    tenant: staff.id,
    name: user.name || user.username || 'Staff',
  };
  next();
});
router.use('/:dept(service|sales)/:id', access);
function scope(d) {
  const [table, col] = config[d];
  // A historical SMS may predate lead assignment. Never override an explicit
  // link or guess between multiple leads sharing the same phone number.
  const match =
    d === 'sales'
      ? `OR (m.lead_submission_id IS NULL AND $2=(
    SELECT min(l.submission_id) FROM crm_website_leads l
    WHERE l.deleted_at IS NULL AND right(regexp_replace(l.phone,'[^0-9]','','g'),10)=
    right(regexp_replace(CASE WHEN m.direction LIKE 'inbound%' THEN m.from_number ELSE m.to_number END,'[^0-9]','','g'),10)
    AND length(regexp_replace(l.phone,'[^0-9]','','g')) BETWEEN 10 AND 11
    HAVING count(*)=1))`
      : '';
  return `FROM htfo_mms a JOIN ${table} m ON m.twilio_sid=a.message_sid WHERE a.department=$1 AND (m.${col}=$2 ${match}) AND (m.from_number=$3 OR m.to_number=$3)`;
}
router.get(
  '/:dept(service|sales)/:id',
  wrap(async (req, res) => {
    const { d, id } = req.contact;
    res.json(
      (
        await q(
          `SELECT a.id,a.work_order,m.id AS message,m.status ${scope(d)} ORDER BY a.id`,
          [d, id, number(d)],
        )
      ).rows,
    );
  }),
);
router.get(
  '/:dept(service|sales)/:id/:file',
  wrap(async (req, res) => {
    const { d, id } = req.contact,
      small = req.query.thumb === '1';
    serve(
      res,
      (
        await q(
          `SELECT a.mime,a.${small ? 'preview' : 'data'} AS data ${scope(d)} AND a.id=$4`,
          [d, id, number(d), req.params.file],
        )
      ).rows[0],
      small,
    );
  }),
);
router.post(
  '/service/:id/:file/order',
  wrap(async (req, res) => {
    const { d, id, tenant } = req.contact;
    const result = await q(
      `UPDATE htfo_mms SET work_order=$5 WHERE id IN(SELECT a.id ${scope(d)} AND a.id=$4) AND EXISTS(SELECT 1 FROM service_work_orders WHERE id=$5 AND customer_id=$2 AND (tenant_id=$6 OR tenant_id IS NULL))`,
      [d, id, number(d), req.params.file, req.body.order, tenant],
    );
    if (!result.rowCount) fail('Choose a work order for this customer');
    res.json({ ok: true });
  }),
);
router.post(
  '/:dept(service|sales)/:id',
  wrap(async (req, res) => {
    const { d, id, phone, name } = req.contact,
      [table, col] = config[d],
      from = number(d);
    if (
      !from ||
      !env.TWILIO_ACCOUNT_SID ||
      !env.TWILIO_AUTH_TOKEN ||
      number('service') === number('sales')
    )
      fail('Check department texting configuration', 503);
    const digits = String(phone || '')
      .replace(/\D/g, '')
      .replace(/^1(?=\d{10}$)/, '');
    if (!/^\d{10}$/.test(digits)) fail('Check the contact phone number');
    if (
      (
        await q(
          `SELECT 1 FROM ${table} WHERE direction LIKE 'inbound%' AND right(regexp_replace(from_number,'[^0-9]','','g'),10)=$1 AND upper(trim(body)) IN ('STOP','STOPALL','CANCEL','END','QUIT','UNSUBSCRIBE','REVOKE','OPTOUT') LIMIT 1`,
          [digits],
        )
      ).rows.length
    )
      fail('This contact opted out of texting', 403);
    const { photos, body = '' } = req.body;
    if (
      typeof body !== 'string' ||
      body.length > 1600 ||
      !Array.isArray(photos) ||
      !photos.length ||
      photos.length > 4
    )
      fail('Choose 1–4 photos and up to 1600 characters');
    const files = [];
    let size = 0;
    for (const photo of photos) {
      if (
        typeof photo !== 'string' ||
        !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(photo)
      )
        fail('Upload a valid JPEG');
      let file;
      try {
        file = await picture(Buffer.from(photo.slice(23), 'base64'), true);
      } catch {
        fail('Cannot decode JPEG. Choose another photo.');
      }
      size += file.data.length;
      if (size > 900000) fail('Photos exceed 900 KB. Send fewer photos.');
      files.push({
        ...file,
        id: randomUUID(),
        key: randomBytes(32).toString('hex'),
      });
    }
    const to = '+1' + digits,
      form = new URLSearchParams({ From: from, To: to });
    if (body.trim()) form.set('Body', body.trim());
    await transaction(async (run) => {
      for (const f of files) {
        await run(
          "INSERT INTO htfo_mms(id,department,data,mime,preview,capability,expires) VALUES($1,$2,$3,$4,$5,$6,now()+interval '30 minutes')",
          [f.id, d, f.data, f.mime, f.preview, digest(f.key)],
        );
        form.append(
          'MediaUrl',
          'https://htfo-service-operations.onrender.com/api/service/mms/fetch/' +
            f.key,
        );
      }
    });
    let response, j;
    try {
      response = await fetch(account() + '/Messages.json', {
        method: 'POST',
        headers: auth(),
        body: form,
        redirect: 'error',
        signal: AbortSignal.timeout(25000),
      });
      j = await response.json();
    } catch {
      fail('Delivery unknown. Refresh the conversation before retrying.', 502);
    }
    if (!response.ok || !valid(j.sid))
      fail(
        'Twilio rejected MMS (' +
          Number(j.code || response.status) +
          '). Check opt-out, phone and photo size.',
        502,
      );
    await transaction(async (run) => {
      await run(
        `INSERT INTO ${table}(twilio_sid,${col},direction,from_number,to_number,body,status${d === 'service' ? ',sent_by' : ''}) VALUES($1,$2,'outbound',$3,$4,$5,$6${d === 'service' ? ',$7' : ''}) ON CONFLICT(twilio_sid) DO UPDATE SET ${col}=EXCLUDED.${col}`,
        [
          j.sid,
          id,
          from,
          to,
          body,
          j.status || 'queued',
          ...(d === 'service' ? [name] : []),
        ],
      );
      await run('UPDATE htfo_mms SET message_sid=$1 WHERE id=ANY($2::uuid[])', [
        j.sid,
        files.map((f) => f.id),
      ]);
    });
    res.json({ status: j.status || 'queued' });
  }),
);
export default router;
