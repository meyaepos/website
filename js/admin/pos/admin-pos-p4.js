// =========================================================================
// AdminPos — 模組拆分檔 Part 4/4 (admin-pos-p4.js)
// 載入順序無關：自動合併至 window.AdminPos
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

    const invoiceType = isRetail ? this.retailInvoiceType : this.directInvoiceType;
    const invoiceTaxId = isRetail ? this.retailInvoiceTaxId : this.directInvoiceTaxId;
    const carrierType = isRetail ? this.retailCarrierType : this.directCarrierType;
    const carrierCode = isRetail ? this.retailCarrierCode : this.directCarrierCode;

    if (invoiceType === '三聯式' && invoiceTaxId && invoiceTaxId.length !== 8) {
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
      `• 收款：${paymentMethod}（${paymentStatus}） ｜ 發票：${invoiceType}`,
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
      alert(
        `✅ ${channelLabel} 結帳完成！單號：${d.sale_id || ''}\n` +
        `• 出貨據點：${d.location || location}\n` +
        `• 實收金額：${this._fmtMoney(d.netTotal ?? fin.netTotal)}` +
        (d.discountAmount > 0 ? `（已折 -${this._fmtMoney(d.discountAmount)}）` : '') +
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
  }
});
