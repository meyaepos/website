/**
 * 檔案路徑：/js/admin/pos/admin-pos-orders.js
 * 模組：POS「倉庫訂單與警戒確認（含門市自取交接與四層儲位）」＋ 獨立「銷售紀錄（門市／倉庫單查詢與作廢）」
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 獨立銷售紀錄分頁歸屬 pos 權限，讓一般門市／倉庫人員查詢與實名作廢沖銷，完全隔離超級管理員專屬「報表系統」
 * 3. 移交門市自取、客人取貨核銷、訂單取消、調單與作廢沖銷一律經 AdminCore.apiPost 驗證 Session，後端強制重算與鎖倉回補
 */
window.AdminPosOrders = Object.assign(window.AdminPosOrders || {}, {
  // 倉庫訂單篩選狀態
  orderStatusFilter: 'OPEN_ALL',
  orderSearch: '',

  // 獨立「銷售紀錄」分頁篩選狀態（涵蓋門市單與倉庫單）
  saleLocationFilter: 'ALL',  // 'ALL' | '門市' | '倉庫'
  saleChannelFilter: 'ALL',   // 'ALL' | 'STORE_POS' | 'WH_POS' | '倉庫訂單轉銷' | '換貨補單'
  salePaymentFilter: 'ALL',   // 'ALL' | '現金' | '匯款' | '刷卡'
  saleStatusFilter: 'ALL',    // 'ALL' | '正常' | '已作廢'
  saleSearch: '',

  convertingOrder: null,
  convertingMode: 'WAREHOUSE', // 'WAREHOUSE' | 'STORE_PICKUP'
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

  // ================= 1. 分頁：倉庫訂單與警戒確認 (`#pos-orders-root`) =================

  _renderOrdersScaffold: function() {
    const root = document.getElementById('pos-orders-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '倉庫訂單管理、警戒確認與門市自取交接';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '專責倉庫預扣訂單、門市急調支援、備妥送往門市自取專區（鎖倉防誤賣）、匯款後五碼對帳與出貨轉銷。';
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
    row.appendChild(makeCard('📦 全部待處理訂單', `${openOrders.length} 張`, '點擊檢視所有未結案倉庫訂單', 'wh-info', () => jumpFilter('OPEN_ALL')));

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
  },

  // ================= 2. 獨立新分頁：銷售紀錄 (`#pos-sales-root`・涵蓋門市單與倉庫單) =================

});
