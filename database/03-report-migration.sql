ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS report_status text NOT NULL DEFAULT 'NONE'
    CHECK (report_status IN ('NONE', 'PENDING', 'REPORTED', 'FAILED')),
  ADD COLUMN IF NOT EXISTS report_error text,
  ADD COLUMN IF NOT EXISTS picked_at timestamptz;

CREATE INDEX IF NOT EXISTS orders_report_status_idx
  ON orders (report_status) WHERE report_status IN ('PENDING', 'FAILED');
