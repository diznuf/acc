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
const ExcelJS = require('exceljs');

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

// ---------- auth helpers (capabilities + roles) ----------
const SUPER_ADMIN = 'super-admin';
const ACCOUNTING_FINANCIALS = 'accounting:financials';
const ACCOUNTING_PROFIT = 'accounting:profit';
const KPI_VIEW = 'kpi:view';
const KPI_FINANCIALS = 'kpi:financials';
const KPI_PROFIT = 'kpi:profit';
const ALLOWED_CAPS = new Set([
  'orders:read',
  'orders:create',
  'orders:edit-items',
  'orders:edit-rdv',
  'orders:mark-delivered',
  'orders:edit-service-status',
  'orders:edit-delivery',
  'orders:delete',
  'orders:archive',
  'payments:add',
  'payments:edit',
  'stock:read',
  'stock:write',
  'accounting:read',
  ACCOUNTING_FINANCIALS,
  ACCOUNTING_PROFIT,
  KPI_VIEW,
  KPI_FINANCIALS,
  KPI_PROFIT,
  'accessories:write',
  'users:manage',
  'roles:manage',
]);

const DEFAULT_ROLE_CAPS = {
  [SUPER_ADMIN]: Array.from(ALLOWED_CAPS),
  'primary': [
    'orders:read',
    'orders:create',
    'orders:edit-items',
    'orders:mark-delivered',
    'orders:edit-service-status',
    'orders:edit-delivery',
    'orders:delete',
    'orders:archive',
    'payments:add',
    'stock:read',
    'stock:write',
    'accounting:read',
    ACCOUNTING_FINANCIALS,
    ACCOUNTING_PROFIT,
    KPI_VIEW,
    KPI_FINANCIALS,
    KPI_PROFIT,
    'accessories:write',
  ],
  'primary-lite': [
    'orders:read',
    'orders:create',
    'payments:add',
    'orders:edit-items',
    'stock:read',
    KPI_VIEW,
  ],
  'secondary': [
    'orders:read',
    'orders:mark-delivered',
    'orders:edit-service-status',
    'stock:read',
    'stock:write',
    'accounting:read',
    ACCOUNTING_FINANCIALS,
    KPI_VIEW,
    KPI_FINANCIALS,
  ],
};

const ROLES = new Set(['primary','primary-lite','secondary', SUPER_ADMIN]);
const PRIMARY_LIKE = new Set(['primary','primary-lite', SUPER_ADMIN]);
const DELIVERY = new Set(['not-delivered','in-park','delivered']);
const SERVICE  = new Set(['not-serviced','partially-serviced','serviced']);

const normalizeCaps = (arr) => {
  if (!Array.isArray(arr)) return [];
  const uniq = new Set();
  arr.forEach(c => {
    const s = String(c || '').trim();
    if (s && ALLOWED_CAPS.has(s)) uniq.add(s);
  });
  return Array.from(uniq);
};

const displayNameFromLogin = (login) => {
  const raw = String(login || '').trim();
  if (!raw) return 'user';
  if (raw.includes('@')) return raw.split('@')[0] || raw;
  return raw;
};

const actorFromUser = (user) => displayNameFromLogin(user?.name || user?.login || user?.email);

const parsePermissions = (raw) => {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
};

const serializePermissions = (value) => {
  if (!Array.isArray(value)) return null;
  const uniq = Array.from(new Set(value.map(v => String(v))));
  return JSON.stringify(uniq);
};

const safeUserFromRow = (row) => ({
  id: String(row.id),
  username: row.email,
  email: row.email, // backwards compatibility
  role: row.role || 'primary',
  createdAt: row.created_at,
  permissions: parsePermissions(row.permissions),
});

async function getRoleCapabilities(roleName) {
  if (!roleName) return [];
  const row = await get(`SELECT capabilities FROM roles WHERE name = ?`, [roleName]);
  if (row?.capabilities) {
    try { return normalizeCaps(JSON.parse(row.capabilities)); }
    catch { /* fall through */ }
  }
  const defaults = DEFAULT_ROLE_CAPS[roleName];
  return normalizeCaps(defaults || []);
}

async function computeUserCapabilities(userRow) {
  const roleCaps = await getRoleCapabilities(userRow?.role || 'primary');
  const userPerms = parsePermissions(userRow?.permissions);
  return normalizeCaps([...(roleCaps || []), ...(userPerms || [])]);
}

async function normalizeRoleName(role) {
  const name = String(role || '').trim();
  if (!name) return 'primary';
  // Accept dynamic roles stored in DB
  const row = await get(`SELECT name FROM roles WHERE name = ?`, [name]);
  if (row?.name) return row.name;
  // Fallback to built-in roles
  if (ROLES.has(name)) return name;
  return null;
}

const requireCap = (...caps) => async (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  if (!Array.isArray(req.user.capabilities) || req.user.capabilities.length === 0) {
    await hydrateUserCapabilities(req);
  }
  if (req.user.role === SUPER_ADMIN) return next();
  const needed = caps.filter(Boolean);
  const userCaps = Array.isArray(req.user.capabilities) ? req.user.capabilities : [];
  if (!needed.length) return next();
  const ok = needed.some(c => userCaps.includes(c));
  if (!ok) return res.status(403).json({ error: 'Forbidden' });
  next();
};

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
      permissions TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    )
  `);

  // Roles (flexible capability sets)
  db.run(`
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      label TEXT,
      capabilities TEXT NOT NULL DEFAULT '[]',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT
    )
  `);

  // Orders
  db.run(`
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      data TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT,
      archived INTEGER DEFAULT 0,
      archived_at TEXT,
      archived_by TEXT
    )
  `);

  // --- Migration: add archive columns to orders (idempotent) ---
  db.all(`PRAGMA table_info(orders)`, (err, cols) => {
    if (err) {
      console.error('PRAGMA table_info(orders) failed:', err);
      return;
    }
    const hasArchived = Array.isArray(cols) && cols.some(c => c.name === 'archived');
    const hasArchivedAt = Array.isArray(cols) && cols.some(c => c.name === 'archived_at');
    const hasArchivedBy = Array.isArray(cols) && cols.some(c => c.name === 'archived_by');
    if (!hasArchived) {
      db.run(`ALTER TABLE orders ADD COLUMN archived INTEGER DEFAULT 0`, (e) => {
        if (e) console.error('ALTER TABLE orders ADD COLUMN archived failed:', e);
      });
    }
    if (!hasArchivedAt) {
      db.run(`ALTER TABLE orders ADD COLUMN archived_at TEXT`, (e) => {
        if (e) console.error('ALTER TABLE orders ADD COLUMN archived_at failed:', e);
      });
    }
    if (!hasArchivedBy) {
      db.run(`ALTER TABLE orders ADD COLUMN archived_by TEXT`, (e) => {
        if (e) console.error('ALTER TABLE orders ADD COLUMN archived_by failed:', e);
      });
    }
  });

  // Useful indexes for date-filtered KPI/analytics queries
  db.run(`CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_orders_archived_created_at ON orders(archived, created_at)`);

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

  // --- Migration: add permissions column to users (for per-user feature flags) ---
  db.all(`PRAGMA table_info(users)`, (err, cols) => {
    if (err) {
      console.error('PRAGMA table_info(users) failed:', err);
      return;
    }
    const hasPermissions = Array.isArray(cols) && cols.some(c => c.name === 'permissions');
    if (!hasPermissions) {
      db.run(`ALTER TABLE users ADD COLUMN permissions TEXT`, (e) => {
        if (e) console.error('ALTER TABLE users ADD COLUMN permissions failed:', e);
      });
    }
  });

  // --- Seed default roles with capabilities (idempotent) ---
  const seedRoles = () => {
    Object.entries(DEFAULT_ROLE_CAPS).forEach(([name, caps]) => {
      const label = name === SUPER_ADMIN ? 'Super Admin' : name;
      const capsJson = JSON.stringify(normalizeCaps(caps));
      db.run(
        `
          INSERT INTO roles (name, label, capabilities)
          VALUES (?, ?, ?)
          ON CONFLICT(name) DO UPDATE SET
            label = excluded.label,
            capabilities = excluded.capabilities,
            updated_at = datetime('now')
        `,
        [name, label, capsJson],
        (e) => e && console.error('Seed role failed:', name, e)
      );
    });
  };
  seedRoles();

  // --- Seed a default super admin (idempotent, does not override existing password) ---
  const seedAdminLogin = process.env.SUPER_ADMIN_USER || 'admin';
  const seedAdminPass  = process.env.SUPER_ADMIN_PASS || 'dizz';
  try {
    const hash = bcrypt.hashSync(seedAdminPass, 10);
    db.run(
      `
        INSERT INTO users (email, password_hash, role, permissions)
        VALUES (?, ?, 'super-admin', '[]')
        ON CONFLICT(email) DO UPDATE SET
          role = 'super-admin',
          password_hash = excluded.password_hash
      `,
      [seedAdminLogin, hash],
      (e) => e && console.error('Seed super admin failed:', e)
    );
  } catch (e) {
    console.error('Seeding super admin failed:', e);
  }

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

const signToken = (p) => jwt.sign(p, JWT_SECRET, { expiresIn: '7d' });
const readToken = (req) => {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7);
  return req.cookies?.token || null;
};
async function hydrateUserCapabilities(req) {
  if (!req.user || (Array.isArray(req.user.capabilities) && req.user.capabilities.length)) return;
  const uid = req.user.uid || req.user.id;
  if (!uid) return;
  try {
    const row = await get(`SELECT id, email, role, permissions FROM users WHERE id = ?`, [uid]);
    if (row) {
      req.user.role = row.role || req.user.role;
      req.user.permissions = parsePermissions(row.permissions);
      req.user.capabilities = await computeUserCapabilities(row);
    }
  } catch (e) {
    console.error('Failed to hydrate user capabilities', e);
  }
}
async function auth(req, res, next) {
  const token = readToken(req);
  if (!token) return res.status(401).json({ error: 'Missing token' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    await hydrateUserCapabilities(req);
    next();
  }
  catch {
    return res.status(401).json({ error: 'Invalid token' });
  }
}
const allowRoles = (...roles) => (req, res, next) => {
  if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
  const role = req.user.role || 'primary';
  if (role === SUPER_ADMIN) return next();
  if (!roles.includes(role)) return res.status(403).json({ error: 'Forbidden' });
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
    deliveredBy: i.deliveredBy ? String(i.deliveredBy) : undefined,
  };
}

function normalizeName(s = "") {
  return String(s)
    .normalize("NFKC")      // Unicode fold
    .replace(/\s+/g, " ")   // collapse spaces
    .trim()
    .toLowerCase();
}

function setExcelHeaders(res, baseName) {
  const safe = String(baseName || 'export')
    .replace(/[^\w\d\-_.]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${safe || 'export'}.xlsx"`);
}

