// =========================================================================
// AdminPosOrders — 模組拆分檔 Part 2/3 (admin-pos-orders-p2.js)
// 載入順序無關：自動合併至 window.AdminPosOrders
// =========================================================================
window.AdminPosOrders = Object.assign(window.AdminPosOrders || {}, {
  _renderSalesScaffold: function() {
    const root = document.getElementById('pos-sales-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '銷售紀錄（門市 POS ＋ 倉庫 POS ＋ 訂單轉銷查詢與作廢）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '供門市與倉庫人員查詢過往成交單據、收款與發票資訊，並可直接執行實名作廢沖銷（自動回補原據點庫存，獨立於報表系統）。';
    titleWrap.appendChild(h3); titleWrap.appendChild(desc);

    const btnReload = document.createElement('button');
    btnReload.type = 'button'; btnReload.id = 'btn-pos-reload-sales'; btnReload.className = 'btn btn-primary';
    btnReload.textContent = '🔄 同步庫存與單據';
    btnReload.addEventListener('click', () => AdminPos.loadBootstrap());

    head.appendChild(titleWrap); head.appendChild(btnReload);
    root.appendChild(head);

    const invCard = document.createElement('div');
    invCard.id = 'pos-sales-invoice-summary-wrap';
    invCard.style.cssText = 'background:#f8fafc; border:1px solid #cbd5e1; border-radius:10px; padding:12px 14px; margin-bottom:12px;';

    const invHead = document.createElement('div');
    invHead.style.cssText = 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;';
    const invTitle = document.createElement('strong');
    invTitle.style.cssText = 'font-size:13.5px; color:#0f172a;';
    invTitle.textContent = '📊 光貿電子發票月統計（統編 A / 統編 B 完整金額總覽）';

    const invCtrl = document.createElement('div');
    invCtrl.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;';
    const ymInp = document.createElement('input');
    ymInp.type = 'month';
    ymInp.id = 'pos-inv-summary-month';
    ymInp.className = 'input-ctrl';
    ymInp.style.cssText = 'padding:4px 8px; font-size:12.5px;';
    const nowD = new Date();
    ymInp.value = `${nowD.getFullYear()}-${String(nowD.getMonth() + 1).padStart(2, '0')}`;
    ymInp.addEventListener('change', () => this.loadMonthlyInvoiceSummary(ymInp.value));

    const btnInvReload = document.createElement('button');
    btnInvReload.type = 'button';
    btnInvReload.className = 'btn btn-outline btn-xs';
    btnInvReload.textContent = '🔄 查詢當月發票額';
    btnInvReload.addEventListener('click', () => this.loadMonthlyInvoiceSummary(ymInp.value));

    invCtrl.appendChild(ymInp);
    invCtrl.appendChild(btnInvReload);
    invHead.appendChild(invTitle);
    invHead.appendChild(invCtrl);
    invCard.appendChild(invHead);

    const invBody = document.createElement('div');
    invBody.id = 'pos-inv-summary-body';
    invBody.style.cssText = 'display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:8px;';
    const invHint = document.createElement('div');
    invHint.style.cssText = 'font-size:12px; color:#64748b;';
    invHint.textContent = '點擊右側「🔄 查詢當月發票額」即可即時讀取統編 A / 統編 B 本月開立張數與含稅總金額。';
    invBody.appendChild(invHint);
    invCard.appendChild(invBody);
    root.appendChild(invCard);

    const kpiRow = document.createElement('div');
    kpiRow.id = 'pos-sales-kpi-row'; kpiRow.className = 'pos-kpi-row';
    root.appendChild(kpiRow);

    const sBar = document.createElement('div');
    sBar.className = 'toolbar-group';
    sBar.style.cssText = 'margin-bottom:12px; gap:8px; flex-wrap:wrap;';

    const sLocSel = document.createElement('select');
    sLocSel.id = 'pos-sale-loc-filter'; sLocSel.className = 'input-ctrl';
    [{ v: 'ALL', l: '全部據點（門市＋倉庫）' }, { v: '門市', l: '🟩 只看門市單' }, { v: '倉庫', l: '🟦 只看倉庫單' }].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l; sLocSel.appendChild(opt);
    });
    sLocSel.addEventListener('change', () => { this.saleLocationFilter = sLocSel.value; this._renderSalesTable(); });

    const sChanSel = document.createElement('select');
    sChanSel.id = 'pos-sale-chan-filter'; sChanSel.className = 'input-ctrl';
    [
      { v: 'ALL', l: '全部銷售管道' },
      { v: 'STORE_POS', l: '🟩 門市 POS' },
      { v: 'WH_POS', l: '🟦 倉庫 POS' },
      { v: '倉庫訂單轉銷', l: '📦 倉庫訂單轉銷' },
      { v: '換貨補單', l: '🔄 換貨補單' }
    ].forEach(c => {
      const opt = document.createElement('option'); opt.value = c.v; opt.textContent = c.l; sChanSel.appendChild(opt);
    });
    sChanSel.addEventListener('change', () => { this.saleChannelFilter = sChanSel.value; this._renderSalesTable(); });

    const sPaySel = document.createElement('select'); sPaySel.className = 'input-ctrl';
    ['ALL', '現金', '匯款', '刷卡'].forEach(p => {
      const opt = document.createElement('option'); opt.value = p; opt.textContent = p === 'ALL' ? '全部收款方式' : p; sPaySel.appendChild(opt);
    });
    sPaySel.addEventListener('change', () => { this.salePaymentFilter = sPaySel.value; this._renderSalesTable(); });

    const sStatSel = document.createElement('select');
    sStatSel.id = 'pos-sale-status-filter'; sStatSel.className = 'input-ctrl';
    [{ v: 'ALL', l: '全部單據狀態' }, { v: '正常', l: '✅ 只看正常成交' }, { v: '已作廢', l: '🚫 只看已作廢沖銷' }].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l; sStatSel.appendChild(opt);
    });
    sStatSel.addEventListener('change', () => { this.saleStatusFilter = sStatSel.value; this._renderSalesTable(); });

    const sSearchInp = document.createElement('input');
    sSearchInp.type = 'text'; sSearchInp.className = 'input-ctrl'; sSearchInp.style.minWidth = '230px';
    sSearchInp.placeholder = '搜尋單號、客戶、統編、經手人或商品...';
    sSearchInp.addEventListener('input', () => { this.saleSearch = sSearchInp.value; this._renderSalesTable(); });

    const countPill = document.createElement('span');
    countPill.id = 'pos-sales-count-pill';
    countPill.className = 'pill pill-off';
    countPill.textContent = '0 筆';

    sBar.appendChild(sLocSel); sBar.appendChild(sChanSel); sBar.appendChild(sPaySel);
    sBar.appendChild(sStatSel); sBar.appendChild(sSearchInp); sBar.appendChild(countPill);
    root.appendChild(sBar);

    const sWrap = document.createElement('div'); sWrap.className = 'table-wrap';
    const sTbl = document.createElement('table');
    const sHead = document.createElement('thead');
    const shTr = document.createElement('tr');
    ['成交時間 / 單號', '據點 / 管道 / 客戶', '經手 / 收款 / 發票', '成交明細摘要', '實收 / 折扣', '狀態 / 作廢操作'].forEach(txt => {
      const th = document.createElement('th'); th.textContent = txt; shTr.appendChild(th);
    });
    sHead.appendChild(shTr); sTbl.appendChild(sHead);
    const sBody = document.createElement('tbody'); sBody.id = 'pos-sales-tbody'; sTbl.appendChild(sBody);
    sWrap.appendChild(sTbl);
    root.appendChild(sWrap);
  },

  loadMonthlyInvoiceSummary: async function(yearMonth) {
    const body = document.getElementById('pos-inv-summary-body');
    if (!body) return;
    const ym = String(yearMonth || document.getElementById('pos-inv-summary-month')?.value || '').trim();
    body.textContent = '';
    const loading = document.createElement('div');
    loading.style.cssText = 'font-size:12px; color:#64748b;';
    loading.textContent = '⏳ 正在讀取光貿電子發票月統計...';
    body.appendChild(loading);

    try {
      const json = await AdminCore.apiPost('getInvoiceMonthlySummary', { yearMonth: ym });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message || '讀取失敗');
      }
      const d = json.data || {};
      const comps = Array.isArray(d.companies) ? d.companies : [];
      body.textContent = '';

      comps.forEach(c => {
        const card = document.createElement('div');
        card.style.cssText = 'background:#fff; border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px;';
        const title = document.createElement('div');
        title.style.cssText = 'font-size:12.5px; font-weight:700; color:#1e293b;';
        title.textContent = `🏢 ${c.name || ('統編 ' + c.code)}${c.maskedTaxId ? '（' + c.maskedTaxId + '）' : '（未設定）'}`;

        const amt = document.createElement('div');
        amt.style.cssText = 'font-size:18px; font-weight:800; color:#0f766e; margin:4px 0;';
        amt.textContent = AdminPos._fmtMoney(c.totalAmount || 0);

        const sub = document.createElement('div');
        sub.style.cssText = 'font-size:11.5px; color:#475569; line-height:1.5;';
        sub.textContent = `有效 ${c.issuedCount || 0} 張（三聯 ${c.b2bCount || 0} / 二聯 ${c.b2cCount || 0} / 雲端 ${c.cloudCount || 0}）｜未稅 ${AdminPos._fmtMoney(c.salesAmount || 0)}・稅額 ${AdminPos._fmtMoney(c.taxAmount || 0)}` +
          (c.voidedCount > 0 ? `｜已作廢 ${c.voidedCount} 張（${AdminPos._fmtMoney(c.voidedAmount || 0)}）` : '');

        card.appendChild(title); card.appendChild(amt); card.appendChild(sub);
        body.appendChild(card);
      });

      const totalCard = document.createElement('div');
      totalCard.style.cssText = 'background:#ecfdf5; border:1px solid #a7f3d0; border-radius:8px; padding:10px 12px;';
      const tTitle = document.createElement('div');
      tTitle.style.cssText = 'font-size:12.5px; font-weight:700; color:#065f46;';
      tTitle.textContent = `🧾 ${d.month || ym} 雙公司合計`;
      const tAmt = document.createElement('div');
      tAmt.style.cssText = 'font-size:18px; font-weight:800; color:#047857; margin:4px 0;';
      tAmt.textContent = AdminPos._fmtMoney(d.grandTotalAmount || 0);
      const tSub = document.createElement('div');
      tSub.style.cssText = 'font-size:11.5px; color:#065f46;';
      tSub.textContent = `共開立 ${d.grandIssuedCount || 0} 張有效電子發票（資料來源：電子發票紀錄）`;
      totalCard.appendChild(tTitle); totalCard.appendChild(tAmt); totalCard.appendChild(tSub);
      body.appendChild(totalCard);
    } catch (err) {
      body.textContent = '';
      const errEl = document.createElement('div');
      errEl.style.cssText = 'font-size:12px; color:#b45309;';
      errEl.textContent = '⚠️ 尚未讀取到發票月統計：' + err.message;
      body.appendChild(errEl);
    }
  },

  _renderSalesKpis: function() {
    const row = document.getElementById('pos-sales-kpi-row');
    if (!row) return;
    row.textContent = '';

    const sales = AdminPos.sales || [];
    const todayStr = new Date().toISOString().slice(0, 10);
    let todayStCnt = 0, todayWhCnt = 0, pendingPayCnt = 0, voidCnt = 0;

    sales.forEach(s => {
      if (s.docStatus === '已作廢') { voidCnt++; return; }
      if (s.paymentStatus === '待對帳') pendingPayCnt++;
      if (String(s.createdAt || '').indexOf(todayStr) === 0) {
        if (s.location === '門市') todayStCnt++;
        else todayWhCnt++;
      }
    });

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

    const setFilter = (loc, stat) => {
      this.saleLocationFilter = loc;
      this.saleStatusFilter = stat;
      const lSel = document.getElementById('pos-sale-loc-filter'); if (lSel) lSel.value = loc;
      const sSel = document.getElementById('pos-sale-status-filter'); if (sSel) sSel.value = stat;
      this._renderSalesTable();
    };

    row.appendChild(makeCard('🟩 今日門市成交', `${todayStCnt} 筆`, '點擊只看門市銷售單', 'pickup', () => setFilter('門市', '正常')));
    row.appendChild(makeCard('🟦 今日倉庫成交', `${todayWhCnt} 筆`, '含倉庫 POS 與訂單轉銷', 'wh-info', () => setFilter('倉庫', '正常')));
    row.appendChild(makeCard('⏳ 待對帳單據', `${pendingPayCnt} 筆`, '近 150 筆內未結清匯款單', '', () => setFilter('ALL', '正常')));
    row.appendChild(makeCard('🚫 已作廢沖銷', `${voidCnt} 筆`, '點擊檢視作廢紀錄與原因', voidCnt > 0 ? 'danger' : '', () => setFilter('ALL', '已作廢')));
  },

  _renderSalesTable: function() {
    const tbody = document.getElementById('pos-sales-tbody');
    const countPill = document.getElementById('pos-sales-count-pill');
    if (!tbody) return;
    tbody.textContent = '';

    const kw = String(this.saleSearch || '').trim().toLowerCase();
    const list = (AdminPos.sales || []).filter(s => {
      if (this.saleLocationFilter !== 'ALL' && (s.location || '倉庫') !== this.saleLocationFilter) return false;
      if (!this._matchChannelFilter(s.channel, this.saleChannelFilter)) return false;
      if (this.salePaymentFilter !== 'ALL' && s.paymentMethod !== this.salePaymentFilter) return false;
      if (this.saleStatusFilter !== 'ALL' && (s.docStatus || '正常') !== this.saleStatusFilter) return false;
      if (kw) {
        const itemsText = (s.items || []).map(it => `${it.productId} ${it.name}`).join(' ').toLowerCase();
        const hit = String(s.sale_id || '').toLowerCase().includes(kw) ||
          String(s.relatedOrderId || '').toLowerCase().includes(kw) ||
          String(s.customerName || '').toLowerCase().includes(kw) ||
          String(s.matchKey || '').toLowerCase().includes(kw) ||
          String(s.salesPerson || '').toLowerCase().includes(kw) || itemsText.includes(kw);
        if (!hit) return false;
      }
      return true;
    });

    if (countPill) countPill.textContent = `符合 ${list.length} 筆`;

    if (list.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6; td.className = 'empty-cell';
      td.textContent = AdminPos.loaded ? '尚無符合條件之銷售紀錄' : '載入銷售紀錄中...';
      tr.appendChild(td); tbody.appendChild(tr);
      return;
    }

    list.forEach(s => {
      const tr = document.createElement('tr');
      const chLabel = this._normalizeChannelDisplay(s.channel);
      const isStore = s.location === '門市';

      const tdTime = document.createElement('td');
      const idEl = document.createElement('strong'); idEl.textContent = s.sale_id;
      const tEl = document.createElement('div'); tEl.style.cssText = 'font-size:11.5px; color:#64748b;'; tEl.textContent = s.createdAt;
      tdTime.appendChild(idEl); tdTime.appendChild(tEl);

      const tdCust = document.createElement('td');
      const locChip = document.createElement('span');
      locChip.className = isStore ? 'pos-loc-chip-st' : 'pos-loc-chip-wh';
      locChip.textContent = isStore ? '🟩 門市' : '🟦 倉庫';
      const chPill = document.createElement('span');
      chPill.className = 'pill ' + (chLabel === '門市 POS' ? 'pill-ok' : (chLabel === '倉庫訂單轉銷' ? 'pill-new' : 'pill-ready'));
      chPill.style.marginLeft = '4px';
      chPill.textContent = chLabel;
      const cDiv = document.createElement('div'); cDiv.style.cssText = 'font-size:12.5px; font-weight:600; margin-top:3px;';
      cDiv.textContent = s.customerName + (s.relatedOrderId ? `（原單 ${s.relatedOrderId}）` : '');
      tdCust.appendChild(locChip); tdCust.appendChild(chPill); tdCust.appendChild(cDiv);

      const tdPay = document.createElement('td');
      const spDiv = document.createElement('div'); spDiv.textContent = `經手：${s.salesPerson}`;
      const pmDiv = document.createElement('div'); pmDiv.style.cssText = 'font-size:12px; color:#2563eb;';
      pmDiv.textContent = `${s.paymentMethod}（${s.paymentStatus}）${s.paymentNote ? '｜' + s.paymentNote : ''}`;
      const invDiv = document.createElement('div'); invDiv.style.cssText = 'font-size:11.5px; color:#64748b;';
      const invExtra = s.invoiceTaxId ? `統編:${s.invoiceTaxId}` : (s.carrierCode ? s.carrierCode : (s.carrierType || ''));
      invDiv.textContent = `發票：${s.invoiceType || '二聯式'}${invExtra ? '・' + invExtra : ''} [${s.invoiceStatus || '未開立'}]`;
      tdPay.appendChild(spDiv); tdPay.appendChild(pmDiv); tdPay.appendChild(invDiv);

      const tdItems = document.createElement('td');
      tdItems.style.cssText = 'font-size:12px; color:#334155; max-width:260px;';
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
      if ((s.docStatus || '正常') === '正常') {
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

  // ================= 3. 門市自取交接、取消與作廢作業 =================

  markReadyForStorePickup: async function(ord) {
    if (AdminPos.isSubmitting) return;
    const msg = [
      `確定將訂單 [${ord.order_id}]（${ord.customerName}）備妥送往「🟩 門市自取專區」嗎？`,
      `• 系統將把本單庫存由「🟦 倉庫」移轉並鎖定為「🟩 門市預扣」`,
      `• 門市 POS 絕無法誤賣此袋預訂商品`,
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
    const loc = sale.location || '倉庫';
    const reason = prompt(`⚠️ 確定作廢銷售單 [${sale.sale_id}]（實收 ${AdminPos._fmtMoney(sale.netTotal)}）並回補至【${loc}】實體庫存？\n請務必填寫作廢／退貨原因：`);
    if (reason === null) return;
    if (!reason.trim()) { alert('請填寫作廢或退貨原因以便留存稽核紀錄！'); return; }
    try {
      const json = await AdminCore.apiPost('voidSaleRecord', { sale_id: sale.sale_id, reason: reason.trim() });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      alert('✅ ' + (json.message || `銷售單已作廢並回補至【${loc}】庫存`));
      await AdminPos.loadBootstrap();
    } catch (err) {
      alert('❌ 作廢失敗：' + err.message);
    }
  },

  // ================= 4. 訂單轉銷／門市自取核銷彈窗與調單彈窗 =================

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

    const issuerSel = document.createElement('select'); issuerSel.id = 'pos-conv-issuer'; issuerSel.className = 'input-ctrl';
    [{ v: 'A', l: '統編 A（預設）' }, { v: 'B', l: '統編 B' }].forEach(c => {
      const o = document.createElement('option'); o.value = c.v; o.textContent = c.l; issuerSel.appendChild(o);
    });

    const invTypeSel = document.createElement('select'); invTypeSel.id = 'pos-conv-inv-type'; invTypeSel.className = 'input-ctrl';
    ['三聯式', '二聯式', '免開發票'].forEach(v => { const o = document.createElement('option'); o.value = v; o.textContent = v; invTypeSel.appendChild(o); });

    const invTaxInp = document.createElement('input'); invTaxInp.type = 'text'; invTaxInp.maxLength = 8; invTaxInp.id = 'pos-conv-inv-tax'; invTaxInp.className = 'input-ctrl';
    invTaxInp.placeholder = '買受方 8 碼統編（填滿自動轉三聯）';
    invTaxInp.addEventListener('input', () => {
      const clean = invTaxInp.value.replace(/\D/g, '').slice(0, 8);
      if (invTaxInp.value !== clean) invTaxInp.value = clean;
    });

    const carrierTypeSel = document.createElement('select'); carrierTypeSel.id = 'pos-conv-carrier-type'; carrierTypeSel.className = 'input-ctrl';
    ['紙本', '手機條碼', '自然人憑證', '光貿會員', '愛心碼'].forEach(c => {
      const o = document.createElement('option'); o.value = c; o.textContent = '載具：' + c; carrierTypeSel.appendChild(o);
    });

    const carrierCodeInp = document.createElement('input'); carrierCodeInp.type = 'text'; carrierCodeInp.maxLength = 64; carrierCodeInp.id = 'pos-conv-carrier-code'; carrierCodeInp.className = 'input-ctrl';
    carrierCodeInp.placeholder = '選填：手機條碼 /ABC1234 或愛心碼';

    const pNoteInp = document.createElement('input'); pNoteInp.type = 'text'; pNoteInp.id = 'pos-conv-pay-note'; pNoteInp.className = 'input-ctrl';
    const noteInp = document.createElement('input'); noteInp.type = 'text'; noteInp.id = 'pos-conv-note'; noteInp.className = 'input-ctrl';

    grid.appendChild(makeField('負責經手人員 *', AdminPos._buildSalespersonSelect('pos-conv-salesperson')));
    grid.appendChild(makeField('收款方式 *', pmSel));
    grid.appendChild(makeField('收款狀態', psSel));
    grid.appendChild(makeField('整筆折扣方式（特價品不併用）', dmSel));
    grid.appendChild(makeField('折扣數值（金額或折數%）', dValInp));
    grid.appendChild(makeField('開立發票單位（光貿 A/B）', issuerSel));
    grid.appendChild(makeField('電子發票類型', invTypeSel));
    grid.appendChild(makeField('買受方統編（選填）', invTaxInp));
    grid.appendChild(makeField('二聯載具類型', carrierTypeSel));
    grid.appendChild(makeField('載具編號／愛心碼', carrierCodeInp));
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
    const issuerEl = document.getElementById('pos-conv-issuer');
    if (issuerEl) issuerEl.value = 'A';
    document.getElementById('pos-conv-inv-type').value = isTaxId ? '三聯式' : '二聯式';
    document.getElementById('pos-conv-inv-tax').value = isTaxId ? ord.matchKey : '';
    const ctEl = document.getElementById('pos-conv-carrier-type');
    if (ctEl) ctEl.value = '紙本';
    const ccEl = document.getElementById('pos-conv-carrier-code');
    if (ccEl) ccEl.value = '';
    document.getElementById('pos-conv-pay-note').value = ord.remittanceCode ? (`匯款後五碼:${ord.remittanceCode}`) : '';
    document.getElementById('pos-conv-note').value = ord.note || '';

    this._refreshConvertPreview();
    document.getElementById('pos-convert-modal').classList.add('open');
  },

});
