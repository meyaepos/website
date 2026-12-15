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
window.AdminPosReturns = Object.assign(window.AdminPosReturns || {}, {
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

});

document.addEventListener('DOMContentLoaded', () => window.AdminPosReturns.init());

