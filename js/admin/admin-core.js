/**
 * 模組 1：管理員專區核心中樞（五大折疊選單路由 ＋ 模組事件掛載 ＋ 極速單趟登入 ＋ 第一階段基礎資安加固版）
 * 防護：
 * 1. 所有受保護 API 全面走 POST JSON Body，杜絕 Session Token 暴露於 URL Query String
 * 2. 登入時由後端單趟驗證並核發 Session 與儀表板資料，登出時主動向後端撤銷憑證並清空前端記憶體
 * 3. 強化 escapeHtml（含單雙引號）與圖片 https:// 協定白名單檢查，所有動態文字採 textContent 安全輸出
 */
window.CORE_PRODUCT_KEYS = ['id', 'name', 'price', '條碼', '庫存數量', '商品狀態', '更新時間'];

window.AdminState = {
  authPolicy: { mode: 'STRICT_SESSION', requirePin: true },
  activeTabId: 'tab-products',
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

  /**
   * 提供第二階段各子資料夾模組（crm / pos / inventory / reports）註冊分頁切換監聽器
   */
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

    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));

    targetItem.classList.add('active');
    targetPanel.classList.add('active');
    AdminState.activeTabId = tabId;

    // 確保所屬主分類群組自動展開
    const parentGroup = targetItem.closest('.nav-accordion-group');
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

  bindCoreEvents: function() {
    document.getElementById('login-form').addEventListener('submit', e => {
      e.preventDefault();
      this.executeLogin();
    });

    // 五大主分類折疊開合控制
    document.querySelectorAll('.nav-accordion-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const group = btn.closest('.nav-accordion-group');
        if (!group) return;
        const isOpen = group.classList.toggle('open');
        btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      });
    });

    // 子分頁切換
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

    document.getElementById('btn-reload').addEventListener('click', () => this.loadDashboard());
    document.getElementById('btn-logout').addEventListener('click', () => this.lockAndLogout());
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
        descEl.textContent = '嚴格安全驗證模式（後端強制驗權・關閉分頁即登出）';
      }
    } catch (_) {
      descEl.textContent = '無法連線至驗證伺服器，請確認網路與 GAS 部署設定';
    }
    document.getElementById('login-token-input').focus();
  },

  tryRestoreSession: async function() {
    const descEl = document.getElementById('login-policy-desc');
    if (descEl) descEl.textContent = '⏳ 偵測到有效工作階段，正在秒速恢復後台...';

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

  /**
   * 單趟極速登入：後端驗密成功後直接附帶儀表板資料，省去第二趟網路往返
   */
  executeLogin: async function() {
    const errBox = document.getElementById('login-error-msg');
    const btn = document.getElementById('btn-login-submit');
    const adminToken = document.getElementById('login-token-input').value.trim();

    if (!adminToken) {
      errBox.textContent = '請輸入管理密鑰';
      errBox.style.display = 'block';
      return;
    }

    errBox.style.display = 'none';
    btn.disabled = true;
    btn.textContent = '⏳ 驗證並同步後台資料中...';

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

      sessionStorage.setItem('MEYA_SESSION_TOKEN', loginJson.data.sessionToken);

      if (loginJson.dashboard && loginJson.dashboard.status === 'success') {
        this.unlockAdminUI(loginJson.dashboard);
      } else {
        const dashData = await this.apiPost('getAdminDashboard');
        if (dashData.status !== 'success') {
          throw new Error(dashData.message || '讀取後台資料失敗');
        }
        this.unlockAdminUI(dashData);
      }
    } catch (err) {
      errBox.textContent = err.message.replace(/^Unauthorized:\s*/, '');
      errBox.style.display = 'block';
      document.getElementById('login-token-input').select();
    } finally {
      btn.disabled = false;
      btn.textContent = '🔒 登入管理專區';
    }
  },

  unlockAdminUI: function(dashData) {
    document.getElementById('login-screen').classList.add('hidden');
    document.getElementById('admin-app').classList.add('unlocked');

    const idBadge = document.getElementById('admin-identity-badge');
    if (dashData.admin) {
      const groupText = dashData.admin.roleGroup ? ' [' + dashData.admin.roleGroup + ']' : '';
      idBadge.textContent = '👤 ' + (dashData.admin.name || '管理員') + groupText;
      idBadge.style.display = 'inline-block';
    }
    this.applyDashboardData(dashData);
  },

  lockAndLogout: async function() {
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

    document.getElementById('admin-app').classList.remove('unlocked');
    document.getElementById('login-screen').classList.remove('hidden');
    document.getElementById('login-token-input').value = '';
    document.getElementById('login-error-msg').style.display = 'none';
    document.getElementById('login-token-input').focus();
  },

  // 統一收斂為 POST JSON Body，防止 Session Token 進入瀏覽器紀錄或伺服器存取日誌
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
    if (String(message).includes('Unauthorized') || String(message).includes('Forbidden')) {
      alert('驗證憑證無效、權限不足或已逾時，請重新登入。');
      this.lockAndLogout();
      return true;
    }
    return false;
  },

  loadDashboard: async function() {
    const tbody = document.getElementById('product-tbody');
    tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">同步進銷存主檔與形象網站庫中...</td></tr>';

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

  /**
   * 與後端 DriveMedia._scoreFolderMatch 完全同步：不分大小寫、全半形通用、精準優先排序
   */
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
        if (exactMap.has(prodNorm)) {
          matchedFolder = exactMap.get(prodNorm);
        } else if (prodCompact && compactMap.has(prodCompact)) {
          matchedFolder = compactMap.get(prodCompact);
        } else {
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
            if (score < bestScore) {
              bestScore = score;
              bestRaw = f.raw;
            }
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

    this.recomputeProductFolderMatches();
    this.updateKpis();

    if (window.AdminProducts && typeof window.AdminProducts.renderTable === 'function') {
      window.AdminProducts.renderTable(true);
    } else {
      this.renderProductTableError(
        '❌ 模組載入異常：找不到 ./js/admin/admin-products.js（或檔案語法遭截斷），請檢查 GitHub 檔案路徑與完整度後重新整理。'
      );
    }

    if (window.AdminExcel) window.AdminExcel.renderExportOptions(data.exportSheets || []);
    if (window.AdminContent) window.AdminContent.renderAll();
    if (window.AdminLabels) window.AdminLabels.syncData(data.config || {}, data.labelQueue || [], data.labelDbSource || '');
    if (window.AdminSite) window.AdminSite.renderAll(data.config || {});

    if (AdminState.rawFoldersNeedSync && !AdminState.rawFoldersScanning) {
      this.triggerBackgroundRawFolderScan(false);
    }
  },

  triggerBackgroundRawFolderScan: async function(forceRefresh) {
    if (AdminState.rawFoldersScanning || !this.getSessionToken()) return;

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
      console.error('[AdminCore] 背景掃描雲端原圖失敗：', err);
      AdminState.rawFoldersScanning = false;
      this.updateKpis();
      if (forceRefresh === true) {
        alert('❌ 重掃雲端原圖失敗：' + err.message);
      }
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
    const notOnWeb = total - active;
    const readyList = AdminState.products.filter(p => p._readyToMatch);
    const isColdScanning = AdminState.rawFoldersScanning && AdminState.rawFolderNames.length === 0;

    document.getElementById('kpi-ready').textContent = isColdScanning ? '掃描中...' : readyList.length;
    document.getElementById('kpi-total').textContent = total;
    document.getElementById('kpi-active').textContent = active;
    document.getElementById('kpi-pending').textContent = notOnWeb;

    const readyBadge = document.getElementById('nav-ready-badge');
    readyBadge.textContent = readyList.length;
    readyBadge.style.display = readyList.length > 0 ? 'inline-block' : 'none';

    const priorityBar = document.getElementById('ready-priority-bar');
    const textEl = document.getElementById('ready-priority-text');
    const btnFilterReady = document.getElementById('btn-filter-ready');

    if (isColdScanning) {
      textEl.textContent = '';
      const strong = document.createElement('strong');
      strong.textContent = '⏳ 正在背景掃描雲端原檔資料夾（掃描期間可照常搜尋、編修主檔與定位分類）...';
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

    const openErrors = AdminState.errors.filter(e => e['狀態'] === '未處理').length;
    const errBadge = document.getElementById('nav-error-badge');
    errBadge.textContent = openErrors;
    errBadge.style.display = openErrors > 0 ? 'inline-block' : 'none';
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
