CREATE TABLE IF NOT EXISTS checkout_links (
  id SERIAL PRIMARY KEY,
  owner_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  slug VARCHAR(120) UNIQUE NOT NULL,
  title VARCHAR(200) NOT NULL,
  description TEXT,
  amount NUMERIC(12, 2),
  currency VARCHAR(10) NOT NULL DEFAULT 'MZN',
  allow_custom_amount BOOLEAN NOT NULL DEFAULT FALSE,
  platform_fee_bps INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE checkout_links
  ADD COLUMN IF NOT EXISTS owner_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE checkout_links
  ADD COLUMN IF NOT EXISTS amount NUMERIC(12, 2);

ALTER TABLE checkout_links
  ADD COLUMN IF NOT EXISTS allow_custom_amount BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE checkout_links
  ADD COLUMN IF NOT EXISTS platform_fee_bps INT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_checkout_links_owner_user_id
  ON checkout_links (owner_user_id);

CREATE INDEX IF NOT EXISTS idx_checkout_links_created_at
  ON checkout_links (created_at DESC);

CREATE TABLE IF NOT EXISTS checkout_link_tiers (
  id SERIAL PRIMARY KEY,
  link_id INT NOT NULL REFERENCES checkout_links(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  price NUMERIC(12, 2) NOT NULL CHECK (price >= 0),
  sort_order INT NOT NULL DEFAULT 0
);