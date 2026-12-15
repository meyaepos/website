// =========================================================================
// AdminCrm — 模組拆分檔 Part 4/4 (admin-crm-p4.js)
// 載入順序無關：自動合併至 window.AdminCrm
// =========================================================================
window.AdminCrm = Object.assign(window.AdminCrm || {}, {
  _buildCartColumn: function(member, cartItems) {
    const box = document.createElement('div');
    box.className = 'crm-panel-box';

    const title = document.createElement('div');
    title.className = 'crm-panel-title';
    const tSpan = document.createElement('span');
    tSpan.textContent = `🛒 公司專屬購物車（共 ${cartItems.length} 項商品）`;
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-outline btn-xs';
    clearBtn.textContent = '🧹 清空購物車';
    clearBtn.disabled = cartItems.length === 0;
    clearBtn.addEventListener('click', async () => {
      if (!confirm(`確定要清空「${member.name}」的專屬購物車嗎？`)) return;
      try {
        const json = await AdminCore.apiPost('clearMemberCart', { member_id: member.member_id });
        if (json.status !== 'success') throw new Error(json.message);
        this.activeDetail = json.data;
        this._renderCartWorkspace();
        this.loadOverview();
      } catch (err) {
        alert('❌ 清空失敗：' + err.message);
      }
    });
    title.appendChild(tSpan);
    title.appendChild(clearBtn);
    box.appendChild(title);

    const addBar = document.createElement('div');
    addBar.className = 'toolbar-group';
    addBar.style.cssText = 'margin-bottom:10px; gap:6px; align-items:flex-start; flex-wrap:wrap;';

    const acWrap = document.createElement('div');
    acWrap.className = 'crm-ac-wrap';
    const prodInp = document.createElement('input');
    prodInp.type = 'text';
    prodInp.className = 'input-ctrl full-width';
    prodInp.placeholder = '📷 刷入商品 QR Code 或輸入編號／品名加入...';
    const acList = document.createElement('div');
    acList.className = 'crm-ac-list';
    acWrap.appendChild(prodInp);
    acWrap.appendChild(acList);

    const qtyInp = document.createElement('input');
    qtyInp.type = 'number';
    qtyInp.className = 'input-ctrl';
    qtyInp.min = '1';
    qtyInp.value = '1';
    qtyInp.style.width = '68px';

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-primary';
    addBtn.textContent = '＋ 加入';

    const submitAddProduct = async rawVal => {
      const clean = String(rawVal || '').trim();
      if (!clean) return;
      const norm = this._normalizeCode(clean);
      const products = AdminState.products || [];
      const hit = products.find(p => this._normalizeCode(p.id) === norm) ||
        products.find(p => String(p.name || '').toLowerCase().includes(clean.toLowerCase()));
      if (!hit) { alert(`查無商品「${clean}」`); return; }
      const q = Math.max(1, parseInt(qtyInp.value, 10) || 1);
      prodInp.value = '';
      acList.classList.remove('open');
      await this._upsertCartItem(member.member_id, hit.id, 'add', q);
    };

    this._bindHybridScanInput(prodInp, val => submitAddProduct(val), val => {
      const q = String(val || '').trim().toLowerCase();
      acList.textContent = '';
      if (!q) { acList.classList.remove('open'); return; }
      const matches = (AdminState.products || []).filter(p =>
        String(p.id || '').toLowerCase().includes(q) || String(p.name || '').toLowerCase().includes(q)
      ).slice(0, 10);
      if (matches.length === 0) { acList.classList.remove('open'); return; }
      matches.forEach(p => {
        const row = document.createElement('div');
        row.className = 'crm-ac-item';
        row.textContent = `[${p.id}] ${p.name}（定價 $${Number(p.price || 0).toLocaleString()}）`;
        row.addEventListener('click', () => {
          prodInp.value = '';
          acList.classList.remove('open');
          this._upsertCartItem(member.member_id, p.id, 'add', Math.max(1, parseInt(qtyInp.value, 10) || 1));
        });
        acList.appendChild(row);
      });
      acList.classList.add('open');
    });
    addBtn.addEventListener('click', () => submitAddProduct(prodInp.value));

    addBar.appendChild(acWrap);
    addBar.appendChild(qtyInp);
    addBar.appendChild(addBtn);
    box.appendChild(addBar);

    const tWrap = document.createElement('div');
    tWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號 / 品名', '對標批價(可調)', '數量', '可用庫存', '小計', '刪'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    let totalAmount = 0;

    if (cartItems.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'empty-cell';
      td.textContent = '目前購物車為空（可刷碼加入或從右側歷史消費一鍵復購）';
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      cartItems.forEach(item => {
        totalAmount += Number(item.subtotal || 0);
        const tr = document.createElement('tr');

        const tdProd = document.createElement('td');
        const idEl = document.createElement('strong');
        idEl.textContent = item.productId;
        const nameEl = document.createElement('div');
        nameEl.style.cssText = 'font-size:12px; color:#475569;';
        nameEl.textContent = item.name;
        tdProd.appendChild(idEl);
        tdProd.appendChild(nameEl);

        const tdPrice = document.createElement('td');
        const pInp = document.createElement('input');
        pInp.type = 'number';
        pInp.min = '0';
        pInp.className = 'input-ctrl';
        pInp.style.width = '84px';
        pInp.value = String(item.unitPrice);
        pInp.addEventListener('change', () => {
          this._upsertCartItem(member.member_id, item.productId, 'set', item.qty, Math.max(0, Number(pInp.value) || 0));
        });
        tdPrice.appendChild(pInp);

        const tdQty = document.createElement('td');
        const qInp = document.createElement('input');
        qInp.type = 'number';
        qInp.min = '0';
        qInp.className = 'input-ctrl';
        qInp.style.width = '66px';
        qInp.value = String(item.qty);
        qInp.addEventListener('change', () => {
          this._upsertCartItem(member.member_id, item.productId, 'set', Math.max(0, Math.floor(Number(qInp.value) || 0)), item.unitPrice);
        });
        tdQty.appendChild(qInp);

        const tdStock = document.createElement('td');
        const stPill = document.createElement('span');
        stPill.className = 'pill ' + (item.isShortage ? 'pill-wait' : 'pill-ok');
        stPill.textContent = item.isShortage ? `⚠️ 可用 ${item.availableStock}（缺 ${item.shortageQty}）` : `充足 (${item.availableStock})`;
        tdStock.appendChild(stPill);

        const tdSub = document.createElement('td');
        tdSub.style.fontWeight = '700';
        tdSub.textContent = this._fmtMoney(item.subtotal);

        const tdDel = document.createElement('td');
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-danger btn-xs';
        delBtn.textContent = '✕';
        delBtn.addEventListener('click', () => this._upsertCartItem(member.member_id, item.productId, 'set', 0));
        tdDel.appendChild(delBtn);

        tr.appendChild(tdProd);
        tr.appendChild(tdPrice);
        tr.appendChild(tdQty);
        tr.appendChild(tdStock);
        tr.appendChild(tdSub);
        tr.appendChild(tdDel);
        tbody.appendChild(tr);
      });
    }

    tbl.appendChild(tbody);
    tWrap.appendChild(tbl);
    box.appendChild(tWrap);

    const checkoutBox = document.createElement('div');
    checkoutBox.style.cssText = 'margin-top:12px; padding:12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;';

    const metaGrid = document.createElement('div');
    metaGrid.style.cssText = 'display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:8px; margin-bottom:10px;';

    const cSel = document.createElement('select');
    cSel.id = 'crm-order-contact-select';
    cSel.className = 'input-ctrl';
    const contacts = Array.isArray(member.contacts) ? member.contacts : [];
    if (contacts.length === 0) {
      const opt = document.createElement('option');
      opt.value = member.name;
      opt.textContent = '下單窗口：' + member.name;
      cSel.appendChild(opt);
    } else {
      contacts.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c.name;
        opt.textContent = `窗口：${c.name}（${c.role || '採購'}）`;
        cSel.appendChild(opt);
      });
    }

    const sInp = document.createElement('input');
    sInp.type = 'text';
    sInp.id = 'crm-order-salesperson';
    sInp.className = 'input-ctrl';
    sInp.placeholder = '負責銷售人員姓名';

    const nInp = document.createElement('input');
    nInp.type = 'text';
    nInp.id = 'crm-order-note';
    nInp.className = 'input-ctrl';
    nInp.placeholder = '訂單備註（選填）';

    metaGrid.appendChild(cSel);
    metaGrid.appendChild(sInp);
    metaGrid.appendChild(nInp);
    checkoutBox.appendChild(metaGrid);

    const footRow = document.createElement('div');
    footRow.style.cssText = 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;';
    const totalStrong = document.createElement('strong');
    totalStrong.style.fontSize = '16px';
    totalStrong.textContent = `購物車預計總額：${this._fmtMoney(totalAmount)}`;

    const btnCheckout = document.createElement('button');
    btnCheckout.type = 'button';
    btnCheckout.id = 'btn-crm-checkout-order';
    btnCheckout.className = 'btn btn-success';
    btnCheckout.disabled = cartItems.length === 0;
    btnCheckout.textContent = '🚀 送出訂單轉入 POS（並清零購物車）';
    btnCheckout.addEventListener('click', () => this.checkoutCurrentMemberCart());

    footRow.appendChild(totalStrong);
    footRow.appendChild(btnCheckout);
    checkoutBox.appendChild(footRow);
    box.appendChild(checkoutBox);

    return box;
  },

  _buildHistoryColumn: function(member) {
    const box = document.createElement('div');
    box.className = 'crm-panel-box';

    const title = document.createElement('div');
    title.className = 'crm-panel-title';
    title.textContent = '📜 過往消費紀錄（點擊直接加入購物車復購）';
    box.appendChild(title);

    const arcBar = document.createElement('div');
    arcBar.className = 'toolbar-group';
    arcBar.style.cssText = 'margin-bottom:10px; gap:6px; flex-wrap:wrap;';

    const periodInp = document.createElement('input');
    periodInp.type = 'text';
    periodInp.className = 'input-ctrl';
    periodInp.style.width = '140px';
    periodInp.placeholder = '年月篩選（如 2026-05）';

    const btnQueryArc = document.createElement('button');
    btnQueryArc.type = 'button';
    btnQueryArc.className = 'btn btn-info btn-xs';
    btnQueryArc.textContent = '🗄️ 查詢 6 個月前歷史歸檔';
    btnQueryArc.addEventListener('click', async () => {
      btnQueryArc.disabled = true;
      btnQueryArc.textContent = '⏳ 查詢中...';
      try {
        const json = await AdminCore.apiPost('queryMemberArchiveHistory', {
          member_id: member.member_id,
          matchKey: member.matchKey,
          archivePeriod: periodInp.value.trim()
        });
        if (json.status !== 'success') throw new Error(json.message);
        const d = json.data || {};
        this.hasQueriedArchive = true;
        this.archiveHistoryRecords = Array.isArray(d.records) ? d.records : [];
        this.archiveScannedSources = Array.isArray(d.scannedSources) ? d.scannedSources : [];
        this._renderCartWorkspace();
      } catch (err) {
        alert('❌ 查詢歷史歸檔失敗：' + err.message);
      } finally {
        btnQueryArc.disabled = false;
        btnQueryArc.textContent = '🗄️ 查詢 6 個月前歷史歸檔';
      }
    });

    arcBar.appendChild(periodInp);
    arcBar.appendChild(btnQueryArc);
    box.appendChild(arcBar);

    const records = this.hasQueriedArchive
      ? this.archiveHistoryRecords
      : (Array.isArray(this.activeDetail.recentHistory) ? this.activeDetail.recentHistory : []);

    if (records.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-cell';
      empty.textContent = this.hasQueriedArchive ? '查無歷史歸檔紀錄' : '近 6 個月尚無消費紀錄';
      box.appendChild(empty);
      return box;
    }

    records.forEach(rec => {
      const card = document.createElement('div');
      card.className = 'crm-history-card';

      const cHead = document.createElement('div');
      cHead.className = 'crm-history-head';
      const info = document.createElement('div');
      const dTitle = document.createElement('strong');
      dTitle.style.fontSize = '13px';
      dTitle.textContent = `${rec.docId}（${rec.docType}）`;
      const dSub = document.createElement('div');
      dSub.style.cssText = 'font-size:11.5px; color:#64748b;';
      dSub.textContent = `${rec.date} ｜ ${rec.sourceLabel} ｜ ${this._fmtMoney(rec.totalAmount)}`;
      info.appendChild(dTitle);
      info.appendChild(dSub);

      const btnReaddAll = document.createElement('button');
      btnReaddAll.type = 'button';
      btnReaddAll.className = 'btn btn-success btn-xs';
      btnReaddAll.textContent = '🛒 整單加入購物車';
      btnReaddAll.addEventListener('click', () => this._readdItemsToCart(member.member_id, rec.items || []));

      cHead.appendChild(info);
      cHead.appendChild(btnReaddAll);
      card.appendChild(cHead);

      if (Array.isArray(rec.items) && rec.items.length > 0) {
        const itemsWrap = document.createElement('div');
        itemsWrap.className = 'crm-history-items';
        rec.items.forEach(it => {
          const line = document.createElement('div');
          line.className = 'crm-history-item-line';
          const left = document.createElement('span');
          left.textContent = `[${it.productId}] ${it.name} × ${it.qty}`;
          const btnOne = document.createElement('button');
          btnOne.type = 'button';
          btnOne.className = 'btn btn-outline btn-xs';
          btnOne.textContent = '＋ 復購';
          btnOne.addEventListener('click', () => this._readdItemsToCart(member.member_id, [{ productId: it.productId, qty: it.qty }]));
          line.appendChild(left);
          line.appendChild(btnOne);
          itemsWrap.appendChild(line);
        });
        card.appendChild(itemsWrap);
      }
      box.appendChild(card);
    });

    return box;
  },

  _upsertCartItem: async function(memberId, productId, mode, qty, customPrice) {
    try {
      const payload = { member_id: memberId, productId: productId, mode: mode, qty: qty };
      if (customPrice !== undefined) payload.customPrice = customPrice;
      const json = await AdminCore.apiPost('upsertMemberCartItem', payload);
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      this.activeDetail = json.data;
      this._renderCartWorkspace();
      this.loadOverview();
    } catch (err) {
      alert('❌ 更新購物車失敗：' + err.message);
    }
  },

  _readdItemsToCart: async function(memberId, items) {
    try {
      const json = await AdminCore.apiPost('readdHistoryToCart', {
        member_id: memberId,
        items: items.map(it => ({ productId: it.productId, qty: it.qty }))
      });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      this.activeDetail = json.data;
      this._renderCartWorkspace();
      this.loadOverview();
      const sum = (json.data && json.data.readdSummary) ? json.data.readdSummary : {};
      alert(`✅ 已將 ${sum.addedCount || 0} 項歷史商品依「現行對標批價」加入購物車！`);
    } catch (err) {
      alert('❌ 復購加入失敗：' + err.message);
    }
  },

  checkoutCurrentMemberCart: async function() {
    if (this.isSubmittingOrder || !this.activeDetail || !this.activeDetail.member) return;
    const member = this.activeDetail.member;
    if (!confirm(`確定要將「${member.name}」的購物車送出轉入 POS 訂單並清空購物車嗎？`)) return;

    this.isSubmittingOrder = true;
    const btn = document.getElementById('btn-crm-checkout-order');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 轉單處理中...'; }

    try {
      const json = await AdminCore.apiPost('checkoutMemberCart', {
        member_id: member.member_id,
        contactName: document.getElementById('crm-order-contact-select').value.trim(),
        salesPerson: document.getElementById('crm-order-salesperson').value.trim(),
        note: document.getElementById('crm-order-note').value.trim()
      });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const d = json.data || {};
      alert(`${d.buyerAlertMessage || '✅ 訂單已送出！'}\n• POS 單號：${d.order_id || ''}\n• 狀態：${d.orderStatus || ''}`);
      await this.loadMemberCartAndHistory(member.member_id);
      await this.loadOverview();
    } catch (err) {
      alert('❌ 送出訂單失敗：' + err.message);
    } finally {
      this.isSubmittingOrder = false;
      if (btn) { btn.disabled = false; btn.textContent = '🚀 送出訂單轉入 POS（並清零購物車）'; }
    }
  }
});
