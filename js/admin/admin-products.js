/**
 * 模組 2：進銷存商品主檔管理、官網單一主分類定位、零拷貝圖庫選圖排序、安全一鍵自動歸檔上架引擎
 * 內建第一階段基礎資安防護：
 * 1. 所有動態字串皆經 AdminCore.escapeHtml 或 textContent 處理，圖片網址經 AdminCore.sanitizeImageUrl 驗證
 * 2. 零硬編碼私有網域或密鑰，所有讀取與寫入皆經 AdminCore.apiPost 安全通道傳送
 * 3. 一鍵自動歸檔上架採前後端雙重鎖定，僅允許「從未上架且無已綁定圖片」商品，杜絕已下架商品誤上架
 * 4. 單一主分類鎖定：「輕奢銀耀系列」改由前台定價 ≥ 2,000 動態歸屬，不寫入資料庫分類以防報表重複計數
 */
window.AdminProducts = Object.assign(window.AdminProducts || {}, {
  PAGE_SIZE: 50,
  AUTO_BIND_CHUNK_SIZE: 5,

  IP_CATEGORY_NAME: '品牌授權IP商品',
  LEGACY_IP_CATEGORY_NAME: 'Wiggle Wiggle',
  LUXURY_VIRTUAL_NAME: '輕奢銀耀系列',
  LUXURY_MIN_PRICE: 2000,

  // 備援預設雙層分類（正常情況由後端 CategoryDB 即時提供；輕奢銀耀為前台動態館不列於此）
  FALLBACK_CATEGORIES: [
    { name: '新品專區 NEW IN', type: 'AUTO_NEW', sortOrder: 10, children: [] },
    {
      name: '品牌授權IP商品',
      type: 'NORMAL',
      sortOrder: 20,
      children: ['袋子', '杯子', '生活小物']
    },
    {
      name: '飾品 JEWELRY',
      type: 'NORMAL',
      sortOrder: 30,
      children: ['日常配飾／戒指', '日常配飾／耳環', '日常配飾／項鍊', '日常配飾／手環 手鍊', '飾品大禮包']
    },
    {
      name: '髮飾 HAIR ACCESSORIES',
      type: 'NORMAL',
      sortOrder: 40,
      children: ['Hairpin 髮夾／鯊魚夾', 'Scrunchie 髮圈／大腸髮圈']
    },
    {
      name: '眼鏡／配件 EYEWEAR & ACCESSORIES',
      type: 'NORMAL',
      sortOrder: 50,
      children: ['太陽眼鏡／眼鏡', '精選配件']
    }
  ],

  // 備援單一最相關分類關鍵字規則（與後端 CategoryDB 同步；優先順序：品牌授權IP商品 > 飾品/髮飾/眼鏡精準品項）
  FALLBACK_CATEGORY_RULES: [
    { main: '品牌授權IP商品', sub: '袋子', keywords: ['手提袋', '購物袋', '麻布袋', '帆布袋', '托特袋', '束口袋', '收納袋', '零錢包', '化妝包', '提袋', '袋子'] },
    { main: '品牌授權IP商品', sub: '杯子', keywords: ['馬克杯', '保溫杯', '隨行杯', '吸管杯', '玻璃杯', '陶瓷杯', '冰霸杯', '水杯', '杯子'] },
    {
      main: '品牌授權IP商品',
      sub: '生活小物',
      keywords: ['wiggle', '品牌授權', '授權ip', '聯名ip', '三麗鷗', '庫洛米', '美樂蒂', '凱蒂貓', 'hello kitty', '史努比', 'snoopy', '蠟筆小新', '吉伊卡哇', 'chiikawa', '迪士尼', 'care bears', '線條小狗', 'ip小物', '生活小物']
    },
    { main: '飾品 JEWELRY', sub: '日常配飾／戒指', keywords: ['戒指', '對戒', '尾戒', '指環', '線戒', '開口戒', '活口戒', '鑽戒', '銀戒', '素戒'] },
    { main: '飾品 JEWELRY', sub: '日常配飾／耳環', keywords: ['耳環', '耳針', '耳夾', '耳扣', '耳骨', '耳釘', '耳線', '耳墜', '耳勾', '耳掛'] },
    { main: '飾品 JEWELRY', sub: '日常配飾／項鍊', keywords: ['項鍊', '項鏈', '鎖骨鍊', '鎖骨鏈', '頸鍊', '頸鏈', '墜飾', '吊墜', '毛衣鍊'] },
    { main: '飾品 JEWELRY', sub: '日常配飾／手環 手鍊', keywords: ['手鍊', '手鏈', '手環', '手鐲', '腳鍊', '腳鏈', '手繩'] },
    { main: '飾品 JEWELRY', sub: '飾品大禮包', keywords: ['飾品大禮包', '大禮包', '禮包', '飾品禮盒', '禮盒組', '福袋'] },
    { main: '髮飾 HAIR ACCESSORIES', sub: 'Hairpin 髮夾／鯊魚夾', keywords: ['髮夾', '發夾', '鯊魚夾', '鴨嘴夾', '抓夾', '邊夾', '一字夾', '香蕉夾', '彈簧夾', '瀏海夾', '水滴夾', 'bb夾', 'hairpin'] },
    { main: '髮飾 HAIR ACCESSORIES', sub: 'Scrunchie 髮圈／大腸髮圈', keywords: ['髮圈', '發圈', '大腸', '髮束', '髮繩', '髮帶', '馬尾扣', 'scrunchie'] },
    { main: '眼鏡／配件 EYEWEAR & ACCESSORIES', sub: '太陽眼鏡／眼鏡', keywords: ['太陽眼鏡', '墨鏡', '平光眼鏡', '防藍光眼鏡', '方框太陽眼鏡', '圓框太陽眼鏡', '果凍框太陽眼鏡', '眼鏡', '眼鏡盒', '眼鏡鍊'] },
    { main: '眼鏡／配件 EYEWEAR & ACCESSORIES', sub: '精選配件', keywords: ['胸針', '別針', '絲巾', '領巾', '圍巾', '帽子', '皮帶', '腰帶', '包掛', '掛飾', '配件'] }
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

    const combinedText = nameText + ' ' + parentPath;
    if (['補金額', '超商運費', '郵局運費', '進貨運費', '訂金', 'o-其他', '預設分類', '預設中分類'].some(k => combinedText.indexOf(k) !== -1)) {
      return [];
    }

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
          // 品牌授權IP商品具備最高業務優先權，具體子類（袋子／杯子）優先於泛用「生活小物」
          if (rule.main === this.IP_CATEGORY_NAME) {
            score += 200;
            if (rule.sub && rule.sub !== '生活小物') score += 80;
          }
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

});