function excelNowLabel() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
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

async function listStockMovements({ limit = 50, offset = 0, nameKey } = {}) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || 50, 200));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const params = [];
  let where = '';
  if (nameKey) {
    where = 'WHERE name_key = ?';
    params.push(nameKey);
  }

  const rows = await all(
    `
      SELECT id, accessory_id AS accessoryId, accessory_name AS accessoryName, name_key AS nameKey,
             qty, unit_cost AS unitCost, note, source_type AS sourceType, source_ref AS sourceRef,
             created_by AS createdBy, created_at AS createdAt
        FROM stock_movements
        ${where}
       ORDER BY id DESC
       LIMIT ? OFFSET ?
    `,
    [...params, safeLimit, safeOffset]
  );

  const totalRow = await get(
    `SELECT COUNT(*) AS total FROM stock_movements ${where}`,
    params
  );

  return {
    items: rows,
    total: Number(totalRow?.total) || 0,
  };
}

// ---------- accounting helpers ----------
async function computeAccountingSummary({ from, to, status = 'all', user } = {}) {
  const normalizedStatus = ['open', 'delivered', 'all'].includes(String(status)) ? String(status) : 'all';

  // Capabilities (used later to decide what can be exported/rendered)
  const capSet = new Set(Array.isArray(user?.capabilities) ? user.capabilities : []);
  const canSeeFinancials = (user?.role === SUPER_ADMIN) || capSet.has(ACCOUNTING_FINANCIALS) || capSet.has(ACCOUNTING_PROFIT);
  const canSeeProfit = (user?.role === SUPER_ADMIN) || capSet.has(ACCOUNTING_PROFIT);

  // 1) Load all orders (date filters if provided)
  let rows = [];
  if (from && to) {
    rows = await all(
      `SELECT * FROM orders WHERE COALESCE(archived,0) = 0 AND DATE(created_at) BETWEEN DATE(?) AND DATE(?) ORDER BY id DESC`,
      [from, to]
    );
  } else if (from) {
    rows = await all(
      `SELECT * FROM orders WHERE COALESCE(archived,0) = 0 AND DATE(created_at) >= DATE(?) ORDER BY id DESC`,
      [from]
    );
  } else if (to) {
    rows = await all(
      `SELECT * FROM orders WHERE COALESCE(archived,0) = 0 AND DATE(created_at) <= DATE(?) ORDER BY id DESC`,
      [to]
    );
  } else {
    rows = await all(`SELECT * FROM orders WHERE COALESCE(archived,0) = 0 ORDER BY id DESC`);
  }

  // 2) Preload accessory costs/prices into a map to avoid N queries
  const accRows = await all(`SELECT name, price, buying_price FROM accessories`);
  const accMap = new Map(
    accRows.map(r => [String(r.name).trim().toLowerCase(), {
      sell: Number(r.price) || 0,
      buy: Number(r.buying_price) || 0
    }])
  );

  // 2bis) Preload stock (clamp negatives to 0) to know what can be fulfilled without new purchases
  const stockRows = await getStockSummary();
  const stockByKey = new Map();
  stockRows.forEach(r => {
    const key = normalizeName(r.nameKey || r.name);
    const available = Math.max(0, Number(r.stock) || 0);
    const buyPrice = Number(r.buyingPrice) || 0;
    if (!stockByKey.has(key)) {
      stockByKey.set(key, { stock: available, buyPrice });
    } else {
      const prev = stockByKey.get(key);
      stockByKey.set(key, { stock: prev.stock + available, buyPrice: prev.buyPrice || buyPrice });
    }
  });

  // 3) Walk items
  let ordersCount = 0;
  let itemsCount = 0;
  let salesTotal = 0;
  const byAccessory = new Map(); // name -> { qty, sales, cogs }
  const normalize = s => String(s || '').trim().toLowerCase();

  for (const r of rows) {
    const order = JSON.parse(r.data);
    const items = Array.isArray(order.orderedAccessoryItems) ? order.orderedAccessoryItems : [];
    // filter by status if requested (open: keep items not delivered)
    const filtered = normalizedStatus === 'open'
      ? items.filter(i => !i.delivered)
      : normalizedStatus === 'delivered'
      ? items.filter(i => i.delivered)
      : items;

    if (!filtered.length) continue;
    ordersCount++;

    for (const it of filtered) {
      const qty = Number(it.qty) || 0;
      if (!qty) continue;

      const nameKey = normalize(it.name);
      const ref = accMap.get(nameKey) || { sell: Number(it.unitPrice) || 0, buy: 0 };
      const sell = Number(it.unitPrice) || ref.sell || 0;  // prefer order price if set
      const buy  = ref.buy || 0;                           // from accessories.buying_price

      const lineSales = qty * sell * (1 - (Number(it.discountPct) || 0) / 100);

      salesTotal += lineSales;
      itemsCount += qty;

      const prev = byAccessory.get(nameKey) || { name: it.name, qty: 0, sales: 0, buy, sell };
      prev.qty   += qty;
      prev.sales += lineSales;
      if (!prev.buy && buy) prev.buy = buy;
      if (!prev.sell && sell) prev.sell = sell;
      byAccessory.set(nameKey, prev);
    }
  }

  // 4) Apply stock availability to compute COGS to spend (ignore negative stock)
  let cogsTotal = 0;          // after stock (cash to spend)
  let cogsBookedTotal = 0;    // full cost of ordered qty
  const byAccessoryRows = Array.from(byAccessory.values())
    .map(row => {
      const key = normalizeName(row.name);
      const stockMeta = stockByKey.get(key) || { stock: 0, buyPrice: 0 };
      const buyPrice = Number(row.buy) || Number(stockMeta.buyPrice) || 0;
      const stockAvailable = Math.max(0, Number(stockMeta.stock) || 0);
      const qtyFromStock = Math.min(Number(row.qty) || 0, stockAvailable);
      const qtyToBuy = Math.max(0, (Number(row.qty) || 0) - qtyFromStock);
      const cogsBooked = (Number(row.qty) || 0) * buyPrice;
      const cogsAfterStock = qtyToBuy * buyPrice;

      cogsBookedTotal += cogsBooked;
      cogsTotal += cogsAfterStock;

      return {
        name: row.name,
        qty: row.qty,
        sales: row.sales,
        cogs: cogsAfterStock,       // compatibility (used by UI)
        cogsBooked,
        cogsAfterStock,
        buy: buyPrice,
        sell: row.sell,
        stockAvailable,
        qtyFromStock,
        qtyToBuy,
      };
    })
    .sort((a,b) => (Number(b.sales) || 0) - (Number(a.sales) || 0));

  const profit = salesTotal - cogsTotal;
  const marginPct = salesTotal > 0 ? (profit / salesTotal) * 100 : 0;

  return {
    filters: { from, to, status: normalizedStatus },
    ordersCount,
    itemsCount,
    salesTotal,
    cogsTotal,
    cogsBookedTotal,
    profit,
    marginPct,
    byAccessory: byAccessoryRows,
    visibility: { financials: canSeeFinancials, profit: canSeeProfit },
  };
}

// ---------- KPI helpers ----------
const DEFAULT_KPI_WINDOW_DAYS = 90;

function normalizeDateInput(value) {
  const s = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function resolveKpiRange(from, to) {
  const today = new Date();
  const defaultTo = today.toISOString().slice(0, 10);
  const start = new Date(today.getTime() - (DEFAULT_KPI_WINDOW_DAYS - 1) * 24 * 60 * 60 * 1000);
  const defaultFrom = start.toISOString().slice(0, 10);
  let f = normalizeDateInput(from) || defaultFrom;
  let t = normalizeDateInput(to) || defaultTo;
  if (f > t) [f, t] = [t, f];
  return { from: f, to: t };
}

function monthKeyFromDate(value) {
  if (!value) return 'unknown';
  const d = new Date(value);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 7);
  const s = String(value || '').trim();
  return s.length >= 7 ? s.slice(0, 7) : 'unknown';
}

