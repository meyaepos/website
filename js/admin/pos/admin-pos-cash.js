/**
 * 檔案路徑：/js/admin/pos/admin-pos-cash.js
 * 模組：門市／倉庫零用金找零盤點、每日現金核對與 ATM 存入公司帳戶交接中心
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全渲染，零 innerHTML 防 XSS
 * 2. 所有開帳、關帳實盤與 ATM 存款登錄一律經 AdminCore.apiPost（POST JSON Body 驗證 Session）
 * 3. 登出時主動清空記憶體現金流水與存款歷史，防止共用裝置殘留帳務明細
 */
window.AdminPosCash = {
  loaded: false,
  isLoading: false,
  isSubmitting: false,

  selectedLocation: '門市',
  selectedDate: '',
  data: null,

  init: function() {
    this._ensureStyles();
    this._renderScaffold();

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-pos-cash', () => {
        if (AdminCore.getSessionToken()) this.loadOverview();
      });
    }

    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) logoutBtn.addEventListener('click', () => this.resetMemoryState());

    const reloadBtn = document.getElementById('btn-reload');
    if (reloadBtn) {
      reloadBtn.addEventListener('click', () => {
        if (AdminState.activeTabId === 'tab-pos-cash') this.loadOverview();
      });
    }
  },

  resetMemoryState: function() {
    this.loaded = false;
    this.data = null;
    this._renderContent();
  },

  _fmtMoney: function(val) {
    const n = Number(val);
    return Number.isFinite(n) ? ('NT$ ' + Math.round(n).toLocaleString()) : 'NT$ 0';
  },

  _getCurrentUserName: function() {
    return (document.getElementById('admin-identity-badge')?.textContent || '')
      .replace(/^👤\s*/, '').replace(/\s*\[.*\]$/, '').trim();
  },

  _ensureStyles: function() {
    if (document.getElementById('meya-pos-cash-style')) return;
    const style = document.createElement('style');
    style.id = 'meya-pos-cash-style';
    style.textContent = `
      .cd-top-bar { display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:14px; padding:10px 12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; }
      .cd-kpi-row { display:grid; grid-template-columns:repeat(auto-fit, minmax(175px, 1fr)); gap:12px; margin-bottom:14px; }
      .cd-kpi-box { background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; }
      .cd-kpi-box.pending { background:#fff7ed; border-color:#fdba74; }
      .cd-kpi-label { font-size:12px; color:#64748b; margin-bottom:4px; }
      .cd-kpi-val { font-size:20px; font-weight:700; color:#0f172a; }
      .cd-kpi-sub { font-size:11.5px; color:#64748b; margin-top:2px; }
      .cd-step-card { border:1px solid #cbd5e1; border-radius:8px; padding:16px; background:#ffffff; margin-bottom:16px; }
      .cd-step-title { font-size:15px; font-weight:700; color:#0f172a; margin-bottom:10px; }
      .cd-calc-banner { padding:10px 12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; font-size:13px; margin:10px 0; line-height:1.7; }
      .cd-grid-form { display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:10px; }
    `;
    document.head.appendChild(style);
  },

  _renderScaffold: function() {
    const root = document.getElementById('pos-cash-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '零用金找零盤點、每日現金核對與 ATM 存入公司帳戶交接';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '開店先點收找零金 ➔ 系統自動核對當日現金收支 ➔ 關店盤點溢短差並登記 ATM 存款經手人與明細留痕。';
    titleWrap.appendChild(h3); titleWrap.appendChild(desc);

    const tools = document.createElement('div');
    tools.className = 'toolbar-group'; tools.style.gap = '8px';

    const btnInit = document.createElement('button');
    btnInit.type = 'button'; btnInit.className = 'btn btn-outline'; btnInit.textContent = '⚙️ 檢查日誌分頁';
    btnInit.addEventListener('click', async () => {
      try {
        const json = await AdminCore.apiPost('initCashDrawerSchema', {});
        if (json.status !== 'success') throw new Error(json.message);
        alert('✅ ' + (json.message || '零用金核對日誌分頁已就緒'));
        await this.loadOverview();
      } catch (err) {
        alert('❌ 初始化失敗：' + err.message);
      }
    });

    const btnReload = document.createElement('button');
    btnReload.type = 'button'; btnReload.id = 'btn-cd-reload'; btnReload.className = 'btn btn-primary';
    btnReload.textContent = '🔄 刷新現金核對';
    btnReload.addEventListener('click', () => this.loadOverview());

    tools.appendChild(btnInit); tools.appendChild(btnReload);
    head.appendChild(titleWrap); head.appendChild(tools);
    root.appendChild(head);

    // 據點與日期切換列
    const topBar = document.createElement('div');
    topBar.className = 'cd-top-bar';

    const btnStore = document.createElement('button');
    btnStore.type = 'button'; btnStore.id = 'btn-cd-loc-store'; btnStore.className = 'pos-loc-btn active-st';
    btnStore.textContent = '🟩 門市現金櫃';
    btnStore.addEventListener('click', () => { this.selectedLocation = '門市'; this._syncLocButtons(); this.loadOverview(); });

    const btnWh = document.createElement('button');
    btnWh.type = 'button'; btnWh.id = 'btn-cd-loc-wh'; btnWh.className = 'pos-loc-btn';
    btnWh.textContent = '🟦 倉庫現金櫃';
    btnWh.addEventListener('click', () => { this.selectedLocation = '倉庫'; this._syncLocButtons(); this.loadOverview(); });

    const dateInp = document.createElement('input');
    dateInp.type = 'date'; dateInp.id = 'cd-date-input'; dateInp.className = 'input-ctrl';
    dateInp.addEventListener('change', () => { this.selectedDate = dateInp.value; this.loadOverview(); });

    topBar.appendChild(btnStore); topBar.appendChild(btnWh); topBar.appendChild(dateInp);
    root.appendChild(topBar);

    const content = document.createElement('div');
    content.id = 'cd-content-root';
    root.appendChild(content);
    this._renderContent();
  },

  _syncLocButtons: function() {
    const bSt = document.getElementById('btn-cd-loc-store');
    const bWh = document.getElementById('btn-cd-loc-wh');
    if (bSt) bSt.className = 'pos-loc-btn' + (this.selectedLocation === '門市' ? ' active-st' : '');
    if (bWh) bWh.className = 'pos-loc-btn' + (this.selectedLocation === '倉庫' ? ' active-wh' : '');
  },

  loadOverview: async function() {
    if (this.isLoading) return;
    this.isLoading = true;
    const btn = document.getElementById('btn-cd-reload');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 核帳中...'; }

    try {
      const json = await AdminCore.apiPost('getCashDrawerOverview', {
        location: this.selectedLocation,
        date: this.selectedDate
      });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message || '讀取現金核對失敗');
      }
      this.data = json.data || null;
      this.loaded = true;
      if (this.data && this.data.date) {
        this.selectedDate = this.data.date;
        const dInp = document.getElementById('cd-date-input');
        if (dInp) dInp.value = this.data.date;
      }
      this._renderContent();
    } catch (err) {
      alert('❌ 讀取零用金核對失敗：' + err.message);
    } finally {
      this.isLoading = false;
      if (btn) { btn.disabled = false; btn.textContent = '🔄 刷新現金核對'; }
    }
  },

  _renderContent: function() {
    const root = document.getElementById('cd-content-root');
    if (!root) return;
    root.textContent = '';

    if (!this.data) {
      const empty = document.createElement('div');
      empty.className = 'empty-cell';
      empty.textContent = '切換至此分頁時自動載入當日現金核對狀態...';
      root.appendChild(empty);
      return;
    }

    const d = this.data;
    const live = d.liveSystemCash || { cashSales: 0, cashSalesCount: 0, cashReturnNet: 0, cashReturnCount: 0 };
    const k = d.kpis || { pendingAtmCount: 0, pendingAtmTotal: 0 };

    // 1. KPI 列
    const kpiRow = document.createElement('div');
    kpiRow.className = 'cd-kpi-row';
    [
      { l: `💵 ${d.date} 系統現金銷售`, v: this._fmtMoney(live.cashSales), s: `${d.location}・共 ${live.cashSalesCount} 筆現金單`, p: false },
      { l: '↩️ 當日現金退補淨額', v: (live.cashReturnNet >= 0 ? '+' : '-') + this._fmtMoney(Math.abs(live.cashReturnNet)), s: `退換貨現金異動 ${live.cashReturnCount} 筆`, p: false },
      { l: '🏧 待 ATM 存入班次', v: `${k.pendingAtmCount} 筆`, s: k.pendingAtmCount > 0 ? '已關帳尚未登記入帳' : '全部已存清', p: k.pendingAtmCount > 0 },
      { l: '🏦 待存公司現金總額', v: this._fmtMoney(k.pendingAtmTotal), s: '各據點待入帳加總', p: k.pendingAtmTotal > 0 }
    ].forEach(c => {
      const box = document.createElement('div');
      box.className = 'cd-kpi-box' + (c.p ? ' pending' : '');
      const l = document.createElement('div'); l.className = 'cd-kpi-label'; l.textContent = c.l;
      const v = document.createElement('div'); v.className = 'cd-kpi-val'; v.textContent = c.v;
      const s = document.createElement('div'); s.className = 'cd-kpi-sub'; s.textContent = c.s;
      box.appendChild(l); box.appendChild(v); box.appendChild(s);
      kpiRow.appendChild(box);
    });
    root.appendChild(kpiRow);

    // 2. 當日班次主作業卡（未開帳 -> 營業中關帳 -> 待 ATM 存款 -> 已結清）
    const shift = d.todayShift;
    if (!shift) {
      root.appendChild(this._buildOpenShiftCard(d));
    } else if (shift.status === '營業中') {
      root.appendChild(this._buildCloseShiftCard(shift));
    } else if (shift.status === '已關帳待存') {
      root.appendChild(this._buildAtmDepositCard(shift));
    } else {
      root.appendChild(this._buildCompletedShiftCard(shift));
    }

    // 3. 歷史核對與 ATM 交接總表
    root.appendChild(this._buildHistorySection(d.history || []));
  },

  _makeLabeledInput: function(id, labelTxt, type, val, ph) {
    const w = document.createElement('div');
    const l = document.createElement('label'); l.className = 'field-label'; l.setAttribute('for', id); l.textContent = labelTxt;
    const inp = document.createElement('input');
    inp.type = type; inp.id = id; inp.className = 'input-ctrl full-width';
    if (type === 'number') inp.min = '0';
    inp.value = val !== undefined && val !== null ? String(val) : '';
    inp.placeholder = ph || '';
    w.appendChild(l); w.appendChild(inp);
    return w;
  },

  _buildOpenShiftCard: function(d) {
    const card = document.createElement('div'); card.className = 'cd-step-card';
    const title = document.createElement('div'); title.className = 'cd-step-title';
    title.textContent = `🌅 步驟 1：${d.date}【${d.location}】開店期初找零金盤點`;
    card.appendChild(title);

    const form = document.createElement('div'); form.className = 'cd-grid-form';
    form.appendChild(this._makeLabeledInput('cd-open-float', '開店預留找零金 (NT$) *', 'number', d.suggestedOpeningFloat ?? 5000, '例：5000'));
    form.appendChild(this._makeLabeledInput('cd-open-by', '開店盤點人員 *', 'text', this._getCurrentUserName(), '輸入點收人姓名'));
    form.appendChild(this._makeLabeledInput('cd-open-note', '開店盤點備註（選填）', 'text', '', '例：百鈔與零錢皆已清點無誤'));
    card.appendChild(form);

    const btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'btn-cd-open-submit'; btn.className = 'btn btn-success'; btn.style.marginTop = '12px';
    btn.textContent = `✅ 確認開帳（${d.location}・${d.date}）`;
    btn.addEventListener('click', () => this.submitOpenDrawer());
    card.appendChild(btn);
    return card;
  },

  _buildCloseShiftCard: function(shift) {
    const card = document.createElement('div'); card.className = 'cd-step-card';
    const title = document.createElement('div'); title.className = 'cd-step-title';
    title.textContent = `🌙 步驟 2：${shift.businessDate}【${shift.location}】關店現金實盤核對（單號 ${shift.drawer_id}）`;
    card.appendChild(title);

    const banner = document.createElement('div'); banner.className = 'cd-calc-banner';
    banner.textContent =
      `開店點收：${shift.openedBy}（${shift.openedAt}）｜ 期初找零金：${this._fmtMoney(shift.openingFloat)} ＋ ` +
      `系統現金銷售：${this._fmtMoney(shift.systemCashSales)} ＋ 現金退補：${this._fmtMoney(shift.systemCashReturnNet)} ` +
      `＝ 系統應有現金總額：${this._fmtMoney(shift.expectedCash)}`;
    card.appendChild(banner);

    const form = document.createElement('div'); form.className = 'cd-grid-form';
    form.appendChild(this._makeLabeledInput('cd-close-actual', '關店實盤現金總額 (NT$) *', 'number', shift.expectedCash, '點算抽屜全部現金'));
    form.appendChild(this._makeLabeledInput('cd-close-nextfloat', '保留次日找零金 (NT$) *', 'number', shift.openingFloat, '留作明日開店找零'));
    form.appendChild(this._makeLabeledInput('cd-close-by', '關店盤點人員 *', 'text', this._getCurrentUserName(), '盤點人姓名'));
    form.appendChild(this._makeLabeledInput('cd-close-note', '關店備註 / 溢短差說明', 'text', '', '若有差額請說明原因'));
    card.appendChild(form);

    const preview = document.createElement('div');
    preview.id = 'cd-close-preview';
    preview.className = 'cd-calc-banner';
    preview.style.fontWeight = '700';
    card.appendChild(preview);

    const updatePreview = () => {
      const actual = Number(document.getElementById('cd-close-actual')?.value || 0);
      const nextFl = Number(document.getElementById('cd-close-nextfloat')?.value || 0);
      const diff = Math.round(actual - shift.expectedCash);
      const toDep = Math.max(0, Math.round(actual - nextFl));
      const diffLabel = diff === 0 ? '✅ 完全平帳 ($0)' : (diff > 0 ? `⚠️ 盤盈 +${this._fmtMoney(diff)}` : `🚨 短少 ${this._fmtMoney(Math.abs(diff))}`);
      preview.textContent = `核對試算：${diffLabel}　｜　扣除次日找零金後，應透過 ATM 存入公司現金：${this._fmtMoney(toDep)}`;
    };
    setTimeout(() => {
      updatePreview();
      document.getElementById('cd-close-actual')?.addEventListener('input', updatePreview);
      document.getElementById('cd-close-nextfloat')?.addEventListener('input', updatePreview);
    }, 0);

    const btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'btn-cd-close-submit'; btn.className = 'btn btn-primary'; btn.style.marginTop = '8px';
    btn.textContent = '🔒 確認關店實盤核對';
    btn.addEventListener('click', () => this.submitCloseDrawer(shift.drawer_id));
    card.appendChild(btn);
    return card;
  },

  _buildAtmDepositCard: function(shift) {
    const card = document.createElement('div'); card.className = 'cd-step-card';
    card.style.borderColor = '#fb923c';
    const title = document.createElement('div'); title.className = 'cd-step-title';
    title.textContent = `🏧 步驟 3：${shift.businessDate}【${shift.location}】登錄 ATM 存入公司帳戶（單號 ${shift.drawer_id}）`;
    card.appendChild(title);

    const banner = document.createElement('div'); banner.className = 'cd-calc-banner';
    banner.textContent =
      `關店盤點：${shift.closedBy}（實盤 ${this._fmtMoney(shift.actualClosingCash)}｜溢短差 ${shift.variance >= 0 ? '+' : ''}${shift.variance}｜次日預留 ${this._fmtMoney(shift.nextDayFloat)}）\n` +
      `➔ 本日應透過 ATM 存入公司現金：${this._fmtMoney(shift.expectedAtmDeposit)}`;
    card.appendChild(banner);

    const form = document.createElement('div'); form.className = 'cd-grid-form';
    form.appendChild(this._makeLabeledInput('cd-atm-by', 'ATM 存款經手人姓名 *', 'text', this._getCurrentUserName(), '由誰前往 ATM 存款'));
    form.appendChild(this._makeLabeledInput('cd-atm-amount', 'ATM 實存金額 (NT$) *', 'number', shift.expectedAtmDeposit, '輸入實際存入金額'));
    form.appendChild(this._makeLabeledInput('cd-atm-note', 'ATM 存款備註（帳號末碼 / 交易時間）', 'text', '', '例：國泰世華 ATM 存入、存單號 9821'));
    card.appendChild(form);

    const btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'btn-cd-atm-submit'; btn.className = 'btn btn-success'; btn.style.marginTop = '12px';
    btn.textContent = '🏦 確認完成 ATM 存入公司帳戶';
    btn.addEventListener('click', () => this.submitAtmDeposit(shift.drawer_id));
    card.appendChild(btn);
    return card;
  },

  _buildCompletedShiftCard: function(shift) {
    const card = document.createElement('div'); card.className = 'cd-step-card';
    card.style.cssText = 'border-color:#86efac; background:#f0fdf4;';
    const title = document.createElement('div'); title.className = 'cd-step-title';
    title.textContent = `✅ ${shift.businessDate}【${shift.location}】當日現金核對與交接已完成（${shift.status}）`;
    const body = document.createElement('div');
    body.style.cssText = 'font-size:13px; color:#166534; line-height:1.8;';
    body.textContent =
      `• 開店盤點：${shift.openedBy}（期初 ${this._fmtMoney(shift.openingFloat)}）\n` +
      `• 關店實盤：${shift.closedBy}（實盤 ${this._fmtMoney(shift.actualClosingCash)}｜溢短差 ${shift.variance >= 0 ? '+' : ''}${shift.variance}｜次日預留 ${this._fmtMoney(shift.nextDayFloat)}）` +
      (shift.atmDepositedBy ? `\n• ATM 存入：${shift.atmDepositedBy}（${shift.atmDepositedAt}）實存 ${this._fmtMoney(shift.atmActualAmount)}${shift.atmNote ? '｜' + shift.atmNote : ''}` : '');
    body.style.whiteSpace = 'pre-line';
    card.appendChild(title); card.appendChild(body);
    return card;
  },

  _buildHistorySection: function(history) {
    const wrap = document.createElement('div');
    const title = document.createElement('strong');
    title.style.cssText = 'display:block; font-size:14px; margin-bottom:8px;';
    title.textContent = '📋 零用金盤點與 ATM 存款歷史日誌（最新 60 筆）';
    wrap.appendChild(title);

    const tWrap = document.createElement('div'); tWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['日期 / 據點', '期初找零 / 系統現金', '關店實盤 / 溢短差', '次日預留 / 應存公司', 'ATM 存款交接', '狀態 / 操作'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; hTr.appendChild(th);
    });
    thead.appendChild(hTr); tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    if (history.length === 0) {
      const tr = document.createElement('tr'); const td = document.createElement('td');
      td.colSpan = 6; td.className = 'empty-cell'; td.textContent = '尚無零用金核對紀錄';
      tr.appendChild(td); tbody.appendChild(tr);
    } else {
      history.forEach(r => {
        const tr = document.createElement('tr');
        const td1 = document.createElement('td'); td1.textContent = `${r.businessDate} [${r.location}]`;
        const td2 = document.createElement('td'); td2.textContent = `初 ${this._fmtMoney(r.openingFloat)} / 銷 ${this._fmtMoney(r.systemCashSales)} / 退 ${this._fmtMoney(r.systemCashReturnNet)}`;
        const td3 = document.createElement('td');
        td3.textContent = r.actualClosingCash === null ? '營業中' : `${this._fmtMoney(r.actualClosingCash)} (差 ${r.variance >= 0 ? '+' : ''}${r.variance})`;
        const td4 = document.createElement('td'); td4.textContent = `留 ${this._fmtMoney(r.nextDayFloat)} / 應存 ${this._fmtMoney(r.expectedAtmDeposit)}`;
        const td5 = document.createElement('td');
        td5.textContent = r.atmDepositedBy
          ? `${r.atmDepositedBy} 存 ${this._fmtMoney(r.atmActualAmount)}${r.atmNote ? ' (' + r.atmNote + ')' : ''}`
          : '—';

        const td6 = document.createElement('td');
        const pill = document.createElement('span');
        pill.className = 'pill ' + (r.status === '已ATM入帳' || r.status === '已結清免存' ? 'pill-ok' : (r.status === '已關帳待存' ? 'pill-wait' : 'pill-new'));
        pill.textContent = r.status;
        td6.appendChild(pill);

        if (r.status === '已關帳待存') {
          const btnDep = document.createElement('button');
          btnDep.type = 'button'; btnDep.className = 'btn btn-success btn-xs'; btnDep.style.marginLeft = '6px';
          btnDep.textContent = '🏧 補登 ATM';
          btnDep.addEventListener('click', () => {
            this.selectedLocation = r.location;
            this.selectedDate = r.businessDate;
            this._syncLocButtons();
            this.loadOverview();
          });
          td6.appendChild(btnDep);
        }

        tr.appendChild(td1); tr.appendChild(td2); tr.appendChild(td3);
        tr.appendChild(td4); tr.appendChild(td5); tr.appendChild(td6);
        tbody.appendChild(tr);
      });
    }
    tbl.appendChild(tbody); tWrap.appendChild(tbl); wrap.appendChild(tWrap);
    return wrap;
  },

  // ================= 送出開帳 / 關帳 / ATM 存款 =================

  submitOpenDrawer: async function() {
    if (this.isSubmitting) return;
    const openingFloat = document.getElementById('cd-open-float')?.value;
    const openedBy = (document.getElementById('cd-open-by')?.value || '').trim();
    const openNote = (document.getElementById('cd-open-note')?.value || '').trim();
    if (!openedBy) { alert('請填寫開店盤點人員姓名！'); return; }

    this.isSubmitting = true;
    try {
      const json = await AdminCore.apiPost('openCashDrawer', {
        location: this.selectedLocation, businessDate: this.selectedDate,
        openingFloat: openingFloat, openedBy: openedBy, openNote: openNote
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      alert('✅ ' + (json.message || '開店期初找零金已登記'));
      await this.loadOverview();
    } catch (err) {
      alert('❌ 開帳失敗：' + err.message);
    } finally {
      this.isSubmitting = false;
    }
  },

  submitCloseDrawer: async function(drawerId) {
    if (this.isSubmitting) return;
    const actualClosingCash = document.getElementById('cd-close-actual')?.value;
    const nextDayFloat = document.getElementById('cd-close-nextfloat')?.value;
    const closedBy = (document.getElementById('cd-close-by')?.value || '').trim();
    const closeNote = (document.getElementById('cd-close-note')?.value || '').trim();
    if (!closedBy) { alert('請填寫關店盤點人員姓名！'); return; }
    if (!confirm(`確定提交關店實盤核對？\n• 實盤現金：${this._fmtMoney(actualClosingCash)}\n• 次日預留找零：${this._fmtMoney(nextDayFloat)}`)) return;

    this.isSubmitting = true;
    try {
      const json = await AdminCore.apiPost('closeCashDrawer', {
        drawer_id: drawerId, actualClosingCash: actualClosingCash,
        nextDayFloat: nextDayFloat, closedBy: closedBy, closeNote: closeNote
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      const d = json.data || {};
      alert(`✅ 關店現金核對完成！\n• 溢短差：${d.variance >= 0 ? '+' : ''}${d.variance} 元\n• 應存公司現金：${this._fmtMoney(d.expectedAtmDeposit || 0)}`);
      await this.loadOverview();
    } catch (err) {
      alert('❌ 關帳失敗：' + err.message);
    } finally {
      this.isSubmitting = false;
    }
  },

  submitAtmDeposit: async function(drawerId) {
    if (this.isSubmitting) return;
    const atmDepositedBy = (document.getElementById('cd-atm-by')?.value || '').trim();
    const atmActualAmount = document.getElementById('cd-atm-amount')?.value;
    const atmNote = (document.getElementById('cd-atm-note')?.value || '').trim();
    if (!atmDepositedBy) { alert('請填寫實際執行 ATM 存款之經手人姓名！'); return; }
    if (!confirm(`確定登錄 ATM 存款紀錄？\n• 經手人：${atmDepositedBy}\n• 實存金額：${this._fmtMoney(atmActualAmount)}`)) return;

    this.isSubmitting = true;
    try {
      const json = await AdminCore.apiPost('recordAtmDeposit', {
        drawer_id: drawerId, atmDepositedBy: atmDepositedBy,
        atmActualAmount: atmActualAmount, atmNote: atmNote
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      alert('✅ ' + (json.message || 'ATM 存入公司帳戶紀錄已登錄！'));
      await this.loadOverview();
    } catch (err) {
      alert('❌ 登錄 ATM 存款失敗：' + err.message);
    } finally {
      this.isSubmitting = false;
    }
  }
};

document.addEventListener('DOMContentLoaded', () => window.AdminPosCash.init());
