/**
 * is Meya 獨立「所有商品」目錄引擎（多屬性雙層分類 ＋ 自動新品專區滿 48 件 ＋ 真實上架時間／價格排序）
 * 安全防護：
 * 1. 全程採用純 DOM (createElement + textContent) 渲染動態商品與分類文字，防範 XSS
 * 2. 所有圖片強制驗證 https:// 協定白名單，杜絕 javascript: 或非法來源注入
 * 3. 零前端機密或內部資料庫 ID，僅讀取後端白名單公開資料
 */
const OFFICIAL_LINE_URL = 'https://lin.ee/7gVn9gX';
const PUBLIC_CACHE_KEY = 'MEYA_PUBLIC_WEBSITE_CACHE_V2';
const PAGE_SIZE = 48;
const AUTO_NEW_MIN_COUNT = 48;

const DEFAULT_CATEGORY_TREE = [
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
];

let categoryTree = DEFAULT_CATEGORY_TREE.slice();
let allPublishedProducts = [];
let activeParentCat = 'ALL'; // 'ALL' 或大分類名稱
let activeParentType = 'ALL'; // 'ALL' | 'AUTO_NEW' | 'NORMAL'
let activeChildCat = '';
let activeSort = 'newest'; // 'newest' | 'price-asc' | 'price-desc'
let currentPage = 1;
const expandedParentSet = new Set();
let hasInitializedExpand = false;

let lastRenderedAnnouncementsKey = '';
let lastRenderedCatalogKey = '';

let currentModalProduct = null;
let currentModalGallery = [];
let currentModalImgIndex = 0;

