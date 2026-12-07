/**
 * 檔案路徑：/js/admin/inventory/admin-inventory.js
 * 模組：進銷存系統前端核心（多維庫存總覽 ＋ 不可竄改異動流水帳 ＋ 進貨入庫連動 QR 待印 ＋ 掃碼盤點盈虧校準）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全渲染，零未消毒 innerHTML 防 XSS
 * 2. 所有讀寫請求一律走 AdminCore.apiPost 安全通道（POST JSON Body 驗權），前端零硬編碼機密或試算表 ID
 * 3. 匯出補貨建議 CSV 前強制防試算表公式注入消毒 (=、+、-、@ 與控制字元)，並於登出時清空記憶體成本與批價資料
 * 4. 混合掃碼欄：偵測 2D 掃描器高速連發時自動以實體鍵位解譯為大寫純英數（免疫中文輸入法），人工輸入仍支援中文品名搜尋
 */
window.AdminInventory = {
  PAGE_SIZE: 50,
  FORMULA_PREFIX_REGEX: /^[\t\r\n ]*[=+\-@]/,

  loaded: false,
  isLoading: false,
  isSubmittingPurchase: false,
  isSubmittingStocktake: false,

  kpis: null,
  items: [],
  recentLedger: [],
  recentPurchases: [],
  recentStocktakes: [],

  // 多維庫存總覽狀態
  stockSubTab: 'overview', // 'overview' | 'ledger'
  stockPage: 1,
  stockFilter: 'ALL',      // 'ALL' | 'ALERT' | 'OUT' | 'LOW' | 'RESERVED' | 'OK'
  stockSearch: '',
  ledgerTypeFilter: 'ALL',
  ledgerSkuFilter: '',
  editingItem: null,

  // 進貨入庫與盤點作業狀態
  opsSubTab: 'purchase',   // 'purchase' | 'stocktake'
  purchaseDraft: [],       // [{ id, normId, name, qty, unitCost, physical, available }]
  stocktakeMode: 'scan_add', // 'scan_add' | 'manual_set'
  stocktakeDraft: [],      // [{ id, normId, name, physical, reserved, countedQty, note }]

  init: function() {
    this._ensureStyles();
    this._renderStockRootScaffold();
    this._renderOpsRootScaffold();
    this._ensureSettingsModal();

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-inv-stock', () => this._onTabEnter('stock'));
      AdminCore.onTabActivated('tab-inv-ops', () => this._onTabEnter('ops'));
    }

    // 登出或主頁重新同步時清場／標記重讀，避免成本與批價殘留於記憶體
    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', () => this.resetMemoryState());
    }
    const reloadBtn = document.getElementById('btn-reload');
    if (reloadBtn) {
      reloadBtn.addEventListener('click', () => {
        this.loaded = false;
        if (AdminState.activeTabId === 'tab-inv-stock' || AdminState.activeTabId === 'tab-inv-ops') {
          this.loadOverview();
        }
      });
    }
  },

  resetMemoryState: function() {
    this.loaded = false;
    this.kpis = null;
    this.items = [];
    this.recentLedger = [];
    this.recentPurchases = [];
    this.recentStocktakes = [];
    this.purchaseDraft = [];
    this.stocktakeDraft = [];
    this.editingItem = null;
    this.closeSettingsModal();
    this._renderStockOverviewTable();
    this._renderLedgerTable();
    this._renderPurchaseDraft();
    this._renderStocktakeDraft();
  },

  _onTabEnter: function() {
    if (!AdminCore.getSessionToken()) return;
    if (!this.loaded && !this.isLoading) {
      this.loadOverview();
    } else {
      this._renderStockOverviewTable();
      this._renderLedgerTable();
      this._renderPurchaseDraft();
      this._renderStocktakeDraft();
    }
  },

  // ================= 0. 共用工具：掃碼解譯、安全消毒與樣式 =================

  _normalizeCode: function(raw) {
    if (window.ScannerEngine && typeof ScannerEngine.normalizeCode === 'function') {
      return ScannerEngine.normalizeCode(raw);
    }
    let s = String(raw === null || raw === undefined ? '' : raw);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    return s.toUpperCase().replace(/[^A-Z0-9\-]/g, '').trim().slice(0, 64);
  },

  _fmtMoney: function(val) {
    if (val === '' || val === null || val === undefined) return '—';
    const n = Number(val);
    return Number.isFinite(n) ? ('$' + n.toLocaleString()) : '—';
  },

  _sanitizeCsvCell: function(value) {
    let s = String(value === null || value === undefined ? '' : value).replace(/\u0000/g, '').trim();
    if (this.FORMULA_PREFIX_REGEX.test(s) || /^[\t\r\n]/.test(s)) {
      s = "'" + s;
    }
    return '"' + s.replace(/"/g, '""') + '"';
  },

  _findItemByQuery: function(rawQuery) {
    const norm = this._normalizeCode(rawQuery);
    if (!norm) return null;
    return this.items.find(it => it.normId === norm || String(it.id).toUpperCase() === norm) || null;
  },

  _searchMatchingItems: function(rawQuery, limit) {
    const q = String(rawQuery || '').trim().toLowerCase();
    const qNorm = this._normalizeCode(rawQuery).toLowerCase();
    if (!q) return [];
    const maxLen = limit || 12;
    const exact = [];
    const partial = [];
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      const idLow = String(it.id || '').toLowerCase();
      const normLow = String(it.normId || '').toLowerCase();
      const nameLow = String(it.name || '').toLowerCase();
      const supLow = String(it.supplier || '').toLowerCase();
      if (qNorm && normLow === qNorm) {
        exact.push(it);
      } else if (idLow.includes(q) || (qNorm && normLow.includes(qNorm)) || nameLow.includes(q) || supLow.includes(q)) {
        partial.push(it);
      }
      if (exact.length + partial.length >= maxLen * 2) break;
    }
    return exact.concat(partial).slice(0, maxLen);
  },

  /**
   * 混合掃碼輸入框：2D 掃描器連發時自動以實體鍵位轉大寫純英數（無視中文輸入法）；人工慢打仍保留中文搜尋能力
   */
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
        if (resolved && typeof onEnterCode === 'function') {
          onEnterCode(resolved, isFastScan);
        }
        return;
      }

      if (delta > 110) {
        burstBuffer = '';
        fastStreak = 0;
      }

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
    if (document.getElementById('meya-inv-module-style')) return;
    const style = document.createElement('style');
    style.id = 'meya-inv-module-style';
    style.textContent = `
      .inv-subtabs { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:14px; border-bottom:1px solid #e2e8f0; padding-bottom:10px; }
      .inv-subtab-btn { padding:7px 14px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#334155; font-size:13px; font-weight:600; cursor:pointer; }
      .inv-subtab-btn.active { background:#0f172a; color:#ffffff; border-color:#0f172a; }
      .inv-kpi-row { display:grid; grid-template-columns:repeat(auto-fit, minmax(175px, 1fr)); gap:12px; margin-bottom:16px; }
      .inv-kpi-box { background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; cursor:pointer; transition:border-color 0.15s ease, transform 0.1s ease; }
      .inv-kpi-box:hover { border-color:#64748b; transform:translateY(-1px); }
      .inv-kpi-box.alert-card { background:#fef2f2; border-color:#fecaca; }
      .inv-kpi-label { font-size:12px; color:#64748b; margin-bottom:4px; }
      .inv-kpi-val { font-size:21px; font-weight:700; color:#0f172a; }
      .inv-kpi-sub { font-size:11.5px; color:#64748b; margin-top:2px; }
      .inv-autocomplete-wrap { position:relative; flex:1; min-width:240px; }
      .inv-autocomplete-list { position:absolute; left:0; right:0; top:100%; margin-top:4px; background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; box-shadow:0 10px 24px rgba(15,23,42,0.14); max-height:260px; overflow-y:auto; z-index:40; display:none; }
      .inv-autocomplete-list.open { display:block; }
      .inv-ac-item { display:flex; justify-content:space-between; align-items:center; gap:8px; padding:8px 12px; border-bottom:1px solid #f1f5f9; cursor:pointer; font-size:12.5px; }
      .inv-ac-item:hover { background:#eff6ff; }
      .inv-num-pos { color:#15803d; font-weight:700; }
      .inv-num-neg { color:#dc2626; font-weight:700; }
      .inv-num-zero { color:#64748b; }
      .inv-summary-bar { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-top:14px; padding:12px 14px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; }
      .inv-history-block { margin-top:18px; padding-top:16px; border-top:1px dashed #cbd5e1; }
      .inv-price-line { font-size:11.5px; color:#475569; line-height:1.5; white-space:nowrap; }
      .inv-badge-over { background:#fee2e2; color:#991b1b; border:1px solid #fca5a5; }
      .inv-mode-toggle { display:inline-flex; border:1px solid #cbd5e1; border-radius:6px; overflow:hidden; }
      .inv-mode-toggle button { border:none; background:#ffffff; color:#334155; padding:6px 12px; font-size:12.5px; font-weight:600; cursor:pointer; }
      .inv-mode-toggle button.active { background:#2563eb; color:#ffffff; }
    `;
    document.head.appendChild(style);
  },

  // ================= 1. 載入後端進銷存總覽與初始化 =================

  loadOverview: async function() {
    if (this.isLoading) return;
    this.isLoading = true;
    this._setReloadBtnBusy(true);

    try {
      const json = await AdminCore.apiPost('getInventoryOverview', { ledgerLimit: 120 });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message || '讀取進銷存資料失敗');
      }

      const d = json.data || {};
      this.kpis = d.kpis || null;
      this.items = Array.isArray(d.items) ? d.items : [];
      this.recentLedger = Array.isArray(d.recentLedger) ? d.recentLedger : [];
      this.recentPurchases = Array.isArray(d.recentPurchases) ? d.recentPurchases : [];
      this.recentStocktakes = Array.isArray(d.recentStocktakes) ? d.recentStocktakes : [];
      this.loaded = true;

      this._renderStockKpis();
      this._renderStockOverviewTable();
      this._renderLedgerTable();
      this._renderPurchaseHistory();
      this._renderStocktakeHistory();
    } catch (err) {
      this._renderStockTableError('讀取進銷存資料失敗：' + err.message);
    } finally {
      this.isLoading = false;
      this._setReloadBtnBusy(false);
    }
  },

  _setReloadBtnBusy: function(busy) {
    ['btn-inv-reload-stock', 'btn-inv-reload-ops'].forEach(id => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.disabled = busy;
      btn.textContent = busy ? '⏳ 同步中...' : '🔄 同步進銷存';
    });
  },

  runInitSchema: async function() {
    if (!confirm('確定要檢查並非破壞性補齊「商品主檔」三維庫存／批價欄位與 3 張進銷存分頁嗎？\n（已有資料與庫存數值絕不會被覆蓋清除）')) {
      return;
    }
    const btn = document.getElementById('btn-inv-init-schema');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 檢查補欄中...'; }
    try {
      const json = await AdminCore.apiPost('initInventorySchema', {});
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const d = json.data || {};
      alert(
        '✅ 進銷存資料結構檢查完成！\n' +
        `• 掃描主檔分頁：${d.masterSheetsScanned || 1} 張\n` +
        `• 本次補齊欄位：${(d.addedMasterCols && d.addedMasterCols.length > 0) ? d.addedMasterCols.join('、') : '均已完整'}\n` +
        `• 轉換初始庫存列數：${d.migratedRowsCount || 0} 筆`
      );
      await this.loadOverview();
    } catch (err) {
      alert('❌ 初始化失敗：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '⚙️ 檢查欄位'; }
    }
  },

  // ================= 2. 分頁一：多維庫存總覽與流水帳 (`tab-inv-stock`) =================

  _renderStockRootScaffold: function() {
    const root = document.getElementById('inv-stock-root');
    if (!root) return;
    root.textContent = '';

    // 卡片標頭
    const head = document.createElement('div');
    head.className = 'card-head';

    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '多維庫存總覽、安全警戒與不可竄改流水帳';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '即時對標「實體庫存 − 預扣數量 ＝ 可用庫存」（嚴禁負數）；所有異動自動留下不可竄改流水帳。';
    titleWrap.appendChild(h3);
    titleWrap.appendChild(desc);

    const headTools = document.createElement('div');
    headTools.className = 'toolbar-group';
    headTools.style.gap = '8px';

    const btnExportLow = document.createElement('button');
    btnExportLow.type = 'button';
    btnExportLow.className = 'btn btn-info';
    btnExportLow.textContent = '⬇️ 匯出低庫存補貨表';
    btnExportLow.addEventListener('click', () => this.exportLowStockCsv());

    const btnInit = document.createElement('button');
    btnInit.type = 'button';
    btnInit.id = 'btn-inv-init-schema';
    btnInit.className = 'btn btn-outline';
    btnInit.textContent = '⚙️ 檢查欄位';
    btnInit.addEventListener('click', () => this.runInitSchema());

    const btnReload = document.createElement('button');
    btnReload.type = 'button';
    btnReload.id = 'btn-inv-reload-stock';
    btnReload.className = 'btn btn-primary';
    btnReload.textContent = '🔄 同步進銷存';
    btnReload.addEventListener('click', () => this.loadOverview());

    headTools.appendChild(btnExportLow);
    headTools.appendChild(btnInit);
    headTools.appendChild(btnReload);
    head.appendChild(titleWrap);
    head.appendChild(headTools);
    root.appendChild(head);

    // KPI 區塊
    const kpiRow = document.createElement('div');
    kpiRow.id = 'inv-kpi-row';
    kpiRow.className = 'inv-kpi-row';
    root.appendChild(kpiRow);

    // 子分頁切換列
    const subTabs = document.createElement('div');
    subTabs.className = 'inv-subtabs';

    const btnSubOverview = document.createElement('button');
    btnSubOverview.type = 'button';
    btnSubOverview.id = 'btn-inv-sub-overview';
    btnSubOverview.className = 'inv-subtab-btn active';
    btnSubOverview.textContent = '📦 多維庫存與批價總表';
    btnSubOverview.addEventListener('click', () => this._switchStockSubTab('overview'));

    const btnSubLedger = document.createElement('button');
    btnSubLedger.type = 'button';
    btnSubLedger.id = 'btn-inv-sub-ledger';
    btnSubLedger.className = 'inv-subtab-btn';
    btnSubLedger.textContent = '📜 庫存異動流水帳（防錯帳稽核）';
    btnSubLedger.addEventListener('click', () => this._switchStockSubTab('ledger'));

    subTabs.appendChild(btnSubOverview);
    subTabs.appendChild(btnSubLedger);
    root.appendChild(subTabs);

    // 子面板 A：多維庫存總表
    const panelOverview = document.createElement('div');
    panelOverview.id = 'inv-panel-overview';

    const filterBar = document.createElement('div');
    filterBar.className = 'toolbar-group';
    filterBar.style.cssText = 'margin-bottom:12px; gap:8px; flex-wrap:wrap;';

    const searchInp = document.createElement('input');
    searchInp.type = 'text';
    searchInp.id = 'inv-stock-search';
    searchInp.className = 'input-ctrl';
    searchInp.style.minWidth = '240px';
    searchInp.placeholder = '刷入 QR 或輸入商品編號、品名、供應商...';
    this._bindHybridScanInput(
      searchInp,
      code => {
        searchInp.value = code;
        this.stockSearch = code;
        this.stockPage = 1;
        this._renderStockOverviewTable();
      },
      val => {
        this.stockSearch = val;
        this.stockPage = 1;
        this._renderStockOverviewTable();
      }
    );

    const filterSel = document.createElement('select');
    filterSel.id = 'inv-stock-filter';
    filterSel.className = 'input-ctrl';
    [
      { v: 'ALL', l: '全部商品庫存' },
      { v: 'ALERT', l: '⚠️ 全部補貨與異常預警（低庫存＋缺貨）' },
      { v: 'OUT', l: '🔴 缺貨／可用為 0（含預扣超額）' },
      { v: 'LOW', l: '🟡 低於安全庫存警戒' },
      { v: 'RESERVED', l: '🔒 目前有訂單預扣中' },
      { v: 'OK', l: '✅ 庫存充裕正常' }
    ].forEach(o => {
      const opt = document.createElement('option');
      opt.value = o.v;
      opt.textContent = o.l;
      filterSel.appendChild(opt);
    });
    filterSel.addEventListener('change', () => {
      this.stockFilter = filterSel.value;
      this.stockPage = 1;
      this._renderStockOverviewTable();
    });

    const summaryPill = document.createElement('span');
    summaryPill.id = 'inv-stock-count-pill';
    summaryPill.className = 'pill pill-off';
    summaryPill.textContent = '等待同步...';

    filterBar.appendChild(searchInp);
    filterBar.appendChild(filterSel);
    filterBar.appendChild(summaryPill);
    panelOverview.appendChild(filterBar);

    const tblWrap = document.createElement('div');
    tblWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const headTr = document.createElement('tr');
    ['商品編號 / 警戒', '商品名稱 / 預設供應商', '實體庫存', '預扣數量', '可用庫存 (安全線)', '零售 / 進價 / 批價 A·B·C', '操作'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      headTr.appendChild(th);
    });
    thead.appendChild(headTr);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    tbody.id = 'inv-stock-tbody';
    const initTr = document.createElement('tr');
    const initTd = document.createElement('td');
    initTd.colSpan = 7;
    initTd.className = 'empty-cell';
    initTd.textContent = '切換至此分頁時將自動載入多維庫存資料...';
    initTr.appendChild(initTd);
    tbody.appendChild(initTr);
    tbl.appendChild(tbody);
    tblWrap.appendChild(tbl);
    panelOverview.appendChild(tblWrap);

    const pagBar = document.createElement('div');
    pagBar.id = 'inv-stock-pagination';
    pagBar.className = 'pagination-bar';
    panelOverview.appendChild(pagBar);

    root.appendChild(panelOverview);

    // 子面板 B：庫存異動流水帳
    const panelLedger = document.createElement('div');
    panelLedger.id = 'inv-panel-ledger';
    panelLedger.style.display = 'none';

    const lBar = document.createElement('div');
    lBar.className = 'toolbar-group';
    lBar.style.cssText = 'margin-bottom:12px; gap:8px; flex-wrap:wrap;';

    const lSkuInp = document.createElement('input');
    lSkuInp.type = 'text';
    lSkuInp.id = 'inv-ledger-sku';
    lSkuInp.className = 'input-ctrl';
    lSkuInp.placeholder = '輸入或掃描商品編號查單品流水...';
    this._bindHybridScanInput(
      lSkuInp,
      code => {
        lSkuInp.value = this._normalizeCode(code);
        this.queryStockLedgerFromServer();
      },
      val => {
        this.ledgerSkuFilter = val;
        this._renderLedgerTable();
      }
    );

    const lTypeSel = document.createElement('select');
    lTypeSel.id = 'inv-ledger-type';
    lTypeSel.className = 'input-ctrl';
    ['ALL', '進貨入庫', '訂單預扣', '警戒部分預扣', '釋放預扣', '訂單轉銷出貨', '現場散客銷售', '倉庫直銷出貨', '盤盈調整', '盤虧調整', '盤點確認', '作廢回補'].forEach(t => {
      const opt = document.createElement('option');
      opt.value = t;
      opt.textContent = t === 'ALL' ? '全部異動類型' : t;
      lTypeSel.appendChild(opt);
    });
    lTypeSel.addEventListener('change', () => {
      this.ledgerTypeFilter = lTypeSel.value;
      this._renderLedgerTable();
    });

    const lQueryBtn = document.createElement('button');
    lQueryBtn.type = 'button';
    lQueryBtn.id = 'btn-inv-query-ledger';
    lQueryBtn.className = 'btn btn-primary';
    lQueryBtn.textContent = '🔍 雲端深度查詢（最新 250 筆）';
    lQueryBtn.addEventListener('click', () => this.queryStockLedgerFromServer());

    lBar.appendChild(lSkuInp);
    lBar.appendChild(lTypeSel);
    lBar.appendChild(lQueryBtn);
    panelLedger.appendChild(lBar);

    const lWrap = document.createElement('div');
    lWrap.className = 'table-wrap';
    const lTbl = document.createElement('table');
    const lHead = document.createElement('thead');
    const lHeadTr = document.createElement('tr');
    ['異動時間 / 流水號', '類型 / 來源單號', '商品編號 / 品名', '實體變動', '預扣變動', '異動後（實體 / 預扣 / 可用）', '操作人 / 備註'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      lHeadTr.appendChild(th);
    });
    lHead.appendChild(lHeadTr);
    lTbl.appendChild(lHead);

    const lBody = document.createElement('tbody');
    lBody.id = 'inv-ledger-tbody';
    lTbl.appendChild(lBody);
    lWrap.appendChild(lTbl);
    panelLedger.appendChild(lWrap);

    root.appendChild(panelLedger);
  },

  _switchStockSubTab: function(tab) {
    this.stockSubTab = tab;
    const isOv = tab === 'overview';
    const pOv = document.getElementById('inv-panel-overview');
    const pLd = document.getElementById('inv-panel-ledger');
    const bOv = document.getElementById('btn-inv-sub-overview');
    const bLd = document.getElementById('btn-inv-sub-ledger');
    if (pOv) pOv.style.display = isOv ? 'block' : 'none';
    if (pLd) pLd.style.display = isOv ? 'none' : 'block';
    if (bOv) bOv.classList.toggle('active', isOv);
    if (bLd) bLd.classList.toggle('active', !isOv);
  },

  _renderStockKpis: function() {
    const row = document.getElementById('inv-kpi-row');
    if (!row) return;
    row.textContent = '';

    const k = this.kpis || {
      totalSkus: 0, totalPhysical: 0, totalReserved: 0, totalAvailable: 0,
      lowStockCount: 0, outOfStockCount: 0, overReservedCount: 0
    };

    const makeCard = (label, valText, subText, filterTarget, isAlert) => {
      const box = document.createElement('div');
      box.className = 'inv-kpi-box' + (isAlert ? ' alert-card' : '');
      const lEl = document.createElement('div');
      lEl.className = 'inv-kpi-label';
      lEl.textContent = label;
      const vEl = document.createElement('div');
      vEl.className = 'inv-kpi-val';
      vEl.textContent = valText;
      const sEl = document.createElement('div');
      sEl.className = 'inv-kpi-sub';
      sEl.textContent = subText;
      box.appendChild(lEl);
      box.appendChild(vEl);
      box.appendChild(sEl);

      box.addEventListener('click', () => {
        this._switchStockSubTab('overview');
        this.stockFilter = filterTarget;
        this.stockPage = 1;
        const sel = document.getElementById('inv-stock-filter');
        if (sel) sel.value = filterTarget;
        this._renderStockOverviewTable();
      });
      return box;
    };

    const alertTotal = (k.lowStockCount || 0) + (k.outOfStockCount || 0);
    row.appendChild(makeCard('📦 實體庫存總件數', `${Number(k.totalPhysical || 0).toLocaleString()} 件`, `全館共 ${k.totalSkus || 0} 個商品 SKU`, 'ALL', false));
    row.appendChild(makeCard('🔒 倉庫訂單預扣中', `${Number(k.totalReserved || 0).toLocaleString()} 件`, '點擊只看有預扣品項', 'RESERVED', false));
    row.appendChild(makeCard('✅ 總可用庫存（可售）', `${Number(k.totalAvailable || 0).toLocaleString()} 件`, '實體 − 預扣，嚴禁負數', 'OK', false));
    row.appendChild(makeCard(
      '⚠️ 補貨與缺貨預警',
      `${alertTotal} 項`,
      `低庫存 ${k.lowStockCount || 0} ｜ 缺貨 ${k.outOfStockCount || 0}${k.overReservedCount > 0 ? ' ｜ 預扣超額 ' + k.overReservedCount : ''}`,
      'ALERT',
      alertTotal > 0
    ));
  },

  _renderStockTableError: function(msg) {
    const tbody = document.getElementById('inv-stock-tbody');
    if (!tbody) return;
    tbody.textContent = '';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 7;
    td.className = 'empty-cell';
    td.style.color = '#dc2626';
    td.textContent = msg;
    tr.appendChild(td);
    tbody.appendChild(tr);
  },

  _renderStockOverviewTable: function() {
    const tbody = document.getElementById('inv-stock-tbody');
    const pill = document.getElementById('inv-stock-count-pill');
    if (!tbody) return;

    const kw = String(this.stockSearch || '').trim().toLowerCase();
    const kwNorm = this._normalizeCode(this.stockSearch).toLowerCase();
    const f = this.stockFilter;

    const filtered = this.items.filter(it => {
      if (f === 'ALERT' && it.stockAlert === 'OK') return false;
      if (f === 'OUT' && it.stockAlert !== 'OUT' && it.stockAlert !== 'OVER_RESERVED') return false;
      if (f === 'LOW' && it.stockAlert !== 'LOW') return false;
      if (f === 'RESERVED' && it.reserved <= 0) return false;
      if (f === 'OK' && it.stockAlert !== 'OK') return false;

      if (kw) {
        const hit = String(it.id || '').toLowerCase().includes(kw) ||
          (kwNorm && String(it.normId || '').toLowerCase().includes(kwNorm)) ||
          String(it.name || '').toLowerCase().includes(kw) ||
          String(it.supplier || '').toLowerCase().includes(kw);
        if (!hit) return false;
      }
      return true;
    });

    // 預警嚴重程度優先置頂：預扣超額 -> 缺貨 -> 低庫存 -> 有預扣 -> 一般
    const alertRank = it => {
      if (it.stockAlert === 'OVER_RESERVED') return 0;
      if (it.stockAlert === 'OUT') return 1;
      if (it.stockAlert === 'LOW') return 2;
      if (it.reserved > 0) return 3;
      return 4;
    };
    filtered.sort((a, b) => {
      const diff = alertRank(a) - alertRank(b);
      if (diff !== 0) return diff;
      return String(a.id).localeCompare(String(b.id));
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / this.PAGE_SIZE));
    if (this.stockPage > totalPages) this.stockPage = totalPages;

    const startIdx = (this.stockPage - 1) * this.PAGE_SIZE;
    const pageRows = filtered.slice(startIdx, startIdx + this.PAGE_SIZE);

    if (pill) pill.textContent = `符合 ${total} 項商品`;
    tbody.textContent = '';

    if (pageRows.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.className = 'empty-cell';
      td.textContent = this.loaded ? '沒有符合篩選條件的商品' : '正在載入多維庫存資料...';
      tr.appendChild(td);
      tbody.appendChild(tr);
      this._renderStockPagination(0, 1);
      return;
    }

    pageRows.forEach(it => {
      const tr = document.createElement('tr');

      // 1. 商品編號與警戒標籤
      const tdId = document.createElement('td');
      const strongId = document.createElement('strong');
      strongId.textContent = it.id;
      tdId.appendChild(strongId);

      const alertWrap = document.createElement('div');
      alertWrap.style.marginTop = '3px';
      const badge = document.createElement('span');
      if (it.stockAlert === 'OVER_RESERVED') {
        badge.className = 'pill inv-badge-over';
        badge.textContent = '🚨 預扣超額';
      } else if (it.stockAlert === 'OUT') {
        badge.className = 'pill inv-badge-over';
        badge.textContent = '🔴 缺貨 (0)';
      } else if (it.stockAlert === 'LOW') {
        badge.className = 'pill pill-wait';
        badge.textContent = '🟡 低庫存';
      } else {
        badge.className = 'pill pill-ok';
        badge.textContent = '正常';
      }
      alertWrap.appendChild(badge);
      tdId.appendChild(alertWrap);

      // 2. 品名與供應商
      const tdName = document.createElement('td');
      const nameDiv = document.createElement('div');
      nameDiv.textContent = it.name || '（未命名）';
      tdName.appendChild(nameDiv);
      if (it.supplier) {
        const supDiv = document.createElement('div');
        supDiv.style.cssText = 'font-size:11.5px; color:#64748b; margin-top:2px;';
        supDiv.textContent = '供應商：' + it.supplier;
        tdName.appendChild(supDiv);
      }

      // 3. 實體庫存
      const tdPhys = document.createElement('td');
      const physStrong = document.createElement('strong');
      physStrong.textContent = String(it.physical);
      tdPhys.appendChild(physStrong);

      // 4. 預扣數量
      const tdResv = document.createElement('td');
      const resvSpan = document.createElement('span');
      resvSpan.textContent = String(it.reserved);
      if (it.reserved > 0) {
        resvSpan.className = 'pill pill-new';
        resvSpan.textContent = '🔒 ' + it.reserved;
      } else {
        resvSpan.style.color = '#94a3b8';
      }
      tdResv.appendChild(resvSpan);

      // 5. 可用庫存 + 安全線
      const tdAvail = document.createElement('td');
      const availStrong = document.createElement('strong');
      availStrong.textContent = String(it.available);
      availStrong.style.color = it.available <= 0 ? '#dc2626' : (it.available <= it.safetyStock ? '#d97706' : '#15803d');
      const safeSmall = document.createElement('div');
      safeSmall.style.cssText = 'font-size:11px; color:#64748b;';
      safeSmall.textContent = `安全線：${it.safetyStock}`;
      tdAvail.appendChild(availStrong);
      tdAvail.appendChild(safeSmall);

      // 6. 零售 / 進價 / 批價 A·B·C
      const tdPrice = document.createElement('td');
      const pLine1 = document.createElement('div');
      pLine1.className = 'inv-price-line';
      pLine1.textContent = `定價 ${this._fmtMoney(it.price)} ｜ 進價 ${this._fmtMoney(it.lastCost)}`;
      const pLine2 = document.createElement('div');
      pLine2.className = 'inv-price-line';
      pLine2.textContent = `批價 A:${this._fmtMoney(it.wholesaleA)} / B:${this._fmtMoney(it.wholesaleB)} / C:${this._fmtMoney(it.wholesaleC)}`;
      tdPrice.appendChild(pLine1);
      tdPrice.appendChild(pLine2);

      // 7. 操作按鈕
      const tdAct = document.createElement('td');
      tdAct.style.whiteSpace = 'nowrap';

      const btnEdit = document.createElement('button');
      btnEdit.type = 'button';
      btnEdit.className = 'btn btn-outline btn-xs';
      btnEdit.textContent = '⚙️ 批價/安全線';
      btnEdit.style.marginRight = '4px';
      btnEdit.addEventListener('click', () => this.openSettingsModal(it));

      const btnIn = document.createElement('button');
      btnIn.type = 'button';
      btnIn.className = 'btn btn-success btn-xs';
      btnIn.textContent = '＋進貨';
      btnIn.style.marginRight = '4px';
      btnIn.addEventListener('click', () => {
        this._addItemToPurchaseDraft(it, 1);
        this._switchOpsSubTab('purchase');
        AdminCore.activateTab('tab-inv-ops');
      });

      const btnLog = document.createElement('button');
      btnLog.type = 'button';
      btnLog.className = 'btn btn-info btn-xs';
      btnLog.textContent = '📋 流水';
      btnLog.addEventListener('click', () => {
        this._switchStockSubTab('ledger');
        const inp = document.getElementById('inv-ledger-sku');
        if (inp) inp.value = it.id;
        this.ledgerSkuFilter = it.id;
        this.queryStockLedgerFromServer();
      });

      tdAct.appendChild(btnEdit);
      tdAct.appendChild(btnIn);
      tdAct.appendChild(btnLog);

      tr.appendChild(tdId);
      tr.appendChild(tdName);
      tr.appendChild(tdPhys);
      tr.appendChild(tdResv);
      tr.appendChild(tdAvail);
      tr.appendChild(tdPrice);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });

    this._renderStockPagination(total, totalPages);
  },

  _renderStockPagination: function(totalItems, totalPages) {
    const bar = document.getElementById('inv-stock-pagination');
    if (!bar) return;
    bar.textContent = '';

    const infoSpan = document.createElement('span');
    if (totalItems === 0) {
      infoSpan.textContent = '共 0 項商品';
      bar.appendChild(infoSpan);
      return;
    }

    const start = (this.stockPage - 1) * this.PAGE_SIZE + 1;
    const end = Math.min(totalItems, this.stockPage * this.PAGE_SIZE);
    infoSpan.textContent = `顯示第 ${start}～${end} 項，共 ${totalItems} 項（第 ${this.stockPage} / ${totalPages} 頁）`;

    const grp = document.createElement('div');
    grp.className = 'toolbar-group';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'btn btn-outline';
    prevBtn.textContent = '← 上一頁';
    prevBtn.disabled = this.stockPage <= 1;
    prevBtn.addEventListener('click', () => { this.stockPage--; this._renderStockOverviewTable(); });

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'btn btn-outline';
    nextBtn.textContent = '下一頁 →';
    nextBtn.disabled = this.stockPage >= totalPages;
    nextBtn.addEventListener('click', () => { this.stockPage++; this._renderStockOverviewTable(); });

    grp.appendChild(prevBtn);
    grp.appendChild(nextBtn);
    bar.appendChild(infoSpan);
    bar.appendChild(grp);
  },

  exportLowStockCsv: function() {
    const lowItems = this.items.filter(it => it.stockAlert !== 'OK');
    if (lowItems.length === 0) {
      alert('✅ 目前全館所有商品可用庫存皆高於安全警戒線，暫無需補貨品項！');
      return;
    }

    const headers = ['商品編號', '商品名稱', '警戒狀態', '預設供應商', '實體庫存', '預扣數量', '可用庫存', '安全庫存', '建議補貨下限', '最近進價'];
    const lines = [headers.map(h => this._sanitizeCsvCell(h)).join(',')];

    lowItems.forEach(it => {
      const suggestQty = Math.max(1, (it.safetyStock * 2) - it.available);
      const alertLabel = it.stockAlert === 'OVER_RESERVED' ? '預扣超額' : (it.stockAlert === 'OUT' ? '缺貨' : '低庫存');
      const row = [
        it.id, it.name, alertLabel, it.supplier || '', it.physical, it.reserved,
        it.available, it.safetyStock, suggestQty, it.lastCost !== '' ? it.lastCost : ''
      ];
      lines.push(row.map(v => this._sanitizeCsvCell(v)).join(','));
    });

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const today = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `MEYA_低庫存補貨建議_${today}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },

  queryStockLedgerFromServer: async function() {
    const btn = document.getElementById('btn-inv-query-ledger');
    const skuInp = document.getElementById('inv-ledger-sku');
    const typeSel = document.getElementById('inv-ledger-type');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 查詢中...'; }

    try {
      const json = await AdminCore.apiPost('getStockLedger', {
        productId: skuInp ? skuInp.value.trim() : '',
        type: typeSel ? typeSel.value : 'ALL',
        limit: 250
      });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      this.recentLedger = (json.data && Array.isArray(json.data.items)) ? json.data.items : [];
      this._renderLedgerTable();
    } catch (err) {
      alert('❌ 查詢流水帳失敗：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '🔍 雲端深度查詢（最新 250 筆）'; }
    }
  },

  _renderLedgerTable: function() {
    const tbody = document.getElementById('inv-ledger-tbody');
    if (!tbody) return;
    tbody.textContent = '';

    const skuFilter = this._normalizeCode(this.ledgerSkuFilter);
    const typeFilter = this.ledgerTypeFilter || 'ALL';

    const list = this.recentLedger.filter(r => {
      if (skuFilter && this._normalizeCode(r['商品編號']).indexOf(skuFilter) === -1) return false;
      if (typeFilter !== 'ALL' && String(r['異動類型'] || '').trim() !== typeFilter) return false;
      return true;
    });

    if (list.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.className = 'empty-cell';
      td.textContent = '尚無符合條件之庫存異動流水紀錄';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    list.forEach(r => {
      const tr = document.createElement('tr');

      const tdTime = document.createElement('td');
      const tMain = document.createElement('div');
      tMain.textContent = String(r['異動時間'] || '');
      const tSub = document.createElement('div');
      tSub.style.cssText = 'font-size:11px; color:#94a3b8;';
      tSub.textContent = String(r['流水號'] || '');
      tdTime.appendChild(tMain);
      tdTime.appendChild(tSub);

      const tdType = document.createElement('td');
      const typePill = document.createElement('span');
      const typeStr = String(r['異動類型'] || '');
      typePill.className = 'pill ' + (typeStr.includes('入庫') || typeStr.includes('盤盈') || typeStr.includes('回補') ? 'pill-ok' : (typeStr.includes('預扣') ? 'pill-new' : 'pill-wait'));
      typePill.textContent = typeStr;
      const refDiv = document.createElement('div');
      refDiv.style.cssText = 'font-size:11px; color:#64748b; margin-top:2px;';
      refDiv.textContent = String(r['來源單號'] || '');
      tdType.appendChild(typePill);
      tdType.appendChild(refDiv);

      const tdProd = document.createElement('td');
      const pId = document.createElement('strong');
      pId.textContent = String(r['商品編號'] || '');
      const pName = document.createElement('div');
      pName.style.cssText = 'font-size:12px; color:#475569;';
      pName.textContent = String(r['商品名稱'] || '');
      tdProd.appendChild(pId);
      tdProd.appendChild(pName);

      const makeDeltaTd = val => {
        const td = document.createElement('td');
        const n = Number(val) || 0;
        td.className = n > 0 ? 'inv-num-pos' : (n < 0 ? 'inv-num-neg' : 'inv-num-zero');
        td.textContent = n > 0 ? ('+' + n) : String(n);
        return td;
      };

      const tdSnap = document.createElement('td');
      tdSnap.style.whiteSpace = 'nowrap';
      tdSnap.textContent = `實體 ${r['異動後實體'] ?? 0} ／ 預扣 ${r['異動後預扣'] ?? 0} ／ 可用 ${r['異動後可用'] ?? 0}`;

      const tdNote = document.createElement('td');
      const opDiv = document.createElement('div');
      opDiv.style.cssText = 'font-size:12px; font-weight:600; color:#334155;';
      opDiv.textContent = String(r['操作人員'] || '');
      const noteDiv = document.createElement('div');
      noteDiv.style.cssText = 'font-size:11.5px; color:#64748b;';
      noteDiv.textContent = String(r['備註'] || '');
      tdNote.appendChild(opDiv);
      if (noteDiv.textContent) tdNote.appendChild(noteDiv);

      tr.appendChild(tdTime);
      tr.appendChild(tdType);
      tr.appendChild(tdProd);
      tr.appendChild(makeDeltaTd(r['實體變動']));
      tr.appendChild(makeDeltaTd(r['預扣變動']));
      tr.appendChild(tdSnap);
      tr.appendChild(tdNote);
      tbody.appendChild(tr);
    });
  },

  // ================= 3. 參數與批價編修彈窗（嚴禁修改庫存數量） =================

  _ensureSettingsModal: function() {
    if (document.getElementById('inv-settings-modal')) return;

    const overlay = document.createElement('div');
    overlay.id = 'inv-settings-modal';
    overlay.className = 'modal-overlay';

    const box = document.createElement('div');
    box.className = 'modal-box';
    box.style.maxWidth = '560px';

    const head = document.createElement('div');
    head.className = 'modal-head';
    const headTitle = document.createElement('span');
    headTitle.id = 'inv-set-modal-title';
    headTitle.textContent = '⚙️ 設定安全庫存、供應商與經銷批價';
    const closeX = document.createElement('button');
    closeX.type = 'button';
    closeX.className = 'btn btn-icon-close';
    closeX.textContent = '✕';
    closeX.addEventListener('click', () => this.closeSettingsModal());
    head.appendChild(headTitle);
    head.appendChild(closeX);

    const body = document.createElement('div');
    body.className = 'edit-modal-body';
    body.style.padding = '18px 20px';

    const readOnlyBanner = document.createElement('div');
    readOnlyBanner.id = 'inv-set-readonly-stock';
    readOnlyBanner.style.cssText = 'background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; padding:10px 12px; font-size:12.5px; color:#334155; margin-bottom:14px; line-height:1.6;';
    body.appendChild(readOnlyBanner);

    const grid = document.createElement('div');
    grid.className = 'edit-fields-grid';

    const makeField = (id, label, type, placeholder, fullSpan) => {
      const wrap = document.createElement('div');
      wrap.className = 'edit-field-item' + (fullSpan ? ' full-span' : '');
      const lbl = document.createElement('label');
      lbl.setAttribute('for', id);
      lbl.textContent = label;
      const inp = document.createElement('input');
      inp.type = type;
      inp.id = id;
      inp.className = 'input-ctrl';
      inp.placeholder = placeholder;
      if (type === 'number') { inp.min = '0'; inp.step = 'any'; }
      wrap.appendChild(lbl);
      wrap.appendChild(inp);
      return wrap;
    };

    grid.appendChild(makeField('inv-set-safety', '安全庫存警戒值（低於等於此數自動預警）', 'number', '預設 3'));
    grid.appendChild(makeField('inv-set-cost', '最近進價（內部成本・前台絕不外洩）', 'number', '留空不變更'));
    grid.appendChild(makeField('inv-set-supplier', '預設供應商名稱', 'text', '例：韓國東大門飾品批發商', true));
    grid.appendChild(makeField('inv-set-wa', '批價 A（初階經銷適用）', 'number', '留空依折扣'));
    grid.appendChild(makeField('inv-set-wb', '批價 B（進階經銷適用）', 'number', '留空依折扣'));
    grid.appendChild(makeField('inv-set-wc', '批價 C（VIP 經銷適用）', 'number', '留空依折扣'));
    body.appendChild(grid);

    const foot = document.createElement('div');
    foot.className = 'modal-foot';
    const hint = document.createElement('span');
    hint.style.cssText = 'font-size:12px; color:#64748b;';
    hint.textContent = '庫存數量請走「進貨入庫」或「盤點作業」以留下完整稽核流水';
    const tools = document.createElement('div');
    tools.className = 'toolbar-group';

    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'btn btn-outline';
    btnCancel.textContent = '取消';
    btnCancel.addEventListener('click', () => this.closeSettingsModal());

    const btnSave = document.createElement('button');
    btnSave.type = 'button';
    btnSave.id = 'btn-inv-save-settings';
    btnSave.className = 'btn btn-success';
    btnSave.textContent = '💾 儲存參數';
    btnSave.addEventListener('click', () => this.saveSettingsModal());

    tools.appendChild(btnCancel);
    tools.appendChild(btnSave);
    foot.appendChild(hint);
    foot.appendChild(tools);

    box.appendChild(head);
    box.appendChild(body);
    box.appendChild(foot);
    overlay.appendChild(box);
    overlay.addEventListener('click', e => { if (e.target === overlay) this.closeSettingsModal(); });
    document.body.appendChild(overlay);
  },

  openSettingsModal: function(item) {
    this.editingItem = item;
    const titleEl = document.getElementById('inv-set-modal-title');
    const bannerEl = document.getElementById('inv-set-readonly-stock');
    if (titleEl) titleEl.textContent = `⚙️ 補貨與批價設定：[${item.id}] ${item.name}`;
    if (bannerEl) {
      bannerEl.textContent = `目前庫存快照：實體 ${item.physical} 件 ｜ 預扣 ${item.reserved} 件 ｜ 可用 ${item.available} 件 ｜ 零售定價 ${this._fmtMoney(item.price)}`;
    }
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = (v === '' || v === null || v === undefined) ? '' : String(v); };
    setVal('inv-set-safety', item.safetyStock);
    setVal('inv-set-cost', item.lastCost);
    setVal('inv-set-supplier', item.supplier);
    setVal('inv-set-wa', item.wholesaleA);
    setVal('inv-set-wb', item.wholesaleB);
    setVal('inv-set-wc', item.wholesaleC);

    const modal = document.getElementById('inv-settings-modal');
    if (modal) modal.classList.add('open');
  },

  closeSettingsModal: function() {
    this.editingItem = null;
    const modal = document.getElementById('inv-settings-modal');
    if (modal) modal.classList.remove('open');
  },

  saveSettingsModal: async function() {
    if (!this.editingItem) return;
    const btn = document.getElementById('btn-inv-save-settings');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 寫入中...'; }

    const getVal = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
    try {
      const json = await AdminCore.apiPost('updateStockSettings', {
        productId: this.editingItem.id,
        safetyStock: getVal('inv-set-safety'),
        supplier: getVal('inv-set-supplier'),
        lastCost: getVal('inv-set-cost'),
        wholesaleA: getVal('inv-set-wa'),
        wholesaleB: getVal('inv-set-wb'),
        wholesaleC: getVal('inv-set-wc')
      });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      this.closeSettingsModal();
      await this.loadOverview();
    } catch (err) {
      alert('❌ 儲存失敗：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '💾 儲存參數'; }
    }
  },

  // ================= 4. 分頁二：進貨入庫單與實地盤點作業 (`tab-inv-ops`) =================

  _renderOpsRootScaffold: function() {
    const root = document.getElementById('inv-ops-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';

    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '進貨入庫單（連動 QR 標籤）與實地盤點盈虧校準';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '全程支援 2D 掃描器連刷（自動轉大寫英數、免疫中文輸入法）或輸入關鍵字挑選商品，存檔強制鎖定並寫入異動流水帳。';
    titleWrap.appendChild(h3);
    titleWrap.appendChild(desc);

    const btnReload = document.createElement('button');
    btnReload.type = 'button';
    btnReload.id = 'btn-inv-reload-ops';
    btnReload.className = 'btn btn-outline';
    btnReload.textContent = '🔄 同步進銷存';
    btnReload.addEventListener('click', () => this.loadOverview());

    head.appendChild(titleWrap);
    head.appendChild(btnReload);
    root.appendChild(head);

    // 子分頁切換列
    const subTabs = document.createElement('div');
    subTabs.className = 'inv-subtabs';

    const btnPur = document.createElement('button');
    btnPur.type = 'button';
    btnPur.id = 'btn-ops-sub-purchase';
    btnPur.className = 'inv-subtab-btn active';
    btnPur.textContent = '📥 供應商進貨入庫單';
    btnPur.addEventListener('click', () => this._switchOpsSubTab('purchase'));

    const btnSt = document.createElement('button');
    btnSt.type = 'button';
    btnSt.id = 'btn-ops-sub-stocktake';
    btnSt.className = 'inv-subtab-btn';
    btnSt.textContent = '📋 QR 掃碼實地盤點校準';
    btnSt.addEventListener('click', () => this._switchOpsSubTab('stocktake'));

    subTabs.appendChild(btnPur);
    subTabs.appendChild(btnSt);
    root.appendChild(subTabs);

    root.appendChild(this._buildPurchasePanel());
    root.appendChild(this._buildStocktakePanel());
  },

  _switchOpsSubTab: function(tab) {
    this.opsSubTab = tab;
    const isPur = tab === 'purchase';
    const pPur = document.getElementById('ops-panel-purchase');
    const pSt = document.getElementById('ops-panel-stocktake');
    const bPur = document.getElementById('btn-ops-sub-purchase');
    const bSt = document.getElementById('btn-ops-sub-stocktake');
    if (pPur) pPur.style.display = isPur ? 'block' : 'none';
    if (pSt) pSt.style.display = isPur ? 'none' : 'block';
    if (bPur) bPur.classList.toggle('active', isPur);
    if (bSt) bSt.classList.toggle('active', !isPur);
  },

  _buildPurchasePanel: function() {
    const panel = document.createElement('div');
    panel.id = 'ops-panel-purchase';

    // 單據表頭欄位
    const metaGrid = document.createElement('div');
    metaGrid.style.cssText = 'display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:10px; margin-bottom:12px;';

    const supWrap = document.createElement('div');
    const supLbl = document.createElement('label');
    supLbl.className = 'field-label';
    supLbl.textContent = '供應商名稱（選填，將同步紀錄於主檔預設供應商）';
    const supInp = document.createElement('input');
    supInp.type = 'text';
    supInp.id = 'po-supplier-input';
    supInp.className = 'input-ctrl full-width';
    supInp.placeholder = '例：首爾東大門 12 月新貨批次';
    supWrap.appendChild(supLbl);
    supWrap.appendChild(supInp);

    const noteWrap = document.createElement('div');
    const noteLbl = document.createElement('label');
    noteLbl.className = 'field-label';
    noteLbl.textContent = '進貨單備註 / 批號';
    const noteInp = document.createElement('input');
    noteInp.type = 'text';
    noteInp.id = 'po-note-input';
    noteInp.className = 'input-ctrl full-width';
    noteInp.placeholder = '例：箱號 #A03、空運到貨';
    noteWrap.appendChild(noteLbl);
    noteWrap.appendChild(noteInp);

    metaGrid.appendChild(supWrap);
    metaGrid.appendChild(noteWrap);
    panel.appendChild(metaGrid);

    // 掃碼／關鍵字加入列
    const addBar = document.createElement('div');
    addBar.className = 'toolbar-group';
    addBar.style.cssText = 'margin-bottom:12px; gap:8px; align-items:flex-start; flex-wrap:wrap;';

    const acWrap = document.createElement('div');
    acWrap.className = 'inv-autocomplete-wrap';
    const scanInp = document.createElement('input');
    scanInp.type = 'text';
    scanInp.id = 'po-scan-input';
    scanInp.className = 'input-ctrl full-width';
    scanInp.placeholder = '📷 刷入商品 QR Code（Enter 立即 +1）或輸入關鍵字挑選商品...';
    const acList = document.createElement('div');
    acList.id = 'po-ac-list';
    acList.className = 'inv-autocomplete-list';
    acWrap.appendChild(scanInp);
    acWrap.appendChild(acList);

    const qtyInp = document.createElement('input');
    qtyInp.type = 'number';
    qtyInp.id = 'po-quick-qty';
    qtyInp.className = 'input-ctrl';
    qtyInp.min = '1';
    qtyInp.value = '1';
    qtyInp.style.width = '78px';
    qtyInp.title = '預設加入數量';

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-primary';
    addBtn.textContent = '＋ 加入進貨明細';

    const handlePoEnter = rawVal => {
      const qVal = Math.max(1, parseInt(qtyInp.value, 10) || 1);
      const exact = this._findItemByQuery(rawVal);
      if (exact) {
        this._addItemToPurchaseDraft(exact, qVal);
        scanInp.value = '';
        acList.classList.remove('open');
        if (window.ScannerEngine) ScannerEngine.feedback('ok');
        return;
      }
      const list = this._searchMatchingItems(rawVal, 10);
      if (list.length === 1) {
        this._addItemToPurchaseDraft(list[0], qVal);
        scanInp.value = '';
        acList.classList.remove('open');
      } else if (list.length === 0) {
        if (window.ScannerEngine) ScannerEngine.feedback('error');
        alert(`查無商品「${rawVal}」，請先於商品主檔建檔後再進貨。`);
      }
    };

    this._bindHybridScanInput(scanInp, handlePoEnter, val => {
      this._renderAutocomplete(acList, val, item => {
        const qVal = Math.max(1, parseInt(qtyInp.value, 10) || 1);
        this._addItemToPurchaseDraft(item, qVal);
        scanInp.value = '';
        acList.classList.remove('open');
        scanInp.focus();
      });
    });
    addBtn.addEventListener('click', () => {
      if (scanInp.value.trim()) handlePoEnter(scanInp.value.trim());
    });

    addBar.appendChild(acWrap);
    addBar.appendChild(qtyInp);
    addBar.appendChild(addBtn);
    panel.appendChild(addBar);

    // 進貨草稿表
    const tblWrap = document.createElement('div');
    tblWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號 / 品名', '目前實體 / 可用', '本次入庫數量', '單位進價 (NT$)', '小計', '移除'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    tbl.appendChild(thead);
    const tbody = document.createElement('tbody');
    tbody.id = 'po-draft-tbody';
    tbl.appendChild(tbody);
    tblWrap.appendChild(tbl);
    panel.appendChild(tblWrap);

    // 進貨結算與送出列
    const sumBar = document.createElement('div');
    sumBar.className = 'inv-summary-bar';

    const leftBox = document.createElement('div');
    const lblChk = document.createElement('label');
    lblChk.className = 'checkbox-label';
    lblChk.style.marginBottom = '4px';
    const chkQr = document.createElement('input');
    chkQr.type = 'checkbox';
    chkQr.id = 'po-send-qr-chk';
    chkQr.checked = true;
    lblChk.appendChild(chkQr);
    lblChk.appendChild(document.createTextNode('🏷️ 入庫完成後同步送入「二維碼標籤待印清單」'));

    const sumText = document.createElement('div');
    sumText.id = 'po-summary-text';
    sumText.style.cssText = 'font-size:13px; color:#334155; font-weight:600;';
    sumText.textContent = '目前進貨明細：0 項，共 0 件，預估總進貨金額 NT$ 0';
    leftBox.appendChild(lblChk);
    leftBox.appendChild(sumText);

    const rightBox = document.createElement('div');
    rightBox.className = 'toolbar-group';
    rightBox.style.gap = '8px';

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-outline';
    clearBtn.textContent = '🧹 清空草稿';
    clearBtn.addEventListener('click', () => {
      this.purchaseDraft = [];
      this._renderPurchaseDraft();
    });

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.id = 'btn-po-submit';
    submitBtn.className = 'btn btn-success';
    submitBtn.disabled = true;
    submitBtn.textContent = '✅ 確認進貨入庫';
    submitBtn.addEventListener('click', () => this.submitPurchaseInbound());

    rightBox.appendChild(clearBtn);
    rightBox.appendChild(submitBtn);
    sumBar.appendChild(leftBox);
    sumBar.appendChild(rightBox);
    panel.appendChild(sumBar);

    // 近期進貨紀錄
    const histBlock = document.createElement('div');
    histBlock.className = 'inv-history-block';
    const histTitle = document.createElement('strong');
    histTitle.className = 'sub-title';
    histTitle.textContent = '📦 近期進貨入庫紀錄（最新 50 筆）';
    const histWrap = document.createElement('div');
    histWrap.className = 'table-wrap scroll-box-md';
    const histTbl = document.createElement('table');
    const histHead = document.createElement('thead');
    const hhTr = document.createElement('tr');
    ['入庫時間 / 單號', '供應商', '商品編號 / 品名', '入庫數', '單位進價 / 小計', '待印QR / 操作人'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      hhTr.appendChild(th);
    });
    histHead.appendChild(hhTr);
    histTbl.appendChild(histHead);
    const histBody = document.createElement('tbody');
    histBody.id = 'po-history-tbody';
    histTbl.appendChild(histBody);
    histWrap.appendChild(histTbl);
    histBlock.appendChild(histTitle);
    histBlock.appendChild(histWrap);
    panel.appendChild(histBlock);

    return panel;
  },

  _buildStocktakePanel: function() {
    const panel = document.createElement('div');
    panel.id = 'ops-panel-stocktake';
    panel.style.display = 'none';

    const topRow = document.createElement('div');
    topRow.className = 'toolbar-group';
    topRow.style.cssText = 'justify-content:space-between; margin-bottom:12px; gap:10px; flex-wrap:wrap;';

    // 盤點掃碼模式切換
    const modeWrap = document.createElement('div');
    modeWrap.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';
    const modeLbl = document.createElement('span');
    modeLbl.style.cssText = 'font-size:12.5px; font-weight:600; color:#475569;';
    modeLbl.textContent = '掃碼模式：';

    const modeGroup = document.createElement('div');
    modeGroup.className = 'inv-mode-toggle';

    const btnScanAdd = document.createElement('button');
    btnScanAdd.type = 'button';
    btnScanAdd.id = 'btn-st-mode-add';
    btnScanAdd.className = 'active';
    btnScanAdd.textContent = '📷 連刷累加（掃 1 次實盤 +1）';
    btnScanAdd.addEventListener('click', () => this._setStocktakeMode('scan_add'));

    const btnManualSet = document.createElement('button');
    btnManualSet.type = 'button';
    btnManualSet.id = 'btn-st-mode-set';
    btnManualSet.textContent = '✏️ 查碼手填（帶入系統數微調）';
    btnManualSet.addEventListener('click', () => this._setStocktakeMode('manual_set'));

    modeGroup.appendChild(btnScanAdd);
    modeGroup.appendChild(btnManualSet);
    modeWrap.appendChild(modeLbl);
    modeWrap.appendChild(modeGroup);

    const noteInp = document.createElement('input');
    noteInp.type = 'text';
    noteInp.id = 'st-batch-note';
    noteInp.className = 'input-ctrl';
    noteInp.style.minWidth = '220px';
    noteInp.placeholder = '盤點批次備註（例：12 月份常態盤點）';

    topRow.appendChild(modeWrap);
    topRow.appendChild(noteInp);
    panel.appendChild(topRow);

    // 盤點掃碼搜尋列
    const scanBar = document.createElement('div');
    scanBar.className = 'toolbar-group';
    scanBar.style.cssText = 'margin-bottom:12px; gap:8px; align-items:flex-start; flex-wrap:wrap;';

    const acWrap = document.createElement('div');
    acWrap.className = 'inv-autocomplete-wrap';
    const scanInp = document.createElement('input');
    scanInp.type = 'text';
    scanInp.id = 'st-scan-input';
    scanInp.className = 'input-ctrl full-width';
    scanInp.placeholder = '📷 刷入架上商品 QR Code 進行實盤點數（或輸入編號／關鍵字）...';
    const acList = document.createElement('div');
    acList.id = 'st-ac-list';
    acList.className = 'inv-autocomplete-list';
    acWrap.appendChild(scanInp);
    acWrap.appendChild(acList);

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-primary';
    addBtn.textContent = '＋ 加入盤點';

    const handleStEnter = rawVal => {
      const exact = this._findItemByQuery(rawVal);
      if (exact) {
        this._addItemToStocktakeDraft(exact);
        scanInp.value = '';
        acList.classList.remove('open');
        if (window.ScannerEngine) ScannerEngine.feedback('ok');
        return;
      }
      const list = this._searchMatchingItems(rawVal, 10);
      if (list.length === 1) {
        this._addItemToStocktakeDraft(list[0]);
        scanInp.value = '';
        acList.classList.remove('open');
      } else if (list.length === 0) {
        if (window.ScannerEngine) ScannerEngine.feedback('error');
        alert(`查無商品「${rawVal}」，請確認 QR Code 或商品編號是否已建檔。`);
      }
    };

    this._bindHybridScanInput(scanInp, handleStEnter, val => {
      this._renderAutocomplete(acList, val, item => {
        this._addItemToStocktakeDraft(item);
        scanInp.value = '';
        acList.classList.remove('open');
        scanInp.focus();
      });
    });
    addBtn.addEventListener('click', () => {
      if (scanInp.value.trim()) handleStEnter(scanInp.value.trim());
    });

    scanBar.appendChild(acWrap);
    scanBar.appendChild(addBtn);
    panel.appendChild(scanBar);

    // 盤點草稿表
    const tblWrap = document.createElement('div');
    tblWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號 / 品名', '系統實體', '目前預扣', '實盤數量 (可為 0)', '盈虧差異 / 風險', '單項備註', '移除'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    tbl.appendChild(thead);
    const tbody = document.createElement('tbody');
    tbody.id = 'st-draft-tbody';
    tbl.appendChild(tbody);
    tblWrap.appendChild(tbl);
    panel.appendChild(tblWrap);

    // 盤點結算列
    const sumBar = document.createElement('div');
    sumBar.className = 'inv-summary-bar';

    const sumText = document.createElement('div');
    sumText.id = 'st-summary-text';
    sumText.style.cssText = 'font-size:13px; color:#334155; font-weight:600;';
    sumText.textContent = '目前待校準盤點項目：0 項';

    const rightBox = document.createElement('div');
    rightBox.className = 'toolbar-group';
    rightBox.style.gap = '8px';

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-outline';
    clearBtn.textContent = '🧹 清空盤點清單';
    clearBtn.addEventListener('click', () => {
      this.stocktakeDraft = [];
      this._renderStocktakeDraft();
    });

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.id = 'btn-st-submit';
    submitBtn.className = 'btn btn-success';
    submitBtn.disabled = true;
    submitBtn.textContent = '✅ 確認提交盤點並校準庫存';
    submitBtn.addEventListener('click', () => this.submitStocktakeBatch());

    rightBox.appendChild(clearBtn);
    rightBox.appendChild(submitBtn);
    sumBar.appendChild(sumText);
    sumBar.appendChild(rightBox);
    panel.appendChild(sumBar);

    // 近期盤點紀錄
    const histBlock = document.createElement('div');
    histBlock.className = 'inv-history-block';
    const histTitle = document.createElement('strong');
    histTitle.className = 'sub-title';
    histTitle.textContent = '📋 近期盤點盈虧紀錄（最新 50 筆）';
    const histWrap = document.createElement('div');
    histWrap.className = 'table-wrap scroll-box-md';
    const histTbl = document.createElement('table');
    const histHead = document.createElement('thead');
    const hhTr = document.createElement('tr');
    ['盤點時間 / 單號', '商品編號 / 品名', '盤前系統實體', '實盤數量', '盈虧差異', '盤點人 / 備註'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      hhTr.appendChild(th);
    });
    histHead.appendChild(hhTr);
    histTbl.appendChild(histHead);
    const histBody = document.createElement('tbody');
    histBody.id = 'st-history-tbody';
    histTbl.appendChild(histBody);
    histWrap.appendChild(histTbl);
    histBlock.appendChild(histTitle);
    histBlock.appendChild(histWrap);
    panel.appendChild(histBlock);

    return panel;
  },

  _renderAutocomplete: function(listEl, rawQuery, onPick) {
    if (!listEl) return;
    const matches = this._searchMatchingItems(rawQuery, 12);
    listEl.textContent = '';

    if (matches.length === 0) {
      listEl.classList.remove('open');
      return;
    }

    matches.forEach(it => {
      const row = document.createElement('div');
      row.className = 'inv-ac-item';

      const left = document.createElement('div');
      const idEl = document.createElement('strong');
      idEl.textContent = it.id;
      const nameEl = document.createElement('span');
      nameEl.style.cssText = 'margin-left:8px; color:#334155;';
      nameEl.textContent = it.name;
      left.appendChild(idEl);
      left.appendChild(nameEl);

      const right = document.createElement('span');
      right.style.cssText = 'font-size:11.5px; color:#64748b; white-space:nowrap;';
      right.textContent = `實體 ${it.physical} ｜ 可用 ${it.available}`;

      row.appendChild(left);
      row.appendChild(right);
      row.addEventListener('click', () => onPick(it));
      listEl.appendChild(row);
    });
    listEl.classList.add('open');
  },

  // ================= 5. 進貨入庫草稿操作與送出 =================

  _addItemToPurchaseDraft: function(item, addQty) {
    const qty = Math.max(1, parseInt(addQty, 10) || 1);
    const existing = this.purchaseDraft.find(d => d.normId === item.normId);
    if (existing) {
      existing.qty += qty;
    } else {
      this.purchaseDraft.unshift({
        id: item.id,
        normId: item.normId,
        name: item.name || '',
        qty: qty,
        unitCost: item.lastCost !== '' && Number.isFinite(Number(item.lastCost)) ? Number(item.lastCost) : 0,
        physical: item.physical,
        available: item.available
      });
    }
    this._renderPurchaseDraft();
  },

  _renderPurchaseDraft: function() {
    const tbody = document.getElementById('po-draft-tbody');
    const sumEl = document.getElementById('po-summary-text');
    const submitBtn = document.getElementById('btn-po-submit');
    if (!tbody) return;
    tbody.textContent = '';

    if (this.purchaseDraft.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'empty-cell';
      td.textContent = '尚無進貨明細，請於上方刷入商品 QR Code 或搜尋關鍵字加入';
      tr.appendChild(td);
      tbody.appendChild(tr);
      if (sumEl) sumEl.textContent = '目前進貨明細：0 項，共 0 件，預估總進貨金額 NT$ 0';
      if (submitBtn) submitBtn.disabled = true;
      return;
    }

    let totalQty = 0;
    let totalCost = 0;

    this.purchaseDraft.forEach((d, idx) => {
      const sub = Math.round(d.qty * (Number(d.unitCost) || 0) * 100) / 100;
      totalQty += d.qty;
      totalCost += sub;

      const tr = document.createElement('tr');

      const tdProd = document.createElement('td');
      const strongId = document.createElement('strong');
      strongId.textContent = d.id;
      const nameDiv = document.createElement('div');
      nameDiv.style.cssText = 'font-size:12px; color:#475569;';
      nameDiv.textContent = d.name;
      tdProd.appendChild(strongId);
      tdProd.appendChild(nameDiv);

      const tdNow = document.createElement('td');
      tdNow.textContent = `實體 ${d.physical} ／ 可用 ${d.available}`;

      const tdQty = document.createElement('td');
      const qInp = document.createElement('input');
      qInp.type = 'number';
      qInp.min = '1';
      qInp.className = 'input-ctrl';
      qInp.style.width = '78px';
      qInp.value = String(d.qty);
      qInp.addEventListener('change', () => {
        const v = Math.max(1, parseInt(qInp.value, 10) || 1);
        d.qty = v;
        this._renderPurchaseDraft();
      });
      tdQty.appendChild(qInp);

      const tdCost = document.createElement('td');
      const cInp = document.createElement('input');
      cInp.type = 'number';
      cInp.min = '0';
      cInp.step = 'any';
      cInp.className = 'input-ctrl';
      cInp.style.width = '96px';
      cInp.value = String(d.unitCost);
      cInp.addEventListener('change', () => {
        const n = Number(cInp.value);
        d.unitCost = (Number.isFinite(n) && n >= 0) ? Math.round(n * 100) / 100 : 0;
        this._renderPurchaseDraft();
      });
      tdCost.appendChild(cInp);

      const tdSub = document.createElement('td');
      tdSub.textContent = 'NT$ ' + sub.toLocaleString();

      const tdRm = document.createElement('td');
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn-danger btn-xs';
      rmBtn.textContent = '✕';
      rmBtn.addEventListener('click', () => {
        this.purchaseDraft.splice(idx, 1);
        this._renderPurchaseDraft();
      });
      tdRm.appendChild(rmBtn);

      tr.appendChild(tdProd);
      tr.appendChild(tdNow);
      tr.appendChild(tdQty);
      tr.appendChild(tdCost);
      tr.appendChild(tdSub);
      tr.appendChild(tdRm);
      tbody.appendChild(tr);
    });

    if (sumEl) {
      sumEl.textContent = `目前進貨明細：${this.purchaseDraft.length} 項，總入庫 ${totalQty.toLocaleString()} 件，總成本 NT$ ${Math.round(totalCost).toLocaleString()}`;
    }
    if (submitBtn) submitBtn.disabled = false;
  },

  submitPurchaseInbound: async function() {
    if (this.isSubmittingPurchase || this.purchaseDraft.length === 0) return;

    const supplier = (document.getElementById('po-supplier-input').value || '').trim();
    const note = (document.getElementById('po-note-input').value || '').trim();
    const sendToLabelQueue = Boolean(document.getElementById('po-send-qr-chk').checked);
    const totalQty = this.purchaseDraft.reduce((s, d) => s + d.qty, 0);

    const confirmMsg = [
      `確定要寫入進貨入庫單嗎？`,
      `• 商品項目：${this.purchaseDraft.length} 項（共 +${totalQty} 件實體庫存）`,
      `• 供應商：${supplier || '未填寫'}`,
      `• 同步推送至 QR 標籤待印清單：${sendToLabelQueue ? '是（將自動帶入列印張數）' : '否'}`
    ].join('\n');
    if (!confirm(confirmMsg)) return;

    this.isSubmittingPurchase = true;
    const btn = document.getElementById('btn-po-submit');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 鎖定寫入入庫單中...'; }

    try {
      const json = await AdminCore.apiPost('recordPurchaseInbound', {
        supplier: supplier,
        note: note,
        sendToLabelQueue: sendToLabelQueue,
        items: this.purchaseDraft.map(d => ({
          productId: d.id,
          qty: d.qty,
          unitCost: d.unitCost
        }))
      });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }

      const d = json.data || {};
      const lines = [
        `✅ 進貨入庫完成！單號：${d.purchaseId || ''}`,
        `• 共入庫 ${d.skuCount || 0} 項商品，累計 +${d.totalQty || 0} 件實體庫存`,
        `• 總進貨成本：NT$ ${Number(d.totalCost || 0).toLocaleString()}`
      ];
      if (d.labelQueueMessage) lines.push('• ' + d.labelQueueMessage);
      alert(lines.join('\n'));

      this.purchaseDraft = [];
      document.getElementById('po-note-input').value = '';
      this._renderPurchaseDraft();
      await this.loadOverview();

      // 若已推送至 QR 標籤待印庫，順手同步標籤模組徽章與清單
      if (d.labelQueuePushed && window.AdminLabels && typeof AdminLabels.refreshQueueFromServer === 'function') {
        AdminLabels.refreshQueueFromServer();
      }
    } catch (err) {
      alert('❌ 進貨入庫失敗：' + err.message);
    } finally {
      this.isSubmittingPurchase = false;
      if (btn) {
        btn.disabled = this.purchaseDraft.length === 0;
        btn.textContent = '✅ 確認進貨入庫';
      }
    }
  },

  _renderPurchaseHistory: function() {
    const tbody = document.getElementById('po-history-tbody');
    if (!tbody) return;
    tbody.textContent = '';

    if (this.recentPurchases.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'empty-cell';
      td.textContent = '尚無進貨入庫紀錄';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    this.recentPurchases.forEach(r => {
      const tr = document.createElement('tr');
      const td1 = document.createElement('td');
      td1.textContent = `${r['入庫時間'] || ''} (${r['入庫單號'] || ''})`;
      const td2 = document.createElement('td');
      td2.textContent = String(r['供應商'] || '');
      const td3 = document.createElement('td');
      td3.textContent = `[${r['商品編號'] || ''}] ${r['商品名稱'] || ''}`;
      const td4 = document.createElement('td');
      td4.className = 'inv-num-pos';
      td4.textContent = '+' + (r['入庫數量'] || 0);
      const td5 = document.createElement('td');
      td5.textContent = `${this._fmtMoney(r['單位進價'])} ／ ${this._fmtMoney(r['小計金額'])}`;
      const td6 = document.createElement('td');
      td6.textContent = `QR:${r['同步待印QR'] || '否'} ｜ ${r['操作人員'] || ''}`;

      tr.appendChild(td1);
      tr.appendChild(td2);
      tr.appendChild(td3);
      tr.appendChild(td4);
      tr.appendChild(td5);
      tr.appendChild(td6);
      tbody.appendChild(tr);
    });
  },

  // ================= 6. QR 實地盤點草稿操作與提交 =================

  _setStocktakeMode: function(mode) {
    this.stocktakeMode = mode;
    const bAdd = document.getElementById('btn-st-mode-add');
    const bSet = document.getElementById('btn-st-mode-set');
    if (bAdd) bAdd.classList.toggle('active', mode === 'scan_add');
    if (bSet) bSet.classList.toggle('active', mode === 'manual_set');
  },

  _addItemToStocktakeDraft: function(item) {
    const existing = this.stocktakeDraft.find(d => d.normId === item.normId);
    if (existing) {
      if (this.stocktakeMode === 'scan_add') {
        existing.countedQty += 1;
      }
      // 將剛掃到的項目移到最上面方便眼睛核對
      this.stocktakeDraft = [existing].concat(this.stocktakeDraft.filter(d => d !== existing));
    } else {
      this.stocktakeDraft.unshift({
        id: item.id,
        normId: item.normId,
        name: item.name || '',
        physical: item.physical,
        reserved: item.reserved,
        countedQty: this.stocktakeMode === 'scan_add' ? 1 : item.physical,
        note: ''
      });
    }
    this._renderStocktakeDraft();
  },

  _renderStocktakeDraft: function() {
    const tbody = document.getElementById('st-draft-tbody');
    const sumEl = document.getElementById('st-summary-text');
    const submitBtn = document.getElementById('btn-st-submit');
    if (!tbody) return;
    tbody.textContent = '';

    if (this.stocktakeDraft.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.className = 'empty-cell';
      td.textContent = '尚無待校準盤點項目，請於上方刷入架上商品 QR Code 開始點數';
      tr.appendChild(td);
      tbody.appendChild(tr);
      if (sumEl) sumEl.textContent = '目前待校準盤點項目：0 項';
      if (submitBtn) submitBtn.disabled = true;
      return;
    }

    let gainCnt = 0;
    let lossCnt = 0;
    let exactCnt = 0;
    let riskCnt = 0;

    this.stocktakeDraft.forEach((d, idx) => {
      const diff = d.countedQty - d.physical;
      if (diff > 0) gainCnt++;
      else if (diff < 0) lossCnt++;
      else exactCnt++;
      const hasResvRisk = d.countedQty < d.reserved;
      if (hasResvRisk) riskCnt++;

      const tr = document.createElement('tr');

      const tdProd = document.createElement('td');
      const strongId = document.createElement('strong');
      strongId.textContent = d.id;
      const nameDiv = document.createElement('div');
      nameDiv.style.cssText = 'font-size:12px; color:#475569;';
      nameDiv.textContent = d.name;
      tdProd.appendChild(strongId);
      tdProd.appendChild(nameDiv);

      const tdSys = document.createElement('td');
      tdSys.textContent = String(d.physical);

      const tdResv = document.createElement('td');
      tdResv.textContent = String(d.reserved);

      const tdCnt = document.createElement('td');
      const cntInp = document.createElement('input');
      cntInp.type = 'number';
      cntInp.min = '0';
      cntInp.className = 'input-ctrl';
      cntInp.style.width = '78px';
      cntInp.value = String(d.countedQty);
      cntInp.addEventListener('change', () => {
        const raw = cntInp.value.trim();
        const n = raw === '' ? 0 : Math.max(0, Math.floor(Number(raw)));
        d.countedQty = Number.isFinite(n) ? n : 0;
        this._renderStocktakeDraft();
      });
      tdCnt.appendChild(cntInp);

      const tdDiff = document.createElement('td');
      const diffSpan = document.createElement('span');
      diffSpan.className = diff > 0 ? 'inv-num-pos' : (diff < 0 ? 'inv-num-neg' : 'inv-num-zero');
      diffSpan.textContent = diff > 0 ? (`盤盈 +${diff}`) : (diff < 0 ? (`盤虧 ${diff}`) : '相符 (0)');
      tdDiff.appendChild(diffSpan);
      if (hasResvRisk) {
        const warn = document.createElement('div');
        warn.style.marginTop = '3px';
        const pill = document.createElement('span');
        pill.className = 'pill inv-badge-over';
        pill.style.fontSize = '10.5px';
        pill.textContent = `⚠️ 低於預扣 (${d.reserved})`;
        warn.appendChild(pill);
        tdDiff.appendChild(warn);
      }

      const tdNote = document.createElement('td');
      const nInp = document.createElement('input');
      nInp.type = 'text';
      nInp.className = 'input-ctrl';
      nInp.style.width = '130px';
      nInp.placeholder = '選填差異原因';
      nInp.value = d.note || '';
      nInp.addEventListener('input', () => { d.note = nInp.value; });
      tdNote.appendChild(nInp);

      const tdRm = document.createElement('td');
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn-danger btn-xs';
      rmBtn.textContent = '✕';
      rmBtn.addEventListener('click', () => {
        this.stocktakeDraft.splice(idx, 1);
        this._renderStocktakeDraft();
      });
      tdRm.appendChild(rmBtn);

      tr.appendChild(tdProd);
      tr.appendChild(tdSys);
      tr.appendChild(tdResv);
      tr.appendChild(tdCnt);
      tr.appendChild(tdDiff);
      tr.appendChild(tdNote);
      tr.appendChild(tdRm);
      tbody.appendChild(tr);
    });

    if (sumEl) {
      sumEl.textContent = `待校準 ${this.stocktakeDraft.length} 項 ｜ 盤盈 ${gainCnt} ｜ 盤虧 ${lossCnt} ｜ 相符 ${exactCnt}` +
        (riskCnt > 0 ? ` ｜ 🚨 實盤低於預扣警示 ${riskCnt} 項` : '');
    }
    if (submitBtn) submitBtn.disabled = false;
  },

  submitStocktakeBatch: async function() {
    if (this.isSubmittingStocktake || this.stocktakeDraft.length === 0) return;

    const batchNote = (document.getElementById('st-batch-note').value || '').trim();
    const riskItems = this.stocktakeDraft.filter(d => d.countedQty < d.reserved);

    const lines = [
      `確定要提交本次實地盤點並校準實體庫存嗎？`,
      `• 盤點商品數：${this.stocktakeDraft.length} 項`,
      '• 系統將以「實盤數量」覆蓋實體庫存，並自動寫入不可竄改之盤盈／盤虧流水帳。'
    ];
    if (riskItems.length > 0) {
      lines.push(`\n⚠️ 注意：有 ${riskItems.length} 項商品的實盤數量低於現有訂單預扣（${riskItems.map(x => x.id).join('、')}），送出後系統會同步寫入異常報錯中心提醒核查！`);
    }
    if (!confirm(lines.join('\n'))) return;

    this.isSubmittingStocktake = true;
    const btn = document.getElementById('btn-st-submit');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 鎖定校準庫存中...'; }

    try {
      const json = await AdminCore.apiPost('submitStocktake', {
        note: batchNote,
        items: this.stocktakeDraft.map(d => ({
          productId: d.id,
          countedQty: d.countedQty,
          note: d.note || batchNote
        }))
      });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }

      const d = json.data || {};
      const resLines = [
        `✅ 盤點校準完成！單號：${d.stocktakeId || ''}`,
        `• 共盤點 ${d.totalSkus || 0} 項（盤盈 ${d.gainSkus || 0} ｜ 盤虧 ${d.lossSkus || 0} ｜ 相符 ${d.exactSkus || 0}）`
      ];
      if (Array.isArray(d.reservedWarnings) && d.reservedWarnings.length > 0) {
        resLines.push('• 🚨 預扣風險提醒（已同步記入報錯中心）：' + d.reservedWarnings.map(w => `${w.id}(實盤${w.physical}<預扣${w.reserved})`).join('、'));
      }
      alert(resLines.join('\n'));

      this.stocktakeDraft = [];
      document.getElementById('st-batch-note').value = '';
      this._renderStocktakeDraft();
      await this.loadOverview();
    } catch (err) {
      alert('❌ 提交盤點失敗：' + err.message);
    } finally {
      this.isSubmittingStocktake = false;
      if (btn) {
        btn.disabled = this.stocktakeDraft.length === 0;
        btn.textContent = '✅ 確認提交盤點並校準庫存';
      }
    }
  },

  _renderStocktakeHistory: function() {
    const tbody = document.getElementById('st-history-tbody');
    if (!tbody) return;
    tbody.textContent = '';

    if (this.recentStocktakes.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'empty-cell';
      td.textContent = '尚無實地盤點紀錄';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    this.recentStocktakes.forEach(r => {
      const diff = Number(r['盈虧差異']) || 0;
      const tr = document.createElement('tr');
      const td1 = document.createElement('td');
      td1.textContent = `${r['盤點時間'] || ''} (${r['盤點單號'] || ''})`;
      const td2 = document.createElement('td');
      td2.textContent = `[${r['商品編號'] || ''}] ${r['商品名稱'] || ''}`;
      const td3 = document.createElement('td');
      td3.textContent = String(r['系統實體庫存'] ?? 0);
      const td4 = document.createElement('td');
      td4.textContent = String(r['實盤數量'] ?? 0);
      const td5 = document.createElement('td');
      td5.className = diff > 0 ? 'inv-num-pos' : (diff < 0 ? 'inv-num-neg' : 'inv-num-zero');
      td5.textContent = diff > 0 ? ('+' + diff) : String(diff);
      const td6 = document.createElement('td');
      td6.textContent = `${r['盤點人員'] || ''}${r['備註'] ? '｜' + r['備註'] : ''}`;

      tr.appendChild(td1);
      tr.appendChild(td2);
      tr.appendChild(td3);
      tr.appendChild(td4);
      tr.appendChild(td5);
      tr.appendChild(td6);
      tbody.appendChild(tr);
    });
  }
};

document.addEventListener('DOMContentLoaded', () => window.AdminInventory.init());