function kpiVisibility(user) {
  const caps = new Set(Array.isArray(user?.capabilities) ? user.capabilities : []);
  const canFinancials = (user?.role === SUPER_ADMIN) || caps.has(KPI_FINANCIALS) || caps.has(KPI_PROFIT);
  const canProfit = (user?.role === SUPER_ADMIN) || caps.has(KPI_PROFIT);
  const canView = (user?.role === SUPER_ADMIN) || caps.has(KPI_VIEW) || canFinancials || canProfit;
  return { view: canView, financials: canFinancials, profit: canProfit };
}

async function loadKpiOrders({ from, to, seller, accessory }) {
  const range = resolveKpiRange(from, to);
  const rows = await all(
    `
      SELECT id, data, created_at, updated_at
        FROM orders
       WHERE COALESCE(archived,0) = 0
         AND DATE(created_at) BETWEEN DATE(?) AND DATE(?)
       ORDER BY created_at DESC
    `,
    [range.from, range.to]
  );

  const normalizedSeller = seller ? normalizeName(seller) : null;
  const normalizedTerm = accessory ? normalizeName(accessory) : null;
  const orders = [];

  for (const row of rows) {
    let payload;
    try { payload = JSON.parse(row.data); }
    catch { continue; }

    const order = rowToOrder({
      id: row.id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      ...payload,
    });

    const items = Array.isArray(order.orderedAccessoryItems) ? order.orderedAccessoryItems : [];
    const filteredItems = normalizedTerm
      ? items.filter(it => normalizeName(it.name).includes(normalizedTerm))
      : items;
    if (!filteredItems.length) continue;

    const sellerKey = normalizeName(order.createdBy || '');
    if (normalizedSeller && sellerKey !== normalizedSeller) continue;

    orders.push({
      ...order,
      orderedAccessoryItems: filteredItems,
      createdAt: order.createdAt || row.created_at,
    });
  }

  return { orders, ...range };
}

async function computeKpiSales({ from, to, seller, accessory, groupBy = 'accessory', top = 10, user } = {}) {
  const vis = kpiVisibility(user);
  if (!vis.view) return { visibility: vis, filters: resolveKpiRange(from, to), groups: { type: groupBy, rows: [] } };

  const { orders, from: start, to: end } = await loadKpiOrders({ from, to, seller, accessory });
  const accRows = await all(`SELECT name, price, buying_price FROM accessories`);
  const accMap = new Map(
    accRows.map(r => [normalizeName(r.name), { sell: Number(r.price) || 0, buy: Number(r.buying_price) || 0 }])
  );
  const stockRows = await getStockSummary();
  const stockMap = new Map(
    stockRows.map(r => [normalizeName(r.nameKey || r.name), {
      stock: Math.max(0, Number(r.stock) || 0),
      buyPrice: Number(r.buyingPrice) || 0,
    }])
  );

  const accessoryMap = new Map();
  const sellerMap = new Map();
  const ordersBySeller = new Map();
  const monthMap = new Map();
  const openByMonth = new Map(); // month -> Map<nameKey, { qty, buyPrice }>

  let totalOrders = 0;
  let totalItems = 0;
  let deliveredItems = 0;
  let revenueTotal = 0;
  let costTotal = 0;

  for (const order of orders) {
    totalOrders++;
    const sellerKey = normalizeName(order.createdBy || 'inconnu');
    const sellerLabel = order.createdBy || 'Inconnu';
    ordersBySeller.set(sellerKey, {
      label: sellerLabel,
      orders: (ordersBySeller.get(sellerKey)?.orders || 0) + 1,
    });

    const items = Array.isArray(order.orderedAccessoryItems) ? order.orderedAccessoryItems : [];
    const monthKey = monthKeyFromDate(order.createdAt);

    const monthEntry = monthMap.get(monthKey) || { key: monthKey, month: monthKey, orders: 0, items: 0, deliveredItems: 0, revenue: 0, cost: 0 };
    monthEntry.orders += 1;
    monthMap.set(monthKey, monthEntry);

    for (const item of items) {
      const qty = Number(item.qty) || 0;
      if (!qty) continue;
      const deliveredQty = item.delivered ? (Number(item.deliveredQty) || qty) : 0;
      totalItems += qty;
      deliveredItems += deliveredQty;

      const nameKey = normalizeName(item.name);
      const acc = accMap.get(nameKey) || { sell: 0, buy: 0 };
      const unitPrice = Number(item.unitPrice) || acc.sell || 0;
      const buyPrice = acc.buy || 0;
      const discount = Math.min(100, Math.max(0, Number(item.discountPct) || 0));
      const lineRevenue = qty * unitPrice * (1 - discount / 100);
      const lineCost = qty * buyPrice;

      revenueTotal += lineRevenue;
      costTotal += lineCost;

      const accEntry = accessoryMap.get(nameKey) || {
        key: nameKey,
        name: item.name,
        qty: 0,
        revenue: 0,
        cost: 0,
        deliveredQty: 0,
        orders: new Set(),
      };
      accEntry.qty += qty;
      accEntry.revenue += lineRevenue;
      accEntry.cost += lineCost;
      accEntry.deliveredQty += deliveredQty;
      accEntry.orders.add(order.id);
      accessoryMap.set(nameKey, accEntry);

      const sellerEntry = sellerMap.get(sellerKey) || {
        key: sellerKey,
        seller: sellerLabel,
        qty: 0,
        revenue: 0,
        cost: 0,
        deliveredQty: 0,
        orders: new Set(),
      };
      sellerEntry.qty += qty;
      sellerEntry.revenue += lineRevenue;
      sellerEntry.cost += lineCost;
      sellerEntry.deliveredQty += deliveredQty;
      sellerEntry.orders.add(order.id);
      sellerMap.set(sellerKey, sellerEntry);

      const monthRow = monthMap.get(monthKey) || { key: monthKey, month: monthKey, orders: 0, items: 0, deliveredItems: 0, revenue: 0, cost: 0 };
      monthRow.items += qty;
      monthRow.deliveredItems += deliveredQty;
      monthRow.revenue += lineRevenue;
      monthRow.cost += lineCost;
      monthMap.set(monthKey, monthRow);

      if (!item.delivered) {
        const bucket = openByMonth.get(monthKey) || new Map();
        const openEntry = bucket.get(nameKey) || { qty: 0, buyPrice };
        openEntry.qty += qty;
        if (!openEntry.buyPrice && buyPrice) openEntry.buyPrice = buyPrice;
        bucket.set(nameKey, openEntry);
        openByMonth.set(monthKey, bucket);
      }
    }
  }

  // Cash-to-fulfill trend (open items only, stock applied chronologically)
  const sortedMonths = Array.from(openByMonth.keys()).sort();
  let requiredCashTotal = 0;
  const cashTrend = [];
  const stockForTrend = new Map(
    Array.from(stockMap.entries()).map(([k, v]) => [k, { ...v }])
  );

  for (const m of sortedMonths) {
    const bucket = openByMonth.get(m);
    if (!bucket) continue;
    let monthCash = 0;
    for (const [nameKey, meta] of bucket.entries()) {
      const stockMeta = stockForTrend.get(nameKey) || { stock: 0, buyPrice: meta.buyPrice || 0 };
      const buyPrice = meta.buyPrice || stockMeta.buyPrice || 0;
      const qtyFromStock = Math.min(stockMeta.stock, meta.qty);
      const qtyToBuy = Math.max(0, meta.qty - qtyFromStock);
      monthCash += qtyToBuy * buyPrice;
      stockForTrend.set(nameKey, {
        stock: Math.max(0, stockMeta.stock - qtyFromStock),
        buyPrice,
      });
    }
    requiredCashTotal += monthCash;
    cashTrend.push({ month: m, requiredCash: monthCash });
  }

  const accessoryRows = Array.from(accessoryMap.values()).map(r => ({
    key: r.key,
    name: r.name,
    qty: r.qty,
    orders: r.orders.size,
    deliveredQty: r.deliveredQty,
    revenue: r.revenue,
    cost: r.cost,
    profit: r.revenue - r.cost,
    marginPct: r.revenue > 0 ? ((r.revenue - r.cost) / r.revenue) * 100 : 0,
  }));

  const sellerRows = Array.from(sellerMap.values()).map(r => ({
    key: r.key,
    seller: r.seller,
    orders: r.orders.size,
    qty: r.qty,
    revenue: r.revenue,
    cost: r.cost,
    profit: r.revenue - r.cost,
    marginPct: r.revenue > 0 ? ((r.revenue - r.cost) / r.revenue) * 100 : 0,
  }));

  const monthRows = Array.from(monthMap.values()).map(r => ({
    key: r.key,
    month: r.month,
    orders: r.orders,
    items: r.items,
    qty: r.items,
    deliveredItems: r.deliveredItems,
    revenue: r.revenue,
    cost: r.cost,
    profit: r.revenue - r.cost,
    marginPct: r.revenue > 0 ? ((r.revenue - r.cost) / r.revenue) * 100 : 0,
  })).sort((a, b) => a.month.localeCompare(b.month));

  const topLimit = Math.max(1, Math.min(Number(top) || 10, 100));
  const sorter = (rows) => {
    if (groupBy === 'month') return rows;
    if (vis.financials) return rows.sort((a, b) => (Number(b.revenue) || 0) - (Number(a.revenue) || 0));
    if (groupBy === 'seller') return rows.sort((a, b) => (Number(b.orders) || 0) - (Number(a.orders) || 0));
    return rows.sort((a, b) => (Number(b.qty) || 0) - (Number(a.qty) || 0));
  };

  let groupRows = [];
  if (groupBy === 'seller') groupRows = sorter([...sellerRows]).slice(0, topLimit);
  else if (groupBy === 'month') groupRows = monthRows;
  else groupRows = sorter([...accessoryRows]).slice(0, topLimit);

  const topAccessories = [...accessoryRows]
    .sort((a, b) => (Number(b.qty) || 0) - (Number(a.qty) || 0))
    .slice(0, topLimit);
  const topSellers = Array.from(ordersBySeller.entries())
    .map(([key, meta]) => ({ key, seller: meta.label, orders: meta.orders }))
    .sort((a, b) => (b.orders || 0) - (a.orders || 0))
    .slice(0, topLimit);

  const profitRanking = vis.profit
    ? [...accessoryRows].filter(r => Number.isFinite(r.marginPct)).sort((a, b) => (b.marginPct || 0) - (a.marginPct || 0))
    : [];

  const totals = {
    orders: totalOrders,
    items: totalItems,
    deliveryRate: totalItems ? (deliveredItems / totalItems) * 100 : 0,
  };
  if (vis.financials) {
    totals.revenue = revenueTotal;
    totals.aov = totalOrders > 0 ? revenueTotal / totalOrders : 0;
    totals.cashToFulfill = requiredCashTotal;
  }
  if (vis.profit) {
    totals.cost = costTotal;
    totals.profit = revenueTotal - costTotal;
    totals.marginPct = revenueTotal > 0 ? ((revenueTotal - costTotal) / revenueTotal) * 100 : 0;
  }

  const maskMoney = (row) => ({
    ...row,
    revenue: vis.financials ? row.revenue : undefined,
    cost: vis.profit ? row.cost : undefined,
    profit: vis.profit ? row.profit : undefined,
    marginPct: vis.profit ? row.marginPct : undefined,
  });

  return {
    filters: { from: start, to: end, seller: seller || null, accessory: accessory || null, groupBy, top: topLimit },
    totals,
    groups: { type: groupBy, rows: groupRows.map(maskMoney) },
    topAccessories: topAccessories.map(maskMoney),
    topSellers,
    topMargins: vis.profit ? profitRanking.slice(0, topLimit) : undefined,
    bottomMargins: vis.profit ? profitRanking.slice(-topLimit) : undefined,
    cashToFulfill: vis.financials ? { total: requiredCashTotal, trend: cashTrend } : undefined,
    months: monthRows.map(maskMoney),
    visibility: vis,
  };
}

