// server.js
require('dotenv').config();
const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');

const app = express();
const PORT = process.env.PORT || 8080;
const DB_PATH = process.env.DATABASE_PATH || './data/app.db';
const JWT_SECRET = process.env.JWT_SECRET || 'dev_secret_change_me';
const ORIGIN = process.env.CORS_ORIGIN || 'http://localhost:3000';
const IS_PROD = process.env.NODE_ENV === 'production';

app.set('trust proxy', 1);
app.use(cookieParser());
app.use(cors({ origin: ORIGIN, credentials: true }));
app.use(express.json());

// ---------- SQLite ----------
if (!fs.existsSync(path.dirname(DB_PATH))) fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new sqlite3.Database(DB_PATH);

db.serialize(() => {
  // Users
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT DEFAULT 'primary',
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

  // Orders
  db.run(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      data TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT
    )
  `);

  // Accessories (now includes buying_price)
  db.run(`
    CREATE TABLE IF NOT EXISTS accessories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      price REAL,            -- selling price
      buying_price REAL      -- NEW: cost/buying price
    )
  `);

  // Stock movements (inventory in/out)
  db.run(`
    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      accessory_id INTEGER,
      accessory_name TEXT NOT NULL,
      name_key TEXT NOT NULL,
      qty REAL NOT NULL,            -- positive = stock in, negative = stock out
      unit_cost REAL,               -- optional cost for manual entries
      note TEXT,
      source_type TEXT,             -- e.g. manual-in, order-delivery
      source_ref TEXT,              -- e.g. order id
      created_by TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY(accessory_id) REFERENCES accessories(id)
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_stock_name_key ON stock_movements(name_key)`);

  // --- Migration for existing DBs that don't have buying_price / is_hidden yet ---
  db.all(`PRAGMA table_info(accessories)`, (err, cols) => {
    if (err) {
      console.error('PRAGMA table_info(accessories) failed:', err);
      return;
    }
    const hasBuying = Array.isArray(cols) && cols.some(c => c.name === 'buying_price');
    const hasHidden = Array.isArray(cols) && cols.some(c => c.name === 'is_hidden');
    if (!hasBuying) {
      db.run(`ALTER TABLE accessories ADD COLUMN buying_price REAL`, (e) => {
        if (e) console.error('ALTER TABLE accessories ADD COLUMN buying_price failed:', e);
      });
    }
    if (!hasHidden) {
      db.run(`ALTER TABLE accessories ADD COLUMN is_hidden INTEGER DEFAULT 0`, (e) => {
        if (e) console.error('ALTER TABLE accessories ADD COLUMN is_hidden failed:', e);
      });
    }

    // Hide legacy rows (idempotent)
    const HIDE_THESE = [
      "Bache Panorama",
      "Alarme Van/Pano",
      "Jeu Tapis Pano",
      "Tapis de coffre Pano",
      "Compresseur Van/Pano",
      "Baguette de malle Van/Pano",
      "Pare Soleil Van/Pano",
      "Extincteur Van/Pano",
      "Barres de toit noir Van/Pano",
      "Jeu Tapis Van",
      "Tapis de coffre Van",
      "Camera Van",
      "MarchePied Van/Pano",
      "Tapis de sol Van/Pano",
    ];
    HIDE_THESE.forEach(name => {
      db.run(`UPDATE accessories SET is_hidden = 1 WHERE name = ?`, [name], (e) => {
        if (e) console.error('Hide accessory failed:', name, e);
      });
    });
  });

  // --- Optional seed (idempotent). Supports [name, price] or [name, price, buying] ---
  const seed = [
    ["ATTELAGE REMORQUE VAN/PANO", 25000, 10000], 
["ALARME", 26000,13500],
["ELARGISSEUR D'AILE VAN/PANO", 15000,7200],
["BARRE DE TOIT VAN/PANO", 20000,11000],
["TAPIS AVANT DOBLO 3D 2PCS VAN", 5000],
["TAPIS AVANT DOBLO 5D 2PCS VAN", 6000,3000],
["JEUX DE TAPIS 3D 4PCS PANO", 5000],
["JEUX DE TAPIS 5D 4PCS PANO", 9500,5500],
["TAPIS DE COFFRE 3D PANO", 5000],
["TAPIS DE COFFRE 5D PANO", 6000,3800],
["TAPIS ARRIERE VAN EN PLASTIQUE", 18000,9000],
["COMPRESSEUR AUTO 12V", 6000,3850],
["MARCHEPIED DE PORTE VAN/PANO", 35000,29500],
["EXTINCTEUR", 3000,950],
["TAPIS TABLEAU DE BORD VAN/PANO", 1500,650],
["BAGUETTE BAS DE CAISSE", 9000,5100],
["BAGUETTE PARCHOC ARRIERE", 6000,2100],
["PARE-SOLEIL", 3000,1200],
["CAMERA VAN/PANO", 16000,4000],
["CACHE INTERIEUR VAN", 5000,2500],
["4EME FEU DE STOP ARRIERE (A VENDU SEULEMENT AVEC L'ATTELAGE)", 5000,1400],
["CACHE CLÉ ET PORTE CLÉ VAN/PANO", 1000,350],
["BÂCHE DE PROTECTION VAN/PANO", 6000,5200],

  ];

  seed.forEach(row => {
    const name   = row[0];
    const price  = row[1];                    // selling
    const buying = row.length > 2 ? row[2] : null; // buying (optional)

    // insert if missing
    db.run(
      `INSERT OR IGNORE INTO accessories (name, price, buying_price) VALUES (?, ?, ?)`,
      [name, price, buying],
      (e) => e && console.error('Seed insert failed:', name, e)
    );

    // keep values fresh if name exists; only overwrite when provided
    db.run(
      `UPDATE accessories
          SET price = COALESCE(?, price),
              buying_price = COALESCE(?, buying_price)
        WHERE name = ?`,
      [price, buying, name],
      (e) => e && console.error('Seed update failed:', name, e)
    );
  });
});

// ---------- sqlite helpers ----------
const run = (sql, params=[]) => new Promise((res, rej) => db.run(sql, params, function(e){ e?rej(e):res({id:this.lastID,changes:this.changes}); }));
const all = (sql, params=[]) => new Promise((res, rej) => db.all(sql, params, (e,r)=>e?rej(e):res(r)));
const get = (sql, params=[]) => new Promise((res, rej) => db.get(sql, params, (e,r)=>e?rej(e):res(r)));

// ---------- auth helpers ----------
const ROLES = new Set(['primary','primary-lite','secondary']);
const PRIMARY_LIKE = new Set(['primary','primary-lite']);
const DELIVERY = new Set(['not-delivered','in-park','delivered']);
const SERVICE  = new Set(['not-serviced','partially-serviced','serviced']);

const signToken = (p) => jwt.sign(p, JWT_SECRET, { expiresIn: '7d' });
const readToken = (req) => {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7);
  return req.cookies?.token || null;
};
function auth(req, res, next) {
  const token = readToken(req);
  if (!token) return res.status(401).json({ error: 'Missing token' });
  try { req.user = jwt.verify(token, JWT_SECRET); next(); }
  catch { return res.status(401).json({ error: 'Invalid token' }); }
}
const allowRoles = (...roles) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  if (!roles.includes(req.user.role || 'primary')) return res.status(403).json({ error: 'Forbidden' });
  next();
};

// ---- accessories price lookup (by name) ----
async function getAccessoryPriceByName(name) {
  const row = await get(`SELECT price FROM accessories WHERE name = ?`, [String(name || "").trim()]);
  return row ? Number(row.price) || 0 : 0;
}

async function getAccessoryBuyingPriceByName(name) {
  const row = await get(`SELECT buying_price FROM accessories WHERE LOWER(TRIM(name))=LOWER(TRIM(?))`, [name]);
  return row ? Number(row.buying_price) || 0 : 0;
}


function deriveServiceFromItems(items) {
  if (!Array.isArray(items) || items.length === 0) return "not-serviced";
  const delivered = items.filter(i => !!i.delivered).length;
  if (delivered === 0) return "not-serviced";
  if (delivered < items.length) return "partially-serviced";
  return "serviced";
}


function sanitizeItem(i) {
  // id:0 or negative → treat as "no id" so merge uses the name key
  const rawId = Number(i?.id);
  const id = Number.isFinite(rawId) && rawId > 0 ? rawId : undefined;
  const rawStockId = Number(i?.stockSourceId);
  const stockSourceId = Number.isFinite(rawStockId) && rawStockId > 0 ? rawStockId : undefined;

  const unitPrice = Number(i.unitPrice) || 0;
  const qty = Number(i.qty) || 0;
  const discountPct = Math.min(100, Math.max(0, Number(i.discountPct) || 0));
  const lineTotal = Number.isFinite(Number(i.lineTotal)) && Number(i.lineTotal) > 0
    ? Number(i.lineTotal)
    : unitPrice * qty * (1 - discountPct / 100);

  return {
    id,
    name: String(i.name || "").trim(),
    unitPrice,
    qty,
    discountPct,
    lineTotal,
    delivered: !!i.delivered,
    deliveredQty: Number.isFinite(Number(i.deliveredQty)) ? Number(i.deliveredQty) : undefined,
    deliveredAt: i.deliveredAt ? String(i.deliveredAt) : undefined,
    stockSourceId,
    stockSourceName: i.stockSourceName ? String(i.stockSourceName) : undefined,
  };
}

function normalizeName(s = "") {
  return String(s)
    .normalize("NFKC")      // Unicode fold
    .replace(/\s+/g, " ")   // collapse spaces
    .trim()
    .toLowerCase();
}

function dedupeByName(items = []) {
  const byKey = new Map();
  for (const raw of items) {
    const it = sanitizeItem(raw);
    const key = (it.id != null) ? `id:${it.id}` : `name:${normalizeName(it.name)}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, { ...it });
    } else {
      // combine sensibly
      prev.name ||= it.name;
      if (!prev.unitPrice && it.unitPrice) prev.unitPrice = it.unitPrice;
      prev.qty = Math.max(Number(prev.qty)||0, Number(it.qty)||0);
      prev.discountPct = Number.isFinite(Number(it.discountPct)) ? Number(it.discountPct) : (prev.discountPct || 0);
      if (it.delivered && !prev.delivered) {
        prev.delivered = true;
        prev.deliveredAt = prev.deliveredAt || it.deliveredAt || new Date().toISOString();
      }
      // recompute total later
    }
  }
  return Array.from(byKey.values());
}


