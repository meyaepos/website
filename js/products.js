/**
 * is Meya 獨立「所有商品」目錄引擎（單一主分類對標 ＋ 輕奢銀耀 ≥2,000 動態虛擬館 ＋ 品牌授權IP商品 ＋ 舊快取自癒補載）
 * 相依模組：./js/site-common.js (window.MeyaSite)
 * 內建第一階段基礎資安防護：
 * 1. 全程採用純 DOM (createElement + textContent) 渲染動態商品、分類與錯誤提示，杜絕 XSS
 * 2. 自癒補載僅允許固定站內相對路徑 ./js/site-common.js，不接受任何外部或使用者輸入來源
 * 3. 商品彈窗、縮圖列與 2K 燈箱統一委派予 MeyaSite，同步套用純中文規格白名單與 https:// 圖片檢查
 */
(function() {
  const PAGE_SIZE = 48;
  const AUTO_NEW_MIN_COUNT = 48;
  const COMMON_SCRIPT_SRC = './js/site-common.js?v=20261207';

  const IP_CATEGORY_NAME = '品牌授權IP商品';
  const LEGACY_IP_CATEGORY_NAME = 'Wiggle Wiggle';
  const LUXURY_VIRTUAL_NAME = '輕奢銀耀系列';
  const LUXURY_MIN_PRICE = 2000;

  const DEFAULT_CATEGORY_TREE = [
    { name: '新品專區 NEW IN', type: 'AUTO_NEW', sortOrder: 10, children: [] },
    { name: IP_CATEGORY_NAME, type: 'NORMAL', sortOrder: 20, children: [] },
    {
      name: '飾品 JEWELRY',
      type: 'NORMAL',
      sortOrder: 30,
      children: ['日常配飾／戒指', '日常配飾／耳環', '日常配飾／項鍊', '日常配飾／手環 手鍊', LUXURY_VIRTUAL_NAME]
    },
    {
      name: '髮飾 HAIR ACCESSORIES',
      type: 'NORMAL',
      sortOrder: 40,
      children: ['Hairpin 髮夾／鯊魚夾', 'Scrunchie 髮圈／大腸髮圈']
    }
  ];

  let categoryTree = DEFAULT_CATEGORY_TREE.slice();
  let allPublishedProducts = [];
  let activeParentCat = 'ALL';
  let activeParentType = 'ALL';
  let activeChildCat = '';
  let activeSort = 'newest';
  let currentPage = 1;
  const expandedParentSet = new Set();
  let hasInitializedExpand = false;

  let lastRenderedAnnouncementsKey = '';
  let lastRenderedCatalogKey = '';

  function getSite() {
    return window.MeyaSite;
  }

  // ================= 0. 舊快取 HTML 自癒補載（避免老顧客卡在「讀取中」） =================

  function ensureMeyaSiteLoaded(onReady, onFail) {
    if (window.MeyaSite) {
      onReady(window.MeyaSite);
      return;
    }

    const existing = document.querySelector('script[data-meya-autoload="site-common"]');
    if (existing) {
      existing.addEventListener('load', () => {
        if (window.MeyaSite) onReady(window.MeyaSite);
        else onFail('共用核心模組未正確初始化');
      });
      existing.addEventListener('error', () => onFail('無法載入共用核心模組'));
      return;
    }

    const script = document.createElement('script');
    script.src = COMMON_SCRIPT_SRC;
    script.async = false;
    script.setAttribute('data-meya-autoload', 'site-common');
    script.onload = () => {
      if (window.MeyaSite) onReady(window.MeyaSite);
      else onFail('共用核心模組未正確初始化');
    };
    script.onerror = () => onFail('無法載入共用核心模組');
    document.head.appendChild(script);
  }

  function renderFatalFallback(message) {
    const summaryEl = document.getElementById('shop-result-summary');
    if (summaryEl) summaryEl.textContent = message;

    const treeEl = document.getElementById('shop-category-tree');
    if (treeEl) {
      treeEl.textContent = '';
      const tip = document.createElement('div');
      tip.className = 'cat-loading';
      tip.textContent = '請重新整理頁面以同步最新資料';
      treeEl.appendChild(tip);
    }

    const grid = document.getElementById('shop-product-grid');
    if (grid) {
      grid.textContent = '';
      const emptyP = document.createElement('p');
      emptyP.style.cssText = 'grid-column: 1 / -1; text-align: center; color: #888; padding: 52px 0; font-size: 14px;';
      emptyP.textContent = message;
      grid.appendChild(emptyP);
    }
  }

  // ================= 1. 時間解析、分類正規化與動態虛擬館規則 =================

  function parseDateTimeMs(rawStr) {
    const s = String(rawStr || '').trim();
    if (!s) return 0;
    const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
    if (m) {
      const dt = new Date(
        Number(m[1]),
        Number(m[2]) - 1,
        Number(m[3]),
        Number(m[4] || 0),
        Number(m[5] || 0),
        Number(m[6] || 0)
      );
      return Number.isFinite(dt.getTime()) ? dt.getTime() : 0;
    }
    const fallback = Date.parse(s);
    return Number.isFinite(fallback) ? fallback : 0;
  }

  function getYearMonthFromStr(rawStr) {
    const s = String(rawStr || '').trim();
    const m = s.match(/^(\d{4})[-/](\d{1,2})/);
    if (!m) return '';
    return m[1] + '-' + String(m[2]).padStart(2, '0');
  }

  function getCurrentYearMonth() {
    const now = new Date();
    return now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  }

  function normalizeMainName(rawName) {
    const name = String(rawName || '').trim();
    if (name.toLowerCase() === LEGACY_IP_CATEGORY_NAME.toLowerCase()) {
      return IP_CATEGORY_NAME;
    }
    return name;
  }

  /**
   * 統一整理左側分類樹：自動把舊名 Wiggle Wiggle 轉為「品牌授權IP商品」，
   * 並確保「輕奢銀耀系列」以動態定價 ≥ 2,000 虛擬館呈現（不佔用商品主分類）
   */
  function normalizeCategoryTree(rawTree) {
    const source = (Array.isArray(rawTree) && rawTree.length > 0) ? rawTree : DEFAULT_CATEGORY_TREE;
    const normalized = [];
    const seenGroups = new Set();

    source.forEach(g => {
      if (!g || !g.name) return;
      const cleanName = normalizeMainName(g.name);
      if (seenGroups.has(cleanName)) return;
      seenGroups.add(cleanName);

      const children = Array.isArray(g.children)
        ? g.children.map(c => String(c || '').trim()).filter(Boolean)
        : [];

      // 確保「飾品 JEWELRY」下保留「輕奢銀耀系列」動態入口（即使底層已移除靜態分類寫入）
      if (cleanName === '飾品 JEWELRY' && !children.includes(LUXURY_VIRTUAL_NAME)) {
        children.push(LUXURY_VIRTUAL_NAME);
      }

      normalized.push({
        name: cleanName,
        type: cleanName === LUXURY_VIRTUAL_NAME ? 'AUTO_PRICE_2000' : (g.type || 'NORMAL'),
        sortOrder: Number(g.sortOrder) || 100,
        children: children
      });
    });

    return normalized;
  }

  function extractProductCategoryPairs(p) {
    const list = [];
    const seen = new Set();

    const pushPair = (mRaw, sRaw) => {
      const main = normalizeMainName(mRaw);
      const sub = String(sRaw || '').trim();
      if (!main && !sub) return;
      // 忽略舊資料曾手動寫入的「輕奢銀耀系列」，統一改由定價 >= 2,000 動態判定
      if (sub === LUXURY_VIRTUAL_NAME) return;
      const key = main + '||' + sub;
      if (!seen.has(key)) {
        seen.add(key);
        list.push({ main, sub });
      }
    };

    if (Array.isArray(p.categories) && p.categories.length > 0) {
      p.categories.forEach(item => {
        if (item && typeof item === 'object') pushPair(item.main, item.sub);
      });
    } else if (p['分類']) {
      String(p['分類'])
        .split('|')
        .map(seg => seg.trim())
        .filter(Boolean)
        .forEach(seg => {
          if (seg.indexOf('>') !== -1) {
            const parts = seg.split('>').map(s => s.trim()).filter(Boolean);
            pushPair(parts[0] || '', parts.slice(1).join(' > '));
          } else if (seg.indexOf('/') !== -1) {
            const parts = seg.split('/').map(s => s.trim()).filter(Boolean);
            pushPair(parts[0] || '', parts.slice(1).join('／'));
          } else {
            pushPair(seg, '');
          }
        });
    } else if (p.mainCategory || p.subCategory) {
      pushPair(p.mainCategory, p.subCategory);
    }

    return list;
  }

  function normalizeProductCategories(p, idx) {
    const catPairs = extractProductCategoryPairs(p);
    const pubStr = String(p.publishedAt || '').trim();
    const sortNum = p.sortOrder !== undefined && p.sortOrder !== '' ? Number(p.sortOrder) : 100;
    const catSearchText = catPairs
      .map(c => (c.main + ' ' + c.sub).trim())
      .join(' ')
      .toLowerCase();

    return {
      ...p,
      mainCategory: catPairs.length > 0 ? catPairs[0].main : '',
      subCategory: catPairs.length > 0 ? catPairs[0].sub : '',
      _categories: catPairs,
      _catSearchText: catSearchText,
      _origIdx: idx,
      _sortOrder: Number.isFinite(sortNum) ? sortNum : 100,
      _pubMs: parseDateTimeMs(pubStr),
      _pubYM: getYearMonthFromStr(pubStr)
    };
  }

  function isLuxuryPriceProduct(product) {
    return getSite().parseValidPrice(product.price) >= LUXURY_MIN_PRICE;
  }

  function productMatchesMainCategory(product, mainName) {
    const target = normalizeMainName(mainName);
    return Array.isArray(product._categories) && product._categories.some(c => c.main === target);
  }

  function productMatchesSubCategory(product, mainName, subName) {
    if (subName === LUXURY_VIRTUAL_NAME) {
      return isLuxuryPriceProduct(product);
    }
    const target = normalizeMainName(mainName);
    return Array.isArray(product._categories) && product._categories.some(c => c.main === target && c.sub === subName);
  }

  // ================= 2. 排序與自動專區（新品滿 48 件 ＋ 輕奢銀耀 ≥ 2,000） =================

  function compareByNewest(a, b) {
    if (b._pubMs !== a._pubMs) return b._pubMs - a._pubMs;
    if (a._sortOrder !== b._sortOrder) return a._sortOrder - b._sortOrder;
    return a._origIdx - b._origIdx;
  }

  function getAutoNewProducts() {
    const sortedNewest = allPublishedProducts.slice().sort(compareByNewest);
    const currentYM = getCurrentYearMonth();
    const thisMonthItems = [];
    const earlierItems = [];

    sortedNewest.forEach(p => {
      if (p._pubYM && p._pubYM === currentYM) thisMonthItems.push(p);
      else earlierItems.push(p);
    });

    if (thisMonthItems.length >= AUTO_NEW_MIN_COUNT) return thisMonthItems;
    return thisMonthItems.concat(earlierItems.slice(0, AUTO_NEW_MIN_COUNT - thisMonthItems.length));
  }

  function countProductsInGroup(group) {
    if (group.type === 'AUTO_NEW') return getAutoNewProducts().length;
    if (group.type === 'AUTO_PRICE_2000' || group.name === LUXURY_VIRTUAL_NAME) {
      return allPublishedProducts.filter(isLuxuryPriceProduct).length;
    }
    return allPublishedProducts.filter(p => productMatchesMainCategory(p, group.name)).length;
  }

  function countProductsInChild(parentName, childName) {
    if (childName === LUXURY_VIRTUAL_NAME) {
      return allPublishedProducts.filter(isLuxuryPriceProduct).length;
    }
    return allPublishedProducts.filter(p => productMatchesSubCategory(p, parentName, childName)).length;
  }

  // ================= 3. 左側雙層分類樹 =================

  function makeCatRowButton(labelText, countNum, className, isActive) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className + (isActive ? ' active' : '');

    const labelSpan = document.createElement('span');
    labelSpan.textContent = '› ' + labelText;

    const badge = document.createElement('span');
    badge.className = 'cat-count-badge';
    badge.textContent = String(countNum);

    btn.appendChild(labelSpan);
    btn.appendChild(badge);
    return btn;
  }

  function renderCategoryTree() {
    const container = document.getElementById('shop-category-tree');
    if (!container) return;

    container.textContent = '';

    const allBtn = makeCatRowButton('全部商品', allPublishedProducts.length, 'cat-parent-btn', activeParentCat === 'ALL');
    allBtn.addEventListener('click', () => {
      activeParentCat = 'ALL';
      activeParentType = 'ALL';
      activeChildCat = '';
      onCategorySelected();
    });
    container.appendChild(allBtn);

    categoryTree.forEach(group => {
      const children = Array.isArray(group.children) ? group.children : [];
      const hasChildren = children.length > 0;
      const isExpanded = expandedParentSet.has(group.name);
      const isParentActive = activeParentCat === group.name && !activeChildCat;

      const groupEl = document.createElement('div');
      groupEl.className = 'cat-group' + (isExpanded ? ' expanded' : '');

      const row = document.createElement('div');
      row.className = 'cat-parent-row';

      const parentBtn = makeCatRowButton(group.name, countProductsInGroup(group), 'cat-parent-btn', isParentActive);
      parentBtn.addEventListener('click', () => {
        activeParentCat = group.name;
        activeParentType = group.type || 'NORMAL';
        activeChildCat = '';
        if (hasChildren) expandedParentSet.add(group.name);
        onCategorySelected();
      });
      row.appendChild(parentBtn);

      if (hasChildren) {
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'cat-expand-btn';
        toggleBtn.setAttribute('aria-label', isExpanded ? '收合子分類' : '展開子分類');
        toggleBtn.textContent = isExpanded ? '⌃' : '⌄';
        toggleBtn.addEventListener('click', e => {
          e.stopPropagation();
          if (expandedParentSet.has(group.name)) expandedParentSet.delete(group.name);
          else expandedParentSet.add(group.name);
          renderCategoryTree();
        });
        row.appendChild(toggleBtn);
      }

      groupEl.appendChild(row);

      if (hasChildren) {
        const childWrap = document.createElement('div');
        childWrap.className = 'cat-children';
        children.forEach(childName => {
          const isChildActive = activeParentCat === group.name && activeChildCat === childName;
          const cBtn = makeCatRowButton(
            childName,
            countProductsInChild(group.name, childName),
            'cat-child-btn',
            isChildActive
          );
          cBtn.addEventListener('click', () => {
            activeParentCat = group.name;
            activeParentType = childName === LUXURY_VIRTUAL_NAME ? 'AUTO_PRICE_2000' : (group.type || 'NORMAL');
            activeChildCat = childName;
            expandedParentSet.add(group.name);
            onCategorySelected();
          });
          childWrap.appendChild(cBtn);
        });
        groupEl.appendChild(childWrap);
      }

      container.appendChild(groupEl);
    });
  }

  function onCategorySelected() {
    renderCategoryTree();
    renderFilteredProducts(true);

    const displayLabel = activeParentCat === 'ALL'
      ? '所有商品'
      : (activeChildCat ? `${activeParentCat} / ${activeChildCat}` : activeParentCat);

    const pageTitle = document.getElementById('shop-page-title');
    const bcCurrent = document.getElementById('shop-breadcrumb-current');
    const mobileLabel = document.getElementById('mobile-cat-current');
    if (pageTitle) pageTitle.textContent = activeParentCat === 'ALL' ? '所有商品' : (activeChildCat || activeParentCat);
    if (bcCurrent) bcCurrent.textContent = displayLabel;
    if (mobileLabel) mobileLabel.textContent = activeParentCat === 'ALL' ? '全部商品' : (activeChildCat || activeParentCat);

    const sidebar = document.getElementById('shop-sidebar');
    const toggleBtn = document.getElementById('btn-mobile-cat-toggle');
    if (sidebar && sidebar.classList.contains('mobile-open')) {
      sidebar.classList.remove('mobile-open');
      if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false');
    }
  }

  // ================= 4. 篩選、排序與 48 件分頁渲染 =================

  function getFilteredAndSortedProducts() {
    const Site = getSite();
    const searchInp = document.getElementById('search-input');
    const keyword = (searchInp ? searchInp.value : '').trim().toLowerCase();

    let pool;
    if (activeParentCat === 'ALL') {
      pool = allPublishedProducts.slice();
    } else if (activeParentType === 'AUTO_NEW') {
      pool = getAutoNewProducts();
    } else if (activeParentType === 'AUTO_PRICE_2000' || activeChildCat === LUXURY_VIRTUAL_NAME) {
      pool = allPublishedProducts.filter(isLuxuryPriceProduct);
    } else {
      pool = allPublishedProducts.filter(p => {
        if (activeChildCat) return productMatchesSubCategory(p, activeParentCat, activeChildCat);
        return productMatchesMainCategory(p, activeParentCat);
      });
    }

    const filtered = keyword
      ? pool.filter(p => (p._catSearchText && p._catSearchText.includes(keyword)) || Site.getProductSearchText(p).includes(keyword))
      : pool;

    const sorted = filtered.slice();
    if (activeSort === 'price-asc' || activeSort === 'price-desc') {
      sorted.sort((a, b) => {
        const pa = Site.parseValidPrice(a.price);
        const pb = Site.parseValidPrice(b.price);
        if (pa <= 0 && pb <= 0) return compareByNewest(a, b);
        if (pa <= 0) return 1;
        if (pb <= 0) return -1;
        return activeSort === 'price-asc' ? (pa - pb) : (pb - pa);
      });
    } else {
      sorted.sort(compareByNewest);
    }

    return sorted;
  }

  function renderFilteredProducts(resetPage) {
    const Site = getSite();
    if (resetPage) currentPage = 1;

    const fullList = getFilteredAndSortedProducts();
    const totalItems = fullList.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
    if (currentPage > totalPages) currentPage = totalPages;

    const startIdx = (currentPage - 1) * PAGE_SIZE;
    const pageItems = fullList.slice(startIdx, startIdx + PAGE_SIZE);

    const summaryEl = document.getElementById('shop-result-summary');
    if (summaryEl) {
      if (totalItems === 0) {
        summaryEl.textContent = '共 0 件商品';
      } else {
        const endNo = Math.min(totalItems, startIdx + PAGE_SIZE);
        let extraNote = '';
        if (activeParentType === 'AUTO_NEW') {
          extraNote = '（優先當月新品・自動補滿最新 48 項）';
        } else if (activeParentType === 'AUTO_PRICE_2000' || activeChildCat === LUXURY_VIRTUAL_NAME) {
          extraNote = `（自動精選 NT$ ${LUXURY_MIN_PRICE.toLocaleString()} 以上款式）`;
        }
        summaryEl.textContent = `顯示第 ${startIdx + 1}–${endNo} 件，共 ${totalItems} 件商品${extraNote}`;
      }
    }

    const grid = document.getElementById('shop-product-grid');
    if (!grid) return;
    grid.textContent = '';

    const curatedNote = document.getElementById('shop-curated-note');
    if (curatedNote) {
      curatedNote.style.display = (totalItems > 0 && totalItems < 12) ? 'flex' : 'none';
    }

    if (pageItems.length === 0) {
      const emptyP = document.createElement('p');
      emptyP.style.cssText = 'grid-column: 1 / -1; text-align: center; color: #888; padding: 56px 0; font-size: 14px;';
      emptyP.textContent = '此分類新品正陸續籌備上架中，歡迎瀏覽其他館別或聯繫官方 LINE 洽詢最新現貨。';
      grid.appendChild(emptyP);
      renderPagination(0, 1);
      return;
    }

    pageItems.forEach((product, idx) => {
      const card = document.createElement('div');
      card.className = 'product-item';
      card.addEventListener('click', () => Site.ProductModal.open(product));

      const imgWrap = document.createElement('div');
      imgWrap.className = 'product-img-wrap';

      const img = document.createElement('img');
      img.src = Site.formatCdnImageUrl(product.image, 480);
      img.alt = product.name || '';
      img.decoding = 'async';
      if (idx < 8) img.fetchPriority = 'high';
      else img.loading = 'lazy';
      img.onerror = function() { this.style.opacity = '0.2'; };
      imgWrap.appendChild(img);

      const skuEl = document.createElement('div');
      skuEl.className = 'product-sku';
      skuEl.textContent = product.id || '';

      const nameEl = document.createElement('div');
      nameEl.className = 'product-name';
      nameEl.textContent = product.name || '';

      const priceEl = document.createElement('div');
      const validPrice = Site.parseValidPrice(product.price);
      if (validPrice > 0) {
        priceEl.className = 'product-price';
        priceEl.textContent = 'NT$ ' + validPrice.toLocaleString();
      } else {
        priceEl.className = 'product-price price-inquiry';
        priceEl.textContent = '價格請洽官方 LINE / 門市';
      }

      card.appendChild(imgWrap);
      card.appendChild(skuEl);
      card.appendChild(nameEl);
      card.appendChild(priceEl);
      grid.appendChild(card);
    });

    renderPagination(totalItems, totalPages);
  }

  function renderPagination(totalItems, totalPages) {
    const nav = document.getElementById('shop-pagination');
    if (!nav) return;
    nav.textContent = '';

    if (totalItems === 0 || totalPages <= 1) return;

    const goToPage = page => {
      if (page < 1 || page > totalPages || page === currentPage) return;
      currentPage = page;
      renderFilteredProducts(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const makeBtn = (label, targetPage, isActive, isDisabled, ariaLabel) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'page-btn' + (isActive ? ' active' : '');
      btn.textContent = label;
      if (ariaLabel) btn.setAttribute('aria-label', ariaLabel);
      btn.disabled = isDisabled;
      if (!isDisabled) btn.addEventListener('click', () => goToPage(targetPage));
      return btn;
    };

    nav.appendChild(makeBtn('«', currentPage - 1, false, currentPage <= 1, '上一頁'));

    const pages = [];
    if (totalPages <= 9) {
      for (let p = 1; p <= totalPages; p++) pages.push(p);
    } else {
      pages.push(1);
      const start = Math.max(2, currentPage - 2);
      const end = Math.min(totalPages - 1, currentPage + 2);
      if (start > 2) pages.push('...');
      for (let p = start; p <= end; p++) pages.push(p);
      if (end < totalPages - 1) pages.push('...');
      pages.push(totalPages);
    }

    pages.forEach(p => {
      if (p === '...') {
        const span = document.createElement('span');
        span.className = 'page-ellipsis';
        span.textContent = '…';
        nav.appendChild(span);
      } else {
        nav.appendChild(makeBtn(String(p), p, p === currentPage, false, `第 ${p} 頁`));
      }
    });

    nav.appendChild(makeBtn('»', currentPage + 1, false, currentPage >= totalPages, '下一頁'));
  }

  // ================= 5. 資料套用與事件初始化 =================

  function applyWebsitePayload(data) {
    const Site = getSite();
    Site.applySiteConfig(data.config || {});

    const announcements = data.announcements || [];
    const annKey = JSON.stringify(announcements);
    if (annKey !== lastRenderedAnnouncementsKey) {
      lastRenderedAnnouncementsKey = annKey;
      Site.MarqueeRunner.startFromList(announcements);
    }

    const incomingCats = normalizeCategoryTree(data.categories);
    const products = Array.isArray(data.products) ? data.products : [];
    const catalogKey = JSON.stringify({ c: incomingCats, p: products });

    if (catalogKey !== lastRenderedCatalogKey) {
      lastRenderedCatalogKey = catalogKey;
      categoryTree = incomingCats;
      allPublishedProducts = products.map((p, idx) => normalizeProductCategories(p, idx));

      if (!hasInitializedExpand) {
        categoryTree.forEach(g => {
          if (Array.isArray(g.children) && g.children.length > 0) {
            expandedParentSet.add(g.name);
          }
        });
        hasInitializedExpand = true;
      }

      renderCategoryTree();
      renderFilteredProducts(true);
    }
  }

  function setupHeaderScrollEffect() {
    const header = document.getElementById('site-header');
    if (!header) return;
    window.addEventListener('scroll', () => {
      header.classList.toggle('scrolled', (window.scrollY || 0) > 18);
    }, { passive: true });
  }

  function applyInitialUrlParams() {
    const params = new URLSearchParams(window.location.search);
    const q = (params.get('q') || '').trim();
    if (q) {
      const searchInput = document.getElementById('search-input');
      const drawer = document.getElementById('search-bar-drawer');
      if (searchInput) searchInput.value = q;
      if (drawer) drawer.classList.add('open');
    }
  }

  function bindShopEvents(Site) {
    const drawer = document.getElementById('search-bar-drawer');
    const searchInput = document.getElementById('search-input');

    const toggleBtn = document.getElementById('btn-search-toggle');
    if (toggleBtn && drawer && searchInput) {
      toggleBtn.addEventListener('click', () => {
        drawer.classList.toggle('open');
        if (drawer.classList.contains('open')) searchInput.focus();
      });
    }

    const closeBtn = document.getElementById('btn-search-close');
    if (closeBtn && drawer && searchInput) {
      closeBtn.addEventListener('click', () => {
        searchInput.value = '';
        drawer.classList.remove('open');
        renderFilteredProducts(true);
      });
    }

    if (searchInput) {
      searchInput.addEventListener('input', () => renderFilteredProducts(true));
    }

    document.querySelectorAll('#shop-sort-bar .shop-sort-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        activeSort = btn.dataset.sort || 'newest';
        document.querySelectorAll('#shop-sort-bar .shop-sort-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        renderFilteredProducts(true);
      });
    });

    const mobileCatBtn = document.getElementById('btn-mobile-cat-toggle');
    const sidebar = document.getElementById('shop-sidebar');
    if (mobileCatBtn && sidebar) {
      mobileCatBtn.addEventListener('click', () => {
        const open = sidebar.classList.toggle('mobile-open');
        mobileCatBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
    }

    document.querySelectorAll('[data-scroll-target]').forEach(link => {
      link.addEventListener('click', e => {
        const targetId = link.getAttribute('data-scroll-target');
        const targetEl = document.getElementById(targetId);
        if (targetEl) {
          e.preventDefault();
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    });

    const topBtn = document.getElementById('btn-scroll-top');
    if (topBtn) {
      topBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    }

    Site.ProductModal.bindEvents();
  }

  function bootProductsPage(Site) {
    Site.MarqueeRunner.bindHover();
    setupHeaderScrollEffect();
    applyInitialUrlParams();
    bindShopEvents(Site);

    Site.loadPublicWebsiteData({
      onPayload: data => {
        try {
          applyWebsitePayload(data);
        } catch (renderErr) {
          console.error('[is Meya] 所有商品頁渲染異常：', renderErr);
          renderFatalFallback('商品資料解析異常，請重新整理頁面再試。');
        }
      },
      onError: (error, hasLocalCache) => {
        console.error('[is Meya] 所有商品頁連線診斷：', error);
        if (!hasLocalCache) {
          Site.MarqueeRunner.start('is Meya 韓國精品服飾・純銀飾品');
          renderCategoryTree();
          renderFatalFallback('目前尚未連線至商品資料庫，歡迎聯繫官方門市洽詢。');
        }
      }
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    ensureMeyaSiteLoaded(
      Site => bootProductsPage(Site),
      reason => {
        console.error('[is Meya] 啟動失敗：', reason);
        renderFatalFallback('頁面資源更新中，請重新整理瀏覽器頁面。');
      }
    );
  });
})();
