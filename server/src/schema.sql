PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK(role IN ('primary','secondary')),
  password TEXT NOT NULL -- keep simple; replace with hash later
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_by_id TEXT NOT NULL,

  last_name TEXT NOT NULL,
  first_name TEXT NOT NULL,
  phone TEXT NOT NULL,

  chassis TEXT NOT NULL,
  vehicle_model TEXT NOT NULL,

  payment_amount REAL NOT NULL,
  payment_date TEXT NOT NULL,

  delivery_status TEXT NOT NULL CHECK(delivery_status IN ('not-delivered','delivered')),
  appointment_date TEXT NOT NULL,
  service_status TEXT NOT NULL CHECK(service_status IN ('not-serviced','partially-serviced','serviced')),

  observations TEXT,
  remarks TEXT
);

CREATE TABLE IF NOT EXISTS order_accessories (
  order_id TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  FOREIGN KEY(order_id) REFERENCES orders(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at);
CREATE INDEX IF NOT EXISTS idx_orders_search ON orders(last_name, first_name, phone, chassis, vehicle_model);
