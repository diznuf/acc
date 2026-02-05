require('dotenv').config();
const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const multer = require('multer');
const sqlite3 = require('sqlite3').verbose();

const PORT = process.env.PORT || 8080;
const ORIGIN = process.env.CORS_ORIGIN || 'http://localhost:3000';
const DB_FILE = process.env.DATABASE_FILE || './data/app.db';

// ensure data folder exists
fs.mkdirSync(path.dirname(path.resolve(DB_FILE)), { recursive: true });

// init db
const db = new sqlite3.Database(DB_FILE);
db.serialize(() => {
  db.run('PRAGMA journal_mode = WAL;');
  db.run('PRAGMA synchronous = NORMAL;');

  db.run(`CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK(role IN ('primary','secondary')),
    password TEXT NOT NULL
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS orders (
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
  )`);

  db.run(`CREATE TABLE IF NOT EXISTS order_accessories (
    order_id TEXT PRIMARY KEY,
    json TEXT NOT NULL,
    FOREIGN KEY(order_id) REFERENCES orders(id) ON DELETE CASCADE
  )`);

  // seed demo users if empty
  db.get('SELECT COUNT(*) as n FROM users', (err, row) => {
    if (err) return console.error(err);
    if (row.n === 0) {
      const stmt = db.prepare('INSERT INTO users (id, name, email, role, password) VALUES (?, ?, ?, ?, ?)');
      stmt.run('u_primary', 'Admin', 'admin@accessories.com', 'primary', 'admin123');
      stmt.run('u_secondary', 'Service', 'service@accessories.com', 'secondary', 'service123');
      stmt.finalize();
      console.log('Seeded users: admin@accessories.com/admin123, service@accessories.com/service123');
    }
  });
});

// express app
const app = express();
app.use(cors({ origin: ORIGIN, credentials: true }));
app.use(bodyParser.json());

// uploads (optional demo)
const upload = multer({ dest: path.join(__dirname, 'uploads') });

// health
app.get('/healthz', (_req, res) => res.json({ ok: true }));

// --- AUTH (super-simple, no cookies/sessions; frontend stores returned user) ---
app.post('/api/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'email and password required' });

  db.get('SELECT id, name, role, password FROM users WHERE email = ?', [email], (err, row) => {
    if (err) return res.status(500).json({ error: 'db error' });
    if (!row || row.password !== password) return res.status(401).json({ error: 'Invalid credentials' });
    res.json({ user: { id: row.id, name: row.name, role: row.role, email } });
  });
});

// --- ORDERS ---
app.get('/api/orders', (req, res) => {
  const q = String(req.query.q || '').toLowerCase();
  const delivery = String(req.query.delivery || 'all');
  const service = String(req.query.service || 'all');

  db.all('SELECT * FROM orders ORDER BY created_at DESC', (err, rows) => {
    if (err) return res.status(500).json({ error: 'db error' });

    let list = rows;
    if (q) {
      list = list.filter(r =>
        [r.first_name, r.last_name, r.phone, r.chassis, r.vehicle_model]
          .some(v => (v || '').toLowerCase().includes(q))
      );
    }
    if (delivery !== 'all') list = list.filter(r => r.delivery_status === delivery);
    if (service !== 'all') list = list.filter(r => r.service_status === service);

    res.json(list);
  });
});

app.post('/api/orders', (req, res) => {
  const b = req.body || {};
  const id = cryptoRandomId();
  const now = new Date().toISOString();

  const sql = `INSERT INTO orders (
    id, created_at, updated_at, created_by, created_by_id,
    last_name, first_name, phone, chassis, vehicle_model,
    payment_amount, payment_date, delivery_status, appointment_date, service_status,
    observations, remarks
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`;

  const params = [
    id, now, now,
    b.createdBy || 'Unknown', b.createdById || 'unknown',
    b.lastName, b.firstName, b.phoneNumber,
    b.chassisNumber, b.vehicleModel,
    Number(b.paymentAmount), b.paymentDate,
    b.deliveryStatus, b.appointmentDate, b.serviceStatus,
    b.observations || null
  ];

  db.run(sql, params, function (err) {
    if (err) return res.status(400).json({ error: 'invalid input or db error' });

    const accessories = JSON.stringify(b.orderedAccessories || []);
    db.run('INSERT INTO order_accessories (order_id, json) VALUES (?, ?)', [id, accessories], (err2) => {
      if (err2) return res.status(500).json({ error: 'db error (accessories)' });
      res.json({ id });
    });
  });
});

app.get('/api/orders/:id', (req, res) => {
  const { id } = req.params;
  db.get('SELECT * FROM orders WHERE id = ?', [id], (err, orderRow) => {
    if (err) return res.status(500).json({ error: 'db error' });
    if (!orderRow) return res.status(404).json({ error: 'Not found' });
    db.get('SELECT json FROM order_accessories WHERE order_id = ?', [id], (err2, accRow) => {
      if (err2) return res.status(500).json({ error: 'db error' });
      res.json({ ...orderRow, orderedAccessories: accRow ? JSON.parse(accRow.json) : [] });
    });
  });
});

app.patch('/api/orders/:id', (req, res) => {
  const { id } = req.params;
  const b = req.body || {};
  const now = new Date().toISOString();

  // read current, then update
  db.get('SELECT * FROM orders WHERE id = ?', [id], (err, cur) => {
    if (err) return res.status(500).json({ error: 'db error' });
    if (!cur) return res.status(404).json({ error: 'Not found' });

    const delivery = b.deliveryStatus ?? cur.delivery_status;
    const service  = b.serviceStatus  ?? cur.service_status;
    const obs      = b.observations ?? cur.observations;
    const remarks  = b.remarks ?? cur.remarks;

    db.run(
      'UPDATE orders SET delivery_status=?, service_status=?, observations=?, remarks=?, updated_at=? WHERE id=?',
      [delivery, service, obs, remarks, now, id],
      (err2) => {
        if (err2) return res.status(500).json({ error: 'db error' });
        res.json({ ok: true });
      }
    );
  });
});

// example upload (if you need it later)
app.post('/api/upload', upload.single('file'), (req, res) => {
  res.json({ ok: true, file: req.file });
});

// start
app.listen(PORT, () => {
  console.log(`API on http://localhost:${PORT}`);
  console.log(`DB: ${path.resolve(DB_FILE)}`);
});

// tiny helper
function cryptoRandomId() {
  return ([1e7]+-1e3+-4e3+-8e3+-1e11).replace(/[018]/g, c =>
    (c ^ (cryptoRandom() * 16 >> c / 4)).toString(16)
  );
}
function cryptoRandom() {
  // good enough for IDs in this context
  return Math.random();
}
