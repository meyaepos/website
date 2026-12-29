// 檔案路徑：GitHub / js/admin/reports/admin-reports.js
/**
 * 檔案路徑：GitHub / js/admin/reports/admin-reports.js
 * 模組：報表中心大一統（業績儀表板與圖表 ＋ 全欄位可選 Excel 匯出 ＋ Google Drive 四大分類一鍵歸檔 ＋ 老闆／會計限定出缺勤打卡報表）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement / createElementNS + textContent) 繪製圖表、卡片與彈窗，零 innerHTML 防 XSS
 * 2. 報表查詢與歸檔統一走 AdminCore.apiPost（POST JSON Body 驗證 reports 權限），前端零硬編碼機密或資料夾 ID
 * 3. 「出缺勤打卡報表」卡片嚴格依 AdminState.permissions.attendanceAdmin === true 控制顯示，且後端同步強制二次驗證
 * 4. 登出時主動關閉彈窗並清空記憶體報表快取，防止共用裝置殘留財務與人事明細
 */
window.AdminReports = Object.assign(window.AdminReports || {}, {
  loaded: false,
  isLoading: false,
  reportData: null,
  activeView: 'dashboard', // 'dashboard' | 'export_center'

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
        this._refreshAttendanceCardVisibility();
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
        this._refreshAttendanceCardVisibility();
        if (AdminState.activeTabId === 'tab-rpt-boss') this.loadReport();
      });
    }
  },

  resetMemoryState: function() {
    this.loaded = false;
    this.reportData = null;
    this.closeDetailModal();
    const expModal = document.getElementById('rpt-unified-export-modal');
    if (expModal) expModal.remove();
    this._renderReportBody();
  },

  _isAttendanceAdmin: function() {
    if (typeof AdminState === 'undefined' || !AdminState) return false;
    return Boolean(
      (AdminState.permissions && AdminState.permissions.attendanceAdmin === true) ||
      AdminState.attendanceAdmin === true ||
      (AdminState.admin && AdminState.admin.attendanceAdmin === true)
    );
  },

  _refreshAttendanceCardVisibility: function() {
    const card = document.getElementById('rpt-export-card-attendance');
    if (card) card.style.display = this._isAttendanceAdmin() ? '' : 'none';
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

  _sanitizeExcelVal: function(val) {
    if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
    let s = String(val === null || val === undefined ? '' : val).replace(/\u0000/g, '');
    if (this.FORMULA_PREFIX_REGEX.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
    return s;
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
      .rpt-view-switch { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:14px; padding-bottom:10px; border-bottom:1px solid #e2e8f0; }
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
      .rpt-exp-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(290px, 1fr)); gap:14px; margin-top:12px; }
      .rpt-exp-card { background:#ffffff; border:1px solid #cbd5e1; border-radius:12px; padding:16px; display:flex; flex-direction:column; justify-content:space-between; gap:12px; transition:border-color 0.15s ease, box-shadow 0.15s ease; }
      .rpt-exp-card:hover { border-color:#2563eb; box-shadow:0 6px 18px rgba(37,99,235,0.08); }
      .rpt-exp-card.restricted { border-color:#f59e0b; background:#fffbeb; }
      .rpt-exp-folder { display:inline-block; font-size:11.5px; font-weight:600; color:#1d4ed8; background:#eff6ff; padding:2px 8px; border-radius:999px; margin-top:4px; }
      .rpt-field-chips { display:flex; flex-wrap:wrap; gap:6px; padding:10px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; max-height:175px; overflow-y:auto; }
      .rpt-field-chip { display:inline-flex; align-items:center; gap:5px; padding:4px 9px; background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; font-size:12.5px; cursor:pointer; user-select:none; }
    `;
    document.head.appendChild(style);
  },

  // ================= 1. 主骨架：業績儀表板 ＋ 報表大一統匯出中心 =================

  _renderScaffold: function() {
    const root = document.getElementById('rpt-boss-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';

    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '報表中心大一統（業績儀表板 ＋ 全欄位 Excel 匯出與雲端歸檔）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '支援日／週／月即時業績圖表，以及商品主檔、雙據點庫存、銷售明細、盤點幽靈庫存與進貨稽核全欄位可選 Excel 匯出與 Google Drive 自動分類歸檔。';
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

    // 頂部雙視圖切換列
    const viewBar = document.createElement('div');
    viewBar.className = 'rpt-view-switch';
    [
      { id: 'dashboard', label: '📊 業績儀表板與圖表' },
      { id: 'export_center', label: '📥 報表大一統匯出與雲端歸檔' }
    ].forEach(v => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'btn-rpt-view-' + v.id;
      btn.className = v.id === this.activeView ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
      btn.textContent = v.label;
      btn.addEventListener('click', () => this.switchReportView(v.id));
      viewBar.appendChild(btn);
    });
    root.appendChild(viewBar);

    // 視圖 1：業績儀表板
    const dashWrap = document.createElement('div');
    dashWrap.id = 'rpt-view-dashboard';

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
    dashWrap.appendChild(periodBar);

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
      const opt = document.createElement('option'); opt.value = c.v; opt.textContent = c.l; chanSel.appendChild(opt);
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
    dashWrap.appendChild(filterBar);

    const body = document.createElement('div');
    body.id = 'rpt-boss-body';
    dashWrap.appendChild(body);
    root.appendChild(dashWrap);

    // 視圖 2：報表大一統匯出與雲端歸檔中心
    root.appendChild(this._buildUnifiedExportCenter());

    this._renderReportBody();
    this._refreshAttendanceCardVisibility();
  },

  switchReportView: function(viewId) {
    this.activeView = viewId;
    ['dashboard', 'export_center'].forEach(id => {
      const btn = document.getElementById('btn-rpt-view-' + id);
      if (btn) btn.className = (id === viewId) ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    });
    const dWrap = document.getElementById('rpt-view-dashboard');
    const eWrap = document.getElementById('rpt-view-export-center');
    if (dWrap) dWrap.style.display = viewId === 'dashboard' ? '' : 'none';
    if (eWrap) eWrap.style.display = viewId === 'export_center' ? '' : 'none';
    if (viewId === 'export_center') this._refreshAttendanceCardVisibility();
  },

  _buildUnifiedExportCenter: function() {
    const wrap = document.createElement('div');
    wrap.id = 'rpt-view-export-center';
    wrap.style.display = 'none';

    const today = new Date();
    const todayIso = today.toISOString().slice(0, 10);
    const monthStartIso = todayIso.slice(0, 8) + '01';

    const rangeBar = document.createElement('div');
    rangeBar.className = 'rpt-filter-bar';
    const lbl = document.createElement('strong');
    lbl.style.fontSize = '13px';
    lbl.textContent = '📅 匯出日期篩選（銷售／盤點／進貨／出缺勤適用，留空代表匯出全部）：';
    const sInp = document.createElement('input');
    sInp.type = 'date'; sInp.id = 'rpt-exp-start'; sInp.className = 'input-ctrl'; sInp.value = monthStartIso;
    const sep = document.createElement('span'); sep.textContent = '～';
    const eInp = document.createElement('input');
    eInp.type = 'date'; eInp.id = 'rpt-exp-end'; eInp.className = 'input-ctrl'; eInp.value = todayIso;

    const btnThisMonth = document.createElement('button');
    btnThisMonth.type = 'button'; btnThisMonth.className = 'btn btn-outline btn-xs'; btnThisMonth.textContent = '本月';
    btnThisMonth.addEventListener('click', () => { sInp.value = monthStartIso; eInp.value = todayIso; });

    const btnAllTime = document.createElement('button');
    btnAllTime.type = 'button'; btnAllTime.className = 'btn btn-outline btn-xs'; btnAllTime.textContent = '全部區間';
    btnAllTime.addEventListener('click', () => { sInp.value = ''; eInp.value = ''; });

    rangeBar.appendChild(lbl); rangeBar.appendChild(sInp); rangeBar.appendChild(sep);
    rangeBar.appendChild(eInp); rangeBar.appendChild(btnThisMonth); rangeBar.appendChild(btnAllTime);
    wrap.appendChild(rangeBar);

    const grid = document.createElement('div');
    grid.className = 'rpt-exp-grid';

    const cards = [
      {
        type: 'sales_full',
        title: '💰 銷售業績與主分類商品分布報表',
        desc: '包含「銷售單據總表」、「銷售商品明細」與「主分類與商品金額分布（含佔比）」，可自選匯出欄位。',
        folder: '01_銷售與業績報表',
        restricted: false
      },
      {
        type: 'dual_inventory',
        title: '📦 雙據點完整庫存與成本總值表',
        desc: '彙整倉庫與門市之實體、預扣、可用庫存、四層儲位、最新進價與即時庫存成本總值。',
        folder: '02_雙據點庫存總表',
        restricted: false
      },
      {
        type: 'product_master',
        title: '🏷️ 商品主檔全欄位總表',
        desc: '橫跨所有主分類分頁，完整匯出商品編號、名稱、規格、定價、批價、進價、備註等全欄位資料。',
        folder: '02_雙據點庫存總表',
        restricted: false
      },
      {
        type: 'stocktake_ghost',
        title: '👻 盤點盈虧、幽靈庫存與盤點後全庫存',
        desc: '一次產出「盤點盈虧明細」、「幽靈庫存清零清單」與「盤點後最新雙據點全庫存」三份分頁。',
        folder: '03_盤點與幽靈庫存',
        restricted: false
      },
      {
        type: 'inbound_audit',
        title: '📥 進貨成本與進銷存操作稽核報表',
        desc: '包含「進貨明細資料庫（原幣別／匯率／台幣成本）」與「進銷存操作稽核日誌」，供會計對帳查核。',
        folder: '04_進貨成本與操作稽核',
        restricted: false
      },
      {
        type: 'attendance',
        title: '⏰ 出缺勤打卡報表（老闆／會計限定）',
        desc: '匯出「每日明細」（含實作工時、勞基法加班分級與異常燈號）與「原始打卡紀錄」，僅限具備出缺勤管理權限帳號。',
        folder: '05_出缺勤打卡報表',
        restricted: true
      }
    ];

    cards.forEach(c => {
      const card = document.createElement('div');
      card.className = 'rpt-exp-card' + (c.restricted ? ' restricted' : '');
      card.id = 'rpt-export-card-' + c.type;
      if (c.restricted) {
        card.setAttribute('data-require-perm', 'attendanceAdmin');
        card.style.display = this._isAttendanceAdmin() ? '' : 'none';
      }

      const top = document.createElement('div');
      const t = document.createElement('strong');
      t.style.cssText = 'display:block; font-size:15px; color:#0f172a; margin-bottom:6px;';
      t.textContent = c.title;
      const d = document.createElement('div');
      d.style.cssText = 'font-size:12.5px; color:#475569; line-height:1.55;';
      d.textContent = c.desc;
      const f = document.createElement('span');
      f.className = 'rpt-exp-folder';
      f.textContent = '☁️ 歸檔資料夾：' + c.folder;
      top.appendChild(t); top.appendChild(d); top.appendChild(f);

      const act = document.createElement('div');
      act.style.cssText = 'display:flex; gap:8px; flex-wrap:wrap;';
      const btnOpen = document.createElement('button');
      btnOpen.type = 'button';
      btnOpen.className = c.restricted ? 'btn btn-warning btn-sm' : 'btn btn-primary btn-sm';
      btnOpen.style.flex = '1';
      btnOpen.textContent = '🔍 載入資料・選欄位匯出 / 雲端歸檔';
      btnOpen.addEventListener('click', () => {
        if (typeof this.openUnifiedExportModal === 'function') {
          this.openUnifiedExportModal(c.type, btnOpen);
        } else {
          alert('報表匯出模組尚未載入完成，請重新整理頁面。');
        }
      });
      act.appendChild(btnOpen);

      card.appendChild(top); card.appendChild(act);
      grid.appendChild(card);
    });

    wrap.appendChild(grid);
    return wrap;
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
      this._refreshAttendanceCardVisibility();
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
    ctaText.textContent = `📊 本區間【${this._getFilterScopeLabel()}】共銷售 ${detailCount} 款商品（淨售出 ${k.totalSoldUnits || 0} 件・淨額 ${this._fmtMoney(k.totalNetRevenue)}），點擊右側檢視全品項明細或切換至大一統匯出中心。`;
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
  }
});

document.addEventListener('DOMContentLoaded', () => window.AdminReports.init());
