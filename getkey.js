const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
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
const LINK_PROVIDERS = [
  {
    id: 'azlink',
    label: 'Azlink',
    tokenEnv: 'AZLINK_API_TOKEN',
    endpoint: 'https://azlink.io/api',
    params: { format: 'json' },
    shortOrigins: ['https://azlink.io'],
    shortPath: /^\/s\/[A-Za-z0-9_-]+\/?$/,
  },
  {
    id: 'link4m',
    label: 'Link4m',
    tokenEnv: 'LINK4M_API_TOKEN',
    endpoint: 'https://link4m.co/api-shorten/v2',
    shortOrigins: [
      'https://link4m.com', 'https://www.link4m.com',
      'https://link4m.co', 'https://www.link4m.co',
      'https://link4m.net', 'https://www.link4m.net',
    ],
  },
];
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

function describeBotPlan(id) {
  const { label, links, maxDevices, days, minutes } = GETKEY_PLANS[id];
  return { id, label, linksRequired: links, maxDevices, keyDurationDays: days, sessionDurationMinutes: minutes };
}

async function shortenLink(provider, apiToken, target, shortOrigins) {
  const endpoint = new URL(provider.endpoint);
  endpoint.search = new URLSearchParams({ api: apiToken, url: target, ...provider.params });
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
    throw new LinkProviderError(`${provider.label} từ chối yêu cầu. Hãy kiểm tra token và URL đích.`);
  }
  const shortLink = data?.shortenedUrl;
  if (data?.status !== 'success' || typeof shortLink !== 'string' || shortLink.length > 512 || !URL.canParse(shortLink)) {
    throw new LinkProviderError('API không trả về link rút gọn hợp lệ.');
  }
  const url = new URL(shortLink);
  if (url.protocol !== 'https:') {
    throw new LinkProviderError('Link do API trả về không dùng HTTPS.');
  }
  let decodedLink;
  try {
    decodedLink = decodeURIComponent(url.href);
  } catch {
    throw new LinkProviderError('Link do API trả về có mã hóa URL không hợp lệ.');
  }
  if (url.username || url.password || shortLink.includes(apiToken) ||
      url.href.includes(apiToken) || decodedLink.includes(apiToken)) {
    throw new LinkProviderError('Link do API trả về chứa thông tin xác thực.');
  }
  if (url.origin === new URL(target).origin) {
    throw new LinkProviderError('API trả về địa chỉ WebKey thay vì link rút gọn.');
  }
  if (shortOrigins && !shortOrigins.includes(url.origin)) {
    throw new LinkProviderError(`Link do API trả về không thuộc tên miền rút gọn được phép của ${provider.label}.`);
  }
  if (provider.shortPath) {
    if (url.search || url.hash) {
      throw new LinkProviderError('Link do API trả về có tham số hoặc phần neo ngoài định dạng hỗ trợ.');
    }
    if (!provider.shortPath.test(url.pathname)) {
      throw new LinkProviderError('Đường dẫn link do API trả về khác mẫu link rút gọn.');
    }
  }

  return url.href;
}

