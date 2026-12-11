import { q } from './service-db.js';
import { gmailCanonicalMessageId, googleWorkspaceAccessToken } from './crm-gmail-sync.js';

const REPORT_SCOPE = 'https://www.googleapis.com/auth/admin.reports.audit.readonly';
const eventsUrl = 'https://admin.googleapis.com/admin/reports/v1/activity/users/all/applications/gmail';
const normalizeMessageId = value => String(value || '').trim().replace(/^<|>$/g, '');
const email = value => String(value || '').trim().toLowerCase();
const key = (messageId, recipient) => JSON.stringify([messageId, recipient]);
const number = value => typeof value === 'number' || /^\d+$/.test(value || '') ? Number(value) : null;

export function deliverySyncMode() {
  const mode = process.env.CRM_GOOGLE_DELIVERY_MODE;
  return ['test','enabled'].includes(mode) ? mode : 'paused';
}

function parameters(values) {
  return Object.fromEntries((values || []).map(p => {
    const nested=p.messageValue||p.msgValue;
    return [p.name,p.value??p.intValue??p.boolValue??
      (nested?parameters(nested.parameter):p.multiMessageValue?.map(v=>parameters(v.parameter)))];
  }));
}

export function gmailDeliveryEvents(activity) {
  const hits = [];
  for (const log of activity.events || []) {
    if (log.name !== 'delivery') continue;
    const { event_info: event = {}, message_info: message = {} } = parameters(log.parameters);
    const messageId = normalizeMessageId(message.rfc2822_message_id);
    const action = number(message.action_type);
    const eventType = number(event.mail_event_type);
    const micros = number(event.timestamp_usec);
    const when = new Date(micros ? micros / 1000 : activity.id?.time);
    if (!messageId || !Number.isFinite(when.getTime()) || event.success === false) continue;
    const replyCode = number(message.connection_info?.smtp_reply_code);
    const actor = email(activity.actor?.email);
    const flattened = String(message.flattened_destinations||'').split(',').map(entry=>{
      const [service,selector,address]=entry.split(':');
      return {service,selector,address};
    }).filter(destination=>email(destination.address));
    const destinations = Array.isArray(message.destination) ? message.destination :
      message.destination && typeof message.destination==='object' ? [message.destination] : flattened;
    const receivedInMailbox = eventType===2 && action===3;
    const mailboxActivity = action===71 && [7,9,15,31].includes(eventType);
    if ((receivedInMailbox || mailboxActivity) && actor) {
      // Google identifies the mailbox owner as the actor on recipient-side events.
      // The caller still requires this exact address and the original Message-ID.
      hits.push({messageId,recipient:actor,evidence:'gmail_mailbox',eventAt:when.toISOString()});
    }
    for (const destination of destinations) {
      const recipient = email(destination.address);
      if (!recipient) continue;
      let evidence;
      if (action === 10 && destination.service === 'smtp-outbound' &&
          replyCode >= 200 && replyCode < 300 &&
          (!destination.selector || destination.selector === 'gmail')) evidence = 'receiving_server';
      if (evidence) hits.push({ messageId, recipient, evidence, eventAt:when.toISOString() });
    }
  }
  return hits;
}

