// =========================================================================
// AdminExcel — 模組拆分檔 Part 3/3 (admin-excel-p3.js)
// 載入順序無關：自動合併至 window.AdminExcel
// =========================================================================
window.AdminExcel = Object.assign(window.AdminExcel || {}, {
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
});
