/**
 * 檔案路徑：/js/admin/pos/admin-pos-orders.js
 * 模組：POS 倉庫訂單（含門市急調連動 ＋ 倉庫下單門市自取交接 ＋ 匯款後五碼顯示）、正式銷售單稽核與轉銷／調單彈窗
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 移交門市自取、客人取貨核銷、訂單取消、調單與作廢沖銷一律經 AdminCore.apiPost 驗證 Session
 * 3. 轉銷與取貨核銷彈窗之整筆折扣、特價品防重折與發票格式由後端 POS_DB.gs 強制重算驗證
 */
window.AdminPosOrders = {
  ordersSubTab: 'orders',
  orderStatusFilter: 'OPEN_ALL',
  orderSearch: '',
  saleChannelFilter: 'ALL',
  salePaymentFilter: 'ALL',
  saleSearch: '',

  convertingOrder: null,
  convertingMode: 'WAREHOUSE', // 'WAREHOUSE' | 'STORE_PICKUP'
  adjustingOrder: null,
  adjustingDraftItems: [],

  init: function() {
    this._ensureExtraStyles();
    this._renderOrdersScaffold();
    this._ensureConvertModal();
    this._ensureAdjustModal();
  },

  resetState: function() {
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
    this._renderOrdersKpisAndAlert();
    this._renderOrdersTable();
    this._renderSalesTable();
  },

  _ensureExtraStyles: function() {
    if (document.getElementById('meya-pos-orders-extra-style')) return;
    const style = document.createElement('style');
    style.id = 'meya-pos-orders-extra-style';
    style.textContent = `
      .pos-order-card.is-pickup-ready { border-color:#86efac; background:#f0fdf4; }
      .pos-kpi-box.pickup { background:#f0fdf4; border-color:#86efac; cursor:pointer; }
      .pos-pill-pickup { background:#dcfce7; color:#15803d; border:1px solid #86efac; }
      .pos-pill-remit { background:#eff6ff; color:#1d4ed8; border:1px solid #93c5fd; }
    `;
    document.head.appendChild(style);
  },

  _renderOrdersScaffold: function() {
    const root = document.getElementById('pos-orders-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '倉庫訂單管理、門市自取交接與正式銷售單稽核';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '支援倉庫預扣、門市急調支援、備妥送往門市自取專區（防誤賣）、匯款後五碼對帳與實名作廢沖銷。';
    titleWrap.appendChild(h3); titleWrap.appendChild(desc);

    const tools = document.createElement('div');
    tools.className = 'toolbar-group';
    tools.style.gap = '8px';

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

    tools.appendChild(btnInit); tools.appendChild(btnReload);
    head.appendChild(titleWrap); head.appendChild(tools);
    root.appendChild(head);

    const kpiRow = document.createElement('div');
    kpiRow.id = 'pos-orders-kpi-row'; kpiRow.className = 'pos-kpi-row';
    root.appendChild(kpiRow);

    const alertBanner = document.createElement('div');
    alertBanner.id = 'pos-orders-alert-banner'; alertBanner.className = 'pos-alert-banner';
    alertBanner.style.display = 'none';
    root.appendChild(alertBanner);

    const subTabs = document.createElement('div'); subTabs.className = 'pos-subtabs';

    const btnTabOrders = document.createElement('button');
    btnTabOrders.type = 'button'; btnTabOrders.id = 'btn-pos-sub-orders'; btnTabOrders.className = 'pos-subtab-btn active';
    btnTabOrders.textContent = '📦 倉庫訂單與門市自取交接';
    btnTabOrders.addEventListener('click', () => this._switchOrdersSubTab('orders'));

    const btnTabSales = document.createElement('button');
    btnTabSales.type = 'button'; btnTabSales.id = 'btn-pos-sub-sales'; btnTabSales.className = 'pos-subtab-btn';
    btnTabSales.textContent = '🧾 正式銷售單紀錄（散客／轉銷／直銷）';
    btnTabSales.addEventListener('click', () => this._switchOrdersSubTab('sales'));

    subTabs.appendChild(btnTabOrders); subTabs.appendChild(btnTabSales);
    root.appendChild(subTabs);

    // 面板 A：倉庫訂單
    const panelOrders = document.createElement('div');
    panelOrders.id = 'pos-panel-orders-list';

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
    oSearchInp.type = 'text'; oSearchInp.className = 'input-ctrl'; oSearchInp.style.minWidth = '240px';
    oSearchInp.placeholder = '搜尋訂單編號、客戶、統編、匯款後五碼或商品...';
    oSearchInp.addEventListener('input', () => { this.orderSearch = oSearchInp.value; this._renderOrdersTable(); });

    oBar.appendChild(oStatusSel); oBar.appendChild(oSearchInp);
    panelOrders.appendChild(oBar);

    const ordersContainer = document.createElement('div');
    ordersContainer.id = 'pos-orders-cards-container';
    panelOrders.appendChild(ordersContainer);
    root.appendChild(panelOrders);

    // 面板 B：正式銷售單
    const panelSales = document.createElement('div');
    panelSales.id = 'pos-panel-sales-list';
    panelSales.style.display = 'none';

    const sBar = document.createElement('div');
    sBar.className = 'toolbar-group';
    sBar.style.cssText = 'margin-bottom:12px; gap:8px; flex-wrap:wrap;';

    const sChanSel = document.createElement('select'); sChanSel.className = 'input-ctrl';
    ['ALL', '現場散客', '倉庫訂單轉銷', '倉庫直接銷售', '換貨補單'].forEach(c => {
      const opt = document.createElement('option'); opt.value = c; opt.textContent = c === 'ALL' ? '全部銷售管道' : c; sChanSel.appendChild(opt);
    });
    sChanSel.addEventListener('change', () => { this.saleChannelFilter = sChanSel.value; this._renderSalesTable(); });

    const sPaySel = document.createElement('select'); sPaySel.className = 'input-ctrl';
    ['ALL', '現金', '匯款', '刷卡'].forEach(p => {
      const opt = document.createElement('option'); opt.value = p; opt.textContent = p === 'ALL' ? '全部收款方式' : p; sPaySel.appendChild(opt);
    });
    sPaySel.addEventListener('change', () => { this.salePaymentFilter = sPaySel.value; this._renderSalesTable(); });

    const sSearchInp = document.createElement('input');
    sSearchInp.type = 'text'; sSearchInp.className = 'input-ctrl'; sSearchInp.style.minWidth = '220px';
    sSearchInp.placeholder = '搜尋銷售單號、客戶、人員或商品...';
    sSearchInp.addEventListener('input', () => { this.saleSearch = sSearchInp.value; this._renderSalesTable(); });

    sBar.appendChild(sChanSel); sBar.appendChild(sPaySel); sBar.appendChild(sSearchInp);
    panelSales.appendChild(sBar);

    const sWrap = document.createElement('div'); sWrap.className = 'table-wrap';
    const sTbl = document.createElement('table');
    const sHead = document.createElement('thead');
    const shTr = document.createElement('tr');
    ['成交時間 / 單號', '管道 / 據點 / 客戶', '銷售 / 收款 / 發票', '成交明細摘要', '實收 / 折扣', '狀態 / 稽核'].forEach(txt => {
      const th = document.createElement('th'); th.textContent = txt; shTr.appendChild(th);
    });
    sHead.appendChild(shTr); sTbl.appendChild(sHead);
    const sBody = document.createElement('tbody'); sBody.id = 'pos-sales-tbody'; sTbl.appendChild(sBody);
    sWrap.appendChild(sTbl); panelSales.appendChild(sWrap);
    root.appendChild(panelSales);
  },

  _switchOrdersSubTab: function(tab) {
    this.ordersSubTab = tab;
    const isOrd = tab === 'orders';
    const pOrd = document.getElementById('pos-panel-orders-list');
    const pSal = document.getElementById('pos-panel-sales-list');
    const bOrd = document.getElementById('btn-pos-sub-orders');
    const bSal = document.getElementById('btn-pos-sub-sales');
    if (pOrd) pOrd.style.display = isOrd ? 'block' : 'none';
    if (pSal) pSal.style.display = isOrd ? 'none' : 'block';
    if (bOrd) bOrd.classList.toggle('active', isOrd);
    if (bSal) bSal.classList.toggle('active', !isOrd);
  },

  _renderOrdersKpisAndAlert: function() {
    const row = document.getElementById('pos-orders-kpi-row');
    const banner = document.getElementById('pos-orders-alert-banner');
    if (!row) return;
    row.textContent = '';

    const k = AdminPos.kpis || { alertOrdersCount: 0, storePickupReadyCount: 0, pendingOrdersCount: 0, todaySalesCount: 0, todayRevenue: 0 };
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
      this._switchOrdersSubTab('orders');
      this.orderStatusFilter = targetVal;
      const sel = document.getElementById('pos-order-status-filter');
      if (sel) sel.value = targetVal;
      this._renderOrdersTable();
    };

    row.appendChild(makeCard('🚨 庫存警戒待確認', `${k.alertOrdersCount} 張`, k.alertOrdersCount > 0 ? '點擊篩選並確認' : '目前無警戒單', k.alertOrdersCount > 0 ? 'danger' : '', () => jumpFilter('ALERT_ONLY')));
    row.appendChild(makeCard('🟢 已到門市・待客自取', `${pickupReadyCount} 張`, pickupReadyCount > 0 ? '已鎖門市專區防誤賣' : '目前無待自取單', pickupReadyCount > 0 ? 'pickup' : '', () => jumpFilter('STORE_PICKUP_READY')));
    row.appendChild(makeCard('🟠 門市急調支援中', `${supportCount} 張`, supportCount > 0 ? '等待門市掃碼下架撥倉' : '目前無急調單', supportCount > 0 ? 'danger' : '', () => jumpFilter('SUPPORT_ONLY')));
    row.appendChild(makeCard('💰 今日累計實收業績', AdminPos._fmtMoney(k.todayRevenue), `待處理 ${k.pendingOrdersCount} 單 ｜ 今日成交 ${k.todaySalesCount} 筆`, '', null));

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
      empty.textContent = AdminPos.loaded ? '沒有符合條件的倉庫訂單紀錄' : '載入倉庫訂單中...';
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
          bTake.textContent = '🟢 門市客人已取貨（核銷結案）';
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
        ['商品編號', '商品名稱', '單價', '需求數', '預扣歸屬', '缺貨差額', '小計'].forEach(t => {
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
            AdminPos._fmtMoney(it.unitPrice),
            String(it.requestedQty),
            resvDesc,
            it.shortageQty > 0 ? `⚠️ 缺 ${it.shortageQty}` : '充足',
            AdminPos._fmtMoney(it.subtotal)
          ];
          vals.forEach((cVal, cIdx) => {
            const td = document.createElement('td');
            if (cIdx === 5 && it.shortageQty > 0) td.style.cssText = 'color:#dc2626; font-weight:700;';
            if (cIdx === 4 && (it.stSupportQty > 0 || isArrivedStore)) {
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
  },

  _renderSalesTable: function() {
    const tbody = document.getElementById('pos-sales-tbody');
    if (!tbody) return;
    tbody.textContent = '';

    const kw = String(this.saleSearch || '').trim().toLowerCase();
    const list = (AdminPos.sales || []).filter(s => {
      if (this.saleChannelFilter !== 'ALL' && s.channel !== this.saleChannelFilter) return false;
      if (this.salePaymentFilter !== 'ALL' && s.paymentMethod !== this.salePaymentFilter) return false;
      if (kw) {
        const itemsText = (s.items || []).map(it => `${it.productId} ${it.name}`).join(' ').toLowerCase();
        const hit = String(s.sale_id || '').toLowerCase().includes(kw) ||
          String(s.customerName || '').toLowerCase().includes(kw) ||
          String(s.salesPerson || '').toLowerCase().includes(kw) || itemsText.includes(kw);
        if (!hit) return false;
      }
      return true;
    });

    if (list.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6; td.className = 'empty-cell'; td.textContent = '尚無符合條件之正式銷售單紀錄';
      tr.appendChild(td); tbody.appendChild(tr);
      return;
    }

    list.forEach(s => {
      const tr = document.createElement('tr');

      const tdTime = document.createElement('td');
      const idEl = document.createElement('strong'); idEl.textContent = s.sale_id;
      const tEl = document.createElement('div'); tEl.style.cssText = 'font-size:11.5px; color:#64748b;'; tEl.textContent = s.createdAt;
      tdTime.appendChild(idEl); tdTime.appendChild(tEl);

      const tdCust = document.createElement('td');
      const chPill = document.createElement('span');
      chPill.className = 'pill ' + (s.channel === '現場散客' ? 'pill-off' : (s.channel === '倉庫訂單轉銷' ? 'pill-new' : 'pill-ready'));
      chPill.textContent = s.channel;
      const locChip = document.createElement('span');
      locChip.className = s.location === '門市' ? 'pos-loc-chip-st' : 'pos-loc-chip-wh';
      locChip.style.marginLeft = '4px';
      locChip.textContent = s.location === '門市' ? '🟩門市' : '🟦倉庫';
      const cDiv = document.createElement('div'); cDiv.style.cssText = 'font-size:12.5px; font-weight:600; margin-top:3px;';
      cDiv.textContent = s.customerName + (s.relatedOrderId ? `（原單 ${s.relatedOrderId}）` : '');
      tdCust.appendChild(chPill); tdCust.appendChild(locChip); tdCust.appendChild(cDiv);

      const tdPay = document.createElement('td');
      const spDiv = document.createElement('div'); spDiv.textContent = `銷售：${s.salesPerson}`;
      const pmDiv = document.createElement('div'); pmDiv.style.cssText = 'font-size:12px; color:#2563eb;';
      pmDiv.textContent = `${s.paymentMethod}（${s.paymentStatus}）${s.paymentNote ? '｜' + s.paymentNote : ''}`;
      const invDiv = document.createElement('div'); invDiv.style.cssText = 'font-size:11.5px; color:#64748b;';
      const invExtra = s.invoiceTaxId ? `統編:${s.invoiceTaxId}` : (s.carrierCode ? s.carrierCode : (s.carrierType || ''));
      invDiv.textContent = `發票：${s.invoiceType || '二聯式'}${invExtra ? '・' + invExtra : ''} [${s.invoiceStatus || '未開立'}]`;
      tdPay.appendChild(spDiv); tdPay.appendChild(pmDiv); tdPay.appendChild(invDiv);

      const tdItems = document.createElement('td');
      tdItems.style.cssText = 'font-size:12px; color:#334155; max-width:250px;';
      tdItems.textContent = (s.items || []).map(it => `[${it.productId}] ${it.name}${it.isSpecialPrice ? '(特)' : ''} ×${it.qty}`).join('、') || '—';

      const tdAmt = document.createElement('td');
      const netEl = document.createElement('strong'); netEl.textContent = AdminPos._fmtMoney(s.netTotal);
      tdAmt.appendChild(netEl);
      if (s.discountAmount > 0) {
        const disc = document.createElement('div'); disc.style.cssText = 'font-size:11px; color:#15803d;';
        const rateTxt = (s.discountMode === '整筆折數' && s.orderDiscountRate < 1) ? `${Math.round(s.orderDiscountRate * 100)}折 ` : '';
        disc.textContent = `${rateTxt}-${AdminPos._fmtMoney(s.discountAmount)}`;
        tdAmt.appendChild(disc);
      }

      const tdAct = document.createElement('td');
      if (s.docStatus === '正常') {
        const okPill = document.createElement('span'); okPill.className = 'pill pill-ok'; okPill.textContent = '正常成交'; okPill.style.marginRight = '6px';
        const voidBtn = document.createElement('button'); voidBtn.type = 'button'; voidBtn.className = 'btn btn-danger btn-xs'; voidBtn.textContent = '🚫 作廢沖銷';
        voidBtn.addEventListener('click', () => this.voidSale(s));
        tdAct.appendChild(okPill); tdAct.appendChild(voidBtn);
      } else {
        const vPill = document.createElement('span'); vPill.className = 'pill pill-wait'; vPill.textContent = s.docStatus || '已作廢';
        const vSub = document.createElement('div'); vSub.style.cssText = 'font-size:11px; color:#991b1b; margin-top:2px;'; vSub.textContent = s.voidReason || '';
        tdAct.appendChild(vPill); tdAct.appendChild(vSub);
      }

      tr.appendChild(tdTime); tr.appendChild(tdCust); tr.appendChild(tdPay);
      tr.appendChild(tdItems); tr.appendChild(tdAmt); tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });
  },

  markReadyForStorePickup: async function(ord) {
    if (AdminPos.isSubmitting) return;
    const msg = [
      `確定將訂單 [${ord.order_id}]（${ord.customerName}）備妥送往「🟩 門市自取專區」嗎？`,
      `• 系統將把本單庫存由「🟦 倉庫」移轉並鎖定為「🟩 門市預扣」`,
      `• 門市現場散客 POS 絕無法誤賣此袋預訂商品`,
      `• 客人可於會員頁看到狀態更新為「已到門市・待客自取」`
    ].join('\n');
    const note = prompt(msg + '\n交接備註（選填，例如袋號或擺放位置）：', '');
    if (note === null) return;

    AdminPos.isSubmitting = true;
    try {
      const json = await AdminCore.apiPost('markOrderReadyForStorePickup', {
        order_id: ord.order_id,
        note: note.trim()
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      alert('✅ ' + (json.message || '已送達門市自取專區並鎖定門市預扣！'));
      await AdminPos.loadBootstrap();
    } catch (err) {
      alert('❌ 移交門市自取失敗：' + err.message);
    } finally {
      AdminPos.isSubmitting = false;
    }
  },

  cancelOrder: async function(ord) {
    const releaseHint = ord.pickupStatus === '已到門市待自取' ? '門市自取專區預扣' : '已預扣庫存';
    const reason = prompt(`確定取消訂單 [${ord.order_id}] 並釋放${releaseHint}？取消原因（選填）：`);
    if (reason === null) return;
    try {
      const json = await AdminCore.apiPost('cancelWarehouseOrder', { order_id: ord.order_id, reason: reason });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      alert('✅ ' + (json.message || '訂單已取消並釋放預扣'));
      await AdminPos.loadBootstrap();
    } catch (err) {
      alert('❌ 取消失敗：' + err.message);
    }
  },

  voidSale: async function(sale) {
    const reason = prompt(`⚠️ 確定作廢銷售單 [${sale.sale_id}]（實收 ${AdminPos._fmtMoney(sale.netTotal)}）並回補至【${sale.location || '倉庫'}】實體庫存？\n請務必填寫作廢／退貨原因：`);
    if (reason === null) return;
    if (!reason.trim()) { alert('請填寫作廢或退貨原因以便留存稽核紀錄！'); return; }
    try {
      const json = await AdminCore.apiPost('voidSaleRecord', { sale_id: sale.sale_id, reason: reason.trim() });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      alert('✅ ' + (json.message || '銷售單已作廢並回補庫存'));
      await AdminPos.loadBootstrap();
    } catch (err) {
      alert('❌ 作廢失敗：' + err.message);
    }
  },

  // ================= 訂單轉銷／門市自取核銷彈窗與調單彈窗 =================

  _ensureConvertModal: function() {
    if (document.getElementById('pos-convert-modal')) return;
    const overlay = document.createElement('div');
    overlay.id = 'pos-convert-modal'; overlay.className = 'modal-overlay';

    const box = document.createElement('div');
    box.className = 'modal-box'; box.style.maxWidth = '580px';

    const head = document.createElement('div'); head.className = 'modal-head';
    const title = document.createElement('span'); title.id = 'pos-conv-modal-title';
    title.textContent = '✅ 倉庫訂單轉正式銷售單';
    const closeX = document.createElement('button'); closeX.type = 'button'; closeX.className = 'btn btn-icon-close'; closeX.textContent = '✕';
    closeX.addEventListener('click', () => overlay.classList.remove('open'));
    head.appendChild(title); head.appendChild(closeX);

    const body = document.createElement('div'); body.className = 'edit-modal-body'; body.style.padding = '16px 20px';

    const infoBox = document.createElement('div');
    infoBox.id = 'pos-conv-info';
    infoBox.style.cssText = 'background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; padding:10px 12px; font-size:13px; margin-bottom:12px; line-height:1.6;';
    body.appendChild(infoBox);

    const grid = document.createElement('div'); grid.className = 'edit-fields-grid';
    const makeField = (lblTxt, el, full) => {
      const w = document.createElement('div');
      w.className = 'edit-field-item' + (full ? ' full-span' : '');
      const l = document.createElement('label'); l.textContent = lblTxt;
      w.appendChild(l); w.appendChild(el);
      return w;
    };

    const pmSel = document.createElement('select'); pmSel.id = 'pos-conv-payment'; pmSel.className = 'input-ctrl';
    ['匯款', '現金', '刷卡'].forEach(v => { const o = document.createElement('option'); o.value = v; o.textContent = v; pmSel.appendChild(o); });

    const psSel = document.createElement('select'); psSel.id = 'pos-conv-pay-status'; psSel.className = 'input-ctrl';
    ['已結清', '待對帳'].forEach(v => { const o = document.createElement('option'); o.value = v; o.textContent = v; psSel.appendChild(o); });

    const dmSel = document.createElement('select'); dmSel.id = 'pos-conv-disc-mode'; dmSel.className = 'input-ctrl';
    [{ v: 'AMOUNT', l: '整筆折讓金額 ($)' }, { v: 'RATE', l: '整筆折數 (%，例 85)' }].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l; dmSel.appendChild(opt);
    });

    const dValInp = document.createElement('input'); dValInp.type = 'number'; dValInp.min = '0'; dValInp.id = 'pos-conv-disc-val'; dValInp.className = 'input-ctrl'; dValInp.value = '0';
    dmSel.addEventListener('change', () => {
      dValInp.value = dmSel.value === 'RATE' ? '100' : '0';
      this._refreshConvertPreview();
    });
    dValInp.addEventListener('input', () => this._refreshConvertPreview());

    const invTypeSel = document.createElement('select'); invTypeSel.id = 'pos-conv-inv-type'; invTypeSel.className = 'input-ctrl';
    ['三聯式', '二聯式', '免開發票'].forEach(v => { const o = document.createElement('option'); o.value = v; o.textContent = v; invTypeSel.appendChild(o); });

    const invTaxInp = document.createElement('input'); invTaxInp.type = 'text'; invTaxInp.maxLength = 8; invTaxInp.id = 'pos-conv-inv-tax'; invTaxInp.className = 'input-ctrl'; invTaxInp.placeholder = '三聯式 8 碼統編';

    const pNoteInp = document.createElement('input'); pNoteInp.type = 'text'; pNoteInp.id = 'pos-conv-pay-note'; pNoteInp.className = 'input-ctrl';
    const noteInp = document.createElement('input'); noteInp.type = 'text'; noteInp.id = 'pos-conv-note'; noteInp.className = 'input-ctrl';

    grid.appendChild(makeField('負責經手人員 *', AdminPos._buildSalespersonSelect('pos-conv-salesperson')));
    grid.appendChild(makeField('收款方式 *', pmSel));
    grid.appendChild(makeField('收款狀態', psSel));
    grid.appendChild(makeField('整筆折扣方式（特價品不併用）', dmSel));
    grid.appendChild(makeField('折扣數值（金額或折數%）', dValInp));
    grid.appendChild(makeField('電子發票類型', invTypeSel));
    grid.appendChild(makeField('發票統編（選填）', invTaxInp));
    grid.appendChild(makeField('收款備註（匯款後五碼 / 卡號）', pNoteInp, true));
    grid.appendChild(makeField('出貨／自取備註', noteInp, true));
    body.appendChild(grid);

    const previewLine = document.createElement('div');
    previewLine.id = 'pos-conv-preview';
    previewLine.style.cssText = 'margin-top:12px; padding:10px 12px; background:#f0fdf4; border:1px solid #bbf7d0; border-radius:6px; font-size:13.5px; font-weight:700; color:#166534;';
    body.appendChild(previewLine);

    const foot = document.createElement('div'); foot.className = 'modal-foot';
    const tools = document.createElement('div'); tools.className = 'toolbar-group';
    const btnCan = document.createElement('button'); btnCan.type = 'button'; btnCan.className = 'btn btn-outline'; btnCan.textContent = '取消';
    btnCan.addEventListener('click', () => overlay.classList.remove('open'));
    const btnOk = document.createElement('button'); btnOk.type = 'button'; btnOk.id = 'btn-pos-confirm-convert'; btnOk.className = 'btn btn-success'; btnOk.textContent = '🚀 確認核銷結案';
    btnOk.addEventListener('click', () => this.confirmConvertOrderToSale());
    tools.appendChild(btnCan); tools.appendChild(btnOk);
    foot.appendChild(document.createElement('span')); foot.appendChild(tools);

    box.appendChild(head); box.appendChild(body); box.appendChild(foot);
    overlay.appendChild(box); document.body.appendChild(overlay);
  },

  _refreshConvertPreview: function() {
    const el = document.getElementById('pos-conv-preview');
    if (!el || !this.convertingOrder) return;
    const dm = document.getElementById('pos-conv-disc-mode')?.value || 'AMOUNT';
    const dv = Number(document.getElementById('pos-conv-disc-val')?.value || 0);
    const items = (this.convertingOrder.items || []).map(it => ({
      isSpecialPrice: Boolean(it.isSpecialPrice), unitPrice: Number(it.unitPrice || 0), qty: Number(it.requestedQty || 0)
    }));
    const fin = AdminPos._calcFinancialSummary(items, dm, dm === 'RATE' ? dv : 100, dm === 'AMOUNT' ? dv : 0);
    el.textContent = `試算實收：${AdminPos._fmtMoney(fin.netTotal)}（原小計 ${AdminPos._fmtMoney(fin.grossTotal)}` +
      (fin.specialSubtotal > 0 ? `・含特價不折 ${AdminPos._fmtMoney(fin.specialSubtotal)}` : '') +
      (fin.discountAmount > 0 ? `・整筆折 -${AdminPos._fmtMoney(fin.discountAmount)}` : '') + '）';
  },

  openConvertOrderModal: function(ord, mode) {
    this.convertingOrder = ord;
    this.convertingMode = (mode === 'STORE_PICKUP' || ord.pickupStatus === '已到門市待自取') ? 'STORE_PICKUP' : 'WAREHOUSE';
    const isStore = this.convertingMode === 'STORE_PICKUP';

    const titleEl = document.getElementById('pos-conv-modal-title');
    if (titleEl) {
      titleEl.textContent = isStore
        ? '🟢 門市客人自取核銷結案（扣門市專區庫存）'
        : '✅ 倉庫訂單轉正式銷售單（核銷預扣並扣倉庫實體）';
    }

    const infoEl = document.getElementById('pos-conv-info');
    if (infoEl) {
      infoEl.textContent = `訂單編號：${ord.order_id} ｜ 客戶：${ord.customerName} ｜ 預計總額：${AdminPos._fmtMoney(ord.estimatedTotal)}` +
        (isStore ? ' ｜ 🟩 將核銷門市自取專區預扣，若現場收「現金」將自動計入當日門市零用金日誌'
          : (ord.storeSupportCount > 0 ? ' ｜ 🟠 注意：本單曾觸發門市急調，請確認已完成調撥入倉再轉銷' : ''));
    }

    const btnOk = document.getElementById('btn-pos-confirm-convert');
    if (btnOk) btnOk.textContent = isStore ? '🟢 確認客人已取貨並結案' : '🚀 確認轉正式銷售單並出貨';

    const spSel = document.getElementById('pos-conv-salesperson');
    const spCustom = document.getElementById('pos-conv-salesperson-custom');
    if (spSel && ord.salesPerson && ord.salesPerson !== '官網自助下單') {
      if (Array.from(spSel.options).some(o => o.value === ord.salesPerson)) {
        spSel.value = ord.salesPerson;
        if (spCustom) spCustom.style.display = 'none';
      } else {
        spSel.value = '__CUSTOM__';
        if (spCustom) { spCustom.style.display = 'block'; spCustom.value = ord.salesPerson; }
      }
    }

    const pmSel = document.getElementById('pos-conv-payment');
    if (pmSel) pmSel.value = ord.remittanceCode ? '匯款' : (isStore ? '現金' : '匯款');

    document.getElementById('pos-conv-disc-mode').value = 'AMOUNT';
    document.getElementById('pos-conv-disc-val').value = '0';
    const isTaxId = /^\d{8}$/.test(String(ord.matchKey || ''));
    document.getElementById('pos-conv-inv-type').value = isTaxId ? '三聯式' : '二聯式';
    document.getElementById('pos-conv-inv-tax').value = isTaxId ? ord.matchKey : '';
    document.getElementById('pos-conv-pay-note').value = ord.remittanceCode ? (`匯款後五碼:${ord.remittanceCode}`) : '';
    document.getElementById('pos-conv-note').value = ord.note || '';

    this._refreshConvertPreview();
    document.getElementById('pos-convert-modal').classList.add('open');
  },

  confirmConvertOrderToSale: async function() {
    if (!this.convertingOrder || AdminPos.isSubmitting) return;
    const salesPerson = AdminPos._readSalespersonValue('pos-conv-salesperson');
    if (!salesPerson) { alert('請選擇或輸入負責經手人員！'); return; }

    const discMode = document.getElementById('pos-conv-disc-mode').value;
    const discVal = Number(document.getElementById('pos-conv-disc-val').value || 0);
    const invType = document.getElementById('pos-conv-inv-type').value;
    const invTax = document.getElementById('pos-conv-inv-tax').value.replace(/\D/g, '').slice(0, 8);
    if (invType === '三聯式' && invTax && invTax.length !== 8) {
      alert('三聯式發票統一編號須為 8 碼數字！');
      return;
    }

    const isStore = this.convertingMode === 'STORE_PICKUP';
    const actionName = isStore ? 'completeStorePickupOrder' : 'convertOrderToSale';

    AdminPos.isSubmitting = true;
    const btn = document.getElementById('btn-pos-confirm-convert');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 核銷結案中...'; }

    try {
      const json = await AdminCore.apiPost(actionName, {
        order_id: this.convertingOrder.order_id,
        salesPerson: salesPerson,
        paymentMethod: document.getElementById('pos-conv-payment').value,
        paymentStatus: document.getElementById('pos-conv-pay-status').value,
        orderDiscountMode: discMode,
        orderDiscountRate: discMode === 'RATE' ? (discVal / 100) : 1,
        discountAmount: discMode === 'AMOUNT' ? discVal : 0,
        invoiceType: invType,
        invoiceTaxId: invTax,
        paymentNote: document.getElementById('pos-conv-pay-note').value.trim(),
        note: document.getElementById('pos-conv-note').value.trim()
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      const d = json.data || {};
      alert(`✅ ${isStore ? '門市客人取貨結案完成' : '訂單已轉為正式銷售單'}！\n• 銷售單號：${d.sale_id || ''}（核銷據點：${d.location || (isStore ? '門市' : '倉庫')}）\n• 實收：${AdminPos._fmtMoney(d.netTotal || 0)}${d.tierUpgrade ? `\n🎉 會員自動升級為【${d.tierUpgrade}】！` : ''}`);
      document.getElementById('pos-convert-modal').classList.remove('open');
      await AdminPos.loadBootstrap();
    } catch (err) {
      alert('❌ 核銷結案失敗：' + err.message);
    } finally {
      AdminPos.isSubmitting = false;
      if (btn) btn.disabled = false;
    }
  },

  _ensureAdjustModal: function() {
    if (document.getElementById('pos-adjust-modal')) return;
    const overlay = document.createElement('div');
    overlay.id = 'pos-adjust-modal'; overlay.className = 'modal-overlay';

    const box = document.createElement('div');
    box.className = 'modal-box edit-modal-box'; box.style.maxWidth = '720px';

    const head = document.createElement('div'); head.className = 'modal-head';
    const title = document.createElement('span'); title.id = 'pos-adj-title'; title.textContent = '✏️ 調整倉庫訂單數量與重算預扣';
    const closeX = document.createElement('button'); closeX.type = 'button'; closeX.className = 'btn btn-icon-close'; closeX.textContent = '✕';
    closeX.addEventListener('click', () => overlay.classList.remove('open'));
    head.appendChild(title); head.appendChild(closeX);

    const body = document.createElement('div'); body.className = 'edit-modal-body'; body.style.padding = '18px 20px';
    const listWrap = document.createElement('div'); listWrap.id = 'pos-adj-items-wrap';
    body.appendChild(listWrap);

    const optRow = document.createElement('div'); optRow.style.cssText = 'margin-top:12px; display:flex; flex-direction:column; gap:8px;';
    const chkLbl = document.createElement('label'); chkLbl.className = 'checkbox-label';
    const chkPartial = document.createElement('input'); chkPartial.type = 'checkbox'; chkPartial.id = 'pos-adj-allow-partial';
    chkLbl.appendChild(chkPartial);
    chkLbl.appendChild(document.createTextNode('允許部分缺貨仍保留為「⚠️ 警戒待確認」（取消勾選則要求總庫存充足）'));

    const noteInp = document.createElement('input'); noteInp.type = 'text'; noteInp.id = 'pos-adj-note'; noteInp.className = 'input-ctrl full-width';
    noteInp.placeholder = '更新訂單備註（例：已與客戶確認調整數量）';
    optRow.appendChild(chkLbl); optRow.appendChild(noteInp);
    body.appendChild(optRow);

    const foot = document.createElement('div'); foot.className = 'modal-foot';
    const tools = document.createElement('div'); tools.className = 'toolbar-group';
    const btnCan = document.createElement('button'); btnCan.type = 'button'; btnCan.className = 'btn btn-outline'; btnCan.textContent = '取消';
    btnCan.addEventListener('click', () => overlay.classList.remove('open'));
    const btnSave = document.createElement('button'); btnSave.type = 'button'; btnSave.id = 'btn-pos-save-adjust'; btnSave.className = 'btn btn-primary'; btnSave.textContent = '💾 確認調整並重算預扣';
    btnSave.addEventListener('click', () => this.saveAdjustedOrder());
    tools.appendChild(btnCan); tools.appendChild(btnSave);
    foot.appendChild(document.createElement('span')); foot.appendChild(tools);

    box.appendChild(head); box.appendChild(body); box.appendChild(foot);
    overlay.appendChild(box); document.body.appendChild(overlay);
  },

  openAdjustOrderModal: function(ord) {
    this.adjustingOrder = ord;
    this.adjustingDraftItems = (ord.items || []).map(it => ({
      productId: it.productId, name: it.name, unitPrice: Number(it.unitPrice) || 0,
      qty: Number(it.requestedQty) || 1, reservedQty: Number(it.reservedQty) || 0
    }));
    const title = document.getElementById('pos-adj-title');
    if (title) title.textContent = `✏️ 調整訂單明細與預扣：[${ord.order_id}] ${ord.customerName}`;
    document.getElementById('pos-adj-note').value = ord.note || '';
    document.getElementById('pos-adj-allow-partial').checked = false;
    this._renderAdjustItemsTable();
    document.getElementById('pos-adjust-modal').classList.add('open');
  },

  _renderAdjustItemsTable: function() {
    const wrap = document.getElementById('pos-adj-items-wrap');
    if (!wrap) return;
    wrap.textContent = '';

    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號', '商品名稱', '原已預扣', '全館可配上限', '調整數量', '單價', '刪'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; hTr.appendChild(th);
    });
    thead.appendChild(hTr); tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    this.adjustingDraftItems.forEach((it, idx) => {
      const prod = AdminPos.productsByNormId[AdminPos._normalizeCode(it.productId)];
      const maxCap = (prod ? Number(prod.available || 0) : 0) + (Number(it.reservedQty) || 0);
      const tr = document.createElement('tr');

      const tdId = document.createElement('td'); tdId.textContent = it.productId;
      const tdName = document.createElement('td'); tdName.textContent = it.name;
      const tdResv = document.createElement('td'); tdResv.textContent = String(it.reservedQty);
      const tdMax = document.createElement('td');
      tdMax.style.fontWeight = '700'; tdMax.style.color = maxCap >= it.qty ? '#15803d' : '#dc2626';
      tdMax.textContent = `${maxCap} 件`;

      const tdQty = document.createElement('td');
      const qInp = document.createElement('input'); qInp.type = 'number'; qInp.min = '1'; qInp.className = 'input-ctrl'; qInp.style.width = '72px'; qInp.value = String(it.qty);
      qInp.addEventListener('change', () => { it.qty = Math.max(1, Math.floor(Number(qInp.value) || 1)); this._renderAdjustItemsTable(); });
      tdQty.appendChild(qInp);

      const tdPrice = document.createElement('td');
      const pInp = document.createElement('input'); pInp.type = 'number'; pInp.min = '0'; pInp.className = 'input-ctrl'; pInp.style.width = '84px'; pInp.value = String(it.unitPrice);
      pInp.addEventListener('change', () => { it.unitPrice = Math.max(0, Number(pInp.value) || 0); });
      tdPrice.appendChild(pInp);

      const tdDel = document.createElement('td');
      const rmBtn = document.createElement('button'); rmBtn.type = 'button'; rmBtn.className = 'btn btn-danger btn-xs'; rmBtn.textContent = '✕';
      rmBtn.disabled = this.adjustingDraftItems.length <= 1;
      rmBtn.addEventListener('click', () => { this.adjustingDraftItems.splice(idx, 1); this._renderAdjustItemsTable(); });
      tdDel.appendChild(rmBtn);

      tr.appendChild(tdId); tr.appendChild(tdName); tr.appendChild(tdResv); tr.appendChild(tdMax);
      tr.appendChild(tdQty); tr.appendChild(tdPrice); tr.appendChild(tdDel);
      tbody.appendChild(tr);
    });
    tbl.appendChild(tbody); wrap.appendChild(tbl);
  },

  saveAdjustedOrder: async function() {
    if (!this.adjustingOrder || AdminPos.isSubmitting) return;
    AdminPos.isSubmitting = true;
    const btn = document.getElementById('btn-pos-save-adjust');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 重算預扣中...'; }

    try {
      const json = await AdminCore.apiPost('adjustWarehouseOrder', {
        order_id: this.adjustingOrder.order_id,
        allowPartialAlert: Boolean(document.getElementById('pos-adj-allow-partial').checked),
        note: document.getElementById('pos-adj-note').value.trim(),
        items: this.adjustingDraftItems.map(it => ({ productId: it.productId, qty: it.qty, unitPrice: it.unitPrice }))
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      alert('✅ ' + (json.message || '訂單數量與預扣已更新'));
      document.getElementById('pos-adjust-modal').classList.remove('open');
      await AdminPos.loadBootstrap();
    } catch (err) {
      alert('❌ 調整訂單失敗：' + err.message);
    } finally {
      AdminPos.isSubmitting = false;
      if (btn) { btn.disabled = false; btn.textContent = '💾 確認調整並重算預扣'; }
    }
  }
};