// Merge by id if present, else by normalized name
function mergeItems(prevItems = [], incomingItems = []) {
  const idx = new Map();

  for (const it0 of prevItems || []) {
    const it = sanitizeItem(it0);
    const key = (it.id != null) ? `id:${it.id}` : `name:${normalizeName(it.name)}`;
    idx.set(key, { ...it });
  }

  for (const in0 of incomingItems || []) {
    const s = sanitizeItem(in0);
    const key = (s.id != null) ? `id:${s.id}` : `name:${normalizeName(s.name)}`;
    const prev = idx.get(key) || {};
    idx.set(key, { ...prev, ...s });
  }

  return Array.from(idx.values());
}



// ---- Stock helpers ----
async function resolveAccessoryRef(id, name) {
  const cleanName = String(name || "").trim();
  const numId = Number(id);

  if (Number.isFinite(numId) && numId > 0) {
    const row = await get(`SELECT id, name, buying_price FROM accessories WHERE id = ?`, [numId]);
    if (row?.name) {
      return {
        accessoryId: Number(row.id),
        name: row.name,
        nameKey: normalizeName(row.name),
        buyingPrice: Number(row.buying_price) || null,
      };
    }
  }

  if (cleanName) {
    const rowByName = await get(
      `SELECT id, name, buying_price FROM accessories WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))`,
      [cleanName]
    );
    if (rowByName?.name) {
      return {
        accessoryId: Number(rowByName.id),
        name: rowByName.name,
        nameKey: normalizeName(rowByName.name),
        buyingPrice: Number(rowByName.buying_price) || null,
      };
    }
    return { accessoryId: null, name: cleanName, nameKey: normalizeName(cleanName), buyingPrice: null };
  }

  return null;
}