function parseValidPrice(rawPrice) {
  if (rawPrice === null || rawPrice === undefined) return 0;
  const cleaned = String(rawPrice).replace(/[^0-9.-]/g, '').trim();
  if (!cleaned) return 0;
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

/**
 * 跨瀏覽器（含 iOS Safari / LINE 內建瀏覽器）安全解析日期時間字串為時間戳
 */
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

function formatCdnImageUrl(rawUrl, widthPx) {
  const url = String(rawUrl || '').trim();
  if (!url || !/^https:\/\//i.test(url)) return '';
  if (url.indexOf('googleusercontent.com/') !== -1 && !/=w\d+|=s\d+/i.test(url)) {
    return url + '=w' + widthPx;
  }
  return url;
}

/**
 * 統一解析多屬性分類陣列（優先吃後端新版 categories 陣列，向下相容舊版「|」「>」「/」字串）
 */
function extractProductCategoryPairs(p) {
  const list = [];
  const seen = new Set();

  const pushPair = (mRaw, sRaw) => {
    const main = String(mRaw || '').trim();
    const sub = String(sRaw || '').trim();
    if (!main && !sub) return;
    const key = main + '||' + sub;
    if (!seen.has(key)) {
      seen.add(key);
      list.push({ main, sub });
    }
  };

  if (Array.isArray(p.categories) && p.categories.length > 0) {
    p.categories.forEach(item => {
      if (item && typeof item === 'object') {
        pushPair(item.main, item.sub);
      }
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

function productMatchesMainCategory(product, mainName) {
  return Array.isArray(product._categories) && product._categories.some(c => c.main === mainName);
}

function productMatchesSubCategory(product, mainName, subName) {
  return Array.isArray(product._categories) && product._categories.some(c => c.main === mainName && c.sub === subName);
}

// 動態跑馬燈控制器
const MarqueeRunner = {
  rafId: null,
  x: 0,
  lastTime: 0,
  paused: false,
  speedPxPerSec: 72,

  start: function(text) {
    const mainEl = document.getElementById('marquee-content');
    const cloneEl = document.getElementById('marquee-content-clone');
    if (!mainEl) return;

    const container = mainEl.parentElement;
    if (cloneEl) cloneEl.style.display = 'none';

    container.style.display = 'block';
    container.style.width = '100%';
    container.style.overflow = 'hidden';

    mainEl.style.display = 'inline-block';
    mainEl.style.whiteSpace = 'nowrap';
    mainEl.style.animation = 'none';
    mainEl.textContent = text;

    if (this.rafId) cancelAnimationFrame(this.rafId);

    this.x = container.clientWidth || window.innerWidth;
    this.lastTime = 0;
    mainEl.style.transform = `translate3d(${this.x}px, 0, 0)`;

    const step = (now) => {
      if (!this.lastTime) this.lastTime = now;
      const dt = Math.min((now - this.lastTime) / 1000, 0.05);
      this.lastTime = now;

      if (!this.paused) {
        this.x -= this.speedPxPerSec * dt;
        const textWidth = mainEl.offsetWidth || 200;
        const containerWidth = container.clientWidth || window.innerWidth;
        if (this.x < -textWidth) this.x = containerWidth;
        mainEl.style.transform = `translate3d(${this.x}px, 0, 0)`;
      }

      this.rafId = requestAnimationFrame(step);
    };

    this.rafId = requestAnimationFrame(step);
  },

  bindHover: function() {
    const bar = document.querySelector('.announcement-bar');
    if (!bar) return;
    bar.addEventListener('mouseenter', () => { this.paused = true; });
    bar.addEventListener('mouseleave', () => { this.paused = false; });
  }
};

// 前台 2K 高清全螢幕放大燈箱
const FrontLightbox = {
  zoomMode: 'fit',

  ensureDom: function() {
    if (document.getElementById('front-hd-lightbox')) return;

    const el = document.createElement('div');
    el.id = 'front-hd-lightbox';
    el.className = 'front-lightbox';
    el.innerHTML = `
      <div class="front-lightbox-bar">
        <div id="front-lb-meta" class="front-lightbox-meta"></div>
        <div class="front-lightbox-controls">
          <button type="button" class="front-lb-btn front-lb-zoom active" data-zoom="fit">適應螢幕</button>
          <button type="button" class="front-lb-btn front-lb-zoom" data-zoom="100">100% 細節</button>
          <button type="button" class="front-lb-btn front-lb-zoom" data-zoom="150">150% 微距</button>
          <button type="button" id="front-lb-close" class="front-lb-btn front-lb-close">✕ 關閉</button>
        </div>
      </div>
      <div class="front-lightbox-body">
        <button type="button" id="front-lb-prev" class="front-lb-nav front-lb-prev" aria-label="上一張">‹</button>
        <div id="front-lb-stage" class="front-lightbox-stage">
          <img id="front-lb-img" class="front-lightbox-img" src="" alt="商品高清放大圖">
        </div>
        <button type="button" id="front-lb-next" class="front-lb-nav front-lb-next" aria-label="下一張">›</button>
      </div>
    `;
    document.body.appendChild(el);

    el.querySelectorAll('.front-lb-zoom').forEach(btn => {
      btn.addEventListener('click', () => this.applyZoom(btn.dataset.zoom));
    });

    document.getElementById('front-lb-close').addEventListener('click', () => this.close());
    document.getElementById('front-lb-prev').addEventListener('click', () => this.step(-1));
    document.getElementById('front-lb-next').addEventListener('click', () => this.step(1));

    document.getElementById('front-lb-stage').addEventListener('click', e => {
      if (e.target.id === 'front-lb-stage') this.close();
    });

    const imgEl = document.getElementById('front-lb-img');
    imgEl.addEventListener('click', e => {
      e.stopPropagation();
      this.applyZoom(this.zoomMode === 'fit' ? '100' : 'fit');
    });

    document.addEventListener('keydown', e => {
      const box = document.getElementById('front-hd-lightbox');
      if (!box || !box.classList.contains('open')) return;
      if (e.key === 'Escape') this.close();
      else if (e.key === 'ArrowLeft') this.step(-1);
      else if (e.key === 'ArrowRight') this.step(1);
    });
  },

  open: function() {
    if (!currentModalGallery || currentModalGallery.length === 0) return;
    this.ensureDom();
    this.renderCurrentImage();
    document.getElementById('front-hd-lightbox').classList.add('open');
  },

  renderCurrentImage: function() {
    const rawUrl = currentModalGallery[currentModalImgIndex] || '';
    const hdUrl = formatCdnImageUrl(rawUrl, 2048);
    const imgEl = document.getElementById('front-lb-img');
    const metaEl = document.getElementById('front-lb-meta');
    const prevBtn = document.getElementById('front-lb-prev');
    const nextBtn = document.getElementById('front-lb-next');

    const title = currentModalProduct ? (currentModalProduct.name || currentModalProduct.id || '') : '';
    const counter = currentModalGallery.length > 1
      ? `（${currentModalImgIndex + 1} / ${currentModalGallery.length}）`
      : '';
    metaEl.textContent = `${title} ${counter}`;

    const showNav = currentModalGallery.length > 1;
    prevBtn.style.display = showNav ? 'flex' : 'none';
    nextBtn.style.display = showNav ? 'flex' : 'none';

    imgEl.onload = () => {
      if (this.zoomMode !== 'fit') this.applyZoom(this.zoomMode);
    };
    imgEl.src = hdUrl;
    this.applyZoom('fit');
  },

  applyZoom: function(mode) {
    this.zoomMode = mode;
    const imgEl = document.getElementById('front-lb-img');
    const stageEl = document.getElementById('front-lb-stage');

    document.querySelectorAll('.front-lb-zoom').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.zoom === mode);
    });

    if (mode === 'fit') {
      imgEl.classList.remove('zoomed');
      imgEl.style.width = '';
      imgEl.style.height = '';
      stageEl.scrollTo(0, 0);
    } else {
      const natW = imgEl.naturalWidth || 1600;
      const natH = imgEl.naturalHeight || 2133;
      const scale = mode === '150' ? 1.5 : 1;
      imgEl.classList.add('zoomed');
      imgEl.style.width = Math.round(natW * scale) + 'px';
      imgEl.style.height = Math.round(natH * scale) + 'px';

      requestAnimationFrame(() => {
        stageEl.scrollLeft = Math.max(0, (stageEl.scrollWidth - stageEl.clientWidth) / 2);
        stageEl.scrollTop = Math.max(0, (stageEl.scrollHeight - stageEl.clientHeight) / 2);
      });
    }
  },

  step: function(delta) {
    if (currentModalGallery.length <= 1) return;
    currentModalImgIndex = (currentModalImgIndex + delta + currentModalGallery.length) % currentModalGallery.length;
    renderModalGallery();
    this.renderCurrentImage();
  },

  close: function() {
    const box = document.getElementById('front-hd-lightbox');
    if (box) box.classList.remove('open');
  }
};

document.addEventListener('DOMContentLoaded', () => {
  MarqueeRunner.bindHover();
  setupHeaderScrollEffect();
  applyInitialUrlParams();
  bindEvents();
  initProductsPage();
});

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

function applyWebsitePayload(data) {
  renderConfig(data.config || {});

  const announcements = data.announcements || [];
  const annKey = JSON.stringify(announcements);
  if (annKey !== lastRenderedAnnouncementsKey) {
    lastRenderedAnnouncementsKey = annKey;
    const text = announcements.length > 0
      ? announcements.join('　　✦　　')
      : '歡迎蒞臨 is Meya 官方形象網站';
    MarqueeRunner.start(text);
  }

  const incomingCats = (Array.isArray(data.categories) && data.categories.length > 0)
    ? data.categories
    : DEFAULT_CATEGORY_TREE;
  const products = data.products || [];
  const catalogKey = JSON.stringify({ c: incomingCats, p: products });

  if (catalogKey !== lastRenderedCatalogKey) {
    lastRenderedCatalogKey = catalogKey;
    categoryTree = incomingCats;
    allPublishedProducts = products.map((p, idx) => normalizeProductCategories(p, idx));

    // 首次載入預設展開所有含小分類的大類（對齊專櫃左側目錄視覺）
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

async function initProductsPage() {
  let hasLocalCache = false;
  try {
    const cachedRaw = localStorage.getItem(PUBLIC_CACHE_KEY);
    if (cachedRaw) {
      const cached = JSON.parse(cachedRaw);
      if (cached && Array.isArray(cached.products)) {
        applyWebsitePayload(cached);
        hasLocalCache = true;
      }
    }
  } catch (_) {}

  try {
    if (typeof CONFIG === 'undefined' || !CONFIG.GAS_API_URL) {
      throw new Error('找不到 js/config.js 或 GAS_API_URL 尚未設定');
    }

    const response = await fetch(CONFIG.GAS_API_URL + '?action=getWebsiteInitData');
    if (!response.ok) throw new Error('伺服器回應狀態碼：' + response.status);

    const data = await response.json();
    if (data.status !== 'success') throw new Error(data.message || '資料庫回傳異常');

    try {
      localStorage.setItem(PUBLIC_CACHE_KEY, JSON.stringify({
        config: data.config || {},
        announcements: data.announcements || [],
        categories: data.categories || [],
        products: data.products || [],
        articles: data.articles || [],
        faqs: data.faqs || []
      }));
    } catch (_) {}

    applyWebsitePayload(data);
  } catch (error) {
    console.error('[is Meya] 所有商品頁連線診斷：', error);
    if (!hasLocalCache) {
      MarqueeRunner.start('is Meya 韓國精品服飾・純銀飾品');
      renderCategoryTree();
      document.getElementById('shop-result-summary').textContent = '目前尚未連線至商品資料庫，歡迎聯繫官方門市洽詢';
      document.getElementById('shop-product-grid').innerHTML =
        '<p style="grid-column: 1 / -1; text-align: center; color: #888; padding: 52px 0; font-size: 14px;">商品型錄準備中，歡迎直接聯繫官方門市洽詢。</p>';
    }
  }
}

function renderConfig(config) {
  if (config.cart_enabled === true) {
    document.body.classList.remove('cart-disabled');
  } else {
    document.body.classList.add('cart-disabled');
  }
  if (config.free_shipping) {
    const el = document.getElementById('free-shipping-text');
    if (el) el.textContent = config.free_shipping;
  }
}

// ================= 排序與「自動新品專區（當月新品 ＋ 補滿 48 件）」核心引擎 =================

function compareByNewest(a, b) {
  if (b._pubMs !== a._pubMs) return b._pubMs - a._pubMs;
  if (a._sortOrder !== b._sortOrder) return a._sortOrder - b._sortOrder;
  return a._origIdx - b._origIdx;
}

/**
 * 新品專區自動篩選規則：
 * 1. 優先抓取「當月」最新上架商品（依上架時間由新到舊）
 * 2. 若當月新品不足 48 項，自動依上架時間由新到舊補入以往上架商品至滿 48 項（或全數已上架商品）
 */
function getAutoNewProducts() {
  const sortedNewest = allPublishedProducts.slice().sort(compareByNewest);
  const currentYM = getCurrentYearMonth();

  const thisMonthItems = [];
  const earlierItems = [];

  sortedNewest.forEach(p => {
    if (p._pubYM && p._pubYM === currentYM) {
      thisMonthItems.push(p);
    } else {
      earlierItems.push(p);
    }
  });

  if (thisMonthItems.length >= AUTO_NEW_MIN_COUNT) {
    return thisMonthItems;
  }
  const need = AUTO_NEW_MIN_COUNT - thisMonthItems.length;
  return thisMonthItems.concat(earlierItems.slice(0, need));
}

// 多屬性計數：以唯一商品為單位計算，同一件商品有多個同大類子屬性時自動去重只計 1 次
function countProductsInGroup(group) {
  if (group.type === 'AUTO_NEW') {
    return getAutoNewProducts().length;
  }
  return allPublishedProducts.filter(p => productMatchesMainCategory(p, group.name)).length;
}

function countProductsInChild(parentName, childName) {
  return allPublishedProducts.filter(p => productMatchesSubCategory(p, parentName, childName)).length;
}

// ================= 左側雙層分類樹（一律完整顯示全部分類） =================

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

  // 1. 全部商品
  const allBtn = makeCatRowButton('全部商品', allPublishedProducts.length, 'cat-parent-btn', activeParentCat === 'ALL');
  allBtn.addEventListener('click', () => {
    activeParentCat = 'ALL';
    activeParentType = 'ALL';
    activeChildCat = '';
    onCategorySelected();
  });
  container.appendChild(allBtn);

  // 2. 依 CategoryDB 順序完整呈現所有大分類與小分類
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
          activeParentType = group.type || 'NORMAL';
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

// ================= 多屬性篩選（自動去重）、排序（最新上架時間 / 價格）與 48 件分頁渲染 =================

function getFilteredAndSortedProducts() {
  const keyword = (document.getElementById('search-input').value || '').trim().toLowerCase();

  let pool;
  if (activeParentCat === 'ALL') {
    pool = allPublishedProducts.slice();
  } else if (activeParentType === 'AUTO_NEW') {
    pool = getAutoNewProducts();
  } else {
    // 多屬性匹配：點大類彙整該大類全部唯一商品（自動去重）；點小類精準篩選含該小屬性之商品
    pool = allPublishedProducts.filter(p => {
      if (activeChildCat) return productMatchesSubCategory(p, activeParentCat, activeChildCat);
      return productMatchesMainCategory(p, activeParentCat);
    });
  }

  const filtered = keyword
    ? pool.filter(p => {
        if (p._catSearchText && p._catSearchText.includes(keyword)) return true;
        return Object.keys(p)
          .filter(k => k !== 'image' && k !== 'images' && k !== 'categories' && !k.startsWith('_'))
          .some(k => String(p[k] || '').toLowerCase().includes(keyword));
      })
    : pool;

  const sorted = filtered.slice();
  if (activeSort === 'price-asc' || activeSort === 'price-desc') {
    sorted.sort((a, b) => {
      const pa = parseValidPrice(a.price);
      const pb = parseValidPrice(b.price);
      // 0 元洽詢商品固定排於最末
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

function renderFilteredProducts(resetPage = false) {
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
      const extraNote = activeParentType === 'AUTO_NEW' ? '（優先當月新品・自動補滿最新 48 項）' : '';
      summaryEl.textContent = `顯示第 ${startIdx + 1}–${endNo} 件，共 ${totalItems} 件商品${extraNote}`;
    }
  }

  const grid = document.getElementById('shop-product-grid');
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
    card.addEventListener('click', () => openProductModal(product));

    const imgWrap = document.createElement('div');
    imgWrap.className = 'product-img-wrap';

    const img = document.createElement('img');
    img.src = formatCdnImageUrl(product.image, 480);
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
    const validPrice = parseValidPrice(product.price);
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

// ================= 商品詳情彈窗與圖庫 =================

function getProductGalleryUrls(product) {
  const list = String(product.images || '')
    .split(',')
    .map(u => u.trim())
    .filter(u => /^https:\/\//i.test(u));

  const cover = String(product.image || '').trim();
  if (/^https:\/\//i.test(cover) && !list.includes(cover)) {
    list.unshift(cover);
  }
  return list;
}

function openProductModal(product) {
  currentModalProduct = product;
  currentModalGallery = getProductGalleryUrls(product);
  currentModalImgIndex = 0;

  document.getElementById('modal-sku').textContent = '商品編號 ' + (product.id || '');
  document.getElementById('modal-name').textContent = product.name || '';

  const priceEl = document.getElementById('modal-price');
  const addCartBtn = document.querySelector('.product-modal .btn-add-to-cart');
  const validPrice = parseValidPrice(product.price);

  if (validPrice > 0) {
    priceEl.className = 'price-tag';
    priceEl.textContent = 'NT$ ' + validPrice.toLocaleString();
    if (addCartBtn) addCartBtn.style.display = '';
  } else {
    priceEl.className = 'price-tag price-inquiry';
    priceEl.textContent = '';
    priceEl.appendChild(document.createTextNode('價格請洽 '));
    const lineLink = document.createElement('a');
    lineLink.href = OFFICIAL_LINE_URL;
    lineLink.target = '_blank';
    lineLink.rel = 'noopener noreferrer';
    lineLink.className = 'price-inquiry-link';
    lineLink.textContent = '官方 LINE ↗';
    priceEl.appendChild(lineLink);
    priceEl.appendChild(document.createTextNode(' 或門市洽詢'));
    if (addCartBtn) addCartBtn.style.display = 'none';
  }

  renderModalGallery();

  const specBox = document.getElementById('modal-dynamic-specs');
  const hiddenKeys = new Set([
    'id', 'name', 'price', 'image', 'images', '狀態',
    'mainCategory', 'subCategory', 'categories', 'sortOrder', 'publishedAt'
  ]);
  specBox.textContent = '';

  Object.keys(product).forEach(k => {
    if (hiddenKeys.has(k) || k.startsWith('_')) return;
    const val = String(product[k] || '').trim();
    if (!val) return;
    const line = document.createElement('div');
    const label = document.createElement('strong');
    label.style.color = '#333';
    label.textContent = k + '：';
    line.appendChild(label);
    line.appendChild(document.createTextNode(val));
    specBox.appendChild(line);
  });

  document.getElementById('product-modal-backdrop').classList.add('open');
}

function renderModalGallery() {
  const imgBox = document.querySelector('.modal-img-box');
  imgBox.style.position = 'relative';

  const mainImg = document.getElementById('modal-img');
  const currentUrl = currentModalGallery[currentModalImgIndex] || '';
  mainImg.src = formatCdnImageUrl(currentUrl, 1200);
  mainImg.decoding = 'async';
  mainImg.title = '點擊放大檢視 2K 高清細節';

  imgBox.querySelectorAll('.gallery-nav-btn, .gallery-thumbs-bar, .modal-zoom-badge').forEach(el => el.remove());

  if (currentUrl) {
    const zoomBadge = document.createElement('button');
    zoomBadge.type = 'button';
    zoomBadge.className = 'modal-zoom-badge';
    zoomBadge.textContent = '🔍 點擊放大細節';
    zoomBadge.addEventListener('click', e => {
      e.stopPropagation();
      FrontLightbox.open();
    });
    imgBox.appendChild(zoomBadge);
  }

  if (currentModalGallery.length <= 1) return;

  const makeNavBtn = (text, side, delta) => {
    const btn = document.createElement('button');
    btn.className = 'gallery-nav-btn';
    btn.textContent = text;
    btn.style.cssText = `position:absolute; top:45%; ${side}:10px; transform:translateY(-50%); width:32px; height:32px; border-radius:50%; background:rgba(255,255,255,0.88); color:#333; font-size:18px; display:flex; align-items:center; justify-content:center; box-shadow:0 2px 6px rgba(0,0,0,0.16); z-index:4;`;
    btn.addEventListener('click', e => {
      e.stopPropagation();
      currentModalImgIndex = (currentModalImgIndex + delta + currentModalGallery.length) % currentModalGallery.length;
      renderModalGallery();
    });
    return btn;
  };

  imgBox.appendChild(makeNavBtn('‹', 'left', -1));
  imgBox.appendChild(makeNavBtn('›', 'right', 1));

  const strip = document.createElement('div');
  strip.className = 'gallery-thumbs-bar';
  strip.style.cssText = 'position:absolute; left:0; right:0; bottom:10px; display:flex; justify-content:center; gap:6px; padding:0 10px; overflow-x:auto; z-index:4;';

  currentModalGallery.forEach((url, idx) => {
    const t = document.createElement('img');
    t.src = formatCdnImageUrl(url, 160);
    t.decoding = 'async';
    t.style.cssText = `width:42px; height:52px; object-fit:cover; border-radius:3px; cursor:pointer; background:#fff; border:2px solid ${idx === currentModalImgIndex ? '#333333' : 'rgba(255,255,255,0.85)'}; box-shadow:0 1px 4px rgba(0,0,0,0.22);`;
    t.addEventListener('click', e => {
      e.stopPropagation();
      currentModalImgIndex = idx;
      renderModalGallery();
    });
    strip.appendChild(t);
  });

  imgBox.appendChild(strip);
}

// ================= 事件綁定 =================

function bindEvents() {
  const drawer = document.getElementById('search-bar-drawer');
  const searchInput = document.getElementById('search-input');

  document.getElementById('btn-search-toggle').addEventListener('click', () => {
    drawer.classList.toggle('open');
    if (drawer.classList.contains('open')) searchInput.focus();
  });

  document.getElementById('btn-search-close').addEventListener('click', () => {
    searchInput.value = '';
    drawer.classList.remove('open');
    renderFilteredProducts(true);
  });

  searchInput.addEventListener('input', () => renderFilteredProducts(true));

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

  document.getElementById('btn-scroll-top').addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  const modalImg = document.getElementById('modal-img');
  if (modalImg) modalImg.addEventListener('click', () => FrontLightbox.open());

  const prodBackdrop = document.getElementById('product-modal-backdrop');
  document.getElementById('modal-close-btn').addEventListener('click', () => {
    FrontLightbox.close();
    prodBackdrop.classList.remove('open');
  });
  prodBackdrop.addEventListener('click', e => {
    if (e.target === prodBackdrop) {
      FrontLightbox.close();
      prodBackdrop.classList.remove('open');
    }
  });
}
