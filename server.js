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
const ALLOWED_ORIGINS = new Set(
  String(process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
);
const VERSION = '1.1.0';

app.disable('x-powered-by');
// Altare/reverse proxy provides one trusted hop; use X-Forwarded-For for rate limits.
app.set('trust proxy', 1);

// ---------- Security headers ----------
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' https://fonts.googleapis.com 'unsafe-inline'",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; ')
  );
  next();
});

// ---------- CORS ----------
// /api/verify stays public. Other API routes are same-origin only unless
// ALLOWED_ORIGINS is explicitly configured.
app.use((req, res, next) => {
  const origin = req.headers.origin;
  const isVerify = req.path === '/api/verify';
  const allowed =
    !!origin && (ALLOWED_ORIGINS.has(origin) || (isVerify && ALLOWED_ORIGINS.size === 0));

  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader(
      'Access-Control-Allow-Methods',
      isVerify ? 'POST, OPTIONS' : 'GET, POST, PUT, DELETE, OPTIONS'
    );
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-admin-key');
    res.setHeader('Access-Control-Max-Age', '600');
  }

  if (req.method === 'OPTIONS') {
    if (!allowed) return res.status(403).json({ ok: false, error: 'Origin không được phép' });
    return res.status(204).end();
  }
  next();
});

app.use(express.json({ limit: '16kb' }));
app.use(express.static(path.join(__dirname, 'public'), { index: false }));

// ---------- Rate limiting (in-memory, per process) ----------
const rateBuckets = new Map();

function clientIp(req) {
  return String(req.ip || req.socket.remoteAddress || 'unknown').slice(0, 100);
}

function rateLimiter(prefix, windowMs, max) {
  return function (req, res, next) {
    const now = Date.now();
    const key = prefix + ':' + clientIp(req);

    if (rateBuckets.size > 5000) {
      for (const [k, v] of rateBuckets) {
        if (v.reset <= now) rateBuckets.delete(k);
      }
    }

    let bucket = rateBuckets.get(key);
    if (!bucket || bucket.reset <= now) bucket = { count: 0, reset: now + windowMs };
    bucket.count += 1;
    rateBuckets.set(key, bucket);

    if (bucket.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((bucket.reset - now) / 1000)));
      return res.status(429).json({ ok: false, error: 'Quá nhiều yêu cầu. Vui lòng thử lại sau.' });
    }
    next();
  };
}

const apiLimiter = rateLimiter('api', 15 * 60 * 1000, 300);
const verifyLimiter = rateLimiter('verify', 60 * 1000, 120);

app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  apiLimiter(req, res, next);
});
app.use('/api/verify', verifyLimiter);

// ---------- Storage ----------
function ensureStore() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, '[]', { encoding: 'utf8', mode: 0o600 });
  }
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
  const tmp = DATA_FILE + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(keys, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, DATA_FILE);
  try {
    fs.chmodSync(DATA_FILE, 0o600);
  } catch {
    /* best effort on platforms without chmod */
  }
}

function genKey(plan) {
  const prefix = plan === 'pro' ? 'PRO' : 'PLUS';
  const rand = crypto.randomBytes(9).toString('base64url').toUpperCase().replace(/[^A-Z0-9]/g, 'X').slice(0, 12);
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
  return String(plan || '').toLowerCase().trim() === 'pro' ? 'pro' : 'plus';
}

function isValidPlan(plan) {
  const p = String(plan || '').toLowerCase().trim();
  return p === 'plus' || p === 'pro';
}

function parseDurationDays(value) {
  if (value === null || value === undefined || value === '' || value === 'permanent') return null;
  return parsePositiveDays(value);
}

function parsePositiveDays(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1 || n > 36500) return NaN;
  return Math.floor(n);
}

