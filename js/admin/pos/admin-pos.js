// 檔案路徑：GitHub / js/admin/pos/admin-pos.js
/**
 * 檔案路徑：/js/admin/pos/admin-pos.js
 * 模組：POS 系統核心主控（門市 POS 鎖定 🟩 門市扣倉 ＋ 倉庫 POS 鎖定 🟦 倉庫扣倉 ＋ 多層折扣／特價品防重折 ＋ 電子發票預埋）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 所有讀寫與結帳請求一律經 AdminCore.apiPost（POST JSON Body 驗證 pos Session），前端零硬編碼密鑰或試算表 ID
 * 3. 門市 POS 嚴格鎖定「門市」扣倉、倉庫 POS 嚴格鎖定「倉庫」扣倉，防止現場誤切扣錯倉；實收金額與特價品防重折由後端 POS_DB.gs 二次權威重算
 * 4. 登出時主動清空記憶體商品庫存、會員名單、訂單、銷售紀錄與購物車，防止共用裝置殘留敏感資訊
 */
window.AdminPos = Object.assign(window.AdminPos || {}, {
  loaded: false,
  isLoading: false,
  isSubmitting: false,
  badgesSynced: false,

  priceColumns: ['price', '批價A', '批價B', '批價C'],
  products: [],
  productsByNormId: {},
  members: [],
  tierRules: [],
  salespeople: [],
  orders: [],
  sales: [],
  kpis: null,

  // 門市 POS 狀態（嚴格鎖定 🟩 門市扣倉，不可切換至倉庫）
  retailLocation: '門市',
  retailMember: null,
  retailCart: [],
  retailPayment: '現金',
  retailDiscountMode: 'AMOUNT', // 'RATE' | 'AMOUNT'
  retailDiscountRate: 100,
  retailDiscountAmount: 0,
  retailCashReceived: '',
  retailInvoiceType: '二聯式',
  retailInvoiceTaxId: '',
  retailCarrierType: '紙本',
  retailCarrierCode: '',

  // 倉庫 POS 狀態（嚴格鎖定 🟦 倉庫扣倉，不可切換至門市）
  directLocation: '倉庫',
  directMember: null,
  directCart: [],
  directPayment: '匯款',
  directPaymentStatus: '已結清',
  directDiscountMode: 'AMOUNT',
  directDiscountRate: 100,
  directDiscountAmount: 0,
  directInvoiceType: '三聯式',
  directInvoiceTaxId: '',
  directCarrierType: '紙本',
  directCarrierCode: '',

  init: function() {
    this._ensureStyles();
    this._renderRetailScaffold();
    this._renderDirectScaffold();

    if (window.AdminPosOrders && typeof AdminPosOrders.init === 'function') {
      AdminPosOrders.init();
    }

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-pos-retail', () => this._onTabEnter('retail'));
      AdminCore.onTabActivated('tab-pos-direct', () => this._onTabEnter('direct'));
      AdminCore.onTabActivated('tab-pos-orders', () => this._onTabEnter('orders'));
      AdminCore.onTabActivated('tab-pos-sales', () => this._onTabEnter('sales'));
    }

    this._watchAdminUnlockForBadges();

    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) logoutBtn.addEventListener('click', () => this.resetMemoryState());

    const reloadBtn = document.getElementById('btn-reload');
    if (reloadBtn) {
      reloadBtn.addEventListener('click', () => {
        this.loaded = false;
        this.badgesSynced = false;
        this.syncSidebarBadges();
        if (String(AdminState.activeTabId || '').startsWith('tab-pos-')) this.loadBootstrap();
      });
    }
  },

  _watchAdminUnlockForBadges: function() {
    const appEl = document.getElementById('admin-app');
    const trySync = () => {
      if (!this.badgesSynced && window.AdminCore && AdminCore.getSessionToken()) {
        this.badgesSynced = true;
        this.syncSidebarBadges();
      }
    };
    if (appEl && typeof MutationObserver !== 'undefined') {
      const obs = new MutationObserver(() => {
        if (appEl.classList.contains('unlocked')) trySync();
      });
      obs.observe(appEl, { attributes: true, attributeFilter: ['class'] });
    }
    setTimeout(trySync, 800);
  },

  syncSidebarBadges: async function() {
    if (!window.AdminCore || !AdminCore.getSessionToken()) return;
    try {
      const json = await AdminCore.apiPost('getSidebarBadges', {});
      if (json.status !== 'success' || !json.data) return;
      const setB = (id, n) => {
        const el = document.getElementById(id);
        if (!el) return;
        const cnt = Number(n || 0);
        el.textContent = String(cnt);
        el.style.display = cnt > 0 ? 'inline-block' : 'none';
      };
      setB('nav-crm-app-badge', json.data.pendingCrmApps);
      setB('nav-pos-alert-badge', json.data.posAlertOrders);
      setB('nav-inv-transfer-badge', json.data.pendingTransfers);
    } catch (_) {}
  },

  resetMemoryState: function() {
    this.loaded = false;
    this.badgesSynced = false;
    this.products = [];
    this.productsByNormId = {};
    this.members = [];
    this.tierRules = [];
    this.salespeople = [];
    this.orders = [];
    this.sales = [];
    this.kpis = null;

    this._resetCheckoutDraft('retail');
    this._resetCheckoutDraft('direct');

    if (window.AdminPosOrders && typeof AdminPosOrders.resetState === 'function') {
      AdminPosOrders.resetState();
    }
    this._renderRetailWorkspace();
    this._renderDirectWorkspace();
  },

  _resetCheckoutDraft: function(mode) {
    if (mode === 'retail') {
      this.retailLocation = '門市';
      this.retailMember = null;
      this.retailCart = [];
      this.retailDiscountMode = 'AMOUNT';
      this.retailDiscountRate = 100;
      this.retailDiscountAmount = 0;
      this.retailCashReceived = '';
      this.retailInvoiceType = '二聯式';
      this.retailInvoiceTaxId = '';
      this.retailCarrierType = '紙本';
      this.retailCarrierCode = '';
    } else {
      this.directLocation = '倉庫';
      this.directMember = null;
      this.directCart = [];
      this.directDiscountMode = 'AMOUNT';
      this.directDiscountRate = 100;
      this.directDiscountAmount = 0;
      this.directInvoiceType = '三聯式';
      this.directInvoiceTaxId = '';
      this.directCarrierType = '紙本';
      this.directCarrierCode = '';
    }
  },

  _onTabEnter: function(tabName) {
    if (!AdminCore.getSessionToken()) return;
    if (!this.loaded && !this.isLoading) {
      this.loadBootstrap();
    } else if (tabName === 'orders' || tabName === 'sales') {
      this.refreshOrdersAndSales();
    }
  },

  // ================= 0. 共用工具、鎖倉檢核、批價與折扣引擎 =================

  _normalizeCode: function(raw) {
    if (window.ScannerEngine && typeof ScannerEngine.normalizeCode === 'function') {
      return ScannerEngine.normalizeCode(raw);
    }
    let s = String(raw === null || raw === undefined ? '' : raw);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    return s.toUpperCase().replace(/[^A-Z0-9\-]/g, '').trim().slice(0, 64);
  },

  _fmtMoney: function(val) {
    const n = Number(val);
    return Number.isFinite(n) ? ('NT$ ' + Math.round(n).toLocaleString()) : 'NT$ 0';
  },

  _isNonInventoryProduct: function(prod) {
    if (!prod) return false;
    const name = String(prod.name || '').trim();
    const id = String(prod.id || '').trim().toUpperCase();
    const mainCat = String(prod.mainCategory || '').trim();
    const subCat = String(prod.subCategory || '').trim();
    if (/(補金額|超商運費|郵局運費|進貨運費|^訂金$)/.test(name)) return true;
    if (/^(DEP00001|FREIGHTIN01|FREIGHTIN02|10001|10002)$/.test(id)) return true;
    if (mainCat === '其他' || mainCat === '預設中分類' || subCat === 'O-其他' || subCat === '預設分類') return true;
    return false;
  },

  _getLocAvail: function(prod, loc) {
    if (!prod) return 0;
    if (loc === '門市') return Number(prod.stAvailable || 0);
    return Number(prod.whAvailable !== undefined ? prod.whAvailable : (prod.available || 0));
  },

  _getLocStorageLabel: function(prod, loc) {
    if (!prod) return '';
    return loc === '門市' ? String(prod.stLocation || '').trim() : String(prod.whLocation || '').trim();
  },

  _resolveBasePriceForMember: function(prod, memberObj) {
    const retail = Number(prod ? prod.price : 0) || 0;
    if (!prod || prod.isSpecialPrice || !memberObj) return retail;

    const pField = String(memberObj.priceField || 'price').trim();
    const matchedTier = this.tierRules.find(t => t.name === memberObj.tier);
    const tierDisc = (matchedTier && Number(matchedTier.discountRate) > 0 && Number(matchedTier.discountRate) <= 1)
      ? Number(matchedTier.discountRate) : 1;

    const mapVal = (prod.priceMap && Number(prod.priceMap[pField]) > 0) ? Number(prod.priceMap[pField]) : 0;
    if (mapVal > 0) return Math.round(mapVal);
    if (pField === '批價A' && Number(prod.wholesaleA) > 0) return Math.round(Number(prod.wholesaleA));
    if (pField === '批價B' && Number(prod.wholesaleB) > 0) return Math.round(Number(prod.wholesaleB));
    if (pField === '批價C' && Number(prod.wholesaleC) > 0) return Math.round(Number(prod.wholesaleC));
    if (pField !== 'price' && retail > 0 && tierDisc < 1) return Math.round(retail * tierDisc);
    return retail;
  },

  _applyMemberDefaultsToCheckout: function(mode, memberObj) {
    const isRetail = mode === 'retail';
    const cart = isRetail ? this.retailCart : this.directCart;
    let defaultRatePct = 100;

    if (memberObj) {
      const pField = String(memberObj.priceField || 'price').trim();
      const matchedTier = this.tierRules.find(t => t.name === memberObj.tier);
      const tierDisc = (matchedTier && Number(matchedTier.discountRate) > 0 && Number(matchedTier.discountRate) < 1)
        ? Number(matchedTier.discountRate) : 1;
      const extraDisc = (Number(memberObj.extraDiscount) > 0 && Number(memberObj.extraDiscount) < 1)
        ? Number(memberObj.extraDiscount) : 1;

      if (extraDisc < 1) defaultRatePct = Math.round(extraDisc * 100);
      else if (pField === 'price' && tierDisc < 1) defaultRatePct = Math.round(tierDisc * 100);
    }

    cart.forEach(item => {
      const prod = this.productsByNormId[item.normId];
      if (!prod) return;
      item.baseUnitPrice = this._resolveBasePriceForMember(prod, memberObj);
      item.unitPrice = Math.round(item.baseUnitPrice * (item.itemDiscountRate / 100));
    });

    if (isRetail) {
      if (defaultRatePct < 100) {
        this.retailDiscountMode = 'RATE';
        this.retailDiscountRate = defaultRatePct;
        this.retailDiscountAmount = 0;
      } else {
        this.retailDiscountRate = 100;
      }
      if (memberObj && memberObj.taxId) {
        this.retailInvoiceType = '三聯式';
        this.retailInvoiceTaxId = memberObj.taxId;
      }
    } else {
      if (defaultRatePct < 100) {
        this.directDiscountMode = 'RATE';
        this.directDiscountRate = defaultRatePct;
        this.directDiscountAmount = 0;
      } else {
        this.directDiscountRate = 100;
      }
      if (memberObj && memberObj.taxId) {
        this.directInvoiceType = '三聯式';
        this.directInvoiceTaxId = memberObj.taxId;
      } else if (!memberObj) {
        this.directInvoiceTaxId = '';
      }
    }
  },

  _calcFinancialSummary: function(cart, discMode, discRatePct, discAmt) {
    let specialSubtotal = 0;
    let discountableSubtotal = 0;
    let totalUnits = 0;

    (cart || []).forEach(it => {
      const sub = Math.round(Number(it.unitPrice || 0) * Number(it.qty || 0));
      totalUnits += Number(it.qty || 0);
      if (it.isSpecialPrice) specialSubtotal += sub;
      else discountableSubtotal += sub;
    });

    const grossTotal = specialSubtotal + discountableSubtotal;
    let discountAmount = 0;
    const safeRatePct = Math.max(1, Math.min(100, Number(discRatePct) || 100));

    if (discMode === 'RATE') {
      if (safeRatePct < 100 && discountableSubtotal > 0) {
        discountAmount = Math.round(discountableSubtotal * (1 - safeRatePct / 100));
      }
    } else {
      const wantAmt = Math.max(0, Math.round(Number(discAmt) || 0));
      discountAmount = Math.min(discountableSubtotal, wantAmt);
    }

    const netTotal = Math.max(0, grossTotal - discountAmount);
    return { totalUnits, grossTotal, specialSubtotal, discountableSubtotal, safeRatePct, discountAmount, netTotal };
  },

  _findProduct: function(rawQuery) {
    const norm = this._normalizeCode(rawQuery);
    if (norm && this.productsByNormId[norm]) return this.productsByNormId[norm];
    const q = String(rawQuery || '').trim().toLowerCase();
    if (!q) return null;
    return this.products.find(p => String(p.id || '').toLowerCase() === q) || null;
  },

  _searchProducts: function(rawQuery, limit) {
    const q = String(rawQuery || '').trim().toLowerCase();
    const qNormUpper = this._normalizeCode(rawQuery);
    const qNorm = qNormUpper.toLowerCase();
    if (!q) return [];
    const maxLen = limit || 12;
    const exact = [];
    const exactIds = new Set();
    const prefix = [];
    const partial = [];

    // 先以 O(1) 精準命中商品編號（避免輸入短編號如 1~5 時被前面大量局部命中截斷）
    if (qNormUpper && this.productsByNormId[qNormUpper]) {
      const hit = this.productsByNormId[qNormUpper];
      exact.push(hit);
      exactIds.add(hit.normId || hit.id);
    }

    for (let i = 0; i < this.products.length; i++) {
      const p = this.products[i];
      const key = p.normId || p.id;
      if (exactIds.has(key)) continue;
      const idLow = String(p.id || '').toLowerCase();
      const normLow = String(p.normId || '').toLowerCase();
      const nameLow = String(p.name || '').toLowerCase();

      if (idLow === q || (qNorm && normLow === qNorm)) {
        exact.push(p);
        exactIds.add(key);
      } else if (prefix.length < maxLen && (idLow.startsWith(q) || nameLow.startsWith(q))) {
        prefix.push(p);
      } else if (partial.length < maxLen && (idLow.includes(q) || (qNorm && normLow.includes(qNorm)) || nameLow.includes(q))) {
        partial.push(p);
      }
    }
    return exact.concat(prefix, partial).slice(0, maxLen);
  },

  _bindHybridScanInput: function(inputEl, onEnterCode, onInputChange) {
    if (!inputEl) return;
    let burstBuffer = '';
    let lastTime = 0;
    let fastStreak = 0;

    inputEl.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const now = Date.now();
      const delta = now - lastTime;
      lastTime = now;

      if (e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        const isFastScan = fastStreak >= 2 && burstBuffer.length >= 2;
        const resolved = isFastScan ? this._normalizeCode(burstBuffer) : String(inputEl.value || '').trim();
        burstBuffer = '';
        fastStreak = 0;
        if (resolved && typeof onEnterCode === 'function') onEnterCode(resolved, isFastScan);
        return;
      }

      if (delta > 110) { burstBuffer = ''; fastStreak = 0; }
      if (window.ScannerEngine && typeof ScannerEngine.extractPhysicalKeyChar === 'function') {
        const ch = ScannerEngine.extractPhysicalKeyChar(e);
        if (ch) {
          if (delta <= 110) fastStreak++;
          burstBuffer = (burstBuffer + ch).slice(0, 64);
        }
      }
    });

    if (typeof onInputChange === 'function') {
      inputEl.addEventListener('input', () => onInputChange(inputEl.value));
    }
  },

  _renderProductAutocomplete: function(listEl, rawQuery, memberObj, activeLoc, onPick) {
    if (!listEl) return;
    const matches = this._searchProducts(rawQuery, 12);
    listEl.textContent = '';
    if (matches.length === 0) { listEl.classList.remove('open'); return; }

    matches.forEach(p => {
      const row = document.createElement('div');
      row.className = 'pos-ac-item';

      const left = document.createElement('div');
      const idEl = document.createElement('strong');
      idEl.textContent = p.id;
      const nameEl = document.createElement('span');
      nameEl.style.cssText = 'margin-left:6px; color:#334155;';
      nameEl.textContent = p.name;
      left.appendChild(idEl);
      left.appendChild(nameEl);

      if (p.isSpecialPrice) {
        const spTag = document.createElement('span');
        spTag.className = 'pill pos-special-tag';
        spTag.textContent = '🏷️特價';
        left.appendChild(spTag);
      }

      const locText = this._getLocStorageLabel(p, activeLoc);
      const right = document.createElement('span');
      const unitP = this._resolveBasePriceForMember(p, memberObj);
      const locAvail = this._getLocAvail(p, activeLoc);
      const otherLoc = activeLoc === '門市' ? '倉庫' : '門市';
      const otherAvail = this._getLocAvail(p, otherLoc);
      const isNonInv = this._isNonInventoryProduct(p);
      if (isNonInv) {
        right.style.cssText = 'font-size:11.5px; white-space:nowrap; font-weight:600; color:#2563eb';
        right.textContent = `${this._fmtMoney(unitP)} ｜ 🧾 帳務項目（免扣庫存・可改價）`;
      } else {
        right.style.cssText = 'font-size:11.5px; white-space:nowrap; font-weight:600; color:' + (locAvail > 0 ? '#15803d' : '#dc2626');
        right.textContent = `${this._fmtMoney(unitP)} ｜ ${activeLoc}可用 ${locAvail}` +
          (locText ? `（📍${locText}）` : '') +
          (locAvail <= 0 && otherAvail > 0 ? ` ｜ ${otherLoc}有 ${otherAvail}` : '');
      }

      row.appendChild(left);
      row.appendChild(right);
      row.addEventListener('click', () => onPick(p));
      listEl.appendChild(row);
    });
    listEl.classList.add('open');
  },

  _ensureStyles: function() {
    if (document.getElementById('meya-pos-module-style')) return;
    const style = document.createElement('style');
    style.id = 'meya-pos-module-style';
    style.textContent = `
      .pos-kpi-row { display:grid; grid-template-columns:repeat(auto-fit, minmax(175px, 1fr)); gap:12px; margin-bottom:16px; }
      .pos-kpi-box { background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; }
      .pos-kpi-box.danger { background:#fef2f2; border-color:#fecaca; cursor:pointer; }
      .pos-kpi-label { font-size:12px; color:#64748b; margin-bottom:4px; }
      .pos-kpi-val { font-size:21px; font-weight:700; color:#0f172a; }
      .pos-kpi-sub { font-size:11.5px; color:#64748b; margin-top:2px; }
      .pos-grid-2col { display:grid; grid-template-columns:minmax(0, 1.45fr) minmax(280px, 1fr); gap:14px; align-items:start; }
      @media (max-width: 820px) { .pos-grid-2col { grid-template-columns:1fr; } }
      .pos-box { border:1px solid #e2e8f0; border-radius:8px; padding:14px; background:#ffffff; }
      .pos-checkout-panel { border:1px solid #cbd5e1; border-radius:8px; padding:15px; background:#f8fafc; }
      .pos-lock-banner {
        display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;
        margin-bottom:12px; padding:9px 12px; border-radius:8px; font-size:12.5px; font-weight:700;
      }
      .pos-lock-banner.lock-st { background:#f0fdf4; border:1px solid #86efac; color:#166534; }
      .pos-lock-banner.lock-wh { background:#eff6ff; border:1px solid #93c5fd; color:#1e3a8a; }
      .pos-lock-sub { font-size:11.5px; font-weight:500; opacity:0.88; }
      .pos-special-tag { background:#fff7ed; color:#c2410c; border:1px solid #fdba74; font-size:10.5px; margin-left:4px; padding:1px 6px; }
      .pos-loc-chip-wh { background:#dbeafe; color:#1d4ed8; border:1px solid #93c5fd; font-size:11px; padding:1px 6px; border-radius:4px; display:inline-block; font-weight:600; }
      .pos-loc-chip-st { background:#dcfce7; color:#15803d; border:1px solid #86efac; font-size:11px; padding:1px 6px; border-radius:4px; display:inline-block; font-weight:600; }
      .pos-pay-group { display:grid; grid-template-columns:repeat(3, 1fr); gap:8px; margin-top:4px; }
      .pos-pay-btn { padding:8px 6px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#334155; font-size:13px; font-weight:700; cursor:pointer; text-align:center; }
      .pos-pay-btn.active { background:#0f172a; color:#ffffff; border-color:#0f172a; }
      .pos-cash-box, .pos-inv-box { margin-top:10px; padding:10px 12px; background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; }
      .pos-quick-bills { display:flex; gap:6px; flex-wrap:wrap; margin-top:6px; }
      .pos-total-summary { margin:10px 0; padding:12px; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; }
      .pos-total-row { display:flex; justify-content:space-between; align-items:center; font-size:12.5px; color:#475569; margin-bottom:6px; gap:8px; }
      .pos-total-grand { display:flex; justify-content:space-between; align-items:center; font-size:18px; font-weight:700; color:#0f172a; padding-top:8px; border-top:1px dashed #cbd5e1; }
      .pos-ac-wrap { position:relative; flex:1; min-width:220px; }
      .pos-ac-list { position:absolute; left:0; right:0; top:100%; margin-top:4px; background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; box-shadow:0 10px 24px rgba(15,23,42,0.14); max-height:250px; overflow-y:auto; z-index:45; display:none; }
      .pos-ac-list.open { display:block; }
      .pos-ac-item { display:flex; justify-content:space-between; align-items:center; gap:8px; padding:8px 12px; border-bottom:1px solid #f1f5f9; cursor:pointer; font-size:12.5px; }
      .pos-ac-item:hover { background:#eff6ff; }
      .pos-order-card { border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; margin-bottom:12px; background:#ffffff; }
      .pos-order-card.is-alert { border-color:#fca5a5; background:#fef2f2; }
      .pos-order-card.is-support { border-color:#fdba74; background:#fff7ed; }
      .pos-order-card-head { display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:10px; }
      .pos-order-items-mini { margin-top:10px; padding-top:8px; border-top:1px dashed #cbd5e1; }
      .pos-alert-banner { padding:12px 14px; background:#fef2f2; border:1px solid #fecaca; border-radius:8px; color:#991b1b; font-size:13px; margin-bottom:14px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; }
    `;
    document.head.appendChild(style);
  },

  // ================= 0.5 零／負庫存 10 秒防呆診斷與強制結帳確認視窗 =================

  openZeroStockConfirmModal: function(opts) {
    const options = opts || {};
    const shortageItems = Array.isArray(options.shortageItems) ? options.shortageItems : [];
    const activeLoc = options.location || '門市';
    const otherLoc = activeLoc === '門市' ? '倉庫' : '門市';
    const onConfirm = typeof options.onConfirm === 'function' ? options.onConfirm : function() {};

    const old = document.getElementById('pos-zero-stock-modal');
    if (old) old.remove();
    if (this._zeroCooldownTimer) {
      clearInterval(this._zeroCooldownTimer);
      this._zeroCooldownTimer = null;
    }

    const overlay = document.createElement('div');
    overlay.id = 'pos-zero-stock-modal';
    overlay.className = 'modal-overlay open';
    overlay.style.zIndex = '1600';

    const box = document.createElement('div');
    box.className = 'modal-box pos-zero-modal-box';

    const head = document.createElement('div');
    head.className = 'pos-zero-modal-head';
    const title = document.createElement('strong');
    title.textContent = `⚠️ ${activeLoc}可用庫存不足 — 零／負庫存防呆診斷`;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn btn-icon-close';
    closeBtn.textContent = '✕';
    const cleanup = () => {
      if (this._zeroCooldownTimer) {
        clearInterval(this._zeroCooldownTimer);
        this._zeroCooldownTimer = null;
      }
      overlay.remove();
    };
    closeBtn.addEventListener('click', cleanup);
    head.appendChild(title);
    head.appendChild(closeBtn);

    const body = document.createElement('div');
    body.style.cssText = 'padding:16px 18px; overflow-y:auto; display:flex; flex-direction:column; gap:12px;';

    // 異常品項清單
    const itemBox = document.createElement('div');
    itemBox.style.cssText = 'border:1px solid #fecaca; border-radius:8px; padding:10px 12px; background:#fff5f5;';
    const itemTitle = document.createElement('div');
    itemTitle.style.cssText = 'font-size:13px; font-weight:700; color:#991b1b; margin-bottom:6px;';
    itemTitle.textContent = `以下 ${shortageItems.length} 項商品超過「${activeLoc}」目前可用庫存：`;
    itemBox.appendChild(itemTitle);

    shortageItems.forEach(it => {
      const row = document.createElement('div');
      row.style.cssText = 'font-size:12.5px; color:#7f1d1d; padding:4px 0; border-top:1px dashed #fecaca;';
      const avail = activeLoc === '門市' ? (it.stAvailable || 0) : (it.whAvailable || 0);
      const otherAv = activeLoc === '門市' ? (it.whAvailable || 0) : (it.stAvailable || 0);
      const deficit = Math.max(1, (it.qty || 0) - avail);
      row.textContent = `• [${it.productId}] ${it.name || ''}｜${activeLoc}可用 ${avail} ／ 欲結 ${it.qty}（缺口 ${deficit}）` +
        (otherAv > 0 ? ` ｜ 💡 ${otherLoc}尚有 ${otherAv} 件` : '');
      itemBox.appendChild(row);
    });
    body.appendChild(itemBox);

    // 原因診斷建議
    const diagBox = document.createElement('div');
    diagBox.className = 'pos-zero-diag-box';
    const diagHead = document.createElement('div');
    diagHead.style.cssText = 'font-weight:700; margin-bottom:4px;';
    diagHead.textContent = '🔍 強制結帳前請快速確認以下可能原因：';
    diagBox.appendChild(diagHead);
    [
      '1. 可能有「未轉銷之預扣訂單」佔用了可用庫存，請先確認左側「訂單 POS」待處理單據。',
      `2. 實物已自「${otherLoc}」移至「${activeLoc}」，但調撥單尚未點選確認入倉。`,
      '3. 帳面發生「幽靈庫存」或進貨尚未入帳；強制結帳後系統將自動寫入「庫存異常操作日誌（待核對）」，可於「庫存盤點 → 庫存異常確認調整」核對實物並一鍵校正。'
    ].forEach(line => {
      const pLine = document.createElement('div');
      pLine.textContent = line;
      diagBox.appendChild(pLine);
    });
    body.appendChild(diagBox);

    // 必填異常原因 + 快速帶入按鈕
    const reasonWrap = document.createElement('div');
    const reasonLbl = document.createElement('label');
    reasonLbl.className = 'field-label';
    reasonLbl.textContent = '強制結帳異常原因 *（必填，將寫入庫存異常操作日誌與稽核紀錄）';
    const quickRow = document.createElement('div');
    quickRow.style.cssText = 'display:flex; gap:6px; flex-wrap:wrap; margin-bottom:6px;';
    const reasonInp = document.createElement('input');
    reasonInp.type = 'text';
    reasonInp.className = 'input-ctrl full-width';
    reasonInp.placeholder = '請簡述現場實物狀況（例如：現場有貨但調撥尚未入帳）';

    ['現場實物存在（進貨或調撥未入帳）', '已確認無重複出給預扣訂單', '帳實不符待盤點核對調整'].forEach(txt => {
      const qBtn = document.createElement('button');
      qBtn.type = 'button';
      qBtn.className = 'btn btn-outline btn-xs';
      qBtn.textContent = txt;
      qBtn.addEventListener('click', () => {
        reasonInp.value = txt;
        updateConfirmState();
      });
      quickRow.appendChild(qBtn);
    });
    reasonWrap.appendChild(reasonLbl);
    reasonWrap.appendChild(quickRow);
    reasonWrap.appendChild(reasonInp);
    body.appendChild(reasonWrap);

    // 底部倒數 10 秒防呆按鈕
    const foot = document.createElement('div');
    foot.className = 'modal-foot';
    const badge = document.createElement('span');
    badge.className = 'pos-zero-cooldown-badge';

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex; gap:8px; align-items:center;';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-outline';
    cancelBtn.textContent = '返回檢查庫存';
    cancelBtn.addEventListener('click', cleanup);

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'btn btn-danger';
    confirmBtn.disabled = true;

    let remainSec = 10;
    const updateConfirmState = () => {
      const hasReason = String(reasonInp.value || '').trim().length > 0;
      if (remainSec > 0) {
        badge.textContent = `⏳ 強制結帳冷靜確認：剩餘 ${remainSec} 秒`;
        confirmBtn.textContent = `請先確認原因（${remainSec}s）`;
        confirmBtn.disabled = true;
      } else {
        badge.textContent = hasReason ? '✅ 已達確認秒數，可送出強制結帳' : '✏️ 倒數完成，請填寫上方異常原因';
        confirmBtn.textContent = '⚠️ 確認強制結帳（記異常待盤點核對）';
        confirmBtn.disabled = !hasReason;
      }
    };

    reasonInp.addEventListener('input', updateConfirmState);
    confirmBtn.addEventListener('click', () => {
      const reason = String(reasonInp.value || '').trim();
      if (remainSec > 0 || !reason) return;
      cleanup();
      onConfirm(reason);
    });

    updateConfirmState();
    this._zeroCooldownTimer = setInterval(() => {
      remainSec = Math.max(0, remainSec - 1);
      updateConfirmState();
      if (remainSec <= 0 && this._zeroCooldownTimer) {
        clearInterval(this._zeroCooldownTimer);
        this._zeroCooldownTimer = null;
      }
    }, 1000);

    actions.appendChild(cancelBtn);
    actions.appendChild(confirmBtn);
    foot.appendChild(badge);
    foot.appendChild(actions);

    box.appendChild(head);
    box.appendChild(body);
    box.appendChild(foot);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  },

  // ================= 1. 載入 POS 啟動資料與即時同步 =================

});

document.addEventListener('DOMContentLoaded', () => window.AdminPos.init());
