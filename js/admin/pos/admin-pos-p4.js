// =========================================================================
// AdminPos — 模組拆分檔 Part 4/4 (admin-pos-p4.js)
// 載入順序無關：自動合併至 window.AdminPos
// 升級：結帳後自動開立光貿電子發票（支援統編 A/B 切換＋所有結帳可填買受統編）
// =========================================================================
window.AdminPos = Object.assign(window.AdminPos || {}, {
  submitDirectSale: async function(mode) {
    if (this.isSubmitting) return;
    const isRetail = mode === 'retail';
    const cart = isRetail ? this.retailCart : this.directCart;
    if (cart.length === 0) return;

    const location = isRetail ? '門市' : '倉庫';
    const channelLabel = isRetail ? '門市 POS' : '倉庫 POS';
    const salesPerson = this._readSalespersonValue(isRetail ? 'pos-retail-salesperson' : 'pos-direct-salesperson');
    if (!salesPerson) { alert('請選擇或填寫負責人員！'); return; }

    const issuerCode = (isRetail ? this.retailIssuerCode : this.directIssuerCode) || 'A';
    const rawTaxId = String((isRetail ? this.retailInvoiceTaxId : this.directInvoiceTaxId) || '').replace(/\D/g, '');
    const invoiceTypeRaw = isRetail ? this.retailInvoiceType : this.directInvoiceType;
    const invoiceType = (invoiceTypeRaw !== '免開發票' && rawTaxId.length === 8) ? '三聯式' : invoiceTypeRaw;
    const invoiceTaxId = rawTaxId;
    const carrierType = isRetail ? this.retailCarrierType : this.directCarrierType;
    const carrierCode = isRetail ? this.retailCarrierCode : this.directCarrierCode;

    if (invoiceType !== '免開發票' && invoiceTaxId && invoiceTaxId.length !== 8) {
      alert('買受方統一編號必須為 8 碼數字（若不需統編請留空）！');
      return;
    }
    if (invoiceType === '三聯式' && invoiceTaxId.length !== 8) {
      alert('三聯式發票統一編號必須為 8 碼數字！');
      return;
    }
    if (invoiceType === '二聯式' && carrierType === '手機條碼' && carrierCode && !/^\/[0-9A-Z.\-+]{7}$/.test(carrierCode)) {
      alert('手機條碼載具格式須為「/」開頭加上 7 碼英數符號（例如 /ABC1234）！');
      return;
    }

    const memberObj = isRetail ? this.retailMember : this.directMember;
    const paymentMethod = isRetail ? this.retailPayment : this.directPayment;
    const paymentStatus = isRetail ? '已結清' : this.directPaymentStatus;
    const discMode = isRetail ? this.retailDiscountMode : this.directDiscountMode;
    const discRate = isRetail ? this.retailDiscountRate : this.directDiscountRate;
    const discAmt = isRetail ? this.retailDiscountAmount : this.directDiscountAmount;
    const payNoteEl = document.getElementById(isRetail ? 'pos-retail-pay-note' : 'pos-direct-pay-note');
    const noteEl = document.getElementById(isRetail ? 'pos-retail-note' : 'pos-direct-note');

    const fin = this._calcFinancialSummary(cart, discMode, discRate, discAmt);
    const confirmLines = [
      `確定完成【${channelLabel}】結帳？`,
      `• 鎖定扣帳據點：${location}`,
      `• 客戶：${memberObj ? memberObj.name : (isRetail ? '門市一般客' : '倉庫批發客戶')} ｜ 經手：${salesPerson}`,
      `• 收款：${paymentMethod}（${paymentStatus}） ｜ 發票：${invoiceType === '免開發票' ? '免開發票' : ('統編 ' + issuerCode + '・' + invoiceType + (invoiceTaxId ? '（買方 ' + invoiceTaxId + '）' : ''))}`,
      fin.discountAmount > 0 ? `• 整筆折扣：-${this._fmtMoney(fin.discountAmount)}（特價品不併用）` : '',
      `• 實收總額：${this._fmtMoney(fin.netTotal)}`
    ].filter(Boolean);
    if (!confirm(confirmLines.join('\n'))) return;

    this.isSubmitting = true;
    const btn = document.getElementById(isRetail ? 'btn-pos-retail-checkout' : 'btn-pos-direct-checkout');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 鎖定扣庫存與結帳中...'; }

    try {
      const json = await AdminCore.apiPost('createDirectSale', {
        channel: channelLabel,
        location: location,
        salesPerson: salesPerson,
        paymentMethod: paymentMethod,
        paymentStatus: paymentStatus,
        paymentNote: payNoteEl ? payNoteEl.value.trim() : '',
        note: noteEl ? noteEl.value.trim() : '',
        member_id: memberObj ? memberObj.member_id : '',
        matchKey: memberObj ? memberObj.matchKey : '',
        customerName: memberObj ? memberObj.name : (isRetail ? '門市一般客' : '倉庫批發客戶'),
        orderDiscountMode: discMode,
        orderDiscountRate: discRate / 100,
        discountAmount: discAmt,
        issuerCode: issuerCode,
        invoiceType: invoiceType,
        invoiceTaxId: invoiceTaxId,
        carrierType: carrierType,
        carrierCode: carrierCode,
        items: cart.map(it => ({
          productId: it.productId,
          qty: it.qty,
          baseUnitPrice: it.baseUnitPrice,
          itemDiscountRate: (it.itemDiscountRate || 100) / 100,
          unitPrice: it.unitPrice
        }))
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }

      const d = json.data || {};
      let invoiceMsg = '';
      if (invoiceType !== '免開發票' && d.sale_id) {
        if (btn) btn.textContent = '⏳ 正在開立光貿電子發票...';
        try {
          const invJson = await AdminCore.apiPost('issueEInvoice', {
            orderId: d.sale_id,
            issuerCode: issuerCode,
            invoiceType: invoiceType,
            invoiceTaxId: invoiceTaxId,
            buyerName: memberObj ? memberObj.name : (isRetail ? '消費者' : '倉庫批發客戶'),
            carrierType: carrierType,
            carrierCode: carrierCode,
            netTotal: d.netTotal ?? fin.netTotal,
            note: noteEl ? noteEl.value.trim() : '',
            items: cart.map(it => ({
              name: it.name || it.productId,
              qty: it.qty,
              unitPrice: it.unitPrice,
              unit: it.unit || '件'
            }))
          });
          if (invJson.status === 'success' && invJson.data && invJson.data.invoiceNumber) {
            const iv = invJson.data;
            invoiceMsg = `\n🧾 光貿發票已開立（${iv.issuerName || ('統編 ' + issuerCode)}）：${iv.invoiceNumber}` +
              (iv.randomNumber ? `（隨機碼 ${iv.randomNumber}）` : '') +
              (iv.isCloudInvoice ? '｜雲端發票' : '');
          } else {
            invoiceMsg = `\n⚠️ 結帳已成功，但發票尚未開立：${invJson.message || '請確認 GAS 指令碼屬性與字軌設定'}`;
          }
        } catch (invErr) {
          invoiceMsg = `\n⚠️ 結帳已成功，但發票尚未開立：${invErr.message}`;
        }
      }

      alert(
        `✅ ${channelLabel} 結帳完成！單號：${d.sale_id || ''}\n` +
        `• 出貨據點：${d.location || location}\n` +
        `• 實收金額：${this._fmtMoney(d.netTotal ?? fin.netTotal)}` +
        (d.discountAmount > 0 ? `（已折 -${this._fmtMoney(d.discountAmount)}）` : '') +
        invoiceMsg +
        (d.tierUpgrade ? `\n🎉 會員累計消費達標，自動升級為【${d.tierUpgrade}】！` : '')
      );

      this._resetCheckoutDraft(mode);
      await this.loadBootstrap();
    } catch (err) {
      alert('❌ 結帳失敗：' + err.message);
    } finally {
      this.isSubmitting = false;
      if (btn) btn.disabled = false;
    }
  },

  submitReserveOrder: async function(mode) {
    if (this.isSubmitting) return;
    const isRetail = mode === 'retail';
    const cart = isRetail ? this.retailCart : this.directCart;
    if (cart.length === 0) return;

    const salesPerson = this._readSalespersonValue(isRetail ? 'pos-retail-salesperson' : 'pos-direct-salesperson');
    if (!salesPerson) { alert('請選擇或填寫負責人員！'); return; }

    const memberObj = isRetail ? this.retailMember : this.directMember;
    const pickupMethod = isRetail ? '門市自取' : '宅配寄送';
    const orderSource = isRetail ? '門市開單' : '倉庫開單';
    const noteEl = document.getElementById(isRetail ? 'pos-retail-note' : 'pos-direct-note');
    const customerName = memberObj ? memberObj.name : (isRetail ? '門市留貨客戶' : '倉庫訂貨客戶');
    const totalEst = cart.reduce((sum, it) => sum + (Number(it.unitPrice || 0) * Number(it.qty || 0)), 0);

    const ok = confirm(
      `確定建立【預扣訂單】並由系統預扣庫存數量？\n` +
      `• 來源／取貨：${orderSource}（${pickupMethod}）\n` +
      `• 客戶：${customerName}${memberObj ? '（' + memberObj.tier + '）' : ''} ｜ 經手：${salesPerson}\n` +
      `• 品項：${cart.length} 項 ｜ 預計總額：${this._fmtMoney(totalEst)}\n\n` +
      `※ 建立後會先預扣庫存防被別人賣掉，待實際交貨時再到「訂單與警戒確認」轉銷結帳。`
    );
    if (!ok) return;

    this.isSubmitting = true;
    const btn = document.getElementById(isRetail ? 'btn-pos-retail-reserve' : 'btn-pos-direct-reserve');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 建立訂單與預扣庫存中...'; }

    try {
      const json = await AdminCore.apiPost('createWarehouseOrder', {
        orderSource: orderSource,
        pickupMethod: pickupMethod,
        allowPartialAlert: true,
        salesPerson: salesPerson,
        member_id: memberObj ? memberObj.member_id : '',
        matchKey: memberObj ? memberObj.matchKey : '',
        customerName: customerName,
        contactName: memberObj ? (memberObj.name || '') : '',
        note: noteEl ? noteEl.value.trim() : '',
        items: cart.map(it => ({
          productId: it.productId,
          qty: it.qty,
          unitPrice: it.unitPrice
        }))
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }

      const d = json.data || {};
      const lines = [
        `✅ 預扣訂單已建立！單號：${d.order_id || ''}`,
        `• 訂單狀態：${d.orderStatus || '待備貨'}（${d.pickupMethod || pickupMethod}）`,
        `• 預計總額：${this._fmtMoney(d.estimatedTotal ?? totalEst)}`
      ];
      if (d.isAlertOrder && Array.isArray(d.shortages) && d.shortages.length > 0) {
        lines.push('⚠️ 部分商品庫存不足已列入警戒待確認：' + d.shortages.map(s => `${s.id} 缺 ${s.shortageQty}`).join('、'));
      }
      if (Array.isArray(d.storeSupports) && d.storeSupports.length > 0) {
        lines.push('🟠 已同步通知門市支援急調：' + d.storeSupports.map(s => `${s.productId}×${s.qty}`).join('、'));
      }
      alert(lines.join('\n'));

      this._resetCheckoutDraft(mode);
      await this.loadBootstrap();
    } catch (err) {
      alert('❌ 建立預扣訂單失敗：' + err.message);
    } finally {
      this.isSubmitting = false;
      if (btn) btn.disabled = false;
    }
  }
});
