/**
 * is Meya 形象網站首頁主程式（12 件精選左右輪播 ＋ 批發知識文章 ＋ Q&A ＋ 獨立 SEO 頁面銜接）
 * 安全與效能：
 * 1. 全站採純 DOM (createElement + textContent) 安全渲染防 XSS，圖片與連結強制驗證協定白名單
 * 2. 商品彈窗採中文白名單渲染並阻擋物件/英文系統欄位，嚴格遮蔽 NT$ 0（改顯示官方 LINE 洽詢）
 * 3. localStorage 秒開快取（與所有商品頁共用且保留 categories / seoTags）＋ Google CDN 三段分級尺寸 ＋ 2K 放大燈箱
 */
const OFFICIAL_LINE_URL = 'https://lin.ee/7gVn9gX';
const PUBLIC_CACHE_KEY = 'MEYA_PUBLIC_WEBSITE_CACHE_V2';
const FEATURED_LIMIT = 12;

let allPublishedProducts = [];
let allPublishedArticles = [];
let allPublishedFaqs = [];
let allSeoTags = [];

let activeArticleCategory = 'ALL';
let activeFaqCategory = 'ALL';
let userHasInteracted = false;
let pendingCrossPageSection = '';

let lastRenderedAnnouncementsKey = '';
let lastRenderedProductsKey = '';
let lastRenderedArticlesKey = '';
let lastRenderedFaqsKey = '';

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

