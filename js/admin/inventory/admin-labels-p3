// =========================================================================
// AdminLabels — 模組拆分檔 Part 3/4 (admin-labels-p3.js)
// 載入順序無關：自動合併至 window.AdminLabels
// =========================================================================
window.AdminLabels = Object.assign(window.AdminLabels || {}, {
  renderQueue: function() {
    const tbody = document.getElementById('lbl-queue-tbody');
    const noteEl = document.getElementById('lbl-db-source-note');
    const navBadge = document.getElementById('nav-label-badge');
    if (!tbody) return;

    if (noteEl) {
      noteEl.textContent = this.dbSourceLabel
        ? `🗄️ 儲存位置：${this.dbSourceLabel} ➔ 分頁《標籤待印清單》｜滿 14 天自動清除`
        : '🗄️ 雲端試算表永久保存｜滿 14 天自動清除';
    }

    if (navBadge) {
      navBadge.textContent = this.printQueue.length;
      navBadge.style.display = this.printQueue.length > 0 ? 'inline-block' : 'none';
    }

    tbody.textContent = '';

    if (this.printQueue.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.className = 'empty-cell';
      td.textContent = '雲端待印資料庫目前為空（請於上方搜尋並點選入庫）';
      tr.appendChild(td);
      tbody.appendChild(tr);
      const chkAll = document.getElementById('chk-queue-all');
      if (chkAll) chkAll.checked = false;
      this.updateQueueActionButtons();
      return;
    }

    this.printQueue.forEach(item => {
      const isChecked = this.queueCheckedSet.has(item.id);
      const daysClass = item.daysLeft <= 3 ? 'pill-wait' : 'pill-off';
      const catTag = this.getCategoryShortTag(item.id);

      const tr = document.createElement('tr');

      const tdChk = document.createElement('td');
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.className = 'lbl-checkbox chk-q-row';
      chk.checked = isChecked;
      tdChk.appendChild(chk);

      const tdId = document.createElement('td');
      const strongId = document.createElement('strong');
      strongId.textContent = this.normalizeScanCode(item.id);
      tdId.appendChild(strongId);
      if (catTag) {
        const catSpan = document.createElement('span');
        catSpan.className = 'pill pill-new';
        catSpan.style.cssText = 'margin-left:4px; font-size:10.5px;';
        catSpan.textContent = catTag;
        tdId.appendChild(catSpan);
      }

      const tdName = document.createElement('td');
      tdName.textContent = String(item.name || '');

      const tdPrice = document.createElement('td');
      const pNum = Number(item.price || 0);
      tdPrice.textContent = pNum > 0 ? 'NT$ ' + pNum.toLocaleString() : '—';

      const tdQty = document.createElement('td');
      const qtyInp = document.createElement('input');
      qtyInp.type = 'number';
      qtyInp.min = '1';
      qtyInp.max = '500';
      qtyInp.className = 'input-ctrl lbl-qty-edit';
      qtyInp.style.width = '74px';
      qtyInp.value = String(item.qty);
      tdQty.appendChild(qtyInp);

      const tdExp = document.createElement('td');
      const expPill = document.createElement('span');
      expPill.className = 'pill ' + daysClass;
      expPill.textContent = `剩 ${item.daysLeft || 14} 天`;
      const expSub = document.createElement('div');
      expSub.style.cssText = 'font-size:11px; color:#94a3b8; margin-top:2px;';
      expSub.textContent = `到期：${item.expireDate || ''}`;
      tdExp.appendChild(expPill);
      tdExp.appendChild(expSub);

      const tdAct = document.createElement('td');
      tdAct.style.whiteSpace = 'nowrap';
      const btnPrev = document.createElement('button');
      btnPrev.type = 'button';
      btnPrev.className = 'btn btn-outline btn-xs';
      btnPrev.textContent = '預覽';
      btnPrev.style.marginRight = '4px';

      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'btn btn-danger btn-xs';
      btnDel.textContent = '刪除';

      tdAct.appendChild(btnPrev);
      tdAct.appendChild(btnDel);

      chk.addEventListener('change', e => {
        if (e.target.checked) this.queueCheckedSet.add(item.id);
        else this.queueCheckedSet.delete(item.id);
        this.updateQueueActionButtons();
      });

      qtyInp.addEventListener('change', async e => {
        const newQty = Math.max(1, Math.min(500, parseInt(e.target.value, 10) || 1));
        e.target.value = String(newQty);
        await this.updateCloudItemQty(item.id, newQty);
      });

      btnPrev.addEventListener('click', () => this.renderLivePreview(item));
      btnDel.addEventListener('click', () => this.deleteItemsFromCloudDb([item.id], false));

      tr.appendChild(tdChk);
      tr.appendChild(tdId);
      tr.appendChild(tdName);
      tr.appendChild(tdPrice);
      tr.appendChild(tdQty);
      tr.appendChild(tdExp);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });

    const chkAll = document.getElementById('chk-queue-all');
    if (chkAll) chkAll.checked = this.printQueue.length > 0 && this.queueCheckedSet.size === this.printQueue.length;
    this.updateQueueActionButtons();
  },

  toggleAllQueueCheckboxes: function(checked) {
    this.queueCheckedSet.clear();
    if (checked) {
      this.printQueue.forEach(item => this.queueCheckedSet.add(item.id));
    }
    this.renderQueue();
  },

  updateQueueActionButtons: function() {
    const checkedCount = this.queueCheckedSet.size;
    const checkedTags = this.printQueue
      .filter(it => this.queueCheckedSet.has(it.id))
      .reduce((sum, it) => sum + it.qty, 0);
    const totalTags = this.printQueue.reduce((sum, it) => sum + it.qty, 0);

    const delBtn = document.getElementById('btn-batch-del-queue');
    if (delBtn) {
      delBtn.disabled = checkedCount === 0;
      delBtn.textContent = `🗑️ 批量刪除已勾選 (${checkedCount})`;
    }

    const printSelBtn = document.getElementById('btn-print-selected-labels');
    if (printSelBtn) {
      printSelBtn.disabled = checkedCount === 0;
      printSelBtn.textContent = checkedCount > 0 ? `🖨️ 列印已勾選 (${checkedTags}張)` : '🖨️ 列印已勾選';
    }

    const printAllBtn = document.getElementById('btn-print-labels');
    if (printAllBtn) {
      printAllBtn.disabled = totalTags === 0;
      printAllBtn.textContent = totalTags > 0 ? `🖨️ 列印全部 (${totalTags}張)` : '🖨️ 列印全部';
    }
  },

  updateCloudItemQty: async function(productId, newQty) {
    try {
      const json = await AdminCore.apiPost('updateLabelQueueQty', { productId: productId, qty: newQty });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      this.applyQueueResponse(json.data);
    } catch (err) {
      alert('更新張數失敗：' + err.message);
    }
  },

  deleteCheckedQueueItems: function() {
    const ids = Array.from(this.queueCheckedSet);
    if (ids.length === 0) return;
    if (!confirm(`確定要從雲端待印資料庫批量刪除已勾選的 ${ids.length} 筆商品嗎？`)) return;
    this.deleteItemsFromCloudDb(ids, false);
  },

  clearAllQueueItems: function() {
    if (this.printQueue.length === 0) return;
    if (!confirm(`確定要清空雲端待印資料庫內的全部 ${this.printQueue.length} 筆商品嗎？`)) return;
    this.deleteItemsFromCloudDb([], true);
  },

  deleteItemsFromCloudDb: async function(ids, clearAll) {
    try {
      const json = await AdminCore.apiPost('deleteLabelQueueItems', { ids: ids, clearAll: clearAll });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      this.applyQueueResponse(json.data);
    } catch (err) {
      alert('刪除失敗：' + err.message);
    }
  },

  // ================= 4. 彈性貼紙參數同步、向量 SVG 二維碼建構與精準列印 =================

  syncFormFromSettings: function() {
    const s = this.settings;
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    const setChk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = Boolean(v); };

    setVal('lbl-printer-type', s.printerType);
    setVal('lbl-layout-mode', s.layoutMode);
    setVal('lbl-width', s.widthMm);
    setVal('lbl-top-blank', s.topBlankMm);
    setVal('lbl-print-height', s.printHeightMm);
    setVal('lbl-cut-gap', s.cutGapMm);
    setVal('lbl-qr-size', s.qrSizeMm);
    setVal('lbl-code-font', s.codeFontSizePt);
    setVal('lbl-meta-font', s.metaFontSizePt);
    setVal('lbl-cols', s.cols);
    setVal('lbl-col-gap', s.colGapMm);
    setVal('lbl-row-gap', s.rowGapMm);
    setVal('lbl-offset-x', s.offsetXMm);
    setVal('lbl-offset-y', s.offsetYMm);
    setChk('lbl-show-category', s.showCategory);
    setChk('lbl-show-name', s.showName);
    setChk('lbl-show-price', s.showPrice);

    // 單面全版模式時停用上半空白與中線欄位提示使用者
    const isSingle = s.layoutMode === 'full_single';
    const topEl = document.getElementById('lbl-top-blank');
    const gapEl = document.getElementById('lbl-cut-gap');
    if (topEl) topEl.disabled = isSingle;
    if (gapEl) gapEl.disabled = isSingle;
  },

  readSettingsFromForm: function() {
    const getNum = (id, min, max, def) => {
      const el = document.getElementById(id);
      return this._clamp(el ? parseFloat(el.value) : NaN, min, max, def);
    };
    const getStr = (id, def) => {
      const el = document.getElementById(id);
      return el ? el.value : def;
    };
    const getChk = (id, def) => {
      const el = document.getElementById(id);
      return el ? Boolean(el.checked) : def;
    };

    const layoutMode = getStr('lbl-layout-mode', 'bottom_only');
    const widthMm = getNum('lbl-width', 20, 120, 40);
    const printHeightMm = getNum('lbl-print-height', 12, 100, 45);
    const maxQr = Math.max(10, Math.min(widthMm - 4, printHeightMm - 6));

    this.settings = {
      version: this.SCHEMA_VERSION,
      printerType: getStr('lbl-printer-type', 'roll'),
      layoutMode: layoutMode,
      widthMm: widthMm,
      topBlankMm: layoutMode === 'full_single' ? 0 : getNum('lbl-top-blank', 0, 100, 45),
      printHeightMm: printHeightMm,
      cutGapMm: layoutMode === 'full_single' ? 0 : getNum('lbl-cut-gap', 0, 20, 2),
      qrSizeMm: getNum('lbl-qr-size', 10, maxQr, Math.min(24, maxQr)),
      codeFontSizePt: getNum('lbl-code-font', 6, 16, 10),
      metaFontSizePt: getNum('lbl-meta-font', 5, 14, 7.5),
      cols: Math.round(getNum('lbl-cols', 1, 10, 1)),
      colGapMm: getNum('lbl-col-gap', 0, 30, 2),
      rowGapMm: getNum('lbl-row-gap', 0, 30, 2),
      offsetXMm: getNum('lbl-offset-x', -20, 30, 0),
      offsetYMm: getNum('lbl-offset-y', -20, 30, 0),
      showCategory: getChk('lbl-show-category', true),
      showName: getChk('lbl-show-name', true),
      showPrice: getChk('lbl-show-price', true)
    };

    const topEl = document.getElementById('lbl-top-blank');
    const gapEl = document.getElementById('lbl-cut-gap');
    if (topEl) topEl.disabled = layoutMode === 'full_single';
    if (gapEl) gapEl.disabled = layoutMode === 'full_single';

    this.renderLivePreview();
  },

  saveCalibrationConfig: async function() {
    this.readSettingsFromForm();
    const btn = document.getElementById('btn-save-label-cfg');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ 儲存中...';
    }

    try {
      const json = await AdminCore.apiPost('saveWebsiteConfig', {
        config: { label_config: JSON.stringify(this.settings) }
      });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      alert('✅ 純二維碼標籤尺寸與版型設定已儲存至雲端資料庫！');
    } catch (err) {
      alert('❌ 儲存失敗：' + err.message);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '💾 儲存標籤機校準設定';
      }
    }
  },

  /**
   * 純 DOM 向量 SVG QR Code 生成器（使用 qrcode-generator 產生單一 crispEdges 路徑，零模糊且防 XSS）
   */
  _createQrSvgElement: function(rawCode, sizeMm) {
    const safeCode = this.normalizeScanCode(rawCode) || 'MEYA001';
    const svgNS = 'http://www.w3.org/2000/svg';

    if (typeof window.qrcode !== 'function') {
      const fallback = document.createElement('div');
      fallback.style.cssText = `width:${sizeMm}mm; height:${sizeMm}mm; border:1px dashed #94a3b8; display:flex; align-items:center; justify-content:center; font-size:9px; color:#64748b;`;
      fallback.textContent = 'QR 引擎載入中';
      return fallback;
    }

    try {
      const qr = window.qrcode(0, 'M');
      const isAlphaNum = /^[0-9A-Z $%*+\-./:]+$/.test(safeCode);
      qr.addData(safeCode, isAlphaNum ? 'Alphanumeric' : 'Byte');
      qr.make();

      const count = qr.getModuleCount();
      const quiet = 2;
      const total = count + quiet * 2;

      const svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('viewBox', `0 0 ${total} ${total}`);
      svg.setAttribute('width', `${sizeMm}mm`);
      svg.setAttribute('height', `${sizeMm}mm`);
      svg.setAttribute('shape-rendering', 'crispEdges');
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', 'QR ' + safeCode);

      const bg = document.createElementNS(svgNS, 'rect');
      bg.setAttribute('width', String(total));
      bg.setAttribute('height', String(total));
      bg.setAttribute('fill', '#ffffff');
      svg.appendChild(bg);

      const dParts = [];
      for (let r = 0; r < count; r++) {
        for (let c = 0; c < count; c++) {
          if (qr.isDark(r, c)) {
            dParts.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
          }
        }
      }

      const path = document.createElementNS(svgNS, 'path');
      path.setAttribute('d', dParts.join(''));
      path.setAttribute('fill', '#000000');
      svg.appendChild(path);
      return svg;
    } catch (_) {
      const errBox = document.createElement('div');
      errBox.style.cssText = `width:${sizeMm}mm; height:${sizeMm}mm; border:1px solid #ef4444; font-size:8px; display:flex; align-items:center; justify-content:center;`;
      errBox.textContent = '編碼異常';
      return errBox;
    }
  },

  /**
   * 依目前版型建構單張貼紙 DOM（預覽與實際列印共用同一份幾何排版，所見即所得）
   */
});