function addDays(baseDate, days) {
  const d = new Date(baseDate);
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

function cleanText(value) {
  return String(value || '').replace(/[\u0000-\u001F\u007F]/g, '');
}

function sanitizeNote(note) {
  return cleanText(note).trim().slice(0, 200);
}

function sanitizeDeviceName(name) {
  return cleanText(name).trim().slice(0, 120) || 'Unknown device';
}

function sanitizeDeviceId(id) {
  return cleanText(id).trim().slice(0, 200);
}

function sanitizeCustomKey(value) {
  const s = cleanText(value).trim().toUpperCase();
  if (!s) return '';
  if (s.length > 64 || !/^[A-Z0-9-]+$/.test(s) || s.includes('--')) return null;
  return s;
}

function validateMaxDevices(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(999, Math.floor(n));
}

function parseDateWithinRange(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const max = 100 * 365 * 24 * 60 * 60 * 1000;
  if (Math.abs(d.getTime() - Date.now()) > max) return null;
  return d;
}

function safeEqual(a, b) {
  const ah = crypto.createHash('sha256').update(String(a)).digest();
  const bh = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ah, bh);
}

// ---------- Admin authentication ----------
const ADMIN_FAIL_WINDOW = 15 * 60 * 1000;
const ADMIN_FAIL_MAX = 10;
const adminFailures = new Map();

function requireAdmin(req, res, next) {
  if (!ADMIN_KEY) return next();

  const ip = clientIp(req);
  const now = Date.now();
  const fail = adminFailures.get(ip);
  if (fail && fail.reset > now && fail.count >= ADMIN_FAIL_MAX) {
    res.setHeader('Retry-After', String(Math.ceil((fail.reset - now) / 1000)));
    return res.status(429).json({ ok: false, error: 'Quá nhiều lần thử ADMIN_KEY. Thử lại sau.' });
  }

  // Header only: query strings leak via logs, history and Referer.
  const provided = String(req.get('x-admin-key') || '').trim();
  if (provided && safeEqual(provided, ADMIN_KEY)) {
    adminFailures.delete(ip);
    return next();
  }

  const nextFail = fail && fail.reset > now ? fail : { count: 0, reset: now + ADMIN_FAIL_WINDOW };
  nextFail.count += 1;
  adminFailures.set(ip, nextFail);

  return res.status(401).json({ ok: false, error: 'Unauthorized: cần ADMIN_KEY để quản lý key.' });
}

// ---------- Routes ----------
app.get('/api/config', (req, res) => {
  res.json({ ok: true, adminRequired: !!ADMIN_KEY, version: VERSION });
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, time: new Date().toISOString(), version: VERSION });
});

