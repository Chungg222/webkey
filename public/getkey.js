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
      throw error;
    }
    return data;
  }

  function showStatus(message, isError = false) {
    status.textContent = message;
    status.classList.toggle('error', isError);
  }

  function openProviderLink() {
    showStatus('Đang mở link vượt…');
    location.assign(session.link);
  }

  function render() {
    form.hidden = Boolean(session);
    progress.hidden = !session || Boolean(session.key);
    result.hidden = !session?.key;
    retryLink.hidden = true;
    openLink.hidden = true;
    openLink.removeAttribute('href');
    if (!session) return;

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
    retryLink.hidden = true;
    showStatus('Đang chuẩn bị bước tiếp theo…');
    try {
      session = await api('/advance', {});
      render();
      if (session.link) openProviderLink();
      else showStatus(session.key ? 'Đã cấp key thành công.' : '');
    } catch (error) {
      if (error.status === 410) {
        session = null;
        render();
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
      session = await api('/start', { plan, provider: providerSelect.value, newSession: startAgain });
      startAgain = false;
      render();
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
  byId('newKey').addEventListener('click', () => {
    startAgain = true;
    session = null;
    form.reset();
    issuedKey.value = '';
    render();
    showStatus('');
    providerSelect.focus();
  });
  byId('copyKey').addEventListener('click', async () => {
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
      config = await api('');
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
        details.textContent = `${plan.links} link · ${plan.maxDevices} thiết bị · Hạn ${plan.days} ngày`;
        const action = document.createElement('span');
        action.className = 'getkey-select';
        action.textContent = 'Chọn gói →';
        button.append(title, details, action);
        plans.appendChild(button);
      }
      session = config.session;
      render();
      const params = new URLSearchParams(location.search);
      const invalid = params.has('invalid');
      const next = params.get('next') === '1';
      if (invalid || next) history.replaceState(null, '', '/getkey');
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
