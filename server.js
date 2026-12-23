const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { GETKEY_PLANS, registerGetKey } = require('./getkey');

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
const VERSION = '1.2.0';
const LICENSE_PRODUCT = process.env.LICENSE_PRODUCT || 'pr-surf-ext';
const LICENSE_TOKEN_TTL_SEC = Math.max(300, Number(process.env.LICENSE_TOKEN_TTL_SEC) || 20 * 60); // short-lived token (20m)
const LICENSE_SIGNING_KEY_FILE = process.env.LICENSE_SIGNING_KEY_FILE
  ? path.resolve(process.env.LICENSE_SIGNING_KEY_FILE)
  : path.join(DATA_DIR, 'license_signing_ed25519.json');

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
  const isPublicLicense = req.path === '/api/verify' || req.path === '/api/license/public-key';
  const isVerify = req.path === '/api/verify';
  const isGetKey = /^\/api\/getkey(?:\/|$)/i.test(req.path);
  const allowed =
    !isGetKey && !!origin && (ALLOWED_ORIGINS.has(origin) || (isPublicLicense && ALLOWED_ORIGINS.size === 0));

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
    if (!allowed) return res.status(403).json({ ok: false, error: 'Origin khĂ´ng Ä‘Æ°á»£c phĂ©p' });
    return res.status(204).end();
  }
  next();
});

app.use(express.json({ limit: '16kb' }));
app.use(express.static(path.join(__dirname, 'public'), { index: false }));

// ---------- Rate limiting (in-memory, per process) ----------
const rateBuckets = new Map();
const MAX_RATE_BUCKETS = 10000;

setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of rateBuckets) {
    if (bucket.reset <= now) rateBuckets.delete(key);
  }
}, 60000).unref();

function clientIp(req) {
  return String(req.ip || req.socket.remoteAddress || 'unknown').slice(0, 100);
}

function rateLimiter(prefix, windowMs, max, { global = false } = {}) {
  return function (req, res, next) {
    const now = Date.now();
    const key = global ? prefix : prefix + ':' + clientIp(req);

    let bucket = rateBuckets.get(key);
    if (!bucket && rateBuckets.size >= MAX_RATE_BUCKETS) {
      res.setHeader('Retry-After', '60');
      return res.status(429).json({ ok: false, error: 'Quá nhiều yêu cầu. Vui lòng thử lại sau.' });
    }
    if (!bucket || bucket.reset <= now) bucket = { count: 0, reset: now + windowMs };
    bucket.count += 1;
    rateBuckets.set(key, bucket);

    if (bucket.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((bucket.reset - now) / 1000)));
      return res.status(429).json({ ok: false, error: 'QuĂ¡ nhiá»u yĂªu cáº§u. Vui lĂ²ng thá»­ láº¡i sau.' });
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

// ---------- License signing (Ed25519) ----------
// Signs /api/verify responses so the extension can reject forged "valid" replies.
// Key is generated once and stored in DATA_DIR (persisted by Altare data folder).
let licenseSigning = null;

function b64urlEncode(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function b64urlDecode(str) {
  const b64 = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 ? '='.repeat(4 - b64.length % 4) : '';
  return Buffer.from(b64 + pad, 'base64');
}
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

function loadOrCreateLicenseSigner() {
  if (licenseSigning) return licenseSigning;
  ensureStore();
  if (fs.existsSync(LICENSE_SIGNING_KEY_FILE)) {
    const raw = JSON.parse(fs.readFileSync(LICENSE_SIGNING_KEY_FILE, 'utf8'));
    const publicKey = crypto.createPublicKey({ key: b64urlDecode(raw.publicKeyDerB64), format: 'der', type: 'spki' });
    const privateKey = crypto.createPrivateKey({ key: b64urlDecode(raw.privateKeyDerB64), format: 'der', type: 'pkcs8' });
    licenseSigning = { publicKey, privateKey, publicKeyDerB64: raw.publicKeyDerB64 };
    return licenseSigning;
  }
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const publicKeyDerB64 = b64urlEncode(publicKey.export({ format: 'der', type: 'spki' }));
  const privateKeyDerB64 = b64urlEncode(privateKey.export({ format: 'der', type: 'pkcs8' }));
  const payload = {
    alg: 'Ed25519',
    createdAt: nowISO(),
    publicKeyDerB64,
    privateKeyDerB64,
  };
  fs.writeFileSync(LICENSE_SIGNING_KEY_FILE, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(LICENSE_SIGNING_KEY_FILE, 0o600); } catch {}
  licenseSigning = { publicKey, privateKey, publicKeyDerB64 };
  return licenseSigning;
}

function getLicensePublicKeyB64() {
  return loadOrCreateLicenseSigner().publicKeyDerB64;
}

function signLicensePayload(payload) {
  const signer = loadOrCreateLicenseSigner();
  const message = Buffer.from(canonicalJson(payload));
  const sig = crypto.sign(null, message, signer.privateKey); // Ed25519
  return b64urlEncode(sig);
}

function makeLicenseToken(record, device, product) {
  const iat = Math.floor(Date.now() / 1000);
  const expLimit = record.expiresAt ? Math.floor(new Date(record.expiresAt).getTime() / 1000) : (iat + LICENSE_TOKEN_TTL_SEC);
  const exp = Math.min(iat + LICENSE_TOKEN_TTL_SEC, expLimit);
  const payload = {
    v: 1,
    alg: 'Ed25519',
    product: product || LICENSE_PRODUCT,
    kid: b64urlEncode(crypto.createHash('sha256').update(getLicensePublicKeyB64()).digest()).slice(0, 16),
    iat,
    exp,
    keyId: record.id,
    key: String(record.key || '').toUpperCase(),
    plan: record.plan,
    status: 'active',
    expiresAt: record.expiresAt || null,
    isPermanent: !record.expiresAt,
    maxDevices: record.maxDevices,
    deviceCount: Array.isArray(record.devices) ? record.devices.length : 0,
    deviceId: device.id,
  };
  return { payload, sig: signLicensePayload(payload) };
}

// ---------- Storage ----------
function ensureStore() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(DATA_FILE, '[]', { encoding: 'utf8', mode: 0o600 });
  }
}

