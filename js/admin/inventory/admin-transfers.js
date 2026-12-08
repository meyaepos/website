/**
 * 檔案路徑：/js/admin/inventory/admin-transfers.js
 * 模組：倉庫 ⇄ 門市雙據點調撥週轉與門市急調支援掃碼確認中心
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全渲染，零 innerHTML 防 XSS
 * 2. 所有讀寫、交接確認與取消釋放皆經 AdminCore.apiPost 驗證 Session，前端零硬編碼試算表 ID 或密鑰
 * 3. 開單前即時比對來源據點可用庫存防負庫存，並支援實體 QR 掃碼二核商品編號防止誤撥
 * 4. 登出時主動清空記憶體調撥草稿與單據清單，防共用裝置殘留資訊
 */
window.AdminTransfers = {
  loaded: false,
  isLoading: false,
  isSubmitting: false,
  badgeSynced: false,

  kpis: null,
  transfers: [],

  // 開立主動調撥單狀態
  fromLocation: '倉庫',
  toLocation: '門市',
  immediateMode: false,
  draftItems: [], // [{ id, normId, name, qty }]

  // 列表篩選狀態
  statusFilter: '待下架確認',
  typeFilter: 'ALL',
  searchQuery: '',

  init: function() {
    this._ensureStyles();
    this._renderScaffold();
    this._watchUnlockForBadge();

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-inv-transfer', () => this._onTabEnter());
    }

    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) logoutBtn.addEventListener('click', () => this.resetMemoryState());

    const reloadBtn = document.getElementById('btn-reload');
    if (reloadBtn) {
      reloadBtn.addEventListener('click', () => {
        this.loaded = false;
        this.badgeSynced = false;
        this._syncTransferBadgeOnly();
        if (AdminState.activeTabId === 'tab-inv-transfer') this.loadOverview();
      });
    }
  },

  resetMemoryState: function() {
    this.loaded = false;
    this.badgeSynced = false;
    this.kpis = null;
    this.transfers = [];
    this.draftItems = [];
    this._updateNavBadge(0);
    this._renderDraftTable();
    this._renderTransfersList();
  },

  _watchUnlockForBadge: function() {
    const appEl = document.getElementById('admin-app');
    const trySync = () => {
      if (!this.badgeSynced && window.AdminCore && AdminCore.getSessionToken() && AdminCore.hasPermission('inventory')) {
        this.badgeSynced = true;
        this._syncTransferBadgeOnly();
      }
    };
    if (appEl && typeof MutationObserver !== 'undefined') {
      const obs = new MutationObserver(() => {
        if (appEl.classList.contains('unlocked')) trySync();
      });
      obs.observe(appEl, { attributes: true, attributeFilter: ['class'] });
    }
    setTimeout(trySync, 900);
  },

  _syncTransferBadgeOnly: async function() {
    if (!window.AdminCore || !AdminCore.getSessionToken() || !AdminCore.hasPermission('inventory')) return;
    try {
      const json = await AdminCore.apiPost('getSidebarBadges', {});
      if (json.status === 'success' && json.data) {
        this._updateNavBadge(Number(json.data.pendingTransfers || 0));
      }
    } catch (_) {}
  },

  _updateNavBadge: function(count) {
    const badge = document.getElementById('nav-inv-transfer-badge');
    if (!badge) return;
    const n = Math.max(0, Number(count) || 0);
    badge.textContent = String(n);
    badge.style.display = n > 0 ? 'inline-block' : 'none';
  },

  _onTabEnter: function() {
    if (!AdminCore.getSessionToken()) return;
    if (window.AdminInventory && !AdminInventory.loaded && !AdminInventory.isLoading) {
      AdminInventory.loadOverview().then(() => this._renderDraftTable());
    }
    this.loadOverview();
  },

  _normalizeCode: function(raw) {
    if (window.ScannerEngine && typeof ScannerEngine.normalizeCode === 'function') {
      return ScannerEngine.normalizeCode(raw);
    }
    let s = String(raw === null || raw === undefined ? '' : raw);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    return s.toUpperCase().replace(/[^A-Z0-9\-]/g, '').trim().slice(0, 64);
  },

  _getLocAvail: function(item, loc) {
    if (!item) return 0;
    if (loc === '門市') return Number(item.stAvailable || 0);
    return Number(item.whAvailable !== undefined ? item.whAvailable : (item.available || 0));
  },

  _ensureStyles: function() {
    if (document.getElementById('meya-inv-transfer-style')) return;
    const style = document.createElement('style');
    style.id = 'meya-inv-transfer-style';
    style.textContent = `
      .tr-kpi-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(175px, 1fr)); gap:12px; margin-bottom:14px; }
      .tr-kpi-box { background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; cursor:pointer; }
      .tr-kpi-box.urgent { background:#fff7ed; border-color:#fdba74; }
      .tr-kpi-label { font-size:12px; color:#64748b; margin-bottom:4px; }
      .tr-kpi-val { font-size:20px; font-weight:700; color:#0f172a; }
      .tr-kpi-sub { font-size:11.5px; color:#64748b; margin-top:2px; }
      .tr-urgent-banner { padding:12px 14px; background:#fff7ed; border:1px solid #fb923c; border-radius:8px; color:#9a3412; font-size:13px; margin-bottom:14px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; }
      .tr-scan-confirm-bar { padding:12px 14px; background:#eff6ff; border:1px solid #93c5fd; border-radius:8px; margin-bottom:14px; display:flex; align-items:center; flex-wrap:wrap; gap:10px; }
      .tr-create-box { border:1px solid #cbd5e1; border-radius:8px; padding:14px; background:#f8fafc; margin-bottom:16px; }
      .tr-card { border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; margin-bottom:10px; background:#ffffff; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; }
      .tr-card.is-urgent { border-color:#fb923c; background:#fff7ed; }
      .tr-dir-badge { font-size:12px; font-weight:700; padding:3px 8px; border-radius:999px; background:#e2e8f0; color:#0f172a; }
    `;
    document.head.appendChild(style);
  },

  // ================= 1. 載入調撥單總覽 =================

  loadOverview: async function() {
    if (this.isLoading) return;
    this.isLoading = true;
    const btn = document.getElementById('btn-tr-reload');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 同步中...'; }

    try {
      const json = await AdminCore.apiPost('getTransferOverview', { limit: 150 });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message || '讀取調撥紀錄失敗');
      }
      const d = json.data || {};
      this.kpis = d.kpis || { pendingCount: 0, urgentStoreSupportCount: 0, completedCount: 0 };
      this.transfers = Array.isArray(d.items) ? d.items : [];
      this.loaded = true;

      this._updateNavBadge(this.kpis.pendingCount || 0);
      this._renderKpisAndBanner();
      this._renderTransfersList();
      this._renderDraftTable();
    } catch (err) {
      alert('❌ 載入調撥週轉中心失敗：' + err.message);
    } finally {
      this.isLoading = false;
      if (btn) { btn.disabled = false; btn.textContent = '🔄 同步調撥清單'; }
    }
  },

  /**
   * 提供「雙據點庫存總覽」單品列點「⇄ 調撥」直接預填商品
   */
  prefillProduct: function(item) {
    if (!item || !item.id) return;
    const whAvail = this._getLocAvail(item, '倉庫');
    const stAvail = this._getLocAvail(item, '門市');
    if (whAvail > 0) {
      this.fromLocation = '倉庫';
      this.toLocation = '門市';
    } else if (stAvail > 0) {
      this.fromLocation = '門市';
      this.toLocation = '倉庫';
    }
    this._syncDirectionUI();
    this._addDraftItem(item, 1);
  },

  // ================= 2. 介面骨架建構 =================

  _renderScaffold: function() {
    const root = document.getElementById('inv-transfer-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '倉庫 ⇄ 門市雙據點調撥週轉中心（支援門市急調掃碼下架）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '倉庫補貨至門市，或倉庫訂單不足觸發「🟠 門市急調支援」時，在此掃碼核對實品完成跨據點庫存移轉。';
    titleWrap.appendChild(h3);
    titleWrap.appendChild(desc);

    const tools = document.createElement('div');
    tools.className = 'toolbar-group';
    tools.style.gap = '8px';

    const btnInit = document.createElement('button');
    btnInit.type = 'button';
    btnInit.className = 'btn btn-outline';
    btnInit.textContent = '⚙️ 檢查調撥分頁';
    btnInit.addEventListener('click', async () => {
      try {
        const json = await AdminCore.apiPost('initTransferSchema', {});
        if (json.status !== 'success') throw new Error(json.message);
        alert('✅ ' + (json.message || '調撥分頁已就緒'));
        await this.loadOverview();
      } catch (err) {
        alert('❌ 初始化失敗：' + err.message);
      }
    });

    const btnReload = document.createElement('button');
    btnReload.type = 'button';
    btnReload.id = 'btn-tr-reload';
    btnReload.className = 'btn btn-primary';
    btnReload.textContent = '🔄 同步調撥清單';
    btnReload.addEventListener('click', () => this.loadOverview());

    tools.appendChild(btnInit);
    tools.appendChild(btnReload);
    head.appendChild(titleWrap);
    head.appendChild(tools);
    root.appendChild(head);

    const kpiGrid = document.createElement('div');
    kpiGrid.id = 'tr-kpi-grid';
    kpiGrid.className = 'tr-kpi-grid';
    root.appendChild(kpiGrid);

    const urgentBanner = document.createElement('div');
    urgentBanner.id = 'tr-urgent-banner';
    urgentBanner.className = 'tr-urgent-banner';
    urgentBanner.style.display = 'none';
    root.appendChild(urgentBanner);

    // 快捷掃碼核對確認交接條
    const scanConfirmBar = document.createElement('div');
    scanConfirmBar.className = 'tr-scan-confirm-bar';
    const scLabel = document.createElement('strong');
    scLabel.style.cssText = 'font-size:13px; color:#1e3a8a; white-space:nowrap;';
    scLabel.textContent = '📷 現場掃碼確認下架／交接：';

    const scInp = document.createElement('input');
    scInp.type = 'text';
    scInp.id = 'tr-quick-confirm-scan';
    scInp.className = 'input-ctrl';
    scInp.style.cssText = 'flex:1; min-width:230px; background:#ffffff;';
    scInp.placeholder = '刷入實品商品 QR Code，自動比對待下架調撥單（優先門市急調支援）...';

    const scBtn = document.createElement('button');
    scBtn.type = 'button';
    scBtn.className = 'btn btn-primary btn-xs';
    scBtn.textContent = '比對確認';

    const handleQuickConfirm = rawVal => {
      const code = this._normalizeCode(rawVal);
      if (!code) return;
      scInp.value = '';
      this.quickConfirmByScannedSku(code);
    };

    if (window.AdminInventory && typeof AdminInventory.bindHybridScanInput === 'function') {
      AdminInventory.bindHybridScanInput(scInp, code => handleQuickConfirm(code));
    } else {
      scInp.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); handleQuickConfirm(scInp.value); }
      });
    }
    scBtn.addEventListener('click', () => handleQuickConfirm(scInp.value));

    scanConfirmBar.appendChild(scLabel);
    scanConfirmBar.appendChild(scInp);
    scanConfirmBar.appendChild(scBtn);
    root.appendChild(scanConfirmBar);

    // 建立主動調撥區塊
    root.appendChild(this._buildCreateTransferBox());

    // 調撥單清單與篩選
    const filterBar = document.createElement('div');
    filterBar.className = 'toolbar-group';
    filterBar.style.cssText = 'margin-bottom:12px; gap:8px; flex-wrap:wrap;';

    const stSel = document.createElement('select');
    stSel.id = 'tr-status-filter';
    stSel.className = 'input-ctrl';
    [
      { v: '待下架確認', l: '🟠 只看待下架確認（優先處理）' },
      { v: '已完成', l: '✅ 已完成交接調撥' },
      { v: '已取消', l: '⬜ 已取消調撥' },
      { v: 'ALL', l: '顯示全部調撥紀錄' }
    ].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l; stSel.appendChild(opt);
    });
    stSel.addEventListener('change', () => { this.statusFilter = stSel.value; this._renderTransfersList(); });

    const tpSel = document.createElement('select');
    tpSel.id = 'tr-type-filter';
    tpSel.className = 'input-ctrl';
    [
      { v: 'ALL', l: '全部調撥類型' },
      { v: '門市急調支援', l: '🚨 門市急調支援倉庫' },
      { v: '主動調撥', l: '⇄ 一般主動調撥' }
    ].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l; tpSel.appendChild(opt);
    });
    tpSel.addEventListener('change', () => { this.typeFilter = tpSel.value; this._renderTransfersList(); });

    const qInp = document.createElement('input');
    qInp.type = 'text';
    qInp.className = 'input-ctrl';
    qInp.style.minWidth = '210px';
    qInp.placeholder = '搜尋調撥單號、商品或關聯訂單...';
    qInp.addEventListener('input', () => { this.searchQuery = qInp.value; this._renderTransfersList(); });

    filterBar.appendChild(stSel);
    filterBar.appendChild(tpSel);
    filterBar.appendChild(qInp);
    root.appendChild(filterBar);

    const listContainer = document.createElement('div');
    listContainer.id = 'tr-cards-container';
    root.appendChild(listContainer);
  },

  _buildCreateTransferBox: function() {
    const box = document.createElement('div');
    box.className = 'tr-create-box';

    const titleRow = document.createElement('div');
    titleRow.style.cssText = 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;';

    const title = document.createElement('strong');
    title.style.fontSize = '14px';
    title.textContent = '⇄ 開立主動跨據點調撥單';

    const dirControls = document.createElement('div');
    dirControls.className = 'toolbar-group';
    dirControls.style.gap = '6px';

    const dirSel = document.createElement('select');
    dirSel.id = 'tr-dir-select';
    dirSel.className = 'input-ctrl';
    [
      { v: 'WH_TO_ST', l: '🟦 倉庫 ➔ 🟩 門市（補貨上架）' },
      { v: 'ST_TO_WH', l: '🟩 門市 ➔ 🟦 倉庫（回倉／調貨）' }
    ].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l; dirSel.appendChild(opt);
    });
    dirSel.addEventListener('change', () => {
      this.fromLocation = dirSel.value === 'WH_TO_ST' ? '倉庫' : '門市';
      this.toLocation = dirSel.value === 'WH_TO_ST' ? '門市' : '倉庫';
      this._renderDraftTable();
    });

    const immLbl = document.createElement('label');
    immLbl.className = 'checkbox-label';
    immLbl.style.fontSize = '12.5px';
    const immChk = document.createElement('input');
    immChk.type = 'checkbox';
    immChk.id = 'tr-immediate-chk';
    immChk.addEventListener('change', () => { this.immediateMode = immChk.checked; });
    immLbl.appendChild(immChk);
    immLbl.appendChild(document.createTextNode('現場已點交直接移倉完成（不經待確認預扣）'));

    dirControls.appendChild(dirSel);
    dirControls.appendChild(immLbl);
    titleRow.appendChild(title);
    titleRow.appendChild(dirControls);
    box.appendChild(titleRow);

    // 掃碼加入調撥商品列
    const addBar = document.createElement('div');
    addBar.className = 'toolbar-group';
    addBar.style.cssText = 'gap:8px; margin-bottom:10px; align-items:flex-start; flex-wrap:wrap;';

    const acWrap = document.createElement('div');
    acWrap.className = 'inv-autocomplete-wrap';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.id = 'tr-add-scan-input';
    inp.className = 'input-ctrl full-width';
    inp.style.background = '#ffffff';
    inp.placeholder = '📷 刷入商品 QR Code 或輸入編號／品名加入調撥明細...';
    const acList = document.createElement('div');
    acList.className = 'inv-autocomplete-list';
    acWrap.appendChild(inp);
    acWrap.appendChild(acList);

    const qtyInp = document.createElement('input');
    qtyInp.type = 'number';
    qtyInp.id = 'tr-add-qty';
    qtyInp.className = 'input-ctrl';
    qtyInp.min = '1';
    qtyInp.value = '1';
    qtyInp.style.cssText = 'width:74px; background:#ffffff;';

    const noteInp = document.createElement('input');
    noteInp.type = 'text';
    noteInp.id = 'tr-create-note';
    noteInp.className = 'input-ctrl';
    noteInp.style.cssText = 'min-width:170px; background:#ffffff;';
    noteInp.placeholder = '調撥備註（選填）';

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-info';
    addBtn.textContent = '＋ 加入明細';

    const pickItem = item => {
      const q = Math.max(1, parseInt(qtyInp.value, 10) || 1);
      this._addDraftItem(item, q);
      inp.value = '';
      acList.classList.remove('open');
      inp.focus();
    };

    const handleEnter = rawVal => {
      if (!window.AdminInventory) return;
      const exact = AdminInventory.findItemByQuery(rawVal);
      if (exact) { pickItem(exact); if (window.ScannerEngine) ScannerEngine.feedback('ok'); return; }
      const list = AdminInventory.searchMatchingItems(rawVal, 8);
      if (list.length === 1) { pickItem(list[0]); if (window.ScannerEngine) ScannerEngine.feedback('ok'); }
      else if (list.length === 0) { if (window.ScannerEngine) ScannerEngine.feedback('error'); alert(`查無商品「${rawVal}」`); }
    };

    if (window.AdminInventory && typeof AdminInventory.bindHybridScanInput === 'function') {
      AdminInventory.bindHybridScanInput(inp, handleEnter, val => {
        acList.textContent = '';
        const matches = AdminInventory.searchMatchingItems(val, 10);
        if (matches.length === 0) { acList.classList.remove('open'); return; }
        matches.forEach(it => {
          const row = document.createElement('div');
          row.className = 'inv-ac-item';
          const l = document.createElement('span'); l.textContent = `[${it.id}] ${it.name}`;
          const r = document.createElement('span'); r.style.cssText = 'font-size:11.5px; color:#475569;';
          r.textContent = `🟦倉 ${this._getLocAvail(it, '倉庫')} ｜ 🟩門 ${this._getLocAvail(it, '門市')}`;
          row.appendChild(l); row.appendChild(r);
          row.addEventListener('click', () => pickItem(it));
          acList.appendChild(row);
        });
        acList.classList.add('open');
      });
    }
    addBtn.addEventListener('click', () => { if (inp.value.trim()) handleEnter(inp.value.trim()); });

    addBar.appendChild(acWrap);
    addBar.appendChild(qtyInp);
    addBar.appendChild(noteInp);
    addBar.appendChild(addBtn);
    box.appendChild(addBar);

    const tWrap = document.createElement('div');
    tWrap.className = 'table-wrap';
    tWrap.style.background = '#ffffff';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號 / 品名', '來源據點可用數', '目的據點可用數', '調撥數量', '刪'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    tbl.appendChild(thead);
    const tbody = document.createElement('tbody');
    tbody.id = 'tr-draft-tbody';
    tbl.appendChild(tbody);
    tWrap.appendChild(tbl);
    box.appendChild(tWrap);

    const foot = document.createElement('div');
    foot.style.cssText = 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-top:10px;';
    const sumSpan = document.createElement('span');
    sumSpan.id = 'tr-draft-summary';
    sumSpan.style.cssText = 'font-size:12.5px; color:#334155; font-weight:600;';

    const btns = document.createElement('div');
    btns.className = 'toolbar-group';
    btns.style.gap = '8px';

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-outline btn-xs';
    clearBtn.textContent = '🧹 清空明細';
    clearBtn.addEventListener('click', () => { this.draftItems = []; this._renderDraftTable(); });

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.id = 'btn-tr-submit-create';
    submitBtn.className = 'btn btn-success';
    submitBtn.disabled = true;
    submitBtn.textContent = '🚀 送出跨據點調撥單';
    submitBtn.addEventListener('click', () => this.submitCreateTransfer());

    btns.appendChild(clearBtn);
    btns.appendChild(submitBtn);
    foot.appendChild(sumSpan);
    foot.appendChild(btns);
    box.appendChild(foot);

    return box;
  },

  _syncDirectionUI: function() {
    const sel = document.getElementById('tr-dir-select');
    if (sel) sel.value = this.fromLocation === '倉庫' ? 'WH_TO_ST' : 'ST_TO_WH';
  },

  _addDraftItem: function(item, addQty) {
    const avail = this._getLocAvail(item, this.fromLocation);
    if (avail <= 0) {
      if (window.ScannerEngine) ScannerEngine.feedback('error');
      alert(`🚨 來源據點【${this.fromLocation}】可用庫存為 0 件，無法調出商品 [${item.id}]！`);
      return;
    }
    const existing = this.draftItems.find(d => d.normId === item.normId);
    if (existing) {
      if (existing.qty + addQty > avail) {
        alert(`⚠️ 來源據點【${this.fromLocation}】僅剩 ${avail} 件可用，已自動調整為上限 ${avail} 件。`);
        existing.qty = avail;
      } else {
        existing.qty += addQty;
      }
    } else {
      this.draftItems.unshift({
        id: item.id,
        normId: item.normId,
        name: item.name || '',
        qty: Math.min(avail, Math.max(1, addQty))
      });
    }
    this._renderDraftTable();
  },

  _renderDraftTable: function() {
    const tbody = document.getElementById('tr-draft-tbody');
    const sumEl = document.getElementById('tr-draft-summary');
    const subBtn = document.getElementById('btn-tr-submit-create');
    if (!tbody) return;
    tbody.textContent = '';

    const fromTag = this.fromLocation === '門市' ? '🟩 門市' : '🟦 倉庫';
    const toTag = this.toLocation === '門市' ? '🟩 門市' : '🟦 倉庫';

    if (this.draftItems.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5; td.className = 'empty-cell';
      td.textContent = `尚未加入調撥商品（目前方向：${fromTag} ➔ ${toTag}）`;
      tr.appendChild(td); tbody.appendChild(tr);
      if (sumEl) sumEl.textContent = `調撥方向：${fromTag} ➔ ${toTag} ｜ 0 項`;
      if (subBtn) subBtn.disabled = true;
      return;
    }

    let totalQty = 0;
    let hasInvalid = false;

    this.draftItems.forEach((d, idx) => {
      const live = window.AdminInventory ? AdminInventory.findItemByQuery(d.id) : null;
      const fromAvail = this._getLocAvail(live, this.fromLocation);
      const toAvail = this._getLocAvail(live, this.toLocation);
      if (d.qty > fromAvail) hasInvalid = true;
      totalQty += d.qty;

      const tr = document.createElement('tr');
      const tdProd = document.createElement('td');
      const idEl = document.createElement('strong'); idEl.textContent = d.id;
      const nEl = document.createElement('div'); nEl.style.cssText = 'font-size:12px; color:#475569;'; nEl.textContent = d.name;
      tdProd.appendChild(idEl); tdProd.appendChild(nEl);

      const tdFrom = document.createElement('td');
      tdFrom.style.fontWeight = '700';
      tdFrom.style.color = fromAvail >= d.qty ? '#15803d' : '#dc2626';
      tdFrom.textContent = `${fromTag} 可用 ${fromAvail}`;

      const tdTo = document.createElement('td');
      tdTo.textContent = `${toTag} 可用 ${toAvail}`;

      const tdQty = document.createElement('td');
      const qInp = document.createElement('input');
      qInp.type = 'number'; qInp.min = '1'; qInp.max = String(Math.max(1, fromAvail));
      qInp.className = 'input-ctrl'; qInp.style.width = '74px'; qInp.value = String(d.qty);
      qInp.addEventListener('change', () => {
        const want = Math.max(1, Math.floor(Number(qInp.value) || 1));
        if (want > fromAvail) { alert(`⚠️ ${fromTag}僅剩 ${fromAvail} 件可用`); d.qty = Math.max(1, fromAvail); }
        else d.qty = want;
        this._renderDraftTable();
      });
      tdQty.appendChild(qInp);

      const tdRm = document.createElement('td');
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button'; rmBtn.className = 'btn btn-danger btn-xs'; rmBtn.textContent = '✕';
      rmBtn.addEventListener('click', () => { this.draftItems.splice(idx, 1); this._renderDraftTable(); });
      tdRm.appendChild(rmBtn);

      tr.appendChild(tdProd); tr.appendChild(tdFrom); tr.appendChild(tdTo); tr.appendChild(tdQty); tr.appendChild(tdRm);
      tbody.appendChild(tr);
    });

    if (sumEl) {
      sumEl.textContent = `方向：${fromTag} ➔ ${toTag} ｜ 共 ${this.draftItems.length} 項（${totalQty} 件）` +
        (hasInvalid ? ' ｜ ⚠️ 部分品項超過來源可用數' : '');
    }
    if (subBtn) subBtn.disabled = hasInvalid || this.draftItems.length === 0;
  },

  submitCreateTransfer: async function() {
    if (this.isSubmitting || this.draftItems.length === 0) return;
    const note = (document.getElementById('tr-create-note')?.value || '').trim();
    const modeDesc = this.immediateMode ? '立即移倉完成（雙邊實體直接異動）' : '先鎖定來源預扣（待現場掃碼交接）';
    if (!confirm(`確定建立調撥單？\n• 方向：${this.fromLocation} ➔ ${this.toLocation}\n• 模式：${modeDesc}\n• 品項數：${this.draftItems.length} 項`)) return;

    this.isSubmitting = true;
    const btn = document.getElementById('btn-tr-submit-create');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 送出調撥中...'; }

    try {
      const json = await AdminCore.apiPost('createTransferRequest', {
        fromLocation: this.fromLocation,
        toLocation: this.toLocation,
        immediate: this.immediateMode,
        note: note,
        items: this.draftItems.map(d => ({ productId: d.id, qty: d.qty }))
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      alert('✅ ' + (json.message || '跨據點調撥單已建立'));
      this.draftItems = [];
      const noteEl = document.getElementById('tr-create-note'); if (noteEl) noteEl.value = '';
      if (window.AdminInventory) await AdminInventory.loadOverview();
      await this.loadOverview();
    } catch (err) {
      alert('❌ 建立調撥失敗：' + err.message);
    } finally {
      this.isSubmitting = false;
      if (btn) { btn.disabled = this.draftItems.length === 0; btn.textContent = '🚀 送出跨據點調撥單'; }
    }
  },

  // ================= 3. KPI、急調通知與清單渲染 =================

  _renderKpisAndBanner: function() {
    const grid = document.getElementById('tr-kpi-grid');
    const banner = document.getElementById('tr-urgent-banner');
    if (!grid) return;
    grid.textContent = '';

    const k = this.kpis || { pendingCount: 0, urgentStoreSupportCount: 0, completedCount: 0 };
    const makeBox = (label, val, sub, isUrgent, onClick) => {
      const b = document.createElement('div');
      b.className = 'tr-kpi-box' + (isUrgent ? ' urgent' : '');
      const l = document.createElement('div'); l.className = 'tr-kpi-label'; l.textContent = label;
      const v = document.createElement('div'); v.className = 'tr-kpi-val'; v.textContent = val;
      const s = document.createElement('div'); s.className = 'tr-kpi-sub'; s.textContent = sub;
      b.appendChild(l); b.appendChild(v); b.appendChild(s);
      if (typeof onClick === 'function') b.addEventListener('click', onClick);
      return b;
    };

    const filterUrgent = () => {
      this.statusFilter = '待下架確認';
      this.typeFilter = '門市急調支援';
      const sEl = document.getElementById('tr-status-filter'); if (sEl) sEl.value = '待下架確認';
      const tEl = document.getElementById('tr-type-filter'); if (tEl) tEl.value = '門市急調支援';
      this._renderTransfersList();
    };

    grid.appendChild(makeBox('🚨 門市急調支援待下架', `${k.urgentStoreSupportCount || 0} 件`, '倉庫訂單缺貨急調・門市已鎖預扣', (k.urgentStoreSupportCount || 0) > 0, filterUrgent));
    grid.appendChild(makeBox('🟠 全部待下架確認單', `${k.pendingCount || 0} 張`, '已鎖定來源預扣防止誤賣', false, () => {
      this.statusFilter = '待下架確認'; this.typeFilter = 'ALL';
      const sEl = document.getElementById('tr-status-filter'); if (sEl) sEl.value = '待下架確認';
      const tEl = document.getElementById('tr-type-filter'); if (tEl) tEl.value = 'ALL';
      this._renderTransfersList();
    }));
    grid.appendChild(makeBox('✅ 累計已完成調撥', `${k.completedCount || 0} 張`, '雙向庫存與流水帳已平帳', false, () => {
      this.statusFilter = '已完成'; this.typeFilter = 'ALL';
      const sEl = document.getElementById('tr-status-filter'); if (sEl) sEl.value = '已完成';
      const tEl = document.getElementById('tr-type-filter'); if (tEl) tEl.value = 'ALL';
      this._renderTransfersList();
    }));

    if (banner) {
      banner.textContent = '';
      if ((k.urgentStoreSupportCount || 0) > 0) {
        banner.style.display = 'flex';
        const msg = document.createElement('span');
        msg.textContent = `🚨 門市急調通知：倉庫端目前有 ${k.urgentStoreSupportCount} 項商品需門市下架支援出貨，系統已鎖定門市預扣！請找到實品後直接於上方刷 QR Code 完成撥倉。`;
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'btn btn-warning btn-xs'; btn.textContent = '只看急調單';
        btn.addEventListener('click', filterUrgent);
        banner.appendChild(msg); banner.appendChild(btn);
      } else {
        banner.style.display = 'none';
      }
    }
  },

  _renderTransfersList: function() {
    const container = document.getElementById('tr-cards-container');
    if (!container) return;
    container.textContent = '';

    const kw = String(this.searchQuery || '').trim().toLowerCase();
    const list = this.transfers.filter(t => {
      if (this.statusFilter !== 'ALL' && t.status !== this.statusFilter) return false;
      if (this.typeFilter !== 'ALL' && t.type !== this.typeFilter) return false;
      if (kw) {
        const hay = `${t.transferId} ${t.productId} ${t.name} ${t.relatedOrderId} ${t.requestedBy} ${t.note}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    }).sort((a, b) => {
      const rank = x => (x.status !== '待下架確認') ? 3 : (x.type === '門市急調支援' ? 0 : 1);
      return rank(a) - rank(b);
    });

    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-cell';
      empty.textContent = this.loaded ? '目前沒有符合條件之調撥週轉單' : '載入調撥清單中...';
      container.appendChild(empty);
      return;
    }

    list.forEach(tr => {
      const isPending = tr.status === '待下架確認';
      const isUrgent = isPending && tr.type === '門市急調支援';

      const card = document.createElement('div');
      card.className = 'tr-card' + (isUrgent ? ' is-urgent' : '');

      const info = document.createElement('div');
      const line1 = document.createElement('div');
      line1.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;';

      const idEl = document.createElement('strong'); idEl.textContent = tr.transferId;
      const typePill = document.createElement('span');
      typePill.className = 'pill ' + (tr.type === '門市急調支援' ? 'pill-wait' : 'pill-new');
      typePill.textContent = tr.type === '門市急調支援' ? '🚨 門市急調支援' : '⇄ 主動調撥';

      const dirEl = document.createElement('span');
      dirEl.className = 'tr-dir-badge';
      dirEl.textContent = `${tr.fromLocation === '門市' ? '🟩 門市' : '🟦 倉庫'} ➔ ${tr.toLocation === '門市' ? '🟩 門市' : '🟦 倉庫'}`;

      const stPill = document.createElement('span');
      stPill.className = 'pill ' + (tr.status === '已完成' ? 'pill-ok' : (isPending ? 'pill-wait' : 'pill-off'));
      stPill.textContent = tr.status;

      line1.appendChild(idEl); line1.appendChild(typePill); line1.appendChild(dirEl); line1.appendChild(stPill);

      const line2 = document.createElement('div');
      line2.style.cssText = 'font-size:13.5px; font-weight:700; color:#0f172a; margin-top:5px;';
      line2.textContent = `[${tr.productId}] ${tr.name} × ${tr.qty} 件` + (tr.relatedOrderId ? `（關聯倉庫訂單：${tr.relatedOrderId}）` : '');

      const line3 = document.createElement('div');
      line3.style.cssText = 'font-size:12px; color:#64748b; margin-top:3px;';
      line3.textContent = `申請：${tr.requestedBy} (${tr.requestedAt})` +
        (tr.completedAt ? ` ｜ 完成：${tr.completedBy} (${tr.completedAt})` : '') +
        (tr.note ? ` ｜ ${tr.note}` : '');

      info.appendChild(line1); info.appendChild(line2); info.appendChild(line3);

      const acts = document.createElement('div');
      acts.className = 'toolbar-group';
      acts.style.gap = '6px';

      if (isPending) {
        const btnConfirm = document.createElement('button');
        btnConfirm.type = 'button';
        btnConfirm.className = 'btn btn-success btn-xs';
        btnConfirm.textContent = isUrgent ? '✅ 確認下架並撥入倉庫' : '✅ 確認交接完成';
        btnConfirm.addEventListener('click', () => this.confirmTransfer(tr, ''));

        const btnCancel = document.createElement('button');
        btnCancel.type = 'button';
        btnCancel.className = 'btn btn-danger btn-xs';
        btnCancel.textContent = '✕ 取消釋放';
        btnCancel.addEventListener('click', () => this.cancelTransfer(tr));

        acts.appendChild(btnConfirm);
        acts.appendChild(btnCancel);
      }

      card.appendChild(info);
      card.appendChild(acts);
      container.appendChild(card);
    });
  },

  quickConfirmByScannedSku: async function(normSku) {
    const candidates = this.transfers
      .filter(t => t.status === '待下架確認' && this._normalizeCode(t.productId) === normSku)
      .sort((a, b) => (a.type === '門市急調支援' ? 0 : 1) - (b.type === '門市急調支援' ? 0 : 1));

    if (candidates.length === 0) {
      if (window.ScannerEngine) ScannerEngine.feedback('error');
      alert(`目前沒有商品 [${normSku}] 的待下架確認調撥單。`);
      return;
    }

    if (window.ScannerEngine) ScannerEngine.feedback('ok');
    await this.confirmTransfer(candidates[0], normSku);
  },

  confirmTransfer: async function(tr, scannedCode) {
    const desc = [
      `確定完成此筆調撥交接嗎？`,
      `• 單號：${tr.transferId}（${tr.type}）`,
      `• 商品：[${tr.productId}] ${tr.name} × ${tr.qty} 件`,
      `• 方向：${tr.fromLocation} ➔ ${tr.toLocation}`,
      tr.relatedOrderId ? `• 關聯倉庫訂單：${tr.relatedOrderId}（完成後將自動轉鎖入倉庫預扣）` : ''
    ].filter(Boolean).join('\n');

    if (!confirm(desc)) return;
    try {
      const json = await AdminCore.apiPost('confirmTransferReceipt', {
        transferId: tr.transferId,
        scannedCode: scannedCode || ''
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      alert('✅ ' + (json.message || '調撥交接完成，雙方據點庫存已更新！'));
      if (window.AdminInventory) await AdminInventory.loadOverview();
      await this.loadOverview();
    } catch (err) {
      alert('❌ 確認交接失敗：' + err.message);
    }
  },

  cancelTransfer: async function(tr) {
    const reason = prompt(`確定取消調撥單 [${tr.transferId}] 並釋放「${tr.fromLocation}」已鎖定之預扣庫存嗎？\n取消原因（選填）：`);
    if (reason === null) return;
    try {
      const json = await AdminCore.apiPost('cancelTransferRequest', {
        transferId: tr.transferId,
        reason: reason
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      alert('✅ ' + (json.message || '調撥單已取消並釋放來源鎖定庫存'));
      if (window.AdminInventory) await AdminInventory.loadOverview();
      await this.loadOverview();
    } catch (err) {
      alert('❌ 取消調撥失敗：' + err.message);
    }
  }
};

document.addEventListener('DOMContentLoaded', () => window.AdminTransfers.init());
