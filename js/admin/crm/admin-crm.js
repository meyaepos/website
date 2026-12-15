/**
 * 檔案路徑：/js/admin/crm/admin-crm.js
 * 模組：會員系統主控引擎（動態對標商品主檔批價欄位 ＋ LIFF_UID 自動綁定狀態 ＋ 公司購物車與歷史復購）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 所有讀寫 API 皆經 AdminCore.apiPost 安全通道（POST JSON Body 驗證 Session），前端零硬編碼機密或資料庫 ID
 * 3. 登出時主動清空記憶體中的會員個資（統編、電話、Email、LIFF_UID）與購物車狀態，防止共用裝置殘留客資
 */
window.AdminCrm = Object.assign(window.AdminCrm || {}, {
  loaded: false,
  isLoading: false,
  isSubmittingOrder: false,

  kpis: null,
  priceColumns: ['price', '批價A', '批價B', '批價C'],
  members: [],
  tierRules: [],
  applications: [],

  memberSubTab: 'list',
  memberSearch: '',
  memberTypeFilter: 'ALL',
  memberTierFilter: 'ALL',

  appStatusFilter: '待審核',

  selectedMemberId: '',
  activeDetail: null,
  archiveHistoryRecords: [],
  archiveScannedSources: [],
  hasQueriedArchive: false,

  init: function() {
    this._ensureStyles();
    this._renderMembersScaffold();
    this._renderAppsScaffold();
    this._renderCartScaffold();

    if (window.AdminCrmModals && typeof AdminCrmModals.init === 'function') {
      AdminCrmModals.init();
    }

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-crm-members', () => this._onTabEnter('members'));
      AdminCore.onTabActivated('tab-crm-apps', () => this._onTabEnter('apps'));
      AdminCore.onTabActivated('tab-crm-cart', () => this._onTabEnter('cart'));
    }

    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) logoutBtn.addEventListener('click', () => this.resetMemoryState());

    const reloadBtn = document.getElementById('btn-reload');
    if (reloadBtn) {
      reloadBtn.addEventListener('click', () => {
        this.loaded = false;
        if (String(AdminState.activeTabId || '').startsWith('tab-crm-')) {
          this.loadOverview();
        }
      });
    }
  },

  resetMemoryState: function() {
    this.loaded = false;
    this.kpis = null;
    this.members = [];
    this.tierRules = [];
    this.applications = [];
    this.selectedMemberId = '';
    this.activeDetail = null;
    this.archiveHistoryRecords = [];
    this.archiveScannedSources = [];
    this.hasQueriedArchive = false;

    if (window.AdminCrmModals && typeof AdminCrmModals.closeAll === 'function') {
      AdminCrmModals.closeAll();
    }
    this._renderMembersTable();
    this._renderApplicationsTable();
    this._renderCartWorkspace();
  },

  _onTabEnter: function(section) {
    if (!AdminCore.getSessionToken()) return;
    if (!this.loaded && !this.isLoading) {
      this.loadOverview().then(() => {
        if (section === 'cart' && this.selectedMemberId) {
          this.loadMemberCartAndHistory(this.selectedMemberId);
        }
      });
    } else if (section === 'cart' && this.selectedMemberId && !this.activeDetail) {
      this.loadMemberCartAndHistory(this.selectedMemberId);
    }
  },

  // ================= 0. 共用工具與樣式 =================

  _normalizeCode: function(raw) {
    if (window.ScannerEngine && typeof ScannerEngine.normalizeCode === 'function') {
      return ScannerEngine.normalizeCode(raw);
    }
    let s = String(raw === null || raw === undefined ? '' : raw);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    return s.toUpperCase().replace(/[^A-Z0-9\-]/g, '').trim().slice(0, 64);
  },

  _fmtMoney: function(val) {
    const n = Number(val);
    return Number.isFinite(n) ? ('NT$ ' + Math.round(n).toLocaleString()) : 'NT$ 0';
  },

  formatPriceColLabel: function(colName) {
    const clean = String(colName || 'price').trim();
    return clean === 'price' ? 'price（主檔零售定價）' : `${clean}（主檔批價欄）`;
  },

  _bindHybridScanInput: function(inputEl, onEnterCode, onInputChange) {
    if (!inputEl) return;
    let burstBuffer = '';
    let lastTime = 0;
    let fastStreak = 0;

    inputEl.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const now = Date.now();
      const delta = now - lastTime;
      lastTime = now;

      if (e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        const isFastScan = fastStreak >= 2 && burstBuffer.length >= 2;
        const resolved = isFastScan ? this._normalizeCode(burstBuffer) : String(inputEl.value || '').trim();
        burstBuffer = '';
        fastStreak = 0;
        if (resolved && typeof onEnterCode === 'function') onEnterCode(resolved, isFastScan);
        return;
      }

      if (delta > 110) { burstBuffer = ''; fastStreak = 0; }
      if (window.ScannerEngine && typeof ScannerEngine.extractPhysicalKeyChar === 'function') {
        const ch = ScannerEngine.extractPhysicalKeyChar(e);
        if (ch) {
          if (delta <= 110) fastStreak++;
          burstBuffer = (burstBuffer + ch).slice(0, 64);
        }
      }
    });

    if (typeof onInputChange === 'function') {
      inputEl.addEventListener('input', () => onInputChange(inputEl.value));
    }
  },

  _ensureStyles: function() {
    if (document.getElementById('meya-crm-module-style')) return;
    const style = document.createElement('style');
    style.id = 'meya-crm-module-style';
    style.textContent = `
      .crm-kpi-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:12px; margin-bottom:16px; }
      .crm-kpi-box { background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; cursor:pointer; transition:border-color 0.15s ease; }
      .crm-kpi-box:hover { border-color:#64748b; }
      .crm-kpi-box.highlight { background:#fffbeb; border-color:#fde68a; }
      .crm-kpi-label { font-size:12px; color:#64748b; margin-bottom:4px; }
      .crm-kpi-val { font-size:21px; font-weight:700; color:#0f172a; }
      .crm-kpi-sub { font-size:11.5px; color:#64748b; margin-top:2px; }
      .crm-subtabs { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:14px; border-bottom:1px solid #e2e8f0; padding-bottom:10px; }
      .crm-subtab-btn { padding:7px 14px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#334155; font-size:13px; font-weight:600; cursor:pointer; }
      .crm-subtab-btn.active { background:#0f172a; color:#ffffff; border-color:#0f172a; }
      .crm-contact-row { display:grid; grid-template-columns:1.1fr 0.9fr 1fr 1.2fr 1.1fr auto auto; gap:6px; align-items:center; padding:8px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; margin-bottom:6px; }
      @media (max-width: 780px) { .crm-contact-row { grid-template-columns:1fr 1fr; } }
      .crm-account-banner { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; padding:14px 16px; background:#f8fafc; border:1px solid #cbd5e1; border-radius:8px; margin-bottom:14px; }
      .crm-cart-split { display:grid; grid-template-columns:1.35fr 1fr; gap:16px; align-items:start; }
      @media (max-width: 1024px) { .crm-cart-split { grid-template-columns:1fr; } }
      .crm-panel-box { border:1px solid #e2e8f0; border-radius:8px; padding:14px; background:#ffffff; }
      .crm-panel-title { font-size:14.5px; font-weight:700; color:#0f172a; margin:0 0 10px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; }
      .crm-history-card { border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px; margin-bottom:10px; background:#f8fafc; }
      .crm-history-head { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; }
      .crm-history-items { margin-top:8px; padding-top:8px; border-top:1px dashed #cbd5e1; display:flex; flex-direction:column; gap:5px; }
      .crm-history-item-line { display:flex; justify-content:space-between; align-items:center; gap:8px; font-size:12.5px; background:#ffffff; padding:5px 8px; border-radius:5px; border:1px solid #e2e8f0; }
      .crm-ac-wrap { position:relative; flex:1; min-width:220px; }
      .crm-ac-list { position:absolute; left:0; right:0; top:100%; margin-top:4px; background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; box-shadow:0 10px 24px rgba(15,23,42,0.14); max-height:250px; overflow-y:auto; z-index:45; display:none; }
      .crm-ac-list.open { display:block; }
      .crm-ac-item { display:flex; justify-content:space-between; align-items:center; gap:8px; padding:8px 12px; border-bottom:1px solid #f1f5f9; cursor:pointer; font-size:12.5px; }
      .crm-ac-item:hover { background:#eff6ff; }
    `;
    document.head.appendChild(style);
  },

  // ================= 1. 載入後端會員總覽 =================

  loadOverview: async function() {
    if (this.isLoading) return;
    this.isLoading = true;
    this._setSyncBusy(true);

    try {
      const json = await AdminCore.apiPost('getCrmOverview', {});
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message || '讀取會員資料失敗');
      }

      const d = json.data || {};
      this.kpis = d.kpis || null;
      if (Array.isArray(d.priceColumns) && d.priceColumns.length > 0) {
        this.priceColumns = d.priceColumns;
      }
      this.members = Array.isArray(d.members) ? d.members : [];
      this.tierRules = Array.isArray(d.tierRules) ? d.tierRules : [];
      this.applications = Array.isArray(d.applications) ? d.applications : [];
      this.loaded = true;

      this._updatePendingAppBadge();
      this._renderMembersKpis();
      this._syncTierFilterDropdown();
      this._renderMembersTable();
      this._renderTierRulesEditor();
      this._renderApplicationsTable();
      this._syncCartMemberDropdown();
    } catch (err) {
      this._renderTableError('crm-members-tbody', 6, '讀取會員系統失敗：' + err.message);
    } finally {
      this.isLoading = false;
      this._setSyncBusy(false);
    }
  },

  _setSyncBusy: function(busy) {
    ['btn-crm-reload-members', 'btn-crm-reload-apps'].forEach(id => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.disabled = busy;
      btn.textContent = busy ? '⏳ 同步中...' : '🔄 同步會員資料';
    });
  },

  _updatePendingAppBadge: function() {
    const badge = document.getElementById('nav-crm-app-badge');
    if (!badge) return;
    const cnt = this.applications.filter(a => a.status === '待審核').length;
    badge.textContent = String(cnt);
    badge.style.display = cnt > 0 ? 'inline-block' : 'none';
  },

  _renderTableError: function(tbodyId, cols, msg) {
    const tbody = document.getElementById(tbodyId);
    if (!tbody) return;
    tbody.textContent = '';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = cols;
    td.className = 'empty-cell';
    td.style.color = '#dc2626';
    td.textContent = msg;
    tr.appendChild(td);
    tbody.appendChild(tr);
  },

  runInitCrmSchema: async function() {
    if (!confirm('確定要檢查並同步 DB_CRM 欄位與商品主檔批價欄位嗎？\n（已有資料絕不會被覆蓋）')) return;
    try {
      const json = await AdminCore.apiPost('initCrmSchema', {});
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const cols = (json.data && json.data.priceColumns) ? json.data.priceColumns.join('、') : '';
      alert(`✅ 同步完成！目前已偵測到商品主檔價格／批價欄位：\n${cols}`);
      await this.loadOverview();
    } catch (err) {
      alert('❌ 初始化失敗：' + err.message);
    }
  },

  // ================= 2. 分頁一：會員資料與分級管理 (`tab-crm-members`) =================

});

document.addEventListener('DOMContentLoaded', () => window.AdminCrm.init());