async function insertStockMovement({ accessoryId, name, nameKey, qty, unitCost, note, sourceType, sourceRef, actor }) {
  if (!name || !nameKey) return null;
  const delta = Number(qty);
  if (!Number.isFinite(delta) || delta === 0) return null;

  const unit = Number(unitCost);
  const movementCost = Number.isFinite(unit) ? unit : null;

  const result = await run(
    `
      INSERT INTO stock_movements (accessory_id, accessory_name, name_key, qty, unit_cost, note, source_type, source_ref, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      accessoryId || null,
      name,
      nameKey,
      delta,
      movementCost,
      note ? String(note) : null,
      sourceType ? String(sourceType) : null,
      sourceRef ? String(sourceRef) : null,
      actor || null,
    ]
  );

  return await get(
    `
      SELECT id, accessory_id AS accessoryId, accessory_name AS accessoryName, name_key AS nameKey,
             qty, unit_cost AS unitCost, note, source_type AS sourceType, source_ref AS sourceRef,
             created_by AS createdBy, created_at AS createdAt
        FROM stock_movements
       WHERE id = ?
    `,
    [result.id]
  );
}

async function getStockSummary(nameKey) {
  const params = [];
  let where = '';
  if (nameKey) {
    where = 'WHERE name_key = ?';
    params.push(nameKey);
  }

  const rows = await all(
    `
      SELECT name_key AS nameKey,
             MAX(accessory_name) AS name,
             MAX(accessory_id) AS accessoryId,
             SUM(qty) AS stock,
             SUM(CASE WHEN qty > 0 THEN qty ELSE 0 END) AS incoming,
             SUM(CASE WHEN qty < 0 THEN -qty ELSE 0 END) AS outgoing,
             MAX(created_at) AS lastMovementAt
        FROM stock_movements
        ${where}
       GROUP BY name_key
       ORDER BY name
    `,
    params
  );

  const accRows = await all(`SELECT id, name, price, buying_price FROM accessories`);
  const accMap = new Map(accRows.map(r => [normalizeName(r.name), r]));

  return rows.map(r => {
    const meta = accMap.get(r.nameKey) || null;
    return {
      ...r,
      price: meta ? Number(meta.price) || 0 : null,
      buyingPrice: meta ? Number(meta.buying_price) || 0 : null,
    };
  });
}

async function listStockMovements({ limit = 50, nameKey } = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 50, 200));
  const params = [];
  let where = '';
  if (nameKey) {
    where = 'WHERE name_key = ?';
    params.push(nameKey);
  }
  params.push(safeLimit);

  return await all(
    `
      SELECT id, accessory_id AS accessoryId, accessory_name AS accessoryName, name_key AS nameKey,
             qty, unit_cost AS unitCost, note, source_type AS sourceType, source_ref AS sourceRef,
             created_by AS createdBy, created_at AS createdAt
        FROM stock_movements
        ${where}
       ORDER BY id DESC
       LIMIT ?
    `,
    params
  );
}

// ---------- auth routes ----------
app.post('/api/auth/register', async (req, res) => {
  try {
    const { email, password, role } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'email and password required' });
    const chosenRole = ROLES.has(role) ? role : 'primary';
    const hash = await bcrypt.hash(password, 10);
    await run(`INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)`, [email, hash, chosenRole]);
    res.json({ ok: true });
  } catch (e) {
    if (String(e).includes('UNIQUE')) return res.status(409).json({ error: 'Email exists' });
    res.status(500).json({ error: 'Failed to register' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    const user = await get(`SELECT * FROM users WHERE email = ?`, [email]);
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: 'Invalid credentials' });

    const payload = { uid: user.id, email: user.email, role: user.role || 'primary', name: user.email.split('@')[0] };
    const token = signToken(payload);

    res.cookie('token', token, {
      httpOnly: true, sameSite: 'lax', secure: IS_PROD, path: '/', maxAge: 7*24*60*60*1000
    });

    res.json({ user: { id: String(user.id), email: user.email, name: payload.name, role: payload.role }, token });
  } catch {
    res.status(500).json({ error: 'Login failed' });
  }
});

app.get('/api/auth/me', (req, res) => {
  const token = readToken(req);
  if (!token) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const p = jwt.verify(token, JWT_SECRET);
    res.json({ id: String(p.uid), email: p.email, name: p.name, role: p.role });
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('token', { path: '/' });
  res.json({ ok: true });
});

// ---------- order helpers ----------
const toISO = (s) => (typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : new Date().toISOString().slice(0,10));
const toArray = (v) => Array.isArray(v) ? v.filter(Boolean).map(String) : [];

function sumPayments(payments) {
  return (Array.isArray(payments) ? payments : []).reduce((t,p)=> t + (Number(p.amount)||0), 0);
}

function ensureDefaults(o) {
  const payments = Array.isArray(o.payments) ? o.payments.map(p => ({
    amount: Number(p.amount)||0,
    date: p.date ? toISO(p.date) : toISO(new Date().toISOString().slice(0,10)),
    method: p.method ? String(p.method) : undefined,
    note: p.note ? String(p.note) : undefined,
  })) : [];

    const parsedItems = Array.isArray(o.orderedAccessoryItems)
    ? o.orderedAccessoryItems.map(sanitizeItem)
    : [];

  // Keep legacy names but union with item names (never shrink)
  const namesFromItems = parsedItems.map(i => i.name).filter(Boolean);
  const legacyNames = toArray(o.orderedAccessories);
  const names = legacyNames.length
    ? Array.from(new Set([...legacyNames, ...namesFromItems]))
    : namesFromItems;
  const totalAmount = Number.isFinite(Number(o.totalAmount)) ? Number(o.totalAmount)
                       : Number.isFinite(Number(o.paymentAmount)) ? Number(o.paymentAmount)
                       : 0;

  // paidAmount explicit overrides sum(payments) fallback (compat with older data)
  let paidAmount = Number.isFinite(Number(o.paidAmount)) ? Number(o.paidAmount) : sumPayments(payments);
  if (!paidAmount && Number.isFinite(Number(o.paymentAmount))) paidAmount = Number(o.paymentAmount);

  return {
    id: o.id ? String(o.id) : undefined,

    // client/vehicle
    lastName: String(o.lastName || ''),
    firstName: String(o.firstName || ''),
    phoneNumber: String(o.phoneNumber || ''),
    chassisNumber: String(o.chassisNumber || ''),           // optional now
    vehicleModel: String(o.vehicleModel || ''),

    // money
    totalAmount,
    paidAmount,
    paymentDate: toISO(o.paymentDate),                       // legacy field (kept for UI)
    payments,                                                // [{amount,date,method?,note?}]

    // accessories
    orderedAccessories: names,          // <- union, not just legacy
    orderedAccessoryItems: parsedItems, // <- full lines

    observations: String(o.observations || ''),
    remarks: String(o.remarks || ''),

    // statuses
    deliveryStatus: DELIVERY.has(o.deliveryStatus) ? o.deliveryStatus : 'not-delivered',
    serviceStatus:  SERVICE.has(o.serviceStatus)  ? o.serviceStatus  : 'not-serviced',
    appointmentDate:
    (typeof o.appointmentDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.appointmentDate)) ? o.appointmentDate : '',
    deliveryProgramVN: typeof o.deliveryProgramVN === 'string' ? o.deliveryProgramVN : '',
    rdvDateTime: typeof o.rdvDateTime === 'string' ? o.rdvDateTime : '',
    restitutionDateTime: typeof o.restitutionDateTime === 'string' ? o.restitutionDateTime : '',

    // meta
    createdAt: o.createdAt || new Date().toISOString(),
    updatedAt: o.updatedAt || new Date().toISOString(),
    createdBy: typeof o.createdBy === 'string' ? o.createdBy : (o.createdBy?.name || o.createdBy || ''),
    updatedBy: typeof o.updatedBy === 'string' ? o.updatedBy : (o.updatedBy?.name || o.updatedBy || ''),
  };
}

function forCreate(body, user) {
  const base = ensureDefaults(body || {});
  const actor = user?.name || user?.email?.split('@')[0] || 'user';

  // If an initial paymentAmount is present, convert it into a first payment entry.
  const initialPayments = [...(base.payments || [])];
  if (Number.isFinite(Number(body.paymentAmount)) && Number(body.paymentAmount) > 0) {
    initialPayments.push({
      amount: Number(body.paymentAmount),
      date: toISO(body.paymentDate),
      method: body.paymentMethod ? String(body.paymentMethod) : undefined,
      note: 'Paiement initial',
    });
  }

  const paidAmount = sumPayments(initialPayments);
  const items = Array.isArray(base.orderedAccessoryItems) ? base.orderedAccessoryItems.map(sanitizeItem) : [];
  const names = items.length ? items.map(i => i.name) : base.orderedAccessories;
  return {
    ...base,
    orderedAccessoryItems: items,
    orderedAccessories: names,
    payments: initialPayments,
    paidAmount,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    createdBy: base.createdBy || actor,
    updatedBy: actor,
  };
}

const rowToOrder = (row) => {
  const base = ensureDefaults({ id: row.id, ...JSON.parse(row.data) });

  // If old order has only names, synthesize items (no DB write here)
  if ((!base.orderedAccessoryItems || base.orderedAccessoryItems.length === 0) &&
      Array.isArray(base.orderedAccessories) && base.orderedAccessories.length > 0) {
    base.orderedAccessoryItems = base.orderedAccessories.map(n => sanitizeItem({
      name: n, unitPrice: 0, qty: 1, discountPct: 0, lineTotal: 0, delivered: false
    }));
  }

  return base;
};


// ---------- orders routes ----------
app.get('/api/orders', auth, async (req, res) => {
  const rows = await all(`SELECT * FROM orders ORDER BY id DESC`);
  let orders = await Promise.all(rows.map(async r => fillPricesInMemory(rowToOrder(r))));

  const { search, deliveryStatus, serviceStatus } = req.query;
  if (search && String(search).trim()) {
    const q = String(search).toLowerCase();
    orders = orders.filter(o => {
      const fields = [o.lastName,o.firstName,o.phoneNumber,o.chassisNumber,o.vehicleModel,...o.orderedAccessories]
        .filter(Boolean).map(x => String(x).toLowerCase());
      return fields.some(f => f.includes(q));
    });
  }
  if (deliveryStatus && deliveryStatus !== 'all') orders = orders.filter(o => o.deliveryStatus === deliveryStatus);
  if (serviceStatus && serviceStatus !== 'all')   orders = orders.filter(o => o.serviceStatus === serviceStatus);

  res.json(orders);
});

app.get('/api/orders/:id', auth, async (req, res) => {
  const row = await get(`SELECT * FROM orders WHERE id = ?`, [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Not found' });
  const order = await fillPricesInMemory(rowToOrder(row));
  res.json(order);
});

async function fillPricesInMemory(order) {
  if (!Array.isArray(order.orderedAccessoryItems)) return order;

  // collapse ghosts first
  order.orderedAccessoryItems = dedupeByName(order.orderedAccessoryItems);

  for (const it of order.orderedAccessoryItems) {
    if ((Number(it.unitPrice) || 0) <= 0 && it.name) {
      const pu = await getAccessoryPriceByName(it.name);
      it.unitPrice = pu;
    }
    const d = Math.min(100, Math.max(0, Number(it.discountPct) || 0));
    const qty = Number(it.qty) || 0;
    const pu = Number(it.unitPrice) || 0;
    it.lineTotal = pu * qty * (1 - d / 100);
  }
  return order;
}


async function migrateOnStartupIfEnabled() {
  if (process.env.MIGRATE_ORDERS_ON_START !== '1') return;
  const tokenUser = { name: 'startup-migrator', role: 'primary' };
  const rows = await all(`SELECT * FROM orders ORDER BY id ASC`);
  for (const row of rows) {
    const current = rowToOrder(row);
    if (Array.isArray(current.orderedAccessoryItems) && current.orderedAccessoryItems.length > 0) continue;
    if (!Array.isArray(current.orderedAccessories) || current.orderedAccessories.length === 0) continue;

    let items = current.orderedAccessories.map(n => sanitizeItem({
      name: n, unitPrice: 0, qty: 1, discountPct: 0, lineTotal: 0, delivered: false
    }));
    for (const it of items) {
      if ((Number(it.unitPrice) || 0) <= 0 && it.name) {
        const pu = await getAccessoryPriceByName(it.name);
        it.unitPrice = pu;
        const d = Math.min(100, Math.max(0, Number(it.discountPct) || 0));
        const qty = Number(it.qty) || 0;
        it.lineTotal = pu * qty * (1 - d / 100);
      }
    }

    const namesUnion = Array.from(new Set([
      ...((current.orderedAccessories || []).filter(Boolean)),
      ...items.map(i => i.name).filter(Boolean),
    ]));

    const next = {
      ...current,
      orderedAccessoryItems: items,
      orderedAccessories: namesUnion,
      serviceStatus: deriveServiceFromItems(items),
      updatedAt: new Date().toISOString(),
      updatedBy: tokenUser.name,
    };
    await run(`UPDATE orders SET data = ?, updated_at = datetime('now') WHERE id = ?`,
      [JSON.stringify(next), row.id]);
  }
}

migrateOnStartupIfEnabled().catch(console.error);


// create (VIN/chassis optional)
app.post('/api/orders', auth, allowRoles('primary','primary-lite'), async (req, res) => {
  const data = forCreate(req.body, req.user);

  // required (chassisNumber removed)
  const required = [data.lastName, data.firstName, data.phoneNumber, data.vehicleModel, data.paymentDate];
  if (required.some(v => !String(v).trim())) return res.status(400).json({ error: 'Missing required fields' });

  const result = await run(`INSERT INTO orders (data) VALUES (?)`, [JSON.stringify(data)]);
  const row = await get(`SELECT * FROM orders WHERE id = ?`, [result.id]);
  res.status(201).json(rowToOrder(row));
});

// update core (PRIMARY)
// ✅ Allow BOTH primary & secondary to persist service/accessory edits
app.patch('/api/orders/:id/service', auth, allowRoles('primary','secondary'), async (req, res) => {
  const row = await get(`SELECT * FROM orders WHERE id = ?`, [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Not found' });

  const current = rowToOrder(row);
  const actor = req.user?.name || req.user?.email?.split('@')[0] || 'user';
  const role  = req.user?.role || 'secondary';
  const isPrimary   = role === 'primary';
  const isSecondary = role === 'secondary';

  // ---- helpers ----
  const normName = s => String(s || '').trim().replace(/\s+/g,' ').toLowerCase();

  const sanitizeItem = (i) => {
    const d = Math.min(100, Math.max(0, Number(i?.discountPct) || 0));
    const qty = Math.max(0, Number(i?.qty) || 0);
    const pu  = Math.max(0, Number(i?.unitPrice) || 0);
    const base = {
      id: Number(i?.id) > 0 ? Number(i.id) : undefined,
      name: String(i?.name || '').trim(),
      unitPrice: pu,
      qty,
      discountPct: d,
      delivered: !!i?.delivered,
      deliveredAt: i?.deliveredAt ? String(i.deliveredAt) : undefined,
    };
    if (i?.stockSourceId) base.stockSourceId = Number(i.stockSourceId) || undefined;
    if (i?.stockSourceName) base.stockSourceName = String(i.stockSourceName);
    return { ...base, lineTotal: pu * qty * (1 - d/100) };
  };

  const dedupeByKey = (arr) => {
    const seen = new Set();
    const out = [];
    for (const it of arr) {
      const key = it.id ? `id:${it.id}` : `name:${normName(it.name)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(it);
    }
    return out;
  };

  // merge base + incoming:
  //  - match by id (>0) else by normalized name
  //  - primary: preserve delivered flags from base; DO NOT re-add removed non-delivered base lines
  //  - secondary: never shrink (keep all base)
  const mergeItems = (base, incoming, { preserveDelivered, keepMissingBase }) => {
    const byId = new Map();
    const byName = new Map();
    base.forEach(b => {
      if (b.id) byId.set(b.id, b);
      byName.set(normName(b.name), b);
    });

    const takenKeys = new Set();
    const merged = (incoming || []).map(inc0 => {
      const inc = sanitizeItem(inc0);
      // if preserving delivered, ignore delivered fields coming from client
      const incClean = preserveDelivered ? { ...inc, delivered: undefined, deliveredAt: undefined } : inc;

      let match = null;
      if (incClean.id && byId.has(incClean.id)) match = byId.get(incClean.id);
      else if (byName.has(normName(incClean.name))) match = byName.get(normName(incClean.name));

      if (match) {
        const delivered   = preserveDelivered ? match.delivered   : incClean.delivered;
        const deliveredAt = preserveDelivered ? match.deliveredAt : incClean.deliveredAt;
        const lineTotal   = (incClean.unitPrice) * (incClean.qty) * (1 - incClean.discountPct/100);
        const key = match.id ? `id:${match.id}` : `name:${normName(match.name)}`;
        takenKeys.add(key);
        return sanitizeItem({ ...match, ...incClean, delivered, deliveredAt, lineTotal });
      } else {
        const lineTotal = incClean.unitPrice * incClean.qty * (1 - incClean.discountPct/100);
        return sanitizeItem({ ...incClean, lineTotal });
      }
    });

    // keep base lines not present in incoming based on policy
    base.forEach(b => {
      const key = b.id ? `id:${b.id}` : `name:${normName(b.name)}`;
      if (takenKeys.has(key)) return;
      if (keepMissingBase === 'all') {
        merged.push(sanitizeItem(b));
      } else if (keepMissingBase === 'delivered-only') {
        if (b.delivered) merged.push(sanitizeItem(b)); // keep delivered; drop non-delivered (user removed them)
      } // 'none' would drop all unmatched (unused here)
    });

    return dedupeByKey(merged);
  };

  const deriveServiceFromItems = (items) => {
    if (!Array.isArray(items) || items.length === 0) return 'not-serviced';
    const delivered = items.filter(i => i.delivered).length;
    if (delivered === 0) return 'not-serviced';
    if (delivered < items.length) return 'partially-serviced';
    return 'serviced';
  };

  async function getAccessoryPriceByName(name) {
    const r = await get(`SELECT price FROM accessories WHERE LOWER(TRIM(name)) = LOWER(TRIM(?))`, [name]);
    return r ? (Number(r.price) || 0) : 0;
  }

  // ---- 1) Base list (rich items or legacy names) ----
  let baseItems = Array.isArray(current.orderedAccessoryItems) && current.orderedAccessoryItems.length
    ? current.orderedAccessoryItems.map(sanitizeItem)
    : (Array.isArray(current.orderedAccessories) ? current.orderedAccessories : []).map(n =>
        sanitizeItem({
          name: String(n || '').trim(),
          unitPrice: 0,
          qty: 1,
          discountPct: 0,
          delivered: false,
        })
      );

  // ---- 2) Merge with incoming ----
  let mergedItems = baseItems;
  if (Array.isArray(req.body?.orderedAccessoryItems)) {
    const incoming = (req.body.orderedAccessoryItems || []).map(it => ({
      ...it,
      id: (Number(it?.id) > 0 ? Number(it.id) : undefined),
    }));
    mergedItems = mergeItems(baseItems, incoming, {
      preserveDelivered: isPrimary,                       // ignore client's delivered flags on primary
      keepMissingBase: isPrimary ? 'delivered-only' : 'all', // primary can remove non-delivered lines
    });
  }

  // ---- 3) Fill missing prices & recompute totals once ----
  for (let k = 0; k < mergedItems.length; k++) {
    const it = mergedItems[k];
    if ((Number(it.unitPrice) || 0) <= 0 && it.name) {
      it.unitPrice = await getAccessoryPriceByName(it.name);
    }
    const d = Math.min(100, Math.max(0, Number(it.discountPct) || 0));
    const qty = Math.max(0, Number(it.qty) || 0);
    const pu  = Math.max(0, Number(it.unitPrice) || 0);
    it.lineTotal = pu * qty * (1 - d / 100);
  }

  // ---- 3bis) Compute stock adjustments (delivered delta) ----
  const deliveredQtyOf = (item) => {
    if (!item?.delivered) return 0;
    const dq = Number(item?.deliveredQty);
    if (Number.isFinite(dq) && dq >= 0) return dq;
    return Math.max(0, Number(item?.qty) || 0);
  };

  const keyOf = (item) => item?.id ? `id:${item.id}` : `name:${normName(item?.name)}`;
  const prevDelivered = new Map();
  baseItems.forEach(it => {
    const k = keyOf(it);
    const qty = deliveredQtyOf(it);
    prevDelivered.set(k, (prevDelivered.get(k) || 0) + qty);
  });
  const nextDelivered = new Map();
  mergedItems.forEach(it => {
    const k = keyOf(it);
    const qty = deliveredQtyOf(it);
    nextDelivered.set(k, (nextDelivered.get(k) || 0) + qty);
  });

  const rawStockMoves = [];
  const unionKeys = new Set([...prevDelivered.keys(), ...nextDelivered.keys()]);
  const itemByKey = new Map();
  mergedItems.forEach(it => itemByKey.set(keyOf(it), it));
  baseItems.forEach(it => { const k = keyOf(it); if (!itemByKey.has(k)) itemByKey.set(k, it); });

  for (const key of unionKeys) {
    const before = prevDelivered.get(key) || 0;
    const after = nextDelivered.get(key) || 0;
    const deltaDelivered = after - before;
    if (!deltaDelivered) continue;
    rawStockMoves.push({ deltaDelivered, item: itemByKey.get(key) });
  }

  const resolvedStockMoves = [];
  for (const move of rawStockMoves) {
    const hasStockOverride = !!(move.item?.stockSourceId || move.item?.stockSourceName);
    const sourceId = hasStockOverride ? move.item?.stockSourceId : move.item?.id;
    const sourceName = hasStockOverride ? move.item?.stockSourceName : move.item?.name;
    const ref = await resolveAccessoryRef(sourceId, sourceName);
    if (!ref || !ref.nameKey) continue;
    const qtyDelta = -move.deltaDelivered; // delivered -> stock out; undo -> stock in
    if (!qtyDelta) continue;
    resolvedStockMoves.push({
      ...ref,
      qty: qtyDelta,
      sourceType: 'order-delivery',
      sourceRef: String(req.params.id),
      note: `Maj accessoires commande ${req.params.id}`,
    });
  }

  const accessoriesTotal = mergedItems.reduce(
    (sum, it) => sum + (Number(it.lineTotal) || 0),
    0
  );

  // ---- 4) Service status ----
  const SERVICE = new Set(['not-serviced','partially-serviced','serviced']);
  const nextService = (isSecondary && SERVICE.has(req.body?.serviceStatus))
    ? req.body.serviceStatus
    : deriveServiceFromItems(mergedItems);

  // ---- 5) Legacy names union (keep compatible) ----
  const namesUnion = Array.from(new Set([
    ...((current.orderedAccessories || []).filter(Boolean)),
    ...((mergedItems || []).map(i => i.name).filter(Boolean)),
  ]));

  // ---- 6) Save ----
  const next = {
    ...current,
    serviceStatus: nextService,
    rdvDateTime: typeof req.body?.rdvDateTime === 'string' ? req.body.rdvDateTime : current.rdvDateTime,
    restitutionDateTime: typeof req.body?.restitutionDateTime === 'string'
      ? req.body.restitutionDateTime
      : current.restitutionDateTime,
    observations: typeof req.body?.observations === 'string' ? req.body.observations : current.observations,
    remarks: typeof req.body?.remarks === 'string' ? req.body.remarks : current.remarks,
    orderedAccessoryItems: mergedItems,
    orderedAccessories: namesUnion,
    totalAmount: accessoriesTotal,
    updatedAt: new Date().toISOString(),
    updatedBy: actor,
  };

  try {
    await run('BEGIN');

    await run(
      `UPDATE orders SET data = ?, updated_at = datetime('now') WHERE id = ?`,
      [JSON.stringify(next), req.params.id]
    );

    for (const mv of resolvedStockMoves) {
      await insertStockMovement({ ...mv, actor });
    }

    await run('COMMIT');
  } catch (e) {
    await run('ROLLBACK');
    console.error('Failed to update order/service', e);
    return res.status(500).json({ error: 'Failed to update order' });
  }

  const out = await get(`SELECT * FROM orders WHERE id = ?`, [req.params.id]);
  res.json(rowToOrder(out));
});





