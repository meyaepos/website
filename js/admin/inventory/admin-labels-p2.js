// =========================================================================
// 檔案路徑：GitHub / js/admin/inventory/admin-labels-p2.js
// AdminLabels — 模組拆分檔 Part 2/4 (admin-labels-p2.js)
// 載入順序無關：自動合併至 window.AdminLabels
// 2026-12-29 升級：新增標籤機校準與版型參數「預設鎖定／手動解鎖」防誤觸機制
// =========================================================================
window.AdminLabels = Object.assign(window.AdminLabels || {}, {
  calibrationLocked: true,

  applyCalibrationLockState: function() {
    const locked = this.calibrationLocked !== false;
    const panel = document.getElementById('label-calibration-panel');
    const lockBtn = document.getElementById('btn-toggle-label-cfg-lock');
    const saveBtn = document.getElementById('btn-save-label-cfg');

    if (panel) {
      panel.classList.toggle('label-cal-locked', locked);
      panel.querySelectorAll('input, select, textarea, button').forEach(el => {
        el.disabled = locked;
      });
    }
    if (saveBtn) {
      saveBtn.disabled = locked;
    }
    if (lockBtn) {
      lockBtn.textContent = locked ? '🔒 已鎖定（點此解鎖調整）' : '🔓 已解鎖（點此重新鎖定）';
      lockBtn.classList.toggle('btn-warning', locked);
      lockBtn.classList.toggle('btn-outline', !locked);
    }
  },

  toggleCalibrationLock: function() {
    if (this.calibrationLocked !== false) {
      const ok = confirm('🔓 確定要解鎖「標籤機校準與版型設定」嗎？\n調整完成並儲存後，系統將自動重新鎖定以防日常誤觸。');
      if (!ok) return;
      this.calibrationLocked = false;
    } else {
      this.calibrationLocked = true;
    }
    this.applyCalibrationLockState();
  },

  bindEvents: function() {
    const fieldIds = [
      'lbl-printer-type', 'lbl-layout-mode', 'lbl-width', 'lbl-top-blank',
      'lbl-print-height', 'lbl-cut-gap', 'lbl-qr-size', 'lbl-code-font',
      'lbl-meta-font', 'lbl-cols', 'lbl-col-gap', 'lbl-row-gap',
      'lbl-offset-x', 'lbl-offset-y',
      'lbl-show-category', 'lbl-show-name', 'lbl-show-price'
    ];
    fieldIds.forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('input', () => {
          if (this.calibrationLocked !== false) return;
          this.readSettingsFromForm();
        });
        el.addEventListener('change', () => {
          if (this.calibrationLocked !== false) return;
          this.readSettingsFromForm();
        });
      }
    });

    const lockBtn = document.getElementById('btn-toggle-label-cfg-lock');
    if (lockBtn) {
      lockBtn.addEventListener('click', () => this.toggleCalibrationLock());
    }

    const saveCfgBtn = document.getElementById('btn-save-label-cfg');
    if (saveCfgBtn) {
      saveCfgBtn.addEventListener('click', async () => {
        if (this.calibrationLocked !== false) return;
        await this.saveCalibrationConfig();
        this.calibrationLocked = true;
        this.applyCalibrationLockState();
      });
    }

    // 預設啟動即鎖定校準表單，避免滑動或點擊誤改尺寸參數
    this.applyCalibrationLockState();

    // 搜尋與勾選入庫區（支援直接掃描 QR Code 立即帶出）
    const searchInput = document.getElementById('lbl-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', () => this.renderSearchList());
      searchInput.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const norm = this.normalizeScanCode(searchInput.value);
          if (norm) {
            searchInput.value = norm;
            this.renderSearchList();
          }
        }
      });
    }

    const chkSearchAll = document.getElementById('chk-search-all');
    if (chkSearchAll) chkSearchAll.addEventListener('change', e => this.toggleAllSearchCheckboxes(e.target.checked));

    const batchAddBtn = document.getElementById('btn-batch-add-picked');
    if (batchAddBtn) batchAddBtn.addEventListener('click', () => this.batchAddCheckedToDb());

    const addDropBtn = document.getElementById('btn-add-label-item');
    if (addDropBtn) addDropBtn.addEventListener('click', () => this.addDropdownProductToDb());

    // 雲端待印資料庫控制鈕
    const refreshBtn = document.getElementById('btn-refresh-label-db');
    if (refreshBtn) refreshBtn.addEventListener('click', () => this.refreshQueueFromServer());

    const chkQueueAll = document.getElementById('chk-queue-all');
    if (chkQueueAll) chkQueueAll.addEventListener('change', e => this.toggleAllQueueCheckboxes(e.target.checked));

    const batchDelBtn = document.getElementById('btn-batch-del-queue');
    if (batchDelBtn) batchDelBtn.addEventListener('click', () => this.deleteCheckedQueueItems());

    const clearAllBtn = document.getElementById('btn-clear-label-queue');
    if (clearAllBtn) clearAllBtn.addEventListener('click', () => this.clearAllQueueItems());

    const printSelBtn = document.getElementById('btn-print-selected-labels');
    if (printSelBtn) printSelBtn.addEventListener('click', () => this.executeVectorPrint(true));

    const printAllBtn = document.getElementById('btn-print-labels');
    if (printAllBtn) printAllBtn.addEventListener('click', () => this.executeVectorPrint(false));
  },

  // ================= 1. 同步設定、商品清單與雲端待印資料庫 =================

  syncData: function(configObj, labelQueueItems, dbSource) {
    if (configObj && configObj.label_config) {
      try {
        const parsed = typeof configObj.label_config === 'string'
          ? JSON.parse(configObj.label_config)
          : configObj.label_config;
        if (parsed && Number(parsed.version) >= this.SCHEMA_VERSION) {
          this.settings = { ...this.settings, ...parsed };
        }
      } catch (_) {}
    }

    this.printQueue = Array.isArray(labelQueueItems) ? labelQueueItems : [];
    this.dbSourceLabel = dbSource || '';
    this.queueCheckedSet.clear();

    this.syncFormFromSettings();
    this.applyCalibrationLockState();
    this.populateBackupDropdown();
    this.renderSearchList();
    this.renderQueue();
    this.renderLivePreview();
  },

  applyQueueResponse: function(queueData) {
    this.printQueue = (queueData && Array.isArray(queueData.items)) ? queueData.items : [];
    if (queueData && queueData.dbSource) this.dbSourceLabel = queueData.dbSource;

    const validIds = new Set(this.printQueue.map(x => x.id));
    Array.from(this.queueCheckedSet).forEach(id => {
      if (!validIds.has(id)) this.queueCheckedSet.delete(id);
    });

    this.renderSearchList();
    this.renderQueue();
  },

  refreshQueueFromServer: async function() {
    const btn = document.getElementById('btn-refresh-label-db');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ 同步中...';
    }
    try {
      const json = await AdminCore.apiPost('getLabelQueue');
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      this.applyQueueResponse(json.data);
      if (json.data && json.data.prunedCount > 0) {
        alert(`已自動清除 ${json.data.prunedCount} 筆超過 14 天的過期標籤紀錄。`);
      }
    } catch (err) {
      alert('同步待印資料庫失敗：' + err.message);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '🔄 重新整理';
      }
    }
  },

  // ================= 2. 關鍵字／QR 掃碼即時搜尋與勾選入庫 =================

  getFilteredSearchProducts: function() {
    const rawKw = (document.getElementById('lbl-search-input').value || '').trim();
    const kw = rawKw.toLowerCase();
    const kwNorm = this.normalizeScanCode(rawKw).toLowerCase();

    const list = (AdminState.products || []).filter(p => {
      if (!kw) return true;
      const idLower = String(p.id || '').toLowerCase();
      const idNorm = this.normalizeScanCode(p.id).toLowerCase();
      const catTag = this.getCategoryShortTag(p).toLowerCase();
      return idLower.includes(kw) ||
        (kwNorm && idNorm.includes(kwNorm)) ||
        String(p.name || '').toLowerCase().includes(kw) ||
        catTag.includes(kw) ||
        String(p['條碼'] || '').toLowerCase().includes(kw) ||
        String(p['國際條碼'] || '').toLowerCase().includes(kw);
    });
    return { total: list.length, visible: list.slice(0, this.MAX_SEARCH_DISPLAY) };
  },

  renderSearchList: function() {
    const tbody = document.getElementById('lbl-search-tbody');
    const countEl = document.getElementById('lbl-search-count');
    if (!tbody) return;

    const { total, visible } = this.getFilteredSearchProducts();
    if (countEl) {
      countEl.textContent = total > visible.length
        ? `符合 ${total} 筆（顯示前 ${visible.length} 筆，可輸入編號／品名或掃描 QR 縮小範圍）`
        : `符合 ${total} 筆`;
    }

    const inDbIds = new Set(this.printQueue.map(q => q.id));
    tbody.textContent = '';

    if (visible.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'empty-cell';
      td.textContent = '找不到符合關鍵字或編號的商品';
      tr.appendChild(td);
      tbody.appendChild(tr);
      const chkAll = document.getElementById('chk-search-all');
      if (chkAll) chkAll.checked = false;
      this.updateBatchAddButton();
      return;
    }

    let visibleCheckedCount = 0;

    visible.forEach(p => {
      const pid = String(p.id);
      const isChecked = Object.prototype.hasOwnProperty.call(this.searchCheckedMap, pid);
      if (isChecked) visibleCheckedCount++;
      const qtyVal = isChecked ? this.searchCheckedMap[pid] : 1;
      const alreadyInDb = inDbIds.has(pid);
      const catTag = this.getCategoryShortTag(p);

      const tr = document.createElement('tr');
      if (alreadyInDb) tr.className = 'lbl-row-in-db';

      const tdChk = document.createElement('td');
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.className = 'lbl-checkbox chk-s-row';
      chk.checked = isChecked;
      tdChk.appendChild(chk);

      const tdId = document.createElement('td');
      const strongId = document.createElement('strong');
      strongId.textContent = this.normalizeScanCode(pid);
      tdId.appendChild(strongId);
      if (catTag) {
        const catPill = document.createElement('span');
        catPill.className = 'pill pill-new';
        catPill.style.cssText = 'margin-left:4px; font-size:10.5px;';
        catPill.textContent = catTag;
        tdId.appendChild(catPill);
      }
      if (alreadyInDb) {
        const dbPill = document.createElement('span');
        dbPill.className = 'pill pill-ok';
        dbPill.style.cssText = 'margin-left:4px; font-size:10.5px;';
        dbPill.textContent = '已在庫中';
        tdId.appendChild(dbPill);
      }

      const tdName = document.createElement('td');
      tdName.textContent = String(p.name || '');

      const tdPrice = document.createElement('td');
      const priceNum = Number(p.price || 0);
      tdPrice.textContent = priceNum > 0 ? 'NT$ ' + priceNum.toLocaleString() : '—';

      const tdQty = document.createElement('td');
      const qtyInput = document.createElement('input');
      qtyInput.type = 'number';
      qtyInput.min = '1';
      qtyInput.max = '500';
      qtyInput.className = 'input-ctrl inp-s-qty';
      qtyInput.style.width = '68px';
      qtyInput.value = String(qtyVal);
      tdQty.appendChild(qtyInput);

      const tdAct = document.createElement('td');
      tdAct.style.whiteSpace = 'nowrap';

      const btnDirect = document.createElement('button');
      btnDirect.type = 'button';
      btnDirect.className = 'btn btn-primary btn-xs';
      btnDirect.textContent = '＋直接入庫';
      btnDirect.style.marginRight = '4px';

      const btnPrev = document.createElement('button');
      btnPrev.type = 'button';
      btnPrev.className = 'btn btn-outline btn-xs';
      btnPrev.textContent = '預覽 QR';

      tdAct.appendChild(btnDirect);
      tdAct.appendChild(btnPrev);

      chk.addEventListener('change', () => {
        if (chk.checked) {
          this.searchCheckedMap[pid] = Math.max(1, parseInt(qtyInput.value, 10) || 1);
        } else {
          delete this.searchCheckedMap[pid];
        }
        this.updateBatchAddButton();
      });

      qtyInput.addEventListener('change', () => {
        const v = Math.max(1, Math.min(500, parseInt(qtyInput.value, 10) || 1));
        qtyInput.value = String(v);
        if (chk.checked) this.searchCheckedMap[pid] = v;
      });

      btnDirect.addEventListener('click', () => {
        const qty = Math.max(1, Math.min(500, parseInt(qtyInput.value, 10) || 1));
        this.pushItemsToCloudDb([{ id: pid, name: String(p.name || ''), price: priceNum, qty: qty }]);
      });

      btnPrev.addEventListener('click', () => this.renderLivePreview(p));

      tr.appendChild(tdChk);
      tr.appendChild(tdId);
      tr.appendChild(tdName);
      tr.appendChild(tdPrice);
      tr.appendChild(tdQty);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });

    const chkAll = document.getElementById('chk-search-all');
    if (chkAll) chkAll.checked = visible.length > 0 && visibleCheckedCount === visible.length;
    this.updateBatchAddButton();
  },

  toggleAllSearchCheckboxes: function(checked) {
    const { visible } = this.getFilteredSearchProducts();
    visible.forEach(p => {
      const pid = String(p.id);
      if (checked) {
        if (!this.searchCheckedMap[pid]) this.searchCheckedMap[pid] = 1;
      } else {
        delete this.searchCheckedMap[pid];
      }
    });
    this.renderSearchList();
  },

  updateBatchAddButton: function() {
    const count = Object.keys(this.searchCheckedMap).length;
    const btn = document.getElementById('btn-batch-add-picked');
    if (!btn) return;
    btn.disabled = count === 0;
    btn.textContent = `✅ 將已勾選 (${count}) 筆寫入待印資料庫`;
  },

  batchAddCheckedToDb: async function() {
    const ids = Object.keys(this.searchCheckedMap);
    if (ids.length === 0) return;

    const payloadItems = ids.map(pid => {
      const p = (AdminState.products || []).find(x => String(x.id) === pid);
      return {
        id: pid,
        name: p ? String(p.name || '') : '',
        price: p ? Number(p.price || 0) : 0,
        qty: this.searchCheckedMap[pid] || 1
      };
    });

    const ok = await this.pushItemsToCloudDb(payloadItems);
    if (ok) {
      this.searchCheckedMap = {};
      this.renderSearchList();
    }
  },

  populateBackupDropdown: function() {
    const sel = document.getElementById('lbl-product-select');
    if (!sel) return;
    sel.textContent = '';
    const defOpt = document.createElement('option');
    defOpt.value = '';
    defOpt.textContent = '-- 請選擇要印二維碼標籤的商品 --';
    sel.appendChild(defOpt);

    (AdminState.products || []).slice(0, 800).forEach(p => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = `[${p.id}] ${p.name} (NT$${Number(p.price || 0).toLocaleString()})`;
      sel.appendChild(opt);
    });
  },

  addDropdownProductToDb: function() {
    const prodId = document.getElementById('lbl-product-select').value;
    const qty = Math.max(1, Math.min(500, parseInt(document.getElementById('lbl-qty-input').value, 10) || 1));
    if (!prodId) return alert('請先選擇一件商品');
    const p = (AdminState.products || []).find(x => String(x.id) === String(prodId));
    if (!p) return;
    this.pushItemsToCloudDb([{ id: String(p.id), name: String(p.name || ''), price: Number(p.price || 0), qty: qty }]);
  },

  pushItemsToCloudDb: async function(items) {
    const batchBtn = document.getElementById('btn-batch-add-picked');
    const prevText = batchBtn ? batchBtn.textContent : '';
    if (batchBtn) {
      batchBtn.disabled = true;
      batchBtn.textContent = '⏳ 寫入雲端資料庫中...';
    }

    try {
      const json = await AdminCore.apiPost('addLabelQueueItems', { items: items });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return false;
        throw new Error(json.message);
      }
      this.applyQueueResponse(json.data);
      if (items[0]) this.renderLivePreview(items[0]);
      return true;
    } catch (err) {
      alert('❌ 寫入待印資料庫失敗：' + err.message);
      return false;
    } finally {
      if (batchBtn) batchBtn.textContent = prevText;
      this.updateBatchAddButton();
    }
  }
});
