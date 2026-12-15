// =========================================================================
// AdminPosReturns — 模組拆分檔 Part 2/2 (admin-pos-returns-p2.js)
// 載入順序無關：自動合併至 window.AdminPosReturns
// =========================================================================
window.AdminPosReturns = Object.assign(window.AdminPosReturns || {}, {
  _buildExchangePickerSection: function() {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'margin-top:14px; padding-top:12px; border-top:1px dashed #cbd5e1;';

    const headRow = document.createElement('div');
    headRow.style.cssText = 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;';
    const title = document.createElement('strong');
    title.style.fontSize = '13px';
    title.textContent = '2. 挑選換出新品（自動建立關聯 EXC- 換貨補單並扣庫存）';

    const excLocSel = document.createElement('select');
    excLocSel.className = 'input-ctrl';
    [{ v: '倉庫', l: '換出扣帳：🟦 倉庫' }, { v: '門市', l: '換出扣帳：🟩 門市' }].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l;
      if (this.exchangeLocation === o.v) opt.selected = true;
      excLocSel.appendChild(opt);
    });
    excLocSel.addEventListener('change', () => { this.exchangeLocation = excLocSel.value; this._renderWorkspace(); });
    headRow.appendChild(title); headRow.appendChild(excLocSel);
    wrap.appendChild(headRow);

    const scanBar = document.createElement('div');
    scanBar.className = 'toolbar-group';
    scanBar.style.cssText = 'margin-bottom:8px; gap:8px; align-items:flex-start; flex-wrap:wrap;';
    const acWrap = document.createElement('div'); acWrap.className = 'pos-ac-wrap';
    const inp = document.createElement('input');
    inp.type = 'text'; inp.id = 'ret-exc-scan-input'; inp.className = 'input-ctrl full-width'; inp.style.background = '#ffffff';
    inp.placeholder = '📷 刷入換出商品 QR Code 或輸入編號／品名加入...';
    const acList = document.createElement('div'); acList.className = 'pos-ac-list';
    acWrap.appendChild(inp); acWrap.appendChild(acList);

    const addExcProd = prod => {
      const avail = this.exchangeLocation === '門市' ? Number(prod.stAvailable || 0) : Number(prod.whAvailable ?? prod.available ?? 0);
      if (avail <= 0) { alert(`🚨 【${this.exchangeLocation}】商品 [${prod.id}] 可用庫存為 0 件！`); return; }
      const ex = this.exchangeCart.find(x => x.normId === prod.normId);
      if (ex) {
        if (ex.qty + 1 > avail) { alert(`⚠️ 已達【${this.exchangeLocation}】可用上限 (${avail} 件)`); return; }
        ex.qty += 1;
      } else {
        this.exchangeCart.push({
          productId: prod.id, normId: prod.normId, name: prod.name,
          unitPrice: Number(prod.price || 0), qty: 1,
          whAvailable: Number(prod.whAvailable ?? prod.available ?? 0), stAvailable: Number(prod.stAvailable || 0)
        });
      }
      inp.value = ''; acList.classList.remove('open');
      this._renderWorkspace();
    };

    if (window.AdminPos) {
      AdminPos._bindHybridScanInput(
        inp,
        rawVal => {
          const hit = AdminPos._findProduct(rawVal) || (AdminPos._searchProducts(rawVal, 2)[0] || null);
          if (!hit) { alert(`查無商品「${rawVal}」`); return; }
          addExcProd(hit);
        },
        val => AdminPos._renderProductAutocomplete(acList, val, null, this.exchangeLocation, addExcProd)
      );
    }

    scanBar.appendChild(acWrap);
    wrap.appendChild(scanBar);

    const tWrap = document.createElement('div'); tWrap.className = 'table-wrap'; tWrap.style.background = '#ffffff';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['換出商品', '該據點可用', '換出單價', '數量', '小計', '刪'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; hTr.appendChild(th);
    });
    thead.appendChild(hTr); tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    if (this.exchangeCart.length === 0) {
      const tr = document.createElement('tr'); const td = document.createElement('td');
      td.colSpan = 6; td.className = 'empty-cell'; td.textContent = '請於上方刷碼或搜尋加入要換出的新商品';
      tr.appendChild(td); tbody.appendChild(tr);
    } else {
      this.exchangeCart.forEach((it, idx) => {
        const avail = this.exchangeLocation === '門市' ? it.stAvailable : it.whAvailable;
        const tr = document.createElement('tr');
        const tdP = document.createElement('td'); tdP.textContent = `[${it.productId}] ${it.name}`;
        const tdA = document.createElement('td'); tdA.textContent = `${avail} 件`;

        const tdPr = document.createElement('td');
        const pInp = document.createElement('input'); pInp.type = 'number'; pInp.min = '0'; pInp.className = 'input-ctrl'; pInp.style.width = '80px'; pInp.value = String(it.unitPrice);
        pInp.addEventListener('change', () => { it.unitPrice = Math.max(0, Math.round(Number(pInp.value) || 0)); this._renderWorkspace(); });
        tdPr.appendChild(pInp);

        const tdQ = document.createElement('td');
        const qInp = document.createElement('input'); qInp.type = 'number'; qInp.min = '1'; qInp.max = String(Math.max(1, avail)); qInp.className = 'input-ctrl'; qInp.style.width = '66px'; qInp.value = String(it.qty);
        qInp.addEventListener('change', () => { it.qty = Math.max(1, Math.min(avail, Math.floor(Number(qInp.value) || 1))); this._renderWorkspace(); });
        tdQ.appendChild(qInp);

        const tdS = document.createElement('td'); tdS.style.fontWeight = '700'; tdS.textContent = this._fmtMoney(it.unitPrice * it.qty);
        const tdD = document.createElement('td');
        const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'btn btn-danger btn-xs'; rm.textContent = '✕';
        rm.addEventListener('click', () => { this.exchangeCart.splice(idx, 1); this._renderWorkspace(); });
        tdD.appendChild(rm);

        tr.appendChild(tdP); tr.appendChild(tdA); tr.appendChild(tdPr); tr.appendChild(tdQ); tr.appendChild(tdS); tr.appendChild(tdD);
        tbody.appendChild(tr);
      });
    }
    tbl.appendChild(tbody); tWrap.appendChild(tbl); wrap.appendChild(tWrap);
    return wrap;
  },

  _buildSalePickerBox: function() {
    const box = document.createElement('div');
    box.className = 'ret-work-box';

    const head = document.createElement('div');
    head.style.cssText = 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;';
    const t = document.createElement('strong');
    t.style.fontSize = '13.5px';
    t.textContent = '請選擇近期正式銷售單辦理退貨、換貨或整筆作廢（顯示最新 80 筆）';
    const inp = document.createElement('input');
    inp.type = 'text'; inp.className = 'input-ctrl'; inp.style.cssText = 'min-width:220px; background:#ffffff;';
    inp.placeholder = '篩選單號、客戶或商品...';
    inp.value = this.salePickerSearch;
    inp.addEventListener('input', () => { this.salePickerSearch = inp.value; this._renderWorkspace(); });
    head.appendChild(t); head.appendChild(inp);
    box.appendChild(head);

    const kw = String(this.salePickerSearch || '').trim().toLowerCase();
    const list = this.recentSales.filter(s => {
      if (s.docStatus === '已作廢') return false;
      if (!kw) return true;
      const itemsTxt = (s.items || []).map(i => `${i.productId} ${i.name}`).join(' ').toLowerCase();
      return String(s.sale_id || '').toLowerCase().includes(kw) ||
        String(s.customerName || '').toLowerCase().includes(kw) || itemsTxt.includes(kw);
    }).slice(0, 20);

    const tWrap = document.createElement('div'); tWrap.className = 'table-wrap scroll-box-md'; tWrap.style.background = '#ffffff';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['成交時間 / 單號', '據點 / 客戶', '實收 / 收款', '狀態', '操作'].forEach(txt => {
      const th = document.createElement('th'); th.textContent = txt; hTr.appendChild(th);
    });
    thead.appendChild(hTr); tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    if (list.length === 0) {
      const tr = document.createElement('tr'); const td = document.createElement('td');
      td.colSpan = 5; td.className = 'empty-cell'; td.textContent = this.loaded ? '查無可辦理退換貨之銷售單' : '載入近期銷售單中...';
      tr.appendChild(td); tbody.appendChild(tr);
    } else {
      list.forEach(s => {
        const tr = document.createElement('tr');
        const td1 = document.createElement('td'); td1.textContent = `${s.createdAt} (${s.sale_id})`;
        const td2 = document.createElement('td'); td2.textContent = `[${s.location || '倉庫'}] ${s.customerName}`;
        const td3 = document.createElement('td'); td3.textContent = `${this._fmtMoney(s.netTotal)} (${s.paymentMethod})`;
        const td4 = document.createElement('td'); td4.textContent = s.docStatus || '正常';
        const td5 = document.createElement('td');
        const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn btn-primary btn-xs';
        btn.textContent = '選擇辦理退換／作廢';
        btn.addEventListener('click', () => {
          const inpEl = document.getElementById('ret-sale-id-input');
          if (inpEl) inpEl.value = s.sale_id;
          this.loadSaleForReturn(s.sale_id);
        });
        td5.appendChild(btn);
        tr.appendChild(td1); tr.appendChild(td2); tr.appendChild(td3); tr.appendChild(td4); tr.appendChild(td5);
        tbody.appendChild(tr);
      });
    }
    tbl.appendChild(tbody); tWrap.appendChild(tbl); box.appendChild(tWrap);
    return box;
  },

  // ================= 4. 提交交易與發票折讓單號回填 =================

  voidActiveSale: async function() {
    if (!this.activeDetail || !this.activeDetail.sale) return;
    const s = this.activeDetail.sale;
    const reason = prompt(`⚠️ 確定要將銷售單 [${s.sale_id}]（實收 ${this._fmtMoney(s.netTotal)}）整筆作廢並全數回補至【${s.location}】嗎？\n請務必填寫作廢原因：`);
    if (reason === null) return;
    if (!reason.trim()) { alert('請填寫作廢原因！'); return; }

    try {
      const json = await AdminCore.apiPost('voidSaleRecord', { sale_id: s.sale_id, reason: reason.trim() });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      alert('✅ ' + (json.message || '銷售單已整筆作廢並回補庫存'));
      this.activeDetail = null;
      await this.loadOverview();
      if (window.AdminPos) AdminPos.loadBootstrap();
    } catch (err) {
      alert('❌ 作廢失敗：' + err.message);
    }
  },

  submitReturnOrExchange: async function() {
    if (this.isSubmitting || !this.activeDetail) return;
    const reason = (document.getElementById('ret-reason-input')?.value || '').trim();
    if (!reason) { alert('請填寫退換貨原因以便留存稽核紀錄！'); return; }

    const returnItems = (this.activeDetail.items || [])
      .filter(it => Number(this.returnQtyMap[it.normId] || 0) > 0)
      .map(it => ({ productId: it.productId, qty: Number(this.returnQtyMap[it.normId]) }));
    if (returnItems.length === 0) { alert('請至少填寫 1 件退回數量！'); return; }

    const modeLabel = this.workMode === 'EXCHANGE' ? '換貨（一退一換）' : '部分退貨';
    if (!confirm(`確定辦理【${modeLabel}】？\n• 原銷售單：${this.activeDetail.sale.sale_id}\n• 退回據點：${this.returnLocation}\n• 收退方式：${this.settlementMethod}\n• 原因：${reason}`)) return;

    this.isSubmitting = true;
    const btn = document.getElementById('btn-ret-submit');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 鎖定處理中...'; }

    try {
      const json = await AdminCore.apiPost('processReturnOrExchange', {
        mode: this.workMode,
        sale_id: this.activeDetail.sale.sale_id,
        returnLocation: this.returnLocation,
        exchangeLocation: this.exchangeLocation,
        settlementMethod: this.settlementMethod,
        reason: reason,
        returnItems: returnItems,
        exchangeItems: this.workMode === 'EXCHANGE'
          ? this.exchangeCart.map(it => ({ productId: it.productId, qty: it.qty, unitPrice: it.unitPrice }))
          : []
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }

      const d = json.data || {};
      const diffTxt = d.netSettlement > 0
        ? `客補差額 +${this._fmtMoney(d.netSettlement)}`
        : (d.netSettlement < 0 ? `店退金額 ${this._fmtMoney(Math.abs(d.netSettlement))}` : '等值無差額');
      alert(
        `✅ 退換貨完成！單號：${d.return_id || ''}\n` +
        (d.exchangeSaleId ? `• 換貨新單號：${d.exchangeSaleId}\n` : '') +
        `• 差額結算：${diffTxt}（${d.settlementMethod || '無'}）\n` +
        `• 發票狀態：${d.invoiceAction || ''}`
      );

      this.activeDetail = null;
      await this.loadOverview();
      if (window.AdminPos) AdminPos.loadBootstrap();
    } catch (err) {
      alert('❌ 辦理退換貨失敗：' + err.message);
    } finally {
      this.isSubmitting = false;
      if (btn) btn.disabled = false;
    }
  },

  _renderHistoryTable: function() {
    const tbody = document.getElementById('ret-history-tbody');
    if (!tbody) return;
    tbody.textContent = '';

    const kw = String(this.historySearch || '').trim().toLowerCase();
    const list = this.returnsList.filter(r => {
      if (!kw) return true;
      const itemsTxt = (r.items || []).map(i => `${i.productId} ${i.name}`).join(' ').toLowerCase();
      return `${r.return_id} ${r.originalSaleId} ${r.exchangeSaleId} ${r.customerName} ${r.reason} ${itemsTxt}`.toLowerCase().includes(kw);
    });

    if (list.length === 0) {
      const tr = document.createElement('tr'); const td = document.createElement('td');
      td.colSpan = 6; td.className = 'empty-cell'; td.textContent = '尚無退換貨單歷史紀錄';
      tr.appendChild(td); tbody.appendChild(tr); return;
    }

    list.forEach(r => {
      const tr = document.createElement('tr');

      const td1 = document.createElement('td');
      const idEl = document.createElement('strong'); idEl.textContent = r.return_id;
      const tEl = document.createElement('div'); tEl.style.cssText = 'font-size:11.5px; color:#64748b;'; tEl.textContent = r.createdAt;
      td1.appendChild(idEl); td1.appendChild(tEl);

      const td2 = document.createElement('td');
      const tp = document.createElement('span');
      tp.className = 'pill ' + (r.type === '換貨' ? 'pill-new' : 'pill-wait');
      tp.textContent = r.type;
      const refDiv = document.createElement('div'); refDiv.style.cssText = 'font-size:11.5px; color:#334155; margin-top:3px;';
      refDiv.textContent = `原單：${r.originalSaleId}` + (r.exchangeSaleId ? ` ➔ 新單：${r.exchangeSaleId}` : '');
      td2.appendChild(tp); td2.appendChild(refDiv);

      const td3 = document.createElement('td');
      td3.textContent = `${r.customerName}（退:${r.returnLocation}${r.exchangeLocation ? ' / 換:' + r.exchangeLocation : ''}）`;

      const td4 = document.createElement('td');
      td4.style.fontSize = '12px';
      td4.textContent = (r.items || []).map(it => `[${it.direction}] ${it.productId}×${it.qty}`).join('、') || '—';

      const td5 = document.createElement('td');
      td5.className = r.netSettlement > 0 ? 'ret-diff-pos' : (r.netSettlement < 0 ? 'ret-diff-neg' : '');
      td5.textContent = r.netSettlement === 0
        ? '等值 ($0)'
        : `${r.netSettlement > 0 ? '客補 +' : '店退 -'}${this._fmtMoney(Math.abs(r.netSettlement))} (${r.settlementMethod})`;

      const td6 = document.createElement('td');
      const invLine = document.createElement('div'); invLine.style.fontSize = '12px';
      invLine.textContent = `${r.invoiceAction}${r.allowanceNo ? '：' + r.allowanceNo : ''}`;
      const opLine = document.createElement('div'); opLine.style.cssText = 'font-size:11.5px; color:#64748b;';
      opLine.textContent = `${r.operator}${r.reason ? '｜' + r.reason : ''}`;
      td6.appendChild(invLine); td6.appendChild(opLine);

      if (!r.allowanceNo && String(r.invoiceAction || '').includes('折讓')) {
        const bAll = document.createElement('button');
        bAll.type = 'button'; bAll.className = 'btn btn-outline btn-xs'; bAll.style.marginTop = '4px';
        bAll.textContent = '🧾 登錄折讓單號';
        bAll.addEventListener('click', async () => {
          const no = prompt(`請輸入退換貨單 [${r.return_id}] 對應的電子發票折讓單號：`);
          if (!no || !no.trim()) return;
          try {
            const json = await AdminCore.apiPost('updateReturnInvoiceAllowance', { return_id: r.return_id, allowanceNo: no.trim() });
            if (json.status !== 'success') throw new Error(json.message);
            alert('✅ 折讓單號已登錄完成');
            await this.loadOverview();
          } catch (err) {
            alert('❌ 登錄失敗：' + err.message);
          }
        });
        td6.appendChild(bAll);
      }

      tr.appendChild(td1); tr.appendChild(td2); tr.appendChild(td3);
      tr.appendChild(td4); tr.appendChild(td5); tr.appendChild(td6);
      tbody.appendChild(tr);
    });
  }
});