// update SERVICE (SECONDARY or PRIMARY) — delivery only by PRIMARY
app.patch('/api/orders/:id/delivery', auth, allowRoles('primary'), async (req, res) => {
  const row = await get(`SELECT * FROM orders WHERE id = ?`, [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Not found' });

  const current = rowToOrder(row);
  const DELIVERY = new Set(['not-delivered','in-park','delivered']);
  if (!DELIVERY.has(req.body?.deliveryStatus)) {
    return res.status(400).json({ error: 'Invalid deliveryStatus' });
  }

  const actor = req.user?.name || req.user?.email?.split('@')[0] || 'user';

  const next = {
    ...current,
    deliveryStatus: req.body.deliveryStatus,

    // allow primary to set/modify VIN when declaring delivery
    chassisNumber: typeof req.body?.chassisNumber === 'string'
      ? req.body.chassisNumber.trim()
      : current.chassisNumber,

    // NEW: Programme de livraison VN (store raw datetime-local string)
    deliveryProgramVN: typeof req.body?.deliveryProgramVN === 'string'
      ? req.body.deliveryProgramVN
      : current.deliveryProgramVN,

    //  Date de livraison (optional, YYYY-MM-DD)
    appointmentDate: typeof req.body?.appointmentDate === 'string'
      ? req.body.appointmentDate
      : current.appointmentDate,

    updatedAt: new Date().toISOString(),
    updatedBy: actor,
  };

  await run(`UPDATE orders SET data = ?, updated_at = datetime('now') WHERE id = ?`,
    [JSON.stringify(next), req.params.id]);
  const out = await get(`SELECT * FROM orders WHERE id = ?`, [req.params.id]);
  res.json(rowToOrder(out));
});


// add a PAYMENT (PRIMARY)  ---- NEW ----
app.post('/api/orders/:id/payments', auth, allowRoles('primary','primary-lite'), async (req, res) => {
  const row = await get(`SELECT * FROM orders WHERE id = ?`, [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Not found' });

  const current = rowToOrder(row);
  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'Invalid amount' });

  const payment = {
    amount,
    date: req.body?.date ? toISO(req.body.date) : toISO(new Date().toISOString().slice(0,10)),
    method: req.body?.method ? String(req.body.method) : undefined,
    note: req.body?.note ? String(req.body.note) : undefined,
  };

  const payments = [...(current.payments || []), payment];
  const paidAmount = sumPayments(payments);
  const actor = req.user?.name || req.user?.email?.split('@')[0] || 'user';

  const next = {
    ...current,
    payments,
    paidAmount,
    updatedAt: new Date().toISOString(),
    updatedBy: actor,
  };

  await run(`UPDATE orders SET data = ?, updated_at = datetime('now') WHERE id = ?`, [JSON.stringify(next), req.params.id]);
  const out = await get(`SELECT * FROM orders WHERE id = ?`, [req.params.id]);
  res.json(rowToOrder(out));
});

// delete (PRIMARY)
app.delete('/api/orders/:id', auth, allowRoles('primary'), async (req, res) => {
  await run(`DELETE FROM orders WHERE id = ?`, [req.params.id]);
  res.status(204).end();
});


// ---------- accessories routes ----------
app.get('/api/accessories', auth, async (req, res) => {
  const includeHidden = String(req.query?.includeHidden || '0') === '1';
  const rows = await all(`
    SELECT id, name, price, buying_price AS buyingPrice, COALESCE(is_hidden,0) AS isHidden
      FROM accessories
      ${includeHidden ? '' : 'WHERE COALESCE(is_hidden,0) = 0'}
     ORDER BY name ASC
  `);
  res.json(rows);
});

app.post('/api/accessories', auth, allowRoles('primary'), async (req, res) => {
  const { name, price, buyingPrice, isHidden } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'name required' });

  try {
    const result = await run(
      `INSERT INTO accessories (name, price, buying_price, is_hidden) VALUES (?, ?, ?, COALESCE(?,0))`,
      [String(name).trim(), Number(price) || null, Number(buyingPrice) || null, Number(isHidden) ? 1 : 0]
    );
    const row = await get(`
      SELECT id, name, price, buying_price AS buyingPrice, COALESCE(is_hidden,0) AS isHidden
        FROM accessories WHERE id = ?`, [result.id]);
    return res.status(201).json(row);
  } catch (e) {
    if (String(e).includes('UNIQUE')) {
      await run(
        `UPDATE accessories SET 
            price = COALESCE(?, price), 
            buying_price = COALESCE(?, buying_price),
            is_hidden = COALESCE(?, is_hidden)
         WHERE name = ?`,
        [Number(price) || null, Number(buyingPrice) || null, (isHidden==null ? null : (Number(isHidden)?1:0)), String(name).trim()]
      );
      const row = await get(`
        SELECT id, name, price, buying_price AS buyingPrice, COALESCE(is_hidden,0) AS isHidden
          FROM accessories WHERE name = ?`, [String(name).trim()]);
      return res.status(200).json(row);
    }
    return res.status(500).json({ error: 'Failed to upsert accessory' });
  }
});