app.get('/api/keys', requireAdmin, (req, res) => {
  const { plan, status, q } = req.query;
  let keys = loadKeys().map(decorate);
  if (plan) keys = keys.filter((k) => k.plan === normalizePlan(plan));
  if (status) keys = keys.filter((k) => k.status === String(status));
  if (q) {
    const s = String(q).toLowerCase().trim().slice(0, 100);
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

app.post('/api/keys', requireAdmin, (req, res) => {
  if (req.body.plan !== undefined && !isValidPlan(req.body.plan)) {
    return res.status(400).json({ ok: false, error: 'Hạng key không hợp lệ' });
  }
  const plan = normalizePlan(req.body.plan);
  const maxDevices = validateMaxDevices(req.body.maxDevices ?? 1);
  const note = sanitizeNote(req.body.note);
  const durationDays = parseDurationDays(req.body.durationDays);
  const customKey = sanitizeCustomKey(req.body.customKey);

  if (Number.isNaN(durationDays)) {
    return res.status(400).json({ ok: false, error: 'Số ngày không hợp lệ' });
  }
  if (customKey === null) {
    return res.status(400).json({ ok: false, error: 'Key tùy chỉnh không hợp lệ' });
  }

  const keys = loadKeys();
  let keyStr = customKey;
  if (keyStr) {
    if (keys.some((k) => String(k.key).toUpperCase() === keyStr)) {
      return res.status(400).json({ ok: false, error: 'Key đã tồn tại' });
    }
  } else {
    do {
      keyStr = genKey(plan);
    } while (keys.some((k) => k.key === keyStr));
  }

  const createdAt = nowISO();
  const expiresAt = durationDays === null ? null : addDays(createdAt, durationDays);

  const record = {
    id: crypto.randomUUID(),
    key: keyStr,
    plan,
    note,
    maxDevices,
    devices: [],
    createdAt,
    expiresAt,
    revoked: false,
    lastUsedAt: null,
  };

  keys.push(record);
  saveKeys(keys);
  res.json({ ok: true, key: decorate(record) });
});

app.put('/api/keys/:id', requireAdmin, (req, res) => {
  const keys = loadKeys();
  const record = findKey(keys, req.params.id);
  if (!record) return res.status(404).json({ ok: false, error: 'Không tìm thấy key' });

  if (req.body.plan !== undefined) {
    if (!isValidPlan(req.body.plan)) {
      return res.status(400).json({ ok: false, error: 'Hạng key không hợp lệ' });
    }
    record.plan = normalizePlan(req.body.plan);
  }
  if (req.body.maxDevices !== undefined) record.maxDevices = validateMaxDevices(req.body.maxDevices);
  if (req.body.note !== undefined) record.note = sanitizeNote(req.body.note);
  if (req.body.revoked !== undefined) record.revoked = !!req.body.revoked;

  if (req.body.expiresAt !== undefined) {
    if (req.body.expiresAt === null || req.body.expiresAt === '' || req.body.expiresAt === 'permanent') {
      record.expiresAt = null;
    } else {
      const d = parseDateWithinRange(req.body.expiresAt);
      if (!d) return res.status(400).json({ ok: false, error: 'Ngày hết hạn không hợp lệ' });
      record.expiresAt = d.toISOString();
    }
  }

  saveKeys(keys);
  res.json({ ok: true, key: decorate(record) });
});

app.post('/api/keys/:id/extend', requireAdmin, (req, res) => {
  const keys = loadKeys();
  const record = findKey(keys, req.params.id);
  if (!record) return res.status(404).json({ ok: false, error: 'Không tìm thấy key' });

  const { days, permanent } = req.body || {};
  if (permanent === true) {
    record.expiresAt = null;
    record.revoked = false;
    saveKeys(keys);
    return res.json({ ok: true, key: decorate(record) });
  }

  const n = parsePositiveDays(days);
  if (Number.isNaN(n)) {
    return res.status(400).json({ ok: false, error: 'Số ngày gia hạn không hợp lệ' });
  }

  const base = record.expiresAt && new Date(record.expiresAt).getTime() > Date.now()
    ? record.expiresAt
    : nowISO();
  record.expiresAt = addDays(base, n);
  record.revoked = false;
  saveKeys(keys);
  res.json({ ok: true, key: decorate(record) });
});

app.post('/api/keys/:id/reset-devices', requireAdmin, (req, res) => {
  const keys = loadKeys();
  const record = findKey(keys, req.params.id);
  if (!record) return res.status(404).json({ ok: false, error: 'Không tìm thấy key' });
  record.devices = [];
  saveKeys(keys);
  res.json({ ok: true, key: decorate(record) });
});

app.delete('/api/keys/:id', requireAdmin, (req, res) => {
  const keys = loadKeys();
  const idx = keys.findIndex((k) => k.id === req.params.id);
  if (idx === -1) return res.status(404).json({ ok: false, error: 'Không tìm thấy key' });
  const [removed] = keys.splice(idx, 1);
  saveKeys(keys);
  res.json({ ok: true, removed: decorate(removed) });
});

app.post('/api/verify', (req, res) => {
  const keyInput = cleanText(req.body.key).trim().toUpperCase();
  const deviceId = sanitizeDeviceId(req.body.deviceId);
  const deviceName = sanitizeDeviceName(req.body.deviceName);

  if (!keyInput || keyInput.length > 64 || !/^[A-Z0-9-]{4,64}$/.test(keyInput)) {
    return res.status(400).json({ ok: false, error: 'Key không hợp lệ' });
  }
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

// SPA fallback (works on both Express 4 and 5)
app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err && (err.status === 400 || err.type === 'entity.parse.failed') ? 400 : 500;
  if (status === 500) console.error('[webkey]', err && err.message ? err.message : err);
  res.status(status).json({ ok: false, error: status === 400 ? 'Dữ liệu không hợp lệ' : 'Có lỗi xảy ra' });
});

app.listen(PORT, HOST, () => {
  console.log(`WebKey đang chạy tại http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  if (ADMIN_KEY) console.log('ADMIN_KEY đang bật: chỉ chấp nhận header x-admin-key cho API quản lý.');
  if (ALLOWED_ORIGINS.size) console.log('CORS được phép cho: ' + Array.from(ALLOWED_ORIGINS).join(', '));
});
