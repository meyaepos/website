/**
 * 檔案路徑：/js/admin/inventory/admin-transfers.js
 * 模組：倉庫 ⇄ 門市雙據點調撥週轉與門市急調支援掃碼確認中心
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全渲染，零 innerHTML 防 XSS
 * 2. 所有讀寫、交接確認與取消釋放皆經 AdminCore.apiPost 驗證 Session，前端零硬編碼試算表 ID 或密鑰
 * 3. 開單前即時比對來源據點可用庫存防負庫存，並支援實體 QR 掃碼二核商品編號防止誤撥
 * 4. 登出時主動清空記憶體調撥草稿與單據清單，防共用裝置殘留資訊
 */
window.AdminTransfers = Object.assign(window.AdminTransfers || {}, {
  loaded: false,
  isLoading: false,
  isSubmitting: false,
  badgeSynced: false,

  kpis: null,
  transfers: [],

  // 開立主動調撥單狀態
  fromLocation: '倉庫',
  toLocation: '門市',
  immediateMode: false,
  draftItems: [], // [{ id, normId, name, qty }]

  // 列表篩選狀態
  statusFilter: '待下架確認',
  typeFilter: 'ALL',
  searchQuery: '',

  init: function() {
    this._ensureStyles();
    this._renderScaffold();
    this._watchUnlockForBadge();

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-inv-transfer', () => this._onTabEnter());
    }

    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) logoutBtn.addEventListener('click', () => this.resetMemoryState());

    const reloadBtn = document.getElementById('btn-reload');
    if (reloadBtn) {
      reloadBtn.addEventListener('click', () => {
        this.loaded = false;
        this.badgeSynced = false;
        this._syncTransferBadgeOnly();
        if (AdminState.activeTabId === 'tab-inv-transfer') this.loadOverview();
      });
    }
  },

  resetMemoryState: function() {
    this.loaded = false;
    this.badgeSynced = false;
    this.kpis = null;
    this.transfers = [];
    this.draftItems = [];
    this._updateNavBadge(0);
    this._renderDraftTable();
    this._renderTransfersList();
  },

  _watchUnlockForBadge: function() {
    const appEl = document.getElementById('admin-app');
    const trySync = () => {
      if (!this.badgeSynced && window.AdminCore && AdminCore.getSessionToken() && AdminCore.hasPermission('inventory')) {
        this.badgeSynced = true;
        this._syncTransferBadgeOnly();
      }
    };
    if (appEl && typeof MutationObserver !== 'undefined') {
      const obs = new MutationObserver(() => {
        if (appEl.classList.contains('unlocked')) trySync();
      });
      obs.observe(appEl, { attributes: true, attributeFilter: ['class'] });
    }
    setTimeout(trySync, 900);
  },

  _syncTransferBadgeOnly: async function() {
    if (!window.AdminCore || !AdminCore.getSessionToken() || !AdminCore.hasPermission('inventory')) return;
    try {
      const json = await AdminCore.apiPost('getSidebarBadges', {});
      if (json.status === 'success' && json.data) {
        this._updateNavBadge(Number(json.data.pendingTransfers || 0));
      }
    } catch (_) {}
  },

  _updateNavBadge: function(count) {
    const badge = document.getElementById('nav-inv-transfer-badge');
    if (!badge) return;
    const n = Math.max(0, Number(count) || 0);
    badge.textContent = String(n);
    badge.style.display = n > 0 ? 'inline-block' : 'none';
  },

  _onTabEnter: function() {
    if (!AdminCore.getSessionToken()) return;
    if (window.AdminInventory && !AdminInventory.loaded && !AdminInventory.isLoading) {
      AdminInventory.loadOverview().then(() => this._renderDraftTable());
    }
    this.loadOverview();
  },

  _normalizeCode: function(raw) {
    if (window.ScannerEngine && typeof ScannerEngine.normalizeCode === 'function') {
      return ScannerEngine.normalizeCode(raw);
    }
    let s = String(raw === null || raw === undefined ? '' : raw);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    return s.toUpperCase().replace(/[^A-Z0-9\-]/g, '').trim().slice(0, 64);
  },

  _getLocAvail: function(item, loc) {
    if (!item) return 0;
    if (loc === '門市') return Number(item.stAvailable || 0);
    return Number(item.whAvailable !== undefined ? item.whAvailable : (item.available || 0));
  },

  _ensureStyles: function() {
    if (document.getElementById('meya-inv-transfer-style')) return;
    const style = document.createElement('style');
    style.id = 'meya-inv-transfer-style';
    style.textContent = `
      .tr-kpi-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(175px, 1fr)); gap:12px; margin-bottom:14px; }
      .tr-kpi-box { background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; cursor:pointer; }
      .tr-kpi-box.urgent { background:#fff7ed; border-color:#fdba74; }
      .tr-kpi-label { font-size:12px; color:#64748b; margin-bottom:4px; }
      .tr-kpi-val { font-size:20px; font-weight:700; color:#0f172a; }
      .tr-kpi-sub { font-size:11.5px; color:#64748b; margin-top:2px; }
      .tr-urgent-banner { padding:12px 14px; background:#fff7ed; border:1px solid #fb923c; border-radius:8px; color:#9a3412; font-size:13px; margin-bottom:14px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; }
      .tr-scan-confirm-bar { padding:12px 14px; background:#eff6ff; border:1px solid #93c5fd; border-radius:8px; margin-bottom:14px; display:flex; align-items:center; flex-wrap:wrap; gap:10px; }
      .tr-create-box { border:1px solid #cbd5e1; border-radius:8px; padding:14px; background:#f8fafc; margin-bottom:16px; }
      .tr-card { border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; margin-bottom:10px; background:#ffffff; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; }
      .tr-card.is-urgent { border-color:#fb923c; background:#fff7ed; }
      .tr-dir-badge { font-size:12px; font-weight:700; padding:3px 8px; border-radius:999px; background:#e2e8f0; color:#0f172a; }
    `;
    document.head.appendChild(style);
  },

  // ================= 1. 載入調撥單總覽 =================

  loadOverview: async function() {
    if (this.isLoading) return;
    this.isLoading = true;
    const btn = document.getElementById('btn-tr-reload');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 同步中...'; }

    try {
      const json = await AdminCore.apiPost('getTransferOverview', { limit: 150 });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message || '讀取調撥紀錄失敗');
      }
      const d = json.data || {};
      this.kpis = d.kpis || { pendingCount: 0, urgentStoreSupportCount: 0, completedCount: 0 };
      this.transfers = Array.isArray(d.items) ? d.items : [];
      this.loaded = true;

      this._updateNavBadge(this.kpis.pendingCount || 0);
      this._renderKpisAndBanner();
      this._renderTransfersList();
      this._renderDraftTable();
    } catch (err) {
      alert('❌ 載入調撥週轉中心失敗：' + err.message);
    } finally {
      this.isLoading = false;
      if (btn) { btn.disabled = false; btn.textContent = '🔄 同步調撥清單'; }
    }
  },

  /**
   * 提供「雙據點庫存總覽」單品列點「⇄ 調撥」直接預填商品
   */
  prefillProduct: function(item) {
    if (!item || !item.id) return;
    const whAvail = this._getLocAvail(item, '倉庫');
    const stAvail = this._getLocAvail(item, '門市');
    if (whAvail > 0) {
      this.fromLocation = '倉庫';
      this.toLocation = '門市';
    } else if (stAvail > 0) {
      this.fromLocation = '門市';
      this.toLocation = '倉庫';
    }
    this._syncDirectionUI();
    this._addDraftItem(item, 1);
  },

  // ================= 2. 介面骨架建構 =================

  _renderScaffold: function() {
    const root = document.getElementById('inv-transfer-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '倉庫 ⇄ 門市雙據點調撥週轉中心（支援門市急調掃碼下架）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '倉庫補貨至門市，或倉庫訂單不足觸發「🟠 門市急調支援」時，在此掃碼核對實品完成跨據點庫存移轉。';
    titleWrap.appendChild(h3);
    titleWrap.appendChild(desc);

    const tools = document.createElement('div');
    tools.className = 'toolbar-group';
    tools.style.gap = '8px';

    const btnInit = document.createElement('button');
    btnInit.type = 'button';
    btnInit.className = 'btn btn-outline';
    btnInit.textContent = '⚙️ 檢查調撥分頁';
    btnInit.addEventListener('click', async () => {
      try {
        const json = await AdminCore.apiPost('initTransferSchema', {});
        if (json.status !== 'success') throw new Error(json.message);
        alert('✅ ' + (json.message || '調撥分頁已就緒'));
        await this.loadOverview();
      } catch (err) {
        alert('❌ 初始化失敗：' + err.message);
      }
    });

    const btnReload = document.createElement('button');
    btnReload.type = 'button';
    btnReload.id = 'btn-tr-reload';
    btnReload.className = 'btn btn-primary';
    btnReload.textContent = '🔄 同步調撥清單';
    btnReload.addEventListener('click', () => this.loadOverview());

    tools.appendChild(btnInit);
    tools.appendChild(btnReload);
    head.appendChild(titleWrap);
    head.appendChild(tools);
    root.appendChild(head);

    const kpiGrid = document.createElement('div');
    kpiGrid.id = 'tr-kpi-grid';
    kpiGrid.className = 'tr-kpi-grid';
    root.appendChild(kpiGrid);

    const urgentBanner = document.createElement('div');
    urgentBanner.id = 'tr-urgent-banner';
    urgentBanner.className = 'tr-urgent-banner';
    urgentBanner.style.display = 'none';
    root.appendChild(urgentBanner);

    // 快捷掃碼核對確認交接條
    const scanConfirmBar = document.createElement('div');
    scanConfirmBar.className = 'tr-scan-confirm-bar';
    const scLabel = document.createElement('strong');
    scLabel.style.cssText = 'font-size:13px; color:#1e3a8a; white-space:nowrap;';
    scLabel.textContent = '📷 現場掃碼確認下架／交接：';

    const scInp = document.createElement('input');
    scInp.type = 'text';
    scInp.id = 'tr-quick-confirm-scan';
    scInp.className = 'input-ctrl';
    scInp.style.cssText = 'flex:1; min-width:230px; background:#ffffff;';
    scInp.placeholder = '刷入實品商品 QR Code，自動比對待下架調撥單（優先門市急調支援）...';

    const scBtn = document.createElement('button');
    scBtn.type = 'button';
    scBtn.className = 'btn btn-primary btn-xs';
    scBtn.textContent = '比對確認';

    const handleQuickConfirm = rawVal => {
      const code = this._normalizeCode(rawVal);
      if (!code) return;
      scInp.value = '';
      this.quickConfirmByScannedSku(code);
    };

    if (window.AdminInventory && typeof AdminInventory.bindHybridScanInput === 'function') {
      AdminInventory.bindHybridScanInput(scInp, code => handleQuickConfirm(code));
    } else {
      scInp.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); handleQuickConfirm(scInp.value); }
      });
    }
    scBtn.addEventListener('click', () => handleQuickConfirm(scInp.value));

    scanConfirmBar.appendChild(scLabel);
    scanConfirmBar.appendChild(scInp);
    scanConfirmBar.appendChild(scBtn);
    root.appendChild(scanConfirmBar);

    // 建立主動調撥區塊
    root.appendChild(this._buildCreateTransferBox());

    // 調撥單清單與篩選
    const filterBar = document.createElement('div');
    filterBar.className = 'toolbar-group';
    filterBar.style.cssText = 'margin-bottom:12px; gap:8px; flex-wrap:wrap;';

    const stSel = document.createElement('select');
    stSel.id = 'tr-status-filter';
    stSel.className = 'input-ctrl';
    [
      { v: '待下架確認', l: '🟠 只看待下架確認（優先處理）' },
      { v: '已完成', l: '✅ 已完成交接調撥' },
      { v: '已取消', l: '⬜ 已取消調撥' },
      { v: 'ALL', l: '顯示全部調撥紀錄' }
    ].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l; stSel.appendChild(opt);
    });
    stSel.addEventListener('change', () => { this.statusFilter = stSel.value; this._renderTransfersList(); });

    const tpSel = document.createElement('select');
    tpSel.id = 'tr-type-filter';
    tpSel.className = 'input-ctrl';
    [
      { v: 'ALL', l: '全部調撥類型' },
      { v: '門市急調支援', l: '🚨 門市急調支援倉庫' },
      { v: '主動調撥', l: '⇄ 一般主動調撥' }
    ].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l; tpSel.appendChild(opt);
    });
    tpSel.addEventListener('change', () => { this.typeFilter = tpSel.value; this._renderTransfersList(); });

    const qInp = document.createElement('input');
    qInp.type = 'text';
    qInp.className = 'input-ctrl';
    qInp.style.minWidth = '210px';
    qInp.placeholder = '搜尋調撥單號、商品或關聯訂單...';
    qInp.addEventListener('input', () => { this.searchQuery = qInp.value; this._renderTransfersList(); });

    filterBar.appendChild(stSel);
    filterBar.appendChild(tpSel);
    filterBar.appendChild(qInp);
    root.appendChild(filterBar);

    const listContainer = document.createElement('div');
    listContainer.id = 'tr-cards-container';
    root.appendChild(listContainer);
  },

});

document.addEventListener('DOMContentLoaded', () => window.AdminTransfers.init());

