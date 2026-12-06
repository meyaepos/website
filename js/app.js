/**
 * is Meya 形象網站首頁主程式（模組化瘦身版：12 件精選左右輪播 ＋ 批發知識文章 ＋ Q&A ＋ 獨立 SEO 頁面銜接）
 * 相依模組：./js/site-common.js (window.MeyaSite)
 * 安全防護：全程採用純 DOM (createElement + textContent) 安全渲染與網址白名單，防止 XSS 與腳本注入
 */
(function() {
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

  function getSite() {
    return window.MeyaSite;
  }

  // ================= 1. 知識文富文本安全渲染（純 DOM：H2/H3 小標 ＋ 比較表格） =================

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

  // ================= 4. 批發知識文章專區 =================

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
    const Site = getSite();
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
      const safeCover = Site.formatCdnImageUrl(art.image, 720);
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
    return hit ? getSite().sanitizeSafeSlug(hit.slug) : '';
  }

  function openArticleModal(art) {
    const Site = getSite();
    const coverWrap = document.getElementById('article-modal-cover-wrap');
    const coverImg = document.getElementById('article-modal-cover');
    const safeCover = Site.formatCdnImageUrl(art.image, 1200);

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

    const tags = Array.isArray(art.tags) ? art.tags.filter(Boolean) : [];
    const safeSlug = Site.sanitizeSafeSlug(art.slug);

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

  // ================= 5. 常見問題 Q&A 專區 =================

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
    const Site = getSite();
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
      Site.renderMultilineParagraphs(panel, item.answer || '');

      const safeRelUrl = Site.resolveSafeSiteUrl(item.relatedUrl);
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

  // ================= 6. 資料套用與事件初始化 =================

  function applyWebsitePayload(data) {
    const Site = getSite();
    Site.applySiteConfig(data.config || {});
    if (Array.isArray(data.seoTags)) allSeoTags = data.seoTags;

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
          renderArticlesGrid();
          renderFaqAccordion();
        }
      },
      onFinally: () => {
        if (pendingCrossPageSection) handleCrossPageSectionJump();
        else if (!userHasInteracted) forceScrollTop();
      }
    });
  });
})();
