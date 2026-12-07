/**
 * 檔案路徑：/js/admin/reports/admin-archive.js
 * 模組：6 個月冷熱資料自動歸檔與跨月會計查帳（含 CSV 防公式注入匯出）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 渲染，零 innerHTML 防 XSS
 * 2. 所有操作皆經 AdminCore.apiPost 安全通道（POST JSON Body 驗權），前端零硬編碼試算表 ID 或密鑰
 * 3. 會計 CSV 匯出強制防範試算表公式注入（=、+、-、@ 與控制字元加單引號前綴）
 */
window.AdminArchive = {
  loaded: false,
  isLoading: false,
  overview: null,
  queryResult: null,
  FORMULA_PREFIX_REGEX: /^[\t\r\n ]*[=+\-@]/,

  init: function() {
    this._renderScaffold();

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-rpt-archive', () => {
        if (!this.loaded && !this.isLoading && AdminCore.getSessionToken()) {
          this.loadOverview();
        }
      });
    }

    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', () => {
        this.loaded = false;
        this.overview = null;
        this.queryResult = null;
        this._renderBody();
      });
    }
  },

  _fmtMoney: function(n) {
    return 'NT$ ' + Math.round(Number(n) || 0).toLocaleString();
  },

  _sanitizeCsvCell: function(val) {
    let s = String(val === null || val === undefined ? '' : val).replace(/\u0000/g, '').trim();
    if (this.FORMULA_PREFIX_REGEX.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  },

  _renderScaffold: function() {
    const root = document.getElementById('rpt-archive-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';

    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '6 個月冷熱資料自動歸檔與跨月會計查帳中心';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '超過 6 個月（第 7 個月以前）之已結案單據自動搬移至隔離歸檔資料夾並清理活躍庫，保持系統常年秒開且支援會計查帳。';
    titleWrap.appendChild(h3);
    titleWrap.appendChild(desc);

    const tools = document.createElement('div');
    tools.className = 'toolbar-group';
    tools.style.cssText = 'gap:8px; flex-wrap:wrap;';

    const btnTrigger = document.createElement('button');
    btnTrigger.type = 'button';
    btnTrigger.className = 'btn btn-outline';
    btnTrigger.textContent = '⏰ 啟用每月1號排程';
    btnTrigger.addEventListener('click', () => this.installSchedule());

    const btnRunNow = document.createElement('button');
    btnRunNow.type = 'button';
    btnRunNow.id = 'btn-arc-run-now';
    btnRunNow.className = 'btn btn-warning';
    btnRunNow.textContent = '📦 立即執行 6 個月歸檔';
    btnRunNow.addEventListener('click', () => this.runArchiveNow());

    const btnReload = document.createElement('button');
    btnReload.type = 'button';
    btnReload.className = 'btn btn-primary';
    btnReload.textContent = '🔄 刷新狀態';
    btnReload.addEventListener('click', () => this.loadOverview());

    tools.appendChild(btnTrigger);
    tools.appendChild(btnRunNow);
    tools.appendChild(btnReload);
    head.appendChild(titleWrap);
    head.appendChild(tools);
    root.appendChild(head);

    const body = document.createElement('div');
    body.id = 'rpt-archive-body';
    root.appendChild(body);
    this._renderBody();
  },

  loadOverview: async function() {
    if (this.isLoading) return;
    this.isLoading = true;
    try {
      const json = await AdminCore.apiPost('getArchiveOverview', {});
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      this.overview = json.data || null;
      this.loaded = true;
      this._renderBody();
    } catch (err) {
      alert('❌ 讀取歸檔狀態失敗：' + err.message);
    } finally {
      this.isLoading = false;
    }
  },

  installSchedule: async function() {
    try {
      const json = await AdminCore.apiPost('installArchiveTrigger', {});
      if (json.status !== 'success') throw new Error(json.message);
      alert('✅ ' + (json.message || '每月 1 號自動歸檔排程已啟用'));
      await this.loadOverview();
    } catch (err) {
      alert('❌ 啟用排程失敗：' + err.message);
    }
  },

  runArchiveNow: async function() {
    if (!confirm('確定要立即將超過 6 個月之已結案銷售單、結案訂單與庫存流水搬移至隔離歸檔資料夾並清理活躍庫舊列嗎？')) {
      return;
    }
    const btn = document.getElementById('btn-arc-run-now');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 歸檔搬移中...'; }
    try {
      const json = await AdminCore.apiPost('runSixMonthArchive', {});
      if (json.status !== 'success') throw new Error(json.message);
      const d = json.data || {};
      alert(
        `✅ 歸檔完成（保留界線：${d.cutoffYearMonth || ''} 起）\n` +
        `• 歸檔月份：${(d.archivedMonths || []).join('、') || '無超齡資料'}\n` +
        `• 搬移銷售單：${d.totalSalesArchived || 0} 筆 ｜ 訂單：${d.totalOrdersArchived || 0} 筆 ｜ 流水：${d.totalLedgerArchived || 0} 筆`
      );
      await this.loadOverview();
    } catch (err) {
      alert('❌ 歸檔執行失敗：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '📦 立即執行 6 個月歸檔'; }
    }
  },

  _renderBody: function() {
    const body = document.getElementById('rpt-archive-body');
    if (!body) return;
    body.textContent = '';

    const ov = this.overview || { cutoffYearMonth: '-', pendingOverSixMonthsSales: 0, hasMonthlyTrigger: false, archives: [] };

    const statusBar = document.createElement('div');
    statusBar.style.cssText = 'padding:10px 14px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; margin-bottom:14px; font-size:13px;';
    statusBar.textContent =
      `活躍保留界線：${ov.cutoffYearMonth} 起（此前月份屬第 7 個月以上冷資料）｜ ` +
      `待歸檔超齡銷售單：${ov.pendingOverSixMonthsSales || 0} 筆 ｜ ` +
      `每月 1 號自動排程：${ov.hasMonthlyTrigger ? '🟢 已啟用' : '⚪ 尚未啟用'}`;
    body.appendChild(statusBar);

    // 會計查帳搜尋列
    const qBar = document.createElement('div');
    qBar.className = 'toolbar-group';
    qBar.style.cssText = 'gap:8px; flex-wrap:wrap; margin-bottom:12px;';

    const ymInp = document.createElement('input');
    ymInp.type = 'text';
    ymInp.id = 'arc-query-ym';
    ymInp.className = 'input-ctrl';
    ymInp.placeholder = '年月（如 2026-05 或留空查全部）';

    const typeSel = document.createElement('select');
    typeSel.id = 'arc-query-type';
    typeSel.className = 'input-ctrl';
    [
      { v: 'SALES', l: '🧾 銷售對帳紀錄' },
      { v: 'LEDGER', l: '📋 庫存異動流水' }
    ].forEach(o => {
      const opt = document.createElement('option');
      opt.value = o.v;
      opt.textContent = o.l;
      typeSel.appendChild(opt);
    });

    const kwInp = document.createElement('input');
    kwInp.type = 'text';
    kwInp.id = 'arc-query-kw';
    kwInp.className = 'input-ctrl';
    kwInp.placeholder = '搜尋單號、客戶、商品或人員...';

    const chkActLbl = document.createElement('label');
    chkActLbl.className = 'checkbox-label';
    chkActLbl.style.fontSize = '12.5px';
    const chkAct = document.createElement('input');
    chkAct.type = 'checkbox';
    chkAct.id = 'arc-query-inc-active';
    chkAct.checked = true;
    chkActLbl.appendChild(chkAct);
    chkActLbl.appendChild(document.createTextNode('併入近6個月活躍庫'));

    const btnSearch = document.createElement('button');
    btnSearch.type = 'button';
    btnSearch.className = 'btn btn-primary btn-xs';
    btnSearch.textContent = '🔍 執行會計查帳';
    btnSearch.addEventListener('click', () => this.executeQuery());

    const btnCsv = document.createElement('button');
    btnCsv.type = 'button';
    btnCsv.className = 'btn btn-info btn-xs';
    btnCsv.textContent = '⬇️ 匯出查帳 CSV';
    btnCsv.addEventListener('click', () => this.exportQueryCsv());

    qBar.appendChild(ymInp);
    qBar.appendChild(typeSel);
    qBar.appendChild(kwInp);
    qBar.appendChild(chkActLbl);
    qBar.appendChild(btnSearch);
    qBar.appendChild(btnCsv);
    body.appendChild(qBar);

    const resWrap = document.createElement('div');
    resWrap.id = 'arc-query-result-wrap';
    body.appendChild(resWrap);
    this._renderQueryResult();
  },

  executeQuery: async function() {
    try {
      const json = await AdminCore.apiPost('queryArchiveRecords', {
        yearMonth: document.getElementById('arc-query-ym').value.trim(),
        recordType: document.getElementById('arc-query-type').value,
        keyword: document.getElementById('arc-query-kw').value.trim(),
        includeActive: Boolean(document.getElementById('arc-query-inc-active').checked)
      });
      if (json.status !== 'success') throw new Error(json.message);
      this.queryResult = json.data || null;
      this._renderQueryResult();
    } catch (err) {
      alert('❌ 查帳失敗：' + err.message);
    }
  },

  _renderQueryResult: function() {
    const wrap = document.getElementById('arc-query-result-wrap');
    if (!wrap) return;
    wrap.textContent = '';

    if (!this.queryResult) return;
    const qr = this.queryResult;
    const records = Array.isArray(qr.records) ? qr.records : [];

    const sumDiv = document.createElement('div');
    sumDiv.style.cssText = 'font-size:12.5px; color:#334155; font-weight:600; margin-bottom:8px;';
    if (qr.recordType === 'SALES' && qr.summary) {
      const ps = qr.summary.paymentSums || {};
      sumDiv.textContent = `查得 ${qr.totalCount || 0} 筆｜有效實收合計 ${this._fmtMoney(qr.summary.validNetSum)}（現金 ${this._fmtMoney(ps['現金'])} / 匯款 ${this._fmtMoney(ps['匯款'])} / 刷卡 ${this._fmtMoney(ps['刷卡'])}）`;
    } else {
      sumDiv.textContent = `查得 ${qr.totalCount || 0} 筆庫存異動紀錄`;
    }
    wrap.appendChild(sumDiv);

    const tWrap = document.createElement('div');
    tWrap.className = 'table-wrap scroll-box-md';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    const cols = qr.recordType === 'SALES'
      ? ['時間 / 單號', '來源', '客戶 / 管道', '銷售 / 收款', '實收金額', '狀態']
      : ['時間 / 單號', '來源', '類型', '商品', '實體 / 可用', '操作人'];
    cols.forEach(c => { const th = document.createElement('th'); th.textContent = c; hTr.appendChild(th); });
    thead.appendChild(hTr);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    records.forEach(r => {
      const tr = document.createElement('tr');
      const vals = qr.recordType === 'SALES'
        ? [`${r.time} (${r.sale_id})`, r.sourceLabel, `${r.customerName} [${r.channel}]`, `${r.salesPerson} / ${r.paymentMethod}`, this._fmtMoney(r.netTotal), r.docStatus]
        : [`${r.time} (${r.docId})`, r.sourceLabel, r.type, `${r.sku} ${r.name}`, `${r.physDelta} / 可用 ${r.afterAvail}`, r.operator];
      vals.forEach(v => { const td = document.createElement('td'); td.textContent = String(v || ''); tr.appendChild(td); });
      tbody.appendChild(tr);
    });
    tbl.appendChild(tbody);
    tWrap.appendChild(tbl);
    wrap.appendChild(tWrap);
  },

  exportQueryCsv: function() {
    if (!this.queryResult || !Array.isArray(this.queryResult.records) || this.queryResult.records.length === 0) {
      alert('目前沒有可匯出的查帳紀錄，請先執行會計查帳');
      return;
    }
    const isSales = this.queryResult.recordType === 'SALES';
    const headers = isSales
      ? ['成交時間', '銷售單號', '資料來源', '銷售管道', '客戶名稱', '對標鍵', '銷售人員', '收款方式', '原價總額', '折讓金額', '實收金額', '單據狀態', '明細摘要']
      : ['異動時間', '單號', '資料來源', '異動類型', '商品編號', '商品名稱', '實體變動', '預扣變動', '異動後可用', '操作人員', '備註'];

    const lines = [headers.map(h => this._sanitizeCsvCell(h)).join(',')];
    this.queryResult.records.forEach(r => {
      const row = isSales
        ? [r.time, r.sale_id, r.sourceLabel, r.channel, r.customerName, r.matchKey, r.salesPerson, r.paymentMethod, r.grossTotal, r.discountAmount, r.netTotal, r.docStatus, r.itemsSummary]
        : [r.time, r.docId, r.sourceLabel, r.type, r.sku, r.name, r.physDelta, r.resvDelta, r.afterAvail, r.operator, r.note];
      lines.push(row.map(v => this._sanitizeCsvCell(v)).join(','));
    });

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MEYA_會計查帳_${isSales ? '銷售單' : '庫存流水'}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
};

document.addEventListener('DOMContentLoaded', () => window.AdminArchive.init());
