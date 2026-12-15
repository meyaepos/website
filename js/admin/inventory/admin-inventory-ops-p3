// =========================================================================
// AdminInventoryOps — 模組拆分檔 Part 3/3 (admin-inventory-ops-p3.js)
// 載入順序無關：自動合併至 window.AdminInventoryOps
// =========================================================================
window.AdminInventoryOps = Object.assign(window.AdminInventoryOps || {}, {
  _renderStocktakeDraft: function() {
    const tbody = document.getElementById('st-draft-tbody');
    const sumEl = document.getElementById('st-summary-text');
    const submitBtn = document.getElementById('btn-st-submit');
    if (!tbody) return;
    tbody.textContent = '';

    const locTag = this.stocktakeLocation === '門市' ? '🟩 門市' : '🟦 倉庫';
    if (this.stocktakeDraft.length === 0) {
      const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 7; td.className = 'empty-cell';
      td.textContent = `尚無待校準項目（盤點據點：${locTag}；可掃碼逐件盤點或上方選走道一次載入）`;
      tr.appendChild(td); tbody.appendChild(tr);
      if (sumEl) sumEl.textContent = `盤點據點：${locTag} ｜ 待校準 0 項`;
      if (submitBtn) submitBtn.disabled = true;
      return;
    }

    let gainCnt = 0, lossCnt = 0, exactCnt = 0, riskCnt = 0;
    this.stocktakeDraft.forEach((d, idx) => {
      const live = AdminInventory.findItemByQuery(d.id);
      const st = this._getItemLocStock(live, this.stocktakeLocation);
      const curLoc = this._getItemLocStr(live, this.stocktakeLocation);
      const diff = d.countedQty - st.phys;
      if (diff > 0) gainCnt++; else if (diff < 0) lossCnt++; else exactCnt++;
      const hasRisk = d.countedQty < st.resv;
      if (hasRisk) riskCnt++;

      const tr = document.createElement('tr');
      const tdProd = document.createElement('td');
      const idEl = document.createElement('strong'); idEl.textContent = d.id;
      const nEl = document.createElement('div'); nEl.style.cssText = 'font-size:12px; color:#475569;'; nEl.textContent = d.name;
      tdProd.appendChild(idEl); tdProd.appendChild(nEl);

      const tdLoc = document.createElement('td');
      const locWrap = document.createElement('div');
      locWrap.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;';
      locWrap.appendChild(AdminInventory.createLocBadge(curLoc, this.stocktakeLocation, { noPrefix: true }));
      if (live) {
        const bLoc = document.createElement('button');
        bLoc.type = 'button'; bLoc.className = 'btn btn-outline btn-xs';
        bLoc.textContent = curLoc ? '✏️' : '＋設位';
        bLoc.title = '設定或修改此商品四層儲位';
        bLoc.addEventListener('click', () => AdminInventory.openLocationEditor(live));
        locWrap.appendChild(bLoc);
      }
      tdLoc.appendChild(locWrap);

      const tdSys = document.createElement('td');
      tdSys.style.whiteSpace = 'nowrap';
      tdSys.textContent = `實 ${st.phys} ／ 扣 ${st.resv}`;

      const tdCnt = document.createElement('td');
      const cInp = document.createElement('input'); cInp.type = 'number'; cInp.min = '0'; cInp.className = 'input-ctrl'; cInp.style.width = '76px'; cInp.value = String(d.countedQty);
      cInp.addEventListener('change', () => { const n = Math.max(0, Math.floor(Number(cInp.value) || 0)); d.countedQty = Number.isFinite(n) ? n : 0; this._renderStocktakeDraft(); });
      tdCnt.appendChild(cInp);

      const tdDiff = document.createElement('td');
      const ds = document.createElement('span');
      ds.className = diff > 0 ? 'inv-num-pos' : (diff < 0 ? 'inv-num-neg' : 'inv-num-zero');
      ds.textContent = diff > 0 ? (`盤盈 +${diff}`) : (diff < 0 ? (`盤虧 ${diff}`) : '相符 (0)');
      tdDiff.appendChild(ds);
      if (hasRisk) {
        const w = document.createElement('div'); w.style.marginTop = '3px';
        const p = document.createElement('span'); p.className = 'pill inv-badge-over'; p.style.fontSize = '10.5px'; p.textContent = `⚠️ 低於預扣 (${st.resv})`;
        w.appendChild(p); tdDiff.appendChild(w);
      }

      const tdNote = document.createElement('td');
      const nInp = document.createElement('input'); nInp.type = 'text'; nInp.className = 'input-ctrl'; nInp.style.width = '125px'; nInp.placeholder = '選填原因'; nInp.value = d.note || '';
      nInp.addEventListener('input', () => { d.note = nInp.value; });
      tdNote.appendChild(nInp);

      const tdRm = document.createElement('td');
      const rmBtn = document.createElement('button'); rmBtn.type = 'button'; rmBtn.className = 'btn btn-danger btn-xs'; rmBtn.textContent = '✕';
      rmBtn.addEventListener('click', () => { this.stocktakeDraft.splice(idx, 1); this._renderStocktakeDraft(); });
      tdRm.appendChild(rmBtn);

      tr.appendChild(tdProd); tr.appendChild(tdLoc); tr.appendChild(tdSys); tr.appendChild(tdCnt);
      tr.appendChild(tdDiff); tr.appendChild(tdNote); tr.appendChild(tdRm);
      tbody.appendChild(tr);
    });

    if (sumEl) sumEl.textContent = `據點：${locTag} ｜ 待校準 ${this.stocktakeDraft.length} 項（盈 ${gainCnt} / 虧 ${lossCnt} / 相符 ${exactCnt}）${riskCnt > 0 ? ` ｜ 🚨 預扣風險 ${riskCnt} 項` : ''}`;
    if (submitBtn) submitBtn.disabled = false;
  },

  submitStocktakeBatch: async function() {
    if (this.isSubmittingStocktake || this.stocktakeDraft.length === 0) return;
    const batchNote = (document.getElementById('st-batch-note')?.value || '').trim();
    if (!confirm(`確定提交【${this.stocktakeLocation}】實地盤點並覆蓋該據點實體庫存嗎？\n• 共 ${this.stocktakeDraft.length} 項商品`)) return;

    this.isSubmittingStocktake = true;
    const btn = document.getElementById('btn-st-submit');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 鎖定校準中...'; }

    try {
      const json = await AdminCore.apiPost('submitStocktake', {
        location: this.stocktakeLocation,
        note: batchNote,
        items: this.stocktakeDraft.map(d => ({ productId: d.id, countedQty: d.countedQty, note: d.note || batchNote }))
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      const d = json.data || {};
      alert(`✅ 盤點校準完成（據點：${d.location || this.stocktakeLocation}）！單號：${d.stocktakeId || ''}\n• 盤盈 ${d.gainSkus || 0} ｜ 盤虧 ${d.lossSkus || 0} ｜ 相符 ${d.exactSkus || 0}`);
      this.stocktakeDraft = [];
      const noteEl = document.getElementById('st-batch-note'); if (noteEl) noteEl.value = '';
      await AdminInventory.loadOverview();
    } catch (err) {
      alert('❌ 提交盤點失敗：' + err.message);
    } finally {
      this.isSubmittingStocktake = false;
      if (btn) { btn.disabled = this.stocktakeDraft.length === 0; btn.textContent = '✅ 確認提交盤點並校準'; }
    }
  },

  _renderStocktakeHistory: function() {
    const tbody = document.getElementById('st-history-tbody');
    if (!tbody) return;
    tbody.textContent = '';
    const list = AdminInventory.recentStocktakes || [];
    if (list.length === 0) {
      const tr = document.createElement('tr'); const td = document.createElement('td'); td.colSpan = 6; td.className = 'empty-cell'; td.textContent = '尚無實地盤點紀錄';
      tr.appendChild(td); tbody.appendChild(tr); return;
    }
    list.forEach(r => {
      const loc = String(r['盤點據點'] || '倉庫').trim();
      const diff = Number(r['盈虧差異']) || 0;
      const tr = document.createElement('tr');
      const vals = [
        `${r['盤點時間'] || ''} (${r['盤點單號'] || ''})`,
        `${loc === '門市' ? '🟩 門市' : '🟦 倉庫'} [${r['商品編號'] || ''}] ${r['商品名稱'] || ''}`,
        String(r['系統實體庫存'] ?? 0), String(r['實盤數量'] ?? 0),
        diff > 0 ? ('+' + diff) : String(diff),
        `${r['盤點人員'] || ''}${r['備註'] ? '｜' + r['備註'] : ''}`
      ];
      vals.forEach((v, i) => {
        const td = document.createElement('td');
        if (i === 4) td.className = diff > 0 ? 'inv-num-pos' : (diff < 0 ? 'inv-num-neg' : 'inv-num-zero');
        td.textContent = v; tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
  }
});
