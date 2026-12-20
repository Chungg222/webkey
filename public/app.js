/**
 * WebKey - Frontend
 * Handles key creation, listing, editing, extension, verification.
 */
(function () {
  'use strict';

  // ---------- State ----------
  let allKeys = [];
  let currentPlanFilter = 'all';
  let currentStatusFilter = 'all';
  let searchQuery = '';
  let activeModalKeyId = null;
  let adminKey = localStorage.getItem('webkey_admin_key') || '';
  let adminRequired = false;

  // ---------- Elements ----------
  const serverStatusEl = document.getElementById('serverStatus');
  const liveDot = document.querySelector('.live-dot');
  const adminKeyBtn = document.getElementById('adminKeyBtn');
  const adminKeyBtnText = document.getElementById('adminKeyBtnText');

  const statTotal = document.getElementById('statTotal');
  const statActive = document.getElementById('statActive');
  const statPlus = document.getElementById('statPlus');
  const statPro = document.getElementById('statPro');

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
    if (!iso) return 'Vƒ©nh vi·ªÖn';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '‚Äî';
    return d.toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  }

  function fmtDateShort(iso) {
    if (!iso) return 'Vƒ©nh vi·ªÖn';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '‚Äî';
    return d.toLocaleDateString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  }

  function relativeExpiry(iso) {
    if (!iso) return 'Kh√¥ng gi·ªõi h·∫°n th·ªùi gian';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const diff = d.getTime() - Date.now();
    const days = Math.ceil(diff / (1000 * 60 * 60 * 24));
    if (diff < 0) {
      const ago = Math.abs(Math.ceil(diff / (1000 * 60 * 60 * 24)));
      return 'ƒê√£ h·∫øt h·∫°n ' + ago + ' ng√†y tr∆∞·ªõc';
    }
    if (days === 0) return 'H·∫øt h·∫°n trong h√¥m nay';
    if (days === 1) return 'C√≤n 1 ng√†y';
    return 'C√≤n ' + days + ' ng√†y';
  }

  function planLabel(plan) {
    return plan === 'pro' ? 'Pro' : 'Plus';
  }

  function statusLabel(status) {
    const map = {
      active: 'ƒêang ho·∫°t ƒë·ªông',
      expired: 'H·∫øt h·∫°n',
      revoked: 'ƒê√£ thu h·ªìi',
    };
    return map[status] || status;
  }

  function badgePlan(plan) {
    const p = plan === 'pro' ? 'pro' : 'plus';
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
    }, 3000);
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
    const data = await res.json().catch(function () { return { ok: false, error: 'Phan hoi khong hop le' }; });
    if (!res.ok) {
      const err = new Error(data.error || 'Co loi xay ra');
      err.data = data;
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function loadConfig() {
    try {
      const data = await api('/api/config', { method: 'GET', headers: {} });
      adminRequired = !!data.adminRequired;
      syncAdminUi();
    } catch (e) {
      // ignore; server might be older
    }
  }

  function syncAdminUi() {
    if (!adminKeyBtn) return;
    const has = !!adminKey;
    adminKeyBtn.classList.toggle('active', has);
    adminKeyBtnText.textContent = has ? 'Da dat khoa' : 'Khoa admin';
    adminKeyBtn.title = adminRequired
      ? (has ? 'Server yeu cau ADMIN_KEY (da luu tren trinh duyet nay). Bam de doi/xoa.' : 'Server yeu cau ADMIN_KEY. Bam de nhap.')
      : (has ? 'Da luu khoa admin tren trinh duyet nay. Bam de doi/xoa.' : 'Dat khoa admin (chi can khi server bat ADMIN_KEY).');
  }

  function promptAdminKey() {
    const v = window.prompt('Nhap ADMIN_KEY (de trong de xoa khoa da luu):', adminKey || '');
    if (v === null) return;
    adminKey = String(v).trim();
    if (adminKey) localStorage.setItem('webkey_admin_key', adminKey);
    else localStorage.removeItem('webkey_admin_key');
    syncAdminUi();
    loadKeys();
    loadStats();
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
      statTotal.textContent = s.total ?? 0;
      statActive.textContent = s.active ?? 0;
      statPlus.textContent = s.plus ?? 0;
      statPro.textContent = s.pro ?? 0;
      serverStatusEl.textContent = 'Dang hoat dong';
      liveDot.classList.add('online');
      liveDot.classList.remove('offline');
    } catch (e) {
      if (e && e.status === 401) {
        serverStatusEl.textContent = 'Can ADMIN_KEY';
        liveDot.classList.add('offline');
        liveDot.classList.remove('online');
      } else {
        serverStatusEl.textContent = 'Mat ket noi';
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
        serverStatusEl.textContent = 'Can ADMIN_KEY';
        liveDot.classList.add('offline');
        liveDot.classList.remove('online');
        setTimeout(function(){ toast('Server yeu cau ADMIN_KEY. Bam "Khoa admin" de nhap.', 'error'); }, 50);
      } else {
        toast('Khong tai duoc danh sach key: ' + e.message, 'error');
        serverStatusEl.textContent = 'Mat ket noi';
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
    tableCount.textContent = keys.length + ' key' + (keys.length === 1 ? '' : '');

    if (keys.length === 0) {
      keysTbody.innerHTML = '';
      emptyState.classList.add('show');
      return;
    }

    emptyState.classList.remove('show');
    keysTbody.innerHTML = keys.map(function (k) {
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
        : '<span class="expiry-perm">Vƒ©nh vi·ªÖn</span>';

      const noteHtml = k.note
        ? '<span class="note-text" title="' + escapeHtml(k.note) + '">' + escapeHtml(k.note) + '</span>'
        : '<span class="note-empty">‚Äî</span>';

      return '<tr data-id="' + escapeHtml(k.id) + '">' +
        '<td class="td-key">' +
          '<div class="key-cell">' +
            '<span class="key-text">' + escapeHtml(k.key) + '</span>' +
            '<button type="button" class="copy-btn" data-action="copy" data-key="' + escapeHtml(k.key) + '" aria-label="Sao ch√©p key" title="Sao ch√©p">' +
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
            actionBtn('extend', k.id, 'Gia h·∫°n', '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="7.5" stroke="currentColor" stroke-width="1.6"/><path d="M12 8v4l2.5 2.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>') +
            actionBtn('edit', k.id, 'Ch·ªânh s·ª≠a', '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 20h4l10.2-10.2a1 1 0 000-1.42L15.62 5.8a1 1 0 00-1.42 0L4 16v4z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12.5 7.5l4 4" stroke="currentColor" stroke-width="1.6"/></svg>') +
            actionBtn(k.revoked ? 'unrevoke' : 'revoke', k.id, k.revoked ? 'B·ªè thu h·ªìi' : 'Thu h·ªìi', k.revoked
              ? '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="12" r="7.5" stroke="currentColor" stroke-width="1.6"/></svg>'
              : '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M8 8l8 8M16 8l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>') +
            actionBtn('delete', k.id, 'X√≥a', '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 7h14M9 7V5h6v2M8 7l1 12h6l1-12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>', true) +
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
        setFeedback('Vui l?ng nh?p s? ng‡y h?p l?.', true);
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
    btnCreate.querySelector('span').textContent = '–ang t?o...';
    try {
      const data = await api('/api/keys', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      toast('–? t?o key th‡nh cÙng.', 'success');
      setFeedback('–? t?o: ' + data.key.key, false);
      createForm.reset();
      // restore default plan/duration
      createForm.querySelector('input[name="plan"][value="plus"]').checked = true;
      durationSelect.value = '30';
      customDaysWrap.style.display = 'none';
      maxDevicesInput.value = '1';
      await loadKeys();
    } catch (err) {
      setFeedback(err.message || 'KhÙng th? t?o key.', true);
      toast(err.message || 'KhÙng th? t?o key.', 'error');
    } finally {
      btnCreate.disabled = false;
      btnCreate.querySelector('span').textContent = 'T?o key';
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
    btnVerify.querySelector('span').textContent = '–ang ki?m tra...';
    verifyResult.innerHTML = '<div class="verify-empty"><p>–ang x·c th?c...</p></div>';

    try {
      const data = await api('/api/verify', {
        method: 'POST',
        body: JSON.stringify({ key: key, deviceId: deviceId, deviceName: deviceName }),
      });
      renderVerifyResult(true, data);
      // refresh list because device/lastUsed may have changed
      loadKeys();
    } catch (err) {
      const data = (err && err.data) ? err.data : {};
      renderVerifyResult(false, Object.assign({ error: err.message }, data));
      loadKeys();
    } finally {
      btnVerify.disabled = false;
      btnVerify.querySelector('span').textContent = 'X·c th?c';
    }
  });

  function renderVerifyResult(ok, data) {
    const valid = !!data.valid;
    const icon = valid
      ? '<div class="verify-status-icon ok"><svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M6 12.5l4 4 8-9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></div>'
      : '<div class="verify-status-icon bad"><svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M8 8l8 8M16 8l-8 8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></div>';

    const title = valid ? 'Key h?p l?' : 'Key khÙng h?p l?';
    const msg = valid
      ? 'Thi?t b? ? ˝?c x·c th?c v‡ cÛ th? s? d?ng.'
      : escapeHtml(data.error || 'KhÙng th? x·c th?c key.');

    var details = '';
    if (data.plan || data.status || data.expiresAt !== undefined || data.maxDevices !== undefined) {
      details += '<dl class="verify-details">';
      if (data.key) details += '<dt>Key</dt><dd class="mono">' + escapeHtml(data.key) + '</dd>';
      if (data.plan) details += '<dt>GÛi</dt><dd>' + escapeHtml(planLabel(data.plan)) + '</dd>';
      if (data.status) details += '<dt>Tr?ng th·i</dt><dd>' + escapeHtml(statusLabel(data.status)) + '</dd>';
      if (data.expiresAt !== undefined) details += '<dt>H?t h?n</dt><dd>' + escapeHtml(data.expiresAt ? fmtDate(data.expiresAt) : 'V?nh vi?n') + '</dd>';
      if (data.maxDevices !== undefined) details += '<dt>Thi?t b?</dt><dd>' + escapeHtml(String(data.deviceCount ?? '-')) + ' / ' + escapeHtml(String(data.maxDevices)) + '</dd>';
      if (data.device && data.device.name) details += '<dt>Thi?t b? n‡y</dt><dd>' + escapeHtml(data.device.name) + '</dd>';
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
        var active = t === tab;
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

  var searchTimer = null;
  searchInput.addEventListener('input', function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      searchQuery = searchInput.value.trim();
      renderKeys();
    }, 150);
  });

  // ---------- Table actions ----------
  keysTbody.addEventListener('click', async function (e) {
    var btn = e.target.closest('[data-action]');
    if (!btn) return;
    var action = btn.getAttribute('data-action');
    var id = btn.getAttribute('data-id');
    var keyVal = btn.getAttribute('data-key');

    if (action === 'copy') {
      copyText(keyVal || '');
      return;
    }

    var record = allKeys.find(function (k) { return k.id === id; });
    if (!record) {
      toast('KhÙng t?m th?y key.', 'error');
      return;
    }

    if (action === 'extend') {
      openExtendModal(record);
      return;
    }
    if (action === 'edit') {
      openEditModal(record);
      return;
    }
    if (action === 'revoke') {
      await toggleRevoke(record, true);
      return;
    }
    if (action === 'unrevoke') {
      await toggleRevoke(record, false);
      return;
    }
    if (action === 'delete') {
      await deleteKey(record);
      return;
    }
  });

  async function copyText(text) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast('–? sao chÈp key.', 'success');
    } catch (e) {
      // fallback
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        toast('–? sao chÈp key.', 'success');
      } catch (err) {
        toast('KhÙng th? sao chÈp.', 'error');
      }
      document.body.removeChild(ta);
    }
  }

  async function toggleRevoke(record, revoked) {
    var ok = window.confirm(
      (revoked ? 'Thu h?i key n‡y?' : 'B? thu h?i key n‡y?') +
      '\n\n' + record.key
    );
    if (!ok) return;
    try {
      await api('/api/keys/' + encodeURIComponent(record.id), {
        method: 'PUT',
        body: JSON.stringify({ revoked: revoked }),
      });
      toast(revoked ? '–? thu h?i key.' : '–? m? l?i key.', 'success');
      await loadKeys();
    } catch (err) {
      toast(err.message || 'Thao t·c th?t b?i.', 'error');
    }
  }

  async function deleteKey(record) {
    var ok = window.confirm('XÛa v?nh vi?n key n‡y?\n\n' + record.key + '\n\nH‡nh ?ng n‡y khÙng th? ho‡n t·c.');
    if (!ok) return;
    try {
      await api('/api/keys/' + encodeURIComponent(record.id), { method: 'DELETE' });
      toast('–? xÛa key.', 'success');
      await loadKeys();
    } catch (err) {
      toast(err.message || 'KhÙng th? xÛa key.', 'error');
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
    if (e.key === 'Escape' && modalOverlay.classList.contains('show')) closeModal();
  });

  function openExtendModal(record) {
    activeModalKeyId = record.id;
    var html = ''
      + '<div class="modal-section">'
      +   '<span class="modal-label">Key</span>'
      +   '<div class="modal-key-display">' + escapeHtml(record.key) + '</div>'
      + '</div>'
      + '<div class="modal-section">'
      +   '<div class="field-row">'
      +     '<label class="field">'
      +       '<span class="field-label">Gia h?n thÍm (ng‡y)</span>'
      +       '<input type="number" id="extendDays" class="input" min="1" max="36500" value="30" />'
      +     '</label>'
      +     '<div class="field" style="display:flex;align-items:flex-end;">'
      +       '<button type="button" class="btn btn-primary" id="btnDoExtend" style="width:100%;justify-content:center;">Gia h?n</button>'
      +     '</div>'
      +   '</div>'
      +   '<p class="modal-note">N?u key ? h?t h?n, th?i gian s? ˝?c tÌnh t? hÙm nay. N?u c?n h?n, s? c?ng d?n v‡o ng‡y h?t h?n hi?n t?i.</p>'
      + '</div>'
      + '<div class="modal-divider"></div>'
      + '<div class="modal-section">'
      +   '<span class="modal-label">Ho?c chuy?n sang v?nh vi?n</span>'
      +   '<button type="button" class="btn btn-secondary" id="btnMakePermanent">–?t v?nh vi?n</button>'
      + '</div>';

    openModal('Gia h?n', 'Gia h?n key', html);

    document.getElementById('btnDoExtend').addEventListener('click', async function () {
      var days = Number(document.getElementById('extendDays').value);
      if (!Number.isFinite(days) || days <= 0) {
        toast('S? ng‡y khÙng h?p l?.', 'error');
        return;
      }
      try {
        await api('/api/keys/' + encodeURIComponent(record.id) + '/extend', {
          method: 'POST',
          body: JSON.stringify({ days: Math.floor(days) }),
        });
        toast('–? gia h?n key.', 'success');
        closeModal();
        await loadKeys();
      } catch (err) {
        toast(err.message || 'KhÙng th? gia h?n.', 'error');
      }
    });

    document.getElementById('btnMakePermanent').addEventListener('click', async function () {
      var ok = window.confirm('Chuy?n key n‡y sang v?nh vi?n?');
      if (!ok) return;
      try {
        await api('/api/keys/' + encodeURIComponent(record.id) + '/extend', {
          method: 'POST',
          body: JSON.stringify({ permanent: true }),
        });
        toast('–? ?t key v?nh vi?n.', 'success');
        closeModal();
        await loadKeys();
      } catch (err) {
        toast(err.message || 'KhÙng th? c?p nh?t.', 'error');
      }
    });
  }

  function openEditModal(record) {
    activeModalKeyId = record.id;
    var devices = Array.isArray(record.devices) ? record.devices : [];
    var deviceListHtml = '';
    if (devices.length === 0) {
      deviceListHtml = '<div class="device-empty">Ch˝a cÛ thi?t b? n‡o ˝?c kÌch ho?t.</div>';
    } else {
      deviceListHtml = '<ul class="device-list">' + devices.map(function (d) {
        return '<li class="device-item">'
          + '<div class="device-item-main">'
          +   '<p class="device-item-name">' + escapeHtml(d.name || 'Unknown device') + '</p>'
          +   '<p class="device-item-id">' + escapeHtml(d.id || '') + '</p>'
          + '</div>'
          + '<div class="device-item-meta">'
          +   '<div>KÌch ho?t: ' + escapeHtml(fmtDateShort(d.activatedAt)) + '</div>'
          +   '<div>L?n cu?i: ' + escapeHtml(fmtDateShort(d.lastSeenAt)) + '</div>'
          + '</div>'
          + '</li>';
      }).join('') + '</ul>';
    }

    var expiryValue = '';
    if (record.expiresAt) {
      var d = new Date(record.expiresAt);
      if (!Number.isNaN(d.getTime())) {
        // format for datetime-local: YYYY-MM-DDTHH:MM
        var pad = function (n) { return String(n).padStart(2, '0'); };
        expiryValue = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
      }
    }

    var html = ''
      + '<div class="modal-section">'
      +   '<span class="modal-label">Key</span>'
      +   '<div class="modal-key-display">' + escapeHtml(record.key) + '</div>'
      + '</div>'
      + '<div class="modal-section">'
      +   '<div class="field-row">'
      +     '<label class="field">'
      +       '<span class="field-label">H?ng</span>'
      +       '<div class="select-wrap">'
      +         '<select id="editPlan" class="input">'
      +           '<option value="plus"' + (record.plan === 'plus' ? ' selected' : '') + '>Plus</option>'
      +           '<option value="pro"' + (record.plan === 'pro' ? ' selected' : '') + '>Pro</option>'
      +         '</select>'
      +       '</div>'
      +     '</label>'
      +     '<label class="field">'
      +       '<span class="field-label">S? thi?t b? t?i a</span>'
      +       '<input type="number" id="editMaxDevices" class="input" min="1" max="999" value="' + escapeHtml(String(record.maxDevices || 1)) + '" />'
      +     '</label>'
      +   '</div>'
      + '</div>'
      + '<div class="modal-section">'
      +   '<label class="field">'
      +     '<span class="field-label">Ng‡y h?t h?n (? tr?ng = v?nh vi?n)</span>'
      +     '<input type="datetime-local" id="editExpiresAt" class="input" value="' + escapeHtml(expiryValue) + '" />'
      +   '</label>'
      +   '<p class="modal-note">M?o: xÛa tr?ng tr˝?ng n‡y ? ?t key v?nh vi?n.</p>'
      + '</div>'
      + '<div class="modal-section">'
      +   '<label class="field">'
      +     '<span class="field-label">Ghi ch˙</span>'
      +     '<input type="text" id="editNote" class="input" maxlength="200" value="' + escapeHtml(record.note || '') + '" placeholder="Ghi ch˙..." />'
      +   '</label>'
      + '</div>'
      + '<div class="modal-section">'
      +   '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px;">'
      +     '<span class="modal-label" style="margin:0;">Thi?t b? ? kÌch ho?t (' + devices.length + '/' + escapeHtml(String(record.maxDevices || 1)) + ')</span>'
      +     '<button type="button" class="btn btn-ghost btn-sm" id="btnResetDevices">Reset thi?t b?</button>'
      +   '</div>'
      +   deviceListHtml
      + '</div>'
      + '<div class="modal-divider"></div>'
      + '<div class="danger-zone">'
      +   '<p class="danger-zone-title">V˘ng nguy hi?m</p>'
      +   '<p class="danger-zone-desc">XÛa key s? g? b? ho‡n to‡n kh?i h? th?ng. H‡nh ?ng n‡y khÙng th? ho‡n t·c.</p>'
      +   '<button type="button" class="btn btn-danger btn-sm" id="btnDeleteFromModal">XÛa key n‡y</button>'
      + '</div>'
      + '<div class="modal-actions">'
      +   '<div class="spacer"></div>'
      +   '<button type="button" class="btn btn-ghost" id="btnCancelEdit">H?y</button>'
      +   '<button type="button" class="btn btn-primary" id="btnSaveEdit">L˝u thay ?i</button>'
      + '</div>';

    openModal('Ch?nh s?a', 'C?p nh?t key', html);

    document.getElementById('btnCancelEdit').addEventListener('click', closeModal);

    document.getElementById('btnSaveEdit').addEventListener('click', async function () {
      var plan = document.getElementById('editPlan').value;
      var maxDevices = Number(document.getElementById('editMaxDevices').value || 1);
      var expiresAtRaw = document.getElementById('editExpiresAt').value;
      var note = document.getElementById('editNote').value.trim();

      var payload = {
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
        toast('–? l˝u thay ?i.', 'success');
        closeModal();
        await loadKeys();
      } catch (err) {
        toast(err.message || 'KhÙng th? l˝u.', 'error');
      }
    });

    document.getElementById('btnResetDevices').addEventListener('click', async function () {
      var ok = window.confirm('XÛa to‡n b? thi?t b? ? kÌch ho?t cho key n‡y?');
      if (!ok) return;
      try {
        await api('/api/keys/' + encodeURIComponent(record.id) + '/reset-devices', { method: 'POST' });
        toast('–? reset thi?t b?.', 'success');
        closeModal();
        await loadKeys();
      } catch (err) {
        toast(err.message || 'KhÙng th? reset thi?t b?.', 'error');
      }
    });

    document.getElementById('btnDeleteFromModal').addEventListener('click', async function () {
      closeModal();
      await deleteKey(record);
    });
  }

  // ---------- Init ----------
  function init() {
    if (adminKeyBtn) adminKeyBtn.addEventListener('click', promptAdminKey);
    syncAdminUi();

    // default verify device id for convenience
    verifyDeviceIdInput.value = 'DEV-' + Math.random().toString(36).slice(2, 8).toUpperCase();

    loadConfig();
    loadKeys();
    // periodic refresh for status/expiry changes
    setInterval(function () {
      loadStats();
      // Re-render expiry labels without refetching too aggressively
      renderKeys();
    }, 60000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
