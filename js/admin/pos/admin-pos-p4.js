// 檔案路徑：GitHub / js/admin/pos/admin-pos-p4.js
// =========================================================================
// AdminPos — 模組拆分檔 Part 4/4 (admin-pos-p4.js)
// 載入順序無關：自動合併至 window.AdminPos
// 升級：新增 submitReserveOrder 直接由後台建立訂單並預扣庫存
// =========================================================================
window.AdminPos = Object.assign(window.AdminPos || {}, {
  _showQuickToast: function(message, tone) {
    let wrap = document.getElementById('pos-quick-toast-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'pos-quick-toast-wrap';
      wrap.style.cssText = 'position:fixed; top:16px; left:50%; transform:translateX(-50%); z-index:9998; display:flex; flex-direction:column; gap:8px; max-width:92vw; pointer-events:none;';
      document.body.appendChild(wrap);
    }
    const item = document.createElement('div');
    const bg = tone === 'warn' ? '#fef3c7' : (tone === 'error' ? '#fee2e2' : '#dcfce7');
    const bd = tone === 'warn' ? '#d97706' : (tone === 'error' ? '#dc2626' : '#16a34a');
    const fg = tone === 'warn' ? '#92400e' : (tone === 'error' ? '#991b1b' : '#166534');
    item.style.cssText = `background:${bg}; border:1px solid ${bd}; color:${fg}; padding:10px 16px; border-radius:10px; font-size:13.5px; font-weight:700; box-shadow:0 8px 24px rgba(15,23,42,0.18); pointer-events:auto;`;
    item.textContent = String(message || '');
    wrap.appendChild(item);
    setTimeout(() => {
      if (item && item.parentNode) item.parentNode.removeChild(item);
    }, tone === 'warn' ? 7000 : 4500);
  },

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
    const taxType = (isRetail ? this.retailTaxType : this.directTaxType) || '應稅';
    const buyerNameInput = String((isRetail ? this.retailBuyerName : this.directBuyerName) || '').trim();
    const compList = Array.isArray(this._amegoCompanies) ? this._amegoCompanies : [];
    const sellerComp = compList.find(c => c.code === issuerCode);
    const sellerDesc = sellerComp
      ? `${sellerComp.name || ('統編 ' + issuerCode)}（${sellerComp.taxId || sellerComp.maskedTaxId || '未設定'}）`
      : `統編 ${issuerCode}`;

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
      `• 收款：${paymentMethod}（${paymentStatus}）`,
      `• 發票：${invoiceType === '免開發票' ? '免開發票' : (sellerDesc + '・' + invoiceType + '・' + taxType + (invoiceTaxId ? '（買方 ' + invoiceTaxId + '）' : ''))}`,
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
        taxType: taxType,
        buyerName: buyerNameInput,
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
      const cartSnapshot = cart.map(it => ({
        name: it.name || it.productId,
        qty: it.qty,
        unitPrice: it.unitPrice,
        unit: it.unit || '件'
      }));
      const noteSnapshot = noteEl ? noteEl.value.trim() : '';
      const buyerSnapshot = buyerNameInput || (memberObj ? memberObj.name : (isRetail ? '消費者' : '倉庫批發客戶'));
      const netSnapshot = d.netTotal ?? fin.netTotal;

      // 立即清空並刷進新訂單空間，讓夥伴無需等待即可直接掃下一筆
      this._resetCheckoutDraft(mode);
      this._showQuickToast(
        `✅ ${channelLabel} 結帳完成｜${d.sale_id || ''}｜${this._fmtMoney(netSnapshot)}` +
        (invoiceType !== '免開發票' ? '（背景開立發票中...）' : '') +
        (d.tierUpgrade ? `｜🎉 升級【${d.tierUpgrade}】` : ''),
        'success'
      );

      // 背景非阻塞執行：開立光貿電子發票 ＋ 重新同步庫存與單據
      if (invoiceType !== '免開發票' && d.sale_id) {
        AdminCore.apiPost('issueEInvoice', {
          orderId: d.sale_id,
          issuerCode: issuerCode,
          invoiceType: invoiceType,
          taxType: taxType,
          invoiceTaxId: invoiceTaxId,
          buyerName: buyerSnapshot,
          carrierType: carrierType,
          carrierCode: carrierCode,
          netTotal: netSnapshot,
          note: noteSnapshot,
          items: cartSnapshot
        }).then(invJson => {
          if (invJson.status === 'success' && invJson.data && invJson.data.invoiceNumber) {
            const iv = invJson.data;
            this._showQuickToast(
              `🧾 發票開立完成：${iv.invoiceNumber}` + (iv.randomNumber ? `（隨機碼 ${iv.randomNumber}）` : ''),
              'success'
            );
          } else {
            this._showQuickToast(`⚠️ 單號 ${d.sale_id} 發票未開立：${invJson.message || '請至電子發票管理中心補開'}`, 'warn');
          }
        }).catch(invErr => {
          this._showQuickToast(`⚠️ 單號 ${d.sale_id} 發票未開立：${invErr.message}`, 'warn');
        });
      }

      // 同步庫存改採背景非阻塞更新，不卡住下一位結帳
      setTimeout(() => { this.loadBootstrap(); }, 50);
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
