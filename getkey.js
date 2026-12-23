const { randomBytes } = require('node:crypto');
const path = require('node:path');

const MINUTE = 60 * 1000;
const LINK_DISPLAY_TTL = MINUTE;
const MAX_SESSIONS = 2000;
const MAX_PENDING_LINKS = 12;
const MAX_PROVIDER_RESPONSE = 16 * 1024;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const CONNECTION_ERRORS = new Set([
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET',
  'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT',
  'CERT_HAS_EXPIRED', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
]);
const GETKEY_PLANS = {
  plus: { label: 'Plus', links: 1, maxDevices: 1, days: 1, minutes: 20 },
  pro: { label: 'Pro', links: 2, maxDevices: 3, days: 1, minutes: 40 },
  sieucapvippro: { label: 'Siêu cấp VIP Pro', links: 4, maxDevices: 5, days: 2, minutes: 60 },
};
const BROWSER_TTL = Math.max(...Object.values(GETKEY_PLANS).map((plan) => plan.minutes)) * MINUTE;
const TIMEOUT_ERROR = 'Đã hết thời gian nhận key (timeout). Hãy chọn lại gói.';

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

async function shortenAzlink(apiToken, target) {
  const endpoint = new URL('https://azlink.io/api');
  endpoint.search = new URLSearchParams({ api: apiToken, url: target, format: 'json' });
  const response = await fetch(endpoint, {
    headers: { Accept: 'application/json' },
    redirect: 'manual',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new LinkProviderError(`API trả HTTP ${response.status}.`);
  }
  if (!response.body) throw new LinkProviderError('API không trả về nội dung.');

  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_PROVIDER_RESPONSE) throw new LinkProviderError('Phản hồi API quá lớn.');
    chunks.push(chunk);
  }
  let data;
  try {
    data = JSON.parse(new TextDecoder().decode(Buffer.concat(chunks, size)));
  } catch {
    throw new LinkProviderError('API không trả về JSON hợp lệ.');
  }
  if (data?.status === 'error') {
    throw new LinkProviderError('Azlink từ chối yêu cầu. Hãy kiểm tra token và URL đích.');
  }
  const shortLink = data?.shortenedUrl;
  if (data?.status !== 'success' || typeof shortLink !== 'string' || shortLink.length > 512 || !URL.canParse(shortLink)) {
    throw new LinkProviderError('API không trả về link rút gọn hợp lệ.');
  }
  const url = new URL(shortLink);
  if (url.origin !== endpoint.origin || url.username || url.password || url.search || url.hash ||
      !/^\/s\/[A-Za-z0-9_-]+\/?$/.test(url.pathname) || url.href.includes(apiToken)) {
    throw new LinkProviderError('API trả về link không phải URL rút gọn Azlink hợp lệ.');
  }

  return url.href;
}