app.patch('/api/accessories/:id', auth, allowRoles('primary'), async (req, res) => {
  const fields = [];
  const params = [];
  if (req.body?.price != null) { fields.push('price = ?'); params.push(Number(req.body.price) || null); }
  if (req.body?.buyingPrice != null) { fields.push('buying_price = ?'); params.push(Number(req.body.buyingPrice) || null); }
  if (req.body?.isHidden != null) { fields.push('is_hidden = ?'); params.push(Number(req.body.isHidden) ? 1 : 0); }
  if (!fields.length) return res.status(400).json({ error: 'No fields' });
  params.push(req.params.id);
  await run(`UPDATE accessories SET ${fields.join(', ')} WHERE id = ?`, params);
  const row = await get(`
    SELECT id, name, price, buying_price AS buyingPrice, COALESCE(is_hidden,0) AS isHidden
      FROM accessories WHERE id = ?`, [req.params.id]);
  res.json(row);
});

// ---------- stock routes ----------
app.get('/api/stock', auth, allowRoles('primary','secondary','primary-lite'), async (_req, res) => {
  try {
    const rows = await getStockSummary();
    res.json(rows);
  } catch (e) {
    console.error('Failed to load stock summary', e);
    res.status(500).json({ error: 'Failed to load stock' });
  }
});

