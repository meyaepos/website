// 檔案路徑：GitHub / js/admin/pos/admin-pos-p4.js
// =========================================================================
// AdminPos — 模組拆分檔 Part 4/4 (admin-pos-p4.js)
// 載入順序無關：自動合併至 window.AdminPos
// 升級：
// 1. submitDirectSale 支援零／負庫存 10 秒防呆強制結帳（allowZeroStockOverride + overrideReason）
// 2. submitReserveOrder 直接由後台建立訂單並預扣庫存
// 3. 銷售紀錄分頁掛載「歷史銷售 Excel 批次匯入（不扣即時庫存）」完整精靈與範本下載
// =========================================================================
window.AdminPos = Object.assign(window.AdminPos || {}, {
  submitDirectSale: async function(mode, overrideOpts) {
    if (this.isSubmitting) return;
    const isRetail = mode === 'retail';
    const cart = isRetail ? this.retailCart : this.directCart;
    if (cart.length === 0) return;

    const isZeroOverride = Boolean(overrideOpts && overrideOpts.allowZeroStockOverride);
    const overrideReason = String((overrideOpts && overrideOpts.overrideReason) || '').trim();
    if (isZeroOverride && !overrideReason) {
      alert('零／負庫存強制結帳必須填寫異常原因！');
      return;
    }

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
    if (!isZeroOverride) {
      const confirmLines = [
        `確定完成【${channelLabel}】結帳？`,
        `• 鎖定扣帳據點：${location}`,
        `• 客戶：${memberObj ? memberObj.name : (isRetail ? '門市一般客' : '倉庫批發客戶')} ｜ 經手：${salesPerson}`,
        `• 收款：${paymentMethod}（${paymentStatus}） ｜ 發票：${invoiceType === '免開發票' ? '免開發票' : ('統編 ' + issuerCode + '・' + invoiceType + (invoiceTaxId ? '（買方 ' + invoiceTaxId + '）' : ''))}`,
        fin.discountAmount > 0 ? `• 整筆折扣：-${this._fmtMoney(fin.discountAmount)}（特價品不併用）` : '',
        `• 實收總額：${this._fmtMoney(fin.netTotal)}`
      ].filter(Boolean);
      if (!confirm(confirmLines.join('\n'))) return;
    }

    this.isSubmitting = true;
    const btn = document.getElementById(isRetail ? 'btn-pos-retail-checkout' : 'btn-pos-direct-checkout');
    if (btn) { btn.disabled = true; btn.textContent = isZeroOverride ? '⏳ 強制結帳並寫入異常日誌中...' : '⏳ 鎖定扣庫存與結帳中...'; }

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
        allowZeroStockOverride: isZeroOverride,
        overrideReason: overrideReason,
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

      const overrideMsg = (isZeroOverride || d.zeroStockOverridden)
        ? '\n⚠️ 本筆為零／負庫存強制結帳，已自動寫入「庫存異常操作日誌（待核對）」，請於盤點時至「庫存異常確認調整」核對實物校正。'
        : '';

      alert(
        `✅ ${channelLabel} 結帳完成！單號：${d.sale_id || ''}\n` +
        `• 出貨據點：${d.location || location}\n` +
        `• 實收金額：${this._fmtMoney(d.netTotal ?? fin.netTotal)}` +
        (d.discountAmount > 0 ? `（已折 -${this._fmtMoney(d.discountAmount)}）` : '') +
        invoiceMsg +
        overrideMsg +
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
  },

  // ================= 6. 歷史銷售 Excel 批次匯入（嚴格不扣即時庫存） =================

  _mountHistoricalSalesImportBtn: function() {
    const root = document.getElementById('pos-sales-root');
    if (!root) return;
    if (document.getElementById('btn-pos-import-historical-sales')) return;
    const head = root.querySelector('.card-head');
    if (!head) return;

    const btnImport = document.createElement('button');
    btnImport.type = 'button';
    btnImport.id = 'btn-pos-import-historical-sales';
    btnImport.className = 'btn btn-outline';
    btnImport.style.cssText = 'border-color:#0f766e; color:#0f766e; font-weight:700;';
    btnImport.textContent = '📥 匯入歷史銷售 Excel（不扣庫存）';
    btnImport.addEventListener('click', () => this.openHistoricalSalesImportModal());

    const reloadBtn = document.getElementById('btn-pos-reload-sales');
    if (reloadBtn && reloadBtn.parentElement === head) {
      const btnGroup = document.createElement('div');
      btnGroup.style.cssText = 'display:flex; gap:8px; flex-wrap:wrap; align-items:center;';
      head.insertBefore(btnGroup, reloadBtn);
      btnGroup.appendChild(btnImport);
      btnGroup.appendChild(reloadBtn);
    } else {
      head.appendChild(btnImport);
    }
  },

  downloadHistoricalSalesTemplate: function() {
    if (typeof window.XLSX === 'undefined') {
      alert('Excel 解析元件尚未載入完成，請重新整理頁面後再試。');
      return;
    }
    const sampleRows = [
      {
        '原單號': 'OLD-20260105-001',
        '銷售日期': '2026/01/05 14:30:00',
        '出貨據點': '門市',
        '客戶名稱': '門市一般客',
        '銷售人員': '店員A',
        '收款方式': '現金',
        '商品編號': 'A0001',
        '商品名稱': '範例上衣',
        '主分類': '上衣',
        '數量': 2,
        '成交單價': 590,
        '小計': 1180,
        '備註': '舊系統歷史銷售建檔'
      }
    ];
    const ws = window.XLSX.utils.json_to_sheet(sampleRows);
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, '歷史銷售匯入範本');
    window.XLSX.writeFile(wb, 'MEYA_歷史銷售匯入範本_不扣即時庫存.xlsx');
  },

  openHistoricalSalesImportModal: function() {
    const old = document.getElementById('pos-historical-import-modal');
    if (old) old.remove();

    const overlay = document.createElement('div');
    overlay.id = 'pos-historical-import-modal';
    overlay.className = 'modal-overlay open';
    overlay.style.zIndex = '1600';

    const box = document.createElement('div');
    box.className = 'modal-box';
    box.style.cssText = 'max-width:760px; width:94%; max-height:90vh; display:flex; flex-direction:column;';

    const head = document.createElement('div');
    head.className = 'modal-head';
    const title = document.createElement('strong');
    title.textContent = '📥 歷史銷售 Excel 批次匯入（嚴格不扣即時庫存）';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn btn-icon-close';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => overlay.remove());
    head.appendChild(title);
    head.appendChild(closeBtn);

    const body = document.createElement('div');
    body.style.cssText = 'padding:16px 18px; overflow-y:auto; display:flex; flex-direction:column; gap:12px;';

    const safeBanner = document.createElement('div');
    safeBanner.style.cssText = 'background:#ecfdf5; border:1px solid #6ee7b7; color:#065f46; border-radius:8px; padding:10px 12px; font-size:12.5px; line-height:1.6;';
    safeBanner.textContent = '🛡️ 安全保證：透過此功能匯入之歷史單據，後端將自動標記為「歷史匯入／歷史歸檔／歷史免開」，絕對不會扣除目前門市或倉庫的即時實體庫存，僅供歷史查詢與報表系統業績分析使用。';
    body.appendChild(safeBanner);

    const ctrlRow = document.createElement('div');
    ctrlRow.style.cssText = 'display:flex; gap:10px; flex-wrap:wrap; align-items:center;';

    const locLbl = document.createElement('label');
    locLbl.className = 'field-label';
    locLbl.style.margin = '0';
    locLbl.textContent = '預設據點（檔案未填據點時套用）：';

    const locSel = document.createElement('select');
    locSel.className = 'input-ctrl';
    ['門市', '倉庫'].forEach(loc => {
      const opt = document.createElement('option');
      opt.value = loc;
      opt.textContent = loc;
      locSel.appendChild(opt);
    });

    const tplBtn = document.createElement('button');
    tplBtn.type = 'button';
    tplBtn.className = 'btn btn-outline btn-xs';
    tplBtn.textContent = '⬇️ 下載標準 Excel 範本';
    tplBtn.addEventListener('click', () => this.downloadHistoricalSalesTemplate());

    ctrlRow.appendChild(locLbl);
    ctrlRow.appendChild(locSel);
    ctrlRow.appendChild(tplBtn);
    body.appendChild(ctrlRow);

    const fileInp = document.createElement('input');
    fileInp.type = 'file';
    fileInp.accept = '.xlsx,.xls,.csv';
    fileInp.className = 'input-ctrl full-width';
    body.appendChild(fileInp);

    const statusLine = document.createElement('div');
    statusLine.style.cssText = 'font-size:12.5px; color:#475569;';
    statusLine.textContent = '請選擇 Excel (.xlsx / .xls) 或 CSV 檔案（必備欄位：商品編號、數量；選填：原單號、銷售日期、出貨據點、客戶名稱、銷售人員、收款方式、商品名稱、主分類、成交單價、小計、備註）。';
    body.appendChild(statusLine);

    const previewWrap = document.createElement('div');
    previewWrap.style.cssText = 'max-height:260px; overflow:auto; border:1px solid #e2e8f0; border-radius:8px; display:none;';
    body.appendChild(previewWrap);

    let parsedRows = [];

    const pickVal = (obj, keys) => {
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        if (obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== '') {
          return String(obj[k]).trim();
        }
      }
      return '';
    };

    const foot = document.createElement('div');
    foot.className = 'modal-foot';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-outline';
    cancelBtn.textContent = '取消';
    cancelBtn.addEventListener('click', () => overlay.remove());

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'btn btn-primary';
    submitBtn.disabled = true;
    submitBtn.textContent = '📤 確認匯入歷史銷售（不扣庫存）';

    fileInp.addEventListener('change', () => {
      const f = fileInp.files && fileInp.files[0];
      parsedRows = [];
      submitBtn.disabled = true;
      previewWrap.style.display = 'none';
      previewWrap.textContent = '';
      if (!f) return;
      if (typeof window.XLSX === 'undefined') {
        statusLine.style.color = '#dc2626';
        statusLine.textContent = '❌ 找不到 SheetJS (XLSX) 套件，請重新整理頁面。';
        return;
      }

      const reader = new FileReader();
      reader.onload = ev => {
        try {
          const wb = window.XLSX.read(new Uint8Array(ev.target.result), { type: 'array' });
          const firstSheet = wb.Sheets[wb.SheetNames[0]];
          const rawList = window.XLSX.utils.sheet_to_json(firstSheet, { defval: '' });
          let sumAmt = 0;
          let skipped = 0;

          rawList.forEach(r => {
            const sku = pickVal(r, ['商品編號', '編號', '貨號', 'SKU', 'sku', 'productId', 'id']);
            const qty = Math.floor(Number(pickVal(r, ['數量', '銷量', 'qty', 'QTY'])) || 0);
            if (!sku || qty <= 0) { skipped++; return; }
            const unitPriceRaw = pickVal(r, ['成交單價', '單價', '售價', 'unitPrice', 'price']);
            const subtotalRaw = pickVal(r, ['小計', '金額', '成交金額', 'subtotal', 'amount']);
            const unitPrice = unitPriceRaw !== '' ? Number(unitPriceRaw) : (subtotalRaw !== '' ? Math.round(Number(subtotalRaw) / qty) : 0);
            const subtotal = subtotalRaw !== '' ? Math.round(Number(subtotalRaw)) : Math.round((Number.isFinite(unitPrice) ? unitPrice : 0) * qty);
            sumAmt += Number.isFinite(subtotal) ? subtotal : 0;

            parsedRows.push({
              saleId: pickVal(r, ['原單號', '單號', '銷售單號', '訂單編號', 'saleId', 'saleNo', 'orderNo']),
              saleDate: pickVal(r, ['銷售日期', '成交時間', '成交日期', '日期', 'saleDate', 'createdAt']),
              location: pickVal(r, ['出貨據點', '據點', '扣倉據點', 'location']),
              customerName: pickVal(r, ['客戶名稱', '客戶', '會員名稱', 'customerName']),
              salesPerson: pickVal(r, ['銷售人員', '經手人', '負責人員', 'salesPerson']),
              paymentMethod: pickVal(r, ['收款方式', '付款方式', 'paymentMethod']),
              productId: sku,
              name: pickVal(r, ['商品名稱', '品名', 'name', 'productName']),
              mainCategory: pickVal(r, ['主分類', '分類', '類別', 'mainCategory', 'category']),
              qty: qty,
              unitPrice: Number.isFinite(unitPrice) && unitPrice >= 0 ? unitPrice : 0,
              subtotal: Number.isFinite(subtotal) && subtotal >= 0 ? subtotal : 0,
              note: pickVal(r, ['備註', '說明', 'note'])
            });
          });

          if (parsedRows.length === 0) {
            statusLine.style.color = '#dc2626';
            statusLine.textContent = '❌ 檔案中未解析到任何有效列（請確認「商品編號」與大於 0 的「數量」欄位）。';
            return;
          }

          statusLine.style.color = '#0f766e';
          statusLine.textContent = `✅ 已解析 ${parsedRows.length} 筆有效明細（略過 ${skipped} 列空白／無效列），預估歷史總額 ${this._fmtMoney(sumAmt)}。以下預覽前 ${Math.min(20, parsedRows.length)} 筆：`;

          const tbl = document.createElement('table');
          tbl.className = 'data-table';
          tbl.style.fontSize = '12px';
          const thead = document.createElement('thead');
          const trH = document.createElement('tr');
          ['原單號', '日期', '據點', '商品編號', '品名', '數量', '單價', '小計'].forEach(h => {
            const th = document.createElement('th');
            th.textContent = h;
            trH.appendChild(th);
          });
          thead.appendChild(trH);
          tbl.appendChild(thead);

          const tb = document.createElement('tbody');
          parsedRows.slice(0, 20).forEach(row => {
            const tr = document.createElement('tr');
            [
              row.saleId || '(自動編號)',
              row.saleDate || '(匯入時間)',
              row.location || locSel.value,
              row.productId,
              row.name || '(對標主檔)',
              String(row.qty),
              this._fmtMoney(row.unitPrice),
              this._fmtMoney(row.subtotal)
            ].forEach(val => {
              const td = document.createElement('td');
              td.textContent = val;
              tr.appendChild(td);
            });
            tb.appendChild(tr);
          });
          tbl.appendChild(tb);
          previewWrap.appendChild(tbl);
          previewWrap.style.display = 'block';
          submitBtn.disabled = false;
        } catch (err) {
          statusLine.style.color = '#dc2626';
          statusLine.textContent = '❌ 檔案解析失敗：' + err.message;
        }
      };
      reader.readAsArrayBuffer(f);
    });

    submitBtn.addEventListener('click', async () => {
      if (parsedRows.length === 0) return;
      const ok = confirm(
        `確定將 ${parsedRows.length} 筆歷史銷售明細匯入資料庫？\n` +
        `• 預設據點：${locSel.value}\n` +
        `• 庫存影響：絕不扣除門市或倉庫即時庫存（僅供查詢與報表分析）`
      );
      if (!ok) return;

      submitBtn.disabled = true;
      cancelBtn.disabled = true;
      const chunkSize = 400;
      let totalOrders = 0;
      let totalItems = 0;
      let totalAmount = 0;

      try {
        for (let i = 0; i < parsedRows.length; i += chunkSize) {
          const chunk = parsedRows.slice(i, i + chunkSize);
          const batchNo = Math.floor(i / chunkSize) + 1;
          const totalBatches = Math.ceil(parsedRows.length / chunkSize);
          submitBtn.textContent = `⏳ 匯入中（第 ${batchNo}/${totalBatches} 批，共 ${chunk.length} 筆）...`;

          const json = await AdminCore.apiPost('batchImportHistoricalSales', {
            location: locSel.value,
            rows: chunk
          });
          if (json.status !== 'success') {
            if (AdminCore.handleAuthFailure(json.message)) return;
            throw new Error(json.message || '歷史銷售匯入失敗');
          }
          const d = json.data || {};
          totalOrders += Number(d.importedOrders || 0);
          totalItems += Number(d.importedItems || 0);
          totalAmount += Number(d.totalAmount || 0);
        }

        alert(
          `✅ 歷史銷售批次匯入完成！\n` +
          `• 匯入單據數：${totalOrders} 筆\n` +
          `• 匯入明細列數：${totalItems} 筆\n` +
          `• 歷史總金額：${this._fmtMoney(totalAmount)}\n` +
          `• 即時實體庫存異動：無（嚴格不扣庫存）`
        );
        overlay.remove();
        await this.refreshOrdersAndSales();
      } catch (err) {
        alert('❌ 歷史銷售匯入失敗：' + err.message);
        submitBtn.disabled = false;
        cancelBtn.disabled = false;
        submitBtn.textContent = '📤 確認匯入歷史銷售（不扣庫存）';
      }
    });

    foot.appendChild(cancelBtn);
    foot.appendChild(submitBtn);
    box.appendChild(head);
    box.appendChild(body);
    box.appendChild(foot);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  }
});

document.addEventListener('DOMContentLoaded', () => {
  if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
    AdminCore.onTabActivated('tab-pos-sales', () => {
      if (window.AdminPos && typeof AdminPos._mountHistoricalSalesImportBtn === 'function') {
        AdminPos._mountHistoricalSalesImportBtn();
      }
    });
  }
  setTimeout(() => {
    if (window.AdminPos && typeof AdminPos._mountHistoricalSalesImportBtn === 'function') {
      AdminPos._mountHistoricalSalesImportBtn();
    }
  }, 600);
});
