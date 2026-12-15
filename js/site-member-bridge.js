/**
 * 檔案路徑：/js/site-member-bridge.js
 * is Meya 形象網站全站共用核心引擎 B（經銷會員前端橋接器：右上角人頭、批價解鎖與購物車）
 * 掛載於 window.MeyaSite.MemberBridge，與既有頁面 100% 零破壞相容
 *
 * 階段 A 暫時屏蔽開關：
 * - MEMBER_PORTAL_ENABLED = false：暫時隱藏右上角會員入口與購物車，且不恢復舊會員 Session
 * - 待未來全面由官方 LINE 開放會員系統時，改回 true 即可無痛恢復
 */
(function() {
  const MEMBER_PORTAL_ENABLED = false;
  const MEMBER_TOKEN_KEY = 'MEYA_MEMBER_TOKEN';
  const MEMBER_CACHE_KEY = 'MEYA_MEMBER_SESSION_CACHE';

  function _normalizeSku(raw) {
    if (window.MeyaSite && typeof window.MeyaSite.normalizeSkuCode === 'function') {
      return window.MeyaSite.normalizeSkuCode(raw);
    }
    let s = String(raw === null || raw === undefined ? '' : raw);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    return s.toUpperCase().replace(/[^A-Z0-9\-]/g, '').trim().slice(0, 64);
  }

  const MemberBridge = {
    initialized: false,
    member: null,
    pricingMap: {},
    cartCount: 0,
    isAdding: false,
    _toastTimer: null,
    _observer: null,

    getToken: function() {
      if (!MEMBER_PORTAL_ENABLED) return '';
      try { return sessionStorage.getItem(MEMBER_TOKEN_KEY) || ''; } catch (_) { return ''; }
    },

    isLoggedIn: function() {
      if (!MEMBER_PORTAL_ENABLED) return false;
      return Boolean(this.getToken() && this.member && this.member.member_id);
    },

    getPricingForProduct: function(productId) {
      if (!this.isLoggedIn()) return null;
      const norm = _normalizeSku(productId);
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
      if (!MEMBER_PORTAL_ENABLED) return;
      if (document.getElementById('meya-header-member-btn')) return;

      const searchBtn = document.getElementById('btn-search-toggle');
      const anchorParent = (searchBtn && searchBtn.parentElement)
        || document.querySelector('#site-header .header-icons, #site-header .header-actions, #site-header .nav-actions, header .header-icons, header .header-actions')
        || document.querySelector('#site-header, header');
      if (!anchorParent) return;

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
      if (!MEMBER_PORTAL_ENABLED) return;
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
      if (!MEMBER_PORTAL_ENABLED || this.isAdding || !this.isLoggedIn()) return;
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
      if (!MEMBER_PORTAL_ENABLED) return;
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

  window.MeyaSite = Object.assign(window.MeyaSite || {}, {
    MEMBER_PORTAL_ENABLED,
    MemberBridge
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => MemberBridge.init());
  } else {
    MemberBridge.init();
  }
})();
