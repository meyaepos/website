// =========================================================================
// AdminPos — 模組拆分檔 Part 2/4 (admin-pos-p2.js)
// 載入順序無關：自動合併至 window.AdminPos
// =========================================================================
window.AdminPos = Object.assign(window.AdminPos || {}, {
  loadBootstrap: async function() {
    if (this.isLoading) return;
    this.isLoading = true;
    this._setReloadBusy(true);

    try {
      const json = await AdminCore.apiPost('getPosBootstrap', {});
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message || '讀取 POS 資料失敗');
      }

      const d = json.data || {};
      if (Array.isArray(d.priceColumns) && d.priceColumns.length > 0) this.priceColumns = d.priceColumns;
      this.products = Array.isArray(d.products) ? d.products : [];
      this.productsByNormId = {};
      this.products.forEach(p => { this.productsByNormId[p.normId] = p; });

      this.members = Array.isArray(d.members) ? d.members : [];
      this.tierRules = Array.isArray(d.tierRules) ? d.tierRules : [];
      this.salespeople = Array.isArray(d.salespeople) ? d.salespeople : [];
      this.orders = Array.isArray(d.orders) ? d.orders : [];
      this.sales = Array.isArray(d.sales) ? d.sales : [];
      this.kpis = d.kpis || null;
      this.loaded = true;

      this._updateAlertNavBadge();
      this._refreshCartAvailableStocks(this.retailCart, '門市');
      this._refreshCartAvailableStocks(this.directCart, '倉庫');

      this._renderRetailWorkspace();
      this._renderDirectWorkspace();
      if (window.AdminPosOrders && typeof AdminPosOrders.renderAll === 'function') {
        AdminPosOrders.renderAll();
      }
    } catch (err) {
      alert('❌ 讀取 POS 系統失敗：' + err.message);
    } finally {
      this.isLoading = false;
      this._setReloadBusy(false);
    }
  },

  refreshOrdersAndSales: async function() {
    try {
      const json = await AdminCore.apiPost('getPosOrdersAndSales', { limit: 150 });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const d = json.data || {};
      this.orders = Array.isArray(d.orders) ? d.orders : [];
      this.sales = Array.isArray(d.sales) ? d.sales : [];
      this.kpis = d.kpis || null;
      this._updateAlertNavBadge();
      if (window.AdminPosOrders && typeof AdminPosOrders.renderAll === 'function') {
        AdminPosOrders.renderAll();
      }
    } catch (_) {}
  },

  _refreshCartAvailableStocks: function(cartList, activeLoc) {
    (cartList || []).forEach(item => {
      const prod = this.productsByNormId[item.normId];
      if (!prod) return;
      item.isSpecialPrice = Boolean(prod.isSpecialPrice);
      item.whAvailable = Number(prod.whAvailable !== undefined ? prod.whAvailable : (prod.available || 0));
      item.stAvailable = Number(prod.stAvailable || 0);
      item.whLocation = prod.whLocation || '';
      item.stLocation = prod.stLocation || '';
      const locAvail = activeLoc === '門市' ? item.stAvailable : item.whAvailable;
      if (item.qty > locAvail && locAvail > 0) item.qty = locAvail;
    });
  },

  _setReloadBusy: function(busy) {
    ['btn-pos-reload-retail', 'btn-pos-reload-orders', 'btn-pos-reload-direct', 'btn-pos-reload-sales'].forEach(id => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.disabled = busy;
      btn.textContent = busy ? '⏳ 同步中...' : '🔄 同步庫存與單據';
    });
  },

  _updateAlertNavBadge: function() {
    const badge = document.getElementById('nav-pos-alert-badge');
    if (!badge) return;
    const cnt = this.kpis ? Number(this.kpis.alertOrdersCount || 0) : 0;
    badge.textContent = String(cnt);
    badge.style.display = cnt > 0 ? 'inline-block' : 'none';
  },

  _buildSalespersonSelect: function(id, defaultVal) {
    const wrap = document.createElement('div');
    const sel = document.createElement('select');
    sel.id = id;
    sel.className = 'input-ctrl full-width';

    const names = this.salespeople.slice();
    const curUser = (document.getElementById('admin-identity-badge')?.textContent || '')
      .replace(/^👤\s*/, '').replace(/\s*\[.*\]$/, '').trim();
    if (curUser && names.indexOf(curUser) === -1) names.unshift(curUser);

    if (names.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '-- 請選擇或輸入銷售人員 --';
      sel.appendChild(opt);
    }

    names.forEach(n => {
      const opt = document.createElement('option');
      opt.value = n;
      opt.textContent = n;
      if (defaultVal && n === defaultVal) opt.selected = true;
      sel.appendChild(opt);
    });

    const customOpt = document.createElement('option');
    customOpt.value = '__CUSTOM__';
    customOpt.textContent = '＋ 手動輸入其他銷售人員...';
    sel.appendChild(customOpt);

    const customInp = document.createElement('input');
    customInp.type = 'text';
    customInp.id = id + '-custom';
    customInp.className = 'input-ctrl full-width';
    customInp.style.cssText = 'margin-top:6px; display:' + (names.length === 0 ? 'block' : 'none');
    customInp.placeholder = '請輸入負責銷售人員姓名';

    sel.addEventListener('change', () => {
      if (sel.value === '__CUSTOM__') { customInp.style.display = 'block'; customInp.focus(); }
      else customInp.style.display = 'none';
    });

    wrap.appendChild(sel);
    wrap.appendChild(customInp);
    return wrap;
  },

  _readSalespersonValue: function(baseId) {
    const sel = document.getElementById(baseId);
    const customInp = document.getElementById(baseId + '-custom');
    if (!sel) return '';
    if (sel.value === '__CUSTOM__' || !sel.value) return customInp ? customInp.value.trim() : '';
    return sel.value.trim();
  },

  /**
   * 加入收銀籃（嚴格依本頁鎖定據點檢核庫存；若本據點為 0 但另一據點有貨，提示一鍵跳調撥）
   */
  _addProductToPosCart: function(mode, prod, onDone) {
    const isRetail = mode === 'retail';
    const targetCart = isRetail ? this.retailCart : this.directCart;
    const memberObj = isRetail ? this.retailMember : this.directMember;
    const activeLoc = isRetail ? '門市' : '倉庫';
    const otherLoc = isRetail ? '倉庫' : '門市';

    const locAvail = this._getLocAvail(prod, activeLoc);
    const otherAvail = this._getLocAvail(prod, otherLoc);
    const isNonInv = typeof this._isNonInventoryProduct === 'function' && this._isNonInventoryProduct(prod);

    if (!isNonInv && locAvail <= 0) {
      if (window.ScannerEngine) ScannerEngine.feedback('error');
      if (otherAvail > 0) {
        const goTransfer = confirm(
          `⚠️ 【${activeLoc}】目前可用庫存為 0 件，但【${otherLoc}】尚有 ${otherAvail} 件可用！\n\n` +
          `本頁為【${isRetail ? '門市 POS' : '倉庫 POS'}】僅扣除${activeLoc}庫存；是否前往「倉庫⇄門市調撥週轉」調撥 [${prod.id}]？`
        );
        if (goTransfer) {
          AdminCore.activateTab('tab-inv-transfer');
          if (window.AdminTransfers && typeof AdminTransfers.prefillProduct === 'function') {
            AdminTransfers.prefillProduct(prod);
          }
        }
      } else {
        alert(`🚨 雙據點皆缺貨！商品 [${prod.id}] ${prod.name} 門市與倉庫可用庫存均為 0 件，不可負庫存結帳。`);
      }
      return;
    }

    const existing = targetCart.find(i => i.normId === prod.normId);
    if (existing) {
      if (!isNonInv && existing.qty + 1 > locAvail) {
        if (window.ScannerEngine) ScannerEngine.feedback('error');
        alert(`⚠️ 已達【${activeLoc}】可用庫存上限（僅剩 ${locAvail} 件；另一據點【${otherLoc}】可用 ${otherAvail} 件）。`);
        return;
      }
      existing.qty += 1;
      existing.whAvailable = Number(prod.whAvailable !== undefined ? prod.whAvailable : (prod.available || 0));
      existing.stAvailable = Number(prod.stAvailable || 0);
    } else {
      const basePrice = this._resolveBasePriceForMember(prod, memberObj);
      targetCart.unshift({
        productId: prod.id,
        normId: prod.normId,
        name: prod.name,
        isNonInventory: isNonInv,
        isSpecialPrice: Boolean(prod.isSpecialPrice),
        retailPrice: Number(prod.price || 0),
        baseUnitPrice: basePrice,
        itemDiscountRate: 100,
        unitPrice: basePrice,
        qty: 1,
        whAvailable: Number(prod.whAvailable !== undefined ? prod.whAvailable : (prod.available || 0)),
        stAvailable: Number(prod.stAvailable || 0),
        whLocation: prod.whLocation || '',
        stLocation: prod.stLocation || ''
      });
    }

    if (window.ScannerEngine) ScannerEngine.feedback('ok');
    if (typeof onDone === 'function') onDone();
  },

  // ================= 2. 門市 POS ／ 倉庫 POS 共用左欄（鎖定據點識別條 ＋ 掃碼 ＋ 單品折扣表） =================

  _buildCartLeftColumn: function(mode) {
    const isRetail = mode === 'retail';
    const cart = isRetail ? this.retailCart : this.directCart;
    const memberObj = isRetail ? this.retailMember : this.directMember;
    const activeLoc = isRetail ? '門市' : '倉庫';
    const inputId = isRetail ? 'pos-retail-scan-input' : 'pos-direct-scan-input';
    const rerender = () => isRetail ? this._renderRetailWorkspace() : this._renderDirectWorkspace();

    const leftBox = document.createElement('div');
    leftBox.className = 'pos-box';

    // 唯讀鎖倉識別條（不提供跨據點切換鈕，徹底避免人員誤切扣錯倉）
    const lockBar = document.createElement('div');
    lockBar.className = 'pos-lock-banner ' + (isRetail ? 'lock-st' : 'lock-wh');
    const lockLeft = document.createElement('span');
    lockLeft.textContent = isRetail
      ? '🟩 扣帳據點已鎖定：門市庫存（門市 POS 專用）'
      : '🟦 扣帳據點已鎖定：倉庫庫存（倉庫 POS 專用）';
    const lockRight = document.createElement('span');
    lockRight.className = 'pos-lock-sub';
    lockRight.textContent = isRetail
      ? '若需從倉庫出貨請改由左側「倉庫 POS」作業'
      : '若為門市現場零售請改由左側「門市 POS」作業';
    lockBar.appendChild(lockLeft);
    lockBar.appendChild(lockRight);
    leftBox.appendChild(lockBar);

    // 掃碼與商品搜尋列
    const scanBar = document.createElement('div');
    scanBar.className = 'toolbar-group';
    scanBar.style.cssText = 'margin-bottom:12px; gap:8px; align-items:flex-start; flex-wrap:wrap;';

    const acWrap = document.createElement('div');
    acWrap.className = 'pos-ac-wrap';
    const scanInp = document.createElement('input');
    scanInp.type = 'text';
    scanInp.id = inputId;
    scanInp.className = 'input-ctrl full-width';
    scanInp.placeholder = `📷 刷入商品 QR Code（扣${activeLoc}庫存・連刷 +1）或輸入編號／品名...`;
    const acList = document.createElement('div');
    acList.className = 'pos-ac-list';
    acWrap.appendChild(scanInp);
    acWrap.appendChild(acList);

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-outline';
    clearBtn.textContent = '🧹 清空籃子';
    clearBtn.disabled = cart.length === 0;
    clearBtn.addEventListener('click', () => {
      if (isRetail) { this.retailCart = []; this.retailDiscountAmount = 0; this.retailCashReceived = ''; }
      else { this.directCart = []; this.directDiscountAmount = 0; }
      rerender();
    });

    const addAndRefocus = prod => {
      scanInp.value = '';
      acList.classList.remove('open');
      this._addProductToPosCart(mode, prod, () => {
        rerender();
        const nextInp = document.getElementById(inputId);
        if (nextInp) nextInp.focus();
      });
    };

    this._bindHybridScanInput(
      scanInp,
      rawVal => {
        const hit = this._findProduct(rawVal) || (this._searchProducts(rawVal, 2)[0] || null);
        if (!hit) { if (window.ScannerEngine) ScannerEngine.feedback('error'); alert(`查無商品「${rawVal}」`); return; }
        addAndRefocus(hit);
      },
      val => this._renderProductAutocomplete(acList, val, memberObj, activeLoc, addAndRefocus)
    );

    scanBar.appendChild(acWrap);
    scanBar.appendChild(clearBtn);
    leftBox.appendChild(scanBar);

    // 結帳購物籃表格
    const tWrap = document.createElement('div');
    tWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號 / 品名 / 儲位', `${activeLoc}可用`, '單品折(%)', '成交單價', '數量', '小計', '刪'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    if (cart.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.className = 'empty-cell';
      td.textContent = `【${isRetail ? '門市 POS' : '倉庫 POS'}】已鎖定扣除 ${activeLoc} 庫存 — 請刷入商品 QR Code 或輸入關鍵字加入`;
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      cart.forEach((item, idx) => {
        const locAvail = isRetail ? item.stAvailable : item.whAvailable;
        const otherAvail = isRetail ? item.whAvailable : item.stAvailable;
        const locLabel = isRetail ? item.stLocation : item.whLocation;
        const isNonInv = Boolean(item.isNonInventory);
        const isExceed = !isNonInv && item.qty > locAvail;
        const tr = document.createElement('tr');

        const tdProd = document.createElement('td');
        const idEl = document.createElement('strong');
        idEl.textContent = item.productId;
        tdProd.appendChild(idEl);
        if (item.isSpecialPrice) {
          const sp = document.createElement('span');
          sp.className = 'pill pos-special-tag';
          sp.textContent = '🏷️特價不併用整折';
          tdProd.appendChild(sp);
        }
        const nameEl = document.createElement('div');
        nameEl.style.cssText = 'font-size:12px; color:#475569; margin-top:2px;';
        nameEl.textContent = item.name;
        tdProd.appendChild(nameEl);
        if (locLabel) {
          const locDiv = document.createElement('div');
          locDiv.style.cssText = 'font-size:11px; color:#1e40af; margin-top:2px; font-weight:600;';
          locDiv.textContent = `📍 ${locLabel}`;
          tdProd.appendChild(locDiv);
        }

        const tdStock = document.createElement('td');
        tdStock.style.whiteSpace = 'nowrap';
        const mainChip = document.createElement('div');
        if (isNonInv) {
          mainChip.className = 'pos-loc-chip-wh';
          mainChip.textContent = '🧾 免扣庫存';
          tdStock.appendChild(mainChip);
        } else {
          mainChip.className = isRetail ? 'pos-loc-chip-st' : 'pos-loc-chip-wh';
          mainChip.textContent = `${isRetail ? '🟩門' : '🟦倉'} ${locAvail}`;
          tdStock.appendChild(mainChip);
          const subRef = document.createElement('div');
          subRef.style.cssText = 'font-size:10.5px; color:#64748b; margin-top:2px;';
          subRef.textContent = `${isRetail ? '倉' : '門'}餘 ${otherAvail}`;
          tdStock.appendChild(subRef);
        }
        if (isExceed) {
          const warn = document.createElement('div');
          warn.style.cssText = 'font-size:11px; color:#dc2626; font-weight:700; margin-top:2px;';
          warn.textContent = `⚠️ 超出${activeLoc}庫存`;
          tdStock.appendChild(warn);
        }

        const tdRate = document.createElement('td');
        const rInp = document.createElement('input');
        rInp.type = 'number';
        rInp.min = '1';
        rInp.max = '100';
        rInp.className = 'input-ctrl';
        rInp.style.width = '60px';
        rInp.title = '輸入 100 為原價，90 為單品 9 折';
        rInp.value = String(item.itemDiscountRate || 100);
        rInp.addEventListener('change', () => {
          const pct = Math.max(1, Math.min(100, Math.round(Number(rInp.value) || 100)));
          item.itemDiscountRate = pct;
          item.unitPrice = Math.round(item.baseUnitPrice * (pct / 100));
          rerender();
        });
        tdRate.appendChild(rInp);

        const tdPrice = document.createElement('td');
        const pInp = document.createElement('input');
        pInp.type = 'number';
        pInp.min = '0';
        pInp.className = 'input-ctrl';
        pInp.style.width = '78px';
        pInp.value = String(item.unitPrice);
        pInp.addEventListener('change', () => {
          const v = Math.max(0, Math.round(Number(pInp.value) || 0));
          item.baseUnitPrice = v;
          item.itemDiscountRate = 100;
          item.unitPrice = v;
          rerender();
        });
        tdPrice.appendChild(pInp);

        const tdQty = document.createElement('td');
        const qInp = document.createElement('input');
        qInp.type = 'number';
        qInp.min = '1';
        if (!isNonInv) qInp.max = String(Math.max(1, locAvail));
        qInp.className = 'input-ctrl';
        qInp.style.width = '60px';
        qInp.value = String(item.qty);
        qInp.addEventListener('change', () => {
          const want = Math.max(1, Math.floor(Number(qInp.value) || 1));
          if (!isNonInv && want > locAvail) {
            alert(`⚠️ 【${activeLoc}】可用庫存僅剩 ${locAvail} 件！`);
            item.qty = Math.max(1, locAvail);
          } else {
            item.qty = want;
          }
          rerender();
        });
        tdQty.appendChild(qInp);

        const tdSub = document.createElement('td');
        tdSub.style.fontWeight = '700';
        tdSub.textContent = this._fmtMoney(item.unitPrice * item.qty);

        const tdDel = document.createElement('td');
        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'btn btn-danger btn-xs';
        rmBtn.textContent = '✕';
        rmBtn.addEventListener('click', () => { cart.splice(idx, 1); rerender(); });
        tdDel.appendChild(rmBtn);

        tr.appendChild(tdProd); tr.appendChild(tdStock); tr.appendChild(tdRate);
        tr.appendChild(tdPrice); tr.appendChild(tdQty); tr.appendChild(tdSub); tr.appendChild(tdDel);
        tbody.appendChild(tr);
      });
    }

    tbl.appendChild(tbody);
    tWrap.appendChild(tbl);
    leftBox.appendChild(tWrap);
    return leftBox;
  },

  // ================= 3. 共用右側摘要（整筆折扣引擎 ＋ 台灣電子發票預埋區） =================

});
