// =========================================================================
// AdminInventory — 模組拆分檔 Part 2/3 (admin-inventory-p2.js)
// 載入順序無關：自動合併至 window.AdminInventory
// =========================================================================
window.AdminInventory = Object.assign(window.AdminInventory || {}, {
  _renderStockRootScaffold: function() {
    const root = document.getElementById('inv-stock-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '雙據點庫存與四層儲位總覽（🟦 倉庫 ／ 🟩 門市）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '倉庫與門市獨立核算「實體 − 預扣 ＝ 可用」，並以「道－架－層－格」管理雙據點儲位，點擊任一儲位標籤即可快速修改。';
    titleWrap.appendChild(h3);
    titleWrap.appendChild(desc);

    const headTools = document.createElement('div');
    headTools.className = 'toolbar-group';
    headTools.style.cssText = 'gap:8px; flex-wrap:wrap;';

    const btnExportLow = document.createElement('button');
    btnExportLow.type = 'button';
    btnExportLow.className = 'btn btn-info';
    btnExportLow.textContent = '⬇️ 匯出補貨與儲位表';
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
    btnSubOverview.textContent = '📦 雙據點庫存、儲位與批價總表';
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
    searchInp.placeholder = '刷入 QR 或輸入編號、品名、供應商、儲位...';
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

    const aisleSel = document.createElement('select');
    aisleSel.id = 'inv-stock-aisle-filter';
    aisleSel.className = 'input-ctrl';
    aisleSel.title = '依四層儲位走道或未設儲位篩選';
    aisleSel.addEventListener('change', () => {
      this.stockAisleFilter = aisleSel.value;
      this.stockPage = 1;
      this._renderStockOverviewTable();
    });

    const sortSel = document.createElement('select');
    sortSel.id = 'inv-stock-sort';
    sortSel.className = 'input-ctrl';
    [
      { v: 'ALERT_FIRST', l: '排序：預警優先' },
      { v: 'WH_ROUTE', l: '🧭 依倉庫儲位動線 (道➔架➔層➔格)' },
      { v: 'ST_ROUTE', l: '🧭 依門市儲位動線 (道➔架➔層➔格)' }
    ].forEach(o => {
      const opt = document.createElement('option');
      opt.value = o.v;
      opt.textContent = o.l;
      sortSel.appendChild(opt);
    });
    sortSel.addEventListener('change', () => {
      this.stockSortMode = sortSel.value;
      this.stockPage = 1;
      this._renderStockOverviewTable();
    });

    const summaryPill = document.createElement('span');
    summaryPill.id = 'inv-stock-count-pill';
    summaryPill.className = 'pill pill-off';
    summaryPill.textContent = '等待同步...';

    filterBar.appendChild(searchInp);
    filterBar.appendChild(filterSel);
    filterBar.appendChild(aisleSel);
    filterBar.appendChild(sortSel);
    filterBar.appendChild(summaryPill);
    panelOverview.appendChild(filterBar);

    const tblWrap = document.createElement('div');
    tblWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const headTr = document.createElement('tr');
    ['商品編號 / 標籤', '商品名稱 / 供應商', '🟦 倉庫庫存 / 儲位', '🟩 門市庫存 / 儲位', '全館可用 (安全線)', '定價 / 進價 / 批價', '操作'].forEach(txt => {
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
      '跨倉調出', '跨倉調入', '門市支援撥出', '門市支援入倉鎖定', '自取調出門市', '自取入店鎖定',
      '取消調撥釋放', '釋放預扣', '訂單轉銷出貨', '現場散客銷售', '倉庫直銷出貨', '盤盈調整', '盤虧調整', '盤點確認', '作廢回補'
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

    this._syncAisleFilterOptions();
  },

  _syncAisleFilterOptions: function() {
    const sel = document.getElementById('inv-stock-aisle-filter');
    if (!sel) return;
    const prev = this.stockAisleFilter || 'ALL';
    sel.textContent = '';

    const addOpt = (val, label) => {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      if (val === prev) opt.selected = true;
      sel.appendChild(opt);
    };

    addOpt('ALL', '📍 全部儲位與走道');
    addOpt('UNSET_WH_STOCK', '⚠️ 倉庫有貨・未設倉庫儲位');
    addOpt('UNSET_ST_STOCK', '⚠️ 門市有貨・未設門市儲位');
    addOpt('UNSET_WH_ALL', '⬜ 全部未設倉庫儲位');
    addOpt('UNSET_ST_ALL', '⬜ 全部未設門市儲位');

    (this.locationAisles.wh || []).forEach(a => addOpt('WH:' + a, `🟦 倉庫走道：${a}`));
    (this.locationAisles.st || []).forEach(a => addOpt('ST:' + a, `🟩 門市分區：${a}`));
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
    const locSum = this.locationSummary || { whSetCount: 0, stSetCount: 0 };
    const whStockUnset = this.items.filter(it => (it.whPhysical ?? it.physical ?? 0) > 0 && !it.whLocation).length;

    const makeCard = (label, valText, subText, onClick, extraClass) => {
      const box = document.createElement('div');
      box.className = 'inv-kpi-box' + (extraClass ? ' ' + extraClass : '');
      const lEl = document.createElement('div'); lEl.className = 'inv-kpi-label'; lEl.textContent = label;
      const vEl = document.createElement('div'); vEl.className = 'inv-kpi-val'; vEl.textContent = valText;
      const sEl = document.createElement('div'); sEl.className = 'inv-kpi-sub'; sEl.textContent = subText;
      box.appendChild(lEl); box.appendChild(vEl); box.appendChild(sEl);
      if (typeof onClick === 'function') box.addEventListener('click', onClick);
      return box;
    };

    const jumpFilter = (filterVal, aisleVal) => {
      this._switchStockSubTab('overview');
      this.stockFilter = filterVal || 'ALL';
      this.stockAisleFilter = aisleVal || 'ALL';
      this.stockPage = 1;
      const fSel = document.getElementById('inv-stock-filter');
      const aSel = document.getElementById('inv-stock-aisle-filter');
      if (fSel) fSel.value = this.stockFilter;
      if (aSel) aSel.value = this.stockAisleFilter;
      this._renderStockOverviewTable();
    };

    const alertTotal = (k.lowStockCount || 0) + (k.outOfStockCount || 0);
    row.appendChild(makeCard('🟦 倉庫可用庫存', `${Number(k.whAvailable || 0).toLocaleString()} 件`, `實體 ${k.whPhysical || 0} ｜ 已設儲位 ${locSum.whSetCount} 款`, () => jumpFilter('WH_HAS', 'ALL'), 'wh-card'));
    row.appendChild(makeCard('🟩 門市可用庫存', `${Number(k.stAvailable || 0).toLocaleString()} 件`, `實體 ${k.stPhysical || 0} ｜ 已設儲位 ${locSum.stSetCount} 款`, () => jumpFilter('ST_HAS', 'ALL'), 'st-card'));
    row.appendChild(makeCard('📍 倉庫現貨未設儲位', `${whStockUnset} 款`, whStockUnset > 0 ? '點擊立即篩選並補齊儲位' : '全部現貨皆已設四層儲位', () => jumpFilter('ALL', 'UNSET_WH_STOCK'), whStockUnset > 0 ? 'alert-card' : ''));
    row.appendChild(makeCard('⚠️ 補貨與缺貨預警', `${alertTotal} 項`, `低庫存 ${k.lowStockCount || 0} ｜ 缺貨 ${k.outOfStockCount || 0} ｜ 特價 ${k.specialPriceCount || 0}`, () => jumpFilter('ALERT', 'ALL'), alertTotal > 0 ? 'alert-card' : ''));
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

  _buildLocStockCell: function(item, isStore) {
    const wrap = document.createElement('div');
    wrap.className = 'inv-loc-stack';

    const phys = isStore ? (item.stPhysical ?? 0) : (item.whPhysical ?? item.physical ?? 0);
    const resv = isStore ? (item.stReserved ?? 0) : (item.whReserved ?? item.reserved ?? 0);
    const avail = isStore ? (item.stAvailable ?? 0) : (item.whAvailable ?? item.available ?? 0);
    const locStr = isStore ? item.stLocation : item.whLocation;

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
    wrap.appendChild(box);

    const locBtn = document.createElement('button');
    locBtn.type = 'button';
    locBtn.className = 'inv-loc-click';
    locBtn.title = `點擊設定或修改${isStore ? '門市' : '倉庫'}四層儲位`;
    locBtn.appendChild(this.createLocBadge(locStr, isStore ? '門市' : '倉庫', {
      noPrefix: true,
      emptyText: '📍 未設儲位（點此設定）'
    }));
    locBtn.addEventListener('click', () => this.openLocationEditor(item));
    wrap.appendChild(locBtn);

    return wrap;
  },

});
