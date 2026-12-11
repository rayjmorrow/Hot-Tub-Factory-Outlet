import { randomBytes } from 'node:crypto';
import express from 'express';
import { q, transaction } from './service-db.js';

export function engagementMode() {
  const mode = process.env.CRM_GMAIL_ENGAGEMENT_MODE;
  return ['test', 'enabled'].includes(mode) ? mode : 'paused';
}

export function engagementTestAudienceAllowed(addresses) {
  const allowlist = new Set(String(process.env.CRM_GMAIL_ENGAGEMENT_TEST_RECIPIENTS || '')
    .split(',').map(value => value.trim().toLowerCase()).filter(Boolean));
  return addresses.length > 0 && addresses.length <= 5 &&
    addresses.every(address => allowlist.has(String(address || '').trim().toLowerCase()));
}

const pixel = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const token = () => randomBytes(24).toString('base64url');
const validToken = /^[A-Za-z0-9_-]{32}$/;
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[char]);

export async function prepareTrackedCampaignMessage(message) {
  const { id, body, engagement_mode: mode, to_email: address } = message;
  if (!mode || mode !== engagementMode() ||
      (mode === 'test' && !engagementTestAudienceAllowed([address]))) return { text: body };
  const origin = new URL(process.env.CRM_GMAIL_TRACKING_ORIGIN || 'https://htfo-service-operations.onrender.com');
  if (origin.protocol !== 'https:' || origin.username || origin.password) throw Error('Invalid email tracking origin');
  const base = origin.origin + '/email-engagement/';
  const open = token();
  const links = [];
  const segments = body.split(/(https?:\/\/[^\s<>"']+)/gi).map((segment, index) => {
    if (index % 2 === 0 || links.length >= 100) return { text: segment, html: escapeHtml(segment) };
    const url = segment.replace(/[.,;!?)\]]+$/, '');
    const suffix = segment.slice(url.length);
    let destination;
    try { destination = new URL(url); } catch { return { text: segment, html: escapeHtml(segment) }; }
    if (destination.username || destination.password) return { text: segment, html: escapeHtml(segment) };
    const key = token();
    links.push({ key, destination: destination.href });
    const track = base + 'link/' + key;
    return {
      text: track + suffix,
      html: '<a href="' + track + '">' + escapeHtml(url) + '</a>' + escapeHtml(suffix)
    };
  });
  await transaction(async query => {
    await query('UPDATE crm_email_messages SET open_token=$2 WHERE id=$1', [id, open]);
    for (const link of links) {
      await query('INSERT INTO crm_email_links(token,message_id,destination) VALUES($1,$2,$3)',
        [link.key, id, link.destination]);
    }
  });
  return {
    text: segments.map(segment => segment.text).join(''),
    html: '<div>' + segments.map(segment => segment.html).join('').replace(/\r?\n/g, '<br>') +
      '</div><img src="' + base + 'open/' + open + '.gif" width="1" height="1" alt="">'
  };
}

export const engagementRouter = express.Router();

engagementRouter.head('/open/:token.gif', (_req, res) => res.type('gif').end());
engagementRouter.get('/open/:token.gif', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    if (validToken.test(req.params.token) && engagementMode() !== 'paused') {
      await q(`UPDATE crm_email_messages SET opened_at=NOW()
        WHERE open_token=$1 AND opened_at IS NULL AND status IN ('sending','accepted','unknown')`, [req.params.token]);
    }
  } catch (error) {
    console.error('CRM email open reporting error:', error.code || error.name);
  }
  res.type('gif').send(pixel);
});

async function followLink(req, res) {
  res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
  const key = req.params.token;
  if (!validToken.test(key)) return res.sendStatus(404);
  let link;
  try {
    link = (await q('SELECT message_id,destination FROM crm_email_links WHERE token=$1', [key])).rows[0];
  } catch (error) {
    console.error('CRM email link lookup error:', error.code || error.name);
    return res.sendStatus(503);
  }
  if (!link) return res.sendStatus(404);
  const prefetch = /prefetch|preview/.test([req.get('Purpose'), req.get('Sec-Purpose')].join(' ').toLowerCase());
  if (req.method === 'GET' && !prefetch && engagementMode() !== 'paused') {
    try {
      await q(`UPDATE crm_email_messages SET clicked_at=NOW(),click_url=$2
        WHERE id=$1 AND clicked_at IS NULL AND status IN ('sending','accepted','unknown')`,
      [link.message_id, link.destination]);
    } catch (error) {
      console.error('CRM email click reporting error:', error.code || error.name);
    }
  }
  res.redirect(302, link.destination);
}

engagementRouter.head('/link/:token', followLink);
engagementRouter.get('/link/:token', followLink);