app.get('/api/stock/movements', auth, allowRoles('primary','secondary','primary-lite'), async (req, res) => {
  try {
    const limit = req.query?.limit ? Number(req.query.limit) : undefined;
    const nameKey = typeof req.query?.nameKey === 'string' ? req.query.nameKey : undefined;
    const rows = await listStockMovements({ limit, nameKey });
    res.json(rows);
  } catch (e) {
    console.error('Failed to load stock movements', e);
    res.status(500).json({ error: 'Failed to load stock movements' });
  }
});

// Manual stock IN (secondary + primary)
app.post('/api/stock', auth, allowRoles('primary','secondary'), async (req, res) => {
  try {
    const { accessoryId, accessoryName, qty, unitCost, note } = req.body || {};
    const q = Number(qty);
    if (!Number.isFinite(q) || q <= 0) return res.status(400).json({ error: 'Quantite invalide' });

    const ref = await resolveAccessoryRef(accessoryId, accessoryName);
    if (!ref || !ref.name) return res.status(400).json({ error: 'Accessoire requis' });

    const actor = req.user?.name || req.user?.email?.split('@')[0] || 'user';
    const movement = await insertStockMovement({
      ...ref,
      qty: q,
      unitCost: Number.isFinite(Number(unitCost)) ? Number(unitCost) : null,
      note: note ? String(note) : null,
      sourceType: 'manual-in',
      sourceRef: req.user?.uid ? `user:${req.user.uid}` : undefined,
      actor,
    });

    const summary = await getStockSummary(ref.nameKey);
    const stockRow = Array.isArray(summary) ? summary[0] : summary;

    res.status(201).json({ movement, stock: stockRow?.stock ?? null });
  } catch (e) {
    console.error('Failed to add stock', e);
    res.status(500).json({ error: 'Failed to add stock entry' });
  }
});

