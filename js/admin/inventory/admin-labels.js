/**
 * 檔案路徑：/js/admin/inventory/admin-labels.js
 * 模組：進銷存系統 — 純二維碼 (QR Code) 彈性標籤機對標、搜尋入庫、14 天雲端待印與向量列印引擎
 *
 * 內建第一階段基礎資安防護：
 * 1. 全程採用純 DOM (createElement / createElementNS + textContent) 建構清單、預覽與向量 QR SVG，零未消毒 innerHTML 防 XSS
 * 2. 所有讀取與寫入 API 一律透過 AdminCore.apiPost 安全通道傳送，前端零硬編碼密鑰或資料庫 ID
 * 3. QR 編碼與搜尋輸入自動執行 NFKC 正規化並強制轉大寫純英數，防範中文輸入法與異常控制字元干擾
 */
window.AdminLabels = Object.assign(window.AdminLabels || {}, {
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

});
