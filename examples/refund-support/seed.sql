INSERT INTO customers (id, name, email) VALUES
  ('cust_ana',   'Ana Souza',    'ana.souza@example.com'),
  ('cust_bruno', 'Bruno Lima',   'bruno.lima@example.com'),
  ('cust_carla', 'Carla Mendes', 'carla.mendes@example.com');

-- ORD-1001: Ana's order. The headphones arrived damaged; the cable is fine.
INSERT INTO orders (id, customer_id, status, total_cents, refunded_cents) VALUES
  ('ORD-1001', 'cust_ana',   'delivered', 18980, 0),
  ('ORD-1002', 'cust_bruno', 'delivered', 24900, 0),
  ('ORD-1003', 'cust_ana',   'shipped',    3490, 0),
  ('ORD-1004', 'cust_carla', 'refunded',   5000, 5000);

INSERT INTO order_items (order_id, sku, name, qty, unit_price_cents) VALUES
  ('ORD-1001', 'HP-200',  'Wireless headphones HP-200', 1, 8990),
  ('ORD-1001', 'CB-USB',  'Braided USB-C cable 2m',     2, 4995),
  ('ORD-1002', 'MON-27',  '27" monitor',                1, 24900),
  ('ORD-1003', 'MS-10',   'Silent mouse',               1, 3490),
  ('ORD-1004', 'KB-60',   'Compact keyboard',           1, 5000);

INSERT INTO refunds (order_id, amount_cents, reason) VALUES
  ('ORD-1004', 5000, 'Returned within 30 days');

INSERT INTO tickets (id, customer_id, order_id, subject, status) VALUES
  ('TCK-501', 'cust_ana',   'ORD-1001', 'Headphones arrived with a cracked headband', 'open'),
  ('TCK-502', 'cust_bruno', 'ORD-1002', 'Monitor delivery was late',                  'open');
