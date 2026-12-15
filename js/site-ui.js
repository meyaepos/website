/**
 * 檔案路徑：/js/site-ui.js
 * is Meya 形象網站全站共用核心引擎 C（2K 高清全螢幕放大燈箱 ＋ 商品詳情彈窗）
 * 掛載於 window.MeyaSite.FrontLightbox / window.MeyaSite.ProductModal，與既有頁面 100% 零破壞相容
 */
(function() {
  function _site() {
    return window.MeyaSite || {};
  }

  function _formatCdn(url, widthPx) {
    const s = _site();
    if (typeof s.formatCdnImageUrl === 'function') return s.formatCdnImageUrl(url, widthPx);
    const clean = String(url || '').trim();
    return /^https:\/\//i.test(clean) ? clean : '';
  }

  // ================= 1. 前台 2K 高清全螢幕放大燈箱（單一放大切換鍵） =================

  const FrontLightbox = {
    zoomMode: 'fit',

    isOpen: function() {
      const box = document.getElementById('front-hd-lightbox');
      return Boolean(box && box.classList.contains('open'));
    },

    ensureDom: function() {
      if (document.getElementById('front-hd-lightbox')) return;

      const el = document.createElement('div');
      el.id = 'front-hd-lightbox';
      el.className = 'front-lightbox';

      const bar = document.createElement('div');
      bar.className = 'front-lightbox-bar';

      const meta = document.createElement('div');
      meta.id = 'front-lb-meta';
      meta.className = 'front-lightbox-meta';

      const controls = document.createElement('div');
      controls.className = 'front-lightbox-controls';

      const zoomToggleBtn = document.createElement('button');
      zoomToggleBtn.type = 'button';
      zoomToggleBtn.id = 'front-lb-zoom-toggle';
      zoomToggleBtn.className = 'front-lb-btn front-lb-zoom';
      zoomToggleBtn.setAttribute('aria-pressed', 'false');
      zoomToggleBtn.textContent = '🔍 放大細節';

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.id = 'front-lb-close';
      closeBtn.className = 'front-lb-btn front-lb-close';
      closeBtn.textContent = '✕ 關閉';

      controls.appendChild(zoomToggleBtn);
      controls.appendChild(closeBtn);
      bar.appendChild(meta);
      bar.appendChild(controls);

      const body = document.createElement('div');
      body.className = 'front-lightbox-body';

      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.id = 'front-lb-prev';
      prevBtn.className = 'front-lb-nav front-lb-prev';
      prevBtn.setAttribute('aria-label', '上一張');
      prevBtn.textContent = '‹';

      const stage = document.createElement('div');
      stage.id = 'front-lb-stage';
      stage.className = 'front-lightbox-stage';

      const imgEl = document.createElement('img');
      imgEl.id = 'front-lb-img';
      imgEl.className = 'front-lightbox-img';
      imgEl.src = '';
      imgEl.alt = '商品高清放大圖';
      stage.appendChild(imgEl);

      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.id = 'front-lb-next';
      nextBtn.className = 'front-lb-nav front-lb-next';
      nextBtn.setAttribute('aria-label', '下一張');
      nextBtn.textContent = '›';

      body.appendChild(prevBtn);
      body.appendChild(stage);
      body.appendChild(nextBtn);

      el.appendChild(bar);
      el.appendChild(body);
      document.body.appendChild(el);

      zoomToggleBtn.addEventListener('click', () => this.toggleZoom());
      closeBtn.addEventListener('click', () => this.close());
      prevBtn.addEventListener('click', () => this.step(-1));
      nextBtn.addEventListener('click', () => this.step(1));

      stage.addEventListener('click', e => {
        if (e.target.id === 'front-lb-stage') this.close();
      });

      imgEl.addEventListener('click', e => {
        e.stopPropagation();
        this.toggleZoom();
      });

      document.addEventListener('keydown', e => {
        if (!this.isOpen()) return;
        if (e.key === 'Escape') { e.stopImmediatePropagation(); this.close(); }
        else if (e.key === 'ArrowLeft') this.step(-1);
        else if (e.key === 'ArrowRight') this.step(1);
      });
    },

    toggleZoom: function() {
      this.applyZoom(this.zoomMode === 'fit' ? '100' : 'fit');
    },

    open: function() {
      if (!ProductModal.currentGallery || ProductModal.currentGallery.length === 0) return;
      this.ensureDom();
      this.renderCurrentImage();
      document.getElementById('front-hd-lightbox').classList.add('open');
    },

    renderCurrentImage: function() {
      const gallery = ProductModal.currentGallery;
      const idx = ProductModal.currentImgIndex;
      const hdUrl = _formatCdn(gallery[idx] || '', 2048);
      const imgEl = document.getElementById('front-lb-img');
      const metaEl = document.getElementById('front-lb-meta');
      const prevBtn = document.getElementById('front-lb-prev');
      const nextBtn = document.getElementById('front-lb-next');

      const prod = ProductModal.currentProduct;
      const title = prod ? (prod.name || prod.id || '') : '';
      const counter = gallery.length > 1 ? `（${idx + 1} / ${gallery.length}）` : '';
      metaEl.textContent = `${title} ${counter}`;

      const showNav = gallery.length > 1;
      prevBtn.style.display = showNav ? 'flex' : 'none';
      nextBtn.style.display = showNav ? 'flex' : 'none';

      imgEl.onload = () => { if (this.zoomMode === '100') this.applyZoom('100'); };
      imgEl.src = hdUrl;
      this.applyZoom('fit');
    },

    applyZoom: function(mode) {
      const nextMode = mode === '100' ? '100' : 'fit';
      this.zoomMode = nextMode;

      const imgEl = document.getElementById('front-lb-img');
      const stageEl = document.getElementById('front-lb-stage');
      const toggleBtn = document.getElementById('front-lb-zoom-toggle');

      if (toggleBtn) {
        const isZoomed = nextMode === '100';
        toggleBtn.classList.toggle('active', isZoomed);
        toggleBtn.setAttribute('aria-pressed', isZoomed ? 'true' : 'false');
        toggleBtn.textContent = isZoomed ? '適應螢幕' : '🔍 放大細節';
      }

      if (nextMode === 'fit') {
        imgEl.classList.remove('zoomed');
        imgEl.style.width = '';
        imgEl.style.height = '';
        stageEl.scrollTo(0, 0);
      } else {
        const natW = imgEl.naturalWidth || 1600;
        const natH = imgEl.naturalHeight || 2133;
        imgEl.classList.add('zoomed');
        imgEl.style.width = Math.round(natW) + 'px';
        imgEl.style.height = Math.round(natH) + 'px';
        requestAnimationFrame(() => {
          stageEl.scrollLeft = Math.max(0, (stageEl.scrollWidth - stageEl.clientWidth) / 2);
          stageEl.scrollTop = Math.max(0, (stageEl.scrollHeight - stageEl.clientHeight) / 2);
        });
      }
    },

    step: function(delta) {
      const len = ProductModal.currentGallery.length;
      if (len <= 1) return;
      ProductModal.currentImgIndex = (ProductModal.currentImgIndex + delta + len) % len;
      ProductModal.renderGallery();
      this.renderCurrentImage();
    },

    close: function() {
      const box = document.getElementById('front-hd-lightbox');
      if (box) box.classList.remove('open');
    }
  };

  // ================= 2. 全站共用商品詳情彈窗（訪客僅看公開價・經銷會員開放後解鎖批價與購物車） =================

  const ProductModal = {
    currentProduct: null,
    currentGallery: [],
    currentImgIndex: 0,
    eventsBound: false,

    open: function(product) {
      const s = _site();
      const mb = s.MemberBridge;

      this.currentProduct = product;
      this.currentGallery = typeof s.getProductGalleryUrls === 'function' ? s.getProductGalleryUrls(product) : [];
      this.currentImgIndex = 0;

      const skuEl = document.getElementById('modal-sku');
      const nameEl = document.getElementById('modal-name');
      const priceEl = document.getElementById('modal-price');
      const legacyCartBtn = document.querySelector('.product-modal .btn-add-to-cart');
      if (legacyCartBtn) legacyCartBtn.style.display = 'none';

      if (skuEl) skuEl.textContent = '商品編號 ' + (product.id || '');
      if (nameEl) nameEl.textContent = product.name || '';

      const isMember = Boolean(mb && typeof mb.isLoggedIn === 'function' && mb.isLoggedIn());
      const memPriceInfo = isMember ? mb.getPricingForProduct(product.id) : null;
      const validPrice = typeof s.parseValidPrice === 'function' ? s.parseValidPrice(product.price) : 0;
      const officialLineUrl = s.OFFICIAL_LINE_URL || 'https://lin.ee/7gVn9gX';

      if (priceEl) {
        priceEl.textContent = '';
        if (isMember && memPriceInfo && memPriceInfo.unitPrice > 0) {
          priceEl.className = 'price-tag';
          priceEl.appendChild(document.createTextNode('經銷價 NT$ ' + Math.round(memPriceInfo.unitPrice).toLocaleString()));
          if (memPriceInfo.retailPrice > memPriceInfo.unitPrice) {
            const strike = document.createElement('span');
            strike.className = 'meya-price-strike';
            strike.textContent = '原價 NT$ ' + Math.round(memPriceInfo.retailPrice).toLocaleString();
            priceEl.appendChild(strike);
          }
        } else if (validPrice > 0) {
          priceEl.className = 'price-tag';
          priceEl.textContent = 'NT$ ' + validPrice.toLocaleString();
        } else {
          priceEl.className = 'price-tag price-inquiry';
          priceEl.appendChild(document.createTextNode('價格請洽 '));
          const lineLink = document.createElement('a');
          lineLink.href = officialLineUrl;
          lineLink.target = '_blank';
          lineLink.rel = 'noopener noreferrer';
          lineLink.className = 'price-inquiry-link';
          lineLink.textContent = '官方 LINE ↗';
          priceEl.appendChild(lineLink);
          priceEl.appendChild(document.createTextNode(' 或門市洽詢'));
        }
      }

      this.renderGallery();

      const specBox = document.getElementById('modal-dynamic-specs');
      if (specBox && typeof s.buildCleanChineseProductSpecs === 'function') {
        specBox.textContent = '';
        s.buildCleanChineseProductSpecs(product).forEach(item => {
          const line = document.createElement('div');
          const label = document.createElement('strong');
          label.style.color = '#333';
          label.textContent = item.label + '：';
          line.appendChild(label);
          line.appendChild(document.createTextNode(item.value));
          specBox.appendChild(line);
        });
      }

      this._renderMemberBuyBox(product, isMember, memPriceInfo);

      const backdrop = document.getElementById('product-modal-backdrop');
      if (backdrop) backdrop.classList.add('open');
    },

    _renderMemberBuyBox: function(product, isMember, memPriceInfo) {
      const existing = document.getElementById('meya-modal-buy-box');
      if (existing) existing.remove();
      const mb = _site().MemberBridge;
      if (!isMember || !mb || !product || !product.id) return;

      const specBox = document.getElementById('modal-dynamic-specs');
      const host = (specBox && specBox.parentElement) || document.querySelector('.product-modal .modal-info, .product-modal');
      if (!host) return;

      const box = document.createElement('div');
      box.id = 'meya-modal-buy-box';
      box.className = 'meya-modal-buy-box';

      const statusRow = document.createElement('div');
      statusRow.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; font-size:12.5px;';

      const leftTags = document.createElement('div');
      leftTags.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;';
      const stockText = (memPriceInfo && memPriceInfo.stockStatus) ? memPriceInfo.stockStatus : '現貨充足';
      const stPill = document.createElement('span');
      stPill.className = mb._stockBadgeClass(stockText);
      stPill.textContent = `供貨狀態：${stockText}`;
      leftTags.appendChild(stPill);

      if (memPriceInfo && memPriceInfo.isSpecialPrice) {
        const sp = document.createElement('span');
        sp.className = 'meya-stock-pill meya-stock-low';
        sp.textContent = '🏷️ 特價品';
        leftTags.appendChild(sp);
      }

      const tierTxt = document.createElement('span');
      tierTxt.style.color = '#78716c';
      tierTxt.textContent = mb.member ? `${mb.member.tier || '經銷會員'}` : '';
      statusRow.appendChild(leftTags);
      statusRow.appendChild(tierTxt);

      const buyRow = document.createElement('div');
      buyRow.className = 'meya-modal-buy-row';

      const btnMin = document.createElement('button');
      btnMin.type = 'button'; btnMin.className = 'meya-qty-btn'; btnMin.textContent = '－';

      const qtyInp = document.createElement('input');
      qtyInp.type = 'number'; qtyInp.min = '1'; qtyInp.value = '1'; qtyInp.className = 'meya-qty-inp';

      const btnPlus = document.createElement('button');
      btnPlus.type = 'button'; btnPlus.className = 'meya-qty-btn'; btnPlus.textContent = '＋';

      btnMin.addEventListener('click', () => {
        qtyInp.value = String(Math.max(1, (parseInt(qtyInp.value, 10) || 1) - 1));
      });
      btnPlus.addEventListener('click', () => {
        qtyInp.value = String(Math.max(1, (parseInt(qtyInp.value, 10) || 1) + 1));
      });

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'meya-add-cart-btn';
      addBtn.textContent = '🛒 加入經銷購物車';
      addBtn.addEventListener('click', () => {
        const q = Math.max(1, parseInt(qtyInp.value, 10) || 1);
        mb.addToCart(product.id, q, addBtn);
      });

      buyRow.appendChild(btnMin); buyRow.appendChild(qtyInp); buyRow.appendChild(btnPlus); buyRow.appendChild(addBtn);
      box.appendChild(statusRow); box.appendChild(buyRow);

      if (specBox && specBox.parentElement === host) {
        host.insertBefore(box, specBox.nextSibling);
      } else {
        host.appendChild(box);
      }
    },

    renderGallery: function() {
      const imgBox = document.querySelector('.modal-img-box');
      const mainImg = document.getElementById('modal-img');
      if (!imgBox || !mainImg) return;

      imgBox.style.position = 'relative';
      const currentUrl = this.currentGallery[this.currentImgIndex] || '';
      mainImg.src = _formatCdn(currentUrl, 1200);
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

      if (this.currentGallery.length <= 1) return;

      const countBadge = document.createElement('div');
      countBadge.className = 'gallery-count-badge';
      countBadge.textContent = `${this.currentImgIndex + 1} / ${this.currentGallery.length}`;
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
          const len = this.currentGallery.length;
          this.currentImgIndex = (this.currentImgIndex + delta + len) % len;
          this.renderGallery();
        });
        return btn;
      };

      imgBox.appendChild(makeNavBtn('‹', 'left', -1));
      imgBox.appendChild(makeNavBtn('›', 'right', 1));

      const strip = document.createElement('div');
      strip.className = 'gallery-thumbs-bar';
      strip.style.cssText = [
        'position:absolute', 'left:0', 'right:0', 'bottom:0',
        'display:flex', 'flex-wrap:nowrap', 'justify-content:flex-start', 'align-items:center',
        'gap:6px', 'padding:8px 12px', 'overflow-x:auto', 'overflow-y:hidden',
        '-webkit-overflow-scrolling:touch',
        'background:linear-gradient(to top, rgba(255,255,255,0.94) 72%, rgba(255,255,255,0))',
        'box-sizing:border-box', 'z-index:4'
      ].join(';');

      strip.addEventListener('wheel', e => {
        if (strip.scrollWidth > strip.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          e.preventDefault();
          strip.scrollLeft += e.deltaY;
        }
      }, { passive: false });

      let activeThumbEl = null;
      const lastIdx = this.currentGallery.length - 1;

      this.currentGallery.forEach((url, idx) => {
        const isCurrent = idx === this.currentImgIndex;
        const t = document.createElement('img');
        t.src = _formatCdn(url, 160);
        t.alt = `商品縮圖 ${idx + 1}`;
        t.decoding = 'async';
        t.style.cssText = [
          'flex:0 0 auto', 'width:44px', 'height:54px', 'object-fit:cover',
          'border-radius:4px', 'cursor:pointer', 'background:#ffffff', 'transition:opacity 0.15s ease',
          `opacity:${isCurrent ? '1' : '0.78'}`,
          `border:2px solid ${isCurrent ? '#222222' : 'rgba(255,255,255,0.92)'}`,
          'box-shadow:0 1px 4px rgba(0,0,0,0.22)',
          idx === 0 ? 'margin-left:auto' : '',
          idx === lastIdx ? 'margin-right:auto' : ''
        ].filter(Boolean).join(';');

        t.addEventListener('click', e => {
          e.stopPropagation();
          this.currentImgIndex = idx;
          this.renderGallery();
        });
        if (isCurrent) activeThumbEl = t;
        strip.appendChild(t);
      });

      imgBox.appendChild(strip);

      if (activeThumbEl) {
        requestAnimationFrame(() => {
          const targetLeft = activeThumbEl.offsetLeft - (strip.clientWidth - activeThumbEl.clientWidth) / 2;
          strip.scrollLeft = Math.max(0, targetLeft);
        });
      }
    },

    close: function() {
      FrontLightbox.close();
      const backdrop = document.getElementById('product-modal-backdrop');
      if (backdrop) backdrop.classList.remove('open');
    },

    bindEvents: function() {
      if (this.eventsBound) return;
      this.eventsBound = true;

      const modalImg = document.getElementById('modal-img');
      if (modalImg) modalImg.addEventListener('click', () => FrontLightbox.open());

      const closeBtn = document.getElementById('modal-close-btn');
      if (closeBtn) closeBtn.addEventListener('click', () => this.close());

      const backdrop = document.getElementById('product-modal-backdrop');
      if (backdrop) {
        backdrop.addEventListener('click', e => {
          if (e.target === backdrop) this.close();
        });
      }

      document.addEventListener('keydown', e => {
        if (e.key === 'Escape' && !FrontLightbox.isOpen()) this.close();
      });
    }
  };

  window.MeyaSite = Object.assign(window.MeyaSite || {}, {
    FrontLightbox,
    ProductModal
  });
})();