function formatCdnImageUrl(rawUrl, widthPx) {
  const url = String(rawUrl || '').trim();
  if (!url || !/^https:\/\//i.test(url)) return '';
  if (url.indexOf('googleusercontent.com/') !== -1 && !/=w\d+|=s\d+/i.test(url)) {
    return url + '=w' + widthPx;
  }
  return url;
}

/**
 * 嚴格驗證網址代稱 (slug)，僅允許小寫英數與連字號
 */
function sanitizeSafeSlug(rawSlug) {
  const clean = String(rawSlug || '').trim().toLowerCase();
  return /^[a-z0-9-]+$/.test(clean) ? clean : '';
}

/**
 * 將站內相對路徑 (/journal/...) 安全轉為 ./journal/...，同時相容 GitHub Pages 子路徑與正式獨立網域；
 * 外部網址僅允許 https://，阻擋 javascript: 注入
 */
function resolveSafeSiteUrl(rawUrl) {
  const clean = String(rawUrl || '').replace(/[\r\n\t\u0000]/g, '').trim();
  if (!clean) return '';
  if (/^https:\/\//i.test(clean)) return clean;
  if (clean.startsWith('/') && !clean.startsWith('//')) return '.' + clean;
  if (clean.startsWith('./') && !clean.includes('..')) return clean;
  return '';
}

function renderMultilineParagraphs(containerEl, rawText) {
  containerEl.textContent = '';
  const blocks = String(rawText || '').split(/\r?\n/);
  blocks.forEach(line => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const p = document.createElement('p');
    p.textContent = trimmed;
    containerEl.appendChild(p);
  });
}

/**
 * 純 DOM 安全渲染知識文內文（支援 ## / ### 小標題與 Markdown 比較表格，零 innerHTML 防 XSS）
 */
function renderRichArticleBody(containerEl, rawText) {
  containerEl.textContent = '';
  const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i++;
      continue;
    }

    // 偵測 Markdown 比較表格（如第 4 篇材質表、第 9 篇合作方案表）
    if (line.startsWith('|') && line.endsWith('|') && i + 1 < lines.length) {
      const nextLine = lines[i + 1].trim();
      if (/^\|[\s\-:|]+\|$/.test(nextLine)) {
        const parseCells = rowStr => rowStr.slice(1, -1).split('|').map(c => c.trim());
        const headers = parseCells(line);
        const bodyRows = [];
        i += 2;
        while (i < lines.length) {
          const rLine = lines[i].trim();
          if (!rLine.startsWith('|') || !rLine.endsWith('|')) break;
          bodyRows.push(parseCells(rLine));
          i++;
        }

        const wrap = document.createElement('div');
        wrap.style.cssText = 'overflow-x:auto; margin:16px 0; border:1px solid #e7e1d8; border-radius:6px;';

        const table = document.createElement('table');
        table.style.cssText = 'width:100%; border-collapse:collapse; font-size:14px; background:#ffffff;';

        const thead = document.createElement('thead');
        const headTr = document.createElement('tr');
        headers.forEach(h => {
          const th = document.createElement('th');
          th.style.cssText = 'padding:10px 12px; background:#f8f5f0; color:#333333; font-weight:600; text-align:left; border-bottom:1px solid #e7e1d8; white-space:nowrap;';
          th.textContent = h;
          headTr.appendChild(th);
        });
        thead.appendChild(headTr);
        table.appendChild(thead);

        const tbody = document.createElement('tbody');
        bodyRows.forEach((cols, rIdx) => {
          const tr = document.createElement('tr');
          cols.forEach(c => {
            const td = document.createElement('td');
            td.style.cssText = 'padding:10px 12px; color:#444444; text-align:left;' +
              (rIdx < bodyRows.length - 1 ? ' border-bottom:1px solid #eee9e2;' : '');
            td.textContent = c;
            tr.appendChild(td);
          });
          tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        wrap.appendChild(table);
        containerEl.appendChild(wrap);
        continue;
      }
    }

    if (line.startsWith('### ')) {
      const h5 = document.createElement('h5');
      h5.style.cssText = 'font-size:15.5px; font-weight:600; color:#333333; margin:18px 0 8px;';
      h5.textContent = line.slice(4).trim();
      containerEl.appendChild(h5);
      i++;
      continue;
    }

    if (line.startsWith('## ')) {
      const h4 = document.createElement('h4');
      h4.style.cssText = 'font-size:17px; font-weight:600; color:#222222; margin:24px 0 10px; padding-left:10px; border-left:3px solid #8b7355; line-height:1.45;';
      h4.textContent = line.slice(3).trim();
      containerEl.appendChild(h4);
      i++;
      continue;
    }

    const p = document.createElement('p');
    p.textContent = line;
    containerEl.appendChild(p);
    i++;
  }
}

/**
 * 統一整理單一商品的純中文前台規格清單（嚴格排除系統英文鍵值與物件陣列，避免出現 [object Object]）
 */
function buildCleanChineseProductSpecs(product) {
  const specs = [];
  const usedLabels = new Set();

  const pushSpec = (label, value) => {
    const cleanVal = String(value || '').trim();
    if (!cleanVal || usedLabels.has(label)) return;
    usedLabels.add(label);
    specs.push({ label, value: cleanVal });
  };

  // 1. 優先組合乾淨的「商品分類」
  const catStrings = [];
  const seenCats = new Set();
  if (Array.isArray(product.categories) && product.categories.length > 0) {
    product.categories.forEach(item => {
      if (!item || typeof item !== 'object') return;
      const m = String(item.main || '').trim();
      const s = String(item.sub || '').trim();
      const text = s ? (m ? `${m} > ${s}` : s) : m;
      if (text && !seenCats.has(text)) {
        seenCats.add(text);
        catStrings.push(text);
      }
    });
  } else if (typeof product['分類'] === 'string' && product['分類'].trim()) {
    product['分類']
      .split('|')
      .map(s => s.trim())
      .filter(Boolean)
      .forEach(text => {
        if (!seenCats.has(text)) {
          seenCats.add(text);
          catStrings.push(text);
        }
      });
  } else if (product.mainCategory || product.subCategory) {
    const m = String(product.mainCategory || '').trim();
    const s = String(product.subCategory || '').trim();
    const text = s ? (m ? `${m} > ${s}` : s) : m;
    if (text) catStrings.push(text);
  }
  if (catStrings.length > 0) {
    pushSpec('商品分類', catStrings.join('、'));
  }

  // 2. 明確對應已知前台中文規格欄位（忽略系統內部欄位與物件型別）
  const chineseLabelMap = {
    '商品說明': '商品說明',
    '文案說明': '商品說明',
    'description': '商品說明',
    '材質': '商品材質',
    '尺寸': '商品尺寸',
    '顏色': '顏色款式',
    '規格': '商品規格',
    '產地': '商品產地'
  };

  const blockedKeys = new Set([
    'id', 'name', 'price', 'image', 'images', '狀態', '分類',
    'mainCategory', 'subCategory', 'categories', 'sortOrder',
    'publishedAt', 'updatedAt', 'slug', 'tags', 'robots'
  ]);

  Object.keys(product).forEach(key => {
    if (blockedKeys.has(key) || key.startsWith('_')) return;
    const rawVal = product[key];
    if (rawVal === null || rawVal === undefined || typeof rawVal === 'object') return;

    const val = String(rawVal).trim();
    if (!val) return;

    if (Object.prototype.hasOwnProperty.call(chineseLabelMap, key)) {
      pushSpec(chineseLabelMap[key], val);
    } else if (/[\u4e00-\u9fa5]/.test(key)) {
      pushSpec(key, val);
    }
  });

  return specs;
}

function getProductSearchText(product) {
  const parts = [product.id, product.name, product['分類'], product['商品說明']];
  if (Array.isArray(product.categories)) {
    product.categories.forEach(c => {
      if (c && typeof c === 'object') {
        if (c.main) parts.push(c.main);
        if (c.sub) parts.push(c.sub);
      }
    });
  }
  return parts.filter(Boolean).join(' ').toLowerCase();
}

// ================= 精品導覽列作用中狀態與捲動追蹤 =================

function setActiveNavTab(targetId) {
  const effectiveTarget = (targetId === 'top' || !targetId) ? 'catalog' : targetId;
  const navLinks = document.querySelectorAll('.site-nav .nav-link[data-scroll-target], .mobile-nav .mobile-nav-link[data-scroll-target]');
  let activeMobileLink = null;

  navLinks.forEach(link => {
    const isMatch = link.getAttribute('data-scroll-target') === effectiveTarget;
    link.classList.toggle('active', isMatch);
    if (isMatch && link.classList.contains('mobile-nav-link')) {
      activeMobileLink = link;
    }
  });

  if (activeMobileLink && typeof activeMobileLink.scrollIntoView === 'function') {
    activeMobileLink.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }
}

function setupHeaderScrollEffects() {
  const header = document.getElementById('site-header');
  const sectionIds = ['catalog', 'articles', 'faq', 'contact'];
  let ticking = false;

  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      const scrollY = window.scrollY || window.pageYOffset || 0;
      if (header) header.classList.toggle('scrolled', scrollY > 18);

      const probeY = scrollY + 180;
      let currentId = 'catalog';

      const docHeight = document.documentElement.scrollHeight;
      if (scrollY + window.innerHeight >= docHeight - 40) {
        currentId = 'contact';
      } else {
        for (let i = 0; i < sectionIds.length; i++) {
          const el = document.getElementById(sectionIds[i]);
          if (el && el.offsetTop <= probeY) currentId = sectionIds[i];
        }
      }

      setActiveNavTab(currentId);
      ticking = false;
    });
  };

  window.addEventListener('scroll', onScroll, { passive: true });
}

