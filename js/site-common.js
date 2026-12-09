/**
 * 檔案路徑：/js/site-common.js
 * is Meya 形象網站全站共用核心引擎（首頁與所有商品頁共用）
 * 負責：公開資料快取同步、頂部無縫跑馬燈、純中文商品規格白名單、商品詳情彈窗、單段切換 2K 放大燈箱、
 *       右上角經銷會員人頭入口，以及「驗證後解鎖專屬批價／純文字庫存狀態／經銷購物車」橋接器
 *
 * 內建第一階段基礎資安防護：
 * 1. 零前端機密：公開初始化僅呼叫唯讀 getWebsiteInitData；經銷會員功能強制經 POST JSON Body 驗證獨立 MEYA_MEMBER_TOKEN
 * 2. 存貨與價格最小暴露：一般訪客完全不顯示購物車與批價；經銷會員亦僅接收單一專屬批價與純文字庫存狀態，零實際件數外洩
 * 3. 純 DOM 防 XSS：包含燈箱、人頭圖示、購物車與彈窗下單列全檔採用 createElement / createElementNS ＋ textContent，零 innerHTML
 * 4. 連結安全檢查：圖片與連結強制驗證 https:// 與安全站內相對路徑，外連一律附帶 rel="noopener noreferrer"
 */
