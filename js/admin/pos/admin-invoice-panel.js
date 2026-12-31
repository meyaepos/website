// 檔案路徑：GitHub / js/admin/pos/admin-invoice-panel.js
/**
 * 光貿電子發票管理中心（POS 系統內嵌獨立模組）
 * 職責：
 * 1. 內嵌於左側選單「POS 系統 ／ 電子發票管理（#pos-invoice-root）」，移除懸浮按鈕避免介面錯亂
 * 2. 支援日常操作：查雙統編設定狀態、查當月金額統計、查上傳狀態、查明細、作廢發票、
 *    開立測試／補開發票（含課稅別：應稅／零稅率／免稅）、開立／作廢折讓單、手機條碼驗證
 * 3. 統編反查（ban_query）保留為選填按鈕，不阻斷開立與管理測試流程
 *
 * 第一階段基礎資安防護：
 * 1. 全檔 100% 純 DOM 建構（document.createElement ＋ textContent），零 innerHTML 杜絕 XSS
 * 2. 所有呼叫一律經 AdminCore.apiPost 走後端 `pos` 權限驗證，前端零密鑰
 * 3. 作廢發票與作廢折讓單皆含二次確認
 */
window.AdminInvoicePanel = (function () {
  'use strict';

  var state = {
    mounted: false,
    rootEl: null,
    resultEl: null,
    statusBoxEl: null,
    summaryBoxEl: null,
    ymInputEl: null,
    issuerCode: 'A',
    loading: false
  };

  function el(tag, attrs, text) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'className') node.className = attrs[k];
        else if (k === 'style' && typeof attrs[k] === 'object') Object.assign(node.style, attrs[k]);
        else if (k === 'disabled') node.disabled = Boolean(attrs[k]);
        else node.setAttribute(k, String(attrs[k]));
      });
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function currentYm() {
    var d = new Date();
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1);
    if (m.length < 2) m = '0' + m;
    return y + '-' + m;
  }

  function fmtMoney(n) {
    var num = Number(n || 0);
    return '$' + Math.round(num).toLocaleString('zh-TW');
  }

  function showResult(title, objOrMsg, isErr) {
    if (!state.resultEl) return;
    clear(state.resultEl);
    state.resultEl.style.borderColor = isErr ? '#dc2626' : '#0f766e';
    state.resultEl.style.background = isErr ? '#fef2f2' : '#f0fdfa';
    state.resultEl.style.color = isErr ? '#991b1b' : '#115e59';
    state.resultEl.style.display = 'block';

    state.resultEl.appendChild(el('div', {
      style: { fontWeight: '700', marginBottom: '6px', fontSize: '14px' }
    }, (isErr ? '❌ ' : '✅ ') + title));

    var text = typeof objOrMsg === 'string' ? objOrMsg : JSON.stringify(objOrMsg, null, 2);
    state.resultEl.appendChild(el('pre', {
      style: {
        margin: '0',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
        fontSize: '12px',
        fontFamily: 'ui-monospace, Menlo, monospace',
        maxHeight: '240px',
        overflowY: 'auto'
      }
    }, text));
  }

  async function callApi(action, payload) {
    if (typeof AdminCore === 'undefined' || typeof AdminCore.apiPost !== 'function') {
      throw new Error('尚未載入 AdminCore');
    }
    var res = await AdminCore.apiPost(action, payload || {});
    if (res.status !== 'success') {
      if (typeof AdminCore.handleAuthFailure === 'function' && AdminCore.handleAuthFailure(res.message)) {
        throw new Error('登入憑證已逾時，請重新登入');
      }
      throw new Error(res.message || '操作失敗');
    }
    return res;
  }

  async function refreshStatus() {
    if (!state.statusBoxEl) return;
    clear(state.statusBoxEl);
    state.statusBoxEl.appendChild(el('span', { style: { color: '#64748b', fontSize: '13px' } }, '讀取光貿設定狀態中…'));
    try {
      var res = await callApi('getInvoiceStatus', {});
      var d = res.data || {};
      clear(state.statusBoxEl);
      var companies = Array.isArray(d.companies) ? d.companies : [];
      state.statusBoxEl.appendChild(el('span', {
        style: {
          fontSize: '12px',
          fontWeight: '700',
          padding: '3px 9px',
          borderRadius: '999px',
          background: '#e0f2fe',
          color: '#0369a1',
          marginRight: '8px'
        }
      }, 'MIG 4.0'));
      companies.forEach(function (c) {
        state.statusBoxEl.appendChild(el('span', {
          style: {
            fontSize: '12px',
            padding: '3px 9px',
            borderRadius: '999px',
            marginRight: '8px',
            background: c.configured ? '#dcfce7' : '#f1f5f9',
            color: c.configured ? '#166534' : '#64748b'
          }
        }, c.code + '：' + c.name + (c.configured ? ('（' + c.maskedTaxId + '）') : '（未設定）')));
      });
    } catch (err) {
      clear(state.statusBoxEl);
      state.statusBoxEl.appendChild(el('span', { style: { color: '#dc2626', fontSize: '12px' } }, err.message));
    }
  }

  async function refreshSummary(ym) {
    if (!state.summaryBoxEl) return;
    var targetYm = ym || (state.ymInputEl ? state.ymInputEl.value : currentYm()) || currentYm();
    clear(state.summaryBoxEl);
    state.summaryBoxEl.appendChild(el('div', { style: { color: '#64748b', fontSize: '13px' } }, '統計載入中…'));
    try {
      var res = await callApi('getInvoiceMonthlySummary', { yearMonth: targetYm });
      var d = res.data || {};
      clear(state.summaryBoxEl);
      var grid = el('div', {
        style: {
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
          gap: '10px'
        }
      });
      (d.companies || []).forEach(function (c) {
        var card = el('div', {
          style: {
            border: '1px solid #e2e8f0',
            borderRadius: '10px',
            padding: '12px 14px',
            background: '#ffffff'
          }
        });
        card.appendChild(el('div', { style: { fontWeight: '700', fontSize: '13.5px', marginBottom: '4px' } },
          c.code + ' 統編：' + c.name + (c.maskedTaxId ? ' (' + c.maskedTaxId + ')' : '')));
        card.appendChild(el('div', { style: { fontSize: '12.5px', color: '#334155', lineHeight: '1.65' } },
          '有效張數：' + (c.issuedCount || 0) + ' 張｜作廢：' + (c.voidedCount || 0) + ' 張'));
        card.appendChild(el('div', { style: { fontSize: '12.5px', color: '#334155', lineHeight: '1.65' } },
          '應稅：' + fmtMoney(c.salesAmount) + '｜零稅：' + fmtMoney(c.zeroTaxSalesAmount) + '｜免稅：' + fmtMoney(c.freeTaxSalesAmount)));
        card.appendChild(el('div', { style: { fontSize: '13.5px', fontWeight: '700', color: '#0f766e', marginTop: '4px' } },
          '稅額：' + fmtMoney(c.taxAmount) + '｜含稅總計：' + fmtMoney(c.totalAmount)));
        grid.appendChild(card);
      });
      state.summaryBoxEl.appendChild(grid);
    } catch (err) {
      clear(state.summaryBoxEl);
      state.summaryBoxEl.appendChild(el('div', { style: { color: '#dc2626', fontSize: '13px' } }, err.message));
    }
  }

  function makeBtn(label, bg, onClick) {
    var b = el('button', {
      type: 'button',
      style: {
        padding: '8px 12px',
        borderRadius: '8px',
        border: 'none',
        background: bg || '#0f766e',
        color: '#ffffff',
        fontWeight: '600',
        fontSize: '13px',
        cursor: 'pointer'
      }
    }, label);
    b.addEventListener('click', onClick);
    return b;
  }

  function makeInput(placeholder, value, width) {
    return el('input', {
      type: 'text',
      placeholder: placeholder || '',
      value: value || '',
      style: {
        padding: '8px 10px',
        borderRadius: '8px',
        border: '1px solid #cbd5e1',
        fontSize: '13px',
        width: width || '160px',
        boxSizing: 'border-box'
      }
    });
  }

  function makeSelect(options, initialVal) {
    var sel = el('select', {
      style: {
        padding: '8px 10px',
        borderRadius: '8px',
        border: '1px solid #cbd5e1',
        fontSize: '13px',
        background: '#ffffff'
      }
    });
    options.forEach(function (opt) {
      var o = el('option', { value: opt.value }, opt.label);
      if (opt.value === initialVal) o.selected = true;
      sel.appendChild(o);
    });
    return sel;
  }

  function sectionCard(title) {
    var card = el('div', {
      style: {
        border: '1px solid #e2e8f0',
        borderRadius: '12px',
        padding: '14px 16px',
        background: '#f8fafc',
        marginBottom: '14px'
      }
    });
    card.appendChild(el('div', {
      style: { fontWeight: '700', fontSize: '14px', color: '#0f172a', marginBottom: '10px' }
    }, title));
    return card;
  }

  function buildPanelContent(container) {
    clear(container);

    // Header
    var header = el('div', {
      className: 'card-head',
      style: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: '14px',
        gap: '10px',
        flexWrap: 'wrap'
      }
    });
    var titleWrap = el('div', {});
    titleWrap.appendChild(el('h3', { style: { margin: '0 0 4px 0', fontSize: '18px', fontWeight: '800' } }, '🧾 光貿電子發票管理中心'));
    titleWrap.appendChild(el('p', { className: 'card-desc', style: { margin: '0', fontSize: '13px', color: '#64748b' } },
      '支援雙公司統編統計、發票狀態與明細查詢、開立測試／補開、折讓單管理；銷售單作廢與退換貨將自動聯動此處光貿 API。'));
    header.appendChild(titleWrap);

    var issuerSel = makeSelect([
      { value: 'A', label: '操作單位：統編 A' },
      { value: 'B', label: '操作單位：統編 B' }
    ], state.issuerCode);
    issuerSel.addEventListener('change', function () { state.issuerCode = issuerSel.value; });
    header.appendChild(issuerSel);
    container.appendChild(header);

    // Status Bar
    var statusBar = el('div', {
      style: {
        display: 'flex',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '8px',
        marginBottom: '12px'
      }
    });
    state.statusBoxEl = statusBar;
    container.appendChild(statusBar);

    // Result Banner
    state.resultEl = el('div', {
      style: {
        display: 'none',
        border: '1px solid #0f766e',
        borderRadius: '10px',
        padding: '10px 12px',
        marginBottom: '14px'
      }
    });
    container.appendChild(state.resultEl);

    // Section 1: Monthly Summary
    var secSum = sectionCard('📊 當月雙統編金額統計');
    var sumRow = el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap' } });
    var ymInput = el('input', {
      type: 'month',
      value: currentYm(),
      style: { padding: '7px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13px' }
    });
    state.ymInputEl = ymInput;
    sumRow.appendChild(ymInput);
    sumRow.appendChild(makeBtn('重新統計', '#0284c7', function () { refreshSummary(ymInput.value); }));
    secSum.appendChild(sumRow);
    state.summaryBoxEl = el('div', {});
    secSum.appendChild(state.summaryBoxEl);
    container.appendChild(secSum);

    // Section 2: Query Status / Details / Void
    var secOps = sectionCard('🔍 發票查詢與作廢');
    var opsRow = el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' } });
    var invInput = makeInput('發票號碼（例 AE30103626）', '', '200px');
    var saleIdInput = makeInput('關聯銷售單號（選填）', '', '180px');
    var voidReasonInput = makeInput('作廢原因', '銷貨退回／輸入錯誤', '190px');
    opsRow.appendChild(invInput);
    opsRow.appendChild(saleIdInput);
    opsRow.appendChild(voidReasonInput);
    secOps.appendChild(opsRow);

    var opsBtns = el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' } });
    opsBtns.appendChild(makeBtn('查上傳狀態', '#0f766e', async function () {
      try {
        var r = await callApi('queryEInvoiceStatus', { invoiceNumber: invInput.value.trim(), issuerCode: state.issuerCode });
        showResult('發票上傳狀態查詢成功', r.data, false);
      } catch (e) { showResult('查詢狀態失敗', e.message, true); }
    }));
    opsBtns.appendChild(makeBtn('查發票明細', '#0369a1', async function () {
      try {
        var r = await callApi('queryEInvoice', { invoiceNumber: invInput.value.trim(), issuerCode: state.issuerCode });
        showResult('發票明細查詢成功', r.data, false);
      } catch (e) { showResult('查詢明細失敗', e.message, true); }
    }));
    opsBtns.appendChild(makeBtn('作廢發票', '#dc2626', async function () {
      var no = invInput.value.trim().toUpperCase();
      if (!no) { showResult('缺少發票號碼', '請先輸入欲作廢的 10 碼發票號碼', true); return; }
      if (!window.confirm('確定要作廢發票「' + no + '」嗎？此動作會同步標記銷售商品明細為已作廢。')) return;
      try {
        var r = await callApi('voidEInvoice', {
          invoiceNumber: no,
          reason: voidReasonInput.value.trim(),
          issuerCode: state.issuerCode,
          sale_id: saleIdInput.value.trim()
        });
        showResult('發票作廢成功', r.data, false);
        refreshSummary(ymInput.value);
      } catch (e) { showResult('作廢失敗', e.message, true); }
    }));
    secOps.appendChild(opsBtns);
    container.appendChild(secOps);

    // Section 3: Quick Issue (Test or Manual Reissue)
    var secIssue = sectionCard('⚡ 快速開立電子發票（支援測試與補開）');
    var iRow = el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' } });
    var iType = makeSelect([
      { value: '二聯式', label: '二聯式' },
      { value: '三聯式', label: '三聯式' }
    ], '二聯式');
    var iTaxType = makeSelect([
      { value: '應稅', label: '課稅別：應稅' },
      { value: '零稅率', label: '課稅別：零稅率' },
      { value: '免稅', label: '課稅別：免稅' }
    ], '應稅');
    var iName = makeInput('品名', '測試商品', '150px');
    var iAmt = makeInput('金額', '100', '90px');
    var iBan = makeInput('買受人統編（三聯必填）', '', '165px');
    var iBuyer = makeInput('抬頭（選填）', '', '140px');
    var iCarrier = makeInput('手機條碼（選填 /ABC1234）', '', '185px');
    iRow.appendChild(iType);
    iRow.appendChild(iTaxType);
    iRow.appendChild(iName);
    iRow.appendChild(iAmt);
    iRow.appendChild(iBan);
    iRow.appendChild(iBuyer);
    iRow.appendChild(iCarrier);
    secIssue.appendChild(iRow);

    var iBtns = el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' } });
    iBtns.appendChild(makeBtn('驗證手機條碼', '#475569', async function () {
      try {
        var r = await callApi('verifyMobileBarcode', { barcode: iCarrier.value.trim(), issuerCode: state.issuerCode });
        showResult('手機條碼驗證成功', r.data, false);
      } catch (e) { showResult('條碼驗證失敗', e.message, true); }
    }));
    iBtns.appendChild(makeBtn('反查統編抬頭（選填）', '#64748b', async function () {
      try {
        var r = await callApi('lookupCompanyByTaxId', { taxId: iBan.value.trim(), issuerCode: state.issuerCode });
        if (r.data && r.data.companyName) iBuyer.value = r.data.companyName;
        showResult('統編反查成功', r.data, false);
      } catch (e) { showResult('統編反查失敗（不影響開立）', e.message, true); }
    }));
    iBtns.appendChild(makeBtn('送出開立發票', '#0f766e', async function () {
      var amt = Math.round(Number(iAmt.value || 0));
      if (amt <= 0) { showResult('金額錯誤', '金額必須大於 0 元', true); return; }
      var code = iCarrier.value.trim().toUpperCase();
      try {
        var payload = {
          orderId: 'ADM-' + Date.now(),
          issuerCode: state.issuerCode,
          invoiceType: iType.value,
          taxType: iTaxType.value,
          invoiceTaxId: iBan.value.trim(),
          buyerName: iBuyer.value.trim(),
          carrierType: code ? '手機條碼' : '紙本',
          carrierCode: code,
          netTotal: amt,
          items: [{ name: iName.value.trim() || '商品', qty: 1, unitPrice: amt }]
        };
        var r = await callApi('issueEInvoice', payload);
        if (r.data && r.data.invoiceNumber) invInput.value = r.data.invoiceNumber;
        showResult('發票開立成功', r.data, false);
        refreshSummary(ymInput.value);
      } catch (e) { showResult('開立失敗', e.message, true); }
    }));
    secIssue.appendChild(iBtns);
    container.appendChild(secIssue);

    // Section 4: Allowance
    var secAlw = sectionCard('↩️ 折讓單管理');
    var aRow = el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' } });
    var aAmt = makeInput('折讓金額', '', '110px');
    var aDate = makeInput('原發票日期 YYYYMMDD', '', '180px');
    var aNo = makeInput('折讓單號（作廢用）', '', '180px');
    aRow.appendChild(aAmt);
    aRow.appendChild(aDate);
    aRow.appendChild(aNo);
    secAlw.appendChild(aRow);

    var aBtns = el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '10px' } });
    aBtns.appendChild(makeBtn('開立折讓單', '#d97706', async function () {
      var no = invInput.value.trim().toUpperCase();
      var amt = Math.round(Number(aAmt.value || 0));
      if (!no || amt <= 0) { showResult('參數不足', '請於上方輸入原發票號碼並填寫折讓金額', true); return; }
      try {
        var r = await callApi('issueEInvoiceAllowance', {
          issuerCode: state.issuerCode,
          invoiceNumber: no,
          originalInvoiceDate: aDate.value.trim(),
          taxType: iTaxType.value,
          isB2B: iType.value === '三聯式',
          buyerTaxId: iBan.value.trim(),
          buyerName: iBuyer.value.trim() || '消費者',
          items: [{ name: iName.value.trim() || '商品折讓', qty: 1, unitPrice: amt }]
        });
        if (r.data && r.data.allowanceNumber) aNo.value = r.data.allowanceNumber;
        showResult('折讓單開立成功', r.data, false);
      } catch (e) { showResult('折讓開立失敗', e.message, true); }
    }));
    aBtns.appendChild(makeBtn('作廢折讓單', '#b91c1c', async function () {
      var alNo = aNo.value.trim();
      if (!alNo) { showResult('缺少折讓單號', '請先輸入欲作廢的折讓單號', true); return; }
      if (!window.confirm('確定要作廢折讓單「' + alNo + '」嗎？')) return;
      try {
        var r = await callApi('voidEInvoiceAllowance', {
          allowanceNumber: alNo,
          reason: voidReasonInput.value.trim() || '折讓作廢',
          issuerCode: state.issuerCode
        });
        showResult('折讓單作廢成功', r.data, false);
      } catch (e) { showResult('折讓作廢失敗', e.message, true); }
    }));
    secAlw.appendChild(aBtns);
    container.appendChild(secAlw);
  }

  function removeLegacyFloatingButton() {
    var legacyBtn = document.getElementById('btn-open-amego-panel');
    if (legacyBtn && legacyBtn.parentNode) legacyBtn.parentNode.removeChild(legacyBtn);
    var legacyOverlay = document.getElementById('amego-invoice-modal-overlay');
    if (legacyOverlay && legacyOverlay.parentNode) legacyOverlay.parentNode.removeChild(legacyOverlay);
  }

  function mountInline() {
    removeLegacyFloatingButton();
    var root = document.getElementById('pos-invoice-root');
    if (!root) return false;
    state.rootEl = root;
    if (!state.mounted) {
      buildPanelContent(root);
      state.mounted = true;
    }
    refreshStatus();
    refreshSummary(state.ymInputEl ? state.ymInputEl.value : currentYm());
    return true;
  }

  function openModal() {
    // 相容舊呼叫：自動切換至左側「POS 系統 ／ 電子發票管理」分頁
    var navItem = document.querySelector('.nav-item[data-tab="tab-pos-invoice"]');
    if (navItem && typeof navItem.click === 'function') {
      navItem.click();
    }
    mountInline();
  }

  function init() {
    removeLegacyFloatingButton();
    var root = document.getElementById('pos-invoice-root');
    if (root && !state.mounted) {
      buildPanelContent(root);
      state.mounted = true;
    }
    if (typeof AdminCore !== 'undefined' && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-pos-invoice', function () {
        mountInline();
      });
    }
    var navItem = document.querySelector('.nav-item[data-tab="tab-pos-invoice"]');
    if (navItem) {
      navItem.addEventListener('click', function () {
        setTimeout(mountInline, 0);
      });
    }
  }

  return {
    init: init,
    mountInline: mountInline,
    openModal: openModal,
    refreshStatus: refreshStatus,
    refreshSummary: refreshSummary
  };
})();
