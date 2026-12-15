// =========================================================================
// AdminTransfers — 模組拆分檔 Part 2/3 (admin-transfers-p2.js)
// 載入順序無關：自動合併至 window.AdminTransfers
// =========================================================================
window.AdminTransfers = Object.assign(window.AdminTransfers || {}, {
  _buildCreateTransferBox: function() {
    const box = document.createElement('div');
    box.className = 'tr-create-box';

    const titleRow = document.createElement('div');
    titleRow.style.cssText = 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;';

    const title = document.createElement('strong');
    title.style.fontSize = '14px';
    title.textContent = '⇄ 開立主動跨據點調撥單';

    const dirControls = document.createElement('div');
    dirControls.className = 'toolbar-group';
    dirControls.style.gap = '6px';

    const dirSel = document.createElement('select');
    dirSel.id = 'tr-dir-select';
    dirSel.className = 'input-ctrl';
    [
      { v: 'WH_TO_ST', l: '🟦 倉庫 ➔ 🟩 門市（補貨上架）' },
      { v: 'ST_TO_WH', l: '🟩 門市 ➔ 🟦 倉庫（回倉／調貨）' }
    ].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l; dirSel.appendChild(opt);
    });
    dirSel.addEventListener('change', () => {
      this.fromLocation = dirSel.value === 'WH_TO_ST' ? '倉庫' : '門市';
      this.toLocation = dirSel.value === 'WH_TO_ST' ? '門市' : '倉庫';
      this._renderDraftTable();
    });

    const immLbl = document.createElement('label');
    immLbl.className = 'checkbox-label';
    immLbl.style.fontSize = '12.5px';
    const immChk = document.createElement('input');
    immChk.type = 'checkbox';
    immChk.id = 'tr-immediate-chk';
    immChk.addEventListener('change', () => { this.immediateMode = immChk.checked; });
    immLbl.appendChild(immChk);
    immLbl.appendChild(document.createTextNode('現場已點交直接移倉完成（不經待確認預扣）'));

    dirControls.appendChild(dirSel);
    dirControls.appendChild(immLbl);
    titleRow.appendChild(title);
    titleRow.appendChild(dirControls);
    box.appendChild(titleRow);

    // 掃碼加入調撥商品列
    const addBar = document.createElement('div');
    addBar.className = 'toolbar-group';
    addBar.style.cssText = 'gap:8px; margin-bottom:10px; align-items:flex-start; flex-wrap:wrap;';

    const acWrap = document.createElement('div');
    acWrap.className = 'inv-autocomplete-wrap';
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.id = 'tr-add-scan-input';
    inp.className = 'input-ctrl full-width';
    inp.style.background = '#ffffff';
    inp.placeholder = '📷 刷入商品 QR Code 或輸入編號／品名加入調撥明細...';
    const acList = document.createElement('div');
    acList.className = 'inv-autocomplete-list';
    acWrap.appendChild(inp);
    acWrap.appendChild(acList);

    const qtyInp = document.createElement('input');
    qtyInp.type = 'number';
    qtyInp.id = 'tr-add-qty';
    qtyInp.className = 'input-ctrl';
    qtyInp.min = '1';
    qtyInp.value = '1';
    qtyInp.style.cssText = 'width:74px; background:#ffffff;';

    const noteInp = document.createElement('input');
    noteInp.type = 'text';
    noteInp.id = 'tr-create-note';
    noteInp.className = 'input-ctrl';
    noteInp.style.cssText = 'min-width:170px; background:#ffffff;';
    noteInp.placeholder = '調撥備註（選填）';

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-info';
    addBtn.textContent = '＋ 加入明細';

    const pickItem = item => {
      const q = Math.max(1, parseInt(qtyInp.value, 10) || 1);
      this._addDraftItem(item, q);
      inp.value = '';
      acList.classList.remove('open');
      inp.focus();
    };

    const handleEnter = rawVal => {
      if (!window.AdminInventory) return;
      const exact = AdminInventory.findItemByQuery(rawVal);
      if (exact) { pickItem(exact); if (window.ScannerEngine) ScannerEngine.feedback('ok'); return; }
      const list = AdminInventory.searchMatchingItems(rawVal, 8);
      if (list.length === 1) { pickItem(list[0]); if (window.ScannerEngine) ScannerEngine.feedback('ok'); }
      else if (list.length === 0) { if (window.ScannerEngine) ScannerEngine.feedback('error'); alert(`查無商品「${rawVal}」`); }
    };

    if (window.AdminInventory && typeof AdminInventory.bindHybridScanInput === 'function') {
      AdminInventory.bindHybridScanInput(inp, handleEnter, val => {
        acList.textContent = '';
        const matches = AdminInventory.searchMatchingItems(val, 10);
        if (matches.length === 0) { acList.classList.remove('open'); return; }
        matches.forEach(it => {
          const row = document.createElement('div');
          row.className = 'inv-ac-item';
          const l = document.createElement('span'); l.textContent = `[${it.id}] ${it.name}`;
          const r = document.createElement('span'); r.style.cssText = 'font-size:11.5px; color:#475569;';
          r.textContent = `🟦倉 ${this._getLocAvail(it, '倉庫')} ｜ 🟩門 ${this._getLocAvail(it, '門市')}`;
          row.appendChild(l); row.appendChild(r);
          row.addEventListener('click', () => pickItem(it));
          acList.appendChild(row);
        });
        acList.classList.add('open');
      });
    }
    addBtn.addEventListener('click', () => { if (inp.value.trim()) handleEnter(inp.value.trim()); });

    addBar.appendChild(acWrap);
    addBar.appendChild(qtyInp);
    addBar.appendChild(noteInp);
    addBar.appendChild(addBtn);
    box.appendChild(addBar);

    const tWrap = document.createElement('div');
    tWrap.className = 'table-wrap';
    tWrap.style.background = '#ffffff';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號 / 品名', '來源據點可用數', '目的據點可用數', '調撥數量', '刪'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    tbl.appendChild(thead);
    const tbody = document.createElement('tbody');
    tbody.id = 'tr-draft-tbody';
    tbl.appendChild(tbody);
    tWrap.appendChild(tbl);
    box.appendChild(tWrap);

    const foot = document.createElement('div');
    foot.style.cssText = 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-top:10px;';
    const sumSpan = document.createElement('span');
    sumSpan.id = 'tr-draft-summary';
    sumSpan.style.cssText = 'font-size:12.5px; color:#334155; font-weight:600;';

    const btns = document.createElement('div');
    btns.className = 'toolbar-group';
    btns.style.gap = '8px';

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-outline btn-xs';
    clearBtn.textContent = '🧹 清空明細';
    clearBtn.addEventListener('click', () => { this.draftItems = []; this._renderDraftTable(); });

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.id = 'btn-tr-submit-create';
    submitBtn.className = 'btn btn-success';
    submitBtn.disabled = true;
    submitBtn.textContent = '🚀 送出跨據點調撥單';
    submitBtn.addEventListener('click', () => this.submitCreateTransfer());

    btns.appendChild(clearBtn);
    btns.appendChild(submitBtn);
    foot.appendChild(sumSpan);
    foot.appendChild(btns);
    box.appendChild(foot);

    return box;
  },

  _syncDirectionUI: function() {
    const sel = document.getElementById('tr-dir-select');
    if (sel) sel.value = this.fromLocation === '倉庫' ? 'WH_TO_ST' : 'ST_TO_WH';
  },

  _addDraftItem: function(item, addQty) {
    const avail = this._getLocAvail(item, this.fromLocation);
    if (avail <= 0) {
      if (window.ScannerEngine) ScannerEngine.feedback('error');
      alert(`🚨 來源據點【${this.fromLocation}】可用庫存為 0 件，無法調出商品 [${item.id}]！`);
      return;
    }
    const existing = this.draftItems.find(d => d.normId === item.normId);
    if (existing) {
      if (existing.qty + addQty > avail) {
        alert(`⚠️ 來源據點【${this.fromLocation}】僅剩 ${avail} 件可用，已自動調整為上限 ${avail} 件。`);
        existing.qty = avail;
      } else {
        existing.qty += addQty;
      }
    } else {
      this.draftItems.unshift({
        id: item.id,
        normId: item.normId,
        name: item.name || '',
        qty: Math.min(avail, Math.max(1, addQty))
      });
    }
    this._renderDraftTable();
  },

  _renderDraftTable: function() {
    const tbody = document.getElementById('tr-draft-tbody');
    const sumEl = document.getElementById('tr-draft-summary');
    const subBtn = document.getElementById('btn-tr-submit-create');
    if (!tbody) return;
    tbody.textContent = '';

    const fromTag = this.fromLocation === '門市' ? '🟩 門市' : '🟦 倉庫';
    const toTag = this.toLocation === '門市' ? '🟩 門市' : '🟦 倉庫';

    if (this.draftItems.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5; td.className = 'empty-cell';
      td.textContent = `尚未加入調撥商品（目前方向：${fromTag} ➔ ${toTag}）`;
      tr.appendChild(td); tbody.appendChild(tr);
      if (sumEl) sumEl.textContent = `調撥方向：${fromTag} ➔ ${toTag} ｜ 0 項`;
      if (subBtn) subBtn.disabled = true;
      return;
    }

    let totalQty = 0;
    let hasInvalid = false;

    this.draftItems.forEach((d, idx) => {
      const live = window.AdminInventory ? AdminInventory.findItemByQuery(d.id) : null;
      const fromAvail = this._getLocAvail(live, this.fromLocation);
      const toAvail = this._getLocAvail(live, this.toLocation);
      if (d.qty > fromAvail) hasInvalid = true;
      totalQty += d.qty;

      const tr = document.createElement('tr');
      const tdProd = document.createElement('td');
      const idEl = document.createElement('strong'); idEl.textContent = d.id;
      const nEl = document.createElement('div'); nEl.style.cssText = 'font-size:12px; color:#475569;'; nEl.textContent = d.name;
      tdProd.appendChild(idEl); tdProd.appendChild(nEl);

      const tdFrom = document.createElement('td');
      tdFrom.style.fontWeight = '700';
      tdFrom.style.color = fromAvail >= d.qty ? '#15803d' : '#dc2626';
      tdFrom.textContent = `${fromTag} 可用 ${fromAvail}`;

      const tdTo = document.createElement('td');
      tdTo.textContent = `${toTag} 可用 ${toAvail}`;

      const tdQty = document.createElement('td');
      const qInp = document.createElement('input');
      qInp.type = 'number'; qInp.min = '1'; qInp.max = String(Math.max(1, fromAvail));
      qInp.className = 'input-ctrl'; qInp.style.width = '74px'; qInp.value = String(d.qty);
      qInp.addEventListener('change', () => {
        const want = Math.max(1, Math.floor(Number(qInp.value) || 1));
        if (want > fromAvail) { alert(`⚠️ ${fromTag}僅剩 ${fromAvail} 件可用`); d.qty = Math.max(1, fromAvail); }
        else d.qty = want;
        this._renderDraftTable();
      });
      tdQty.appendChild(qInp);

      const tdRm = document.createElement('td');
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button'; rmBtn.className = 'btn btn-danger btn-xs'; rmBtn.textContent = '✕';
      rmBtn.addEventListener('click', () => { this.draftItems.splice(idx, 1); this._renderDraftTable(); });
      tdRm.appendChild(rmBtn);

      tr.appendChild(tdProd); tr.appendChild(tdFrom); tr.appendChild(tdTo); tr.appendChild(tdQty); tr.appendChild(tdRm);
      tbody.appendChild(tr);
    });

    if (sumEl) {
      sumEl.textContent = `方向：${fromTag} ➔ ${toTag} ｜ 共 ${this.draftItems.length} 項（${totalQty} 件）` +
        (hasInvalid ? ' ｜ ⚠️ 部分品項超過來源可用數' : '');
    }
    if (subBtn) subBtn.disabled = hasInvalid || this.draftItems.length === 0;
  },

  submitCreateTransfer: async function() {
    if (this.isSubmitting || this.draftItems.length === 0) return;
    const note = (document.getElementById('tr-create-note')?.value || '').trim();
    const modeDesc = this.immediateMode ? '立即移倉完成（雙邊實體直接異動）' : '先鎖定來源預扣（待現場掃碼交接）';
    if (!confirm(`確定建立調撥單？\n• 方向：${this.fromLocation} ➔ ${this.toLocation}\n• 模式：${modeDesc}\n• 品項數：${this.draftItems.length} 項`)) return;

    this.isSubmitting = true;
    const btn = document.getElementById('btn-tr-submit-create');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 送出調撥中...'; }

    try {
      const json = await AdminCore.apiPost('createTransferRequest', {
        fromLocation: this.fromLocation,
        toLocation: this.toLocation,
        immediate: this.immediateMode,
        note: note,
        items: this.draftItems.map(d => ({ productId: d.id, qty: d.qty }))
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      alert('✅ ' + (json.message || '跨據點調撥單已建立'));
      this.draftItems = [];
      const noteEl = document.getElementById('tr-create-note'); if (noteEl) noteEl.value = '';
      if (window.AdminInventory) await AdminInventory.loadOverview();
      await this.loadOverview();
    } catch (err) {
      alert('❌ 建立調撥失敗：' + err.message);
    } finally {
      this.isSubmitting = false;
      if (btn) { btn.disabled = this.draftItems.length === 0; btn.textContent = '🚀 送出跨據點調撥單'; }
    }
  },

  // ================= 3. KPI、急調通知與清單渲染 =================

  _renderKpisAndBanner: function() {
    const grid = document.getElementById('tr-kpi-grid');
    const banner = document.getElementById('tr-urgent-banner');
    if (!grid) return;
    grid.textContent = '';

    const k = this.kpis || { pendingCount: 0, urgentStoreSupportCount: 0, completedCount: 0 };
    const makeBox = (label, val, sub, isUrgent, onClick) => {
      const b = document.createElement('div');
      b.className = 'tr-kpi-box' + (isUrgent ? ' urgent' : '');
      const l = document.createElement('div'); l.className = 'tr-kpi-label'; l.textContent = label;
      const v = document.createElement('div'); v.className = 'tr-kpi-val'; v.textContent = val;
      const s = document.createElement('div'); s.className = 'tr-kpi-sub'; s.textContent = sub;
      b.appendChild(l); b.appendChild(v); b.appendChild(s);
      if (typeof onClick === 'function') b.addEventListener('click', onClick);
      return b;
    };

    const filterUrgent = () => {
      this.statusFilter = '待下架確認';
      this.typeFilter = '門市急調支援';
      const sEl = document.getElementById('tr-status-filter'); if (sEl) sEl.value = '待下架確認';
      const tEl = document.getElementById('tr-type-filter'); if (tEl) tEl.value = '門市急調支援';
      this._renderTransfersList();
    };

    grid.appendChild(makeBox('🚨 門市急調支援待下架', `${k.urgentStoreSupportCount || 0} 件`, '倉庫訂單缺貨急調・門市已鎖預扣', (k.urgentStoreSupportCount || 0) > 0, filterUrgent));
    grid.appendChild(makeBox('🟠 全部待下架確認單', `${k.pendingCount || 0} 張`, '已鎖定來源預扣防止誤賣', false, () => {
      this.statusFilter = '待下架確認'; this.typeFilter = 'ALL';
      const sEl = document.getElementById('tr-status-filter'); if (sEl) sEl.value = '待下架確認';
      const tEl = document.getElementById('tr-type-filter'); if (tEl) tEl.value = 'ALL';
      this._renderTransfersList();
    }));
    grid.appendChild(makeBox('✅ 累計已完成調撥', `${k.completedCount || 0} 張`, '雙向庫存與流水帳已平帳', false, () => {
      this.statusFilter = '已完成'; this.typeFilter = 'ALL';
      const sEl = document.getElementById('tr-status-filter'); if (sEl) sEl.value = '已完成';
      const tEl = document.getElementById('tr-type-filter'); if (tEl) tEl.value = 'ALL';
      this._renderTransfersList();
    }));

    if (banner) {
      banner.textContent = '';
      if ((k.urgentStoreSupportCount || 0) > 0) {
        banner.style.display = 'flex';
        const msg = document.createElement('span');
        msg.textContent = `🚨 門市急調通知：倉庫端目前有 ${k.urgentStoreSupportCount} 項商品需門市下架支援出貨，系統已鎖定門市預扣！請找到實品後直接於上方刷 QR Code 完成撥倉。`;
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'btn btn-warning btn-xs'; btn.textContent = '只看急調單';
        btn.addEventListener('click', filterUrgent);
        banner.appendChild(msg); banner.appendChild(btn);
      } else {
        banner.style.display = 'none';
      }
    }
  },

  _renderTransfersList: function() {
    const container = document.getElementById('tr-cards-container');
    if (!container) return;
    container.textContent = '';

    const kw = String(this.searchQuery || '').trim().toLowerCase();
    const list = this.transfers.filter(t => {
      if (this.statusFilter !== 'ALL' && t.status !== this.statusFilter) return false;
      if (this.typeFilter !== 'ALL' && t.type !== this.typeFilter) return false;
      if (kw) {
        const hay = `${t.transferId} ${t.productId} ${t.name} ${t.relatedOrderId} ${t.requestedBy} ${t.note}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    }).sort((a, b) => {
      const rank = x => (x.status !== '待下架確認') ? 3 : (x.type === '門市急調支援' ? 0 : 1);
      return rank(a) - rank(b);
    });

    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-cell';
      empty.textContent = this.loaded ? '目前沒有符合條件之調撥週轉單' : '載入調撥清單中...';
      container.appendChild(empty);
      return;
    }

    list.forEach(tr => {
      const isPending = tr.status === '待下架確認';
      const isUrgent = isPending && tr.type === '門市急調支援';

      const card = document.createElement('div');
      card.className = 'tr-card' + (isUrgent ? ' is-urgent' : '');

      const info = document.createElement('div');
      const line1 = document.createElement('div');
      line1.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;';

      const idEl = document.createElement('strong'); idEl.textContent = tr.transferId;
      const typePill = document.createElement('span');
      typePill.className = 'pill ' + (tr.type === '門市急調支援' ? 'pill-wait' : 'pill-new');
      typePill.textContent = tr.type === '門市急調支援' ? '🚨 門市急調支援' : '⇄ 主動調撥';

      const dirEl = document.createElement('span');
      dirEl.className = 'tr-dir-badge';
      dirEl.textContent = `${tr.fromLocation === '門市' ? '🟩 門市' : '🟦 倉庫'} ➔ ${tr.toLocation === '門市' ? '🟩 門市' : '🟦 倉庫'}`;

      const stPill = document.createElement('span');
      stPill.className = 'pill ' + (tr.status === '已完成' ? 'pill-ok' : (isPending ? 'pill-wait' : 'pill-off'));
      stPill.textContent = tr.status;

      line1.appendChild(idEl); line1.appendChild(typePill); line1.appendChild(dirEl); line1.appendChild(stPill);

      const line2 = document.createElement('div');
      line2.style.cssText = 'font-size:13.5px; font-weight:700; color:#0f172a; margin-top:5px;';
      line2.textContent = `[${tr.productId}] ${tr.name} × ${tr.qty} 件` + (tr.relatedOrderId ? `（關聯倉庫訂單：${tr.relatedOrderId}）` : '');

      const line3 = document.createElement('div');
      line3.style.cssText = 'font-size:12px; color:#64748b; margin-top:3px;';
      line3.textContent = `申請：${tr.requestedBy} (${tr.requestedAt})` +
        (tr.completedAt ? ` ｜ 完成：${tr.completedBy} (${tr.completedAt})` : '') +
        (tr.note ? ` ｜ ${tr.note}` : '');

      info.appendChild(line1); info.appendChild(line2); info.appendChild(line3);

      const acts = document.createElement('div');
      acts.className = 'toolbar-group';
      acts.style.gap = '6px';

      if (isPending) {
        const btnConfirm = document.createElement('button');
        btnConfirm.type = 'button';
        btnConfirm.className = 'btn btn-success btn-xs';
        btnConfirm.textContent = isUrgent ? '✅ 確認下架並撥入倉庫' : '✅ 確認交接完成';
        btnConfirm.addEventListener('click', () => this.confirmTransfer(tr, ''));

        const btnCancel = document.createElement('button');
        btnCancel.type = 'button';
        btnCancel.className = 'btn btn-danger btn-xs';
        btnCancel.textContent = '✕ 取消釋放';
        btnCancel.addEventListener('click', () => this.cancelTransfer(tr));

        acts.appendChild(btnConfirm);
        acts.appendChild(btnCancel);
      }

      card.appendChild(info);
      card.appendChild(acts);
      container.appendChild(card);
    });
  },

});
