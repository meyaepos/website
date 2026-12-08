/**
 * 檔案路徑：/js/admin/pos/admin-pos-returns.js
 * 模組：POS 退換貨、作廢沖銷與台灣電子發票折讓單管理中心
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 所有查單、作廢、退換貨與折讓單號登錄一律經 AdminCore.apiPost（POST JSON Body 驗證 Session）
 * 3. 前端預檢退回上限與換出據點庫存，最終可退數與實退金額由後端 ReturnEngine.gs 於 LockService 內權威重算
 * 4. 登出時主動清空記憶體銷售單與退換貨資料，防共用裝置殘留敏感財務資訊
 */
window.AdminPosReturns = {
  loaded: false,
  isLoading: false,
  isSubmitting: false,

  kpis: null,
  returnsList: [],
  recentSales: [],

  // 目前選定處理的原銷售單與明細
  activeDetail: null, // { sale, items, canFullVoid }
  workMode: 'RETURN', // 'RETURN' | 'EXCHANGE'
  returnLocation: '倉庫',
  exchangeLocation: '倉庫',
  settlementMethod: '現金',
  returnQtyMap: {},   // { normId: qty }
  exchangeCart: [],   // [{ productId, normId, name, unitPrice, qty, whAvailable, stAvailable }]

  salePickerSearch: '',
  historySearch: '',

  init: function() {
    this._ensureStyles();
    this._renderScaffold();

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-pos-returns', () => this._onTabEnter());
    }

    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) logoutBtn.addEventListener('click', () => this.resetMemoryState());

    const reloadBtn = document.getElementById('btn-reload');
    if (reloadBtn) {
      reloadBtn.addEventListener('click', () => {
        this.loaded = false;
        if (AdminState.activeTabId === 'tab-pos-returns') this.loadOverview();
      });
    }
  },

  resetMemoryState: function() {
    this.loaded = false;
    this.kpis = null;
    this.returnsList = [];
    this.recentSales = [];
    this.activeDetail = null;
    this.returnQtyMap = {};
    this.exchangeCart = [];
    this._renderKpis();
    this._renderWorkspace();
    this._renderHistoryTable();
  },

  _onTabEnter: function() {
    if (!AdminCore.getSessionToken()) return;
    if (window.AdminPos && !AdminPos.loaded && !AdminPos.isLoading) {
      AdminPos.loadBootstrap();
    }
    this.loadOverview();
  },

  _fmtMoney: function(val) {
    const n = Number(val);
    return Number.isFinite(n) ? ('NT$ ' + Math.round(n).toLocaleString()) : 'NT$ 0';
  },

  _ensureStyles: function() {
    if (document.getElementById('meya-pos-returns-style')) return;
    const style = document.createElement('style');
    style.id = 'meya-pos-returns-style';
    style.textContent = `
      .ret-kpi-row { display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:12px; margin-bottom:14px; }
      .ret-kpi-box { background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; }
      .ret-kpi-box.warn { background:#fffbeb; border-color:#fde68a; }
      .ret-kpi-label { font-size:12px; color:#64748b; margin-bottom:4px; }
      .ret-kpi-val { font-size:20px; font-weight:700; color:#0f172a; }
      .ret-work-box { border:1px solid #cbd5e1; border-radius:8px; padding:14px; background:#f8fafc; margin-bottom:16px; }
      .ret-sale-banner { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; padding:10px 12px; background:#ffffff; border:1px solid #e2e8f0; border-radius:6px; margin-bottom:12px; }
      .ret-mode-bar { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:12px; align-items:center; }
      .ret-mode-btn { padding:7px 14px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#334155; font-size:13px; font-weight:700; cursor:pointer; }
      .ret-mode-btn.active { background:#0f172a; color:#ffffff; border-color:#0f172a; }
      .ret-settle-box { margin-top:12px; padding:12px 14px; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; }
      .ret-diff-pos { color:#15803d; font-weight:700; }
      .ret-diff-neg { color:#dc2626; font-weight:700; }
    `;
    document.head.appendChild(style);
  },

  // ================= 1. 載入總覽與單筆可退明細 =================

  loadOverview: async function() {
    if (this.isLoading) return;
    this.isLoading = true;
    const btn = document.getElementById('btn-ret-reload');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 同步中...'; }

    try {
      const json = await AdminCore.apiPost('getReturnOverview', { limit: 120 });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message || '讀取退換貨資料失敗');
      }
      const d = json.data || {};
      this.kpis = d.kpis || { todayReturnCount: 0, todayNetRefundOut: 0, voidedCount: 0, pendingAllowanceCount: 0 };
      this.returnsList = Array.isArray(d.returns) ? d.returns : [];
      this.recentSales = Array.isArray(d.recentSales) ? d.recentSales : [];
      this.loaded = true;

      this._renderKpis();
      this._renderWorkspace();
      this._renderHistoryTable();
    } catch (err) {
      alert('❌ 載入退換貨管理中心失敗：' + err.message);
    } finally {
      this.isLoading = false;
      if (btn) { btn.disabled = false; btn.textContent = '🔄 同步單據'; }
    }
  },

  loadSaleForReturn: async function(saleId) {
    const cleanId = String(saleId || '').trim();
    if (!cleanId) { alert('請輸入或挑選銷售單號'); return; }

    try {
      const json = await AdminCore.apiPost('getSaleReturnableDetail', { sale_id: cleanId });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const d = json.data;
      this.activeDetail = d;
      this.workMode = 'RETURN';
      this.returnLocation = (d.sale && d.sale.location) ? d.sale.location : '倉庫';
      this.exchangeLocation = this.returnLocation;
      this.settlementMethod = (d.sale && d.sale.paymentMethod) ? d.sale.paymentMethod : '現金';
      this.returnQtyMap = {};
      (d.items || []).forEach(it => { this.returnQtyMap[it.normId] = 0; });
      this.exchangeCart = [];

      this._renderWorkspace();
    } catch (err) {
      alert('❌ 讀取銷售單失敗：' + err.message);
    }
  },

  // ================= 2. 介面骨架與 KPI =================

  _renderScaffold: function() {
    const root = document.getElementById('pos-returns-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '退換貨、作廢沖銷與電子發票折讓管理';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '支援整筆作廢、部分退貨（依原單折扣比例精準算退款）、一退一換差額結算，以及電子發票折讓單號回填。';
    titleWrap.appendChild(h3); titleWrap.appendChild(desc);

    const tools = document.createElement('div');
    tools.className = 'toolbar-group'; tools.style.gap = '8px';

    const btnInit = document.createElement('button');
    btnInit.type = 'button'; btnInit.className = 'btn btn-outline'; btnInit.textContent = '⚙️ 檢查退換貨分頁';
    btnInit.addEventListener('click', async () => {
      try {
        const json = await AdminCore.apiPost('initReturnSchema', {});
        if (json.status !== 'success') throw new Error(json.message);
        alert('✅ ' + (json.message || '退換貨雙表已就緒'));
        await this.loadOverview();
      } catch (err) {
        alert('❌ 初始化失敗：' + err.message);
      }
    });

    const btnReload = document.createElement('button');
    btnReload.type = 'button'; btnReload.id = 'btn-ret-reload'; btnReload.className = 'btn btn-primary';
    btnReload.textContent = '🔄 同步單據';
    btnReload.addEventListener('click', () => this.loadOverview());

    tools.appendChild(btnInit); tools.appendChild(btnReload);
    head.appendChild(titleWrap); head.appendChild(tools);
    root.appendChild(head);

    const kpiRow = document.createElement('div');
    kpiRow.id = 'ret-kpi-row'; kpiRow.className = 'ret-kpi-row';
    root.appendChild(kpiRow);

    // 查單輸入條
    const searchBar = document.createElement('div');
    searchBar.className = 'toolbar-group';
    searchBar.style.cssText = 'margin-bottom:12px; gap:8px; flex-wrap:wrap;';

    const saleIdInp = document.createElement('input');
    saleIdInp.type = 'text'; saleIdInp.id = 'ret-sale-id-input'; saleIdInp.className = 'input-ctrl';
    saleIdInp.style.minWidth = '250px';
    saleIdInp.placeholder = '輸入原銷售單號（例 POS-2026...）查詢退換貨...';
    saleIdInp.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); this.loadSaleForReturn(saleIdInp.value); }
    });

    const btnLookup = document.createElement('button');
    btnLookup.type = 'button'; btnLookup.className = 'btn btn-primary'; btnLookup.textContent = '🔍 載入銷售單明細';
    btnLookup.addEventListener('click', () => this.loadSaleForReturn(saleIdInp.value));

    const btnClearSel = document.createElement('button');
    btnClearSel.type = 'button'; btnClearSel.className = 'btn btn-outline'; btnClearSel.textContent = '↩️ 返回挑選銷售單';
    btnClearSel.addEventListener('click', () => { this.activeDetail = null; this._renderWorkspace(); });

    searchBar.appendChild(saleIdInp); searchBar.appendChild(btnLookup); searchBar.appendChild(btnClearSel);
    root.appendChild(searchBar);

    const workWrap = document.createElement('div');
    workWrap.id = 'ret-workspace';
    root.appendChild(workWrap);

    // 退換貨歷史紀錄區
    const histHead = document.createElement('div');
    histHead.style.cssText = 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin:16px 0 8px;';
    const histTitle = document.createElement('strong');
    histTitle.style.fontSize = '14px';
    histTitle.textContent = '📜 退換貨與折讓歷史紀錄';
    const histSearch = document.createElement('input');
    histSearch.type = 'text'; histSearch.className = 'input-ctrl'; histSearch.style.minWidth = '220px';
    histSearch.placeholder = '搜尋退換單號、原單號、客戶或商品...';
    histSearch.addEventListener('input', () => { this.historySearch = histSearch.value; this._renderHistoryTable(); });
    histHead.appendChild(histTitle); histHead.appendChild(histSearch);
    root.appendChild(histHead);

    const hWrap = document.createElement('div'); hWrap.className = 'table-wrap';
    const hTbl = document.createElement('table');
    const hHead = document.createElement('thead');
    const hhTr = document.createElement('tr');
    ['時間 / 單號', '類型 / 原單號', '客戶 / 據點', '退回與換出明細', '差額結算', '發票折讓 / 操作人'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; hhTr.appendChild(th);
    });
    hHead.appendChild(hhTr); hTbl.appendChild(hHead);
    const hBody = document.createElement('tbody'); hBody.id = 'ret-history-tbody'; hTbl.appendChild(hBody);
    hWrap.appendChild(hTbl); root.appendChild(hWrap);
  },

  _renderKpis: function() {
    const row = document.getElementById('ret-kpi-row');
    if (!row) return;
    row.textContent = '';

    const k = this.kpis || { todayReturnCount: 0, todayNetRefundOut: 0, voidedCount: 0, pendingAllowanceCount: 0 };
    [
      { l: '↩️ 今日退換貨筆數', v: `${k.todayReturnCount} 筆`, w: false },
      { l: '💸 今日退還客淨額', v: this._fmtMoney(k.todayNetRefundOut), w: false },
      { l: '🚫 近期已作廢銷售單', v: `${k.voidedCount} 筆`, w: false },
      { l: '🧾 待補開電子發票折讓', v: `${k.pendingAllowanceCount} 筆`, w: k.pendingAllowanceCount > 0 }
    ].forEach(c => {
      const box = document.createElement('div');
      box.className = 'ret-kpi-box' + (c.w ? ' warn' : '');
      const l = document.createElement('div'); l.className = 'ret-kpi-label'; l.textContent = c.l;
      const v = document.createElement('div'); v.className = 'ret-kpi-val'; v.textContent = c.v;
      box.appendChild(l); box.appendChild(v);
      row.appendChild(box);
    });
  },

  // ================= 3. 工作台：挑選銷售單 OR 執行退換貨／作廢 =================

  _renderWorkspace: function() {
    const ws = document.getElementById('ret-workspace');
    if (!ws) return;
    ws.textContent = '';

    if (!this.activeDetail) {
      ws.appendChild(this._buildSalePickerBox());
      return;
    }

    const { sale, items, canFullVoid } = this.activeDetail;
    const isVoided = sale.docStatus === '已作廢';

    const box = document.createElement('div');
    box.className = 'ret-work-box';

    // 原銷售單摘要列
    const banner = document.createElement('div');
    banner.className = 'ret-sale-banner';
    const info = document.createElement('div');
    const l1 = document.createElement('div');
    l1.style.cssText = 'font-size:14px; font-weight:700; color:#0f172a;';
    l1.textContent = `原銷售單：${sale.sale_id}（${sale.docStatus}）｜ 客戶：${sale.customerName}`;
    const l2 = document.createElement('div');
    l2.style.cssText = 'font-size:12px; color:#475569; margin-top:3px;';
    l2.textContent = `成交時間：${sale.createdAt} ｜ 原出貨據點：${sale.location} ｜ 原實收：${this._fmtMoney(sale.netTotal)}（${sale.paymentMethod}）｜ 發票：${sale.invoiceType} [${sale.invoiceStatus}]`;
    info.appendChild(l1); info.appendChild(l2);

    const rightActs = document.createElement('div');
    rightActs.className = 'toolbar-group'; rightActs.style.gap = '6px';
    if (canFullVoid && !isVoided) {
      const btnVoid = document.createElement('button');
      btnVoid.type = 'button'; btnVoid.className = 'btn btn-danger btn-xs';
      btnVoid.textContent = '🚫 整筆作廢沖銷（全額回補庫存）';
      btnVoid.addEventListener('click', () => this.voidActiveSale());
      rightActs.appendChild(btnVoid);
    }
    banner.appendChild(info); banner.appendChild(rightActs);
    box.appendChild(banner);

    if (isVoided) {
      const notice = document.createElement('div');
      notice.className = 'empty-cell';
      notice.textContent = '此銷售單已整筆作廢，無法再辦理退換貨。';
      box.appendChild(notice);
      ws.appendChild(box);
      return;
    }

    // 處理模式與退回據點選擇
    const modeBar = document.createElement('div');
    modeBar.className = 'ret-mode-bar';

    const bRet = document.createElement('button');
    bRet.type = 'button'; bRet.className = 'ret-mode-btn' + (this.workMode === 'RETURN' ? ' active' : '');
    bRet.textContent = '↩️ 部分退貨（退款並回補庫存）';
    bRet.addEventListener('click', () => { this.workMode = 'RETURN'; this._renderWorkspace(); });

    const bExc = document.createElement('button');
    bExc.type = 'button'; bExc.className = 'ret-mode-btn' + (this.workMode === 'EXCHANGE' ? ' active' : '');
    bExc.textContent = '🔄 一退一換（自動計算補／退差額）';
    bExc.addEventListener('click', () => { this.workMode = 'EXCHANGE'; this._renderWorkspace(); });

    const retLocSel = document.createElement('select');
    retLocSel.className = 'input-ctrl';
    [{ v: '倉庫', l: '退回入庫：🟦 倉庫' }, { v: '門市', l: '退回入庫：🟩 門市' }].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l;
      if (this.returnLocation === o.v) opt.selected = true;
      retLocSel.appendChild(opt);
    });
    retLocSel.addEventListener('change', () => { this.returnLocation = retLocSel.value; });

    modeBar.appendChild(bRet); modeBar.appendChild(bExc); modeBar.appendChild(retLocSel);
    box.appendChild(modeBar);

    // 退回品項選擇表
    const rTitle = document.createElement('div');
    rTitle.style.cssText = 'font-size:13px; font-weight:700; margin-bottom:6px; color:#0f172a;';
    rTitle.textContent = '1. 填寫本次要退回的商品數量（單價已按原單折讓比例精準回算）';
    box.appendChild(rTitle);

    const rWrap = document.createElement('div'); rWrap.className = 'table-wrap'; rWrap.style.background = '#ffffff';
    const rTbl = document.createElement('table');
    const rHead = document.createElement('thead');
    const rhTr = document.createElement('tr');
    ['商品編號 / 品名', '原購數', '已退數', '可退上限', '實算退款單價', '本次退回數', '退款小計'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; rhTr.appendChild(th);
    });
    rHead.appendChild(rhTr); rTbl.appendChild(rHead);

    const rBody = document.createElement('tbody');
    let returnTotal = 0;
    items.forEach(it => {
      const curQty = Math.min(it.returnableQty, Math.max(0, Number(this.returnQtyMap[it.normId] || 0)));
      this.returnQtyMap[it.normId] = curQty;
      const sub = Math.round(curQty * it.effectiveUnitPrice);
      returnTotal += sub;

      const tr = document.createElement('tr');
      const tdP = document.createElement('td');
      const idEl = document.createElement('strong'); idEl.textContent = it.productId;
      const nEl = document.createElement('div'); nEl.style.cssText = 'font-size:12px; color:#475569;';
      nEl.textContent = it.name + (it.isSpecialPrice ? ' [🏷️特價]' : '');
      tdP.appendChild(idEl); tdP.appendChild(nEl);

      const tdSold = document.createElement('td'); tdSold.textContent = String(it.soldQty);
      const tdDone = document.createElement('td'); tdDone.textContent = String(it.alreadyReturnedQty);
      const tdRem = document.createElement('td'); tdRem.style.fontWeight = '700'; tdRem.textContent = String(it.returnableQty);
      const tdPr = document.createElement('td'); tdPr.textContent = this._fmtMoney(it.effectiveUnitPrice);

      const tdQty = document.createElement('td');
      const qInp = document.createElement('input');
      qInp.type = 'number'; qInp.min = '0'; qInp.max = String(it.returnableQty);
      qInp.className = 'input-ctrl'; qInp.style.width = '72px';
      qInp.disabled = it.returnableQty <= 0;
      qInp.value = String(curQty);
      qInp.addEventListener('change', () => {
        const want = Math.max(0, Math.min(it.returnableQty, Math.floor(Number(qInp.value) || 0)));
        this.returnQtyMap[it.normId] = want;
        this._renderWorkspace();
      });
      tdQty.appendChild(qInp);

      const tdSub = document.createElement('td'); tdSub.style.fontWeight = '700'; tdSub.textContent = this._fmtMoney(sub);

      tr.appendChild(tdP); tr.appendChild(tdSold); tr.appendChild(tdDone); tr.appendChild(tdRem);
      tr.appendChild(tdPr); tr.appendChild(tdQty); tr.appendChild(tdSub);
      rBody.appendChild(tr);
    });
    rTbl.appendChild(rBody); rWrap.appendChild(rTbl);
    box.appendChild(rWrap);

    // 若為一退一換模式：加入換出新品區塊
    let exchangeTotal = 0;
    if (this.workMode === 'EXCHANGE') {
      const excSection = this._buildExchangePickerSection();
      exchangeTotal = this.exchangeCart.reduce((s, it) => s + Math.round(it.unitPrice * it.qty), 0);
      box.appendChild(excSection);
    }

    // 差額結算與提交區
    const netDiff = this.workMode === 'EXCHANGE' ? (exchangeTotal - returnTotal) : -returnTotal;
    const settleBox = document.createElement('div');
    settleBox.className = 'ret-settle-box';

    const diffLine = document.createElement('div');
    diffLine.style.cssText = 'font-size:15px; margin-bottom:10px;';
    if (this.workMode === 'RETURN') {
      diffLine.className = 'ret-diff-neg';
      diffLine.textContent = `💸 本次實退金額：${this._fmtMoney(returnTotal)}`;
    } else if (netDiff > 0) {
      diffLine.className = 'ret-diff-pos';
      diffLine.textContent = `💰 換貨差額結算：客補差額 +${this._fmtMoney(netDiff)}（換出 ${this._fmtMoney(exchangeTotal)} − 退回 ${this._fmtMoney(returnTotal)}）`;
    } else if (netDiff < 0) {
      diffLine.className = 'ret-diff-neg';
      diffLine.textContent = `💸 換貨差額結算：店退差額 ${this._fmtMoney(Math.abs(netDiff))}（換出 ${this._fmtMoney(exchangeTotal)} − 退回 ${this._fmtMoney(returnTotal)}）`;
    } else {
      diffLine.textContent = `⚖️ 等值換貨（無差額：換出 ${this._fmtMoney(exchangeTotal)} ＝ 退回 ${this._fmtMoney(returnTotal)}）`;
    }
    settleBox.appendChild(diffLine);

    const formRow = document.createElement('div');
    formRow.style.cssText = 'display:grid; grid-template-columns:180px 1fr auto; gap:8px; align-items:center;';

    const pmSel = document.createElement('select');
    pmSel.className = 'input-ctrl';
    ['現金', '匯款', '刷卡', '原路退刷'].forEach(m => {
      const o = document.createElement('option'); o.value = m; o.textContent = '收退方式：' + m;
      if (this.settlementMethod === m) o.selected = true;
      pmSel.appendChild(o);
    });
    pmSel.addEventListener('change', () => { this.settlementMethod = pmSel.value; });

    const reasonInp = document.createElement('input');
    reasonInp.type = 'text'; reasonInp.id = 'ret-reason-input'; reasonInp.className = 'input-ctrl';
    reasonInp.placeholder = '必填退換貨原因（例：尺寸不合換大一號、瑕疵退貨）...';

    const btnExec = document.createElement('button');
    btnExec.type = 'button'; btnExec.id = 'btn-ret-submit'; btnExec.className = 'btn btn-success';
    btnExec.disabled = returnTotal <= 0 || (this.workMode === 'EXCHANGE' && this.exchangeCart.length === 0);
    btnExec.textContent = this.workMode === 'EXCHANGE' ? '🔄 確認辦理換貨並同步庫存' : '↩️ 確認辦理退貨並回補庫存';
    btnExec.addEventListener('click', () => this.submitReturnOrExchange());

    formRow.appendChild(pmSel); formRow.appendChild(reasonInp); formRow.appendChild(btnExec);
    settleBox.appendChild(formRow);
    box.appendChild(settleBox);

    ws.appendChild(box);
  },

  _buildExchangePickerSection: function() {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'margin-top:14px; padding-top:12px; border-top:1px dashed #cbd5e1;';

    const headRow = document.createElement('div');
    headRow.style.cssText = 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;';
    const title = document.createElement('strong');
    title.style.fontSize = '13px';
    title.textContent = '2. 挑選換出新品（自動建立關聯 EXC- 換貨補單並扣庫存）';

    const excLocSel = document.createElement('select');
    excLocSel.className = 'input-ctrl';
    [{ v: '倉庫', l: '換出扣帳：🟦 倉庫' }, { v: '門市', l: '換出扣帳：🟩 門市' }].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l;
      if (this.exchangeLocation === o.v) opt.selected = true;
      excLocSel.appendChild(opt);
    });
    excLocSel.addEventListener('change', () => { this.exchangeLocation = excLocSel.value; this._renderWorkspace(); });
    headRow.appendChild(title); headRow.appendChild(excLocSel);
    wrap.appendChild(headRow);

    const scanBar = document.createElement('div');
    scanBar.className = 'toolbar-group';
    scanBar.style.cssText = 'margin-bottom:8px; gap:8px; align-items:flex-start; flex-wrap:wrap;';
    const acWrap = document.createElement('div'); acWrap.className = 'pos-ac-wrap';
    const inp = document.createElement('input');
    inp.type = 'text'; inp.id = 'ret-exc-scan-input'; inp.className = 'input-ctrl full-width'; inp.style.background = '#ffffff';
    inp.placeholder = '📷 刷入換出商品 QR Code 或輸入編號／品名加入...';
    const acList = document.createElement('div'); acList.className = 'pos-ac-list';
    acWrap.appendChild(inp); acWrap.appendChild(acList);

    const addExcProd = prod => {
      const avail = this.exchangeLocation === '門市' ? Number(prod.stAvailable || 0) : Number(prod.whAvailable ?? prod.available ?? 0);
      if (avail <= 0) { alert(`🚨 【${this.exchangeLocation}】商品 [${prod.id}] 可用庫存為 0 件！`); return; }
      const ex = this.exchangeCart.find(x => x.normId === prod.normId);
      if (ex) {
        if (ex.qty + 1 > avail) { alert(`⚠️ 已達【${this.exchangeLocation}】可用上限 (${avail} 件)`); return; }
        ex.qty += 1;
      } else {
        this.exchangeCart.push({
          productId: prod.id, normId: prod.normId, name: prod.name,
          unitPrice: Number(prod.price || 0), qty: 1,
          whAvailable: Number(prod.whAvailable ?? prod.available ?? 0), stAvailable: Number(prod.stAvailable || 0)
        });
      }
      inp.value = ''; acList.classList.remove('open');
      this._renderWorkspace();
    };

    if (window.AdminPos) {
      AdminPos._bindHybridScanInput(
        inp,
        rawVal => {
          const hit = AdminPos._findProduct(rawVal) || (AdminPos._searchProducts(rawVal, 2)[0] || null);
          if (!hit) { alert(`查無商品「${rawVal}」`); return; }
          addExcProd(hit);
        },
        val => AdminPos._renderProductAutocomplete(acList, val, null, this.exchangeLocation, addExcProd)
      );
    }

    scanBar.appendChild(acWrap);
    wrap.appendChild(scanBar);

    const tWrap = document.createElement('div'); tWrap.className = 'table-wrap'; tWrap.style.background = '#ffffff';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['換出商品', '該據點可用', '換出單價', '數量', '小計', '刪'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; hTr.appendChild(th);
    });
    thead.appendChild(hTr); tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    if (this.exchangeCart.length === 0) {
      const tr = document.createElement('tr'); const td = document.createElement('td');
      td.colSpan = 6; td.className = 'empty-cell'; td.textContent = '請於上方刷碼或搜尋加入要換出的新商品';
      tr.appendChild(td); tbody.appendChild(tr);
    } else {
      this.exchangeCart.forEach((it, idx) => {
        const avail = this.exchangeLocation === '門市' ? it.stAvailable : it.whAvailable;
        const tr = document.createElement('tr');
        const tdP = document.createElement('td'); tdP.textContent = `[${it.productId}] ${it.name}`;
        const tdA = document.createElement('td'); tdA.textContent = `${avail} 件`;

        const tdPr = document.createElement('td');
        const pInp = document.createElement('input'); pInp.type = 'number'; pInp.min = '0'; pInp.className = 'input-ctrl'; pInp.style.width = '80px'; pInp.value = String(it.unitPrice);
        pInp.addEventListener('change', () => { it.unitPrice = Math.max(0, Math.round(Number(pInp.value) || 0)); this._renderWorkspace(); });
        tdPr.appendChild(pInp);

        const tdQ = document.createElement('td');
        const qInp = document.createElement('input'); qInp.type = 'number'; qInp.min = '1'; qInp.max = String(Math.max(1, avail)); qInp.className = 'input-ctrl'; qInp.style.width = '66px'; qInp.value = String(it.qty);
        qInp.addEventListener('change', () => { it.qty = Math.max(1, Math.min(avail, Math.floor(Number(qInp.value) || 1))); this._renderWorkspace(); });
        tdQ.appendChild(qInp);

        const tdS = document.createElement('td'); tdS.style.fontWeight = '700'; tdS.textContent = this._fmtMoney(it.unitPrice * it.qty);
        const tdD = document.createElement('td');
        const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'btn btn-danger btn-xs'; rm.textContent = '✕';
        rm.addEventListener('click', () => { this.exchangeCart.splice(idx, 1); this._renderWorkspace(); });
        tdD.appendChild(rm);

        tr.appendChild(tdP); tr.appendChild(tdA); tr.appendChild(tdPr); tr.appendChild(tdQ); tr.appendChild(tdS); tr.appendChild(tdD);
        tbody.appendChild(tr);
      });
    }
    tbl.appendChild(tbody); tWrap.appendChild(tbl); wrap.appendChild(tWrap);
    return wrap;
  },

  _buildSalePickerBox: function() {
    const box = document.createElement('div');
    box.className = 'ret-work-box';

    const head = document.createElement('div');
    head.style.cssText = 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;';
    const t = document.createElement('strong');
    t.style.fontSize = '13.5px';
    t.textContent = '請選擇近期正式銷售單辦理退貨、換貨或整筆作廢（顯示最新 80 筆）';
    const inp = document.createElement('input');
    inp.type = 'text'; inp.className = 'input-ctrl'; inp.style.cssText = 'min-width:220px; background:#ffffff;';
    inp.placeholder = '篩選單號、客戶或商品...';
    inp.value = this.salePickerSearch;
    inp.addEventListener('input', () => { this.salePickerSearch = inp.value; this._renderWorkspace(); });
    head.appendChild(t); head.appendChild(inp);
    box.appendChild(head);

    const kw = String(this.salePickerSearch || '').trim().toLowerCase();
    const list = this.recentSales.filter(s => {
      if (s.docStatus === '已作廢') return false;
      if (!kw) return true;
      const itemsTxt = (s.items || []).map(i => `${i.productId} ${i.name}`).join(' ').toLowerCase();
      return String(s.sale_id || '').toLowerCase().includes(kw) ||
        String(s.customerName || '').toLowerCase().includes(kw) || itemsTxt.includes(kw);
    }).slice(0, 20);

    const tWrap = document.createElement('div'); tWrap.className = 'table-wrap scroll-box-md'; tWrap.style.background = '#ffffff';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['成交時間 / 單號', '據點 / 客戶', '實收 / 收款', '狀態', '操作'].forEach(txt => {
      const th = document.createElement('th'); th.textContent = txt; hTr.appendChild(th);
    });
    thead.appendChild(hTr); tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    if (list.length === 0) {
      const tr = document.createElement('tr'); const td = document.createElement('td');
      td.colSpan = 5; td.className = 'empty-cell'; td.textContent = this.loaded ? '查無可辦理退換貨之銷售單' : '載入近期銷售單中...';
      tr.appendChild(td); tbody.appendChild(tr);
    } else {
      list.forEach(s => {
        const tr = document.createElement('tr');
        const td1 = document.createElement('td'); td1.textContent = `${s.createdAt} (${s.sale_id})`;
        const td2 = document.createElement('td'); td2.textContent = `[${s.location || '倉庫'}] ${s.customerName}`;
        const td3 = document.createElement('td'); td3.textContent = `${this._fmtMoney(s.netTotal)} (${s.paymentMethod})`;
        const td4 = document.createElement('td'); td4.textContent = s.docStatus || '正常';
        const td5 = document.createElement('td');
        const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn btn-primary btn-xs';
        btn.textContent = '選擇辦理退換／作廢';
        btn.addEventListener('click', () => {
          const inpEl = document.getElementById('ret-sale-id-input');
          if (inpEl) inpEl.value = s.sale_id;
          this.loadSaleForReturn(s.sale_id);
        });
        td5.appendChild(btn);
        tr.appendChild(td1); tr.appendChild(td2); tr.appendChild(td3); tr.appendChild(td4); tr.appendChild(td5);
        tbody.appendChild(tr);
      });
    }
    tbl.appendChild(tbody); tWrap.appendChild(tbl); box.appendChild(tWrap);
    return box;
  },

  // ================= 4. 提交交易與發票折讓單號回填 =================

  voidActiveSale: async function() {
    if (!this.activeDetail || !this.activeDetail.sale) return;
    const s = this.activeDetail.sale;
    const reason = prompt(`⚠️ 確定要將銷售單 [${s.sale_id}]（實收 ${this._fmtMoney(s.netTotal)}）整筆作廢並全數回補至【${s.location}】嗎？\n請務必填寫作廢原因：`);
    if (reason === null) return;
    if (!reason.trim()) { alert('請填寫作廢原因！'); return; }

    try {
      const json = await AdminCore.apiPost('voidSaleRecord', { sale_id: s.sale_id, reason: reason.trim() });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      alert('✅ ' + (json.message || '銷售單已整筆作廢並回補庫存'));
      this.activeDetail = null;
      await this.loadOverview();
      if (window.AdminPos) AdminPos.loadBootstrap();
    } catch (err) {
      alert('❌ 作廢失敗：' + err.message);
    }
  },

  submitReturnOrExchange: async function() {
    if (this.isSubmitting || !this.activeDetail) return;
    const reason = (document.getElementById('ret-reason-input')?.value || '').trim();
    if (!reason) { alert('請填寫退換貨原因以便留存稽核紀錄！'); return; }

    const returnItems = (this.activeDetail.items || [])
      .filter(it => Number(this.returnQtyMap[it.normId] || 0) > 0)
      .map(it => ({ productId: it.productId, qty: Number(this.returnQtyMap[it.normId]) }));
    if (returnItems.length === 0) { alert('請至少填寫 1 件退回數量！'); return; }

    const modeLabel = this.workMode === 'EXCHANGE' ? '換貨（一退一換）' : '部分退貨';
    if (!confirm(`確定辦理【${modeLabel}】？\n• 原銷售單：${this.activeDetail.sale.sale_id}\n• 退回據點：${this.returnLocation}\n• 收退方式：${this.settlementMethod}\n• 原因：${reason}`)) return;

    this.isSubmitting = true;
    const btn = document.getElementById('btn-ret-submit');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 鎖定處理中...'; }

    try {
      const json = await AdminCore.apiPost('processReturnOrExchange', {
        mode: this.workMode,
        sale_id: this.activeDetail.sale.sale_id,
        returnLocation: this.returnLocation,
        exchangeLocation: this.exchangeLocation,
        settlementMethod: this.settlementMethod,
        reason: reason,
        returnItems: returnItems,
        exchangeItems: this.workMode === 'EXCHANGE'
          ? this.exchangeCart.map(it => ({ productId: it.productId, qty: it.qty, unitPrice: it.unitPrice }))
          : []
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }

      const d = json.data || {};
      const diffTxt = d.netSettlement > 0
        ? `客補差額 +${this._fmtMoney(d.netSettlement)}`
        : (d.netSettlement < 0 ? `店退金額 ${this._fmtMoney(Math.abs(d.netSettlement))}` : '等值無差額');
      alert(
        `✅ 退換貨完成！單號：${d.return_id || ''}\n` +
        (d.exchangeSaleId ? `• 換貨新單號：${d.exchangeSaleId}\n` : '') +
        `• 差額結算：${diffTxt}（${d.settlementMethod || '無'}）\n` +
        `• 發票狀態：${d.invoiceAction || ''}`
      );

      this.activeDetail = null;
      await this.loadOverview();
      if (window.AdminPos) AdminPos.loadBootstrap();
    } catch (err) {
      alert('❌ 辦理退換貨失敗：' + err.message);
    } finally {
      this.isSubmitting = false;
      if (btn) btn.disabled = false;
    }
  },

  _renderHistoryTable: function() {
    const tbody = document.getElementById('ret-history-tbody');
    if (!tbody) return;
    tbody.textContent = '';

    const kw = String(this.historySearch || '').trim().toLowerCase();
    const list = this.returnsList.filter(r => {
      if (!kw) return true;
      const itemsTxt = (r.items || []).map(i => `${i.productId} ${i.name}`).join(' ').toLowerCase();
      return `${r.return_id} ${r.originalSaleId} ${r.exchangeSaleId} ${r.customerName} ${r.reason} ${itemsTxt}`.toLowerCase().includes(kw);
    });

    if (list.length === 0) {
      const tr = document.createElement('tr'); const td = document.createElement('td');
      td.colSpan = 6; td.className = 'empty-cell'; td.textContent = '尚無退換貨單歷史紀錄';
      tr.appendChild(td); tbody.appendChild(tr); return;
    }

    list.forEach(r => {
      const tr = document.createElement('tr');

      const td1 = document.createElement('td');
      const idEl = document.createElement('strong'); idEl.textContent = r.return_id;
      const tEl = document.createElement('div'); tEl.style.cssText = 'font-size:11.5px; color:#64748b;'; tEl.textContent = r.createdAt;
      td1.appendChild(idEl); td1.appendChild(tEl);

      const td2 = document.createElement('td');
      const tp = document.createElement('span');
      tp.className = 'pill ' + (r.type === '換貨' ? 'pill-new' : 'pill-wait');
      tp.textContent = r.type;
      const refDiv = document.createElement('div'); refDiv.style.cssText = 'font-size:11.5px; color:#334155; margin-top:3px;';
      refDiv.textContent = `原單：${r.originalSaleId}` + (r.exchangeSaleId ? ` ➔ 新單：${r.exchangeSaleId}` : '');
      td2.appendChild(tp); td2.appendChild(refDiv);

      const td3 = document.createElement('td');
      td3.textContent = `${r.customerName}（退:${r.returnLocation}${r.exchangeLocation ? ' / 換:' + r.exchangeLocation : ''}）`;

      const td4 = document.createElement('td');
      td4.style.fontSize = '12px';
      td4.textContent = (r.items || []).map(it => `[${it.direction}] ${it.productId}×${it.qty}`).join('、') || '—';

      const td5 = document.createElement('td');
      td5.className = r.netSettlement > 0 ? 'ret-diff-pos' : (r.netSettlement < 0 ? 'ret-diff-neg' : '');
      td5.textContent = r.netSettlement === 0
        ? '等值 ($0)'
        : `${r.netSettlement > 0 ? '客補 +' : '店退 -'}${this._fmtMoney(Math.abs(r.netSettlement))} (${r.settlementMethod})`;

      const td6 = document.createElement('td');
      const invLine = document.createElement('div'); invLine.style.fontSize = '12px';
      invLine.textContent = `${r.invoiceAction}${r.allowanceNo ? '：' + r.allowanceNo : ''}`;
      const opLine = document.createElement('div'); opLine.style.cssText = 'font-size:11.5px; color:#64748b;';
      opLine.textContent = `${r.operator}${r.reason ? '｜' + r.reason : ''}`;
      td6.appendChild(invLine); td6.appendChild(opLine);

      if (!r.allowanceNo && String(r.invoiceAction || '').includes('折讓')) {
        const bAll = document.createElement('button');
        bAll.type = 'button'; bAll.className = 'btn btn-outline btn-xs'; bAll.style.marginTop = '4px';
        bAll.textContent = '🧾 登錄折讓單號';
        bAll.addEventListener('click', async () => {
          const no = prompt(`請輸入退換貨單 [${r.return_id}] 對應的電子發票折讓單號：`);
          if (!no || !no.trim()) return;
          try {
            const json = await AdminCore.apiPost('updateReturnInvoiceAllowance', { return_id: r.return_id, allowanceNo: no.trim() });
            if (json.status !== 'success') throw new Error(json.message);
            alert('✅ 折讓單號已登錄完成');
            await this.loadOverview();
          } catch (err) {
            alert('❌ 登錄失敗：' + err.message);
          }
        });
        td6.appendChild(bAll);
      }

      tr.appendChild(td1); tr.appendChild(td2); tr.appendChild(td3);
      tr.appendChild(td4); tr.appendChild(td5); tr.appendChild(td6);
      tbody.appendChild(tr);
    });
  }
};

document.addEventListener('DOMContentLoaded', () => window.AdminPosReturns.init());
