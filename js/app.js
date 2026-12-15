/**
 * is Meya 形象網站首頁主程式（模組化瘦身版：12 件精選左右輪播 ＋ 批發知識文章 ＋ Q&A ＋ 獨立 SEO 頁面銜接）
 * 相依模組：./js/site-common.js (window.MeyaSite)
 * 安全防護：全程採用純 DOM (createElement + textContent) 安全渲染與網址白名單，防止 XSS 與腳本注入
 */
(function() {
  const FEATURED_LIMIT = 12;

  let allPublishedProducts = [];

  let userHasInteracted = false;
  let pendingCrossPageSection = '';

  let lastRenderedAnnouncementsKey = '';
  let lastRenderedProductsKey = '';
  let lastRenderedArticlesKey = '';
  let lastRenderedFaqsKey = '';

  function getSite() {
    return window.MeyaSite;
  }

  function getHomeContent() {
    return window.MeyaHomeContent || null;
  }

  // ================= 2. 導覽列捲動追蹤與跨頁定位 =================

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

  // ================= 3. 首頁 12 件精選輪播 =================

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

  function renderFeaturedCarousel() {
    const Site = getSite();
    const track = document.getElementById('featured-carousel-track');
    const countEl = document.getElementById('catalog-count');
    const viewAllBtn = document.getElementById('btn-view-all-products');
    if (!track) return;

    const searchInp = document.getElementById('search-input');
    const keyword = (searchInp ? searchInp.value : '').trim().toLowerCase();
    const matched = keyword
      ? allPublishedProducts.filter(p => Site.getProductSearchText(p).includes(keyword))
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
      if (countEl) countEl.textContent = keyword ? `找不到符合「${keyword}」的商品` : '目前尚無上架商品';
      const emptyP = document.createElement('p');
      emptyP.style.cssText = 'width:100%; text-align:center; color:#888; padding:44px 0; font-size:14px;';
      emptyP.textContent = keyword ? '建議更換關鍵字，或點下方按鈕瀏覽完整商品目錄。' : '全新商品陸續上架中，敬請期待。';
      track.appendChild(emptyP);
      FeaturedCarousel.renderDots();
      FeaturedCarousel.syncControls();
      return;
    }

    if (countEl) {
      countEl.textContent = keyword
        ? `搜尋「${keyword}」顯示前 ${featuredList.length} 件（共 ${matched.length} 件）`
        : `左右滑動瀏覽精選推薦 ${featuredList.length} 件`;
    }

    featuredList.forEach((product, idx) => {
      const slide = document.createElement('div');
      slide.className = 'carousel-slide';

      const card = document.createElement('div');
      card.className = 'product-item';
      card.addEventListener('click', () => Site.ProductModal.open(product));

      const imgWrap = document.createElement('div');
      imgWrap.className = 'product-img-wrap';

      const img = document.createElement('img');
      img.src = Site.formatCdnImageUrl(product.image, 480);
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
      slide.appendChild(card);
      track.appendChild(slide);
    });

    FeaturedCarousel.renderDots();
    requestAnimationFrame(() => FeaturedCarousel.syncControls());
  }

  function applyWebsitePayload(data) {
    const Site = getSite();
    Site.applySiteConfig(data.config || {});
    const HC = getHomeContent();
    if (HC && Array.isArray(data.seoTags)) HC.setSeoTags(data.seoTags);

    const announcements = data.announcements || [];
    const annKey = JSON.stringify(announcements);
    if (annKey !== lastRenderedAnnouncementsKey) {
      lastRenderedAnnouncementsKey = annKey;
      Site.MarqueeRunner.startFromList(announcements);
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
      if (HC) {
        HC.setArticles(articles);
        HC.renderArticleCategoryBar();
        HC.renderArticlesGrid();
      }
    }

    const faqs = data.faqs || [];
    const faqKey = JSON.stringify(faqs);
    if (faqKey !== lastRenderedFaqsKey) {
      lastRenderedFaqsKey = faqKey;
      if (HC) {
        HC.setFaqs(faqs);
        HC.renderFaqCategoryBar();
        HC.renderFaqAccordion();
      }
    }
  }

  function bindHomeEvents() {
    const Site = getSite();
    const drawer = document.getElementById('search-bar-drawer');
    const searchInput = document.getElementById('search-input');

    const toggleBtn = document.getElementById('btn-search-toggle');
    if (toggleBtn && drawer && searchInput) {
      toggleBtn.addEventListener('click', () => {
        drawer.classList.toggle('open');
        if (drawer.classList.contains('open')) searchInput.focus();
      });
    }

    const closeSearchBtn = document.getElementById('btn-search-close');
    if (closeSearchBtn && drawer && searchInput) {
      closeSearchBtn.addEventListener('click', () => {
        searchInput.value = '';
        drawer.classList.remove('open');
        renderFeaturedCarousel();
      });
    }

    if (searchInput) {
      searchInput.addEventListener('input', renderFeaturedCarousel);
      searchInput.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          const kw = searchInput.value.trim();
          if (kw) window.location.href = './products.html?q=' + encodeURIComponent(kw);
        }
      });
    }

    document.querySelectorAll('[data-scroll-target]').forEach(link => {
      link.addEventListener('click', e => {
        e.preventDefault();
        userHasInteracted = true;

        const targetId = link.getAttribute('data-scroll-target');
        setActiveNavTab(targetId);

        if (targetId === 'top') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
          return;
        }

        const targetEl = document.getElementById(targetId);
        if (targetEl) targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    const topBtn = document.getElementById('btn-scroll-top');
    if (topBtn) {
      topBtn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
    }

    Site.ProductModal.bindEvents();

    const artBackdrop = document.getElementById('article-modal-backdrop');
    const artClose = document.getElementById('article-modal-close');
    if (artClose && artBackdrop) {
      artClose.addEventListener('click', () => artBackdrop.classList.remove('open'));
      artBackdrop.addEventListener('click', e => {
        if (e.target === artBackdrop) artBackdrop.classList.remove('open');
      });
      document.addEventListener('keydown', e => {
        if (e.key === 'Escape') artBackdrop.classList.remove('open');
      });
    }
  }

  ['touchstart', 'wheel', 'mousedown'].forEach(evt => {
    window.addEventListener(evt, () => { userHasInteracted = true; }, { passive: true, once: true });
  });

  window.addEventListener('pageshow', () => { if (!userHasInteracted) forceScrollTop(); });
  window.addEventListener('load', () => { if (!userHasInteracted) forceScrollTop(); });

  document.addEventListener('DOMContentLoaded', () => {
    const Site = getSite();
    if (!Site) {
      console.error('[is Meya] 缺少共用模組 ./js/site-common.js');
      return;
    }

    const secParam = new URLSearchParams(window.location.search).get('section') || '';
    if (['catalog', 'articles', 'faq', 'contact'].includes(secParam)) {
      pendingCrossPageSection = secParam;
    }

    forceScrollTop();
    Site.MarqueeRunner.bindHover();
    setupHeaderScrollEffects();
    FeaturedCarousel.init();
    bindHomeEvents();

    Site.loadPublicWebsiteData({
      onPayload: data => applyWebsitePayload(data),
      onError: (error, hasLocalCache) => {
        console.error('[is Meya] 首頁資料庫連線診斷：', error);
        if (!hasLocalCache) {
          Site.MarqueeRunner.start('is Meya 韓國精品服飾・純銀飾品');
          const countEl = document.getElementById('catalog-count');
          if (countEl) countEl.textContent = '商品型錄連線準備中，歡迎直接聯繫官方門市洽詢';
          const track = document.getElementById('featured-carousel-track');
          if (track) {
            track.textContent = '';
            const emptyP = document.createElement('p');
            emptyP.style.cssText = 'width:100%; text-align:center; color:#888; padding:44px 0; font-size:14px;';
            emptyP.textContent = '商品型錄準備中，歡迎直接聯繫官方門市洽詢。';
            track.appendChild(emptyP);
          }
          const hc = getHomeContent();
          if (hc) {
            hc.renderArticlesGrid();
            hc.renderFaqAccordion();
          }
        }
      },
      onFinally: () => {
        if (pendingCrossPageSection) handleCrossPageSectionJump();
        else if (!userHasInteracted) forceScrollTop();
      }
    });
  });
})();

