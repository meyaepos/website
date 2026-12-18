/**
 * 檔案路徑：/js/admin/pos/admin-pos-orders.js
 * 模組：POS「訂單 POS（開單與轉銷・警戒確認與門市自取交接）」＋ 獨立「銷售紀錄（門市／倉庫單查詢與作廢）」
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 獨立銷售紀錄分頁歸屬 pos 權限，讓一般門市／倉庫人員查詢與實名作廢沖銷，完全隔離超級管理員專屬「報表系統」
 * 3. 建立預扣訂單、移交門市自取、客人取貨核銷、訂單取消、調單與作廢沖銷一律經 AdminCore.apiPost 驗證 Session
 */
window.AdminPosOrders = Object.assign(window.AdminPosOrders || {}, {
  // 訂單 POS 快速開單草稿狀態
  composerOpen: true,
  composerCart: [],
  composerMember: null,
  composerPickupMethod: '宅配寄送', // '宅配寄送' | '門市自取' | '倉庫自取'
  composerNote: '',
  composerSubmitting: false,

  // 待處理訂單篩選狀態
  orderStatusFilter: 'OPEN_ALL',
  orderSearch: '',

  // 獨立「銷售紀錄」分頁篩選狀態（涵蓋門市單與倉庫單）
  saleLocationFilter: 'ALL',
  saleChannelFilter: 'ALL',
  salePaymentFilter: 'ALL',
  saleStatusFilter: 'ALL',
  saleSearch: '',

  convertingOrder: null,
  convertingMode: 'WAREHOUSE',
  adjustingOrder: null,
  adjustingDraftItems: [],

  init: function() {
    this._ensureExtraStyles();
    this._renderOrdersScaffold();
    this._renderSalesScaffold();
    this._ensureConvertModal();
    this._ensureAdjustModal();
  },

  resetState: function() {
    this.composerCart = [];
    this.composerMember = null;
    this.composerPickupMethod = '宅配寄送';
    this.composerNote = '';
    this.convertingOrder = null;
    this.convertingMode = 'WAREHOUSE';
    this.adjustingOrder = null;
    this.adjustingDraftItems = [];
    this.closeAllModals();
    this.renderAll();
  },

  closeAllModals: function() {
    ['pos-convert-modal', 'pos-adjust-modal'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.remove('open');
    });
  },

  renderAll: function() {
    this._renderOrderComposer();
    this._renderOrdersKpisAndAlert();
    this._renderOrdersTable();
    this._renderSalesKpis();
    this._renderSalesTable();
  },

  _ensureExtraStyles: function() {
    if (document.getElementById('meya-pos-orders-extra-style')) return;
    const style = document.createElement('style');
    style.id = 'meya-pos-orders-extra-style';
    style.textContent = `
      .pos-order-card.is-pickup-ready { border-color:#86efac; background:#f0fdf4; }
      .pos-kpi-box.pickup { background:#f0fdf4; border-color:#86efac; cursor:pointer; }
      .pos-kpi-box.wh-info { background:#eff6ff; border-color:#bfdbfe; cursor:pointer; }
      .pos-pill-pickup { background:#dcfce7; color:#15803d; border:1px solid #86efac; }
      .pos-pill-remit { background:#eff6ff; color:#1d4ed8; border:1px solid #93c5fd; }
      .pos-order-composer { border:1px solid #bfdbfe; background:#f8fafc; border-radius:10px; padding:14px 16px; margin-bottom:16px; }
      .pos-order-composer-head { display:flex; justify-content:space-between; align-items:center; gap:10px; flex-wrap:wrap; }
      .pos-order-composer-grid { display:grid; grid-template-columns:1.55fr 1fr; gap:14px; margin-top:12px; align-items:start; }
      @media (max-width: 960px) { .pos-order-composer-grid { grid-template-columns:1fr; } }
    `;
    document.head.appendChild(style);
  },

  _normalizeChannelDisplay: function(rawChannel) {
    const ch = String(rawChannel || '').trim();
    if (ch === '現場散客' || ch === '門市 POS') return '門市 POS';
    if (ch === '倉庫直接銷售' || ch === '倉庫 POS') return '倉庫 POS';
    return ch || '其他銷售';
  },

  _matchChannelFilter: function(rawChannel, filterVal) {
    if (filterVal === 'ALL') return true;
    const display = this._normalizeChannelDisplay(rawChannel);
    if (filterVal === 'STORE_POS') return display === '門市 POS';
    if (filterVal === 'WH_POS') return display === '倉庫 POS';
    return display === filterVal;
  },

  // ================= 1. 分頁：訂單 POS（開單與轉銷）(`#pos-orders-root`) =================

  _renderOrdersScaffold: function() {
    const root = document.getElementById('pos-orders-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '訂單 POS（快速開單預扣、警戒確認與一鍵轉銷售）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '上方直接刷碼／選會員建立預扣訂單；下方即時追蹤警戒單、門市自取專區與匯款對帳，同頁一鍵轉銷售並開立光貿發票。';
    titleWrap.appendChild(h3); titleWrap.appendChild(desc);

    const tools = document.createElement('div');
    tools.className = 'toolbar-group';
    tools.style.cssText = 'gap:8px; flex-wrap:wrap;';

    const btnJumpSales = document.createElement('button');
    btnJumpSales.type = 'button'; btnJumpSales.className = 'btn btn-info'; btnJumpSales.textContent = '🧾 前往銷售紀錄 ➔';
    btnJumpSales.addEventListener('click', () => AdminCore.activateTab('tab-pos-sales'));

    const btnInit = document.createElement('button');
    btnInit.type = 'button'; btnInit.className = 'btn btn-outline'; btnInit.textContent = '⚙️ 檢查雙庫分頁';
    btnInit.addEventListener('click', async () => {
      try {
        const json = await AdminCore.apiPost('initPosSchema', {});
        if (json.status !== 'success') throw new Error(json.message);
        alert('✅ ' + (json.message || 'POS 雙庫分頁已就緒'));
        await AdminPos.loadBootstrap();
      } catch (err) {
        alert('❌ 初始化失敗：' + err.message);
      }
    });

    const btnReload = document.createElement('button');
    btnReload.type = 'button'; btnReload.id = 'btn-pos-reload-orders'; btnReload.className = 'btn btn-primary';
    btnReload.textContent = '🔄 同步庫存與單據';
    btnReload.addEventListener('click', () => AdminPos.loadBootstrap());

    tools.appendChild(btnJumpSales); tools.appendChild(btnInit); tools.appendChild(btnReload);
    head.appendChild(titleWrap); head.appendChild(tools);
    root.appendChild(head);

    // 上半部：訂單 POS 快速開單區
    const composerHost = document.createElement('div');
    composerHost.id = 'pos-order-composer-host';
    root.appendChild(composerHost);

    // 下半部：KPI、警戒橫幅、篩選與待處理訂單清單
    const kpiRow = document.createElement('div');
    kpiRow.id = 'pos-orders-kpi-row'; kpiRow.className = 'pos-kpi-row';
    root.appendChild(kpiRow);

    const alertBanner = document.createElement('div');
    alertBanner.id = 'pos-orders-alert-banner'; alertBanner.className = 'pos-alert-banner';
    alertBanner.style.display = 'none';
    root.appendChild(alertBanner);

    const oBar = document.createElement('div');
    oBar.className = 'toolbar-group';
    oBar.style.cssText = 'margin-bottom:12px; gap:8px; flex-wrap:wrap;';

    const oStatusSel = document.createElement('select');
    oStatusSel.id = 'pos-order-status-filter'; oStatusSel.className = 'input-ctrl';
    [
      { v: 'OPEN_ALL', l: '全部待處理訂單（含警戒、急調與自取）' },
      { v: 'STORE_PICKUP_READY', l: '🟢 只看已到門市・待客自取' },
      { v: 'STORE_PICKUP_ALL', l: '🏪 只看全部「門市自取」訂單' },
      { v: 'ALERT_ONLY', l: '🚨 只看庫存不足警戒待確認' },
      { v: 'SUPPORT_ONLY', l: '🟠 只看待門市支援調撥' },
      { v: '待備貨', l: '✅ 只看倉庫齊全待備貨' },
      { v: '已轉銷售', l: '📦 已轉正式銷售單' },
      { v: '已取消', l: '⬜ 已取消（已釋放預扣）' },
      { v: 'ALL', l: '顯示全部歷史訂單' }
    ].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l; oStatusSel.appendChild(opt);
    });
    oStatusSel.addEventListener('change', () => { this.orderStatusFilter = oStatusSel.value; this._renderOrdersTable(); });

    const oSearchInp = document.createElement('input');
    oSearchInp.type = 'text'; oSearchInp.className = 'input-ctrl'; oSearchInp.style.minWidth = '250px';
    oSearchInp.placeholder = '搜尋訂單編號、客戶、統編、匯款後五碼或商品...';
    oSearchInp.addEventListener('input', () => { this.orderSearch = oSearchInp.value; this._renderOrdersTable(); });

    oBar.appendChild(oStatusSel); oBar.appendChild(oSearchInp);
    root.appendChild(oBar);

    const ordersContainer = document.createElement('div');
    ordersContainer.id = 'pos-orders-cards-container';
    root.appendChild(ordersContainer);

    this._renderOrderComposer();
  },

  _addComposerProduct: function(prod) {
    if (!prod) return;
    const existing = this.composerCart.find(i => i.normId === prod.normId);
    if (existing) {
      existing.qty += 1;
      existing.whAvailable = Number(prod.whAvailable !== undefined ? prod.whAvailable : (prod.available || 0));
      existing.stAvailable = Number(prod.stAvailable || 0);
    } else {
      const basePrice = AdminPos._resolveBasePriceForMember(prod, this.composerMember);
      this.composerCart.unshift({
        productId: prod.id,
        normId: prod.normId,
        name: prod.name,
        unitPrice: basePrice,
        qty: 1,
        whAvailable: Number(prod.whAvailable !== undefined ? prod.whAvailable : (prod.available || 0)),
        stAvailable: Number(prod.stAvailable || 0)
      });
    }
    if (window.ScannerEngine) ScannerEngine.feedback('ok');
    this._renderOrderComposer();
    const inp = document.getElementById('pos-order-composer-scan');
    if (inp) inp.focus();
  },

  _repriceComposerCart: function() {
    this.composerCart.forEach(it => {
      const prod = (AdminPos.productsByNormId || {})[it.normId];
      if (prod) it.unitPrice = AdminPos._resolveBasePriceForMember(prod, this.composerMember);
    });
  },

  _renderOrderComposer: function() {
    const host = document.getElementById('pos-order-composer-host');
    if (!host) return;
    host.textContent = '';

    const box = document.createElement('div');
    box.className = 'pos-order-composer';

    const head = document.createElement('div');
    head.className = 'pos-order-composer-head';
    const title = document.createElement('strong');
    title.style.cssText = 'font-size:14.5px; color:#1e3a8a;';
    title.textContent = `📋 訂單 POS 快速開單（建立預扣留貨單${this.composerCart.length > 0 ? '・已選 ' + this.composerCart.length + ' 項' : ''}）`;

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'btn btn-outline btn-xs';
    toggleBtn.textContent = this.composerOpen ? '▲ 收合開單區' : '▼ 展開建立新訂單';
    toggleBtn.addEventListener('click', () => {
      this.composerOpen = !this.composerOpen;
      this._renderOrderComposer();
    });
    head.appendChild(title);
    head.appendChild(toggleBtn);
    box.appendChild(head);

    if (!this.composerOpen) {
      host.appendChild(box);
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'pos-order-composer-grid';

    // 左欄：商品刷碼與明細表（允許庫存不足建警戒單）
    const leftCol = document.createElement('div');
    leftCol.className = 'pos-box';
    leftCol.style.background = '#ffffff';

    const scanBar = document.createElement('div');
    scanBar.className = 'toolbar-group';
    scanBar.style.cssText = 'margin-bottom:10px; gap:8px; flex-wrap:wrap;';
    const acWrap = document.createElement('div');
    acWrap.className = 'pos-ac-wrap';
    const scanInp = document.createElement('input');
    scanInp.type = 'text';
    scanInp.id = 'pos-order-composer-scan';
    scanInp.className = 'input-ctrl full-width';
    scanInp.placeholder = '📷 刷入商品 QR Code 或輸入編號／品名加入訂單（庫存不足可建警戒單）...';
    const acList = document.createElement('div');
    acList.className = 'pos-ac-list';
    acWrap.appendChild(scanInp);
    acWrap.appendChild(acList);

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-outline btn-xs';
    clearBtn.textContent = '🧹 清空';
    clearBtn.disabled = this.composerCart.length === 0;
    clearBtn.addEventListener('click', () => {
      this.composerCart = [];
      this._renderOrderComposer();
    });

    if (window.AdminPos && typeof AdminPos._bindHybridScanInput === 'function') {
      AdminPos._bindHybridScanInput(
        scanInp,
        rawVal => {
          const hit = AdminPos._findProduct(rawVal) || (AdminPos._searchProducts(rawVal, 2)[0] || null);
          if (!hit) { alert(`查無商品「${rawVal}」`); return; }
          scanInp.value = '';
          acList.classList.remove('open');
          this._addComposerProduct(hit);
        },
        val => AdminPos._renderProductAutocomplete(acList, val, this.composerMember, '倉庫', prod => {
          scanInp.value = '';
          acList.classList.remove('open');
          this._addComposerProduct(prod);
        })
      );
    }

    scanBar.appendChild(acWrap);
    scanBar.appendChild(clearBtn);
    leftCol.appendChild(scanBar);

    const tWrap = document.createElement('div');
    tWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號 / 品名', '倉 / 門可用', '單價', '數量', '小計', '刪'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    if (this.composerCart.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'empty-cell';
      td.textContent = '尚未加入訂單商品 — 請刷入 QR Code 或輸入商品編號／關鍵字';
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      this.composerCart.forEach((it, idx) => {
        const tr = document.createElement('tr');
        const tdName = document.createElement('td');
        const idDiv = document.createElement('div');
        idDiv.style.fontWeight = '700';
        idDiv.textContent = it.productId;
        const nmDiv = document.createElement('div');
        nmDiv.style.cssText = 'font-size:12px; color:#475569;';
        nmDiv.textContent = it.name;
        tdName.appendChild(idDiv); tdName.appendChild(nmDiv);

        const tdStock = document.createElement('td');
        const totalAvail = Number(it.whAvailable || 0) + Number(it.stAvailable || 0);
        tdStock.style.cssText = 'font-size:12px; white-space:nowrap;' + (it.qty > totalAvail ? ' color:#dc2626; font-weight:700;' : ' color:#334155;');
        tdStock.textContent = `倉 ${it.whAvailable} / 門 ${it.stAvailable}` + (it.qty > totalAvail ? ' ⚠️' : '');

        const tdPrice = document.createElement('td');
        const pInp = document.createElement('input');
        pInp.type = 'number'; pInp.min = '0'; pInp.className = 'input-ctrl';
        pInp.style.cssText = 'width:82px; text-align:right; padding:4px 6px;';
        pInp.value = String(it.unitPrice);
        pInp.addEventListener('change', () => {
          it.unitPrice = Math.max(0, Math.round(Number(pInp.value) || 0));
          this._renderOrderComposer();
        });
        tdPrice.appendChild(pInp);

        const tdQty = document.createElement('td');
        const qInp = document.createElement('input');
        qInp.type = 'number'; qInp.min = '1'; qInp.className = 'input-ctrl';
        qInp.style.cssText = 'width:66px; text-align:center; padding:4px 6px;';
        qInp.value = String(it.qty);
        qInp.addEventListener('change', () => {
          it.qty = Math.max(1, Math.round(Number(qInp.value) || 1));
          this._renderOrderComposer();
        });
        tdQty.appendChild(qInp);

        const tdSub = document.createElement('td');
        tdSub.style.fontWeight = '700';
        tdSub.textContent = AdminPos._fmtMoney(it.unitPrice * it.qty);

        const tdDel = document.createElement('td');
        const dBtn = document.createElement('button');
        dBtn.type = 'button'; dBtn.className = 'btn btn-danger btn-xs'; dBtn.textContent = '✕';
        dBtn.addEventListener('click', () => {
          this.composerCart.splice(idx, 1);
          this._renderOrderComposer();
        });
        tdDel.appendChild(dBtn);

        tr.appendChild(tdName); tr.appendChild(tdStock); tr.appendChild(tdPrice);
        tr.appendChild(tdQty); tr.appendChild(tdSub); tr.appendChild(tdDel);
        tbody.appendChild(tr);
      });
    }
    tbl.appendChild(tbody);
    tWrap.appendChild(tbl);
    leftCol.appendChild(tWrap);
    grid.appendChild(leftCol);

    // 右欄：客戶身分、取貨方式、負責人員與一鍵建立預扣訂單
    const rightCol = document.createElement('div');
    rightCol.className = 'pos-checkout-panel';
    rightCol.style.background = '#ffffff';

    const mRow = document.createElement('div');
    mRow.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:4px; flex-wrap:wrap;';
    const mLbl = document.createElement('label');
    mLbl.className = 'field-label'; mLbl.style.margin = '0';
    mLbl.textContent = '訂單客戶／經銷會員';
    const jumpCrmBtn = document.createElement('button');
    jumpCrmBtn.type = 'button'; jumpCrmBtn.className = 'btn btn-outline btn-xs';
    jumpCrmBtn.style.cssText = 'font-size:11.5px; padding:2px 8px;';
    jumpCrmBtn.textContent = '👥 前往會員系統新增 ↗';
    jumpCrmBtn.addEventListener('click', () => AdminCore.activateTab('tab-crm-members'));
    mRow.appendChild(mLbl); mRow.appendChild(jumpCrmBtn);
    rightCol.appendChild(mRow);

    const mSel = document.createElement('select');
    mSel.className = 'input-ctrl full-width';
    mSel.style.marginBottom = '8px';
    const defOpt = document.createElement('option');
    defOpt.value = '';
    defOpt.textContent = '📋 一般留貨／臨時批發客戶（依定價）';
    mSel.appendChild(defOpt);
    (AdminPos.members || []).forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.member_id;
      const kLabel = m.memberType === '公司經銷' ? `統編:${m.taxId}` : `電話:${m.phone}`;
      opt.textContent = `[${m.member_id}] ${m.name}（${kLabel}｜${m.tier}）`;
      if (this.composerMember && this.composerMember.member_id === m.member_id) opt.selected = true;
      mSel.appendChild(opt);
    });
    mSel.addEventListener('change', () => {
      this.composerMember = mSel.value ? ((AdminPos.members || []).find(m => m.member_id === mSel.value) || null) : null;
      this._repriceComposerCart();
      this._renderOrderComposer();
    });
    rightCol.appendChild(mSel);

    const pickLbl = document.createElement('label');
    pickLbl.className = 'field-label'; pickLbl.textContent = '取貨／出貨方式 *';
    const pickGroup = document.createElement('div');
    pickGroup.className = 'pos-pay-group';
    pickGroup.style.marginBottom = '8px';
    [
      { v: '宅配寄送', l: '🚚 宅配寄送' },
      { v: '門市自取', l: '🏪 門市自取' },
      { v: '倉庫自取', l: '📦 倉庫自取' }
    ].forEach(pm => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pos-pay-btn' + (this.composerPickupMethod === pm.v ? ' active' : '');
      b.textContent = pm.l;
      b.addEventListener('click', () => {
        this.composerPickupMethod = pm.v;
        this._renderOrderComposer();
      });
      pickGroup.appendChild(b);
    });
    rightCol.appendChild(pickLbl); rightCol.appendChild(pickGroup);

    const spLbl = document.createElement('label');
    spLbl.className = 'field-label'; spLbl.textContent = '開單負責人員 *';
    const spNode = AdminPos._buildSalespersonSelect('pos-order-composer-salesperson');
    spNode.style.marginBottom = '8px';
    rightCol.appendChild(spLbl); rightCol.appendChild(spNode);

    const noteInp = document.createElement('input');
    noteInp.type = 'text'; noteInp.id = 'pos-order-composer-note';
    noteInp.className = 'input-ctrl full-width'; noteInp.style.marginBottom = '10px';
    noteInp.placeholder = '選填訂單備註（例：預計取貨日、特殊指定包裝）';
    noteInp.value = this.composerNote;
    noteInp.addEventListener('input', () => { this.composerNote = noteInp.value; });
    rightCol.appendChild(noteInp);

    const estTotal = this.composerCart.reduce((s, it) => s + (Number(it.unitPrice || 0) * Number(it.qty || 0)), 0);
    const totalUnits = this.composerCart.reduce((s, it) => s + Number(it.qty || 0), 0);

    const sumRow = document.createElement('div');
    sumRow.style.cssText = 'display:flex; justify-content:space-between; align-items:center; font-size:14px; font-weight:700; margin-bottom:10px; padding:8px 10px; background:#eff6ff; border-radius:6px; color:#1e3a8a;';
    const sL = document.createElement('span'); sL.textContent = `預計總額（共 ${totalUnits} 件）`;
    const sR = document.createElement('span'); sR.textContent = AdminPos._fmtMoney(estTotal);
    sumRow.appendChild(sL); sumRow.appendChild(sR);
    rightCol.appendChild(sumRow);

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button'; submitBtn.id = 'btn-pos-order-composer-submit';
    submitBtn.className = 'btn btn-primary full-width';
    submitBtn.style.cssText = 'padding:11px; font-size:14.5px; font-weight:700;';
    submitBtn.disabled = this.composerCart.length === 0 || this.composerSubmitting;
    submitBtn.textContent = this.composerSubmitting
      ? '⏳ 建立預扣訂單中...'
      : `📌 建立預扣訂單（${this.composerPickupMethod}・${AdminPos._fmtMoney(estTotal)}）`;
    submitBtn.addEventListener('click', () => this.submitOrderComposer());
    rightCol.appendChild(submitBtn);

    grid.appendChild(rightCol);
    box.appendChild(grid);
    host.appendChild(box);
  },

  submitOrderComposer: async function() {
    if (this.composerSubmitting || this.composerCart.length === 0) return;
    const salesPerson = AdminPos._readSalespersonValue('pos-order-composer-salesperson');
    if (!salesPerson) { alert('請選擇或填寫開單負責人員！'); return; }

    const memberObj = this.composerMember;
    const customerName = memberObj ? memberObj.name : (this.composerPickupMethod === '門市自取' ? '門市留貨客戶' : '批發訂貨客戶');
    const estTotal = this.composerCart.reduce((s, it) => s + (Number(it.unitPrice || 0) * Number(it.qty || 0)), 0);

    if (!confirm(
      `確定建立【預扣訂單】？\n` +
      `• 取貨／出貨：${this.composerPickupMethod}\n` +
      `• 客戶：${customerName}${memberObj ? '（' + memberObj.tier + '）' : ''} ｜ 經手：${salesPerson}\n` +
      `• 品項：${this.composerCart.length} 項 ｜ 預計總額：${AdminPos._fmtMoney(estTotal)}\n\n` +
      `※ 建立後會立刻出現在下方清單，待出貨或客取時可直接點「轉銷」並開立光貿發票。`
    )) return;

    this.composerSubmitting = true;
    this._renderOrderComposer();

    try {
      const json = await AdminCore.apiPost('createWarehouseOrder', {
        orderSource: '訂單POS開單',
        pickupMethod: this.composerPickupMethod,
        allowPartialAlert: true,
        salesPerson: salesPerson,
        member_id: memberObj ? memberObj.member_id : '',
        matchKey: memberObj ? memberObj.matchKey : '',
        customerName: customerName,
        contactName: memberObj ? (memberObj.name || '') : '',
        note: String(this.composerNote || '').trim(),
        items: this.composerCart.map(it => ({
          productId: it.productId,
          qty: it.qty,
          unitPrice: it.unitPrice
        }))
      });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const d = json.data || {};
      const lines = [
        `✅ 預扣訂單已建立！單號：${d.order_id || ''}`,
        `• 狀態：${d.orderStatus || '待備貨'}（${d.pickupMethod || this.composerPickupMethod}）`,
        `• 預計總額：${AdminPos._fmtMoney(d.estimatedTotal ?? estTotal)}`
      ];
      if (d.isAlertOrder && Array.isArray(d.shortages) && d.shortages.length > 0) {
        lines.push('⚠️ 部分商品庫存不足已列入警戒待確認：' + d.shortages.map(s => `${s.id} 缺 ${s.shortageQty}`).join('、'));
      }
      alert(lines.join('\n'));

      this.composerCart = [];
      this.composerNote = '';
      this.composerSubmitting = false;
      await AdminPos.loadBootstrap();
    } catch (err) {
      alert('❌ 建立預扣訂單失敗：' + err.message);
      this.composerSubmitting = false;
      this._renderOrderComposer();
    }
  },

  _renderOrdersKpisAndAlert: function() {
    const row = document.getElementById('pos-orders-kpi-row');
    const banner = document.getElementById('pos-orders-alert-banner');
    if (!row) return;
    row.textContent = '';

    const k = AdminPos.kpis || { alertOrdersCount: 0, storePickupReadyCount: 0, pendingOrdersCount: 0 };
    const openOrders = (AdminPos.orders || []).filter(o => o.status !== '已轉銷售' && o.status !== '已取消');
    const supportCount = openOrders.filter(o => o.storeSupportCount > 0 && o.pickupStatus !== '已到門市待自取').length;
    const pickupReadyCount = k.storePickupReadyCount !== undefined
      ? Number(k.storePickupReadyCount)
      : openOrders.filter(o => o.pickupStatus === '已到門市待自取').length;

    const makeCard = (label, val, sub, extraClass, onClick) => {
      const box = document.createElement('div');
      box.className = 'pos-kpi-box' + (extraClass ? ' ' + extraClass : '');
      const l = document.createElement('div'); l.className = 'pos-kpi-label'; l.textContent = label;
      const v = document.createElement('div'); v.className = 'pos-kpi-val'; v.textContent = val;
      const s = document.createElement('div'); s.className = 'pos-kpi-sub'; s.textContent = sub;
      box.appendChild(l); box.appendChild(v); box.appendChild(s);
      if (typeof onClick === 'function') box.addEventListener('click', onClick);
      return box;
    };

    const jumpFilter = targetVal => {
      this.orderStatusFilter = targetVal;
      const sel = document.getElementById('pos-order-status-filter');
      if (sel) sel.value = targetVal;
      this._renderOrdersTable();
    };

    row.appendChild(makeCard('🚨 庫存警戒待確認', `${k.alertOrdersCount} 張`, k.alertOrdersCount > 0 ? '點擊篩選並確認' : '目前無警戒單', k.alertOrdersCount > 0 ? 'danger' : '', () => jumpFilter('ALERT_ONLY')));
    row.appendChild(makeCard('🟢 已到門市・待客自取', `${pickupReadyCount} 張`, pickupReadyCount > 0 ? '已鎖門市專區防誤賣' : '目前無待自取單', pickupReadyCount > 0 ? 'pickup' : '', () => jumpFilter('STORE_PICKUP_READY')));
    row.appendChild(makeCard('🟠 門市急調支援中', `${supportCount} 張`, supportCount > 0 ? '等待門市掃碼下架撥倉' : '目前無急調單', supportCount > 0 ? 'danger' : '', () => jumpFilter('SUPPORT_ONLY')));
    row.appendChild(makeCard('📦 全部待處理訂單', `${openOrders.length} 張`, '點擊檢視所有未結案訂單', 'wh-info', () => jumpFilter('OPEN_ALL')));

    if (banner) {
      banner.textContent = '';
      if (k.alertOrdersCount > 0 || supportCount > 0) {
        banner.style.display = 'flex';
        const msg = document.createElement('span');
        msg.textContent = `🚨 系統提醒：目前有 ${k.alertOrdersCount} 張庫存不足警戒單、${supportCount} 張待門市急調支援單，請優先處理！`;
        const grp = document.createElement('div');
        grp.className = 'toolbar-group'; grp.style.gap = '6px';

        if (supportCount > 0) {
          const bTr = document.createElement('button'); bTr.type = 'button'; bTr.className = 'btn btn-warning btn-xs';
          bTr.textContent = '🟠 前往門市急調支援';
          bTr.addEventListener('click', () => AdminCore.activateTab('tab-inv-transfer'));
          grp.appendChild(bTr);
        }
        if (k.alertOrdersCount > 0) {
          const bAl = document.createElement('button'); bAl.type = 'button'; bAl.className = 'btn btn-danger btn-xs';
          bAl.textContent = '只看警戒訂單';
          bAl.addEventListener('click', () => jumpFilter('ALERT_ONLY'));
          grp.appendChild(bAl);
        }
        banner.appendChild(msg); banner.appendChild(grp);
      } else {
        banner.style.display = 'none';
      }
    }
  },

  _renderOrdersTable: function() {
    const container = document.getElementById('pos-orders-cards-container');
    if (!container) return;
    container.textContent = '';

    const kw = String(this.orderSearch || '').trim().toLowerCase();
    const f = this.orderStatusFilter;
    const list = (AdminPos.orders || []).filter(o => {
      const isClosed = o.status === '已轉銷售' || o.status === '已取消';
      const isArrivedStore = !isClosed && o.pickupStatus === '已到門市待自取';

      if (f === 'OPEN_ALL' && isClosed) return false;
      if (f === 'STORE_PICKUP_READY' && !isArrivedStore) return false;
      if (f === 'STORE_PICKUP_ALL' && o.pickupMethod !== '門市自取') return false;
      if (f === 'ALERT_ONLY' && (isClosed || !o.isAlert)) return false;
      if (f === 'SUPPORT_ONLY' && (isClosed || !(o.storeSupportCount > 0) || isArrivedStore)) return false;
      if (f === '待備貨' && (isClosed || o.isAlert || o.storeSupportCount > 0 || isArrivedStore)) return false;
      if (f === '已轉銷售' && o.status !== '已轉銷售') return false;
      if (f === '已取消' && o.status !== '已取消') return false;

      if (kw) {
        const itemsText = (o.items || []).map(it => `${it.productId} ${it.name}`).join(' ').toLowerCase();
        const hit = String(o.order_id || '').toLowerCase().includes(kw) ||
          String(o.customerName || '').toLowerCase().includes(kw) ||
          String(o.matchKey || '').includes(kw) ||
          String(o.remittanceCode || '').includes(kw) || itemsText.includes(kw);
        if (!hit) return false;
      }
      return true;
    }).sort((a, b) => {
      const rank = x => {
        if (x.status === '已轉銷售' || x.status === '已取消') return 5;
        if (x.isAlert) return 0;
        if (x.pickupStatus === '已到門市待自取') return 1;
        if (x.storeSupportCount > 0) return 2;
        return 3;
      };
      return rank(a) - rank(b);
    });

    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-cell';
      empty.textContent = AdminPos.loaded ? '沒有符合條件的訂單紀錄' : '載入訂單中...';
      container.appendChild(empty);
      return;
    }

    list.forEach(ord => {
      const isClosed = ord.status === '已轉銷售' || ord.status === '已取消';
      const isArrivedStore = !isClosed && ord.pickupStatus === '已到門市待自取';
      const hasSupport = !isClosed && !isArrivedStore && ord.storeSupportCount > 0;
      const isStorePickup = ord.pickupMethod === '門市自取';

      const card = document.createElement('div');
      card.className = 'pos-order-card' + (
        !isClosed && ord.isAlert ? ' is-alert'
          : (isArrivedStore ? ' is-pickup-ready' : (hasSupport ? ' is-support' : ''))
      );

      const head = document.createElement('div'); head.className = 'pos-order-card-head';
      const info = document.createElement('div');

      const line1 = document.createElement('div');
      line1.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;';
      const idEl = document.createElement('strong'); idEl.style.fontSize = '14.5px'; idEl.textContent = ord.order_id;

      const stPill = document.createElement('span');
      stPill.className = 'pill ' + (
        ord.status === '已轉銷售' || isArrivedStore ? 'pill-ok'
          : (ord.status === '已取消' ? 'pill-off' : ((ord.isAlert || hasSupport) ? 'pill-wait' : 'pill-new'))
      );
      stPill.textContent = ord.status;

      const pickPill = document.createElement('span');
      pickPill.className = 'pill ' + (isStorePickup ? 'pos-pill-pickup' : 'pill-off');
      pickPill.textContent = (isStorePickup ? '🏪 ' : (ord.pickupMethod === '倉庫自取' ? '📦 ' : '🚚 ')) + (ord.pickupMethod || '宅配寄送');

      line1.appendChild(idEl); line1.appendChild(stPill); line1.appendChild(pickPill);

      if (ord.remittanceCode) {
        const remPill = document.createElement('span');
        remPill.className = 'pill pos-pill-remit';
        remPill.textContent = `💳 已報匯款後五碼：${ord.remittanceCode}`;
        line1.appendChild(remPill);
      }

      const srcPill = document.createElement('span'); srcPill.className = 'pill pill-off';
      srcPill.textContent = `${ord.source || '訂單'} ｜ ${ord.reserveStatus}`;
      line1.appendChild(srcPill);

      const line2 = document.createElement('div');
      line2.style.cssText = 'font-size:12.5px; color:#334155; margin-top:4px;';
      line2.textContent = `客戶：${ord.customerName}${ord.matchKey ? '（' + ord.matchKey + '）' : ''} ｜ 窗口：${ord.contactName || '-'} ｜ 銷售：${ord.salesPerson || '-'} ｜ ${ord.createdAt}`;

      const line3 = document.createElement('div');
      line3.style.cssText = 'font-size:12.5px; font-weight:700; color:#0f172a; margin-top:2px;';
      line3.textContent = `預計總額：${AdminPos._fmtMoney(ord.estimatedTotal)}${ord.note ? ' ｜ 備註：' + ord.note : ''}`;
      info.appendChild(line1); info.appendChild(line2); info.appendChild(line3);

      const actions = document.createElement('div');
      actions.className = 'toolbar-group'; actions.style.cssText = 'gap:6px; flex-wrap:wrap;';

      if (!isClosed) {
        if (isArrivedStore) {
          const bTake = document.createElement('button');
          bTake.type = 'button'; bTake.className = 'btn btn-success btn-xs';
          bTake.textContent = '🟢 門市客人已取貨（轉銷開票）';
          bTake.addEventListener('click', () => this.openConvertOrderModal(ord, 'STORE_PICKUP'));
          actions.appendChild(bTake);
        } else {
          if (hasSupport) {
            const bSup = document.createElement('button');
            bSup.type = 'button'; bSup.className = 'btn btn-warning btn-xs'; bSup.textContent = '🟠 處理門市急調';
            bSup.addEventListener('click', () => AdminCore.activateTab('tab-inv-transfer'));
            actions.appendChild(bSup);
          }

          if (!ord.isAlert) {
            const bSendStore = document.createElement('button');
            bSendStore.type = 'button';
            bSendStore.className = 'btn ' + (isStorePickup ? 'btn-primary' : 'btn-outline') + ' btn-xs';
            bSendStore.textContent = '🏪 備妥送往門市自取';
            bSendStore.addEventListener('click', () => this.markReadyForStorePickup(ord));
            actions.appendChild(bSendStore);
          }

          const bConv = document.createElement('button');
          bConv.type = 'button'; bConv.className = 'btn btn-success btn-xs'; bConv.textContent = '✅ 倉庫出貨轉銷';
          bConv.addEventListener('click', () => this.openConvertOrderModal(ord, 'WAREHOUSE'));

          const bAdj = document.createElement('button');
          bAdj.type = 'button'; bAdj.className = 'btn btn-info btn-xs'; bAdj.textContent = '✏️ 調整數量';
          bAdj.addEventListener('click', () => this.openAdjustOrderModal(ord));

          actions.appendChild(bConv); actions.appendChild(bAdj);
        }

        const bCan = document.createElement('button');
        bCan.type = 'button'; bCan.className = 'btn btn-danger btn-xs'; bCan.textContent = '✕ 取消釋放';
        bCan.addEventListener('click', () => this.cancelOrder(ord));
        actions.appendChild(bCan);
      } else if (ord.convertedAt) {
        const done = document.createElement('span');
        done.style.cssText = 'font-size:12px; color:#15803d; font-weight:600;';
        done.textContent = `${ord.pickupStatus || '已結案'}：${ord.convertedAt}`;
        actions.appendChild(done);
      }

      head.appendChild(info); head.appendChild(actions);
      card.appendChild(head);

      if (Array.isArray(ord.items) && ord.items.length > 0) {
        const itemsBox = document.createElement('div');
        itemsBox.className = 'pos-order-items-mini table-wrap';
        const tbl = document.createElement('table');
        const thead = document.createElement('thead');
        const hTr = document.createElement('tr');
        ['商品編號', '商品名稱', '🟦 倉庫儲位', '單價', '需求數', '預扣歸屬', '缺貨差額', '小計'].forEach(t => {
          const th = document.createElement('th'); th.textContent = t; hTr.appendChild(th);
        });
        thead.appendChild(hTr); tbl.appendChild(thead);

        const tbody = document.createElement('tbody');
        ord.items.forEach(it => {
          const tr = document.createElement('tr');
          const resvDesc = isArrivedStore
            ? `🟩門市自取專區 ${it.reservedQty || it.requestedQty}`
            : (it.stSupportQty > 0
                ? `🟦倉 ${it.whReservedQty || 0} ＋ 🟩急調 ${it.stSupportQty}`
                : `🟦倉 ${it.reservedQty || 0}`);
          const vals = [
            it.productId,
            it.name + (it.isSpecialPrice ? ' [🏷️特價]' : ''),
            it.whLocation ? `📍 ${it.whLocation}` : '未設儲位',
            AdminPos._fmtMoney(it.unitPrice),
            String(it.requestedQty),
            resvDesc,
            it.shortageQty > 0 ? `⚠️ 缺 ${it.shortageQty}` : '充足',
            AdminPos._fmtMoney(it.subtotal)
          ];
          vals.forEach((cVal, cIdx) => {
            const td = document.createElement('td');
            if (cIdx === 2) td.style.cssText = it.whLocation ? 'color:#1e3a8a; font-weight:700; white-space:nowrap;' : 'color:#94a3b8; font-size:11.5px;';
            if (cIdx === 6 && it.shortageQty > 0) td.style.cssText = 'color:#dc2626; font-weight:700;';
            if (cIdx === 5 && (it.stSupportQty > 0 || isArrivedStore)) {
              td.style.cssText = isArrivedStore ? 'color:#15803d; font-weight:700;' : 'color:#c2410c; font-weight:700;';
            }
            td.textContent = cVal;
            tr.appendChild(td);
          });
          tbody.appendChild(tr);
        });
        tbl.appendChild(tbody); itemsBox.appendChild(tbl);
        card.appendChild(itemsBox);
      }
      container.appendChild(card);
    });
  }
});
