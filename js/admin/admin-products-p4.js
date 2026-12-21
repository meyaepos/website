// =========================================================================
// AdminProducts — 模組拆分檔 Part 4/4 (admin-products-p4.js)
// 檔案路徑：/js/admin/admin-products-p4.js
// 載入順序無關：自動合併至 window.AdminProducts
// 升級：圖庫與上架彈窗支援讀寫 N 欄「商品資訊」並提供一鍵帶入主檔 P 欄備註
// =========================================================================
window.AdminProducts = Object.assign(window.AdminProducts || {}, {
  openMatchModal: async function(product) {
    if (typeof this._ensureProductInfoSyncUi === 'function') {
      this._ensureProductInfoSyncUi();
    }

    this.activeProductId = String(product.id);
    this.activeMatchProduct = product;
    this.webCatManuallyEdited = false;
    this.selectedQueue = [];
    this.previewingFileId = '';
    this.lastPreviewInfo = null;
    this.matchedFolderName = '';

    const web = product._web || {};
    const masterPrice = Number(product.price || 0);
    const existingCats = this.getProductCategoriesList(product);
    const hintEl = document.getElementById('web-cat-suggest-hint');

    document.getElementById('web-inp-status').value = (web.status === '下架') ? '下架' : '上架';
    document.getElementById('web-inp-sort').value = web.sortOrder !== undefined ? web.sortOrder : 100;

    const priceInp = document.getElementById('web-inp-price');
    priceInp.value = web.price || '';
    priceInp.placeholder = masterPrice > 0
      ? `留空即抓主檔售價（目前主檔：NT$ ${masterPrice.toLocaleString()}）`
      : '留空即抓主檔售價（主檔目前無售價，前台將顯示洽詢）';

    document.getElementById('web-inp-title').value = web.title || '';
    document.getElementById('web-inp-desc').value = web.description || '';

    const infoInp = document.getElementById('web-inp-product-info');
    if (infoInp) {
      infoInp.value = web.productInfo || '';
    }
    const copyNoteBtn = document.getElementById('btn-copy-master-note');
    if (copyNoteBtn) {
      const hasNote = Boolean(String(web.masterNote || product['備註'] || '').trim());
      copyNoteBtn.disabled = !hasNote;
      copyNoteBtn.textContent = hasNote ? '📋 帶入主檔備註' : '主檔無備註';
    }

    if (existingCats.length > 0) {
      this.renderMultiCategoryCheckboxes('web-multi-cat-box', existingCats, () => {
        this.webCatManuallyEdited = true;
      });
      if (hintEl) hintEl.style.display = 'none';
    } else {
      this.applyAutoSuggestionToMatchModal(false);
    }

    this._resetPreviewStage('正在讀取雲端原檔資料夾 [' + this.activeProductId + ']...');

    document.getElementById('match-modal-title').textContent = `形象網站圖庫與上架設定：[${product.id}] ${product.name}`;
    document.getElementById('match-status-text').textContent = '正在全域定位對應編號的雲端原檔資料夾...';
    document.getElementById('raw-img-search').value = '';
    this.renderSelectedQueue();
    document.getElementById('match-modal').classList.add('open');

    const listEl = document.getElementById('drive-raw-list');
    listEl.innerHTML = '讀取雲端資料夾 [' + AdminCore.escapeHtml(this.activeProductId) + '] 中...';

    try {
      const data = await AdminCore.apiPost('getRawImages', { productId: this.activeProductId });
      if (data.status !== 'success') {
        if (AdminCore.handleAuthFailure(data.message)) return;
        throw new Error(data.message);
      }

      this.matchedFolderName = data.matchedFolderName || '';
      this.rawDriveImages = data.images || [];

      if (existingCats.length === 0 && !this.webCatManuallyEdited && this.matchedFolderName) {
        this.applyAutoSuggestionToMatchModal(false);
      }

      if (Array.isArray(web.galleryIds) && web.galleryIds.length > 0) {
        web.galleryIds.forEach(fid => {
          const hit = this.rawDriveImages.find(img => img.id === fid);
          if (hit) {
            this.selectedQueue.push(hit);
          } else {
            this.selectedQueue.push({
              id: fid,
              name: '已綁定原圖 (' + fid.slice(0, 6) + '...)',
              folderName: this.activeProductId,
              isMatchedFolder: true,
              sizeKb: 0,
              thumbnail: '',
              previewUrl: '',
              ultraHdUrl: ''
            });
          }
        });
      }

      this.renderRawImageList();
      this.renderSelectedQueue();

      const firstToPreview = this.selectedQueue[0] || this.rawDriveImages[0];
      if (firstToPreview) {
        this.previewImageItem(firstToPreview);
      } else {
        this._resetPreviewStage('尚無原圖，請點上方「📤 上傳新原圖」');
      }

      document.getElementById('match-status-text').textContent = this.matchedFolderName
        ? `✅ 已定位原檔路徑《${this.matchedFolderName}》（共 ${this.rawDriveImages.length} 張）。勾選照片並確認單一主分類後，按右下角即可秒存上架。`
        : `原檔區尚無「${this.activeProductId}」資料夾 — 可直接點「📤 上傳新原圖」自動建立。`;
    } catch (err) {
      listEl.innerHTML = '<p style="color:#e74c3c; padding:12px;">讀取失敗：' + AdminCore.escapeHtml(err.message) + '</p>';
    }
  },

  _resetPreviewStage: function(hintText) {
    const imgEl = document.getElementById('preview-cdn-img');
    const emptyEl = document.getElementById('preview-empty-hint');
    const zoomHint = document.getElementById('canvas-zoom-hint');
    if (imgEl) {
      imgEl.style.display = 'none';
      imgEl.src = '';
    }
    if (emptyEl) {
      emptyEl.style.display = 'inline';
      emptyEl.textContent = hintText || '點選左側照片可即時預覽';
    }
    if (zoomHint) zoomHint.style.display = 'none';
  },

  previewImageItem: function(imgObj) {
    if (!imgObj) return;
    this.previewingFileId = imgObj.id;
    this.renderRawImageList();

    const imgEl = document.getElementById('preview-cdn-img');
    const emptyEl = document.getElementById('preview-empty-hint');
    const zoomHint = document.getElementById('canvas-zoom-hint');

    const previewSrc = AdminCore.sanitizeImageUrl(imgObj.previewUrl || imgObj.thumbnail || '');
    const ultraSrc = AdminCore.sanitizeImageUrl(imgObj.ultraHdUrl || previewSrc);

    if (!previewSrc) {
      this._resetPreviewStage('此張圖片預覽網址尚未同步，請重新開啟彈窗');
      return;
    }

    this.lastPreviewInfo = {
      fileName: imgObj.name,
      previewUrl: previewSrc,
      ultraHdUrl: ultraSrc
    };

    if (emptyEl) emptyEl.style.display = 'none';
    if (imgEl) {
      imgEl.src = previewSrc;
      imgEl.style.display = 'block';
    }
    if (zoomHint) zoomHint.style.display = 'inline-flex';
  },

  selectAllRawImages: function() {
    const matched = this.rawDriveImages.filter(img => img.isMatchedFolder);
    const pool = matched.length > 0 ? matched : this.rawDriveImages;
    pool.forEach(img => {
      if (!this.selectedQueue.some(q => q.id === img.id)) {
        this.selectedQueue.push(img);
      }
    });
    this.renderRawImageList();
    this.renderSelectedQueue();
    if (this.selectedQueue.length > 0 && !this.previewingFileId) {
      this.previewImageItem(this.selectedQueue[0]);
    }
  },

  clearAllRawImages: function() {
    this.selectedQueue = [];
    this.renderRawImageList();
    this.renderSelectedQueue();
  },

  toggleImageSelection: function(img) {
    const idx = this.selectedQueue.findIndex(q => q.id === img.id);
    if (idx === -1) {
      this.selectedQueue.push(img);
      this.previewImageItem(img);
    } else {
      this.selectedQueue.splice(idx, 1);
      this.renderRawImageList();
      this.renderSelectedQueue();
    }
  },

  renderRawImageList: function() {
    const listEl = document.getElementById('drive-raw-list');
    const kw = document.getElementById('raw-img-search').value.trim().toLowerCase();
    const esc = AdminCore.escapeHtml;

    const filtered = this.rawDriveImages.filter(img =>
      !kw || String(img.name).toLowerCase().includes(kw) || String(img.folderName || '').toLowerCase().includes(kw)
    );

    if (filtered.length === 0) {
      listEl.innerHTML = `<p style="padding:16px; color:#64748b; text-align:center;">尚無對應原圖 — 請點上方 <strong>「📤 上傳新原圖」</strong> 直接新增並建立 <strong>${esc(this.activeProductId)}</strong> 資料夾。</p>`;
      return;
    }

    listEl.innerHTML = '';
    filtered.forEach(img => {
      const queueIdx = this.selectedQueue.findIndex(q => q.id === img.id);
      const isChecked = queueIdx !== -1;
      const isPreviewing = this.previewingFileId === img.id;
      const sizeText = img.sizeKb >= 1024 ? (img.sizeKb / 1024).toFixed(1) + ' MB' : (img.sizeKb > 0 ? img.sizeKb + ' KB' : '已綁定');

      const safeThumb = AdminCore.sanitizeImageUrl(img.thumbnail);
      const thumbHtml = safeThumb
        ? `<img src="${esc(safeThumb)}" loading="lazy" alt="">`
        : '<div style="width:44px;height:44px;border-radius:4px;background:#e2e8f0;display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0;">🖼️</div>';

      const orderTag = isChecked
        ? (queueIdx === 0 ? '<span class="pill pill-cover" style="margin-left:6px;">★ 主圖</span>' : `<span class="pill pill-new" style="margin-left:6px;">#${queueIdx + 1}</span>`)
        : '';

      const item = document.createElement('div');
      item.className = 'drive-item' +
        (img.isMatchedFolder ? ' recommended' : '') +
        (isChecked ? ' checked-item' : '') +
        (isPreviewing ? ' previewing' : '');

      item.innerHTML = `
        <input type="checkbox" class="drive-item-check" ${isChecked ? 'checked' : ''} title="勾選採用此張原圖">
        ${thumbHtml}
        <div style="flex:1; min-width:0;">
          <div style="display:flex; align-items:center; flex-wrap:wrap;">
            <strong>${esc(img.name)}</strong>${orderTag}
          </div>
          <span style="font-size:11px; color:${img.isMatchedFolder ? '#a16207' : '#64748b'};">
            ${img.isMatchedFolder ? '📁 ' + esc(img.folderName) + ' ｜ ' : ''}${sizeText}
          </span>
        </div>
      `;

      const checkbox = item.querySelector('.drive-item-check');
      checkbox.addEventListener('click', e => {
        e.stopPropagation();
        this.toggleImageSelection(img);
      });
      item.addEventListener('click', () => this.previewImageItem(img));
      listEl.appendChild(item);
    });
  },

  renderSelectedQueue: function() {
    const listEl = document.getElementById('selected-queue-list');
    const countEl = document.getElementById('selected-queue-count');
    const saveBtn = document.getElementById('btn-upload-bind');
    const esc = AdminCore.escapeHtml;

    const total = this.selectedQueue.length;
    countEl.textContent = `已選 ${total} 張`;
    saveBtn.disabled = total === 0;
    saveBtn.textContent = total > 0
      ? `✅ 確認寫入形象網站庫（共 ${total} 張・第 1 張為主圖）`
      : '✅ 確認寫入形象網站呈現庫';

    if (total === 0) {
      listEl.innerHTML = '<div class="queue-empty" style="padding:28px 10px;">尚未勾選任何照片（請於左側打勾，第 1 張自動成為網站主圖）</div>';
      return;
    }

    listEl.innerHTML = '';
    this.selectedQueue.forEach((img, idx) => {
      const isCover = idx === 0;
      const safeThumb = AdminCore.sanitizeImageUrl(img.thumbnail);
      const thumbHtml = safeThumb
        ? `<img src="${esc(safeThumb)}" alt="">`
        : '<div style="width:36px;height:36px;border-radius:4px;background:#e2e8f0;display:flex;align-items:center;justify-content:center;">🖼️</div>';

      const row = document.createElement('div');
      row.className = 'queue-item' + (isCover ? ' is-cover' : '');
      row.innerHTML = `
        <span class="pill ${isCover ? 'pill-cover' : 'pill-off'}">${isCover ? '★ 主圖' : '#' + (idx + 1)}</span>
        ${thumbHtml}
        <div class="queue-item-info">
          <div class="queue-item-name">${esc(img.name)}</div>
          <div style="font-size:11px; color:#64748b;">原檔 ID 直連（零複製）</div>
        </div>
        <div class="queue-item-actions">
          ${!isCover ? '<button type="button" class="btn btn-warning btn-xs btn-set-cover">設為主圖</button>' : ''}
          <button type="button" class="btn btn-outline btn-xs btn-move-up" ${idx === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="btn btn-outline btn-xs btn-move-down" ${idx === total - 1 ? 'disabled' : ''}>↓</button>
          <button type="button" class="btn btn-danger btn-xs btn-remove-q">✕</button>
        </div>
      `;

      row.addEventListener('click', () => this.previewImageItem(img));
      const coverBtn = row.querySelector('.btn-set-cover');
      if (coverBtn) coverBtn.addEventListener('click', e => { e.stopPropagation(); this.setAsCover(idx); });
      row.querySelector('.btn-move-up').addEventListener('click', e => { e.stopPropagation(); this.moveQueueItem(idx, -1); });
      row.querySelector('.btn-move-down').addEventListener('click', e => { e.stopPropagation(); this.moveQueueItem(idx, 1); });
      row.querySelector('.btn-remove-q').addEventListener('click', e => {
        e.stopPropagation();
        this.selectedQueue.splice(idx, 1);
        this.renderRawImageList();
        this.renderSelectedQueue();
      });

      listEl.appendChild(row);
    });
  },

  setAsCover: function(idx) {
    if (idx <= 0 || idx >= this.selectedQueue.length) return;
    const [picked] = this.selectedQueue.splice(idx, 1);
    this.selectedQueue.unshift(picked);
    this.renderRawImageList();
    this.renderSelectedQueue();
    this.previewImageItem(picked);
  },

  moveQueueItem: function(idx, delta) {
    const target = idx + delta;
    if (target < 0 || target >= this.selectedQueue.length) return;
    const temp = this.selectedQueue[idx];
    this.selectedQueue[idx] = this.selectedQueue[target];
    this.selectedQueue[target] = temp;
    this.renderRawImageList();
    this.renderSelectedQueue();
  },

  confirmBindShowcase: async function() {
    if (this.selectedQueue.length === 0 || !this.activeProductId) return;

    const btn = document.getElementById('btn-upload-bind');
    const statusEl = document.getElementById('match-status-text');
    btn.disabled = true;
    statusEl.textContent = '⚡ 正在將原圖 File ID、主分類與商品資訊寫入形象網站庫...';

    try {
      const galleryIds = this.selectedQueue.map(img => img.id);
      const selectedCats = this.readSelectedCategoriesFromBox('web-multi-cat-box');
      const infoEl = document.getElementById('web-inp-product-info');

      const res = await AdminCore.apiPost('bindWebsiteShowcase', {
        productId: this.activeProductId,
        status: document.getElementById('web-inp-status').value,
        sortOrder: document.getElementById('web-inp-sort').value,
        categories: selectedCats,
        mainCategory: selectedCats.length > 0 ? selectedCats[0].main : '',
        subCategory: selectedCats.length > 0 ? selectedCats[0].sub : '',
        category: this.formatCategoriesDisplay(selectedCats),
        price: document.getElementById('web-inp-price').value.trim(),
        title: document.getElementById('web-inp-title').value.trim(),
        description: document.getElementById('web-inp-desc').value.trim(),
        productInfo: infoEl ? infoEl.value.trim() : '',
        coverId: galleryIds[0],
        galleryIds: galleryIds
      });

      if (res.status !== 'success') {
        if (AdminCore.handleAuthFailure(res.message)) return;
        throw new Error(res.message);
      }

      alert('✅ ' + res.message);
      this.closeMatchModal();
      AdminCore.loadDashboard();
    } catch (err) {
      statusEl.textContent = '❌ 寫入失敗：' + err.message;
      btn.disabled = false;
    }
  },

  closeMatchModal: function() {
    this.closeHdLightbox();
    this.activeMatchProduct = null;
    document.getElementById('match-modal').classList.remove('open');
  }
});
