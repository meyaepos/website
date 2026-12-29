// 檔案路徑：GitHub / js/admin/inventory/admin-inventory-ops-p3.js
// =========================================================================
// AdminInventoryOps — 模組拆分檔 Part 3/3 (admin-inventory-ops-p3.js)
// 階段 3 升級：
// 1. 保留原有「⚡ 單次快速盤點」草稿與近期盤點紀錄
// 2. 新增「📦 跨日多區盤點＋幽靈庫存」工作台（支援 2–3+ 儲區跨日暫存累加、幽靈庫存勾選清零確認視窗）
// 3. 新增「🚨 庫存異常確認調整」核對面板（串接 POS 0/負庫存強制結帳紀錄，實盤校正並結案）
// 載入順序無關：自動合併至 window.AdminInventoryOps
// =========================================================================
window.AdminInventoryOps = Object.assign(window.AdminInventoryOps || {}, {
  stViewMode: 'quick', // 'quick' | 'session' | 'anomaly'
  stSessions: [],
  stActiveSessionId: '',
  stZoneDraft: [],
  stAnomalies: [],
  stPendingAnomalyCount: 0,
  _stPhase3Mounted: false,

  _stEl: function(tag, opts, text) {
    const el = document.createElement(tag);
    if (opts) {
      if (opts.id) el.id = opts.id;
      if (opts.cls) el.className = opts.cls;
      if (opts.css) el.style.cssText = opts.css;
      if (opts.type) el.type = opts.type;
      if (opts.value !== undefined) el.value = String(opts.value);
      if (opts.placeholder) el.placeholder = opts.placeholder;
      if (opts.title) el.title = opts.title;
      if (opts.min !== undefined) el.min = String(opts.min);
      if (opts.colSpan) el.colSpan = opts.colSpan;
      if (opts.disabled) el.disabled = true;
    }
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  },

  _ensurePhase3StocktakeEnhancements: function() {
    const panel = document.getElementById('ops-panel-stocktake');
    if (!panel || this._stPhase3Mounted) return;
    this._stPhase3Mounted = true;

    const quickWrap = this._stEl('div', { id: 'st-quick-wrapper' });
    while (panel.firstChild) quickWrap.appendChild(panel.firstChild);

    const navBar = this._stEl('div', {
      id: 'st-phase3-nav',
      css: 'display:flex; gap:8px; flex-wrap:wrap; margin-bottom:14px; padding-bottom:10px; border-bottom:1px solid #e2e8f0;'
    });
    [
      { id: 'quick', label: '⚡ 單次快速盤點' },
      { id: 'session', label: '📦 跨日多區盤點＋幽靈庫存' },
      { id: 'anomaly', label: '🚨 庫存異常確認調整' }
    ].forEach(t => {
      const btn = this._stEl('button', {
        id: 'btn-st-view-' + t.id,
        type: 'button',
        cls: t.id === 'quick' ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm'
      }, t.label);
      if (t.id === 'anomaly') {
        btn.appendChild(this._stEl('span', {
          id: 'st-anomaly-badge',
          css: 'display:none; margin-left:6px; background:#dc2626; color:#fff; border-radius:999px; padding:1px 7px; font-size:11px; font-weight:700;'
        }));
      }
      btn.addEventListener('click', () => this._switchStocktakeView(t.id));
      navBar.appendChild(btn);
    });

    panel.appendChild(navBar);
    panel.appendChild(quickWrap);
    panel.appendChild(this._buildMultiDaySessionPanel());
    panel.appendChild(this._buildStockAnomalyPanel());
    this._loadStockAnomalies(true);
  },

  _switchStocktakeView: function(mode) {
    this.stViewMode = mode;
    ['quick', 'session', 'anomaly'].forEach(m => {
      const btn = document.getElementById('btn-st-view-' + m);
      if (btn) btn.className = (m === mode) ? 'btn btn-primary btn-sm' : 'btn btn-outline btn-sm';
    });
    const map = { quick: 'st-quick-wrapper', session: 'st-session-wrapper', anomaly: 'st-anomaly-wrapper' };
    Object.keys(map).forEach(k => {
      const el = document.getElementById(map[k]);
      if (el) el.style.display = (k === mode) ? '' : 'none';
    });
    if (mode === 'session') this._loadStocktakeSessions();
    if (mode === 'anomaly') this._loadStockAnomalies(false);
  },

  // ================= 1. 既有單次快速盤點（完整保留） =================

  _renderStocktakeDraft: function() {
    this._ensurePhase3StocktakeEnhancements();
    const tbody = document.getElementById('st-draft-tbody');
    const sumEl = document.getElementById('st-summary-text');
    const submitBtn = document.getElementById('btn-st-submit');
    if (!tbody) return;
    tbody.textContent = '';

    const locTag = this.stocktakeLocation === '門市' ? '🟩 門市' : '🟦 倉庫';
    if (this.stocktakeDraft.length === 0) {
      const tr = this._stEl('tr');
      tr.appendChild(this._stEl('td', { colSpan: 7, cls: 'empty-cell' }, `尚無待校準項目（盤點據點：${locTag}；可掃碼逐件盤點或上方選走道一次載入）`));
      tbody.appendChild(tr);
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

      const tr = this._stEl('tr');
      const tdProd = this._stEl('td');
      tdProd.appendChild(this._stEl('strong', null, d.id));
      tdProd.appendChild(this._stEl('div', { css: 'font-size:12px; color:#475569;' }, d.name));

      const tdLoc = this._stEl('td');
      const locWrap = this._stEl('div', { css: 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;' });
      locWrap.appendChild(AdminInventory.createLocBadge(curLoc, this.stocktakeLocation, { noPrefix: true }));
      if (live) {
        const bLoc = this._stEl('button', { type: 'button', cls: 'btn btn-outline btn-xs', title: '設定或修改此商品四層儲位' }, curLoc ? '✏️' : '＋設位');
        bLoc.addEventListener('click', () => AdminInventory.openLocationEditor(live));
        locWrap.appendChild(bLoc);
      }
      tdLoc.appendChild(locWrap);

      const tdSys = this._stEl('td', { css: 'white-space:nowrap;' }, `實 ${st.phys} ／ 扣 ${st.resv}`);

      const tdCnt = this._stEl('td');
      const cInp = this._stEl('input', { type: 'number', min: 0, cls: 'input-ctrl', css: 'width:76px;', value: d.countedQty });
      cInp.addEventListener('change', () => { const n = Math.max(0, Math.floor(Number(cInp.value) || 0)); d.countedQty = Number.isFinite(n) ? n : 0; this._renderStocktakeDraft(); });
      tdCnt.appendChild(cInp);

      const tdDiff = this._stEl('td');
      tdDiff.appendChild(this._stEl('span', { cls: diff > 0 ? 'inv-num-pos' : (diff < 0 ? 'inv-num-neg' : 'inv-num-zero') }, diff > 0 ? (`盤盈 +${diff}`) : (diff < 0 ? (`盤虧 ${diff}`) : '相符 (0)')));
      if (hasRisk) {
        const w = this._stEl('div', { css: 'margin-top:3px;' });
        w.appendChild(this._stEl('span', { cls: 'pill inv-badge-over', css: 'font-size:10.5px;' }, `⚠️ 低於預扣 (${st.resv})`));
        tdDiff.appendChild(w);
      }

      const tdNote = this._stEl('td');
      const nInp = this._stEl('input', { type: 'text', cls: 'input-ctrl', css: 'width:125px;', placeholder: '選填原因', value: d.note || '' });
      nInp.addEventListener('input', () => { d.note = nInp.value; });
      tdNote.appendChild(nInp);

      const tdRm = this._stEl('td');
      const rmBtn = this._stEl('button', { type: 'button', cls: 'btn btn-danger btn-xs' }, '✕');
      rmBtn.addEventListener('click', () => { this.stocktakeDraft.splice(idx, 1); this._renderStocktakeDraft(); });
      tdRm.appendChild(rmBtn);

      [tdProd, tdLoc, tdSys, tdCnt, tdDiff, tdNote, tdRm].forEach(td => tr.appendChild(td));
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
      const tr = this._stEl('tr');
      tr.appendChild(this._stEl('td', { colSpan: 6, cls: 'empty-cell' }, '尚無實地盤點紀錄'));
      tbody.appendChild(tr); return;
    }
    list.forEach(r => {
      const loc = String(r['盤點據點'] || '倉庫').trim();
      const diff = Number(r['盈虧差異']) || 0;
      const tr = this._stEl('tr');
      [
        `${r['盤點時間'] || ''} (${r['盤點單號'] || ''})`,
        `${loc === '門市' ? '🟩 門市' : '🟦 倉庫'} [${r['商品編號'] || ''}] ${r['商品名稱'] || ''}`,
        String(r['系統實體庫存'] ?? 0), String(r['實盤數量'] ?? 0),
        diff > 0 ? ('+' + diff) : String(diff),
        `${r['盤點人員'] || ''}${r['備註'] ? '｜' + r['備註'] : ''}`
      ].forEach((v, i) => {
        tr.appendChild(this._stEl('td', i === 4 ? { cls: diff > 0 ? 'inv-num-pos' : (diff < 0 ? 'inv-num-neg' : 'inv-num-zero') } : null, v));
      });
      tbody.appendChild(tr);
    });
  },

  // ================= 2. 跨日多儲區盤點 ＋ 幽靈庫存確認 =================

  _buildMultiDaySessionPanel: function() {
    const wrap = this._stEl('div', { id: 'st-session-wrapper', css: 'display:none;' });
    const createBox = this._stEl('div', { css: 'background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:12px; margin-bottom:14px;' });
    createBox.appendChild(this._stEl('strong', { css: 'display:block; margin-bottom:8px; color:#0f172a; font-size:14px;' }, '📦 建立跨日分區盤點批次（支援分 2～3+ 儲區多日累加，最後統一比對幽靈庫存）'));

    const cRow = this._stEl('div', { css: 'display:flex; gap:8px; flex-wrap:wrap; align-items:center;' });
    const locSel = this._stEl('select', { id: 'st-sess-new-loc', cls: 'input-ctrl' });
    [{ v: '倉庫', l: '🟦 倉庫盤點' }, { v: '門市', l: '🟩 門市盤點' }].forEach(o => locSel.appendChild(this._stEl('option', { value: o.v }, o.l)));

    const titleInp = this._stEl('input', { id: 'st-sess-new-title', cls: 'input-ctrl', css: 'min-width:180px;', placeholder: '批次名稱（例：12月倉庫大盤點）' });
    const zonesInp = this._stEl('input', { id: 'st-sess-new-zones', cls: 'input-ctrl', css: 'min-width:190px;', value: 'A區,B區,C區', placeholder: '分區名稱（逗號分隔）' });

    const btnCreate = this._stEl('button', { type: 'button', cls: 'btn btn-primary btn-sm' }, '＋ 建立盤點批次');
    btnCreate.addEventListener('click', () => this._createStocktakeSession());
    const btnRefresh = this._stEl('button', { type: 'button', cls: 'btn btn-outline btn-sm' }, '🔄 重整批次');
    btnRefresh.addEventListener('click', () => this._loadStocktakeSessions());

    [locSel, titleInp, zonesInp, btnCreate, btnRefresh].forEach(el => cRow.appendChild(el));
    createBox.appendChild(cRow);
    wrap.appendChild(createBox);
    wrap.appendChild(this._stEl('div', { id: 'st-sess-list-box', css: 'margin-bottom:14px;' }));
    wrap.appendChild(this._stEl('div', { id: 'st-sess-work-box', css: 'display:none; background:#fff; border:1px solid #cbd5e1; border-radius:10px; padding:14px;' }));
    return wrap;
  },

  _createStocktakeSession: async function() {
    const loc = document.getElementById('st-sess-new-loc')?.value || '倉庫';
    const title = (document.getElementById('st-sess-new-title')?.value || '').trim();
    const zones = (document.getElementById('st-sess-new-zones')?.value || 'A區,B區,C區').trim().split(/[,，、\s]+/).map(z => z.trim()).filter(Boolean);
    if (zones.length === 0) { alert('請至少填寫一個盤點分區（例如：A區,B區,C區）'); return; }

    try {
      const json = await AdminCore.apiPost('createStocktakeSession', { location: loc, title: title, zones: zones });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      this.stActiveSessionId = (json.data && json.data.sessionId) ? json.data.sessionId : '';
      const tEl = document.getElementById('st-sess-new-title'); if (tEl) tEl.value = '';
      alert(`✅ 已建立跨日盤點批次：${this.stActiveSessionId}`);
      await this._loadStocktakeSessions();
    } catch (err) {
      alert('❌ 建立盤點批次失敗：' + err.message);
    }
  },

  _loadStocktakeSessions: async function() {
    const listBox = document.getElementById('st-sess-list-box');
    if (listBox) listBox.textContent = '⏳ 載入跨日盤點批次中...';
    try {
      const json = await AdminCore.apiPost('listStocktakeSessions', { limit: 30 });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      this.stSessions = (json.data && Array.isArray(json.data.sessions)) ? json.data.sessions : [];
      if (!this.stActiveSessionId) {
        const active = this.stSessions.find(s => s.status === '進行中');
        if (active) this.stActiveSessionId = active.sessionId;
      }
      this._renderStocktakeSessions();
    } catch (err) {
      if (listBox) listBox.textContent = '❌ 載入失敗：' + err.message;
    }
  },

  _renderStocktakeSessions: function() {
    const listBox = document.getElementById('st-sess-list-box');
    const workBox = document.getElementById('st-sess-work-box');
    if (!listBox || !workBox) return;
    listBox.textContent = '';

    if (this.stSessions.length === 0) {
      listBox.appendChild(this._stEl('div', { cls: 'empty-cell', css: 'padding:16px;' }, '尚無跨日盤點批次，請由上方建立第一個分區盤點批次。'));
      workBox.style.display = 'none';
      return;
    }

    const grid = this._stEl('div', { css: 'display:grid; grid-template-columns:repeat(auto-fill, minmax(270px, 1fr)); gap:10px;' });
    this.stSessions.forEach(s => {
      const isSelected = s.sessionId === this.stActiveSessionId;
      const isOpen = s.status === '進行中';
      const card = this._stEl('div', {
        css: `border:2px solid ${isSelected ? '#2563eb' : '#e2e8f0'}; background:${isSelected ? '#eff6ff' : '#fff'}; border-radius:10px; padding:12px; cursor:pointer;`
      });
      card.addEventListener('click', () => { this.stActiveSessionId = s.sessionId; this.stZoneDraft = []; this._renderStocktakeSessions(); });

      const top = this._stEl('div', { css: 'display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:6px;' });
      top.appendChild(this._stEl('strong', { css: 'font-size:14px;' }, `${s.location === '門市' ? '🟩' : '🟦'} ${s.title}`));
      top.appendChild(this._stEl('span', { cls: 'pill', css: isOpen ? 'background:#dbeafe; color:#1d4ed8; font-weight:700;' : 'background:#f1f5f9; color:#64748b;' }, s.status));
      card.appendChild(top);

      card.appendChild(this._stEl('div', { css: 'font-size:12px; color:#475569; margin-bottom:6px;' },
        `${s.sessionId} ｜ 已掃 ${s.scannedSkuCount || 0} SKU（共 ${s.totalScannedUnits || 0} 件）${!isOpen ? ` ｜ 清除幽靈 ${s.ghostClearedCount || 0} 項` : ''}`));

      const zWrap = this._stEl('div', { css: 'display:flex; gap:5px; flex-wrap:wrap;' });
      (s.zones || []).forEach(z => {
        const st = (s.zoneStats && s.zoneStats[z]) ? s.zoneStats[z] : { skus: 0, units: 0 };
        zWrap.appendChild(this._stEl('span', {
          css: `font-size:11px; padding:2px 7px; border-radius:999px; background:${st.units > 0 ? '#dcfce7' : '#f1f5f9'}; color:${st.units > 0 ? '#166534' : '#64748b'};`
        }, `${z}: ${st.skus}項/${st.units}件`));
      });
      card.appendChild(zWrap);
      grid.appendChild(card);
    });
    listBox.appendChild(grid);

    const activeSess = this.stSessions.find(s => s.sessionId === this.stActiveSessionId);
    if (!activeSess) { workBox.style.display = 'none'; return; }
    this._renderActiveSessionWorkspace(workBox, activeSess);
  },

  _renderActiveSessionWorkspace: function(workBox, sess) {
    workBox.style.display = 'block';
    workBox.textContent = '';
    const isOpen = sess.status === '進行中';

    const hdr = this._stEl('div', { css: 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;' });
    const hTitle = this._stEl('div');
    hTitle.appendChild(this._stEl('strong', { css: 'font-size:15px;' }, `目前操作批次：${sess.title}（${sess.location}｜${sess.sessionId}）`));
    hTitle.appendChild(this._stEl('div', { css: 'font-size:12px; color:#64748b; margin-top:2px;' },
      `建立：${sess.createdAt}（${sess.createdBy}）｜ 最後更新：${sess.updatedAt || '-'}${sess.closedAt ? ` ｜ 結案：${sess.closedAt}（${sess.closedBy}）` : ''}`));
    hdr.appendChild(hTitle);

    const btnGhost = this._stEl('button', { type: 'button', cls: isOpen ? 'btn btn-warning btn-sm' : 'btn btn-outline btn-sm' },
      isOpen ? '👻 預覽幽靈庫存並結案' : '📊 檢視盈虧與幽靈庫存快照');
    btnGhost.addEventListener('click', () => this._openGhostPreviewModal(sess));
    hdr.appendChild(btnGhost);
    workBox.appendChild(hdr);

    if (!isOpen) {
      workBox.appendChild(this._stEl('div', { css: 'padding:10px 12px; background:#f1f5f9; border-radius:8px; font-size:13px; color:#334155;' },
        `此盤點批次已於 ${sess.closedAt} 結案完成（累計掃描 ${sess.scannedSkuCount} 項商品、清除幽靈庫存 ${sess.ghostClearedCount} 項）。`));
      return;
    }

    const ctrlRow = this._stEl('div', { css: 'display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:10px;' });
    const zoneSel = this._stEl('select', { id: 'st-zone-select', cls: 'input-ctrl' });
    (sess.zones || ['A區']).forEach(z => zoneSel.appendChild(this._stEl('option', { value: z }, `📍 目前儲區：${z}`)));

    const modeSel = this._stEl('select', { id: 'st-zone-save-mode', cls: 'input-ctrl' });
    [{ v: 'add', l: '➕ 累加至該區已存數量' }, { v: 'set', l: '✏️ 覆蓋該區該商品數量' }].forEach(o => modeSel.appendChild(this._stEl('option', { value: o.v }, o.l)));

    const skuInp = this._stEl('input', { id: 'st-zone-sku-input', cls: 'input-ctrl', css: 'min-width:180px;', placeholder: '掃碼或輸入商品編號後按 Enter' });
    const qtyInp = this._stEl('input', { id: 'st-zone-qty-input', type: 'number', min: 1, value: 1, cls: 'input-ctrl', css: 'width:76px;' });

    const addHandler = () => {
      const q = skuInp.value.trim();
      if (!q) return;
      const item = AdminInventory.findItemByQuery(q);
      if (!item) { alert('查無此商品編號：' + q); return; }
      const addQty = Math.max(0, Math.floor(Number(qtyInp.value) || 1));
      const existing = this.stZoneDraft.find(d => d.productId === item.id);
      if (existing) existing.qty += addQty;
      else this.stZoneDraft.unshift({ productId: item.id, name: item.name || '', qty: addQty });
      skuInp.value = ''; qtyInp.value = '1'; skuInp.focus();
      this._renderZoneDraftTable();
    };
    skuInp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addHandler(); } });
    const btnAdd = this._stEl('button', { type: 'button', cls: 'btn btn-info btn-sm' }, '＋ 加入暫存');
    btnAdd.addEventListener('click', addHandler);

    [zoneSel, modeSel, skuInp, qtyInp, btnAdd].forEach(el => ctrlRow.appendChild(el));
    workBox.appendChild(ctrlRow);

    const tblWrap = this._stEl('div', { cls: 'table-wrap scroll-box-md' });
    const tbl = this._stEl('table');
    const thead = this._stEl('thead');
    const htr = this._stEl('tr');
    ['商品編號', '商品名稱', '本次本區數量', '移除'].forEach(t => htr.appendChild(this._stEl('th', null, t)));
    thead.appendChild(htr); tbl.appendChild(thead);
    tbl.appendChild(this._stEl('tbody', { id: 'st-zone-draft-tbody' }));
    tblWrap.appendChild(tbl);
    workBox.appendChild(tblWrap);

    const footer = this._stEl('div', { css: 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-top:10px;' });
    footer.appendChild(this._stEl('span', { id: 'st-zone-draft-hint', css: 'font-size:12.5px; color:#475569;' }));
    const btnGroup = this._stEl('div', { css: 'display:flex; gap:8px;' });
    const btnClear = this._stEl('button', { type: 'button', cls: 'btn btn-outline btn-sm' }, '🧹 清空暫存');
    btnClear.addEventListener('click', () => { this.stZoneDraft = []; this._renderZoneDraftTable(); });
    const btnSaveZone = this._stEl('button', { id: 'btn-st-save-zone', type: 'button', cls: 'btn btn-success btn-sm' }, '💾 寫入此儲區盤點進度（跨日保存）');
    btnSaveZone.addEventListener('click', () => this._saveCurrentZoneScans(sess));
    btnGroup.appendChild(btnClear); btnGroup.appendChild(btnSaveZone);
    footer.appendChild(btnGroup);
    workBox.appendChild(footer);

    this._renderZoneDraftTable();
  },

  _renderZoneDraftTable: function() {
    const tbody = document.getElementById('st-zone-draft-tbody');
    const hint = document.getElementById('st-zone-draft-hint');
    const saveBtn = document.getElementById('btn-st-save-zone');
    if (!tbody) return;
    tbody.textContent = '';

    if (this.stZoneDraft.length === 0) {
      const tr = this._stEl('tr');
      tr.appendChild(this._stEl('td', { colSpan: 4, cls: 'empty-cell' }, '尚無待上傳的本區掃碼項目，請於上方掃碼或輸入商品編號。'));
      tbody.appendChild(tr);
      if (hint) hint.textContent = '暫存 0 項';
      if (saveBtn) saveBtn.disabled = true;
      return;
    }

    let totalQty = 0;
    this.stZoneDraft.forEach((d, idx) => {
      totalQty += d.qty;
      const tr = this._stEl('tr');
      const tdId = this._stEl('td'); tdId.appendChild(this._stEl('strong', null, d.productId));
      const tdName = this._stEl('td', null, d.name);
      const tdQty = this._stEl('td');
      const inp = this._stEl('input', { type: 'number', min: 0, cls: 'input-ctrl', css: 'width:80px;', value: d.qty });
      inp.addEventListener('change', () => { d.qty = Math.max(0, Math.floor(Number(inp.value) || 0)); this._renderZoneDraftTable(); });
      tdQty.appendChild(inp);
      const tdRm = this._stEl('td');
      const rm = this._stEl('button', { type: 'button', cls: 'btn btn-danger btn-xs' }, '✕');
      rm.addEventListener('click', () => { this.stZoneDraft.splice(idx, 1); this._renderZoneDraftTable(); });
      tdRm.appendChild(rm);
      [tdId, tdName, tdQty, tdRm].forEach(td => tr.appendChild(td));
      tbody.appendChild(tr);
    });

    if (hint) hint.textContent = `待寫入 ${this.stZoneDraft.length} 項商品，合計 ${totalQty} 件`;
    if (saveBtn) saveBtn.disabled = false;
  },

  _saveCurrentZoneScans: async function(sess) {
    if (this.stZoneDraft.length === 0) return;
    const zone = document.getElementById('st-zone-select')?.value || (sess.zones && sess.zones[0]) || 'A區';
    const mode = document.getElementById('st-zone-save-mode')?.value || 'add';
    const btn = document.getElementById('btn-st-save-zone');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 寫入雲端暫存中...'; }

    try {
      const json = await AdminCore.apiPost('saveStocktakeZoneScans', {
        sessionId: sess.sessionId,
        zone: zone,
        mode: mode,
        items: this.stZoneDraft.map(d => ({ productId: d.productId, qty: d.qty }))
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      alert(`✅ 已將 ${this.stZoneDraft.length} 項商品寫入【${zone}】（模式：${mode === 'add' ? '累加' : '覆蓋'}）！`);
      this.stZoneDraft = [];
      await this._loadStocktakeSessions();
    } catch (err) {
      alert('❌ 寫入分區掃碼失敗：' + err.message);
    } finally {
      if (btn) { btn.disabled = this.stZoneDraft.length === 0; btn.textContent = '💾 寫入此儲區盤點進度（跨日保存）'; }
    }
  },

  _openGhostPreviewModal: async function(sess) {
    try {
      const json = await AdminCore.apiPost('previewGhostInventory', { sessionId: sess.sessionId });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      const data = json.data || {};
      const sum = data.summary || {};
      const ghosts = Array.isArray(data.ghostCandidates) ? data.ghostCandidates : [];
      const scanned = Array.isArray(data.scannedComparison) ? data.scannedComparison : [];
      const isOpen = data.status === '進行中';

      const old = document.getElementById('st-ghost-modal');
      if (old) old.remove();

      const overlay = this._stEl('div', { id: 'st-ghost-modal', css: 'position:fixed; inset:0; background:rgba(15,23,42,0.58); z-index:9999; display:flex; align-items:center; justify-content:center; padding:16px;' });
      const box = this._stEl('div', { css: 'background:#fff; width:100%; max-width:860px; max-height:90vh; overflow-y:auto; border-radius:14px; padding:20px; box-shadow:0 20px 50px rgba(0,0,0,0.25);' });

      const topBar = this._stEl('div', { css: 'display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;' });
      topBar.appendChild(this._stEl('h3', { css: 'margin:0;' }, `👻 盤點結案與幽靈庫存確認 — ${data.title || sess.title}（${data.location || sess.location}）`));
      const xBtn = this._stEl('button', { type: 'button', cls: 'btn btn-outline btn-xs' }, '✕ 關閉');
      xBtn.addEventListener('click', () => overlay.remove());
      topBar.appendChild(xBtn);
      box.appendChild(topBar);

      const kpi = this._stEl('div', { css: 'display:grid; grid-template-columns:repeat(auto-fit, minmax(140px, 1fr)); gap:8px; margin-bottom:14px;' });
      [
        { l: '已掃描 SKU', v: `${sum.scannedSkuCount || 0} 項` },
        { l: '盤盈 / 盤虧 / 相符', v: `+${sum.gainSkus || 0} / -${sum.lossSkus || 0} / ${sum.exactSkus || 0}` },
        { l: '👻 幽靈庫存候選', v: `${sum.ghostCandidateCount || 0} 項 (${sum.ghostTotalUnits || 0} 件)` },
        { l: '幽靈估計成本', v: `NT$ ${(sum.ghostTotalCost || 0).toLocaleString()}` }
      ].forEach(k => {
        const c = this._stEl('div', { css: 'background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:8px 10px;' });
        c.appendChild(this._stEl('div', { css: 'font-size:11.5px; color:#64748b;' }, k.l));
        c.appendChild(this._stEl('div', { css: 'font-size:15px; font-weight:700; color:#0f172a; margin-top:2px;' }, k.v));
        kpi.appendChild(c);
      });
      box.appendChild(kpi);

      const gHeader = this._stEl('div', { css: 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:6px;' });
      gHeader.appendChild(this._stEl('strong', { css: 'color:#b91c1c;' }, `👻 未掃到的幽靈庫存候選（系統大於 0 但本次未掃到：共 ${ghosts.length} 項）`));

      const selectedSet = new Set();
      const checkboxes = [];
      if (isOpen && ghosts.length > 0) {
        const actGrp = this._stEl('div', { css: 'display:flex; gap:6px;' });
        const bSelSafe = this._stEl('button', { type: 'button', cls: 'btn btn-outline btn-xs' }, '☑️ 全選無預扣項目');
        bSelSafe.addEventListener('click', () => {
          checkboxes.forEach(item => {
            const check = !item.ghost.hasReserveRisk;
            item.cb.checked = check;
            if (check) selectedSet.add(item.ghost.productId); else selectedSet.delete(item.ghost.productId);
          });
        });
        const bSelNone = this._stEl('button', { type: 'button', cls: 'btn btn-outline btn-xs' }, '⬜ 全不選');
        bSelNone.addEventListener('click', () => { checkboxes.forEach(item => { item.cb.checked = false; }); selectedSet.clear(); });
        actGrp.appendChild(bSelSafe); actGrp.appendChild(bSelNone);
        gHeader.appendChild(actGrp);
      }
      box.appendChild(gHeader);

      const gWrap = this._stEl('div', { cls: 'table-wrap', css: 'max-height:240px; overflow-y:auto; margin-bottom:14px; border:1px solid #fecaca; border-radius:8px;' });
      const gTbl = this._stEl('table');
      const gHead = this._stEl('thead');
      const gHtr = this._stEl('tr');
      ['清零', '商品編號 / 名稱', '儲位', '系統實體', '預扣數', '估計成本'].forEach(t => gHtr.appendChild(this._stEl('th', null, t)));
      gHead.appendChild(gHtr); gTbl.appendChild(gHead);
      const gBody = this._stEl('tbody');
      if (ghosts.length === 0) {
        const tr = this._stEl('tr');
        tr.appendChild(this._stEl('td', { colSpan: 6, cls: 'empty-cell' }, '🎉 太棒了！本次沒有未掃到的幽靈庫存。'));
        gBody.appendChild(tr);
      } else {
        ghosts.forEach(g => {
          const tr = this._stEl('tr');
          const tdCb = this._stEl('td');
          const cb = this._stEl('input', { type: 'checkbox', disabled: !isOpen });
          cb.addEventListener('change', () => { if (cb.checked) selectedSet.add(g.productId); else selectedSet.delete(g.productId); });
          checkboxes.push({ cb: cb, ghost: g });
          tdCb.appendChild(cb);

          const tdP = this._stEl('td');
          tdP.appendChild(this._stEl('strong', null, g.productId));
          tdP.appendChild(this._stEl('div', { css: 'font-size:12px; color:#475569;' }, g.name || ''));

          const tdLoc = this._stEl('td', null, g.storageLoc || '-');
          const tdPhys = this._stEl('td', { css: 'font-weight:700;' }, g.sysPhys);
          const tdResv = this._stEl('td', g.hasReserveRisk ? { css: 'color:#dc2626;' } : null, g.hasReserveRisk ? `⚠️ ${g.sysResv}` : g.sysResv);
          const tdCost = this._stEl('td', null, `NT$ ${(g.estCostValue || 0).toLocaleString()}`);
          [tdCb, tdP, tdLoc, tdPhys, tdResv, tdCost].forEach(td => tr.appendChild(td));
          gBody.appendChild(tr);
        });
      }
      gTbl.appendChild(gBody); gWrap.appendChild(gTbl); box.appendChild(gWrap);

      box.appendChild(this._stEl('strong', { css: 'display:block; margin-bottom:6px; color:#0f172a;' }, `📊 本次已掃描商品各區加總對比（共 ${scanned.length} 項）`));
      const sWrap = this._stEl('div', { cls: 'table-wrap', css: 'max-height:190px; overflow-y:auto; margin-bottom:14px; border:1px solid #e2e8f0; border-radius:8px;' });
      const sTbl = this._stEl('table');
      const sHead = this._stEl('thead');
      const sHtr = this._stEl('tr');
      ['商品編號 / 名稱', '各區明細', '系統實體', '實盤加總', '差異'].forEach(t => sHtr.appendChild(this._stEl('th', null, t)));
      sHead.appendChild(sHtr); sTbl.appendChild(sHead);
      const sBody = this._stEl('tbody');
      scanned.forEach(sc => {
        const tr = this._stEl('tr');
        const zText = Object.keys(sc.byZone || {}).map(z => `${z}:${sc.byZone[z]}`).join(' / ');
        tr.appendChild(this._stEl('td', null, `[${sc.productId}] ${sc.name || ''}`));
        tr.appendChild(this._stEl('td', { css: 'font-size:12px;' }, zText || '-'));
        tr.appendChild(this._stEl('td', null, sc.sysPhys));
        tr.appendChild(this._stEl('td', { css: 'font-weight:700;' }, sc.countedQty));
        tr.appendChild(this._stEl('td', { cls: sc.diff > 0 ? 'inv-num-pos' : (sc.diff < 0 ? 'inv-num-neg' : 'inv-num-zero') }, sc.diff > 0 ? `+${sc.diff}` : String(sc.diff)));
        sBody.appendChild(tr);
      });
      sTbl.appendChild(sBody); sWrap.appendChild(sTbl); box.appendChild(sWrap);

      if (isOpen) {
        const foot = this._stEl('div', { css: 'display:flex; gap:10px; flex-wrap:wrap; align-items:center; justify-content:space-between; border-top:1px solid #e2e8f0; padding-top:12px;' });
        const noteInp = this._stEl('input', { cls: 'input-ctrl', css: 'flex:1;', placeholder: '結案備註（例：已完成 A/B/C 三區跨日大盤點）' });
        const btnFin = this._stEl('button', { type: 'button', cls: 'btn btn-danger' }, '✅ 確認結案並校準庫存（含勾選之幽靈清零）');
        btnFin.addEventListener('click', async () => {
          const ghostIds = Array.from(selectedSet);
          if (!confirm(`確定正式結案【${data.title || sess.title}】嗎？\n• 將校準已掃描的 ${scanned.length} 項商品\n• 將清零您勾選的 ${ghostIds.length} 項幽靈庫存\n此動作會立即更新系統實體庫存並寫入流水帳！`)) return;
          btnFin.disabled = true; btnFin.textContent = '⏳ 結案寫入中...';
          try {
            const fRes = await AdminCore.apiPost('finalizeStocktakeSession', {
              sessionId: sess.sessionId,
              ghostClearIds: ghostIds,
              note: noteInp.value.trim() || '跨日多儲區盤點結案'
            });
            if (fRes.status !== 'success') { if (AdminCore.handleAuthFailure(fRes.message)) return; throw new Error(fRes.message); }
            const fd = fRes.data || {};
            alert(`✅ 跨日盤點結案完成！\n• 校準已掃 ${fd.scannedSkus || 0} 項（盈 ${fd.gainSkus || 0} / 虧 ${fd.lossSkus || 0} / 相符 ${fd.exactSkus || 0}）\n• 已清零幽靈庫存 ${fd.ghostClearedCount || 0} 項`);
            overlay.remove();
            await this._loadStocktakeSessions();
            await AdminInventory.loadOverview();
          } catch (e) {
            alert('❌ 結案失敗：' + e.message);
            btnFin.disabled = false; btnFin.textContent = '✅ 確認結案並校準庫存（含勾選之幽靈清零）';
          }
        });
        foot.appendChild(noteInp); foot.appendChild(btnFin);
        box.appendChild(foot);
      }

      overlay.appendChild(box);
      document.body.appendChild(overlay);
    } catch (err) {
      alert('❌ 載入幽靈庫存預覽失敗：' + err.message);
    }
  },

  // ================= 3. 「🚨 庫存異常確認調整」核對面板 =================

  _buildStockAnomalyPanel: function() {
    const wrap = this._stEl('div', { id: 'st-anomaly-wrapper', css: 'display:none;' });
    wrap.appendChild(this._stEl('div', {
      id: 'st-anomaly-banner',
      css: 'background:#fef2f2; border:1px solid #fecaca; color:#991b1b; border-radius:10px; padding:10px 14px; margin-bottom:12px; font-size:13px;'
    }, '🚨 此專區彙整所有 POS 0 庫存／負庫存「10 秒強制結帳」紀錄，請於現場盤點核對實物數量後點選「核對調整」結案。'));

    const bar = this._stEl('div', { css: 'display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-bottom:10px;' });
    const stSel = this._stEl('select', { id: 'st-anomaly-status-filter', cls: 'input-ctrl' });
    [{ v: '待核對', l: '🚨 僅看待核對' }, { v: '已核對調整', l: '✅ 已核對調整' }, { v: '', l: '📋 全部紀錄' }].forEach(o => stSel.appendChild(this._stEl('option', { value: o.v }, o.l)));
    stSel.addEventListener('change', () => this._loadStockAnomalies(false));

    const locSel = this._stEl('select', { id: 'st-anomaly-loc-filter', cls: 'input-ctrl' });
    [{ v: '', l: '全部據點' }, { v: '門市', l: '🟩 門市' }, { v: '倉庫', l: '🟦 倉庫' }].forEach(o => locSel.appendChild(this._stEl('option', { value: o.v }, o.l)));
    locSel.addEventListener('change', () => this._loadStockAnomalies(false));

    const kwInp = this._stEl('input', { id: 'st-anomaly-kw', cls: 'input-ctrl', placeholder: '搜尋商品編號 / 單號 / 原因...' });
    kwInp.addEventListener('keydown', e => { if (e.key === 'Enter') this._loadStockAnomalies(false); });

    const btnReload = this._stEl('button', { type: 'button', cls: 'btn btn-outline btn-sm' }, '🔄 重新整理');
    btnReload.addEventListener('click', () => this._loadStockAnomalies(false));

    [stSel, locSel, kwInp, btnReload].forEach(el => bar.appendChild(el));
    wrap.appendChild(bar);

    const tblWrap = this._stEl('div', { cls: 'table-wrap scroll-box-md' });
    const tbl = this._stEl('table');
    const thead = this._stEl('thead');
    const htr = this._stEl('tr');
    ['發生時間 / 異常編號', '來源單號 / 據點', '商品編號 / 名稱', '當時實體 / 結帳數 / 缺口', '強制原因 / 操作人', '核對狀態', '操作'].forEach(t => htr.appendChild(this._stEl('th', null, t)));
    thead.appendChild(htr); tbl.appendChild(thead);
    tbl.appendChild(this._stEl('tbody', { id: 'st-anomaly-tbody' }));
    tblWrap.appendChild(tbl);
    wrap.appendChild(tblWrap);
    return wrap;
  },

  _loadStockAnomalies: async function(badgeOnly) {
    const status = badgeOnly ? '待核對' : (document.getElementById('st-anomaly-status-filter')?.value ?? '待核對');
    const location = badgeOnly ? '' : (document.getElementById('st-anomaly-loc-filter')?.value || '');
    const keyword = badgeOnly ? '' : (document.getElementById('st-anomaly-kw')?.value || '').trim();

    try {
      const json = await AdminCore.apiPost('listStockAnomalies', { status: status, location: location, keyword: keyword, limit: 150 });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      const d = json.data || {};
      this.stPendingAnomalyCount = Number(d.pendingCount || 0);
      const badge = document.getElementById('st-anomaly-badge');
      if (badge) {
        badge.textContent = String(this.stPendingAnomalyCount);
        badge.style.display = this.stPendingAnomalyCount > 0 ? 'inline-block' : 'none';
      }
      if (!badgeOnly) {
        this.stAnomalies = Array.isArray(d.records) ? d.records : [];
        this._renderStockAnomaliesTable();
      }
    } catch (err) {
      if (!badgeOnly) {
        const tbody = document.getElementById('st-anomaly-tbody');
        if (tbody) {
          tbody.textContent = '';
          const tr = this._stEl('tr');
          tr.appendChild(this._stEl('td', { colSpan: 7, cls: 'empty-cell' }, '❌ 載入異常紀錄失敗：' + err.message));
          tbody.appendChild(tr);
        }
      }
    }
  },

  _renderStockAnomaliesTable: function() {
    const tbody = document.getElementById('st-anomaly-tbody');
    if (!tbody) return;
    tbody.textContent = '';

    if (this.stAnomalies.length === 0) {
      const tr = this._stEl('tr');
      tr.appendChild(this._stEl('td', { colSpan: 7, cls: 'empty-cell' }, '✅ 目前無符合條件的庫存異常紀錄。'));
      tbody.appendChild(tr); return;
    }

    this.stAnomalies.forEach(r => {
      const isPending = String(r['核對狀態'] || '待核對') === '待核對';
      const tr = this._stEl('tr');

      const tdTime = this._stEl('td');
      tdTime.appendChild(this._stEl('div', null, r['發生時間'] || ''));
      tdTime.appendChild(this._stEl('div', { css: 'font-size:11.5px; color:#64748b;' }, r['異常編號'] || ''));

      const tdSrc = this._stEl('td', null, `${r['扣倉據點'] === '門市' ? '🟩 門市' : '🟦 倉庫'} ${r['來源單號'] || ''}`);

      const tdProd = this._stEl('td');
      tdProd.appendChild(this._stEl('strong', null, r['商品編號'] || ''));
      tdProd.appendChild(this._stEl('div', { css: 'font-size:12px; color:#475569;' }, r['商品名稱'] || ''));

      const tdNum = this._stEl('td', { css: 'white-space:nowrap;' }, `實 ${r['當時實體庫存'] ?? 0} ／ 結 ${r['結帳數量'] ?? 0} ／ 缺 ${r['異常缺口數'] ?? 0}`);

      const tdReason = this._stEl('td');
      tdReason.appendChild(this._stEl('div', { css: 'color:#991b1b;' }, r['強制結帳原因'] || ''));
      tdReason.appendChild(this._stEl('div', { css: 'font-size:11.5px; color:#64748b;' }, `操作人：${r['操作人員'] || ''}`));

      const tdSt = this._stEl('td');
      tdSt.appendChild(this._stEl('span', {
        cls: isPending ? 'pill inv-badge-over' : 'pill',
        css: isPending ? '' : 'background:#dcfce7; color:#166534;'
      }, r['核對狀態'] || '待核對'));
      if (!isPending && r['核對備註']) {
        tdSt.appendChild(this._stEl('div', { css: 'font-size:11px; color:#475569; margin-top:3px;' }, `${r['核對人員'] || ''}：${r['核對備註']}`));
      }

      const tdAct = this._stEl('td');
      if (isPending) {
        const btn = this._stEl('button', { type: 'button', cls: 'btn btn-danger btn-xs' }, '🔍 核對調整');
        btn.addEventListener('click', () => this._openResolveAnomalyModal(r));
        tdAct.appendChild(btn);
      } else {
        tdAct.style.cssText = 'font-size:12px; color:#64748b;';
        tdAct.textContent = r['核對後實體庫存'] !== '' && r['核對後實體庫存'] !== undefined ? `校正為 ${r['核對後實體庫存']}` : '已結案';
      }

      [tdTime, tdSrc, tdProd, tdNum, tdReason, tdSt, tdAct].forEach(td => tr.appendChild(td));
      tbody.appendChild(tr);
    });
  },

  _openResolveAnomalyModal: function(rec) {
    const old = document.getElementById('st-resolve-anomaly-modal');
    if (old) old.remove();

    const loc = String(rec['扣倉據點'] || '倉庫').trim();
    const live = AdminInventory.findItemByQuery(rec['商品編號'] || '');
    const liveSt = this._getItemLocStock(live, loc);

    const overlay = this._stEl('div', { id: 'st-resolve-anomaly-modal', css: 'position:fixed; inset:0; background:rgba(15,23,42,0.58); z-index:9999; display:flex; align-items:center; justify-content:center; padding:16px;' });
    const box = this._stEl('div', { css: 'background:#fff; width:100%; max-width:480px; border-radius:14px; padding:20px; box-shadow:0 20px 50px rgba(0,0,0,0.25);' });
    box.appendChild(this._stEl('h3', { css: 'margin:0 0 10px 0; color:#991b1b;' }, `🔍 庫存異常實盤核對 — ${rec['異常編號'] || ''}`));

    const info = this._stEl('div', { css: 'background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px; font-size:13px; line-height:1.6; margin-bottom:12px;' });
    [
      `商品：[${rec['商品編號']}] ${rec['商品名稱']}`,
      `據點 / 單號：${loc} ／ ${rec['來源單號']}`,
      `強制結帳原因：${rec['強制結帳原因'] || ''}`,
      `目前系統即時庫存（${loc}）：實體 ${liveSt.phys} ／ 預扣 ${liveSt.resv} ／ 可用 ${liveSt.avail}`
    ].forEach(line => info.appendChild(this._stEl('div', null, line)));
    box.appendChild(info);

    const chkLabel = this._stEl('label', { css: 'display:flex; align-items:center; gap:8px; font-size:13.5px; font-weight:600; margin-bottom:10px; cursor:pointer;' });
    const chk = this._stEl('input', { type: 'checkbox' }); chk.checked = true;
    chkLabel.appendChild(chk);
    chkLabel.appendChild(this._stEl('span', null, `同步依實盤數量校正【${loc}】實體庫存`));
    box.appendChild(chkLabel);

    const qtyRow = this._stEl('div', { css: 'margin-bottom:10px;' });
    qtyRow.appendChild(this._stEl('label', { css: 'display:block; font-size:12.5px; color:#475569; margin-bottom:4px;' }, `現場實盤校正後實體數量（${loc}）`));
    const qInp = this._stEl('input', { type: 'number', min: 0, cls: 'input-ctrl', css: 'width:100%;', value: Math.max(0, liveSt.phys) });
    qtyRow.appendChild(qInp);
    box.appendChild(qtyRow);
    chk.addEventListener('change', () => { qInp.disabled = !chk.checked; });

    const noteRow = this._stEl('div', { css: 'margin-bottom:14px;' });
    noteRow.appendChild(this._stEl('label', { css: 'display:block; font-size:12.5px; color:#475569; margin-bottom:4px;' }, '核對處理備註'));
    const nInp = this._stEl('input', { type: 'text', cls: 'input-ctrl', css: 'width:100%;', value: '盤點實物核對完成' });
    noteRow.appendChild(nInp);
    box.appendChild(noteRow);

    const foot = this._stEl('div', { css: 'display:flex; justify-content:flex-end; gap:8px;' });
    const btnCancel = this._stEl('button', { type: 'button', cls: 'btn btn-outline' }, '取消');
    btnCancel.addEventListener('click', () => overlay.remove());
    const btnOk = this._stEl('button', { type: 'button', cls: 'btn btn-success' }, '✅ 確認核對結案');
    btnOk.addEventListener('click', async () => {
      const adjQty = Math.max(0, Math.floor(Number(qInp.value) || 0));
      btnOk.disabled = true; btnOk.textContent = '⏳ 核對寫入中...';
      try {
        const res = await AdminCore.apiPost('resolveStockAnomaly', {
          anomalyId: rec['異常編號'],
          applyStockAdjust: chk.checked,
          adjustedQty: adjQty,
          note: nInp.value.trim() || '盤點實物核對完成'
        });
        if (res.status !== 'success') { if (AdminCore.handleAuthFailure(res.message)) return; throw new Error(res.message); }
        alert('✅ 庫存異常已完成核對調整並結案！');
        overlay.remove();
        await this._loadStockAnomalies(false);
        await AdminInventory.loadOverview();
      } catch (e) {
        alert('❌ 核對結案失敗：' + e.message);
        btnOk.disabled = false; btnOk.textContent = '✅ 確認核對結案';
      }
    });
    foot.appendChild(btnCancel); foot.appendChild(btnOk);
    box.appendChild(foot);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  }
});