async function computeKpiDelivery({ from, to, seller, accessory, groupBy = 'month', top = 10, user } = {}) {
  const vis = kpiVisibility(user);
  if (!vis.view) return { visibility: vis, filters: resolveKpiRange(from, to), groups: { type: groupBy, rows: [] } };

  const { orders, from: start, to: end } = await loadKpiOrders({ from, to, seller, accessory });
  let totalOrders = 0;
  let totalItems = 0;
  let deliveredItems = 0;

  let daysSum = 0;
  let daysCount = 0;

  const monthMap = new Map(); // month -> { orders, delivered, pending }
  const sellerMap = new Map(); // seller -> { orders, delivered, pending }
  const deliveredAtMap = new Map(); // deliveredAt month -> delivered qty

  for (const order of orders) {
    totalOrders++;
    const sellerKey = normalizeName(order.createdBy || 'inconnu');
    const sellerLabel = order.createdBy || 'Inconnu';

    const sellerRow = sellerMap.get(sellerKey) || { key: sellerKey, seller: sellerLabel, orders: 0, delivered: 0, pending: 0 };
    sellerRow.orders += 1;
    sellerMap.set(sellerKey, sellerRow);

    const monthOrderKey = monthKeyFromDate(order.createdAt);
    const monthRow = monthMap.get(monthOrderKey) || { key: monthOrderKey, month: monthOrderKey, orders: 0, delivered: 0, pending: 0 };
    monthRow.orders += 1;
    monthMap.set(monthOrderKey, monthRow);

    const items = Array.isArray(order.orderedAccessoryItems) ? order.orderedAccessoryItems : [];
    for (const item of items) {
      const qty = Number(item.qty) || 0;
      if (!qty) continue;
      totalItems += qty;

      const deliveredQty = item.delivered ? (Number(item.deliveredQty) || qty) : 0;
      deliveredItems += deliveredQty;
      const pendingQty = Math.max(0, qty - deliveredQty);

      const deliveredAt = item.deliveredAt ? new Date(item.deliveredAt) : null;
      const createdAt = order.createdAt ? new Date(order.createdAt) : null;
      if (deliveredAt && createdAt && !Number.isNaN(deliveredAt.getTime()) && !Number.isNaN(createdAt.getTime())) {
        const diffDays = (deliveredAt.getTime() - createdAt.getTime()) / (1000 * 60 * 60 * 24);
      if (Number.isFinite(diffDays) && diffDays >= 0) {
        const weight = deliveredQty || 1;
        daysSum += diffDays * weight;
        daysCount += weight;
      }
    }

      const deliveryMonthKey = monthOrderKey; // align deliveries with order creation month for vs-orders view
      const mRow = monthMap.get(deliveryMonthKey) || { key: deliveryMonthKey, month: deliveryMonthKey, orders: 0, delivered: 0, pending: 0 };
      mRow.delivered += deliveredQty;
      mRow.pending += pendingQty;
      monthMap.set(deliveryMonthKey, mRow);

      const deliveredAtMonth = item.deliveredAt ? monthKeyFromDate(item.deliveredAt) : deliveryMonthKey;
      const timelineRow = deliveredAtMap.get(deliveredAtMonth) || { key: deliveredAtMonth, month: deliveredAtMonth, delivered: 0 };
      timelineRow.delivered += deliveredQty;
      deliveredAtMap.set(deliveredAtMonth, timelineRow);

      const sRow = sellerMap.get(sellerKey) || { key: sellerKey, seller: sellerLabel, orders: 0, delivered: 0, pending: 0 };
      sRow.delivered += deliveredQty;
      sRow.pending += pendingQty;
      sellerMap.set(sellerKey, sRow);
    }
  }

  const deliveryRate = totalItems ? (deliveredItems / totalItems) * 100 : 0;
  const avgDays = daysCount ? (daysSum / daysCount) : null;

  const monthRows = Array.from(monthMap.values())
    .map(r => ({
      ...r,
      deliveryRate: (r.delivered + r.pending) > 0 ? (r.delivered / (r.delivered + r.pending)) * 100 : 0,
    }))
    .sort((a, b) => a.month.localeCompare(b.month));

  const sellerRows = Array.from(sellerMap.values())
    .map(r => ({
      ...r,
      deliveryRate: (r.delivered + r.pending) > 0 ? (r.delivered / (r.delivered + r.pending)) * 100 : 0,
    }))
    .sort((a, b) => (b.delivered || 0) - (a.delivered || 0));

  const deliveryTimeline = Array.from(deliveredAtMap.values()).sort((a, b) => a.month.localeCompare(b.month));

  const topLimit = Math.max(1, Math.min(Number(top) || 10, 100));
  const groups = groupBy === 'seller'
    ? sellerRows.slice(0, topLimit)
    : monthRows;

  return {
    filters: { from: start, to: end, seller: seller || null, accessory: accessory || null, groupBy, top: topLimit },
    totals: {
      orders: totalOrders,
      items: totalItems,
      deliveredItems,
      pendingItems: Math.max(0, totalItems - deliveredItems),
      deliveryRate,
      avgDaysToDeliver: avgDays,
    },
    groups: { type: groupBy, rows: groups },
    deliveryByMonth: monthRows,
    deliveryBySeller: sellerRows.slice(0, topLimit),
    deliveryTimeline,
    visibility: vis,
  };
}

// ---------- auth routes ----------
app.post('/api/auth/register', async (req, res) => {
  try {
    const login = String(req.body?.username || req.body?.email || '').trim();
    const { password, role } = req.body || {};
    if (!login || !password) return res.status(400).json({ error: 'username and password required' });
    const chosenRole = ROLES.has(role) ? role : 'primary';
    const hash = await bcrypt.hash(password, 10);
    await run(`INSERT INTO users (email, password_hash, role) VALUES (?, ?, ?)`, [login, hash, chosenRole]);
    res.json({ ok: true });
  } catch (e) {
    if (String(e).includes('UNIQUE')) return res.status(409).json({ error: 'Username exists' });
    res.status(500).json({ error: 'Failed to register' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const login = String(req.body?.username || req.body?.email || '').trim();
    const { password } = req.body || {};
    if (!login || !password) return res.status(400).json({ error: 'username and password required' });
    const user = await get(`SELECT * FROM users WHERE email = ?`, [login]);
    if (!user) return res.status(401).json({ error: 'Invalid credentials' });
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: 'Invalid credentials' });

    const permissions = parsePermissions(user.permissions);
    const capabilities = await computeUserCapabilities(user);
    const loginName = user.email;
    const displayName = displayNameFromLogin(loginName);
    const payload = {
      uid: user.id,
      email: loginName,
      login: loginName,
      role: user.role || 'primary',
      permissions,
      capabilities,
      name: displayName,
    };
    const token = signToken(payload);

    res.cookie('token', token, {
      httpOnly: true, sameSite: 'lax', secure: IS_PROD, path: '/', maxAge: 7*24*60*60*1000
    });

    res.json({
      user: {
        id: String(user.id),
        email: user.email,
        username: user.email,
        name: displayName,
        role: payload.role,
        permissions,
        capabilities,
      },
      token
    });
  } catch {
    res.status(500).json({ error: 'Login failed' });
  }
});

