/**
 * 檔案路徑：/js/site-common.js
 * is Meya 形象網站全站共用核心引擎 A（資安消毒、公開資料快取同步、N 欄商品資訊渲染、不限格式 Logo 自動偵測、頂部無縫跑馬燈）
 * 搭配子模組：
 *   - /js/site-member-bridge.js（經銷會員橋接器，含 MEMBER_PORTAL_ENABLED 總開關）
 *   - /js/site-ui.js（全站共用商品詳情彈窗與 2K 高清放大燈箱）
 *
 * 內建第一階段基礎資安防護：
 * 1. 零前端機密：公開初始化僅呼叫唯讀 getWebsiteInitData
 * 2. 純 DOM 防 XSS：多行文案採用 createElement ＋ textContent，零 innerHTML
 * 3. 連結與圖片白名單：強制驗證 https:// 與安全站內相對路徑
 */
(function() {
  const OFFICIAL_LINE_URL = 'https://lin.ee/7gVn9gX';
  const PUBLIC_CACHE_KEY = 'MEYA_PUBLIC_WEBSITE_CACHE_V3';
  const LOGO_CACHE_KEY = 'MEYA_RESOLVED_LOGO_SRC_V1';
  const LOGO_EXT_CANDIDATES = ['png', 'jpg', 'jpeg', 'webp', 'svg'];

  // ================= 0. 全站 Logo 不限格式自動偵測（assets/images/logo.*） =================

  function _applyResolvedLogoToDom(imgs, resolvedUrl) {
    imgs.forEach(img => {
      if (img.getAttribute('src') !== resolvedUrl) {
        img.src = resolvedUrl;
      }
      img.style.display = 'block';
      const sibling = img.nextElementSibling;
      if (sibling && sibling.classList && sibling.classList.contains('logo-script')) {
        sibling.style.display = 'none';
      }
    });
  }

  function _probeImageUrl(url) {
    return new Promise(resolve => {
      const tester = new Image();
      tester.onload = () => resolve(tester.naturalWidth > 0 ? url : '');
      tester.onerror = () => resolve('');
      tester.src = url;
    });
  }

  async function initAutoLogoDetection() {
    const imgs = Array.from(document.querySelectorAll('img.logo-img, img.footer-logo-img'));
    if (imgs.length === 0) return;

    const firstRawSrc = String(imgs[0].getAttribute('src') || './assets/images/logo.png').trim();
    const baseMatch = firstRawSrc.match(/^(.*\/logo)\.[a-z0-9]+(?:\?.*)?$/i);
    if (!baseMatch) return;
    const basePath = baseMatch[1];

    // 若原本的 logo.png 已成功載入，直接快取並結束
    const alreadyOk = imgs.some(img => img.complete && img.naturalWidth > 0);
    if (alreadyOk) {
      try { sessionStorage.setItem(LOGO_CACHE_KEY, firstRawSrc); } catch (_) {}
      _applyResolvedLogoToDom(imgs, firstRawSrc);
      return;
    }

    // 檢查同分頁快取是否已解析出正確格式
    let cachedLogo = '';
    try { cachedLogo = sessionStorage.getItem(LOGO_CACHE_KEY) || ''; } catch (_) {}
    if (cachedLogo && cachedLogo.indexOf(basePath + '.') === 0) {
      const okCached = await _probeImageUrl(cachedLogo);
      if (okCached) {
        _applyResolvedLogoToDom(imgs, okCached);
        return;
      }
    }

    // 依序自動嘗試 png / jpg / jpeg / webp / svg，命中即套用至全頁 Logo
    for (let i = 0; i < LOGO_EXT_CANDIDATES.length; i++) {
      const candidateUrl = basePath + '.' + LOGO_EXT_CANDIDATES[i];
      const okUrl = await _probeImageUrl(candidateUrl);
      if (okUrl) {
        try { sessionStorage.setItem(LOGO_CACHE_KEY, okUrl); } catch (_) {}
        _applyResolvedLogoToDom(imgs, okUrl);
        return;
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { initAutoLogoDetection(); });
  } else {
    initAutoLogoDetection();
  }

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

    // 緊接於「商品分類」下方呈現 N 欄「商品資訊」（多行材質／尺寸自動保留換行）
    const rawProductInfo = String(product['商品資訊'] || '').trim();
    if (rawProductInfo) {
      usedLabels.add('商品資訊');
      specs.push({
        label: '商品資訊',
        value: rawProductInfo.indexOf('\n') !== -1 ? ('\n' + rawProductInfo) : rawProductInfo
      });
    }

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
      'id', 'name', 'price', 'image', 'images', '狀態', '分類', '商品資訊',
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
    const parts = [product.id, product.name, product['分類'], product['商品資訊'], product['商品說明']];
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
    // 一般訪客一律隱藏靜態購物車控制項，經銷會員開放後由 MemberBridge 驗證統一顯示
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

  // ================= 2. 頂部無縫跑馬燈控制器 =================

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

  window.MeyaSite = Object.assign(window.MeyaSite || {}, {
    OFFICIAL_LINE_URL,
    PUBLIC_CACHE_KEY,
    initAutoLogoDetection,
    parseValidPrice,
    normalizeSkuCode,
    formatCdnImageUrl,
    sanitizeSafeSlug,
    resolveSafeSiteUrl,
    renderMultilineParagraphs,
    getProductGalleryUrls,
    buildCleanChineseProductSpecs,
    getProductSearchText,
    applySiteConfig,
    loadPublicWebsiteData,
    MarqueeRunner
  });
})();
