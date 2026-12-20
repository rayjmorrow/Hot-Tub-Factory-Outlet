-- Run once after a verified database export. Preserve pre-migration data as well.
BEGIN;
SET LOCAL lock_timeout='6s';
LOCK TABLE crm_store_payment_links,crm_sales_receipts,service_customer_orders,service_order_card_payments,crm_sales_drafts IN SHARE ROW EXCLUSIVE MODE;
CREATE SCHEMA payment_backup_20261220;
REVOKE ALL ON SCHEMA payment_backup_20261220 FROM PUBLIC;
CREATE TABLE payment_backup_20261220.links AS TABLE crm_store_payment_links;
CREATE TABLE payment_backup_20261220.receipts AS TABLE crm_sales_receipts;
CREATE TABLE payment_backup_20261220.orders AS TABLE service_customer_orders;
CREATE TABLE payment_backup_20261220.cards AS TABLE service_order_card_payments;
CREATE TABLE payment_backup_20261220.drafts AS TABLE crm_sales_drafts;
ALTER TABLE crm_store_payment_links ALTER COLUMN draft_id DROP NOT NULL,
 ADD COLUMN order_id bigint REFERENCES service_customer_orders(id),
 ADD COLUMN department text, ADD COLUMN balance_before bigint,
 ADD CONSTRAINT one_sale CHECK(num_nonnulls(order_id,draft_id)=1);
CREATE UNIQUE INDEX one_open_order ON crm_store_payment_links(order_id) WHERE status='opened';
-- Read-only projection. Never alter a signed paper agreement, equipment or original paid amount.
CREATE VIEW sales_paper_review AS
 SELECT order_id,
  coalesce(delivery_notes ILIKE '%do not dispatch another delivery%',false) delivered,
  coalesce(delivery_notes ILIKE '%verify any later payments%',false) verify_prior,
  coalesce(delivery_notes ILIKE '%financing initially outstanding%' AND delivery_notes ILIKE '%funding not independently verified%',false) financing_review,
  CASE WHEN delivery_notes ILIKE '%GreenSky financing initially outstanding%' THEN 'GreenSky' END original_lender
 FROM service_legacy_sale_imports;
CREATE TABLE sales_payment_events(
 id bigserial PRIMARY KEY, order_id bigint REFERENCES service_customer_orders(id),
 draft_id bigint REFERENCES crm_sales_drafts(id), customer_id bigint REFERENCES service_customers(id),
 actor bigint NOT NULL REFERENCES service_users(id), entered timestamptz NOT NULL DEFAULT now(),
 occurred date NOT NULL, department text NOT NULL, merchant text, kind text NOT NULL,
 method text NOT NULL, reference text, cents bigint NOT NULL CHECK(cents>=0),
 verification text NOT NULL, settlement text NOT NULL, details jsonb NOT NULL DEFAULT '{}',
 request_id uuid UNIQUE NOT NULL, parent bigint REFERENCES sales_payment_events(id),
 CHECK(num_nonnulls(order_id,draft_id)=1));
CREATE UNIQUE INDEX sales_ref ON sales_payment_events(method,lower(reference),
 (CASE WHEN method='Check' THEN coalesce('o'||order_id,'d'||draft_id) ELSE '*' END))
 WHERE kind IN ('received','unverified','funded') AND reference IS NOT NULL;
CREATE UNIQUE INDEX one_resolution ON sales_payment_events(parent) WHERE kind='verified';
CREATE UNIQUE INDEX unique_correction ON sales_payment_events(lower(reference)) WHERE kind IN ('refund','reversal','adjustment');
CREATE UNIQUE INDEX one_deposit ON sales_payment_events(parent) WHERE kind='bank reconciled';
CREATE INDEX sales_order_history ON sales_payment_events(order_id,id);
CREATE INDEX sales_draft_history ON sales_payment_events(draft_id,id);
CREATE FUNCTION sales_audit_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Use a compensating event'; END; $$;
CREATE TRIGGER sales_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON sales_payment_events FOR EACH STATEMENT EXECUTE FUNCTION sales_audit_guard();
-- A manager must separately confirm completed paperwork. Approval alone does not qualify.
CREATE FUNCTION sales_finance_eligible(sale bigint, due numeric) RETURNS boolean STABLE LANGUAGE sql AS $$
 SELECT coalesce((SELECT kind IN ('approved','submitted') AND cents >= round(due*100)
   AND details->>'paperwork'='true' AND length(trim(details->>'provider'))>0
   FROM sales_payment_events WHERE order_id=sale AND kind IN ('approved','submitted','funded')
   ORDER BY id DESC LIMIT 1),false);
$$;
COMMIT;
