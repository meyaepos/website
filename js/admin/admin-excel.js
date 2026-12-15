/**
 * 模組 3：Excel / CSV / BAS 智慧增量建庫、既有商品對標合併（人工確認覆蓋）與跨資料庫匯出引擎
 * 安全防護：
 * 1. 所有來源檔案文字與儲存格皆經 AdminCore.escapeHtml 跳脫，防範 XSS
 * 2. 既有商品覆蓋強制列出差異表由人工勾選確認，並經 AdminCore.apiPost（強制後端驗權）分批寫入且自動備份
 */
window.AdminExcel = Object.assign(window.AdminExcel || {}, {
  IMPORT_CHUNK_SIZE: 500,
  MERGE_CHUNK_SIZE: 200,
  DIFF_PAGE_SIZE: 80,

  XLSX_CDN_FALLBACKS: [
    'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
    'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js',
    'https://unpkg.com/xlsx@0.18.5/dist/xlsx.full.min.js',
    'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'
  ],

  // 精準優先序對標字典（同欄位優先比對精準名稱，避免「定價」誤搶「現在售價」）
  CORE_SYNONYMS: {
    id: ['id', '商品編號', 'sku', '貨號', '品號', '產品代碼', '款號', '編號'],
    name: ['name', '商品名稱', '品名', '產品名稱', 'title', '名稱'],
    price: ['現在售價', 'price', '售價', '零售價', '門市價', '單價', '價格', '牌價', '定價'],
    '條碼': ['條碼', '條碼編號', 'barcode', '國際條碼', 'ean'],
    '庫存數量': ['庫存數量', '庫存', 'stock', 'qty', '數量'],
    '商品狀態': ['商品狀態', '狀態', 'status']
  },

  workbook: null,
  fileName: '',
  rawMatrix: [],
  columnMappings: [],
  importMode: 'MERGE_PRODUCTS', // 'MERGE_PRODUCTS' | 'UPDATE_EXISTING_DIFF' | 'CREATE_NEW_TABLE'
  scanReport: null,

  // 模式 C 差異審查狀態
  diffEntries: [],
  diffSummary: null,
  diffCurrentPage: 1,

  init: function() {
    this.bindDropzone();
    document.getElementById('excel-sheet-select').addEventListener('change', () => this.onWorksheetChange());
    document.getElementById('mode-card-merge').addEventListener('click', () => this.selectImportMode('MERGE_PRODUCTS'));
    const diffCard = document.getElementById('mode-card-diff');
    if (diffCard) diffCard.addEventListener('click', () => this.selectImportMode('UPDATE_EXISTING_DIFF'));
    document.getElementById('mode-card-new').addEventListener('click', () => this.selectImportMode('CREATE_NEW_TABLE'));
    document.getElementById('new-table-name-input').addEventListener('click', e => e.stopPropagation());
    document.getElementById('btn-reset-excel').addEventListener('click', () => this.resetPanel());
    document.getElementById('btn-execute-build').addEventListener('click', () => this.executeDynamicBuild());
    document.getElementById('btn-export-csv').addEventListener('click', () => this.exportSelectedSheet('csv'));
    document.getElementById('btn-export-json').addEventListener('click', () => this.exportSelectedSheet('json'));

    // 模式 C 差異表控制事件
    const typeSel = document.getElementById('diff-filter-type');
    const fieldSel = document.getElementById('diff-filter-field');
    const kwInp = document.getElementById('diff-filter-search');
    if (typeSel) typeSel.addEventListener('change', () => { this.diffCurrentPage = 1; this.renderDiffReviewTable(); });
    if (fieldSel) fieldSel.addEventListener('change', () => { this.diffCurrentPage = 1; this.renderDiffReviewTable(); });
    if (kwInp) kwInp.addEventListener('input', () => { this.diffCurrentPage = 1; this.renderDiffReviewTable(); });

    const btnSelBlanks = document.getElementById('btn-diff-select-blanks');
    const btnSelConflicts = document.getElementById('btn-diff-select-conflicts');
    const btnClearAll = document.getElementById('btn-diff-clear-all');
    if (btnSelBlanks) btnSelBlanks.addEventListener('click', () => this.bulkToggleDiff('BLANKS'));
    if (btnSelConflicts) btnSelConflicts.addEventListener('click', () => this.bulkToggleDiff('CONFLICTS_FILTERED'));
    if (btnClearAll) btnClearAll.addEventListener('click', () => this.bulkToggleDiff('CLEAR'));
  },

  ensureXlsxLoaded: async function() {
    if (typeof window.XLSX !== 'undefined') return true;

    const loadScript = url => new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = url;
      s.async = true;
      const timer = setTimeout(() => { s.remove(); reject(new Error('載入逾時')); }, 8000);
      s.onload = () => {
        clearTimeout(timer);
        if (typeof window.XLSX !== 'undefined') resolve(true);
        else reject(new Error('套件未初始化'));
      };
      s.onerror = () => { clearTimeout(timer); s.remove(); reject(new Error('連線失敗')); };
      document.head.appendChild(s);
    });

    for (const url of this.XLSX_CDN_FALLBACKS) {
      try {
        await loadScript(url);
        if (typeof window.XLSX !== 'undefined') return true;
      } catch (_) {}
    }

    throw new Error('所有 Excel 解析元件線路皆無法連線，請檢查網路環境或稍後重新整理頁面。');
  },

  bindDropzone: function() {
    const dz = document.getElementById('file-dropzone');
    const input = document.getElementById('local-sheet-input');

    dz.addEventListener('click', () => input.click());
    ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('dragover'); }));
    ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('dragover'); }));

    dz.addEventListener('drop', e => {
      if (e.dataTransfer.files.length > 0) this.loadLocalFile(e.dataTransfer.files[0]);
    });
    input.addEventListener('change', e => {
      if (e.target.files.length > 0) this.loadLocalFile(e.target.files[0]);
      e.target.value = '';
    });
  },

  /**
   * 智慧讀取檔案：相容二進位 Excel (.xlsx/.xls) 與純文字檔 (.csv/.bas，自動偵測 UTF-8 / Big5 防中文亂碼)
   */
  parseWorkbookFromBuffer: function(arrayBuffer, fileName) {
    const bytes = new Uint8Array(arrayBuffer);
    const isZipXlsx = bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4B;
    const isOleXls = bytes.length >= 2 && bytes[0] === 0xD0 && bytes[1] === 0xCF;
    const lowerName = String(fileName || '').toLowerCase();

    if (isZipXlsx || isOleXls || lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls')) {
      return window.XLSX.read(bytes, { type: 'array' });
    }

    // 純文字 .csv / .bas 智慧偵測 UTF-8 / Big5 編碼
    let decoded = '';
    try {
      decoded = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      if (decoded.indexOf('\uFFFD') !== -1) {
        decoded = new TextDecoder('big5', { fatal: false }).decode(bytes);
      }
    } catch (_) {
      return window.XLSX.read(bytes, { type: 'array' });
    }
    return window.XLSX.read(decoded, { type: 'string' });
  },

  loadLocalFile: async function(file) {
    this.fileName = file.name;
    const dzTitle = document.querySelector('#file-dropzone .dropzone-title');
    const originalTitle = dzTitle ? dzTitle.textContent : '';

    try {
      if (typeof window.XLSX === 'undefined') {
        if (dzTitle) dzTitle.textContent = '⏳ 正在自動切換備援線路載入解析元件...';
        await this.ensureXlsxLoaded();
      }
    } catch (err) {
      if (dzTitle) dzTitle.textContent = originalTitle;
      alert('讀取檔案失敗：' + err.message);
      return;
    } finally {
      if (dzTitle && originalTitle) dzTitle.textContent = originalTitle;
    }

    const reader = new FileReader();
    reader.onload = e => {
      try {
        this.workbook = this.parseWorkbookFromBuffer(e.target.result, file.name);
        const select = document.getElementById('excel-sheet-select');
        select.innerHTML = '';
        this.workbook.SheetNames.forEach(name => {
          const opt = document.createElement('option');
          opt.value = name;
          opt.textContent = name;
          select.appendChild(opt);
        });

        document.getElementById('excel-file-title').textContent = '已載入檔案：' + file.name;
        document.getElementById('excel-analyze-panel').style.display = 'block';
        this.onWorksheetChange();
      } catch (err) {
        alert('讀取 Excel / CSV / BAS 失敗：' + err.message);
      }
    };
    reader.readAsArrayBuffer(file);
  },

  /**
   * 兩階段智慧欄位對標：先比對精準名稱，再比對包含字詞，確保「現在售價」優先於「定價」
   */
  detectAutoCoreMapping: function(headersList) {
    const colToCore = {};
    const usedCols = new Set();

    Object.keys(this.CORE_SYNONYMS).forEach(coreKey => {
      const syns = this.CORE_SYNONYMS[coreKey];
      // 第一輪：完全精準命中
      for (const syn of syns) {
        const synLower = syn.toLowerCase();
        const hitIdx = headersList.findIndex((h, idx) => !usedCols.has(idx) && h.toLowerCase() === synLower);
        if (hitIdx !== -1) {
          colToCore[hitIdx] = coreKey;
          usedCols.add(hitIdx);
          return;
        }
      }
      // 第二輪：包含關鍵字命中
      for (const syn of syns) {
        const synLower = syn.toLowerCase();
        const hitIdx = headersList.findIndex((h, idx) => !usedCols.has(idx) && h.toLowerCase().includes(synLower));
        if (hitIdx !== -1) {
          colToCore[hitIdx] = coreKey;
          usedCols.add(hitIdx);
          return;
        }
      }
    });

    return colToCore;
  },

  computeTargetNameForMode: function(mapping, mode) {
    if (mode === 'CREATE_NEW_TABLE') return mapping.rawName;
    if (mode === 'UPDATE_EXISTING_DIFF') {
      // 模式 C：僅強制將編號對標至 id，其餘欄位若主檔已有同名欄位則保留原名，方便精準合併 BAS 各階架構金額
      if (mapping.autoCoreName === 'id') return 'id';
      if ((AdminState.productHeaders || []).includes(mapping.rawName)) return mapping.rawName;
      return mapping.rawName;
    }
    // 模式 A：增量建庫對齊核心欄位
    return mapping.autoCoreName ? mapping.autoCoreName : mapping.rawName;
  },

  onWorksheetChange: function() {
    const sheetName = document.getElementById('excel-sheet-select').value;
    const ws = this.workbook.Sheets[sheetName];
    const rawMatrix = window.XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

    this.rawMatrix = rawMatrix.filter(row => Array.isArray(row) && row.some(cell => String(cell).trim() !== ''));
    if (this.rawMatrix.length < 2) {
      alert('此工作表內容不足（需至少包含 1 列標題與 1 列資料）。');
      return;
    }

    const rawHeaders = this.rawMatrix[0];
    const firstDataRow = this.rawMatrix[1] || [];
    const normalizedHeaders = rawHeaders.map((h, i) => String(h || '').trim() || ('未命名欄位_' + (i + 1)));
    const autoCoreMap = this.detectAutoCoreMapping(normalizedHeaders);

    this.columnMappings = [];
    rawHeaders.forEach((rawH, colIdx) => {
      const cleanRaw = String(rawH || '').trim();
      const sampleVal = firstDataRow[colIdx] !== undefined ? String(firstDataRow[colIdx]).trim() : '';
      if (!cleanRaw && !sampleVal) return;

      const displayRaw = cleanRaw || ('未命名欄位_' + (colIdx + 1));
      const m = {
        colIdx: colIdx,
        include: true,
        rawName: displayRaw,
        autoCoreName: autoCoreMap[colIdx] || null,
        targetName: displayRaw,
        sampleVal: sampleVal
      };
      m.targetName = this.computeTargetNameForMode(m, this.importMode);
      this.columnMappings.push(m);
    });

    document.getElementById('excel-row-count').textContent =
      '共偵測到 ' + (this.rawMatrix.length - 1) + ' 筆資料、' + this.columnMappings.length + ' 個欄位';
    document.getElementById('new-table-name-input').value =
      sheetName === 'Sheet1' ? this.fileName.replace(/\.[^.]+$/, '') : sheetName;

    this.refreshActiveModeView();
  },

  selectImportMode: function(mode) {
    this.importMode = mode;
    document.getElementById('mode-card-merge').classList.toggle('selected', mode === 'MERGE_PRODUCTS');
    const diffCard = document.getElementById('mode-card-diff');
    if (diffCard) diffCard.classList.toggle('selected', mode === 'UPDATE_EXISTING_DIFF');
    document.getElementById('mode-card-new').classList.toggle('selected', mode === 'CREATE_NEW_TABLE');

    this.columnMappings.forEach(m => {
      m.targetName = this.computeTargetNameForMode(m, mode);
    });

    this.refreshActiveModeView();
  },

  refreshActiveModeView: function() {
    const isDiffMode = this.importMode === 'UPDATE_EXISTING_DIFF';
    const previewBlock = document.getElementById('excel-preview-block');
    const diffPanel = document.getElementById('diff-review-panel');

    if (previewBlock) previewBlock.style.display = isDiffMode ? 'none' : 'block';
    if (diffPanel) diffPanel.style.display = isDiffMode ? 'block' : 'none';

    this.renderHeaderMappingTable();
    if (isDiffMode) {
      this.analyzeAndRenderDiffMode();
    } else {
      this.evaluateIncrementalScan();
      this.renderPreviewTable();
    }
  },

  // ================= 模式 C：既有商品對標差異比對與人工確認覆蓋 =================

  normalizeForCompare: function(val) {
    const s = String(val === null || val === undefined ? '' : val).trim();
    if (!s) return '';
    const noComma = s.replace(/,/g, '');
    if (/^-?\d+(\.\d+)?$/.test(noComma)) {
      const n = Number(noComma);
      if (Number.isFinite(n)) return String(n);
    }
    return s;
  },

  isBlankOrZeroValue: function(val) {
    const norm = this.normalizeForCompare(val);
    return norm === '' || norm === '0';
  },

  analyzeAndRenderDiffMode: function() {
    const dataRows = this.rawMatrix.slice(1);
    const idMapping = this.columnMappings.find(m => m.include && m.targetName === 'id');
    const activeFieldCols = this.columnMappings.filter(
      m => m.include && m.targetName && m.targetName !== 'id' && m.targetName !== '更新時間'
    );

    const banner = this.ensureScanBannerEl();
    const esc = AdminCore.escapeHtml;

    if (!idMapping) {
      this.diffEntries = [];
      this.diffSummary = null;
      banner.style.background = '#fef2f2';
      banner.style.border = '2px solid #ef4444';
      banner.style.color = '#991b1b';
      banner.innerHTML = '<strong>⚠️ 請先將來源檔的商品編號欄位對應為 <code>id</code></strong>，系統才能對標既有進銷存商品主檔。';
      banner.style.display = 'block';
      this.renderDiffReviewTable();
      this.updateDiffActionButton();
      return;
    }

    // 建立現有主檔 O(1) 查詢表
    const masterById = new Map();
    (AdminState.products || []).forEach(p => {
      const norm = String(p.id || '').trim().toUpperCase();
      if (norm) masterById.set(norm, p);
    });

    const entries = [];
    const seenIds = new Set();
    let matchedProducts = 0;
    let unmatchedNewCount = 0;
    let sameCellsCount = 0;
    let fillBlankCount = 0;
    let conflictCount = 0;
    const fieldSet = new Set();

    dataRows.forEach((row) => {
      const rawId = String(row[idMapping.colIdx] !== undefined ? row[idMapping.colIdx] : '').trim();
      if (!rawId) return;
      const normId = rawId.toUpperCase();
      if (seenIds.has(normId)) return;
      seenIds.add(normId);

      const master = masterById.get(normId);
      if (!master) {
        unmatchedNewCount++;
        return;
      }
      matchedProducts++;

      activeFieldCols.forEach(col => {
        const rawNew = row[col.colIdx] !== undefined ? String(row[col.colIdx]).trim() : '';
        if (!rawNew) return; // 來源檔為空白時絕不覆蓋主檔原有資料

        const rawOld = master[col.targetName] !== undefined && master[col.targetName] !== null
          ? String(master[col.targetName]).trim()
          : '';

        const normOld = this.normalizeForCompare(rawOld);
        const normNew = this.normalizeForCompare(rawNew);

        if (normOld === normNew) {
          sameCellsCount++;
          return;
        }

        const isFillBlank = this.isBlankOrZeroValue(rawOld);
        const type = isFillBlank ? 'FILL_BLANK' : 'CONFLICT';
        if (isFillBlank) fillBlankCount++;
        else conflictCount++;

        fieldSet.add(col.targetName);
        entries.push({
          key: normId + '||' + col.targetName,
          productId: String(master.id || rawId),
          productName: String(master.name || ''),
          field: col.targetName,
          oldVal: rawOld,
          newVal: rawNew,
          type: type,
          // 補空白預設自動勾選；已有舊值衝突預設不勾選，強制人工確認
          checked: isFillBlank
        });
      });
    });

    // 衝突項目排在最上方方便人工優先檢視
    entries.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'CONFLICT' ? -1 : 1;
      return a.productId.localeCompare(b.productId);
    });

    this.diffEntries = entries;
    this.diffCurrentPage = 1;
    this.diffSummary = {
      matchedProducts,
      unmatchedNewCount,
      sameCellsCount,
      fillBlankCount,
      conflictCount
    };

    // 更新欄位篩選下拉選單
    const fieldSel = document.getElementById('diff-filter-field');
    if (fieldSel) {
      const prev = fieldSel.value || 'ALL';
      fieldSel.textContent = '';
      const allOpt = document.createElement('option');
      allOpt.value = 'ALL';
      allOpt.textContent = '全部異動欄位';
      fieldSel.appendChild(allOpt);
      Array.from(fieldSet).forEach(f => {
        const opt = document.createElement('option');
        opt.value = f;
        opt.textContent = f;
        fieldSel.appendChild(opt);
      });
      fieldSel.value = Array.from(fieldSel.options).some(o => o.value === prev) ? prev : 'ALL';
    }

    // 顯示對標總覽橫幅
    if (entries.length === 0) {
      banner.style.background = '#f0fdf4';
      banner.style.border = '1px solid #86efac';
      banner.style.color = '#166534';
      banner.innerHTML = `<strong>✅ 對標比對完成：</strong>命中既有商品 <strong>${matchedProducts} 筆</strong>，所有勾選欄位數值皆與主檔一致，無需覆蓋。${unmatchedNewCount > 0 ? `（另有 ${unmatchedNewCount} 筆主檔尚無此編號，如需新增請改用模式 A）` : ''}`;
    } else {
      banner.style.background = '#fffbeb';
      banner.style.border = '2px solid #f59e0b';
      banner.style.color = '#92400e';
      banner.innerHTML = `
        <div style="font-weight:700; font-size:14px; margin-bottom:4px;">🔍 對標差異掃描完成：命中 <strong>${matchedProducts} 筆</strong>既有商品（共 <strong>${entries.length} 個</strong>差異儲存格）</div>
        <div>• 🟢 <strong>補齊空白／原為 0：${fillBlankCount} 項</strong>（已預設勾選）　｜　🟠 <strong>既有舊值衝突：${conflictCount} 項</strong>（預設未勾選，請下方人工確認後打勾）</div>
        <div style="font-size:12px; margin-top:3px;">• ⚪ 數值相同自動略過：${sameCellsCount} 項${unmatchedNewCount > 0 ? `　｜　🔵 主檔尚無此編號：${unmatchedNewCount} 筆（本模式不新增，如需建檔請改用模式 A）` : ''}</div>
      `;
    }
    banner.style.display = 'block';

    this.renderDiffReviewTable();
    this.updateDiffActionButton();
  },

});
