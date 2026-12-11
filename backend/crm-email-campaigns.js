import { q, transaction } from './service-db.js';
import { sendCrmEmailWithGmail } from './crm-gmail-contract-send.js';

export const normalizeEmail = value => String(value || '').trim().toLowerCase();

export function campaignMode() {
  const mode = process.env.CRM_GMAIL_BULK_MODE;
  return ['test', 'enabled'].includes(mode) ? mode : 'paused';
}

export function testAudienceAllowed(addresses) {
  const allowed = new Set(String(process.env.CRM_GMAIL_TEST_RECIPIENTS || '').split(',').map(normalizeEmail).filter(Boolean));
  return addresses.length > 0 && addresses.length <= 5 &&
    addresses.every(address => allowed.has(normalizeEmail(address)));
}

export async function enqueueEmailCampaign({ id, actor, sender, subject, messages, mode }) {
  return transaction(async query => {
    const inserted = await query(`INSERT INTO crm_email_campaigns(id,subject,created_by,provider,sending_mode)
      VALUES($1,$2,$3,'gmail',$4) ON CONFLICT(id) DO NOTHING RETURNING id`, [id, subject, actor, mode]);
    if (!inserted.rowCount) return;
    const seen = new Set();
    for (const message of messages) {
      const address = normalizeEmail(message.email);
      const valid = /^[\w.!#$%&'*+/=?^\x60{|}~-]+@[a-z\d.-]+\.[a-z\d-]+$/i.test(address);
      const skipped = !valid || seen.has(address);
      seen.add(address);
      await query(`INSERT INTO crm_email_messages
        (submission_id,to_email,subject,body,status,created_by,direction,from_email,campaign_id,skipped_at)
        VALUES($1,$2,$3,$4,$5,$6,'outbound',$7,$8,CASE WHEN $5='skipped' THEN NOW() END)`,
      [message.submission_id, address, message.subject, message.body, skipped ? 'skipped' : 'pending', actor, sender, id]);
    }
  });
}

let running = false;
export async function runEmailCampaigns() {
  const mode = campaignMode();
  if (running || mode === 'paused') return;
  running = true;
  try {
    await q(`UPDATE crm_email_messages SET status='unknown',last_event_at=NOW()
      WHERE campaign_id IS NOT NULL AND status='sending' AND last_event_at < NOW()-interval '5 minutes'`);
    for (let i = 0; i < 10 && campaignMode() === mode; i++) {
      const { rows: [message] } = await q(`WITH next_message AS (
        SELECT m.id,concat_ws(' ',l.first_name,l.last_name) AS name
        FROM crm_email_messages m JOIN crm_email_campaigns c ON c.id=m.campaign_id
        LEFT JOIN crm_website_leads l ON l.submission_id=m.submission_id
        WHERE c.provider='gmail' AND c.sending_mode=$1 AND m.status='pending'
        ORDER BY m.id LIMIT 1 FOR UPDATE OF m SKIP LOCKED
      ) UPDATE crm_email_messages m SET status='sending',last_event_at=NOW()
      FROM next_message n WHERE m.id=n.id RETURNING m.*,n.name`, [mode]);
      if (!message) break;
      await sendCampaignMessage(message, mode);
    }
  } finally {
    running = false;
  }
}

async function sendCampaignMessage(message, mode) {
  const { id, submission_id, to_email, from_email, name, subject, body } = message;
  const { rowCount: eligible } = await q(`SELECT 1 FROM crm_website_leads l
    WHERE l.submission_id=$1 AND l.deleted_at IS NULL AND lower(trim(l.email))=$2
      AND NOT EXISTS (SELECT 1 FROM crm_email_messages m WHERE lower(m.to_email)=$2
        AND (m.unsubscribed_at IS NOT NULL OR m.complained_at IS NOT NULL))
      AND NOT EXISTS (SELECT 1 FROM crm_email_events e WHERE e.email=$2
        AND e.event_type IN ('unsubscribed','complained'))`, [submission_id, to_email]);
  if (!eligible || (mode === 'test' && !testAudienceAllowed([to_email]))) {
    await q("UPDATE crm_email_messages SET status='skipped',skipped_at=NOW(),last_event_at=NOW() WHERE id=$1", [id]);
    return;
  }
  let result;
  try {
    result = await sendCrmEmailWithGmail({ from: from_email, to: to_email, recipient: name, subject, message: body });
  } catch (error) {
    const status = error.gmailOutcomeUnknown ? 'unknown' : 'failed';
    await q(`UPDATE crm_email_messages SET status=$2,last_event_at=NOW(),
      failed_at=CASE WHEN $2='failed' THEN NOW() END WHERE id=$1`, [id, status]);
    return;
  }
  await q(`UPDATE crm_email_messages SET status='accepted',accepted_at=NOW(),last_event_at=NOW(),
    provider_id=$2,gmail_thread_id=$3,gmail_message_id_header=$4 WHERE id=$1`,
  [id, result.messageId, result.threadId, result.messageIdHeader]);
  if (mode === 'enabled') {
    await q(`UPDATE crm_website_leads SET last_contacted_at=NOW(),last_activity_at=NOW(),
      pipeline_stage=CASE WHEN pipeline_stage='New Lead' THEN 'Attempted Contact' ELSE pipeline_stage END,
      updated_at=NOW() WHERE submission_id=$1`, [submission_id]);
  }
}