// ================= 首頁 12 件精選輪播控制器 =================

const FeaturedCarousel = {
  init: function() {
    const track = document.getElementById('featured-carousel-track');
    const prevBtn = document.getElementById('btn-carousel-prev');
    const nextBtn = document.getElementById('btn-carousel-next');
    if (!track) return;

    if (prevBtn) prevBtn.addEventListener('click', () => this.scrollByPage(-1));
    if (nextBtn) nextBtn.addEventListener('click', () => this.scrollByPage(1));

    let rafLock = false;
    track.addEventListener('scroll', () => {
      if (rafLock) return;
      rafLock = true;
      requestAnimationFrame(() => {
        this.syncControls();
        rafLock = false;
      });
    }, { passive: true });

    window.addEventListener('resize', () => {
      this.renderDots();
      this.syncControls();
    });
  },

  getPageCount: function() {
    const track = document.getElementById('featured-carousel-track');
    if (!track || track.clientWidth <= 0) return 1;
    const totalSlides = track.querySelectorAll('.carousel-slide').length;
    if (totalSlides === 0) return 1;
    const w = window.innerWidth;
    const perView = w >= 1024 ? 4 : (w >= 720 ? 3 : 2);
    return Math.max(1, Math.ceil(totalSlides / perView));
  },

  scrollByPage: function(dir) {
    const track = document.getElementById('featured-carousel-track');
    if (!track) return;
    const stepPx = Math.max(240, track.clientWidth * 0.96);
    track.scrollBy({ left: dir * stepPx, behavior: 'smooth' });
  },

  renderDots: function() {
    const dotsEl = document.getElementById('carousel-dots');
    const track = document.getElementById('featured-carousel-track');
    if (!dotsEl || !track) return;

    dotsEl.textContent = '';
    const pages = this.getPageCount();
    if (pages <= 1) return;

    for (let i = 0; i < pages; i++) {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'carousel-dot' + (i === 0 ? ' active' : '');
      dot.setAttribute('aria-label', `切換至第 ${i + 1} 組精選飾品`);
      dot.addEventListener('click', () => {
        const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
        const ratio = pages > 1 ? (i / (pages - 1)) : 0;
        track.scrollTo({ left: Math.round(maxScroll * ratio), behavior: 'smooth' });
      });
      dotsEl.appendChild(dot);
    }
  },

  syncControls: function() {
    const track = document.getElementById('featured-carousel-track');
    const prevBtn = document.getElementById('btn-carousel-prev');
    const nextBtn = document.getElementById('btn-carousel-next');
    const dots = document.querySelectorAll('#carousel-dots .carousel-dot');
    if (!track) return;

    const maxScroll = Math.max(0, track.scrollWidth - track.clientWidth);
    const hasOverflow = maxScroll > 8;

    if (prevBtn) {
      prevBtn.style.visibility = hasOverflow ? 'visible' : 'hidden';
      prevBtn.disabled = track.scrollLeft <= 6;
    }
    if (nextBtn) {
      nextBtn.style.visibility = hasOverflow ? 'visible' : 'hidden';
      nextBtn.disabled = track.scrollLeft >= maxScroll - 6;
    }

    if (dots.length > 1 && maxScroll > 0) {
      const progress = track.scrollLeft / maxScroll;
      const activeIdx = Math.min(dots.length - 1, Math.round(progress * (dots.length - 1)));
      dots.forEach((d, idx) => d.classList.toggle('active', idx === activeIdx));
    }
  }
};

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

