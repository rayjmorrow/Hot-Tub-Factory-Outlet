import { readFileSync } from 'node:fs';

// The production export is separate from the in-database pre-change snapshot.
// Serialize startup across instances. The service transaction owns BEGIN and COMMIT.
export async function migrateSalesPayments(transaction) {
  const sql = readFileSync(new URL('./sales-payments.sql', import.meta.url), 'utf8');
  await transaction(async (run) => {
    await run("SELECT pg_advisory_xact_lock(hashtext('htfo-sales-payments-20261220'))");
    if ((await run("SELECT to_regclass('public.sales_payment_events') AS ledger")).rows[0].ledger) return;
    await run(sql.slice(sql.indexOf('BEGIN;') + 6, sql.lastIndexOf('COMMIT;')));
  });
}
