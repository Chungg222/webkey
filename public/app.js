/**
 * WebKey - Frontend
 * Handles key creation, listing, editing, extension, verification.
 * Includes 3D tilt, reveal-on-scroll, animated counters and button ripples.
 */
(function () {
  'use strict';

  // ---------- State ----------
  let allKeys = [];
  let currentPlanFilter = 'all';
  let currentStatusFilter = 'all';
  let searchQuery = '';
  let activeModalKeyId = null;
  // ADMIN_KEY is session-only: never persisted in localStorage/sessionStorage.
  let adminKey = '';
  let adminRequired = false;

  // ---------- Elements ----------
  const serverStatusEl = document.getElementById('serverStatus');
  const liveDot = document.querySelector('.live-dot');
  const adminKeyBtn = document.getElementById('adminKeyBtn');
  const adminKeyBtnText = document.getElementById('adminKeyBtnText');
  const adminOverlay = document.getElementById('adminOverlay');
  const adminKeyInput = document.getElementById('adminKeyInput');
  const adminModalDesc = document.getElementById('adminModalDesc');
  const adminModalError = document.getElementById('adminModalError');
  const adminSaveBtn = document.getElementById('adminSaveBtn');
  const appRoot = document.querySelector('.app');

  const statTotal = document.getElementById('statTotal');
  const statActive = document.getElementById('statActive');
  const statPlus = document.getElementById('statPlus');
  const statPro = document.getElementById('statPro');
  const statSieuCapVipPro = document.getElementById('statSieuCapVipPro');
  const statPrev = [0, 0, 0, 0, 0];
  const planLabels = { plus: 'Plus', pro: 'Pro', sieucapvippro: 'Siêu cấp VIP Pro' };

  const createForm = document.getElementById('createForm');
  const durationSelect = document.getElementById('durationSelect');
  const customDaysWrap = document.getElementById('customDaysWrap');
  const customDaysInput = document.getElementById('customDays');
  const maxDevicesInput = document.getElementById('maxDevices');
  const noteInput = document.getElementById('note');
  const customKeyInput = document.getElementById('customKey');
  const createFeedback = document.getElementById('createFeedback');
  const btnCreate = document.getElementById('btnCreate');

  const verifyForm = document.getElementById('verifyForm');
  const verifyKeyInput = document.getElementById('verifyKey');
  const verifyDeviceIdInput = document.getElementById('verifyDeviceId');
  const verifyDeviceNameInput = document.getElementById('verifyDeviceName');
  const verifyResult = document.getElementById('verifyResult');
  const btnVerify = document.getElementById('btnVerify');

  const searchInput = document.getElementById('searchInput');
  const statusFilter = document.getElementById('statusFilter');
  const filterTabs = Array.from(document.querySelectorAll('[data-plan-filter]'));
  const keysTbody = document.getElementById('keysTbody');
  const emptyState = document.getElementById('emptyState');
  const tableCount = document.getElementById('tableCount');

  const modalOverlay = document.getElementById('modalOverlay');
  const modalBody = document.getElementById('modalBody');
  const modalTitle = document.getElementById('modalTitle');
  const modalKicker = document.getElementById('modalKicker');
  const modalClose = document.getElementById('modalClose');

  const toastWrap = document.getElementById('toastWrap');

  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- Utilities ----------
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtDate(iso) {
    if (!iso) return 'Vĩnh viễn';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  }

  function fmtDateShort(iso) {
    if (!iso) return 'Vĩnh viễn';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  }

  function relativeExpiry(iso) {
    if (!iso) return 'Không giới hạn thời gian';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const diff = d.getTime() - Date.now();
    const days = Math.ceil(diff / (1000 * 60 * 60 * 24));
    if (diff < 0) {
      const ago = Math.abs(Math.ceil(diff / (1000 * 60 * 60 * 24)));
      return 'Đã hết hạn ' + ago + ' ngày trước';
    }
    if (days === 0) return 'Hết hạn trong hôm nay';
    if (days === 1) return 'Còn 1 ngày';
    return 'Còn ' + days + ' ngày';
  }

  function planLabel(plan) {
    return Object.hasOwn(planLabels, plan) ? planLabels[plan] : planLabels.plus;
  }

  function statusLabel(status) {
    const map = {
      active: 'Đang hoạt động',
      expired: 'Hết hạn',
      revoked: 'Đã thu hồi',
    };
    return map[status] || status;
  }

  function badgePlan(plan) {
    const p = Object.hasOwn(planLabels, plan) ? plan : 'plus';
    return '<span class="badge badge-' + p + '">' + planLabel(p).toUpperCase() + '</span>';
  }

  function badgeStatus(status) {
    const s = ['active', 'expired', 'revoked'].includes(status) ? status : 'active';
    return '<span class="badge badge-' + s + '"><span class="status-dot"></span>' + escapeHtml(statusLabel(s)) + '</span>';
  }

  function toast(message, type) {
    const el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = message;
    toastWrap.appendChild(el);
    setTimeout(function () {
      el.remove();
    }, 3300);
  }

  function getHeaders(extra) {
    const h = Object.assign({ 'Content-Type': 'application/json' }, extra || {});
    if (adminKey) h['x-admin-key'] = adminKey;
    return h;
  }

  async function api(path, options) {
    const opts = Object.assign({}, options || {});
    opts.headers = Object.assign(getHeaders(), options && options.headers ? options.headers : {});
    const res = await fetch(path, opts);
    const data = await res.json().catch(function () { return { ok: false, error: 'Phản hồi không hợp lệ' }; });
    if (!res.ok) {
      const err = new Error(data.error || 'Có lỗi xảy ra');
      err.data = data;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  // ---------- Motion ----------
  function setupReveal() {
    const targets = Array.from(document.querySelectorAll('[data-reveal]'));
    if (reduceMotion || !('IntersectionObserver' in window)) {
      targets.forEach(function (el) { el.classList.add('in-view'); });
      return;
    }
    const observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        const el = entry.target;
        el.style.animationDelay = (Number(el.dataset.revealIndex) % 8) * 70 + 'ms';
        el.classList.add('in-view');
        observer.unobserve(el);
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -40px 0px' });
    targets.forEach(function (el, i) {
      el.dataset.revealIndex = String(i);
      observer.observe(el);
    });
  }

  function setupTilt() {
    if (reduceMotion) return;
    const finePointer = !window.matchMedia || window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (!finePointer) return;

    document.querySelectorAll('[data-tilt]').forEach(function (el) {
      const soft = el.getAttribute('data-tilt') === 'soft';
      const max = soft ? 4 : 10;
      let raf = 0;
      let leaving = false;

      function apply(x, y) {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(function () {
          el.style.setProperty('--ry', (x * max).toFixed(2) + 'deg');
          el.style.setProperty('--rx', (-y * max).toFixed(2) + 'deg');
          el.style.setProperty('--mx', ((x + 0.5) * 100).toFixed(1) + '%');
          el.style.setProperty('--my', ((y + 0.5) * 100).toFixed(1) + '%');
        });
      }

      el.addEventListener('pointermove', function (e) {
        if (leaving) leaving = false;
        const r = el.getBoundingClientRect();
        const x = Math.max(-0.5, Math.min(0.5, (e.clientX - r.left) / r.width - 0.5));
        const y = Math.max(-0.5, Math.min(0.5, (e.clientY - r.top) / r.height - 0.5));
        apply(x, y);
      });

      el.addEventListener('pointerleave', function () {
        leaving = true;
        cancelAnimationFrame(raf);
        el.style.setProperty('--rx', '0deg');
        el.style.setProperty('--ry', '0deg');
        el.style.setProperty('--mx', '50%');
        el.style.setProperty('--my', '0%');
      });
    });
  }

  function setupRipples() {
    if (reduceMotion) return;
    document.addEventListener('pointerdown', function (e) {
      const btn = e.target.closest('.btn');
      if (!btn || btn.disabled) return;
      const r = btn.getBoundingClientRect();
      const span = document.createElement('span');
      span.className = 'ripple';
      span.style.left = (e.clientX - r.left) + 'px';
      span.style.top = (e.clientY - r.top) + 'px';
      btn.appendChild(span);
      setTimeout(function () { span.remove(); }, 650);
    });
  }

  function animateStat(el, index, value) {
    const target = Number(value) || 0;
    if (statPrev[index] === target && el.dataset.ready === '1') return;
    const from = el.dataset.ready === '1' ? statPrev[index] : 0;
    statPrev[index] = target;
    el.dataset.ready = '1';

    if (reduceMotion) {
      el.textContent = String(target);
      return;
    }

    const start = performance.now();
    const duration = 750;
    function tick(now) {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      el.textContent = String(Math.round(from + (target - from) * eased));
      if (t < 1) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }

  // ---------- Config / admin ----------
  async function loadConfig() {
    try {
      const data = await api('/api/config', { method: 'GET', headers: {} });
      adminRequired = !!data.adminRequired;
      syncAdminUi();
      if (adminRequired && !adminKey) {
        openAdminModal('Website này yêu cầu ADMIN_KEY. Nhập khóa hợp lệ để tiếp tục.');
      }
      return data;
    } catch (e) {
      serverStatusEl.textContent = 'Mất kết nối';
      liveDot.classList.add('offline');
      liveDot.classList.remove('online');
      if (adminRequired || !adminKey) {
        openAdminModal('Không kết nối được máy chủ. Kiểm tra kết nối rồi thử lại.');
      }
      return null;
    }
  }

  function syncAdminUi() {
    if (!adminKeyBtn) return;
    const has = !!adminKey;
    adminKeyBtn.classList.toggle('active', has);
    adminKeyBtnText.textContent = has ? 'Đã mở khóa' : 'Khóa admin';
    adminKeyBtn.title = adminRequired
      ? (has ? 'ADMIN_KEY đã được xác nhận trong phiên này. Bấm để nhập lại.' : 'Server yêu cầu ADMIN_KEY. Bấm để nhập.')
      : 'Server chưa bật ADMIN_KEY.';
  }

  function setAdminError(msg) {
    if (!adminModalError) return;
    const text = String(msg || '').trim();
    adminModalError.textContent = text;
    adminModalError.hidden = !text;
  }

  function openAdminModal(reason) {
    if (!adminOverlay) return;
    if (modalOverlay && modalOverlay.classList.contains('show')) closeModal();
    adminModalDesc.textContent = reason || 'Website này yêu cầu ADMIN_KEY. Nhập khóa hợp lệ để tiếp tục.';
    adminKeyInput.value = adminKey;
    setAdminError('');
    adminOverlay.classList.add('show');
    adminOverlay.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    if (adminRequired) {
      document.body.classList.add('admin-locked');
      if (appRoot) appRoot.setAttribute('inert', '');
    }
    setTimeout(function () {
      adminKeyInput.focus();
      adminKeyInput.select();
    }, 60);
  }

  function closeAdminModal() {
    if (!adminOverlay) return;
    if (adminRequired && !adminKey) {
      openAdminModal('Cần nhập đúng ADMIN_KEY để tiếp tục.');
      return;
    }
    adminOverlay.classList.remove('show');
    adminOverlay.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('admin-locked');
    if (appRoot) appRoot.removeAttribute('inert');
    if (!modalOverlay || !modalOverlay.classList.contains('show')) {
      document.body.style.overflow = '';
    }
    setAdminError('');
    if (adminKeyBtn) adminKeyBtn.focus();
  }

  function handleAdminUnauthorized(message) {
    adminKey = '';
    syncAdminUi();
    openAdminModal(message || (adminRequired
      ? 'ADMIN_KEY không đúng hoặc phiên chưa được xác thực. Vui lòng nhập lại.'
      : 'Server yêu cầu ADMIN_KEY để quản lý key.'));
  }

  async function saveAdminKey() {
    const value = String(adminKeyInput.value || '').trim();
    if (!value) {
      setAdminError('Vui lòng nhập ADMIN_KEY.');
      adminKeyInput.focus();
      return;
    }

    const previous = adminKey;
    adminKey = value;
    if (adminSaveBtn) {
      adminSaveBtn.disabled = true;
      adminSaveBtn.textContent = 'Đang kiểm tra...';
    }

    try {
      await api('/api/stats', { method: 'GET', headers: {} });
      syncAdminUi();
      adminOverlay.classList.remove('show');
      adminOverlay.setAttribute('aria-hidden', 'true');
      document.body.classList.remove('admin-locked');
      if (appRoot) appRoot.removeAttribute('inert');
      if (!modalOverlay || !modalOverlay.classList.contains('show')) {
        document.body.style.overflow = '';
      }
      setAdminError('');
      toast(adminRequired ? 'Đã xác thực ADMIN_KEY.' : 'Đã lưu khóa admin cho phiên này.', 'success');
      await loadKeys();
    } catch (e) {
      adminKey = previous;
      syncAdminUi();
      const msg = (e && e.status === 401)
        ? 'ADMIN_KEY không đúng. Vui lòng thử lại.'
        : (e && e.status === 429)
          ? (e.message || 'Quá nhiều lần thử. Vui lòng thử lại sau.')
          : (e && e.message ? e.message : 'Không thể xác thực ADMIN_KEY.');
      setAdminError(msg);
      adminKeyInput.focus();
      adminKeyInput.select();
    } finally {
      if (adminSaveBtn) {
        adminSaveBtn.disabled = false;
        adminSaveBtn.textContent = 'Xác nhận & mở khóa';
      }
    }
  }

  function setFeedback(msg, isError) {
    createFeedback.textContent = msg || '';
    createFeedback.className = 'form-feedback' + (isError ? ' error' : '');
  }

  function getSelectedPlan() {
    const checked = createForm.querySelector('input[name="plan"]:checked');
    return checked ? checked.value : 'plus';
  }

  // ---------- Load / Render ----------
  async function loadStats() {
    try {
      const data = await api('/api/stats', { method: 'GET', headers: {} });
      const s = data.stats || {};
      animateStat(statTotal, 0, s.total ?? 0);
      animateStat(statActive, 1, s.active ?? 0);
      animateStat(statPlus, 2, s.plus ?? 0);
      animateStat(statPro, 3, s.pro ?? 0);
      animateStat(statSieuCapVipPro, 4, s.sieucapvippro ?? 0);
      serverStatusEl.textContent = 'Đang hoạt động';
      liveDot.classList.add('online');
      liveDot.classList.remove('offline');
    } catch (e) {
      if (e && e.status === 401) {
        serverStatusEl.textContent = 'Cần ADMIN_KEY';
        liveDot.classList.add('offline');
        liveDot.classList.remove('online');
        handleAdminUnauthorized();
      } else {
        serverStatusEl.textContent = 'Mất kết nối';
        liveDot.classList.add('offline');
        liveDot.classList.remove('online');
      }
    }
  }

  async function loadKeys() {
    try {
      const data = await api('/api/keys', { method: 'GET', headers: {} });
      allKeys = Array.isArray(data.keys) ? data.keys : [];
      renderKeys();
      loadStats();
    } catch (e) {
      if (e && e.status === 401) {
        allKeys = [];
        renderKeys();
        serverStatusEl.textContent = 'Cần ADMIN_KEY';
        liveDot.classList.add('offline');
        liveDot.classList.remove('online');
        handleAdminUnauthorized();
      } else {
        toast('Không tải được danh sách key: ' + e.message, 'error');
        serverStatusEl.textContent = 'Mất kết nối';
        liveDot.classList.add('offline');
        liveDot.classList.remove('online');
      }
    }
  }

  function getFilteredKeys() {
    return allKeys.filter(function (k) {
      if (currentPlanFilter !== 'all' && k.plan !== currentPlanFilter) return false;
      if (currentStatusFilter !== 'all' && k.status !== currentStatusFilter) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        const hay = (k.key + ' ' + (k.note || '') + ' ' + k.id).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function renderKeys() {
    const keys = getFilteredKeys();
    tableCount.textContent = keys.length + ' key';

    if (keys.length === 0) {
      keysTbody.innerHTML = '';
      emptyState.classList.add('show');
      return;
    }

    emptyState.classList.remove('show');
    keysTbody.innerHTML = keys.map(function (k, i) {
      const devices = Array.isArray(k.devices) ? k.devices : [];
      const max = k.maxDevices || 1;
      const count = devices.length;
      const pct = Math.min(100, Math.round((count / max) * 100));
      const barClass = count >= max ? 'device-bar-fill full' : 'device-bar-fill';

      const expiryHtml = k.expiresAt
        ? '<div class="expiry-cell">' +
            '<span class="expiry-date">' + escapeHtml(fmtDateShort(k.expiresAt)) + '</span>' +
            '<span class="expiry-sub">' + escapeHtml(relativeExpiry(k.expiresAt)) + '</span>' +
          '</div>'
        : '<span class="expiry-perm">Vĩnh viễn</span>';

      const noteHtml = k.note
        ? '<span class="note-text" title="' + escapeHtml(k.note) + '">' + escapeHtml(k.note) + '</span>'
        : '<span class="note-empty">—</span>';

      return '<tr data-id="' + escapeHtml(k.id) + '" style="animation-delay:' + Math.min(i * 35, 420) + 'ms">' +
        '<td class="td-key">' +
          '<div class="key-cell">' +
            '<span class="key-text">' + escapeHtml(k.key) + '</span>' +
            '<button type="button" class="copy-btn" data-action="copy" data-key="' + escapeHtml(k.key) + '" aria-label="Sao chép key" title="Sao chép">' +
              '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="9" y="9" width="10" height="10" rx="2" stroke="currentColor" stroke-width="1.6"/><path d="M7 15H6a2 2 0 01-2-2V6a2 2 0 012-2h7a2 2 0 012 2v1" stroke="currentColor" stroke-width="1.6"/></svg>' +
            '</button>' +
          '</div>' +
        '</td>' +
        '<td>' + badgePlan(k.plan) + '</td>' +
        '<td>' + badgeStatus(k.status) + '</td>' +
        '<td>' + expiryHtml + '</td>' +
        '<td>' +
          '<div class="device-cell">' +
            '<span>' + count + ' / ' + max + '</span>' +
            '<span class="device-bar" aria-hidden="true"><span class="' + barClass + '" style="width:' + pct + '%"></span></span>' +
          '</div>' +
        '</td>' +
        '<td class="td-note">' + noteHtml + '</td>' +
        '<td class="th-actions">' +
          '<div class="actions-cell">' +
            actionBtn('extend', k.id, 'Gia hạn', '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="7.5" stroke="currentColor" stroke-width="1.6"/><path d="M12 8v4l2.5 2.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>') +
            actionBtn('edit', k.id, 'Chỉnh sửa', '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 20h4l10.2-10.2a1 1 0 000-1.42L15.62 5.8a1 1 0 00-1.42 0L4 16v4z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12.5 7.5l4 4" stroke="currentColor" stroke-width="1.6"/></svg>') +
            actionBtn(k.revoked ? 'unrevoke' : 'revoke', k.id, k.revoked ? 'Bỏ thu hồi' : 'Thu hồi', k.revoked
              ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="12" r="7.5" stroke="currentColor" stroke-width="1.6"/></svg>'
              : '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M8 8l8 8M16 8l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>') +
            actionBtn('delete', k.id, 'Xóa', '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 7h14M9 7V5h6v2M8 7l1 12h6l1-12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>', true) +
          '</div>' +
        '</td>' +
      '</tr>';
    }).join('');
  }

  function actionBtn(action, id, label, icon, danger) {
    return '<button type="button" class="action-btn' + (danger ? ' action-danger' : '') + '" data-action="' + action + '" data-id="' + escapeHtml(id) + '" aria-label="' + escapeHtml(label) + '" title="' + escapeHtml(label) + '">' + icon + '</button>';
  }

  // ---------- Create ----------
  durationSelect.addEventListener('change', function () {
    const isCustom = durationSelect.value === 'custom';
    customDaysWrap.style.display = isCustom ? 'block' : 'none';
    if (isCustom) customDaysInput.focus();
  });

  createForm.addEventListener('submit', async function (e) {
    e.preventDefault();
    setFeedback('');

    const plan = getSelectedPlan();
    let durationDays = durationSelect.value;
    if (durationDays === 'custom') {
      durationDays = customDaysInput.value.trim();
      if (!durationDays || Number(durationDays) <= 0) {
        setFeedback('Vui lòng nhập số ngày hợp lệ.', true);
        customDaysInput.focus();
        return;
      }
    }

    const payload = {
      plan: plan,
      maxDevices: Number(maxDevicesInput.value || 1),
      note: noteInput.value.trim(),
      customKey: customKeyInput.value.trim(),
      durationDays: durationDays === 'permanent' ? 'permanent' : Number(durationDays),
    };

    btnCreate.disabled = true;
    btnCreate.querySelector('span').textContent = 'Đang tạo...';
    try {
      const data = await api('/api/keys', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      toast('Đã tạo key thành công.', 'success');
      setFeedback('Đã tạo: ' + data.key.key, false);
      createForm.reset();
      createForm.querySelector('input[name="plan"][value="plus"]').checked = true;
      durationSelect.value = '30';
      customDaysWrap.style.display = 'none';
      maxDevicesInput.value = '1';
      await loadKeys();
    } catch (err) {
      setFeedback(err.message || 'Không thể tạo key.', true);
      toast(err.message || 'Không thể tạo key.', 'error');
    } finally {
      btnCreate.disabled = false;
      btnCreate.querySelector('span').textContent = 'Tạo key';
    }
  });

  // ---------- Verify ----------
  verifyForm.addEventListener('submit', async function (e) {
    e.preventDefault();
    const key = verifyKeyInput.value.trim();
    const deviceId = verifyDeviceIdInput.value.trim();
    const deviceName = verifyDeviceNameInput.value.trim();

    if (!key || !deviceId) return;

    btnVerify.disabled = true;
    btnVerify.querySelector('span').textContent = 'Đang kiểm tra...';
    verifyResult.innerHTML = '<div class="verify-empty"><p>Đang xác thực...</p></div>';

    try {
      const data = await api('/api/verify', {
        method: 'POST',
        body: JSON.stringify({ key: key, deviceId: deviceId, deviceName: deviceName }),
      });
      renderVerifyResult(true, data);
      loadKeys();
    } catch (err) {
      const data = (err && err.data) ? err.data : {};
      renderVerifyResult(false, Object.assign({ error: err.message }, data));
      loadKeys();
    } finally {
      btnVerify.disabled = false;
      btnVerify.querySelector('span').textContent = 'Xác thực';
    }
  });

  function renderVerifyResult(ok, data) {
    const valid = !!data.valid;
    const icon = valid
      ? '<div class="verify-status-icon ok"><svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M6 12.5l4 4 8-9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></div>'
      : '<div class="verify-status-icon bad"><svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M8 8l8 8M16 8l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></div>';

    const title = valid ? 'Key hợp lệ' : 'Key không hợp lệ';
    const msg = valid
      ? 'Thiết bị đã được xác thực và có thể sử dụng.'
      : escapeHtml(data.error || 'Không thể xác thực key.');

    let details = '';
    if (data.plan || data.status || data.expiresAt !== undefined || data.maxDevices !== undefined) {
      details += '<dl class="verify-details">';
      if (data.key) details += '<dt>Key</dt><dd class="mono">' + escapeHtml(data.key) + '</dd>';
      if (data.plan) details += '<dt>Gói</dt><dd>' + escapeHtml(planLabel(data.plan)) + '</dd>';
      if (data.status) details += '<dt>Trạng thái</dt><dd>' + escapeHtml(statusLabel(data.status)) + '</dd>';
      if (data.expiresAt !== undefined) details += '<dt>Hết hạn</dt><dd>' + escapeHtml(data.expiresAt ? fmtDate(data.expiresAt) : 'Vĩnh viễn') + '</dd>';
      if (data.maxDevices !== undefined) details += '<dt>Thiết bị</dt><dd>' + escapeHtml(String(data.deviceCount ?? '-')) + ' / ' + escapeHtml(String(data.maxDevices)) + '</dd>';
      if (data.device && data.device.name) details += '<dt>Thiết bị này</dt><dd>' + escapeHtml(data.device.name) + '</dd>';
      details += '</dl>';
    }

    verifyResult.innerHTML =
      '<div class="verify-result-card">' +
        '<div class="verify-result-head">' +
          icon +
          '<div>' +
            '<p class="verify-result-title">' + title + '</p>' +
            '<p class="verify-result-msg">' + msg + '</p>' +
          '</div>' +
        '</div>' +
        details +
      '</div>';
  }

  // ---------- Filters ----------
  filterTabs.forEach(function (tab) {
    tab.addEventListener('click', function () {
      currentPlanFilter = tab.getAttribute('data-plan-filter') || 'all';
      filterTabs.forEach(function (t) {
        const active = t === tab;
        t.classList.toggle('active', active);
        t.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      renderKeys();
    });
  });

  statusFilter.addEventListener('change', function () {
    currentStatusFilter = statusFilter.value || 'all';
    renderKeys();
  });

  let searchTimer = null;
  searchInput.addEventListener('input', function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      searchQuery = searchInput.value.trim();
      renderKeys();
    }, 150);
  });

  // ---------- Table actions ----------
  keysTbody.addEventListener('click', async function (e) {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-action');
    const id = btn.getAttribute('data-id');
    const keyVal = btn.getAttribute('data-key');

    if (action === 'copy') {
      copyText(keyVal || '');
      return;
    }

    const record = allKeys.find(function (k) { return k.id === id; });
    if (!record) {
      toast('Không tìm thấy key.', 'error');
      return;
    }

    if (action === 'extend') { openExtendModal(record); return; }
    if (action === 'edit') { openEditModal(record); return; }
    if (action === 'revoke') { await toggleRevoke(record, true); return; }
    if (action === 'unrevoke') { await toggleRevoke(record, false); return; }
    if (action === 'delete') { await deleteKey(record); return; }
  });

  async function copyText(text) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast('Đã sao chép key.', 'success');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        toast('Đã sao chép key.', 'success');
      } catch (err) {
        toast('Không thể sao chép.', 'error');
      }
      document.body.removeChild(ta);
    }
  }

  async function toggleRevoke(record, revoked) {
    const ok = window.confirm(
      (revoked ? 'Thu hồi key này?' : 'Bỏ thu hồi key này?') +
      '\n\n' + record.key
    );
    if (!ok) return;
    try {
      await api('/api/keys/' + encodeURIComponent(record.id), {
        method: 'PUT',
        body: JSON.stringify({ revoked: revoked }),
      });
      toast(revoked ? 'Đã thu hồi key.' : 'Đã mở lại key.', 'success');
      await loadKeys();
    } catch (err) {
      toast(err.message || 'Thao tác thất bại.', 'error');
    }
  }

  async function deleteKey(record) {
    const ok = window.confirm('Xóa vĩnh viễn key này?\n\n' + record.key + '\n\nHành động này không thể hoàn tác.');
    if (!ok) return;
    try {
      await api('/api/keys/' + encodeURIComponent(record.id), { method: 'DELETE' });
      toast('Đã xóa key.', 'success');
      await loadKeys();
    } catch (err) {
      toast(err.message || 'Không thể xóa key.', 'error');
    }
  }

  // ---------- Modal ----------
  function openModal(kicker, title, bodyHtml) {
    modalKicker.textContent = kicker;
    modalTitle.textContent = title;
    modalBody.innerHTML = bodyHtml;
    modalOverlay.classList.add('show');
    modalOverlay.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    modalOverlay.classList.remove('show');
    modalOverlay.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    activeModalKeyId = null;
  }

  modalClose.addEventListener('click', closeModal);
  modalOverlay.addEventListener('click', function (e) {
    if (e.target === modalOverlay) closeModal();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (adminOverlay && adminOverlay.classList.contains('show')) {
      if (adminRequired && !adminKey) {
        setAdminError('Cần nhập đúng ADMIN_KEY để tiếp tục.');
        adminKeyInput.focus();
        return;
      }
      closeAdminModal();
      return;
    }
    if (modalOverlay.classList.contains('show')) closeModal();
  });

  function openExtendModal(record) {
    activeModalKeyId = record.id;
    const html = ''
      + '<div class="modal-section">'
      +   '<span class="modal-label">Key</span>'
      +   '<div class="modal-key-display">' + escapeHtml(record.key) + '</div>'
      + '</div>'
      + '<div class="modal-section">'
      +   '<div class="field-row">'
      +     '<label class="field">'
      +       '<span class="field-label">Gia hạn thêm (ngày)</span>'
      +       '<input type="number" id="extendDays" class="input" min="1" max="36500" value="30" />'
      +     '</label>'
      +     '<div class="field" style="display:flex;align-items:flex-end;">'
      +       '<button type="button" class="btn btn-primary" id="btnDoExtend" style="width:100%;">Gia hạn</button>'
      +     '</div>'
      +   '</div>'
      +   '<p class="modal-note">Nếu key đã hết hạn, thời gian sẽ được tính từ hôm nay. Nếu còn hạn, sẽ cộng dồn vào ngày hết hạn hiện tại.</p>'
      + '</div>'
      + '<div class="modal-divider"></div>'
      + '<div class="modal-section">'
      +   '<span class="modal-label">Hoặc chuyển sang vĩnh viễn</span>'
      +   '<button type="button" class="btn btn-secondary" id="btnMakePermanent">Đặt vĩnh viễn</button>'
      + '</div>';

    openModal('Gia hạn', 'Gia hạn key', html);

    document.getElementById('btnDoExtend').addEventListener('click', async function () {
      const days = Number(document.getElementById('extendDays').value);
      if (!Number.isFinite(days) || days <= 0) {
        toast('Số ngày không hợp lệ.', 'error');
        return;
      }
      try {
        await api('/api/keys/' + encodeURIComponent(record.id) + '/extend', {
          method: 'POST',
          body: JSON.stringify({ days: Math.floor(days) }),
        });
        toast('Đã gia hạn key.', 'success');
        closeModal();
        await loadKeys();
      } catch (err) {
        toast(err.message || 'Không thể gia hạn.', 'error');
      }
    });

    document.getElementById('btnMakePermanent').addEventListener('click', async function () {
      const ok = window.confirm('Chuyển key này sang vĩnh viễn?');
      if (!ok) return;
      try {
        await api('/api/keys/' + encodeURIComponent(record.id) + '/extend', {
          method: 'POST',
          body: JSON.stringify({ permanent: true }),
        });
        toast('Đã đặt key vĩnh viễn.', 'success');
        closeModal();
        await loadKeys();
      } catch (err) {
        toast(err.message || 'Không thể cập nhật.', 'error');
      }
    });
  }

  function openEditModal(record) {
    activeModalKeyId = record.id;
    const devices = Array.isArray(record.devices) ? record.devices : [];
    let deviceListHtml = '';
    if (devices.length === 0) {
      deviceListHtml = '<div class="device-empty">Chưa có thiết bị nào được kích hoạt.</div>';
    } else {
      deviceListHtml = '<ul class="device-list">' + devices.map(function (d) {
        return '<li class="device-item">'
          + '<div class="device-item-main">'
          +   '<p class="device-item-name">' + escapeHtml(d.name || 'Thiết bị không tên') + '</p>'
          +   '<p class="device-item-id">' + escapeHtml(d.id || '') + '</p>'
          + '</div>'
          + '<div class="device-item-meta">'
          +   '<div>Kích hoạt: ' + escapeHtml(fmtDateShort(d.activatedAt)) + '</div>'
          +   '<div>Lần cuối: ' + escapeHtml(fmtDateShort(d.lastSeenAt)) + '</div>'
          + '</div>'
          + '</li>';
      }).join('') + '</ul>';
    }

    let expiryValue = '';
    if (record.expiresAt) {
      const d = new Date(record.expiresAt);
      if (!Number.isNaN(d.getTime())) {
        const pad = function (n) { return String(n).padStart(2, '0'); };
        expiryValue = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
      }
    }

    const html = ''
      + '<div class="modal-section">'
      +   '<span class="modal-label">Key</span>'
      +   '<div class="modal-key-display">' + escapeHtml(record.key) + '</div>'
      + '</div>'
      + '<div class="modal-section">'
      +   '<div class="field-row">'
      +     '<label class="field">'
      +       '<span class="field-label">Hạng</span>'
      +       '<div class="select-wrap">'
      +         '<select id="editPlan" class="input">'
      +           Object.entries(planLabels).map(function ([plan, label]) {
                    return '<option value="' + plan + '"' + (record.plan === plan ? ' selected' : '') + '>' + label + '</option>';
                  }).join('')
      +         '</select>'
      +       '</div>'
      +     '</label>'
      +     '<label class="field">'
      +       '<span class="field-label">Số thiết bị tối đa</span>'
      +       '<input type="number" id="editMaxDevices" class="input" min="1" max="999" value="' + escapeHtml(String(record.maxDevices || 1)) + '" />'
      +     '</label>'
      +   '</div>'
      + '</div>'
      + '<div class="modal-section">'
      +   '<label class="field">'
      +     '<span class="field-label">Ngày hết hạn (để trống = vĩnh viễn)</span>'
      +     '<input type="datetime-local" id="editExpiresAt" class="input" value="' + escapeHtml(expiryValue) + '" />'
      +   '</label>'
      +   '<p class="modal-note">Mẹo: xóa trống trường này để đặt key vĩnh viễn.</p>'
      + '</div>'
      + '<div class="modal-section">'
      +   '<label class="field">'
      +     '<span class="field-label">Ghi chú</span>'
      +     '<input type="text" id="editNote" class="input" maxlength="200" value="' + escapeHtml(record.note || '') + '" placeholder="Ghi chú..." />'
      +   '</label>'
      + '</div>'
      + '<div class="modal-section">'
      +   '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px;">'
      +     '<span class="modal-label" style="margin:0;">Thiết bị đã kích hoạt (' + devices.length + '/' + escapeHtml(String(record.maxDevices || 1)) + ')</span>'
      +     '<button type="button" class="btn btn-ghost btn-sm" id="btnResetDevices">Reset thiết bị</button>'
      +   '</div>'
      +   deviceListHtml
      + '</div>'
      + '<div class="modal-divider"></div>'
      + '<div class="danger-zone">'
      +   '<p class="danger-zone-title">Vùng nguy hiểm</p>'
      +   '<p class="danger-zone-desc">Xóa key sẽ gỡ bỏ hoàn toàn khỏi hệ thống. Hành động này không thể hoàn tác.</p>'
      +   '<button type="button" class="btn btn-danger btn-sm" id="btnDeleteFromModal">Xóa key này</button>'
      + '</div>'
      + '<div class="modal-actions">'
      +   '<div class="spacer"></div>'
      +   '<button type="button" class="btn btn-ghost" id="btnCancelEdit">Hủy</button>'
      +   '<button type="button" class="btn btn-primary" id="btnSaveEdit">Lưu thay đổi</button>'
      + '</div>';

    openModal('Chỉnh sửa', 'Cập nhật key', html);

    document.getElementById('btnCancelEdit').addEventListener('click', closeModal);

    document.getElementById('btnSaveEdit').addEventListener('click', async function () {
      const plan = document.getElementById('editPlan').value;
      const maxDevices = Number(document.getElementById('editMaxDevices').value || 1);
      const expiresAtRaw = document.getElementById('editExpiresAt').value;
      const note = document.getElementById('editNote').value.trim();

      const payload = {
        plan: plan,
        maxDevices: maxDevices,
        note: note,
        expiresAt: expiresAtRaw ? new Date(expiresAtRaw).toISOString() : null,
      };

      try {
        await api('/api/keys/' + encodeURIComponent(record.id), {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        toast('Đã lưu thay đổi.', 'success');
        closeModal();
        await loadKeys();
      } catch (err) {
        toast(err.message || 'Không thể lưu.', 'error');
      }
    });

    document.getElementById('btnResetDevices').addEventListener('click', async function () {
      const ok = window.confirm('Xóa toàn bộ thiết bị đã kích hoạt cho key này?');
      if (!ok) return;
      try {
        await api('/api/keys/' + encodeURIComponent(record.id) + '/reset-devices', { method: 'POST' });
        toast('Đã reset thiết bị.', 'success');
        closeModal();
        await loadKeys();
      } catch (err) {
        toast(err.message || 'Không thể reset thiết bị.', 'error');
      }
    });

    document.getElementById('btnDeleteFromModal').addEventListener('click', async function () {
      closeModal();
      await deleteKey(record);
    });
  }

  // ---------- Init ----------
  async function init() {
    if (adminKeyBtn) adminKeyBtn.addEventListener('click', function () {
      openAdminModal(adminRequired
        ? 'Nhập ADMIN_KEY để tiếp tục quản lý key.'
        : 'Nhập ADMIN_KEY nếu server yêu cầu xác thực.');
    });
    if (adminSaveBtn) adminSaveBtn.addEventListener('click', saveAdminKey);
    if (adminOverlay) adminOverlay.addEventListener('click', function (e) {
      if (e.target !== adminOverlay) return;
      if (adminRequired && !adminKey) {
        setAdminError('Cần nhập đúng ADMIN_KEY để tiếp tục.');
        adminKeyInput.focus();
        return;
      }
      closeAdminModal();
    });
    if (adminKeyInput) adminKeyInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        saveAdminKey();
      }
    });

    syncAdminUi();

    setupReveal();
    setupTilt();
    setupRipples();

    verifyDeviceIdInput.value = 'DEV-' + Math.random().toString(36).slice(2, 8).toUpperCase();

    const cfg = await loadConfig();
    if (!cfg) {
      // loadConfig already surfaced the connection issue.
      return;
    }
    if (adminRequired && !adminKey) {
      // Mandatory gate is already shown by loadConfig(); avoid unauthorized noise.
      return;
    }
    await loadKeys();

    setInterval(function () {
      // Avoid noisy unauthorized polling while locked.
      if (adminRequired && !adminKey) return;
      loadStats();
      renderKeys();
    }, 60000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
