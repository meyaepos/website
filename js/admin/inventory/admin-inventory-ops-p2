// =========================================================================
// AdminInventoryOps — 模組拆分檔 Part 2/3 (admin-inventory-ops-p2.js)
// 載入順序無關：自動合併至 window.AdminInventoryOps
// =========================================================================
window.AdminInventoryOps = Object.assign(window.AdminInventoryOps || {}, {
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

});
