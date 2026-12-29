// 檔案路徑：GitHub / js/admin/admin-core.js
/**
 * 檔案路徑：GitHub / js/admin/admin-core.js
 * 模組 1A：管理員專區核心中樞（全域狀態、系統折疊選單路由、API 通訊、1 小時閒置自動登出、全域操作軌跡雙檢核與資料同步）
 * 搭配子模組：GitHub / js/admin/admin-auth.js（雙層密碼登入、LINE 2FA 輪詢與登出清場）
 *
 * 內建第一階段基礎資安防護：
 * 1. 所有受保護 API 全面走 POST JSON Body，杜絕 Session Token 暴露於 URL Query String
 * 2. 依後端回傳之 permissions 動態隱藏未授權模組並攔截 activateTab，同時後端同步強制驗權
 * 3. 全檔零未消毒 innerHTML，所有提示橫幅與表格皆採純 DOM（createElement + textContent），強化 escapeHtml 與圖片 https:// 協定白名單
 * 4. 全域操作軌跡紀錄（logSystemActivity）僅於登入後針對核心異動作業背景節流回報，不夾帶敏感欄位亦不阻斷主流程
 */
window.CORE_PRODUCT_KEYS = ['id', 'name', 'price', '條碼', '庫存數量', '商品狀態', '更新時間'];