let running = false;
export async function syncGoogleCampaignDelivery() {
  const mode = deliverySyncMode();
  if (mode === 'paused' || running) return;
  const admin = email(process.env.CRM_GOOGLE_DELIVERY_ADMIN);
  const testSubject = process.env.CRM_GOOGLE_DELIVERY_TEST_SUBJECT;
  if (!admin || (mode === 'test' && !testSubject)) throw Error('Google delivery sync configuration is incomplete');
  running = true;
  try {
    const { rows } = await q(`SELECT m.id,m.accepted_at,m.to_email,m.from_email,m.provider_id,m.gmail_message_id_header,m.delivery_header_checked_at
      FROM crm_email_messages m JOIN crm_email_campaigns c ON c.id=m.campaign_id
      WHERE c.provider='gmail' AND c.engagement_mode IS NOT NULL AND m.accepted_at>=NOW()-interval '7 days'
        AND m.gmail_message_id_header IS NOT NULL
        AND m.delivery_source IS DISTINCT FROM 'workspace_api'
        AND ($1::text IS NULL OR (c.engagement_mode='test' AND c.subject=$1))`,
    [mode === 'test' ? testSubject : null]);
    if (!rows.length) return { candidates:0, matched:0 };
    const cutoff = Date.now()-60*60*1000;
    const pendingHeaders=rows.filter(row=>row.provider_id&&
      /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}@/i.test(normalizeMessageId(row.gmail_message_id_header))&&
      (!row.delivery_header_checked_at||new Date(row.delivery_header_checked_at).getTime()<cutoff));
    for(const row of pendingHeaders.slice(0,10)){
      await q('UPDATE crm_email_messages SET delivery_header_checked_at=NOW() WHERE id=$1',[row.id]);
      try {
        const canonical=await gmailCanonicalMessageId(row.from_email,row.provider_id);
        if(canonical){
          await q('UPDATE crm_email_messages SET gmail_message_id_header=$2 WHERE id=$1',[row.id,canonical]);
          row.gmail_message_id_header=canonical;
        }
      } catch {
        // Keep the pending row eligible for a later lookup.
      }
    }
    const candidates = new Map();
    for (const row of rows) {
      const id = key(normalizeMessageId(row.gmail_message_id_header),email(row.to_email));
      // Ambiguous copies cannot be assigned reliable per-message evidence.
      candidates.set(id,candidates.has(id)?null:row);
    }
    const first = Math.min(...rows.map(row => new Date(row.accepted_at).getTime()));
    const end = new Date();
    const query = new URLSearchParams({
      eventName:'delivery',maxResults:'500',
      startTime:new Date(first-5*60*1000).toISOString(),endTime:end.toISOString()
    });
    const auth = await googleWorkspaceAccessToken(admin, REPORT_SCOPE);
    const matched = new Map();
    const testIds = new Set(mode==='test' ? rows.map(row=>normalizeMessageId(row.gmail_message_id_header)) : []);
    const testEvents = new Set();
    let pages = 0;
    do {
      const response = await fetch(eventsUrl+'?'+query, {
        headers:{Authorization:'Bearer '+auth},signal:AbortSignal.timeout(20000)
      });
      const data = await response.json().catch(()=>null);
      if (!response.ok || !data) {
        const reason = data?.error?.errors?.[0]?.reason || 'request_failed';
        throw Error('Google Gmail audit reports returned '+response.status+' ('+reason+')');
      }
      for (const item of data.items || []) {
        if (testIds.size) for (const event of item.events || []) {
          const p=parameters(event.parameters);
          const m=p.message_info||{};
          if(testIds.has(normalizeMessageId(m.rfc2822_message_id))){
            const destinations=Array.isArray(m.destination)?m.destination:m.destination?[m.destination]:[];
            testEvents.add(JSON.stringify([p.event_info?.mail_event_type,m.action_type,destinations.map(d=>d.service),
              m.connection_info?.smtp_reply_code]));
          }
        }
        const diagnosticSubject=process.env.CRM_GOOGLE_DELIVERY_DIAGNOSTIC_SUBJECT;
        if(diagnosticSubject) for(const audit of item.events||[]){
          const p=parameters(audit.parameters);
          const m=p.message_info||{};
          if(m.subject!==diagnosticSubject)continue;
          const messageId=normalizeMessageId(m.rfc2822_message_id);
          const flat=String(m.flattened_destinations||'').split(',').map(s=>{
            const [service,selector,address]=s.split(':');
            return {service,selector,address};
          });
          const ds=Array.isArray(m.destination)?m.destination:m.destination?[m.destination]:[];
          const sanitize=d=>[String(d.service||'').replace(/[^a-z0-9-]/gi,''),String(d.selector||'').replace(/[^a-z0-9-]/gi,''),
            !!d.address,candidates.has(key(messageId,email(d.address))),d.rcpt_response];
          console.log('Workspace external delivery diagnostic:',JSON.stringify({
            event:p.event_info?.mail_event_type,action:m.action_type,success:p.event_info?.success,
            messageKnown:rows.some(row=>normalizeMessageId(row.gmail_message_id_header)===messageId),
            actorIsTarget:candidates.has(key(messageId,email(item.actor?.email))),
            destinations:ds.map(sanitize),flat:flat.map(sanitize),
            smtp:m.connection_info?.smtp_reply_code,
            inbound:m.is_policy_check_for_sender===false,
            description:String(m.description||'').replace(/[^ ]+@[^ ]+/g,'[address]').replace(/\b[\d.]{7,}\b/g,'[number]').slice(0,90)
          }));
        }
        for (const event of gmailDeliveryEvents(item)) {
          const row = candidates.get(key(event.messageId,event.recipient));
          if (!row || new Date(event.eventAt).getTime() < new Date(row.accepted_at).getTime()-60000) continue;
          const prior = matched.get(row.id);
          if (!prior || (prior.evidence !== 'gmail_mailbox' && event.evidence === 'gmail_mailbox') ||
              (prior.evidence === event.evidence && event.eventAt < prior.eventAt)) {
            matched.set(row.id,{ id:row.id, ...event });
          }
        }
      }
      pages++;
      if (!data.nextPageToken || matched.size === rows.length) break;
      if (data.nextPageToken === query.get('pageToken')) throw Error('Google Gmail audit reports returned a repeated page token');
      query.set('pageToken',data.nextPageToken);
    } while (true);
    if (matched.size) await q(`UPDATE crm_email_messages m SET
      delivered_at=LEAST(m.delivered_at,e."eventAt"),
      delivery_evidence=CASE WHEN m.delivery_evidence='gmail_mailbox' THEN m.delivery_evidence ELSE e.evidence END,
      delivery_source='workspace_api'
      FROM jsonb_to_recordset($1::jsonb) AS e(id bigint,evidence text,"eventAt" timestamptz)
      WHERE m.id=e.id`,[JSON.stringify([...matched.values()])]);
    return { candidates:rows.length,matched:matched.size,pages,...(testIds.size?{testEvents:[...testEvents]}:{}) };
  } finally {
    running=false;
  }
}
