/**
 * is Meya 商品目錄純函式與分頁輔助模組（從 products.js 拆分）
 * 相依模組：./js/site-common.js (window.MeyaSite)
 */
(function() {
  const AUTO_NEW_MIN_COUNT = 48;

  const IP_CATEGORY_NAME = '品牌授權IP商品';
  const LEGACY_IP_CATEGORY_NAME = 'Wiggle Wiggle';
  const LUXURY_VIRTUAL_NAME = '輕奢銀耀系列';
  const LUXURY_MIN_PRICE = 2000;

  const DEFAULT_CATEGORY_TREE = [
    { name: '新品專區 NEW IN', type: 'AUTO_NEW', sortOrder: 10, children: [] },
    {
      name: IP_CATEGORY_NAME,
      type: 'NORMAL',
      sortOrder: 20,
      children: ['袋子', '杯子', '生活小物']
    },
    {
      name: '飾品 JEWELRY',
      type: 'NORMAL',
      sortOrder: 30,
      children: ['日常配飾／戒指', '日常配飾／耳環', '日常配飾／項鍊', '日常配飾／手環 手鍊', '飾品大禮包', LUXURY_VIRTUAL_NAME]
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
  ];

  function getSite() {
    return window.MeyaSite;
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

  function getAutoNewProducts(allPublishedProducts) {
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

  function countProductsInGroup(allPublishedProducts, group) {
    if (group.type === 'AUTO_NEW') return getAutoNewProducts(allPublishedProducts).length;
    if (group.type === 'AUTO_PRICE_2000' || group.name === LUXURY_VIRTUAL_NAME) {
      return allPublishedProducts.filter(isLuxuryPriceProduct).length;
    }
    return allPublishedProducts.filter(p => productMatchesMainCategory(p, group.name)).length;
  }

  function countProductsInChild(allPublishedProducts, parentName, childName) {
    if (childName === LUXURY_VIRTUAL_NAME) {
      return allPublishedProducts.filter(isLuxuryPriceProduct).length;
    }
    return allPublishedProducts.filter(p => productMatchesSubCategory(p, parentName, childName)).length;
  }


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

  function renderPagination(totalItems, totalPages, currentPage, onPageChange) {
    const nav = document.getElementById('shop-pagination');
    if (!nav) return;
    nav.textContent = '';

    if (totalItems === 0 || totalPages <= 1) return;

    const goToPage = page => {
      if (page < 1 || page > totalPages || page === currentPage) return;
      if (typeof onPageChange === 'function') onPageChange(page);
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

  window.MeyaProductsHelpers = {
    AUTO_NEW_MIN_COUNT,
    IP_CATEGORY_NAME,
    LEGACY_IP_CATEGORY_NAME,
    LUXURY_VIRTUAL_NAME,
    LUXURY_MIN_PRICE,
    DEFAULT_CATEGORY_TREE,
    parseDateTimeMs,
    getYearMonthFromStr,
    getCurrentYearMonth,
    normalizeMainName,
    normalizeCategoryTree,
    extractProductCategoryPairs,
    normalizeProductCategories,
    isLuxuryPriceProduct,
    productMatchesMainCategory,
    productMatchesSubCategory,
    compareByNewest,
    getAutoNewProducts,
    countProductsInGroup,
    countProductsInChild,
    makeCatRowButton,
    renderPagination
  };
})();
