/**
 * 檔案路徑：/js/admin/admin-core.js
 * 模組 1A：管理員專區核心中樞（全域狀態、五大折疊選單路由、API 通訊、資料同步與 KPI）
 * 搭配子模組：/js/admin/admin-auth.js（雙層密碼登入、LINE 2FA 輪詢與登出清場）
 *
 * 內建第一階段基礎資安防護 ＋ 子模組渲染錯誤隔離：
 * 1. 所有受保護 API 全面走 POST JSON Body，杜絕 Session Token 暴露於 URL Query String
 * 2. 依後端回傳之 permissions 動態隱藏未授權模組並攔截 activateTab，同時後端同步強制驗權
 * 3. applyDashboardData 各子模組獨立 try/catch 隔離，單一子模組異常絕不波及商品主檔列表同步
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

window.AdminCore = Object.assign(window.AdminCore || {}, {
  _tabListeners: {},
  _twoFaPollTimer: null,
  _activeChallengeId: '',

  init: async function() {
    if (window.__meyaAdminCoreInit) return;
    window.__meyaAdminCoreInit = true;

    this.bindCoreEvents();

    const safeInit = (label, mod) => {
      if (!mod || typeof mod.init !== 'function') return;
      try { mod.init(); } catch (err) { console.error(`[AdminCore] ${label} 初始化異常:`, err); }
    };

    safeInit('AdminProducts', window.AdminProducts);
    safeInit('AdminMediaUpload', window.AdminMediaUpload);
    safeInit('AdminExcel', window.AdminExcel);
    safeInit('AdminContent', window.AdminContent);
    safeInit('AdminLabels', window.AdminLabels);
    safeInit('AdminSite', window.AdminSite);
    safeInit('AdminStaffAuth', window.AdminStaffAuth);

    if (typeof this.initAuth === 'function') {
      await this.initAuth();
    }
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
    const reloadBtn = document.getElementById('btn-reload');
    const origReloadText = reloadBtn ? reloadBtn.textContent : '';
    if (reloadBtn) {
      reloadBtn.disabled = true;
      reloadBtn.textContent = '⏳ 同步中...';
    }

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
    } finally {
      if (reloadBtn) {
        reloadBtn.disabled = false;
        reloadBtn.textContent = origReloadText || '🔄 重新同步資料';
      }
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

    const safeRun = (label, fn) => {
      try { fn(); } catch (subErr) { console.error(`[AdminCore] ${label} 更新異常:`, subErr); }
    };

    safeRun('SidebarBadges', () => this._applySidebarBadges(data.sidebarBadges));
    safeRun('FolderMatches', () => this.recomputeProductFolderMatches());
    safeRun('KPIs', () => this.updateKpis());

    if (this.hasPermission('website')) {
      safeRun('AdminProducts', () => {
        if (window.AdminProducts && typeof window.AdminProducts.renderTable === 'function') {
          window.AdminProducts.renderTable(true);
        }
      });
      safeRun('AdminContent', () => {
        if (window.AdminContent && typeof window.AdminContent.renderAll === 'function') {
          window.AdminContent.renderAll();
        }
      });
      safeRun('AdminSite', () => {
        if (window.AdminSite && typeof window.AdminSite.renderAll === 'function') {
          window.AdminSite.renderAll(data.config || {});
        }
      });
      if (AdminState.rawFoldersNeedSync && !AdminState.rawFoldersScanning) {
        this.triggerBackgroundRawFolderScan(false);
      }
    }

    if (this.hasPermission('inventory')) {
      safeRun('AdminExcel', () => {
        if (window.AdminExcel && typeof window.AdminExcel.renderExportOptions === 'function') {
          window.AdminExcel.renderExportOptions(data.exportSheets || []);
        }
      });
      safeRun('AdminLabels', () => {
        if (window.AdminLabels && typeof window.AdminLabels.syncData === 'function') {
          window.AdminLabels.syncData(data.config || {}, data.labelQueue || [], data.labelDbSource || '');
        }
      });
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
