// 檔案路徑：GitHub / js/admin/inventory/admin-master-catalog.js
/**
 * 進銷存基礎資料前端模組：供應商模糊搜尋下拉／新增／上下排序 ＋「調整商品分類」可展開區塊
 *
 * 對接後端 MasterCatalogDB.gs（透過 API.gs `5-B` 路由）：
 * 1. `mountCategoryAdjustPanel(container)`：在進銷存頁面掛載預設收合的「調整商品分類」區塊，展開可切換「中分類／小分類」新增、啟停與 ↑↓ 調整順序。
 * 2. `mountSupplierPicker(container, { initialCode, initialName, onSelect })`：在進貨單掛載供應商模糊搜尋（編號／簡稱／名稱／電話）＋下拉確認＋一鍵「＋ 新增供應商」彈窗。
 * 3. `openSupplierManagerModal()`：開啟供應商總表管理彈窗（支援模糊篩選、↑↓ 排序、啟停與新增／編輯）。
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔 100% 純 DOM 建構（document.createElement ＋ textContent），零 innerHTML 徹底杜絕 XSS
 * 2. 所有讀寫一律經 AdminCore.apiPost 走後端 `inventory` 權限驗證
 * 3. 零硬編碼試算表 ID 或任何密鑰
 */
window.AdminMasterCatalog = {
  state: {
    suppliers: [],
    suppliersLoaded: false,
    midCategories: [],
    subCategories: [],
    categoriesLoaded: false,
    catPanelExpanded: false,
    activeCatTab: 'MID',
    loading: false,
    notice: '',
    noticeType: 'info'
  },

  _el: function(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(k => {
        if (k === 'className') node.className = attrs[k];
        else if (k === 'style' && typeof attrs[k] === 'object') Object.assign(node.style, attrs[k]);
        else if (k === 'disabled') node.disabled = Boolean(attrs[k]);
        else node.setAttribute(k, String(attrs[k]));
      });
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  },

  _setNotice: function(msg, type) {
    this.state.notice = String(msg || '');
    this.state.noticeType = type || 'info';
  },

  loadSuppliers: async function(force, includeInactive) {
    if (!force && this.state.suppliersLoaded && !includeInactive) return this.state.suppliers;
    const res = await AdminCore.apiPost('listMasterSuppliers', {
      includeInactive: Boolean(includeInactive)
    });
    if (res.status !== 'success') {
      if (AdminCore.handleAuthFailure(res.message)) return [];
      throw new Error(res.message || '載入供應商資料失敗');
    }
    const list = (res.data && Array.isArray(res.data.suppliers)) ? res.data.suppliers : [];
    if (!includeInactive) {
      this.state.suppliers = list;
      this.state.suppliersLoaded = true;
    }
    return list;
  },

  loadCategories: async function(force) {
    if (!force && this.state.categoriesLoaded) {
      return { midCategories: this.state.midCategories, subCategories: this.state.subCategories };
    }
    const res = await AdminCore.apiPost('listMasterCategories', {});
    if (res.status !== 'success') {
      if (AdminCore.handleAuthFailure(res.message)) return { midCategories: [], subCategories: [] };
      throw new Error(res.message || '載入商品分類失敗');
    }
    const d = res.data || {};
    this.state.midCategories = Array.isArray(d.midCategories) ? d.midCategories : [];
    this.state.subCategories = Array.isArray(d.subCategories) ? d.subCategories : [];
    this.state.categoriesLoaded = true;
    return { midCategories: this.state.midCategories, subCategories: this.state.subCategories };
  },

  // ================= 1. 進銷存「調整商品分類」可展開區塊 =================

  mountCategoryAdjustPanel: function(container) {
    if (!container) return;
    container.textContent = '';

    const isOpen = this.state.catPanelExpanded === true;
    const card = this._el('div', {
      className: 'card',
      id: 'inv-adjust-category-panel',
      style: { marginBottom: '16px', border: '1.5px solid #0f766e', overflow: 'hidden' }
    });

    const head = this._el('div', {
      className: 'card-head',
      style: {
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        flexWrap: 'wrap', gap: '10px', background: '#f0fdfa',
        borderBottom: isOpen ? '1px solid #99f6e4' : 'none',
        marginBottom: isOpen ? '14px' : '0'
      }
    });

    const titleWrap = this._el('div');
    titleWrap.appendChild(this._el('h3', { style: { margin: '0', color: '#115e59' } }, '🗂️ 調整商品分類'));
    titleWrap.appendChild(this._el('p', { className: 'card-desc', style: { marginTop: '4px', color: '#0f766e' } },
      '進銷存商品主檔專用中分類與小分類（與形象網站前台分類分開管理），展開後可新增、上下調整順序與啟用／停用。'
    ));
    head.appendChild(titleWrap);

    const headBtns = this._el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' } });
    const btnSupMgr = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs' }, '🏭 管理供應商');
    btnSupMgr.addEventListener('click', () => this.openSupplierManagerModal());
    headBtns.appendChild(btnSupMgr);

    const btnToggle = this._el('button', {
      type: 'button',
      className: isOpen ? 'btn btn-outline' : 'btn btn-primary',
      style: isOpen ? {} : { background: '#0f766e', borderColor: '#0f766e' }
    }, isOpen ? '🔼 收合調整商品分類' : '🔽 展開調整商品分類');
    btnToggle.addEventListener('click', async () => {
      this.state.catPanelExpanded = !this.state.catPanelExpanded;
      if (this.state.catPanelExpanded && !this.state.categoriesLoaded) {
        try {
          await this.loadCategories(true);
        } catch (err) {
          this._setNotice('❌ ' + err.message, 'error');
        }
      }
      this.mountCategoryAdjustPanel(container);
    });
    headBtns.appendChild(btnToggle);
    head.appendChild(headBtns);
    card.appendChild(head);

    if (!isOpen) {
      container.appendChild(card);
      return;
    }

    const body = this._el('div', { style: { padding: '0 4px 6px 4px' } });

    if (this.state.notice) {
      const p = this.state.noticeType === 'error'
        ? { bg: '#fef2f2', bd: '#fca5a5', fg: '#991b1b' }
        : { bg: '#f0fdf4', bd: '#86efac', fg: '#166534' };
      body.appendChild(this._el('div', {
        style: {
          marginBottom: '12px', padding: '8px 12px', borderRadius: '8px',
          background: p.bg, border: `1px solid ${p.bd}`, color: p.fg, fontSize: '13px', fontWeight: '600'
        }
      }, this.state.notice));
    }

    // 分頁切換：中分類 ／ 小分類
    const tabRow = this._el('div', { style: { display: 'flex', gap: '8px', marginBottom: '12px', flexWrap: 'wrap' } });
    [
      { key: 'MID', label: `📁 中分類（${this.state.midCategories.length}）` },
      { key: 'SUB', label: `🏷️ 小分類（${this.state.subCategories.length}）` }
    ].forEach(t => {
      const active = this.state.activeCatTab === t.key;
      const b = this._el('button', {
        type: 'button',
        className: active ? 'btn btn-primary btn-xs' : 'btn btn-outline btn-xs',
        style: active ? { background: '#0f766e', borderColor: '#0f766e' } : {}
      }, t.label);
      b.addEventListener('click', () => {
        this.state.activeCatTab = t.key;
        this.mountCategoryAdjustPanel(container);
      });
      tabRow.appendChild(b);
    });
    body.appendChild(tabRow);

    if (this.state.activeCatTab === 'MID') {
      body.appendChild(this._buildMidCategoryTab(container));
    } else {
      body.appendChild(this._buildSubCategoryTab(container));
    }

    card.appendChild(body);
    container.appendChild(card);
  },

  _buildMidCategoryTab: function(panelContainer) {
    const wrap = this._el('div');

    // 新增中分類列
    const addBar = this._el('div', {
      style: {
        display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center',
        marginBottom: '12px', padding: '10px', borderRadius: '8px',
        background: '#f8fafc', border: '1px solid #e2e8f0'
      }
    });
    const inpCode = this._el('input', { type: 'text', className: 'input-ctrl', placeholder: '中分類編號（例：D）', style: { width: '150px' } });
    const inpName = this._el('input', { type: 'text', className: 'input-ctrl flex-1', placeholder: '中分類名稱（例：包袋類）', style: { minWidth: '160px' } });
    const btnAdd = this._el('button', { type: 'button', className: 'btn btn-success btn-xs' }, '＋ 新增／更新中分類');
    btnAdd.addEventListener('click', async () => {
      const code = String(inpCode.value || '').trim();
      const name = String(inpName.value || '').trim();
      if (!code || !name) { alert('請填寫中分類編號與名稱'); return; }
      btnAdd.disabled = true;
      try {
        const res = await AdminCore.apiPost('saveMasterCategory', { level: 'MID', code: code, name: name });
        if (res.status !== 'success') throw new Error(res.message || '儲存失敗');
        this._setNotice(`✅ 已儲存中分類：${code} ${name}`, 'success');
        await this.loadCategories(true);
        this.mountCategoryAdjustPanel(panelContainer);
      } catch (err) {
        this._setNotice('❌ ' + err.message, 'error');
        btnAdd.disabled = false;
      }
    });
    addBar.appendChild(inpCode);
    addBar.appendChild(inpName);
    addBar.appendChild(btnAdd);
    wrap.appendChild(addBar);

    // 列表表格
    const tw = this._el('div', { className: 'table-wrap' });
    const table = this._el('table');
    const thead = this._el('thead');
    const hr = this._el('tr');
    ['順序', '編號', '中分類名稱', '狀態', '調整位置 ／ 操作'].forEach(c => hr.appendChild(this._el('th', null, c)));
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = this._el('tbody');
    this.state.midCategories.forEach((item, idx) => {
      const tr = this._el('tr', { style: item.status === '停用' ? { opacity: '0.55' } : {} });
      tr.appendChild(this._el('td', null, String(idx + 1)));
      tr.appendChild(this._el('td', { style: { fontWeight: '700' } }, item.code));
      tr.appendChild(this._el('td', null, item.name));
      tr.appendChild(this._el('td', null, item.status || '啟用'));

      const tdAct = this._el('td', { style: { whiteSpace: 'nowrap', display: 'flex', gap: '4px', flexWrap: 'wrap' } });
      const btnUp = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs', disabled: idx === 0 }, '↑ 上移');
      btnUp.addEventListener('click', () => this._reorderCat('MID', item.code, 'UP', panelContainer));
      const btnDown = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs', disabled: idx === this.state.midCategories.length - 1 }, '↓ 下移');
      btnDown.addEventListener('click', () => this._reorderCat('MID', item.code, 'DOWN', panelContainer));
      const nextSt = item.status === '停用' ? '啟用' : '停用';
      const btnSt = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs' }, nextSt === '停用' ? '停用' : '啟用');
      btnSt.addEventListener('click', () => this._toggleCatStatus('MID', item.code, nextSt, panelContainer));
      tdAct.appendChild(btnUp);
      tdAct.appendChild(btnDown);
      tdAct.appendChild(btnSt);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    tw.appendChild(table);
    wrap.appendChild(tw);
    return wrap;
  },

  _buildSubCategoryTab: function(panelContainer) {
    const wrap = this._el('div');

    // 新增小分類列
    const addBar = this._el('div', {
      style: {
        display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center',
        marginBottom: '12px', padding: '10px', borderRadius: '8px',
        background: '#f8fafc', border: '1px solid #e2e8f0'
      }
    });
    const inpCode = this._el('input', { type: 'text', className: 'input-ctrl', placeholder: '小分類編碼（例：A-10）', style: { width: '150px' } });
    const inpName = this._el('input', { type: 'text', className: 'input-ctrl flex-1', placeholder: '小分類名稱（例：腳鍊）', style: { minWidth: '150px' } });
    const selMid = this._el('select', { className: 'input-ctrl' });
    selMid.appendChild(this._el('option', { value: '' }, '選擇所屬中分類'));
    this.state.midCategories.forEach(m => {
      selMid.appendChild(this._el('option', { value: m.code }, `${m.code} ${m.name}`));
    });

    const btnAdd = this._el('button', { type: 'button', className: 'btn btn-success btn-xs' }, '＋ 新增／更新小分類');
    btnAdd.addEventListener('click', async () => {
      const code = String(inpCode.value || '').trim();
      const name = String(inpName.value || '').trim();
      const midCode = String(selMid.value || '').trim();
      const hitMid = this.state.midCategories.find(m => m.code === midCode);
      if (!code || !name) { alert('請填寫小分類編碼與名稱'); return; }
      btnAdd.disabled = true;
      try {
        const res = await AdminCore.apiPost('saveMasterCategory', {
          level: 'SUB',
          code: code,
          name: name,
          midCode: midCode,
          midName: hitMid ? hitMid.name : ''
        });
        if (res.status !== 'success') throw new Error(res.message || '儲存失敗');
        this._setNotice(`✅ 已儲存小分類：${code} ${name}`, 'success');
        await this.loadCategories(true);
        this.mountCategoryAdjustPanel(panelContainer);
      } catch (err) {
        this._setNotice('❌ ' + err.message, 'error');
        btnAdd.disabled = false;
      }
    });
    addBar.appendChild(inpCode);
    addBar.appendChild(inpName);
    addBar.appendChild(selMid);
    addBar.appendChild(btnAdd);
    wrap.appendChild(addBar);

    const tw = this._el('div', { className: 'table-wrap' });
    const table = this._el('table');
    const thead = this._el('thead');
    const hr = this._el('tr');
    ['順序', '編碼', '小分類名稱', '所屬中分類', '狀態', '調整位置 ／ 操作'].forEach(c => hr.appendChild(this._el('th', null, c)));
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = this._el('tbody');
    this.state.subCategories.forEach((item, idx) => {
      const tr = this._el('tr', { style: item.status === '停用' ? { opacity: '0.55' } : {} });
      tr.appendChild(this._el('td', null, String(idx + 1)));
      tr.appendChild(this._el('td', { style: { fontWeight: '700' } }, item.code));
      tr.appendChild(this._el('td', null, item.name));
      tr.appendChild(this._el('td', null, item.midName ? `${item.midCode ? item.midCode + ' ' : ''}${item.midName}` : '-'));
      tr.appendChild(this._el('td', null, item.status || '啟用'));

      const tdAct = this._el('td', { style: { whiteSpace: 'nowrap', display: 'flex', gap: '4px', flexWrap: 'wrap' } });
      const btnUp = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs', disabled: idx === 0 }, '↑ 上移');
      btnUp.addEventListener('click', () => this._reorderCat('SUB', item.code, 'UP', panelContainer));
      const btnDown = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs', disabled: idx === this.state.subCategories.length - 1 }, '↓ 下移');
      btnDown.addEventListener('click', () => this._reorderCat('SUB', item.code, 'DOWN', panelContainer));
      const nextSt = item.status === '停用' ? '啟用' : '停用';
      const btnSt = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs' }, nextSt === '停用' ? '停用' : '啟用');
      btnSt.addEventListener('click', () => this._toggleCatStatus('SUB', item.code, nextSt, panelContainer));
      tdAct.appendChild(btnUp);
      tdAct.appendChild(btnDown);
      tdAct.appendChild(btnSt);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    tw.appendChild(table);
    wrap.appendChild(tw);
    return wrap;
  },

  _reorderCat: async function(level, code, direction, panelContainer) {
    try {
      const res = await AdminCore.apiPost('reorderMasterCategory', { level: level, code: code, direction: direction });
      if (res.status !== 'success') throw new Error(res.message || '調整順序失敗');
      await this.loadCategories(true);
      this.mountCategoryAdjustPanel(panelContainer);
    } catch (err) {
      this._setNotice('❌ ' + err.message, 'error');
      this.mountCategoryAdjustPanel(panelContainer);
    }
  },

  _toggleCatStatus: async function(level, code, status, panelContainer) {
    try {
      const res = await AdminCore.apiPost('toggleMasterCategoryStatus', { level: level, code: code, status: status });
      if (res.status !== 'success') throw new Error(res.message || '更新狀態失敗');
      this._setNotice(`✅ 已將「${code}」設為「${status}」`, 'success');
      await this.loadCategories(true);
      this.mountCategoryAdjustPanel(panelContainer);
    } catch (err) {
      this._setNotice('❌ ' + err.message, 'error');
      this.mountCategoryAdjustPanel(panelContainer);
    }
  },

  // ================= 2. 進貨單供應商模糊搜尋下拉 ＋ 一鍵新增供應商 =================

  mountSupplierPicker: function(container, options) {
    if (!container) return;
    const opts = options || {};
    const onSelect = typeof opts.onSelect === 'function' ? opts.onSelect : function() {};
    container.textContent = '';

    const wrap = this._el('div', { style: { position: 'relative', width: '100%' } });
    const row = this._el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' } });

    const inp = this._el('input', {
      type: 'text',
      className: 'input-ctrl flex-1',
      placeholder: '輸入供應商編號、名稱或電話模糊搜尋...',
      value: opts.initialCode ? `${opts.initialCode} ${opts.initialName || ''}`.trim() : (opts.initialName || '')
    });

    const btnAddNew = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs' }, '＋ 新增供應商');
    row.appendChild(inp);
    row.appendChild(btnAddNew);
    wrap.appendChild(row);

    const dropdown = this._el('div', {
      style: {
        position: 'absolute', left: '0', right: '0', top: '100%', zIndex: '900',
        maxHeight: '240px', overflowY: 'auto', background: '#ffffff',
        border: '1px solid #cbd5e1', borderRadius: '8px',
        boxShadow: '0 8px 24px rgba(15,23,42,0.12)', display: 'none', marginTop: '4px'
      }
    });
    wrap.appendChild(dropdown);

    const renderList = kw => {
      dropdown.textContent = '';
      const q = String(kw || '').trim().toLowerCase();
      const matched = this.state.suppliers.filter(s =>
        !q ||
        s.code.toLowerCase().indexOf(q) !== -1 ||
        s.shortName.toLowerCase().indexOf(q) !== -1 ||
        s.name.toLowerCase().indexOf(q) !== -1 ||
        s.phone.toLowerCase().indexOf(q) !== -1
      ).slice(0, 40);

      if (matched.length === 0) {
        dropdown.appendChild(this._el('div', {
          style: { padding: '10px 12px', fontSize: '13px', color: '#64748b' }
        }, '找不到符合的供應商，可點擊右側「＋ 新增供應商」。'));
      } else {
        matched.forEach(s => {
          const itemBtn = this._el('button', {
            type: 'button',
            style: {
              width: '100%', border: 'none', borderBottom: '1px solid #f1f5f9',
              background: '#ffffff', padding: '9px 12px', textAlign: 'left',
              cursor: 'pointer', fontSize: '13px', display: 'flex', justifyContent: 'space-between', gap: '8px'
            }
          });
          itemBtn.appendChild(this._el('span', { style: { fontWeight: '600', color: '#0f172a' } }, `${s.code} ｜ ${s.shortName || s.name}`));
          if (s.phone) itemBtn.appendChild(this._el('span', { style: { fontSize: '12px', color: '#64748b' } }, s.phone));
          itemBtn.addEventListener('click', () => {
            inp.value = `${s.code} ${s.shortName || s.name}`;
            dropdown.style.display = 'none';
            onSelect(s);
          });
          dropdown.appendChild(itemBtn);
        });
      }
      dropdown.style.display = 'block';
    };

    inp.addEventListener('focus', async () => {
      try {
        await this.loadSuppliers(false, false);
        renderList(inp.value);
      } catch (_) {}
    });
    inp.addEventListener('input', () => renderList(inp.value));
    inp.addEventListener('blur', () => setTimeout(() => { dropdown.style.display = 'none'; }, 180));

    btnAddNew.addEventListener('click', () => {
      this.openQuickAddSupplierModal(newSup => {
        inp.value = `${newSup.code} ${newSup.shortName || newSup.name}`;
        onSelect(newSup);
      });
    });

    container.appendChild(wrap);
  },

  openQuickAddSupplierModal: function(onCreated) {
    const existing = document.getElementById('mc-quick-supplier-modal');
    if (existing) existing.remove();

    const overlay = this._el('div', { id: 'mc-quick-supplier-modal', className: 'modal-overlay active', style: { display: 'flex', zIndex: '9999' } });
    const box = this._el('div', { className: 'modal-box', style: { maxWidth: '460px', width: '92%' } });

    const head = this._el('div', { className: 'modal-head' });
    head.appendChild(this._el('span', null, '🏭 新增供應商'));
    const btnX = this._el('button', { type: 'button', className: 'btn btn-icon-close' }, '✕');
    btnX.addEventListener('click', () => overlay.remove());
    head.appendChild(btnX);
    box.appendChild(head);

    const body = this._el('div', { className: 'edit-modal-body', style: { padding: '16px' } });
    const inpCode = this._el('input', { type: 'text', className: 'input-ctrl full-width', placeholder: '留白自動產生編號（例：S261230...）' });
    const inpShort = this._el('input', { type: 'text', className: 'input-ctrl full-width', placeholder: '例：1層 41 Reine' });
    const inpName = this._el('input', { type: 'text', className: 'input-ctrl full-width', placeholder: '完整供應商名稱（選填，預設同簡稱）' });
    const inpPhone = this._el('input', { type: 'text', className: 'input-ctrl full-width', placeholder: '聯絡電話（選填）' });

    [
      ['供應商編號', inpCode],
      ['供應商簡稱 *', inpShort],
      ['供應商全名', inpName],
      ['聯絡電話', inpPhone]
    ].forEach(([lbl, el]) => {
      const f = this._el('div', { style: { marginBottom: '10px' } });
      f.appendChild(this._el('label', { className: 'field-label' }, lbl));
      f.appendChild(el);
      body.appendChild(f);
    });

    const err = this._el('div', { style: { color: '#b91c1c', fontSize: '13px', display: 'none' } });
    body.appendChild(err);
    box.appendChild(body);

    const foot = this._el('div', { className: 'modal-foot', style: { justifyContent: 'flex-end', gap: '8px' } });
    const btnCancel = this._el('button', { type: 'button', className: 'btn btn-outline' }, '取消');
    btnCancel.addEventListener('click', () => overlay.remove());
    const btnSave = this._el('button', { type: 'button', className: 'btn btn-success' }, '✅ 儲存並帶入');
    btnSave.addEventListener('click', async () => {
      err.style.display = 'none';
      const sn = String(inpShort.value || '').trim();
      if (!sn) { err.textContent = '請填寫供應商簡稱'; err.style.display = 'block'; return; }
      btnSave.disabled = true;
      try {
        const res = await AdminCore.apiPost('saveMasterSupplier', {
          code: inpCode.value.trim(),
          shortName: sn,
          name: inpName.value.trim() || sn,
          phone: inpPhone.value.trim()
        });
        if (res.status !== 'success') throw new Error(res.message || '新增失敗');
        await this.loadSuppliers(true, false);
        overlay.remove();
        if (typeof onCreated === 'function' && res.data && res.data.supplier) {
          onCreated(res.data.supplier);
        }
      } catch (e) {
        err.textContent = '❌ ' + e.message;
        err.style.display = 'block';
        btnSave.disabled = false;
      }
    });
    foot.appendChild(btnCancel);
    foot.appendChild(btnSave);
    box.appendChild(foot);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  },

  // ================= 3. 供應商總表管理彈窗（搜尋、新增、上下排序、啟停） =================

  openSupplierManagerModal: async function() {
    const existing = document.getElementById('mc-supplier-mgr-modal');
    if (existing) existing.remove();

    const overlay = this._el('div', { id: 'mc-supplier-mgr-modal', className: 'modal-overlay active', style: { display: 'flex', zIndex: '9990' } });
    const box = this._el('div', { className: 'modal-box', style: { maxWidth: '780px', width: '95%', maxHeight: '88vh', display: 'flex', flexDirection: 'column' } });

    const head = this._el('div', { className: 'modal-head' });
    head.appendChild(this._el('span', null, '🏭 供應商基本資料管理（支援搜尋、新增、上下排序）'));
    const btnX = this._el('button', { type: 'button', className: 'btn btn-icon-close' }, '✕');
    btnX.addEventListener('click', () => overlay.remove());
    head.appendChild(btnX);
    box.appendChild(head);

    const toolbar = this._el('div', { style: { padding: '12px 16px', display: 'flex', gap: '8px', flexWrap: 'wrap', borderBottom: '1px solid #e2e8f0' } });
    const inpSearch = this._el('input', { type: 'text', className: 'input-ctrl flex-1', placeholder: '搜尋供應商編號／簡稱／名稱／電話...' });
    const btnAdd = this._el('button', { type: 'button', className: 'btn btn-success btn-xs' }, '＋ 新增供應商');
    toolbar.appendChild(inpSearch);
    toolbar.appendChild(btnAdd);
    box.appendChild(toolbar);

    const body = this._el('div', { style: { padding: '12px 16px', overflowY: 'auto', flex: '1' } });
    box.appendChild(body);
    overlay.appendChild(box);
    document.body.appendChild(overlay);

    let fullList = [];
    const draw = () => {
      body.textContent = '';
      const q = String(inpSearch.value || '').trim().toLowerCase();
      const rows = fullList.filter(s =>
        !q ||
        s.code.toLowerCase().indexOf(q) !== -1 ||
        s.shortName.toLowerCase().indexOf(q) !== -1 ||
        s.name.toLowerCase().indexOf(q) !== -1 ||
        s.phone.toLowerCase().indexOf(q) !== -1
      );
      const tw = this._el('div', { className: 'table-wrap' });
      const table = this._el('table');
      const hr = this._el('tr');
      ['編號', '供應商簡稱', '電話', '狀態', '調整位置 ／ 操作'].forEach(c => hr.appendChild(this._el('th', null, c)));
      const thead = this._el('thead'); thead.appendChild(hr); table.appendChild(thead);
      const tbody = this._el('tbody');
      rows.slice(0, 120).forEach((s, idx) => {
        const tr = this._el('tr', { style: s.status === '停用' ? { opacity: '0.55' } : {} });
        tr.appendChild(this._el('td', { style: { fontWeight: '700' } }, s.code));
        tr.appendChild(this._el('td', null, s.shortName || s.name));
        tr.appendChild(this._el('td', null, s.phone || '-'));
        tr.appendChild(this._el('td', null, s.status || '啟用'));
        const tdAct = this._el('td', { style: { whiteSpace: 'nowrap', display: 'flex', gap: '4px' } });
        const bUp = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs', disabled: idx === 0 }, '↑');
        bUp.addEventListener('click', async () => {
          await AdminCore.apiPost('reorderMasterSupplier', { code: s.code, direction: 'UP' });
          fullList = await this.loadSuppliers(true, true);
          draw();
        });
        const bDn = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs' }, '↓');
        bDn.addEventListener('click', async () => {
          await AdminCore.apiPost('reorderMasterSupplier', { code: s.code, direction: 'DOWN' });
          fullList = await this.loadSuppliers(true, true);
          draw();
        });
        const nextSt = s.status === '停用' ? '啟用' : '停用';
        const bSt = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs' }, nextSt);
        bSt.addEventListener('click', async () => {
          await AdminCore.apiPost('toggleMasterSupplierStatus', { code: s.code, status: nextSt });
          fullList = await this.loadSuppliers(true, true);
          draw();
        });
        tdAct.appendChild(bUp); tdAct.appendChild(bDn); tdAct.appendChild(bSt);
        tr.appendChild(tdAct);
        tbody.appendChild(tr);
      });
      table.appendChild(tbody); tw.appendChild(table); body.appendChild(tw);
    };

    inpSearch.addEventListener('input', draw);
    btnAdd.addEventListener('click', () => {
      this.openQuickAddSupplierModal(async () => {
        fullList = await this.loadSuppliers(true, true);
        draw();
      });
    });

    try {
      fullList = await this.loadSuppliers(true, true);
      draw();
    } catch (e) {
      body.textContent = '❌ 載入失敗：' + e.message;
    }
  }
};
