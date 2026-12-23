const { randomBytes } = require('node:crypto');
const path = require('node:path');

const SESSION_TTL = 45 * 60 * 1000;
const MAX_SESSIONS = 2000;
const MAX_PENDING_LINKS = 12;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const CONNECTION_ERRORS = new Set([
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET',
  'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT',
  'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
]);
const GETKEY_PLANS = {
  plus: { label: 'Plus', links: 1, maxDevices: 1, days: 1 },
  pro: { label: 'Pro', links: 2, maxDevices: 3, days: 1 },
  sieucapvippro: { label: 'Siêu cấp VIP Pro', links: 4, maxDevices: 5, days: 2 },
};

class LinkProviderError extends Error {}

function getOrigin(value) {
  if (!URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.href !== `${url.origin}/`) return null;
  if (url.protocol === 'https:') return url.origin;
  if (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    return url.origin;
  }
  return null;
}

async function shortenLaymaLink(apiToken, target, fallback) {
  const endpoint = new URL('https://api.layma.net/quicklink');
  endpoint.search = new URLSearchParams({ tokenUser: apiToken, url: target, link_du_phong: fallback });
  const response = await fetch(endpoint, {
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
  });
  const location = response.headers.get('location');
  // Only the Location header is needed. Never follow or forward the token-bearing request.
  await response.body?.cancel();
  if (!REDIRECT_STATUSES.has(response.status)) {
    throw new LinkProviderError(`Liên kết nhanh trả HTTP ${response.status}, không có chuyển hướng.`);
  }
  if (!location || location.length > 2048 || !URL.canParse(location, endpoint.origin)) {
    throw new LinkProviderError('Liên kết nhanh không trả về địa chỉ chuyển hướng hợp lệ.');
  }
  const url = new URL(location, endpoint.origin);
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.pathname === '/' ||
      !['layma.net', 'www.layma.net'].includes(url.hostname)) {
    throw new LinkProviderError('Địa chỉ chuyển hướng không phải link Layma HTTPS hợp lệ.');
  }
  if (decodeURIComponent(url.href).includes(apiToken) ||
      Array.from(url.searchParams.keys()).some((name) => name.toLowerCase() === 'tokenuser')) {
    throw new LinkProviderError('Địa chỉ chuyển hướng chứa thông tin xác thực.');
  }
  return url.href;
}

