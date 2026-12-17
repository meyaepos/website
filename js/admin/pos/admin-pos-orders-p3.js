// =========================================================================
// AdminPosOrders — 模組拆分檔 Part 3/3 (admin-pos-orders-p3.js)
// 載入順序無關：自動合併至 window.AdminPosOrders
// =========================================================================
window.AdminPosOrders = Object.assign(window.AdminPosOrders || {}, {
  confirmConvertOrderToSale: async function() {
    if (!this.convertingOrder || AdminPos.isSubmitting) return;
    const salesPerson = AdminPos._readSalespersonValue('pos-conv-salesperson');
    if (!salesPerson) { alert('請選擇或輸入負責經手人員！'); return; }

    const discMode = document.getElementById('pos-conv-disc-mode').value;
    const discVal = Number(document.getElementById('pos-conv-disc-val').value || 0);
    const issuerCode = document.getElementById('pos-conv-issuer')?.value || 'A';
    const invTypeRaw = document.getElementById('pos-conv-inv-type').value;
    const invTax = document.getElementById('pos-conv-inv-tax').value.replace(/\D/g, '').slice(0, 8);
    const invType = (invTypeRaw !== '免開發票' && invTax.length === 8) ? '三聯式' : invTypeRaw;
    const carrierType = document.getElementById('pos-conv-carrier-type')?.value || '紙本';
    const carrierCode = String(document.getElementById('pos-conv-carrier-code')?.value || '').trim().toUpperCase().slice(0, 64);

    if (invType !== '免開發票' && invTax && invTax.length !== 8) {
      alert('買受方統一編號必須為 8 碼數字（若不需統編請留空）！');
      return;
    }
    if (invType === '三聯式' && invTax.length !== 8) {
      alert('三聯式發票統一編號須為 8 碼數字！');
      return;
    }
    if (invType === '二聯式' && carrierType === '手機條碼' && carrierCode && !/^\/[0-9A-Z.\-+]{7}$/.test(carrierCode)) {
      alert('手機條碼載具格式須為「/」開頭加上 7 碼英數符號（例如 /ABC1234）！');
      return;
    }

    const isStore = this.convertingMode === 'STORE_PICKUP';
    const actionName = isStore ? 'completeStorePickupOrder' : 'convertOrderToSale';
    const ordSnapshot = this.convertingOrder;

    AdminPos.isSubmitting = true;
    const btn = document.getElementById('btn-pos-confirm-convert');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 核銷結案中...'; }

    try {
      const json = await AdminCore.apiPost(actionName, {
        order_id: ordSnapshot.order_id,
        salesPerson: salesPerson,
        paymentMethod: document.getElementById('pos-conv-payment').value,
        paymentStatus: document.getElementById('pos-conv-pay-status').value,
        orderDiscountMode: discMode,
        orderDiscountRate: discMode === 'RATE' ? (discVal / 100) : 1,
        discountAmount: discMode === 'AMOUNT' ? discVal : 0,
        issuerCode: issuerCode,
        invoiceType: invType,
        invoiceTaxId: invTax,
        carrierType: carrierType,
        carrierCode: carrierCode,
        paymentNote: document.getElementById('pos-conv-pay-note').value.trim(),
        note: document.getElementById('pos-conv-note').value.trim()
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      const d = json.data || {};

      let invoiceMsg = '';
      if (invType !== '免開發票' && d.sale_id) {
        if (btn) btn.textContent = '⏳ 正在開立光貿電子發票...';
        try {
          const invJson = await AdminCore.apiPost('issueEInvoice', {
            orderId: d.sale_id,
            issuerCode: issuerCode,
            invoiceType: invType,
            invoiceTaxId: invTax,
            buyerName: ordSnapshot.customerName || '消費者',
            carrierType: carrierType,
            carrierCode: carrierCode,
            netTotal: d.netTotal || 0,
            note: document.getElementById('pos-conv-note').value.trim(),
            items: (ordSnapshot.items || []).map(it => ({
              name: it.name || it.productId,
              qty: Number(it.requestedQty || it.qty || 1),
              unitPrice: Number(it.unitPrice || 0),
              unit: it.unit || '件'
            }))
          });
          if (invJson.status === 'success' && invJson.data && invJson.data.invoiceNumber) {
            const iv = invJson.data;
            invoiceMsg = `\n🧾 光貿發票已開立（${iv.issuerName || ('統編 ' + issuerCode)}）：${iv.invoiceNumber}` +
              (iv.randomNumber ? `（隨機碼 ${iv.randomNumber}）` : '') +
              (iv.isCloudInvoice ? '｜雲端發票' : '');
          } else {
            invoiceMsg = `\n⚠️ 訂單已轉銷成功，但發票尚未開立：${invJson.message || '請確認 GAS 指令碼屬性與字軌設定'}`;
          }
        } catch (invErr) {
          invoiceMsg = `\n⚠️ 訂單已轉銷成功，但發票尚未開立：${invErr.message}`;
        }
      }

      alert(
        `✅ ${isStore ? '門市客人取貨結案完成' : '訂單已轉為正式銷售單'}！\n` +
        `• 銷售單號：${d.sale_id || ''}（核銷據點：${d.location || (isStore ? '門市' : '倉庫')}）\n` +
        `• 實收：${AdminPos._fmtMoney(d.netTotal || 0)}` +
        invoiceMsg +
        (d.tierUpgrade ? `\n🎉 會員自動升級為【${d.tierUpgrade}】！` : '')
      );
      document.getElementById('pos-convert-modal').classList.remove('open');
      await AdminPos.loadBootstrap();
      if (typeof this.loadMonthlyInvoiceSummary === 'function') this.loadMonthlyInvoiceSummary();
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
});
