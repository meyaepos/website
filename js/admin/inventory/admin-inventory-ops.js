/**
 * 檔案路徑：/js/admin/inventory/admin-inventory-ops.js
 * 模組：分據點進貨入庫單（原儲位歸放提示 ＋ 新品當場補設四層儲位 ＋ QR 待印連動）與分據點實地盤點（支援整道載入與動線排序）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 所有入庫、批量寫入儲位與盤點送出皆走 AdminCore.apiPost（POST JSON Body 驗證 inventory Session），並鎖定對應據點防混帳
 * 3. 行內四格儲位即時過濾危險字首（= + - @）並經 MeyaLocationWidget.tryFormat 預檢，送出後由後端 LocationEngine 二次消毒與原子鎖定寫入
 */
window.AdminInventoryOps = Object.assign(window.AdminInventoryOps || {}, {
  opsSubTab: 'purchase',
  purchaseLocation: '倉庫',
  purchaseDraft: [],

  stocktakeLocation: '倉庫',
  stocktakeMode: 'scan_add',
  stocktakeDraft: [],

  isSubmittingPurchase: false,
  isSubmittingStocktake: false,

  init: function() {
    this._ensureOpsStyles();
    this._renderOpsRootScaffold();
    this.renderAll();
  },

  resetDrafts: function() {
    this.purchaseDraft = [];
    this.stocktakeDraft = [];
    this.renderAll();
  },

  renderAll: function() {
    this._syncStocktakeAisleOptions();
    this._renderPurchaseDraft();
    this._renderPurchaseHistory();
    this._renderStocktakeDraft();
    this._renderStocktakeHistory();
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
    `;
    document.head.appendChild(style);
  },

  switchOpsSubTab: function(tab) {
    this.opsSubTab = tab;
    const isPur = tab === 'purchase';
    const pPur = document.getElementById('ops-panel-purchase');
    const pSt = document.getElementById('ops-panel-stocktake');
    const bPur = document.getElementById('btn-ops-sub-purchase');
    const bSt = document.getElementById('btn-ops-sub-stocktake');
    if (pPur) pPur.style.display = isPur ? 'block' : 'none';
    if (pSt) pSt.style.display = isPur ? 'none' : 'block';
    if (bPur) bPur.classList.toggle('active', isPur);
    if (bSt) bSt.classList.toggle('active', !isPur);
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
    h3.textContent = '分據點進貨入庫單（原位歸放 ＋ 補設儲位）與 QR 實地盤點';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '入庫掃碼即時提示既有品項之「道－架－層－格」方便放回同位；尚未設儲位的新品可於入庫當場填寫，盤點支援依走道整批載入。';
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
    btnPur.textContent = '📥 供應商進貨入庫單';
    btnPur.addEventListener('click', () => this.switchOpsSubTab('purchase'));

    const btnSt = document.createElement('button');
    btnSt.type = 'button'; btnSt.id = 'btn-ops-sub-stocktake'; btnSt.className = 'inv-subtab-btn';
    btnSt.textContent = '📋 QR 掃碼實地盤點校準';
    btnSt.addEventListener('click', () => this.switchOpsSubTab('stocktake'));

    subTabs.appendChild(btnPur);
    subTabs.appendChild(btnSt);
    root.appendChild(subTabs);

    root.appendChild(this._buildPurchasePanel());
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

  // ================= 1. 分據點進貨入庫面板（含原儲位提示與行內四格補設） =================

  _buildPurchasePanel: function() {
    const panel = document.createElement('div');
    panel.id = 'ops-panel-purchase';

    const metaGrid = document.createElement('div');
    metaGrid.style.cssText = 'display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:10px; margin-bottom:12px;';

    const locWrap = document.createElement('div');
    const locLbl = document.createElement('label'); locLbl.className = 'field-label'; locLbl.textContent = '入庫據點 *';
    const locSel = document.createElement('select'); locSel.id = 'po-location-select'; locSel.className = 'input-ctrl full-width';
    [{ v: '倉庫', l: '🟦 倉庫（預設主倉入庫）' }, { v: '門市', l: '🟩 門市（門市直接入庫）' }].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l; locSel.appendChild(opt);
    });
    locSel.addEventListener('change', () => { this.purchaseLocation = locSel.value; this._renderPurchaseDraft(); });
    locWrap.appendChild(locLbl); locWrap.appendChild(locSel);

    const supWrap = document.createElement('div');
    const supLbl = document.createElement('label'); supLbl.className = 'field-label'; supLbl.textContent = '供應商名稱（選填）';
    const supInp = document.createElement('input'); supInp.type = 'text'; supInp.id = 'po-supplier-input'; supInp.className = 'input-ctrl full-width'; supInp.placeholder = '例：東大門 12 月新貨批次';
    supWrap.appendChild(supLbl); supWrap.appendChild(supInp);

    const noteWrap = document.createElement('div');
    const noteLbl = document.createElement('label'); noteLbl.className = 'field-label'; noteLbl.textContent = '進貨單備註 / 批號';
    const noteInp = document.createElement('input'); noteInp.type = 'text'; noteInp.id = 'po-note-input'; noteInp.className = 'input-ctrl full-width'; noteInp.placeholder = '例：箱號 #A03';
    noteWrap.appendChild(noteLbl); noteWrap.appendChild(noteInp);

    metaGrid.appendChild(locWrap); metaGrid.appendChild(supWrap); metaGrid.appendChild(noteWrap);
    panel.appendChild(metaGrid);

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

    addBar.appendChild(acWrap); addBar.appendChild(qtyInp); addBar.appendChild(addBtn); addBar.appendChild(sortBtn);
    panel.appendChild(addBar);

    const tblWrap = document.createElement('div'); tblWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號 / 品名', '上架儲位（道－架－層－格）', '該據點目前庫存', '本次入庫數', '單位進價', '小計', '刪'].forEach(t => {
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
    const histTitle = document.createElement('strong'); histTitle.className = 'sub-title'; histTitle.textContent = '📦 近期進貨入庫紀錄（最新 50 筆）';
    const histWrap = document.createElement('div'); histWrap.className = 'table-wrap scroll-box-md';
    const histTbl = document.createElement('table');
    const histHead = document.createElement('thead');
    const hhTr = document.createElement('tr');
    ['入庫時間 / 單號', '據點 / 供應商', '商品編號 / 品名', '入庫數', '進價 / 小計', '待印QR / 操作人'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; hhTr.appendChild(th);
    });
    histHead.appendChild(hhTr); histTbl.appendChild(histHead);
    const histBody = document.createElement('tbody'); histBody.id = 'po-history-tbody'; histTbl.appendChild(histBody);
    histWrap.appendChild(histTbl); histBlock.appendChild(histTitle); histBlock.appendChild(histWrap);
    panel.appendChild(histBlock);
    return panel;
  },

  addItemToPurchaseDraft: function(item, addQty) {
    const qty = Math.max(1, parseInt(addQty, 10) || 1);
    const existing = this.purchaseDraft.find(d => d.normId === item.normId);
    if (existing) {
      existing.qty += qty;
    } else {
      this.purchaseDraft.unshift({
        id: item.id, normId: item.normId, name: item.name || '', qty: qty,
        unitCost: item.lastCost !== '' && Number.isFinite(Number(item.lastCost)) ? Number(item.lastCost) : 0,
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
  },

});
