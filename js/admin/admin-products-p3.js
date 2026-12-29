// =========================================================================
// 檔案路徑：GitHub /js/admin/admin-products-p3.js
// AdminProducts — 模組拆分檔 Part 3/4 (admin-products-p3.js)
// 載入順序無關：自動合併至 window.AdminProducts
// 2026-12-29 升級：新增進銷存「商品主檔管理」獨立列表渲染與「＋ 新增商品」流程串接
// =========================================================================
window.AdminProducts = Object.assign(window.AdminProducts || {}, {
  invProdPage: 1,
  _invProdEventsBound: false,

  _bindInventoryProductEvents: function() {
    if (this._invProdEventsBound) return;
    this._invProdEventsBound = true;

    const btnCreate = document.getElementById('btn-inv-create-product');
    if (btnCreate) {
      btnCreate.addEventListener('click', () => this.openEditModal(null));
    }
    const btnReload = document.getElementById('btn-inv-prod-reload');
    if (btnReload) {
      btnReload.addEventListener('click', () => AdminCore.loadDashboard());
    }
    const searchInp = document.getElementById('inv-prod-search');
    if (searchInp) {
      searchInp.addEventListener('input', () => this.renderInventoryProductTable(true));
    }
    const statusSel = document.getElementById('inv-prod-status-filter');
    if (statusSel) {
      statusSel.addEventListener('change', () => this.renderInventoryProductTable(true));
    }
  },

  renderInventoryProductTable: function(resetPage = false) {
    const tbody = document.getElementById('inv-product-tbody');
    if (!tbody) return;

    if (resetPage) this.invProdPage = 1;

    const kw = (document.getElementById('inv-prod-search')?.value || '').trim().toLowerCase();
    const filter = document.getElementById('inv-prod-status-filter')?.value || 'ALL';
    const countPill = document.getElementById('inv-prod-count-pill');

    const filtered = (AdminState.products || []).filter(p => {
      const stockNum = Number(p['庫存數量'] !== undefined && p['庫存數量'] !== '' ? p['庫存數量'] : 0);
      const webStatus = String(p['狀態'] || '未上架').trim();

      if (filter === 'HAS_STOCK' && !(stockNum > 0)) return false;
      if (filter === 'ZERO_STOCK' && !(stockNum <= 0)) return false;
      if (filter === 'WEB_ON' && webStatus !== '上架') return false;
      if (filter === 'WEB_OFF' && webStatus === '上架') return false;

      if (kw) {
        const hit = Object.keys(p)
          .filter(k => !k.startsWith('_'))
          .some(k => String(p[k] !== null && p[k] !== undefined ? p[k] : '').toLowerCase().includes(kw));
        if (!hit) return false;
      }
      return true;
    });

    filtered.sort((a, b) => String(a.id || '').localeCompare(String(b.id || '')));

    const totalItems = filtered.length;
    if (countPill) countPill.textContent = `共 ${totalItems} 件`;

    const totalPages = Math.max(1, Math.ceil(totalItems / this.PAGE_SIZE));
    if (this.invProdPage > totalPages) this.invProdPage = totalPages;

    const startIdx = (this.invProdPage - 1) * this.PAGE_SIZE;
    const pageItems = filtered.slice(startIdx, startIdx + this.PAGE_SIZE);

    tbody.textContent = '';
    if (pageItems.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.className = 'empty-cell';
      td.textContent = '沒有符合條件的商品主檔資料';
      tr.appendChild(td);
      tbody.appendChild(tr);
      this.renderInvProdPagination(0, 1, 1);
      return;
    }

    const canWeb = AdminCore.hasPermission('website');

    pageItems.forEach(p => {
      const tr = document.createElement('tr');
      const webStatus = String(p['狀態'] || '未上架').trim();
      const stockRaw = p['庫存數量'];
      const stockNum = Number(stockRaw !== undefined && stockRaw !== '' ? stockRaw : 0);
      const priceNum = Number(p.price || 0);
      const vendor = String(p['最新廠商'] || p['廠商'] || p['供應商'] || '').trim();
      const catList = this.getProductCategoriesList(p);
      const catDisplay = catList.length > 0 ? this.formatCategoriesDisplay(catList) : String(p['分類'] || p['類別'] || '').trim();

      // 1. 商品編號
      const tdId = document.createElement('td');
      const idStrong = document.createElement('strong');
      idStrong.textContent = p.id || '';
      tdId.appendChild(idStrong);
      if (vendor) {
        const vSub = document.createElement('div');
        vSub.style.cssText = 'font-size:11px; color:#64748b; margin-top:2px;';
        vSub.textContent = `廠商：${vendor}`;
        tdId.appendChild(vSub);
      }

      // 2. 商品名稱 / 分類
      const tdName = document.createElement('td');
      const nameDiv = document.createElement('div');
      nameDiv.textContent = p.name || '';
      tdName.appendChild(nameDiv);
      if (catDisplay) {
        const catDiv = document.createElement('div');
        catDiv.style.cssText = 'font-size:11px; color:#2563eb; margin-top:2px;';
        catDiv.textContent = `🏷️ ${catDisplay}`;
        tdName.appendChild(catDiv);
      }

      // 3. 定價
      const tdPrice = document.createElement('td');
      tdPrice.textContent = priceNum > 0 ? `NT$ ${priceNum.toLocaleString()}` : '-';

      // 4. 條碼
      const tdBarcode = document.createElement('td');
      tdBarcode.style.fontFamily = 'monospace';
      tdBarcode.textContent = String(p['條碼'] || '-');

      // 5. 現有庫存
      const tdStock = document.createElement('td');
      const stockPill = document.createElement('span');
      stockPill.className = stockNum > 0 ? 'pill pill-ok' : 'pill pill-wait';
      stockPill.textContent = `${isFinite(stockNum) ? stockNum : 0} 件`;
      tdStock.appendChild(stockPill);

      // 6. 官網狀態
      const tdStatus = document.createElement('td');
      const stPill = document.createElement('span');
      stPill.className = webStatus === '上架' ? 'pill pill-ok' : (webStatus === '下架' ? 'pill pill-wait' : 'pill pill-off');
      stPill.textContent = webStatus;
      tdStatus.appendChild(stPill);

      // 7. 操作
      const tdAct = document.createElement('td');
      tdAct.style.whiteSpace = 'nowrap';
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-info btn-xs';
      editBtn.textContent = '編修主檔';
      editBtn.addEventListener('click', () => this.openEditModal(p));
      tdAct.appendChild(editBtn);

      if (canWeb) {
        const webBtn = document.createElement('button');
        webBtn.type = 'button';
        webBtn.className = 'btn btn-outline btn-xs';
        webBtn.style.marginLeft = '4px';
        webBtn.textContent = '官網圖庫';
        webBtn.addEventListener('click', () => this.openMatchModal(p));
        tdAct.appendChild(webBtn);
      }

      tr.appendChild(tdId);
      tr.appendChild(tdName);
      tr.appendChild(tdPrice);
      tr.appendChild(tdBarcode);
      tr.appendChild(tdStock);
      tr.appendChild(tdStatus);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });

    this.renderInvProdPagination(totalItems, this.invProdPage, totalPages);
  },

  renderInvProdPagination: function(totalItems, currentPage, totalPages) {
    const bar = document.getElementById('inv-prod-pagination');
    if (!bar) return;
    bar.textContent = '';

    if (totalItems === 0) {
      const sp = document.createElement('span');
      sp.textContent = '共 0 筆主檔商品';
      bar.appendChild(sp);
      return;
    }

    const start = (currentPage - 1) * this.PAGE_SIZE + 1;
    const end = Math.min(totalItems, currentPage * this.PAGE_SIZE);

    const info = document.createElement('span');
    info.textContent = `顯示第 ${start}～${end} 筆，共 ${totalItems} 筆（第 ${currentPage} / ${totalPages} 頁）`;

    const grp = document.createElement('div');
    grp.className = 'toolbar-group';

    const prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'btn btn-outline';
    prevBtn.textContent = '← 上一頁';
    prevBtn.disabled = currentPage <= 1;
    prevBtn.addEventListener('click', () => { this.invProdPage--; this.renderInventoryProductTable(false); });

    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'btn btn-outline';
    nextBtn.textContent = '下一頁 →';
    nextBtn.disabled = currentPage >= totalPages;
    nextBtn.addEventListener('click', () => { this.invProdPage++; this.renderInventoryProductTable(false); });

    grp.appendChild(prevBtn);
    grp.appendChild(nextBtn);
    bar.appendChild(info);
    bar.appendChild(grp);
  },

  renderTable: function(resetPage = false) {
    this._bindInventoryProductEvents();
    this.renderInventoryProductTable(resetPage);

    const tbody = document.getElementById('product-tbody');
    if (!tbody) return;

    try {
      if (resetPage) this.currentPage = 1;
      this.syncCategoryFilterDropdown();
      this.updateAutoBindButtonVisibility();

      const kw = (document.getElementById('prod-search').value || '').trim().toLowerCase();
      const filter = document.getElementById('prod-filter').value || 'ALL';
      const catFilterEl = document.getElementById('prod-cat-filter');
      const catFilter = catFilterEl ? catFilterEl.value : 'ALL';
      const esc = AdminCore.escapeHtml;

      const filtered = (AdminState.products || []).filter(p => {
        const web = p._web || {};
        const catList = this.getProductCategoriesList(p);

        if (catFilter === 'UNSET' && catList.length > 0) return false;
        if (catFilter === 'VIRTUAL::LUXURY_2000' && this.getEffectivePriceNum(p) < this.LUXURY_MIN_PRICE) return false;
        if (catFilter.startsWith('MAIN::')) {
          const tMain = catFilter.slice(6);
          if (!catList.some(c => c.main === tMain)) return false;
        } else if (catFilter.startsWith('SUB::')) {
          const [tMain, tSub] = catFilter.slice(5).split('||');
          if (!catList.some(c => c.main === tMain && c.sub === tSub)) return false;
        }

        if (kw) {
          const catText = this.formatCategoriesDisplay(catList).toLowerCase();
          const hitText = Object.keys(p)
            .filter(k => !k.startsWith('_'))
            .some(k => String(p[k] !== null && p[k] !== undefined ? p[k] : '').toLowerCase().includes(kw)) ||
            String(web.title || '').toLowerCase().includes(kw) ||
            catText.includes(kw);
          if (!hitText) return false;
        }

        if (filter === 'READY_MATCH') return p._readyToMatch === true;
        if (filter !== 'ALL') return p['狀態'] === filter;
        return true;
      });

      filtered.sort((a, b) => {
        const rank = item => {
          if (item._readyToMatch) return 0;
          if (item['狀態'] === '上架') return 1;
          if (item['狀態'] === '下架') return 2;
          return 3;
        };
        const diff = rank(a) - rank(b);
        if (diff !== 0) return diff;
        return String(a.id || '').localeCompare(String(b.id || ''));
      });

      const totalItems = filtered.length;
      const totalPages = Math.max(1, Math.ceil(totalItems / this.PAGE_SIZE));
      if (this.currentPage > totalPages) this.currentPage = totalPages;

      const startIdx = (this.currentPage - 1) * this.PAGE_SIZE;
      const pageItems = filtered.slice(startIdx, startIdx + this.PAGE_SIZE);

      if (pageItems.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">沒有符合條件的商品資料</td></tr>';
        this.renderPagination(0, 1, 1);
        return;
      }

      tbody.innerHTML = '';
      pageItems.forEach(p => {
        const web = p._web || {};
        const catList = this.getProductCategoriesList(p);
        const photoCount = Array.isArray(web.galleryIds) ? web.galleryIds.length : 0;
        const webStatus = p['狀態'] || '未上架';

        const statusClass = webStatus === '上架' ? 'pill-ok' : (webStatus === '下架' ? 'pill-wait' : 'pill-off');
        const nextStatus = webStatus === '上架' ? '下架' : '上架';

        const safeThumb = AdminCore.sanitizeImageUrl(p.image);
        const thumbCell = safeThumb
          ? `<img class="thumb-mini" src="${esc(safeThumb)}" loading="lazy" alt="">`
          : (p._readyToMatch
              ? `<div><span class="pill pill-ready">📁 有原圖</span></div>`
              : `<span class="pill pill-off">未設圖</span>`);

        const titleHtml = web.title
          ? `<div>${esc(p.name)}</div><div style="font-size:11px; color:#2563eb;">官網：${esc(web.title)}</div>`
          : `<div>${esc(p.name)}</div>`;

        const masterPriceNum = Number(p.price || 0);
        const effPriceNum = this.getEffectivePriceNum(p);
        const priceHtml = web.price !== '' && web.price !== undefined
          ? `<div>NT$ ${masterPriceNum.toLocaleString()}</div><div style="font-size:11px; color:#15803d;">官網：NT$ ${Number(web.price).toLocaleString()}</div>`
          : `<div>NT$ ${masterPriceNum.toLocaleString()}</div>`;

        const webTags = [];
        if (catList.length > 0) {
          const c = catList[0];
          if (c.main) webTags.push(`<span class="pill pill-ok" style="margin:2px;">🏷️ ${esc(c.main)}</span>`);
          if (c.sub) webTags.push(`<span class="pill pill-new" style="margin:2px;">↳ ${esc(c.sub)}</span>`);
        } else {
          webTags.push(`<span class="pill pill-wait" style="margin:2px;">未設分類</span>`);
        }
        if (effPriceNum >= this.LUXURY_MIN_PRICE) {
          webTags.push(`<span class="pill pill-ready" style="margin:2px;" title="前台自動於輕奢銀耀系列顯示，不佔用主分類與業績統計">💎 ≥2,000 輕奢館</span>`);
        }
        if (photoCount > 0) webTags.push(`<span class="pill pill-off" style="margin:2px;">🖼️ ${photoCount} 張</span>`);
        if (web.exists) webTags.push(`<span class="pill pill-off" style="margin:2px;">排序 #${web.sortOrder}</span>`);

        const tr = document.createElement('tr');
        if (p._readyToMatch) tr.className = 'row-ready-match';

        tr.innerHTML = `
          <td>${thumbCell}</td>
          <td>
            <strong>${esc(p.id)}</strong>
            ${p._readyToMatch ? `<div style="font-size:11px; color:#15803d;">資料夾：${esc(p._matchedFolder)}</div>` : ''}
          </td>
          <td>${titleHtml}</td>
          <td>${priceHtml}</td>
          <td>${webTags.join('')}</td>
          <td><span class="pill ${statusClass}">${esc(webStatus)}</span></td>
          <td style="white-space:nowrap;">
            <button class="btn ${p._readyToMatch ? 'btn-success' : 'btn-primary'} btn-open-match">圖庫與上架</button>
            <button class="btn btn-outline btn-quick-cat" title="快速設定官網單一主分類與排序">🏷️ 定位分類</button>
            <button class="btn btn-info btn-edit-prod">編修主檔</button>
            ${web.exists ? `<button class="btn btn-outline btn-toggle-status">官網${nextStatus}</button>` : ''}
          </td>
        `;

        tr.querySelector('.btn-open-match').addEventListener('click', () => this.openMatchModal(p));
        tr.querySelector('.btn-quick-cat').addEventListener('click', () => this.openQuickCatModal(p));
        tr.querySelector('.btn-edit-prod').addEventListener('click', () => this.openEditModal(p));
        const toggleBtn = tr.querySelector('.btn-toggle-status');
        if (toggleBtn) {
          toggleBtn.addEventListener('click', () => this.toggleWebsiteStatus(p.id, nextStatus));
        }
        tbody.appendChild(tr);
      });

      this.renderPagination(totalItems, this.currentPage, totalPages);
    } catch (err) {
      console.error('[AdminProducts] 渲染列表異常：', err);
      tbody.innerHTML = '';
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.className = 'empty-cell';
      td.style.color = '#e74c3c';
      td.textContent = '列表渲染異常：' + err.message;
      tr.appendChild(td);
      tbody.appendChild(tr);
    }
  },

  renderPagination: function(totalItems, currentPage, totalPages) {
    const bar = document.getElementById('pagination-bar');
    if (!bar) return;
    if (totalItems === 0) {
      bar.innerHTML = '<span>共 0 筆商品</span>';
      return;
    }

    const start = (currentPage - 1) * this.PAGE_SIZE + 1;
    const end = Math.min(totalItems, currentPage * this.PAGE_SIZE);

    bar.innerHTML = `
      <span>顯示第 ${start}～${end} 筆，共 <strong>${totalItems}</strong> 筆（第 ${currentPage} / ${totalPages} 頁）</span>
      <div class="toolbar-group">
        <button class="btn btn-outline" id="btn-page-prev" ${currentPage <= 1 ? 'disabled' : ''}>← 上一頁</button>
        <button class="btn btn-outline" id="btn-page-next" ${currentPage >= totalPages ? 'disabled' : ''}>下一頁 →</button>
      </div>
    `;

    const prevBtn = document.getElementById('btn-page-prev');
    const nextBtn = document.getElementById('btn-page-next');
    if (prevBtn) prevBtn.addEventListener('click', () => { this.currentPage--; this.renderTable(false); });
    if (nextBtn) nextBtn.addEventListener('click', () => { this.currentPage++; this.renderTable(false); });
  },

  toggleWebsiteStatus: async function(productId, newStatus) {
    try {
      const json = await AdminCore.apiPost('updateProductStatus', { productId, newStatus });
      if (json.status === 'success') AdminCore.loadDashboard();
      else if (!AdminCore.handleAuthFailure(json.message)) alert('狀態更新失敗：' + json.message);
    } catch (err) {
      alert('狀態更新異常：' + err.message);
    }
  },

  // ================= 1B. 官網單一主分類與排序快速定位彈窗 =================

  openQuickCatModal: function(product) {
    this.quickCatProduct = product;
    const web = product._web || {};
    const existingCats = this.getProductCategoriesList(product);
    const hintEl = document.getElementById('quick-cat-suggest-hint');

    document.getElementById('quick-cat-title').textContent =
      `🏷️ 設定官網單一主分類與排序：[${product.id}] ${product.name}`;

    if (existingCats.length > 0) {
      this.renderMultiCategoryCheckboxes('quick-multi-cat-box', existingCats);
      if (hintEl) hintEl.style.display = 'none';
    } else {
      const suggested = this.suggestCategoriesLocally(product.name, product._matchedFolder || '');
      this.renderMultiCategoryCheckboxes('quick-multi-cat-box', suggested);
      if (hintEl) {
        if (suggested.length > 0) {
          hintEl.textContent = `✨ 此商品原未分類，系統已依品名建議最相關主分類：${this.formatCategoriesDisplay(suggested)}`;
          hintEl.style.display = 'block';
        } else {
          hintEl.style.display = 'none';
        }
      }
    }

    document.getElementById('quick-cat-sort').value = web.sortOrder !== undefined ? web.sortOrder : 100;
    document.getElementById('quick-cat-modal').classList.add('open');
  },

  applyAutoSuggestionToQuickModal: function(isManualClick) {
    const p = this.quickCatProduct;
    if (!p) return;
    const suggested = this.suggestCategoriesLocally(p.name, p._matchedFolder || '');
    const hintEl = document.getElementById('quick-cat-suggest-hint');
    this.renderMultiCategoryCheckboxes('quick-multi-cat-box', suggested);
    if (hintEl) {
      if (suggested.length > 0) {
        hintEl.textContent = `✨ 已鎖定最相關建議主分類：${this.formatCategoriesDisplay(suggested)}`;
        hintEl.style.display = 'block';
      } else if (isManualClick) {
        hintEl.textContent = '⚠️ 商品名稱未命中預設關鍵字，請直接手動選擇 1 個主分類';
        hintEl.style.display = 'block';
      }
    }
  },

  saveQuickCategory: async function() {
    const p = this.quickCatProduct;
    if (!p) return;

    const web = p._web || {};
    const selectedCats = this.readSelectedCategoriesFromBox('quick-multi-cat-box');
    const sortVal = document.getElementById('quick-cat-sort').value;
    const hasPhotos = Array.isArray(web.galleryIds) && web.galleryIds.length > 0;

    const btn = document.getElementById('btn-save-qcat');
    btn.disabled = true;
    btn.textContent = '⏳ 寫入單一主分類中...';

    try {
      const res = await AdminCore.apiPost('bindWebsiteShowcase', {
        productId: String(p.id),
        status: web.exists ? (web.status === '上架' ? '上架' : '下架') : (hasPhotos ? '上架' : '下架'),
        sortOrder: sortVal,
        categories: selectedCats,
        mainCategory: selectedCats.length > 0 ? selectedCats[0].main : '',
        subCategory: selectedCats.length > 0 ? selectedCats[0].sub : '',
        category: this.formatCategoriesDisplay(selectedCats),
        price: web.price || '',
        title: web.title || '',
        description: web.description || '',
        coverId: web.coverId || '',
        galleryIds: hasPhotos ? web.galleryIds : []
      });

      if (res.status !== 'success') {
        if (AdminCore.handleAuthFailure(res.message)) return;
        throw new Error(res.message);
      }

      this.closeQuickCatModal();
      AdminCore.loadDashboard();
    } catch (err) {
      alert('❌ 儲存分類定位失敗：' + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '💾 儲存主分類定位';
    }
  },

  closeQuickCatModal: function() {
    this.quickCatProduct = null;
    document.getElementById('quick-cat-modal').classList.remove('open');
  },

  // ================= 2. 進銷存「商品主檔」編輯 / 新增視窗 =================

  openEditModal: function(product) {
    this.editMode = product ? 'EDIT' : 'CREATE';
    this.editingProductId = product ? String(product.id) : '';

    document.getElementById('edit-modal-title').textContent = product
      ? `編修進銷存主檔：[${product.id}] ${product.name}`
      : '＋ 新增商品（寫入進銷存主檔）';

    const grid = document.getElementById('edit-fields-grid');
    grid.innerHTML = '';

    const allHeaders = Array.from(new Set([...window.CORE_PRODUCT_KEYS, ...AdminState.productHeaders]));

    allHeaders.forEach(colName => {
      const val = product && product[colName] !== undefined ? String(product[colName]) : '';
      const wrap = document.createElement('div');
      wrap.className = 'edit-field-item' + (colName === 'name' ? ' full-span' : '');

      const label = document.createElement('label');
      label.textContent = colName === 'id' ? '商品編號 (id) *' : (colName === 'name' ? '商品名稱 (name) *' : colName);
      wrap.appendChild(label);

      if (colName === '商品狀態') {
        const sel = document.createElement('select');
        sel.className = 'input-ctrl';
        sel.dataset.field = colName;
        ['正常', '停售', '缺貨'].forEach(optVal => {
          const opt = document.createElement('option');
          opt.value = optVal;
          opt.textContent = optVal;
          if ((val || '正常') === optVal) opt.selected = true;
          sel.appendChild(opt);
        });
        wrap.appendChild(sel);
      } else {
        const input = document.createElement('input');
        input.type = colName === 'price' ? 'number' : 'text';
        input.className = 'input-ctrl';
        input.dataset.field = colName;
        input.value = val;
        if (colName === 'id' && this.editMode === 'EDIT') {
          input.readOnly = true;
          input.title = '商品編號為主檔與圖庫唯一鍵值，不可直接變更';
        }
        if (colName === '更新時間') {
          input.readOnly = true;
          input.placeholder = '儲存時自動更新';
        }
        wrap.appendChild(input);
      }

      grid.appendChild(wrap);
    });

    if (window.AdminMediaUpload) {
      window.AdminMediaUpload.resetForModal(this.editMode, product);
    }

    document.getElementById('edit-product-modal').classList.add('open');
  },

  saveProductEdit: async function() {
    const inputs = document.querySelectorAll('#edit-fields-grid [data-field]');
    const fields = {};
    inputs.forEach(el => {
      if (el.dataset.field !== '更新時間') {
        fields[el.dataset.field] = el.value.trim();
      }
    });

    if (this.editMode === 'CREATE' && (!fields.id || !fields.name)) {
      alert('「商品編號 (id)」與「商品名稱 (name)」為必填欄位！');
      return;
    }

    const btn = document.getElementById('btn-save-edit');
    btn.disabled = true;
    btn.textContent = '⏳ 寫入進銷存主檔中...';

    try {
      const json = this.editMode === 'EDIT'
        ? await AdminCore.apiPost('updateProductRecord', { productId: this.editingProductId, fields })
        : await AdminCore.apiPost('createProductRecord', { fields });

      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }

      if (this.editMode === 'CREATE' && window.AdminMediaUpload && AdminMediaUpload.hasPendingCreatePhotos()) {
        try {
          const mediaRes = await AdminMediaUpload.uploadCreateQueueForProduct(fields.id, msg => {
            btn.textContent = msg;
          });
          if (!mediaRes) return;
          alert(`✅ 新商品 [${fields.id}] 已寫入進銷存主檔，並已完成 ${mediaRes.uploadedCount} 張原圖零拷貝綁定至形象網站！`);
        } catch (uploadErr) {
          alert(`⚠️ 商品 [${fields.id}] 已建入進銷存主檔，但圖片上傳發生中斷：\n${uploadErr.message}`);
        }
      } else {
        alert('✅ ' + (json.message || '儲存成功！'));
      }

      this.closeEditModal();
      AdminCore.loadDashboard();
    } catch (err) {
      alert('❌ 儲存失敗：' + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '💾 儲存主檔變更';
    }
  },

  closeEditModal: function() {
    document.getElementById('edit-product-modal').classList.remove('open');
  },

  // ================= 3. 零拷貝圖庫選圖、排序與單一主分類寫入 =================

  applyAutoSuggestionToMatchModal: function(isManualClick) {
    const p = this.activeMatchProduct;
    if (!p) return;
    const titleOverride = (document.getElementById('web-inp-title').value || '').trim();
    const refName = titleOverride || p.name || '';
    const suggested = this.suggestCategoriesLocally(refName, this.matchedFolderName || p._matchedFolder || '');
    const hintEl = document.getElementById('web-cat-suggest-hint');

    this.renderMultiCategoryCheckboxes('web-multi-cat-box', suggested, () => {
      this.webCatManuallyEdited = true;
    });

    if (hintEl) {
      if (suggested.length > 0) {
        hintEl.textContent = `✨ 已依品名建議最相關主分類：${this.formatCategoriesDisplay(suggested)}（單選，可直接點選切換）`;
        hintEl.style.display = 'block';
      } else if (isManualClick) {
        hintEl.textContent = '⚠️ 品名未命中預設關鍵字，請直接手動選擇 1 個主分類';
        hintEl.style.display = 'block';
      } else {
        hintEl.style.display = 'none';
      }
    }
  }
});
