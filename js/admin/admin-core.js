/**
 * 檔案路徑：/js/admin/admin-core.js
 * 模組 1：管理員專區核心中樞（雙層密碼分權 ＋ 五大折疊選單路由 ＋ LINE 2FA 待機插槽 ＋ 第一階段資安加固版）
 *
 * 內建第一階段基礎資安防護：
 * 1. 所有受保護 API 全面走 POST JSON Body，杜絕 Session Token 暴露於 URL Query String
 * 2. 依後端回傳之 permissions 動態隱藏未授權模組並攔截 activateTab，同時後端同步強制驗權
 * 3. 內建 LINE LIFF 掃碼 2FA 待機流程（待未來官方 LINE 嫁接完成、後端開啟 REQUIRE_LINE_2FA 即自動啟用）
 * 4. 全檔零未消毒 innerHTML，強化 escapeHtml 與圖片 https:// 協定白名單；登出徹底清場記憶體與輪詢計時器
 */
window.CORE_PRODUCT_KEYS = ['id', 'name', 'price', '條碼', '庫存數量', '商品狀態', '更新時間'];

window.AdminState = {
  authPolicy: { mode: 'STRICT_SESSION', requirePin: true, requireLine2fa: false, staffLiffId: '' },
  admin: null,
  permissions: { website: false, pos: false, crm: false, inventory: false, reports: false },
  activeTabId: 'tab-pos-retail',
  categories: [],
  categoryRules: [],
  seoTags: [],
  products: [],
  productHeaders: [...window.CORE_PRODUCT_KEYS],
  rawFolderNames: [],
  rawFoldersNeedSync: false,
  rawFoldersScanning: false,
  announcements: [],
  articles: [],
  faqs: [],
  errors: []
};

