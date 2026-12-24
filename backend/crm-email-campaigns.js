import { q, transaction } from './service-db.js';
import { engagementMode, engagementTestAudienceAllowed, prepareTrackedCampaignMessage } from './crm-gmail-engagement.js';
import { gmailCanonicalMessageId } from './crm-gmail-sync.js';
import { sendCrmEmailWithGmail } from './crm-gmail-contract-send.js';

export const normalizeEmail = value => String(value || '').trim().toLowerCase();

function parseCampaignImage(value){const m=String(value||'').match(/^data:(image\/(?:png|jpeg|gif));base64,([A-Za-z0-9+/]+={0,2})$/);if(!m)throw Error('Campaign image is invalid');return{mimeType:m[1],dataBase64:m[2],contentId:'htfo-campaign-image'};}
function escapeHtml(value){return String(value||'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));}

export function campaignMode() {
  const mode = process.env.CRM_GMAIL_BULK_MODE;
  return ['test', 'enabled'].includes(mode) ? mode : 'paused';
}

export function testAudienceAllowed(addresses) {
  const allowed = new Set(String(process.env.CRM_GMAIL_TEST_RECIPIENTS || '').split(',').map(normalizeEmail).filter(Boolean));
  return addresses.length > 0 && addresses.length <= 5 &&
    addresses.every(address => allowed.has(normalizeEmail(address)));
}

export async function enqueueEmailCampaign({ id, actor, sender, subject, messages, mode, engagement, imageDataUrl }) {
  return transaction(async query => {
    const inserted = await query(`INSERT INTO crm_email_campaigns(id,subject,created_by,provider,sending_mode,engagement_mode,image_data_url)
      VALUES($1,$2,$3,'gmail',$4,$5,$6) ON CONFLICT(id) DO NOTHING RETURNING id`, [id, subject, actor, engagement?mode+'-tracked':mode, engagement||null, imageDataUrl||null]);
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
        SELECT m.id,c.engagement_mode,c.image_data_url AS campaign_image_data_url,concat_ws(' ',l.first_name,l.last_name) AS name
        FROM crm_email_messages m JOIN crm_email_campaigns c ON c.id=m.campaign_id
        LEFT JOIN crm_website_leads l ON l.submission_id=m.submission_id
        WHERE c.provider='gmail' AND c.sending_mode IN ($1,$1||'-tracked') AND m.status='pending'
        ORDER BY m.id LIMIT 1 FOR UPDATE OF m SKIP LOCKED
      ) UPDATE crm_email_messages m SET status='sending',last_event_at=NOW()
      FROM next_message n WHERE m.id=n.id RETURNING m.*,n.name,n.engagement_mode`, [mode]);
      if (!message) break;
      await sendCampaignMessage(message, mode);
    }
  } finally {
    running = false;
  }
}

async function sendCampaignMessage(message, mode) {
  const { id, submission_id, to_email, from_email, name, subject } = message;
  const { rowCount: eligible } = await q(`SELECT 1 FROM crm_website_leads l
    WHERE l.submission_id=$1 AND l.deleted_at IS NULL AND lower(trim(l.email))=$2
      AND NOT EXISTS (SELECT 1 FROM crm_email_messages m WHERE lower(m.to_email)=$2
        AND (m.unsubscribed_at IS NOT NULL OR m.complained_at IS NOT NULL))
      AND NOT EXISTS (SELECT 1 FROM crm_email_events e WHERE e.email=$2
        AND e.event_type IN ('unsubscribed','complained'))`, [submission_id, to_email]);
  const engagement = message.engagement_mode;
  const trackingUnavailable = engagement && (engagement !== engagementMode() ||
    (engagement === 'test' && !engagementTestAudienceAllowed([to_email])));
  if (!eligible || trackingUnavailable || (mode === 'test' && !testAudienceAllowed([to_email]))) {
    await q("UPDATE crm_email_messages SET status='skipped',skipped_at=NOW(),last_event_at=NOW() WHERE id=$1", [id]);
    return;
  }
  let result;
  try {
    const { text, html } = await prepareTrackedCampaignMessage(message);
    if (engagement && !html) throw Error('Tracked campaign message could not be prepared');
    let emailHtml=html;
    const inlineImage=message.campaign_image_data_url?parseCampaignImage(message.campaign_image_data_url):null;
    if(inlineImage){const imageTag='<div style="margin:18px 0"><img src="cid:htfo-campaign-image" alt="HTFO email image" style="display:block;max-width:100%;height:auto"></div>';emailHtml=emailHtml?emailHtml.replace('</body>',imageTag+'</body>')+(!emailHtml.includes('</body>')?imageTag:''):'<html><body style="font-family:Arial,sans-serif;white-space:pre-wrap">'+escapeHtml(text)+imageTag+'</body></html>';}
    result = await sendCrmEmailWithGmail({ from: from_email, to: to_email, recipient: name, subject, message: text, html:emailHtml, inlineImage });
  } catch (error) {
    const status = error.gmailOutcomeUnknown ? 'unknown' : 'failed';
    await q(`UPDATE crm_email_messages SET status=$2,last_event_at=NOW(),
      failed_at=CASE WHEN $2='failed' THEN NOW() END WHERE id=$1`, [id, status]);
    return;
  }
  await q(`UPDATE crm_email_messages SET status='accepted',accepted_at=NOW(),last_event_at=NOW(),
    provider_id=$2,gmail_thread_id=$3,gmail_message_id_header=$4 WHERE id=$1`,
  [id, result.messageId, result.threadId, result.messageIdHeader]);
  if (message.engagement_mode) {
    try {
      const canonical = await gmailCanonicalMessageId(from_email, result.messageId);
      if (canonical) await q('UPDATE crm_email_messages SET gmail_message_id_header=$2 WHERE id=$1', [id,canonical]);
    } catch (error) {
      console.error('Gmail campaign Message-ID lookup error:', error.code || error.name);
    }
  }
  if (mode === 'enabled' && message.engagement_mode !== 'test') {
    await q(`UPDATE crm_website_leads SET last_contacted_at=NOW(),last_activity_at=NOW(),
      pipeline_stage=CASE WHEN pipeline_stage='New Lead' THEN 'Attempted Contact' ELSE pipeline_stage END,
      updated_at=NOW() WHERE submission_id=$1`, [submission_id]);
  }
}
