/**
 * 檔案路徑：/js/admin/inventory/admin-inventory.js
 * 模組：雙據點多維庫存總覽（🟦 倉庫 ／ 🟩 門市 色塊隔離 ＋ 🏷️ 特價品標記 ＋ 不可竄改異動流水帳）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全渲染，零未消毒 innerHTML 防 XSS
 * 2. 所有讀寫請求一律走 AdminCore.apiPost（POST JSON Body 驗證 Session），前端零硬編碼機密或試算表 ID
 * 3. 匯出補貨 CSV 強制防試算表公式注入消毒 (=、+、-、@ 與控制字元)，登出時清空記憶體進價與批價
 */
window.AdminInventory = {
  PAGE_SIZE: 50,
  FORMULA_PREFIX_REGEX: /^[\t\r\n ]*[=+\-@]/,

  loaded: false,
  isLoading: false,

  kpis: null,
  items: [],
  recentLedger: [],
  recentPurchases: [],
  recentStocktakes: [],

  stockSubTab: 'overview',
  stockPage: 1,
  stockFilter: 'ALL',
  stockSearch: '',
  ledgerTypeFilter: 'ALL',
  ledgerLocFilter: 'ALL',
  ledgerSkuFilter: '',
  editingItem: null,

  init: function() {
    this._ensureStyles();
    this._renderStockRootScaffold();
    this._ensureSettingsModal();

    if (window.AdminInventoryOps && typeof AdminInventoryOps.init === 'function') {
      AdminInventoryOps.init();
    }

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-inv-stock', () => this._onTabEnter());
      AdminCore.onTabActivated('tab-inv-ops', () => this._onTabEnter());
    }

    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) logoutBtn.addEventListener('click', () => this.resetMemoryState());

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
    this.editingItem = null;
    this.closeSettingsModal();
    this._renderStockOverviewTable();
    this._renderLedgerTable();
    if (window.AdminInventoryOps && typeof AdminInventoryOps.resetDrafts === 'function') {
      AdminInventoryOps.resetDrafts();
    }
  },

  _onTabEnter: function() {
    if (!AdminCore.getSessionToken()) return;
    if (!this.loaded && !this.isLoading) {
      this.loadOverview();
    } else {
      this._renderStockOverviewTable();
      this._renderLedgerTable();
      if (window.AdminInventoryOps && typeof AdminInventoryOps.renderAll === 'function') {
        AdminInventoryOps.renderAll();
      }
    }
  },

  // ================= 0. 共用工具：掃碼解譯、安全消毒與雙據點色塊樣式 =================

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
    if (this.FORMULA_PREFIX_REGEX.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  },

  findItemByQuery: function(rawQuery) {
    const norm = this._normalizeCode(rawQuery);
    if (!norm) return null;
    return this.items.find(it => it.normId === norm || String(it.id).toUpperCase() === norm) || null;
  },

  searchMatchingItems: function(rawQuery, limit) {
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
      if (qNorm && normLow === qNorm) exact.push(it);
      else if (idLow.includes(q) || (qNorm && normLow.includes(qNorm)) || nameLow.includes(q) || supLow.includes(q)) partial.push(it);
      if (exact.length + partial.length >= maxLen * 2) break;
    }
    return exact.concat(partial).slice(0, maxLen);
  },

  bindHybridScanInput: function(inputEl, onEnterCode, onInputChange) {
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
    if (document.getElementById('meya-inv-module-style')) return;
    const style = document.createElement('style');
    style.id = 'meya-inv-module-style';
    style.textContent = `
      .inv-subtabs { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:14px; border-bottom:1px solid #e2e8f0; padding-bottom:10px; }
      .inv-subtab-btn { padding:7px 14px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#334155; font-size:13px; font-weight:600; cursor:pointer; }
      .inv-subtab-btn.active { background:#0f172a; color:#ffffff; border-color:#0f172a; }
      .inv-kpi-row { display:grid; grid-template-columns:repeat(auto-fit, minmax(185px, 1fr)); gap:12px; margin-bottom:16px; }
      .inv-kpi-box { background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; cursor:pointer; transition:border-color 0.15s ease; }
      .inv-kpi-box:hover { border-color:#64748b; }
      .inv-kpi-box.wh-card { background:#eff6ff; border-color:#bfdbfe; }
      .inv-kpi-box.st-card { background:#f0fdf4; border-color:#bbf7d0; }
      .inv-kpi-box.alert-card { background:#fef2f2; border-color:#fecaca; }
      .inv-kpi-label { font-size:12px; color:#475569; margin-bottom:4px; font-weight:600; }
      .inv-kpi-val { font-size:20px; font-weight:700; color:#0f172a; }
      .inv-kpi-sub { font-size:11.5px; color:#64748b; margin-top:2px; }
      .inv-loc-block { display:inline-flex; flex-direction:column; gap:2px; padding:5px 8px; border-radius:6px; font-size:11.5px; min-width:118px; line-height:1.4; }
      .inv-loc-wh { background:#eff6ff; border:1px solid #bfdbfe; color:#1e3a8a; }
      .inv-loc-st { background:#f0fdf4; border:1px solid #bbf7d0; color:#166534; }
      .inv-loc-pill-wh { background:#dbeafe; color:#1d4ed8; border:1px solid #93c5fd; }
      .inv-loc-pill-st { background:#dcfce7; color:#15803d; border:1px solid #86efac; }
      .inv-special-pill { background:#fff7ed; color:#c2410c; border:1px solid #fdba74; margin-left:4px; }
      .inv-badge-over { background:#fee2e2; color:#991b1b; border:1px solid #fca5a5; }
      .inv-price-line { font-size:11.5px; color:#475569; line-height:1.5; white-space:nowrap; }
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
      .inv-mode-toggle { display:inline-flex; border:1px solid #cbd5e1; border-radius:6px; overflow:hidden; }
      .inv-mode-toggle button { border:none; background:#ffffff; color:#334155; padding:6px 12px; font-size:12.5px; font-weight:600; cursor:pointer; }
      .inv-mode-toggle button.active { background:#2563eb; color:#ffffff; }
    `;
    document.head.appendChild(style);
  },

  // ================= 1. 載入雙據點進銷存總覽 =================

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
      if (window.AdminInventoryOps && typeof AdminInventoryOps.renderAll === 'function') {
        AdminInventoryOps.renderAll();
      }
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
      btn.textContent = busy ? '⏳ 同步中...' : '🔄 同步雙據點庫存';
    });
  },

  runInitSchema: async function() {
    if (!confirm('確定要檢查並非破壞性補齊「商品主檔」🟦 倉庫／🟩 門市雙據點與特價品欄位嗎？\n（既有庫存會安全繼承至倉庫端，絕不清除）')) return;
    const btn = document.getElementById('btn-inv-init-schema');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 檢查補欄中...'; }
    try {
      const json = await AdminCore.apiPost('initInventorySchema', {});
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const d = json.data || {};
      alert(`✅ 雙據點進銷存欄位檢查完成！\n• 掃描主檔分頁：${d.masterSheetsScanned || 1} 張\n• 轉換列數：${d.migratedRowsCount || 0} 筆`);
      await this.loadOverview();
    } catch (err) {
      alert('❌ 初始化失敗：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '⚙️ 檢查欄位'; }
    }
  },

  // ================= 2. 雙據點庫存總覽與流水帳骨架 (`tab-inv-stock`) =================

  _renderStockRootScaffold: function() {
    const root = document.getElementById('inv-stock-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '雙據點庫存總覽（🟦 倉庫 ／ 🟩 門市）與不可竄改流水帳';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '倉庫與門市獨立核算「實體 − 預扣 ＝ 可用」，杜絕跨據點誤賣；同步管理安全警戒與特價品標記。';
    titleWrap.appendChild(h3);
    titleWrap.appendChild(desc);

    const headTools = document.createElement('div');
    headTools.className = 'toolbar-group';
    headTools.style.cssText = 'gap:8px; flex-wrap:wrap;';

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
    btnReload.textContent = '🔄 同步雙據點庫存';
    btnReload.addEventListener('click', () => this.loadOverview());

    headTools.appendChild(btnExportLow);
    headTools.appendChild(btnInit);
    headTools.appendChild(btnReload);
    head.appendChild(titleWrap);
    head.appendChild(headTools);
    root.appendChild(head);

    const kpiRow = document.createElement('div');
    kpiRow.id = 'inv-kpi-row';
    kpiRow.className = 'inv-kpi-row';
    root.appendChild(kpiRow);

    const subTabs = document.createElement('div');
    subTabs.className = 'inv-subtabs';

    const btnSubOverview = document.createElement('button');
    btnSubOverview.type = 'button';
    btnSubOverview.id = 'btn-inv-sub-overview';
    btnSubOverview.className = 'inv-subtab-btn active';
    btnSubOverview.textContent = '📦 雙據點庫存與批價總表';
    btnSubOverview.addEventListener('click', () => this._switchStockSubTab('overview'));

    const btnSubLedger = document.createElement('button');
    btnSubLedger.type = 'button';
    btnSubLedger.id = 'btn-inv-sub-ledger';
    btnSubLedger.className = 'inv-subtab-btn';
    btnSubLedger.textContent = '📜 雙據點庫存異動流水帳';
    btnSubLedger.addEventListener('click', () => this._switchStockSubTab('ledger'));

    subTabs.appendChild(btnSubOverview);
    subTabs.appendChild(btnSubLedger);
    root.appendChild(subTabs);

    // 面板 A：雙據點總表
    const panelOverview = document.createElement('div');
    panelOverview.id = 'inv-panel-overview';

    const filterBar = document.createElement('div');
    filterBar.className = 'toolbar-group';
    filterBar.style.cssText = 'margin-bottom:12px; gap:8px; flex-wrap:wrap;';

    const searchInp = document.createElement('input');
    searchInp.type = 'text';
    searchInp.id = 'inv-stock-search';
    searchInp.className = 'input-ctrl';
    searchInp.style.minWidth = '230px';
    searchInp.placeholder = '刷入 QR 或輸入商品編號、品名、供應商...';
    this.bindHybridScanInput(
      searchInp,
      code => { searchInp.value = code; this.stockSearch = code; this.stockPage = 1; this._renderStockOverviewTable(); },
      val => { this.stockSearch = val; this.stockPage = 1; this._renderStockOverviewTable(); }
    );

    const filterSel = document.createElement('select');
    filterSel.id = 'inv-stock-filter';
    filterSel.className = 'input-ctrl';
    [
      { v: 'ALL', l: '全部商品庫存' },
      { v: 'ALERT', l: '⚠️ 全部補貨與異常預警' },
      { v: 'WH_HAS', l: '🟦 倉庫有可用庫存' },
      { v: 'ST_HAS', l: '🟩 門市有可用庫存' },
      { v: 'RESERVED', l: '🔒 目前有預扣鎖定中' },
      { v: 'SPECIAL', l: '🏷️ 特價品（不併用整單折）' },
      { v: 'OUT', l: '🔴 全館缺貨（可用為 0）' }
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
    ['商品編號 / 標籤', '商品名稱 / 供應商', '🟦 倉庫庫存', '🟩 門市庫存', '全館可用 (安全線)', '定價 / 進價 / 批價', '操作'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      headTr.appendChild(th);
    });
    thead.appendChild(headTr);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    tbody.id = 'inv-stock-tbody';
    tbl.appendChild(tbody);
    tblWrap.appendChild(tbl);
    panelOverview.appendChild(tblWrap);

    const pagBar = document.createElement('div');
    pagBar.id = 'inv-stock-pagination';
    pagBar.className = 'pagination-bar';
    panelOverview.appendChild(pagBar);
    root.appendChild(panelOverview);

    // 面板 B：異動流水帳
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
    this.bindHybridScanInput(
      lSkuInp,
      code => { lSkuInp.value = this._normalizeCode(code); this.queryStockLedgerFromServer(); },
      val => { this.ledgerSkuFilter = val; this._renderLedgerTable(); }
    );

    const lLocSel = document.createElement('select');
    lLocSel.id = 'inv-ledger-loc';
    lLocSel.className = 'input-ctrl';
    [{ v: 'ALL', l: '全部據點' }, { v: '倉庫', l: '🟦 倉庫' }, { v: '門市', l: '🟩 門市' }].forEach(o => {
      const opt = document.createElement('option');
      opt.value = o.v;
      opt.textContent = o.l;
      lLocSel.appendChild(opt);
    });
    lLocSel.addEventListener('change', () => { this.ledgerLocFilter = lLocSel.value; this._renderLedgerTable(); });

    const lTypeSel = document.createElement('select');
    lTypeSel.id = 'inv-ledger-type';
    lTypeSel.className = 'input-ctrl';
    [
      'ALL', '進貨入庫', '訂單預扣', '警戒部分預扣', '門市急調支援鎖定', '調撥鎖定',
      '跨倉調出', '跨倉調入', '門市支援撥出', '門市支援入倉鎖定', '取消調撥釋放',
      '釋放預扣', '訂單轉銷出貨', '現場散客銷售', '倉庫直銷出貨', '盤盈調整', '盤虧調整', '盤點確認', '作廢回補'
    ].forEach(t => {
      const opt = document.createElement('option');
      opt.value = t;
      opt.textContent = t === 'ALL' ? '全部異動類型' : t;
      lTypeSel.appendChild(opt);
    });
    lTypeSel.addEventListener('change', () => { this.ledgerTypeFilter = lTypeSel.value; this._renderLedgerTable(); });

    const lQueryBtn = document.createElement('button');
    lQueryBtn.type = 'button';
    lQueryBtn.id = 'btn-inv-query-ledger';
    lQueryBtn.className = 'btn btn-primary';
    lQueryBtn.textContent = '🔍 雲端深度查詢（最新 250 筆）';
    lQueryBtn.addEventListener('click', () => this.queryStockLedgerFromServer());

    lBar.appendChild(lSkuInp);
    lBar.appendChild(lLocSel);
    lBar.appendChild(lTypeSel);
    lBar.appendChild(lQueryBtn);
    panelLedger.appendChild(lBar);

    const lWrap = document.createElement('div');
    lWrap.className = 'table-wrap';
    const lTbl = document.createElement('table');
    const lHead = document.createElement('thead');
    const lHeadTr = document.createElement('tr');
    ['異動時間 / 流水號', '據點 / 類型 / 單號', '商品編號 / 品名', '實體變動', '預扣變動', '異動後（實體 / 預扣 / 可用）', '操作人 / 備註'].forEach(txt => {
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
      totalSkus: 0, whPhysical: 0, whReserved: 0, whAvailable: 0,
      stPhysical: 0, stReserved: 0, stAvailable: 0,
      totalReserved: 0, specialPriceCount: 0, lowStockCount: 0, outOfStockCount: 0
    };

    const makeCard = (label, valText, subText, filterTarget, extraClass) => {
      const box = document.createElement('div');
      box.className = 'inv-kpi-box' + (extraClass ? ' ' + extraClass : '');
      const lEl = document.createElement('div'); lEl.className = 'inv-kpi-label'; lEl.textContent = label;
      const vEl = document.createElement('div'); vEl.className = 'inv-kpi-val'; vEl.textContent = valText;
      const sEl = document.createElement('div'); sEl.className = 'inv-kpi-sub'; sEl.textContent = subText;
      box.appendChild(lEl); box.appendChild(vEl); box.appendChild(sEl);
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
    row.appendChild(makeCard('🟦 倉庫可用庫存', `${Number(k.whAvailable || 0).toLocaleString()} 件`, `實體 ${k.whPhysical || 0} ｜ 預扣 ${k.whReserved || 0}`, 'WH_HAS', 'wh-card'));
    row.appendChild(makeCard('🟩 門市可用庫存', `${Number(k.stAvailable || 0).toLocaleString()} 件`, `實體 ${k.stPhysical || 0} ｜ 預扣 ${k.stReserved || 0}`, 'ST_HAS', 'st-card'));
    row.appendChild(makeCard('🔒 全館預扣 / 🏷️ 特價品', `${k.totalReserved || 0} 件 / ${k.specialPriceCount || 0} 款`, `全館共 ${k.totalSkus || 0} 個商品 SKU`, 'SPECIAL', ''));
    row.appendChild(makeCard('⚠️ 補貨與缺貨預警', `${alertTotal} 項`, `低庫存 ${k.lowStockCount || 0} ｜ 缺貨 ${k.outOfStockCount || 0}`, 'ALERT', alertTotal > 0 ? 'alert-card' : ''));
  },

  _renderStockTableError: function(msg) {
    const tbody = document.getElementById('inv-stock-tbody');
    if (!tbody) return;
    tbody.textContent = '';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 7; td.className = 'empty-cell'; td.style.color = '#dc2626'; td.textContent = msg;
    tr.appendChild(td); tbody.appendChild(tr);
  },

  _buildLocBlock: function(isStore, phys, resv, avail) {
    const box = document.createElement('div');
    box.className = 'inv-loc-block ' + (isStore ? 'inv-loc-st' : 'inv-loc-wh');
    const line1 = document.createElement('div');
    const availStrong = document.createElement('strong');
    availStrong.textContent = `可用 ${avail}`;
    line1.appendChild(document.createTextNode(isStore ? '🟩 ' : '🟦 '));
    line1.appendChild(availStrong);
    const line2 = document.createElement('div');
    line2.style.fontSize = '11px';
    line2.textContent = `實 ${phys} / 扣 ${resv}`;
    box.appendChild(line1);
    box.appendChild(line2);
    return box;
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
      if (f === 'WH_HAS' && (it.whAvailable || 0) <= 0) return false;
      if (f === 'ST_HAS' && (it.stAvailable || 0) <= 0) return false;
      if (f === 'RESERVED' && (it.reserved || 0) <= 0) return false;
      if (f === 'SPECIAL' && !it.isSpecialPrice) return false;
      if (kw) {
        const hit = String(it.id || '').toLowerCase().includes(kw) ||
          (kwNorm && String(it.normId || '').toLowerCase().includes(kwNorm)) ||
          String(it.name || '').toLowerCase().includes(kw) ||
          String(it.supplier || '').toLowerCase().includes(kw);
        if (!hit) return false;
      }
      return true;
    });

    const alertRank = it => it.stockAlert === 'OVER_RESERVED' ? 0 : (it.stockAlert === 'OUT' ? 1 : (it.stockAlert === 'LOW' ? 2 : (it.reserved > 0 ? 3 : 4)));
    filtered.sort((a, b) => (alertRank(a) - alertRank(b)) || String(a.id).localeCompare(String(b.id)));

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / this.PAGE_SIZE));
    if (this.stockPage > totalPages) this.stockPage = totalPages;
    const pageRows = filtered.slice((this.stockPage - 1) * this.PAGE_SIZE, this.stockPage * this.PAGE_SIZE);

    if (pill) pill.textContent = `符合 ${total} 項商品`;
    tbody.textContent = '';

    if (pageRows.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7; td.className = 'empty-cell';
      td.textContent = this.loaded ? '沒有符合篩選條件的商品' : '正在載入雙據點庫存資料...';
      tr.appendChild(td); tbody.appendChild(tr);
      this._renderStockPagination(0, 1);
      return;
    }

    pageRows.forEach(it => {
      const tr = document.createElement('tr');

      const tdId = document.createElement('td');
      const strongId = document.createElement('strong');
      strongId.textContent = it.id;
      tdId.appendChild(strongId);

      const tagWrap = document.createElement('div');
      tagWrap.style.marginTop = '3px';
      const badge = document.createElement('span');
      if (it.stockAlert === 'OVER_RESERVED') { badge.className = 'pill inv-badge-over'; badge.textContent = '🚨 預扣超額'; }
      else if (it.stockAlert === 'OUT') { badge.className = 'pill inv-badge-over'; badge.textContent = '🔴 缺貨'; }
      else if (it.stockAlert === 'LOW') { badge.className = 'pill pill-wait'; badge.textContent = '🟡 低庫存'; }
      else { badge.className = 'pill pill-ok'; badge.textContent = '正常'; }
      tagWrap.appendChild(badge);
      if (it.isSpecialPrice) {
        const sp = document.createElement('span');
        sp.className = 'pill inv-special-pill';
        sp.textContent = '🏷️ 特價品';
        tagWrap.appendChild(sp);
      }
      tdId.appendChild(tagWrap);

      const tdName = document.createElement('td');
      const nameDiv = document.createElement('div'); nameDiv.textContent = it.name || '（未命名）';
      tdName.appendChild(nameDiv);
      if (it.supplier) {
        const supDiv = document.createElement('div');
        supDiv.style.cssText = 'font-size:11.5px; color:#64748b; margin-top:2px;';
        supDiv.textContent = '供應商：' + it.supplier;
        tdName.appendChild(supDiv);
      }

      const tdWh = document.createElement('td');
      tdWh.appendChild(this._buildLocBlock(false, it.whPhysical ?? it.physical, it.whReserved ?? it.reserved, it.whAvailable ?? it.available));

      const tdSt = document.createElement('td');
      tdSt.appendChild(this._buildLocBlock(true, it.stPhysical ?? 0, it.stReserved ?? 0, it.stAvailable ?? 0));

      const tdAvail = document.createElement('td');
      const availStrong = document.createElement('strong');
      availStrong.textContent = `${it.available} 件`;
      availStrong.style.color = it.available <= 0 ? '#dc2626' : (it.available <= it.safetyStock ? '#d97706' : '#15803d');
      const safeSmall = document.createElement('div');
      safeSmall.style.cssText = 'font-size:11px; color:#64748b;';
      safeSmall.textContent = `安全線：${it.safetyStock}`;
      tdAvail.appendChild(availStrong);
      tdAvail.appendChild(safeSmall);

      const tdPrice = document.createElement('td');
      const pLine1 = document.createElement('div'); pLine1.className = 'inv-price-line';
      pLine1.textContent = `定價 ${this._fmtMoney(it.price)} ｜ 進價 ${this._fmtMoney(it.lastCost)}`;
      const pLine2 = document.createElement('div'); pLine2.className = 'inv-price-line';
      pLine2.textContent = `批 A:${this._fmtMoney(it.wholesaleA)} / B:${this._fmtMoney(it.wholesaleB)} / C:${this._fmtMoney(it.wholesaleC)}`;
      tdPrice.appendChild(pLine1); tdPrice.appendChild(pLine2);

      const tdAct = document.createElement('td');
      tdAct.style.whiteSpace = 'nowrap';

      const btnEdit = document.createElement('button');
      btnEdit.type = 'button'; btnEdit.className = 'btn btn-outline btn-xs'; btnEdit.textContent = '⚙️ 參數/特價';
      btnEdit.style.marginRight = '4px';
      btnEdit.addEventListener('click', () => this.openSettingsModal(it));

      const btnTrans = document.createElement('button');
      btnTrans.type = 'button'; btnTrans.className = 'btn btn-warning btn-xs'; btnTrans.textContent = '⇄ 調撥';
      btnTrans.style.marginRight = '4px';
      btnTrans.addEventListener('click', () => {
        AdminCore.activateTab('tab-inv-transfer');
        if (window.AdminTransfers && typeof AdminTransfers.prefillProduct === 'function') {
          AdminTransfers.prefillProduct(it);
        }
      });

      const btnIn = document.createElement('button');
      btnIn.type = 'button'; btnIn.className = 'btn btn-success btn-xs'; btnIn.textContent = '＋進貨';
      btnIn.style.marginRight = '4px';
      btnIn.addEventListener('click', () => {
        if (window.AdminInventoryOps) {
          AdminInventoryOps.addItemToPurchaseDraft(it, 1);
          AdminInventoryOps.switchOpsSubTab('purchase');
        }
        AdminCore.activateTab('tab-inv-ops');
      });

      const btnLog = document.createElement('button');
      btnLog.type = 'button'; btnLog.className = 'btn btn-info btn-xs'; btnLog.textContent = '📋';
      btnLog.title = '查看單品異動流水';
      btnLog.addEventListener('click', () => {
        this._switchStockSubTab('ledger');
        const inp = document.getElementById('inv-ledger-sku');
        if (inp) inp.value = it.id;
        this.ledgerSkuFilter = it.id;
        this.queryStockLedgerFromServer();
      });

      tdAct.appendChild(btnEdit); tdAct.appendChild(btnTrans); tdAct.appendChild(btnIn); tdAct.appendChild(btnLog);

      tr.appendChild(tdId); tr.appendChild(tdName); tr.appendChild(tdWh); tr.appendChild(tdSt);
      tr.appendChild(tdAvail); tr.appendChild(tdPrice); tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });

    this._renderStockPagination(total, totalPages);
  },

  _renderStockPagination: function(totalItems, totalPages) {
    const bar = document.getElementById('inv-stock-pagination');
    if (!bar) return;
    bar.textContent = '';

    const infoSpan = document.createElement('span');
    if (totalItems === 0) { infoSpan.textContent = '共 0 項商品'; bar.appendChild(infoSpan); return; }

    const start = (this.stockPage - 1) * this.PAGE_SIZE + 1;
    const end = Math.min(totalItems, this.stockPage * this.PAGE_SIZE);
    infoSpan.textContent = `顯示第 ${start}～${end} 項，共 ${totalItems} 項（第 ${this.stockPage} / ${totalPages} 頁）`;

    const grp = document.createElement('div'); grp.className = 'toolbar-group';
    const prevBtn = document.createElement('button'); prevBtn.type = 'button'; prevBtn.className = 'btn btn-outline'; prevBtn.textContent = '← 上一頁';
    prevBtn.disabled = this.stockPage <= 1;
    prevBtn.addEventListener('click', () => { this.stockPage--; this._renderStockOverviewTable(); });

    const nextBtn = document.createElement('button'); nextBtn.type = 'button'; nextBtn.className = 'btn btn-outline'; nextBtn.textContent = '下一頁 →';
    nextBtn.disabled = this.stockPage >= totalPages;
    nextBtn.addEventListener('click', () => { this.stockPage++; this._renderStockOverviewTable(); });

    grp.appendChild(prevBtn); grp.appendChild(nextBtn);
    bar.appendChild(infoSpan); bar.appendChild(grp);
  },

  exportLowStockCsv: function() {
    const lowItems = this.items.filter(it => it.stockAlert !== 'OK');
    if (lowItems.length === 0) { alert('✅ 目前全館所有商品可用庫存皆高於安全線！'); return; }

    const headers = ['商品編號', '商品名稱', '警戒狀態', '特價品', '預設供應商', '倉庫實體', '倉庫可用', '門市實體', '門市可用', '全館可用', '安全庫存', '建議補貨下限', '最近進價'];
    const lines = [headers.map(h => this._sanitizeCsvCell(h)).join(',')];

    lowItems.forEach(it => {
      const suggestQty = Math.max(1, (it.safetyStock * 2) - it.available);
      const alertLabel = it.stockAlert === 'OVER_RESERVED' ? '預扣超額' : (it.stockAlert === 'OUT' ? '缺貨' : '低庫存');
      const row = [
        it.id, it.name, alertLabel, it.isSpecialPrice ? '是' : '否', it.supplier || '',
        it.whPhysical ?? it.physical, it.whAvailable ?? it.available,
        it.stPhysical ?? 0, it.stAvailable ?? 0, it.available, it.safetyStock, suggestQty,
        it.lastCost !== '' ? it.lastCost : ''
      ];
      lines.push(row.map(v => this._sanitizeCsvCell(v)).join(','));
    });

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MEYA_雙據點補貨建議_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },

  queryStockLedgerFromServer: async function() {
    const btn = document.getElementById('btn-inv-query-ledger');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 查詢中...'; }
    try {
      const json = await AdminCore.apiPost('getStockLedger', {
        productId: (document.getElementById('inv-ledger-sku')?.value || '').trim(),
        type: document.getElementById('inv-ledger-type')?.value || 'ALL',
        location: document.getElementById('inv-ledger-loc')?.value || 'ALL',
        limit: 250
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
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
    const locFilter = this.ledgerLocFilter || 'ALL';

    const list = this.recentLedger.filter(r => {
      if (skuFilter && this._normalizeCode(r['商品編號']).indexOf(skuFilter) === -1) return false;
      if (typeFilter !== 'ALL' && String(r['異動類型'] || '').trim() !== typeFilter) return false;
      if (locFilter !== 'ALL' && String(r['據點'] || '倉庫').trim() !== locFilter) return false;
      return true;
    });

    if (list.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7; td.className = 'empty-cell'; td.textContent = '尚無符合條件之庫存異動流水紀錄';
      tr.appendChild(td); tbody.appendChild(tr);
      return;
    }

    list.forEach(r => {
      const tr = document.createElement('tr');
      const loc = String(r['據點'] || '倉庫').trim();
      const isStore = loc === '門市';

      const tdTime = document.createElement('td');
      const tMain = document.createElement('div'); tMain.textContent = String(r['異動時間'] || '');
      const tSub = document.createElement('div'); tSub.style.cssText = 'font-size:11px; color:#94a3b8;'; tSub.textContent = String(r['流水號'] || '');
      tdTime.appendChild(tMain); tdTime.appendChild(tSub);

      const tdType = document.createElement('td');
      const locPill = document.createElement('span');
      locPill.className = 'pill ' + (isStore ? 'inv-loc-pill-st' : 'inv-loc-pill-wh');
      locPill.textContent = isStore ? '🟩 門市' : '🟦 倉庫';
      locPill.style.marginRight = '4px';
      const typePill = document.createElement('span');
      const typeStr = String(r['異動類型'] || '');
      typePill.className = 'pill ' + (typeStr.includes('入庫') || typeStr.includes('調入') || typeStr.includes('盤盈') || typeStr.includes('回補') ? 'pill-ok' : (typeStr.includes('預扣') || typeStr.includes('鎖定') ? 'pill-new' : 'pill-wait'));
      typePill.textContent = typeStr;
      const refDiv = document.createElement('div'); refDiv.style.cssText = 'font-size:11px; color:#64748b; margin-top:2px;'; refDiv.textContent = String(r['來源單號'] || '');
      tdType.appendChild(locPill); tdType.appendChild(typePill); tdType.appendChild(refDiv);

      const tdProd = document.createElement('td');
      const pId = document.createElement('strong'); pId.textContent = String(r['商品編號'] || '');
      const pName = document.createElement('div'); pName.style.cssText = 'font-size:12px; color:#475569;'; pName.textContent = String(r['商品名稱'] || '');
      tdProd.appendChild(pId); tdProd.appendChild(pName);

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
      const opDiv = document.createElement('div'); opDiv.style.cssText = 'font-size:12px; font-weight:600; color:#334155;'; opDiv.textContent = String(r['操作人員'] || '');
      const noteDiv = document.createElement('div'); noteDiv.style.cssText = 'font-size:11.5px; color:#64748b;'; noteDiv.textContent = String(r['備註'] || '');
      tdNote.appendChild(opDiv); if (noteDiv.textContent) tdNote.appendChild(noteDiv);

      tr.appendChild(tdTime); tr.appendChild(tdType); tr.appendChild(tdProd);
      tr.appendChild(makeDeltaTd(r['實體變動'])); tr.appendChild(makeDeltaTd(r['預扣變動']));
      tr.appendChild(tdSnap); tr.appendChild(tdNote);
      tbody.appendChild(tr);
    });
  },

  // ================= 3. 補貨參數、特價品標記與批價設定彈窗 =================

  _ensureSettingsModal: function() {
    if (document.getElementById('inv-settings-modal')) return;

    const overlay = document.createElement('div');
    overlay.id = 'inv-settings-modal';
    overlay.className = 'modal-overlay';

    const box = document.createElement('div');
    box.className = 'modal-box';
    box.style.maxWidth = '560px';

    const head = document.createElement('div'); head.className = 'modal-head';
    const headTitle = document.createElement('span'); headTitle.id = 'inv-set-modal-title'; headTitle.textContent = '⚙️ 安全庫存、特價品標記與批價設定';
    const closeX = document.createElement('button'); closeX.type = 'button'; closeX.className = 'btn btn-icon-close'; closeX.textContent = '✕';
    closeX.addEventListener('click', () => this.closeSettingsModal());
    head.appendChild(headTitle); head.appendChild(closeX);

    const body = document.createElement('div'); body.className = 'edit-modal-body'; body.style.padding = '18px 20px';
    const readOnlyBanner = document.createElement('div');
    readOnlyBanner.id = 'inv-set-readonly-stock';
    readOnlyBanner.style.cssText = 'background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; padding:10px 12px; font-size:12.5px; color:#334155; margin-bottom:14px; line-height:1.6;';
    body.appendChild(readOnlyBanner);

    const grid = document.createElement('div'); grid.className = 'edit-fields-grid';
    const makeField = (id, label, type, placeholder, fullSpan) => {
      const wrap = document.createElement('div');
      wrap.className = 'edit-field-item' + (fullSpan ? ' full-span' : '');
      const lbl = document.createElement('label'); lbl.setAttribute('for', id); lbl.textContent = label;
      const inp = document.createElement('input'); inp.type = type; inp.id = id; inp.className = 'input-ctrl'; inp.placeholder = placeholder;
      if (type === 'number') { inp.min = '0'; inp.step = 'any'; }
      wrap.appendChild(lbl); wrap.appendChild(inp);
      return wrap;
    };

    const spWrap = document.createElement('div');
    spWrap.className = 'edit-field-item full-span';
    spWrap.style.cssText = 'background:#fff7ed; border:1px solid #fdba74; border-radius:6px; padding:10px 12px;';
    const spLbl = document.createElement('label');
    spLbl.className = 'checkbox-label';
    spLbl.style.cssText = 'margin:0; color:#9a3412; font-weight:600;';
    const spChk = document.createElement('input');
    spChk.type = 'checkbox';
    spChk.id = 'inv-set-special';
    spLbl.appendChild(spChk);
    spLbl.appendChild(document.createTextNode('🏷️ 標記為「特價品」（POS 結帳時鎖定不參與整筆訂單折扣，防止重複打折）'));
    spWrap.appendChild(spLbl);

    grid.appendChild(spWrap);
    grid.appendChild(makeField('inv-set-safety', '安全庫存警戒值', 'number', '預設 3'));
    grid.appendChild(makeField('inv-set-cost', '最近進價（內部成本）', 'number', '留空不變更'));
    grid.appendChild(makeField('inv-set-supplier', '預設供應商名稱', 'text', '例：韓國東大門批發商', true));
    grid.appendChild(makeField('inv-set-wa', '批價 A', 'number', '留空依折扣'));
    grid.appendChild(makeField('inv-set-wb', '批價 B', 'number', '留空依折扣'));
    grid.appendChild(makeField('inv-set-wc', '批價 C', 'number', '留空依折扣'));
    body.appendChild(grid);

    const foot = document.createElement('div'); foot.className = 'modal-foot';
    const hint = document.createElement('span'); hint.style.cssText = 'font-size:12px; color:#64748b;'; hint.textContent = '庫存數量請走進貨、調撥或盤點以留存完整流水';
    const tools = document.createElement('div'); tools.className = 'toolbar-group';
    const btnCancel = document.createElement('button'); btnCancel.type = 'button'; btnCancel.className = 'btn btn-outline'; btnCancel.textContent = '取消';
    btnCancel.addEventListener('click', () => this.closeSettingsModal());
    const btnSave = document.createElement('button'); btnSave.type = 'button'; btnSave.id = 'btn-inv-save-settings'; btnSave.className = 'btn btn-success'; btnSave.textContent = '💾 儲存參數';
    btnSave.addEventListener('click', () => this.saveSettingsModal());
    tools.appendChild(btnCancel); tools.appendChild(btnSave);
    foot.appendChild(hint); foot.appendChild(tools);

    box.appendChild(head); box.appendChild(body); box.appendChild(foot);
    overlay.appendChild(box);
    overlay.addEventListener('click', e => { if (e.target === overlay) this.closeSettingsModal(); });
    document.body.appendChild(overlay);
  },

  openSettingsModal: function(item) {
    this.editingItem = item;
    const titleEl = document.getElementById('inv-set-modal-title');
    const bannerEl = document.getElementById('inv-set-readonly-stock');
    if (titleEl) titleEl.textContent = `⚙️ 補貨、特價與批價設定：[${item.id}] ${item.name}`;
    if (bannerEl) {
      bannerEl.textContent = `🟦 倉庫：實 ${item.whPhysical ?? item.physical} / 扣 ${item.whReserved ?? item.reserved} / 可用 ${item.whAvailable ?? item.available}　｜　🟩 門市：實 ${item.stPhysical ?? 0} / 扣 ${item.stReserved ?? 0} / 可用 ${item.stAvailable ?? 0}`;
    }
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = (v === '' || v === null || v === undefined) ? '' : String(v); };
    setVal('inv-set-safety', item.safetyStock);
    setVal('inv-set-cost', item.lastCost);
    setVal('inv-set-supplier', item.supplier);
    setVal('inv-set-wa', item.wholesaleA);
    setVal('inv-set-wb', item.wholesaleB);
    setVal('inv-set-wc', item.wholesaleC);
    const spChk = document.getElementById('inv-set-special');
    if (spChk) spChk.checked = Boolean(item.isSpecialPrice);

    document.getElementById('inv-settings-modal')?.classList.add('open');
  },

  closeSettingsModal: function() {
    this.editingItem = null;
    document.getElementById('inv-settings-modal')?.classList.remove('open');
  },

  saveSettingsModal: async function() {
    if (!this.editingItem) return;
    const btn = document.getElementById('btn-inv-save-settings');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 寫入中...'; }

    const getVal = id => (document.getElementById(id)?.value || '').trim();
    try {
      const json = await AdminCore.apiPost('updateStockSettings', {
        productId: this.editingItem.id,
        isSpecialPrice: Boolean(document.getElementById('inv-set-special')?.checked),
        safetyStock: getVal('inv-set-safety'),
        supplier: getVal('inv-set-supplier'),
        lastCost: getVal('inv-set-cost'),
        wholesaleA: getVal('inv-set-wa'),
        wholesaleB: getVal('inv-set-wb'),
        wholesaleC: getVal('inv-set-wc')
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      this.closeSettingsModal();
      await this.loadOverview();
    } catch (err) {
      alert('❌ 儲存失敗：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '💾 儲存參數'; }
    }
  }
};

document.addEventListener('DOMContentLoaded', () => window.AdminInventory.init());
