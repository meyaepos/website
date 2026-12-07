/**
 * 檔案路徑：/js/admin/inventory/admin-labels.js
 * 模組：進銷存系統 — 純二維碼 (QR Code) 彈性標籤機對標、搜尋入庫、14 天雲端待印與向量列印引擎
 *
 * 內建第一階段基礎資安防護：
 * 1. 全程採用純 DOM (createElement / createElementNS + textContent) 建構清單、預覽與向量 QR SVG，零未消毒 innerHTML 防 XSS
 * 2. 所有讀取與寫入 API 一律透過 AdminCore.apiPost 安全通道傳送，前端零硬編碼密鑰或資料庫 ID
 * 3. QR 編碼與搜尋輸入自動執行 NFKC 正規化並強制轉大寫純英數，防範中文輸入法與異常控制字元干擾
 */
window.AdminLabels = {
  SCHEMA_VERSION: 2,
  MAX_SEARCH_DISPLAY: 25,
  MAX_PRINT_CONFIRM_TAGS: 300,

  // 3 組內建常用貼紙版型（隨時可一鍵切換並再微調每項毫米參數）
  PRESETS: {
    bottom_40x45: {
      label: '📌 本批預切貼紙（上半空白 ＋ 下半 40×45mm QR）',
      settings: {
        version: 2,
        printerType: 'roll',
        layoutMode: 'bottom_only',
        widthMm: 40,
        topBlankMm: 45,
        printHeightMm: 45,
        cutGapMm: 2,
        cols: 1,
        colGapMm: 2,
        rowGapMm: 2,
        offsetXMm: 0,
        offsetYMm: 0,
        qrSizeMm: 24,
        codeFontSizePt: 10,
        metaFontSizePt: 7.5,
        showCategory: true,
        showName: true,
        showPrice: true
      }
    },
    single_40x30: {
      label: '🏷️ 單面全版 QR 貼紙（40×30mm・無空白區）',
      settings: {
        version: 2,
        printerType: 'roll',
        layoutMode: 'full_single',
        widthMm: 40,
        topBlankMm: 0,
        printHeightMm: 30,
        cutGapMm: 0,
        cols: 1,
        colGapMm: 2,
        rowGapMm: 2,
        offsetXMm: 0,
        offsetYMm: 0,
        qrSizeMm: 16,
        codeFontSizePt: 8.5,
        metaFontSizePt: 6.5,
        showCategory: true,
        showName: true,
        showPrice: true
      }
    },
    dual_40x50: {
      label: '🔁 上下雙面折疊貼紙（上 QR ＋ 下品名售價）',
      settings: {
        version: 2,
        printerType: 'roll',
        layoutMode: 'split_dual',
        widthMm: 40,
        topBlankMm: 25,
        printHeightMm: 25,
        cutGapMm: 2,
        cols: 1,
        colGapMm: 2,
        rowGapMm: 2,
        offsetXMm: 0,
        offsetYMm: 0,
        qrSizeMm: 15,
        codeFontSizePt: 8,
        metaFontSizePt: 7,
        showCategory: true,
        showName: true,
        showPrice: true
      }
    }
  },

  settings: {
    version: 2,
    printerType: 'roll',        // 'roll' | 'a4'
    layoutMode: 'bottom_only',  // 'bottom_only'（上半空白/下半列印）| 'full_single'（單面全版）| 'split_dual'（上下雙面）
    widthMm: 40,                // 貼紙寬度 4.0 公分
    topBlankMm: 45,             // 上半部空白保留區高度（可依實際總高自由調整）
    printHeightMm: 45,          // 下半部真實列印區高度 4.5 公分
    cutGapMm: 2,                // 中線預切安全留白
    cols: 1,
    colGapMm: 2,
    rowGapMm: 2,
    offsetXMm: 0,
    offsetYMm: 0,
    qrSizeMm: 24,               // QR Code 主體邊長 (mm)
    codeFontSizePt: 10,         // 下方人眼辨識編號字級 (pt)
    metaFontSizePt: 7.5,        // 類別 / 品名 / 售價字級 (pt)
    showCategory: true,         // 顯示類別簡稱協助人員秒辨商品類型
    showName: true,             // 顯示商品名稱
    showPrice: true             // 顯示售價（售價為 0 自動隱藏）
  },

  printQueue: [],
  dbSourceLabel: '',
  searchCheckedMap: {},
  queueCheckedSet: new Set(),

  init: function() {
    this._ensureInjectedStyles();
    this._renderCalibrationFormUi();
    this.bindEvents();
    this.syncFormFromSettings();
    this.renderLivePreview();
    this.renderQueue();
  },

  // ================= 0. 掃碼正規化、類別簡稱解析與安全樣式注入 =================

  /**
   * 統一轉為「大寫英文 ＋ 數字（保留連字號）」供二維碼編碼與掃碼快速對標
   */
  normalizeScanCode: function(rawCode) {
    let s = String(rawCode === null || rawCode === undefined ? '' : rawCode);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    const alnum = s.toUpperCase().replace(/[^A-Z0-9\-]/g, '').trim();
    return alnum || s.trim().toUpperCase();
  },

  _clamp: function(val, min, max, fallback) {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  },

  _getTotalTagHeightMm: function(s) {
    if (s.layoutMode === 'full_single') return s.printHeightMm;
    if (s.layoutMode === 'split_dual') return s.topBlankMm + s.cutGapMm + s.printHeightMm;
    return s.topBlankMm + s.cutGapMm + s.printHeightMm;
  },

  /**
   * 依商品編號自動對標主檔與官網單一主分類，取出人眼秒辨之類別簡稱
   */
  getCategoryShortTag: function(productOrId) {
    const pid = typeof productOrId === 'string'
      ? productOrId
      : String((productOrId && productOrId.id) || '');
    const prod = (typeof productOrId === 'object' && productOrId && productOrId._web)
      ? productOrId
      : (AdminState.products || []).find(p => String(p.id || '').trim().toLowerCase() === pid.trim().toLowerCase());

    if (!prod) return '';

    let main = '';
    let sub = '';
    if (window.AdminProducts && typeof AdminProducts.getProductCategoriesList === 'function') {
      const list = AdminProducts.getProductCategoriesList(prod);
      if (list.length > 0) {
        main = list[0].main || '';
        sub = list[0].sub || '';
      }
    } else if (prod._web) {
      main = String(prod._web.mainCategory || '').trim();
      sub = String(prod._web.subCategory || '').trim();
    }

    const raw = sub || main;
    if (!raw) return '';

    if (raw.includes('戒指')) return '戒指';
    if (raw.includes('耳環')) return '耳環';
    if (raw.includes('項鍊') || raw.includes('項鏈')) return '項鍊';
    if (raw.includes('手環') || raw.includes('手鍊')) return '手環';
    if (raw.includes('髮夾') || raw.includes('鯊魚夾')) return '髮夾';
    if (raw.includes('髮圈')) return '髮圈';
    if (raw.includes('授權IP') || raw.toLowerCase().includes('wiggle')) return '品牌IP';
    return raw.replace(/^日常配飾[／/]/, '').slice(0, 8);
  },

  _ensureInjectedStyles: function() {
    if (document.getElementById('meya-qr-label-style')) return;
    const style = document.createElement('style');
    style.id = 'meya-qr-label-style';
    style.textContent = `
      .qr-preset-bar {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-bottom: 12px;
        padding-bottom: 10px;
        border-bottom: 1px dashed #e2e8f0;
      }
      .qr-toggle-row {
        display: flex;
        flex-wrap: wrap;
        gap: 14px;
        margin-top: 10px;
        padding: 8px 12px;
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        border-radius: 6px;
        font-size: 12.5px;
      }
      .qr-toggle-row label {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        cursor: pointer;
        color: #334155;
        font-weight: 500;
      }
      .qr-tag-card {
        display: flex;
        flex-direction: column;
        box-sizing: border-box;
        background: #ffffff;
        color: #000000;
        overflow: hidden;
      }
      .qr-tag-demo-frame {
        border: 1px solid #94a3b8;
        border-radius: 3px;
        box-shadow: 0 3px 12px rgba(15, 23, 42, 0.12);
        margin: 0 auto 10px;
      }
      .qr-blank-zone {
        width: 100%;
        box-sizing: border-box;
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      .qr-blank-zone.preview-only {
        background: repeating-linear-gradient(
          -45deg,
          #f8fafc,
          #f8fafc 4px,
          #f1f5f9 4px,
          #f1f5f9 8px
        );
        color: #94a3b8;
        font-size: 10px;
        text-align: center;
        padding: 2px;
      }
      .qr-cut-divider {
        width: 100%;
        flex-shrink: 0;
        box-sizing: border-box;
      }
      .qr-cut-divider.preview-only {
        border-top: 1px dashed #ef4444;
        border-bottom: 1px dashed #ef4444;
        background: rgba(254, 226, 226, 0.35);
      }
      .qr-print-zone {
        width: 100%;
        box-sizing: border-box;
        flex-shrink: 0;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        text-align: center;
        padding: 1.5mm 1.5mm 1mm;
        overflow: hidden;
      }
      .qr-svg-wrap {
        display: flex;
        align-items: center;
        justify-content: center;
        line-height: 0;
      }
      .qr-code-human {
        font-family: 'Consolas', 'SFMono-Regular', 'Menlo', 'Courier New', monospace;
        font-variant-numeric: slashed-zero;
        font-weight: 700;
        color: #000000;
        letter-spacing: 0.4px;
        line-height: 1.2;
        margin-top: 1mm;
        word-break: break-all;
        max-width: 100%;
      }
      .qr-meta-cat {
        display: inline-block;
        padding: 0 3px;
        margin-right: 3px;
        border: 0.8pt solid #000000;
        border-radius: 2px;
        font-weight: 700;
        line-height: 1.25;
      }
      .qr-meta-line {
        width: 100%;
        color: #111111;
        line-height: 1.25;
        margin-top: 0.6mm;
        overflow: hidden;
        text-overflow: ellipsis;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        word-break: break-word;
      }
      .qr-price-line {
        font-weight: 700;
        color: #000000;
        line-height: 1.2;
        margin-top: 0.5mm;
      }
      @media print {
        body * { visibility: hidden !important; }
        #label-print-sheet, #label-print-sheet * { visibility: visible !important; }
        #label-print-sheet {
          display: grid !important;
          position: absolute !important;
          left: 0 !important;
          top: 0 !important;
          margin: 0 !important;
          background: #ffffff !important;
        }
        .qr-tag-card {
          break-inside: avoid !important;
          page-break-inside: avoid !important;
          border: none !important;
          box-shadow: none !important;
        }
        .qr-blank-zone {
          background: transparent !important;
          color: transparent !important;
        }
        .qr-cut-divider {
          border: none !important;
          background: transparent !important;
        }
      }
    `;
    document.head.appendChild(style);
  },

  /**
   * 以純 DOM 建立完整的彈性貼紙校準面板（支援未來更換任意貼紙規格免改程式碼）
   */
  _renderCalibrationFormUi: function() {
    const panel = document.getElementById('label-calibration-panel');
    if (!panel) return;
    panel.textContent = '';

    // 1. 快速版型預設列
    const presetBar = document.createElement('div');
    presetBar.className = 'qr-preset-bar';
    Object.keys(this.PRESETS).forEach(presetKey => {
      const p = this.PRESETS[presetKey];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-outline btn-xs';
      btn.dataset.qrPreset = presetKey;
      btn.textContent = p.label;
      btn.addEventListener('click', () => {
        this.settings = { ...this.PRESETS[presetKey].settings };
        this.syncFormFromSettings();
        this.renderLivePreview();
      });
      presetBar.appendChild(btn);
    });
    panel.appendChild(presetBar);

    // 2. 毫米級精調欄位網格
    const grid = document.createElement('div');
    grid.className = 'label-form-grid';

    const makeSelectField = (id, labelText, options) => {
      const wrap = document.createElement('div');
      const lbl = document.createElement('label');
      lbl.className = 'field-label';
      lbl.setAttribute('for', id);
      lbl.textContent = labelText;
      const sel = document.createElement('select');
      sel.id = id;
      sel.className = 'input-ctrl full-width';
      options.forEach(o => {
        const opt = document.createElement('option');
        opt.value = o.value;
        opt.textContent = o.label;
        sel.appendChild(opt);
      });
      wrap.appendChild(lbl);
      wrap.appendChild(sel);
      return wrap;
    };

    const makeNumberField = (id, labelText, step, min, max) => {
      const wrap = document.createElement('div');
      const lbl = document.createElement('label');
      lbl.className = 'field-label';
      lbl.setAttribute('for', id);
      lbl.textContent = labelText;
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.id = id;
      inp.className = 'input-ctrl full-width';
      if (step !== undefined) inp.step = String(step);
      if (min !== undefined) inp.min = String(min);
      if (max !== undefined) inp.max = String(max);
      wrap.appendChild(lbl);
      wrap.appendChild(inp);
      return wrap;
    };

    grid.appendChild(makeSelectField('lbl-printer-type', '印表機類型', [
      { value: 'roll', label: '捲筒熱感標籤機' },
      { value: 'a4', label: 'A4 雷射預切貼紙' }
    ]));
    grid.appendChild(makeSelectField('lbl-layout-mode', '貼紙排版模式（隨時可切換）', [
      { value: 'bottom_only', label: '上半空白 ＋ 下半列印（本批預切專用）' },
      { value: 'full_single', label: '單面全版列印（無上半空白）' },
      { value: 'split_dual', label: '上下雙面折疊（上 QR ＋ 下品名售價）' }
    ]));
    grid.appendChild(makeNumberField('lbl-width', '貼紙寬度 (mm)', 0.5, 20, 120));
    grid.appendChild(makeNumberField('lbl-top-blank', '上半部空白／上區高度 (mm)', 0.5, 0, 100));
    grid.appendChild(makeNumberField('lbl-print-height', '下半部列印區高度 (mm)', 0.5, 12, 100));
    grid.appendChild(makeNumberField('lbl-cut-gap', '中線預切留白 (mm)', 0.5, 0, 20));
    grid.appendChild(makeNumberField('lbl-qr-size', '二維碼 QR 尺寸 (mm)', 0.5, 10, 40));
    grid.appendChild(makeNumberField('lbl-code-font', '辨識編碼字級 (pt)', 0.5, 6, 16));
    grid.appendChild(makeNumberField('lbl-meta-font', '類別／品名字級 (pt)', 0.5, 5, 14));
    grid.appendChild(makeNumberField('lbl-cols', '每列欄數', 1, 1, 10));
    grid.appendChild(makeNumberField('lbl-col-gap', '欄間距 (mm)', 0.5, 0, 30));
    grid.appendChild(makeNumberField('lbl-row-gap', '列間距 (mm)', 0.5, 0, 30));
    grid.appendChild(makeNumberField('lbl-offset-x', '左偏移 X (mm)', 0.5, -20, 30));
    grid.appendChild(makeNumberField('lbl-offset-y', '上偏移 Y (mm)', 0.5, -20, 30));

    panel.appendChild(grid);

    // 3. 下半區文字顯示開關
    const toggleRow = document.createElement('div');
    toggleRow.className = 'qr-toggle-row';

    const makeToggle = (id, text) => {
      const lbl = document.createElement('label');
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.id = id;
      lbl.appendChild(chk);
      lbl.appendChild(document.createTextNode(text));
      return lbl;
    };

    toggleRow.appendChild(makeToggle('lbl-show-category', '顯示商品類別簡稱（例：[耳環]）'));
    toggleRow.appendChild(makeToggle('lbl-show-name', '顯示商品名稱'));
    toggleRow.appendChild(makeToggle('lbl-show-price', '顯示售價（NT$ 0 自動不印）'));
    panel.appendChild(toggleRow);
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
        el.addEventListener('input', () => this.readSettingsFromForm());
        el.addEventListener('change', () => this.readSettingsFromForm());
      }
    });

    const saveCfgBtn = document.getElementById('btn-save-label-cfg');
    if (saveCfgBtn) saveCfgBtn.addEventListener('click', () => this.saveCalibrationConfig());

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
        // 僅載入 v2 以上之純 QR 設定；舊版 1D 50×25mm 設定自動升級為新版 40×45mm 預切預設
        if (parsed && Number(parsed.version) >= this.SCHEMA_VERSION) {
          this.settings = { ...this.settings, ...parsed };
        }
      } catch (_) {}
    }

    this.printQueue = Array.isArray(labelQueueItems) ? labelQueueItems : [];
    this.dbSourceLabel = dbSource || '';
    this.queueCheckedSet.clear();

    this.syncFormFromSettings();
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

      // 1. Checkbox
      const tdChk = document.createElement('td');
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.className = 'lbl-checkbox chk-s-row';
      chk.checked = isChecked;
      tdChk.appendChild(chk);

      // 2. ID + 類別 + 在庫標籤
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

      // 3. 品名
      const tdName = document.createElement('td');
      tdName.textContent = String(p.name || '');

      // 4. 售價
      const tdPrice = document.createElement('td');
      const priceNum = Number(p.price || 0);
      tdPrice.textContent = priceNum > 0 ? 'NT$ ' + priceNum.toLocaleString() : '—';

      // 5. 張數
      const tdQty = document.createElement('td');
      const qtyInput = document.createElement('input');
      qtyInput.type = 'number';
      qtyInput.min = '1';
      qtyInput.max = '500';
      qtyInput.className = 'input-ctrl inp-s-qty';
      qtyInput.style.width = '68px';
      qtyInput.value = String(qtyVal);
      tdQty.appendChild(qtyInput);

      // 6. 操作按鈕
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
  },

  // ================= 3. 雲端待印清單渲染、改張數與批量刪除 =================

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
  _buildTagCardElement: function(prod, isPreview) {
    const s = this.settings;
    const totalH = this._getTotalTagHeightMm(s);
    const cleanCode = this.normalizeScanCode(prod.id);
    const catTag = this.getCategoryShortTag(prod);
    const priceNum = Number(prod.price || 0);

    const card = document.createElement('div');
    card.className = 'qr-tag-card' + (isPreview ? ' qr-tag-demo-frame' : '');
    card.style.width = `${s.widthMm}mm`;
    card.style.height = `${totalH}mm`;

    // 建立「QR Code ＋ 人眼辨識碼」區域
    const makeQrBlock = (heightMm, includeMeta) => {
      const zone = document.createElement('div');
      zone.className = 'qr-print-zone';
      zone.style.height = `${heightMm}mm`;

      const qrWrap = document.createElement('div');
      qrWrap.className = 'qr-svg-wrap';
      qrWrap.appendChild(this._createQrSvgElement(cleanCode, s.qrSizeMm));
      zone.appendChild(qrWrap);

      const codeLine = document.createElement('div');
      codeLine.className = 'qr-code-human';
      codeLine.style.fontSize = `${s.codeFontSizePt}pt`;
      codeLine.textContent = cleanCode;
      zone.appendChild(codeLine);

      if (includeMeta) {
        if ((s.showCategory && catTag) || s.showName) {
          const metaLine = document.createElement('div');
          metaLine.className = 'qr-meta-line';
          metaLine.style.fontSize = `${s.metaFontSizePt}pt`;
          if (s.showCategory && catTag) {
            const catBox = document.createElement('span');
            catBox.className = 'qr-meta-cat';
            catBox.textContent = catTag;
            metaLine.appendChild(catBox);
          }
          if (s.showName && prod.name) {
            metaLine.appendChild(document.createTextNode(String(prod.name)));
          }
          zone.appendChild(metaLine);
        }

        if (s.showPrice && priceNum > 0) {
          const priceLine = document.createElement('div');
          priceLine.className = 'qr-price-line';
          priceLine.style.fontSize = `${s.metaFontSizePt + 0.5}pt`;
          priceLine.textContent = 'NT$ ' + priceNum.toLocaleString();
          zone.appendChild(priceLine);
        }
      }

      return zone;
    };

    // 建立「純品名／類別／售價」區域（雙面折疊模式下半用）
    const makeMetaOnlyBlock = (heightMm) => {
      const zone = document.createElement('div');
      zone.className = 'qr-print-zone';
      zone.style.height = `${heightMm}mm`;

      const codeLine = document.createElement('div');
      codeLine.className = 'qr-code-human';
      codeLine.style.fontSize = `${Math.max(7, s.codeFontSizePt - 1)}pt`;
      codeLine.textContent = cleanCode;
      zone.appendChild(codeLine);

      if ((s.showCategory && catTag) || s.showName) {
        const metaLine = document.createElement('div');
        metaLine.className = 'qr-meta-line';
        metaLine.style.fontSize = `${s.metaFontSizePt}pt`;
        if (s.showCategory && catTag) {
          const catBox = document.createElement('span');
          catBox.className = 'qr-meta-cat';
          catBox.textContent = catTag;
          metaLine.appendChild(catBox);
        }
        if (s.showName && prod.name) {
          metaLine.appendChild(document.createTextNode(String(prod.name)));
        }
        zone.appendChild(metaLine);
      }

      if (s.showPrice && priceNum > 0) {
        const priceLine = document.createElement('div');
        priceLine.className = 'qr-price-line';
        priceLine.style.fontSize = `${s.metaFontSizePt + 1}pt`;
        priceLine.textContent = 'NT$ ' + priceNum.toLocaleString();
        zone.appendChild(priceLine);
      }

      return zone;
    };

    if (s.layoutMode === 'full_single') {
      card.appendChild(makeQrBlock(s.printHeightMm, true));
    } else if (s.layoutMode === 'split_dual') {
      card.appendChild(makeQrBlock(s.topBlankMm, false));
      const cut = document.createElement('div');
      cut.className = 'qr-cut-divider' + (isPreview ? ' preview-only' : '');
      cut.style.height = `${s.cutGapMm}mm`;
      card.appendChild(cut);
      card.appendChild(makeMetaOnlyBlock(s.printHeightMm));
    } else {
      // 預設模式 bottom_only：上半部完全留白，下半部（預設 40×45mm）為真實 QR ＋ 辨識碼列印區
      const blank = document.createElement('div');
      blank.className = 'qr-blank-zone' + (isPreview ? ' preview-only' : '');
      blank.style.height = `${s.topBlankMm}mm`;
      if (isPreview && s.topBlankMm >= 8) {
        blank.textContent = `上半部空白保留區 (${s.topBlankMm}mm・列印不輸出)`;
      }
      card.appendChild(blank);

      if (s.cutGapMm > 0) {
        const cut = document.createElement('div');
        cut.className = 'qr-cut-divider' + (isPreview ? ' preview-only' : '');
        cut.style.height = `${s.cutGapMm}mm`;
        card.appendChild(cut);
      }

      card.appendChild(makeQrBlock(s.printHeightMm, true));
    }

    return card;
  },

  renderLivePreview: function(sampleProd) {
    const container = document.getElementById('label-live-preview');
    if (!container) return;

    const s = this.settings;
    const prod = sampleProd || this.printQueue[0] || (AdminState.products && AdminState.products[0]) || {
      id: '3822039N1GM',
      name: '莫桑石3mm無限符號項鍊',
      price: 1280
    };

    const totalH = this._getTotalTagHeightMm(s);
    const modeLabel = s.layoutMode === 'bottom_only'
      ? `上半空白 ${s.topBlankMm}mm ＋ 下半列印 ${s.widthMm}×${s.printHeightMm}mm`
      : (s.layoutMode === 'full_single'
          ? `單面全版 ${s.widthMm}×${s.printHeightMm}mm`
          : `雙面折疊（上 ${s.topBlankMm}mm ＋ 下 ${s.printHeightMm}mm）`);

    container.textContent = '';
    container.appendChild(this._buildTagCardElement(prod, true));

    const info = document.createElement('div');
    info.style.cssText = 'font-size:12px; color:#475569; text-align:center; line-height:1.6;';
    info.textContent = `實際紙張總高 ${totalH}mm ｜ ${modeLabel} ｜ QR ${s.qrSizeMm}mm ｜ 偏移 (X:${s.offsetXMm}, Y:${s.offsetYMm})`;
    container.appendChild(info);
  },

  _applyDynamicPrintPageRule: function() {
    const s = this.settings;
    let pageStyle = document.getElementById('meya-qr-print-page-rule');
    if (!pageStyle) {
      pageStyle = document.createElement('style');
      pageStyle.id = 'meya-qr-print-page-rule';
      document.head.appendChild(pageStyle);
    }

    if (s.printerType === 'roll' && s.cols === 1) {
      const totalH = this._getTotalTagHeightMm(s);
      pageStyle.textContent = `@media print { @page { size: ${s.widthMm}mm ${totalH}mm; margin: 0; } }`;
    } else if (s.printerType === 'a4') {
      pageStyle.textContent = '@media print { @page { size: A4 portrait; margin: 0; } }';
    } else {
      const rowWidth = (s.widthMm * s.cols) + (s.colGapMm * Math.max(0, s.cols - 1));
      const totalH = this._getTotalTagHeightMm(s);
      pageStyle.textContent = `@media print { @page { size: ${rowWidth}mm ${totalH}mm; margin: 0; } }`;
    }
  },

  executeVectorPrint: function(onlyChecked) {
    const targetItems = onlyChecked
      ? this.printQueue.filter(it => this.queueCheckedSet.has(it.id))
      : this.printQueue;

    if (targetItems.length === 0) return;

    const totalCount = targetItems.reduce((sum, it) => sum + (Number(it.qty) || 0), 0);
    if (totalCount > this.MAX_PRINT_CONFIRM_TAGS) {
      if (!confirm(`本次即將列印 ${totalCount} 張二維碼標籤，確定要繼續嗎？`)) return;
    }

    this.readSettingsFromForm();
    this._applyDynamicPrintPageRule();

    const sheet = document.getElementById('label-print-sheet');
    if (!sheet) return;

    const s = this.settings;
    sheet.textContent = '';
    sheet.style.gridTemplateColumns = `repeat(${s.cols}, ${s.widthMm}mm)`;
    sheet.style.columnGap = `${s.colGapMm}mm`;
    sheet.style.rowGap = `${s.rowGapMm}mm`;
    sheet.style.paddingLeft = `${Math.max(0, s.offsetXMm)}mm`;
    sheet.style.paddingTop = `${Math.max(0, s.offsetYMm)}mm`;

    targetItems.forEach(item => {
      const qty = Math.max(1, Math.min(500, Number(item.qty) || 1));
      for (let i = 0; i < qty; i++) {
        sheet.appendChild(this._buildTagCardElement(item, false));
      }
    });

    window.print();
  }
};