window.AdminState = {
  authPolicy: { mode: 'STRICT_SESSION', requirePin: true, requireLine2fa: false, staffLiffId: '', idleTimeoutSec: 3600 },
  admin: null,
  permissions: { website: false, pos: false, crm: false, inventory: false, attendance: false, attendanceAdmin: false, reports: false },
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

window.AdminCore = Object.assign(window.AdminCore || {}, {
  _tabListeners: {},
  _twoFaPollTimer: null,
  _activeChallengeId: '',
  _idleCheckInterval: null,
  _idleEventsBound: false,
  _lastActivityAt: Date.now(),
  _idleLogoutTriggered: false,
  _lastActivityLogAt: 0,
  _lastMissedAlertShownAt: 0,

  // 核心異動作業白名單：觸發成功後自動背景寫入出缺勤「系統操作軌跡」供雙檢核比對
  _TRACKED_ACTIVITY_ACTIONS: {
    createDirectSale: { moduleName: 'POS結帳', actionDesc: '建立門市直售結帳單' },
    createWarehouseOrder: { moduleName: 'POS訂單', actionDesc: '建立倉庫預扣訂單' },
    adjustWarehouseOrder: { moduleName: 'POS訂單', actionDesc: '調整倉庫訂單內容' },
    convertOrderToSale: { moduleName: 'POS結帳', actionDesc: '訂單轉正式銷售結帳' },
    cancelWarehouseOrder: { moduleName: 'POS訂單', actionDesc: '取消倉庫訂單' },
    voidSaleRecord: { moduleName: 'POS結帳', actionDesc: '作廢銷售單並回補庫存' },
    markOrderReadyForStorePickup: { moduleName: 'POS交接', actionDesc: '訂單移交門市自取' },
    completeStorePickupOrder: { moduleName: 'POS交接', actionDesc: '完成門市自取結案' },
    processReturnOrExchange: { moduleName: 'POS退換貨', actionDesc: '辦理退換貨作業' },
    updateReturnInvoiceAllowance: { moduleName: 'POS退換貨', actionDesc: '登錄退貨折讓單號' },
    openCashDrawer: { moduleName: '零用金', actionDesc: '開店期初現金盤點' },
    closeCashDrawer: { moduleName: '零用金', actionDesc: '關店現金實盤核對' },
    recordAtmDeposit: { moduleName: '零用金', actionDesc: '登錄 ATM 存入公司帳戶' },
    issueEInvoice: { moduleName: '電子發票', actionDesc: '開立電子發票' },
    voidEInvoice: { moduleName: '電子發票', actionDesc: '作廢電子發票' },
    saveMemberRecord: { moduleName: '會員CRM', actionDesc: '新增或更新經銷會員資料' },
    approveMemberApplication: { moduleName: '會員CRM', actionDesc: '核准經銷會員申請' },
    rejectMemberApplication: { moduleName: '會員CRM', actionDesc: '婉拒經銷會員申請' },
    checkoutMemberCart: { moduleName: '會員CRM', actionDesc: '代客結帳會員購物車' },
    recordPurchaseInbound: { moduleName: '進銷存', actionDesc: '登錄單筆進貨入庫' },
    batchImportInboundExcel: { moduleName: '進銷存', actionDesc: '批次匯入進貨 Excel' },
    updateInboundDetail: { moduleName: '進銷存', actionDesc: '修改進貨明細' },
    voidInboundDetail: { moduleName: '進銷存', actionDesc: '作廢進貨明細' },
    submitStocktake: { moduleName: '盤點校準', actionDesc: '送出單次快速盤點' },
    createStocktakeSession: { moduleName: '盤點校準', actionDesc: '建立跨日分區盤點批次' },
    saveStocktakeZoneScans: { moduleName: '盤點校準', actionDesc: '儲存分區盤點掃碼' },
    finalizeStocktakeSession: { moduleName: '盤點校準', actionDesc: '結算跨日盤點與幽靈庫存' },
    resolveStockAnomaly: { moduleName: '庫存異常', actionDesc: '完成庫存異常核對調整' },
    updateStockSettings: { moduleName: '進銷存', actionDesc: '更新安全庫存與批價參數' },
    createTransferRequest: { moduleName: '跨倉調撥', actionDesc: '建立跨據點調撥單' },
    confirmTransferReceipt: { moduleName: '跨倉調撥', actionDesc: '確認調撥收貨入庫' },
    cancelTransferRequest: { moduleName: '跨倉調撥', actionDesc: '取消調撥單' },
    updateProductLocations: { moduleName: '儲位管理', actionDesc: '更新商品四層儲位' },
    batchUpdateLocations: { moduleName: '儲位管理', actionDesc: '批量更新商品儲位' },
    updateProductRecord: { moduleName: '商品主檔', actionDesc: '更新商品主檔資料' },
    createProductRecord: { moduleName: '商品主檔', actionDesc: '建立新商品主檔' },
    addLabelQueueItems: { moduleName: '條碼標籤', actionDesc: '加入待印條碼佇列' },
    saveArticle: { moduleName: '形象網站', actionDesc: '儲存品牌文章' },
    saveFaq: { moduleName: '形象網站', actionDesc: '儲存常見 Q&A' },
    bindWebsiteShowcase: { moduleName: '形象網站', actionDesc: '綁定官網展示商品' },
    archiveReportToDrive: { moduleName: '報表中心', actionDesc: '一鍵歸檔報表至雲端硬碟' }
  },

  init: async function() {
    if (window.__meyaAdminCoreInit) return;
    window.__meyaAdminCoreInit = true;

    this.bindCoreEvents();
    this._bindIdleActivityListeners();

    if (window.AdminProducts) window.AdminProducts.init();
    if (window.AdminMediaUpload) window.AdminMediaUpload.init();
    if (window.AdminExcel) window.AdminExcel.init();
    if (window.AdminContent) window.AdminContent.init();
    if (window.AdminLabels) window.AdminLabels.init();
    if (window.AdminSite) window.AdminSite.init();
    if (window.AdminStaffAuth) window.AdminStaffAuth.init();
    if (window.AdminAttendance) window.AdminAttendance.init();

    if (typeof this.initAuth === 'function') {
      await this.initAuth();
    }
  },

  hasPermission: function(moduleKey) {
    if (!moduleKey) return true;
    return Boolean(AdminState.permissions && AdminState.permissions[moduleKey] === true);
  },

  // ================= 1 小時無操作自動登出資安監控 =================

  _getIdleTimeoutMs: function() {
    const sec = Number((AdminState.authPolicy && AdminState.authPolicy.idleTimeoutSec) || 3600);
    return Math.max(300, isFinite(sec) ? sec : 3600) * 1000;
  },

  _bindIdleActivityListeners: function() {
    if (this._idleEventsBound) return;
    this._idleEventsBound = true;

    let lastMoveMark = 0;
    const touchActivity = () => {
      if (!this.getSessionToken || !this.getSessionToken()) return;
      this._lastActivityAt = Date.now();
    };

    ['pointerdown', 'keydown', 'touchstart', 'click', 'scroll'].forEach(evt => {
      window.addEventListener(evt, touchActivity, { passive: true });
    });

    window.addEventListener('mousemove', () => {
      const now = Date.now();
      if (now - lastMoveMark >= 15000) {
        lastMoveMark = now;
        touchActivity();
      }
    }, { passive: true });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this._checkIdleExpiration();
      }
    });
  },

  startIdleLogoutWatcher: function() {
    this._lastActivityAt = Date.now();
    this._idleLogoutTriggered = false;
    if (this._idleCheckInterval) clearInterval(this._idleCheckInterval);
    this._idleCheckInterval = setInterval(() => this._checkIdleExpiration(), 15000);
  },

  stopIdleLogoutWatcher: function() {
    if (this._idleCheckInterval) {
      clearInterval(this._idleCheckInterval);
      this._idleCheckInterval = null;
    }
    this._idleLogoutTriggered = false;
  },

  _checkIdleExpiration: function() {
    if (this._idleLogoutTriggered) return;
    if (!this.getSessionToken || !this.getSessionToken()) {
      this.stopIdleLogoutWatcher();
      return;
    }
    const elapsed = Date.now() - this._lastActivityAt;
    if (elapsed >= this._getIdleTimeoutMs()) {
      this._idleLogoutTriggered = true;
      this.stopIdleLogoutWatcher();
      alert('🔒 資安防護提醒：您已超過 1 小時無操作，系統已自動安全登出，請重新登入。');
      if (typeof this.lockAndLogout === 'function') {
        this.lockAndLogout();
      }
    }
  },

  // ================= 全域輕量操作軌跡與忘記上班打卡提醒 =================

  _dispatchSystemActivityLog: function(action) {
    const meta = this._TRACKED_ACTIVITY_ACTIONS[action];
    if (!meta) return;
    const token = this.getSessionToken ? this.getSessionToken() : '';
    if (!token || typeof CONFIG === 'undefined' || !CONFIG.GAS_API_URL) return;

    const now = Date.now();
    if (now - this._lastActivityLogAt < 15000) return;
    this._lastActivityLogAt = now;

    fetch(CONFIG.GAS_API_URL, {
      method: 'POST',
      body: JSON.stringify({
        action: 'logSystemActivity',
        token: token,
        moduleName: meta.moduleName,
        actionDesc: meta.actionDesc
      })
    })
      .then(res => (res && res.ok ? res.json() : null))
      .then(json => {
        if (json && json.status === 'success' && json.data && json.data.missedClockInAlert === true) {
          this.showMissedClockInToast(json.data.serverTime || '');
        }
      })
      .catch(() => {});
  },

  showMissedClockInToast: function(serverTimeStr) {
    const now = Date.now();
    if (now - this._lastMissedAlertShownAt < 900000 && document.getElementById('meya-missed-clockin-toast')) {
      return;
    }
    this._lastMissedAlertShownAt = now;

    this.dismissMissedClockInToast();

    const box = document.createElement('div');
    box.id = 'meya-missed-clockin-toast';
    box.setAttribute('role', 'alert');
    box.style.position = 'fixed';
    box.style.right = '18px';
    box.style.bottom = '18px';
    box.style.zIndex = '9999';
    box.style.maxWidth = '360px';
    box.style.background = '#fffbeb';
    box.style.border = '2px solid #f59e0b';
    box.style.borderRadius = '12px';
    box.style.boxShadow = '0 10px 25px rgba(15, 23, 42, 0.18)';
    box.style.padding = '14px 16px';
    box.style.color = '#78350f';
    box.style.fontFamily = 'inherit';

    const title = document.createElement('div');
    title.style.fontWeight = '700';
    title.style.fontSize = '15px';
    title.style.marginBottom = '6px';
    title.textContent = '⚠️ 偵測到您今日尚未打「上班卡」';
    box.appendChild(title);

    const desc = document.createElement('div');
    desc.style.fontSize = '13px';
    desc.style.lineHeight = '1.5';
    desc.style.marginBottom = '10px';
    desc.textContent = serverTimeStr
      ? `系統已於 ${serverTimeStr} 自動記錄您的操作軌跡，建議立即前往出缺勤系統補打上班卡。`
      : '系統已自動記錄您的操作軌跡，建議立即前往出缺勤系統補打上班卡。';
    box.appendChild(desc);

    const actions = document.createElement('div');
    actions.style.display = 'flex';
    actions.style.gap = '8px';
    actions.style.justifyContent = 'flex-end';

    const btnLater = document.createElement('button');
    btnLater.type = 'button';
    btnLater.textContent = '稍後提醒';
    btnLater.style.padding = '6px 12px';
    btnLater.style.borderRadius = '8px';
    btnLater.style.border = '1px solid #d97706';
    btnLater.style.background = '#ffffff';
    btnLater.style.color = '#92400e';
    btnLater.style.cursor = 'pointer';
    btnLater.style.fontSize = '13px';
    btnLater.addEventListener('click', () => this.dismissMissedClockInToast());

    const btnGo = document.createElement('button');
    btnGo.type = 'button';
    btnGo.textContent = '⏱️ 前往出缺勤打卡';
    btnGo.style.padding = '6px 14px';
    btnGo.style.borderRadius = '8px';
    btnGo.style.border = 'none';
    btnGo.style.background = '#d97706';
    btnGo.style.color = '#ffffff';
    btnGo.style.fontWeight = '700';
    btnGo.style.cursor = 'pointer';
    btnGo.style.fontSize = '13px';
    btnGo.addEventListener('click', () => {
      this.dismissMissedClockInToast();
      this.activateTab('tab-attendance');
    });

    actions.appendChild(btnLater);
    actions.appendChild(btnGo);
    box.appendChild(actions);
    document.body.appendChild(box);
  },

  dismissMissedClockInToast: function() {
    const existing = document.getElementById('meya-missed-clockin-toast');
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
  },

  // ================= 分頁與權限路由 =================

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
    const perms = Object.assign(
      { website: false, pos: false, crm: false, inventory: false, attendance: true, attendanceAdmin: false, reports: false },
      permissions || {}
    );
    if (AdminState.admin && AdminState.admin.attendanceAdmin === true) {
      perms.attendanceAdmin = true;
    }
    AdminState.permissions = perms;

    if (this.getSessionToken && this.getSessionToken()) {
      this.startIdleLogoutWatcher();
    }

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

    // 報表專區中「出缺勤打卡報表」區塊嚴格依隱藏權限 attendanceAdmin 控制顯示
    document.querySelectorAll('[data-require-perm="attendanceAdmin"]').forEach(el => {
      el.style.display = perms.attendanceAdmin === true ? '' : 'none';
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
    if (logoutBtn) {
      logoutBtn.addEventListener('click', () => {
        this.dismissMissedClockInToast();
        this.stopIdleLogoutWatcher();
        this.lockAndLogout();
      });
    }
  },

  apiGet: async function(action, extraParams = {}) {
    return this.apiPost(action, extraParams);
  },

  apiPost: async function(action, payload = {}) {
    if (typeof CONFIG === 'undefined' || !CONFIG.GAS_API_URL) {
      throw new Error('找不到 js/config.js 或 GAS_API_URL 尚未設定');
    }
    if (this.getSessionToken && this.getSessionToken()) {
      this._lastActivityAt = Date.now();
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
    const json = await res.json();

    if (json && json.status === 'success' && this._TRACKED_ACTIVITY_ACTIONS[action]) {
      this._dispatchSystemActivityLog(action);
    }

    return json;
  },

  handleAuthFailure: function(message) {
    const msg = String(message || '');
    if (msg.includes('Unauthorized')) {
      this.dismissMissedClockInToast();
      this.stopIdleLogoutWatcher();
      alert('登入憑證無效或閒置超過 1 小時已逾時，請重新登入。');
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
    const staffBadge = document.getElementById('nav-staff-app-badge');
    const crmCnt = Number(badges.pendingCrmApps || 0);
    const posCnt = Number(badges.posAlertOrders || 0);
    const staffCnt = Number(badges.pendingStaffApps || 0);

    if (crmBadge) {
      crmBadge.textContent = String(crmCnt);
      crmBadge.style.display = crmCnt > 0 ? 'inline-block' : 'none';
    }
    if (posBadge) {
      posBadge.textContent = String(posCnt);
      posBadge.style.display = posCnt > 0 ? 'inline-block' : 'none';
    }
    if (staffBadge) {
      staffBadge.textContent = String(staffCnt);
      staffBadge.style.display = staffCnt > 0 ? 'inline-block' : 'none';
    }
  },

  applyDashboardData: function(data) {
    if (data && data.admin) {
      AdminState.admin = Object.assign({}, AdminState.admin || {}, data.admin);
      if (data.admin.permissions) {
        const mergedPerms = Object.assign({}, AdminState.permissions || {}, data.admin.permissions);
        mergedPerms.attendanceAdmin = Boolean(data.admin.attendanceAdmin === true || mergedPerms.attendanceAdmin === true);
        if (mergedPerms.attendance === undefined) mergedPerms.attendance = true;
        AdminState.permissions = mergedPerms;
        document.querySelectorAll('[data-require-perm="attendanceAdmin"]').forEach(el => {
          el.style.display = mergedPerms.attendanceAdmin === true ? '' : 'none';
        });
      }
    }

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

    // 商品主檔已移入進銷存系統，因此具 inventory 或 website 權限皆需同步渲染商品列表
    if (this.hasPermission('inventory') || this.hasPermission('website')) {
      if (window.AdminProducts && typeof window.AdminProducts.renderTable === 'function') {
        window.AdminProducts.renderTable(true);
      }
    }

    if (this.hasPermission('website')) {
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
        alert(`✅ 雲端原圖掃描完成！共索引 ${AdminState.rawFolderNames.length} 個資料夾，偵測到 ${readyCnt} 件有原圖待上架商品。`);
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
});

document.addEventListener('DOMContentLoaded', () => window.AdminCore.init());
