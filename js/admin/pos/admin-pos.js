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
window.AdminPos = {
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
    const qNorm = this._normalizeCode(rawQuery).toLowerCase();
    if (!q) return [];
    const maxLen = limit || 12;
    const exact = [];
    const partial = [];
    for (let i = 0; i < this.products.length; i++) {
      const p = this.products[i];
      const idLow = String(p.id || '').toLowerCase();
      const normLow = String(p.normId || '').toLowerCase();
      const nameLow = String(p.name || '').toLowerCase();
      if (qNorm && normLow === qNorm) exact.push(p);
      else if (idLow.includes(q) || (qNorm && normLow.includes(qNorm)) || nameLow.includes(q)) partial.push(p);
      if (exact.length + partial.length >= maxLen * 2) break;
    }
    return exact.concat(partial).slice(0, maxLen);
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
      right.style.cssText = 'font-size:11.5px; white-space:nowrap; font-weight:600; color:' + (locAvail > 0 ? '#15803d' : '#dc2626');
      right.textContent = `${this._fmtMoney(unitP)} ｜ ${activeLoc}可用 ${locAvail}` +
        (locText ? `（📍${locText}）` : '') +
        (locAvail <= 0 && otherAvail > 0 ? ` ｜ ${otherLoc}有 ${otherAvail}` : '');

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
      .pos-grid-2col { display:grid; grid-template-columns:1.5fr 1fr; gap:16px; align-items:start; }
      @media (max-width: 1080px) { .pos-grid-2col { grid-template-columns:1fr; } }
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

  // ================= 1. 載入 POS 啟動資料與即時同步 =================

  loadBootstrap: async function() {
    if (this.isLoading) return;
    this.isLoading = true;
    this._setReloadBusy(true);

    try {
      const json = await AdminCore.apiPost('getPosBootstrap', {});
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message || '讀取 POS 資料失敗');
      }

      const d = json.data || {};
      if (Array.isArray(d.priceColumns) && d.priceColumns.length > 0) this.priceColumns = d.priceColumns;
      this.products = Array.isArray(d.products) ? d.products : [];
      this.productsByNormId = {};
      this.products.forEach(p => { this.productsByNormId[p.normId] = p; });

      this.members = Array.isArray(d.members) ? d.members : [];
      this.tierRules = Array.isArray(d.tierRules) ? d.tierRules : [];
      this.salespeople = Array.isArray(d.salespeople) ? d.salespeople : [];
      this.orders = Array.isArray(d.orders) ? d.orders : [];
      this.sales = Array.isArray(d.sales) ? d.sales : [];
      this.kpis = d.kpis || null;
      this.loaded = true;

      this._updateAlertNavBadge();
      this._refreshCartAvailableStocks(this.retailCart, '門市');
      this._refreshCartAvailableStocks(this.directCart, '倉庫');

      this._renderRetailWorkspace();
      this._renderDirectWorkspace();
      if (window.AdminPosOrders && typeof AdminPosOrders.renderAll === 'function') {
        AdminPosOrders.renderAll();
      }
    } catch (err) {
      alert('❌ 讀取 POS 系統失敗：' + err.message);
    } finally {
      this.isLoading = false;
      this._setReloadBusy(false);
    }
  },

  refreshOrdersAndSales: async function() {
    try {
      const json = await AdminCore.apiPost('getPosOrdersAndSales', { limit: 150 });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const d = json.data || {};
      this.orders = Array.isArray(d.orders) ? d.orders : [];
      this.sales = Array.isArray(d.sales) ? d.sales : [];
      this.kpis = d.kpis || null;
      this._updateAlertNavBadge();
      if (window.AdminPosOrders && typeof AdminPosOrders.renderAll === 'function') {
        AdminPosOrders.renderAll();
      }
    } catch (_) {}
  },

  _refreshCartAvailableStocks: function(cartList, activeLoc) {
    (cartList || []).forEach(item => {
      const prod = this.productsByNormId[item.normId];
      if (!prod) return;
      item.isSpecialPrice = Boolean(prod.isSpecialPrice);
      item.whAvailable = Number(prod.whAvailable !== undefined ? prod.whAvailable : (prod.available || 0));
      item.stAvailable = Number(prod.stAvailable || 0);
      item.whLocation = prod.whLocation || '';
      item.stLocation = prod.stLocation || '';
      const locAvail = activeLoc === '門市' ? item.stAvailable : item.whAvailable;
      if (item.qty > locAvail && locAvail > 0) item.qty = locAvail;
    });
  },

  _setReloadBusy: function(busy) {
    ['btn-pos-reload-retail', 'btn-pos-reload-orders', 'btn-pos-reload-direct', 'btn-pos-reload-sales'].forEach(id => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.disabled = busy;
      btn.textContent = busy ? '⏳ 同步中...' : '🔄 同步庫存與單據';
    });
  },

  _updateAlertNavBadge: function() {
    const badge = document.getElementById('nav-pos-alert-badge');
    if (!badge) return;
    const cnt = this.kpis ? Number(this.kpis.alertOrdersCount || 0) : 0;
    badge.textContent = String(cnt);
    badge.style.display = cnt > 0 ? 'inline-block' : 'none';
  },

  _buildSalespersonSelect: function(id, defaultVal) {
    const wrap = document.createElement('div');
    const sel = document.createElement('select');
    sel.id = id;
    sel.className = 'input-ctrl full-width';

    const names = this.salespeople.slice();
    const curUser = (document.getElementById('admin-identity-badge')?.textContent || '')
      .replace(/^👤\s*/, '').replace(/\s*\[.*\]$/, '').trim();
    if (curUser && names.indexOf(curUser) === -1) names.unshift(curUser);

    if (names.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '-- 請選擇或輸入銷售人員 --';
      sel.appendChild(opt);
    }

    names.forEach(n => {
      const opt = document.createElement('option');
      opt.value = n;
      opt.textContent = n;
      if (defaultVal && n === defaultVal) opt.selected = true;
      sel.appendChild(opt);
    });

    const customOpt = document.createElement('option');
    customOpt.value = '__CUSTOM__';
    customOpt.textContent = '＋ 手動輸入其他銷售人員...';
    sel.appendChild(customOpt);

    const customInp = document.createElement('input');
    customInp.type = 'text';
    customInp.id = id + '-custom';
    customInp.className = 'input-ctrl full-width';
    customInp.style.cssText = 'margin-top:6px; display:' + (names.length === 0 ? 'block' : 'none');
    customInp.placeholder = '請輸入負責銷售人員姓名';

    sel.addEventListener('change', () => {
      if (sel.value === '__CUSTOM__') { customInp.style.display = 'block'; customInp.focus(); }
      else customInp.style.display = 'none';
    });

    wrap.appendChild(sel);
    wrap.appendChild(customInp);
    return wrap;
  },

  _readSalespersonValue: function(baseId) {
    const sel = document.getElementById(baseId);
    const customInp = document.getElementById(baseId + '-custom');
    if (!sel) return '';
    if (sel.value === '__CUSTOM__' || !sel.value) return customInp ? customInp.value.trim() : '';
    return sel.value.trim();
  },

  /**
   * 加入收銀籃（嚴格依本頁鎖定據點檢核庫存；若本據點為 0 但另一據點有貨，提示一鍵跳調撥）
   */
  _addProductToPosCart: function(mode, prod, onDone) {
    const isRetail = mode === 'retail';
    const targetCart = isRetail ? this.retailCart : this.directCart;
    const memberObj = isRetail ? this.retailMember : this.directMember;
    const activeLoc = isRetail ? '門市' : '倉庫';
    const otherLoc = isRetail ? '倉庫' : '門市';

    const locAvail = this._getLocAvail(prod, activeLoc);
    const otherAvail = this._getLocAvail(prod, otherLoc);

    if (locAvail <= 0) {
      if (window.ScannerEngine) ScannerEngine.feedback('error');
      if (otherAvail > 0) {
        const goTransfer = confirm(
          `⚠️ 【${activeLoc}】目前可用庫存為 0 件，但【${otherLoc}】尚有 ${otherAvail} 件可用！\n\n` +
          `本頁為【${isRetail ? '門市 POS' : '倉庫 POS'}】僅扣除${activeLoc}庫存；是否前往「倉庫⇄門市調撥週轉」調撥 [${prod.id}]？`
        );
        if (goTransfer) {
          AdminCore.activateTab('tab-inv-transfer');
          if (window.AdminTransfers && typeof AdminTransfers.prefillProduct === 'function') {
            AdminTransfers.prefillProduct(prod);
          }
        }
      } else {
        alert(`🚨 雙據點皆缺貨！商品 [${prod.id}] ${prod.name} 門市與倉庫可用庫存均為 0 件，不可負庫存結帳。`);
      }
      return;
    }

    const existing = targetCart.find(i => i.normId === prod.normId);
    if (existing) {
      if (existing.qty + 1 > locAvail) {
        if (window.ScannerEngine) ScannerEngine.feedback('error');
        alert(`⚠️ 已達【${activeLoc}】可用庫存上限（僅剩 ${locAvail} 件；另一據點【${otherLoc}】可用 ${otherAvail} 件）。`);
        return;
      }
      existing.qty += 1;
      existing.whAvailable = Number(prod.whAvailable !== undefined ? prod.whAvailable : (prod.available || 0));
      existing.stAvailable = Number(prod.stAvailable || 0);
    } else {
      const basePrice = this._resolveBasePriceForMember(prod, memberObj);
      targetCart.unshift({
        productId: prod.id,
        normId: prod.normId,
        name: prod.name,
        isSpecialPrice: Boolean(prod.isSpecialPrice),
        retailPrice: Number(prod.price || 0),
        baseUnitPrice: basePrice,
        itemDiscountRate: 100,
        unitPrice: basePrice,
        qty: 1,
        whAvailable: Number(prod.whAvailable !== undefined ? prod.whAvailable : (prod.available || 0)),
        stAvailable: Number(prod.stAvailable || 0),
        whLocation: prod.whLocation || '',
        stLocation: prod.stLocation || ''
      });
    }

    if (window.ScannerEngine) ScannerEngine.feedback('ok');
    if (typeof onDone === 'function') onDone();
  },

  // ================= 2. 門市 POS ／ 倉庫 POS 共用左欄（鎖定據點識別條 ＋ 掃碼 ＋ 單品折扣表） =================

  _buildCartLeftColumn: function(mode) {
    const isRetail = mode === 'retail';
    const cart = isRetail ? this.retailCart : this.directCart;
    const memberObj = isRetail ? this.retailMember : this.directMember;
    const activeLoc = isRetail ? '門市' : '倉庫';
    const inputId = isRetail ? 'pos-retail-scan-input' : 'pos-direct-scan-input';
    const rerender = () => isRetail ? this._renderRetailWorkspace() : this._renderDirectWorkspace();

    const leftBox = document.createElement('div');
    leftBox.className = 'pos-box';

    // 唯讀鎖倉識別條（不提供跨據點切換鈕，徹底避免人員誤切扣錯倉）
    const lockBar = document.createElement('div');
    lockBar.className = 'pos-lock-banner ' + (isRetail ? 'lock-st' : 'lock-wh');
    const lockLeft = document.createElement('span');
    lockLeft.textContent = isRetail
      ? '🟩 扣帳據點已鎖定：門市庫存（門市 POS 專用）'
      : '🟦 扣帳據點已鎖定：倉庫庫存（倉庫 POS 專用）';
    const lockRight = document.createElement('span');
    lockRight.className = 'pos-lock-sub';
    lockRight.textContent = isRetail
      ? '若需從倉庫出貨請改由左側「倉庫 POS」作業'
      : '若為門市現場零售請改由左側「門市 POS」作業';
    lockBar.appendChild(lockLeft);
    lockBar.appendChild(lockRight);
    leftBox.appendChild(lockBar);

    // 掃碼與商品搜尋列
    const scanBar = document.createElement('div');
    scanBar.className = 'toolbar-group';
    scanBar.style.cssText = 'margin-bottom:12px; gap:8px; align-items:flex-start; flex-wrap:wrap;';

    const acWrap = document.createElement('div');
    acWrap.className = 'pos-ac-wrap';
    const scanInp = document.createElement('input');
    scanInp.type = 'text';
    scanInp.id = inputId;
    scanInp.className = 'input-ctrl full-width';
    scanInp.placeholder = `📷 刷入商品 QR Code（扣${activeLoc}庫存・連刷 +1）或輸入編號／品名...`;
    const acList = document.createElement('div');
    acList.className = 'pos-ac-list';
    acWrap.appendChild(scanInp);
    acWrap.appendChild(acList);

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-outline';
    clearBtn.textContent = '🧹 清空籃子';
    clearBtn.disabled = cart.length === 0;
    clearBtn.addEventListener('click', () => {
      if (isRetail) { this.retailCart = []; this.retailDiscountAmount = 0; this.retailCashReceived = ''; }
      else { this.directCart = []; this.directDiscountAmount = 0; }
      rerender();
    });

    const addAndRefocus = prod => {
      scanInp.value = '';
      acList.classList.remove('open');
      this._addProductToPosCart(mode, prod, () => {
        rerender();
        const nextInp = document.getElementById(inputId);
        if (nextInp) nextInp.focus();
      });
    };

    this._bindHybridScanInput(
      scanInp,
      rawVal => {
        const hit = this._findProduct(rawVal) || (this._searchProducts(rawVal, 2)[0] || null);
        if (!hit) { if (window.ScannerEngine) ScannerEngine.feedback('error'); alert(`查無商品「${rawVal}」`); return; }
        addAndRefocus(hit);
      },
      val => this._renderProductAutocomplete(acList, val, memberObj, activeLoc, addAndRefocus)
    );

    scanBar.appendChild(acWrap);
    scanBar.appendChild(clearBtn);
    leftBox.appendChild(scanBar);

    // 結帳購物籃表格
    const tWrap = document.createElement('div');
    tWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號 / 品名 / 儲位', `${activeLoc}可用`, '單品折(%)', '成交單價', '數量', '小計', '刪'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    if (cart.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.className = 'empty-cell';
      td.textContent = `【${isRetail ? '門市 POS' : '倉庫 POS'}】已鎖定扣除 ${activeLoc} 庫存 — 請刷入商品 QR Code 或輸入關鍵字加入`;
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      cart.forEach((item, idx) => {
        const locAvail = isRetail ? item.stAvailable : item.whAvailable;
        const otherAvail = isRetail ? item.whAvailable : item.stAvailable;
        const locLabel = isRetail ? item.stLocation : item.whLocation;
        const isExceed = item.qty > locAvail;
        const tr = document.createElement('tr');

        const tdProd = document.createElement('td');
        const idEl = document.createElement('strong');
        idEl.textContent = item.productId;
        tdProd.appendChild(idEl);
        if (item.isSpecialPrice) {
          const sp = document.createElement('span');
          sp.className = 'pill pos-special-tag';
          sp.textContent = '🏷️特價不併用整折';
          tdProd.appendChild(sp);
        }
        const nameEl = document.createElement('div');
        nameEl.style.cssText = 'font-size:12px; color:#475569; margin-top:2px;';
        nameEl.textContent = item.name;
        tdProd.appendChild(nameEl);
        if (locLabel) {
          const locDiv = document.createElement('div');
          locDiv.style.cssText = 'font-size:11px; color:#1e40af; margin-top:2px; font-weight:600;';
          locDiv.textContent = `📍 ${locLabel}`;
          tdProd.appendChild(locDiv);
        }

        const tdStock = document.createElement('td');
        tdStock.style.whiteSpace = 'nowrap';
        const mainChip = document.createElement('div');
        mainChip.className = isRetail ? 'pos-loc-chip-st' : 'pos-loc-chip-wh';
        mainChip.textContent = `${isRetail ? '🟩門' : '🟦倉'} ${locAvail}`;
        tdStock.appendChild(mainChip);
        const subRef = document.createElement('div');
        subRef.style.cssText = 'font-size:10.5px; color:#64748b; margin-top:2px;';
        subRef.textContent = `${isRetail ? '倉' : '門'}餘 ${otherAvail}`;
        tdStock.appendChild(subRef);
        if (isExceed) {
          const warn = document.createElement('div');
          warn.style.cssText = 'font-size:11px; color:#dc2626; font-weight:700; margin-top:2px;';
          warn.textContent = `⚠️ 超出${activeLoc}庫存`;
          tdStock.appendChild(warn);
        }

        const tdRate = document.createElement('td');
        const rInp = document.createElement('input');
        rInp.type = 'number';
        rInp.min = '1';
        rInp.max = '100';
        rInp.className = 'input-ctrl';
        rInp.style.width = '60px';
        rInp.title = '輸入 100 為原價，90 為單品 9 折';
        rInp.value = String(item.itemDiscountRate || 100);
        rInp.addEventListener('change', () => {
          const pct = Math.max(1, Math.min(100, Math.round(Number(rInp.value) || 100)));
          item.itemDiscountRate = pct;
          item.unitPrice = Math.round(item.baseUnitPrice * (pct / 100));
          rerender();
        });
        tdRate.appendChild(rInp);

        const tdPrice = document.createElement('td');
        const pInp = document.createElement('input');
        pInp.type = 'number';
        pInp.min = '0';
        pInp.className = 'input-ctrl';
        pInp.style.width = '78px';
        pInp.value = String(item.unitPrice);
        pInp.addEventListener('change', () => {
          const v = Math.max(0, Math.round(Number(pInp.value) || 0));
          item.baseUnitPrice = v;
          item.itemDiscountRate = 100;
          item.unitPrice = v;
          rerender();
        });
        tdPrice.appendChild(pInp);

        const tdQty = document.createElement('td');
        const qInp = document.createElement('input');
        qInp.type = 'number';
        qInp.min = '1';
        qInp.max = String(Math.max(1, locAvail));
        qInp.className = 'input-ctrl';
        qInp.style.width = '60px';
        qInp.value = String(item.qty);
        qInp.addEventListener('change', () => {
          const want = Math.max(1, Math.floor(Number(qInp.value) || 1));
          if (want > locAvail) {
            alert(`⚠️ 【${activeLoc}】可用庫存僅剩 ${locAvail} 件！`);
            item.qty = Math.max(1, locAvail);
          } else {
            item.qty = want;
          }
          rerender();
        });
        tdQty.appendChild(qInp);

        const tdSub = document.createElement('td');
        tdSub.style.fontWeight = '700';
        tdSub.textContent = this._fmtMoney(item.unitPrice * item.qty);

        const tdDel = document.createElement('td');
        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'btn btn-danger btn-xs';
        rmBtn.textContent = '✕';
        rmBtn.addEventListener('click', () => { cart.splice(idx, 1); rerender(); });
        tdDel.appendChild(rmBtn);

        tr.appendChild(tdProd); tr.appendChild(tdStock); tr.appendChild(tdRate);
        tr.appendChild(tdPrice); tr.appendChild(tdQty); tr.appendChild(tdSub); tr.appendChild(tdDel);
        tbody.appendChild(tr);
      });
    }

    tbl.appendChild(tbody);
    tWrap.appendChild(tbl);
    leftBox.appendChild(tWrap);
    return leftBox;
  },

  // ================= 3. 共用右側摘要（整筆折扣引擎 ＋ 台灣電子發票預埋區） =================

  _buildDiscountAndTotalBox: function(mode) {
    const isRetail = mode === 'retail';
    const cart = isRetail ? this.retailCart : this.directCart;
    const discMode = isRetail ? this.retailDiscountMode : this.directDiscountMode;
    const discRate = isRetail ? this.retailDiscountRate : this.directDiscountRate;
    const discAmt = isRetail ? this.retailDiscountAmount : this.directDiscountAmount;
    const rerender = () => isRetail ? this._renderRetailWorkspace() : this._renderDirectWorkspace();

    const fin = this._calcFinancialSummary(cart, discMode, discRate, discAmt);
    const box = document.createElement('div');
    box.className = 'pos-total-summary';

    const rowSpec = document.createElement('div');
    rowSpec.className = 'pos-total-row';
    const sL = document.createElement('span');
    sL.textContent = `商品原小計（共 ${fin.totalUnits} 件）`;
    const sR = document.createElement('span');
    sR.textContent = this._fmtMoney(fin.grossTotal);
    rowSpec.appendChild(sL); rowSpec.appendChild(sR);
    box.appendChild(rowSpec);

    if (fin.specialSubtotal > 0) {
      const rowSp = document.createElement('div');
      rowSp.className = 'pos-total-row';
      rowSp.style.color = '#c2410c';
      const spL = document.createElement('span');
      spL.textContent = '🏷️ 特價品小計（不參與整筆折）';
      const spR = document.createElement('span');
      spR.textContent = this._fmtMoney(fin.specialSubtotal);
      rowSp.appendChild(spL); rowSp.appendChild(spR);
      box.appendChild(rowSp);
    }

    const rowDisc = document.createElement('div');
    rowDisc.className = 'pos-total-row';
    const modeSel = document.createElement('select');
    modeSel.className = 'input-ctrl';
    modeSel.style.cssText = 'padding:4px 6px; font-size:12px;';
    [{ v: 'RATE', l: '整筆打折 (%)' }, { v: 'AMOUNT', l: '整筆折讓 ($)' }].forEach(o => {
      const opt = document.createElement('option');
      opt.value = o.v; opt.textContent = o.l;
      if (discMode === o.v) opt.selected = true;
      modeSel.appendChild(opt);
    });
    modeSel.addEventListener('change', () => {
      if (isRetail) this.retailDiscountMode = modeSel.value; else this.directDiscountMode = modeSel.value;
      rerender();
    });

    const valInp = document.createElement('input');
    valInp.type = 'number';
    valInp.className = 'input-ctrl';
    valInp.style.cssText = 'width:88px; text-align:right; padding:4px 8px;';
    if (discMode === 'RATE') {
      valInp.min = '1'; valInp.max = '100';
      valInp.value = String(fin.safeRatePct);
      valInp.title = '輸入 85 代表非特價品打 85 折，100 代表不折';
      valInp.addEventListener('change', () => {
        const pct = Math.max(1, Math.min(100, Math.round(Number(valInp.value) || 100)));
        if (isRetail) this.retailDiscountRate = pct; else this.directDiscountRate = pct;
        rerender();
      });
    } else {
      valInp.min = '0';
      valInp.value = String(discAmt || 0);
      valInp.title = '折讓上限為非特價品小計';
      valInp.addEventListener('change', () => {
        const amt = Math.max(0, Math.round(Number(valInp.value) || 0));
        if (isRetail) this.retailDiscountAmount = amt; else this.directDiscountAmount = amt;
        rerender();
      });
    }
    rowDisc.appendChild(modeSel);
    rowDisc.appendChild(valInp);
    box.appendChild(rowDisc);

    if (fin.discountAmount > 0) {
      const rowOff = document.createElement('div');
      rowOff.className = 'pos-total-row';
      rowOff.style.color = '#15803d';
      const oL = document.createElement('span');
      oL.textContent = discMode === 'RATE'
        ? `整筆 ${fin.safeRatePct} 折（對可折 ${this._fmtMoney(fin.discountableSubtotal)}）`
        : '整筆折讓金額';
      const oR = document.createElement('span');
      oR.textContent = '-' + this._fmtMoney(fin.discountAmount);
      rowOff.appendChild(oL); rowOff.appendChild(oR);
      box.appendChild(rowOff);
    }

    const rowGrand = document.createElement('div');
    rowGrand.className = 'pos-total-grand';
    const grL = document.createElement('span');
    grL.textContent = isRetail ? '門市實收總金額' : '倉庫實收總金額';
    const grR = document.createElement('span');
    grR.style.color = '#15803d';
    grR.textContent = this._fmtMoney(fin.netTotal);
    rowGrand.appendChild(grL); rowGrand.appendChild(grR);
    box.appendChild(rowGrand);

    return { box, fin };
  },

  _buildInvoiceSection: function(mode) {
    const isRetail = mode === 'retail';
    const invType = isRetail ? this.retailInvoiceType : this.directInvoiceType;
    const taxId = isRetail ? this.retailInvoiceTaxId : this.directInvoiceTaxId;
    const carrierType = isRetail ? this.retailCarrierType : this.directCarrierType;
    const carrierCode = isRetail ? this.retailCarrierCode : this.directCarrierCode;
    const rerender = () => isRetail ? this._renderRetailWorkspace() : this._renderDirectWorkspace();

    const box = document.createElement('div');
    box.className = 'pos-inv-box';

    const lbl = document.createElement('label');
    lbl.className = 'field-label';
    lbl.textContent = '🧾 電子發票設定（預埋欄位・未來自動對接開立）';
    box.appendChild(lbl);

    const row1 = document.createElement('div');
    row1.style.cssText = 'display:grid; grid-template-columns:1fr 1fr; gap:6px;';

    const tSel = document.createElement('select');
    tSel.className = 'input-ctrl';
    ['二聯式', '三聯式', '免開發票'].forEach(t => {
      const o = document.createElement('option'); o.value = t; o.textContent = t;
      if (invType === t) o.selected = true;
      tSel.appendChild(o);
    });
    tSel.addEventListener('change', () => {
      if (isRetail) this.retailInvoiceType = tSel.value; else this.directInvoiceType = tSel.value;
      rerender();
    });
    row1.appendChild(tSel);

    if (invType === '三聯式') {
      const taxInp = document.createElement('input');
      taxInp.type = 'text';
      taxInp.maxLength = 8;
      taxInp.className = 'input-ctrl';
      taxInp.placeholder = '買受人 8 碼統編';
      taxInp.value = taxId;
      taxInp.addEventListener('input', () => {
        const clean = taxInp.value.replace(/\D/g, '').slice(0, 8);
        if (isRetail) this.retailInvoiceTaxId = clean; else this.directInvoiceTaxId = clean;
      });
      row1.appendChild(taxInp);
    } else if (invType === '二聯式') {
      const cSel = document.createElement('select');
      cSel.className = 'input-ctrl';
      ['紙本', '手機條碼', '自然人憑證', '愛心碼'].forEach(c => {
        const o = document.createElement('option'); o.value = c; o.textContent = '載具：' + c;
        if (carrierType === c) o.selected = true;
        cSel.appendChild(o);
      });
      cSel.addEventListener('change', () => {
        if (isRetail) this.retailCarrierType = cSel.value; else this.directCarrierType = cSel.value;
        rerender();
      });
      row1.appendChild(cSel);
    }
    box.appendChild(row1);

    if (invType === '二聯式' && carrierType !== '紙本') {
      const codeInp = document.createElement('input');
      codeInp.type = 'text';
      codeInp.className = 'input-ctrl full-width';
      codeInp.style.marginTop = '6px';
      codeInp.placeholder = carrierType === '手機條碼' ? '例：/ABC1234（斜線＋7碼）' : '輸入載具編號或愛心碼';
      codeInp.value = carrierCode;
      codeInp.addEventListener('input', () => {
        const v = codeInp.value.trim().toUpperCase().slice(0, 32);
        if (isRetail) this.retailCarrierCode = v; else this.directCarrierCode = v;
      });
      box.appendChild(codeInp);
    }

    return box;
  },

  // ================= 4. 分頁一：門市 POS (`tab-pos-retail`・嚴格鎖定 🟩 門市扣倉) =================

  _renderRetailScaffold: function() {
    const root = document.getElementById('pos-retail-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '門市 POS（鎖定 🟩 門市扣倉・多層折扣・特價品防重折）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '門市櫃檯專用收銀介面，支援 2D 掃描器連刷、現金找零、單品與整筆折扣、特價品鎖定及電子發票預埋。';
    titleWrap.appendChild(h3); titleWrap.appendChild(desc);

    const btnReload = document.createElement('button');
    btnReload.type = 'button'; btnReload.id = 'btn-pos-reload-retail'; btnReload.className = 'btn btn-outline';
    btnReload.textContent = '🔄 同步庫存與單據';
    btnReload.addEventListener('click', () => this.loadBootstrap());

    head.appendChild(titleWrap); head.appendChild(btnReload);
    root.appendChild(head);

    const ws = document.createElement('div');
    ws.id = 'pos-retail-workspace';
    root.appendChild(ws);
    this._renderRetailWorkspace();
  },

  _renderRetailWorkspace: function() {
    const ws = document.getElementById('pos-retail-workspace');
    if (!ws) return;
    ws.textContent = '';

    const grid = document.createElement('div');
    grid.className = 'pos-grid-2col';
    grid.appendChild(this._buildCartLeftColumn('retail'));

    const rightBox = document.createElement('div');
    rightBox.className = 'pos-checkout-panel';

    const custLbl = document.createElement('label');
    custLbl.className = 'field-label';
    custLbl.textContent = '客戶身分（預設門市一般客・選會員自動帶入等級批價與折數）';
    const custSel = document.createElement('select');
    custSel.className = 'input-ctrl full-width';
    custSel.style.marginBottom = '10px';
    const walkinOpt = document.createElement('option');
    walkinOpt.value = ''; walkinOpt.textContent = '🛍️ 門市一般客（免會員・依定價）';
    custSel.appendChild(walkinOpt);

    this.members.forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.member_id;
      const kLabel = m.memberType === '公司經銷' ? `統編:${m.taxId}` : `電話:${m.phone}`;
      opt.textContent = `[${m.member_id}] ${m.name}（${kLabel}｜${m.tier}・${m.priceField}）`;
      if (this.retailMember && this.retailMember.member_id === m.member_id) opt.selected = true;
      custSel.appendChild(opt);
    });
    custSel.addEventListener('change', () => {
      this.retailMember = custSel.value ? (this.members.find(m => m.member_id === custSel.value) || null) : null;
      this._applyMemberDefaultsToCheckout('retail', this.retailMember);
      this._renderRetailWorkspace();
    });
    rightBox.appendChild(custLbl); rightBox.appendChild(custSel);

    const spLbl = document.createElement('label');
    spLbl.className = 'field-label'; spLbl.textContent = '負責門市人員 *';
    const spNode = this._buildSalespersonSelect('pos-retail-salesperson');
    spNode.style.marginBottom = '10px';
    rightBox.appendChild(spLbl); rightBox.appendChild(spNode);

    const payLbl = document.createElement('label');
    payLbl.className = 'field-label'; payLbl.textContent = '收款方式 *';
    const payGroup = document.createElement('div'); payGroup.className = 'pos-pay-group';
    [{ v: '現金', l: '💵 現金' }, { v: '匯款', l: '🏦 匯款' }, { v: '刷卡', l: '💳 刷卡' }].forEach(pm => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pos-pay-btn' + (this.retailPayment === pm.v ? ' active' : '');
      b.textContent = pm.l;
      b.addEventListener('click', () => { this.retailPayment = pm.v; this._renderRetailWorkspace(); });
      payGroup.appendChild(b);
    });
    rightBox.appendChild(payLbl); rightBox.appendChild(payGroup);

    const { box: totalBox, fin } = this._buildDiscountAndTotalBox('retail');

    const payExtraBox = document.createElement('div');
    payExtraBox.className = 'pos-cash-box';
    if (this.retailPayment === '現金') {
      const cLbl = document.createElement('label'); cLbl.className = 'field-label'; cLbl.textContent = '實收現金 (NT$) — 自動計算找零';
      const cInp = document.createElement('input');
      cInp.type = 'number'; cInp.min = '0'; cInp.id = 'pos-retail-cash-received'; cInp.className = 'input-ctrl full-width';
      cInp.placeholder = `應收 ${fin.netTotal.toLocaleString()} 元`;
      cInp.value = this.retailCashReceived !== '' ? String(this.retailCashReceived) : '';

      const changeLine = document.createElement('div');
      changeLine.style.cssText = 'margin-top:6px; font-size:13.5px; font-weight:700;';
      const updateChange = () => {
        const recNum = Number(cInp.value);
        if (cInp.value === '' || !Number.isFinite(recNum)) { changeLine.style.color = '#64748b'; changeLine.textContent = '找零金額：NT$ 0'; }
        else if (recNum >= fin.netTotal) { changeLine.style.color = '#15803d'; changeLine.textContent = `💰 應找現金：NT$ ${(recNum - fin.netTotal).toLocaleString()}`; }
        else { changeLine.style.color = '#dc2626'; changeLine.textContent = `⚠️ 尚差金額：NT$ ${(fin.netTotal - recNum).toLocaleString()}`; }
      };
      updateChange();
      cInp.addEventListener('input', () => { this.retailCashReceived = cInp.value; updateChange(); });

      const quickBills = document.createElement('div'); quickBills.className = 'pos-quick-bills';
      [{ label: '剛好', val: fin.netTotal }, { label: '$500', val: 500 }, { label: '$1,000', val: 1000 }, { label: '$2,000', val: 2000 }, { label: '$3,000', val: 3000 }].forEach(qb => {
        const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn btn-outline btn-xs'; btn.textContent = qb.label;
        btn.addEventListener('click', () => { this.retailCashReceived = String(qb.val); cInp.value = String(qb.val); updateChange(); });
        quickBills.appendChild(btn);
      });
      payExtraBox.appendChild(cLbl); payExtraBox.appendChild(cInp); payExtraBox.appendChild(quickBills); payExtraBox.appendChild(changeLine);
    } else {
      const pNoteLbl = document.createElement('label'); pNoteLbl.className = 'field-label';
      pNoteLbl.textContent = this.retailPayment === '匯款' ? '匯款後五碼 / 備註（選填）' : '刷卡末四碼 / 備註（選填）';
      const pNoteInp = document.createElement('input'); pNoteInp.type = 'text'; pNoteInp.id = 'pos-retail-pay-note'; pNoteInp.className = 'input-ctrl full-width';
      payExtraBox.appendChild(pNoteLbl); payExtraBox.appendChild(pNoteInp);
    }
    rightBox.appendChild(payExtraBox);
    rightBox.appendChild(this._buildInvoiceSection('retail'));
    rightBox.appendChild(totalBox);

    const noteInp = document.createElement('input');
    noteInp.type = 'text'; noteInp.id = 'pos-retail-note'; noteInp.className = 'input-ctrl full-width'; noteInp.style.marginBottom = '10px';
    noteInp.placeholder = '選填門市交易備註';
    rightBox.appendChild(noteInp);

    const hasExceed = this.retailCart.some(it => it.qty > it.stAvailable);
    const checkoutBtn = document.createElement('button');
    checkoutBtn.type = 'button'; checkoutBtn.id = 'btn-pos-retail-checkout';
    checkoutBtn.className = 'btn btn-success full-width';
    checkoutBtn.style.cssText = 'padding:12px; font-size:15px; font-weight:700;';
    checkoutBtn.disabled = this.retailCart.length === 0 || hasExceed;
    checkoutBtn.textContent = `✅ 門市 POS 結帳（🟩 扣門市・${this.retailPayment} ${this._fmtMoney(fin.netTotal)}）`;
    checkoutBtn.addEventListener('click', () => this.submitDirectSale('retail'));
    rightBox.appendChild(checkoutBtn);

    grid.appendChild(rightBox);
    ws.appendChild(grid);
  },

  // ================= 5. 分頁二：倉庫 POS (`tab-pos-direct`・嚴格鎖定 🟦 倉庫扣倉) =================

  _renderDirectScaffold: function() {
    const root = document.getElementById('pos-direct-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div'); head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3'); h3.textContent = '倉庫 POS（鎖定 🟦 倉庫扣倉・批價＋多層折扣）';
    const desc = document.createElement('p'); desc.className = 'card-desc';
    desc.textContent = '倉庫現場批發與直接出貨專用介面，選經銷商自動套用商品主檔對應批價，結帳即時扣除倉庫庫存。';
    titleWrap.appendChild(h3); titleWrap.appendChild(desc);

    const btnReload = document.createElement('button');
    btnReload.type = 'button'; btnReload.id = 'btn-pos-reload-direct'; btnReload.className = 'btn btn-outline';
    btnReload.textContent = '🔄 同步庫存與單據';
    btnReload.addEventListener('click', () => this.loadBootstrap());

    head.appendChild(titleWrap); head.appendChild(btnReload);
    root.appendChild(head);

    const ws = document.createElement('div');
    ws.id = 'pos-direct-workspace';
    root.appendChild(ws);
    this._renderDirectWorkspace();
  },

  _renderDirectWorkspace: function() {
    const ws = document.getElementById('pos-direct-workspace');
    if (!ws) return;
    ws.textContent = '';

    const grid = document.createElement('div');
    grid.className = 'pos-grid-2col';
    grid.appendChild(this._buildCartLeftColumn('direct'));

    const rightBox = document.createElement('div');
    rightBox.className = 'pos-checkout-panel';

    const mLbl = document.createElement('label'); mLbl.className = 'field-label';
    mLbl.textContent = '經銷商 / 批發客戶（對標商品主檔批價欄位）';
    const mSel = document.createElement('select'); mSel.className = 'input-ctrl full-width'; mSel.style.marginBottom = '8px';
    const walkinOpt = document.createElement('option'); walkinOpt.value = ''; walkinOpt.textContent = '📦 倉庫臨時批發客戶（依定價／手動折讓）';
    mSel.appendChild(walkinOpt);

    this.members.forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.member_id;
      const kLabel = m.memberType === '公司經銷' ? `統編:${m.taxId}` : `電話:${m.phone}`;
      opt.textContent = `[${m.member_id}] ${m.name}（${kLabel}｜${m.tier}・${m.priceField}）`;
      if (this.directMember && this.directMember.member_id === m.member_id) opt.selected = true;
      mSel.appendChild(opt);
    });
    mSel.addEventListener('change', () => {
      this.directMember = mSel.value ? (this.members.find(m => m.member_id === mSel.value) || null) : null;
      this._applyMemberDefaultsToCheckout('direct', this.directMember);
      this._renderDirectWorkspace();
    });
    rightBox.appendChild(mLbl); rightBox.appendChild(mSel);

    if (this.directMember) {
      const tierInfo = document.createElement('div');
      tierInfo.style.cssText = 'font-size:12px; color:#15803d; background:#f0fdf4; border:1px solid #bbf7d0; padding:6px 10px; border-radius:6px; margin-bottom:10px;';
      tierInfo.textContent = `✅ 套用【${this.directMember.tier}】底檔規則（對標主檔欄：${this.directMember.priceField}）`;
      rightBox.appendChild(tierInfo);
    }

    const spLbl = document.createElement('label'); spLbl.className = 'field-label'; spLbl.textContent = '負責倉庫人員 *';
    const spNode = this._buildSalespersonSelect('pos-direct-salesperson');
    spNode.style.marginBottom = '10px';
    rightBox.appendChild(spLbl); rightBox.appendChild(spNode);

    const payLbl = document.createElement('label'); payLbl.className = 'field-label'; payLbl.textContent = '收款方式 *';
    const payGroup = document.createElement('div'); payGroup.className = 'pos-pay-group';
    [{ v: '匯款', l: '🏦 匯款' }, { v: '現金', l: '💵 現金' }, { v: '刷卡', l: '💳 刷卡' }].forEach(pm => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pos-pay-btn' + (this.directPayment === pm.v ? ' active' : '');
      b.textContent = pm.l;
      b.addEventListener('click', () => { this.directPayment = pm.v; this._renderDirectWorkspace(); });
      payGroup.appendChild(b);
    });
    rightBox.appendChild(payLbl); rightBox.appendChild(payGroup);

    const stRow = document.createElement('div');
    stRow.style.cssText = 'display:grid; grid-template-columns:1fr 1.3fr; gap:8px; margin-top:10px;';
    const psSel = document.createElement('select'); psSel.className = 'input-ctrl';
    ['已結清', '待對帳'].forEach(st => {
      const o = document.createElement('option'); o.value = st; o.textContent = '收款：' + st;
      if (this.directPaymentStatus === st) o.selected = true;
      psSel.appendChild(o);
    });
    psSel.addEventListener('change', () => { this.directPaymentStatus = psSel.value; });

    const pNoteInp = document.createElement('input');
    pNoteInp.type = 'text'; pNoteInp.id = 'pos-direct-pay-note'; pNoteInp.className = 'input-ctrl';
    pNoteInp.placeholder = '匯款後五碼 / 卡號備註';
    stRow.appendChild(psSel); stRow.appendChild(pNoteInp);
    rightBox.appendChild(stRow);

    rightBox.appendChild(this._buildInvoiceSection('direct'));
    const { box: totalBox, fin } = this._buildDiscountAndTotalBox('direct');
    rightBox.appendChild(totalBox);

    const noteInp = document.createElement('input');
    noteInp.type = 'text'; noteInp.id = 'pos-direct-note'; noteInp.className = 'input-ctrl full-width'; noteInp.style.marginBottom = '10px';
    noteInp.placeholder = '出貨單備註（例：黑貓宅配、現場點交）';
    rightBox.appendChild(noteInp);

    const hasExceed = this.directCart.some(it => it.qty > it.whAvailable);
    const submitBtn = document.createElement('button');
    submitBtn.type = 'button'; submitBtn.id = 'btn-pos-direct-checkout';
    submitBtn.className = 'btn btn-success full-width';
    submitBtn.style.cssText = 'padding:12px; font-size:15px; font-weight:700;';
    submitBtn.disabled = this.directCart.length === 0 || hasExceed;
    submitBtn.textContent = `🚚 倉庫 POS 結帳（🟦 扣倉庫・${this.directPayment} ${this._fmtMoney(fin.netTotal)}）`;
    submitBtn.addEventListener('click', () => this.submitDirectSale('direct'));
    rightBox.appendChild(submitBtn);

    grid.appendChild(rightBox);
    ws.appendChild(grid);
  },

  submitDirectSale: async function(mode) {
    if (this.isSubmitting) return;
    const isRetail = mode === 'retail';
    const cart = isRetail ? this.retailCart : this.directCart;
    if (cart.length === 0) return;

    const location = isRetail ? '門市' : '倉庫';
    const channelLabel = isRetail ? '門市 POS' : '倉庫 POS';
    const salesPerson = this._readSalespersonValue(isRetail ? 'pos-retail-salesperson' : 'pos-direct-salesperson');
    if (!salesPerson) { alert('請選擇或填寫負責人員！'); return; }

    const invoiceType = isRetail ? this.retailInvoiceType : this.directInvoiceType;
    const invoiceTaxId = isRetail ? this.retailInvoiceTaxId : this.directInvoiceTaxId;
    const carrierType = isRetail ? this.retailCarrierType : this.directCarrierType;
    const carrierCode = isRetail ? this.retailCarrierCode : this.directCarrierCode;

    if (invoiceType === '三聯式' && invoiceTaxId && invoiceTaxId.length !== 8) {
      alert('三聯式發票統一編號必須為 8 碼數字！');
      return;
    }
    if (invoiceType === '二聯式' && carrierType === '手機條碼' && carrierCode && !/^\/[0-9A-Z.\-+]{7}$/.test(carrierCode)) {
      alert('手機條碼載具格式須為「/」開頭加上 7 碼英數符號（例如 /ABC1234）！');
      return;
    }

    const memberObj = isRetail ? this.retailMember : this.directMember;
    const paymentMethod = isRetail ? this.retailPayment : this.directPayment;
    const paymentStatus = isRetail ? '已結清' : this.directPaymentStatus;
    const discMode = isRetail ? this.retailDiscountMode : this.directDiscountMode;
    const discRate = isRetail ? this.retailDiscountRate : this.directDiscountRate;
    const discAmt = isRetail ? this.retailDiscountAmount : this.directDiscountAmount;
    const payNoteEl = document.getElementById(isRetail ? 'pos-retail-pay-note' : 'pos-direct-pay-note');
    const noteEl = document.getElementById(isRetail ? 'pos-retail-note' : 'pos-direct-note');

    const fin = this._calcFinancialSummary(cart, discMode, discRate, discAmt);
    const confirmLines = [
      `確定完成【${channelLabel}】結帳？`,
      `• 鎖定扣帳據點：${location}`,
      `• 客戶：${memberObj ? memberObj.name : (isRetail ? '門市一般客' : '倉庫批發客戶')} ｜ 經手：${salesPerson}`,
      `• 收款：${paymentMethod}（${paymentStatus}） ｜ 發票：${invoiceType}`,
      fin.discountAmount > 0 ? `• 整筆折扣：-${this._fmtMoney(fin.discountAmount)}（特價品不併用）` : '',
      `• 實收總額：${this._fmtMoney(fin.netTotal)}`
    ].filter(Boolean);
    if (!confirm(confirmLines.join('\n'))) return;

    this.isSubmitting = true;
    const btn = document.getElementById(isRetail ? 'btn-pos-retail-checkout' : 'btn-pos-direct-checkout');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 鎖定扣庫存與結帳中...'; }

    try {
      const json = await AdminCore.apiPost('createDirectSale', {
        channel: channelLabel,
        location: location,
        salesPerson: salesPerson,
        paymentMethod: paymentMethod,
        paymentStatus: paymentStatus,
        paymentNote: payNoteEl ? payNoteEl.value.trim() : '',
        note: noteEl ? noteEl.value.trim() : '',
        member_id: memberObj ? memberObj.member_id : '',
        matchKey: memberObj ? memberObj.matchKey : '',
        customerName: memberObj ? memberObj.name : (isRetail ? '門市一般客' : '倉庫批發客戶'),
        orderDiscountMode: discMode,
        orderDiscountRate: discRate / 100,
        discountAmount: discAmt,
        invoiceType: invoiceType,
        invoiceTaxId: invoiceTaxId,
        carrierType: carrierType,
        carrierCode: carrierCode,
        items: cart.map(it => ({
          productId: it.productId,
          qty: it.qty,
          baseUnitPrice: it.baseUnitPrice,
          itemDiscountRate: (it.itemDiscountRate || 100) / 100,
          unitPrice: it.unitPrice
        }))
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }

      const d = json.data || {};
      alert(
        `✅ ${channelLabel} 結帳完成！單號：${d.sale_id || ''}\n` +
        `• 出貨據點：${d.location || location}\n` +
        `• 實收金額：${this._fmtMoney(d.netTotal ?? fin.netTotal)}` +
        (d.discountAmount > 0 ? `（已折 -${this._fmtMoney(d.discountAmount)}）` : '') +
        (d.tierUpgrade ? `\n🎉 會員累計消費達標，自動升級為【${d.tierUpgrade}】！` : '')
      );

      this._resetCheckoutDraft(mode);
      await this.loadBootstrap();
    } catch (err) {
      alert('❌ 結帳失敗：' + err.message);
    } finally {
      this.isSubmitting = false;
      if (btn) btn.disabled = false;
    }
  }
};

document.addEventListener('DOMContentLoaded', () => window.AdminPos.init());