function forceScrollTop() {
  if (pendingCrossPageSection) return;
  window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
}

function handleCrossPageSectionJump() {
  if (!pendingCrossPageSection) return;
  const targetEl = document.getElementById(pendingCrossPageSection);
  if (targetEl) {
    setActiveNavTab(pendingCrossPageSection);
    setTimeout(() => {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
  }
  pendingCrossPageSection = '';
  if (history.replaceState) {
    history.replaceState(null, '', window.location.pathname);
  }
}

['touchstart', 'wheel', 'mousedown'].forEach(evt => {
  window.addEventListener(evt, () => { userHasInteracted = true; }, { passive: true, once: true });
});

window.addEventListener('pageshow', () => { if (!userHasInteracted) forceScrollTop(); });
window.addEventListener('load', () => { if (!userHasInteracted) forceScrollTop(); });

document.addEventListener('DOMContentLoaded', () => {
  const secParam = new URLSearchParams(window.location.search).get('section') || '';
  if (['catalog', 'articles', 'faq', 'contact'].includes(secParam)) {
    pendingCrossPageSection = secParam;
  }

  forceScrollTop();
  MarqueeRunner.bindHover();
  setupHeaderScrollEffects();
  FeaturedCarousel.init();
  initWebsite();
  bindWebsiteEvents();
});

function applyWebsitePayload(data) {
  renderConfig(data.config || {});
  if (Array.isArray(data.seoTags)) {
    allSeoTags = data.seoTags;
  }

  const announcements = data.announcements || [];
  const annKey = JSON.stringify(announcements);
  if (annKey !== lastRenderedAnnouncementsKey) {
    lastRenderedAnnouncementsKey = annKey;
    renderAnnouncements(announcements);
  }

  const products = data.products || [];
  const prodKey = JSON.stringify(products);
  if (prodKey !== lastRenderedProductsKey) {
    lastRenderedProductsKey = prodKey;
    allPublishedProducts = products;
    renderFeaturedCarousel();
  }

  const articles = data.articles || [];
  const artKey = JSON.stringify(articles);
  if (artKey !== lastRenderedArticlesKey) {
    lastRenderedArticlesKey = artKey;
    allPublishedArticles = articles;
    renderArticleCategoryBar();
    renderArticlesGrid();
  }

  const faqs = data.faqs || [];
  const faqKey = JSON.stringify(faqs);
  if (faqKey !== lastRenderedFaqsKey) {
    lastRenderedFaqsKey = faqKey;
    allPublishedFaqs = faqs;
    renderFaqCategoryBar();
    renderFaqAccordion();
  }
}

async function initWebsite() {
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
        seoTags: data.seoTags || [],
        products: data.products || [],
        articles: data.articles || [],
        faqs: data.faqs || []
      }));
    } catch (_) {}

    applyWebsitePayload(data);
  } catch (error) {
    console.error('[is Meya] 資料庫連線診斷：', error);
    if (!hasLocalCache) {
      renderAnnouncements(['is Meya 韓國精品服飾・純銀飾品']);
      document.getElementById('catalog-count').textContent = '商品型錄連線準備中，歡迎直接聯繫官方門市洽詢';
      const track = document.getElementById('featured-carousel-track');
      track.textContent = '';
      const emptyP = document.createElement('p');
      emptyP.style.cssText = 'width:100%; text-align:center; color:#888; padding:44px 0; font-size:14px;';
      emptyP.textContent = '商品型錄準備中，歡迎直接聯繫官方門市洽詢。';
      track.appendChild(emptyP);
      renderArticlesGrid();
      renderFaqAccordion();
    }
  } finally {
    if (pendingCrossPageSection) {
      handleCrossPageSectionJump();
    } else if (!userHasInteracted) {
      forceScrollTop();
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

function renderAnnouncements(newsList) {
  const text = newsList.length > 0
    ? newsList.join('　　✦　　')
    : '歡迎蒞臨 is Meya 官方形象網站';
  MarqueeRunner.start(text);
}

// ================= 首頁 12 件精選飾品輪播 =================

function renderFeaturedCarousel() {
  const track = document.getElementById('featured-carousel-track');
  const countEl = document.getElementById('catalog-count');
  const viewAllBtn = document.getElementById('btn-view-all-products');
  if (!track) return;

  const keyword = (document.getElementById('search-input').value || '').trim().toLowerCase();
  const matched = keyword
    ? allPublishedProducts.filter(p => getProductSearchText(p).includes(keyword))
    : allPublishedProducts;

  const featuredList = matched.slice(0, FEATURED_LIMIT);
  track.textContent = '';
  track.scrollLeft = 0;

  if (viewAllBtn) {
    if (keyword) {
      viewAllBtn.href = './products.html?q=' + encodeURIComponent(keyword);
      viewAllBtn.textContent = `前往所有商品頁查看全部 ${matched.length} 件結果 →`;
    } else {
      viewAllBtn.href = './products.html';
      viewAllBtn.textContent = allPublishedProducts.length > 0
        ? `瀏覽所有商品（共 ${allPublishedProducts.length} 件）→`
        : '瀏覽所有商品 →';
    }
  }

  if (featuredList.length === 0) {
    countEl.textContent = keyword ? `找不到符合「${keyword}」的商品` : '目前尚無上架商品';
    const emptyP = document.createElement('p');
    emptyP.style.cssText = 'width:100%; text-align:center; color:#888; padding:44px 0; font-size:14px;';
    emptyP.textContent = keyword ? '建議更換關鍵字，或點下方按鈕瀏覽完整商品目錄。' : '全新商品陸續上架中，敬請期待。';
    track.appendChild(emptyP);
    FeaturedCarousel.renderDots();
    FeaturedCarousel.syncControls();
    return;
  }

  countEl.textContent = keyword
    ? `搜尋「${keyword}」顯示前 ${featuredList.length} 件（共 ${matched.length} 件）`
    : `左右滑動瀏覽精選推薦 ${featuredList.length} 件`;

  featuredList.forEach((product, idx) => {
    const slide = document.createElement('div');
    slide.className = 'carousel-slide';

    const card = document.createElement('div');
    card.className = 'product-item';
    card.addEventListener('click', () => openProductModal(product));

    const imgWrap = document.createElement('div');
    imgWrap.className = 'product-img-wrap';

    const img = document.createElement('img');
    img.src = formatCdnImageUrl(product.image, 480);
    img.alt = product.name || '';
    img.decoding = 'async';
    if (idx < 4) img.fetchPriority = 'high';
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
    slide.appendChild(card);
    track.appendChild(slide);
  });

  FeaturedCarousel.renderDots();
  requestAnimationFrame(() => FeaturedCarousel.syncControls());
}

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

  // 僅輸出乾淨中文規格清單，徹底隱藏系統英文鍵值與物件陣列
  const specBox = document.getElementById('modal-dynamic-specs');
  specBox.textContent = '';

  const cleanSpecs = buildCleanChineseProductSpecs(product);
  cleanSpecs.forEach(item => {
    const line = document.createElement('div');
    const label = document.createElement('strong');
    label.style.color = '#333';
    label.textContent = item.label + '：';
    line.appendChild(label);
    line.appendChild(document.createTextNode(item.value));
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

  imgBox.querySelectorAll('.gallery-nav-btn, .gallery-thumbs-bar, .modal-zoom-badge, .gallery-count-badge').forEach(el => el.remove());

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

  // 右上角顯示目前張數 / 總張數，方便一眼辨識總圖片數
  const countBadge = document.createElement('div');
  countBadge.className = 'gallery-count-badge';
  countBadge.textContent = `${currentModalImgIndex + 1} / ${currentModalGallery.length}`;
  countBadge.style.cssText = 'position:absolute; top:12px; right:12px; padding:4px 10px; border-radius:999px; background:rgba(30,30,30,0.68); color:#ffffff; font-size:12px; font-weight:500; letter-spacing:0.04em; z-index:4; pointer-events:none;';
  imgBox.appendChild(countBadge);

  const makeNavBtn = (text, side, delta) => {
    const btn = document.createElement('button');
    btn.type = 'button';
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

  // 修復 Flexbox 置中溢位：採 flex-start ＋ 首尾縮圖 margin:auto，圖少自動置中、圖多從第 1 張完整呈現並可橫向滑到底
  const strip = document.createElement('div');
  strip.className = 'gallery-thumbs-bar';
  strip.style.cssText = [
    'position:absolute',
    'left:0',
    'right:0',
    'bottom:0',
    'display:flex',
    'flex-wrap:nowrap',
    'justify-content:flex-start',
    'align-items:center',
    'gap:6px',
    'padding:8px 12px',
    'overflow-x:auto',
    'overflow-y:hidden',
    '-webkit-overflow-scrolling:touch',
    'background:linear-gradient(to top, rgba(255,255,255,0.94) 72%, rgba(255,255,255,0))',
    'box-sizing:border-box',
    'z-index:4'
  ].join(';');

  // 電腦端在縮圖列使用滾輪可直接橫向捲動
  strip.addEventListener('wheel', e => {
    if (strip.scrollWidth > strip.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      strip.scrollLeft += e.deltaY;
    }
  }, { passive: false });

  let activeThumbEl = null;
  const lastIdx = currentModalGallery.length - 1;

  currentModalGallery.forEach((url, idx) => {
    const isCurrent = idx === currentModalImgIndex;
    const t = document.createElement('img');
    t.src = formatCdnImageUrl(url, 160);
    t.alt = `商品縮圖 ${idx + 1}`;
    t.decoding = 'async';
    t.style.cssText = [
      'flex:0 0 auto',
      'width:44px',
      'height:54px',
      'object-fit:cover',
      'border-radius:4px',
      'cursor:pointer',
      'background:#ffffff',
      'transition:opacity 0.15s ease',
      `opacity:${isCurrent ? '1' : '0.78'}`,
      `border:2px solid ${isCurrent ? '#222222' : 'rgba(255,255,255,0.92)'}`,
      'box-shadow:0 1px 4px rgba(0,0,0,0.22)',
      idx === 0 ? 'margin-left:auto' : '',
      idx === lastIdx ? 'margin-right:auto' : ''
    ].filter(Boolean).join(';');

    t.addEventListener('click', e => {
      e.stopPropagation();
      currentModalImgIndex = idx;
      renderModalGallery();
    });

    if (isCurrent) activeThumbEl = t;
    strip.appendChild(t);
  });

  imgBox.appendChild(strip);

  // 自動將目前選中的縮圖對焦至縮圖列可視中央
  if (activeThumbEl) {
    requestAnimationFrame(() => {
      const targetLeft = activeThumbEl.offsetLeft - (strip.clientWidth - activeThumbEl.clientWidth) / 2;
      strip.scrollLeft = Math.max(0, targetLeft);
    });
  }
}

// ================= 批發知識文章專區 =================

function renderArticleCategoryBar() {
  const bar = document.getElementById('articles-category-bar');
  if (!bar) return;

  const categories = Array.from(new Set(
    allPublishedArticles.map(a => String(a.category || '').trim()).filter(Boolean)
  ));

  if (categories.length <= 1) {
    bar.style.display = 'none';
    bar.textContent = '';
    return;
  }

  bar.style.display = 'flex';
  bar.textContent = '';
  ['ALL', ...categories].forEach(cat => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'filter-pill-btn' + (cat === activeArticleCategory ? ' active' : '');
    btn.textContent = cat === 'ALL' ? '全部文章' : cat;
    btn.addEventListener('click', () => {
      activeArticleCategory = cat;
      bar.querySelectorAll('button').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderArticlesGrid();
    });
    bar.appendChild(btn);
  });
}

function renderArticlesGrid() {
  const grid = document.getElementById('articles-grid');
  const countEl = document.getElementById('articles-count');
  if (!grid) return;

  const list = allPublishedArticles.filter(a =>
    activeArticleCategory === 'ALL' || String(a.category || '').trim() === activeArticleCategory
  );

  grid.textContent = '';
  if (list.length === 0) {
    if (countEl) countEl.textContent = '專欄文章陸續籌備中';
    const emptyP = document.createElement('p');
    emptyP.style.cssText = 'grid-column: 1 / -1; text-align: center; color: #888; padding: 32px 0; font-size: 14px;';
    emptyP.textContent = '批發選品與飾品知識文章陸續上架中，歡迎先聯繫官方 LINE 索取最新批發須知。';
    grid.appendChild(emptyP);
    return;
  }

  if (countEl) countEl.textContent = `共 ${list.length} 篇專欄・點擊卡片閱讀完整內容`;

  list.forEach(art => {
    const safeCover = formatCdnImageUrl(art.image, 720);
    const hasCover = Boolean(safeCover);

    const card = document.createElement('article');
    card.className = 'article-card' + (hasCover ? '' : ' text-only');
    card.addEventListener('click', () => openArticleModal(art));

    if (hasCover) {
      const coverWrap = document.createElement('div');
      coverWrap.className = 'article-card-cover';
      const img = document.createElement('img');
      img.src = safeCover;
      img.alt = art.imageAlt || art.title || '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.onerror = function() { coverWrap.style.display = 'none'; card.classList.add('text-only'); };
      coverWrap.appendChild(img);
      card.appendChild(coverWrap);
    }

    const body = document.createElement('div');
    body.className = 'article-card-body';

    const meta = document.createElement('div');
    meta.className = 'article-card-meta';

    const catSpan = document.createElement('span');
    catSpan.className = 'article-cat-pill';
    catSpan.textContent = art.category || '批發知識';
    meta.appendChild(catSpan);

    if (art.updatedAt) {
      const dateSpan = document.createElement('span');
      dateSpan.className = 'article-date';
      dateSpan.textContent = String(art.updatedAt).slice(0, 10);
      meta.appendChild(dateSpan);
    }

    const titleEl = document.createElement('h3');
    titleEl.className = 'article-card-title';
    titleEl.textContent = art.title || '';

    const summaryEl = document.createElement('p');
    summaryEl.className = 'article-card-summary';
    summaryEl.textContent = art.summary || '';

    const moreEl = document.createElement('span');
    moreEl.className = 'article-read-more';
    moreEl.textContent = '閱讀全文 →';

    body.appendChild(meta);
    body.appendChild(titleEl);
    body.appendChild(summaryEl);
    body.appendChild(moreEl);
    card.appendChild(body);
    grid.appendChild(card);
  });
}

function findTagSlugByName(tagName) {
  const hit = allSeoTags.find(t => t && t.name === tagName);
  return hit ? sanitizeSafeSlug(hit.slug) : '';
}

function openArticleModal(art) {
  const coverWrap = document.getElementById('article-modal-cover-wrap');
  const coverImg = document.getElementById('article-modal-cover');
  const safeCover = formatCdnImageUrl(art.image, 1200);

  if (safeCover) {
    coverImg.src = safeCover;
    coverImg.alt = art.imageAlt || art.title || '';
    coverWrap.style.display = 'block';
  } else {
    coverImg.src = '';
    coverWrap.style.display = 'none';
  }

  document.getElementById('article-modal-cat').textContent = art.category || '批發知識';
  document.getElementById('article-modal-date').textContent = art.updatedAt ? String(art.updatedAt).slice(0, 10) : '';
  document.getElementById('article-modal-title').textContent = art.title || '';

  const contentEl = document.getElementById('article-modal-content');
  renderRichArticleBody(contentEl, art.content || '');

  // 彈窗文末附上 #關鍵字 標籤與「閱讀全文（獨立文章頁）」導流，完整銜接 SEO 靜態頁
  const tags = Array.isArray(art.tags) ? art.tags.filter(Boolean) : [];
  const safeSlug = sanitizeSafeSlug(art.slug);

  if (tags.length > 0 || safeSlug) {
    const footerBox = document.createElement('div');
    footerBox.style.cssText = 'margin-top:24px; padding-top:16px; border-top:1px solid #ece7e0; display:flex; flex-direction:column; gap:14px;';

    if (tags.length > 0) {
      const tagRow = document.createElement('div');
      tagRow.style.cssText = 'display:flex; flex-wrap:wrap; gap:6px;';
      tags.forEach(tagName => {
        const tSlug = findTagSlugByName(tagName);
        if (tSlug) {
          const a = document.createElement('a');
          a.href = './tag/' + tSlug + '/';
          a.textContent = '#' + tagName;
          a.style.cssText = 'display:inline-block; padding:4px 10px; border-radius:999px; background:#f6f3ee; color:#5c4b37; font-size:12.5px; text-decoration:none; border:1px solid #e7dfd4;';
          tagRow.appendChild(a);
        } else {
          const span = document.createElement('span');
          span.textContent = '#' + tagName;
          span.style.cssText = 'display:inline-block; padding:4px 10px; border-radius:999px; background:#f6f3ee; color:#5c4b37; font-size:12.5px; border:1px solid #e7dfd4;';
          tagRow.appendChild(span);
        }
      });
      footerBox.appendChild(tagRow);
    }

    if (safeSlug) {
      const linkRow = document.createElement('div');
      linkRow.style.cssText = 'display:flex; flex-wrap:wrap; gap:10px; align-items:center;';

      const fullLink = document.createElement('a');
      fullLink.href = './journal/' + safeSlug + '/';
      fullLink.textContent = '前往獨立文章頁（閱讀全文）↗';
      fullLink.style.cssText = 'display:inline-flex; align-items:center; padding:8px 16px; border-radius:4px; background:#333333; color:#ffffff; font-size:13px; text-decoration:none; font-weight:500;';
      linkRow.appendChild(fullLink);

      const allJournalLink = document.createElement('a');
      allJournalLink.href = './journal/';
      allJournalLink.textContent = '瀏覽全部批發知識文 →';
      allJournalLink.style.cssText = 'font-size:13px; color:#7a6246; text-decoration:underline;';
      linkRow.appendChild(allJournalLink);

      footerBox.appendChild(linkRow);
    }

    contentEl.appendChild(footerBox);
  }

  const backdrop = document.getElementById('article-modal-backdrop');
  backdrop.classList.add('open');
  const modalBox = backdrop.querySelector('.article-modal');
  if (modalBox) modalBox.scrollTop = 0;
}

// ================= 常見問題 Q&A 專區 =================

function renderFaqCategoryBar() {
  const bar = document.getElementById('faq-category-bar');
  if (!bar) return;

  const categories = Array.from(new Set(
    allPublishedFaqs.map(f => String(f.category || '').trim()).filter(Boolean)
  ));

  if (categories.length <= 1) {
    bar.style.display = 'none';
    bar.textContent = '';
    return;
  }

  bar.style.display = 'flex';
  bar.textContent = '';
  ['ALL', ...categories].forEach(cat => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'filter-pill-btn' + (cat === activeFaqCategory ? ' active' : '');
    btn.textContent = cat === 'ALL' ? '全部問題' : cat;
    btn.addEventListener('click', () => {
      activeFaqCategory = cat;
      bar.querySelectorAll('button').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderFaqAccordion();
    });
    bar.appendChild(btn);
  });
}

function renderFaqAccordion() {
  const container = document.getElementById('faq-accordion');
  if (!container) return;

  const list = allPublishedFaqs.filter(f =>
    activeFaqCategory === 'ALL' || String(f.category || '').trim() === activeFaqCategory
  );

  container.textContent = '';
  if (list.length === 0) {
    const emptyP = document.createElement('p');
    emptyP.style.cssText = 'text-align: center; color: #888; padding: 28px 0; font-size: 14px;';
    emptyP.textContent = '目前尚無常見問題，如有任何疑問歡迎直接聯繫官方 LINE。';
    container.appendChild(emptyP);
    return;
  }

  list.forEach((item, idx) => {
    const wrap = document.createElement('div');
    wrap.className = 'faq-item' + (idx === 0 ? ' open' : '');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'faq-question-btn';
    btn.setAttribute('aria-expanded', idx === 0 ? 'true' : 'false');

    const left = document.createElement('div');
    left.className = 'faq-q-left';

    const qMark = document.createElement('span');
    qMark.className = 'faq-q-mark';
    qMark.textContent = 'Q.';
    left.appendChild(qMark);

    if (item.category) {
      const catTag = document.createElement('span');
      catTag.className = 'faq-cat-tag';
      catTag.textContent = item.category;
      left.appendChild(catTag);
    }

    const qText = document.createElement('span');
    qText.textContent = item.question || '';
    left.appendChild(qText);

    const icon = document.createElement('span');
    icon.className = 'faq-toggle-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '+';

    btn.appendChild(left);
    btn.appendChild(icon);

    const panel = document.createElement('div');
    panel.className = 'faq-answer-panel';
    renderMultilineParagraphs(panel, item.answer || '');

    const safeRelUrl = resolveSafeSiteUrl(item.relatedUrl);
    if (safeRelUrl) {
      const relWrap = document.createElement('div');
      relWrap.style.cssText = 'margin-top:10px;';
      const relLink = document.createElement('a');
      relLink.href = safeRelUrl;
      if (/^https:\/\//i.test(safeRelUrl)) {
        relLink.target = '_blank';
        relLink.rel = 'noopener noreferrer';
      }
      relLink.textContent = '相關延伸閱讀 ↗';
      relLink.style.cssText = 'font-size:13px; color:#7a6246; text-decoration:underline; font-weight:500;';
      relWrap.appendChild(relLink);
      panel.appendChild(relWrap);
    }

    btn.addEventListener('click', () => {
      const isOpen = wrap.classList.toggle('open');
      btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    });

    wrap.appendChild(btn);
    wrap.appendChild(panel);
    container.appendChild(wrap);
  });
}

// ================= 全站事件綁定 =================

function bindWebsiteEvents() {
  const drawer = document.getElementById('search-bar-drawer');
  const searchInput = document.getElementById('search-input');

  document.getElementById('btn-search-toggle').addEventListener('click', () => {
    drawer.classList.toggle('open');
    if (drawer.classList.contains('open')) searchInput.focus();
  });

  document.getElementById('btn-search-close').addEventListener('click', () => {
    searchInput.value = '';
    drawer.classList.remove('open');
    renderFeaturedCarousel();
  });

  searchInput.addEventListener('input', renderFeaturedCarousel);
  searchInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      const kw = searchInput.value.trim();
      if (kw) window.location.href = './products.html?q=' + encodeURIComponent(kw);
    }
  });

  document.querySelectorAll('[data-scroll-target]').forEach(link => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      userHasInteracted = true;

      const targetId = link.getAttribute('data-scroll-target');
      setActiveNavTab(targetId);

      if (targetId === 'top') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      const targetEl = document.getElementById(targetId);
      if (targetEl) {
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
  prodBackdrop.addEventListener('click', (e) => {
    if (e.target === prodBackdrop) {
      FrontLightbox.close();
      prodBackdrop.classList.remove('open');
    }
  });

  const artBackdrop = document.getElementById('article-modal-backdrop');
  document.getElementById('article-modal-close').addEventListener('click', () => {
    artBackdrop.classList.remove('open');
  });
  artBackdrop.addEventListener('click', (e) => {
    if (e.target === artBackdrop) artBackdrop.classList.remove('open');
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') artBackdrop.classList.remove('open');
  });
}
