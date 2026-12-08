/**
 * 檔案路徑：/js/admin/pos/admin-pos.js
 * 模組：POS 系統核心主控（現場散客快速收銀 ＋ 倉庫直接銷售 ＋ 動態底檔 priceMap 批價 ＋ 側邊欄紅點同步）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 所有讀寫請求一律透過 AdminCore.apiPost（POST JSON Body 驗證 Session），前端零硬編碼密鑰或試算表 ID
 * 3. 前端即時檢核可用庫存（禁負庫存結帳），後端 LockService 原子鎖定雙重驗證
 * 4. 登出時主動清空記憶體商品庫存、會員名單、訂單與購物車，防止共用裝置殘留敏感資訊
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

  // 現場散客 POS 狀態
  retailMember: null,
  retailCart: [],
  retailPayment: '現金',
  retailDiscount: 0,
  retailCashReceived: '',

  // 倉庫直接銷售狀態
  directMember: null,
  directCart: [],
  directPayment: '匯款',
  directPaymentStatus: '已結清',
  directDiscount: 0,

  init: function() {
    this._ensureStyles();
    this._renderRetailScaffold();
    this._renderDirectScaffold();

    if (window.AdminPosOrders && typeof AdminPosOrders.init === 'function') {
      AdminPosOrders.init();
    }

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-pos-retail', () => this._onTabEnter('retail'));
      AdminCore.onTabActivated('tab-pos-orders', () => this._onTabEnter('orders'));
      AdminCore.onTabActivated('tab-pos-direct', () => this._onTabEnter('direct'));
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
        if (String(AdminState.activeTabId || '').startsWith('tab-pos-')) {
          this.loadBootstrap();
        }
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

      const crmBadge = document.getElementById('nav-crm-app-badge');
      const posBadge = document.getElementById('nav-pos-alert-badge');
      const crmCnt = Number(json.data.pendingCrmApps || 0);
      const posCnt = Number(json.data.posAlertOrders || 0);

      if (crmBadge) {
        crmBadge.textContent = String(crmCnt);
        crmBadge.style.display = crmCnt > 0 ? 'inline-block' : 'none';
      }
      if (posBadge) {
        posBadge.textContent = String(posCnt);
        posBadge.style.display = posCnt > 0 ? 'inline-block' : 'none';
      }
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

    this.retailMember = null;
    this.retailCart = [];
    this.retailDiscount = 0;
    this.retailCashReceived = '';

    this.directMember = null;
    this.directCart = [];
    this.directDiscount = 0;

    if (window.AdminPosOrders && typeof AdminPosOrders.resetState === 'function') {
      AdminPosOrders.resetState();
    }
    this._renderRetailWorkspace();
    this._renderDirectWorkspace();
  },

  _onTabEnter: function(tabName) {
    if (!AdminCore.getSessionToken()) return;
    if (!this.loaded && !this.isLoading) {
      this.loadBootstrap();
    } else if (tabName === 'orders') {
      this.refreshOrdersAndSales();
    }
  },

  // ================= 0. 共用工具、動態 priceMap 批價與掃碼輸入 =================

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

  /**
   * 動態對標商品主檔底檔價格欄位（priceMap）＋ 等級折扣率 ＋ 專屬額外折扣
   */
  _resolvePriceForMember: function(prod, memberObj) {
    const retail = Number(prod ? prod.price : 0) || 0;
    if (!memberObj) return retail;

    const pField = String(memberObj.priceField || 'price').trim();
    const matchedTier = this.tierRules.find(t => t.name === memberObj.tier);
    const tierDisc = (matchedTier && Number(matchedTier.discountRate) > 0 && Number(matchedTier.discountRate) <= 1)
      ? Number(matchedTier.discountRate) : 1;
    const extraDisc = (Number(memberObj.extraDiscount) > 0 && Number(memberObj.extraDiscount) <= 1)
      ? Number(memberObj.extraDiscount) : 1;

    let base = retail;
    if (prod) {
      const mapVal = (prod.priceMap && Number(prod.priceMap[pField]) > 0) ? Number(prod.priceMap[pField]) : 0;
      if (mapVal > 0) base = mapVal;
      else if (pField === '批價A' && Number(prod.wholesaleA) > 0) base = Number(prod.wholesaleA);
      else if (pField === '批價B' && Number(prod.wholesaleB) > 0) base = Number(prod.wholesaleB);
      else if (pField === '批價C' && Number(prod.wholesaleC) > 0) base = Number(prod.wholesaleC);
      else if (pField !== 'price' && retail > 0) base = retail * tierDisc;
    }
    return Math.max(0, Math.round(base * extraDisc));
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

  _renderProductAutocomplete: function(listEl, rawQuery, memberObj, onPick) {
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
      nameEl.style.cssText = 'margin-left:8px; color:#334155;';
      nameEl.textContent = p.name;
      left.appendChild(idEl);
      left.appendChild(nameEl);

      const right = document.createElement('span');
      const unitP = this._resolvePriceForMember(p, memberObj);
      right.style.cssText = 'font-size:11.5px; white-space:nowrap; font-weight:600; color:' + (p.available > 0 ? '#15803d' : '#dc2626');
      right.textContent = `${this._fmtMoney(unitP)} ｜ 可用 ${p.available}`;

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
      .pos-grid-2col { display:grid; grid-template-columns:1.45fr 1fr; gap:16px; align-items:start; }
      @media (max-width: 1024px) { .pos-grid-2col { grid-template-columns:1fr; } }
      .pos-box { border:1px solid #e2e8f0; border-radius:8px; padding:14px; background:#ffffff; }
      .pos-checkout-panel { border:1px solid #cbd5e1; border-radius:8px; padding:16px; background:#f8fafc; }
      .pos-pay-group { display:grid; grid-template-columns:repeat(3, 1fr); gap:8px; margin-top:4px; }
      .pos-pay-btn { padding:9px 8px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#334155; font-size:13px; font-weight:700; cursor:pointer; text-align:center; }
      .pos-pay-btn.active { background:#0f172a; color:#ffffff; border-color:#0f172a; }
      .pos-cash-box { margin-top:10px; padding:10px 12px; background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; }
      .pos-quick-bills { display:flex; gap:6px; flex-wrap:wrap; margin-top:6px; }
      .pos-total-summary { margin:12px 0; padding:12px; background:#ffffff; border:1px solid #cbd5e1; border-radius:8px; }
      .pos-total-row { display:flex; justify-content:space-between; align-items:center; font-size:13px; color:#475569; margin-bottom:6px; }
      .pos-total-grand { display:flex; justify-content:space-between; align-items:center; font-size:18px; font-weight:700; color:#0f172a; padding-top:8px; border-top:1px dashed #cbd5e1; }
      .pos-ac-wrap { position:relative; flex:1; min-width:230px; }
      .pos-ac-list { position:absolute; left:0; right:0; top:100%; margin-top:4px; background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; box-shadow:0 10px 24px rgba(15,23,42,0.14); max-height:250px; overflow-y:auto; z-index:45; display:none; }
      .pos-ac-list.open { display:block; }
      .pos-ac-item { display:flex; justify-content:space-between; align-items:center; gap:8px; padding:8px 12px; border-bottom:1px solid #f1f5f9; cursor:pointer; font-size:12.5px; }
      .pos-ac-item:hover { background:#eff6ff; }
      .pos-subtabs { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:14px; border-bottom:1px solid #e2e8f0; padding-bottom:10px; }
      .pos-subtab-btn { padding:7px 14px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#334155; font-size:13px; font-weight:600; cursor:pointer; }
      .pos-subtab-btn.active { background:#0f172a; color:#ffffff; border-color:#0f172a; }
      .pos-order-card { border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; margin-bottom:12px; background:#ffffff; }
      .pos-order-card.is-alert { border-color:#fca5a5; background:#fef2f2; }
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
      this._refreshCartAvailableStocks(this.retailCart);
      this._refreshCartAvailableStocks(this.directCart);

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

  _refreshCartAvailableStocks: function(cartList) {
    (cartList || []).forEach(item => {
      const prod = this.productsByNormId[item.normId];
      if (prod) {
        item.available = Number(prod.available || 0);
        if (item.qty > item.available && item.available > 0) item.qty = item.available;
      }
    });
  },

  _setReloadBusy: function(busy) {
    ['btn-pos-reload-retail', 'btn-pos-reload-orders', 'btn-pos-reload-direct'].forEach(id => {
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

  _addProductToPosCart: function(targetCart, prod, memberObj, onDone) {
    const avail = Number(prod.available || 0);
    if (avail <= 0) {
      if (window.ScannerEngine) ScannerEngine.feedback('error');
      alert(`🚨 庫存不足阻擋！商品 [${prod.id}] ${prod.name} 可用庫存為 0 件，不可負庫存結帳！`);
      return;
    }

    const existing = targetCart.find(i => i.normId === prod.normId);
    if (existing) {
      if (existing.qty + 1 > avail) {
        if (window.ScannerEngine) ScannerEngine.feedback('error');
        alert(`⚠️ 已達可用庫存上限！商品 [${prod.id}] 僅剩 ${avail} 件。`);
        return;
      }
      existing.qty += 1;
      existing.available = avail;
    } else {
      targetCart.unshift({
        productId: prod.id,
        normId: prod.normId,
        name: prod.name,
        retailPrice: Number(prod.price || 0),
        unitPrice: this._resolvePriceForMember(prod, memberObj),
        qty: 1,
        available: avail
      });
    }

    if (window.ScannerEngine) ScannerEngine.feedback('ok');
    if (typeof onDone === 'function') onDone();
  },

  // ================= 2. 現場散客 POS 與倉庫直接銷售共用購物籃建構 =================

  _buildCartLeftColumn: function(mode) {
    const isRetail = mode === 'retail';
    const cart = isRetail ? this.retailCart : this.directCart;
    const memberObj = isRetail ? this.retailMember : this.directMember;
    const inputId = isRetail ? 'pos-retail-scan-input' : 'pos-direct-scan-input';
    const rerender = () => isRetail ? this._renderRetailWorkspace() : this._renderDirectWorkspace();

    const leftBox = document.createElement('div');
    leftBox.className = 'pos-box';

    const scanBar = document.createElement('div');
    scanBar.className = 'toolbar-group';
    scanBar.style.cssText = 'margin-bottom:12px; gap:8px; align-items:flex-start; flex-wrap:wrap;';

    const acWrap = document.createElement('div');
    acWrap.className = 'pos-ac-wrap';
    const scanInp = document.createElement('input');
    scanInp.type = 'text';
    scanInp.id = inputId;
    scanInp.className = 'input-ctrl full-width';
    scanInp.placeholder = isRetail
      ? '📷 刷入商品 QR Code（連刷自動 +1）或輸入編號／品名...'
      : '📷 刷入出貨商品 QR Code 或輸入編號／品名加入...';
    const acList = document.createElement('div');
    acList.className = 'pos-ac-list';
    acWrap.appendChild(scanInp);
    acWrap.appendChild(acList);

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-outline';
    clearBtn.textContent = isRetail ? '🧹 清空籃子' : '🧹 清空清單';
    clearBtn.disabled = cart.length === 0;
    clearBtn.addEventListener('click', () => {
      if (isRetail) { this.retailCart = []; this.retailDiscount = 0; this.retailCashReceived = ''; }
      else { this.directCart = []; this.directDiscount = 0; }
      rerender();
    });

    const addAndRefocus = prod => {
      scanInp.value = '';
      acList.classList.remove('open');
      this._addProductToPosCart(cart, prod, memberObj, () => {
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
      val => this._renderProductAutocomplete(acList, val, memberObj, addAndRefocus)
    );

    scanBar.appendChild(acWrap);
    scanBar.appendChild(clearBtn);
    leftBox.appendChild(scanBar);

    const tWrap = document.createElement('div');
    tWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號 / 品名', '可用庫存', isRetail ? '結帳單價(可調)' : '對標批價(可調)', '數量', '小計', '刪'].forEach(txt => {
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
      td.colSpan = 6;
      td.className = 'empty-cell';
      td.textContent = isRetail
        ? '收銀籃目前為空，請刷入商品 QR Code 或輸入關鍵字加入'
        : '尚未加入出貨商品（請先於右側選擇經銷商，再刷入商品 QR Code）';
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      cart.forEach((item, idx) => {
        const tr = document.createElement('tr');

        const tdProd = document.createElement('td');
        const idEl = document.createElement('strong');
        idEl.textContent = item.productId;
        const nameEl = document.createElement('div');
        nameEl.style.cssText = 'font-size:12px; color:#475569;';
        nameEl.textContent = item.name;
        tdProd.appendChild(idEl);
        tdProd.appendChild(nameEl);

        const tdAvail = document.createElement('td');
        tdAvail.textContent = `${item.available} 件`;

        const tdPrice = document.createElement('td');
        const pInp = document.createElement('input');
        pInp.type = 'number';
        pInp.min = '0';
        pInp.className = 'input-ctrl';
        pInp.style.width = '84px';
        pInp.value = String(item.unitPrice);
        pInp.addEventListener('change', () => {
          item.unitPrice = Math.max(0, Number(pInp.value) || 0);
          rerender();
        });
        tdPrice.appendChild(pInp);

        const tdQty = document.createElement('td');
        const qInp = document.createElement('input');
        qInp.type = 'number';
        qInp.min = '1';
        qInp.max = String(Math.max(1, item.available));
        qInp.className = 'input-ctrl';
        qInp.style.width = '66px';
        qInp.value = String(item.qty);
        qInp.addEventListener('change', () => {
          const want = Math.max(1, Math.floor(Number(qInp.value) || 1));
          if (want > item.available) {
            alert(`⚠️ 商品 [${item.productId}] 可用庫存僅剩 ${item.available} 件！`);
            item.qty = Math.max(1, item.available);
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

        tr.appendChild(tdProd);
        tr.appendChild(tdAvail);
        tr.appendChild(tdPrice);
        tr.appendChild(tdQty);
        tr.appendChild(tdSub);
        tr.appendChild(tdDel);
        tbody.appendChild(tr);
      });
    }

    tbl.appendChild(tbody);
    tWrap.appendChild(tbl);
    leftBox.appendChild(tWrap);
    return leftBox;
  },

  // ================= 3. 分頁一：現場散客 POS (`tab-pos-retail`) =================

  _renderRetailScaffold: function() {
    const root = document.getElementById('pos-retail-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '現場散客 POS 快速收銀（不限會員身分・即時扣實體庫存）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '支援 2D 掃描器連刷 QR Code（自動轉大寫英數）、散客結帳或帶入會員底檔批價、銷售人員歸屬與現金即時找零。';
    titleWrap.appendChild(h3);
    titleWrap.appendChild(desc);

    const btnReload = document.createElement('button');
    btnReload.type = 'button';
    btnReload.id = 'btn-pos-reload-retail';
    btnReload.className = 'btn btn-outline';
    btnReload.textContent = '🔄 同步庫存與單據';
    btnReload.addEventListener('click', () => this.loadBootstrap());

    head.appendChild(titleWrap);
    head.appendChild(btnReload);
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
    custLbl.textContent = '客戶身分（預設散客・選會員自動對標主檔批價欄）';
    const custSel = document.createElement('select');
    custSel.className = 'input-ctrl full-width';
    custSel.style.marginBottom = '10px';
    const walkinOpt = document.createElement('option');
    walkinOpt.value = '';
    walkinOpt.textContent = '🚶 現場散客（免會員・依零售定價）';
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
      this.retailCart.forEach(item => {
        const prod = this.productsByNormId[item.normId];
        if (prod) item.unitPrice = this._resolvePriceForMember(prod, this.retailMember);
      });
      this._renderRetailWorkspace();
    });
    rightBox.appendChild(custLbl);
    rightBox.appendChild(custSel);

    const spLbl = document.createElement('label');
    spLbl.className = 'field-label';
    spLbl.textContent = '負責銷售人員 *';
    const spNode = this._buildSalespersonSelect('pos-retail-salesperson');
    spNode.style.marginBottom = '10px';
    rightBox.appendChild(spLbl);
    rightBox.appendChild(spNode);

    const payLbl = document.createElement('label');
    payLbl.className = 'field-label';
    payLbl.textContent = '收款方式 *';
    const payGroup = document.createElement('div');
    payGroup.className = 'pos-pay-group';
    [{ v: '現金', l: '💵 現金' }, { v: '匯款', l: '🏦 匯款' }, { v: '刷卡', l: '💳 刷卡' }].forEach(pm => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pos-pay-btn' + (this.retailPayment === pm.v ? ' active' : '');
      b.textContent = pm.l;
      b.addEventListener('click', () => { this.retailPayment = pm.v; this._renderRetailWorkspace(); });
      payGroup.appendChild(b);
    });
    rightBox.appendChild(payLbl);
    rightBox.appendChild(payGroup);

    const grossTotal = this.retailCart.reduce((s, it) => s + Math.round(it.unitPrice * it.qty), 0);
    const safeDisc = Math.min(grossTotal, Math.max(0, Number(this.retailDiscount) || 0));
    const netTotal = Math.max(0, grossTotal - safeDisc);

    const payExtraBox = document.createElement('div');
    payExtraBox.className = 'pos-cash-box';
    if (this.retailPayment === '現金') {
      const cLbl = document.createElement('label');
      cLbl.className = 'field-label';
      cLbl.textContent = '實收現金 (NT$) — 自動計算找零';
      const cInp = document.createElement('input');
      cInp.type = 'number';
      cInp.min = '0';
      cInp.id = 'pos-retail-cash-received';
      cInp.className = 'input-ctrl full-width';
      cInp.placeholder = `應收 ${netTotal.toLocaleString()} 元`;
      cInp.value = this.retailCashReceived !== '' ? String(this.retailCashReceived) : '';

      const changeLine = document.createElement('div');
      changeLine.style.cssText = 'margin-top:8px; font-size:14px; font-weight:700;';
      const updateChange = () => {
        const recNum = Number(cInp.value);
        if (cInp.value === '' || !Number.isFinite(recNum)) { changeLine.style.color = '#64748b'; changeLine.textContent = '找零金額：NT$ 0'; }
        else if (recNum >= netTotal) { changeLine.style.color = '#15803d'; changeLine.textContent = `💰 應找現金：NT$ ${(recNum - netTotal).toLocaleString()}`; }
        else { changeLine.style.color = '#dc2626'; changeLine.textContent = `⚠️ 尚差金額：NT$ ${(netTotal - recNum).toLocaleString()}`; }
      };
      updateChange();
      cInp.addEventListener('input', () => { this.retailCashReceived = cInp.value; updateChange(); });

      const quickBills = document.createElement('div');
      quickBills.className = 'pos-quick-bills';
      [{ label: '剛好', val: netTotal }, { label: '$500', val: 500 }, { label: '$1,000', val: 1000 }, { label: '$2,000', val: 2000 }, { label: '$3,000', val: 3000 }].forEach(qb => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-outline btn-xs';
        btn.textContent = qb.label;
        btn.addEventListener('click', () => { this.retailCashReceived = String(qb.val); cInp.value = String(qb.val); updateChange(); });
        quickBills.appendChild(btn);
      });
      payExtraBox.appendChild(cLbl); payExtraBox.appendChild(cInp); payExtraBox.appendChild(quickBills); payExtraBox.appendChild(changeLine);
    } else {
      const pNoteLbl = document.createElement('label');
      pNoteLbl.className = 'field-label';
      pNoteLbl.textContent = this.retailPayment === '匯款' ? '匯款後五碼 / 備註（選填）' : '刷卡末四碼 / 備註（選填）';
      const pNoteInp = document.createElement('input');
      pNoteInp.type = 'text';
      pNoteInp.id = 'pos-retail-pay-note';
      pNoteInp.className = 'input-ctrl full-width';
      payExtraBox.appendChild(pNoteLbl); payExtraBox.appendChild(pNoteInp);
    }
    rightBox.appendChild(payExtraBox);

    rightBox.appendChild(this._buildTotalSummaryBox('retail', grossTotal, safeDisc, netTotal));

    const noteInp = document.createElement('input');
    noteInp.type = 'text';
    noteInp.id = 'pos-retail-note';
    noteInp.className = 'input-ctrl full-width';
    noteInp.style.marginBottom = '10px';
    noteInp.placeholder = '選填交易備註';
    rightBox.appendChild(noteInp);

    const checkoutBtn = document.createElement('button');
    checkoutBtn.type = 'button';
    checkoutBtn.id = 'btn-pos-retail-checkout';
    checkoutBtn.className = 'btn btn-success full-width';
    checkoutBtn.style.cssText = 'padding:12px; font-size:15px; font-weight:700;';
    checkoutBtn.disabled = this.retailCart.length === 0;
    checkoutBtn.textContent = `✅ 確認結帳（${this.retailPayment} ${this._fmtMoney(netTotal)}）`;
    checkoutBtn.addEventListener('click', () => this.submitDirectSale('retail'));
    rightBox.appendChild(checkoutBtn);

    grid.appendChild(rightBox);
    ws.appendChild(grid);
  },

  // ================= 4. 分頁三：倉庫直接銷售出貨 (`tab-pos-direct`) =================

  _renderDirectScaffold: function() {
    const root = document.getElementById('pos-direct-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '倉庫直接銷售（下單即出貨・直接扣實體庫存）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '依公司 8 碼統編或個人電話自動套用商品主檔對應批價欄位（保留單品與整單折讓），結帳即時扣庫存。';
    titleWrap.appendChild(h3);
    titleWrap.appendChild(desc);

    const btnReload = document.createElement('button');
    btnReload.type = 'button';
    btnReload.id = 'btn-pos-reload-direct';
    btnReload.className = 'btn btn-outline';
    btnReload.textContent = '🔄 同步庫存與單據';
    btnReload.addEventListener('click', () => this.loadBootstrap());

    head.appendChild(titleWrap);
    head.appendChild(btnReload);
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

    const mLbl = document.createElement('label');
    mLbl.className = 'field-label';
    mLbl.textContent = '經銷商 / 批發客戶（對標商品主檔批價欄位）';
    const mSel = document.createElement('select');
    mSel.className = 'input-ctrl full-width';
    mSel.style.marginBottom = '8px';
    const walkinOpt = document.createElement('option');
    walkinOpt.value = '';
    walkinOpt.textContent = '📦 倉庫臨時批發客戶（依定價／手動折讓）';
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
      this.directCart.forEach(item => {
        const prod = this.productsByNormId[item.normId];
        if (prod) item.unitPrice = this._resolvePriceForMember(prod, this.directMember);
      });
      this._renderDirectWorkspace();
    });
    rightBox.appendChild(mLbl);
    rightBox.appendChild(mSel);

    if (this.directMember) {
      const tierInfo = document.createElement('div');
      tierInfo.style.cssText = 'font-size:12px; color:#15803d; background:#f0fdf4; border:1px solid #bbf7d0; padding:6px 10px; border-radius:6px; margin-bottom:10px;';
      tierInfo.textContent = `✅ 已套用【${this.directMember.tier}】底檔規則（對標主檔欄：${this.directMember.priceField}）`;
      rightBox.appendChild(tierInfo);
    }

    const spLbl = document.createElement('label');
    spLbl.className = 'field-label';
    spLbl.textContent = '負責銷售人員 *';
    const spNode = this._buildSalespersonSelect('pos-direct-salesperson');
    spNode.style.marginBottom = '10px';
    rightBox.appendChild(spLbl);
    rightBox.appendChild(spNode);

    const payLbl = document.createElement('label');
    payLbl.className = 'field-label';
    payLbl.textContent = '收款方式 *';
    const payGroup = document.createElement('div');
    payGroup.className = 'pos-pay-group';
    [{ v: '匯款', l: '🏦 匯款' }, { v: '現金', l: '💵 現金' }, { v: '刷卡', l: '💳 刷卡' }].forEach(pm => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pos-pay-btn' + (this.directPayment === pm.v ? ' active' : '');
      b.textContent = pm.l;
      b.addEventListener('click', () => { this.directPayment = pm.v; this._renderDirectWorkspace(); });
      payGroup.appendChild(b);
    });
    rightBox.appendChild(payLbl);
    rightBox.appendChild(payGroup);

    const stRow = document.createElement('div');
    stRow.style.cssText = 'display:grid; grid-template-columns:1fr 1.3fr; gap:8px; margin-top:10px;';
    const psSel = document.createElement('select');
    psSel.className = 'input-ctrl';
    ['已結清', '待對帳'].forEach(st => {
      const o = document.createElement('option');
      o.value = st;
      o.textContent = '收款狀態：' + st;
      if (this.directPaymentStatus === st) o.selected = true;
      psSel.appendChild(o);
    });
    psSel.addEventListener('change', () => { this.directPaymentStatus = psSel.value; });

    const pNoteInp = document.createElement('input');
    pNoteInp.type = 'text';
    pNoteInp.id = 'pos-direct-pay-note';
    pNoteInp.className = 'input-ctrl';
    pNoteInp.placeholder = '匯款後五碼 / 卡號備註';
    stRow.appendChild(psSel);
    stRow.appendChild(pNoteInp);
    rightBox.appendChild(stRow);

    const grossTotal = this.directCart.reduce((s, it) => s + Math.round(it.unitPrice * it.qty), 0);
    const safeDisc = Math.min(grossTotal, Math.max(0, Number(this.directDiscount) || 0));
    const netTotal = Math.max(0, grossTotal - safeDisc);
    rightBox.appendChild(this._buildTotalSummaryBox('direct', grossTotal, safeDisc, netTotal));

    const noteInp = document.createElement('input');
    noteInp.type = 'text';
    noteInp.id = 'pos-direct-note';
    noteInp.className = 'input-ctrl full-width';
    noteInp.style.marginBottom = '10px';
    noteInp.placeholder = '出貨單備註（例：黑貓宅配、現場點交）';
    rightBox.appendChild(noteInp);

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.id = 'btn-pos-direct-checkout';
    submitBtn.className = 'btn btn-success full-width';
    submitBtn.style.cssText = 'padding:12px; font-size:15px; font-weight:700;';
    submitBtn.disabled = this.directCart.length === 0;
    submitBtn.textContent = `🚚 確認直接銷售出貨（${this.directPayment} ${this._fmtMoney(netTotal)}）`;
    submitBtn.addEventListener('click', () => this.submitDirectSale('direct'));
    rightBox.appendChild(submitBtn);

    grid.appendChild(rightBox);
    ws.appendChild(grid);
  },

  _buildTotalSummaryBox: function(mode, grossTotal, safeDisc, netTotal) {
    const isRetail = mode === 'retail';
    const cart = isRetail ? this.retailCart : this.directCart;
    const summaryBox = document.createElement('div');
    summaryBox.className = 'pos-total-summary';

    const rowGross = document.createElement('div');
    rowGross.className = 'pos-total-row';
    const gL = document.createElement('span');
    gL.textContent = `商品小計（共 ${cart.reduce((s, i) => s + i.qty, 0)} 件）`;
    const gR = document.createElement('span');
    gR.textContent = this._fmtMoney(grossTotal);
    rowGross.appendChild(gL); rowGross.appendChild(gR);

    const rowDisc = document.createElement('div');
    rowDisc.className = 'pos-total-row';
    const dL = document.createElement('span');
    dL.textContent = '整單折讓金額 (NT$)';
    const dInp = document.createElement('input');
    dInp.type = 'number';
    dInp.min = '0';
    dInp.className = 'input-ctrl';
    dInp.style.cssText = 'width:100px; text-align:right; padding:4px 8px;';
    dInp.value = String(safeDisc);
    dInp.addEventListener('change', () => {
      const val = Math.max(0, Math.round(Number(dInp.value) || 0));
      if (isRetail) { this.retailDiscount = val; this._renderRetailWorkspace(); }
      else { this.directDiscount = val; this._renderDirectWorkspace(); }
    });
    rowDisc.appendChild(dL); rowDisc.appendChild(dInp);

    const rowGrand = document.createElement('div');
    rowGrand.className = 'pos-total-grand';
    const grL = document.createElement('span');
    grL.textContent = isRetail ? '實收總金額' : '直接銷售實收總額';
    const grR = document.createElement('span');
    grR.style.color = '#15803d';
    grR.textContent = this._fmtMoney(netTotal);
    rowGrand.appendChild(grL); rowGrand.appendChild(grR);

    summaryBox.appendChild(rowGross); summaryBox.appendChild(rowDisc); summaryBox.appendChild(rowGrand);
    return summaryBox;
  },

  submitDirectSale: async function(mode) {
    if (this.isSubmitting) return;
    const isRetail = mode === 'retail';
    const cart = isRetail ? this.retailCart : this.directCart;
    if (cart.length === 0) return;

    const salesPerson = this._readSalespersonValue(isRetail ? 'pos-retail-salesperson' : 'pos-direct-salesperson');
    if (!salesPerson) { alert('請選擇或填寫負責「銷售人員」！'); return; }

    const memberObj = isRetail ? this.retailMember : this.directMember;
    const paymentMethod = isRetail ? this.retailPayment : this.directPayment;
    const paymentStatus = isRetail ? '已結清' : this.directPaymentStatus;
    const payNoteEl = document.getElementById(isRetail ? 'pos-retail-pay-note' : 'pos-direct-pay-note');
    const noteEl = document.getElementById(isRetail ? 'pos-retail-note' : 'pos-direct-note');
    const discountAmount = isRetail ? this.retailDiscount : this.directDiscount;
    const grossTotal = cart.reduce((s, it) => s + Math.round(it.unitPrice * it.qty), 0);
    const netTotal = Math.max(0, grossTotal - Math.min(grossTotal, Number(discountAmount) || 0));

    if (!confirm(`確定完成【${isRetail ? '現場散客 POS' : '倉庫直接銷售'}】結帳？\n• 客戶：${memberObj ? memberObj.name : '現場客戶'}\n• 銷售：${salesPerson}｜收款：${paymentMethod}\n• 實收：${this._fmtMoney(netTotal)}`)) return;

    this.isSubmitting = true;
    const btn = document.getElementById(isRetail ? 'btn-pos-retail-checkout' : 'btn-pos-direct-checkout');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 扣庫存結帳中...'; }

    try {
      const json = await AdminCore.apiPost('createDirectSale', {
        channel: isRetail ? '現場散客' : '倉庫直接銷售',
        salesPerson: salesPerson,
        paymentMethod: paymentMethod,
        paymentStatus: paymentStatus,
        paymentNote: payNoteEl ? payNoteEl.value.trim() : '',
        note: noteEl ? noteEl.value.trim() : '',
        member_id: memberObj ? memberObj.member_id : '',
        matchKey: memberObj ? memberObj.matchKey : '',
        customerName: memberObj ? memberObj.name : (isRetail ? '現場散客' : '倉庫批發客戶'),
        discountAmount: discountAmount,
        items: cart.map(it => ({ productId: it.productId, qty: it.qty, unitPrice: it.unitPrice }))
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }

      const d = json.data || {};
      alert(`✅ 結帳完成！單號：${d.sale_id || ''}\n• 實收：${this._fmtMoney(d.netTotal || netTotal)}${d.tierUpgrade ? `\n🎉 會員自動升級為【${d.tierUpgrade}】！` : ''}`);

      if (isRetail) { this.retailCart = []; this.retailDiscount = 0; this.retailCashReceived = ''; }
      else { this.directCart = []; this.directDiscount = 0; }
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