app.get('/api/auth/me', async (req, res) => {
  const token = readToken(req);
  if (!token) return res.status(401).json({ error: 'Not authenticated' });
  try {
    const p = jwt.verify(token, JWT_SECRET);
    const row = await get(`SELECT id, email, role, permissions FROM users WHERE id = ?`, [p.uid]);
    if (row) {
      p.role = row.role || p.role;
      p.permissions = parsePermissions(row.permissions);
      p.capabilities = await computeUserCapabilities(row);
    }
    res.json({
      id: String(p.uid),
      email: p.email,
      username: p.login || p.email,
      name: p.name,
      role: p.role,
      permissions: p.permissions || [],
      capabilities: p.capabilities || [],
    });
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
});

app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('token', { path: '/' });
  res.json({ ok: true });
});

// ---------- user management (super admin) ----------
app.get('/api/users', auth, requireCap('users:manage'), async (_req, res) => {
  try {
    const rows = await all(`SELECT id, email, role, created_at, permissions FROM users ORDER BY created_at DESC`);
    const enriched = await Promise.all(rows.map(async r => ({
      ...safeUserFromRow(r),
      capabilities: await computeUserCapabilities(r),
    })));
    res.json(enriched);
  } catch (e) {
    console.error('Failed to list users', e);
    res.status(500).json({ error: 'Failed to list users' });
  }
});

app.post('/api/users', auth, requireCap('users:manage'), async (req, res) => {
  try {
    const login = String(req.body?.username || req.body?.email || '').trim();
    const { password, role, permissions } = req.body || {};
    if (!login || !password) return res.status(400).json({ error: 'username and password required' });
    const chosenRole = await normalizeRoleName(role);
    if (!chosenRole) return res.status(400).json({ error: 'Invalid role' });
    const permsJson = serializePermissions(permissions);
    const hash = await bcrypt.hash(password, 10);
    const result = await run(
      `INSERT INTO users (email, password_hash, role, permissions) VALUES (?, ?, ?, ?)`,
      [login, hash, chosenRole, permsJson]
    );
    const row = await get(`SELECT id, email, role, created_at, permissions FROM users WHERE id = ?`, [result.id]);
    res.status(201).json({ ...safeUserFromRow(row), capabilities: await computeUserCapabilities(row) });
  } catch (e) {
    if (String(e).includes('UNIQUE')) return res.status(409).json({ error: 'Username exists' });
    console.error('Failed to create user', e);
    res.status(500).json({ error: 'Failed to create user' });
  }
});

