-- E-commerce support database used by the "shop" tool catalog.
-- Money is stored in integer cents.
CREATE TABLE customers (
  id    TEXT PRIMARY KEY,
  name  TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE
);

CREATE TABLE orders (
  id             TEXT PRIMARY KEY,
  customer_id    TEXT NOT NULL REFERENCES customers(id),
  status         TEXT NOT NULL CHECK (status IN ('paid','shipped','delivered','refunded','partially_refunded','cancelled')),
  total_cents    INTEGER NOT NULL CHECK (total_cents > 0),
  refunded_cents INTEGER NOT NULL DEFAULT 0 CHECK (refunded_cents >= 0)
);

CREATE TABLE order_items (
  order_id         TEXT NOT NULL REFERENCES orders(id),
  sku              TEXT NOT NULL,
  name             TEXT NOT NULL,
  qty              INTEGER NOT NULL CHECK (qty > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents > 0),
  PRIMARY KEY (order_id, sku)
);

CREATE TABLE refunds (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id     TEXT NOT NULL REFERENCES orders(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  reason       TEXT NOT NULL
);

CREATE TABLE store_credits (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id  TEXT NOT NULL REFERENCES customers(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  reason       TEXT NOT NULL
);

CREATE TABLE emails (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  to_address TEXT NOT NULL,
  template   TEXT NOT NULL,
  body       TEXT NOT NULL
);

CREATE TABLE tickets (
  id          TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  order_id    TEXT REFERENCES orders(id),
  subject     TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('open','closed')),
  resolution  TEXT
);
