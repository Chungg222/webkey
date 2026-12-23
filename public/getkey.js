(function () {
  'use strict';

  const byId = (id) => document.getElementById(id);
  const form = byId('getkeyForm');
  const plans = byId('plans');
  const providerSelect = byId('getkeyProvider');
  const progress = byId('progress');
  const progressBar = byId('progressBar');
  const openLink = byId('openLink');
  const retryLink = byId('retryLink');
  const result = byId('result');
  const issuedKey = byId('issuedKey');
  const status = byId('getkeyStatus');
  let config;
  let session;
  let startAgain = false;
  let expiryTimer;
  const timeoutMessage = 'Đã hết thời gian nhận key (timeout). Hãy chọn lại gói.';

  async function api(action, body) {
    const url = '/api/getkey' + action;
    const options = body === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    };
    let response;
    try {
      response = await fetch(url, options);
    } catch {
      throw new Error('Không kết nối được WebKey. Vui lòng thử lại.');
    }
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || typeof data !== 'object' || Array.isArray(data)) {
      const fallback = response.ok
        ? 'WebKey trả về dữ liệu không hợp lệ. Vui lòng thử lại.'
        : `WebKey chưa xử lý được yêu cầu (HTTP ${response.status}). Vui lòng thử lại.`;
      const error = new Error(typeof data?.error === 'string' ? data.error : fallback);
      error.status = response.status;
      error.linkHidden = data?.linkHidden === true;
      throw error;
    }
    return data;
  }

  function showStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle('error', isError);
  }

  function openProviderLink() {
    if (expireSession()) return;
    showStatus('Đang mở link vượt…');
    location.assign(session.link);
  }

  function setSession(next) {
    const now = Date.now();
    session = next && {
      ...next,
      expires: now + next.remainingMs,
      visibleUntil: next.link ? now + next.linkVisibleForMs : Infinity,
    };
    render();
  }

  function showPlanSelection() {
    startAgain = true;
    setSession(null);
    issuedKey.value = '';
    history.replaceState(null, '', '/getkey');
  }

  function expireSession() {
    if (!session) return false;
    const now = Date.now();
    if (now < Math.min(session.expires, session.visibleUntil)) return false;
    const expired = now >= session.expires;
    showPlanSelection();
    showStatus(expired ? timeoutMessage : 'Link đã ẩn sau 1 phút. Bạn có thể chọn gói mới hoặc tiếp tục link đã mở.', expired);
    return true;
  }

  function render() {
    clearTimeout(expiryTimer);
    form.hidden = Boolean(session);
    progress.hidden = !session || Boolean(session.key);
    result.hidden = !session?.key;
    retryLink.hidden = true;
    openLink.hidden = true;
    openLink.removeAttribute('href');
    if (!session) return;
    expiryTimer = setTimeout(expireSession, Math.max(0, Math.min(session.expires, session.visibleUntil) - Date.now()));

    const plan = config.plans[session.plan];
    if (session.key) {
      issuedKey.value = session.key.key;
      const expiry = new Date(session.key.expiresAt).toLocaleString('vi-VN');
      byId('keyDetails').textContent = `${plan.label} · Tối đa ${session.key.maxDevices} thiết bị · Hết hạn: ${expiry}`;
      return;
    }

    byId('progressLabel').textContent = `${plan.label} · Đã hoàn tất ${session.completed}/${plan.links} link`;
    progressBar.max = plan.links;
    progressBar.value = session.completed;
    const provider = config.providers.find(({ id }) => id === session.provider);
    byId('progressHint').textContent = session.completed === plan.links
      ? 'Đã hoàn tất các bước. WebKey đang cấp key.'
      : `WebKey tự động mở link trên ${provider.label}. Hãy hoàn tất từng bước trong cùng tab.`;
    if (session.link) {
      openLink.href = session.link;
      openLink.textContent = `Mở link ${session.completed + 1}/${plan.links} →`;
      openLink.hidden = false;
    }
  }

  async function advance() {
    if (!session || expireSession()) return;
    const flow = session.id;
    retryLink.hidden = true;
    showStatus('Đang chuẩn bị bước tiếp theo…');
    try {
      const next = await api('/advance', { flow });
      if (session?.id !== flow) return;
      setSession(next);
      if (session.link) openProviderLink();
      else showStatus(session.key ? 'Đã cấp key thành công.' : '');
    } catch (error) {
      if (session?.id !== flow) return;
      if (error.status === 410 || error.linkHidden) {
        showPlanSelection();
      } else {
        retryLink.hidden = false;
      }
      showStatus(error.message, true);
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const plan = event.submitter?.value;
    if (!plan || providerSelect.disabled) return;

    const fields = Array.from(form.elements);
    fields.forEach((field) => { field.disabled = true; });
    showStatus('Đang bắt đầu phiên nhận key…');
    try {
      const next = await api('/start', { plan, provider: providerSelect.value, newSession: startAgain });
      startAgain = false;
      setSession(next);
      if (session.link) openProviderLink();
      else if (!session.key) await advance();
      else showStatus('');
    } catch (error) {
      showStatus(error.message, true);
    } finally {
      fields.forEach((field) => { field.disabled = false; });
    }
  });

  retryLink.addEventListener('click', advance);
  openLink.addEventListener('click', (event) => {
    if (expireSession()) event.preventDefault();
  });
  window.addEventListener('pageshow', expireSession);
  document.addEventListener('visibilitychange', expireSession);
  byId('newKey').addEventListener('click', () => {
    showPlanSelection();
    form.reset();
    showStatus('');
    providerSelect.focus();
  });
  byId('copyKey').addEventListener('click', async () => {
    if (!session?.key || expireSession()) return;
    try {
      await navigator.clipboard.writeText(issuedKey.value);
      showStatus('Đã sao chép key.');
    } catch {
      issuedKey.focus();
      issuedKey.select();
      showStatus('Hãy sao chép mã key đang được chọn.');
    }
  });

  async function init() {
    try {
      const params = new URLSearchParams(location.search);
      const flow = params.get('flow');
      config = await api(flow ? '?flow=' + encodeURIComponent(flow) : '');
      if (!config.enabled) {
        showStatus('Trang nhận key chưa được cấu hình. Vui lòng quay lại sau.', true);
        return;
      }
      for (const provider of config.providers) {
        providerSelect.add(new Option(provider.label, provider.id));
      }
      for (const [id, plan] of Object.entries(config.plans)) {
        const button = document.createElement('button');
        button.type = 'submit';
        button.value = id;
        button.className = `plan-card plan-card-${id}`;
        const title = document.createElement('span');
        title.className = 'plan-name';
        title.textContent = plan.label;
        const details = document.createElement('span');
        details.className = 'plan-note';
        details.textContent = `${plan.links} link · ${plan.maxDevices} thiết bị · Key ${plan.days} ngày · Nhận trong ${plan.minutes} phút`;
        const action = document.createElement('span');
        action.className = 'getkey-select';
        action.textContent = 'Chọn gói →';
        button.append(title, details, action);
        plans.appendChild(button);
      }
      const invalid = params.has('invalid');
      const next = params.get('next') === '1';
      if (params.has('timeout') || config.timedOut) {
        showPlanSelection();
        showStatus(timeoutMessage, true);
        return;
      }
      if (invalid || next) history.replaceState(null, '', flow ? '/getkey?flow=' + encodeURIComponent(flow) : '/getkey');
      setSession(config.session);
      if (invalid) {
        showStatus('Link quay về không còn hiệu lực. Hãy kiểm tra tiến độ hoặc chọn lại gói.', true);
        if (session && !session.link && !session.key) retryLink.hidden = false;
        return;
      }
      if (session && !session.link && !session.key) {
        await advance();
      } else if (next && session?.completed > 0 && session.link) {
        openProviderLink();
      } else {
        showStatus('');
      }
    } catch {
      showStatus('Không tải được trang nhận key. Vui lòng tải lại trang.', true);
    }
  }

  init();
})();