app.patch('/api/users/:id', auth, requireCap('users:manage'), async (req, res) => {
  const fields = [];
  const params = [];

  const nextLogin = req.body?.username || req.body?.email;
  if (typeof nextLogin === 'string' && nextLogin.trim()) {
    fields.push('email = ?');
    params.push(nextLogin.trim());
  }

  if (req.body?.role) {
    const nextRole = await normalizeRoleName(req.body.role);
    if (!nextRole) return res.status(400).json({ error: 'Invalid role' });
    fields.push('role = ?');
    params.push(nextRole);
  }

  if (Array.isArray(req.body?.permissions)) {
    fields.push('permissions = ?');
    params.push(serializePermissions(req.body.permissions));
  } else if (req.body?.permissions === null) {
    fields.push('permissions = ?');
    params.push(null);
  }

  if (req.body?.password) {
    const hash = await bcrypt.hash(req.body.password, 10);
    fields.push('password_hash = ?');
    params.push(hash);
  }

  if (!fields.length) return res.status(400).json({ error: 'No updates requested' });
  params.push(req.params.id);

  try {
    await run(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`, params);
    const row = await get(`SELECT id, email, role, created_at, permissions FROM users WHERE id = ?`, [req.params.id]);
    if (!row) return res.status(404).json({ error: 'User not found' });
    res.json({ ...safeUserFromRow(row), capabilities: await computeUserCapabilities(row) });
  } catch (e) {
    if (String(e).includes('UNIQUE')) return res.status(409).json({ error: 'Username exists' });
    console.error('Failed to update user', e);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

const roleRowToJson = (row) => ({
  name: row.name,
  label: row.label || row.name,
  capabilities: normalizeCaps((() => {
    try { return JSON.parse(row.capabilities || '[]'); }
    catch { return []; }
  })()),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

// Roles management
app.get('/api/roles', auth, requireCap('roles:manage'), async (_req, res) => {
  try {
    const rows = await all(`SELECT name, label, capabilities, created_at, updated_at FROM roles ORDER BY name`);
    res.json(rows.map(roleRowToJson));
  } catch (e) {
    console.error('Failed to list roles', e);
    res.status(500).json({ error: 'Failed to list roles' });
  }
});

app.post('/api/roles', auth, requireCap('roles:manage'), async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const label = String(req.body?.label || name || '').trim();
    const caps = normalizeCaps(req.body?.capabilities);
    if (!name) return res.status(400).json({ error: 'name required' });
    await run(
      `INSERT INTO roles (name, label, capabilities) VALUES (?, ?, ?)`,
      [name, label || name, JSON.stringify(caps)]
    );
    const row = await get(`SELECT name, label, capabilities, created_at, updated_at FROM roles WHERE name = ?`, [name]);
    res.status(201).json(roleRowToJson(row));
  } catch (e) {
    if (String(e).includes('UNIQUE')) return res.status(409).json({ error: 'Role exists' });
    console.error('Failed to create role', e);
    res.status(500).json({ error: 'Failed to create role' });
  }
});

app.patch('/api/roles/:name', auth, requireCap('roles:manage'), async (req, res) => {
  const name = String(req.params?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Invalid role name' });

  const updates = [];
  const params = [];
  if (typeof req.body?.label === 'string') {
    updates.push('label = ?');
    params.push(req.body.label.trim() || name);
  }
  if (Array.isArray(req.body?.capabilities)) {
    updates.push('capabilities = ?');
    params.push(JSON.stringify(normalizeCaps(req.body.capabilities)));
  }
  if (!updates.length) return res.status(400).json({ error: 'No updates requested' });
  params.push(name);

  try {
    await run(
      `UPDATE roles SET ${updates.join(', ')}, updated_at = datetime('now') WHERE name = ?`,
      params
    );
    const row = await get(`SELECT name, label, capabilities, created_at, updated_at FROM roles WHERE name = ?`, [name]);
    if (!row) return res.status(404).json({ error: 'Role not found' });
    res.json(roleRowToJson(row));
  } catch (e) {
    console.error('Failed to update role', e);
    res.status(500).json({ error: 'Failed to update role' });
  }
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
  const actor = actorFromUser(user);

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
  let parsed = {};
  if (row && typeof row.data === 'string') {
    try {
      parsed = JSON.parse(row.data) || {};
    } catch {
      parsed = {};
    }
  } else if (row && typeof row.data === 'object' && row.data !== null) {
    parsed = row.data;
  }

  // Merge pre-parsed props (e.g., when caller already expanded JSON) with parsed data
  const base = ensureDefaults({ id: row.id, ...parsed, ...row });
  base.archived = Number(row.archived) === 1;
  base.archivedAt = row.archived_at || null;
  base.archivedBy = row.archived_by || null;

  // If old order has only names, synthesize items (no DB write here)
  if ((!base.orderedAccessoryItems || base.orderedAccessoryItems.length === 0) &&
      Array.isArray(base.orderedAccessories) && base.orderedAccessories.length > 0) {
    base.orderedAccessoryItems = base.orderedAccessories.map(n => sanitizeItem({
      name: n, unitPrice: 0, qty: 1, discountPct: 0, lineTotal: 0, delivered: false
    }));
  }

  return base;
};

const stripArchiveFields = (order) => {
  if (!order || typeof order !== 'object') return order;
  const { archived, archivedAt, archivedBy, ...rest } = order;
  return rest;
};


// ---------- orders routes ----------
app.get('/api/orders', auth, requireCap('orders:read','orders:edit-rdv'), async (req, res) => {
  const { archived } = req.query;
  const archivedFilter = String(archived || '').toLowerCase();
  let archivedWhere = '';
  if (archivedFilter === 'archived' || archivedFilter === '1' || archivedFilter === 'true') {
    archivedWhere = 'WHERE COALESCE(archived,0) = 1';
  } else if (archivedFilter === 'all') {
    archivedWhere = '';
  } else {
    // Default: only active orders
    archivedWhere = 'WHERE COALESCE(archived,0) = 0';
  }

  const rows = await all(`SELECT * FROM orders ${archivedWhere} ORDER BY id DESC`);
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

app.get('/api/orders/:id', auth, requireCap('orders:read','orders:edit-rdv'), async (req, res) => {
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
      [JSON.stringify(stripArchiveFields(next)), row.id]);
  }
}

migrateOnStartupIfEnabled().catch(console.error);


// create (VIN/chassis optional)
app.post('/api/orders', auth, requireCap('orders:create'), async (req, res) => {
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
app.patch('/api/orders/:id/service', auth, requireCap('orders:edit-items','orders:mark-delivered','orders:edit-service-status','orders:edit-rdv'), async (req, res) => {
  const row = await get(`SELECT * FROM orders WHERE id = ?`, [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Not found' });

  const current = rowToOrder(row);
  const actor = actorFromUser(req.user);
  const role  = req.user?.role || 'secondary';
  const caps = Array.isArray(req.user?.capabilities) ? req.user.capabilities : [];
  const hasCap = (c) => caps.includes(c) || role === SUPER_ADMIN;
  const canEditItems = hasCap('orders:edit-items');
  const canMarkDelivered = hasCap('orders:mark-delivered');
  const canEditServiceStatus = hasCap('orders:edit-service-status');
  const canEditRdv = hasCap('orders:edit-rdv');
  const isPrimary   = hasCap('orders:edit-delivery'); // delivery tab access

  // ---- helpers ----
const normName = s => String(s || '').trim().replace(/\s+/g,' ').toLowerCase();

const sanitizeBaseItem = (i) => {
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
    deliveredQty: Number.isFinite(Number(i?.deliveredQty)) ? Number(i.deliveredQty) : undefined,
  };
  return { ...base, lineTotal: pu * qty * (1 - d/100) };
};

// PATCH sanitizer: do NOT default missing money fields to 0
const sanitizePatchItem = (i, { allowMoney }) => {
  const out = {
    id: Number(i?.id) > 0 ? Number(i.id) : undefined,
    name: typeof i?.name === "string" ? i.name.trim() : undefined,
    delivered: i?.delivered == null ? undefined : !!i.delivered,
    deliveredAt: i?.deliveredAt ? String(i.deliveredAt) : undefined,
    deliveredQty: Number.isFinite(Number(i?.deliveredQty)) ? Number(i.deliveredQty) : undefined,
    deliveredBy: i?.deliveredBy ? String(i.deliveredBy) : undefined,
  };

  if (allowMoney) {
    if (i?.unitPrice != null) out.unitPrice = Math.max(0, Number(i.unitPrice) || 0);
    if (i?.qty != null) out.qty = Math.max(0, Number(i.qty) || 0);
    if (i?.discountPct != null) out.discountPct = Math.min(100, Math.max(0, Number(i.discountPct) || 0));
  }

  return out;
};

// Apply patch WITHOUT overwriting with undefined
const applyPatch = (base, patch) => {
  const out = { ...base };
  for (const [k, v] of Object.entries(patch || {})) {
    if (v !== undefined) out[k] = v;
  }
  return out;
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
// - secondary: only delivered fields are allowed to change (money fields preserved)
// - primary: can change money fields, but delivered flags are preserved from base (your existing behavior)
const mergeItems = (base, incoming, { preserveDelivered, keepMissingBase, allowMoney }) => {
  const byId = new Map();
  const byName = new Map();
  base.forEach(b => {
    if (b.id) byId.set(b.id, b);
    byName.set(normName(b.name), b);
  });

  const takenKeys = new Set();

  const merged = (incoming || []).map(inc0 => {
    const patch = sanitizePatchItem(inc0, { allowMoney });

    let match = null;
    if (patch.id && byId.has(patch.id)) match = byId.get(patch.id);
    else if (patch.name && byName.has(normName(patch.name))) match = byName.get(normName(patch.name));

    if (!match) {
      // new line: if you don't allow money edits, it's effectively useless—still keep it safe
      const created = sanitizeBaseItem(applyPatch({}, patch));
      return created;
    }

    const key = match.id ? `id:${match.id}` : `name:${normName(match.name)}`;
    takenKeys.add(key);

    // merge patch into match without nuking money fields
    const combined = applyPatch(match, patch);

    // preserve delivered for primary if that's your rule
    if (preserveDelivered) {
      combined.delivered = match.delivered;
      combined.deliveredAt = match.deliveredAt;
      combined.deliveredQty = match.deliveredQty;
    }

    return sanitizeBaseItem(combined);
  });

  // keep base lines not present in incoming based on policy
  base.forEach(b => {
    const key = b.id ? `id:${b.id}` : `name:${normName(b.name)}`;
    if (takenKeys.has(key)) return;
    if (keepMissingBase === 'all') merged.push(sanitizeBaseItem(b));
    else if (keepMissingBase === 'delivered-only') {
      if (b.delivered) merged.push(sanitizeBaseItem(b));
    }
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
  ? current.orderedAccessoryItems.map(sanitizeBaseItem)
  : (Array.isArray(current.orderedAccessories) ? current.orderedAccessories : []).map(n =>
      sanitizeBaseItem({
        name: String(n || '').trim(),
        unitPrice: 0,
        qty: 1,
        discountPct: 0,
        delivered: false,
      })
    );

  // ---- 2) Merge with incoming (guarded by capabilities) ----
  let mergedItems = baseItems;
  if (Array.isArray(req.body?.orderedAccessoryItems) && (canEditItems || canMarkDelivered)) {
    const incoming = (req.body.orderedAccessoryItems || []).map(it => {
      const base = {
        ...it,
        id: (Number(it?.id) > 0 ? Number(it.id) : undefined),
      };
      if (canEditItems) return base;
      // If user cannot edit items, only accept delivered-related fields
return {
  id: base.id,
  name: base.name,
  delivered: (base.delivered == null) ? undefined : !!base.delivered,
  deliveredQty: base.deliveredQty,
  deliveredAt: base.deliveredAt,
};

    });
  mergedItems = mergeItems(baseItems, incoming, {
    preserveDelivered: !canMarkDelivered,
    keepMissingBase: canEditItems ? (isPrimary ? 'delivered-only' : 'all') : 'all',
    allowMoney: canEditItems,
  });
  }

  // Stamp deliverer when marking delivered
  if (canMarkDelivered) {
    const byKey = (it) => it?.id ? `id:${it.id}` : `name:${normName(it?.name)}`;
    const baseMap = new Map();
    baseItems.forEach(it => baseMap.set(byKey(it), it));
    mergedItems = mergedItems.map(it => {
      const key = byKey(it);
      const prev = baseMap.get(key);
      const wasDelivered = !!prev?.delivered;
      const isDelivered = !!it?.delivered;
      if (isDelivered && !wasDelivered) {
        return {
          ...it,
          deliveredBy: actor,
          deliveredAt: it.deliveredAt || new Date().toISOString(),
        };
      }
      return it;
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
  if (canMarkDelivered) {
    for (const move of rawStockMoves) {
      const ref = await resolveAccessoryRef(move.item?.id, move.item?.name);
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
  } else {
    // If user cannot mark delivered, keep delivered flags from base
    mergedItems = mergedItems.map(it => {
      const key = it.id ? `id:${it.id}` : `name:${normName(it.name)}`;
      const prev = baseItems.find(b => (b.id ? `id:${b.id}` : `name:${normName(b.name)}`) === key);
      return prev ? { ...it, delivered: prev.delivered, deliveredAt: prev.deliveredAt } : it;
    });
  }

  const accessoriesTotal = mergedItems.reduce(
    (sum, it) => sum + (Number(it.lineTotal) || 0),
    0
  );

  // ---- 4) Service status ----
  const SERVICE = new Set(['not-serviced','partially-serviced','serviced']);
  const nextService = (canEditServiceStatus && SERVICE.has(req.body?.serviceStatus))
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
    rdvDateTime: canEditRdv && typeof req.body?.rdvDateTime === 'string'
      ? req.body.rdvDateTime
      : current.rdvDateTime,
    restitutionDateTime: canEditRdv && typeof req.body?.restitutionDateTime === 'string'
      ? req.body.restitutionDateTime
      : current.restitutionDateTime,
    observations: canEditServiceStatus && typeof req.body?.observations === 'string' ? req.body.observations : current.observations,
    remarks: canEditServiceStatus && typeof req.body?.remarks === 'string' ? req.body.remarks : current.remarks,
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
      [JSON.stringify(stripArchiveFields(next)), req.params.id]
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
app.patch('/api/orders/:id/delivery', auth, requireCap('orders:edit-delivery'), async (req, res) => {
  const row = await get(`SELECT * FROM orders WHERE id = ?`, [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Not found' });

  const current = rowToOrder(row);
  const DELIVERY = new Set(['not-delivered','in-park','delivered']);
  if (!DELIVERY.has(req.body?.deliveryStatus)) {
    return res.status(400).json({ error: 'Invalid deliveryStatus' });
  }

  const actor = actorFromUser(req.user);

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
    [JSON.stringify(stripArchiveFields(next)), req.params.id]);
  const out = await get(`SELECT * FROM orders WHERE id = ?`, [req.params.id]);
  res.json(rowToOrder(out));
});


// add a PAYMENT (PRIMARY)  ---- NEW ----
app.post('/api/orders/:id/payments', auth, requireCap('payments:add'), async (req, res) => {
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
  const actor = actorFromUser(req.user);

  const next = {
    ...current,
    payments,
    paidAmount,
    updatedAt: new Date().toISOString(),
    updatedBy: actor,
  };

  await run(`UPDATE orders SET data = ?, updated_at = datetime('now') WHERE id = ?`, [JSON.stringify(stripArchiveFields(next)), req.params.id]);
  const out = await get(`SELECT * FROM orders WHERE id = ?`, [req.params.id]);
  res.json(rowToOrder(out));
});

// replace payments (SUPER ADMIN / advanced correction)
app.put('/api/orders/:id/payments', auth, requireCap('payments:edit'), async (req, res) => {
  const row = await get(`SELECT * FROM orders WHERE id = ?`, [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Not found' });

  const current = rowToOrder(row);

  // Optionally allow correcting the total amount when editing payments
  const incomingTotal = req.body?.totalAmount;
  let totalAmount = current.totalAmount;
  if (incomingTotal !== undefined) {
    const parsed = Number(incomingTotal);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return res.status(400).json({ error: 'Invalid totalAmount' });
    }
    totalAmount = parsed;
  }

  const incoming = Array.isArray(req.body?.payments) ? req.body.payments : [];
  const payments = incoming
    .map(p => ({
      amount: Number(p.amount) || 0,
      date: p.date ? toISO(p.date) : toISO(new Date().toISOString().slice(0,10)),
      method: p.method ? String(p.method) : undefined,
      note: p.note ? String(p.note) : undefined,
    }))
    .filter(p => p.amount > 0);

  const paidAmount = sumPayments(payments);
  const actor = actorFromUser(req.user);

  const next = {
    ...current,
    totalAmount,
    payments,
    paidAmount,
    updatedAt: new Date().toISOString(),
    updatedBy: actor,
  };

  await run(`UPDATE orders SET data = ?, updated_at = datetime('now') WHERE id = ?`, [JSON.stringify(stripArchiveFields(next)), req.params.id]);
  const out = await get(`SELECT * FROM orders WHERE id = ?`, [req.params.id]);
  res.json(rowToOrder(out));
});

// archive/unarchive (PRIMARY)
app.patch('/api/orders/:id/archive', auth, requireCap('orders:archive'), async (req, res) => {
  const row = await get(`SELECT * FROM orders WHERE id = ?`, [req.params.id]);
  if (!row) return res.status(404).json({ error: 'Not found' });

  const raw = req.body?.archived;
  const isTrue = raw === true || raw === 1 || raw === '1' || String(raw).toLowerCase() === 'true';
  const isFalse = raw === false || raw === 0 || raw === '0' || String(raw).toLowerCase() === 'false';
  if (!isTrue && !isFalse) return res.status(400).json({ error: 'archived must be true or false' });

  const nextArchived = isTrue ? 1 : 0;
  const actor = actorFromUser(req.user);
  const now = new Date().toISOString();

  let payload = {};
  try { payload = JSON.parse(row.data || '{}'); } catch { payload = {}; }
  payload.updatedAt = now;
  payload.updatedBy = actor;

  await run(
    `UPDATE orders
        SET archived = ?,
            archived_at = ?,
            archived_by = ?,
            data = ?,
            updated_at = datetime('now')
      WHERE id = ?`,
    [nextArchived, nextArchived ? now : null, nextArchived ? actor : null, JSON.stringify(payload), req.params.id]
  );

  const out = await get(`SELECT * FROM orders WHERE id = ?`, [req.params.id]);
  res.json(rowToOrder(out));
});

// delete (PRIMARY)
app.delete('/api/orders/:id', auth, requireCap('orders:delete'), async (req, res) => {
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

app.post('/api/accessories', auth, requireCap('accessories:write'), async (req, res) => {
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

app.patch('/api/accessories/:id', auth, requireCap('accessories:write'), async (req, res) => {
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
app.get('/api/stock', auth, requireCap('stock:read'), async (_req, res) => {
  try {
    const rows = await getStockSummary();
    res.json(rows);
  } catch (e) {
    console.error('Failed to load stock summary', e);
    res.status(500).json({ error: 'Failed to load stock' });
  }
});

app.get('/api/stock/movements', auth, requireCap('stock:read'), async (req, res) => {
  try {
    const limit = req.query?.limit ? Number(req.query.limit) : undefined;
    const offset = req.query?.offset ? Number(req.query.offset) : undefined;
    const nameKey = typeof req.query?.nameKey === 'string' ? req.query.nameKey : undefined;
    const rows = await listStockMovements({ limit, offset, nameKey });
    res.json(rows);
  } catch (e) {
    console.error('Failed to load stock movements', e);
    res.status(500).json({ error: 'Failed to load stock movements' });
  }
});

app.get('/api/stock/export', auth, requireCap('stock:read'), async (req, res) => {
  try {
    const filter = String(req.query?.filter || 'all').toLowerCase();
    const rows = await getStockSummary();
    let filtered = rows;
    if (filter === 'available') {
      filtered = rows.filter(r => (Number(r.stock) || 0) > 0);
    } else if (filter === 'low') {
      filtered = rows.filter(r => {
        const st = Number(r.stock) || 0;
        return st > 0 && st <= 2;
      });
    } else if (filter === 'zero') {
      filtered = rows.filter(r => (Number(r.stock) || 0) <= 0);
    }
    const filterLabel = {
      all: 'Tous les articles',
      available: 'Stock > 0',
      low: 'Stock bas (<=2)',
      zero: 'Rupture (<=0)',
    }[filter] || 'Tous les articles';

    const workbook = new ExcelJS.Workbook();
    workbook.creator = actorFromUser(req.user) || 'user';
    workbook.created = new Date();
    const sheet = workbook.addWorksheet('Stock');

    sheet.columns = [
      { header: 'Accessoire', key: 'name', width: 32 },
      { header: 'Stock', key: 'stock', width: 10 },
      { header: 'Entrées', key: 'incoming', width: 12 },
      { header: 'Sorties', key: 'outgoing', width: 12 },
      { header: 'Prix achat', key: 'buyingPrice', width: 14, style: { numFmt: '# ##0.00' } },
      { header: 'Prix vente', key: 'price', width: 14, style: { numFmt: '# ##0.00' } },
      { header: 'Valeur stock', key: 'stockValue', width: 16, style: { numFmt: '# ##0.00' } },
      { header: 'Dernier mouvement', key: 'lastMovement', width: 22, style: { numFmt: 'dd/mm/yyyy hh:mm' } },
    ];

    sheet.addRow(['Export', 'Stock accessoires']);
    sheet.addRow(['Généré le', excelNowLabel()]);
    sheet.addRow(['Filtre', filterLabel]);
    sheet.addRow(['Utilisateur', actorFromUser(req.user)]);
    sheet.addRow([]);

    const headerRow = sheet.addRow(sheet.columns.map(c => c.header));
    headerRow.eachCell(cell => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C81' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        left: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        bottom: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        right: { style: 'thin', color: { argb: 'FFCCCCCC' } },
      };
    });

    const headerRowNumber = headerRow.number;

    filtered.forEach(r => {
      sheet.addRow({
        name: r.name,
        stock: Number(r.stock) || 0,
        incoming: Number(r.incoming) || 0,
        outgoing: Number(r.outgoing) || 0,
        buyingPrice: r.buyingPrice != null ? Number(r.buyingPrice) : null,
        price: r.price != null ? Number(r.price) : null,
        stockValue: (Number(r.buyingPrice) || 0) * (Number(r.stock) || 0),
        lastMovement: r.lastMovementAt ? new Date(r.lastMovementAt) : null,
      });
    });

    const totalsRow = sheet.addRow({
      name: 'TOTAL',
      stock: filtered.reduce((a, r) => a + (Number(r.stock) || 0), 0),
      incoming: filtered.reduce((a, r) => a + (Number(r.incoming) || 0), 0),
      outgoing: filtered.reduce((a, r) => a + (Number(r.outgoing) || 0), 0),
      stockValue: filtered.reduce((a, r) => a + ((Number(r.buyingPrice) || 0) * (Number(r.stock) || 0)), 0),
    });
    totalsRow.font = { bold: true };
    totalsRow.eachCell(cell => {
      cell.border = {
        top: { style: 'double', color: { argb: 'FF444444' } },
        bottom: { style: 'thin', color: { argb: 'FF444444' } },
      };
    });

    sheet.eachRow((row, rowNumber) => {
      if (rowNumber <= headerRowNumber) return;
      if (rowNumber % 2 === 0) {
        row.eachCell(cell => {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F7FB' } };
        });
      }
    });

    sheet.views = [{ state: 'frozen', ySplit: headerRowNumber }];

    setExcelHeaders(res, `stock_${new Date().toISOString().slice(0,10)}`);
    await workbook.xlsx.write(res);
    res.end();
  } catch (e) {
    console.error('Failed to export stock', e);
    res.status(500).json({ error: 'Failed to export stock' });
  }
});

// Manual stock IN (secondary + primary)
app.post('/api/stock', auth, requireCap('stock:write'), async (req, res) => {
  try {
    const { accessoryId, accessoryName, qty, unitCost, note } = req.body || {};
    const q = Number(qty);
    if (!Number.isFinite(q) || q <= 0) return res.status(400).json({ error: 'Quantite invalide' });

    const ref = await resolveAccessoryRef(accessoryId, accessoryName);
    if (!ref || !ref.name) return res.status(400).json({ error: 'Accessoire requis' });

    const actor = actorFromUser(req.user);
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

// ---------- KPI routes ----------
app.get('/api/kpi/sales', auth, requireCap(KPI_VIEW, KPI_FINANCIALS, KPI_PROFIT), async (req, res) => {
  const { from, to, seller, accessory } = req.query;
  const groupBy = String(req.query?.groupBy || 'accessory').toLowerCase();
  const top = req.query?.top;
  if (!['accessory', 'seller', 'month'].includes(groupBy)) {
    return res.status(400).json({ error: 'groupBy must be accessory|seller|month' });
  }

  try {
    await hydrateUserCapabilities(req);
    const data = await computeKpiSales({ from, to, seller, accessory, groupBy, top, user: req.user });
    res.json(data);
  } catch (e) {
    console.error('Failed to load KPI sales', e);
    res.status(500).json({ error: 'Failed to load KPI sales' });
  }
});

app.get('/api/kpi/delivery', auth, requireCap(KPI_VIEW, KPI_FINANCIALS, KPI_PROFIT), async (req, res) => {
  const { from, to, seller, accessory } = req.query;
  const groupBy = String(req.query?.groupBy || 'month').toLowerCase();
  const top = req.query?.top;
  if (!['month', 'seller'].includes(groupBy)) {
    return res.status(400).json({ error: 'groupBy must be month|seller' });
  }

  try {
    await hydrateUserCapabilities(req);
    const data = await computeKpiDelivery({ from, to, seller, accessory, groupBy, top, user: req.user });
    res.json(data);
  } catch (e) {
    console.error('Failed to load KPI delivery', e);
    res.status(500).json({ error: 'Failed to load KPI delivery' });
  }
});

// GET /api/accounting/summary?from=YYYY-MM-DD&to=YYYY-MM-DD&status=all|open|delivered
app.get('/api/accounting/summary', auth, requireCap('accounting:read'), async (req, res) => {
  const { from, to, status = 'all' } = req.query;

  try {
    await hydrateUserCapabilities(req);
    const summary = await computeAccountingSummary({ from, to, status, user: req.user });

    const totals = { ordersCount: summary.ordersCount, itemsCount: summary.itemsCount };
    if (summary.visibility.financials) {
      totals.salesTotal = summary.salesTotal;
      totals.cogsTotal = summary.cogsTotal;
      totals.cogsBooked = summary.cogsBookedTotal;
      totals.requiredCash = summary.cogsTotal;
    }
    if (summary.visibility.profit) {
      totals.profit = summary.profit;
      totals.marginPct = summary.marginPct;
    }

    const byAccessory = summary.visibility.financials
      ? summary.byAccessory
      : summary.byAccessory.map(row => ({ name: row.name, qty: row.qty }));

    res.json({
      filters: summary.filters,
      totals,
      byAccessory,
      requiredCash: summary.visibility.financials ? summary.cogsTotal : undefined,
      visibility: summary.visibility,
    });
  } catch (e) {
    console.error('Failed to load accounting summary', e);
    res.status(500).json({ error: 'Failed to load accounting summary' });
  }
});

app.get('/api/accounting/export', auth, requireCap('accounting:read'), async (req, res) => {
  const { from, to, status = 'open' } = req.query;
  const fieldsParam = String(req.query?.fields || '').split(',').map(s => s.trim()).filter(Boolean);

  try {
    await hydrateUserCapabilities(req);
    const summary = await computeAccountingSummary({ from, to, status, user: req.user });
    if (!summary.visibility.financials) {
      return res.status(403).json({ error: 'Export Excel réservé aux comptes ayant l\'accès financier.' });
    }

    const canSeeProfit = summary.visibility.profit;

    const FIELD_DEFS = {
      ordered: {
        column: { header: 'Qté commandée', key: 'ordered', width: 14 },
        getter: (r) => Number(r.qty) || 0,
        total: (s) => s.byAccessory.reduce((a, r) => a + (Number(r.qty) || 0), 0),
      },
      stockAvailable: {
        column: { header: 'Stock dispo', key: 'stockAvailable', width: 13 },
        getter: (r) => Math.max(0, Number(r.stockAvailable) || 0),
        total: (s) => s.byAccessory.reduce((a, r) => a + Math.max(0, Number(r.stockAvailable) || 0), 0),
      },
      qtyFromStock: {
        column: { header: 'Qté prise sur stock', key: 'qtyFromStock', width: 16 },
        getter: (r) => Number.isFinite(Number(r.qtyFromStock))
          ? Number(r.qtyFromStock)
          : Math.min(Number(r.qty) || 0, Math.max(0, Number(r.stockAvailable) || 0)),
        total: (s) => s.byAccessory.reduce((a, r) => a + (
          Number.isFinite(Number(r.qtyFromStock))
            ? Number(r.qtyFromStock)
            : Math.min(Number(r.qty) || 0, Math.max(0, Number(r.stockAvailable) || 0))
        ), 0),
      },
      toBuy: {
        column: { header: 'Qté à acheter', key: 'toBuy', width: 14 },
        getter: (r) => Number.isFinite(Number(r.qtyToBuy))
          ? Number(r.qtyToBuy)
          : Math.max(0, (Number(r.qty) || 0) - (Math.max(0, Number(r.stockAvailable) || 0))),
        total: (s) => s.byAccessory.reduce((a, r) => a + (
          Number.isFinite(Number(r.qtyToBuy))
            ? Number(r.qtyToBuy)
            : Math.max(0, (Number(r.qty) || 0) - (Math.max(0, Number(r.stockAvailable) || 0)))
        ), 0),
      },
      buyPrice: {
        column: { header: 'PU Achat', key: 'buyPrice', width: 12, style: { numFmt: '# ##0.00' } },
        getter: (r) => Number(r.buy) || 0,
      },
      cashNeeded: {
        column: { header: 'Cash à prévoir (non livrés)', key: 'cashNeeded', width: 23, style: { numFmt: '# ##0.00' } },
        getter: (r) => Number(r.cogsAfterStock ?? r.cogs ?? 0) || 0,
        total: (s) => s.cogsTotal,
      },
      cogsBooked: {
        column: { header: 'COGS total (réservé)', key: 'cogsBooked', width: 20, style: { numFmt: '# ##0.00' } },
        getter: (r) => Number(r.cogsBooked) || 0,
        total: (s) => s.cogsBookedTotal,
      },
      sellPrice: {
        column: { header: 'PU Vente', key: 'sellPrice', width: 12, style: { numFmt: '# ##0.00' } },
        getter: (r) => Number(r.sell) || 0,
      },
      sales: {
        column: { header: 'CA attendu', key: 'sales', width: 14, style: { numFmt: '# ##0.00' } },
        getter: (r) => Number(r.sales) || ((Number(r.sell) || 0) * (Number(r.qty) || 0)),
        total: (s) => s.salesTotal,
      },
      profit: {
        column: { header: 'Profit', key: 'profit', width: 12, style: { numFmt: '# ##0.00' } },
        getter: (r) => {
          const sales = Number(r.sales) || ((Number(r.sell) || 0) * (Number(r.qty) || 0));
          const cogs = Number(r.cogsAfterStock ?? r.cogs ?? 0) || 0;
          return sales - cogs;
        },
        total: (s) => s.profit,
      },
      marginPct: {
        column: { header: 'Marge %', key: 'marginPct', width: 12, style: { numFmt: '0.00%' } },
        getter: (r) => {
          const sales = Number(r.sales) || ((Number(r.sell) || 0) * (Number(r.qty) || 0));
          const cogs = Number(r.cogsAfterStock ?? r.cogs ?? 0) || 0;
          if (sales <= 0) return 0;
          return (sales - cogs) / sales;
        },
        total: (s) => (s.salesTotal > 0 ? (s.profit / s.salesTotal) : 0),
      },
    };

    const DEFAULT_FIELDS = ['ordered', 'stockAvailable', 'qtyFromStock', 'toBuy', 'cashNeeded', 'cogsBooked', 'sales', 'profit', 'marginPct'];
    let activeKeys = fieldsParam.length ? fieldsParam.filter(k => FIELD_DEFS[k]) : DEFAULT_FIELDS;
    if (!canSeeProfit) {
      activeKeys = activeKeys.filter(k => !['profit', 'marginPct'].includes(k));
    }
    // Ensure unique order
    activeKeys = activeKeys.filter((k, idx) => activeKeys.indexOf(k) === idx);

    const workbook = new ExcelJS.Workbook();
    workbook.creator = actorFromUser(req.user) || 'user';
    workbook.created = new Date();
    const sheet = workbook.addWorksheet('Accounting');

    const columns = [{ header: 'Accessoire', key: 'name', width: 30 }, ...activeKeys.map(k => FIELD_DEFS[k].column)];
    sheet.columns = columns;

    sheet.addRow(['Export', 'Comptabilité accessoires']);
    sheet.addRow(['Généré le', excelNowLabel()]);
    sheet.addRow(['Statut', String(status || 'open')]);
    sheet.addRow(['Période', `${from || '—'} → ${to || '—'}`]);
    sheet.addRow(['Utilisateur', actorFromUser(req.user)]);
    sheet.addRow([]);

    const headerRow = sheet.addRow(columns.map(c => c.header));
    headerRow.eachCell(cell => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F4C81' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        left: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        bottom: { style: 'thin', color: { argb: 'FFCCCCCC' } },
        right: { style: 'thin', color: { argb: 'FFCCCCCC' } },
      };
    });
    const headerRowNumber = headerRow.number;

    summary.byAccessory.forEach(r => {
      const payload = { name: r.name };
      activeKeys.forEach(k => {
        payload[FIELD_DEFS[k].column.key] = FIELD_DEFS[k].getter(r);
      });
      sheet.addRow(payload);
    });

    const totalsPayload = { name: 'TOTAL' };
    activeKeys.forEach(k => {
      const totalFn = FIELD_DEFS[k].total;
      if (typeof totalFn === 'function') {
        totalsPayload[FIELD_DEFS[k].column.key] = totalFn(summary);
      }
    });
    const totalsRow = sheet.addRow(totalsPayload);
    totalsRow.font = { bold: true };
    totalsRow.eachCell(cell => {
      cell.border = {
        top: { style: 'double', color: { argb: 'FF444444' } },
        bottom: { style: 'thin', color: { argb: 'FF444444' } },
      };
    });

    sheet.eachRow((row, rowNumber) => {
      if (rowNumber <= headerRowNumber) return;
      if (rowNumber % 2 === 0) {
        row.eachCell(cell => {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F7FB' } };
        });
      }
    });

    sheet.views = [{ state: 'frozen', ySplit: headerRowNumber }];

    setExcelHeaders(res, `accounting_${String(status || 'open')}_${new Date().toISOString().slice(0,10)}`);
    await workbook.xlsx.write(res);
    res.end();
  } catch (e) {
    console.error('Failed to export accounting', e);
    res.status(500).json({ error: 'Failed to export accounting' });
  }
});


// health
app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`API listening on http://localhost:${PORT}`);
  console.log(`DB at ${path.resolve(DB_PATH)}`);
});
