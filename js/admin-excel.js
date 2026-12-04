/**
 * 模組 3：Excel / CSV / BAS 智慧增量建庫、既有商品對標合併（人工確認覆蓋）與跨資料庫匯出引擎
 * 安全防護：
 * 1. 所有來源檔案文字與儲存格皆經 AdminCore.escapeHtml 跳脫，防範 XSS
 * 2. 既有商品覆蓋強制列出差異表由人工勾選確認，並經 AdminCore.apiPost（強制後端驗權）分批寫入且自動備份
 */
window.AdminExcel = {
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

  getFilteredDiffEntries: function() {
    const typeFilter = (document.getElementById('diff-filter-type') || {}).value || 'ALL';
    const fieldFilter = (document.getElementById('diff-filter-field') || {}).value || 'ALL';
    const kw = ((document.getElementById('diff-filter-search') || {}).value || '').trim().toLowerCase();

    return this.diffEntries.filter(e => {
      if (typeFilter === 'CONFLICT' && e.type !== 'CONFLICT') return false;
      if (typeFilter === 'FILL_BLANK' && e.type !== 'FILL_BLANK') return false;
      if (typeFilter === 'CHECKED' && !e.checked) return false;
      if (fieldFilter !== 'ALL' && e.field !== fieldFilter) return false;
      if (kw) {
        return e.productId.toLowerCase().includes(kw) ||
          e.productName.toLowerCase().includes(kw) ||
          e.field.toLowerCase().includes(kw);
      }
      return true;
    });
  },

  renderDiffReviewTable: function() {
    const tbody = document.getElementById('diff-review-tbody');
    const pgBar = document.getElementById('diff-pagination-bar');
    if (!tbody) return;

    const list = this.getFilteredDiffEntries();
    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / this.DIFF_PAGE_SIZE));
    if (this.diffCurrentPage > totalPages) this.diffCurrentPage = totalPages;

    const startIdx = (this.diffCurrentPage - 1) * this.DIFF_PAGE_SIZE;
    const pageItems = list.slice(startIdx, startIdx + this.DIFF_PAGE_SIZE);
    const esc = AdminCore.escapeHtml;

    if (pageItems.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">目前篩選條件下沒有差異項目</td></tr>';
      if (pgBar) pgBar.innerHTML = '<span>共 0 項差異</span>';
      this.updateDiffActionButton();
      return;
    }

    tbody.innerHTML = '';
    pageItems.forEach(entry => {
      const tr = document.createElement('tr');
      const isConflict = entry.type === 'CONFLICT';
      tr.style.background = isConflict
        ? (entry.checked ? '#fef3c7' : '#fff7ed')
        : (entry.checked ? '#f0fdf4' : '#ffffff');

      const pillHtml = isConflict
        ? '<span class="pill pill-wait">🟠 衝突覆蓋</span>'
        : '<span class="pill pill-ok">🟢 補齊空白</span>';

      const oldText = entry.oldVal !== '' ? esc(entry.oldVal) : '<span style="color:#94a3b8;">(空白)</span>';
      const newText = `<strong style="color:${isConflict ? '#b45309' : '#15803d'};">${esc(entry.newVal)}</strong>`;

      tr.innerHTML = `
        <td style="text-align:center;"><input type="checkbox" class="chk-diff-item" ${entry.checked ? 'checked' : ''}></td>
        <td>${pillHtml}</td>
        <td><strong>${esc(entry.productId)}</strong></td>
        <td style="max-width:220px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;" title="${esc(entry.productName)}">${esc(entry.productName)}</td>
        <td><span class="pill pill-new">${esc(entry.field)}</span></td>
        <td>${oldText} <span style="color:#64748b; margin:0 4px;">➔</span> ${newText}</td>
      `;

      tr.querySelector('.chk-diff-item').addEventListener('change', e => {
        entry.checked = e.target.checked;
        tr.style.background = isConflict
          ? (entry.checked ? '#fef3c7' : '#fff7ed')
          : (entry.checked ? '#f0fdf4' : '#ffffff');
        this.updateDiffActionButton();
      });

      tbody.appendChild(tr);
    });

    if (pgBar) {
      const end = Math.min(total, startIdx + this.DIFF_PAGE_SIZE);
      pgBar.innerHTML = `
        <span>顯示第 ${startIdx + 1}～${end} 項，共 <strong>${total}</strong> 項差異（第 ${this.diffCurrentPage} / ${totalPages} 頁）</span>
        <div class="toolbar-group">
          <button type="button" class="btn btn-outline btn-xs" id="btn-diff-prev" ${this.diffCurrentPage <= 1 ? 'disabled' : ''}>← 上一頁</button>
          <button type="button" class="btn btn-outline btn-xs" id="btn-diff-next" ${this.diffCurrentPage >= totalPages ? 'disabled' : ''}>下一頁 →</button>
        </div>
      `;
      const prevBtn = document.getElementById('btn-diff-prev');
      const nextBtn = document.getElementById('btn-diff-next');
      if (prevBtn) prevBtn.addEventListener('click', () => { this.diffCurrentPage--; this.renderDiffReviewTable(); });
      if (nextBtn) nextBtn.addEventListener('click', () => { this.diffCurrentPage++; this.renderDiffReviewTable(); });
    }

    this.updateDiffActionButton();
  },

  bulkToggleDiff: function(actionType) {
    if (actionType === 'CLEAR') {
      this.diffEntries.forEach(e => { e.checked = false; });
    } else if (actionType === 'BLANKS') {
      this.diffEntries.forEach(e => { if (e.type === 'FILL_BLANK') e.checked = true; });
    } else if (actionType === 'CONFLICTS_FILTERED') {
      const filteredConflicts = this.getFilteredDiffEntries().filter(e => e.type === 'CONFLICT');
      if (filteredConflicts.length === 0) return alert('目前篩選條件下沒有「數值衝突」項目。');
      if (!confirm(`⚠️ 確定要將目前篩選出的 ${filteredConflicts.length} 項「既有舊值衝突」全部打勾為準備覆蓋嗎？\n（覆蓋前系統仍會自動建立主檔備份快照）`)) {
        return;
      }
      filteredConflicts.forEach(e => { e.checked = true; });
    }
    this.renderDiffReviewTable();
  },

  updateDiffActionButton: function() {
    const checkedEntries = this.diffEntries.filter(e => e.checked);
    const checkedBlanks = checkedEntries.filter(e => e.type === 'FILL_BLANK').length;
    const checkedConflicts = checkedEntries.filter(e => e.type === 'CONFLICT').length;
    const uniqueProds = new Set(checkedEntries.map(e => e.productId)).size;

    const counterEl = document.getElementById('diff-selected-counter');
    if (counterEl) {
      counterEl.textContent = `已勾選 ${checkedEntries.length} 項（${uniqueProds} 件商品：補白 ${checkedBlanks} / 覆蓋 ${checkedConflicts}）`;
    }

    const buildBtn = document.getElementById('btn-execute-build');
    if (buildBtn && this.importMode === 'UPDATE_EXISTING_DIFF') {
      buildBtn.disabled = checkedEntries.length === 0;
      buildBtn.className = checkedConflicts > 0 ? 'btn btn-warning' : 'btn btn-success';
      buildBtn.textContent = checkedEntries.length > 0
        ? `💾 確認寫入已勾選的 ${uniqueProds} 件商品（共 ${checkedEntries.length} 個欄位）`
        : '請先於上方差異表勾選要寫入的項目';
    }
  },

  executeMergeDiff: async function() {
    const checkedEntries = this.diffEntries.filter(e => e.checked);
    if (checkedEntries.length === 0) {
      return alert('請至少勾選一項要補齊或覆蓋的差異項目。');
    }

    const groupedMap = new Map();
    let blankCnt = 0;
    let conflictCnt = 0;

    checkedEntries.forEach(entry => {
      if (entry.type === 'CONFLICT') conflictCnt++;
      else blankCnt++;

      if (!groupedMap.has(entry.productId)) {
        groupedMap.set(entry.productId, { productId: entry.productId, fields: {} });
      }
      groupedMap.get(entry.productId).fields[entry.field] = entry.newVal;
    });

    const updatesList = Array.from(groupedMap.values());
    const confirmMsg = [
      '⚠️ 最後確認：即將更新進銷存「商品主檔」',
      `• 影響商品數：${updatesList.length} 件`,
      `• 寫入欄位總數：${checkedEntries.length} 格（🟢 補齊空白 ${blankCnt} 格 ／ 🟠 覆蓋舊值 ${conflictCnt} 格）`,
      '• 安全保護：寫入前將自動建立隱藏備份分頁（_備份_商品主檔_時間戳）',
      '',
      '確定要執行對標合併寫入嗎？'
    ].join('\n');

    if (!confirm(confirmMsg)) return;

    const btn = document.getElementById('btn-execute-build');
    btn.disabled = true;

    try {
      const totalChunks = Math.ceil(updatesList.length / this.MERGE_CHUNK_SIZE);
      let totalUpdatedProducts = 0;
      let totalUpdatedCells = 0;
      let backupSheetName = '';
      const allAddedCols = new Set();

      for (let i = 0; i < updatesList.length; i += this.MERGE_CHUNK_SIZE) {
        const chunkNo = Math.floor(i / this.MERGE_CHUNK_SIZE) + 1;
        btn.textContent = `⏳ 正在寫入第 ${chunkNo} / ${totalChunks} 批（自動備份與對標更新中）...`;

        const chunk = updatesList.slice(i, i + this.MERGE_CHUNK_SIZE);
        const json = await AdminCore.apiPost('batchMergeMasterProducts', {
          updates: chunk,
          createBackup: i === 0,
          sourceName: this.fileName
        });

        if (json.status !== 'success') {
          if (AdminCore.handleAuthFailure(json.message)) return;
          throw new Error(json.message);
        }

        totalUpdatedProducts += json.data.updatedCount || 0;
        totalUpdatedCells += json.data.updatedCellsCount || 0;
        if (json.data.backupSheetName) backupSheetName = json.data.backupSheetName;
        (json.data.addedColumns || []).forEach(c => allAddedCols.add(c));
      }

      const doneLines = [
        '✅ 既有商品對標合併覆蓋完成！',
        `• 成功更新商品：${totalUpdatedProducts} 件`,
        `• 成功寫入欄位儲存格：${totalUpdatedCells} 格`
      ];
      if (allAddedCols.size > 0) {
        doneLines.push(`• 自動向右擴充新欄位：${Array.from(allAddedCols).join('、')}`);
      }
      if (backupSheetName) {
        doneLines.push(`• 已自動建立隱藏備份快照：《${backupSheetName}》`);
      }

      alert(doneLines.join('\n'));
      this.resetPanel();
      AdminCore.loadDashboard();
    } catch (err) {
      alert('❌ 對標合併寫入發生錯誤：' + err.message);
    } finally {
      btn.disabled = false;
      this.updateDiffActionButton();
    }
  },

  // ================= 模式 A / B：增量編碼極速比對（完整保留原邏輯） =================

  analyzeIncrementalRows: function() {
    const dataRows = this.rawMatrix.slice(1);
    const result = {
      isMergeMode: this.importMode === 'MERGE_PRODUCTS',
      totalRows: dataRows.length,
      newRowIndices: [],
      dbDupList: [],
      fileDupList: [],
      emptyIdCount: 0,
      rowStatus: []
    };

    if (this.importMode !== 'MERGE_PRODUCTS' || dataRows.length === 0) {
      dataRows.forEach((_, idx) => {
        result.newRowIndices.push(idx);
        result.rowStatus[idx] = { type: 'NEW', label: '✅ 寫入新表' };
      });
      return result;
    }

    const idMapping = this.columnMappings.find(m => m.include && m.targetName === 'id');
    if (!idMapping) {
      dataRows.forEach((_, idx) => {
        result.rowStatus[idx] = { type: 'EMPTY', label: '⚠️ 未對標 id' };
      });
      return result;
    }

    const existingNormSet = new Set();
    (AdminState.products || []).forEach(p => {
      const norm = String(p.id || '').trim().toUpperCase();
      if (norm) existingNormSet.add(norm);
    });

    const seenNewInFile = new Map();

    dataRows.forEach((row, idx) => {
      const rawId = String(row[idMapping.colIdx] !== undefined ? row[idMapping.colIdx] : '').trim();
      const dataNo = idx + 1;

      if (!rawId) {
        result.emptyIdCount++;
        result.rowStatus[idx] = { type: 'EMPTY', label: '略過(無編碼)' };
        return;
      }

      const norm = rawId.toUpperCase();
      if (existingNormSet.has(norm)) {
        result.dbDupList.push({ id: rawId, dataNo: dataNo });
        result.rowStatus[idx] = { type: 'DB_DUP', label: '⛔ 既有阻擋' };
        return;
      }

      if (seenNewInFile.has(norm)) {
        result.fileDupList.push({ id: rawId, dataNo: dataNo, firstDataNo: seenNewInFile.get(norm) });
        result.rowStatus[idx] = { type: 'FILE_DUP', label: '⚠️ 檔內重複阻擋' };
        return;
      }

      seenNewInFile.set(norm, dataNo);
      result.newRowIndices.push(idx);
      result.rowStatus[idx] = { type: 'NEW', label: '✅ 新商品匯入' };
    });

    return result;
  },

  ensureScanBannerEl: function() {
    let banner = document.getElementById('excel-dup-alert-banner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'excel-dup-alert-banner';
      banner.style.cssText = 'display:none; margin:14px 0; padding:14px 16px; border-radius:8px; font-size:13px; line-height:1.65;';
      const modeGrid = document.querySelector('#excel-analyze-panel .mode-grid');
      if (modeGrid && modeGrid.parentNode) {
        modeGrid.parentNode.insertBefore(banner, modeGrid.nextSibling);
      }
    }
    return banner;
  },

  evaluateIncrementalScan: function() {
    const report = this.analyzeIncrementalRows();
    this.scanReport = report;

    const banner = this.ensureScanBannerEl();
    const buildBtn = document.getElementById('btn-execute-build');
    const esc = AdminCore.escapeHtml;

    if (!report.isMergeMode) {
      banner.style.display = 'none';
      if (buildBtn) {
        buildBtn.disabled = false;
        buildBtn.className = 'btn btn-success';
        buildBtn.textContent = `🚀 建立新資料表並匯入全部 ${report.totalRows} 筆`;
      }
      return report;
    }

    const newCount = report.newRowIndices.length;
    const dbBlockedCount = report.dbDupList.length;
    const fileBlockedCount = report.fileDupList.length;
    const totalBlocked = dbBlockedCount + fileBlockedCount;

    if (newCount === 0 && totalBlocked > 0) {
      banner.style.background = '#fef2f2';
      banner.style.border = '2px solid #ef4444';
      banner.style.color = '#991b1b';
      const sample = report.dbDupList.slice(0, 12).map(x => `<code>${esc(x.id)}</code>`).join('、');
      banner.innerHTML = `
        <div style="font-weight:700; font-size:14px; margin-bottom:4px;">⛔ 掃描完畢：檔案內全部 ${totalBlocked} 筆皆為已存在或重複編碼，無新商品可匯入</div>
        <div>• 資料庫既有編碼（已阻擋）：${sample}${dbBlockedCount > 12 ? ` 等共 ${dbBlockedCount} 筆` : ''}</div>
        <div style="font-size:12px; margin-top:4px; color:#7f1d1d;">💡 若您要將此檔案的金額或欄位對標補齊／覆蓋至既有商品，請點選上方 <strong>「模式 C：既有商品對標合併」</strong>。</div>
      `;
      banner.style.display = 'block';

      if (buildBtn) {
        buildBtn.disabled = true;
        buildBtn.className = 'btn btn-danger';
        buildBtn.textContent = '⛔ 無新商品可匯入（可改選模式 C 對標合併）';
      }
      return report;
    }

    if (totalBlocked > 0 && newCount > 0) {
      banner.style.background = '#fffbeb';
      banner.style.border = '2px solid #f59e0b';
      banner.style.color = '#92400e';

      const parts = [
        `<div style="font-weight:700; font-size:14px; margin-bottom:6px;">⚡ 增量編碼掃描完成：將導入 <span style="color:#15803d;">${newCount} 筆新商品</span>，自動阻擋 <span style="color:#b91c1c;">${totalBlocked} 筆重複編碼</span></div>`
      ];
      if (dbBlockedCount > 0) {
        const sample = report.dbDupList.slice(0, 12).map(x => `<code>${esc(x.id)}</code>`).join('、');
        parts.push(`<div>• <strong>已自動阻擋（資料庫既有 ${dbBlockedCount} 筆，絕不覆蓋）：</strong>${sample}${dbBlockedCount > 12 ? ' 等...' : ''}</div>`);
      }
      if (fileBlockedCount > 0) {
        const sample = report.fileDupList.slice(0, 10).map(x => `<code>${esc(x.id)}</code>(第${x.dataNo}筆)`).join('、');
        parts.push(`<div>• <strong>已自動阻擋（檔案內部重複 ${fileBlockedCount} 筆，僅保留首筆）：</strong>${sample}${fileBlockedCount > 10 ? ' 等...' : ''}</div>`);
      }
      banner.innerHTML = parts.join('');
      banner.style.display = 'block';

      if (buildBtn) {
        buildBtn.disabled = false;
        buildBtn.className = 'btn btn-success';
        buildBtn.textContent = `🚀 僅匯入 ${newCount} 筆新商品（自動略過 ${totalBlocked} 筆重複）`;
      }
      return report;
    }

    banner.style.background = '#f0fdf4';
    banner.style.border = '1px solid #86efac';
    banner.style.color = '#166534';
    banner.innerHTML = `<strong>✅ 編碼掃描通過：</strong>偵測到 <strong>${newCount} 筆全新商品</strong>，無重複編碼衝突，可直接寫入進銷存主檔。`;
    banner.style.display = 'block';

    if (buildBtn) {
      buildBtn.disabled = newCount === 0;
      buildBtn.className = 'btn btn-success';
      buildBtn.textContent = `🚀 確認匯入全部 ${newCount} 筆新商品`;
    }
    return report;
  },

  getColumnStatusTagHtml: function(targetName) {
    if (this.importMode === 'CREATE_NEW_TABLE') {
      return '<span class="pill pill-new">新資料表欄位</span>';
    }
    if (targetName === 'id') {
      return '<span class="pill pill-ok">🔑 對標主鍵 (id)</span>';
    }
    if (window.CORE_PRODUCT_KEYS.includes(targetName)) {
      return '<span class="pill pill-ok">核心主檔欄位</span>';
    }
    if (AdminState.productHeaders.includes(targetName)) {
      return '<span class="pill pill-off">對齊既有欄位</span>';
    }
    return '<span class="pill pill-new">✨ 將自動新增欄位</span>';
  },

  renderHeaderMappingTable: function() {
    const tbody = document.getElementById('header-mapping-tbody');
    const esc = AdminCore.escapeHtml;
    tbody.innerHTML = '';

    this.columnMappings.forEach((m, idx) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><input type="checkbox" ${m.include ? 'checked' : ''} class="chk-col"></td>
        <td>${esc(m.rawName)}</td>
        <td><input type="text" class="input-ctrl inp-target" style="width:160px;" value="${esc(m.targetName)}"></td>
        <td class="col-status-cell">${this.getColumnStatusTagHtml(m.targetName)}</td>
        <td style="color:#64748b; max-width:220px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(m.sampleVal)}</td>
      `;

      tr.querySelector('.chk-col').addEventListener('change', e => {
        this.columnMappings[idx].include = e.target.checked;
        if (this.importMode === 'UPDATE_EXISTING_DIFF') {
          this.analyzeAndRenderDiffMode();
        } else {
          this.evaluateIncrementalScan();
          this.renderPreviewTable();
        }
      });
      tr.querySelector('.inp-target').addEventListener('input', e => {
        const val = e.target.value.trim();
        this.columnMappings[idx].targetName = val;
        tr.querySelector('.col-status-cell').innerHTML = this.getColumnStatusTagHtml(val);
        if (this.importMode === 'UPDATE_EXISTING_DIFF') {
          this.analyzeAndRenderDiffMode();
        } else {
          this.evaluateIncrementalScan();
          this.renderPreviewTable();
        }
      });

      tbody.appendChild(tr);
    });
  },

  renderPreviewTable: function() {
    const table = document.getElementById('excel-preview-table');
    const esc = AdminCore.escapeHtml;
    const activeCols = this.columnMappings.filter(m => m.include && m.targetName);

    if (activeCols.length === 0) {
      table.innerHTML = '<tr><td class="empty-cell">請至少勾選一個要匯入的欄位</td></tr>';
      return;
    }

    const dataRows = this.rawMatrix.slice(1);
    const report = this.scanReport || this.analyzeIncrementalRows();

    let previewIndices = [];
    if (report.isMergeMode && report.newRowIndices.length > 0) {
      previewIndices = report.newRowIndices.slice(0, 8);
      for (let i = 0; i < dataRows.length && previewIndices.length < 10; i++) {
        if (!previewIndices.includes(i)) previewIndices.push(i);
      }
    } else {
      previewIndices = dataRows.slice(0, 10).map((_, i) => i);
    }

    let html = '<thead><tr><th>匯入判定</th>' + activeCols.map(c => `<th>${esc(c.targetName)}</th>`).join('') + '</tr></thead><tbody>';
    previewIndices.forEach(idx => {
      const row = dataRows[idx];
      const st = report.rowStatus[idx] || { type: 'NEW', label: '✅ 寫入' };
      let rowBg = '';
      let pillClass = 'pill-ok';

      if (st.type === 'DB_DUP') {
        rowBg = ' style="background:#fef2f2; color:#991b1b;"';
        pillClass = 'pill-err';
      } else if (st.type === 'FILE_DUP') {
        rowBg = ' style="background:#fffbeb; color:#92400e;"';
        pillClass = 'pill-wait';
      } else if (st.type === 'EMPTY') {
        rowBg = ' style="background:#f8fafc; color:#64748b;"';
        pillClass = 'pill-off';
      } else {
        rowBg = ' style="background:#f0fdf4;"';
      }

      html += `<tr${rowBg}><td><span class="pill ${pillClass}">${esc(st.label)}</span></td>` +
        activeCols.map(c => `<td>${esc(row[c.colIdx] !== undefined ? row[c.colIdx] : '')}</td>`).join('') +
        '</tr>';
    });
    html += '</tbody>';
    table.innerHTML = html;
  },

  executeDynamicBuild: async function() {
    if (this.importMode === 'UPDATE_EXISTING_DIFF') {
      return this.executeMergeDiff();
    }

    const activeCols = this.columnMappings.filter(m => m.include && m.targetName);
    if (activeCols.length === 0) return alert('請至少勾選一個有效欄位！');

    const targetHeaders = activeCols.map(c => c.targetName);
    const report = this.evaluateIncrementalScan();

    if (this.importMode === 'MERGE_PRODUCTS') {
      if (!targetHeaders.includes('id') || !targetHeaders.includes('name')) {
        return alert('匯入進銷存「商品主檔」時，必須包含對應到「id」與「name」的欄位！');
      }
      if (report.newRowIndices.length === 0) {
        return alert('⛔ 此檔案沒有任何尚未建檔的新商品（既有編碼皆已自動阻擋），如需更新既有商品請切換至「模式 C」。');
      }
    }

    const targetSheetName = this.importMode === 'MERGE_PRODUCTS'
      ? '商品主檔'
      : document.getElementById('new-table-name-input').value.trim();

    if (!targetSheetName) return alert('請輸入要建立的新資料表名稱！');

    const dataRows = this.rawMatrix.slice(1);
    const targetIndices = this.importMode === 'MERGE_PRODUCTS'
      ? report.newRowIndices
      : dataRows.map((_, i) => i);

    const recordsToSend = targetIndices.map(rowIdx => {
      const rawRow = dataRows[rowIdx];
      const obj = {};
      activeCols.forEach(c => {
        let val = rawRow[c.colIdx] !== undefined ? rawRow[c.colIdx] : '';
        if (c.targetName === 'price') {
          val = Number(String(val).replace(/[^0-9.-]/g, '')) || 0;
        } else {
          val = String(val).trim();
        }
        obj[c.targetName] = val;
      });
      return obj;
    });

    const btn = document.getElementById('btn-execute-build');
    btn.disabled = true;
    btn.textContent = `⏳ 正在寫入 ${recordsToSend.length} 筆新商品至進銷存資料庫...`;

    try {
      let totalInserted = 0;
      let totalSkipped = report.emptyIdCount || 0;
      const backendBlockedDb = [];
      const backendBlockedFile = [];
      const allAddedCols = new Set();

      for (let i = 0; i < recordsToSend.length; i += this.IMPORT_CHUNK_SIZE) {
        const chunk = recordsToSend.slice(i, i + this.IMPORT_CHUNK_SIZE);
        const json = await AdminCore.apiPost('importDynamicDataset', {
          mode: this.importMode,
          dbType: 'INVENTORY',
          sheetName: targetSheetName,
          headers: targetHeaders,
          rows: chunk,
          sourceName: this.fileName
        });
        if (json.status !== 'success') {
          if (AdminCore.handleAuthFailure(json.message)) return;
          throw new Error(json.message);
        }

        totalInserted += json.data.insertedCount || 0;
        totalSkipped += json.data.skippedCount || 0;
        (json.data.blockedDbIds || []).forEach(id => backendBlockedDb.push(id));
        (json.data.blockedFileIds || []).forEach(id => backendBlockedFile.push(id));
        (json.data.addedColumns || []).forEach(col => allAddedCols.add(col));
      }

      const allBlockedDb = [...report.dbDupList.map(x => x.id), ...backendBlockedDb];
      const allBlockedFile = [...report.fileDupList.map(x => x.id), ...backendBlockedFile];

      const summaryLines = [
        `✅ 進銷存增量匯入完成！（目標分頁：《${targetSheetName}》）`,
        `• 成功導入新商品：${totalInserted} 筆`
      ];
      if (allBlockedDb.length > 0) {
        const sample = allBlockedDb.slice(0, 10).join('、') + (allBlockedDb.length > 10 ? ' 等...' : '');
        summaryLines.push(`• 自動阻擋（既有編碼不覆蓋）：${allBlockedDb.length} 筆（${sample}）`);
      }
      if (allBlockedFile.length > 0) {
        summaryLines.push(`• 自動阻擋（檔內重複列）：${allBlockedFile.length} 筆`);
      }
      if (totalSkipped > 0) {
        summaryLines.push(`• 空白編號略過：${totalSkipped} 筆`);
      }
      if (allAddedCols.size > 0) {
        summaryLines.push(`• 自動擴充新欄位：${Array.from(allAddedCols).join(', ')}`);
      }

      alert(summaryLines.join('\n'));
      this.resetPanel();
      AdminCore.loadDashboard();
    } catch (err) {
      alert('❌ 匯入過程發生錯誤：' + err.message);
    } finally {
      btn.disabled = false;
      this.evaluateIncrementalScan();
    }
  },

  resetPanel: function() {
    this.workbook = null;
    this.rawMatrix = [];
    this.columnMappings = [];
    this.scanReport = null;
    this.diffEntries = [];
    this.diffSummary = null;
    this.diffCurrentPage = 1;
    const banner = document.getElementById('excel-dup-alert-banner');
    if (banner) banner.style.display = 'none';
    document.getElementById('excel-analyze-panel').style.display = 'none';
  },

  renderExportOptions: function(exportList) {
    const sel = document.getElementById('export-sheet-select');
    sel.innerHTML = '';
    const list = (Array.isArray(exportList) && exportList.length > 0)
      ? exportList
      : [
          { dbType: 'INVENTORY', sheetName: '商品主檔', label: '[進銷存庫] 商品主檔' },
          { dbType: 'WEBSITE', sheetName: '網站呈現庫', label: '[形象網站庫] 網站呈現庫' }
        ];

    list.forEach(item => {
      const opt = document.createElement('option');
      opt.value = `${item.dbType}::${item.sheetName}`;
      opt.textContent = item.label;
      sel.appendChild(opt);
    });
  },

  exportSelectedSheet: async function(format) {
    const rawVal = document.getElementById('export-sheet-select').value || 'INVENTORY::商品主檔';
    const [dbType, sheetName] = rawVal.split('::');

    try {
      const json = await AdminCore.apiGet('exportData', { dbType, sheetName, format });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }

      const d = json.data;
      const content = format === 'json' ? JSON.stringify(d.records, null, 2) : d.csvContent;
      const mime = format === 'json' ? 'application/json;charset=utf-8;' : 'text/csv;charset=utf-8;';
      const blob = new Blob([content], { type: mime });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = d.fileName;
      link.click();
      URL.revokeObjectURL(link.href);
    } catch (err) {
      alert('匯出失敗：' + err.message);
    }
  }
};
