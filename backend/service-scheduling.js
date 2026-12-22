import { q } from './service-db.js';
import { SERVICE_RULES } from './service-business-rules.js';

export async function initServiceScheduling(){
  await q(`
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS job_type TEXT NOT NULL DEFAULT 'service';
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS payment_authorization_due_at TIMESTAMPTZ;
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS assigned_team TEXT;
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS appointment_minutes INT NOT NULL DEFAULT ${Number(SERVICE_RULES.defaultAppointmentMinutes)};
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS customer_order_id BIGINT REFERENCES service_customer_orders(id) ON DELETE SET NULL;
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS delivery_serial_number TEXT;
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS delivery_cover_lifter TEXT;
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS delivery_exception_notes TEXT;
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS delivery_correct_spa BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS delivery_package_confirmed BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS delivery_damage_reviewed BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS delivery_customer_reviewed BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS delivery_acceptance_confirmed BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS delivery_signature_accepted BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS delivery_proof_photo TEXT;
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS delivery_happy_photo TEXT;
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS delivery_signature_data TEXT;
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS delivery_completed_by TEXT;
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS parent_delivery_work_order_id BIGINT REFERENCES service_work_orders(id) ON DELETE SET NULL;
    ALTER TABLE service_work_orders ADD COLUMN IF NOT EXISTS delivery_followup_key TEXT;
    INSERT INTO service_work_orders
      (work_order_number,customer_id,equipment_id,customer_order_id,assigned_to,assigned_team,job_type,status,priority,complaint,internal_notes,parent_delivery_work_order_id,delivery_followup_key)
    SELECT 'WO-FU-'||w.id||'-'||(item->>'key'),w.customer_id,w.equipment_id,w.customer_order_id,'Delivery','Delivery','delivery_followup',
      CASE WHEN item->>'status'='backordered' THEN 'waiting_parts' ELSE 'requested' END,'normal',
      'DELIVERY FOLLOW-UP: '||coalesce(item->>'description','Delivery item')||' · '||coalesce(item->>'quantity','1')||' owed',
      'Created automatically from completed delivery '||coalesce(w.work_order_number,w.id::text)||'. Item status: '||(item->>'status')||'. '||coalesce(item->>'note',''),
      w.id,item->>'key'
    FROM service_work_orders w
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(w.delivery_item_statuses)='array' THEN w.delivery_item_statuses ELSE '[]'::jsonb END) item
    WHERE lower(coalesce(w.job_type,''))='delivery'
      AND lower(coalesce(w.status,''))='completed'
      AND item->>'status' IN ('owed','backordered')
      AND NOT EXISTS(SELECT 1 FROM service_work_orders f WHERE f.parent_delivery_work_order_id=w.id AND f.delivery_followup_key=item->>'key')
    ON CONFLICT (work_order_number) DO NOTHING;

    CREATE TABLE IF NOT EXISTS service_dispatch_resources (
      id BIGSERIAL PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      resource_type TEXT NOT NULL DEFAULT 'technician',
      active BOOLEAN NOT NULL DEFAULT TRUE,
      sort_order INT NOT NULL DEFAULT 100,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    INSERT INTO service_dispatch_resources(name,resource_type,sort_order)
    VALUES
      ('Bill','technician',10),
      ('Dave','technician',20),
      ('Rick','technician',30),
      ('Delivery','team',40)
    ON CONFLICT (name) DO NOTHING;

    CREATE INDEX IF NOT EXISTS idx_service_work_orders_job_type ON service_work_orders(job_type);
    CREATE INDEX IF NOT EXISTS idx_service_work_orders_assigned_team ON service_work_orders(assigned_team);
  `);
}