function loadKeys() {
  ensureStore();
  const keys = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  if (!Array.isArray(keys)) throw new Error('Dữ liệu keys.json không hợp lệ.');
  return keys;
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
  const prefix = plan.toUpperCase();
  const rand = crypto.randomBytes(9).toString('base64url').toUpperCase().replace(/[^A-Z0-9]/g, 'X').slice(0, 12);
  const body = (rand + crypto.randomBytes(6).toString('hex').toUpperCase()).slice(0, 12);
  return `${prefix}-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

function createKeyRecord(keys, { plan, maxDevices, note, durationDays, customKey }) {
  let key = customKey;
  if (!key) {
    const existing = new Set(keys.map((record) => String(record.key).toUpperCase()));
    do {
      key = genKey(plan);
    } while (existing.has(key));
  }
  const createdAt = nowISO();
  const record = {
    id: crypto.randomUUID(),
    key,
    plan,
    note,
    maxDevices,
    devices: [],
    createdAt,
    expiresAt: durationDays === null ? null : addDays(createdAt, durationDays),
    revoked: false,
    lastUsedAt: null,
  };
  keys.push(record);
  saveKeys(keys);
  return record;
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
  const normalized = String(plan || '').toLowerCase().trim();
  return Object.hasOwn(GETKEY_PLANS, normalized) ? normalized : 'plus';
}

function isValidPlan(plan) {
  const p = String(plan || '').toLowerCase().trim();
  return Object.hasOwn(GETKEY_PLANS, p);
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
    return res.status(429).json({ ok: false, error: 'QuĂ¡ nhiá»u láº§n thá»­ ADMIN_KEY. Thá»­ láº¡i sau.' });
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

  return res.status(401).json({ ok: false, error: 'Unauthorized: cáº§n ADMIN_KEY Ä‘á»ƒ quáº£n lĂ½ key.' });
}

// ---------- Routes ----------
app.get('/api/config', (req, res) => {
  res.json({ ok: true, adminRequired: !!ADMIN_KEY, version: VERSION });
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, time: new Date().toISOString(), version: VERSION });
});

app.get('/api/license/public-key', (req, res) => {
  // Public key used by the extension to verify signed license tokens.
  res.json({ ok: true, alg: 'Ed25519', product: LICENSE_PRODUCT, publicKey: getLicensePublicKeyB64() });
});

registerGetKey(app, {
  rateLimiter,
  adminConfigured: Boolean(ADMIN_KEY),
  issueKey(plan, { maxDevices, days }) {
    const record = createKeyRecord(loadKeys(), {
      plan, maxDevices, durationDays: days, note: 'Cấp tự động qua Get Key',
    });
    return { key: record.key, expiresAt: record.expiresAt, maxDevices };
  },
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
    return res.status(400).json({ ok: false, error: 'Háº¡ng key khĂ´ng há»£p lá»‡' });
  }
  const plan = normalizePlan(req.body.plan);
  const maxDevices = validateMaxDevices(req.body.maxDevices ?? 1);
  const note = sanitizeNote(req.body.note);
  const durationDays = parseDurationDays(req.body.durationDays);
  const customKey = sanitizeCustomKey(req.body.customKey);

  if (Number.isNaN(durationDays)) {
    return res.status(400).json({ ok: false, error: 'Sá»‘ ngĂ y khĂ´ng há»£p lá»‡' });
  }
  if (customKey === null) {
    return res.status(400).json({ ok: false, error: 'Key tĂ¹y chá»‰nh khĂ´ng há»£p lá»‡' });
  }

  const keys = loadKeys();
  if (customKey && keys.some((k) => String(k.key).toUpperCase() === customKey)) {
    return res.status(400).json({ ok: false, error: 'Key đã tồn tại' });
  }
  const record = createKeyRecord(keys, { plan, maxDevices, note, durationDays, customKey });
  res.json({ ok: true, key: decorate(record) });
});

app.put('/api/keys/:id', requireAdmin, (req, res) => {
  const keys = loadKeys();
  const record = findKey(keys, req.params.id);
  if (!record) return res.status(404).json({ ok: false, error: 'KhĂ´ng tĂ¬m tháº¥y key' });

  if (req.body.plan !== undefined) {
    if (!isValidPlan(req.body.plan)) {
      return res.status(400).json({ ok: false, error: 'Háº¡ng key khĂ´ng há»£p lá»‡' });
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
      if (!d) return res.status(400).json({ ok: false, error: 'NgĂ y háº¿t háº¡n khĂ´ng há»£p lá»‡' });
      record.expiresAt = d.toISOString();
    }
  }

  saveKeys(keys);
  res.json({ ok: true, key: decorate(record) });
});

app.post('/api/keys/:id/extend', requireAdmin, (req, res) => {
  const keys = loadKeys();
  const record = findKey(keys, req.params.id);
  if (!record) return res.status(404).json({ ok: false, error: 'KhĂ´ng tĂ¬m tháº¥y key' });

  const { days, permanent } = req.body || {};
  if (permanent === true) {
    record.expiresAt = null;
    record.revoked = false;
    saveKeys(keys);
    return res.json({ ok: true, key: decorate(record) });
  }

  const n = parsePositiveDays(days);
  if (Number.isNaN(n)) {
    return res.status(400).json({ ok: false, error: 'Sá»‘ ngĂ y gia háº¡n khĂ´ng há»£p lá»‡' });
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
  if (!record) return res.status(404).json({ ok: false, error: 'KhĂ´ng tĂ¬m tháº¥y key' });
  record.devices = [];
  saveKeys(keys);
  res.json({ ok: true, key: decorate(record) });
});

app.delete('/api/keys/:id', requireAdmin, (req, res) => {
  const keys = loadKeys();
  const idx = keys.findIndex((k) => k.id === req.params.id);
  if (idx === -1) return res.status(404).json({ ok: false, error: 'KhĂ´ng tĂ¬m tháº¥y key' });
  const [removed] = keys.splice(idx, 1);
  saveKeys(keys);
  res.json({ ok: true, removed: decorate(removed) });
});

app.post('/api/verify', (req, res) => {
  const keyInput = cleanText(req.body.key).trim().toUpperCase();
  const deviceId = sanitizeDeviceId(req.body.deviceId);
  const deviceName = sanitizeDeviceName(req.body.deviceName);
  const product = cleanText(req.body.product).trim().slice(0, 64) || LICENSE_PRODUCT;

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

  // Signed token for client-side verification (Ed25519). The extension must
  // verify this signature with /api/license/public-key before unlocking.
  const token = makeLicenseToken(Object.assign({}, record), device, product);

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
    license: {
      alg: 'Ed25519',
      product,
      token: token.payload,
      sig: token.sig,
      publicKey: getLicensePublicKeyB64(),
    },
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
    sieucapvippro: keys.filter((k) => k.plan === 'sieucapvippro').length,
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
  res.status(status).json({ ok: false, error: status === 400 ? 'Dá»¯ liá»‡u khĂ´ng há»£p lá»‡' : 'CĂ³ lá»—i xáº£y ra' });
});

app.listen(PORT, HOST, () => {
  console.log(`WebKey Ä‘ang cháº¡y táº¡i http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  if (ADMIN_KEY) console.log('ADMIN_KEY Ä‘ang báº­t: chá»‰ cháº¥p nháº­n header x-admin-key cho API quáº£n lĂ½.');
  if (ALLOWED_ORIGINS.size) console.log('CORS Ä‘Æ°á»£c phĂ©p cho: ' + Array.from(ALLOWED_ORIGINS).join(', '));
});
