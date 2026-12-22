import {q} from './service-db.js';

// Temporary service appointments stay on the calendar through the configured
// same-day authorization cutoff. Paid or cash/check-approved appointments are
// promoted; unpaid appointments lose their slot and remain in the pending queue.
export async function runServiceAuthorizationHoldAutomation(){
  const promoted=await q(`UPDATE service_work_orders w
    SET status='scheduled',payment_authorization_due_at=NULL,updated_at=NOW()
    WHERE w.status='authorization_pending' AND EXISTS(
      SELECT 1 FROM service_customer_payment_settings p
      WHERE p.customer_id=w.customer_id AND p.payment_status IN ('card_on_file','cash_check_approved')
    ) RETURNING id`);
  const expired=await q(`UPDATE service_work_orders w
    SET scheduled_start=NULL,scheduled_end=NULL,status='pending',payment_authorization_due_at=NULL,updated_at=NOW()
    WHERE w.status='authorization_pending' AND w.payment_authorization_due_at<=NOW()
      AND NOT EXISTS(
        SELECT 1 FROM service_customer_payment_settings p
        WHERE p.customer_id=w.customer_id AND p.payment_status IN ('card_on_file','cash_check_approved')
      ) RETURNING id`);
  return {promoted:promoted.rowCount||0,moved_to_pending:expired.rowCount||0};
}
