// 檔案路徑：GitHub / js/admin/inventory/admin-inventory-ops-p2.js
// =========================================================================
// AdminInventoryOps — 模組拆分檔 Part 2/3 (admin-inventory-ops-p2.js)
// 載入順序無關：自動合併至 window.AdminInventoryOps
// 升級：多幣別即時換算台幣、Excel 批次進貨匯入、結構化進貨明細編刪與稽核日誌查詢
// =========================================================================
window.AdminInventoryOps = Object.assign(window.AdminInventoryOps || {}, {
  _renderPurchaseDraft: function() {
    const tbody = document.getElementById('po-draft-tbody');
    const sumEl = document.getElementById('po-summary-text');
    const submitBtn = document.getElementById('btn-po-submit');
    if (!tbody) return;
    tbody.textContent = '';

    const locTag = this.purchaseLocation === '門市' ? '🟩 門市' : '🟦 倉庫';
    const cur = this.purchaseCurrency || 'TWD';
    const rate = this._getEffectiveRate();
    const isFx = cur !== 'TWD';

    if (this.purchaseDraft.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td'); td.colSpan = 7; td.className = 'empty-cell';
      td.textContent = `尚無進貨明細（本次將入庫至 ${locTag}｜幣別：${cur}）`;
      tr.appendChild(td); tbody.appendChild(tr);
      if (sumEl) sumEl.textContent = `入庫據點：${locTag} ｜ 0 項，共 0 件，預估台幣總成本 NT$ 0`;
      if (submitBtn) submitBtn.disabled = true;
      return;
    }

    let totalQty = 0, totalOrig = 0, totalTwd = 0, existingLocCnt = 0, pendingLocCnt = 0;
    this.purchaseDraft.forEach((d, idx) => {
      const live = AdminInventory.findItemByQuery(d.id);
      const st = this._getItemLocStock(live, this.purchaseLocation);
      const curLoc = this._getItemLocStr(live, this.purchaseLocation);
      const origUnit = Number(d.unitCost) || 0;
      const origSub = Math.round(d.qty * origUnit * 100) / 100;
      const twdUnit = rate > 0 ? Math.round(origUnit * rate * 100) / 100 : 0;
      const twdSub = rate > 0 ? Math.round(d.qty * twdUnit * 100) / 100 : 0;
      totalQty += d.qty; totalOrig += origSub; totalTwd += twdSub;

      const tr = document.createElement('tr');
      const tdProd = document.createElement('td');
      const idEl = document.createElement('strong'); idEl.textContent = d.id;
      const nEl = document.createElement('div'); nEl.style.cssText = 'font-size:12px; color:#475569;'; nEl.textContent = d.name;
      tdProd.appendChild(idEl); tdProd.appendChild(nEl);

      const tdLoc = document.createElement('td');
      if (curLoc) {
        existingLocCnt++;
        const box = document.createElement('div'); box.className = 'ops-loc-existing';
        const topLine = document.createElement('div'); topLine.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;';
        topLine.appendChild(AdminInventory.createLocBadge(curLoc, this.purchaseLocation, { noPrefix: true }));
        const btnEdit = document.createElement('button'); btnEdit.type = 'button'; btnEdit.className = 'btn btn-outline btn-xs'; btnEdit.textContent = '✏️ 改位';
        btnEdit.addEventListener('click', () => AdminInventory.openLocationEditor(live));
        topLine.appendChild(btnEdit);
        const hint = document.createElement('div'); hint.className = 'ops-loc-putback-hint'; hint.textContent = '✅ 既有品項：入庫請放回原儲位';
        box.appendChild(topLine); box.appendChild(hint); tdLoc.appendChild(box);
      } else {
        if (this._hasAnyPart(d.pendingParts)) {
          const chk = this._formatPartsSafe(d.pendingParts);
          if (chk.ok && chk.value) pendingLocCnt++;
        }
        tdLoc.appendChild(this._buildInlineNewLocationCell(d, live));
      }

      const tdNow = document.createElement('td'); tdNow.style.whiteSpace = 'nowrap';
      tdNow.textContent = `${locTag} 實 ${st.phys} / 可用 ${st.avail}`;

      const tdQty = document.createElement('td');
      const qInp = document.createElement('input'); qInp.type = 'number'; qInp.min = '1'; qInp.className = 'input-ctrl'; qInp.style.width = '74px'; qInp.value = String(d.qty);
      qInp.addEventListener('change', () => { d.qty = Math.max(1, parseInt(qInp.value, 10) || 1); this._renderPurchaseDraft(); });
      tdQty.appendChild(qInp);

      const tdCost = document.createElement('td');
      const cWrap = document.createElement('div'); cWrap.style.cssText = 'display:flex; align-items:center; gap:4px;';
      const curTag = document.createElement('span'); curTag.style.cssText = 'font-size:11px; color:#64748b; font-weight:700;'; curTag.textContent = cur;
      const cInp = document.createElement('input'); cInp.type = 'number'; cInp.min = '0'; cInp.step = 'any'; cInp.className = 'input-ctrl'; cInp.style.width = '86px'; cInp.value = String(d.unitCost);
      cInp.addEventListener('change', () => { const n = Number(cInp.value); d.unitCost = (Number.isFinite(n) && n >= 0) ? Math.round(n * 100) / 100 : 0; this._renderPurchaseDraft(); });
      cWrap.appendChild(curTag); cWrap.appendChild(cInp); tdCost.appendChild(cWrap);

      const tdSub = document.createElement('td'); tdSub.style.whiteSpace = 'nowrap';
      if (rate <= 0) {
        tdSub.style.color = '#dc2626';
        tdSub.textContent = '請先填寫匯率';
      } else {
        const line1 = document.createElement('div'); line1.style.cssText = 'font-size:12px; color:#1d4ed8; font-weight:700;';
        line1.textContent = `單價 NT$ ${twdUnit.toLocaleString()}`;
        const line2 = document.createElement('div'); line2.style.cssText = 'font-size:12px; color:#0f172a;';
        line2.textContent = `小計 NT$ ${Math.round(twdSub).toLocaleString()}` + (isFx ? ` (${cur} ${origSub.toLocaleString()})` : '');
        tdSub.appendChild(line1); tdSub.appendChild(line2);
      }

      const tdRm = document.createElement('td');
      const rmBtn = document.createElement('button'); rmBtn.type = 'button'; rmBtn.className = 'btn btn-danger btn-xs'; rmBtn.textContent = '✕';
      rmBtn.addEventListener('click', () => { this.purchaseDraft.splice(idx, 1); this._renderPurchaseDraft(); });
      tdRm.appendChild(rmBtn);

      tr.appendChild(tdProd); tr.appendChild(tdLoc); tr.appendChild(tdNow);
      tr.appendChild(tdQty); tr.appendChild(tdCost); tr.appendChild(tdSub); tr.appendChild(tdRm);
      tbody.appendChild(tr);
    });

    const locSummary = `原位歸放 ${existingLocCnt} 款` + (pendingLocCnt > 0 ? `・新設儲位 ${pendingLocCnt} 款` : '');
    const fxTxt = isFx ? `（原幣 ${cur} ${totalOrig.toLocaleString()} × 匯率 ${rate || '?'}）` : '';
    if (sumEl) {
      sumEl.textContent = `入庫據點：${locTag} ｜ ${this.purchaseDraft.length} 項（+${totalQty} 件，${locSummary}）｜ 台幣總成本 NT$ ${Math.round(totalTwd).toLocaleString()}${fxTxt}`;
    }
    if (submitBtn) submitBtn.disabled = rate <= 0;
  },

  submitPurchaseInbound: async function() {
    if (this.isSubmittingPurchase || this.purchaseDraft.length === 0) return;
    const cur = this.purchaseCurrency || 'TWD';
    const rate = this._getEffectiveRate();
    if (rate <= 0) { alert(`外幣（${cur}）進貨請先填寫有效的正數匯率！`); return; }

    const pendingLocUpdates = [];
    for (let i = 0; i < this.purchaseDraft.length; i++) {
      const d = this.purchaseDraft[i];
      const live = AdminInventory.findItemByQuery(d.id);
      const existingLoc = this._getItemLocStr(live, this.purchaseLocation);
      if (!existingLoc && this._hasAnyPart(d.pendingParts)) {
        const chk = this._formatPartsSafe(d.pendingParts);
        if (!chk.ok) { alert(`商品 [${d.id}] 的新設儲位格式有誤：${chk.error}`); return; }
        if (chk.value) {
          const itemPayload = { productId: d.id };
          if (this.purchaseLocation === '門市') itemPayload.stLocation = chk.value;
          else itemPayload.whLocation = chk.value;
          pendingLocUpdates.push(itemPayload);
        }
      }
    }

    const vendor = (document.getElementById('po-supplier-input')?.value || '').trim();
    const inboundDate = (document.getElementById('po-date-input')?.value || '').trim() || this._todayIso();
    const note = (document.getElementById('po-note-input')?.value || '').trim();
    const sendToLabelQueue = Boolean(document.getElementById('po-send-qr-chk')?.checked);
    const totalQty = this.purchaseDraft.reduce((s, d) => s + d.qty, 0);
    const totalTwd = Math.round(this.purchaseDraft.reduce((s, d) => s + (d.qty * (Number(d.unitCost) || 0) * rate), 0));

    const locPrompt = pendingLocUpdates.length > 0 ? `\n• 同步寫入【${this.purchaseLocation}】新設儲位：${pendingLocUpdates.length} 款` : '';
    if (!confirm(
      `確定進貨入庫至【${this.purchaseLocation}】嗎？\n` +
      `• 廠商：${vendor || '未填寫廠商'} ｜ 日期：${inboundDate}\n` +
      `• 幣別／匯率：${cur}（${rate}） ｜ 台幣總成本：NT$ ${totalTwd.toLocaleString()}\n` +
      `• 共 ${this.purchaseDraft.length} 項（+${totalQty} 件） ｜ 同步待印 QR：${sendToLabelQueue ? '是' : '否'}${locPrompt}`
    )) return;

    this.isSubmittingPurchase = true;
    const btn = document.getElementById('btn-po-submit');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 鎖定入庫與換算台幣中...'; }

    try {
      const json = await AdminCore.apiPost('recordPurchaseInbound', {
        location: this.purchaseLocation,
        vendor: vendor,
        supplier: vendor,
        inboundDate: inboundDate,
        currency: cur,
        exchangeRate: rate,
        note: note,
        sendToLabelQueue: sendToLabelQueue,
        items: this.purchaseDraft.map(d => ({
          productId: d.id,
          qty: d.qty,
          origUnitCost: Number(d.unitCost) || 0,
          unitCost: Math.round((Number(d.unitCost) || 0) * rate * 100) / 100,
          currency: cur,
          exchangeRate: rate
        }))
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      const d = json.data || {};

      let locMsg = '';
      if (pendingLocUpdates.length > 0) {
        try {
          const locJson = await AdminCore.apiPost('batchUpdateLocations', {
            items: pendingLocUpdates, note: `進貨單 ${d.purchaseId || ''} 入庫指定儲位`
          });
          locMsg = locJson.status === 'success'
            ? `\n• 📍 已同步寫入 ${locJson.data?.updatedCount || pendingLocUpdates.length} 款新儲位`
            : `\n• ⚠️ 入庫成功，但儲位寫入異常：${locJson.message || '請至總覽補設'}`;
        } catch (locErr) { locMsg = `\n• ⚠️ 入庫成功，但儲位寫入失敗：${locErr.message}`; }
      }

      alert(
        `✅ 進貨入庫完成（據點：${d.location || this.purchaseLocation}）！單號：${d.purchaseId || ''}\n` +
        `• 廠商：${d.vendor || vendor || '未填寫廠商'} ｜ 台幣總成本：NT$ ${Math.round(Number(d.totalTwdCost || totalTwd)).toLocaleString()}` +
        (d.labelQueueMessage ? '\n• ' + d.labelQueueMessage : '') + locMsg
      );
      this.purchaseDraft = [];
      const noteEl = document.getElementById('po-note-input'); if (noteEl) noteEl.value = '';
      await AdminInventory.loadOverview();
      if (d.labelQueuePushed && window.AdminLabels && typeof AdminLabels.refreshQueueFromServer === 'function') {
        AdminLabels.refreshQueueFromServer();
      }
    } catch (err) {
      alert('❌ 進貨入庫失敗：' + err.message);
    } finally {
      this.isSubmittingPurchase = false;
      if (btn) { btn.disabled = this.purchaseDraft.length === 0 || this._getEffectiveRate() <= 0; btn.textContent = '✅ 確認進貨入庫'; }
    }
  },

  _renderPurchaseHistory: function() {
    const tbody = document.getElementById('po-history-tbody');
    if (!tbody) return;
    tbody.textContent = '';
    const list = AdminInventory.recentPurchases || [];
    if (list.length === 0) {
      const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 6; td.className = 'empty-cell'; td.textContent = '尚無進貨入庫紀錄';
      tr.appendChild(td); tbody.appendChild(tr); return;
    }
    list.forEach(r => {
      const loc = String(r['入庫據點'] || '倉庫').trim();
      const tr = document.createElement('tr');
      const vals = [
        `${r['入庫時間'] || ''} (${r['入庫單號'] || ''})`,
        `${loc === '門市' ? '🟩 門市' : '🟦 倉庫'} ｜ ${r['供應商'] || ''}`,
        `[${r['商品編號'] || ''}] ${r['商品名稱'] || ''}`,
        '+' + (r['入庫數量'] || 0),
        `${AdminInventory._fmtMoney(r['單位進價'])} ／ ${AdminInventory._fmtMoney(r['小計金額'])}`,
        `QR:${r['同步待印QR'] || '否'} ｜ ${r['操作人員'] || ''}`
      ];
      vals.forEach((v, i) => { const td = document.createElement('td'); if (i === 3) td.className = 'inv-num-pos'; td.textContent = v; tr.appendChild(td); });
      tbody.appendChild(tr);
    });
  },

  // ================= 1.6 Excel 批次進貨匯入（多幣別手填匯率） =================

  downloadInboundExcelTemplate: function() {
    if (typeof window.XLSX === 'undefined') { alert('Excel 元件尚未載入，請重新整理頁面。'); return; }
    const rows = [{
      '商品編號': 'A0001', '數量': 10, '原幣單價': 15000, '原幣別': 'KRW', '手填匯率': 0.0235, '廠商名稱': '東大門A檔口', '備註': '春季首批空運'
    }];
    const ws = window.XLSX.utils.json_to_sheet(rows);
    const wb = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(wb, ws, '進貨匯入範本');
    window.XLSX.writeFile(wb, 'MEYA_批次進貨匯入範本.xlsx');
  },

  openInboundExcelImportModal: function() {
    const old = document.getElementById('inv-excel-inbound-modal');
    if (old) old.remove();

    const overlay = document.createElement('div');
    overlay.id = 'inv-excel-inbound-modal';
    overlay.className = 'modal-overlay open';
    overlay.style.zIndex = '1600';

    const box = document.createElement('div');
    box.className = 'modal-box';
    box.style.cssText = 'max-width:740px; width:94%; max-height:90vh; display:flex; flex-direction:column;';

    const head = document.createElement('div'); head.className = 'modal-head';
    const title = document.createElement('strong'); title.textContent = '📥 Excel 批次進貨入庫（多幣別自動換算台幣）';
    const closeBtn = document.createElement('button'); closeBtn.type = 'button'; closeBtn.className = 'btn btn-icon-close'; closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => overlay.remove());
    head.appendChild(title); head.appendChild(closeBtn);

    const body = document.createElement('div');
    body.style.cssText = 'padding:16px 18px; overflow-y:auto; display:flex; flex-direction:column; gap:10px;';

    const meta = document.createElement('div');
    meta.style.cssText = 'display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:8px;';

    const locSel = document.createElement('select'); locSel.className = 'input-ctrl';
    ['倉庫', '門市'].forEach(v => { const o = document.createElement('option'); o.value = v; o.textContent = '入庫據點：' + v; if (v === this.purchaseLocation) o.selected = true; locSel.appendChild(o); });
    const venInp = document.createElement('input'); venInp.type = 'text'; venInp.className = 'input-ctrl'; venInp.placeholder = '預設廠商名稱（選填）'; venInp.value = (document.getElementById('po-supplier-input')?.value || '').trim();
    const curSel = document.createElement('select'); curSel.className = 'input-ctrl';
    this.SUPPORTED_CURRENCIES.forEach(c => { const o = document.createElement('option'); o.value = c.code; o.textContent = '預設幣別：' + c.code; if (c.code === this.purchaseCurrency) o.selected = true; curSel.appendChild(o); });
    const rateInp = document.createElement('input'); rateInp.type = 'number'; rateInp.step = 'any'; rateInp.min = '0'; rateInp.className = 'input-ctrl'; rateInp.placeholder = '預設匯率'; rateInp.value = String(this._getEffectiveRate() || 1);
    curSel.addEventListener('change', () => { if (curSel.value === 'TWD') { rateInp.value = '1'; rateInp.disabled = true; } else { rateInp.disabled = false; } });
    if (curSel.value === 'TWD') rateInp.disabled = true;
    meta.appendChild(locSel); meta.appendChild(venInp); meta.appendChild(curSel); meta.appendChild(rateInp);
    body.appendChild(meta);

    const rowFile = document.createElement('div');
    rowFile.style.cssText = 'display:flex; gap:8px; flex-wrap:wrap; align-items:center;';
    const fileInp = document.createElement('input'); fileInp.type = 'file'; fileInp.accept = '.xlsx,.xls,.csv'; fileInp.className = 'input-ctrl'; fileInp.style.flex = '1';
    const tplBtn = document.createElement('button'); tplBtn.type = 'button'; tplBtn.className = 'btn btn-outline btn-xs'; tplBtn.textContent = '⬇️ 下載進貨範本';
    tplBtn.addEventListener('click', () => this.downloadInboundExcelTemplate());
    rowFile.appendChild(fileInp); rowFile.appendChild(tplBtn);
    body.appendChild(rowFile);

    const qrLbl = document.createElement('label'); qrLbl.className = 'checkbox-label';
    const qrChk = document.createElement('input'); qrChk.type = 'checkbox'; qrChk.checked = true;
    qrLbl.appendChild(qrChk); qrLbl.appendChild(document.createTextNode('🏷️ 匯入後同步推播至二維碼標籤待印清單'));
    body.appendChild(qrLbl);

    const statusLine = document.createElement('div'); statusLine.style.cssText = 'font-size:12.5px; color:#475569;';
    statusLine.textContent = '請選擇 Excel 或 CSV（必備：商品編號、數量；選填：原幣單價、原幣別、手填匯率、廠商名稱、備註）。';
    body.appendChild(statusLine);

    const prevWrap = document.createElement('div'); prevWrap.style.cssText = 'max-height:220px; overflow:auto; border:1px solid #e2e8f0; border-radius:8px; display:none;';
    body.appendChild(prevWrap);

    let parsedRows = [];
    const pick = (obj, keys) => {
      for (let i = 0; i < keys.length; i++) {
        if (obj[keys[i]] !== undefined && obj[keys[i]] !== null && String(obj[keys[i]]).trim() !== '') return String(obj[keys[i]]).trim();
      }
      return '';
    };

    const foot = document.createElement('div'); foot.className = 'modal-foot';
    const cancelBtn = document.createElement('button'); cancelBtn.type = 'button'; cancelBtn.className = 'btn btn-outline'; cancelBtn.textContent = '取消';
    cancelBtn.addEventListener('click', () => overlay.remove());
    const goBtn = document.createElement('button'); goBtn.type = 'button'; goBtn.className = 'btn btn-success'; goBtn.disabled = true; goBtn.textContent = '✅ 確認批次進貨入庫';

    fileInp.addEventListener('change', () => {
      const f = fileInp.files && fileInp.files[0];
      parsedRows = []; goBtn.disabled = true; prevWrap.style.display = 'none'; prevWrap.textContent = '';
      if (!f || typeof window.XLSX === 'undefined') return;
      const reader = new FileReader();
      reader.onload = ev => {
        try {
          const wb = window.XLSX.read(new Uint8Array(ev.target.result), { type: 'array' });
          const raw = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
          raw.forEach(r => {
            const sku = pick(r, ['商品編號', '編號', '貨號', 'SKU', 'productId', 'id']);
            const qty = Math.floor(Number(pick(r, ['數量', '入庫數量', '進貨數量', 'qty'])) || 0);
            if (!sku || qty <= 0) return;
            const c = pick(r, ['原幣別', '幣別', 'currency']) || curSel.value;
            const rtRaw = pick(r, ['手填匯率', '匯率', 'exchangeRate']);
            const rt = c.toUpperCase() === 'TWD' ? 1 : Number(rtRaw || rateInp.value || 0);
            const uc = Number(pick(r, ['原幣單價', '單位進價', '進價', 'origUnitCost', 'unitCost']) || 0);
            parsedRows.push({
              productId: sku, qty: qty, origUnitCost: Number.isFinite(uc) ? uc : 0,
              currency: c.toUpperCase(), exchangeRate: Number.isFinite(rt) ? rt : 0,
              vendor: pick(r, ['廠商名稱', '廠商', '供應商', 'vendor', 'supplier']) || venInp.value.trim(),
              note: pick(r, ['備註', 'note'])
            });
          });
          if (parsedRows.length === 0) { statusLine.style.color = '#dc2626'; statusLine.textContent = '❌ 查無有效進貨列（請檢查商品編號與數量）。'; return; }
          statusLine.style.color = '#0f766e';
          statusLine.textContent = `✅ 已解析 ${parsedRows.length} 筆進貨明細（以下預覽前 ${Math.min(20, parsedRows.length)} 筆）：`;

          const tbl = document.createElement('table'); tbl.className = 'data-table'; tbl.style.fontSize = '12px';
          const th = document.createElement('thead'); const trh = document.createElement('tr');
          ['商品編號', '數量', '幣別', '原幣單價', '匯率', '換算台幣單價', '廠商'].forEach(t => { const el = document.createElement('th'); el.textContent = t; trh.appendChild(el); });
          th.appendChild(trh); tbl.appendChild(th);
          const tb = document.createElement('tbody');
          parsedRows.slice(0, 20).forEach(row => {
            const tr = document.createElement('tr');
            const twdU = row.exchangeRate > 0 ? Math.round(row.origUnitCost * row.exchangeRate * 100) / 100 : 0;
            [row.productId, String(row.qty), row.currency, String(row.origUnitCost), String(row.exchangeRate), 'NT$ ' + twdU.toLocaleString(), row.vendor || '-'].forEach(v => {
              const td = document.createElement('td'); td.textContent = v; tr.appendChild(td);
            });
            tb.appendChild(tr);
          });
          tbl.appendChild(tb); prevWrap.appendChild(tbl); prevWrap.style.display = 'block'; goBtn.disabled = false;
        } catch (err) { statusLine.style.color = '#dc2626'; statusLine.textContent = '❌ 解析失敗：' + err.message; }
      };
      reader.readAsArrayBuffer(f);
    });

    goBtn.addEventListener('click', async () => {
      if (parsedRows.length === 0) return;
      const defRate = curSel.value === 'TWD' ? 1 : Number(rateInp.value || 0);
      if (curSel.value !== 'TWD' && (!Number.isFinite(defRate) || defRate <= 0)) { alert('請填寫有效的預設外幣匯率！'); return; }
      if (!confirm(`確定批次進貨 ${parsedRows.length} 筆明細至【${locSel.value}】並即時增加實體庫存？`)) return;

      goBtn.disabled = true; cancelBtn.disabled = true;
      let totalTwd = 0, totalQty = 0;
      try {
        for (let i = 0; i < parsedRows.length; i += 400) {
          const chunk = parsedRows.slice(i, i + 400);
          goBtn.textContent = `⏳ 匯入中（${Math.min(i + 400, parsedRows.length)}/${parsedRows.length}）...`;
          const json = await AdminCore.apiPost('batchImportInboundExcel', {
            location: locSel.value, vendor: venInp.value.trim(), currency: curSel.value,
            exchangeRate: defRate, inboundDate: this._todayIso(),
            sendToLabelQueue: qrChk.checked, rows: chunk
          });
          if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
          totalTwd += Number(json.data?.totalTwdCost || 0);
          totalQty += Number(json.data?.totalQty || 0);
        }
        alert(`✅ Excel 批次進貨完成！共入庫 +${totalQty} 件，台幣總成本 NT$ ${Math.round(totalTwd).toLocaleString()}`);
        overlay.remove();
        await AdminInventory.loadOverview();
      } catch (err) {
        alert('❌ 批次進貨失敗：' + err.message);
        goBtn.disabled = false; cancelBtn.disabled = false; goBtn.textContent = '✅ 確認批次進貨入庫';
      }
    });

    foot.appendChild(cancelBtn); foot.appendChild(goBtn);
    box.appendChild(head); box.appendChild(body); box.appendChild(foot);
    overlay.appendChild(box); document.body.appendChild(overlay);
  },

  // ================= 1.7 結構化進貨明細管理（修改／作廢刪除）與操作稽核日誌 =================

  loadInboundDetailsAndAudit: async function() {
    if (this.isLoadingAudit) return;
    this.isLoadingAudit = true;
    const tbDet = document.getElementById('inv-inbound-details-tbody');
    const tbAud = document.getElementById('inv-audit-logs-tbody');
    if (tbDet) { tbDet.textContent = ''; const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 7; td.className = 'empty-cell'; td.textContent = '⏳ 載入進貨明細中...'; tr.appendChild(td); tbDet.appendChild(tr); }

    try {
      const kw = (document.getElementById('inv-detail-filter-kw')?.value || '').trim();
      const status = document.getElementById('inv-detail-filter-status')?.value || '';
      const location = document.getElementById('inv-detail-filter-loc')?.value || '';
      const mod = document.getElementById('inv-audit-filter-module')?.value || '';

      const [detRes, audRes] = await Promise.all([
        AdminCore.apiPost('listInboundDetails', { keyword: kw, status: status, location: location, limit: 150 }),
        AdminCore.apiPost('listInventoryAuditLogs', { module: mod, limit: 120 })
      ]);
      if (detRes.status !== 'success') { if (AdminCore.handleAuthFailure(detRes.message)) return; throw new Error(detRes.message); }
      if (audRes.status !== 'success') { if (AdminCore.handleAuthFailure(audRes.message)) return; throw new Error(audRes.message); }

      this.inboundDetails = (detRes.data && detRes.data.records) || [];
      this.inboundVendors = (detRes.data && detRes.data.vendors) || [];
      this.auditLogs = (audRes.data && audRes.data.logs) || [];

      const dl = document.getElementById('po-vendor-datalist');
      if (dl) {
        dl.textContent = '';
        this.inboundVendors.forEach(v => { const o = document.createElement('option'); o.value = v; dl.appendChild(o); });
      }
      this._renderInboundDetailsTable();
      this._renderAuditLogsTable();
    } catch (err) {
      if (tbDet) { tbDet.textContent = ''; const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 7; td.className = 'empty-cell'; td.textContent = '❌ 載入失敗：' + err.message; tr.appendChild(td); tbDet.appendChild(tr); }
      if (tbAud) tbAud.textContent = '';
    } finally {
      this.isLoadingAudit = false;
    }
  },

  _renderInboundDetailsTable: function() {
    const tbody = document.getElementById('inv-inbound-details-tbody');
    if (!tbody) return;
    tbody.textContent = '';
    if (this.inboundDetails.length === 0) {
      const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 7; td.className = 'empty-cell'; td.textContent = '查無符合條件的進貨明細';
      tr.appendChild(td); tbody.appendChild(tr); return;
    }
    this.inboundDetails.forEach(r => {
      const tr = document.createElement('tr');
      const st = String(r['狀態'] || '有效');
      const loc = String(r['進貨據點'] || '倉庫');

      const td1 = document.createElement('td');
      const b1 = document.createElement('strong'); b1.textContent = r['進貨明細ID'] || '';
      const s1 = document.createElement('div'); s1.style.cssText = 'font-size:11.5px; color:#64748b;'; s1.textContent = `${r['進貨單號'] || ''}｜${r['進貨日期'] || ''}`;
      td1.appendChild(b1); td1.appendChild(s1);

      const td2 = document.createElement('td');
      td2.textContent = `${loc === '門市' ? '🟩 門市' : '🟦 倉庫'} ｜ ${r['廠商名稱'] || ''}`;

      const td3 = document.createElement('td');
      td3.textContent = `[${r['商品編號'] || ''}] ${r['商品名稱'] || ''}`;

      const td4 = document.createElement('td'); td4.className = 'inv-num-pos';
      td4.textContent = String(r['進貨數量'] || 0);

      const td5 = document.createElement('td');
      const cur = r['原幣別'] || 'TWD';
      const l5a = document.createElement('div'); l5a.style.fontWeight = '700'; l5a.textContent = `NT$ ${Number(r['台幣單價'] || 0).toLocaleString()} ／ 總 NT$ ${Math.round(Number(r['台幣總成本'] || 0)).toLocaleString()}`;
      const l5b = document.createElement('div'); l5b.style.cssText = 'font-size:11.5px; color:#64748b;'; l5b.textContent = cur === 'TWD' ? '新台幣 (匯率 1)' : `${cur} ${r['原幣單價']} × 匯率 ${r['手填匯率']}`;
      td5.appendChild(l5a); td5.appendChild(l5b);

      const td6 = document.createElement('td');
      const tag = document.createElement('span');
      tag.className = 'ops-status-tag ' + (st === '有效' ? 'valid' : (st === '已作廢' ? 'voided' : 'deleted'));
      tag.textContent = st;
      td6.appendChild(tag);
      if (r['異動原因'] || r['備註']) {
        const sub = document.createElement('div'); sub.style.cssText = 'font-size:11px; color:#64748b; margin-top:2px;';
        sub.textContent = r['異動原因'] ? `異動：${r['異動原因']}` : String(r['備註'] || '');
        td6.appendChild(sub);
      }

      const td7 = document.createElement('td'); td7.style.whiteSpace = 'nowrap';
      if (st === '有效') {
        const bEd = document.createElement('button'); bEd.type = 'button'; bEd.className = 'btn btn-outline btn-xs'; bEd.textContent = '✏️ 編輯';
        bEd.addEventListener('click', () => this.openEditInboundDetailModal(r));
        const bVd = document.createElement('button'); bVd.type = 'button'; bVd.className = 'btn btn-outline btn-xs'; bVd.style.cssText = 'margin-left:4px; color:#b45309; border-color:#f59e0b;'; bVd.textContent = '🚫 作廢';
        bVd.addEventListener('click', () => this.handleVoidOrDeleteInbound(r, 'void'));
        const bDl = document.createElement('button'); bDl.type = 'button'; bDl.className = 'btn btn-danger btn-xs'; bDl.style.marginLeft = '4px'; bDl.textContent = '🗑️ 刪除';
        bDl.addEventListener('click', () => this.handleVoidOrDeleteInbound(r, 'delete'));
        td7.appendChild(bEd); td7.appendChild(bVd); td7.appendChild(bDl);
      } else {
        td7.style.color = '#94a3b8'; td7.style.fontSize = '11.5px'; td7.textContent = `已由 ${r['最後修改人'] || '-'} 沖銷`;
      }

      tr.appendChild(td1); tr.appendChild(td2); tr.appendChild(td3); tr.appendChild(td4);
      tr.appendChild(td5); tr.appendChild(td6); tr.appendChild(td7);
      tbody.appendChild(tr);
    });
  },

  _renderAuditLogsTable: function() {
    const tbody = document.getElementById('inv-audit-logs-tbody');
    if (!tbody) return;
    tbody.textContent = '';
    if (this.auditLogs.length === 0) {
      const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 6; td.className = 'empty-cell'; td.textContent = '尚無操作稽核日誌';
      tr.appendChild(td); tbody.appendChild(tr); return;
    }
    this.auditLogs.forEach(log => {
      const tr = document.createElement('tr');
      [
        log['異動時間'] || '',
        log['操作人員'] || '',
        `${log['模組'] || ''}｜${log['動作類型'] || ''}`,
        `${log['單據編號'] || ''} (${log['商品編號'] || ''})`,
        `${log['異動前摘要'] || '-'} ➔ ${log['異動後摘要'] || '-'}`,
        log['操作原因'] || ''
      ].forEach(v => { const td = document.createElement('td'); td.textContent = String(v); tr.appendChild(td); });
      tbody.appendChild(tr);
    });
  },

  openEditInboundDetailModal: function(rec) {
    const old = document.getElementById('inv-edit-detail-modal');
    if (old) old.remove();

    const overlay = document.createElement('div');
    overlay.id = 'inv-edit-detail-modal'; overlay.className = 'modal-overlay open'; overlay.style.zIndex = '1600';
    const box = document.createElement('div'); box.className = 'modal-box'; box.style.cssText = 'max-width:520px; width:94%;';

    const head = document.createElement('div'); head.className = 'modal-head';
    const title = document.createElement('strong'); title.textContent = `✏️ 修改進貨明細（${rec['進貨明細ID']}）`;
    const closeBtn = document.createElement('button'); closeBtn.type = 'button'; closeBtn.className = 'btn btn-icon-close'; closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => overlay.remove());
    head.appendChild(title); head.appendChild(closeBtn);

    const body = document.createElement('div'); body.style.cssText = 'padding:14px 18px; display:flex; flex-direction:column; gap:10px;';
    const info = document.createElement('div'); info.style.cssText = 'font-size:12.5px; color:#334155; background:#f8fafc; padding:8px 10px; border-radius:6px;';
    info.textContent = `商品：[${rec['商品編號']}] ${rec['商品名稱']}｜原據點：${rec['進貨據點']}｜原數量：${rec['進貨數量']}`;
    body.appendChild(info);

    const mkField = (label, el) => {
      const w = document.createElement('div');
      const l = document.createElement('label'); l.className = 'field-label'; l.textContent = label;
      w.appendChild(l); w.appendChild(el); return w;
    };

    const locSel = document.createElement('select'); locSel.className = 'input-ctrl full-width';
    ['倉庫', '門市'].forEach(v => { const o = document.createElement('option'); o.value = v; o.textContent = v; if (v === rec['進貨據點']) o.selected = true; locSel.appendChild(o); });
    const venInp = document.createElement('input'); venInp.type = 'text'; venInp.className = 'input-ctrl full-width'; venInp.value = rec['廠商名稱'] || '';
    const qtyInp = document.createElement('input'); qtyInp.type = 'number'; qtyInp.min = '1'; qtyInp.className = 'input-ctrl full-width'; qtyInp.value = String(rec['進貨數量'] || 1);
    const curSel = document.createElement('select'); curSel.className = 'input-ctrl full-width';
    this.SUPPORTED_CURRENCIES.forEach(c => { const o = document.createElement('option'); o.value = c.code; o.textContent = c.code; if (c.code === (rec['原幣別'] || 'TWD')) o.selected = true; curSel.appendChild(o); });
    const rateInp = document.createElement('input'); rateInp.type = 'number'; rateInp.step = 'any'; rateInp.min = '0'; rateInp.className = 'input-ctrl full-width'; rateInp.value = String(rec['手填匯率'] || 1);
    const origInp = document.createElement('input'); origInp.type = 'number'; origInp.step = 'any'; origInp.min = '0'; origInp.className = 'input-ctrl full-width'; origInp.value = String(rec['原幣單價'] || 0);
    const noteInp = document.createElement('input'); noteInp.type = 'text'; noteInp.className = 'input-ctrl full-width'; noteInp.value = rec['備註'] || '';
    const reasonInp = document.createElement('input'); reasonInp.type = 'text'; reasonInp.className = 'input-ctrl full-width'; reasonInp.placeholder = '必填：請說明修改原因（寫入稽核日誌）';

    const row1 = document.createElement('div'); row1.style.cssText = 'display:grid; grid-template-columns:1fr 1fr; gap:8px;';
    row1.appendChild(mkField('進貨據點（跨據點自動沖轉庫存）', locSel));
    row1.appendChild(mkField('廠商名稱', venInp));
    const row2 = document.createElement('div'); row2.style.cssText = 'display:grid; grid-template-columns:1fr 1fr 1fr; gap:8px;';
    row2.appendChild(mkField('進貨數量 *', qtyInp));
    row2.appendChild(mkField('原幣別', curSel));
    row2.appendChild(mkField('手填匯率', rateInp));
    body.appendChild(row1); body.appendChild(row2);
    body.appendChild(mkField('原幣單價', origInp));
    body.appendChild(mkField('備註', noteInp));
    body.appendChild(mkField('修改原因 *（必填）', reasonInp));

    const foot = document.createElement('div'); foot.className = 'modal-foot';
    const cancelBtn = document.createElement('button'); cancelBtn.type = 'button'; cancelBtn.className = 'btn btn-outline'; cancelBtn.textContent = '取消';
    cancelBtn.addEventListener('click', () => overlay.remove());
    const saveBtn = document.createElement('button'); saveBtn.type = 'button'; saveBtn.className = 'btn btn-primary'; saveBtn.textContent = '💾 儲存修改並調整庫存';
    saveBtn.addEventListener('click', async () => {
      const reason = reasonInp.value.trim();
      if (!reason) { alert('請填寫修改原因！'); return; }
      saveBtn.disabled = true; saveBtn.textContent = '⏳ 寫入中...';
      try {
        const json = await AdminCore.apiPost('updateInboundDetail', {
          detailId: rec['進貨明細ID'], location: locSel.value, vendor: venInp.value.trim(),
          qty: Number(qtyInp.value), currency: curSel.value,
          exchangeRate: curSel.value === 'TWD' ? 1 : Number(rateInp.value),
          origUnitCost: Number(origInp.value), note: noteInp.value.trim(), reason: reason
        });
        if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
        alert('✅ 進貨明細修改完成，已同步校正據點庫存並留存稽核日誌！');
        overlay.remove();
        await AdminInventory.loadOverview();
        await this.loadInboundDetailsAndAudit();
      } catch (err) {
        alert('❌ 修改失敗：' + err.message);
        saveBtn.disabled = false; saveBtn.textContent = '💾 儲存修改並調整庫存';
      }
    });
    foot.appendChild(cancelBtn); foot.appendChild(saveBtn);
    box.appendChild(head); box.appendChild(body); box.appendChild(foot);
    overlay.appendChild(box); document.body.appendChild(overlay);
  },

  handleVoidOrDeleteInbound: async function(rec, mode) {
    const actName = mode === 'delete' ? '刪除' : '作廢';
    const reason = prompt(
      `確定要【${actName}】進貨明細 ${rec['進貨明細ID']}？\n` +
      `• 商品：[${rec['商品編號']}] ${rec['商品名稱']}（數量 ${rec['進貨數量']}）\n` +
      `• 系統將自動從「${rec['進貨據點']}」實體庫存扣除 ${rec['進貨數量']} 件並寫入稽核日誌。\n\n` +
      `請輸入必填的「${actName}原因」：`
    );
    if (reason === null) return;
    if (!String(reason).trim()) { alert(`${actName}原因不可為空！`); return; }

    try {
      const json = await AdminCore.apiPost('voidInboundDetail', {
        detailId: rec['進貨明細ID'], mode: mode, reason: String(reason).trim()
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      alert(`✅ 已${actName}進貨明細 ${rec['進貨明細ID']}，並自動回沖「${rec['進貨據點']}」庫存與寫入稽核日誌！`);
      await AdminInventory.loadOverview();
      await this.loadInboundDetailsAndAudit();
    } catch (err) {
      alert(`❌ ${actName}失敗：` + err.message);
    }
  },

  // ================= 2. 分據點 QR 實地盤點面板（支援整道載入與動線排序） =================

  _buildStocktakePanel: function() {
    const panel = document.createElement('div');
    panel.id = 'ops-panel-stocktake';
    panel.style.display = 'none';

    const topRow = document.createElement('div');
    topRow.className = 'toolbar-group';
    topRow.style.cssText = 'justify-content:space-between; margin-bottom:12px; gap:10px; flex-wrap:wrap;';

    const leftGrp = document.createElement('div');
    leftGrp.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';

    const locSel = document.createElement('select');
    locSel.id = 'st-location-select';
    locSel.className = 'input-ctrl';
    [{ v: '倉庫', l: '🟦 盤點據點：倉庫' }, { v: '門市', l: '🟩 盤點據點：門市' }].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l; locSel.appendChild(opt);
    });
    locSel.addEventListener('change', () => {
      this.stocktakeLocation = locSel.value;
      this._syncStocktakeAisleOptions();
      this._renderStocktakeDraft();
    });

    const modeGroup = document.createElement('div'); modeGroup.className = 'inv-mode-toggle';
    const bAdd = document.createElement('button'); bAdd.type = 'button'; bAdd.id = 'btn-st-mode-add'; bAdd.className = 'active'; bAdd.textContent = '📷 連刷累加 (+1)';
    bAdd.addEventListener('click', () => this._setStocktakeMode('scan_add'));
    const bSet = document.createElement('button'); bSet.type = 'button'; bSet.id = 'btn-st-mode-set'; bSet.textContent = '✏️ 查碼手填';
    bSet.addEventListener('click', () => this._setStocktakeMode('manual_set'));
    modeGroup.appendChild(bAdd); modeGroup.appendChild(bSet);

    const aisleSel = document.createElement('select');
    aisleSel.id = 'st-aisle-load-select';
    aisleSel.className = 'input-ctrl';
    const btnLoadAisle = document.createElement('button');
    btnLoadAisle.type = 'button'; btnLoadAisle.className = 'btn btn-info btn-xs';
    btnLoadAisle.textContent = '📥 載入整道盤點';
    btnLoadAisle.addEventListener('click', () => this.loadAisleIntoStocktake());

    leftGrp.appendChild(locSel); leftGrp.appendChild(modeGroup);
    leftGrp.appendChild(aisleSel); leftGrp.appendChild(btnLoadAisle);

    const noteInp = document.createElement('input'); noteInp.type = 'text'; noteInp.id = 'st-batch-note'; noteInp.className = 'input-ctrl'; noteInp.style.minWidth = '200px';
    noteInp.placeholder = '盤點批次備註（例：01道循環盤點）';
    topRow.appendChild(leftGrp); topRow.appendChild(noteInp);
    panel.appendChild(topRow);

    const scanBar = document.createElement('div'); scanBar.className = 'toolbar-group'; scanBar.style.cssText = 'margin-bottom:12px; gap:8px; align-items:flex-start; flex-wrap:wrap;';
    const acWrap = document.createElement('div'); acWrap.className = 'inv-autocomplete-wrap';
    const scanInp = document.createElement('input'); scanInp.type = 'text'; scanInp.id = 'st-scan-input'; scanInp.className = 'input-ctrl full-width';
    scanInp.placeholder = '📷 刷入架上商品 QR Code 進行實盤點數...';
    const acList = document.createElement('div'); acList.className = 'inv-autocomplete-list';
    acWrap.appendChild(scanInp); acWrap.appendChild(acList);
    const addBtn = document.createElement('button'); addBtn.type = 'button'; addBtn.className = 'btn btn-primary'; addBtn.textContent = '＋ 加入盤點';
    const sortStBtn = document.createElement('button'); sortStBtn.type = 'button'; sortStBtn.className = 'btn btn-outline'; sortStBtn.textContent = '🧭 依儲位動線排序';
    sortStBtn.addEventListener('click', () => this.sortStocktakeDraftByRoute());

    const handleStEnter = rawVal => {
      const exact = AdminInventory.findItemByQuery(rawVal);
      if (exact) { this._addItemToStocktakeDraft(exact); scanInp.value = ''; acList.classList.remove('open'); if (window.ScannerEngine) ScannerEngine.feedback('ok'); return; }
      const list = AdminInventory.searchMatchingItems(rawVal, 10);
      if (list.length === 1) { this._addItemToStocktakeDraft(list[0]); scanInp.value = ''; acList.classList.remove('open'); }
      else if (list.length === 0) { if (window.ScannerEngine) ScannerEngine.feedback('error'); alert(`查無商品「${rawVal}」`); }
    };

    AdminInventory.bindHybridScanInput(scanInp, handleStEnter, val => {
      this._renderAutocomplete(acList, val, this.stocktakeLocation, item => {
        this._addItemToStocktakeDraft(item); scanInp.value = ''; acList.classList.remove('open'); scanInp.focus();
      });
    });
    addBtn.addEventListener('click', () => { if (scanInp.value.trim()) handleStEnter(scanInp.value.trim()); });
    scanBar.appendChild(acWrap); scanBar.appendChild(addBtn); scanBar.appendChild(sortStBtn);
    panel.appendChild(scanBar);

    const tblWrap = document.createElement('div'); tblWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號 / 品名', '該據點儲位（道－架－層－格）', '系統實體 / 預扣', '實盤數量', '盈虧差異 / 風險', '單項備註', '刪'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; hTr.appendChild(th);
    });
    thead.appendChild(hTr); tbl.appendChild(thead);
    const tbody = document.createElement('tbody'); tbody.id = 'st-draft-tbody'; tbl.appendChild(tbody);
    tblWrap.appendChild(tbl); panel.appendChild(tblWrap);

    const sumBar = document.createElement('div'); sumBar.className = 'inv-summary-bar';
    const sumText = document.createElement('div'); sumText.id = 'st-summary-text'; sumText.style.cssText = 'font-size:13px; color:#334155; font-weight:600;';
    const rightBox = document.createElement('div'); rightBox.className = 'toolbar-group'; rightBox.style.gap = '8px';
    const clearBtn = document.createElement('button'); clearBtn.type = 'button'; clearBtn.className = 'btn btn-outline'; clearBtn.textContent = '🧹 清空';
    clearBtn.addEventListener('click', () => { this.stocktakeDraft = []; this._renderStocktakeDraft(); });
    const submitBtn = document.createElement('button'); submitBtn.type = 'button'; submitBtn.id = 'btn-st-submit'; submitBtn.className = 'btn btn-success'; submitBtn.disabled = true; submitBtn.textContent = '✅ 確認提交盤點並校準';
    submitBtn.addEventListener('click', () => this.submitStocktakeBatch());
    rightBox.appendChild(clearBtn); rightBox.appendChild(submitBtn);
    sumBar.appendChild(sumText); sumBar.appendChild(rightBox);
    panel.appendChild(sumBar);

    const histBlock = document.createElement('div'); histBlock.className = 'inv-history-block';
    const histTitle = document.createElement('strong'); histTitle.className = 'sub-title'; histTitle.textContent = '📋 近期盤點盈虧紀錄（最新 50 筆）';
    const histWrap = document.createElement('div'); histWrap.className = 'table-wrap scroll-box-md';
    const histTbl = document.createElement('table');
    const histHead = document.createElement('thead');
    const hhTr = document.createElement('tr');
    ['盤點時間 / 單號', '據點 / 商品', '盤前系統', '實盤數量', '盈虧差異', '盤點人 / 備註'].forEach(t => {
      const th = document.createElement('th'); th.textContent = t; hhTr.appendChild(th);
    });
    histHead.appendChild(hhTr); histTbl.appendChild(histHead);
    const histBody = document.createElement('tbody'); histBody.id = 'st-history-tbody'; histTbl.appendChild(histBody);
    histWrap.appendChild(histTbl); histBlock.appendChild(histTitle); histBlock.appendChild(histWrap);
    panel.appendChild(histBlock);
    return panel;
  },

  _syncStocktakeAisleOptions: function() {
    const sel = document.getElementById('st-aisle-load-select');
    if (!sel) return;
    sel.textContent = '';
    const isStore = this.stocktakeLocation === '門市';
    const aisles = (AdminInventory.locationAisles && (isStore ? AdminInventory.locationAisles.st : AdminInventory.locationAisles.wh)) || [];
    const ph = document.createElement('option'); ph.value = '';
    ph.textContent = aisles.length > 0 ? `選擇${this.stocktakeLocation}走道整批盤點...` : `（${this.stocktakeLocation}尚無已設走道）`;
    sel.appendChild(ph);
    aisles.forEach(a => { const opt = document.createElement('option'); opt.value = a; opt.textContent = `${isStore ? '🟩' : '🟦'} ${a}`; sel.appendChild(opt); });
  },

  loadAisleIntoStocktake: function() {
    const sel = document.getElementById('st-aisle-load-select');
    const aisle = sel ? sel.value : '';
    if (!aisle) { alert('請先從下拉選單選擇要循環盤點的走道（例如 01道）！'); return; }
    const loc = this.stocktakeLocation;
    const matched = (AdminInventory.items || [])
      .filter(it => AdminInventory._extractAisleLabel(this._getItemLocStr(it, loc)) === aisle)
      .sort((a, b) => {
        const ka = loc === '門市' ? (a.stSortKey || 'ZZZZ') : (a.whSortKey || 'ZZZZ');
        const kb = loc === '門市' ? (b.stSortKey || 'ZZZZ') : (b.whSortKey || 'ZZZZ');
        return String(ka).localeCompare(String(kb)) || String(a.id).localeCompare(String(b.id));
      });
    if (matched.length === 0) { alert(`【${loc}】${aisle} 目前沒有商品紀錄`); return; }
    const initDesc = this.stocktakeMode === 'scan_add' ? '實盤初值將設為 0（供逐件掃碼累加）' : '實盤初值將先帶入系統現有實體數（供手填微調）';
    if (!confirm(`確定載入【${loc}】${aisle} 共 ${matched.length} 款商品至盤點清單（已按 架➔層➔格 排序）？\n• ${initDesc}`)) return;

    const existingSet = {};
    this.stocktakeDraft.forEach(d => { existingSet[d.normId] = true; });
    matched.forEach(it => {
      if (existingSet[it.normId]) return;
      const st = this._getItemLocStock(it, loc);
      this.stocktakeDraft.push({ id: it.id, normId: it.normId, name: it.name || '', countedQty: this.stocktakeMode === 'scan_add' ? 0 : st.phys, note: '' });
    });
    const noteInp = document.getElementById('st-batch-note');
    if (noteInp && !noteInp.value.trim()) noteInp.value = `${loc} ${aisle} 循環盤點`;
    this.sortStocktakeDraftByRoute();
  },

  sortStocktakeDraftByRoute: function() {
    const loc = this.stocktakeLocation;
    const keyOf = d => AdminInventory._buildLocSortKey(this._getItemLocStr(AdminInventory.findItemByQuery(d.id), loc));
    this.stocktakeDraft.sort((a, b) => keyOf(a).localeCompare(keyOf(b)) || String(a.id).localeCompare(String(b.id)));
    this._renderStocktakeDraft();
  },

  _setStocktakeMode: function(mode) {
    this.stocktakeMode = mode;
    document.getElementById('btn-st-mode-add')?.classList.toggle('active', mode === 'scan_add');
    document.getElementById('btn-st-mode-set')?.classList.toggle('active', mode === 'manual_set');
  },

  _addItemToStocktakeDraft: function(item) {
    const st = this._getItemLocStock(item, this.stocktakeLocation);
    const existing = this.stocktakeDraft.find(d => d.normId === item.normId);
    if (existing) {
      if (this.stocktakeMode === 'scan_add') existing.countedQty += 1;
      this.stocktakeDraft = [existing].concat(this.stocktakeDraft.filter(d => d !== existing));
    } else {
      this.stocktakeDraft.unshift({ id: item.id, normId: item.normId, name: item.name || '', countedQty: this.stocktakeMode === 'scan_add' ? 1 : st.phys, note: '' });
    }
    this._renderStocktakeDraft();
  }
});