function registerGetKey(app, { rateLimiter, issueKey, adminConfigured }) {
  const botToken = (process.env.GETKEY_BOT_TOKEN || '').trim();
  const botTokenDigest = botToken ? createHash('sha256').update(botToken).digest() : null;
  const origin = getOrigin((process.env.GETKEY_BASE_URL || '').trim());
  const link4mOriginSetting = (process.env.LINK4M_EXTRA_SHORT_ORIGINS || '').trim();
  const extraLink4mOrigins = link4mOriginSetting
    .split(',')
    .map((value) => getOrigin(value.trim()))
    .filter((value) => value?.startsWith('https://'));
  const secureCookies = origin?.startsWith('https:') ?? false;
  const cookieName = secureCookies ? '__Host-webkey-getkey' : 'webkey_getkey';
  const providers = new Map();
  for (const provider of LINK_PROVIDERS) {
    const apiToken = (process.env[provider.tokenEnv] || '').trim();
    if (!apiToken) continue;
    let shortOrigins = provider.shortOrigins;
    if (provider.id === 'link4m') {
      // Link4m may choose the short-link domain. Restrict it only if configured.
      shortOrigins = link4mOriginSetting ? [...shortOrigins, ...extraLink4mOrigins] : null;
    }
    providers.set(provider.id, {
      label: provider.label,
      shorten: (target) => shortenLink(provider, apiToken, target, shortOrigins),
    });
  }
  // Link-shortening APIs do not provide a signed completion event.
  const allowUnverifiedRedirects = (process.env.GETKEY_ALLOW_UNVERIFIED_REDIRECTS ?? 'true') === 'true';
  const enabled = Boolean(origin && providers.size && adminConfigured && allowUnverifiedRedirects);
  const publicProviders = Array.from(providers, ([id, { label }]) => ({ id, label }));
  const sessions = new Map();
  const activeSessions = new Map();
  const botRequests = new Map();
  let pendingLinks = 0;

  if (enabled) {
    setInterval(() => {
      const now = Date.now();
      for (const [id, session] of sessions) {
        if (session.expires <= now) {
          sessions.delete(id);
          if (activeSessions.get(session.browserId) === id) activeSessions.delete(session.browserId);
          if (session.requestId) botRequests.delete(session.requestId);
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

  function createSession(plan, provider) {
    if (sessions.size >= MAX_SESSIONS) return null;
    const id = randomBytes(32).toString('base64url');
    const session = { id, plan, provider, completed: 0, expires: Date.now() + GETKEY_PLANS[plan].minutes * MINUTE };
    sessions.set(id, session);
    return session;
  }

  function bindBrowser(session, req, res) {
    session.browserId = getBrowserId(req) || randomBytes(32).toString('base64url');
    activeSessions.set(session.browserId, session.id);
    res.cookie(cookieName, session.browserId, {
      httpOnly: true,
      sameSite: 'lax',
      secure: secureCookies,
      path: '/',
      maxAge: BROWSER_TTL,
    });
  }

  function selectionError(plan, provider) {
    if (typeof plan !== 'string' || !Object.hasOwn(GETKEY_PLANS, plan)) return 'Hạng key không hợp lệ.';
    if (!providers.has(provider)) return 'Hãy chọn nền tảng vượt link đang được hỗ trợ.';
    return '';
  }

  // Returns an HTTP error description, or null after the session has a link.
  async function prepareLink(session) {
    if (session.step?.link) return null;
    if (session.step) return { status: 409, error: 'Link đang được tạo. Vui lòng thử lại sau.' };
    if (pendingLinks >= MAX_PENDING_LINKS) return { status: 503, error: 'Đang có nhiều link được tạo. Vui lòng thử lại sau.' };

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
      if (session.expires <= Date.now()) return { status: 410, error: TIMEOUT_ERROR };
      let reason = 'Không kết nối được API hoặc không đọc được phản hồi.';
      if (error instanceof LinkProviderError) reason = error.message;
      else if (error?.name === 'TimeoutError') reason = 'API phản hồi quá thời gian chờ.';
      else if (CONNECTION_ERRORS.has(error?.cause?.code)) {
        reason = `Lỗi kết nối từ máy chủ WebKey (${error.cause.code}).`;
      }
      console.warn(`[getkey] ${provider.label}: ${reason}`);
      return { status: 424, error: `Chưa tạo được link ${provider.label}. ${reason}` };
    } finally {
      pendingLinks -= 1;
    }
    return session.expires <= Date.now() ? { status: 410, error: TIMEOUT_ERROR } : null;
  }

  app.use('/getkey', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/getkey', (req, res) => {
    res.setHeader('Referrer-Policy', 'same-origin');
    res.sendFile(path.join(__dirname, 'public', 'getkey.html'));
  });

  function completeStep(req, res) {
    const { flow, token } = req.params;
    const session = sessions.get(flow);
    if (!session || session.expires <= Date.now()) {
      return res.redirect(303, '/getkey?timeout=1');
    }
    if (!session.step?.link || token !== session.step.token ||
        (session.browserId && session.browserId !== getBrowserId(req))) {
      return res.redirect(303, '/getkey?invalid=1');
    }
    // Telegram delivers the first link before WebKey has a browser cookie.
    if (!session.browserId) {
      if (!session.bot) return res.status(204).end();
      if (req.method === 'GET' && !req.get('sec-fetch-mode')) {
        // A GET by a link preview or older browser must not claim an unbound session.
        res.setHeader('Referrer-Policy', 'same-origin');
        return res.type('html').send(`<!doctype html>
          <html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
          <title>Tiếp tục nhận key — WebKey</title>
          <h1>Tiếp tục nhận key</h1>
          <p>Xác nhận tiếp tục trong trình duyệt này.</p>
          <form method="post"><button type="submit">Tiếp tục</button></form></html>`);
      }
      bindBrowser(session, req, res);
    } else if (req.method === 'POST') {
      return res.redirect(303, '/getkey?invalid=1');
    }
    session.completed += 1;
    session.step = null;
    const hasNextStep = session.completed < GETKEY_PLANS[session.plan].links;
    res.redirect(303, `/getkey?flow=${session.id}${hasNextStep ? '&next=1' : ''}`);
  }

  app.get(['/getkey/return/:flow/:token', '/getkey/return/:token'], rateLimiter('getkey-return', MINUTE, 30), (req, res) => {
    const fetchMode = req.get('sec-fetch-mode');
    const fetchDest = req.get('sec-fetch-dest');
    if (req.method !== 'GET' || (fetchMode && fetchMode !== 'navigate') ||
        (fetchDest && fetchDest !== 'document') ||
        /prefetch|prerender/i.test((req.get('sec-purpose') || '') + ' ' + (req.get('purpose') || ''))) {
      return res.status(204).end();
    }
    completeStep(req, res);
  });

  app.post('/getkey/return/:flow/:token', rateLimiter('getkey-return', MINUTE, 30), (req, res) => {
    if (!origin || req.get('origin') !== origin) return res.status(403).end();
    completeStep(req, res);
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

  const botAccess = [
    rateLimiter('getkey-bot', MINUTE, 30),
    rateLimiter('getkey-bot-global', MINUTE, 90, { global: true }),
    (req, res, next) => {
      if (!botTokenDigest) return res.status(503).json({ error: 'API nhận link cho bot chưa được cấu hình.' });
      const authorization = req.get('authorization') || '';
      const provided = /^Bearer (\S+)$/i.exec(authorization)?.[1];
      if (!provided || !timingSafeEqual(createHash('sha256').update(provided).digest(), botTokenDigest)) {
        res.setHeader('WWW-Authenticate', 'Bearer');
        return res.status(401).json({ error: 'Token bot không hợp lệ.' });
      }
      next();
    },
  ];

  app.get('/api/getkey/bot', botAccess, (req, res) => {
    const availableProviders = enabled ? publicProviders : [];
    const plans = Object.keys(GETKEY_PLANS).map(describeBotPlan);
    res.json({
      ok: true,
      enabled,
      providerCount: availableProviders.length,
      providers: availableProviders,
      planCount: plans.length,
      plans,
    });
  });

  app.post('/api/getkey/bot', botAccess, async (req, res) => {
    if (!enabled) return res.status(503).json({ error: 'API nhận link cho bot chưa được cấu hình.' });
    if (!req.is('application/json')) return res.status(415).json({ error: 'Yêu cầu phải dùng JSON.' });

    const { plan, provider, requestId } = req.body || {};
    const invalid = selectionError(plan, provider);
    if (invalid) return res.status(400).json({ error: invalid });
    if (requestId !== undefined && (typeof requestId !== 'string' || !/^[A-Za-z0-9:_-]{1,80}$/.test(requestId))) {
      return res.status(400).json({ error: 'Mã yêu cầu không hợp lệ.' });
    }

    let session = botRequests.get(requestId);
    const created = !session;
    if (session) {
      if (session.expires <= Date.now()) return res.status(410).json({ error: TIMEOUT_ERROR });
      if (session.completed || session.plan !== plan || session.provider !== provider) {
        return res.status(409).json({ error: 'Mã yêu cầu đã được sử dụng.' });
      }
    } else {
      session = createSession(plan, provider);
      if (!session) return res.status(503).json({ error: 'Có quá nhiều lượt nhận key. Vui lòng thử lại sau.' });
      session.bot = true;
      if (requestId) {
        session.requestId = requestId;
        botRequests.set(requestId, session);
      }
    }

    const failure = await prepareLink(session);
    if (failure) {
      if (created) {
        sessions.delete(session.id);
        if (requestId) botRequests.delete(requestId);
      }
      return res.status(failure.status).json({ error: failure.error });
    }
    const { id, label, ...limits } = describeBotPlan(plan);
    res.status(created ? 201 : 200).json({
      ok: true,
      link: session.step.link,
      plan: id,
      planLabel: label,
      provider,
      providerLabel: providers.get(provider).label,
      ...limits,
      expiresAt: new Date(session.expires).toISOString(),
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
    const invalid = selectionError(plan, provider);
    if (invalid) return res.status(400).json({ error: invalid });
    const current = getSession(req);
    if (current && !current.key && !linkHidden(current) && newSession !== true) {
      return res.json(describe(current));
    }

    const session = createSession(plan, provider);
    if (!session) return res.status(503).json({ error: 'Có quá nhiều lượt nhận key. Vui lòng thử lại sau.' });
    bindBrowser(session, req, res);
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
    const failure = await prepareLink(session);
    if (failure) return res.status(failure.status).json({ error: failure.error });
    res.json(describe(session));
  });
}

module.exports = { GETKEY_PLANS, registerGetKey };
