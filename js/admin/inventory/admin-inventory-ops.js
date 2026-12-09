/**
 * 檔案路徑：/js/admin/inventory/admin-inventory-ops.js
 * 模組：分據點進貨入庫單（原儲位歸放提示 ＋ 新品當場補設四層儲位 ＋ QR 待印連動）與分據點實地盤點（支援整道載入與動線排序）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 所有入庫、批量寫入儲位與盤點送出皆走 AdminCore.apiPost（POST JSON Body 驗證 inventory Session），並鎖定對應據點防混帳
 * 3. 行內四格儲位即時過濾危險字首（= + - @）並經 MeyaLocationWidget.tryFormat 預檢，送出後由後端 LocationEngine 二次消毒與原子鎖定寫入
 */
window.AdminInventoryOps = {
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

  _renderPurchaseDraft: function() {
    const tbody = document.getElementById('po-draft-tbody');
    const sumEl = document.getElementById('po-summary-text');
    const submitBtn = document.getElementById('btn-po-submit');
    if (!tbody) return;
    tbody.textContent = '';

    const locTag = this.purchaseLocation === '門市' ? '🟩 門市' : '🟦 倉庫';
    if (this.purchaseDraft.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td'); td.colSpan = 7; td.className = 'empty-cell';
      td.textContent = `尚無進貨明細（本次將入庫至 ${locTag}）`;
      tr.appendChild(td); tbody.appendChild(tr);
      if (sumEl) sumEl.textContent = `入庫據點：${locTag} ｜ 0 項，共 0 件，預估成本 NT$ 0`;
      if (submitBtn) submitBtn.disabled = true;
      return;
    }

    let totalQty = 0, totalCost = 0, existingLocCnt = 0, pendingLocCnt = 0;
    this.purchaseDraft.forEach((d, idx) => {
      const live = AdminInventory.findItemByQuery(d.id);
      const st = this._getItemLocStock(live, this.purchaseLocation);
      const curLoc = this._getItemLocStr(live, this.purchaseLocation);
      const sub = Math.round(d.qty * (Number(d.unitCost) || 0) * 100) / 100;
      totalQty += d.qty; totalCost += sub;

      const tr = document.createElement('tr');
      const tdProd = document.createElement('td');
      const idEl = document.createElement('strong'); idEl.textContent = d.id;
      const nEl = document.createElement('div'); nEl.style.cssText = 'font-size:12px; color:#475569;'; nEl.textContent = d.name;
      tdProd.appendChild(idEl); tdProd.appendChild(nEl);

      // 上架儲位欄：已有原儲位顯示大徽章與「請放回同位置」提示；未設則直接提供 4 格精簡輸入框
      const tdLoc = document.createElement('td');
      if (curLoc) {
        existingLocCnt++;
        const box = document.createElement('div');
        box.className = 'ops-loc-existing';
        const topLine = document.createElement('div');
        topLine.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;';
        topLine.appendChild(AdminInventory.createLocBadge(curLoc, this.purchaseLocation, { noPrefix: true }));
        const btnEdit = document.createElement('button');
        btnEdit.type = 'button'; btnEdit.className = 'btn btn-outline btn-xs'; btnEdit.textContent = '✏️ 改位';
        btnEdit.addEventListener('click', () => AdminInventory.openLocationEditor(live));
        topLine.appendChild(btnEdit);

        const hint = document.createElement('div');
        hint.className = 'ops-loc-putback-hint';
        hint.textContent = '✅ 既有品項：入庫請放回原儲位';
        box.appendChild(topLine); box.appendChild(hint);
        tdLoc.appendChild(box);
      } else {
        if (this._hasAnyPart(d.pendingParts)) {
          const chk = this._formatPartsSafe(d.pendingParts);
          if (chk.ok && chk.value) pendingLocCnt++;
        }
        tdLoc.appendChild(this._buildInlineNewLocationCell(d, live));
      }

      const tdNow = document.createElement('td');
      tdNow.style.whiteSpace = 'nowrap';
      tdNow.textContent = `${locTag} 實 ${st.phys} / 可用 ${st.avail}`;

      const tdQty = document.createElement('td');
      const qInp = document.createElement('input'); qInp.type = 'number'; qInp.min = '1'; qInp.className = 'input-ctrl'; qInp.style.width = '76px'; qInp.value = String(d.qty);
      qInp.addEventListener('change', () => { d.qty = Math.max(1, parseInt(qInp.value, 10) || 1); this._renderPurchaseDraft(); });
      tdQty.appendChild(qInp);

      const tdCost = document.createElement('td');
      const cInp = document.createElement('input'); cInp.type = 'number'; cInp.min = '0'; cInp.step = 'any'; cInp.className = 'input-ctrl'; cInp.style.width = '88px'; cInp.value = String(d.unitCost);
      cInp.addEventListener('change', () => { const n = Number(cInp.value); d.unitCost = (Number.isFinite(n) && n >= 0) ? Math.round(n * 100) / 100 : 0; this._renderPurchaseDraft(); });
      tdCost.appendChild(cInp);

      const tdSub = document.createElement('td'); tdSub.style.whiteSpace = 'nowrap'; tdSub.textContent = 'NT$ ' + sub.toLocaleString();
      const tdRm = document.createElement('td');
      const rmBtn = document.createElement('button'); rmBtn.type = 'button'; rmBtn.className = 'btn btn-danger btn-xs'; rmBtn.textContent = '✕';
      rmBtn.addEventListener('click', () => { this.purchaseDraft.splice(idx, 1); this._renderPurchaseDraft(); });
      tdRm.appendChild(rmBtn);

      tr.appendChild(tdProd); tr.appendChild(tdLoc); tr.appendChild(tdNow);
      tr.appendChild(tdQty); tr.appendChild(tdCost); tr.appendChild(tdSub); tr.appendChild(tdRm);
      tbody.appendChild(tr);
    });

    const locSummary = `原位歸放 ${existingLocCnt} 款` + (pendingLocCnt > 0 ? `・新設儲位 ${pendingLocCnt} 款` : '');
    if (sumEl) sumEl.textContent = `入庫據點：${locTag} ｜ ${this.purchaseDraft.length} 項（+${totalQty} 件，${locSummary}）｜ 總成本 NT$ ${Math.round(totalCost).toLocaleString()}`;
    if (submitBtn) submitBtn.disabled = false;
  },

  submitPurchaseInbound: async function() {
    if (this.isSubmittingPurchase || this.purchaseDraft.length === 0) return;

    // 預檢行內新設儲位格式，避免寫入半套資料
    const pendingLocUpdates = [];
    for (let i = 0; i < this.purchaseDraft.length; i++) {
      const d = this.purchaseDraft[i];
      const live = AdminInventory.findItemByQuery(d.id);
      const existingLoc = this._getItemLocStr(live, this.purchaseLocation);
      if (!existingLoc && this._hasAnyPart(d.pendingParts)) {
        const chk = this._formatPartsSafe(d.pendingParts);
        if (!chk.ok) {
          alert(`商品 [${d.id}] 的新設儲位格式有誤：${chk.error}\n請補齊後再提交進貨入庫（或清空該列儲位欄）。`);
          return;
        }
        if (chk.value) {
          const itemPayload = { productId: d.id };
          if (this.purchaseLocation === '門市') itemPayload.stLocation = chk.value;
          else itemPayload.whLocation = chk.value;
          pendingLocUpdates.push(itemPayload);
        }
      }
    }

    const supplier = (document.getElementById('po-supplier-input')?.value || '').trim();
    const note = (document.getElementById('po-note-input')?.value || '').trim();
    const sendToLabelQueue = Boolean(document.getElementById('po-send-qr-chk')?.checked);
    const totalQty = this.purchaseDraft.reduce((s, d) => s + d.qty, 0);

    const locPrompt = pendingLocUpdates.length > 0 ? `\n• 同步寫入【${this.purchaseLocation}】新設儲位：${pendingLocUpdates.length} 款` : '';
    if (!confirm(`確定進貨入庫至【${this.purchaseLocation}】嗎？\n• 共 ${this.purchaseDraft.length} 項（+${totalQty} 件）\n• 同步待印 QR：${sendToLabelQueue ? '是' : '否'}${locPrompt}`)) return;

    this.isSubmittingPurchase = true;
    const btn = document.getElementById('btn-po-submit');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 鎖定入庫中...'; }

    try {
      const json = await AdminCore.apiPost('recordPurchaseInbound', {
        location: this.purchaseLocation,
        supplier: supplier, note: note, sendToLabelQueue: sendToLabelQueue,
        items: this.purchaseDraft.map(d => ({ productId: d.id, qty: d.qty, unitCost: d.unitCost }))
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      const d = json.data || {};

      let locMsg = '';
      if (pendingLocUpdates.length > 0) {
        try {
          const locJson = await AdminCore.apiPost('batchUpdateLocations', {
            items: pendingLocUpdates,
            note: `進貨單 ${d.purchaseId || ''} 入庫指定儲位`
          });
          if (locJson.status === 'success') {
            locMsg = `\n• 📍 已同步寫入 ${locJson.data?.updatedCount || pendingLocUpdates.length} 款新儲位並留存異動紀錄`;
          } else {
            locMsg = `\n• ⚠️ 入庫成功，但儲位寫入異常：${locJson.message || '請至總覽補設'}`;
          }
        } catch (locErr) {
          locMsg = `\n• ⚠️ 入庫成功，但儲位寫入失敗：${locErr.message}`;
        }
      }

      alert(`✅ 進貨入庫完成（據點：${d.location || this.purchaseLocation}）！單號：${d.purchaseId || ''}${d.labelQueueMessage ? '\n• ' + d.labelQueueMessage : ''}${locMsg}`);
      this.purchaseDraft = [];
      const noteEl = document.getElementById('po-note-input'); if (noteEl) noteEl.value = '';
      await AdminInventory.loadOverview();
      if (d.labelQueuePushed && window.AdminLabels && typeof AdminLabels.refreshQueueFromServer === 'function') {
        AdminLabels.refreshQueueFromServer();
      }
    } catch (err) {
      alert('❌ 進貨入庫失敗：' + err.message);
    } finally {
      this.isSubmittingPurchase = false;
      if (btn) { btn.disabled = this.purchaseDraft.length === 0; btn.textContent = '✅ 確認進貨入庫'; }
    }
  },

  _renderPurchaseHistory: function() {
    const tbody = document.getElementById('po-history-tbody');
    if (!tbody) return;
    tbody.textContent = '';
    const list = AdminInventory.recentPurchases || [];
    if (list.length === 0) {
      const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 6; td.className = 'empty-cell'; td.textContent = '尚無進貨入庫紀錄';
      tr.appendChild(td); tbody.appendChild(tr); return;
    }
    list.forEach(r => {
      const loc = String(r['入庫據點'] || '倉庫').trim();
      const tr = document.createElement('tr');
      const vals = [
        `${r['入庫時間'] || ''} (${r['入庫單號'] || ''})`,
        `${loc === '門市' ? '🟩 門市' : '🟦 倉庫'} ｜ ${r['供應商'] || ''}`,
        `[${r['商品編號'] || ''}] ${r['商品名稱'] || ''}`,
        '+' + (r['入庫數量'] || 0),
        `${AdminInventory._fmtMoney(r['單位進價'])} ／ ${AdminInventory._fmtMoney(r['小計金額'])}`,
        `QR:${r['同步待印QR'] || '否'} ｜ ${r['操作人員'] || ''}`
      ];
      vals.forEach((v, i) => { const td = document.createElement('td'); if (i === 3) td.className = 'inv-num-pos'; td.textContent = v; tr.appendChild(td); });
      tbody.appendChild(tr);
    });
  },

  // ================= 2. 分據點 QR 實地盤點面板（支援整道載入與動線排序） =================

  _buildStocktakePanel: function() {
    const panel = document.createElement('div');
    panel.id = 'ops-panel-stocktake';
    panel.style.display = 'none';

    const topRow = document.createElement('div');
    topRow.className = 'toolbar-group';
    topRow.style.cssText = 'justify-content:space-between; margin-bottom:12px; gap:10px; flex-wrap:wrap;';

    const leftGrp = document.createElement('div');
    leftGrp.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';

    const locSel = document.createElement('select');
    locSel.id = 'st-location-select';
    locSel.className = 'input-ctrl';
    [{ v: '倉庫', l: '🟦 盤點據點：倉庫' }, { v: '門市', l: '🟩 盤點據點：門市' }].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l; locSel.appendChild(opt);
    });
    locSel.addEventListener('change', () => {
      this.stocktakeLocation = locSel.value;
      this._syncStocktakeAisleOptions();
      this._renderStocktakeDraft();
    });

    const modeGroup = document.createElement('div'); modeGroup.className = 'inv-mode-toggle';
    const bAdd = document.createElement('button'); bAdd.type = 'button'; bAdd.id = 'btn-st-mode-add'; bAdd.className = 'active'; bAdd.textContent = '📷 連刷累加 (+1)';
    bAdd.addEventListener('click', () => this._setStocktakeMode('scan_add'));
    const bSet = document.createElement('button'); bSet.type = 'button'; bSet.id = 'btn-st-mode-set'; bSet.textContent = '✏️ 查碼手填';
    bSet.addEventListener('click', () => this._setStocktakeMode('manual_set'));
    modeGroup.appendChild(bAdd); modeGroup.appendChild(bSet);

    // 依走道整批載入循環盤點工具
    const aisleSel = document.createElement('select');
    aisleSel.id = 'st-aisle-load-select';
    aisleSel.className = 'input-ctrl';
    const btnLoadAisle = document.createElement('button');
    btnLoadAisle.type = 'button'; btnLoadAisle.className = 'btn btn-info btn-xs';
    btnLoadAisle.textContent = '📥 載入整道盤點';
    btnLoadAisle.addEventListener('click', () => this.loadAisleIntoStocktake());

    leftGrp.appendChild(locSel); leftGrp.appendChild(modeGroup);
    leftGrp.appendChild(aisleSel); leftGrp.appendChild(btnLoadAisle);

    const noteInp = document.createElement('input'); noteInp.type = 'text'; noteInp.id = 'st-batch-note'; noteInp.className = 'input-ctrl'; noteInp.style.minWidth = '200px';
    noteInp.placeholder = '盤點批次備註（例：01道循環盤點）';
    topRow.appendChild(leftGrp); topRow.appendChild(noteInp);
    panel.appendChild(topRow);

    const scanBar = document.createElement('div'); scanBar.className = 'toolbar-group'; scanBar.style.cssText = 'margin-bottom:12px; gap:8px; align-items:flex-start; flex-wrap:wrap;';
    const acWrap = document.createElement('div'); acWrap.className = 'inv-autocomplete-wrap';
    const scanInp = document.createElement('input'); scanInp.type = 'text'; scanInp.id = 'st-scan-input'; scanInp.className = 'input-ctrl full-width';
    scanInp.placeholder = '📷 刷入架上商品 QR Code 進行實盤點數...';
    const acList = document.createElement('div'); acList.className = 'inv-autocomplete-list';
    acWrap.appendChild(scanInp); acWrap.appendChild(acList);
    const addBtn = document.createElement('button'); addBtn.type = 'button'; addBtn.className = 'btn btn-primary'; addBtn.textContent = '＋ 加入盤點';
    const sortStBtn = document.createElement('button'); sortStBtn.type = 'button'; sortStBtn.className = 'btn btn-outline'; sortStBtn.textContent = '🧭 依儲位動線排序';
    sortStBtn.addEventListener('click', () => this.sortStocktakeDraftByRoute());

    const handleStEnter = rawVal => {
      const exact = AdminInventory.findItemByQuery(rawVal);
      if (exact) { this._addItemToStocktakeDraft(exact); scanInp.value = ''; acList.classList.remove('open'); if (window.ScannerEngine) ScannerEngine.feedback('ok'); return; }
      const list = AdminInventory.searchMatchingItems(rawVal, 10);
      if (list.length === 1) { this._addItemToStocktakeDraft(list[0]); scanInp.value = ''; acList.classList.remove('open'); }
      else if (list.length === 0) { if (window.ScannerEngine) ScannerEngine.feedback('error'); alert(`查無商品「${rawVal}」`); }
    };

    AdminInventory.bindHybridScanInput(scanInp, handleStEnter, val => {
      this._renderAutocomplete(acList, val, this.stocktakeLocation, item => {
        this._addItemToStocktakeDraft(item); scanInp.value = ''; acList.classList.remove('open'); scanInp.focus();
      });
    });
    addBtn.addEventListener('click', () => { if (scanInp.value.trim()) handleStEnter(scanInp.value.trim()); });
    scanBar.appendChild(acWrap); scanBar.appendChild(addBtn); scanBar.appendChild(sortStBtn);
    panel.appendChild(scanBar);

    const tblWrap = document.createElement('div'); tblWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號 / 品名', '該據點儲位（道－架－層－格）', '系統實體 / 預扣', '實盤數量', '盈虧差異 / 風險', '單項備註', '刪'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; hTr.appendChild(th);
    });
    thead.appendChild(hTr); tbl.appendChild(thead);
    const tbody = document.createElement('tbody'); tbody.id = 'st-draft-tbody'; tbl.appendChild(tbody);
    tblWrap.appendChild(tbl); panel.appendChild(tblWrap);

    const sumBar = document.createElement('div'); sumBar.className = 'inv-summary-bar';
    const sumText = document.createElement('div'); sumText.id = 'st-summary-text'; sumText.style.cssText = 'font-size:13px; color:#334155; font-weight:600;';
    const rightBox = document.createElement('div'); rightBox.className = 'toolbar-group'; rightBox.style.gap = '8px';
    const clearBtn = document.createElement('button'); clearBtn.type = 'button'; clearBtn.className = 'btn btn-outline'; clearBtn.textContent = '🧹 清空';
    clearBtn.addEventListener('click', () => { this.stocktakeDraft = []; this._renderStocktakeDraft(); });
    const submitBtn = document.createElement('button'); submitBtn.type = 'button'; submitBtn.id = 'btn-st-submit'; submitBtn.className = 'btn btn-success'; submitBtn.disabled = true; submitBtn.textContent = '✅ 確認提交盤點並校準';
    submitBtn.addEventListener('click', () => this.submitStocktakeBatch());
    rightBox.appendChild(clearBtn); rightBox.appendChild(submitBtn);
    sumBar.appendChild(sumText); sumBar.appendChild(rightBox);
    panel.appendChild(sumBar);

    const histBlock = document.createElement('div'); histBlock.className = 'inv-history-block';
    const histTitle = document.createElement('strong'); histTitle.className = 'sub-title'; histTitle.textContent = '📋 近期盤點盈虧紀錄（最新 50 筆）';
    const histWrap = document.createElement('div'); histWrap.className = 'table-wrap scroll-box-md';
    const histTbl = document.createElement('table');
    const histHead = document.createElement('thead');
    const hhTr = document.createElement('tr');
    ['盤點時間 / 單號', '據點 / 商品', '盤前系統', '實盤數量', '盈虧差異', '盤點人 / 備註'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; hhTr.appendChild(th);
    });
    histHead.appendChild(hhTr); histTbl.appendChild(histHead);
    const histBody = document.createElement('tbody'); histBody.id = 'st-history-tbody'; histTbl.appendChild(histBody);
    histWrap.appendChild(histTbl); histBlock.appendChild(histTitle); histBlock.appendChild(histWrap);
    panel.appendChild(histBlock);
    return panel;
  },

  _syncStocktakeAisleOptions: function() {
    const sel = document.getElementById('st-aisle-load-select');
    if (!sel) return;
    sel.textContent = '';
    const isStore = this.stocktakeLocation === '門市';
    const aisles = (AdminInventory.locationAisles && (isStore ? AdminInventory.locationAisles.st : AdminInventory.locationAisles.wh)) || [];
    const ph = document.createElement('option');
    ph.value = '';
    ph.textContent = aisles.length > 0 ? `選擇${this.stocktakeLocation}走道整批盤點...` : `（${this.stocktakeLocation}尚無已設走道）`;
    sel.appendChild(ph);
    aisles.forEach(a => {
      const opt = document.createElement('option');
      opt.value = a;
      opt.textContent = `${isStore ? '🟩' : '🟦'} ${a}`;
      sel.appendChild(opt);
    });
  },

  loadAisleIntoStocktake: function() {
    const sel = document.getElementById('st-aisle-load-select');
    const aisle = sel ? sel.value : '';
    if (!aisle) { alert('請先從下拉選單選擇要循環盤點的走道（例如 01道）！'); return; }

    const loc = this.stocktakeLocation;
    const matched = (AdminInventory.items || [])
      .filter(it => AdminInventory._extractAisleLabel(this._getItemLocStr(it, loc)) === aisle)
      .sort((a, b) => {
        const ka = loc === '門市' ? (a.stSortKey || 'ZZZZ') : (a.whSortKey || 'ZZZZ');
        const kb = loc === '門市' ? (b.stSortKey || 'ZZZZ') : (b.whSortKey || 'ZZZZ');
        return String(ka).localeCompare(String(kb)) || String(a.id).localeCompare(String(b.id));
      });

    if (matched.length === 0) { alert(`【${loc}】${aisle} 目前沒有商品紀錄`); return; }
    const initDesc = this.stocktakeMode === 'scan_add'
      ? '實盤初值將設為 0（供逐件掃碼累加）'
      : '實盤初值將先帶入系統現有實體數（供手填微調）';
    if (!confirm(`確定載入【${loc}】${aisle} 共 ${matched.length} 款商品至盤點清單（已按 架➔層➔格 排序）？\n• ${initDesc}`)) return;

    const existingSet = {};
    this.stocktakeDraft.forEach(d => { existingSet[d.normId] = true; });
    matched.forEach(it => {
      if (existingSet[it.normId]) return;
      const st = this._getItemLocStock(it, loc);
      this.stocktakeDraft.push({
        id: it.id, normId: it.normId, name: it.name || '',
        countedQty: this.stocktakeMode === 'scan_add' ? 0 : st.phys, note: ''
      });
    });

    const noteInp = document.getElementById('st-batch-note');
    if (noteInp && !noteInp.value.trim()) noteInp.value = `${loc} ${aisle} 循環盤點`;
    this.sortStocktakeDraftByRoute();
  },

  sortStocktakeDraftByRoute: function() {
    const loc = this.stocktakeLocation;
    const keyOf = d => {
      const live = AdminInventory.findItemByQuery(d.id);
      return AdminInventory._buildLocSortKey(this._getItemLocStr(live, loc));
    };
    this.stocktakeDraft.sort((a, b) => keyOf(a).localeCompare(keyOf(b)) || String(a.id).localeCompare(String(b.id)));
    this._renderStocktakeDraft();
  },

  _setStocktakeMode: function(mode) {
    this.stocktakeMode = mode;
    document.getElementById('btn-st-mode-add')?.classList.toggle('active', mode === 'scan_add');
    document.getElementById('btn-st-mode-set')?.classList.toggle('active', mode === 'manual_set');
  },

  _addItemToStocktakeDraft: function(item) {
    const st = this._getItemLocStock(item, this.stocktakeLocation);
    const existing = this.stocktakeDraft.find(d => d.normId === item.normId);
    if (existing) {
      if (this.stocktakeMode === 'scan_add') existing.countedQty += 1;
      this.stocktakeDraft = [existing].concat(this.stocktakeDraft.filter(d => d !== existing));
    } else {
      this.stocktakeDraft.unshift({
        id: item.id, normId: item.normId, name: item.name || '',
        countedQty: this.stocktakeMode === 'scan_add' ? 1 : st.phys, note: ''
      });
    }
    this._renderStocktakeDraft();
  },

  _renderStocktakeDraft: function() {
    const tbody = document.getElementById('st-draft-tbody');
    const sumEl = document.getElementById('st-summary-text');
    const submitBtn = document.getElementById('btn-st-submit');
    if (!tbody) return;
    tbody.textContent = '';

    const locTag = this.stocktakeLocation === '門市' ? '🟩 門市' : '🟦 倉庫';
    if (this.stocktakeDraft.length === 0) {
      const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 7; td.className = 'empty-cell';
      td.textContent = `尚無待校準項目（盤點據點：${locTag}；可掃碼逐件盤點或上方選走道一次載入）`;
      tr.appendChild(td); tbody.appendChild(tr);
      if (sumEl) sumEl.textContent = `盤點據點：${locTag} ｜ 待校準 0 項`;
      if (submitBtn) submitBtn.disabled = true;
      return;
    }

    let gainCnt = 0, lossCnt = 0, exactCnt = 0, riskCnt = 0;
    this.stocktakeDraft.forEach((d, idx) => {
      const live = AdminInventory.findItemByQuery(d.id);
      const st = this._getItemLocStock(live, this.stocktakeLocation);
      const curLoc = this._getItemLocStr(live, this.stocktakeLocation);
      const diff = d.countedQty - st.phys;
      if (diff > 0) gainCnt++; else if (diff < 0) lossCnt++; else exactCnt++;
      const hasRisk = d.countedQty < st.resv;
      if (hasRisk) riskCnt++;

      const tr = document.createElement('tr');
      const tdProd = document.createElement('td');
      const idEl = document.createElement('strong'); idEl.textContent = d.id;
      const nEl = document.createElement('div'); nEl.style.cssText = 'font-size:12px; color:#475569;'; nEl.textContent = d.name;
      tdProd.appendChild(idEl); tdProd.appendChild(nEl);

      const tdLoc = document.createElement('td');
      const locWrap = document.createElement('div');
      locWrap.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;';
      locWrap.appendChild(AdminInventory.createLocBadge(curLoc, this.stocktakeLocation, { noPrefix: true }));
      if (live) {
        const bLoc = document.createElement('button');
        bLoc.type = 'button'; bLoc.className = 'btn btn-outline btn-xs';
        bLoc.textContent = curLoc ? '✏️' : '＋設位';
        bLoc.title = '設定或修改此商品四層儲位';
        bLoc.addEventListener('click', () => AdminInventory.openLocationEditor(live));
        locWrap.appendChild(bLoc);
      }
      tdLoc.appendChild(locWrap);

      const tdSys = document.createElement('td');
      tdSys.style.whiteSpace = 'nowrap';
      tdSys.textContent = `實 ${st.phys} ／ 扣 ${st.resv}`;

      const tdCnt = document.createElement('td');
      const cInp = document.createElement('input'); cInp.type = 'number'; cInp.min = '0'; cInp.className = 'input-ctrl'; cInp.style.width = '76px'; cInp.value = String(d.countedQty);
      cInp.addEventListener('change', () => { const n = Math.max(0, Math.floor(Number(cInp.value) || 0)); d.countedQty = Number.isFinite(n) ? n : 0; this._renderStocktakeDraft(); });
      tdCnt.appendChild(cInp);

      const tdDiff = document.createElement('td');
      const ds = document.createElement('span');
      ds.className = diff > 0 ? 'inv-num-pos' : (diff < 0 ? 'inv-num-neg' : 'inv-num-zero');
      ds.textContent = diff > 0 ? (`盤盈 +${diff}`) : (diff < 0 ? (`盤虧 ${diff}`) : '相符 (0)');
      tdDiff.appendChild(ds);
      if (hasRisk) {
        const w = document.createElement('div'); w.style.marginTop = '3px';
        const p = document.createElement('span'); p.className = 'pill inv-badge-over'; p.style.fontSize = '10.5px'; p.textContent = `⚠️ 低於預扣 (${st.resv})`;
        w.appendChild(p); tdDiff.appendChild(w);
      }

      const tdNote = document.createElement('td');
      const nInp = document.createElement('input'); nInp.type = 'text'; nInp.className = 'input-ctrl'; nInp.style.width = '125px'; nInp.placeholder = '選填原因'; nInp.value = d.note || '';
      nInp.addEventListener('input', () => { d.note = nInp.value; });
      tdNote.appendChild(nInp);

      const tdRm = document.createElement('td');
      const rmBtn = document.createElement('button'); rmBtn.type = 'button'; rmBtn.className = 'btn btn-danger btn-xs'; rmBtn.textContent = '✕';
      rmBtn.addEventListener('click', () => { this.stocktakeDraft.splice(idx, 1); this._renderStocktakeDraft(); });
      tdRm.appendChild(rmBtn);

      tr.appendChild(tdProd); tr.appendChild(tdLoc); tr.appendChild(tdSys); tr.appendChild(tdCnt);
      tr.appendChild(tdDiff); tr.appendChild(tdNote); tr.appendChild(tdRm);
      tbody.appendChild(tr);
    });

    if (sumEl) sumEl.textContent = `據點：${locTag} ｜ 待校準 ${this.stocktakeDraft.length} 項（盈 ${gainCnt} / 虧 ${lossCnt} / 相符 ${exactCnt}）${riskCnt > 0 ? ` ｜ 🚨 預扣風險 ${riskCnt} 項` : ''}`;
    if (submitBtn) submitBtn.disabled = false;
  },

  submitStocktakeBatch: async function() {
    if (this.isSubmittingStocktake || this.stocktakeDraft.length === 0) return;
    const batchNote = (document.getElementById('st-batch-note')?.value || '').trim();
    if (!confirm(`確定提交【${this.stocktakeLocation}】實地盤點並覆蓋該據點實體庫存嗎？\n• 共 ${this.stocktakeDraft.length} 項商品`)) return;

    this.isSubmittingStocktake = true;
    const btn = document.getElementById('btn-st-submit');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 鎖定校準中...'; }

    try {
      const json = await AdminCore.apiPost('submitStocktake', {
        location: this.stocktakeLocation,
        note: batchNote,
        items: this.stocktakeDraft.map(d => ({ productId: d.id, countedQty: d.countedQty, note: d.note || batchNote }))
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      const d = json.data || {};
      alert(`✅ 盤點校準完成（據點：${d.location || this.stocktakeLocation}）！單號：${d.stocktakeId || ''}\n• 盤盈 ${d.gainSkus || 0} ｜ 盤虧 ${d.lossSkus || 0} ｜ 相符 ${d.exactSkus || 0}`);
      this.stocktakeDraft = [];
      const noteEl = document.getElementById('st-batch-note'); if (noteEl) noteEl.value = '';
      await AdminInventory.loadOverview();
    } catch (err) {
      alert('❌ 提交盤點失敗：' + err.message);
    } finally {
      this.isSubmittingStocktake = false;
      if (btn) { btn.disabled = this.stocktakeDraft.length === 0; btn.textContent = '✅ 確認提交盤點並校準'; }
    }
  },

  _renderStocktakeHistory: function() {
    const tbody = document.getElementById('st-history-tbody');
    if (!tbody) return;
    tbody.textContent = '';
    const list = AdminInventory.recentStocktakes || [];
    if (list.length === 0) {
      const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 6; td.className = 'empty-cell'; td.textContent = '尚無實地盤點紀錄';
      tr.appendChild(td); tbody.appendChild(tr); return;
    }
    list.forEach(r => {
      const loc = String(r['盤點據點'] || '倉庫').trim();
      const diff = Number(r['盈虧差異']) || 0;
      const tr = document.createElement('tr');
      const vals = [
        `${r['盤點時間'] || ''} (${r['盤點單號'] || ''})`,
        `${loc === '門市' ? '🟩 門市' : '🟦 倉庫'} [${r['商品編號'] || ''}] ${r['商品名稱'] || ''}`,
        String(r['系統實體庫存'] ?? 0), String(r['實盤數量'] ?? 0),
        diff > 0 ? ('+' + diff) : String(diff),
        `${r['盤點人員'] || ''}${r['備註'] ? '｜' + r['備註'] : ''}`
      ];
      vals.forEach((v, i) => {
        const td = document.createElement('td');
        if (i === 4) td.className = diff > 0 ? 'inv-num-pos' : (diff < 0 ? 'inv-num-neg' : 'inv-num-zero');
        td.textContent = v; tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }
};