// GET /api/accounting/summary?from=YYYY-MM-DD&to=YYYY-MM-DD&status=all|open|delivered
app.get('/api/accounting/summary', auth, allowRoles('primary','secondary'), async (req, res) => {
  const { from, to, status = 'all' } = req.query;

  // 1) Load all orders (date filters if provided)
  let rows = [];
  if (from && to) {
    rows = await all(`SELECT * FROM orders WHERE DATE(created_at) BETWEEN DATE(?) AND DATE(?) ORDER BY id DESC`, [from, to]);
  } else if (from) {
    rows = await all(`SELECT * FROM orders WHERE DATE(created_at) >= DATE(?) ORDER BY id DESC`, [from]);
  } else if (to) {
    rows = await all(`SELECT * FROM orders WHERE DATE(created_at) <= DATE(?) ORDER BY id DESC`, [to]);
  } else {
    rows = await all(`SELECT * FROM orders ORDER BY id DESC`);
  }

  // 2) Preload accessories (price/buy) and stock summary
  const accRows = await all(`SELECT id, name, price, buying_price FROM accessories`);
  const norm = s => String(s || '').trim().toLowerCase();
  const accById = new Map(accRows.map(r => [Number(r.id), { sell: Number(r.price) || 0, buy: Number(r.buying_price) || 0, name: r.name }]));
  const accByName = new Map(accRows.map(r => [norm(r.name), { sell: Number(r.price) || 0, buy: Number(r.buying_price) || 0, id: Number(r.id) || null }]));

  const stockRows = await getStockSummary();
  // stock map tracks remaining stock during consumption
  const stockById = new Map();
  const stockByName = new Map();
  (stockRows || []).forEach(r => {
    const remain = Math.max(0, Number(r.stock) || 0); // ignore negatives
    if (r.accessoryId) stockById.set(Number(r.accessoryId), { ...r, remaining: remain });
    if (r.nameKey) stockByName.set(norm(r.nameKey), { ...r, remaining: remain });
  });

  // 3) Walk items
  let ordersCount = 0;
  let itemsCount = 0;       // ordered qty
  let salesTotal = 0;       // on ordered qty
  let cogsTotal  = 0;       // only on qty that exceeds stock

  const byAccessory = new Map(); // key -> aggregate

  for (const r of rows) {
    const order = JSON.parse(r.data);
    const items = Array.isArray(order.orderedAccessoryItems) ? order.orderedAccessoryItems : [];
    const filtered = status === 'open'
      ? items.filter(i => !i.delivered)
      : status === 'delivered'
      ? items.filter(i => i.delivered)
      : items;

    if (!filtered.length) continue;
    ordersCount++;

    for (const it of filtered) {
      const qtyOrdered = Number(it.qty) || 0;
      if (!qtyOrdered) continue;

      const nameKey = norm(it.name);
      const accMeta = (it.id && accById.get(Number(it.id))) || accByName.get(nameKey) || { sell: Number(it.unitPrice) || 0, buy: 0 };
      const sell = Number(it.unitPrice) || accMeta.sell || 0;  // prefer order price if set
      const buy  = accMeta.buy || 0;                           // from accessories.buying_price

      // stock lookup (id first, then name)
      const stockRow = (it.id && stockById.get(Number(it.id))) || stockByName.get(nameKey) || null;
      const stockBefore = stockRow ? Math.max(0, Number(stockRow.remaining) || 0) : 0;
      const stockUse = Math.min(stockBefore, qtyOrdered);
      const pending = Math.max(0, qtyOrdered - stockUse); // qty that needs purchasing

      if (stockRow) stockRow.remaining = Math.max(0, stockBefore - stockUse);

      const lineSales = qtyOrdered * sell * (1 - (Number(it.discountPct) || 0)/100);
      const lineCOGS  = pending * buy; // only what we need to buy

      salesTotal += lineSales;
      cogsTotal  += lineCOGS;
      itemsCount += qtyOrdered;

      const key = nameKey || (accMeta.name ? norm(accMeta.name) : `id:${it.id || it.name}`);
      const prev = byAccessory.get(key) || {
        id: accMeta.id || (it.id ? Number(it.id) : undefined),
        name: accMeta.name || it.name,
        qtyOrdered: 0,
        pendingQty: 0,
        stockAvailable: stockBefore,
        sales: 0,
        cogs: 0,
        buy,
        sell,
      };

      // keep highest observed stockAvailable (before consumption of first line)
      if (prev.stockAvailable == null || prev.stockAvailable < stockBefore) prev.stockAvailable = stockBefore;

      prev.qtyOrdered += qtyOrdered;
      prev.pendingQty += pending;
      prev.sales      += lineSales;
      prev.cogs       += lineCOGS;
      prev.buy         = buy;
      prev.sell        = sell;

      byAccessory.set(key, prev);
    }
  }

  const profit = salesTotal - cogsTotal;
  const marginPct = salesTotal > 0 ? (profit / salesTotal) * 100 : 0;

  res.json({
    filters: { from, to, status },
    totals: { ordersCount, itemsCount, salesTotal, cogsTotal, profit, marginPct, requiredCash: cogsTotal },
    items: Array.from(byAccessory.values())
      .sort((a,b) => b.sales - a.sales)
  });
});


// health
app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`API listening on http://localhost:${PORT}`);
  console.log(`DB at ${path.resolve(DB_PATH)}`);
});
