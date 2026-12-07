/**
 * 檔案路徑：/js/admin/reports/admin-reports.js
 * 模組：老闆業績戰情室（單一主分類業績圓餅圖 ＋ 5 價位帶銷量柱狀圖 ＋ 即時類別庫存水位 ＋ PNG 圖片報表下載）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement / createElementNS + textContent) 繪製圖表與表格，零 innerHTML 防 XSS
 * 2. 報表查詢走 AdminCore.apiPost（POST JSON Body 驗權），前端零硬編碼機密或試算表 ID
 * 3. 登出時主動清空記憶體報表資料，防止共用裝置殘留營收與銷售細節
 */
window.AdminReports = {
  loaded: false,
  isLoading: false,
  reportData: null,

  periodType: 'month',
  startDate: '',
  endDate: '',
  channelFilter: 'ALL',
  salespersonFilter: 'ALL',
  includeArchive: false,

  PIE_COLORS: ['#1e3a8a', '#0284c7', '#0d9488', '#d97706', '#dc2626', '#7c3aed', '#475569', '#15803d'],
  BAND_KEYS: ['1000以下', '1001-1499', '1500-1999', '2000-2999', '3000以上'],
  BAND_COLORS: ['#93c5fd', '#60a5fa', '#2563eb', '#1d4ed8', '#1e3a8a'],

  init: function() {
    this._ensureStyles();
    this._renderScaffold();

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
    this._renderReportBody();
  },

  _fmtMoney: function(n) {
    const num = Number(n) || 0;
    return 'NT$ ' + Math.round(num).toLocaleString();
  },

  _ensureStyles: function() {
    if (document.getElementById('meya-rpt-boss-style')) return;
    const style = document.createElement('style');
    style.id = 'meya-rpt-boss-style';
    style.textContent = `
      .rpt-filter-bar { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:14px; padding:10px 12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; }
      .rpt-kpi-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(165px, 1fr)); gap:12px; margin-bottom:16px; }
      .rpt-kpi-card { background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; }
      .rpt-kpi-label { font-size:12px; color:#64748b; margin-bottom:4px; }
      .rpt-kpi-val { font-size:20px; font-weight:700; color:#0f172a; }
      .rpt-kpi-sub { font-size:11.5px; color:#64748b; margin-top:2px; }
      .rpt-charts-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(340px, 1fr)); gap:16px; margin-bottom:16px; }
      .rpt-chart-card { border:1px solid #e2e8f0; border-radius:8px; padding:14px; background:#ffffff; }
      .rpt-chart-title { font-size:14px; font-weight:700; color:#0f172a; margin-bottom:10px; }
      .rpt-legend-list { margin-top:10px; display:flex; flex-direction:column; gap:6px; font-size:12.5px; }
      .rpt-legend-row { display:flex; justify-content:space-between; align-items:center; gap:8px; }
      .rpt-legend-left { display:flex; align-items:center; gap:6px; }
      .rpt-swatch { width:12px; height:12px; border-radius:3px; flex-shrink:0; }
      .rpt-section-title { font-size:14px; font-weight:700; color:#0f172a; margin:16px 0 8px; }
    `;
    document.head.appendChild(style);
  },

  _renderScaffold: function() {
    const root = document.getElementById('rpt-boss-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';

    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '老闆業績戰情室（單一主分類業績 ＋ 5 價位銷量 ＋ 類別庫存水位）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '依單一主分類計算業績金額避免重複計數；支援一鍵輸出高解析 PNG 圖片報表下載。';
    titleWrap.appendChild(h3);
    titleWrap.appendChild(desc);

    const tools = document.createElement('div');
    tools.className = 'toolbar-group';
    tools.style.gap = '8px';

    const btnPng = document.createElement('button');
    btnPng.type = 'button';
    btnPng.id = 'btn-rpt-download-png';
    btnPng.className = 'btn btn-success';
    btnPng.textContent = '🖼️ 下載 PNG 圖片報表';
    btnPng.addEventListener('click', () => this.downloadPngReport());

    const btnReload = document.createElement('button');
    btnReload.type = 'button';
    btnReload.id = 'btn-rpt-reload';
    btnReload.className = 'btn btn-primary';
    btnReload.textContent = '🔄 刷新報表';
    btnReload.addEventListener('click', () => this.loadReport());

    tools.appendChild(btnPng);
    tools.appendChild(btnReload);
    head.appendChild(titleWrap);
    head.appendChild(tools);
    root.appendChild(head);

    const filterBar = document.createElement('div');
    filterBar.className = 'rpt-filter-bar';

    const periodSel = document.createElement('select');
    periodSel.id = 'rpt-period-type';
    periodSel.className = 'input-ctrl';
    [
      { v: 'today', l: '📅 當日' },
      { v: 'week', l: '📆 當週' },
      { v: 'month', l: '🗓️ 當月' },
      { v: 'custom', l: '🎛️ 自訂區間' }
    ].forEach(o => {
      const opt = document.createElement('option');
      opt.value = o.v;
      opt.textContent = o.l;
      periodSel.appendChild(opt);
    });

    const startInp = document.createElement('input');
    startInp.type = 'date';
    startInp.id = 'rpt-start-date';
    startInp.className = 'input-ctrl';

    const endInp = document.createElement('input');
    endInp.type = 'date';
    endInp.id = 'rpt-end-date';
    endInp.className = 'input-ctrl';

    const chanSel = document.createElement('select');
    chanSel.id = 'rpt-channel-filter';
    chanSel.className = 'input-ctrl';
    ['ALL', '現場散客', '倉庫訂單轉銷', '倉庫直接銷售'].forEach(c => {
      const opt = document.createElement('option');
      opt.value = c;
      opt.textContent = c === 'ALL' ? '全部管道' : c;
      chanSel.appendChild(opt);
    });

    const spSel = document.createElement('select');
    spSel.id = 'rpt-salesperson-filter';
    spSel.className = 'input-ctrl';
    const allSpOpt = document.createElement('option');
    allSpOpt.value = 'ALL';
    allSpOpt.textContent = '全部銷售人員';
    spSel.appendChild(allSpOpt);

    const chkArcLbl = document.createElement('label');
    chkArcLbl.className = 'checkbox-label';
    chkArcLbl.style.fontSize = '12.5px';
    const chkArc = document.createElement('input');
    chkArc.type = 'checkbox';
    chkArc.id = 'rpt-include-archive';
    chkArcLbl.appendChild(chkArc);
    chkArcLbl.appendChild(document.createTextNode('含 6 個月前歸檔'));

    const btnApply = document.createElement('button');
    btnApply.type = 'button';
    btnApply.className = 'btn btn-info btn-xs';
    btnApply.textContent = '套用篩選';
    btnApply.addEventListener('click', () => {
      this.periodType = periodSel.value;
      this.startDate = startInp.value;
      this.endDate = endInp.value;
      this.channelFilter = chanSel.value;
      this.salespersonFilter = spSel.value;
      this.includeArchive = chkArc.checked;
      this.loadReport();
    });

    filterBar.appendChild(periodSel);
    filterBar.appendChild(startInp);
    filterBar.appendChild(endInp);
    filterBar.appendChild(chanSel);
    filterBar.appendChild(spSel);
    filterBar.appendChild(chkArcLbl);
    filterBar.appendChild(btnApply);
    root.appendChild(filterBar);

    const body = document.createElement('div');
    body.id = 'rpt-boss-body';
    root.appendChild(body);
    this._renderReportBody();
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
      alert('❌ 產生戰情室報表失敗：' + err.message);
    } finally {
      this.isLoading = false;
      if (btn) { btn.disabled = false; btn.textContent = '🔄 刷新報表'; }
    }
  },

  _syncSalespersonFilter: function() {
    const sel = document.getElementById('rpt-salesperson-filter');
    if (!sel || !this.reportData) return;
    const prev = this.salespersonFilter || 'ALL';
    sel.textContent = '';
    const optAll = document.createElement('option');
    optAll.value = 'ALL';
    optAll.textContent = '全部銷售人員';
    sel.appendChild(optAll);

    (this.reportData.salespeopleOptions || []).forEach(name => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      if (name === prev) opt.selected = true;
      sel.appendChild(opt);
    });
  },

  _renderReportBody: function() {
    const body = document.getElementById('rpt-boss-body');
    if (!body) return;
    body.textContent = '';

    if (!this.reportData) {
      const empty = document.createElement('div');
      empty.className = 'empty-cell';
      empty.textContent = '切換至此分頁時自動載入老闆業績戰情室報表...';
      body.appendChild(empty);
      return;
    }

    const d = this.reportData;
    const k = d.kpis || {};

    // 1. KPI 列
    const kpiGrid = document.createElement('div');
    kpiGrid.className = 'rpt-kpi-grid';
    [
      { l: '💰 區間實收業績', v: this._fmtMoney(k.totalNetRevenue), s: d.range ? d.range.label : '' },
      { l: '🧾 成交單數 / 售出件數', v: `${k.orderCount || 0} 單 / ${k.totalSoldUnits || 0} 件`, s: `客單均價 ${this._fmtMoney(k.avgOrderValue)}` },
      { l: '🏷️ 折讓總金額', v: this._fmtMoney(k.totalDiscount), s: `原價總額 ${this._fmtMoney(k.totalGrossRevenue)}` },
      { l: '📦 現有可用 / 預警款數', v: `${k.liveTotalAvailable || 0} 件`, s: `${k.liveTotalSkus || 0} 款 ｜ 補貨預警 ${k.liveTotalAlertSkus || 0} 款` }
    ].forEach(item => {
      const card = document.createElement('div');
      card.className = 'rpt-kpi-card';
      const l = document.createElement('div'); l.className = 'rpt-kpi-label'; l.textContent = item.l;
      const v = document.createElement('div'); v.className = 'rpt-kpi-val'; v.textContent = item.v;
      const s = document.createElement('div'); s.className = 'rpt-kpi-sub'; s.textContent = item.s;
      card.appendChild(l); card.appendChild(v); card.appendChild(s);
      kpiGrid.appendChild(card);
    });
    body.appendChild(kpiGrid);

    // 2. 雙圖表：單一主分類業績圓餅圖 ＋ 5 大定價帶銷量柱狀圖
    const chartsGrid = document.createElement('div');
    chartsGrid.className = 'rpt-charts-grid';
    chartsGrid.appendChild(this._buildPieCard(d.categoryPie || []));
    chartsGrid.appendChild(this._buildPriceBandCard(d.priceBandBars || []));
    body.appendChild(chartsGrid);

    // 3. 報表當下現有各類別商品總數與庫存水位表
    const secTitle = document.createElement('div');
    secTitle.className = 'rpt-section-title';
    secTitle.textContent = '📊 報表當下各類別商品總數、銷量與庫存水位';
    body.appendChild(secTitle);

    const tWrap = document.createElement('div');
    tWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['主分類', '區間銷量', '區間實收', '現有款數', '實體總數', '可用總數', '補貨預警'].forEach(h => {
      const th = document.createElement('th');
      th.textContent = h;
      hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    (d.categoryStockTable || []).forEach(row => {
      const tr = document.createElement('tr');
      [
        row.category,
        `${row.soldQty} 件`,
        this._fmtMoney(row.soldRevenue),
        `${row.skuCount} 款`,
        `${row.physicalQty} 件`,
        `${row.availableQty} 件`,
        row.lowOrOutSkus > 0 ? `⚠️ ${row.lowOrOutSkus} 款` : '正常'
      ].forEach((val, idx) => {
        const td = document.createElement('td');
        if (idx === 0) { const st = document.createElement('strong'); st.textContent = val; td.appendChild(st); }
        else td.textContent = val;
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    tbl.appendChild(tbody);
    tWrap.appendChild(tbl);
    body.appendChild(tWrap);
  },

  _buildPieCard: function(pieList) {
    const card = document.createElement('div');
    card.className = 'rpt-chart-card';
    const title = document.createElement('div');
    title.className = 'rpt-chart-title';
    title.textContent = '🥧 各主分類業績金額佔比（單一主分類不重複）';
    card.appendChild(title);

    const total = pieList.reduce((s, x) => s + (Number(x.revenue) || 0), 0);
    if (!pieList.length || total <= 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-cell';
      empty.textContent = '此區間尚無成交營收資料';
      card.appendChild(empty);
      return card;
    }

    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 200 200');
    svg.style.cssText = 'width:180px; height:180px; display:block; margin:0 auto;';

    const cx = 100, cy = 100, r = 84;
    let startAngle = -Math.PI / 2;

    pieList.forEach((item, idx) => {
      const val = Number(item.revenue) || 0;
      if (val <= 0) return;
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

    const legend = document.createElement('div');
    legend.className = 'rpt-legend-list';
    pieList.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'rpt-legend-row';
      const left = document.createElement('div');
      left.className = 'rpt-legend-left';
      const sw = document.createElement('span');
      sw.className = 'rpt-swatch';
      sw.style.background = this.PIE_COLORS[idx % this.PIE_COLORS.length];
      const name = document.createElement('span');
      name.textContent = `${item.category}（${item.qty}件・${item.sharePercent}%）`;
      left.appendChild(sw); left.appendChild(name);

      const right = document.createElement('strong');
      right.textContent = this._fmtMoney(item.revenue);
      row.appendChild(left); row.appendChild(right);
      legend.appendChild(row);
    });
    card.appendChild(legend);
    return card;
  },

  _buildPriceBandCard: function(bandBars) {
    const card = document.createElement('div');
    card.className = 'rpt-chart-card';
    const title = document.createElement('div');
    title.className = 'rpt-chart-title';
    title.textContent = '📊 5 大定價區間銷售數量分佈';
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

  /**
   * 將老闆戰情室核心摘要與圖表渲染至 Canvas 並自動下載高清 PNG 圖片
   */
  downloadPngReport: function() {
    if (!this.reportData) {
      alert('請先載入戰情室報表資料再下載圖片');
      return;
    }
    const d = this.reportData;
    const k = d.kpis || {};
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 760;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 26px "Noto Sans TC", sans-serif';
    ctx.fillText('MEYA 老闆業績戰情室報表', 40, 52);

    ctx.fillStyle = '#475569';
    ctx.font = '15px "Noto Sans TC", sans-serif';
    ctx.fillText(`區間：${d.range ? d.range.label : ''}　｜　產出時間：${d.generatedAt || ''}`, 40, 82);

    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(40, 102, 1120, 92);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 18px "Noto Sans TC", sans-serif';
    ctx.fillText(`實收業績：${this._fmtMoney(k.totalNetRevenue)}　｜　成交單數：${k.orderCount || 0} 單　｜　售出件數：${k.totalSoldUnits || 0} 件　｜　現有可用庫存：${k.liveTotalAvailable || 0} 件`, 60, 155);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 18px "Noto Sans TC", sans-serif';
    ctx.fillText('各主分類業績排行（單一主分類）', 40, 240);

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
    ctx.fillText('5 大定價區間銷售數量', 630, 240);

    let by = 276;
    (d.priceBandBars || []).forEach((b, idx) => {
      ctx.fillStyle = '#1e293b';
      ctx.font = '15px "Noto Sans TC", sans-serif';
      ctx.fillText(`${b.band}：${b.totalQty || 0} 件`, 630, by);
      ctx.fillStyle = this.BAND_COLORS[idx % this.BAND_COLORS.length];
      const w = Math.min(480, Math.max(8, (Number(b.totalQty) || 0) * 12));
      ctx.fillRect(630, by + 8, w, 14);
      by += 44;
    });

    const link = document.createElement('a');
    const stamp = (d.generatedAt || '').slice(0, 10) || 'report';
    link.download = `MEYA_老闆戰情室_${stamp}.png`;
    link.href = canvas.toDataURL('image/png');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
};

document.addEventListener('DOMContentLoaded', () => window.AdminReports.init());
