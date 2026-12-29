// 檔案路徑：GitHub / js/admin/inventory/admin-inventory-ops.js
/**
 * 檔案路徑：/js/admin/inventory/admin-inventory-ops.js
 * 模組：分據點進貨入庫單（多幣別手填匯率自動換算台幣 ＋ 廠商主檔 ＋ Excel 批次進貨 ＋ 原儲位歸放／補設）
 *      ＋ 結構化進貨明細修改／作廢刪除與稽核日誌 ＋ 分據點實地盤點
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 所有入庫、批次匯入、明細修改／作廢刪除、稽核查詢與盤點送出皆走 AdminCore.apiPost（POST JSON Body 驗證 inventory Session）
 * 3. 行內四格儲位即時過濾危險字首（= + - @）並經 MeyaLocationWidget.tryFormat 預檢，送出後由後端原子鎖定寫入
 */
window.AdminInventoryOps = Object.assign(window.AdminInventoryOps || {}, {
  opsSubTab: 'purchase',
  purchaseLocation: '倉庫',
  purchaseCurrency: 'TWD',
  purchaseExchangeRate: 1,
  purchaseDraft: [],

  inboundDetails: [],
  inboundVendors: [],
  auditLogs: [],
  isLoadingAudit: false,

  stocktakeLocation: '倉庫',
  stocktakeMode: 'scan_add',
  stocktakeDraft: [],

  isSubmittingPurchase: false,
  isSubmittingStocktake: false,

  SUPPORTED_CURRENCIES: [
    { code: 'TWD', label: 'TWD 新台幣（預設匯率 1）' },
    { code: 'KRW', label: 'KRW 韓元（手填匯率）' },
    { code: 'CNY', label: 'CNY 人民幣（手填匯率）' },
    { code: 'USD', label: 'USD 美元（手填匯率）' },
    { code: 'JPY', label: 'JPY 日圓（手填匯率）' },
    { code: 'HKD', label: 'HKD 港幣（手填匯率）' },
    { code: 'EUR', label: 'EUR 歐元（手填匯率）' },
    { code: 'OTHER', label: 'OTHER 其他外幣（手填匯率）' }
  ],

  init: function() {
    this._ensureOpsStyles();
    this._renderOpsRootScaffold();
    this.renderAll();
  },

  resetDrafts: function() {
    this.purchaseDraft = [];
    this.stocktakeDraft = [];
    this.inboundDetails = [];
    this.inboundVendors = [];
    this.auditLogs = [];
    this.renderAll();
  },

  renderAll: function() {
    this._syncStocktakeAisleOptions();
    this._renderPurchaseDraft();
    this._renderPurchaseHistory();
    this._renderStocktakeDraft();
    this._renderStocktakeHistory();
    if (this.opsSubTab === 'audit' && typeof this.loadInboundDetailsAndAudit === 'function') {
      this.loadInboundDetailsAndAudit();
    }
  },

  _todayIso: function() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  },

  _getEffectiveRate: function() {
    if (this.purchaseCurrency === 'TWD') return 1;
    const n = Number(this.purchaseExchangeRate);
    return (Number.isFinite(n) && n > 0) ? n : 0;
  },

  _ensureOpsStyles: function() {
    if (document.getElementById('meya-inv-ops-loc-style')) return;
    const style = document.createElement('style');
    style.id = 'meya-inv-ops-loc-style';
    style.textContent = `
      .ops-loc-existing { display:flex; flex-direction:column; gap:4px; align-items:flex-start; }
      .ops-loc-putback-hint { font-size:11.5px; font-weight:700; color:#15803d; }
      .ops-loc-inline-grid { display:inline-flex; align-items:center; gap:3px; flex-wrap:nowrap; }
      .ops-loc-mini-inp {
        width:38px; padding:4px 3px; font-size:12.5px; font-weight:700; text-align:center;
        border:1px solid #cbd5e1; border-radius:5px; color:#0f172a; background:#ffffff; outline:none;
      }
      .ops-loc-mini-inp:focus { border-color:#2563eb; box-shadow:0 0 0 2px rgba(37, 99, 235, 0.14); }
      .ops-loc-mini-unit { font-size:11.5px; font-weight:700; color:#475569; margin-right:2px; }
      .ops-loc-inline-status { font-size:11px; margin-top:3px; font-weight:600; }
      .ops-loc-inline-status.ok { color:#1d4ed8; }
      .ops-loc-inline-status.err { color:#dc2626; }
      .ops-loc-inline-status.muted { color:#b45309; }
      .ops-fx-bar {
        display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:10px;
        background:#f8fafc; border:1px solid #cbd5e1; border-radius:8px; padding:10px 12px; margin-bottom:12px;
      }
      .ops-fx-status-pill {
        display:inline-flex; align-items:center; gap:6px; padding:4px 10px; border-radius:999px;
        font-size:12px; font-weight:700; background:#eff6ff; color:#1d4ed8; border:1px solid #bfdbfe;
      }
      .ops-fx-status-pill.warn { background:#fef2f2; color:#b91c1c; border-color:#fecaca; }
      .ops-status-tag { display:inline-block; padding:2px 7px; border-radius:999px; font-size:11.5px; font-weight:700; }
      .ops-status-tag.valid { background:#dcfce7; color:#166534; }
      .ops-status-tag.voided { background:#fef3c7; color:#92400e; }
      .ops-status-tag.deleted { background:#fee2e2; color:#991b1b; }
    `;
    document.head.appendChild(style);
  },

  switchOpsSubTab: function(tab) {
    this.opsSubTab = tab;
    const pPur = document.getElementById('ops-panel-purchase');
    const pSt = document.getElementById('ops-panel-stocktake');
    const pAud = document.getElementById('ops-panel-audit');
    const bPur = document.getElementById('btn-ops-sub-purchase');
    const bSt = document.getElementById('btn-ops-sub-stocktake');
    const bAud = document.getElementById('btn-ops-sub-audit');
    if (pPur) pPur.style.display = tab === 'purchase' ? 'block' : 'none';
    if (pSt) pSt.style.display = tab === 'stocktake' ? 'block' : 'none';
    if (pAud) pAud.style.display = tab === 'audit' ? 'block' : 'none';
    if (bPur) bPur.classList.toggle('active', tab === 'purchase');
    if (bSt) bSt.classList.toggle('active', tab === 'stocktake');
    if (bAud) bAud.classList.toggle('active', tab === 'audit');
    if (tab === 'audit' && typeof this.loadInboundDetailsAndAudit === 'function') {
      this.loadInboundDetailsAndAudit();
    }
  },

  _getItemLocStock: function(item, loc) {
    if (!item) return { phys: 0, resv: 0, avail: 0 };
    if (loc === '門市') {
      return { phys: Number(item.stPhysical || 0), resv: Number(item.stReserved || 0), avail: Number(item.stAvailable || 0) };
    }
    return {
      phys: Number(item.whPhysical !== undefined ? item.whPhysical : (item.physical || 0)),
      resv: Number(item.whReserved !== undefined ? item.whReserved : (item.reserved || 0)),
      avail: Number(item.whAvailable !== undefined ? item.whAvailable : (item.available || 0))
    };
  },

  _getItemLocStr: function(item, loc) {
    if (!item) return '';
    return loc === '門市' ? String(item.stLocation || '').trim() : String(item.whLocation || '').trim();
  },

  _formatPartsSafe: function(parts) {
    if (window.MeyaLocationWidget && typeof MeyaLocationWidget.tryFormat === 'function') {
      return MeyaLocationWidget.tryFormat(parts);
    }
    return { ok: true, value: '', error: '' };
  },

  _hasAnyPart: function(parts) {
    if (!parts) return false;
    return Boolean(parts.aisle || parts.rack || parts.level || parts.bin);
  },

  _renderOpsRootScaffold: function() {
    const root = document.getElementById('inv-ops-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '分據點進貨入庫（多幣別匯率 ＋ 廠商 ＋ 批次匯入）、明細編刪與 QR 盤點';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '支援多幣別手填匯率即時換算台幣成本、維護商品最新廠商與進價、Excel 批次進貨、進貨明細修改／作廢刪除（寫入稽核日誌）及 QR 實地盤點。';
    titleWrap.appendChild(h3);
    titleWrap.appendChild(desc);

    const btnReload = document.createElement('button');
    btnReload.type = 'button';
    btnReload.id = 'btn-inv-reload-ops';
    btnReload.className = 'btn btn-outline';
    btnReload.textContent = '🔄 同步雙據點庫存';
    btnReload.addEventListener('click', () => AdminInventory.loadOverview());

    head.appendChild(titleWrap);
    head.appendChild(btnReload);
    root.appendChild(head);

    const subTabs = document.createElement('div');
    subTabs.className = 'inv-subtabs';

    const btnPur = document.createElement('button');
    btnPur.type = 'button'; btnPur.id = 'btn-ops-sub-purchase'; btnPur.className = 'inv-subtab-btn active';
    btnPur.textContent = '📥 供應商進貨入庫單（多幣別／匯入）';
    btnPur.addEventListener('click', () => this.switchOpsSubTab('purchase'));

    const btnAud = document.createElement('button');
    btnAud.type = 'button'; btnAud.id = 'btn-ops-sub-audit'; btnAud.className = 'inv-subtab-btn';
    btnAud.textContent = '🧾 進貨明細管理與稽核日誌';
    btnAud.addEventListener('click', () => this.switchOpsSubTab('audit'));

    const btnSt = document.createElement('button');
    btnSt.type = 'button'; btnSt.id = 'btn-ops-sub-stocktake'; btnSt.className = 'inv-subtab-btn';
    btnSt.textContent = '📋 QR 掃碼實地盤點校準';
    btnSt.addEventListener('click', () => this.switchOpsSubTab('stocktake'));

    subTabs.appendChild(btnPur);
    subTabs.appendChild(btnAud);
    subTabs.appendChild(btnSt);
    root.appendChild(subTabs);

    root.appendChild(this._buildPurchasePanel());
    root.appendChild(this._buildAuditAndDetailsPanel());
    root.appendChild(this._buildStocktakePanel());
  },

  _renderAutocomplete: function(listEl, rawQuery, targetLoc, onPick) {
    if (!listEl) return;
    const matches = AdminInventory.searchMatchingItems(rawQuery, 12);
    listEl.textContent = '';
    if (matches.length === 0) { listEl.classList.remove('open'); return; }

    matches.forEach(it => {
      const row = document.createElement('div');
      row.className = 'inv-ac-item';
      const left = document.createElement('div');
      const idEl = document.createElement('strong'); idEl.textContent = it.id;
      const nameEl = document.createElement('span'); nameEl.style.cssText = 'margin-left:8px; color:#334155;'; nameEl.textContent = it.name;
      left.appendChild(idEl); left.appendChild(nameEl);

      const curLoc = this._getItemLocStr(it, targetLoc);
      const right = document.createElement('span');
      right.style.cssText = 'font-size:11.5px; color:#475569; white-space:nowrap;';
      right.textContent = `${curLoc ? '📍' + curLoc + ' ｜ ' : '📍未設儲位 ｜ '}🟦倉 ${it.whAvailable ?? it.available} / 🟩門 ${it.stAvailable ?? 0}`;
      row.appendChild(left); row.appendChild(right);
      row.addEventListener('click', () => onPick(it));
      listEl.appendChild(row);
    });
    listEl.classList.add('open');
  },

  // ================= 1. 分據點進貨入庫面板（多幣別手填匯率 ＋ 廠商 ＋ 批次匯入 ＋ 儲位歸放） =================

  _buildPurchasePanel: function() {
    const panel = document.createElement('div');
    panel.id = 'ops-panel-purchase';

    const metaGrid = document.createElement('div');
    metaGrid.style.cssText = 'display:grid; grid-template-columns:repeat(auto-fit, minmax(185px, 1fr)); gap:10px; margin-bottom:10px;';

    const locWrap = document.createElement('div');
    const locLbl = document.createElement('label'); locLbl.className = 'field-label'; locLbl.textContent = '入庫據點 *';
    const locSel = document.createElement('select'); locSel.id = 'po-location-select'; locSel.className = 'input-ctrl full-width';
    [{ v: '倉庫', l: '🟦 倉庫（預設主倉入庫）' }, { v: '門市', l: '🟩 門市（門市直接入庫）' }].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l; locSel.appendChild(opt);
    });
    locSel.addEventListener('change', () => { this.purchaseLocation = locSel.value; this._renderPurchaseDraft(); });
    locWrap.appendChild(locLbl); locWrap.appendChild(locSel);

    const supWrap = document.createElement('div');
    const supLbl = document.createElement('label'); supLbl.className = 'field-label'; supLbl.textContent = '廠商名稱（同步寫入商品「最新廠商」）';
    const supInp = document.createElement('input');
    supInp.type = 'text'; supInp.id = 'po-supplier-input'; supInp.className = 'input-ctrl full-width';
    supInp.setAttribute('list', 'po-vendor-datalist');
    supInp.placeholder = '例：東大門 A 檔口 / 韓國廠商';
    const vList = document.createElement('datalist');
    vList.id = 'po-vendor-datalist';
    supWrap.appendChild(supLbl); supWrap.appendChild(supInp); supWrap.appendChild(vList);

    const dateWrap = document.createElement('div');
    const dateLbl = document.createElement('label'); dateLbl.className = 'field-label'; dateLbl.textContent = '進貨日期';
    const dateInp = document.createElement('input');
    dateInp.type = 'date'; dateInp.id = 'po-date-input'; dateInp.className = 'input-ctrl full-width';
    dateInp.value = this._todayIso();
    dateWrap.appendChild(dateLbl); dateWrap.appendChild(dateInp);

    const noteWrap = document.createElement('div');
    const noteLbl = document.createElement('label'); noteLbl.className = 'field-label'; noteLbl.textContent = '進貨單備註 / 批號';
    const noteInp = document.createElement('input'); noteInp.type = 'text'; noteInp.id = 'po-note-input'; noteInp.className = 'input-ctrl full-width'; noteInp.placeholder = '例：空運箱號 #A03';
    noteWrap.appendChild(noteLbl); noteWrap.appendChild(noteInp);

    metaGrid.appendChild(locWrap); metaGrid.appendChild(supWrap); metaGrid.appendChild(dateWrap); metaGrid.appendChild(noteWrap);
    panel.appendChild(metaGrid);

    // 多幣別與手填匯率列
    const fxBar = document.createElement('div');
    fxBar.className = 'ops-fx-bar';

    const fxLeft = document.createElement('div');
    fxLeft.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';

    const curLbl = document.createElement('label');
    curLbl.className = 'field-label';
    curLbl.style.margin = '0';
    curLbl.textContent = '💱 進貨幣別：';

    const curSel = document.createElement('select');
    curSel.id = 'po-currency-select';
    curSel.className = 'input-ctrl';
    this.SUPPORTED_CURRENCIES.forEach(c => {
      const opt = document.createElement('option');
      opt.value = c.code;
      opt.textContent = c.label;
      if (this.purchaseCurrency === c.code) opt.selected = true;
      curSel.appendChild(opt);
    });

    const rateLbl = document.createElement('label');
    rateLbl.className = 'field-label';
    rateLbl.style.margin = '0';
    rateLbl.textContent = '手填匯率（1 原幣 = ? 台幣）：';

    const rateInp = document.createElement('input');
    rateInp.type = 'number';
    rateInp.id = 'po-rate-input';
    rateInp.className = 'input-ctrl';
    rateInp.step = 'any';
    rateInp.min = '0';
    rateInp.style.width = '115px';
    rateInp.value = '1';
    rateInp.disabled = true;

    const fxPill = document.createElement('span');
    fxPill.id = 'po-fx-status-pill';
    fxPill.className = 'ops-fx-status-pill';
    fxPill.textContent = '新台幣計價（匯率 1）';

    const syncFxUi = () => {
      const cur = curSel.value;
      this.purchaseCurrency = cur;
      if (cur === 'TWD') {
        this.purchaseExchangeRate = 1;
        rateInp.value = '1';
        rateInp.disabled = true;
        fxPill.className = 'ops-fx-status-pill';
        fxPill.textContent = '新台幣計價（匯率 1）';
      } else {
        rateInp.disabled = false;
        const r = Number(rateInp.value);
        this.purchaseExchangeRate = (Number.isFinite(r) && r > 0) ? r : 0;
        if (this.purchaseExchangeRate > 0) {
          fxPill.className = 'ops-fx-status-pill';
          fxPill.textContent = `💱 1 ${cur} ＝ NT$ ${this.purchaseExchangeRate}（入庫自動換算台幣）`;
        } else {
          fxPill.className = 'ops-fx-status-pill warn';
          fxPill.textContent = `⚠️ 請輸入有效的 ${cur} 兌台幣匯率（大於 0）`;
        }
      }
      this._renderPurchaseDraft();
    };

    curSel.addEventListener('change', () => {
      if (curSel.value !== 'TWD' && Number(rateInp.value) === 1) {
        rateInp.value = '';
      }
      syncFxUi();
    });
    rateInp.addEventListener('input', syncFxUi);

    fxLeft.appendChild(curLbl);
    fxLeft.appendChild(curSel);
    fxLeft.appendChild(rateLbl);
    fxLeft.appendChild(rateInp);
    fxBar.appendChild(fxLeft);
    fxBar.appendChild(fxPill);
    panel.appendChild(fxBar);

    const addBar = document.createElement('div');
    addBar.className = 'toolbar-group';
    addBar.style.cssText = 'margin-bottom:12px; gap:8px; align-items:flex-start; flex-wrap:wrap;';

    const acWrap = document.createElement('div'); acWrap.className = 'inv-autocomplete-wrap';
    const scanInp = document.createElement('input'); scanInp.type = 'text'; scanInp.id = 'po-scan-input'; scanInp.className = 'input-ctrl full-width';
    scanInp.placeholder = '📷 刷入商品 QR Code（Enter 立即 +1 並顯示原儲位）或輸入關鍵字挑選...';
    const acList = document.createElement('div'); acList.className = 'inv-autocomplete-list';
    acWrap.appendChild(scanInp); acWrap.appendChild(acList);

    const qtyInp = document.createElement('input'); qtyInp.type = 'number'; qtyInp.id = 'po-quick-qty'; qtyInp.className = 'input-ctrl'; qtyInp.min = '1'; qtyInp.value = '1'; qtyInp.style.width = '78px';
    const addBtn = document.createElement('button'); addBtn.type = 'button'; addBtn.className = 'btn btn-primary'; addBtn.textContent = '＋ 加入進貨明細';

    const sortBtn = document.createElement('button'); sortBtn.type = 'button'; sortBtn.className = 'btn btn-outline';
    sortBtn.textContent = '🧭 依上架儲位排序';
    sortBtn.title = '依該據點「道➔架➔層➔格」排序，方便一趟順路上架歸位';
    sortBtn.addEventListener('click', () => this.sortPurchaseDraftByRoute());

    const excelBtn = document.createElement('button'); excelBtn.type = 'button'; excelBtn.className = 'btn btn-outline';
    excelBtn.style.cssText = 'border-color:#0f766e; color:#0f766e; font-weight:700;';
    excelBtn.textContent = '📥 Excel 批次進貨匯入';
    excelBtn.addEventListener('click', () => {
      if (typeof this.openInboundExcelImportModal === 'function') this.openInboundExcelImportModal();
    });

    const handleEnter = rawVal => {
      const qVal = Math.max(1, parseInt(qtyInp.value, 10) || 1);
      const exact = AdminInventory.findItemByQuery(rawVal);
      if (exact) {
        this.addItemToPurchaseDraft(exact, qVal);
        scanInp.value = ''; acList.classList.remove('open');
        if (window.ScannerEngine) ScannerEngine.feedback('ok');
        return;
      }
      const list = AdminInventory.searchMatchingItems(rawVal, 10);
      if (list.length === 1) { this.addItemToPurchaseDraft(list[0], qVal); scanInp.value = ''; acList.classList.remove('open'); }
      else if (list.length === 0) { if (window.ScannerEngine) ScannerEngine.feedback('error'); alert(`查無商品「${rawVal}」`); }
    };

    AdminInventory.bindHybridScanInput(scanInp, handleEnter, val => {
      this._renderAutocomplete(acList, val, this.purchaseLocation, item => {
        this.addItemToPurchaseDraft(item, Math.max(1, parseInt(qtyInp.value, 10) || 1));
        scanInp.value = ''; acList.classList.remove('open'); scanInp.focus();
      });
    });
    addBtn.addEventListener('click', () => { if (scanInp.value.trim()) handleEnter(scanInp.value.trim()); });

    addBar.appendChild(acWrap); addBar.appendChild(qtyInp); addBar.appendChild(addBtn); addBar.appendChild(sortBtn); addBar.appendChild(excelBtn);
    panel.appendChild(addBar);

    const tblWrap = document.createElement('div'); tblWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號 / 品名', '上架儲位（道－架－層－格）', '該據點目前庫存', '本次入庫數', '原幣單價', '換算台幣單價 / 小計', '刪'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; hTr.appendChild(th);
    });
    thead.appendChild(hTr); tbl.appendChild(thead);
    const tbody = document.createElement('tbody'); tbody.id = 'po-draft-tbody'; tbl.appendChild(tbody);
    tblWrap.appendChild(tbl); panel.appendChild(tblWrap);

    const sumBar = document.createElement('div'); sumBar.className = 'inv-summary-bar';
    const leftBox = document.createElement('div');
    const lblChk = document.createElement('label'); lblChk.className = 'checkbox-label'; lblChk.style.marginBottom = '4px';
    const chkQr = document.createElement('input'); chkQr.type = 'checkbox'; chkQr.id = 'po-send-qr-chk'; chkQr.checked = true;
    lblChk.appendChild(chkQr); lblChk.appendChild(document.createTextNode('🏷️ 入庫後同步送入「二維碼標籤待印清單」'));
    const sumText = document.createElement('div'); sumText.id = 'po-summary-text'; sumText.style.cssText = 'font-size:13px; color:#334155; font-weight:600;';
    leftBox.appendChild(lblChk); leftBox.appendChild(sumText);

    const rightBox = document.createElement('div'); rightBox.className = 'toolbar-group'; rightBox.style.gap = '8px';
    const clearBtn = document.createElement('button'); clearBtn.type = 'button'; clearBtn.className = 'btn btn-outline'; clearBtn.textContent = '🧹 清空';
    clearBtn.addEventListener('click', () => { this.purchaseDraft = []; this._renderPurchaseDraft(); });
    const submitBtn = document.createElement('button'); submitBtn.type = 'button'; submitBtn.id = 'btn-po-submit'; submitBtn.className = 'btn btn-success'; submitBtn.disabled = true; submitBtn.textContent = '✅ 確認進貨入庫';
    submitBtn.addEventListener('click', () => this.submitPurchaseInbound());
    rightBox.appendChild(clearBtn); rightBox.appendChild(submitBtn);
    sumBar.appendChild(leftBox); sumBar.appendChild(rightBox);
    panel.appendChild(sumBar);

    const histBlock = document.createElement('div'); histBlock.className = 'inv-history-block';
    const histHeadRow = document.createElement('div');
    histHeadRow.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;';
    const histTitle = document.createElement('strong'); histTitle.className = 'sub-title'; histTitle.style.margin = '0'; histTitle.textContent = '📦 近期進貨入庫紀錄（最新 50 筆）';
    const jumpAuditBtn = document.createElement('button'); jumpAuditBtn.type = 'button'; jumpAuditBtn.className = 'btn btn-outline btn-xs';
    jumpAuditBtn.textContent = '🧾 前往進貨明細修改／作廢刪除 →';
    jumpAuditBtn.addEventListener('click', () => this.switchOpsSubTab('audit'));
    histHeadRow.appendChild(histTitle); histHeadRow.appendChild(jumpAuditBtn);

    const histWrap = document.createElement('div'); histWrap.className = 'table-wrap scroll-box-md';
    const histTbl = document.createElement('table');
    const histHead = document.createElement('thead');
    const hhTr = document.createElement('tr');
    ['入庫時間 / 單號', '據點 / 廠商', '商品編號 / 品名', '入庫數', '台幣進價 / 小計', '待印QR / 操作人'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; hhTr.appendChild(th);
    });
    histHead.appendChild(hhTr); histTbl.appendChild(histHead);
    const histBody = document.createElement('tbody'); histBody.id = 'po-history-tbody'; histTbl.appendChild(histBody);
    histWrap.appendChild(histTbl); histBlock.appendChild(histHeadRow); histBlock.appendChild(histWrap);
    panel.appendChild(histBlock);
    return panel;
  },

  // ================= 1.5 結構化進貨明細管理（修改／作廢刪除）與操作稽核日誌面板 =================

  _buildAuditAndDetailsPanel: function() {
    const panel = document.createElement('div');
    panel.id = 'ops-panel-audit';
    panel.style.display = 'none';

    // 區塊 A：進貨明細資料庫查詢、修改與作廢／刪除
    const secA = document.createElement('div');
    secA.style.marginBottom = '18px';

    const barA = document.createElement('div');
    barA.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:10px;';
    const titleA = document.createElement('strong');
    titleA.className = 'sub-title';
    titleA.style.margin = '0';
    titleA.textContent = '🧾 進貨明細資料庫（支援修改數量／進價／據點與作廢刪除・自動調整庫存與寫入稽核）';

    const filtersA = document.createElement('div');
    filtersA.style.cssText = 'display:flex; gap:6px; flex-wrap:wrap; align-items:center;';

    const kwInp = document.createElement('input');
    kwInp.type = 'text'; kwInp.id = 'inv-detail-filter-kw'; kwInp.className = 'input-ctrl';
    kwInp.style.width = '180px'; kwInp.placeholder = '搜尋單號／商品／廠商...';

    const stSel = document.createElement('select');
    stSel.id = 'inv-detail-filter-status'; stSel.className = 'input-ctrl';
    ['', '有效', '已作廢', '已刪除'].forEach(v => {
      const o = document.createElement('option'); o.value = v; o.textContent = v ? ('狀態：' + v) : '全部狀態'; stSel.appendChild(o);
    });

    const locSel = document.createElement('select');
    locSel.id = 'inv-detail-filter-loc'; locSel.className = 'input-ctrl';
    ['', '倉庫', '門市'].forEach(v => {
      const o = document.createElement('option'); o.value = v; o.textContent = v ? ('據點：' + v) : '全部據點'; locSel.appendChild(o);
    });

    const btnSearch = document.createElement('button');
    btnSearch.type = 'button'; btnSearch.className = 'btn btn-primary btn-xs'; btnSearch.textContent = '🔍 查詢明細';
    btnSearch.addEventListener('click', () => {
      if (typeof this.loadInboundDetailsAndAudit === 'function') this.loadInboundDetailsAndAudit();
    });

    filtersA.appendChild(kwInp); filtersA.appendChild(stSel); filtersA.appendChild(locSel); filtersA.appendChild(btnSearch);
    barA.appendChild(titleA); barA.appendChild(filtersA);
    secA.appendChild(barA);

    const wrapA = document.createElement('div'); wrapA.className = 'table-wrap scroll-box-md';
    const tblA = document.createElement('table');
    const thA = document.createElement('thead');
    const trA = document.createElement('tr');
    ['明細ID / 單號 / 日期', '據點 / 廠商', '商品編號 / 品名', '數量', '幣別與台幣成本', '狀態 / 異動備註', '操作'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; trA.appendChild(th);
    });
    thA.appendChild(trA); tblA.appendChild(thA);
    const tbA = document.createElement('tbody'); tbA.id = 'inv-inbound-details-tbody'; tblA.appendChild(tbA);
    wrapA.appendChild(tblA);
    secA.appendChild(wrapA);
    panel.appendChild(secA);

    // 區塊 B：進銷存操作稽核日誌
    const secB = document.createElement('div');
    const barB = document.createElement('div');
    barB.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px;';
    const titleB = document.createElement('strong');
    titleB.className = 'sub-title';
    titleB.style.margin = '0';
    titleB.textContent = '🛡️ 進銷存操作稽核日誌（所有進貨、編刪、零庫存強制結帳與異常核對完整軌跡）';

    const modSel = document.createElement('select');
    modSel.id = 'inv-audit-filter-module'; modSel.className = 'input-ctrl';
    ['', '進貨入庫', '零庫存防呆', '盤點異常核對', '歷史銷售匯入'].forEach(v => {
      const o = document.createElement('option'); o.value = v; o.textContent = v ? ('模組：' + v) : '全部稽核模組'; modSel.appendChild(o);
    });
    modSel.addEventListener('change', () => {
      if (typeof this.loadInboundDetailsAndAudit === 'function') this.loadInboundDetailsAndAudit();
    });

    barB.appendChild(titleB); barB.appendChild(modSel);
    secB.appendChild(barB);

    const wrapB = document.createElement('div'); wrapB.className = 'table-wrap scroll-box-md';
    const tblB = document.createElement('table');
    const thB = document.createElement('thead');
    const trB = document.createElement('tr');
    ['異動時間', '操作人員', '模組 / 動作', '單據 / 商品', '異動前 → 異動後', '操作原因'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; trB.appendChild(th);
    });
    thB.appendChild(trB); tblB.appendChild(thB);
    const tbB = document.createElement('tbody'); tbB.id = 'inv-audit-logs-tbody'; tblB.appendChild(tbB);
    wrapB.appendChild(tblB);
    secB.appendChild(wrapB);
    panel.appendChild(secB);

    return panel;
  },

  addItemToPurchaseDraft: function(item, addQty) {
    const qty = Math.max(1, parseInt(addQty, 10) || 1);
    const existing = this.purchaseDraft.find(d => d.normId === item.normId);
    if (existing) {
      existing.qty += qty;
    } else {
      const defaultOrig = (this.purchaseCurrency === 'TWD' && item.lastCost !== '' && Number.isFinite(Number(item.lastCost)))
        ? Number(item.lastCost)
        : 0;
      this.purchaseDraft.unshift({
        id: item.id, normId: item.normId, name: item.name || '', qty: qty,
        unitCost: defaultOrig,
        pendingParts: { aisle: '', rack: '', level: '', bin: '' }
      });
    }
    this._renderPurchaseDraft();
  },

  sortPurchaseDraftByRoute: function() {
    if (this.purchaseDraft.length <= 1) return;
    const loc = this.purchaseLocation;
    const keyOf = d => {
      const live = AdminInventory.findItemByQuery(d.id);
      const existingLoc = this._getItemLocStr(live, loc);
      const pendingRes = (!existingLoc && this._hasAnyPart(d.pendingParts)) ? this._formatPartsSafe(d.pendingParts) : null;
      const targetLoc = existingLoc || (pendingRes && pendingRes.ok ? pendingRes.value : '');
      return AdminInventory._buildLocSortKey(targetLoc);
    };
    this.purchaseDraft.sort((a, b) => keyOf(a).localeCompare(keyOf(b)) || String(a.id).localeCompare(String(b.id)));
    this._renderPurchaseDraft();
  },

  _buildInlineNewLocationCell: function(draftItem, liveItem) {
    const wrap = document.createElement('div');
    if (!draftItem.pendingParts) draftItem.pendingParts = { aisle: '', rack: '', level: '', bin: '' };

    const grid = document.createElement('div');
    grid.className = 'ops-loc-inline-grid';

    const statusLine = document.createElement('div');
    statusLine.className = 'ops-loc-inline-status muted';

    const defs = [
      { key: 'aisle', unit: '道', ph: '01' },
      { key: 'rack', unit: '架', ph: '02' },
      { key: 'level', unit: '層', ph: '01' },
      { key: 'bin', unit: '格', ph: '05' }
    ];
    const inpRefs = {};

    const refreshStatus = () => {
      if (!this._hasAnyPart(draftItem.pendingParts)) {
        statusLine.className = 'ops-loc-inline-status muted';
        statusLine.textContent = '⚠️ 未設儲位：可直接填 4 格，入庫時一併寫入';
        return;
      }
      const res = this._formatPartsSafe(draftItem.pendingParts);
      if (res.ok && res.value) {
        statusLine.className = 'ops-loc-inline-status ok';
        statusLine.textContent = `🆕 入庫同步寫入：${res.value}`;
      } else {
        statusLine.className = 'ops-loc-inline-status err';
        statusLine.textContent = '⚠️ ' + (res.error || '格式未完成');
      }
    };

    defs.forEach((def, idx) => {
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'ops-loc-mini-inp';
      inp.maxLength = 12;
      inp.placeholder = def.ph;
      inp.value = draftItem.pendingParts[def.key] || '';
      inp.setAttribute('aria-label', `${draftItem.id} ${def.unit}`);
      inpRefs[def.key] = inp;

      inp.addEventListener('paste', e => {
        const text = (e.clipboardData || window.clipboardData)?.getData('text') || '';
        if (/[-/_\s道架層格]/.test(text) && window.MeyaLocationWidget) {
          e.preventDefault();
          const parsed = MeyaLocationWidget.parse(text);
          draftItem.pendingParts = parsed;
          defs.forEach(d => { inpRefs[d.key].value = parsed[d.key] || ''; });
          refreshStatus();
        }
      });

      inp.addEventListener('keydown', e => {
        if ((e.key === '-' || e.key === '/' || e.key === ' ') && idx < defs.length - 1) {
          e.preventDefault();
          inpRefs[defs[idx + 1].key].focus();
          inpRefs[defs[idx + 1].key].select();
        }
      });

      inp.addEventListener('input', () => {
        const clean = inp.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4);
        if (inp.value !== clean) inp.value = clean;
        draftItem.pendingParts[def.key] = clean;
        refreshStatus();
      });

      inp.addEventListener('blur', () => {
        if (window.MeyaLocationWidget && inp.value) {
          const norm = MeyaLocationWidget.normalizeSegment(inp.value);
          inp.value = norm;
          draftItem.pendingParts[def.key] = norm;
          refreshStatus();
        }
      });

      const unit = document.createElement('span');
      unit.className = 'ops-loc-mini-unit';
      unit.textContent = def.unit;
      grid.appendChild(inp);
      grid.appendChild(unit);
    });

    if (liveItem) {
      const btnFull = document.createElement('button');
      btnFull.type = 'button';
      btnFull.className = 'btn btn-outline btn-xs';
      btnFull.style.marginLeft = '4px';
      btnFull.textContent = '📍';
      btnFull.title = '開啟雙據點儲位設定視窗';
      btnFull.addEventListener('click', () => AdminInventory.openLocationEditor(liveItem));
      grid.appendChild(btnFull);
    }

    refreshStatus();
    wrap.appendChild(grid);
    wrap.appendChild(statusLine);
    return wrap;
  }
});
