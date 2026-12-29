/**
 * is Meya 獨立「所有商品」目錄引擎（單一主分類對標 ＋ 輕奢銀耀 ≥2,000 動態虛擬館 ＋ 品牌授權IP商品 ＋ 舊快取自癒補載）
 * 相依模組：./js/site-common.js (window.MeyaSite)
 * 內建第一階段基礎資安防護：
 * 1. 全程採用純 DOM (createElement + textContent) 渲染動態商品、分類與錯誤提示，杜絕 XSS
 * 2. 自癒補載僅允許固定站內相對路徑 ./js/site-common.js，不接受任何外部或使用者輸入來源
 * 3. 商品彈窗、縮圖列與 2K 燈箱統一委派予 MeyaSite，同步套用純中文規格白名單與 https:// 圖片檢查
 *
 * 2026-12-29 升級：
 * - 手機端點開搜尋、聚焦搜尋框、輸入關鍵字或帶入 ?q= 搜尋時，自動收合左側分類欄，讓會員直接檢視商品結果不被遮擋
 */
(function() {
  const PAGE_SIZE = 48;
  const COMMON_SCRIPT_SRC = './js/site-common.js?v=20261229a';
  const H = window.MeyaProductsHelpers || {};
  const IP_CATEGORY_NAME = H.IP_CATEGORY_NAME || '品牌授權IP商品';
  const LUXURY_VIRTUAL_NAME = H.LUXURY_VIRTUAL_NAME || '輕奢銀耀系列';
  const LUXURY_MIN_PRICE = H.LUXURY_MIN_PRICE || 2000;
  const DEFAULT_CATEGORY_TREE = H.DEFAULT_CATEGORY_TREE || [];

  const normalizeMainName = (...a) => window.MeyaProductsHelpers.normalizeMainName(...a);
  const normalizeCategoryTree = (...a) => window.MeyaProductsHelpers.normalizeCategoryTree(...a);
  const normalizeProductCategories = (...a) => window.MeyaProductsHelpers.normalizeProductCategories(...a);
  const isLuxuryPriceProduct = (...a) => window.MeyaProductsHelpers.isLuxuryPriceProduct(...a);
  const productMatchesMainCategory = (...a) => window.MeyaProductsHelpers.productMatchesMainCategory(...a);
  const productMatchesSubCategory = (...a) => window.MeyaProductsHelpers.productMatchesSubCategory(...a);
  const compareByNewest = (...a) => window.MeyaProductsHelpers.compareByNewest(...a);
  const getAutoNewProducts = () => window.MeyaProductsHelpers.getAutoNewProducts(allPublishedProducts);
  const countProductsInGroup = group => window.MeyaProductsHelpers.countProductsInGroup(allPublishedProducts, group);
  const countProductsInChild = (parentName, childName) => window.MeyaProductsHelpers.countProductsInChild(allPublishedProducts, parentName, childName);
  const makeCatRowButton = (...a) => window.MeyaProductsHelpers.makeCatRowButton(...a);
  const renderPagination = (totalItems, totalPages) => window.MeyaProductsHelpers.renderPagination(totalItems, totalPages, currentPage, page => {
    currentPage = page;
    renderFilteredProducts(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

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

  /**
   * 手機端自動收合左側分類欄（點選分類、點開搜尋、輸入關鍵字時統一呼叫）
   */
  function collapseMobileSidebar() {
    const sidebar = document.getElementById('shop-sidebar');
    const toggleBtn = document.getElementById('btn-mobile-cat-toggle');
    if (sidebar && sidebar.classList.contains('mobile-open')) {
      sidebar.classList.remove('mobile-open');
    }
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-expanded', 'false');
    }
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

    collapseMobileSidebar();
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
      collapseMobileSidebar();
    }
  }

  function bindShopEvents(Site) {
    const drawer = document.getElementById('search-bar-drawer');
    const searchInput = document.getElementById('search-input');

    const toggleBtn = document.getElementById('btn-search-toggle');
    if (toggleBtn && drawer && searchInput) {
      toggleBtn.addEventListener('click', () => {
        collapseMobileSidebar();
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
      searchInput.addEventListener('focus', () => collapseMobileSidebar());
      searchInput.addEventListener('input', () => {
        collapseMobileSidebar();
        renderFilteredProducts(true);
      });
      searchInput.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          collapseMobileSidebar();
          searchInput.blur();
          const grid = document.getElementById('shop-product-grid');
          if (grid && window.innerWidth <= 900) {
            grid.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }
        }
      });
    }

    document.querySelectorAll('#shop-sort-bar .shop-sort-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        activeSort = btn.dataset.sort || 'newest';
        document.querySelectorAll('#shop-sort-bar .shop-sort-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        collapseMobileSidebar();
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
