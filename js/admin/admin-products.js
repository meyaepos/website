/**
 * 模組 2：進銷存商品主檔管理、官網單一主分類定位、零拷貝圖庫選圖排序、安全一鍵自動歸檔上架引擎
 * 內建第一階段基礎資安防護：
 * 1. 所有動態字串皆經 AdminCore.escapeHtml 或 textContent 處理，圖片網址經 AdminCore.sanitizeImageUrl 驗證
 * 2. 零硬編碼私有網域或密鑰，所有讀取與寫入皆經 AdminCore.apiPost 安全通道傳送
 * 3. 一鍵自動歸檔上架採前後端雙重鎖定，僅允許「從未上架且無已綁定圖片」商品，杜絕已下架商品誤上架
 * 4. 單一主分類鎖定：「輕奢銀耀系列」改由前台定價 ≥ 2,000 動態歸屬，不寫入資料庫分類以防報表重複計數
 */
window.AdminProducts = {
  PAGE_SIZE: 50,
  AUTO_BIND_CHUNK_SIZE: 5,

  IP_CATEGORY_NAME: '品牌授權IP商品',
  LEGACY_IP_CATEGORY_NAME: 'Wiggle Wiggle',
  LUXURY_VIRTUAL_NAME: '輕奢銀耀系列',
  LUXURY_MIN_PRICE: 2000,

  // 備援預設雙層分類（正常情況由後端 CategoryDB 即時提供；輕奢銀耀為前台動態館不列於此）
  FALLBACK_CATEGORIES: [
    { name: '新品專區 NEW IN', type: 'AUTO_NEW', sortOrder: 10, children: [] },
    { name: '品牌授權IP商品', type: 'NORMAL', sortOrder: 20, children: [] },
    {
      name: '飾品 JEWELRY',
      type: 'NORMAL',
      sortOrder: 30,
      children: ['日常配飾／戒指', '日常配飾／耳環', '日常配飾／項鍊', '日常配飾／手環 手鍊']
    },
    {
      name: '髮飾 HAIR ACCESSORIES',
      type: 'NORMAL',
      sortOrder: 40,
      children: ['Hairpin 髮夾／鯊魚夾', 'Scrunchie 髮圈／大腸髮圈']
    }
  ],

  // 備援單一最相關分類關鍵字規則（與後端 CategoryDB 同步；優先順序：品牌授權IP商品 > 飾品/髮飾精準品項）
  FALLBACK_CATEGORY_RULES: [
    {
      main: '品牌授權IP商品',
      sub: '',
      keywords: ['wiggle', '品牌授權', '授權ip', '聯名ip', '三麗鷗', '庫洛米', '美樂蒂', '凱蒂貓', 'hello kitty', '史努比', 'snoopy', '蠟筆小新', '吉伊卡哇', 'chiikawa', '迪士尼', 'care bears', '線條小狗']
    },
    { main: '飾品 JEWELRY', sub: '日常配飾／戒指', keywords: ['戒指', '對戒', '尾戒', '指環', '線戒', '開口戒', '活口戒', '鑽戒', '銀戒', '素戒'] },
    { main: '飾品 JEWELRY', sub: '日常配飾／耳環', keywords: ['耳環', '耳針', '耳夾', '耳扣', '耳骨', '耳釘', '耳線', '耳墜', '耳勾', '耳掛'] },
    { main: '飾品 JEWELRY', sub: '日常配飾／項鍊', keywords: ['項鍊', '項鏈', '鎖骨鍊', '鎖骨鏈', '頸鍊', '頸鏈', '墜飾', '吊墜', '毛衣鍊'] },
    { main: '飾品 JEWELRY', sub: '日常配飾／手環 手鍊', keywords: ['手鍊', '手鏈', '手環', '手鐲', '腳鍊', '腳鏈', '手繩'] },
    { main: '髮飾 HAIR ACCESSORIES', sub: 'Hairpin 髮夾／鯊魚夾', keywords: ['髮夾', '發夾', '鯊魚夾', '鴨嘴夾', '抓夾', '邊夾', '一字夾', '香蕉夾', '彈簧夾', '瀏海夾', '水滴夾', 'bb夾', 'hairpin'] },
    { main: '髮飾 HAIR ACCESSORIES', sub: 'Scrunchie 髮圈／大腸髮圈', keywords: ['髮圈', '發圈', '大腸', '髮束', '髮繩', '髮帶', '馬尾扣', 'scrunchie'] }
  ],

  currentPage: 1,
  rawDriveImages: [],
  selectedQueue: [],
  matchedFolderName: '',
  activeProductId: '',
  activeMatchProduct: null,
  webCatManuallyEdited: false,
  previewingFileId: '',
  lastPreviewInfo: null,
  lightboxZoomMode: 'fit',

  editMode: 'EDIT',
  editingProductId: '',
  quickCatProduct: null,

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

    // 一鍵自動補齊未分類商品按鈕
    const btnAutoClassify = document.getElementById('btn-auto-classify-unset');
    if (btnAutoClassify) btnAutoClassify.addEventListener('click', () => this.runAutoClassifyUnset());

    // 主檔編輯與新增彈窗
    document.getElementById('btn-create-product').addEventListener('click', () => this.openEditModal(null));
    document.getElementById('btn-close-edit-x').addEventListener('click', () => this.closeEditModal());
    document.getElementById('btn-cancel-edit').addEventListener('click', () => this.closeEditModal());
    document.getElementById('btn-save-edit').addEventListener('click', () => this.saveProductEdit());

    // 網站圖庫與上架彈窗
    document.getElementById('btn-close-modal-x').addEventListener('click', () => this.closeMatchModal());
    document.getElementById('btn-cancel-modal').addEventListener('click', () => this.closeMatchModal());
    document.getElementById('raw-img-search').addEventListener('input', () => this.renderRawImageList());
    document.getElementById('btn-select-all-raw').addEventListener('click', () => this.selectAllRawImages());
    document.getElementById('btn-clear-all-raw').addEventListener('click', () => this.clearAllRawImages());
    document.getElementById('btn-upload-bind').addEventListener('click', () => this.confirmBindShowcase());

    const btnWebSuggest = document.getElementById('btn-web-suggest-cat');
    if (btnWebSuggest) {
      btnWebSuggest.addEventListener('click', () => this.applyAutoSuggestionToMatchModal(true));
    }

    // 快速定位單一主分類彈窗
    const btnCloseQcatX = document.getElementById('btn-close-qcat-x');
    const btnCancelQcat = document.getElementById('btn-cancel-qcat');
    const btnSaveQcat = document.getElementById('btn-save-qcat');
    const btnQcatSuggest = document.getElementById('btn-qcat-suggest');
    if (btnCloseQcatX) btnCloseQcatX.addEventListener('click', () => this.closeQuickCatModal());
    if (btnCancelQcat) btnCancelQcat.addEventListener('click', () => this.closeQuickCatModal());
    if (btnSaveQcat) btnSaveQcat.addEventListener('click', () => this.saveQuickCategory());
    if (btnQcatSuggest) btnQcatSuggest.addEventListener('click', () => this.applyAutoSuggestionToQuickModal(true));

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

  // ================= 0. 單一主分類樹、最相關單項自動判定與單選介面引擎 =================

  normalizeMainCategoryName: function(rawName) {
    const clean = String(rawName || '').trim();
    if (clean.toLowerCase() === this.LEGACY_IP_CATEGORY_NAME.toLowerCase()) {
      return this.IP_CATEGORY_NAME;
    }
    return clean;
  },

  getEffectivePriceNum: function(product) {
    const web = (product && product._web) ? product._web : {};
    const raw = (web.price !== '' && web.price !== undefined && web.price !== null) ? web.price : (product ? product.price : 0);
    const num = Number(String(raw || '').replace(/[^0-9.-]/g, ''));
    return Number.isFinite(num) && num > 0 ? num : 0;
  },

  getCategoryTree: function() {
    const source = (Array.isArray(AdminState.categories) && AdminState.categories.length > 0)
      ? AdminState.categories
      : this.FALLBACK_CATEGORIES;

    const normalized = [];
    const seen = new Set();

    source.forEach(g => {
      if (!g || !g.name) return;
      const cleanName = this.normalizeMainCategoryName(g.name);
      if (cleanName === this.LUXURY_VIRTUAL_NAME || seen.has(cleanName)) return;
      seen.add(cleanName);

      const children = Array.isArray(g.children)
        ? g.children
            .map(c => String(c || '').trim())
            .filter(c => c && c !== this.LUXURY_VIRTUAL_NAME)
        : [];

      normalized.push({
        name: cleanName,
        type: g.type || 'NORMAL',
        sortOrder: Number(g.sortOrder) || 100,
        children: children
      });
    });

    return normalized;
  },

  getAssignableCategories: function() {
    return this.getCategoryTree().filter(g => g.type !== 'AUTO_NEW' && g.type !== 'AUTO_PRICE_2000');
  },

  getActiveCategoryRules: function() {
    const rawRules = (Array.isArray(AdminState.categoryRules) && AdminState.categoryRules.length > 0)
      ? AdminState.categoryRules
      : this.FALLBACK_CATEGORY_RULES;

    const cleaned = [];
    rawRules.forEach(rule => {
      if (!rule) return;
      const main = this.normalizeMainCategoryName(rule.main);
      const sub = String(rule.sub || '').trim();
      // 嚴格排除輕奢銀耀靜態規則（改由定價 >= 2,000 自動虛擬呈現）
      if (!main || main === this.LUXURY_VIRTUAL_NAME || sub === this.LUXURY_VIRTUAL_NAME) return;
      const kws = Array.isArray(rule.keywords)
        ? rule.keywords.map(k => String(k || '').trim()).filter(Boolean)
        : [];
      if (kws.length === 0) return;
      cleaned.push({ main, sub, keywords: kws });
    });

    return cleaned.length > 0 ? cleaned : this.FALLBACK_CATEGORY_RULES;
  },

  /**
   * 取得商品的單一主分類（陣列長度固定為 0 或 1；自動將 Wiggle Wiggle 轉為「品牌授權IP商品」並濾除舊「輕奢銀耀系列」）
   */
  getProductCategoriesList: function(product) {
    const web = (product && product._web) ? product._web : {};
    const candidates = [];

    if (Array.isArray(web.categories) && web.categories.length > 0) {
      web.categories.forEach(c => {
        if (!c || (!c.main && !c.sub)) return;
        const main = this.normalizeMainCategoryName(c.main);
        const sub = String(c.sub || '').trim();
        if (main === this.LUXURY_VIRTUAL_NAME || sub === this.LUXURY_VIRTUAL_NAME) return;
        if (main || sub) candidates.push({ main, sub });
      });
    } else {
      const m = this.normalizeMainCategoryName(web.mainCategory);
      const s = String(web.subCategory || '').trim();
      if ((m || s) && m !== this.LUXURY_VIRTUAL_NAME && s !== this.LUXURY_VIRTUAL_NAME) {
        candidates.push({ main: m, sub: s });
      }
    }

    if (candidates.length === 0) return [];
    // 若舊資料仍殘留多重分類，優先保留「品牌授權IP商品」，否則取第 1 個主分類
    const ipHit = candidates.find(c => c.main === this.IP_CATEGORY_NAME);
    return [ipHit || candidates[0]];
  },

  formatCategoriesDisplay: function(catList) {
    const first = Array.isArray(catList) && catList.length > 0 ? catList[0] : null;
    if (!first) return '';
    return first.sub ? (first.main ? `${first.main} > ${first.sub}` : first.sub) : first.main;
  },

  /**
   * 本地即時單一最相關分類判定（與後端 CategoryDB 單一分類評分規則一致，僅回傳 0 或 1 筆）
   */
  suggestCategoriesLocally: function(productName, folderPath) {
    const nameText = String(productName || '').toLowerCase().trim();
    const parts = String(folderPath || '').split('/').map(s => s.trim()).filter(Boolean);
    const parentPath = (parts.length > 1 ? parts.slice(0, -1).join(' ') : '').toLowerCase().trim();
    if (!nameText && !parentPath) return [];

    const rules = this.getActiveCategoryRules();
    let bestRule = null;
    let bestScore = -1;

    rules.forEach((rule, idx) => {
      let ruleBestScore = -1;
      rule.keywords.forEach(kw => {
        const kwLower = String(kw || '').toLowerCase().trim();
        if (!kwLower) return;

        let score = -1;
        if (nameText && nameText.indexOf(kwLower) !== -1) {
          score = 100 + kwLower.length * 5;
        } else if (parentPath && parentPath.indexOf(kwLower) !== -1) {
          score = 30 + kwLower.length * 2;
        }

        if (score > 0) {
          // 品牌授權IP商品具備最高業務優先權，避免授權IP品項被歸到一般飾品／髮飾
          if (rule.main === this.IP_CATEGORY_NAME) score += 200;
          // 規則順序越前在同分時微幅優先
          score -= idx * 0.01;
          if (score > ruleBestScore) ruleBestScore = score;
        }
      });

      if (ruleBestScore > bestScore) {
        bestScore = ruleBestScore;
        bestRule = { main: rule.main, sub: rule.sub };
      }
    });

    return bestRule ? [bestRule] : [];
  },

  /**
   * 純 DOM 安全渲染「單一主分類」單選膠囊介面（防 XSS；點選新分類自動取消舊勾選，重覆點可清空）
   */
  renderMultiCategoryCheckboxes: function(containerId, selectedList, onToggleCallback) {
    const box = document.getElementById(containerId);
    if (!box) return;
    box.textContent = '';

    const normalizedSelected = Array.isArray(selectedList) && selectedList.length > 0 ? [selectedList[0]] : [];
    const selectedKeys = new Set(
      normalizedSelected.map(c => `${this.normalizeMainCategoryName(c.main)}||${String(c.sub || '').trim()}`)
    );
    const renderedKeys = new Set();

    const styleChip = (label, isOn) => {
      label.style.borderColor = isOn ? '#2563eb' : '#cbd5e1';
      label.style.background = isOn ? '#eff6ff' : '#ffffff';
      label.style.color = isOn ? '#1d4ed8' : '#334155';
      label.style.fontWeight = isOn ? '600' : '400';
    };

    const makeChipSingleSelect = (mainVal, subVal, labelText) => {
      const pairKey = `${mainVal}||${subVal}`;
      renderedKeys.add(pairKey);
      const isChecked = selectedKeys.has(pairKey);

      const label = document.createElement('label');
      label.style.cssText = [
        'display:inline-flex',
        'align-items:center',
        'gap:5px',
        'padding:4px 10px',
        'border-radius:16px',
        'cursor:pointer',
        'user-select:none',
        'border:1px solid #cbd5e1',
        'transition:all 0.15s ease'
      ].join(';');
      styleChip(label, isChecked);

      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = isChecked;
      chk.dataset.catMain = mainVal;
      chk.dataset.catSub = subVal;
      chk.style.margin = '0';

      chk.addEventListener('change', () => {
        if (chk.checked) {
          // 強制單選：勾選新類別時自動取消同一容器內其他類別
          box.querySelectorAll('input[type="checkbox"][data-cat-main]').forEach(other => {
            if (other !== chk && other.checked) {
              other.checked = false;
              const otherLabel = other.closest('label');
              if (otherLabel) styleChip(otherLabel, false);
            }
          });
        }
        styleChip(label, chk.checked);
        if (typeof onToggleCallback === 'function') onToggleCallback();
      });

      const span = document.createElement('span');
      span.textContent = labelText;

      label.appendChild(chk);
      label.appendChild(span);
      return label;
    };

    const groups = this.getAssignableCategories();
    groups.forEach((group, gIdx) => {
      const groupWrap = document.createElement('div');
      groupWrap.style.cssText = gIdx > 0 ? 'margin-top:8px; padding-top:8px; border-top:1px dashed #e2e8f0;' : '';

      const children = Array.isArray(group.children) ? group.children : [];
      if (children.length === 0) {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex; flex-wrap:wrap; gap:6px;';
        row.appendChild(makeChipSingleSelect(group.name, '', group.name));
        groupWrap.appendChild(row);
      } else {
        const head = document.createElement('div');
        head.style.cssText = 'font-size:11.5px; font-weight:600; color:#475569; margin-bottom:5px;';
        head.textContent = group.name;
        groupWrap.appendChild(head);

        const row = document.createElement('div');
        row.style.cssText = 'display:flex; flex-wrap:wrap; gap:6px;';
        children.forEach(subName => {
          row.appendChild(makeChipSingleSelect(group.name, subName, subName));
        });
        if (selectedKeys.has(`${group.name}||`)) {
          row.appendChild(makeChipSingleSelect(group.name, '', '（僅歸屬大類）'));
        }
        groupWrap.appendChild(row);
      }

      box.appendChild(groupWrap);
    });

    const extraSelected = normalizedSelected.filter(c => {
      const cleanMain = this.normalizeMainCategoryName(c.main);
      const cleanSub = String(c.sub || '').trim();
      return !renderedKeys.has(`${cleanMain}||${cleanSub}`);
    });
    if (extraSelected.length > 0) {
      const extraWrap = document.createElement('div');
      extraWrap.style.cssText = 'margin-top:8px; padding-top:8px; border-top:1px dashed #e2e8f0;';
      const head = document.createElement('div');
      head.style.cssText = 'font-size:11.5px; font-weight:600; color:#64748b; margin-bottom:5px;';
      head.textContent = '既有自訂分類';
      extraWrap.appendChild(head);

      const row = document.createElement('div');
      row.style.cssText = 'display:flex; flex-wrap:wrap; gap:6px;';
      extraSelected.forEach(c => {
        const cleanMain = this.normalizeMainCategoryName(c.main);
        const cleanSub = String(c.sub || '').trim();
        const text = cleanSub ? `${cleanMain} > ${cleanSub}` : cleanMain;
        row.appendChild(makeChipSingleSelect(cleanMain, cleanSub, text));
      });
      extraWrap.appendChild(row);
      box.appendChild(extraWrap);
    }
  },

  readSelectedCategoriesFromBox: function(containerId) {
    const box = document.getElementById(containerId);
    if (!box) return [];
    const checked = box.querySelector('input[type="checkbox"][data-cat-main]:checked');
    if (!checked) return [];
    return [{
      main: this.normalizeMainCategoryName(checked.dataset.catMain),
      sub: String(checked.dataset.catSub || '').trim()
    }];
  },

  syncCategoryFilterDropdown: function() {
    const sel = document.getElementById('prod-cat-filter');
    if (!sel) return;

    const prevVal = sel.value || 'ALL';
    sel.textContent = '';

    const baseOpts = [
      { value: 'ALL', label: '全部分類定位' },
      { value: 'UNSET', label: '尚未設定前台分類' },
      { value: 'VIRTUAL::LUXURY_2000', label: `💎 輕奢銀耀（定價 ≥ NT$ ${this.LUXURY_MIN_PRICE.toLocaleString()} 自動館）` }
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

  // ================= 0A. 一鍵安全補齊既有無分類商品 =================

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

  // ================= 0B. 安全一鍵自動抓圖歸檔上架（嚴格排除下架 / 已上架 / 已有圖商品） =================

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
      <div>• 本次符合安全條件、預計自動抓圖上架：<strong>${eligible.length} 件</strong>（僅鎖定 <strong>1 個最相關主分類</strong>，定價 ≥ 2,000 前台自動入輕奢銀耀館）</div>
      <div style="font-size:12px; color:#15803d; margin-top:2px;">• 🛡️ 安全鎖已自動排除「已下架／已上架／已有圖片」商品共 <strong>${excludedCount} 件</strong>，絕不誤上架。</div>
    `;

    const rowsHtml = eligible.map((p, idx) => {
      const guessed = this.suggestCategoriesLocally(p.name, p._matchedFolder);
      const guessTag = guessed.length > 0
        ? `<span class="pill pill-new" style="font-size:10.5px;">✨ ${esc(guessed[0].sub || guessed[0].main)}</span>`
        : '<span class="pill pill-wait" style="font-size:10.5px;">待手動分類</span>';
      const luxTag = this.getEffectivePriceNum(p) >= this.LUXURY_MIN_PRICE
        ? '<span class="pill pill-ok" style="font-size:10.5px;">💎 自動入輕奢</span>'
        : '';

      return `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:6px 4px; border-bottom:1px solid #e2e8f0; flex-wrap:wrap;">
          <div style="min-width:0; flex:1;">
            <strong>${idx + 1}. ${esc(p.id)}</strong>
            <span style="color:#475569; margin-left:6px;">${esc(p.name)}</span>
          </div>
          <div style="display:flex; align-items:center; gap:4px; flex-wrap:wrap;">
            ${guessTag}
            ${luxTag}
            <span class="pill pill-ready" style="flex-shrink:0;">📁 ${esc(p._matchedFolder)}</span>
          </div>
        </div>
      `;
    }).join('');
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
      '• 自動規則：依雲端檔名自然排序，第 1 張為主圖，並鎖定 1 個最相關主分類後上架',
      '• 後續動作：完成後請務必人工複核主圖順序與分類結果',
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
      const summaryParts = [
        `<div style="font-weight:700; margin-bottom:4px;">✅ 批量自動歸檔上架完成！（共成功上架 ${allSucceeded.length} 件，已自動分類 ${allSucceeded.length - unsetAfterBind} 件）</div>`,
        `<div>👉 <strong>後續複核建議：</strong>請檢視下方清單的主圖順序；${unsetAfterBind > 0 ? `有 ${unsetAfterBind} 件未命中關鍵字，可篩選「尚未設定前台分類」快速補齊。` : '全數已自動配對單一主分類，如有例外可點「🏷️ 定位分類」微調。'}</div>`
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
        listEl.innerHTML = allSucceeded.map((item, idx) => {
          const cats = Array.isArray(item.categories) ? item.categories : [];
          const firstCat = cats.length > 0 ? cats[0] : null;
          const catHtml = firstCat
            ? `<span class="pill pill-new" style="font-size:10.5px;">🏷️ ${esc(firstCat.sub || this.normalizeMainCategoryName(firstCat.main))}</span>`
            : '<span class="pill pill-wait" style="font-size:10.5px;">未分類</span>';

          return `
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:6px 4px; border-bottom:1px solid #e2e8f0; background:#f0fdf4; flex-wrap:wrap;">
              <div style="min-width:0; flex:1;">
                <strong>✅ ${idx + 1}. ${esc(item.id)}</strong>
                <span style="color:#475569; margin-left:6px; font-size:11.5px;">📁 ${esc(item.folderPath)}</span>
              </div>
              <div style="display:flex; align-items:center; gap:4px; flex-wrap:wrap;">
                ${catHtml}
                <span class="pill pill-ok" style="flex-shrink:0;">已上架・${Number(item.photoCount || 0)} 張圖</span>
              </div>
            </div>
          `;
        }).join('');
      } else {
        listEl.innerHTML = '<div style="color:#64748b; text-align:center; padding:18px;">本次沒有任何商品寫入上架（請檢視上方略過或異常說明）。</div>';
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

  // ================= 1. 商品主檔與官網單一主分類狀態列表 =================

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
        const catList = this.getProductCategoriesList(p);

        if (catFilter === 'UNSET' && catList.length > 0) return false;
        if (catFilter === 'VIRTUAL::LUXURY_2000' && this.getEffectivePriceNum(p) < this.LUXURY_MIN_PRICE) return false;
        if (catFilter.startsWith('MAIN::')) {
          const tMain = catFilter.slice(6);
          if (!catList.some(c => c.main === tMain)) return false;
        } else if (catFilter.startsWith('SUB::')) {
          const [tMain, tSub] = catFilter.slice(5).split('||');
          if (!catList.some(c => c.main === tMain && c.sub === tSub)) return false;
        }

        if (kw) {
          const catText = this.formatCategoriesDisplay(catList).toLowerCase();
          const hitText = Object.keys(p)
            .filter(k => !k.startsWith('_'))
            .some(k => String(p[k] !== null && p[k] !== undefined ? p[k] : '').toLowerCase().includes(kw)) ||
            String(web.title || '').toLowerCase().includes(kw) ||
            catText.includes(kw);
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
        const catList = this.getProductCategoriesList(p);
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
        const effPriceNum = this.getEffectivePriceNum(p);
        const priceHtml = web.price !== '' && web.price !== undefined
          ? `<div>NT$ ${masterPriceNum.toLocaleString()}</div><div style="font-size:11px; color:#15803d;">官網：NT$ ${Number(web.price).toLocaleString()}</div>`
          : `<div>NT$ ${masterPriceNum.toLocaleString()}</div>`;

        const webTags = [];
        if (catList.length > 0) {
          const c = catList[0];
          if (c.main) webTags.push(`<span class="pill pill-ok" style="margin:2px;">🏷️ ${esc(c.main)}</span>`);
          if (c.sub) webTags.push(`<span class="pill pill-new" style="margin:2px;">↳ ${esc(c.sub)}</span>`);
        } else {
          webTags.push(`<span class="pill pill-wait" style="margin:2px;">未設分類</span>`);
        }
        if (effPriceNum >= this.LUXURY_MIN_PRICE) {
          webTags.push(`<span class="pill pill-ready" style="margin:2px;" title="前台自動於輕奢銀耀系列顯示，不佔用主分類與業績統計">💎 ≥2,000 輕奢館</span>`);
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
            <button class="btn btn-outline btn-quick-cat" title="快速設定官網單一主分類與排序">🏷️ 定位分類</button>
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

  // ================= 1B. 官網單一主分類與排序快速定位彈窗 =================

  openQuickCatModal: function(product) {
    this.quickCatProduct = product;
    const web = product._web || {};
    const existingCats = this.getProductCategoriesList(product);
    const hintEl = document.getElementById('quick-cat-suggest-hint');

    document.getElementById('quick-cat-title').textContent =
      `🏷️ 設定官網單一主分類與排序：[${product.id}] ${product.name}`;

    if (existingCats.length > 0) {
      this.renderMultiCategoryCheckboxes('quick-multi-cat-box', existingCats);
      if (hintEl) hintEl.style.display = 'none';
    } else {
      const suggested = this.suggestCategoriesLocally(product.name, product._matchedFolder || '');
      this.renderMultiCategoryCheckboxes('quick-multi-cat-box', suggested);
      if (hintEl) {
        if (suggested.length > 0) {
          hintEl.textContent = `✨ 此商品原未分類，系統已依品名建議最相關主分類：${this.formatCategoriesDisplay(suggested)}`;
          hintEl.style.display = 'block';
        } else {
          hintEl.style.display = 'none';
        }
      }
    }

    document.getElementById('quick-cat-sort').value = web.sortOrder !== undefined ? web.sortOrder : 100;
    document.getElementById('quick-cat-modal').classList.add('open');
  },

  applyAutoSuggestionToQuickModal: function(isManualClick) {
    const p = this.quickCatProduct;
    if (!p) return;
    const suggested = this.suggestCategoriesLocally(p.name, p._matchedFolder || '');
    const hintEl = document.getElementById('quick-cat-suggest-hint');
    this.renderMultiCategoryCheckboxes('quick-multi-cat-box', suggested);
    if (hintEl) {
      if (suggested.length > 0) {
        hintEl.textContent = `✨ 已鎖定最相關建議主分類：${this.formatCategoriesDisplay(suggested)}`;
        hintEl.style.display = 'block';
      } else if (isManualClick) {
        hintEl.textContent = '⚠️ 商品名稱未命中預設關鍵字，請直接手動選擇 1 個主分類';
        hintEl.style.display = 'block';
      }
    }
  },

  saveQuickCategory: async function() {
    const p = this.quickCatProduct;
    if (!p) return;

    const web = p._web || {};
    const selectedCats = this.readSelectedCategoriesFromBox('quick-multi-cat-box');
    const sortVal = document.getElementById('quick-cat-sort').value;
    const hasPhotos = Array.isArray(web.galleryIds) && web.galleryIds.length > 0;

    const btn = document.getElementById('btn-save-qcat');
    btn.disabled = true;
    btn.textContent = '⏳ 寫入單一主分類中...';

    try {
      const res = await AdminCore.apiPost('bindWebsiteShowcase', {
        productId: String(p.id),
        status: web.exists ? (web.status === '上架' ? '上架' : '下架') : (hasPhotos ? '上架' : '下架'),
        sortOrder: sortVal,
        categories: selectedCats,
        mainCategory: selectedCats.length > 0 ? selectedCats[0].main : '',
        subCategory: selectedCats.length > 0 ? selectedCats[0].sub : '',
        category: this.formatCategoriesDisplay(selectedCats),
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
      btn.textContent = '💾 儲存主分類定位';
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

  // ================= 3. 零拷貝圖庫選圖、排序與單一主分類寫入 =================

  applyAutoSuggestionToMatchModal: function(isManualClick) {
    const p = this.activeMatchProduct;
    if (!p) return;
    const titleOverride = (document.getElementById('web-inp-title').value || '').trim();
    const refName = titleOverride || p.name || '';
    const suggested = this.suggestCategoriesLocally(refName, this.matchedFolderName || p._matchedFolder || '');
    const hintEl = document.getElementById('web-cat-suggest-hint');

    this.renderMultiCategoryCheckboxes('web-multi-cat-box', suggested, () => {
      this.webCatManuallyEdited = true;
    });

    if (hintEl) {
      if (suggested.length > 0) {
        hintEl.textContent = `✨ 已依品名建議最相關主分類：${this.formatCategoriesDisplay(suggested)}（單選，可直接點選切換）`;
        hintEl.style.display = 'block';
      } else if (isManualClick) {
        hintEl.textContent = '⚠️ 品名未命中預設關鍵字，請直接手動選擇 1 個主分類';
        hintEl.style.display = 'block';
      } else {
        hintEl.style.display = 'none';
      }
    }
  },

  openMatchModal: async function(product) {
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
    statusEl.textContent = '⚡ 正在將原圖 File ID 與單一主分類寫入形象網站庫...';

    try {
      const galleryIds = this.selectedQueue.map(img => img.id);
      const selectedCats = this.readSelectedCategoriesFromBox('web-multi-cat-box');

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
};
