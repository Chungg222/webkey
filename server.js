const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const ADMIN_KEY = String(process.env.ADMIN_KEY || '').trim();
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'keys.json');

// When behind Nginx/Caddy/Cloudflare on a subdomain
app.set('trust proxy', 1);

// Simple CORS (useful when verify API is called from another app/domain)
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-key');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

app.use(express.json({ limit: '128kb' }));
app.use(express.static(path.join(__dirname, 'public')));

function ensureStore() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE, '[]', 'utf8');
}

function loadKeys() {
  ensureStore();
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function saveKeys(keys) {
  ensureStore();
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(keys, null, 2), 'utf8');
  fs.renameSync(tmp, DATA_FILE);
}

function genKey(plan) {
  const prefix = plan === 'pro' ? 'PRO' : 'PLUS';
  const rand = crypto.randomBytes(9).toString('base64url').toUpperCase().replace(/[^A-Z0-9]/g, 'X').slice(0, 12);
  // format XXXX-XXXX-XXXX
  const body = (rand + crypto.randomBytes(6).toString('hex').toUpperCase()).slice(0, 12);
  return `${prefix}-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

function nowISO() {
  return new Date().toISOString();
}

function computeStatus(key) {
  if (key.revoked) return 'revoked';
  if (key.expiresAt) {
    const exp = new Date(key.expiresAt).getTime();
    if (!Number.isNaN(exp) && exp < Date.now()) return 'expired';
  }
  return 'active';
}

function decorate(key) {
  const status = computeStatus(key);
  const devices = Array.isArray(key.devices) ? key.devices : [];
  return {
    ...key,
    devices,
    deviceCount: devices.length,
    status,
    isPermanent: !key.expiresAt,
  };
}

function findKey(keys, id) {
  return keys.find((k) => k.id === id);
}

function normalizePlan(plan) {
  const p = String(plan || '').toLowerCase().trim();
  return p === 'pro' ? 'pro' : 'plus';
}

function parseDurationDays(value) {
  if (value === null || value === undefined || value === '' || value === 'permanent') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return NaN;
  return Math.floor(n);
}

function addDays(baseDate, days) {
  const d = new Date(baseDate);
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

function sanitizeNote(note) {
  return String(note || '').trim().slice(0, 200);
}

function sanitizeDeviceName(name) {
  return String(name || '').trim().slice(0, 120) || 'Unknown device';
}

function validateMaxDevices(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(999, Math.floor(n));
}

function requireAdmin(req, res, next) {
  if (!ADMIN_KEY) return next();
  const provided =
    String(req.get('x-admin-key') || '').trim() ||
    String(req.query.adminKey || '').trim();
  if (provided && provided === ADMIN_KEY) return next();
  return res.status(401).json({
    ok: false,
    error: 'Unauthorized: cần ADMIN_KEY để quản lý key.',
  });
}

// Public config for UI
app.get('/api/config', (req, res) => {
  res.json({ ok: true, adminRequired: !!ADMIN_KEY, version: '1.0.0' });
});

// Health check (public)
app.get('/api/health', (req, res) => {
  res.json({ ok: true, time: new Date().toISOString() });
});

// List keys
app.get('/api/keys', requireAdmin, (req, res) => {
  const { plan, status, q } = req.query;
  let keys = loadKeys().map(decorate);
  if (plan) keys = keys.filter((k) => k.plan === normalizePlan(plan));
  if (status) keys = keys.filter((k) => k.status === String(status));
  if (q) {
    const s = String(q).toLowerCase().trim();
    keys = keys.filter(
      (k) =>
        k.key.toLowerCase().includes(s) ||
        (k.note || '').toLowerCase().includes(s) ||
        k.id.toLowerCase().includes(s)
    );
  }
  keys.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json({ ok: true, keys });
});

// Create key
app.post('/api/keys', requireAdmin, (req, res) => {
  const plan = normalizePlan(req.body.plan);
  const maxDevices = validateMaxDevices(req.body.maxDevices ?? 1);
  const note = sanitizeNote(req.body.note);
  const durationDays = parseDurationDays(req.body.durationDays);

  if (Number.isNaN(durationDays)) {
    return res.status(400).json({ ok: false, error: 'Số ngày không hợp lệ' });
  }

  const keys = loadKeys();
  let keyStr = (req.body.customKey && String(req.body.customKey).trim()) || '';
  if (keyStr) {
    keyStr = keyStr.trim().toUpperCase();
    if (keys.some((k) => k.key.toUpperCase() === keyStr)) {
      return res.status(400).json({ ok: false, error: 'Key đã tồn tại' });
    }
  } else {
    // ensure unique
    do {
      keyStr = genKey(plan);
    } while (keys.some((k) => k.key === keyStr));
  }

  const createdAt = nowISO();
  const expiresAt = durationDays === null ? null : addDays(createdAt, durationDays);

  const record = {
    id: crypto.randomUUID(),
    key: keyStr,
    plan, // 'plus' | 'pro'
    note,
    maxDevices,
    devices: [],
    createdAt,
    expiresAt, // null = permanent
    revoked: false,
    lastUsedAt: null,
  };

  keys.push(record);
  saveKeys(keys);
  res.json({ ok: true, key: decorate(record) });
});

// Update key
app.put('/api/keys/:id', requireAdmin, (req, res) => {
  const keys = loadKeys();
  const record = findKey(keys, req.params.id);
  if (!record) return res.status(404).json({ ok: false, error: 'Không tìm thấy key' });

  if (req.body.plan !== undefined) record.plan = normalizePlan(req.body.plan);
  if (req.body.maxDevices !== undefined) record.maxDevices = validateMaxDevices(req.body.maxDevices);
  if (req.body.note !== undefined) record.note = sanitizeNote(req.body.note);
  if (req.body.revoked !== undefined) record.revoked = !!req.body.revoked;

  // Handle expiry update
  if (req.body.expiresAt !== undefined) {
    if (req.body.expiresAt === null || req.body.expiresAt === '' || req.body.expiresAt === 'permanent') {
      record.expiresAt = null;
    } else {
      const d = new Date(req.body.expiresAt);
      if (Number.isNaN(d.getTime())) {
        return res.status(400).json({ ok: false, error: 'Ngày hết hạn không hợp lệ' });
      }
      record.expiresAt = d.toISOString();
    }
  }

  saveKeys(keys);
  res.json({ ok: true, key: decorate(record) });
});

// Extend key
app.post('/api/keys/:id/extend', requireAdmin, (req, res) => {
  const keys = loadKeys();
  const record = findKey(keys, req.params.id);
  if (!record) return res.status(404).json({ ok: false, error: 'Không tìm thấy key' });

  const { days, permanent } = req.body || {};
  if (permanent) {
    record.expiresAt = null;
    record.revoked = false;
    saveKeys(keys);
    return res.json({ ok: true, key: decorate(record) });
  }

  const n = Number(days);
  if (!Number.isFinite(n) || n <= 0) {
    return res.status(400).json({ ok: false, error: 'Số ngày gia hạn không hợp lệ' });
  }

  const base = record.expiresAt && new Date(record.expiresAt).getTime() > Date.now()
    ? record.expiresAt
    : nowISO();
  record.expiresAt = addDays(base, Math.floor(n));
  record.revoked = false;
  saveKeys(keys);
  res.json({ ok: true, key: decorate(record) });
});

// Reset devices
app.post('/api/keys/:id/reset-devices', requireAdmin, (req, res) => {
  const keys = loadKeys();
  const record = findKey(keys, req.params.id);
  if (!record) return res.status(404).json({ ok: false, error: 'Không tìm thấy key' });
  record.devices = [];
  saveKeys(keys);
  res.json({ ok: true, key: decorate(record) });
});

// Delete key
app.delete('/api/keys/:id', requireAdmin, (req, res) => {
  const keys = loadKeys();
  const idx = keys.findIndex((k) => k.id === req.params.id);
  if (idx === -1) return res.status(404).json({ ok: false, error: 'Không tìm thấy key' });
  const [removed] = keys.splice(idx, 1);
  saveKeys(keys);
  res.json({ ok: true, removed: decorate(removed) });
});

// Verify / activate key (for client apps)
app.post('/api/verify', (req, res) => {
  const keyInput = String(req.body.key || '').trim().toUpperCase();
  const deviceId = String(req.body.deviceId || '').trim().slice(0, 200);
  const deviceName = sanitizeDeviceName(req.body.deviceName);

  if (!keyInput) return res.status(400).json({ ok: false, error: 'Thiếu key' });
  if (!deviceId) return res.status(400).json({ ok: false, error: 'Thiếu deviceId' });

  const keys = loadKeys();
  const record = keys.find((k) => String(k.key).toUpperCase() === keyInput);
  if (!record) return res.status(404).json({ ok: false, valid: false, error: 'Key không tồn tại' });

  const status = computeStatus(record);
  if (status === 'revoked') {
    return res.status(403).json({ ok: false, valid: false, error: 'Key đã bị thu hồi', plan: record.plan, status });
  }
  if (status === 'expired') {
    return res.status(403).json({ ok: false, valid: false, error: 'Key đã hết hạn', plan: record.plan, status, expiresAt: record.expiresAt });
  }

  record.devices = Array.isArray(record.devices) ? record.devices : [];
  let device = record.devices.find((d) => d.id === deviceId);
  if (!device) {
    if (record.devices.length >= (record.maxDevices || 1)) {
      return res.status(403).json({
        ok: false,
        valid: false,
        error: 'Đã đạt giới hạn số thiết bị',
        plan: record.plan,
        status,
        maxDevices: record.maxDevices,
        deviceCount: record.devices.length,
      });
    }
    device = { id: deviceId, name: deviceName, activatedAt: nowISO(), lastSeenAt: nowISO() };
    record.devices.push(device);
  } else {
    device.name = deviceName || device.name;
    device.lastSeenAt = nowISO();
  }

  record.lastUsedAt = nowISO();
  saveKeys(keys);

  res.json({
    ok: true,
    valid: true,
    plan: record.plan,
    status: 'active',
    expiresAt: record.expiresAt,
    isPermanent: !record.expiresAt,
    maxDevices: record.maxDevices,
    deviceCount: record.devices.length,
    device,
    key: record.key,
  });
});

// Simple stats
app.get('/api/stats', requireAdmin, (req, res) => {
  const keys = loadKeys().map(decorate);
  const stats = {
    total: keys.length,
    active: keys.filter((k) => k.status === 'active').length,
    expired: keys.filter((k) => k.status === 'expired').length,
    revoked: keys.filter((k) => k.status === 'revoked').length,
    plus: keys.filter((k) => k.plan === 'plus').length,
    pro: keys.filter((k) => k.plan === 'pro').length,
  };
  res.json({ ok: true, stats });
});

// SPA fallback (Express 5 compatible)
app.get('/{*splat}', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`WebKey đang chạy tại http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  if (ADMIN_KEY) console.log('ADMIN_KEY đang bật: yêu cầu header x-admin-key cho API quản lý.');
});