function registerGetKey(app, { rateLimiter, issueKey, adminConfigured }) {
  const apiToken = (process.env.AZLINK_API_TOKEN || '').trim();
  const origin = getOrigin((process.env.GETKEY_BASE_URL || '').trim());
  const secureCookies = origin?.startsWith('https:') ?? false;
  const cookieName = secureCookies ? '__Host-webkey-getkey' : 'webkey_getkey';
  const providers = new Map();
  if (apiToken) {
    providers.set('azlink', {
      label: 'Azlink',
      shorten: (target) => shortenAzlink(apiToken, target),
    });
  }
  // Azlink's shortening API does not provide a signed completion event.
  const allowUnverifiedRedirects = (process.env.GETKEY_ALLOW_UNVERIFIED_REDIRECTS ?? 'true') === 'true';
  const enabled = Boolean(origin && providers.size && adminConfigured && allowUnverifiedRedirects);
  const publicProviders = Array.from(providers, ([id, { label }]) => ({ id, label }));
  const sessions = new Map();
  const activeSessions = new Map();
  let pendingLinks = 0;

  if (enabled) {
    setInterval(() => {
      const now = Date.now();
      for (const [id, session] of sessions) {
        if (session.expires <= now) {
          sessions.delete(id);
          if (activeSessions.get(session.browserId) === id) activeSessions.delete(session.browserId);
        }
      }
    }, MINUTE).unref();
  }

  function getBrowserId(req) {
    const cookie = req.get('cookie') || '';
    const entry = cookie.split(';').map((part) => part.trim())
      .find((part) => part.startsWith(cookieName + '='));
    const id = entry?.slice(cookieName.length + 1);
    return id && TOKEN_PATTERN.test(id) ? id : null;
  }

  function getSession(req, id) {
    const browserId = getBrowserId(req);
    if (!browserId) return null;
    const session = sessions.get(id ?? activeSessions.get(browserId));
    return session?.browserId === browserId && session.expires > Date.now() ? session : null;
  }

  function linkHidden(session, now = Date.now()) {
    return Boolean(session.step?.link && session.step.visibleUntil <= now);
  }

  function describe(session) {
    const now = Date.now();
    const link = linkHidden(session, now) ? null : session.step?.link || null;
    return {
      id: session.id,
      plan: session.plan,
      provider: session.provider,
      completed: session.completed,
      link,
      linkVisibleForMs: link ? session.step.visibleUntil - now : 0,
      remainingMs: Math.max(0, session.expires - now),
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

  app.get(['/getkey/return/:flow/:token', '/getkey/return/:token'], rateLimiter('getkey-return', MINUTE, 30), (req, res) => {
    const fetchMode = req.get('sec-fetch-mode');
    if (req.method !== 'GET' || (fetchMode && fetchMode !== 'navigate') ||
        /prefetch|prerender/i.test((req.get('sec-purpose') || '') + ' ' + (req.get('purpose') || ''))) {
      return res.status(204).end();
    }
    const { flow, token } = req.params;
    const session = sessions.get(flow);
    if (!session || session.expires <= Date.now()) {
      return res.redirect(303, '/getkey?timeout=1');
    }
    if (session.browserId !== getBrowserId(req) || !session.step?.link || token !== session.step.token) {
      return res.redirect(303, '/getkey?invalid=1');
    }
    session.completed += 1;
    session.step = null;
    const hasNextStep = session.completed < GETKEY_PLANS[session.plan].links;
    res.redirect(303, `/getkey?flow=${session.id}${hasNextStep ? '&next=1' : ''}`);
  });

  app.get('/api/getkey', (req, res) => {
    const flow = req.query.flow;
    const session = getSession(req, flow);
    // Issued keys are available on their own result page, not on the plan picker.
    const visible = session && !linkHidden(session) && (flow || !session.key);
    res.json({
      enabled,
      plans: GETKEY_PLANS,
      providers: publicProviders,
      session: visible ? describe(session) : null,
      timedOut: Boolean(flow && !session),
    });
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
    if (current && !current.key && !linkHidden(current) && newSession !== true) {
      return res.json(describe(current));
    }

    const now = Date.now();
    if (sessions.size >= MAX_SESSIONS) {
      return res.status(503).json({ error: 'Có quá nhiều lượt nhận key. Vui lòng thử lại sau.' });
    }
    const id = randomBytes(32).toString('base64url');
    const browserId = getBrowserId(req) || randomBytes(32).toString('base64url');
    const session = { id, browserId, plan, provider, completed: 0, expires: now + GETKEY_PLANS[plan].minutes * MINUTE };
    sessions.set(id, session);
    activeSessions.set(browserId, id);
    res.cookie(cookieName, browserId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: secureCookies,
      path: '/',
      maxAge: BROWSER_TTL,
    });
    res.status(201).json(describe(session));
  });

  app.post('/api/getkey/advance', [
    rateLimiter('getkey-advance', 60000, 30),
    rateLimiter('getkey-advance-global', 60000, 180, { global: true }),
  ], async (req, res) => {
    const session = getSession(req, req.body?.flow);
    if (!session) return res.status(410).json({ error: TIMEOUT_ERROR });

    const plan = GETKEY_PLANS[session.plan];
    if (session.completed === plan.links) {
      if (!session.key) session.key = issueKey(session.plan, plan);
      return res.json(describe(session));
    }

    if (linkHidden(session)) {
      return res.status(409).json({ error: 'Link đã ẩn sau 1 phút. Bạn có thể chọn gói để nhận key mới.', linkHidden: true });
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
      const target = `${origin}/getkey/return/${session.id}/${token}`;
      session.step.link = await provider.shorten(target);
      session.step.visibleUntil = Math.min(Date.now() + LINK_DISPLAY_TTL, session.expires);
    } catch (error) {
      session.step = null;
      if (session.expires <= Date.now()) return res.status(410).json({ error: TIMEOUT_ERROR });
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
    if (session.expires <= Date.now()) {
      return res.status(410).json({ error: TIMEOUT_ERROR });
    }
    res.json(describe(session));
  });
}

module.exports = { GETKEY_PLANS, registerGetKey };