window.AdminCore = {
  _tabListeners: {},
  _twoFaPollTimer: null,
  _activeChallengeId: '',

  init: async function() {
    this.bindCoreEvents();

    if (window.AdminProducts) window.AdminProducts.init();
    if (window.AdminMediaUpload) window.AdminMediaUpload.init();
    if (window.AdminExcel) window.AdminExcel.init();
    if (window.AdminContent) window.AdminContent.init();
    if (window.AdminLabels) window.AdminLabels.init();
    if (window.AdminSite) window.AdminSite.init();

    await this.initAuth();
  },

  hasPermission: function(moduleKey) {
    if (!moduleKey) return true;
    return Boolean(AdminState.permissions && AdminState.permissions[moduleKey] === true);
  },

  onTabActivated: function(tabId, callback) {
    if (!tabId || typeof callback !== 'function') return;
    if (!this._tabListeners[tabId]) this._tabListeners[tabId] = [];
    this._tabListeners[tabId].push(callback);
  },

  _emitTabActivated: function(tabId) {
    const list = this._tabListeners[tabId] || [];
    list.forEach(fn => {
      try { fn(tabId); } catch (err) { console.error('[AdminCore] 分頁模組回呼錯誤:', err); }
    });
  },

  activateTab: function(tabId) {
    const targetItem = document.querySelector(`.nav-item[data-tab="${tabId}"]`);
    const targetPanel = document.getElementById(tabId);
    if (!targetItem || !targetPanel) return;

    const parentGroup = targetItem.closest('.nav-accordion-group');
    const reqPerm = parentGroup ? parentGroup.getAttribute('data-nav-group') : '';
    if (reqPerm && !this.hasPermission(reqPerm)) {
      return;
    }

    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));

    targetItem.classList.add('active');
    targetPanel.classList.add('active');
    AdminState.activeTabId = tabId;

    if (parentGroup) {
      parentGroup.classList.add('open');
      const gBtn = parentGroup.querySelector('.nav-accordion-btn');
      if (gBtn) gBtn.setAttribute('aria-expanded', 'true');
    }

    const groupLabel = (targetItem.getAttribute('data-group-label') || '').trim();
    const spanEl = targetItem.querySelector('span');
    const itemLabel = spanEl ? spanEl.textContent.trim() : '';
    const titleEl = document.getElementById('topbar-title');
    if (titleEl) {
      titleEl.textContent = groupLabel ? `${groupLabel} ／ ${itemLabel}` : itemLabel;
    }

    this._emitTabActivated(tabId);
  },

  applyRoleVisibility: function(permissions) {
    const perms = permissions || {};
    let firstPermittedTab = '';

    document.querySelectorAll('.nav-accordion-group[data-nav-group]').forEach(groupEl => {
      const groupKey = groupEl.getAttribute('data-nav-group');
      const allowed = perms[groupKey] === true;
      groupEl.style.display = allowed ? '' : 'none';
      if (!allowed) {
        groupEl.classList.remove('open');
      } else if (!firstPermittedTab) {
        const firstItem = groupEl.querySelector('.nav-item[data-tab]');
        if (firstItem) firstPermittedTab = firstItem.getAttribute('data-tab') || '';
      }
    });

    const curItem = document.querySelector(`.nav-item[data-tab="${AdminState.activeTabId}"]`);
    const curGroup = curItem ? curItem.closest('.nav-accordion-group') : null;
    const curAllowed = curGroup && perms[curGroup.getAttribute('data-nav-group')] === true;
    const targetTab = curAllowed ? AdminState.activeTabId : (firstPermittedTab || 'tab-pos-retail');

    setTimeout(() => this.activateTab(targetTab), 0);
  },

  bindCoreEvents: function() {
    const loginForm = document.getElementById('login-form');
    if (loginForm) {
      loginForm.addEventListener('submit', e => {
        e.preventDefault();
        this.executeLogin();
      });
    }

    const btnCancel2fa = document.getElementById('btn-cancel-2fa');
    if (btnCancel2fa) {
      btnCancel2fa.addEventListener('click', () => this.cancelLine2faFlow());
    }

    document.querySelectorAll('.nav-accordion-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const group = btn.closest('.nav-accordion-group');
        if (!group) return;
        const isOpen = group.classList.toggle('open');
        btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      });
    });

    document.querySelectorAll('.nav-item[data-tab]').forEach(item => {
      item.addEventListener('click', () => {
        const tabId = item.getAttribute('data-tab');
        if (tabId) this.activateTab(tabId);
      });
    });

    const rescanBtn = document.getElementById('btn-rescan-drive');
    if (rescanBtn) {
      rescanBtn.addEventListener('click', () => this.triggerBackgroundRawFolderScan(true));
    }

    const reloadBtn = document.getElementById('btn-reload');
    if (reloadBtn) reloadBtn.addEventListener('click', () => this.loadDashboard());

    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) logoutBtn.addEventListener('click', () => this.lockAndLogout());
  },

  getSessionToken: function() {
    return sessionStorage.getItem('MEYA_SESSION_TOKEN') || '';
  },

  initAuth: async function() {
    if (this.getSessionToken()) {
      const restored = await this.tryRestoreSession();
      if (restored) return;
    }

    const descEl = document.getElementById('login-policy-desc');
    try {
      const res = await fetch(CONFIG.GAS_API_URL + '?action=getAuthPolicy');
      const json = await res.json();
      if (json.status === 'success' && json.policy) {
        AdminState.authPolicy = json.policy;
        if (descEl) {
          descEl.textContent = json.policy.requireLine2fa
            ? '雙重安全驗證模式：輸入密碼後需以官方 LINE 掃碼確認身分'
            : '雙層分權安全模式（支援超級管理員與一般人員密碼・關閉分頁即登出）';
        }
      }
    } catch (_) {
      if (descEl) descEl.textContent = '無法連線至驗證伺服器，請確認網路與 GAS 部署設定';
    }

    const tokenInput = document.getElementById('login-token-input');
    if (tokenInput) tokenInput.focus();
  },

  tryRestoreSession: async function() {
    const descEl = document.getElementById('login-policy-desc');
    if (descEl) descEl.textContent = '⏳ 偵測到有效工作階段，正在恢復後台...';

    try {
      const data = await this.apiPost('getAdminDashboard');
      if (data.status === 'success') {
        this.unlockAdminUI(data);
        return true;
      }
    } catch (_) {}
    sessionStorage.removeItem('MEYA_SESSION_TOKEN');
    return false;
  },

  executeLogin: async function() {
    const errBox = document.getElementById('login-error-msg');
    const btn = document.getElementById('btn-login-submit');
    const inputEl = document.getElementById('login-token-input');
    const adminToken = inputEl ? inputEl.value.trim() : '';

    if (!adminToken) {
      if (errBox) { errBox.textContent = '請輸入登入密碼'; errBox.style.display = 'block'; }
      return;
    }

    if (errBox) errBox.style.display = 'none';
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 驗證並同步後台資料中...'; }

    try {
      const res = await fetch(CONFIG.GAS_API_URL, {
        method: 'POST',
        body: JSON.stringify({
          action: 'adminLogin',
          adminToken: adminToken,
          includeDashboard: true
        })
      });
      const loginJson = await res.json();
      if (loginJson.status !== 'success') {
        throw new Error(loginJson.message || '驗證失敗');
      }

      // 若未來後端開啟 REQUIRE_LINE_2FA，自動切入 LINE 掃碼二次驗證步驟
      if (loginJson.data && loginJson.data.requireLine2fa === true && loginJson.data.challengeId) {
        this.enterLine2faStep(loginJson.data);
        return;
      }

      sessionStorage.setItem('MEYA_SESSION_TOKEN', loginJson.data.sessionToken);

      if (loginJson.dashboard && loginJson.dashboard.status === 'success') {
        this.unlockAdminUI(loginJson.dashboard);
      } else {
        const dashData = await this.apiPost('getAdminDashboard');
        if (dashData.status !== 'success') throw new Error(dashData.message || '讀取後台資料失敗');
        this.unlockAdminUI(dashData);
      }
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message.replace(/^Unauthorized:\s*/, '');
        errBox.style.display = 'block';
      }
      if (inputEl) inputEl.select();
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '🔒 登入管理專區'; }
    }
  },

  // ================= LINE LIFF 掃碼二次驗證（待機插槽，開啟 REQUIRE_LINE_2FA 即啟動） =================

  enterLine2faStep: function(chalData) {
    this._stop2faPolling();
    this._activeChallengeId = String(chalData.challengeId || '');

    const formEl = document.getElementById('login-form');
    const panelEl = document.getElementById('login-2fa-panel');
    const qrBox = document.getElementById('login-2fa-qr-box');
    const statusEl = document.getElementById('login-2fa-status');
    if (formEl) formEl.style.display = 'none';
    if (panelEl) panelEl.style.display = 'block';

    const staffLiffId = String(chalData.staffLiffId || (AdminState.authPolicy && AdminState.authPolicy.staffLiffId) || '').trim();
    const baseDir = window.location.origin + window.location.pathname.replace(/[^/]*$/, '');
    const authUrl = staffLiffId
      ? `https://liff.line.me/${encodeURIComponent(staffLiffId)}?challenge=${encodeURIComponent(this._activeChallengeId)}`
      : `${baseDir}liff-staff-auth.html?challenge=${encodeURIComponent(this._activeChallengeId)}`;

    if (qrBox) {
      qrBox.textContent = '';
      if (typeof window.qrcode === 'function') {
        const qr = window.qrcode(0, 'M');
        qr.addData(authUrl);
        qr.make();
        const img = document.createElement('img');
        img.src = qr.createDataURL(5, 8);
        img.alt = 'LINE 人員二次驗證 QR Code';
        img.style.cssText = 'width:190px; height:190px; display:block; margin:0 auto; border:1px solid #e2e8f0; border-radius:8px;';
        qrBox.appendChild(img);
      } else {
        const fallback = document.createElement('div');
        fallback.textContent = '請使用 LINE 開啟人員驗證頁完成登入';
        qrBox.appendChild(fallback);
      }
    }

    if (statusEl) {
      const roleHint = chalData.passwordTier === 'SUPER_ADMIN' ? '超級管理員' : '一般人員';
      statusEl.textContent = `密碼已驗證（${roleHint}），請於 3 分鐘內以手機 LINE 掃碼確認身分...`;
    }

    this._twoFaPollTimer = setInterval(() => this._pollLine2faOnce(), 2500);
  },

  _pollLine2faOnce: async function() {
    if (!this._activeChallengeId) return;
    try {
      const res = await fetch(CONFIG.GAS_API_URL, {
        method: 'POST',
        body: JSON.stringify({
          action: 'pollLine2fa',
          challengeId: this._activeChallengeId,
          includeDashboard: true
        })
      });
      const json = await res.json();
      if (json.status !== 'success' || !json.data) return;

      if (json.data.state === 'APPROVED' && json.data.sessionToken) {
        this._stop2faPolling();
        sessionStorage.setItem('MEYA_SESSION_TOKEN', json.data.sessionToken);
        this.cancelLine2faFlow(true);
        if (json.dashboard && json.dashboard.status === 'success') {
          this.unlockAdminUI(json.dashboard);
        } else {
          const dash = await this.apiPost('getAdminDashboard');
          if (dash.status === 'success') this.unlockAdminUI(dash);
        }
      } else if (json.data.state === 'EXPIRED') {
        this._stop2faPolling();
        const statusEl = document.getElementById('login-2fa-status');
        if (statusEl) statusEl.textContent = '⚠️ 掃碼驗證已逾時，請返回重新輸入密碼產生新 QR Code。';
      }
    } catch (_) {}
  },

  _stop2faPolling: function() {
    if (this._twoFaPollTimer) {
      clearInterval(this._twoFaPollTimer);
      this._twoFaPollTimer = null;
    }
    this._activeChallengeId = '';
  },

  cancelLine2faFlow: function(silent) {
    this._stop2faPolling();
    const formEl = document.getElementById('login-form');
    const panelEl = document.getElementById('login-2fa-panel');
    if (panelEl) panelEl.style.display = 'none';
    if (formEl) formEl.style.display = 'block';
    if (!silent) {
      const inp = document.getElementById('login-token-input');
      if (inp) { inp.value = ''; inp.focus(); }
    }
  },

  // ================= 解鎖、登出與 API 通訊 =================

  unlockAdminUI: function(dashData) {
    document.getElementById('login-screen').classList.add('hidden');
    document.getElementById('admin-app').classList.add('unlocked');

    const adminInfo = dashData.admin || { name: '系統管理員', roleGroup: '超級管理員' };
    const perms = adminInfo.permissions || { website: true, pos: true, crm: true, inventory: true, reports: true };
    AdminState.admin = adminInfo;
    AdminState.permissions = perms;

    const idBadge = document.getElementById('admin-identity-badge');
    if (idBadge) {
      const groupText = adminInfo.roleGroup ? ' [' + adminInfo.roleGroup + ']' : '';
      idBadge.textContent = '👤 ' + (adminInfo.name || '人員') + groupText;
      idBadge.style.display = 'inline-block';
    }

    this.applyRoleVisibility(perms);
    this.applyDashboardData(dashData);
  },

  lockAndLogout: async function() {
    this._stop2faPolling();
    const token = this.getSessionToken();
    if (token && typeof CONFIG !== 'undefined' && CONFIG.GAS_API_URL) {
      try {
        await fetch(CONFIG.GAS_API_URL, {
          method: 'POST',
          body: JSON.stringify({ action: 'adminLogout', token: token })
        });
      } catch (_) {}
    }

    sessionStorage.removeItem('MEYA_SESSION_TOKEN');
    AdminState.admin = null;
    AdminState.permissions = { website: false, pos: false, crm: false, inventory: false, reports: false };
    AdminState.categories = [];
    AdminState.categoryRules = [];
    AdminState.seoTags = [];
    AdminState.products = [];
    AdminState.rawFolderNames = [];
    AdminState.rawFoldersNeedSync = false;
    AdminState.rawFoldersScanning = false;
    AdminState.announcements = [];
    AdminState.articles = [];
    AdminState.faqs = [];
    AdminState.errors = [];

    this.cancelLine2faFlow(true);
    document.getElementById('admin-app').classList.remove('unlocked');
    document.getElementById('login-screen').classList.remove('hidden');
    const inp = document.getElementById('login-token-input');
    if (inp) { inp.value = ''; inp.focus(); }
    const errBox = document.getElementById('login-error-msg');
    if (errBox) errBox.style.display = 'none';
  },

  apiGet: async function(action, extraParams = {}) {
    return this.apiPost(action, extraParams);
  },

  apiPost: async function(action, payload = {}) {
    if (typeof CONFIG === 'undefined' || !CONFIG.GAS_API_URL) {
      throw new Error('找不到 js/config.js 或 GAS_API_URL 尚未設定');
    }
    const res = await fetch(CONFIG.GAS_API_URL, {
      method: 'POST',
      body: JSON.stringify({
        action: action,
        token: this.getSessionToken(),
        ...payload
      })
    });
    if (!res.ok) throw new Error('HTTP 狀態異常：' + res.status);
    return res.json();
  },

  handleAuthFailure: function(message) {
    const msg = String(message || '');
    if (msg.includes('Unauthorized')) {
      alert('登入憑證無效或已逾時，請重新登入。');
      this.lockAndLogout();
      return true;
    }
    if (msg.includes('Forbidden')) {
      alert('權限不足：您目前的登入身份無權限執行此操作。');
      return true;
    }
    return false;
  },

  loadDashboard: async function() {
    const tbody = document.getElementById('product-tbody');
    if (tbody) {
      tbody.textContent = '';
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.className = 'empty-cell';
      td.textContent = '同步資料中...';
      tr.appendChild(td);
      tbody.appendChild(tr);
    }

    try {
      const data = await this.apiPost('getAdminDashboard');
      if (data.status !== 'success') {
        if (this.handleAuthFailure(data.message)) return;
        throw new Error(data.message);
      }
      this.applyDashboardData(data);
    } catch (err) {
      this.renderProductTableError('載入失敗：' + err.message);
    }
  },

  renderProductTableError: function(message) {
    const tbody = document.getElementById('product-tbody');
    if (!tbody) return;
    tbody.textContent = '';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 7;
    td.className = 'empty-cell';
    td.style.color = '#e74c3c';
    td.style.fontWeight = '500';
    td.textContent = message;
    tr.appendChild(td);
    tbody.appendChild(tr);
  },

  _normalizeMatchKey: function(str) {
    let s = String(str === null || str === undefined ? '' : str);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    return s.trim().toLowerCase();
  },

  _compactMatchKey: function(str) {
    return this._normalizeMatchKey(str).replace(/[\s_\-／/]+/g, '');
  },

  recomputeProductFolderMatches: function() {
    const folderPairs = (AdminState.rawFolderNames || []).map(name => ({
      raw: String(name || '').trim(),
      norm: this._normalizeMatchKey(name),
      compact: this._compactMatchKey(name)
    })).filter(f => f.norm);

    const exactMap = new Map();
    const compactMap = new Map();
    folderPairs.forEach(f => {
      if (!exactMap.has(f.norm)) exactMap.set(f.norm, f.raw);
      if (f.compact && !compactMap.has(f.compact)) compactMap.set(f.compact, f.raw);
    });

    AdminState.products = (AdminState.products || []).map(p => {
      const prodNorm = this._normalizeMatchKey(p.id);
      const prodCompact = this._compactMatchKey(p.id);
      const isPublishedOnWeb = p['狀態'] === '上架';
      let matchedFolder = '';

      if (prodNorm && folderPairs.length > 0) {
        if (exactMap.has(prodNorm)) matchedFolder = exactMap.get(prodNorm);
        else if (prodCompact && compactMap.has(prodCompact)) matchedFolder = compactMap.get(prodCompact);
        else {
          let bestRaw = '';
          let bestScore = Infinity;
          for (let i = 0; i < folderPairs.length; i++) {
            const f = folderPairs[i];
            let score = Infinity;
            const idx = f.norm.indexOf(prodNorm);
            if (idx !== -1) {
              const before = idx > 0 ? f.norm.charAt(idx - 1) : '';
              const after = (idx + prodNorm.length < f.norm.length) ? f.norm.charAt(idx + prodNorm.length) : '';
              const isBoundary = (!before || !/[a-z0-9]/.test(before)) && (!after || !/[a-z0-9\-]/.test(after));
              score = (isBoundary ? 100 : 500) + f.norm.length;
            } else if (prodCompact.length >= 4 && f.compact.indexOf(prodCompact) !== -1) {
              score = 800 + f.compact.length;
            }
            if (score < bestScore) { bestScore = score; bestRaw = f.raw; }
          }
          matchedFolder = bestRaw;
        }
      }

      return {
        ...p,
        image: this.sanitizeImageUrl(p.image),
        _matchedFolder: matchedFolder,
        _readyToMatch: !isPublishedOnWeb && Boolean(matchedFolder)
      };
    });
  },

  _applySidebarBadges: function(badges) {
    if (!badges) return;
    const crmBadge = document.getElementById('nav-crm-app-badge');
    const posBadge = document.getElementById('nav-pos-alert-badge');
    const crmCnt = Number(badges.pendingCrmApps || 0);
    const posCnt = Number(badges.posAlertOrders || 0);
    if (crmBadge) {
      crmBadge.textContent = String(crmCnt);
      crmBadge.style.display = crmCnt > 0 ? 'inline-block' : 'none';
    }
    if (posBadge) {
      posBadge.textContent = String(posCnt);
      posBadge.style.display = posCnt > 0 ? 'inline-block' : 'none';
    }
  },

  applyDashboardData: function(data) {
    AdminState.categories = Array.isArray(data.categories) ? data.categories : [];
    AdminState.categoryRules = Array.isArray(data.categoryRules) ? data.categoryRules : [];
    AdminState.seoTags = Array.isArray(data.seoTags) ? data.seoTags : [];
    AdminState.rawFolderNames = Array.isArray(data.rawFolderNames) ? data.rawFolderNames : [];
    AdminState.rawFoldersNeedSync = data.rawFoldersNeedSync === true;
    AdminState.productHeaders = data.productHeaders || [...window.CORE_PRODUCT_KEYS];
    AdminState.announcements = data.announcements || [];
    AdminState.articles = data.articles || [];
    AdminState.faqs = data.faqs || [];
    AdminState.errors = data.errors || [];
    AdminState.products = Array.isArray(data.products) ? data.products : [];

    this._applySidebarBadges(data.sidebarBadges);
    this.recomputeProductFolderMatches();
    this.updateKpis();

    if (this.hasPermission('website')) {
      if (window.AdminProducts && typeof window.AdminProducts.renderTable === 'function') {
        window.AdminProducts.renderTable(true);
      }
      if (window.AdminContent) window.AdminContent.renderAll();
      if (window.AdminSite) window.AdminSite.renderAll(data.config || {});
      if (AdminState.rawFoldersNeedSync && !AdminState.rawFoldersScanning) {
        this.triggerBackgroundRawFolderScan(false);
      }
    }

    if (this.hasPermission('inventory')) {
      if (window.AdminExcel) window.AdminExcel.renderExportOptions(data.exportSheets || []);
      if (window.AdminLabels) window.AdminLabels.syncData(data.config || {}, data.labelQueue || [], data.labelDbSource || '');
    }
  },

  triggerBackgroundRawFolderScan: async function(forceRefresh) {
    if (!this.hasPermission('website') || AdminState.rawFoldersScanning || !this.getSessionToken()) return;

    AdminState.rawFoldersScanning = true;
    const rescanBtn = document.getElementById('btn-rescan-drive');
    if (rescanBtn) {
      rescanBtn.disabled = true;
      rescanBtn.textContent = '⏳ 掃描雲端原圖中...';
    }
    this.updateKpis();

    try {
      const json = await this.apiPost('scanRawFolders', { force: forceRefresh === true });
      if (json.status !== 'success') {
        if (this.handleAuthFailure(json.message)) return;
        throw new Error(json.message || '雲端資料夾掃描失敗');
      }

      AdminState.rawFolderNames = Array.isArray(json.rawFolderNames) ? json.rawFolderNames : [];
      AdminState.rawFoldersNeedSync = false;
      AdminState.rawFoldersScanning = false;

      this.recomputeProductFolderMatches();
      this.updateKpis();
      if (window.AdminProducts && typeof window.AdminProducts.renderTable === 'function') {
        window.AdminProducts.renderTable(false);
      }
      if (forceRefresh === true) {
        const readyCnt = AdminState.products.filter(p => p._readyToMatch).length;
        alert(`✅ 雲端原檔掃描完成！共索引 ${AdminState.rawFolderNames.length} 個資料夾，偵測到 ${readyCnt} 件有原圖待上架商品。`);
      }
    } catch (err) {
      AdminState.rawFoldersScanning = false;
      this.updateKpis();
      if (forceRefresh === true) alert('❌ 重掃雲端原圖失敗：' + err.message);
    } finally {
      AdminState.rawFoldersScanning = false;
      if (rescanBtn) {
        rescanBtn.disabled = false;
        rescanBtn.textContent = '🔄 重掃雲端原圖';
      }
    }
  },

  updateKpis: function() {
    const total = AdminState.products.length;
    const active = AdminState.products.filter(p => p['狀態'] === '上架').length;
    const readyList = AdminState.products.filter(p => p._readyToMatch);
    const isColdScanning = AdminState.rawFoldersScanning && AdminState.rawFolderNames.length === 0;

    const setText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = String(val); };
    setText('kpi-ready', isColdScanning ? '掃描中...' : readyList.length);
    setText('kpi-total', total);
    setText('kpi-active', active);
    setText('kpi-pending', total - active);

    const readyBadge = document.getElementById('nav-ready-badge');
    if (readyBadge) {
      readyBadge.textContent = String(readyList.length);
      readyBadge.style.display = readyList.length > 0 ? 'inline-block' : 'none';
    }

    const priorityBar = document.getElementById('ready-priority-bar');
    const textEl = document.getElementById('ready-priority-text');
    const btnFilterReady = document.getElementById('btn-filter-ready');
    if (priorityBar && textEl) {
      if (isColdScanning) {
        textEl.textContent = '';
        const strong = document.createElement('strong');
        strong.textContent = '⏳ 正在背景掃描雲端原檔資料夾...';
        textEl.appendChild(strong);
        if (btnFilterReady) btnFilterReady.style.display = 'none';
        priorityBar.style.display = 'flex';
      } else if (readyList.length > 0) {
        const previewIds = readyList.slice(0, 6).map(x => x.id).join('、');
        textEl.textContent = '';
        const strong = document.createElement('strong');
        strong.textContent = `⚡ 系統自動偵測到 ${readyList.length} 筆商品已有原圖資料夾待上架官網`;
        textEl.appendChild(strong);
        textEl.appendChild(document.createTextNode(`（已自動置頂排序）：${previewIds}${readyList.length > 6 ? ' 等...' : ''}`));
        if (btnFilterReady) btnFilterReady.style.display = 'inline-flex';
        priorityBar.style.display = 'flex';
      } else {
        priorityBar.style.display = 'none';
      }
    }

    const openErrors = AdminState.errors.filter(e => e['狀態'] === '未處理').length;
    const errBadge = document.getElementById('nav-error-badge');
    if (errBadge) {
      errBadge.textContent = String(openErrors);
      errBadge.style.display = openErrors > 0 ? 'inline-block' : 'none';
    }
  },

  escapeHtml: function(str) {
    return String(str === null || str === undefined ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  sanitizeImageUrl: function(url) {
    const clean = String(url || '').trim();
    if (/^https:\/\//i.test(clean) || /^data:image\/(jpeg|png|webp|gif);base64,/i.test(clean)) {
      return clean;
    }
    return '';
  }
};

document.addEventListener('DOMContentLoaded', () => window.AdminCore.init());
