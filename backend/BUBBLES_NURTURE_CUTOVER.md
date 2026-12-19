# Bubbles nurture cutover

The GHL published workflow had email steps 1–5 (days 0,1,2,3,4); CRM adds emails 6–10 (days 6,8,10,12,14). The service-operations branch owns website lead intake, persistent enrollment, sending, Gmail reply routing, and unsubscribe handling. The first five text bodies and subjects were transcribed from the published GHL workflow. Formatting is plain text and the welcome offer is conditional on the Duck Bucks tag.

## Verification and activation
- Run node --test backend/crm-bubbles.test.js and node --experimental-test-module-mocks --test backend/crm-bubbles-integration.test.js (requires backend npm dependencies).
- Deploy the backend with CRM_BUBBLES_MODE=paused initially. Verify health, ready, existing sales CRM, email and SMS.
- Configure CRM_BUBBLES_FROM_EMAIL to the verified delegated sales mailbox, CRM_BUBBLES_POSTAL_ADDRESS to the valid HTFO mailing address, CRM_BUBBLES_ORIGIN to the HTTPS backend origin, and CRM_BUBBLES_TEST_EMAILS to one to five authorized internal addresses.
- Set CRM_BUBBLES_MODE=test. Submit a synthetic website lead using an allowlisted internal mailbox; ensure GHL does not send to that test lead (isolate test intake or exclude it from GHL). Verify recipient, Bubbles sender display, reply-to, subject, first email delivery and CRM conversation log. Advance the synthetic enrollment through each due step in a test database. Verify stop-on-reply, stage progression, unsubscribe, no duplicate when retrying website handoff, and restart/unknown-provider outcomes.
- Verify current GHL **Bubbles 15-Day Lead Nurture** and New Lead Intake actions; export enrollment history and contact email DND/unsubscribe status. Reconcile the one active nurture enrollment (or updated count) using its last completed step; allow it to finish in GHL or transfer the remaining steps explicitly. Do not replay old leads or backfill the imported CRM database automatically.
- Import/reconcile historical GHL opt-outs into crm_bubbles_optouts before live send; verify no alternate workflows or provider queued emails can send duplicate Bubbles messages.
- Pause only the corresponding GHL nurture/email actions, not unrelated SMS capture or opportunity creation. Verify published status and remaining active enrollments. Record a UTC cutover timestamp.
- Set CRM_BUBBLES_GHL_DISABLED=true, CRM_BUBBLES_CUTOVER_AT to the recorded verified UTC timestamp, and CRM_BUBBLES_MODE=enabled. Pause first if uncertain. Enrolls only fresh authenticated website handoffs at or after cutover. Test and verify the first real eligible lead.
- Duplicate keys are based on submission ID and normalized email; an uncertain send is held for review rather than retried. A fresh eligible submission for an already enrolled address will not restart the sequence.
- Rollback: pause CRM_BUBBLES_MODE and reconcile send logs before re-enabling any GHL action. Never send through both systems at once.

Remaining operational validation: genuine provider delivery and reply ingestion, internal test mailbox configuration, actual opt-out export and in-flight enrollment reconciliation, and production health verification. Do not claim a live cutover before these pass.