window.MeyaSite = (function() {
  const OFFICIAL_LINE_URL = 'https://lin.ee/7gVn9gX';
  const PUBLIC_CACHE_KEY = 'MEYA_PUBLIC_WEBSITE_CACHE_V2';
  const MEMBER_TOKEN_KEY = 'MEYA_MEMBER_TOKEN';
  const MEMBER_CACHE_KEY = 'MEYA_MEMBER_SESSION_CACHE';

  // ================= 1. 資安消毒與共用格式化工具 =================

  function parseValidPrice(rawPrice) {
    if (rawPrice === null || rawPrice === undefined) return 0;
    const cleaned = String(rawPrice).replace(/[^0-9.-]/g, '').trim();
    if (!cleaned) return 0;
    const num = Number(cleaned);
    return Number.isFinite(num) && num > 0 ? num : 0;
  }

  function normalizeSkuCode(raw) {
    let s = String(raw === null || raw === undefined ? '' : raw);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    return s.toUpperCase().replace(/[^A-Z0-9\-]/g, '').trim().slice(0, 64);
  }

  function formatCdnImageUrl(rawUrl, widthPx) {
    const url = String(rawUrl || '').trim();
    if (!url || !/^https:\/\//i.test(url)) return '';
    if (url.indexOf('googleusercontent.com/') !== -1 && !/=w\d+|=s\d+/i.test(url)) {
      return url + '=w' + widthPx;
    }
    return url;
  }

  function sanitizeSafeSlug(rawSlug) {
    const clean = String(rawSlug || '').trim().toLowerCase();
    return /^[a-z0-9-]+$/.test(clean) ? clean : '';
  }

  function resolveSafeSiteUrl(rawUrl) {
    const clean = String(rawUrl || '').replace(/[\r\n\t\u0000]/g, '').trim();
    if (!clean) return '';
    if (/^https:\/\//i.test(clean)) return clean;
    if (clean.startsWith('/') && !clean.startsWith('//')) return '.' + clean;
    if (clean.startsWith('./') && !clean.includes('..')) return clean;
    return '';
  }

  function renderMultilineParagraphs(containerEl, rawText) {
    if (!containerEl) return;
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

  function getProductGalleryUrls(product) {
    if (!product) return [];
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

  function buildCleanChineseProductSpecs(product) {
    const specs = [];
    const usedLabels = new Set();

    const pushSpec = (label, value) => {
      const cleanVal = String(value || '').trim();
      if (!cleanVal || usedLabels.has(label)) return;
      usedLabels.add(label);
      specs.push({ label, value: cleanVal });
    };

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

    if (catStrings.length > 0) pushSpec('商品分類', catStrings.join('、'));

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
    Object.keys(product).forEach(k => {
      if (k.startsWith('_') || !/[\u4e00-\u9fa5]/.test(k)) return;
      const v = product[k];
      if (v !== null && v !== undefined && typeof v !== 'object') parts.push(v);
    });
    return parts.filter(Boolean).join(' ').toLowerCase();
  }

  function applySiteConfig(config) {
    const cfg = config || {};
    // 一般訪客一律隱藏靜態購物車控制項，經銷會員由 MemberBridge 驗證後統一顯示專屬購物車與下單列
    document.body.classList.add('cart-disabled');
    if (cfg.free_shipping) {
      const el = document.getElementById('free-shipping-text');
      if (el) el.textContent = cfg.free_shipping;
    }
  }

  async function loadPublicWebsiteData(handlers) {
    const { onPayload, onError, onFinally } = handlers || {};
    let hasLocalCache = false;

    try {
      const cachedRaw = localStorage.getItem(PUBLIC_CACHE_KEY);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        if (cached && Array.isArray(cached.products)) {
          if (typeof onPayload === 'function') onPayload(cached, true);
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

      const fullPayload = {
        config: data.config || {},
        announcements: data.announcements || [],
        categories: data.categories || [],
        seoTags: data.seoTags || [],
        products: data.products || [],
        articles: data.articles || [],
        faqs: data.faqs || []
      };

      try { localStorage.setItem(PUBLIC_CACHE_KEY, JSON.stringify(fullPayload)); } catch (_) {}
      if (typeof onPayload === 'function') onPayload(fullPayload, false);
    } catch (error) {
      if (typeof onError === 'function') onError(error, hasLocalCache);
    } finally {
      if (typeof onFinally === 'function') onFinally();
    }
  }

  // ================= 2. 經銷會員前端橋接器（右上角人頭 ＋ 驗證後解鎖批價與購物車） =================

  const MemberBridge = {
    initialized: false,
    member: null,
    pricingMap: {},
    cartCount: 0,
    isAdding: false,
    _toastTimer: null,
    _observer: null,

    getToken: function() {
      try { return sessionStorage.getItem(MEMBER_TOKEN_KEY) || ''; } catch (_) { return ''; }
    },

    isLoggedIn: function() {
      return Boolean(this.getToken() && this.member && this.member.member_id);
    },

    getPricingForProduct: function(productId) {
      if (!this.isLoggedIn()) return null;
      const norm = normalizeSkuCode(productId);
      return norm && this.pricingMap[norm] ? this.pricingMap[norm] : null;
    },

    _loadLocalCache: function() {
      if (!this.getToken()) return false;
      try {
        const raw = sessionStorage.getItem(MEMBER_CACHE_KEY);
        if (!raw) return false;
        const parsed = JSON.parse(raw);
        if (parsed && parsed.member && parsed.member.member_id) {
          this.member = parsed.member;
          this.pricingMap = parsed.pricingMap || {};
          this.cartCount = Number(parsed.cartCount || 0);
          return true;
        }
      } catch (_) {}
      return false;
    },

    _saveLocalCache: function() {
      try {
        sessionStorage.setItem(MEMBER_CACHE_KEY, JSON.stringify({
          member: this.member,
          pricingMap: this.pricingMap,
          cartCount: this.cartCount,
          savedAt: Date.now()
        }));
      } catch (_) {}
    },

    _clearSession: function() {
      try {
        sessionStorage.removeItem(MEMBER_TOKEN_KEY);
        sessionStorage.removeItem(MEMBER_CACHE_KEY);
      } catch (_) {}
      this.member = null;
      this.pricingMap = {};
      this.cartCount = 0;
    },

    _currentPageFile: function() {
      const p = String(window.location.pathname || '').toLowerCase();
      return p.endsWith('products.html') ? 'products.html' : 'index.html';
    },

    _ensureStyles: function() {
      if (document.getElementById('meya-member-bridge-style')) return;
      const style = document.createElement('style');
      style.id = 'meya-member-bridge-style';
      style.textContent = `
        .meya-hdr-icon-btn {
          position:relative; display:inline-flex; align-items:center; justify-content:center;
          width:36px; height:36px; border-radius:999px; border:none; background:transparent;
          color:inherit; cursor:pointer; text-decoration:none; transition:background 0.15s ease;
          vertical-align:middle; padding:0;
        }
        .meya-hdr-icon-btn:hover { background:rgba(0,0,0,0.06); }
        .meya-hdr-dot {
          position:absolute; top:5px; right:5px; width:8px; height:8px; border-radius:50%;
          background:#16a34a; border:1.5px solid #ffffff; display:none;
        }
        .meya-hdr-icon-btn.is-member .meya-hdr-dot { display:block; }
        .meya-hdr-cart-badge {
          position:absolute; top:1px; right:0; min-width:17px; height:17px; padding:0 4px;
          border-radius:999px; background:#2c2825; color:#ffffff; font-size:10px; font-weight:700;
          display:none; align-items:center; justify-content:center; line-height:1;
        }
        .meya-hdr-cart-badge.show { display:inline-flex; }
        .meya-card-member-meta {
          display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap;
          margin-top:4px; font-size:11.5px;
        }
        .meya-stock-pill {
          display:inline-block; padding:2px 8px; border-radius:999px; font-size:11px; font-weight:600;
        }
        .meya-stock-ok { background:#eef7f0; color:#1e6b3a; border:1px solid #bbf7d0; }
        .meya-stock-low { background:#fff6eb; color:#b45309; border:1px solid #fed7aa; }
        .meya-stock-pre { background:#fef2f2; color:#b91c1c; border:1px solid #fecaca; }
        .meya-price-strike {
          font-size:12px; color:#9ca3af; text-decoration:line-through; margin-left:6px; font-weight:400;
        }
        .meya-modal-buy-box {
          margin-top:16px; padding:14px; border-radius:10px; background:#faf8f5;
          border:1px solid #e7e0d6; display:flex; flex-direction:column; gap:10px;
        }
        .meya-modal-buy-row { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
        .meya-qty-btn {
          width:34px; height:36px; border-radius:6px; border:1px solid #d6cdc2; background:#ffffff;
          color:#2c2825; font-size:16px; font-weight:700; cursor:pointer;
        }
        .meya-qty-inp {
          width:58px; height:36px; border-radius:6px; border:1px solid #d6cdc2; background:#ffffff;
          color:#2c2825; font-size:14px; text-align:center;
        }
        .meya-add-cart-btn {
          flex:1; min-width:140px; height:36px; padding:0 14px; border-radius:6px; border:none;
          background:#2c2825; color:#ffffff; font-size:13.5px; font-weight:600; cursor:pointer;
        }
        .meya-add-cart-btn:disabled { opacity:0.55; cursor:not-allowed; }
        .meya-site-toast {
          position:fixed; bottom:24px; left:50%; transform:translateX(-50%); z-index:9999;
          padding:10px 18px; border-radius:999px; background:#2c2825; color:#ffffff;
          font-size:13px; font-weight:600; box-shadow:0 10px 24px rgba(0,0,0,0.22);
          display:none; align-items:center; gap:10px; max-width:92vw;
        }
        .meya-site-toast.show { display:inline-flex; }
        .meya-site-toast a {
          color:#f3dfc1; text-decoration:underline; font-weight:700; white-space:nowrap;
        }
      `;
      document.head.appendChild(style);
    },

    _createSvgIcon: function(kind) {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', '20');
      svg.setAttribute('height', '20');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '1.8');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.setAttribute('aria-hidden', 'true');

      if (kind === 'user') {
        const c = document.createElementNS(ns, 'circle');
        c.setAttribute('cx', '12'); c.setAttribute('cy', '8'); c.setAttribute('r', '4');
        const p = document.createElementNS(ns, 'path');
        p.setAttribute('d', 'M4 20c0-3.6 3.6-6 8-6s8 2.4 8 6');
        svg.appendChild(c); svg.appendChild(p);
      } else {
        const p1 = document.createElementNS(ns, 'path');
        p1.setAttribute('d', 'M6 6h15l-1.5 9h-12z');
        const p2 = document.createElementNS(ns, 'path');
        p2.setAttribute('d', 'M6 6L5 3H2');
        const c1 = document.createElementNS(ns, 'circle');
        c1.setAttribute('cx', '9.5'); c1.setAttribute('cy', '19.5'); c1.setAttribute('r', '1.3');
        const c2 = document.createElementNS(ns, 'circle');
        c2.setAttribute('cx', '17.5'); c2.setAttribute('cy', '19.5'); c2.setAttribute('r', '1.3');
        svg.appendChild(p1); svg.appendChild(p2); svg.appendChild(c1); svg.appendChild(c2);
      }
      return svg;
    },

    _mountHeaderButtons: function() {
      if (document.getElementById('meya-header-member-btn')) return;

      const searchBtn = document.getElementById('btn-search-toggle');
      const anchorParent = (searchBtn && searchBtn.parentElement)
        || document.querySelector('#site-header .header-icons, #site-header .header-actions, #site-header .nav-actions, header .header-icons, header .header-actions')
        || document.querySelector('#site-header, header');
      if (!anchorParent) return;

      // 1. 右上角人頭圖示（永遠顯示：未登入前往統編驗證／申請，已登入進入經銷會員專區）
      const memLink = document.createElement('a');
      memLink.id = 'meya-header-member-btn';
      memLink.className = 'meya-hdr-icon-btn';
      memLink.setAttribute('aria-label', '經銷會員專區');
      memLink.title = '經銷會員登入／申請';
      memLink.href = `./member.html?redirect=${encodeURIComponent(this._currentPageFile())}`;
      memLink.appendChild(this._createSvgIcon('user'));

      const dot = document.createElement('span');
      dot.className = 'meya-hdr-dot';
      memLink.appendChild(dot);

      // 2. 經銷會員專屬購物車圖示（嚴格僅於身分確認後顯示，一般訪客 display:none）
      const cartLink = document.createElement('a');
      cartLink.id = 'meya-header-cart-btn';
      cartLink.className = 'meya-hdr-icon-btn';
      cartLink.style.display = 'none';
      cartLink.setAttribute('aria-label', '經銷購物車');
      cartLink.title = '前往經銷購物車結帳';
      cartLink.href = './member.html?tab=cart';
      cartLink.appendChild(this._createSvgIcon('cart'));

      const badge = document.createElement('span');
      badge.id = 'meya-header-cart-badge';
      badge.className = 'meya-hdr-cart-badge';
      badge.textContent = '0';
      cartLink.appendChild(badge);

      if (searchBtn && searchBtn.parentElement === anchorParent) {
        anchorParent.insertBefore(cartLink, searchBtn.nextSibling);
        anchorParent.insertBefore(memLink, searchBtn.nextSibling);
      } else {
        anchorParent.appendChild(memLink);
        anchorParent.appendChild(cartLink);
      }
    },

    _syncHeaderUI: function() {
      const memLink = document.getElementById('meya-header-member-btn');
      const cartLink = document.getElementById('meya-header-cart-btn');
      const badge = document.getElementById('meya-header-cart-badge');
      const loggedIn = this.isLoggedIn();

      if (memLink) {
        memLink.classList.toggle('is-member', loggedIn);
        if (loggedIn) {
          memLink.href = './member.html';
          memLink.title = `經銷會員：${this.member.name}（點擊進入會員專區）`;
        } else {
          memLink.href = `./member.html?redirect=${encodeURIComponent(this._currentPageFile())}`;
          memLink.title = '經銷會員登入／申請';
        }
      }

      if (cartLink) {
        cartLink.style.display = loggedIn ? 'inline-flex' : 'none';
      }
      if (badge) {
        const n = Math.max(0, Number(this.cartCount) || 0);
        badge.textContent = String(n);
        badge.classList.toggle('show', loggedIn && n > 0);
      }
    },

    _stockBadgeClass: function(statusText) {
      if (statusText === '現貨充足') return 'meya-stock-pill meya-stock-ok';
      if (statusText === '少量現貨') return 'meya-stock-pill meya-stock-low';
      return 'meya-stock-pill meya-stock-pre';
    },

    /**
     * 經銷會員登入後，自動將頁面中已渲染的商品卡升級為「專屬批價 ＋ 純文字庫存狀態」
     */
    decorateProductCards: function() {
      const loggedIn = this.isLoggedIn();
      document.querySelectorAll('.product-item').forEach(card => {
        const skuEl = card.querySelector('.product-sku');
        const priceEl = card.querySelector('.product-price');
        if (!skuEl || !priceEl) return;

        const oldMeta = card.querySelector('.meya-card-member-meta');
        if (!loggedIn) {
          if (oldMeta) oldMeta.remove();
          return;
        }

        const pInfo = this.getPricingForProduct(skuEl.textContent);
        if (!pInfo) return;

        if (pInfo.unitPrice > 0) {
          priceEl.className = 'product-price';
          priceEl.textContent = `經銷價 NT$ ${Math.round(pInfo.unitPrice).toLocaleString()}`;
          if (pInfo.retailPrice > pInfo.unitPrice) {
            const strike = document.createElement('span');
            strike.className = 'meya-price-strike';
            strike.textContent = `NT$ ${Math.round(pInfo.retailPrice).toLocaleString()}`;
            priceEl.appendChild(strike);
          }
        }

        const meta = oldMeta || document.createElement('div');
        meta.className = 'meya-card-member-meta';
        meta.textContent = '';

        const stPill = document.createElement('span');
        stPill.className = this._stockBadgeClass(pInfo.stockStatus);
        stPill.textContent = pInfo.stockStatus || '現貨充足';
        meta.appendChild(stPill);

        if (pInfo.isSpecialPrice) {
          const sp = document.createElement('span');
          sp.className = 'meya-stock-pill meya-stock-low';
          sp.textContent = '🏷️ 特價品';
          meta.appendChild(sp);
        }

        if (!oldMeta) card.appendChild(meta);
      });
    },

    _observeProductGrids: function() {
      if (this._observer || typeof MutationObserver === 'undefined') return;
      let rafScheduled = false;
      this._observer = new MutationObserver(() => {
        if (!this.isLoggedIn() || rafScheduled) return;
        rafScheduled = true;
        requestAnimationFrame(() => {
          rafScheduled = false;
          this.decorateProductCards();
        });
      });
      this._observer.observe(document.body, { childList: true, subtree: true });
    },

    showToast: function(text, showCartLink) {
      let el = document.getElementById('meya-site-toast');
      if (!el) {
        el = document.createElement('div');
        el.id = 'meya-site-toast';
        el.className = 'meya-site-toast';
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');
        document.body.appendChild(el);
      }
      el.textContent = '';
      const span = document.createElement('span');
      span.textContent = String(text || '');
      el.appendChild(span);

      if (showCartLink) {
        const a = document.createElement('a');
        a.href = './member.html?tab=cart';
        a.textContent = '查看購物車 ↗';
        el.appendChild(a);
      }

      el.classList.add('show');
      if (this._toastTimer) clearTimeout(this._toastTimer);
      this._toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
    },

    refreshFromServer: async function() {
      const token = this.getToken();
      if (!token || typeof CONFIG === 'undefined' || !CONFIG.GAS_API_URL) return;

      try {
        const res = await fetch(CONFIG.GAS_API_URL, {
          method: 'POST',
          body: JSON.stringify({
            action: 'memberGetSessionBundle',
            memberToken: token,
            includePricing: true,
            includeOrders: false
          })
        });
        if (!res.ok) return;
        const json = await res.json();
        if (json.status !== 'success' || !json.data) {
          if (String(json.message || '').includes('Unauthorized')) {
            this._clearSession();
            this._syncHeaderUI();
            this.decorateProductCards();
          }
          return;
        }
        const d = json.data;
        this.member = d.member || null;
        this.pricingMap = d.pricingMap || {};
        this.cartCount = Array.isArray(d.cart) ? d.cart.reduce((s, x) => s + Number(x.qty || 0), 0) : 0;
        this._saveLocalCache();
        this._syncHeaderUI();
        this.decorateProductCards();
      } catch (_) {}
    },

    addToCart: async function(productId, qty, btnEl) {
      if (this.isAdding || !this.isLoggedIn()) return;
      const safeQty = Math.max(1, Math.floor(Number(qty) || 1));
      this.isAdding = true;
      const oldLabel = btnEl ? btnEl.textContent : '';
      if (btnEl) { btnEl.disabled = true; btnEl.textContent = '加入購物車中...'; }

      try {
        const res = await fetch(CONFIG.GAS_API_URL, {
          method: 'POST',
          body: JSON.stringify({
            action: 'memberUpsertCart',
            memberToken: this.getToken(),
            productId: productId,
            qty: safeQty,
            mode: 'ADD'
          })
        });
        const json = await res.json();
        if (json.status !== 'success') {
          if (String(json.message || '').includes('Unauthorized')) {
            this._clearSession();
            this._syncHeaderUI();
            this.decorateProductCards();
            alert('經銷會員登入已逾時，請重新驗證統編。');
            window.location.href = `./member.html?redirect=${encodeURIComponent(this._currentPageFile())}`;
            return;
          }
          throw new Error(json.message || '加入購物車失敗');
        }

        const cart = (json.data && Array.isArray(json.data.cart)) ? json.data.cart : [];
        this.cartCount = cart.reduce((s, x) => s + Number(x.qty || 0), 0);
        this._saveLocalCache();
        this._syncHeaderUI();
        this.showToast(`✅ 已加入 [${productId}] × ${safeQty} 件至經銷購物車`, true);
      } catch (err) {
        alert('❌ ' + err.message);
      } finally {
        this.isAdding = false;
        if (btnEl) { btnEl.disabled = false; btnEl.textContent = oldLabel || '🛒 加入經銷購物車'; }
      }
    },

    init: function() {
      if (this.initialized) return;
      this.initialized = true;
      this._ensureStyles();
      this._mountHeaderButtons();
      this._loadLocalCache();
      this._syncHeaderUI();
      this._observeProductGrids();
      if (this.isLoggedIn()) {
        this.decorateProductCards();
        this.refreshFromServer();
      } else if (this.getToken()) {
        this.refreshFromServer();
      }
    }
  };

  // ================= 3. 頂部無縫跑馬燈控制器 =================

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

    startFromList: function(newsList) {
      const list = Array.isArray(newsList) ? newsList.filter(Boolean) : [];
      this.start(list.length > 0 ? list.join('　　✦　　') : '歡迎蒞臨 is Meya 官方形象網站');
    },

    bindHover: function() {
      const bar = document.querySelector('.announcement-bar');
      if (!bar) return;
      bar.addEventListener('mouseenter', () => { this.paused = true; });
      bar.addEventListener('mouseleave', () => { this.paused = false; });
    }
  };

  // ================= 4. 前台 2K 高清全螢幕放大燈箱（單一放大切換鍵） =================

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
      const hdUrl = formatCdnImageUrl(gallery[idx] || '', 2048);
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

  // ================= 5. 全站共用商品詳情彈窗（訪客僅看公開價・經銷會員解鎖批價與購物車） =================

  const ProductModal = {
    currentProduct: null,
    currentGallery: [],
    currentImgIndex: 0,
    eventsBound: false,

    open: function(product) {
      this.currentProduct = product;
      this.currentGallery = getProductGalleryUrls(product);
      this.currentImgIndex = 0;

      const skuEl = document.getElementById('modal-sku');
      const nameEl = document.getElementById('modal-name');
      const priceEl = document.getElementById('modal-price');
      const legacyCartBtn = document.querySelector('.product-modal .btn-add-to-cart');
      if (legacyCartBtn) legacyCartBtn.style.display = 'none';

      if (skuEl) skuEl.textContent = '商品編號 ' + (product.id || '');
      if (nameEl) nameEl.textContent = product.name || '';

      const isMember = MemberBridge.isLoggedIn();
      const memPriceInfo = isMember ? MemberBridge.getPricingForProduct(product.id) : null;
      const validPrice = parseValidPrice(product.price);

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
          lineLink.href = OFFICIAL_LINE_URL;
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
      if (specBox) {
        specBox.textContent = '';
        buildCleanChineseProductSpecs(product).forEach(item => {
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
      if (!isMember || !product || !product.id) return;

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
      stPill.className = MemberBridge._stockBadgeClass(stockText);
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
      tierTxt.textContent = MemberBridge.member ? `${MemberBridge.member.tier || '經銷會員'}` : '';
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
        MemberBridge.addToCart(product.id, q, addBtn);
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
        t.src = formatCdnImageUrl(url, 160);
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

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => MemberBridge.init());
  } else {
    MemberBridge.init();
  }

  return {
    OFFICIAL_LINE_URL,
    PUBLIC_CACHE_KEY,
    parseValidPrice,
    formatCdnImageUrl,
    sanitizeSafeSlug,
    resolveSafeSiteUrl,
    renderMultilineParagraphs,
    getProductGalleryUrls,
    buildCleanChineseProductSpecs,
    getProductSearchText,
    applySiteConfig,
    loadPublicWebsiteData,
    MemberBridge,
    MarqueeRunner,
    FrontLightbox,
    ProductModal
  };
})();
