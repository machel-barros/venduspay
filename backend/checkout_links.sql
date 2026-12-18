CREATE TABLE IF NOT EXISTS checkout_links (
  id SERIAL PRIMARY KEY,
  slug VARCHAR(120) UNIQUE NOT NULL,
  title VARCHAR(200) NOT NULL,
  description TEXT,
  currency VARCHAR(10) NOT NULL DEFAULT 'MZN',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ticket_tiers (
  id SERIAL PRIMARY KEY,
  checkout_link_id INT NOT NULL REFERENCES checkout_links(id) ON DELETE CASCADE,
  name VARCHAR(120) NOT NULL,
  price NUMERIC(12, 2) NOT NULL CHECK (price >= 0),
  quantity_total INT NOT NULL CHECK (quantity_total >= 0),
  quantity_sold INT NOT NULL DEFAULT 0 CHECK (quantity_sold >= 0),
  max_per_order INT NOT NULL DEFAULT 10
);

CREATE TABLE IF NOT EXISTS ticket_orders (
  id SERIAL PRIMARY KEY,
  checkout_link_id INT NOT NULL REFERENCES checkout_links(id),
  customer_phone VARCHAR(30) NOT NULL,
  provider VARCHAR(20) NOT NULL,
  items JSONB NOT NULL,
  total_amount NUMERIC(12, 2) NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'pending',
  payment_reference VARCHAR(120),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
