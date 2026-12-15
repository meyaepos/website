// =========================================================================
// AdminInventory — 模組拆分檔 Part 3/3 (admin-inventory-p3.js)
// 載入順序無關：自動合併至 window.AdminInventory
// =========================================================================
window.AdminInventory = Object.assign(window.AdminInventory || {}, {
  _renderStockOverviewTable: function() {
    const tbody = document.getElementById('inv-stock-tbody');
    const pill = document.getElementById('inv-stock-count-pill');
    if (!tbody) return;

    const kw = String(this.stockSearch || '').trim().toLowerCase();
    const kwNorm = this._normalizeCode(this.stockSearch).toLowerCase();
    const f = this.stockFilter;
    const af = this.stockAisleFilter || 'ALL';

    const filtered = this.items.filter(it => {
      if (f === 'ALERT' && it.stockAlert === 'OK') return false;
      if (f === 'OUT' && it.stockAlert !== 'OUT' && it.stockAlert !== 'OVER_RESERVED') return false;
      if (f === 'WH_HAS' && (it.whAvailable || 0) <= 0) return false;
      if (f === 'ST_HAS' && (it.stAvailable || 0) <= 0) return false;
      if (f === 'RESERVED' && (it.reserved || 0) <= 0) return false;
      if (f === 'SPECIAL' && !it.isSpecialPrice) return false;

      if (af === 'UNSET_WH_STOCK' && !((it.whPhysical ?? it.physical ?? 0) > 0 && !it.whLocation)) return false;
      if (af === 'UNSET_ST_STOCK' && !((it.stPhysical ?? 0) > 0 && !it.stLocation)) return false;
      if (af === 'UNSET_WH_ALL' && Boolean(it.whLocation)) return false;
      if (af === 'UNSET_ST_ALL' && Boolean(it.stLocation)) return false;
      if (af.startsWith('WH:') && this._extractAisleLabel(it.whLocation) !== af.slice(3)) return false;
      if (af.startsWith('ST:') && this._extractAisleLabel(it.stLocation) !== af.slice(3)) return false;

      if (kw) {
        const hit = String(it.id || '').toLowerCase().includes(kw) ||
          (kwNorm && String(it.normId || '').toLowerCase().includes(kwNorm)) ||
          String(it.name || '').toLowerCase().includes(kw) ||
          String(it.supplier || '').toLowerCase().includes(kw) ||
          String(it.whLocation || '').toLowerCase().includes(kw) ||
          String(it.stLocation || '').toLowerCase().includes(kw);
        if (!hit) return false;
      }
      return true;
    });

    if (this.stockSortMode === 'WH_ROUTE') {
      filtered.sort((a, b) => String(a.whSortKey || 'ZZZZ').localeCompare(String(b.whSortKey || 'ZZZZ')) || String(a.id).localeCompare(String(b.id)));
    } else if (this.stockSortMode === 'ST_ROUTE') {
      filtered.sort((a, b) => String(a.stSortKey || 'ZZZZ').localeCompare(String(b.stSortKey || 'ZZZZ')) || String(a.id).localeCompare(String(b.id)));
    } else {
      const alertRank = it => it.stockAlert === 'OVER_RESERVED' ? 0 : (it.stockAlert === 'OUT' ? 1 : (it.stockAlert === 'LOW' ? 2 : (it.reserved > 0 ? 3 : 4)));
      filtered.sort((a, b) => (alertRank(a) - alertRank(b)) || String(a.id).localeCompare(String(b.id)));
    }

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / this.PAGE_SIZE));
    if (this.stockPage > totalPages) this.stockPage = totalPages;
    const pageRows = filtered.slice((this.stockPage - 1) * this.PAGE_SIZE, this.stockPage * this.PAGE_SIZE);

    if (pill) pill.textContent = `符合 ${total} 項商品`;
    tbody.textContent = '';

    if (pageRows.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7; td.className = 'empty-cell';
      td.textContent = this.loaded ? '沒有符合篩選條件的商品' : '正在載入雙據點庫存與儲位資料...';
      tr.appendChild(td); tbody.appendChild(tr);
      this._renderStockPagination(0, 1);
      return;
    }

    pageRows.forEach(it => {
      const tr = document.createElement('tr');

      const tdId = document.createElement('td');
      const strongId = document.createElement('strong');
      strongId.textContent = it.id;
      tdId.appendChild(strongId);

      const tagWrap = document.createElement('div');
      tagWrap.style.marginTop = '3px';
      const badge = document.createElement('span');
      if (it.stockAlert === 'OVER_RESERVED') { badge.className = 'pill inv-badge-over'; badge.textContent = '🚨 預扣超額'; }
      else if (it.stockAlert === 'OUT') { badge.className = 'pill inv-badge-over'; badge.textContent = '🔴 缺貨'; }
      else if (it.stockAlert === 'LOW') { badge.className = 'pill pill-wait'; badge.textContent = '🟡 低庫存'; }
      else { badge.className = 'pill pill-ok'; badge.textContent = '正常'; }
      tagWrap.appendChild(badge);
      if (it.isSpecialPrice) {
        const sp = document.createElement('span');
        sp.className = 'pill inv-special-pill';
        sp.textContent = '🏷️ 特價品';
        tagWrap.appendChild(sp);
      }
      tdId.appendChild(tagWrap);

      const tdName = document.createElement('td');
      const nameDiv = document.createElement('div'); nameDiv.textContent = it.name || '（未命名）';
      tdName.appendChild(nameDiv);
      if (it.supplier) {
        const supDiv = document.createElement('div');
        supDiv.style.cssText = 'font-size:11.5px; color:#64748b; margin-top:2px;';
        supDiv.textContent = '供應商：' + it.supplier;
        tdName.appendChild(supDiv);
      }

      const tdWh = document.createElement('td');
      tdWh.appendChild(this._buildLocStockCell(it, false));

      const tdSt = document.createElement('td');
      tdSt.appendChild(this._buildLocStockCell(it, true));

      const tdAvail = document.createElement('td');
      const availStrong = document.createElement('strong');
      availStrong.textContent = `${it.available} 件`;
      availStrong.style.color = it.available <= 0 ? '#dc2626' : (it.available <= it.safetyStock ? '#d97706' : '#15803d');
      const safeSmall = document.createElement('div');
      safeSmall.style.cssText = 'font-size:11px; color:#64748b;';
      safeSmall.textContent = `安全線：${it.safetyStock}`;
      tdAvail.appendChild(availStrong);
      tdAvail.appendChild(safeSmall);

      const tdPrice = document.createElement('td');
      const pLine1 = document.createElement('div'); pLine1.className = 'inv-price-line';
      pLine1.textContent = `定價 ${this._fmtMoney(it.price)} ｜ 進價 ${this._fmtMoney(it.lastCost)}`;
      const pLine2 = document.createElement('div'); pLine2.className = 'inv-price-line';
      pLine2.textContent = `批 A:${this._fmtMoney(it.wholesaleA)} / B:${this._fmtMoney(it.wholesaleB)} / C:${this._fmtMoney(it.wholesaleC)}`;
      tdPrice.appendChild(pLine1); tdPrice.appendChild(pLine2);

      const tdAct = document.createElement('td');
      tdAct.style.whiteSpace = 'nowrap';

      const btnLoc = document.createElement('button');
      btnLoc.type = 'button'; btnLoc.className = 'btn btn-primary btn-xs'; btnLoc.textContent = '📍 儲位';
      btnLoc.style.marginRight = '4px';
      btnLoc.addEventListener('click', () => this.openLocationEditor(it));

      const btnEdit = document.createElement('button');
      btnEdit.type = 'button'; btnEdit.className = 'btn btn-outline btn-xs'; btnEdit.textContent = '⚙️ 參數';
      btnEdit.style.marginRight = '4px';
      btnEdit.addEventListener('click', () => this.openSettingsModal(it));

      const btnTrans = document.createElement('button');
      btnTrans.type = 'button'; btnTrans.className = 'btn btn-warning btn-xs'; btnTrans.textContent = '⇄ 調撥';
      btnTrans.style.marginRight = '4px';
      btnTrans.addEventListener('click', () => {
        AdminCore.activateTab('tab-inv-transfer');
        if (window.AdminTransfers && typeof AdminTransfers.prefillProduct === 'function') {
          AdminTransfers.prefillProduct(it);
        }
      });

      const btnIn = document.createElement('button');
      btnIn.type = 'button'; btnIn.className = 'btn btn-success btn-xs'; btnIn.textContent = '＋進貨';
      btnIn.style.marginRight = '4px';
      btnIn.addEventListener('click', () => {
        if (window.AdminInventoryOps) {
          AdminInventoryOps.addItemToPurchaseDraft(it, 1);
          AdminInventoryOps.switchOpsSubTab('purchase');
        }
        AdminCore.activateTab('tab-inv-ops');
      });

      const btnLog = document.createElement('button');
      btnLog.type = 'button'; btnLog.className = 'btn btn-info btn-xs'; btnLog.textContent = '📋';
      btnLog.title = '查看單品異動流水';
      btnLog.addEventListener('click', () => {
        this._switchStockSubTab('ledger');
        const inp = document.getElementById('inv-ledger-sku');
        if (inp) inp.value = it.id;
        this.ledgerSkuFilter = it.id;
        this.queryStockLedgerFromServer();
      });

      tdAct.appendChild(btnLoc); tdAct.appendChild(btnEdit); tdAct.appendChild(btnTrans); tdAct.appendChild(btnIn); tdAct.appendChild(btnLog);

      tr.appendChild(tdId); tr.appendChild(tdName); tr.appendChild(tdWh); tr.appendChild(tdSt);
      tr.appendChild(tdAvail); tr.appendChild(tdPrice); tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });

    this._renderStockPagination(total, totalPages);
  },

  _renderStockPagination: function(totalItems, totalPages) {
    const bar = document.getElementById('inv-stock-pagination');
    if (!bar) return;
    bar.textContent = '';

    const infoSpan = document.createElement('span');
    if (totalItems === 0) { infoSpan.textContent = '共 0 項商品'; bar.appendChild(infoSpan); return; }

    const start = (this.stockPage - 1) * this.PAGE_SIZE + 1;
    const end = Math.min(totalItems, this.stockPage * this.PAGE_SIZE);
    infoSpan.textContent = `顯示第 ${start}～${end} 項，共 ${totalItems} 項（第 ${this.stockPage} / ${totalPages} 頁）`;

    const grp = document.createElement('div'); grp.className = 'toolbar-group';
    const prevBtn = document.createElement('button'); prevBtn.type = 'button'; prevBtn.className = 'btn btn-outline'; prevBtn.textContent = '← 上一頁';
    prevBtn.disabled = this.stockPage <= 1;
    prevBtn.addEventListener('click', () => { this.stockPage--; this._renderStockOverviewTable(); });

    const nextBtn = document.createElement('button'); nextBtn.type = 'button'; nextBtn.className = 'btn btn-outline'; nextBtn.textContent = '下一頁 →';
    nextBtn.disabled = this.stockPage >= totalPages;
    nextBtn.addEventListener('click', () => { this.stockPage++; this._renderStockOverviewTable(); });

    grp.appendChild(prevBtn); grp.appendChild(nextBtn);
    bar.appendChild(infoSpan); bar.appendChild(grp);
  },

  exportLowStockCsv: function() {
    const lowItems = this.items
      .filter(it => it.stockAlert !== 'OK')
      .sort((a, b) => String(a.whSortKey || 'ZZZZ').localeCompare(String(b.whSortKey || 'ZZZZ')) || String(a.id).localeCompare(String(b.id)));
    if (lowItems.length === 0) { alert('✅ 目前全館所有商品可用庫存皆高於安全線！'); return; }

    const headers = ['商品編號', '商品名稱', '倉庫儲位', '門市儲位', '警戒狀態', '特價品', '預設供應商', '倉庫實體', '倉庫可用', '門市實體', '門市可用', '全館可用', '安全庫存', '建議補貨下限', '最近進價'];
    const lines = [headers.map(h => this._sanitizeCsvCell(h)).join(',')];

    lowItems.forEach(it => {
      const suggestQty = Math.max(1, (it.safetyStock * 2) - it.available);
      const alertLabel = it.stockAlert === 'OVER_RESERVED' ? '預扣超額' : (it.stockAlert === 'OUT' ? '缺貨' : '低庫存');
      const row = [
        it.id, it.name, it.whLocation || '', it.stLocation || '',
        alertLabel, it.isSpecialPrice ? '是' : '否', it.supplier || '',
        it.whPhysical ?? it.physical, it.whAvailable ?? it.available,
        it.stPhysical ?? 0, it.stAvailable ?? 0, it.available, it.safetyStock, suggestQty,
        it.lastCost !== '' ? it.lastCost : ''
      ];
      lines.push(row.map(v => this._sanitizeCsvCell(v)).join(','));
    });

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MEYA_雙據點補貨與儲位清單_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },

  queryStockLedgerFromServer: async function() {
    const btn = document.getElementById('btn-inv-query-ledger');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 查詢中...'; }
    try {
      const json = await AdminCore.apiPost('getStockLedger', {
        productId: (document.getElementById('inv-ledger-sku')?.value || '').trim(),
        type: document.getElementById('inv-ledger-type')?.value || 'ALL',
        location: document.getElementById('inv-ledger-loc')?.value || 'ALL',
        limit: 250
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      this.recentLedger = (json.data && Array.isArray(json.data.items)) ? json.data.items : [];
      this._renderLedgerTable();
    } catch (err) {
      alert('❌ 查詢流水帳失敗：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '🔍 雲端深度查詢（最新 250 筆）'; }
    }
  },

  _renderLedgerTable: function() {
    const tbody = document.getElementById('inv-ledger-tbody');
    if (!tbody) return;
    tbody.textContent = '';

    const skuFilter = this._normalizeCode(this.ledgerSkuFilter);
    const typeFilter = this.ledgerTypeFilter || 'ALL';
    const locFilter = this.ledgerLocFilter || 'ALL';

    const list = this.recentLedger.filter(r => {
      if (skuFilter && this._normalizeCode(r['商品編號']).indexOf(skuFilter) === -1) return false;
      if (typeFilter !== 'ALL' && String(r['異動類型'] || '').trim() !== typeFilter) return false;
      if (locFilter !== 'ALL' && String(r['據點'] || '倉庫').trim() !== locFilter) return false;
      return true;
    });

    if (list.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7; td.className = 'empty-cell'; td.textContent = '尚無符合條件之庫存異動流水紀錄';
      tr.appendChild(td); tbody.appendChild(tr);
      return;
    }

    list.forEach(r => {
      const tr = document.createElement('tr');
      const loc = String(r['據點'] || '倉庫').trim();
      const isStore = loc === '門市';

      const tdTime = document.createElement('td');
      const tMain = document.createElement('div'); tMain.textContent = String(r['異動時間'] || '');
      const tSub = document.createElement('div'); tSub.style.cssText = 'font-size:11px; color:#94a3b8;'; tSub.textContent = String(r['流水號'] || '');
      tdTime.appendChild(tMain); tdTime.appendChild(tSub);

      const tdType = document.createElement('td');
      const locPill = document.createElement('span');
      locPill.className = 'pill ' + (isStore ? 'inv-loc-pill-st' : 'inv-loc-pill-wh');
      locPill.textContent = isStore ? '🟩 門市' : '🟦 倉庫';
      locPill.style.marginRight = '4px';
      const typePill = document.createElement('span');
      const typeStr = String(r['異動類型'] || '');
      typePill.className = 'pill ' + (typeStr.includes('入庫') || typeStr.includes('調入') || typeStr.includes('盤盈') || typeStr.includes('回補') ? 'pill-ok' : (typeStr.includes('預扣') || typeStr.includes('鎖定') ? 'pill-new' : 'pill-wait'));
      typePill.textContent = typeStr;
      const refDiv = document.createElement('div'); refDiv.style.cssText = 'font-size:11px; color:#64748b; margin-top:2px;'; refDiv.textContent = String(r['來源單號'] || '');
      tdType.appendChild(locPill); tdType.appendChild(typePill); tdType.appendChild(refDiv);

      const tdProd = document.createElement('td');
      const pId = document.createElement('strong'); pId.textContent = String(r['商品編號'] || '');
      const pName = document.createElement('div'); pName.style.cssText = 'font-size:12px; color:#475569;'; pName.textContent = String(r['商品名稱'] || '');
      tdProd.appendChild(pId); tdProd.appendChild(pName);

      const makeDeltaTd = val => {
        const td = document.createElement('td');
        const n = Number(val) || 0;
        td.className = n > 0 ? 'inv-num-pos' : (n < 0 ? 'inv-num-neg' : 'inv-num-zero');
        td.textContent = n > 0 ? ('+' + n) : String(n);
        return td;
      };

      const tdSnap = document.createElement('td');
      tdSnap.style.whiteSpace = 'nowrap';
      tdSnap.textContent = `實體 ${r['異動後實體'] ?? 0} ／ 預扣 ${r['異動後預扣'] ?? 0} ／ 可用 ${r['異動後可用'] ?? 0}`;

      const tdNote = document.createElement('td');
      const opDiv = document.createElement('div'); opDiv.style.cssText = 'font-size:12px; font-weight:600; color:#334155;'; opDiv.textContent = String(r['操作人員'] || '');
      const noteDiv = document.createElement('div'); noteDiv.style.cssText = 'font-size:11.5px; color:#64748b;'; noteDiv.textContent = String(r['備註'] || '');
      tdNote.appendChild(opDiv); if (noteDiv.textContent) tdNote.appendChild(noteDiv);

      tr.appendChild(tdTime); tr.appendChild(tdType); tr.appendChild(tdProd);
      tr.appendChild(makeDeltaTd(r['實體變動'])); tr.appendChild(makeDeltaTd(r['預扣變動']));
      tr.appendChild(tdSnap); tr.appendChild(tdNote);
      tbody.appendChild(tr);
    });
  },

  // ================= 3. 補貨參數、特價品標記與批價設定彈窗 =================

  _ensureSettingsModal: function() {
    if (document.getElementById('inv-settings-modal')) return;

    const overlay = document.createElement('div');
    overlay.id = 'inv-settings-modal';
    overlay.className = 'modal-overlay';

    const box = document.createElement('div');
    box.className = 'modal-box';
    box.style.maxWidth = '560px';

    const head = document.createElement('div'); head.className = 'modal-head';
    const headTitle = document.createElement('span'); headTitle.id = 'inv-set-modal-title'; headTitle.textContent = '⚙️ 安全庫存、特價品標記與批價設定';
    const closeX = document.createElement('button'); closeX.type = 'button'; closeX.className = 'btn btn-icon-close'; closeX.textContent = '✕';
    closeX.addEventListener('click', () => this.closeSettingsModal());
    head.appendChild(headTitle); head.appendChild(closeX);

    const body = document.createElement('div'); body.className = 'edit-modal-body'; body.style.padding = '18px 20px';
    const readOnlyBanner = document.createElement('div');
    readOnlyBanner.id = 'inv-set-readonly-stock';
    readOnlyBanner.style.cssText = 'background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; padding:10px 12px; font-size:12.5px; color:#334155; margin-bottom:14px; line-height:1.6;';
    body.appendChild(readOnlyBanner);

    const grid = document.createElement('div'); grid.className = 'edit-fields-grid';
    const makeField = (id, label, type, placeholder, fullSpan) => {
      const wrap = document.createElement('div');
      wrap.className = 'edit-field-item' + (fullSpan ? ' full-span' : '');
      const lbl = document.createElement('label'); lbl.setAttribute('for', id); lbl.textContent = label;
      const inp = document.createElement('input'); inp.type = type; inp.id = id; inp.className = 'input-ctrl'; inp.placeholder = placeholder;
      if (type === 'number') { inp.min = '0'; inp.step = 'any'; }
      wrap.appendChild(lbl); wrap.appendChild(inp);
      return wrap;
    };

    const spWrap = document.createElement('div');
    spWrap.className = 'edit-field-item full-span';
    spWrap.style.cssText = 'background:#fff7ed; border:1px solid #fdba74; border-radius:6px; padding:10px 12px;';
    const spLbl = document.createElement('label');
    spLbl.className = 'checkbox-label';
    spLbl.style.cssText = 'margin:0; color:#9a3412; font-weight:600;';
    const spChk = document.createElement('input');
    spChk.type = 'checkbox';
    spChk.id = 'inv-set-special';
    spLbl.appendChild(spChk);
    spLbl.appendChild(document.createTextNode('🏷️ 標記為「特價品」（POS 結帳時鎖定不參與整筆訂單折扣，防止重複打折）'));
    spWrap.appendChild(spLbl);

    grid.appendChild(spWrap);
    grid.appendChild(makeField('inv-set-safety', '安全庫存警戒值', 'number', '預設 3'));
    grid.appendChild(makeField('inv-set-cost', '最近進價（內部成本）', 'number', '留空不變更'));
    grid.appendChild(makeField('inv-set-supplier', '預設供應商名稱', 'text', '例：韓國東大門批發商', true));
    grid.appendChild(makeField('inv-set-wa', '批價 A', 'number', '留空依折扣'));
    grid.appendChild(makeField('inv-set-wb', '批價 B', 'number', '留空依折扣'));
    grid.appendChild(makeField('inv-set-wc', '批價 C', 'number', '留空依折扣'));
    body.appendChild(grid);

    const foot = document.createElement('div'); foot.className = 'modal-foot';
    const hint = document.createElement('span'); hint.style.cssText = 'font-size:12px; color:#64748b;'; hint.textContent = '庫存數量請走進貨、調撥或盤點以留存完整流水';
    const tools = document.createElement('div'); tools.className = 'toolbar-group';
    const btnCancel = document.createElement('button'); btnCancel.type = 'button'; btnCancel.className = 'btn btn-outline'; btnCancel.textContent = '取消';
    btnCancel.addEventListener('click', () => this.closeSettingsModal());
    const btnSave = document.createElement('button'); btnSave.type = 'button'; btnSave.id = 'btn-inv-save-settings'; btnSave.className = 'btn btn-success'; btnSave.textContent = '💾 儲存參數';
    btnSave.addEventListener('click', () => this.saveSettingsModal());
    tools.appendChild(btnCancel); tools.appendChild(btnSave);
    foot.appendChild(hint); foot.appendChild(tools);

    box.appendChild(head); box.appendChild(body); box.appendChild(foot);
    overlay.appendChild(box);
    overlay.addEventListener('click', e => { if (e.target === overlay) this.closeSettingsModal(); });
    document.body.appendChild(overlay);
  },

  openSettingsModal: function(item) {
    this.editingItem = item;
    const titleEl = document.getElementById('inv-set-modal-title');
    const bannerEl = document.getElementById('inv-set-readonly-stock');
    if (titleEl) titleEl.textContent = `⚙️ 補貨、特價與批價設定：[${item.id}] ${item.name}`;
    if (bannerEl) {
      bannerEl.textContent =
        `🟦 倉庫：實 ${item.whPhysical ?? item.physical} / 扣 ${item.whReserved ?? item.reserved} / 可用 ${item.whAvailable ?? item.available}` +
        `（${item.whLocation || '未設儲位'}）｜` +
        `🟩 門市：實 ${item.stPhysical ?? 0} / 扣 ${item.stReserved ?? 0} / 可用 ${item.stAvailable ?? 0}` +
        `（${item.stLocation || '未設儲位'}）`;
    }
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = (v === '' || v === null || v === undefined) ? '' : String(v); };
    setVal('inv-set-safety', item.safetyStock);
    setVal('inv-set-cost', item.lastCost);
    setVal('inv-set-supplier', item.supplier);
    setVal('inv-set-wa', item.wholesaleA);
    setVal('inv-set-wb', item.wholesaleB);
    setVal('inv-set-wc', item.wholesaleC);
    const spChk = document.getElementById('inv-set-special');
    if (spChk) spChk.checked = Boolean(item.isSpecialPrice);

    document.getElementById('inv-settings-modal')?.classList.add('open');
  },

  closeSettingsModal: function() {
    this.editingItem = null;
    document.getElementById('inv-settings-modal')?.classList.remove('open');
  },

  saveSettingsModal: async function() {
    if (!this.editingItem) return;
    const btn = document.getElementById('btn-inv-save-settings');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 寫入中...'; }

    const getVal = id => (document.getElementById(id)?.value || '').trim();
    try {
      const json = await AdminCore.apiPost('updateStockSettings', {
        productId: this.editingItem.id,
        isSpecialPrice: Boolean(document.getElementById('inv-set-special')?.checked),
        safetyStock: getVal('inv-set-safety'),
        supplier: getVal('inv-set-supplier'),
        lastCost: getVal('inv-set-cost'),
        wholesaleA: getVal('inv-set-wa'),
        wholesaleB: getVal('inv-set-wb'),
        wholesaleC: getVal('inv-set-wc')
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      this.closeSettingsModal();
      await this.loadOverview();
    } catch (err) {
      alert('❌ 儲存失敗：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '💾 儲存參數'; }
    }
  }
});
