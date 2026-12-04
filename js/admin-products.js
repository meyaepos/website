/**
 * 模組 2：進銷存商品主檔管理、官網雙層分類定位、零拷貝圖庫選圖排序、安全一鍵自動歸檔上架引擎
 * 安全防護：
 * 1. 所有動態字串皆經 AdminCore.escapeHtml 或 textContent 處理，圖片網址經 AdminCore.sanitizeImageUrl 驗證
 * 2. 零硬編碼私有網域或密鑰，所有寫入皆經 AdminCore.apiPost 安全通道傳送
 * 3. 一鍵自動歸檔上架採前後端雙重鎖定，僅允許「從未上架且無已綁定圖片」商品，杜絕已下架商品誤上架
 */
window.AdminProducts = {
  PAGE_SIZE: 50,
  AUTO_BIND_CHUNK_SIZE: 5, // 每批處理 5 件，兼顧 Drive 全域抓圖速度與防 GAS 逾時

  // 備援預設雙層分類（正常情況由後端 CategoryDB 即時提供）
  FALLBACK_CATEGORIES: [
    { name: '新品專區 NEW IN', type: 'AUTO_NEW', sortOrder: 10, children: [] },
    { name: 'Wiggle Wiggle', type: 'NORMAL', sortOrder: 20, children: [] },
    {
      name: '飾品 JEWELRY',
      type: 'NORMAL',
      sortOrder: 30,
      children: ['日常配飾／戒指', '日常配飾／耳環', '日常配飾／項鍊', '日常配飾／手環 手鍊', '輕奢銀耀系列']
    },
    {
      name: '髮飾 HAIR ACCESSORIES',
      type: 'NORMAL',
      sortOrder: 40,
      children: ['Hairpin 髮夾／鯊魚夾', 'Scrunchie 髮圈／大腸髮圈']
    }
  ],

  currentPage: 1,
  rawDriveImages: [],
  selectedQueue: [],
  matchedFolderName: '',
  activeProductId: '',
  previewingFileId: '',
  lastPreviewInfo: null,
  lightboxZoomMode: 'fit',

  editMode: 'EDIT',
  editingProductId: '',
  quickCatProduct: null,

  // 批量自動歸檔上架狀態
  isAutoBinding: false,
  autoBindTargets: [],

  init: function() {
    const searchEl = document.getElementById('prod-search');
    const filterEl = document.getElementById('prod-filter');
    const catFilterEl = document.getElementById('prod-cat-filter');

    if (searchEl) searchEl.addEventListener('input', () => this.renderTable(true));
    if (filterEl) filterEl.addEventListener('change', () => this.renderTable(true));
    if (catFilterEl) catFilterEl.addEventListener('change', () => this.renderTable(true));

    const switchReadyFilter = () => {
      if (filterEl) filterEl.value = 'READY_MATCH';
      if (catFilterEl) catFilterEl.value = 'ALL';
      if (searchEl) searchEl.value = '';
      this.renderTable(true);
    };
    const kpiReady = document.getElementById('kpi-card-ready');
    const btnReady = document.getElementById('btn-filter-ready');
    if (kpiReady) kpiReady.addEventListener('click', switchReadyFilter);
    if (btnReady) btnReady.addEventListener('click', switchReadyFilter);

    // 主檔編輯與新增彈窗
    document.getElementById('btn-create-product').addEventListener('click', () => this.openEditModal(null));
    document.getElementById('btn-close-edit-x').addEventListener('click', () => this.closeEditModal());
    document.getElementById('btn-cancel-edit').addEventListener('click', () => this.closeEditModal());
    document.getElementById('btn-save-edit').addEventListener('click', () => this.saveProductEdit());

    // 網站圖庫與上架彈窗（含大分類 -> 小分類連動）
    document.getElementById('btn-close-modal-x').addEventListener('click', () => this.closeMatchModal());
    document.getElementById('btn-cancel-modal').addEventListener('click', () => this.closeMatchModal());
    document.getElementById('raw-img-search').addEventListener('input', () => this.renderRawImageList());
    document.getElementById('btn-select-all-raw').addEventListener('click', () => this.selectAllRawImages());
    document.getElementById('btn-clear-all-raw').addEventListener('click', () => this.clearAllRawImages());
    document.getElementById('btn-upload-bind').addEventListener('click', () => this.confirmBindShowcase());

    const webMainSel = document.getElementById('web-inp-main-cat');
    if (webMainSel) {
      webMainSel.addEventListener('change', () => {
        this.populateSubCatSelect('web-inp-sub-cat', webMainSel.value, '');
      });
    }

    // 快速定位雙層分類彈窗（含大分類 -> 小分類連動）
    const btnCloseQcatX = document.getElementById('btn-close-qcat-x');
    const btnCancelQcat = document.getElementById('btn-cancel-qcat');
    const btnSaveQcat = document.getElementById('btn-save-qcat');
    if (btnCloseQcatX) btnCloseQcatX.addEventListener('click', () => this.closeQuickCatModal());
    if (btnCancelQcat) btnCancelQcat.addEventListener('click', () => this.closeQuickCatModal());
    if (btnSaveQcat) btnSaveQcat.addEventListener('click', () => this.saveQuickCategory());

    const quickMainSel = document.getElementById('quick-cat-main');
    if (quickMainSel) {
      quickMainSel.addEventListener('change', () => {
        this.populateSubCatSelect('quick-cat-sub', quickMainSel.value, '');
      });
    }

    // 安全一鍵自動歸檔上架按鈕與彈窗事件
    const btnAutoBind = document.getElementById('btn-auto-bind-unpublished');
    const btnCloseAutoX = document.getElementById('btn-close-autobind-x');
    const btnCancelAuto = document.getElementById('btn-cancel-autobind');
    const btnConfirmAuto = document.getElementById('btn-confirm-autobind');
    if (btnAutoBind) btnAutoBind.addEventListener('click', () => this.openAutoBindModal());
    if (btnCloseAutoX) btnCloseAutoX.addEventListener('click', () => this.closeAutoBindModal());
    if (btnCancelAuto) btnCancelAuto.addEventListener('click', () => this.closeAutoBindModal());
    if (btnConfirmAuto) btnConfirmAuto.addEventListener('click', () => this.executeAutoBindUnpublished());

    const previewImg = document.getElementById('preview-cdn-img');
    if (previewImg) {
      previewImg.addEventListener('click', () => this.openHdLightbox());
    }

    this.setupHdLightbox();
  },

  // ================= 0. 雙層分類樹與連動下拉選單輔助 =================

  getCategoryTree: function() {
    if (Array.isArray(AdminState.categories) && AdminState.categories.length > 0) {
      return AdminState.categories;
    }
    return this.FALLBACK_CATEGORIES;
  },

  getAssignableCategories: function() {
    return this.getCategoryTree().filter(g => g.type !== 'AUTO_NEW');
  },

  populateCategorySelectors: function(mainSelId, subSelId, selectedMain, selectedSub) {
    const mainSel = document.getElementById(mainSelId);
    if (!mainSel) return;

    const groups = this.getAssignableCategories();
    const curMain = String(selectedMain || '').trim();

    mainSel.textContent = '';

    const emptyOpt = document.createElement('option');
    emptyOpt.value = '';
    emptyOpt.textContent = '（未指定大分類）';
    mainSel.appendChild(emptyOpt);

    const groupNames = [];
    groups.forEach(g => {
      groupNames.push(g.name);
      const opt = document.createElement('option');
      opt.value = g.name;
      opt.textContent = g.name;
      mainSel.appendChild(opt);
    });

    if (curMain && groupNames.indexOf(curMain) === -1) {
      const legacyOpt = document.createElement('option');
      legacyOpt.value = curMain;
      legacyOpt.textContent = curMain + '（既有分類）';
      mainSel.appendChild(legacyOpt);
    }

    mainSel.value = curMain;
    this.populateSubCatSelect(subSelId, curMain, selectedSub);
  },

  populateSubCatSelect: function(subSelId, mainName, selectedSub) {
    const subSel = document.getElementById(subSelId);
    if (!subSel) return;

    const cleanMain = String(mainName || '').trim();
    const curSub = String(selectedSub || '').trim();
    const group = this.getAssignableCategories().find(g => g.name === cleanMain);
    const children = (group && Array.isArray(group.children)) ? group.children : [];

    subSel.textContent = '';

    if (!cleanMain) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '請先選擇大分類';
      subSel.appendChild(opt);
      subSel.disabled = true;
      subSel.value = '';
      return;
    }

    if (children.length === 0 && !curSub) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '（此大類無細分小分類）';
      subSel.appendChild(opt);
      subSel.disabled = true;
      subSel.value = '';
      return;
    }

    subSel.disabled = false;

    const noneOpt = document.createElement('option');
    noneOpt.value = '';
    noneOpt.textContent = '（僅歸屬大分類／不指定小分類）';
    subSel.appendChild(noneOpt);

    children.forEach(subName => {
      const opt = document.createElement('option');
      opt.value = subName;
      opt.textContent = subName;
      subSel.appendChild(opt);
    });

    if (curSub && children.indexOf(curSub) === -1) {
      const legacyOpt = document.createElement('option');
      legacyOpt.value = curSub;
      legacyOpt.textContent = curSub + '（既有小分類）';
      subSel.appendChild(legacyOpt);
    }

    subSel.value = curSub;
  },

  syncCategoryFilterDropdown: function() {
    const sel = document.getElementById('prod-cat-filter');
    if (!sel) return;

    const prevVal = sel.value || 'ALL';
    sel.textContent = '';

    const baseOpts = [
      { value: 'ALL', label: '全部分類定位' },
      { value: 'UNSET', label: '尚未設定前台分類' }
    ];
    baseOpts.forEach(o => {
      const opt = document.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      sel.appendChild(opt);
    });

    this.getAssignableCategories().forEach(g => {
      const optMain = document.createElement('option');
      optMain.value = 'MAIN::' + g.name;
      optMain.textContent = '大類：' + g.name;
      sel.appendChild(optMain);

      (g.children || []).forEach(sub => {
        const optSub = document.createElement('option');
        optSub.value = 'SUB::' + g.name + '||' + sub;
        optSub.textContent = '　↳ ' + sub;
        sel.appendChild(optSub);
      });
    });

    if (Array.from(sel.options).some(o => o.value === prevVal)) {
      sel.value = prevVal;
    } else {
      sel.value = 'ALL';
    }
  },

  // ================= 0B. 安全一鍵自動抓圖歸檔上架（嚴格排除下架 / 已上架 / 已有圖商品） =================

  /**
   * 嚴格篩選符合安全條件之商品：
   * 1. 從未建入網站呈現庫（!web.exists）且狀態嚴格等於「未上架」（絕不包含「下架 / 已下架 / 上架」）
   * 2. 尚無任何已綁定圖片（無主圖 ID 且無次圖清單）
   * 3. 雲端原檔區已偵測到對應編號之資料夾（Boolean(p._matchedFolder)）
   */
  getAutoBindEligibleProducts: function() {
    return (AdminState.products || []).filter(p => {
      const web = p._web || {};
      const status = String(p['狀態'] || '').trim();
      const hasBoundImages = Boolean(web.coverId) || (Array.isArray(web.galleryIds) && web.galleryIds.length > 0);
      return !web.exists && status === '未上架' && !hasBoundImages && Boolean(p._matchedFolder);
    });
  },

  /**
   * 統計雲端有原圖資料夾但因「已下架／已上架／已有圖」而被安全鎖排除之商品數
   */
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
      btn.textContent = `🤖 一鍵自動歸檔上架 (${eligible.length})`;
    } else {
      btn.style.display = 'none';
    }
  },

  openAutoBindModal: function() {
    if (this.isAutoBinding) return;

    const eligible = this.getAutoBindEligibleProducts();
    const excludedCount = this.getAutoBindExcludedWithFolderCount();
    this.autoBindTargets = eligible;

    const summaryEl = document.getElementById('auto-bind-summary');
    const listEl = document.getElementById('auto-bind-preview-list');
    const progEl = document.getElementById('auto-bind-progress-box');
    const confirmBtn = document.getElementById('btn-confirm-autobind');
    const cancelBtn = document.getElementById('btn-cancel-autobind');
    const esc = AdminCore.escapeHtml;

    if (progEl) {
      progEl.style.display = 'none';
      progEl.textContent = '';
    }
    if (cancelBtn) {
      cancelBtn.disabled = false;
      cancelBtn.textContent = '取消關閉';
    }

    if (eligible.length === 0) {
      summaryEl.innerHTML = '目前沒有符合條件的「<strong>未上架且未綁圖</strong>」商品。';
      listEl.innerHTML = '<div style="color:#64748b; text-align:center; padding:18px;">所有已偵測到原圖之商品皆已完成上架或處於下架保護狀態。</div>';
      confirmBtn.style.display = 'none';
      document.getElementById('auto-bind-modal').classList.add('open');
      return;
    }

    summaryEl.innerHTML = `
      <div>• 本次符合安全條件、預計自動抓圖上架：<strong>${eligible.length} 件</strong>（皆為從未上架且無圖之新商品）</div>
      <div style="font-size:12px; color:#15803d; margin-top:2px;">• 🛡️ 安全鎖已自動排除「已下架／已上架／已有圖片」商品共 <strong>${excludedCount} 件</strong>，絕不誤上架。</div>
    `;

    const rowsHtml = eligible.map((p, idx) => `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:6px 4px; border-bottom:1px solid #e2e8f0;">
        <div style="min-width:0; flex:1;">
          <strong>${idx + 1}. ${esc(p.id)}</strong>
          <span style="color:#475569; margin-left:6px;">${esc(p.name)}</span>
        </div>
        <span class="pill pill-ready" style="flex-shrink:0;">📁 ${esc(p._matchedFolder)}</span>
      </div>
    `).join('');
    listEl.innerHTML = rowsHtml;

    confirmBtn.style.display = 'inline-flex';
    confirmBtn.disabled = false;
    confirmBtn.textContent = `⚠️ 我已確認警示，開始批量自動歸檔上架 (${eligible.length} 件)`;

    document.getElementById('auto-bind-modal').classList.add('open');
  },

  executeAutoBindUnpublished: async function() {
    if (this.isAutoBinding) return;

    const targets = this.autoBindTargets.slice();
    if (targets.length === 0) return;

    const doubleCheckMsg = [
      '⚠️ 最後安全確認：即將執行「一鍵自動抓圖歸檔上架」',
      `• 預計處理商品：${targets.length} 件（僅限未上架且未綁圖）`,
      '• 嚴格保護：後端將再次驗證，已下架 / 已上架 / 已有圖商品一律拒絕處理',
      '• 自動規則：依雲端檔名自然排序，第 1 張自動設為主圖並公開上架',
      '• 後續動作：完成後請務必人工複核主圖順序與設定雙層分類',
      '',
      '確認要立即開始分批執行嗎？'
    ].join('\n');

    if (!confirm(doubleCheckMsg)) return;

    this.isAutoBinding = true;
    const confirmBtn = document.getElementById('btn-confirm-autobind');
    const cancelBtn = document.getElementById('btn-cancel-autobind');
    const closeXBtn = document.getElementById('btn-close-autobind-x');
    const progEl = document.getElementById('auto-bind-progress-box');
    const listEl = document.getElementById('auto-bind-preview-list');
    const esc = AdminCore.escapeHtml;

    confirmBtn.disabled = true;
    cancelBtn.disabled = true;
    if (closeXBtn) closeXBtn.disabled = true;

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
        progEl.textContent = `⏳ 正在全域定位雲端原圖並寫入網站呈現庫：第 ${chunkNo} / ${totalChunks} 批（已完成 ${processedCount} / ${targets.length} 件）...`;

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

      // 渲染完成報告與後續人工複核名單
      const hasAnyIssue = allErrors.length > 0 || allSkippedNoImages.length > 0;
      progEl.style.background = hasAnyIssue ? '#fffbeb' : '#f0fdf4';
      progEl.style.borderColor = hasAnyIssue ? '#f59e0b' : '#86efac';
      progEl.style.color = hasAnyIssue ? '#92400e' : '#166534';

      const summaryParts = [
        `<div style="font-weight:700; margin-bottom:4px;">✅ 批量自動歸檔上架完成！（共成功上架 ${allSucceeded.length} 件）</div>`,
        `<div>👉 <strong>後續必做確認：</strong>請於下方商品列表檢視剛上架品項，確認「主圖順序」並點「🏷️ 定位分類」指派大／小分類。</div>`
      ];
      if (allSkippedNoImages.length > 0) {
        summaryParts.push(`<div style="margin-top:4px;">• ⚠️ 雲端資料夾內無圖片已略過（${allSkippedNoImages.length} 件）：<code>${esc(allSkippedNoImages.join('、'))}</code></div>`);
      }
      if (allSkippedOffShelf.length > 0 || allSkippedPublished.length > 0 || allSkippedHasImages.length > 0) {
        const blockedTotal = allSkippedOffShelf.length + allSkippedPublished.length + allSkippedHasImages.length;
        summaryParts.push(`<div style="margin-top:4px;">• 🛡️ 後端安全鎖攔截（下架／已上架／已有圖共 ${blockedTotal} 件）：絕無誤上架。</div>`);
      }
      if (allErrors.length > 0) {
        const errText = allErrors.map(e => `${e.id}(${e.reason})`).join('；');
        summaryParts.push(`<div style="margin-top:4px; color:#b91c1c;">• ❌ 發生異常（${allErrors.length} 件）：${esc(errText)}</div>`);
      }
      progEl.innerHTML = summaryParts.join('');

      if (allSucceeded.length > 0) {
        listEl.innerHTML = allSucceeded.map((item, idx) => `
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:6px 4px; border-bottom:1px solid #e2e8f0; background:#f0fdf4;">
            <div style="min-width:0; flex:1;">
              <strong>✅ ${idx + 1}. ${esc(item.id)}</strong>
              <span style="color:#475569; margin-left:6px; font-size:11.5px;">📁 ${esc(item.folderPath)}</span>
            </div>
            <span class="pill pill-ok" style="flex-shrink:0;">已上架・${Number(item.photoCount || 0)} 張圖</span>
          </div>
        `).join('');
      } else {
        listEl.innerHTML = '<div style="color:#64748b; text-align:center; padding:18px;">本次沒有任何商品寫入上架（請檢視上方略過或異常說明）。</div>';
      }

      confirmBtn.style.display = 'none';
      cancelBtn.textContent = '✅ 完成並關閉（開始人工複核）';

      // 立即刷新後台主檔與 KPI 數字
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
  },

  // ================= 1. 商品主檔與官網狀態列表 =================

  renderTable: function(resetPage = false) {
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
        const mainCat = String(web.mainCategory || '').trim();
        const subCat = String(web.subCategory || '').trim();
        const combinedCat = String(web.category || '').trim();

        if (catFilter === 'UNSET' && mainCat !== '') return false;
        if (catFilter.startsWith('MAIN::')) {
          if (mainCat !== catFilter.slice(6)) return false;
        } else if (catFilter.startsWith('SUB::')) {
          const [tMain, tSub] = catFilter.slice(5).split('||');
          if (mainCat !== tMain || subCat !== tSub) return false;
        }

        if (kw) {
          const hitText = Object.keys(p)
            .filter(k => !k.startsWith('_'))
            .some(k => String(p[k] !== null && p[k] !== undefined ? p[k] : '').toLowerCase().includes(kw)) ||
            String(web.title || '').toLowerCase().includes(kw) ||
            mainCat.toLowerCase().includes(kw) ||
            subCat.toLowerCase().includes(kw) ||
            combinedCat.toLowerCase().includes(kw);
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
        const priceHtml = web.price !== '' && web.price !== undefined
          ? `<div>NT$ ${masterPriceNum.toLocaleString()}</div><div style="font-size:11px; color:#15803d;">官網：NT$ ${Number(web.price).toLocaleString()}</div>`
          : `<div>NT$ ${masterPriceNum.toLocaleString()}</div>`;

        const webTags = [];
        if (web.mainCategory) {
          webTags.push(`<span class="pill pill-ok" style="margin:2px;">🏷️ ${esc(web.mainCategory)}</span>`);
          if (web.subCategory) {
            webTags.push(`<span class="pill pill-new" style="margin:2px;">↳ ${esc(web.subCategory)}</span>`);
          }
        } else {
          webTags.push(`<span class="pill pill-wait" style="margin:2px;">未設分類</span>`);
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
            <button class="btn btn-outline btn-quick-cat" title="快速設定官網雙層分類與排序">🏷️ 定位分類</button>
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

  // ================= 1B. 官網雙層分類與排序快速定位彈窗 =================

  openQuickCatModal: function(product) {
    this.quickCatProduct = product;
    const web = product._web || {};

    document.getElementById('quick-cat-title').textContent =
      `🏷️ 設定官網雙層分類與排序：[${product.id}] ${product.name}`;

    this.populateCategorySelectors('quick-cat-main', 'quick-cat-sub', web.mainCategory || '', web.subCategory || '');
    document.getElementById('quick-cat-sort').value = web.sortOrder !== undefined ? web.sortOrder : 100;
    document.getElementById('quick-cat-modal').classList.add('open');
  },

  saveQuickCategory: async function() {
    const p = this.quickCatProduct;
    if (!p) return;

    const web = p._web || {};
    const mainVal = document.getElementById('quick-cat-main').value.trim();
    const subEl = document.getElementById('quick-cat-sub');
    const subVal = subEl.disabled ? '' : subEl.value.trim();
    const sortVal = document.getElementById('quick-cat-sort').value;
    const hasPhotos = Array.isArray(web.galleryIds) && web.galleryIds.length > 0;

    const btn = document.getElementById('btn-save-qcat');
    btn.disabled = true;
    btn.textContent = '⏳ 寫入雙層分類定位中...';

    try {
      const res = await AdminCore.apiPost('bindWebsiteShowcase', {
        productId: String(p.id),
        status: web.exists ? (web.status === '上架' ? '上架' : '下架') : (hasPhotos ? '上架' : '下架'),
        sortOrder: sortVal,
        mainCategory: mainVal,
        subCategory: subVal,
        category: subVal ? (mainVal ? (mainVal + ' > ' + subVal) : subVal) : mainVal,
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
      btn.textContent = '💾 儲存雙層分類定位';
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
      : '＋ 新增商品至進銷存主檔（支援同步上傳原圖並上架官網）';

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

  // ================= 3. 零拷貝圖庫選圖、排序與網站呈現庫寫入 =================

  openMatchModal: async function(product) {
    this.activeProductId = String(product.id);
    this.selectedQueue = [];
    this.previewingFileId = '';
    this.lastPreviewInfo = null;
    this.matchedFolderName = '';

    const web = product._web || {};
    const masterPrice = Number(product.price || 0);

    document.getElementById('web-inp-status').value = (web.status === '下架') ? '下架' : '上架';
    document.getElementById('web-inp-sort').value = web.sortOrder !== undefined ? web.sortOrder : 100;
    this.populateCategorySelectors('web-inp-main-cat', 'web-inp-sub-cat', web.mainCategory || '', web.subCategory || '');

    const priceInp = document.getElementById('web-inp-price');
    priceInp.value = web.price || '';
    priceInp.placeholder = masterPrice > 0
      ? `留空即抓主檔售價（目前主檔：NT$ ${masterPrice.toLocaleString()}）`
      : '留空即抓主檔售價（主檔目前無售價，前台將顯示洽詢）';

    document.getElementById('web-inp-title').value = web.title || '';
    document.getElementById('web-inp-desc').value = web.description || '';

    this._resetPreviewStage('正在讀取雲端原檔資料夾 [' + this.activeProductId + ']...');

    document.getElementById('match-modal-title').textContent = `形象網站圖庫與上架設定：[${product.id}] ${product.name}`;
    document.getElementById('match-status-text').textContent = '正在全域定位對應編號的雲端原檔資料夾...';
    document.getElementById('raw-img-search').value = '';
    this.renderSelectedQueue();
    document.getElementById('match-modal').classList.add('open');

    const listEl = document.getElementById('drive-raw-list');
    listEl.innerHTML = '讀取雲端資料夾 [' + AdminCore.escapeHtml(this.activeProductId) + '] 中...';

    try {
      const data = await AdminCore.apiGet('getRawImages', { productId: this.activeProductId });
      if (data.status !== 'success') {
        if (AdminCore.handleAuthFailure(data.message)) return;
        throw new Error(data.message);
      }

      this.matchedFolderName = data.matchedFolderName || '';
      this.rawDriveImages = data.images || [];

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
        ? `✅ 已定位原檔路徑《${this.matchedFolderName}》（共 ${this.rawDriveImages.length} 張）。勾選並選好雙層分類後，按右下角即可秒存上架。`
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
      listEl.innerHTML = '<div class="queue-empty" style="padding:30px 10px;">尚未勾選任何照片（請於左側打勾，第 1 張自動成為網站主圖）</div>';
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
    statusEl.textContent = '⚡ 正在將原圖 File ID 與雙層分類寫入形象網站庫...';

    try {
      const galleryIds = this.selectedQueue.map(img => img.id);
      const mainVal = document.getElementById('web-inp-main-cat').value.trim();
      const subEl = document.getElementById('web-inp-sub-cat');
      const subVal = subEl.disabled ? '' : subEl.value.trim();

      const res = await AdminCore.apiPost('bindWebsiteShowcase', {
        productId: this.activeProductId,
        status: document.getElementById('web-inp-status').value,
        sortOrder: document.getElementById('web-inp-sort').value,
        mainCategory: mainVal,
        subCategory: subVal,
        category: subVal ? (mainVal ? (mainVal + ' > ' + subVal) : subVal) : mainVal,
        price: document.getElementById('web-inp-price').value.trim(),
        title: document.getElementById('web-inp-title').value.trim(),
        description: document.getElementById('web-inp-desc').value.trim(),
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
    document.getElementById('match-modal').classList.remove('open');
  }
};
