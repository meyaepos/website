// =========================================================================
// AdminPos — 模組拆分檔 Part 3/4 (admin-pos-p3.js)
// 載入順序無關：自動合併至 window.AdminPos
// =========================================================================
window.AdminPos = Object.assign(window.AdminPos || {}, {
  _buildDiscountAndTotalBox: function(mode) {
    const isRetail = mode === 'retail';
    const cart = isRetail ? this.retailCart : this.directCart;
    const discMode = isRetail ? this.retailDiscountMode : this.directDiscountMode;
    const discRate = isRetail ? this.retailDiscountRate : this.directDiscountRate;
    const discAmt = isRetail ? this.retailDiscountAmount : this.directDiscountAmount;
    const rerender = () => isRetail ? this._renderRetailWorkspace() : this._renderDirectWorkspace();

    const fin = this._calcFinancialSummary(cart, discMode, discRate, discAmt);
    const box = document.createElement('div');
    box.className = 'pos-total-summary';

    const rowSpec = document.createElement('div');
    rowSpec.className = 'pos-total-row';
    const sL = document.createElement('span');
    sL.textContent = `商品原小計（共 ${fin.totalUnits} 件）`;
    const sR = document.createElement('span');
    sR.textContent = this._fmtMoney(fin.grossTotal);
    rowSpec.appendChild(sL); rowSpec.appendChild(sR);
    box.appendChild(rowSpec);

    if (fin.specialSubtotal > 0) {
      const rowSp = document.createElement('div');
      rowSp.className = 'pos-total-row';
      rowSp.style.color = '#c2410c';
      const spL = document.createElement('span');
      spL.textContent = '🏷️ 特價品小計（不參與整筆折）';
      const spR = document.createElement('span');
      spR.textContent = this._fmtMoney(fin.specialSubtotal);
      rowSp.appendChild(spL); rowSp.appendChild(spR);
      box.appendChild(rowSp);
    }

    const rowDisc = document.createElement('div');
    rowDisc.className = 'pos-total-row';
    const modeSel = document.createElement('select');
    modeSel.className = 'input-ctrl';
    modeSel.style.cssText = 'padding:4px 6px; font-size:12px;';
    [{ v: 'RATE', l: '整筆打折 (%)' }, { v: 'AMOUNT', l: '整筆折讓 ($)' }].forEach(o => {
      const opt = document.createElement('option');
      opt.value = o.v; opt.textContent = o.l;
      if (discMode === o.v) opt.selected = true;
      modeSel.appendChild(opt);
    });
    modeSel.addEventListener('change', () => {
      if (isRetail) this.retailDiscountMode = modeSel.value; else this.directDiscountMode = modeSel.value;
      rerender();
    });

    const valInp = document.createElement('input');
    valInp.type = 'number';
    valInp.className = 'input-ctrl';
    valInp.style.cssText = 'width:88px; text-align:right; padding:4px 8px;';
    if (discMode === 'RATE') {
      valInp.min = '1'; valInp.max = '100';
      valInp.value = String(fin.safeRatePct);
      valInp.title = '輸入 85 代表非特價品打 85 折，100 代表不折';
      valInp.addEventListener('change', () => {
        const pct = Math.max(1, Math.min(100, Math.round(Number(valInp.value) || 100)));
        if (isRetail) this.retailDiscountRate = pct; else this.directDiscountRate = pct;
        rerender();
      });
    } else {
      valInp.min = '0';
      valInp.value = String(discAmt || 0);
      valInp.title = '折讓上限為非特價品小計';
      valInp.addEventListener('change', () => {
        const amt = Math.max(0, Math.round(Number(valInp.value) || 0));
        if (isRetail) this.retailDiscountAmount = amt; else this.directDiscountAmount = amt;
        rerender();
      });
    }
    rowDisc.appendChild(modeSel);
    rowDisc.appendChild(valInp);
    box.appendChild(rowDisc);

    if (fin.discountAmount > 0) {
      const rowOff = document.createElement('div');
      rowOff.className = 'pos-total-row';
      rowOff.style.color = '#15803d';
      const oL = document.createElement('span');
      oL.textContent = discMode === 'RATE'
        ? `整筆 ${fin.safeRatePct} 折（對可折 ${this._fmtMoney(fin.discountableSubtotal)}）`
        : '整筆折讓金額';
      const oR = document.createElement('span');
      oR.textContent = '-' + this._fmtMoney(fin.discountAmount);
      rowOff.appendChild(oL); rowOff.appendChild(oR);
      box.appendChild(rowOff);
    }

    const rowGrand = document.createElement('div');
    rowGrand.className = 'pos-total-grand';
    const grL = document.createElement('span');
    grL.textContent = isRetail ? '門市實收總金額' : '倉庫實收總金額';
    const grR = document.createElement('span');
    grR.style.color = '#15803d';
    grR.textContent = this._fmtMoney(fin.netTotal);
    rowGrand.appendChild(grL); rowGrand.appendChild(grR);
    box.appendChild(rowGrand);

    return { box, fin };
  },

  _buildInvoiceSection: function(mode) {
    const isRetail = mode === 'retail';
    const invType = isRetail ? this.retailInvoiceType : this.directInvoiceType;
    const taxId = isRetail ? this.retailInvoiceTaxId : this.directInvoiceTaxId;
    const carrierType = isRetail ? this.retailCarrierType : this.directCarrierType;
    const carrierCode = isRetail ? this.retailCarrierCode : this.directCarrierCode;
    const rerender = () => isRetail ? this._renderRetailWorkspace() : this._renderDirectWorkspace();

    const box = document.createElement('div');
    box.className = 'pos-inv-box';

    const lbl = document.createElement('label');
    lbl.className = 'field-label';
    lbl.textContent = '🧾 電子發票設定（預埋欄位・未來自動對接開立）';
    box.appendChild(lbl);

    const row1 = document.createElement('div');
    row1.style.cssText = 'display:grid; grid-template-columns:1fr 1fr; gap:6px;';

    const tSel = document.createElement('select');
    tSel.className = 'input-ctrl';
    ['二聯式', '三聯式', '免開發票'].forEach(t => {
      const o = document.createElement('option'); o.value = t; o.textContent = t;
      if (invType === t) o.selected = true;
      tSel.appendChild(o);
    });
    tSel.addEventListener('change', () => {
      if (isRetail) this.retailInvoiceType = tSel.value; else this.directInvoiceType = tSel.value;
      rerender();
    });
    row1.appendChild(tSel);

    if (invType === '三聯式') {
      const taxInp = document.createElement('input');
      taxInp.type = 'text';
      taxInp.maxLength = 8;
      taxInp.className = 'input-ctrl';
      taxInp.placeholder = '買受人 8 碼統編';
      taxInp.value = taxId;
      taxInp.addEventListener('input', () => {
        const clean = taxInp.value.replace(/\D/g, '').slice(0, 8);
        if (isRetail) this.retailInvoiceTaxId = clean; else this.directInvoiceTaxId = clean;
      });
      row1.appendChild(taxInp);
    } else if (invType === '二聯式') {
      const cSel = document.createElement('select');
      cSel.className = 'input-ctrl';
      ['紙本', '手機條碼', '自然人憑證', '愛心碼'].forEach(c => {
        const o = document.createElement('option'); o.value = c; o.textContent = '載具：' + c;
        if (carrierType === c) o.selected = true;
        cSel.appendChild(o);
      });
      cSel.addEventListener('change', () => {
        if (isRetail) this.retailCarrierType = cSel.value; else this.directCarrierType = cSel.value;
        rerender();
      });
      row1.appendChild(cSel);
    }
    box.appendChild(row1);

    if (invType === '二聯式' && carrierType !== '紙本') {
      const codeInp = document.createElement('input');
      codeInp.type = 'text';
      codeInp.className = 'input-ctrl full-width';
      codeInp.style.marginTop = '6px';
      codeInp.placeholder = carrierType === '手機條碼' ? '例：/ABC1234（斜線＋7碼）' : '輸入載具編號或愛心碼';
      codeInp.value = carrierCode;
      codeInp.addEventListener('input', () => {
        const v = codeInp.value.trim().toUpperCase().slice(0, 32);
        if (isRetail) this.retailCarrierCode = v; else this.directCarrierCode = v;
      });
      box.appendChild(codeInp);
    }

    return box;
  },

  // ================= 4. 分頁一：門市 POS (`tab-pos-retail`・嚴格鎖定 🟩 門市扣倉) =================

  _renderRetailScaffold: function() {
    const root = document.getElementById('pos-retail-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '門市 POS（鎖定 🟩 門市扣倉・多層折扣・特價品防重折）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '門市櫃檯專用收銀介面，支援 2D 掃描器連刷、現金找零、單品與整筆折扣、特價品鎖定及電子發票預埋。';
    titleWrap.appendChild(h3); titleWrap.appendChild(desc);

    const btnReload = document.createElement('button');
    btnReload.type = 'button'; btnReload.id = 'btn-pos-reload-retail'; btnReload.className = 'btn btn-outline';
    btnReload.textContent = '🔄 同步庫存與單據';
    btnReload.addEventListener('click', () => this.loadBootstrap());

    head.appendChild(titleWrap); head.appendChild(btnReload);
    root.appendChild(head);

    const ws = document.createElement('div');
    ws.id = 'pos-retail-workspace';
    root.appendChild(ws);
    this._renderRetailWorkspace();
  },

  _renderRetailWorkspace: function() {
    const ws = document.getElementById('pos-retail-workspace');
    if (!ws) return;
    ws.textContent = '';

    const grid = document.createElement('div');
    grid.className = 'pos-grid-2col';
    grid.appendChild(this._buildCartLeftColumn('retail'));

    const rightBox = document.createElement('div');
    rightBox.className = 'pos-checkout-panel';

    const custLbl = document.createElement('label');
    custLbl.className = 'field-label';
    custLbl.textContent = '客戶身分（預設門市一般客・選會員自動帶入等級批價與折數）';
    const custSel = document.createElement('select');
    custSel.className = 'input-ctrl full-width';
    custSel.style.marginBottom = '10px';
    const walkinOpt = document.createElement('option');
    walkinOpt.value = ''; walkinOpt.textContent = '🛍️ 門市一般客（免會員・依定價）';
    custSel.appendChild(walkinOpt);

    this.members.forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.member_id;
      const kLabel = m.memberType === '公司經銷' ? `統編:${m.taxId}` : `電話:${m.phone}`;
      opt.textContent = `[${m.member_id}] ${m.name}（${kLabel}｜${m.tier}・${m.priceField}）`;
      if (this.retailMember && this.retailMember.member_id === m.member_id) opt.selected = true;
      custSel.appendChild(opt);
    });
    custSel.addEventListener('change', () => {
      this.retailMember = custSel.value ? (this.members.find(m => m.member_id === custSel.value) || null) : null;
      this._applyMemberDefaultsToCheckout('retail', this.retailMember);
      this._renderRetailWorkspace();
    });
    rightBox.appendChild(custLbl); rightBox.appendChild(custSel);

    const spLbl = document.createElement('label');
    spLbl.className = 'field-label'; spLbl.textContent = '負責門市人員 *';
    const spNode = this._buildSalespersonSelect('pos-retail-salesperson');
    spNode.style.marginBottom = '10px';
    rightBox.appendChild(spLbl); rightBox.appendChild(spNode);

    const payLbl = document.createElement('label');
    payLbl.className = 'field-label'; payLbl.textContent = '收款方式 *';
    const payGroup = document.createElement('div'); payGroup.className = 'pos-pay-group';
    [{ v: '現金', l: '💵 現金' }, { v: '匯款', l: '🏦 匯款' }, { v: '刷卡', l: '💳 刷卡' }].forEach(pm => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pos-pay-btn' + (this.retailPayment === pm.v ? ' active' : '');
      b.textContent = pm.l;
      b.addEventListener('click', () => { this.retailPayment = pm.v; this._renderRetailWorkspace(); });
      payGroup.appendChild(b);
    });
    rightBox.appendChild(payLbl); rightBox.appendChild(payGroup);

    const { box: totalBox, fin } = this._buildDiscountAndTotalBox('retail');

    const payExtraBox = document.createElement('div');
    payExtraBox.className = 'pos-cash-box';
    if (this.retailPayment === '現金') {
      const cLbl = document.createElement('label'); cLbl.className = 'field-label'; cLbl.textContent = '實收現金 (NT$) — 自動計算找零';
      const cInp = document.createElement('input');
      cInp.type = 'number'; cInp.min = '0'; cInp.id = 'pos-retail-cash-received'; cInp.className = 'input-ctrl full-width';
      cInp.placeholder = `應收 ${fin.netTotal.toLocaleString()} 元`;
      cInp.value = this.retailCashReceived !== '' ? String(this.retailCashReceived) : '';

      const changeLine = document.createElement('div');
      changeLine.style.cssText = 'margin-top:6px; font-size:13.5px; font-weight:700;';
      const updateChange = () => {
        const recNum = Number(cInp.value);
        if (cInp.value === '' || !Number.isFinite(recNum)) { changeLine.style.color = '#64748b'; changeLine.textContent = '找零金額：NT$ 0'; }
        else if (recNum >= fin.netTotal) { changeLine.style.color = '#15803d'; changeLine.textContent = `💰 應找現金：NT$ ${(recNum - fin.netTotal).toLocaleString()}`; }
        else { changeLine.style.color = '#dc2626'; changeLine.textContent = `⚠️ 尚差金額：NT$ ${(fin.netTotal - recNum).toLocaleString()}`; }
      };
      updateChange();
      cInp.addEventListener('input', () => { this.retailCashReceived = cInp.value; updateChange(); });

      const quickBills = document.createElement('div'); quickBills.className = 'pos-quick-bills';
      [{ label: '剛好', val: fin.netTotal }, { label: '$500', val: 500 }, { label: '$1,000', val: 1000 }, { label: '$2,000', val: 2000 }, { label: '$3,000', val: 3000 }].forEach(qb => {
        const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn btn-outline btn-xs'; btn.textContent = qb.label;
        btn.addEventListener('click', () => { this.retailCashReceived = String(qb.val); cInp.value = String(qb.val); updateChange(); });
        quickBills.appendChild(btn);
      });
      payExtraBox.appendChild(cLbl); payExtraBox.appendChild(cInp); payExtraBox.appendChild(quickBills); payExtraBox.appendChild(changeLine);
    } else {
      const pNoteLbl = document.createElement('label'); pNoteLbl.className = 'field-label';
      pNoteLbl.textContent = this.retailPayment === '匯款' ? '匯款後五碼 / 備註（選填）' : '刷卡末四碼 / 備註（選填）';
      const pNoteInp = document.createElement('input'); pNoteInp.type = 'text'; pNoteInp.id = 'pos-retail-pay-note'; pNoteInp.className = 'input-ctrl full-width';
      payExtraBox.appendChild(pNoteLbl); payExtraBox.appendChild(pNoteInp);
    }
    rightBox.appendChild(payExtraBox);
    rightBox.appendChild(this._buildInvoiceSection('retail'));
    rightBox.appendChild(totalBox);

    const noteInp = document.createElement('input');
    noteInp.type = 'text'; noteInp.id = 'pos-retail-note'; noteInp.className = 'input-ctrl full-width'; noteInp.style.marginBottom = '10px';
    noteInp.placeholder = '選填門市交易備註';
    rightBox.appendChild(noteInp);

    const hasExceed = this.retailCart.some(it => !it.isNonInventory && it.qty > it.stAvailable);
    const checkoutBtn = document.createElement('button');
    checkoutBtn.type = 'button'; checkoutBtn.id = 'btn-pos-retail-checkout';
    checkoutBtn.className = 'btn btn-success full-width';
    checkoutBtn.style.cssText = 'padding:12px; font-size:15px; font-weight:700;';
    checkoutBtn.disabled = this.retailCart.length === 0 || hasExceed;
    checkoutBtn.textContent = `✅ 門市 POS 結帳（🟩 扣門市・${this.retailPayment} ${this._fmtMoney(fin.netTotal)}）`;
    checkoutBtn.addEventListener('click', () => this.submitDirectSale('retail'));
    rightBox.appendChild(checkoutBtn);

    grid.appendChild(rightBox);
    ws.appendChild(grid);
  },

  // ================= 5. 分頁二：倉庫 POS (`tab-pos-direct`・嚴格鎖定 🟦 倉庫扣倉) =================

  _renderDirectScaffold: function() {
    const root = document.getElementById('pos-direct-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div'); head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3'); h3.textContent = '倉庫 POS（鎖定 🟦 倉庫扣倉・批價＋多層折扣）';
    const desc = document.createElement('p'); desc.className = 'card-desc';
    desc.textContent = '倉庫現場批發與直接出貨專用介面，選經銷商自動套用商品主檔對應批價，結帳即時扣除倉庫庫存。';
    titleWrap.appendChild(h3); titleWrap.appendChild(desc);

    const btnReload = document.createElement('button');
    btnReload.type = 'button'; btnReload.id = 'btn-pos-reload-direct'; btnReload.className = 'btn btn-outline';
    btnReload.textContent = '🔄 同步庫存與單據';
    btnReload.addEventListener('click', () => this.loadBootstrap());

    head.appendChild(titleWrap); head.appendChild(btnReload);
    root.appendChild(head);

    const ws = document.createElement('div');
    ws.id = 'pos-direct-workspace';
    root.appendChild(ws);
    this._renderDirectWorkspace();
  },

  _renderDirectWorkspace: function() {
    const ws = document.getElementById('pos-direct-workspace');
    if (!ws) return;
    ws.textContent = '';

    const grid = document.createElement('div');
    grid.className = 'pos-grid-2col';
    grid.appendChild(this._buildCartLeftColumn('direct'));

    const rightBox = document.createElement('div');
    rightBox.className = 'pos-checkout-panel';

    const mLbl = document.createElement('label'); mLbl.className = 'field-label';
    mLbl.textContent = '經銷商 / 批發客戶（對標商品主檔批價欄位）';
    const mSel = document.createElement('select'); mSel.className = 'input-ctrl full-width'; mSel.style.marginBottom = '8px';
    const walkinOpt = document.createElement('option'); walkinOpt.value = ''; walkinOpt.textContent = '📦 倉庫臨時批發客戶（依定價／手動折讓）';
    mSel.appendChild(walkinOpt);

    this.members.forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.member_id;
      const kLabel = m.memberType === '公司經銷' ? `統編:${m.taxId}` : `電話:${m.phone}`;
      opt.textContent = `[${m.member_id}] ${m.name}（${kLabel}｜${m.tier}・${m.priceField}）`;
      if (this.directMember && this.directMember.member_id === m.member_id) opt.selected = true;
      mSel.appendChild(opt);
    });
    mSel.addEventListener('change', () => {
      this.directMember = mSel.value ? (this.members.find(m => m.member_id === mSel.value) || null) : null;
      this._applyMemberDefaultsToCheckout('direct', this.directMember);
      this._renderDirectWorkspace();
    });
    rightBox.appendChild(mLbl); rightBox.appendChild(mSel);

    if (this.directMember) {
      const tierInfo = document.createElement('div');
      tierInfo.style.cssText = 'font-size:12px; color:#15803d; background:#f0fdf4; border:1px solid #bbf7d0; padding:6px 10px; border-radius:6px; margin-bottom:10px;';
      tierInfo.textContent = `✅ 套用【${this.directMember.tier}】底檔規則（對標主檔欄：${this.directMember.priceField}）`;
      rightBox.appendChild(tierInfo);
    }

    const spLbl = document.createElement('label'); spLbl.className = 'field-label'; spLbl.textContent = '負責倉庫人員 *';
    const spNode = this._buildSalespersonSelect('pos-direct-salesperson');
    spNode.style.marginBottom = '10px';
    rightBox.appendChild(spLbl); rightBox.appendChild(spNode);

    const payLbl = document.createElement('label'); payLbl.className = 'field-label'; payLbl.textContent = '收款方式 *';
    const payGroup = document.createElement('div'); payGroup.className = 'pos-pay-group';
    [{ v: '匯款', l: '🏦 匯款' }, { v: '現金', l: '💵 現金' }, { v: '刷卡', l: '💳 刷卡' }].forEach(pm => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pos-pay-btn' + (this.directPayment === pm.v ? ' active' : '');
      b.textContent = pm.l;
      b.addEventListener('click', () => { this.directPayment = pm.v; this._renderDirectWorkspace(); });
      payGroup.appendChild(b);
    });
    rightBox.appendChild(payLbl); rightBox.appendChild(payGroup);

    const stRow = document.createElement('div');
    stRow.style.cssText = 'display:grid; grid-template-columns:1fr 1.3fr; gap:8px; margin-top:10px;';
    const psSel = document.createElement('select'); psSel.className = 'input-ctrl';
    ['已結清', '待對帳'].forEach(st => {
      const o = document.createElement('option'); o.value = st; o.textContent = '收款：' + st;
      if (this.directPaymentStatus === st) o.selected = true;
      psSel.appendChild(o);
    });
    psSel.addEventListener('change', () => { this.directPaymentStatus = psSel.value; });

    const pNoteInp = document.createElement('input');
    pNoteInp.type = 'text'; pNoteInp.id = 'pos-direct-pay-note'; pNoteInp.className = 'input-ctrl';
    pNoteInp.placeholder = '匯款後五碼 / 卡號備註';
    stRow.appendChild(psSel); stRow.appendChild(pNoteInp);
    rightBox.appendChild(stRow);

    rightBox.appendChild(this._buildInvoiceSection('direct'));
    const { box: totalBox, fin } = this._buildDiscountAndTotalBox('direct');
    rightBox.appendChild(totalBox);

    const noteInp = document.createElement('input');
    noteInp.type = 'text'; noteInp.id = 'pos-direct-note'; noteInp.className = 'input-ctrl full-width'; noteInp.style.marginBottom = '10px';
    noteInp.placeholder = '出貨單備註（例：黑貓宅配、現場點交）';
    rightBox.appendChild(noteInp);

    const hasExceed = this.directCart.some(it => !it.isNonInventory && it.qty > it.whAvailable);
    const submitBtn = document.createElement('button');
    submitBtn.type = 'button'; submitBtn.id = 'btn-pos-direct-checkout';
    submitBtn.className = 'btn btn-success full-width';
    submitBtn.style.cssText = 'padding:12px; font-size:15px; font-weight:700;';
    submitBtn.disabled = this.directCart.length === 0 || hasExceed;
    submitBtn.textContent = `🚚 倉庫 POS 結帳（🟦 扣倉庫・${this.directPayment} ${this._fmtMoney(fin.netTotal)}）`;
    submitBtn.addEventListener('click', () => this.submitDirectSale('direct'));
    rightBox.appendChild(submitBtn);

    grid.appendChild(rightBox);
    ws.appendChild(grid);
  },

});
