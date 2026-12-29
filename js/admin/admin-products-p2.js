// =========================================================================
// 檔案路徑：GitHub / js/admin/admin-products-p2.js
// AdminProducts — 模組拆分檔 Part 2/4 (admin-products-p2.js)
// 載入順序無關：自動合併至 window.AdminProducts
// 2026-12-29 升級：安全批量自動抓圖歸檔改為可逐筆勾選（含全選／取消與勾選計數）
// =========================================================================
window.AdminProducts = Object.assign(window.AdminProducts || {}, {
  autoBindSelectedIds: new Set(),
  _autoBindToolbarBound: false,

  runAutoClassifyUnset: async function() {
    const unsetShowcaseCount = (AdminState.products || []).filter(p => {
      const web = p._web || {};
      return web.exists && this.getProductCategoriesList(p).length === 0;
    }).length;

    if (unsetShowcaseCount === 0) {
      alert('✅ 目前所有已建入網站呈現庫的商品都已經設定好單一主分類，無需補齊！');
      return;
    }

    const msg = [
      `✨ 偵測到網站呈現庫中有 ${unsetShowcaseCount} 件商品尚未設定前台主分類。`,
      '• 系統將依「商品編號 ➔ 主檔品名關鍵字」自動判定並鎖定 1 個最相關主分類。',
      '• 輕奢銀耀系列由前台自動依定價 ≥ 2,000 呈現，不額外寫入重複分類。',
      '• 安全保護：僅補齊完全未設分類的項目，絕不覆蓋人工已設定過的分類。',
      '',
      '確定要立即自動補齊嗎？'
    ].join('\n');

    if (!confirm(msg)) return;

    const btn = document.getElementById('btn-auto-classify-unset');
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ 自動辨識補齊中...';
    }

    try {
      const json = await AdminCore.apiPost('autoClassifyUnsetProducts', {});
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const d = json.data || {};
      const lines = [
        '✅ 空白主分類自動判定完成！',
        `• 本次掃描未分類商品：${d.scannedCount || 0} 件`,
        `• 成功自動補齊單一主分類：${d.updatedCount || 0} 件`,
        `• 尚無命中關鍵字（待手動指派）：${d.stillUnsetCount || 0} 件`
      ];
      alert(lines.join('\n'));
      AdminCore.loadDashboard();
    } catch (err) {
      alert('❌ 自動補齊分類失敗：' + err.message);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText;
      }
    }
  },

  // ================= 0A. 一鍵自進銷存主檔 P 欄「備註」轉錄至網站呈現庫 N 欄「商品資訊」 =================

  _ensureProductInfoSyncUi: function() {
    if (!document.getElementById('btn-sync-product-info')) {
      const anchorBtn = document.getElementById('btn-auto-classify-unset') || document.getElementById('btn-reload');
      if (anchorBtn && anchorBtn.parentElement) {
        const syncBtn = document.createElement('button');
        syncBtn.type = 'button';
        syncBtn.id = 'btn-sync-product-info';
        syncBtn.className = 'btn btn-outline';
        syncBtn.title = '一鍵將進銷存商品主檔 P 欄「備註」轉錄至網站呈現庫 N 欄「商品資訊」';
        syncBtn.textContent = '📋 一鍵匯入商品資訊';
        syncBtn.addEventListener('click', () => this.runSyncProductInfoFromMasterNote());
        anchorBtn.parentElement.insertBefore(syncBtn, anchorBtn.nextSibling);
      }
    }

    if (!document.getElementById('web-inp-product-info')) {
      const descInput = document.getElementById('web-inp-desc');
      const descWrap = descInput ? descInput.parentElement : null;
      if (descWrap && descWrap.parentElement) {
        const infoWrap = document.createElement('div');
        infoWrap.style.gridColumn = '1 / -1';

        const headRow = document.createElement('div');
        headRow.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:3px;';

        const lbl = document.createElement('label');
        lbl.className = 'field-label';
        lbl.htmlFor = 'web-inp-product-info';
        lbl.style.cssText = 'font-size:11px; margin:0;';
        lbl.textContent = '商品資訊（N 欄・材質／尺寸規格，顯示於官網商品分類下方，支援換行）';

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.id = 'btn-copy-master-note';
        copyBtn.className = 'btn btn-outline btn-xs';
        copyBtn.style.cssText = 'padding:2px 8px; font-size:11px;';
        copyBtn.textContent = '📋 帶入主檔備註';
        copyBtn.addEventListener('click', () => this.copyMasterNoteToProductInfo());

        headRow.appendChild(lbl);
        headRow.appendChild(copyBtn);

        const textarea = document.createElement('textarea');
        textarea.id = 'web-inp-product-info';
        textarea.className = 'input-ctrl full-width';
        textarea.rows = 3;
        textarea.placeholder = '例如：\n材質：925純銀\n鍊長 54 cm\n延長鍊 5 cm';
        textarea.style.cssText = 'padding:6px 8px; font-size:12px; line-height:1.5; resize:vertical;';

        infoWrap.appendChild(headRow);
        infoWrap.appendChild(textarea);
        descWrap.parentElement.insertBefore(infoWrap, descWrap);
      }
    }
  },

  copyMasterNoteToProductInfo: function() {
    const p = this.activeMatchProduct;
    const ta = document.getElementById('web-inp-product-info');
    if (!p || !ta) return;
    const web = p._web || {};
    const masterNote = String(web.masterNote || p['備註'] || '').trim();
    if (!masterNote) {
      alert('此商品在進銷存主檔的 P 欄「備註」目前為空白。');
      return;
    }
    if (ta.value.trim() && ta.value.trim() !== masterNote) {
      if (!confirm('目前已填寫商品資訊，確定要用進銷存主檔 P 欄「備註」覆蓋嗎？')) return;
    }
    ta.value = masterNote;
  },

  runSyncProductInfoFromMasterNote: async function() {
    const showcaseProducts = (AdminState.products || []).filter(p => p._web && p._web.exists);
    let emptyReadyCount = 0;
    let existingDiffCount = 0;

    showcaseProducts.forEach(p => {
      const web = p._web || {};
      const note = String(web.masterNote || p['備註'] || '').trim();
      const info = String(web.productInfo || '').trim();
      if (!note) return;
      if (!info) emptyReadyCount++;
      else if (info !== note) existingDiffCount++;
    });

    let overwriteExisting = false;
    if (emptyReadyCount > 0) {
      const msg = [
        '📋 即將執行「一鍵轉錄商品資訊（進銷存主檔 P 欄備註 ➔ 網站呈現庫 N 欄商品資訊）」',
        `• 偵測到 N 欄尚為空白、可直接補齊的商品：${emptyReadyCount} 件`,
        '• 安全保護：預設僅補齊空白項目，不會覆蓋您已手動微調過的商品資訊。',
        '',
        '確定要立即轉錄嗎？'
      ].join('\n');
      if (!confirm(msg)) return;
    } else if (existingDiffCount > 0) {
      const overwriteMsg = [
        '📋 目前所有有備註的官網商品皆已填寫「商品資訊（N 欄）」。',
        `• 偵測到有 ${existingDiffCount} 件商品的 N 欄內容與進銷存主檔最新 P 欄「備註」不同。`,
        '',
        '是否要以進銷存主檔最新的 P 欄「備註」強制覆寫更新這批商品？'
      ].join('\n');
      if (!confirm(overwriteMsg)) return;
      overwriteExisting = true;
    } else {
      alert('✅ 目前所有官網商品的 N 欄「商品資訊」都已與進銷存主檔 P 欄「備註」同步，無需更新！');
      return;
    }

    const btn = document.getElementById('btn-sync-product-info');
    const origText = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ 轉錄商品資訊中...';
    }

    try {
      const json = await AdminCore.apiPost('syncProductInfoFromMasterNote', {
        overwriteExisting: overwriteExisting
      });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const d = json.data || {};
      const lines = [
        '✅ 商品資訊（N 欄）批次轉錄完成！',
        `• 成功寫入／更新：${d.updatedCount || 0} 件`,
        `• 保留既有內容略過：${d.skippedExistingCount || 0} 件`,
        `• 內容已相同免改：${d.unchangedCount || 0} 件`,
        `• 主檔 P 欄備註空白：${d.skippedEmptyMasterCount || 0} 件`
      ];
      alert(lines.join('\n'));
      AdminCore.loadDashboard();
    } catch (err) {
      alert('❌ 轉錄商品資訊失敗：' + err.message);
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = origText || '📋 一鍵匯入商品資訊';
      }
    }
  },

  // ================= 0B. 安全批量自動抓圖歸檔上架（支援逐筆勾選 ＋ 嚴格排除下架 / 已上架 / 已有圖商品） =================

  getAutoBindEligibleProducts: function() {
    return (AdminState.products || []).filter(p => {
      const web = p._web || {};
      const status = String(p['狀態'] || '').trim();
      const hasBoundImages = Boolean(web.coverId) || (Array.isArray(web.galleryIds) && web.galleryIds.length > 0);
      return !web.exists && status === '未上架' && !hasBoundImages && Boolean(p._matchedFolder);
    });
  },

  getAutoBindExcludedWithFolderCount: function() {
    return (AdminState.products || []).filter(p => {
      if (!p._matchedFolder) return false;
      const web = p._web || {};
      const status = String(p['狀態'] || '').trim();
      const hasBoundImages = Boolean(web.coverId) || (Array.isArray(web.galleryIds) && web.galleryIds.length > 0);
      return web.exists || status !== '未上架' || hasBoundImages;
    }).length;
  },

  updateAutoBindButtonVisibility: function() {
    const btn = document.getElementById('btn-auto-bind-unpublished');
    if (!btn) return;
    const eligible = this.getAutoBindEligibleProducts();
    if (eligible.length > 0) {
      btn.style.display = 'inline-flex';
      btn.textContent = `🤖 安全批量抓圖歸檔 (${eligible.length})`;
    } else {
      btn.style.display = 'none';
    }
  },

  _bindAutoBindToolbar: function() {
    if (this._autoBindToolbarBound) return;
    this._autoBindToolbarBound = true;

    const btnAll = document.getElementById('btn-autobind-select-all');
    const btnClear = document.getElementById('btn-autobind-clear-all');
    if (btnAll) {
      btnAll.addEventListener('click', () => {
        if (this.isAutoBinding) return;
        this.autoBindSelectedIds = new Set((this.autoBindTargets || []).map(p => String(p.id)));
        document.querySelectorAll('#auto-bind-preview-list .autobind-item-chk').forEach(chk => { chk.checked = true; });
        this._refreshAutoBindSelectionUi();
      });
    }
    if (btnClear) {
      btnClear.addEventListener('click', () => {
        if (this.isAutoBinding) return;
        this.autoBindSelectedIds = new Set();
        document.querySelectorAll('#auto-bind-preview-list .autobind-item-chk').forEach(chk => { chk.checked = false; });
        this._refreshAutoBindSelectionUi();
      });
    }
  },

  _refreshAutoBindSelectionUi: function() {
    const total = (this.autoBindTargets || []).length;
    const selected = this.autoBindSelectedIds ? this.autoBindSelectedIds.size : 0;
    const countEl = document.getElementById('auto-bind-selected-count');
    const confirmBtn = document.getElementById('btn-confirm-autobind');
    if (countEl) {
      countEl.textContent = `已勾選 ${selected} / ${total} 件`;
    }
    if (confirmBtn && !this.isAutoBinding) {
      confirmBtn.disabled = selected === 0;
      confirmBtn.textContent = selected > 0
        ? `⚠️ 確認勾選項目，開始批量自動歸檔上架 (${selected} 件)`
        : '請至少勾選 1 件商品';
    }
  },

  openAutoBindModal: function() {
    if (this.isAutoBinding) return;
    this._bindAutoBindToolbar();

    const eligible = this.getAutoBindEligibleProducts();
    const excludedCount = this.getAutoBindExcludedWithFolderCount();
    this.autoBindTargets = eligible;
    this.autoBindSelectedIds = new Set(eligible.map(p => String(p.id)));

    const summaryEl = document.getElementById('auto-bind-summary');
    const listEl = document.getElementById('auto-bind-preview-list');
    const progEl = document.getElementById('auto-bind-progress-box');
    const confirmBtn = document.getElementById('btn-confirm-autobind');
    const cancelBtn = document.getElementById('btn-cancel-autobind');
    const btnAll = document.getElementById('btn-autobind-select-all');
    const btnClear = document.getElementById('btn-autobind-clear-all');

    if (progEl) {
      progEl.style.display = 'none';
      progEl.textContent = '';
    }
    if (cancelBtn) {
      cancelBtn.disabled = false;
      cancelBtn.textContent = '取消關閉';
    }
    if (btnAll) btnAll.disabled = eligible.length === 0;
    if (btnClear) btnClear.disabled = eligible.length === 0;

    summaryEl.textContent = '';
    listEl.textContent = '';

    if (eligible.length === 0) {
      const emptySum = document.createElement('div');
      emptySum.textContent = '目前沒有符合條件的「未上架且未綁圖」商品。';
      summaryEl.appendChild(emptySum);

      const emptyList = document.createElement('div');
      emptyList.style.cssText = 'color:#64748b; text-align:center; padding:18px;';
      emptyList.textContent = '所有已偵測到原圖之商品皆已完成上架或處於下架保護狀態。';
      listEl.appendChild(emptyList);

      confirmBtn.style.display = 'none';
      this._refreshAutoBindSelectionUi();
      document.getElementById('auto-bind-modal').classList.add('open');
      return;
    }

    const line1 = document.createElement('div');
    line1.textContent = `• 符合安全條件可勾選上架：${eligible.length} 件（定價 ≥ 2,000 自動入輕奢銀耀館）`;
    const line2 = document.createElement('div');
    line2.style.cssText = 'font-size:12px; color:#15803d; margin-top:2px;';
    line2.textContent = `• 🛡️ 安全鎖已自動排除「已下架／已上架／已有圖片」共 ${excludedCount} 件，絕不誤上架。`;
    summaryEl.appendChild(line1);
    summaryEl.appendChild(line2);

    eligible.forEach((p, idx) => {
      const pid = String(p.id);
      const guessed = this.suggestCategoriesLocally(p.name, p._matchedFolder);

      const row = document.createElement('label');
      row.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:8px; padding:7px 6px; border-bottom:1px solid #e2e8f0; flex-wrap:wrap; cursor:pointer;';

      const leftWrap = document.createElement('div');
      leftWrap.style.cssText = 'display:flex; align-items:center; gap:8px; min-width:0; flex:1;';

      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.className = 'autobind-item-chk';
      chk.checked = true;
      chk.dataset.id = pid;
      chk.style.cssText = 'width:16px; height:16px; flex-shrink:0; cursor:pointer;';
      chk.addEventListener('change', () => {
        if (chk.checked) this.autoBindSelectedIds.add(pid);
        else this.autoBindSelectedIds.delete(pid);
        this._refreshAutoBindSelectionUi();
      });

      const titleWrap = document.createElement('div');
      titleWrap.style.cssText = 'min-width:0; flex:1;';
      const strongId = document.createElement('strong');
      strongId.textContent = `${idx + 1}. ${pid}`;
      const nameSpan = document.createElement('span');
      nameSpan.style.cssText = 'color:#475569; margin-left:6px;';
      nameSpan.textContent = p.name || '';
      titleWrap.appendChild(strongId);
      titleWrap.appendChild(nameSpan);

      leftWrap.appendChild(chk);
      leftWrap.appendChild(titleWrap);

      const rightWrap = document.createElement('div');
      rightWrap.style.cssText = 'display:flex; align-items:center; gap:4px; flex-wrap:wrap;';

      const guessPill = document.createElement('span');
      guessPill.className = guessed.length > 0 ? 'pill pill-new' : 'pill pill-wait';
      guessPill.style.fontSize = '10.5px';
      guessPill.textContent = guessed.length > 0 ? `✨ ${guessed[0].sub || guessed[0].main}` : '待手動分類';
      rightWrap.appendChild(guessPill);

      if (this.getEffectivePriceNum(p) >= this.LUXURY_MIN_PRICE) {
        const luxPill = document.createElement('span');
        luxPill.className = 'pill pill-ok';
        luxPill.style.fontSize = '10.5px';
        luxPill.textContent = '💎 自動入輕奢';
        rightWrap.appendChild(luxPill);
      }

      const folderPill = document.createElement('span');
      folderPill.className = 'pill pill-ready';
      folderPill.style.flexShrink = '0';
      folderPill.textContent = `📁 ${p._matchedFolder}`;
      rightWrap.appendChild(folderPill);

      row.appendChild(leftWrap);
      row.appendChild(rightWrap);
      listEl.appendChild(row);
    });

    confirmBtn.style.display = 'inline-flex';
    this._refreshAutoBindSelectionUi();
    document.getElementById('auto-bind-modal').classList.add('open');
  },

  executeAutoBindUnpublished: async function() {
    if (this.isAutoBinding) return;

    const targets = (this.autoBindTargets || []).filter(p => this.autoBindSelectedIds.has(String(p.id)));
    if (targets.length === 0) {
      alert('請至少勾選 1 件商品再開始批量自動抓圖歸檔！');
      return;
    }

    const doubleCheckMsg = [
      '⚠️ 最後安全確認：即將執行「安全批量自動抓圖歸檔上架」',
      `• 本次已勾選處理商品：${targets.length} 件（僅限未上架且未綁圖）`,
      '• 嚴格保護：後端將再次驗證，已下架 / 已上架 / 已有圖商品一律拒絕處理',
      '• 自動規則：依雲端檔名自然排序，第 1 張為主圖，並鎖定 1 個最相關主分類與主檔備註後上架',
      '• 後續動作：完成後請務必人工複核主圖順序與分類結果',
      '',
      '確認要立即開始分批執行嗎？'
    ].join('\n');

    if (!confirm(doubleCheckMsg)) return;

    this.isAutoBinding = true;
    const confirmBtn = document.getElementById('btn-confirm-autobind');
    const cancelBtn = document.getElementById('btn-cancel-autobind');
    const closeXBtn = document.getElementById('btn-close-autobind-x');
    const btnAll = document.getElementById('btn-autobind-select-all');
    const btnClear = document.getElementById('btn-autobind-clear-all');
    const progEl = document.getElementById('auto-bind-progress-box');
    const listEl = document.getElementById('auto-bind-preview-list');

    confirmBtn.disabled = true;
    cancelBtn.disabled = true;
    if (closeXBtn) closeXBtn.disabled = true;
    if (btnAll) btnAll.disabled = true;
    if (btnClear) btnClear.disabled = true;
    document.querySelectorAll('#auto-bind-preview-list .autobind-item-chk').forEach(chk => { chk.disabled = true; });

    progEl.style.display = 'block';
    progEl.style.background = '#eff6ff';
    progEl.style.borderColor = '#bfdbfe';
    progEl.style.color = '#1e40af';

    const allSucceeded = [];
    const allSkippedOffShelf = [];
    const allSkippedPublished = [];
    const allSkippedHasImages = [];
    const allSkippedNoImages = [];
    const allErrors = [];

    const totalChunks = Math.ceil(targets.length / this.AUTO_BIND_CHUNK_SIZE);
    let processedCount = 0;
    let authAborted = false;

    try {
      for (let i = 0; i < targets.length; i += this.AUTO_BIND_CHUNK_SIZE) {
        const chunkNo = Math.floor(i / this.AUTO_BIND_CHUNK_SIZE) + 1;
        const chunkIds = targets.slice(i, i + this.AUTO_BIND_CHUNK_SIZE).map(p => String(p.id));

        confirmBtn.textContent = `⏳ 正在執行第 ${chunkNo} / ${totalChunks} 批...`;
        progEl.textContent = `⏳ 正在全域抓圖並自動鎖定單一主分類寫入網站庫：第 ${chunkNo} / ${totalChunks} 批（已完成 ${processedCount} / ${targets.length} 件）...`;

        const json = await AdminCore.apiPost('autoBindUnpublishedProducts', {
          productIds: chunkIds
        });

        if (json.status !== 'success') {
          if (AdminCore.handleAuthFailure(json.message)) {
            authAborted = true;
            break;
          }
          throw new Error(json.message || '批次對標 API 回傳異常');
        }

        const d = json.data || {};
        (d.succeeded || []).forEach(item => allSucceeded.push(item));
        (d.skippedOffShelf || []).forEach(id => allSkippedOffShelf.push(id));
        (d.skippedAlreadyPublished || []).forEach(id => allSkippedPublished.push(id));
        (d.skippedHasImages || []).forEach(id => allSkippedHasImages.push(id));
        (d.skippedNoImages || []).forEach(id => allSkippedNoImages.push(id));
        (d.errors || []).forEach(err => allErrors.push(err));

        processedCount += chunkIds.length;
      }

      if (authAborted) return;

      const hasAnyIssue = allErrors.length > 0 || allSkippedNoImages.length > 0;
      progEl.style.background = hasAnyIssue ? '#fffbeb' : '#f0fdf4';
      progEl.style.borderColor = hasAnyIssue ? '#f59e0b' : '#86efac';
      progEl.style.color = hasAnyIssue ? '#92400e' : '#166534';

      const unsetAfterBind = allSucceeded.filter(x => !Array.isArray(x.categories) || x.categories.length === 0).length;
      progEl.textContent = '';

      const headLine = document.createElement('div');
      headLine.style.cssText = 'font-weight:700; margin-bottom:4px;';
      headLine.textContent = `✅ 批量自動歸檔上架完成！（共成功上架 ${allSucceeded.length} 件，已自動分類 ${allSucceeded.length - unsetAfterBind} 件）`;
      progEl.appendChild(headLine);

      const hintLine = document.createElement('div');
      hintLine.textContent = unsetAfterBind > 0
        ? `👉 後續複核建議：請檢視下方清單的主圖順序；有 ${unsetAfterBind} 件未命中關鍵字，可篩選「尚未設定前台分類」快速補齊。`
        : '👉 後續複核建議：全數已自動配對單一主分類，如有例外可點「🏷️ 定位分類」微調。';
      progEl.appendChild(hintLine);

      if (allSkippedNoImages.length > 0) {
        const noImgLine = document.createElement('div');
        noImgLine.style.marginTop = '4px';
        noImgLine.textContent = `• ⚠️ 雲端資料夾內無圖片已略過（${allSkippedNoImages.length} 件）：${allSkippedNoImages.join('、')}`;
        progEl.appendChild(noImgLine);
      }
      if (allSkippedOffShelf.length > 0 || allSkippedPublished.length > 0 || allSkippedHasImages.length > 0) {
        const blockedTotal = allSkippedOffShelf.length + allSkippedPublished.length + allSkippedHasImages.length;
        const blkLine = document.createElement('div');
        blkLine.style.marginTop = '4px';
        blkLine.textContent = `• 🛡️ 後端安全鎖攔截（下架／已上架／已有圖共 ${blockedTotal} 件）：絕無誤上架。`;
        progEl.appendChild(blkLine);
      }
      if (allErrors.length > 0) {
        const errLine = document.createElement('div');
        errLine.style.cssText = 'margin-top:4px; color:#b91c1c;';
        errLine.textContent = `• ❌ 發生異常（${allErrors.length} 件）：${allErrors.map(e => `${e.id}(${e.reason})`).join('；')}`;
        progEl.appendChild(errLine);
      }

      listEl.textContent = '';
      if (allSucceeded.length > 0) {
        allSucceeded.forEach((item, idx) => {
          const cats = Array.isArray(item.categories) ? item.categories : [];
          const firstCat = cats.length > 0 ? cats[0] : null;

          const row = document.createElement('div');
          row.style.cssText = 'display:flex; justify-content:space-between; align-items:center; gap:8px; padding:6px 4px; border-bottom:1px solid #e2e8f0; background:#f0fdf4; flex-wrap:wrap;';

          const left = document.createElement('div');
          left.style.cssText = 'min-width:0; flex:1;';
          const st = document.createElement('strong');
          st.textContent = `✅ ${idx + 1}. ${item.id}`;
          const fp = document.createElement('span');
          fp.style.cssText = 'color:#475569; margin-left:6px; font-size:11.5px;';
          fp.textContent = `📁 ${item.folderPath || ''}`;
          left.appendChild(st);
          left.appendChild(fp);

          const right = document.createElement('div');
          right.style.cssText = 'display:flex; align-items:center; gap:4px; flex-wrap:wrap;';
          const catPill = document.createElement('span');
          catPill.className = firstCat ? 'pill pill-new' : 'pill pill-wait';
          catPill.style.fontSize = '10.5px';
          catPill.textContent = firstCat ? `🏷️ ${firstCat.sub || this.normalizeMainCategoryName(firstCat.main)}` : '未分類';
          const okPill = document.createElement('span');
          okPill.className = 'pill pill-ok';
          okPill.style.flexShrink = '0';
          okPill.textContent = `已上架・${Number(item.photoCount || 0)} 張圖`;
          right.appendChild(catPill);
          right.appendChild(okPill);

          row.appendChild(left);
          row.appendChild(right);
          listEl.appendChild(row);
        });
      } else {
        const emptyDone = document.createElement('div');
        emptyDone.style.cssText = 'color:#64748b; text-align:center; padding:18px;';
        emptyDone.textContent = '本次沒有任何商品寫入上架（請檢視上方略過或異常說明）。';
        listEl.appendChild(emptyDone);
      }

      confirmBtn.style.display = 'none';
      cancelBtn.textContent = '✅ 完成並關閉（開始人工複核）';

      AdminCore.loadDashboard();
    } catch (err) {
      progEl.style.background = '#fef2f2';
      progEl.style.borderColor = '#ef4444';
      progEl.style.color = '#991b1b';
      progEl.textContent = '❌ 批量執行中斷：' + err.message + `（中斷前已成功上架 ${allSucceeded.length} 件）`;
      confirmBtn.disabled = false;
      confirmBtn.textContent = '重新嘗試剩餘項目';
      if (allSucceeded.length > 0) AdminCore.loadDashboard();
    } finally {
      this.isAutoBinding = false;
      cancelBtn.disabled = false;
      if (closeXBtn) closeXBtn.disabled = false;
    }
  },

  closeAutoBindModal: function() {
    if (this.isAutoBinding) return;
    document.getElementById('auto-bind-modal').classList.remove('open');
  },

  // ================= 0C. 2K CDN 高清點擊放大燈箱 =================

  setupHdLightbox: function() {
    this._ensureProductInfoSyncUi();

    const stage = document.querySelector('.canvas-stage');

    if (stage && !document.getElementById('canvas-zoom-hint')) {
      const hint = document.createElement('button');
      hint.type = 'button';
      hint.id = 'canvas-zoom-hint';
      hint.className = 'canvas-zoom-hint';
      hint.textContent = '🔍 點擊放大 2K 細節';
      hint.style.display = 'none';
      hint.addEventListener('click', () => this.openHdLightbox());
      stage.appendChild(hint);
    }

    if (!document.getElementById('hd-zoom-lightbox')) {
      const box = document.createElement('div');
      box.id = 'hd-zoom-lightbox';
      box.className = 'hd-lightbox';
      box.innerHTML = `
        <div class="hd-lightbox-bar">
          <div id="hd-lightbox-meta" class="hd-lightbox-meta"></div>
          <div class="hd-lightbox-controls">
            <button type="button" class="btn btn-outline btn-xs hd-zoom-btn active" data-zoom="fit">適應螢幕</button>
            <button type="button" class="btn btn-outline btn-xs hd-zoom-btn" data-zoom="100">2K 原寸細節</button>
            <button type="button" id="btn-close-hd-lightbox" class="btn btn-danger btn-xs">✕ 關閉</button>
          </div>
        </div>
        <div id="hd-lightbox-stage" class="hd-lightbox-stage">
          <img id="hd-lightbox-img" class="hd-lightbox-img" src="" alt="2K 高清預覽">
        </div>
      `;
      document.body.appendChild(box);

      box.querySelectorAll('.hd-zoom-btn').forEach(btn => {
        btn.addEventListener('click', () => this.applyLightboxZoom(btn.dataset.zoom));
      });
      document.getElementById('btn-close-hd-lightbox').addEventListener('click', () => this.closeHdLightbox());
      document.getElementById('hd-lightbox-stage').addEventListener('click', e => {
        if (e.target.id === 'hd-lightbox-stage') this.closeHdLightbox();
      });
      document.getElementById('hd-lightbox-img').addEventListener('click', e => {
        e.stopPropagation();
        this.applyLightboxZoom(this.lightboxZoomMode === 'fit' ? '100' : 'fit');
      });
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape') this.closeHdLightbox();
      });
    }
  },

  openHdLightbox: function() {
    if (!this.lastPreviewInfo || !this.lastPreviewInfo.ultraHdUrl) return;
    const info = this.lastPreviewInfo;
    const safeUltra = AdminCore.sanitizeImageUrl(info.ultraHdUrl);
    if (!safeUltra) return;
    document.getElementById('hd-lightbox-img').src = safeUltra;
    document.getElementById('hd-lightbox-meta').textContent =
      `${info.fileName} ｜ Google CDN 2K 動態高畫質直連 — 點擊圖片可切換原寸細節`;
    this.applyLightboxZoom('fit');
    document.getElementById('hd-zoom-lightbox').classList.add('open');
  },

  applyLightboxZoom: function(mode) {
    this.lightboxZoomMode = mode;
    const imgEl = document.getElementById('hd-lightbox-img');
    const stageEl = document.getElementById('hd-lightbox-stage');

    document.querySelectorAll('.hd-zoom-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.zoom === mode);
    });

    if (mode === 'fit') {
      imgEl.classList.remove('zoomed');
      stageEl.scrollTo(0, 0);
    } else {
      imgEl.classList.add('zoomed');
      requestAnimationFrame(() => {
        stageEl.scrollLeft = Math.max(0, (stageEl.scrollWidth - stageEl.clientWidth) / 2);
        stageEl.scrollTop = Math.max(0, (stageEl.scrollHeight - stageEl.clientHeight) / 2);
      });
    }
  },

  closeHdLightbox: function() {
    const box = document.getElementById('hd-zoom-lightbox');
    if (box) box.classList.remove('open');
  }
});
