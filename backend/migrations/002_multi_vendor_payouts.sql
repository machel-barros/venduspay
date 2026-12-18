BEGIN;

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  phone_default VARCHAR(32),
  default_method VARCHAR(20) DEFAULT 'mpesa' CHECK (default_method IN ('mpesa', 'emola', 'mkesh', 'imali', 'bim')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE checkout_links
  ADD COLUMN IF NOT EXISTS owner_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS platform_fee_bps INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_checkout_links_owner ON checkout_links(owner_user_id);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  entry_type VARCHAR(30) NOT NULL CHECK (
    entry_type IN ('sale_credit', 'platform_fee', 'payout_hold', 'payout_paid', 'payout_refund')
  ),
  amount NUMERIC(14, 2) NOT NULL,
  currency VARCHAR(10) NOT NULL DEFAULT 'MZN',
  reference_type VARCHAR(40),
  reference_id VARCHAR(120),
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_ledger_idempotent_sale
  ON ledger_entries(reference_type, reference_id, entry_type)
  WHERE reference_type IS NOT NULL AND reference_id IS NOT NULL AND entry_type IN ('sale_credit', 'platform_fee');

CREATE INDEX IF NOT EXISTS idx_ledger_user_created ON ledger_entries(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS payout_requests (
  id BIGSERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  currency VARCHAR(10) NOT NULL DEFAULT 'MZN',
  method VARCHAR(20) NOT NULL CHECK (method IN ('mpesa', 'emola', 'mkesh', 'imali', 'bim')),
  account_phone VARCHAR(32) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'gateway_withdrawn', 'paid', 'rejected')
  ),
  gateway_withdrawal_ref VARCHAR(120),
  gateway_withdrawn_at TIMESTAMPTZ,
  manual_payout_ref VARCHAR(120),
  admin_note TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  processed_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_payout_requests_status ON payout_requests(status, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_payout_requests_user ON payout_requests(user_id, requested_at DESC);

COMMIT;
