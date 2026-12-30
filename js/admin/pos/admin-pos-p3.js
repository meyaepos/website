// 檔案路徑：GitHub / js/admin/pos/admin-pos-p3.js
// =========================================================================
// AdminPos — 模組拆分檔 Part 3/4 (admin-pos-p3.js)
// 載入順序無關：自動合併至 window.AdminPos
// 升級：統編／手機快速搜尋 ＋ 門市／倉庫經銷會員選項與「前往會員系統新增」捷徑 ＋ 光貿雙統編電子發票
// =========================================================================
window.AdminPos = Object.assign(window.AdminPos || {}, {
  _buildMemberPicker: function(mode) {
    const isRetail = mode === 'retail';
    const currentMember = isRetail ? this.retailMember : this.directMember;
    const rerender = () => isRetail ? this._renderRetailWorkspace() : this._renderDirectWorkspace();

    const wrap = document.createElement('div');
    wrap.style.marginBottom = '10px';

    const lblRow = document.createElement('div');
    lblRow.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:4px; flex-wrap:wrap;';
    const lbl = document.createElement('label');
    lbl.className = 'field-label';
    lbl.style.margin = '0';
    lbl.textContent = isRetail
      ? '客戶身分（散客／經銷會員皆可拿貨結帳・支援統編／手機搜尋）'
      : '經銷商 / 批發客戶（對標商品主檔批價・支援統編／手機搜尋）';

    const jumpCrmBtn = document.createElement('button');
    jumpCrmBtn.type = 'button';
    jumpCrmBtn.className = 'btn btn-outline btn-xs';
    jumpCrmBtn.style.cssText = 'font-size:11.5px; padding:2px 8px;';
    jumpCrmBtn.textContent = '👥 前往會員系統新增 ↗';
    jumpCrmBtn.addEventListener('click', () => {
      if (window.AdminCore && typeof AdminCore.activateTab === 'function') {
        AdminCore.activateTab('tab-crm-members');
      }
    });
    lblRow.appendChild(lbl);
    lblRow.appendChild(jumpCrmBtn);
    wrap.appendChild(lblRow);

    const applyMember = m => {
      if (isRetail) this.retailMember = m || null;
      else this.directMember = m || null;
      this._applyMemberDefaultsToCheckout(mode, m || null);
      rerender();
    };

    // 統編／手機／姓名／會員編號快速搜尋列
    const acWrap = document.createElement('div');
    acWrap.className = 'pos-ac-wrap';
    acWrap.style.marginBottom = '6px';
    const sInp = document.createElement('input');
    sInp.type = 'text';
    sInp.id = isRetail ? 'pos-retail-member-search' : 'pos-direct-member-search';
    sInp.className = 'input-ctrl full-width';
    sInp.placeholder = '🔍 輸入統編（8碼）／手機號碼／姓名／編號快速帶入...';
    const acList = document.createElement('div');
    acList.className = 'pos-ac-list';
    acWrap.appendChild(sInp);
    acWrap.appendChild(acList);

    const findMembers = raw => {
      const q = String(raw || '').trim().toLowerCase();
      const qDigits = q.replace(/\D/g, '');
      if (!q) return [];
      const exact = [];
      const partial = [];
      for (let i = 0; i < this.members.length; i++) {
        const m = this.members[i];
        const tax = String(m.taxId || '').replace(/\D/g, '');
        const ph = String(m.phone || '').replace(/\D/g, '');
        const mk = String(m.matchKey || '').toLowerCase();
        const mid = String(m.member_id || '').toLowerCase();
        const nm = String(m.name || '').toLowerCase();
        const isExact = (qDigits && (tax === qDigits || ph === qDigits)) || mid === q || mk === q;
        const isHit = isExact ||
          (qDigits && (tax.includes(qDigits) || ph.includes(qDigits))) ||
          mid.includes(q) || nm.includes(q) || mk.includes(q);
        if (isExact) exact.push(m);
        else if (isHit) partial.push(m);
      }
      return exact.concat(partial).slice(0, 10);
    };

    const renderAc = val => {
      acList.textContent = '';
      const hits = findMembers(val);
      if (hits.length === 0) {
        if (String(val || '').trim()) {
          const empty = document.createElement('div');
          empty.className = 'pos-ac-item';
          empty.style.color = '#64748b';
          empty.textContent = this.members.length === 0
            ? '目前尚未導入會員名單，請點上方「前往會員系統新增」'
            : '查無符合統編／手機／姓名的會員';
          acList.appendChild(empty);
          acList.classList.add('open');
        } else {
          acList.classList.remove('open');
        }
        return;
      }
      hits.forEach(m => {
        const row = document.createElement('div');
        row.className = 'pos-ac-item';
        const kLabel = m.memberType === '公司經銷' ? `統編 ${m.taxId || '-'}` : `手機 ${m.phone || '-'}`;
        const top = document.createElement('div');
        top.style.fontWeight = '700';
        top.textContent = `[${m.member_id}] ${m.name}`;
        const sub = document.createElement('div');
        sub.style.cssText = 'font-size:11.5px; color:#475569; margin-top:2px;';
        sub.textContent = `${kLabel}｜${m.tier || '一般'}（${m.priceField || 'price'}）`;
        row.appendChild(top);
        row.appendChild(sub);
        row.addEventListener('mousedown', e => {
          e.preventDefault();
          acList.classList.remove('open');
          applyMember(m);
        });
        acList.appendChild(row);
      });
      acList.classList.add('open');
    };

    sInp.addEventListener('input', () => renderAc(sInp.value));
    sInp.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const first = findMembers(sInp.value)[0];
        if (first) {
          acList.classList.remove('open');
          applyMember(first);
        } else if (String(sInp.value || '').trim()) {
          alert(`查無會員「${sInp.value.trim()}」`);
        }
      }
    });
    sInp.addEventListener('blur', () => setTimeout(() => acList.classList.remove('open'), 150));
    wrap.appendChild(acWrap);

    // 保留下拉選單方便直接瀏覽點選
    const sel = document.createElement('select');
    sel.className = 'input-ctrl full-width';
    const walkinOpt = document.createElement('option');
    walkinOpt.value = '';
    walkinOpt.textContent = isRetail ? '🛍️ 門市一般客（免會員・依定價）' : '📦 倉庫臨時批發客戶（依定價／手動折讓）';
    sel.appendChild(walkinOpt);

    this.members.forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.member_id;
      const kLabel = m.memberType === '公司經銷' ? `統編:${m.taxId}` : `電話:${m.phone}`;
      opt.textContent = `[${m.member_id}] ${m.name}（${kLabel}｜${m.tier}・${m.priceField}）`;
      if (currentMember && currentMember.member_id === m.member_id) opt.selected = true;
      sel.appendChild(opt);
    });
    sel.addEventListener('change', () => {
      applyMember(sel.value ? (this.members.find(m => m.member_id === sel.value) || null) : null);
    });
    wrap.appendChild(sel);

    if (this.members.length === 0) {
      const hint = document.createElement('div');
      hint.style.cssText = 'font-size:11.5px; color:#64748b; margin-top:4px;';
      hint.textContent = 'ℹ️ 目前尚無已啟用的經銷會員（0 筆），於「會員系統」建檔或導入後按右上角「🔄 同步庫存與單據」即可選取。';
      wrap.appendChild(hint);
    }

    if (currentMember) {
      const badge = document.createElement('div');
      badge.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:6px; font-size:12px; color:#15803d; background:#f0fdf4; border:1px solid #bbf7d0; padding:6px 10px; border-radius:6px; margin-top:6px;';
      const infoTxt = document.createElement('span');
      const kLabel = currentMember.memberType === '公司經銷' ? `統編 ${currentMember.taxId || '-'}` : `手機 ${currentMember.phone || '-'}`;
      infoTxt.textContent = `✅ ${currentMember.name}（${kLabel}｜${currentMember.tier}・${currentMember.priceField}）`;
      const clrBtn = document.createElement('button');
      clrBtn.type = 'button';
      clrBtn.className = 'btn btn-outline btn-xs';
      clrBtn.textContent = '改回散客';
      clrBtn.addEventListener('click', () => applyMember(null));
      badge.appendChild(infoTxt);
      badge.appendChild(clrBtn);
      wrap.appendChild(badge);
    }

    return wrap;
  },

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
    const buyerName = (isRetail ? this.retailBuyerName : this.directBuyerName) || '';
    const taxType = (isRetail ? this.retailTaxType : this.directTaxType) || '應稅';
    const carrierType = isRetail ? this.retailCarrierType : this.directCarrierType;
    const carrierCode = isRetail ? this.retailCarrierCode : this.directCarrierCode;
    const issuerCode = (isRetail ? this.retailIssuerCode : this.directIssuerCode) || 'A';
    const rerender = () => isRetail ? this._renderRetailWorkspace() : this._renderDirectWorkspace();

    const box = document.createElement('div');
    box.className = 'pos-inv-box';
    box.style.cssText = 'box-sizing:border-box; width:100%; overflow:hidden;';

    const lbl = document.createElement('label');
    lbl.className = 'field-label';
    lbl.textContent = '🧾 光貿電子發票（結帳自動開立）';
    box.appendChild(lbl);

    // 讀取並快取光貿賣方公司統編資訊（讓夥伴直接確認開立單位與統編）
    if (!this._amegoCompaniesLoaded && !this._amegoCompaniesLoading && window.AdminCore && typeof AdminCore.apiPost === 'function') {
      this._amegoCompaniesLoading = true;
      AdminCore.apiPost('getInvoiceStatus', {}).then(res => {
        if (res && res.status === 'success' && res.data && Array.isArray(res.data.companies)) {
          this._amegoCompanies = res.data.companies;
          this._amegoCompaniesLoaded = true;
          rerender();
        }
      }).catch(() => {}).finally(() => { this._amegoCompaniesLoading = false; });
    }
    const compList = Array.isArray(this._amegoCompanies) ? this._amegoCompanies : [];
    const getCompLabel = code => {
      const hit = compList.find(c => c.code === code);
      if (hit) {
        const ban = hit.taxId || hit.maskedTaxId || '';
        return `賣方 ${code}：${hit.name || ('統編 ' + code)}${ban ? '｜' + ban : (hit.configured ? '' : '（未設定）')}`;
      }
      return code === 'A' ? '賣方 A：統編 A（預設）' : '賣方 B：統編 B';
    };

    // 第 1 列：賣方開立單位＋統編（獨佔整列，絕不擠壓截斷）
    const issuerSel = document.createElement('select');
    issuerSel.className = 'input-ctrl full-width';
    issuerSel.style.cssText = 'width:100%; min-width:0; box-sizing:border-box; margin-bottom:6px; font-weight:600;';
    ['A', 'B'].forEach(code => {
      const o = document.createElement('option');
      o.value = code;
      o.textContent = getCompLabel(code);
      if (issuerCode === code) o.selected = true;
      issuerSel.appendChild(o);
    });
    issuerSel.addEventListener('change', () => {
      if (isRetail) this.retailIssuerCode = issuerSel.value; else this.directIssuerCode = issuerSel.value;
      rerender();
    });
    box.appendChild(issuerSel);

    // 賣方統編提醒徽章（直接呈現目前選擇的開立單位）
    const curComp = compList.find(c => c.code === issuerCode);
    const sellerBadge = document.createElement('div');
    sellerBadge.style.cssText = 'font-size:11.5px; color:#0f766e; background:#f0fdfa; border:1px solid #99f6e4; border-radius:6px; padding:4px 8px; margin-bottom:6px; word-break:break-word;';
    sellerBadge.textContent = curComp
      ? `📌 目前開立賣方：${curComp.name || ('統編 ' + issuerCode)}｜統編 ${curComp.taxId || curComp.maskedTaxId || '未設定'}`
      : `📌 目前開立賣方：統編 ${issuerCode}（讀取賣方統編中...）`;
    box.appendChild(sellerBadge);

    // 第 2 列：聯式與課稅別（自動換行排版，窄螢幕絕不超出右框）
    const rowTop = document.createElement('div');
    rowTop.style.cssText = 'display:grid; grid-template-columns:repeat(auto-fit, minmax(120px, 1fr)); gap:6px; margin-bottom:6px; width:100%;';

    const tSel = document.createElement('select');
    tSel.className = 'input-ctrl';
    tSel.style.cssText = 'width:100%; min-width:0; box-sizing:border-box;';
    ['二聯式', '三聯式', '免開發票'].forEach(t => {
      const o = document.createElement('option'); o.value = t; o.textContent = t;
      if (invType === t) o.selected = true;
      tSel.appendChild(o);
    });
    tSel.addEventListener('change', () => {
      if (isRetail) this.retailInvoiceType = tSel.value; else this.directInvoiceType = tSel.value;
      rerender();
    });
    rowTop.appendChild(tSel);

    // 課稅別下拉選單（對齊光貿 MIG 4.0：1=應稅、2=零稅率、3=免稅）
    const taxTypeSel = document.createElement('select');
    taxTypeSel.className = 'input-ctrl';
    taxTypeSel.style.cssText = 'width:100%; min-width:0; box-sizing:border-box;';
    taxTypeSel.id = isRetail ? 'pos-retail-tax-type' : 'pos-direct-tax-type';
    [
      { val: '應稅', label: '課稅別：應稅 (5%)' },
      { val: '零稅率', label: '課稅別：零稅率' },
      { val: '免稅', label: '課稅別：免稅' }
    ].forEach(item => {
      const o = document.createElement('option');
      o.value = item.val;
      o.textContent = item.label;
      if (taxType === item.val) o.selected = true;
      taxTypeSel.appendChild(o);
    });
    taxTypeSel.addEventListener('change', () => {
      if (isRetail) this.retailTaxType = taxTypeSel.value; else this.directTaxType = taxTypeSel.value;
      rerender();
    });
    rowTop.appendChild(taxTypeSel);
    box.appendChild(rowTop);

    if (invType !== '免開發票' && taxType === '零稅率') {
      const zeroHint = document.createElement('div');
      zeroHint.style.cssText = 'font-size:11px; color:#b45309; background:#fffbeb; border:1px solid #fde68a; border-radius:6px; padding:4px 8px; margin-bottom:6px;';
      zeroHint.textContent = '⚠ 零稅率發票依光貿 MIG 4.0 規定，正式開立時需補填通關方式註記與零稅率原因代碼（71～79）。';
      box.appendChild(zeroHint);
    }

    if (invType !== '免開發票') {
      const row2 = document.createElement('div');
      row2.style.cssText = invType === '二聯式'
        ? 'display:grid; grid-template-columns:repeat(auto-fit, minmax(130px, 1fr)); gap:6px; width:100%;'
        : 'display:grid; grid-template-columns:1fr; gap:6px; width:100%;';

      const taxInp = document.createElement('input');
      taxInp.type = 'text';
      taxInp.maxLength = 8;
      taxInp.className = 'input-ctrl';
      taxInp.placeholder = invType === '三聯式' ? '買受人 8 碼統編（必填）' : '買受方 8 碼統編（選填，填寫自動轉三聯）';
      taxInp.value = taxId;
      taxInp.addEventListener('input', () => {
        const clean = taxInp.value.replace(/\D/g, '').slice(0, 8);
        if (taxInp.value !== clean) taxInp.value = clean;
        if (isRetail) this.retailInvoiceTaxId = clean; else this.directInvoiceTaxId = clean;
      });
      row2.appendChild(taxInp);

      if (invType === '二聯式') {
        const cSel = document.createElement('select');
        cSel.className = 'input-ctrl';
        ['紙本', '手機條碼', '自然人憑證', '光貿會員', '愛心碼'].forEach(c => {
          const o = document.createElement('option'); o.value = c; o.textContent = '載具：' + c;
          if (carrierType === c) o.selected = true;
          cSel.appendChild(o);
        });
        cSel.addEventListener('change', () => {
          if (isRetail) this.retailCarrierType = cSel.value; else this.directCarrierType = cSel.value;
          rerender();
        });
        row2.appendChild(cSel);
      }
      box.appendChild(row2);

      // 買受人抬頭（打統編或三聯式必填／選填）
      if (invType === '三聯式' || (taxId && taxId.length > 0)) {
        const nameInp = document.createElement('input');
        nameInp.type = 'text';
        nameInp.maxLength = 60;
        nameInp.className = 'input-ctrl full-width';
        nameInp.style.marginTop = '6px';
        nameInp.placeholder = '買受人公司抬頭（留空時正式開立會帶入統編）';
        nameInp.value = buyerName;
        nameInp.addEventListener('input', () => {
          const cleanName = nameInp.value.slice(0, 60);
          if (isRetail) this.retailBuyerName = cleanName; else this.directBuyerName = cleanName;
        });
        box.appendChild(nameInp);
      }
    }

    if (invType === '二聯式' && carrierType !== '紙本') {
      const codeInp = document.createElement('input');
      codeInp.type = 'text';
      codeInp.className = 'input-ctrl full-width';
      codeInp.style.marginTop = '6px';
      codeInp.placeholder = carrierType === '手機條碼'
        ? '例：/ABC1234（斜線＋7碼）'
        : (carrierType === '光貿會員' ? '輸入會員手機或 Email 識別碼' : '輸入載具編號或愛心碼');
      codeInp.value = carrierCode;
      codeInp.addEventListener('input', () => {
        const v = codeInp.value.trim().toUpperCase().slice(0, 64);
        if (isRetail) this.retailCarrierCode = v; else this.directCarrierCode = v;
      });
      box.appendChild(codeInp);
    }

    return box;
  },

  // ================= 4. 分頁一：門市 POS (`tab-pos-retail`・鎖定 🟩 門市扣倉・支援散客與經銷會員) =================

  _renderRetailScaffold: function() {
    const root = document.getElementById('pos-retail-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '門市 POS（鎖定 🟩 門市扣倉・散客／經銷會員皆可直拿結帳）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '支援統編／手機搜尋會員自動帶入批價、2D 掃描器連刷、直接結帳扣門市，或建立訂單先預扣留貨。';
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

    rightBox.appendChild(this._buildMemberPicker('retail'));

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
    noteInp.placeholder = '選填門市交易備註／預扣留貨說明';
    rightBox.appendChild(noteInp);

    const hasExceed = this.retailCart.some(it => !it.isNonInventory && it.qty > it.stAvailable);
    const checkoutBtn = document.createElement('button');
    checkoutBtn.type = 'button'; checkoutBtn.id = 'btn-pos-retail-checkout';
    checkoutBtn.className = 'btn btn-success full-width';
    checkoutBtn.style.cssText = 'padding:12px; font-size:15px; font-weight:700; margin-bottom:8px;';
    checkoutBtn.disabled = this.retailCart.length === 0 || hasExceed;
    checkoutBtn.textContent = `✅ 門市 POS 結帳（🟩 扣門市・${this.retailPayment} ${this._fmtMoney(fin.netTotal)}）`;
    checkoutBtn.addEventListener('click', () => this.submitDirectSale('retail'));
    rightBox.appendChild(checkoutBtn);

    const reserveBtn = document.createElement('button');
    reserveBtn.type = 'button'; reserveBtn.id = 'btn-pos-retail-reserve';
    reserveBtn.className = 'btn btn-outline full-width';
    reserveBtn.style.cssText = 'padding:10px; font-size:13.5px; font-weight:700; border-color:#2563eb; color:#1d4ed8;';
    reserveBtn.disabled = this.retailCart.length === 0;
    reserveBtn.textContent = '📌 建立訂單並預扣數量（門市自取・先留貨）';
    reserveBtn.addEventListener('click', () => this.submitReserveOrder('retail'));
    rightBox.appendChild(reserveBtn);

    grid.appendChild(rightBox);
    ws.appendChild(grid);
  },

  // ================= 5. 分頁二：倉庫 POS (`tab-pos-direct`・鎖定 🟦 倉庫扣倉) =================

  _renderDirectScaffold: function() {
    const root = document.getElementById('pos-direct-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div'); head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3'); h3.textContent = '倉庫 POS（鎖定 🟦 倉庫扣倉・批價＋預扣開單）';
    const desc = document.createElement('p'); desc.className = 'card-desc';
    desc.textContent = '支援統編／手機搜尋經銷商自動套用批價，可立即結帳扣倉庫，或建立訂單先預扣留貨。';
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

    rightBox.appendChild(this._buildMemberPicker('direct'));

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
    noteInp.placeholder = '出貨單／預扣訂單備註（例：黑貓宅配、現場點交）';
    rightBox.appendChild(noteInp);

    const hasExceed = this.directCart.some(it => !it.isNonInventory && it.qty > it.whAvailable);
    const submitBtn = document.createElement('button');
    submitBtn.type = 'button'; submitBtn.id = 'btn-pos-direct-checkout';
    submitBtn.className = 'btn btn-success full-width';
    submitBtn.style.cssText = 'padding:12px; font-size:15px; font-weight:700; margin-bottom:8px;';
    submitBtn.disabled = this.directCart.length === 0 || hasExceed;
    submitBtn.textContent = `🚚 倉庫 POS 結帳（🟦 扣倉庫・${this.directPayment} ${this._fmtMoney(fin.netTotal)}）`;
    submitBtn.addEventListener('click', () => this.submitDirectSale('direct'));
    rightBox.appendChild(submitBtn);

    const reserveBtn = document.createElement('button');
    reserveBtn.type = 'button'; reserveBtn.id = 'btn-pos-direct-reserve';
    reserveBtn.className = 'btn btn-outline full-width';
    reserveBtn.style.cssText = 'padding:10px; font-size:13.5px; font-weight:700; border-color:#2563eb; color:#1d4ed8;';
    reserveBtn.disabled = this.directCart.length === 0;
    reserveBtn.textContent = '📌 建立訂單並預扣數量（宅配寄送・先留貨）';
    reserveBtn.addEventListener('click', () => this.submitReserveOrder('direct'));
    rightBox.appendChild(reserveBtn);

    grid.appendChild(rightBox);
    ws.appendChild(grid);
  }
});