function registerGetKey(app, { rateLimiter, issueKey, adminConfigured }) {
  const apiToken = (process.env.LAYMA_API_TOKEN || '').trim();
  const origin = getOrigin((process.env.GETKEY_BASE_URL || '').trim());
  const secureCookies = origin?.startsWith('https:') ?? false;
  const cookieName = secureCookies ? '__Host-webkey-getkey' : 'webkey_getkey';
  const providers = new Map();
  if (apiToken) {
    providers.set('layma', {
      label: 'layma.net',
      shorten: (target) => shortenLaymaLink(apiToken, target, `${origin}/getkey`),
    });
  }
  // Layma documents URL shortening, but provides no signed completion event.
  const allowUnverifiedRedirects = (process.env.GETKEY_ALLOW_UNVERIFIED_REDIRECTS ?? 'true') === 'true';
  const enabled = Boolean(origin && providers.size && adminConfigured && allowUnverifiedRedirects);
  const publicProviders = Array.from(providers, ([id, { label }]) => ({ id, label }));
  const sessions = new Map();
  let pendingLinks = 0;

  if (enabled) {
    setInterval(() => {
      const now = Date.now();
      for (const [id, session] of sessions) {
        if (session.expires <= now) sessions.delete(id);
      }
    }, 60 * 1000).unref();
  }

  function getSession(req) {
    const cookie = req.get('cookie') || '';
    const entry = cookie.split(';').map((part) => part.trim())
      .find((part) => part.startsWith(cookieName + '='));
    const id = entry?.slice(cookieName.length + 1);
    if (!id || !TOKEN_PATTERN.test(id)) return null;
    const session = sessions.get(id);
    return session && session.expires > Date.now() ? session : null;
  }

  function describe(session) {
    return {
      plan: session.plan,
      provider: session.provider,
      completed: session.completed,
      link: session.step?.link || null,
      key: session.key || null,
    };
  }

  app.use('/getkey', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/getkey', (req, res) => {
    res.setHeader('Referrer-Policy', 'same-origin');
    res.sendFile(path.join(__dirname, 'public', 'getkey.html'));
  });

  app.get('/getkey/return/:token', rateLimiter('getkey-return', 60000, 30), (req, res) => {
    const fetchMode = req.get('sec-fetch-mode');
    if (req.method !== 'GET' || (fetchMode && fetchMode !== 'navigate') ||
        /prefetch|prerender/i.test((req.get('sec-purpose') || '') + ' ' + (req.get('purpose') || ''))) {
      return res.status(204).end();
    }
    const session = getSession(req);
    const token = req.params.token;
    if (!session?.step?.link || !TOKEN_PATTERN.test(token) || token !== session.step.token) {
      return res.redirect(303, '/getkey?invalid=1');
    }
    session.completed += 1;
    session.step = null;
    const hasNextStep = session.completed < GETKEY_PLANS[session.plan].links;
    res.redirect(303, hasNextStep ? '/getkey?next=1' : '/getkey');
  });

  app.get('/api/getkey', (req, res) => {
    const session = getSession(req);
    res.json({ enabled, plans: GETKEY_PLANS, providers: publicProviders, session: session ? describe(session) : null });
  });

  app.use('/api/getkey', (req, res, next) => {
    if (!enabled) return res.status(503).json({ error: 'Trang nhận key chưa được cấu hình.' });
    const site = req.get('sec-fetch-site');
    if (!req.is('application/json') || req.get('origin') !== origin || (site && site !== 'same-origin')) {
      return res.status(403).json({ error: 'Yêu cầu không hợp lệ.' });
    }
    next();
  });

  app.post('/api/getkey/start', [
    rateLimiter('getkey-start', 15 * 60000, 12),
    rateLimiter('getkey-start-global', 60000, 90, { global: true }),
  ], (req, res) => {
    const { plan, provider, newSession } = req.body || {};
    if (typeof plan !== 'string' || !Object.hasOwn(GETKEY_PLANS, plan)) {
      return res.status(400).json({ error: 'Hạng key không hợp lệ.' });
    }
    if (!providers.has(provider)) {
      return res.status(400).json({ error: 'Hãy chọn nền tảng vượt link đang được hỗ trợ.' });
    }
    const current = getSession(req);
    if (current && (!current.key || newSession !== true)) {
      return res.json(describe(current));
    }

    const now = Date.now();
    if (current) sessions.delete(current.id);
    if (sessions.size >= MAX_SESSIONS) {
      return res.status(503).json({ error: 'Có quá nhiều lượt nhận key. Vui lòng thử lại sau.' });
    }
    const id = randomBytes(32).toString('base64url');
    const session = { id, plan, provider, completed: 0, expires: now + SESSION_TTL };
    sessions.set(id, session);
    res.cookie(cookieName, id, {
      httpOnly: true,
      sameSite: 'lax',
      secure: secureCookies,
      path: '/',
      maxAge: SESSION_TTL,
    });
    res.status(201).json(describe(session));
  });

  app.post('/api/getkey/advance', [
    rateLimiter('getkey-advance', 60000, 30),
    rateLimiter('getkey-advance-global', 60000, 180, { global: true }),
  ], async (req, res) => {
    const session = getSession(req);
    if (!session) return res.status(410).json({ error: 'Phiên nhận key đã hết hạn. Hãy chọn lại gói.' });

    const plan = GETKEY_PLANS[session.plan];
    if (session.completed === plan.links) {
      if (!session.key) session.key = issueKey(session.plan, plan);
      return res.json(describe(session));
    }

    if (session.step?.link) return res.json(describe(session));
    if (session.step) return res.status(409).json({ error: 'Link đang được tạo. Vui lòng thử lại sau.' });
    if (pendingLinks >= MAX_PENDING_LINKS) {
      return res.status(503).json({ error: 'Đang có nhiều link được tạo. Vui lòng thử lại sau.' });
    }

    const provider = providers.get(session.provider);
    const token = randomBytes(32).toString('base64url');
    session.step = { token };
    pendingLinks += 1;
    try {
      const target = `${origin}/getkey/return/${token}`;
      session.step.link = await provider.shorten(target);
    } catch (error) {
      session.step = null;
      let reason = 'Không kết nối được API hoặc không đọc được phản hồi.';
      if (error instanceof LinkProviderError) reason = error.message;
      else if (error?.name === 'TimeoutError') reason = 'API phản hồi quá thời gian chờ.';
      else if (CONNECTION_ERRORS.has(error?.cause?.code)) {
        reason = `Lỗi kết nối từ máy chủ WebKey (${error.cause.code}).`;
      }
      console.warn(`[getkey] ${provider.label}: ${reason}`);
      // Use a dependency error so the proxy can pass our JSON instead of a gateway error page.
      return res.status(424).json({ error: `Chưa tạo được link ${provider.label}. ${reason}` });
    } finally {
      pendingLinks -= 1;
    }
    res.json(describe(session));
  });
}

module.exports = { GETKEY_PLANS, registerGetKey };
