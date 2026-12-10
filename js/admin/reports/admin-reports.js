/**
 * 檔案路徑：/js/admin/reports/admin-reports.js
 * 模組：業績報表（一鍵日／週／月／指定區間查詢 ＋ 完整商品銷售詳表彈窗 ＋ 雙據點庫存水位 ＋ PNG／CSV 匯出）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement / createElementNS + textContent) 繪製圖表、詳表與彈窗，零 innerHTML 防 XSS
 * 2. 報表查詢走 AdminCore.apiPost（POST JSON Body 驗證 reports 權限），前端零硬編碼機密或試算表 ID
 * 3. 商品銷售詳表 CSV 匯出強制防範試算表公式注入（=、+、-、@ 與控制字元加單引號前綴）
 * 4. 登出時主動關閉詳表彈窗並清空記憶體營收資料，防止共用裝置殘留財務明細
 */
window.AdminReports = {
  loaded: false,
  isLoading: false,
  reportData: null,

  periodType: 'today',
  startDate: '',
  endDate: '',
  channelFilter: 'ALL',
  salespersonFilter: 'ALL',
  includeArchive: false,

  detailSearch: '',
  detailCatFilter: 'ALL',
  detailSortBy: 'revenue_desc',

  FORMULA_PREFIX_REGEX: /^[\t\r\n ]*[=+\-@]/,
  PIE_COLORS: ['#1e3a8a', '#0284c7', '#0d9488', '#d97706', '#dc2626', '#7c3aed', '#475569', '#15803d'],
  BAND_KEYS: ['1000以下', '1001-1499', '1500-1999', '2000-2999', '3000以上'],
  BAND_COLORS: ['#93c5fd', '#60a5fa', '#2563eb', '#1d4ed8', '#1e3a8a'],

  init: function() {
    this._ensureStyles();
    this._renderScaffold();
    this._ensureDetailModal();

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-rpt-boss', () => {
        if (!this.loaded && !this.isLoading && AdminCore.getSessionToken()) {
          this.loadReport();
        }
      });
    }

    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) logoutBtn.addEventListener('click', () => this.resetMemoryState());

    const reloadBtn = document.getElementById('btn-reload');
    if (reloadBtn) {
      reloadBtn.addEventListener('click', () => {
        this.loaded = false;
        if (AdminState.activeTabId === 'tab-rpt-boss') this.loadReport();
      });
    }
  },

  resetMemoryState: function() {
    this.loaded = false;
    this.reportData = null;
    this.closeDetailModal();
    this._renderReportBody();
  },

  _fmtMoney: function(n) {
    const num = Number(n) || 0;
    return 'NT$ ' + Math.round(num).toLocaleString();
  },

  _sanitizeCsvCell: function(val) {
    let s = String(val === null || val === undefined ? '' : val).replace(/\u0000/g, '').trim();
    if (this.FORMULA_PREFIX_REGEX.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  },

  _getFilterScopeLabel: function() {
    const chLabel = this.channelFilter === 'ALL' ? '全部管道' : this.channelFilter;
    const spLabel = this.salespersonFilter === 'ALL' ? '全部人員' : this.salespersonFilter;
    return `${chLabel} ／ ${spLabel}`;
  },

  _ensureStyles: function() {
    if (document.getElementById('meya-rpt-boss-style')) return;
    const style = document.createElement('style');
    style.id = 'meya-rpt-boss-style';
    style.textContent = `
      .rpt-period-tabs { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:10px; align-items:center; }
      .rpt-period-btn { padding:8px 16px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#334155; font-size:13px; font-weight:700; cursor:pointer; transition:all 0.15s ease; }
      .rpt-period-btn:hover { border-color:#2563eb; color:#1d4ed8; }
      .rpt-period-btn.active { background:#0f172a; color:#ffffff; border-color:#0f172a; }
      .rpt-filter-bar { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:14px; padding:10px 12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; }
      .rpt-kpi-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(185px, 1fr)); gap:12px; margin-bottom:16px; }
      .rpt-kpi-card { background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; }
      .rpt-kpi-card.clickable { cursor:pointer; background:#eff6ff; border-color:#93c5fd; }
      .rpt-kpi-card.clickable:hover { border-color:#2563eb; }
      .rpt-kpi-label { font-size:12px; color:#64748b; margin-bottom:4px; font-weight:600; }
      .rpt-kpi-val { font-size:20px; font-weight:700; color:#0f172a; }
      .rpt-kpi-sub { font-size:11.5px; color:#64748b; margin-top:3px; }
      .rpt-detail-cta { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; padding:12px 16px; margin-bottom:16px; background:#f0fdf4; border:1px solid #86efac; border-radius:8px; }
      .rpt-charts-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(340px, 1fr)); gap:16px; margin-bottom:16px; }
      .rpt-chart-card { border:1px solid #e2e8f0; border-radius:8px; padding:14px; background:#ffffff; }
      .rpt-chart-title { font-size:14px; font-weight:700; color:#0f172a; margin-bottom:10px; }
      .rpt-legend-list { margin-top:10px; display:flex; flex-direction:column; gap:6px; font-size:12.5px; }
      .rpt-legend-row { display:flex; justify-content:space-between; align-items:center; gap:8px; }
      .rpt-legend-left { display:flex; align-items:center; gap:6px; }
      .rpt-swatch { width:12px; height:12px; border-radius:3px; flex-shrink:0; }
      .rpt-section-title { font-size:14px; font-weight:700; color:#0f172a; margin:16px 0 8px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; }
    `;
    document.head.appendChild(style);
  },

  // ================= 1. 主骨架：一鍵日／週／月／指定區間查詢 =================

  _renderScaffold: function() {
    const root = document.getElementById('rpt-boss-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';

    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '業績報表（日／週／月一鍵查詢 ＋ 完整商品銷售詳表）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '點擊日／週／月或指定區間立即統計淨銷售額、結帳筆數、總件數與退換貨沖銷，並可依門市 POS、倉庫 POS 與訂單轉銷分流檢視。';
    titleWrap.appendChild(h3); titleWrap.appendChild(desc);

    const tools = document.createElement('div');
    tools.className = 'toolbar-group'; tools.style.cssText = 'gap:8px; flex-wrap:wrap;';

    const btnDetail = document.createElement('button');
    btnDetail.type = 'button'; btnDetail.id = 'btn-rpt-open-detail-top'; btnDetail.className = 'btn btn-info';
    btnDetail.textContent = '📋 打開商品銷售詳表';
    btnDetail.addEventListener('click', () => this.openDetailModal());

    const btnPng = document.createElement('button');
    btnPng.type = 'button'; btnPng.id = 'btn-rpt-download-png'; btnPng.className = 'btn btn-success';
    btnPng.textContent = '🖼️ 下載 PNG 報表';
    btnPng.addEventListener('click', () => this.downloadPngReport());

    const btnReload = document.createElement('button');
    btnReload.type = 'button'; btnReload.id = 'btn-rpt-reload'; btnReload.className = 'btn btn-primary';
    btnReload.textContent = '🔄 刷新';
    btnReload.addEventListener('click', () => this.loadReport());

    tools.appendChild(btnDetail); tools.appendChild(btnPng); tools.appendChild(btnReload);
    head.appendChild(titleWrap); head.appendChild(tools);
    root.appendChild(head);

    const periodBar = document.createElement('div');
    periodBar.className = 'rpt-period-tabs';

    [
      { v: 'today', l: '📅 當日業績' },
      { v: 'week', l: '📆 當週業績' },
      { v: 'month', l: '🗓️ 當月業績' },
      { v: 'custom', l: '🎛️ 指定日期區間' }
    ].forEach(p => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rpt-period-btn' + (this.periodType === p.v ? ' active' : '');
      btn.setAttribute('data-period', p.v);
      btn.textContent = p.l;
      btn.addEventListener('click', () => this.selectPeriod(p.v));
      periodBar.appendChild(btn);
    });
    root.appendChild(periodBar);

    const filterBar = document.createElement('div');
    filterBar.className = 'rpt-filter-bar';

    const customDateWrap = document.createElement('div');
    customDateWrap.id = 'rpt-custom-date-wrap';
    customDateWrap.style.cssText = 'display:none; align-items:center; gap:6px; flex-wrap:wrap;';

    const startInp = document.createElement('input');
    startInp.type = 'date'; startInp.id = 'rpt-start-date'; startInp.className = 'input-ctrl';
    const tilde = document.createElement('span'); tilde.textContent = '～';
    const endInp = document.createElement('input');
    endInp.type = 'date'; endInp.id = 'rpt-end-date'; endInp.className = 'input-ctrl';
    const btnGoCustom = document.createElement('button');
    btnGoCustom.type = 'button'; btnGoCustom.className = 'btn btn-primary btn-xs'; btnGoCustom.textContent = '🔍 查詢區間';
    btnGoCustom.addEventListener('click', () => {
      this.periodType = 'custom';
      this.startDate = startInp.value;
      this.endDate = endInp.value;
      if (!this.startDate || !this.endDate) { alert('請選擇完整的起始與結束日期！'); return; }
      this.loadReport();
    });
    customDateWrap.appendChild(startInp); customDateWrap.appendChild(tilde);
    customDateWrap.appendChild(endInp); customDateWrap.appendChild(btnGoCustom);

    const chanSel = document.createElement('select');
    chanSel.id = 'rpt-channel-filter'; chanSel.className = 'input-ctrl';
    [
      { v: 'ALL', l: '全部管道（門市＋倉庫）' },
      { v: '門市 POS', l: '🟩 門市 POS' },
      { v: '倉庫 POS', l: '🟦 倉庫 POS' },
      { v: '倉庫訂單轉銷', l: '📦 倉庫訂單轉銷' },
      { v: '換貨補單', l: '🔄 換貨補單' }
    ].forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.v;
      opt.textContent = c.l;
      chanSel.appendChild(opt);
    });
    chanSel.addEventListener('change', () => { this.channelFilter = chanSel.value; this.loadReport(); });

    const spSel = document.createElement('select');
    spSel.id = 'rpt-salesperson-filter'; spSel.className = 'input-ctrl';
    const allSpOpt = document.createElement('option'); allSpOpt.value = 'ALL'; allSpOpt.textContent = '全部銷售人員';
    spSel.appendChild(allSpOpt);
    spSel.addEventListener('change', () => { this.salespersonFilter = spSel.value; this.loadReport(); });

    const chkArcLbl = document.createElement('label');
    chkArcLbl.className = 'checkbox-label'; chkArcLbl.style.fontSize = '12.5px';
    const chkArc = document.createElement('input'); chkArc.type = 'checkbox'; chkArc.id = 'rpt-include-archive';
    chkArc.addEventListener('change', () => { this.includeArchive = chkArc.checked; this.loadReport(); });
    chkArcLbl.appendChild(chkArc);
    chkArcLbl.appendChild(document.createTextNode('併入 6 個月前歷史歸檔'));

    filterBar.appendChild(customDateWrap);
    filterBar.appendChild(chanSel);
    filterBar.appendChild(spSel);
    filterBar.appendChild(chkArcLbl);
    root.appendChild(filterBar);

    const body = document.createElement('div');
    body.id = 'rpt-boss-body';
    root.appendChild(body);
    this._renderReportBody();
  },

  selectPeriod: function(mode) {
    this.periodType = mode;
    document.querySelectorAll('.rpt-period-btn').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-period') === mode);
    });

    const customWrap = document.getElementById('rpt-custom-date-wrap');
    if (customWrap) customWrap.style.display = mode === 'custom' ? 'inline-flex' : 'none';

    if (mode === 'custom') {
      const sInp = document.getElementById('rpt-start-date');
      const eInp = document.getElementById('rpt-end-date');
      if (sInp && eInp && (!sInp.value || !eInp.value)) {
        const today = new Date().toISOString().slice(0, 10);
        sInp.value = today.slice(0, 8) + '01';
        eInp.value = today;
      }
      this.startDate = sInp ? sInp.value : '';
      this.endDate = eInp ? eInp.value : '';
      if (this.startDate && this.endDate) this.loadReport();
    } else {
      this.loadReport();
    }
  },

  loadReport: async function() {
    if (this.isLoading) return;
    this.isLoading = true;
    const btn = document.getElementById('btn-rpt-reload');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 統計中...'; }

    try {
      const json = await AdminCore.apiPost('getBossReport', {
        periodType: this.periodType,
        startDate: this.startDate,
        endDate: this.endDate,
        channel: this.channelFilter,
        salesPerson: this.salespersonFilter,
        includeArchive: this.includeArchive
      });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      this.reportData = json.data || null;
      this.loaded = true;
      this._syncSalespersonFilter();
      this._renderReportBody();
    } catch (err) {
      alert('❌ 產生業績報表失敗：' + err.message);
    } finally {
      this.isLoading = false;
      if (btn) { btn.disabled = false; btn.textContent = '🔄 刷新'; }
    }
  },

  _syncSalespersonFilter: function() {
    const sel = document.getElementById('rpt-salesperson-filter');
    if (!sel || !this.reportData) return;
    const prev = this.salespersonFilter || 'ALL';
    sel.textContent = '';
    const optAll = document.createElement('option'); optAll.value = 'ALL'; optAll.textContent = '全部銷售人員';
    sel.appendChild(optAll);

    (this.reportData.salespeopleOptions || []).forEach(name => {
      const opt = document.createElement('option'); opt.value = name; opt.textContent = name;
      if (name === prev) opt.selected = true;
      sel.appendChild(opt);
    });
  },

  // ================= 2. 業績報表主內容渲染 =================

  _renderReportBody: function() {
    const body = document.getElementById('rpt-boss-body');
    if (!body) return;
    body.textContent = '';

    if (!this.reportData) {
      const empty = document.createElement('div');
      empty.className = 'empty-cell';
      empty.textContent = '切換至此分頁時自動載入業績報表...';
      body.appendChild(empty);
      return;
    }

    const d = this.reportData;
    const k = d.kpis || {};
    const detailCount = Array.isArray(d.productSalesDetails) ? d.productSalesDetails.length : 0;

    const kpiGrid = document.createElement('div');
    kpiGrid.className = 'rpt-kpi-grid';
    [
      {
        l: '💰 期間淨銷售總金額',
        v: this._fmtMoney(k.totalNetRevenue),
        s: `${d.range ? d.range.label : ''}${k.totalReturnDeduction > 0 ? `（已扣退換貨 -${this._fmtMoney(k.totalReturnDeduction)}）` : ''}`,
        click: null
      },
      {
        l: '🧾 結帳筆數 / 銷售總件數',
        v: `${k.orderCount || 0} 筆 / ${k.totalSoldUnits || 0} 件`,
        s: `客單均價 ${this._fmtMoney(k.avgOrderValue)}${k.totalReturnedUnits > 0 ? ` ｜ 退回 ${k.totalReturnedUnits} 件` : ''}`,
        click: () => this.openDetailModal()
      },
      {
        l: '🏷️ 折讓與退換貨沖銷',
        v: `-${this._fmtMoney((k.totalDiscount || 0) + (k.totalReturnDeduction || 0))}`,
        s: `折扣 ${this._fmtMoney(k.totalDiscount)} ｜ 退換 ${k.returnDocCount || 0} 筆 (${this._fmtMoney(k.totalReturnDeduction)})`,
        click: null
      },
      {
        l: '📦 雙據點現有可用庫存',
        v: `${k.liveTotalAvailable || 0} 件`,
        s: `🟦倉 ${k.liveWhAvailable ?? k.liveTotalAvailable ?? 0} ｜ 🟩門 ${k.liveStAvailable ?? 0} ｜ 預警 ${k.liveTotalAlertSkus || 0} 款`,
        click: null
      }
    ].forEach(item => {
      const card = document.createElement('div');
      card.className = 'rpt-kpi-card' + (item.click ? ' clickable' : '');
      const l = document.createElement('div'); l.className = 'rpt-kpi-label'; l.textContent = item.l;
      const v = document.createElement('div'); v.className = 'rpt-kpi-val'; v.textContent = item.v;
      const s = document.createElement('div'); s.className = 'rpt-kpi-sub'; s.textContent = item.s;
      card.appendChild(l); card.appendChild(v); card.appendChild(s);
      if (item.click) card.addEventListener('click', item.click);
      kpiGrid.appendChild(card);
    });
    body.appendChild(kpiGrid);

    const ctaBar = document.createElement('div');
    ctaBar.className = 'rpt-detail-cta';
    const ctaText = document.createElement('div');
    ctaText.style.cssText = 'font-size:13px; color:#166534; font-weight:600;';
    ctaText.textContent = `📊 本區間【${this._getFilterScopeLabel()}】共銷售 ${detailCount} 款商品（淨售出 ${k.totalSoldUnits || 0} 件・淨額 ${this._fmtMoney(k.totalNetRevenue)}），點擊右側檢視全品項明細。`;
    const ctaBtns = document.createElement('div');
    ctaBtns.className = 'toolbar-group'; ctaBtns.style.gap = '8px';

    const btnOpenDetail = document.createElement('button');
    btnOpenDetail.type = 'button'; btnOpenDetail.className = 'btn btn-success btn-xs';
    btnOpenDetail.textContent = `📋 打開商品銷售詳表 (${detailCount} 款)`;
    btnOpenDetail.addEventListener('click', () => this.openDetailModal());

    const btnCsvDirect = document.createElement('button');
    btnCsvDirect.type = 'button'; btnCsvDirect.className = 'btn btn-outline btn-xs';
    btnCsvDirect.textContent = '⬇️ 匯出詳表 CSV';
    btnCsvDirect.addEventListener('click', () => this.exportProductDetailsCsv());

    ctaBtns.appendChild(btnOpenDetail); ctaBtns.appendChild(btnCsvDirect);
    ctaBar.appendChild(ctaText); ctaBar.appendChild(ctaBtns);
    body.appendChild(ctaBar);

    const chartsGrid = document.createElement('div');
    chartsGrid.className = 'rpt-charts-grid';
    chartsGrid.appendChild(this._buildPieCard(d.categoryPie || []));
    chartsGrid.appendChild(this._buildPriceBandCard(d.priceBandBars || []));
    body.appendChild(chartsGrid);

    const secTitle = document.createElement('div');
    secTitle.className = 'rpt-section-title';
    const stSpan = document.createElement('span');
    stSpan.textContent = '📦 各主分類業績與雙據點庫存水位（🟦 倉庫 ／ 🟩 門市）';
    secTitle.appendChild(stSpan);
    body.appendChild(secTitle);

    const tWrap = document.createElement('div'); tWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['主分類', '淨銷件數', '區間淨實收', '現有款數', '🟦 倉庫可用', '🟩 門市可用', '補貨預警'].forEach(h => {
      const th = document.createElement('th'); th.textContent = h; hTr.appendChild(th);
    });
    thead.appendChild(hTr); tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    (d.categoryStockTable || []).forEach(row => {
      const tr = document.createElement('tr');
      [
        row.category, `${row.soldQty} 件`, this._fmtMoney(row.soldRevenue),
        `${row.skuCount} 款`, `${row.whAvailableQty ?? row.availableQty} 件`,
        `${row.stAvailableQty ?? 0} 件`, row.lowOrOutSkus > 0 ? `⚠️ ${row.lowOrOutSkus} 款` : '正常'
      ].forEach((val, idx) => {
        const td = document.createElement('td');
        if (idx === 0) { const st = document.createElement('strong'); st.textContent = val; td.appendChild(st); }
        else td.textContent = val;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    tbl.appendChild(tbody); tWrap.appendChild(tbl);
    body.appendChild(tWrap);
  },

  _buildPieCard: function(pieList) {
    const card = document.createElement('div'); card.className = 'rpt-chart-card';
    const title = document.createElement('div'); title.className = 'rpt-chart-title';
    title.textContent = '🥧 各主分類淨業績佔比（單一主分類不重複）';
    card.appendChild(title);

    const positiveList = (pieList || []).filter(x => Number(x.revenue) > 0);
    const total = positiveList.reduce((s, x) => s + (Number(x.revenue) || 0), 0);
    if (!positiveList.length || total <= 0) {
      const empty = document.createElement('div'); empty.className = 'empty-cell'; empty.textContent = '此區間尚無正向成交營收資料';
      card.appendChild(empty); return card;
    }

    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 200 200');
    svg.style.cssText = 'width:180px; height:180px; display:block; margin:0 auto;';

    const cx = 100, cy = 100, r = 84;
    let startAngle = -Math.PI / 2;

    positiveList.forEach((item, idx) => {
      const val = Number(item.revenue) || 0;
      const angle = (val / total) * Math.PI * 2;
      const endAngle = startAngle + angle;
      const largeArc = angle > Math.PI ? 1 : 0;

      const x1 = cx + r * Math.cos(startAngle);
      const y1 = cy + r * Math.sin(startAngle);
      const x2 = cx + r * Math.cos(endAngle);
      const y2 = cy + r * Math.sin(endAngle);

      const path = document.createElementNS(ns, 'path');
      const dStr = angle >= Math.PI * 1.999
        ? `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r} Z`
        : `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
      path.setAttribute('d', dStr);
      path.setAttribute('fill', this.PIE_COLORS[idx % this.PIE_COLORS.length]);
      path.setAttribute('stroke', '#ffffff');
      path.setAttribute('stroke-width', '1.5');
      svg.appendChild(path);
      startAngle = endAngle;
    });
    card.appendChild(svg);

    const legend = document.createElement('div'); legend.className = 'rpt-legend-list';
    positiveList.forEach((item, idx) => {
      const row = document.createElement('div'); row.className = 'rpt-legend-row';
      const left = document.createElement('div'); left.className = 'rpt-legend-left';
      const sw = document.createElement('span'); sw.className = 'rpt-swatch'; sw.style.background = this.PIE_COLORS[idx % this.PIE_COLORS.length];
      const name = document.createElement('span'); name.textContent = `${item.category}（${item.qty}件・${item.sharePercent}%）`;
      left.appendChild(sw); left.appendChild(name);
      const right = document.createElement('strong'); right.textContent = this._fmtMoney(item.revenue);
      row.appendChild(left); row.appendChild(right);
      legend.appendChild(row);
    });
    card.appendChild(legend);
    return card;
  },

  _buildPriceBandCard: function(bandBars) {
    const card = document.createElement('div'); card.className = 'rpt-chart-card';
    const title = document.createElement('div'); title.className = 'rpt-chart-title';
    title.textContent = '📊 5 大定價區間淨銷售數量分佈';
    card.appendChild(title);

    const maxQty = Math.max(1, ...(bandBars || []).map(b => Number(b.totalQty) || 0));
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex; flex-direction:column; gap:10px; margin-top:8px;';

    this.BAND_KEYS.forEach((bKey, idx) => {
      const hit = (bandBars || []).find(x => x.band === bKey) || { band: bKey, totalQty: 0 };
      const qty = Number(hit.totalQty) || 0;
      const pct = Math.max(2, Math.round((qty / maxQty) * 100));

      const item = document.createElement('div');
      const top = document.createElement('div');
      top.style.cssText = 'display:flex; justify-content:space-between; font-size:12.5px; margin-bottom:4px;';
      const lbl = document.createElement('span'); lbl.textContent = bKey;
      const val = document.createElement('strong'); val.textContent = `${qty} 件`;
      top.appendChild(lbl); top.appendChild(val);

      const track = document.createElement('div');
      track.style.cssText = 'height:14px; background:#f1f5f9; border-radius:999px; overflow:hidden;';
      const bar = document.createElement('div');
      bar.style.cssText = `width:${pct}%; height:100%; background:${this.BAND_COLORS[idx % this.BAND_COLORS.length]}; border-radius:999px;`;
      track.appendChild(bar);

      item.appendChild(top); item.appendChild(track);
      wrap.appendChild(item);
    });

    card.appendChild(wrap);
    return card;
  },

  // ================= 3. 完整商品銷售詳表彈窗與 CSV 匯出 =================

  _ensureDetailModal: function() {
    if (document.getElementById('rpt-detail-modal')) return;

    const overlay = document.createElement('div');
    overlay.id = 'rpt-detail-modal';
    overlay.className = 'modal-overlay';

    const box = document.createElement('div');
    box.className = 'modal-box edit-modal-box';
    box.style.maxWidth = '960px';

    const head = document.createElement('div'); head.className = 'modal-head';
    const title = document.createElement('span'); title.id = 'rpt-detail-modal-title'; title.textContent = '📋 期間完整商品銷售詳表';
    const closeX = document.createElement('button'); closeX.type = 'button'; closeX.className = 'btn btn-icon-close'; closeX.textContent = '✕';
    closeX.addEventListener('click', () => this.closeDetailModal());
    head.appendChild(title); head.appendChild(closeX);

    const body = document.createElement('div');
    body.className = 'edit-modal-body';
    body.style.padding = '16px 20px';

    const ctrlBar = document.createElement('div');
    ctrlBar.className = 'toolbar-group';
    ctrlBar.style.cssText = 'gap:8px; flex-wrap:wrap; margin-bottom:10px;';

    const sInp = document.createElement('input');
    sInp.type = 'text'; sInp.id = 'rpt-detail-search'; sInp.className = 'input-ctrl'; sInp.style.minWidth = '210px';
    sInp.placeholder = '搜尋商品編號或品名...';
    sInp.addEventListener('input', () => { this.detailSearch = sInp.value; this._renderDetailModalTable(); });

    const cSel = document.createElement('select');
    cSel.id = 'rpt-detail-cat'; cSel.className = 'input-ctrl';
    cSel.addEventListener('change', () => { this.detailCatFilter = cSel.value; this._renderDetailModalTable(); });

    const sortSel = document.createElement('select');
    sortSel.id = 'rpt-detail-sort'; sortSel.className = 'input-ctrl';
    [
      { v: 'revenue_desc', l: '排序：銷售總金額（高 ➔ 低）' },
      { v: 'qty_desc', l: '排序：銷售總件數（高 ➔ 低）' },
      { v: 'sku_asc', l: '排序：商品編號（A ➔ Z）' }
    ].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l; sortSel.appendChild(opt);
    });
    sortSel.addEventListener('change', () => { this.detailSortBy = sortSel.value; this._renderDetailModalTable(); });

    const btnCsv = document.createElement('button');
    btnCsv.type = 'button'; btnCsv.className = 'btn btn-info btn-xs'; btnCsv.textContent = '⬇️ 匯出銷售詳表 CSV';
    btnCsv.addEventListener('click', () => this.exportProductDetailsCsv());

    ctrlBar.appendChild(sInp); ctrlBar.appendChild(cSel); ctrlBar.appendChild(sortSel); ctrlBar.appendChild(btnCsv);
    body.appendChild(ctrlBar);

    const sumLine = document.createElement('div');
    sumLine.id = 'rpt-detail-summary';
    sumLine.style.cssText = 'font-size:13px; font-weight:700; color:#0f172a; margin-bottom:10px; padding:8px 12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px;';
    body.appendChild(sumLine);

    const tWrap = document.createElement('div');
    tWrap.className = 'table-wrap';
    tWrap.style.maxHeight = '420px';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號 / 品名', '主分類', '售出 / 退回', '淨銷總數', '均價', '淨銷售總金額', '現有可用（🟦倉 / 🟩門）'].forEach(h => {
      const th = document.createElement('th'); th.textContent = h; hTr.appendChild(th);
    });
    thead.appendChild(hTr); tbl.appendChild(thead);
    const tbody = document.createElement('tbody'); tbody.id = 'rpt-detail-tbody'; tbl.appendChild(tbody);
    tWrap.appendChild(tbl);
    body.appendChild(tWrap);

    const foot = document.createElement('div'); foot.className = 'modal-foot';
    const hint = document.createElement('span'); hint.style.cssText = 'font-size:12px; color:#64748b;';
    hint.textContent = '數值已扣除期間內作廢與退換貨沖銷';
    const btnClose = document.createElement('button'); btnClose.type = 'button'; btnClose.className = 'btn btn-outline'; btnClose.textContent = '關閉';
    btnClose.addEventListener('click', () => this.closeDetailModal());
    foot.appendChild(hint); foot.appendChild(btnClose);

    box.appendChild(head); box.appendChild(body); box.appendChild(foot);
    overlay.appendChild(box);
    overlay.addEventListener('click', e => { if (e.target === overlay) this.closeDetailModal(); });
    document.body.appendChild(overlay);
  },

  openDetailModal: function() {
    if (!this.reportData) { alert('請先等待業績報表載入完成'); return; }
    this.detailSearch = '';
    this.detailCatFilter = 'ALL';
    this.detailSortBy = 'revenue_desc';

    const sInp = document.getElementById('rpt-detail-search'); if (sInp) sInp.value = '';
    const sortSel = document.getElementById('rpt-detail-sort'); if (sortSel) sortSel.value = 'revenue_desc';

    const titleEl = document.getElementById('rpt-detail-modal-title');
    if (titleEl && this.reportData.range) {
      titleEl.textContent = `📋 完整商品銷售詳表 — ${this.reportData.range.label}（${this._getFilterScopeLabel()}）`;
    }

    const cSel = document.getElementById('rpt-detail-cat');
    if (cSel) {
      cSel.textContent = '';
      const allOpt = document.createElement('option'); allOpt.value = 'ALL'; allOpt.textContent = '全部主分類';
      cSel.appendChild(allOpt);
      const cats = Array.from(new Set((this.reportData.productSalesDetails || []).map(x => x.category).filter(Boolean))).sort();
      cats.forEach(c => {
        const opt = document.createElement('option'); opt.value = c; opt.textContent = c;
        cSel.appendChild(opt);
      });
    }

    this._renderDetailModalTable();
    document.getElementById('rpt-detail-modal')?.classList.add('open');
  },

  closeDetailModal: function() {
    document.getElementById('rpt-detail-modal')?.classList.remove('open');
  },

  _getFilteredDetails: function() {
    const raw = (this.reportData && Array.isArray(this.reportData.productSalesDetails))
      ? this.reportData.productSalesDetails
      : [];
    const kw = String(this.detailSearch || '').trim().toLowerCase();

    const filtered = raw.filter(p => {
      if (this.detailCatFilter !== 'ALL' && p.category !== this.detailCatFilter) return false;
      if (kw && !(`${p.productId} ${p.name} ${p.category}`.toLowerCase().includes(kw))) return false;
      return true;
    });

    const sortMode = this.detailSortBy;
    filtered.sort((a, b) => {
      if (sortMode === 'qty_desc') return (b.netQty - a.netQty) || (b.netRevenue - a.netRevenue);
      if (sortMode === 'sku_asc') return String(a.productId).localeCompare(String(b.productId));
      return (b.netRevenue - a.netRevenue) || (b.netQty - a.netQty);
    });
    return filtered;
  },

  _renderDetailModalTable: function() {
    const tbody = document.getElementById('rpt-detail-tbody');
    const sumEl = document.getElementById('rpt-detail-summary');
    if (!tbody) return;
    tbody.textContent = '';

    const list = this._getFilteredDetails();
    const sumQty = list.reduce((s, x) => s + (Number(x.netQty) || 0), 0);
    const sumRev = list.reduce((s, x) => s + (Number(x.netRevenue) || 0), 0);
    if (sumEl) {
      sumEl.textContent = `篩選結果：共 ${list.length} 款商品 ｜ 淨銷售總件數：${sumQty.toLocaleString()} 件 ｜ 淨銷售總金額：${this._fmtMoney(sumRev)}`;
    }

    if (list.length === 0) {
      const tr = document.createElement('tr'); const td = document.createElement('td');
      td.colSpan = 7; td.className = 'empty-cell'; td.textContent = '此區間／篩選條件尚無商品銷售紀錄';
      tr.appendChild(td); tbody.appendChild(tr); return;
    }

    list.forEach(p => {
      const tr = document.createElement('tr');

      const tdP = document.createElement('td');
      const idEl = document.createElement('strong'); idEl.textContent = p.productId;
      const nEl = document.createElement('div'); nEl.style.cssText = 'font-size:12px; color:#475569;';
      nEl.textContent = p.name + (p.isSpecialPrice ? ' [🏷️特價]' : '');
      tdP.appendChild(idEl); tdP.appendChild(nEl);

      const tdCat = document.createElement('td'); tdCat.textContent = p.category || '未分類';
      const tdRaw = document.createElement('td');
      tdRaw.textContent = p.returnedQty > 0 ? `${p.soldQty} / 退 ${p.returnedQty}` : String(p.soldQty);

      const tdNetQ = document.createElement('td'); tdNetQ.style.fontWeight = '700'; tdNetQ.textContent = `${p.netQty} 件`;
      const tdAvg = document.createElement('td'); tdAvg.textContent = this._fmtMoney(p.avgUnitPrice);
      const tdRev = document.createElement('td'); tdRev.style.cssText = 'font-weight:700; color:#15803d;'; tdRev.textContent = this._fmtMoney(p.netRevenue);

      const tdSt = document.createElement('td');
      tdSt.style.whiteSpace = 'nowrap';
      tdSt.textContent = `🟦${p.whAvailable ?? p.availableStock} / 🟩${p.stAvailable ?? 0}`;

      tr.appendChild(tdP); tr.appendChild(tdCat); tr.appendChild(tdRaw);
      tr.appendChild(tdNetQ); tr.appendChild(tdAvg); tr.appendChild(tdRev); tr.appendChild(tdSt);
      tbody.appendChild(tr);
    });
  },

  exportProductDetailsCsv: function() {
    if (!this.reportData) { alert('尚無可匯出之銷售詳表資料'); return; }
    const list = this._getFilteredDetails();
    if (list.length === 0) { alert('目前篩選結果沒有商品銷售紀錄'); return; }

    const headers = ['商品編號', '商品名稱', '主分類', '特價品', '售出件數', '退回件數', '淨銷售總數', '平均成交單價', '淨銷售總金額', '倉庫可用庫存', '門市可用庫存'];
    const lines = [headers.map(h => this._sanitizeCsvCell(h)).join(',')];
    list.forEach(p => {
      const row = [
        p.productId, p.name, p.category, p.isSpecialPrice ? '是' : '否',
        p.soldQty, p.returnedQty, p.netQty, p.avgUnitPrice, p.netRevenue,
        p.whAvailable ?? p.availableStock, p.stAvailable ?? 0
      ];
      lines.push(row.map(v => this._sanitizeCsvCell(v)).join(','));
    });

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const stamp = (this.reportData.range && this.reportData.range.startDate) ? this.reportData.range.startDate : 'report';
    a.download = `MEYA_商品銷售詳表_${stamp}.csv`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },

  // ================= 4. 高解析 PNG 圖片報表一鍵下載 =================

  downloadPngReport: function() {
    if (!this.reportData) { alert('請先載入業績報表資料再下載圖片'); return; }
    const d = this.reportData;
    const k = d.kpis || {};
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 840;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 28px "Noto Sans TC", sans-serif';
    ctx.fillText('MEYA 業績報表', 40, 52);

    ctx.fillStyle = '#475569';
    ctx.font = '15px "Noto Sans TC", sans-serif';
    ctx.fillText(`統計區間：${d.range ? d.range.label : ''}　｜　範圍：${this._getFilterScopeLabel()}　｜　產出：${d.generatedAt || ''}`, 40, 82);

    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(40, 102, 1200, 96);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 18px "Noto Sans TC", sans-serif';
    ctx.fillText(`淨銷售總額：${this._fmtMoney(k.totalNetRevenue)}　｜　結帳筆數：${k.orderCount || 0} 筆　｜　淨銷件數：${k.totalSoldUnits || 0} 件　｜　客單均價：${this._fmtMoney(k.avgOrderValue)}`, 60, 142);
    ctx.fillStyle = '#475569';
    ctx.font = '15px "Noto Sans TC", sans-serif';
    ctx.fillText(`退換貨沖銷：-${this._fmtMoney(k.totalReturnDeduction)}　｜　雙據點現有可用：倉庫 ${k.liveWhAvailable ?? 0} 件 ／ 門市 ${k.liveStAvailable ?? 0} 件`, 60, 176);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 18px "Noto Sans TC", sans-serif';
    ctx.fillText('各主分類淨業績排行（單一主分類）', 40, 240);

    let y = 276;
    (d.categoryPie || []).slice(0, 8).forEach((c, i) => {
      ctx.fillStyle = this.PIE_COLORS[i % this.PIE_COLORS.length];
      ctx.fillRect(40, y - 14, 16, 16);
      ctx.fillStyle = '#1e293b';
      ctx.font = '15px "Noto Sans TC", sans-serif';
      ctx.fillText(`${c.category}：${this._fmtMoney(c.revenue)}（${c.qty} 件 / ${c.sharePercent}%）`, 66, y);
      y += 32;
    });

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 18px "Noto Sans TC", sans-serif';
    ctx.fillText('5 大定價區間淨銷售件數', 660, 240);

    const maxBand = Math.max(1, ...(d.priceBandBars || []).map(b => Number(b.totalQty) || 0));
    let by = 276;
    (d.priceBandBars || []).forEach((b, idx) => {
      ctx.fillStyle = '#1e293b';
      ctx.font = '15px "Noto Sans TC", sans-serif';
      ctx.fillText(`${b.band}：${b.totalQty || 0} 件`, 660, by);
      ctx.fillStyle = this.BAND_COLORS[idx % this.BAND_COLORS.length];
      const w = Math.max(10, Math.round(((Number(b.totalQty) || 0) / maxBand) * 480));
      ctx.fillRect(660, by + 8, w, 14);
      by += 44;
    });

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 18px "Noto Sans TC", sans-serif';
    ctx.fillText('熱銷商品 TOP 5（完整品項請於系統開啟「商品銷售詳表」）', 40, 560);

    let ty = 598;
    (d.productSalesDetails || []).slice(0, 5).forEach((p, idx) => {
      ctx.fillStyle = '#334155';
      ctx.font = '15px "Noto Sans TC", sans-serif';
      const title = `${idx + 1}. [${p.productId}] ${String(p.name || '').slice(0, 26)}`;
      ctx.fillText(`${title}　—　淨銷 ${p.netQty} 件　｜　${this._fmtMoney(p.netRevenue)}　｜　餘 倉${p.whAvailable}/門${p.stAvailable}`, 40, ty);
      ty += 34;
    });

    const link = document.createElement('a');
    const stamp = (d.generatedAt || '').slice(0, 10) || 'report';
    link.download = `MEYA_業績報表_${stamp}.png`;
    link.href = canvas.toDataURL('image/png');
    document.body.appendChild(link); link.click(); document.body.removeChild(link);
  }
};

document.addEventListener('DOMContentLoaded', () => window.AdminReports.init());
