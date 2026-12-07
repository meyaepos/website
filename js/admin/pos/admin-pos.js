/**
 * 檔案路徑：/js/admin/pos/admin-pos.js
 * 模組：POS 系統前端引擎（現場散客快速收銀 ＋ 倉庫訂單與庫存警戒區 ＋ 訂單轉銷售 ＋ 倉庫直接銷售出貨）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 所有讀寫請求一律透過 AdminCore.apiPost（POST JSON Body 驗證 Session），前端零硬編碼密鑰或資料庫 ID
 * 3. 嚴格防負庫存前端預檢（數量不可超過可用庫存），並於後端 LockService 原子鎖定雙重驗證
 * 4. 登出時主動清空記憶體商品庫存、客戶資料、訂單與結帳購物車，防止共用裝置殘留敏感資訊
 */
window.AdminPos = {
  loaded: false,
  isLoading: false,
  isSubmitting: false,

  products: [],
  productsByNormId: {},
  members: [],
  tierRules: [],
  salespeople: [],
  orders: [],
  sales: [],
  kpis: null,

  // 1. 現場散客 POS 狀態
  retailMember: null,
  retailCart: [], // [{ productId, normId, name, retailPrice, unitPrice, qty, available }]
  retailPayment: '現金',
  retailDiscount: 0,
  retailCashReceived: '',

  // 2. 倉庫訂單與銷售單稽核狀態
  ordersSubTab: 'orders', // 'orders' | 'sales'
  orderStatusFilter: 'OPEN_ALL', // 'OPEN_ALL' | 'ALERT_ONLY' | '待備貨' | '已轉銷售' | '已取消' | 'ALL'
  orderSearch: '',
  saleChannelFilter: 'ALL',
  salePaymentFilter: 'ALL',
  saleSearch: '',
  convertingOrder: null,
  adjustingOrder: null,
  adjustingDraftItems: [],

  // 3. 倉庫直接銷售狀態
  directMember: null,
  directCart: [],
  directPayment: '匯款',
  directPaymentStatus: '已結清',
  directDiscount: 0,

  init: function() {
    this._ensureStyles();
    this._renderRetailScaffold();
    this._renderOrdersScaffold();
    this._renderDirectScaffold();
    this._ensureModals();

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-pos-retail', () => this._onTabEnter('retail'));
      AdminCore.onTabActivated('tab-pos-orders', () => this._onTabEnter('orders'));
      AdminCore.onTabActivated('tab-pos-direct', () => this._onTabEnter('direct'));
    }

    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', () => this.resetMemoryState());
    }
    const reloadBtn = document.getElementById('btn-reload');
    if (reloadBtn) {
      reloadBtn.addEventListener('click', () => {
        this.loaded = false;
        if (String(AdminState.activeTabId || '').startsWith('tab-pos-')) {
          this.loadBootstrap();
        }
      });
    }
  },

  resetMemoryState: function() {
    this.loaded = false;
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

    this.convertingOrder = null;
    this.adjustingOrder = null;
    this.adjustingDraftItems = [];

    this._closeAllModals();
    this._renderRetailWorkspace();
    this._renderOrdersTable();
    this._renderSalesTable();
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

  // ================= 0. 共用工具、批價計算與掃碼輸入 =================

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

  _resolvePriceForMember: function(prod, memberObj) {
    const retail = Number(prod ? prod.price : 0) || 0;
    if (!memberObj) return retail;

    const pField = String(memberObj.priceField || 'price').trim();
    const matchedTier = this.tierRules.find(t => t.name === memberObj.tier);
    const tierDisc = (matchedTier && Number(matchedTier.discountRate) > 0 && Number(matchedTier.discountRate) <= 1)
      ? Number(matchedTier.discountRate)
      : 1;
    const extraDisc = (Number(memberObj.extraDiscount) > 0 && Number(memberObj.extraDiscount) <= 1)
      ? Number(memberObj.extraDiscount)
      : 1;

    let base = retail;
    if (pField === '批價A' && Number(prod.wholesaleA) > 0) base = Number(prod.wholesaleA);
    else if (pField === '批價B' && Number(prod.wholesaleB) > 0) base = Number(prod.wholesaleB);
    else if (pField === '批價C' && Number(prod.wholesaleC) > 0) base = Number(prod.wholesaleC);
    else if (pField !== 'price' && retail > 0) base = retail * tierDisc;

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
        if (resolved && typeof onEnterCode === 'function') {
          onEnterCode(resolved, isFastScan);
        }
        return;
      }

      if (delta > 110) {
        burstBuffer = '';
        fastStreak = 0;
      }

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

    if (matches.length === 0) {
      listEl.classList.remove('open');
      return;
    }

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
      this._renderOrdersKpisAndAlert();
      this._renderOrdersTable();
      this._renderSalesTable();
      this._renderDirectWorkspace();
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
      this._renderOrdersKpisAndAlert();
      this._renderOrdersTable();
      this._renderSalesTable();
    } catch (err) {
      console.error('[AdminPos] 同步訂單與銷售單失敗:', err);
    }
  },

  _refreshCartAvailableStocks: function(cartList) {
    (cartList || []).forEach(item => {
      const prod = this.productsByNormId[item.normId];
      if (prod) {
        item.available = Number(prod.available || 0);
        if (item.qty > item.available && item.available > 0) {
          item.qty = item.available;
        }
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
      .replace(/^👤\s*/, '')
      .replace(/\s*\[.*\]$/, '')
      .trim();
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
      if (sel.value === '__CUSTOM__') {
        customInp.style.display = 'block';
        customInp.focus();
      } else {
        customInp.style.display = 'none';
      }
    });

    wrap.appendChild(sel);
    wrap.appendChild(customInp);
    return wrap;
  },

  _readSalespersonValue: function(baseId) {
    const sel = document.getElementById(baseId);
    const customInp = document.getElementById(baseId + '-custom');
    if (!sel) return '';
    if (sel.value === '__CUSTOM__' || !sel.value) {
      return customInp ? customInp.value.trim() : '';
    }
    return sel.value.trim();
  },

  // ================= 2. 分頁一：現場散客 POS 快速收銀 (`tab-pos-retail`) =================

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
    desc.textContent = '支援 2D 掃描器連刷 QR Code（自動轉大寫英數）、散客直接結帳或報電話／統編帶入會員折扣、銷售人員歸屬與現金即時找零。';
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

    const bodyWrap = document.createElement('div');
    bodyWrap.id = 'pos-retail-workspace';
    root.appendChild(bodyWrap);
    this._renderRetailWorkspace();
  },

  _addProductToPosCart: function(targetCart, prod, memberObj, onDone) {
    const avail = Number(prod.available || 0);
    if (avail <= 0) {
      if (window.ScannerEngine) ScannerEngine.feedback('error');
      alert(`🚨 庫存不足阻擋！商品 [${prod.id}] ${prod.name} 目前可用庫存為 0 件（實體 ${prod.physical} / 預扣 ${prod.reserved}），不可負庫存結帳！`);
      return;
    }

    const existing = targetCart.find(i => i.normId === prod.normId);
    if (existing) {
      if (existing.qty + 1 > avail) {
        if (window.ScannerEngine) ScannerEngine.feedback('error');
        alert(`⚠️ 已達可用庫存上限！商品 [${prod.id}] 目前可用庫存僅剩 ${avail} 件，無法再增加。`);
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

  _renderRetailWorkspace: function() {
    const ws = document.getElementById('pos-retail-workspace');
    if (!ws) return;
    ws.textContent = '';

    const grid = document.createElement('div');
    grid.className = 'pos-grid-2col';

    // 左欄：掃碼加入與收銀購物籃
    const leftBox = document.createElement('div');
    leftBox.className = 'pos-box';

    const scanBar = document.createElement('div');
    scanBar.className = 'toolbar-group';
    scanBar.style.cssText = 'margin-bottom:12px; gap:8px; align-items:flex-start; flex-wrap:wrap;';

    const acWrap = document.createElement('div');
    acWrap.className = 'pos-ac-wrap';
    const scanInp = document.createElement('input');
    scanInp.type = 'text';
    scanInp.id = 'pos-retail-scan-input';
    scanInp.className = 'input-ctrl full-width';
    scanInp.placeholder = '📷 刷入商品 QR Code（連刷自動 +1）或輸入編號／品名...';
    const acList = document.createElement('div');
    acList.id = 'pos-retail-ac-list';
    acList.className = 'pos-ac-list';
    acWrap.appendChild(scanInp);
    acWrap.appendChild(acList);

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-outline';
    clearBtn.textContent = '🧹 清空籃子';
    clearBtn.disabled = this.retailCart.length === 0;
    clearBtn.addEventListener('click', () => {
      this.retailCart = [];
      this.retailDiscount = 0;
      this.retailCashReceived = '';
      this._renderRetailWorkspace();
    });

    this._bindHybridScanInput(
      scanInp,
      rawVal => {
        const hit = this._findProduct(rawVal) || (this._searchProducts(rawVal, 2)[0] || null);
        if (!hit) {
          if (window.ScannerEngine) ScannerEngine.feedback('error');
          alert(`查無商品「${rawVal}」`);
          return;
        }
        scanInp.value = '';
        acList.classList.remove('open');
        this._addProductToPosCart(this.retailCart, hit, this.retailMember, () => {
          this._renderRetailWorkspace();
          const nextInp = document.getElementById('pos-retail-scan-input');
          if (nextInp) nextInp.focus();
        });
      },
      val => {
        this._renderProductAutocomplete(acList, val, this.retailMember, prod => {
          scanInp.value = '';
          acList.classList.remove('open');
          this._addProductToPosCart(this.retailCart, prod, this.retailMember, () => {
            this._renderRetailWorkspace();
            const nextInp = document.getElementById('pos-retail-scan-input');
            if (nextInp) nextInp.focus();
          });
        });
      }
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
    ['商品編號 / 品名', '可用庫存', '結帳單價(可調)', '數量', '小計', '刪'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    if (this.retailCart.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'empty-cell';
      td.textContent = '收銀籃目前為空，請使用掃描器刷入商品 QR Code 或輸入關鍵字加入';
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      this.retailCart.forEach((item, idx) => {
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
          this._renderRetailWorkspace();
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
            alert(`⚠️ 商品 [${item.productId}] 可用庫存僅剩 ${item.available} 件，不可超過！`);
            item.qty = Math.max(1, item.available);
          } else {
            item.qty = want;
          }
          this._renderRetailWorkspace();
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
        rmBtn.addEventListener('click', () => {
          this.retailCart.splice(idx, 1);
          this._renderRetailWorkspace();
        });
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

    // 右欄：散客／會員切換 ＋ 銷售人員 ＋ 三種收款與找零
    const rightBox = document.createElement('div');
    rightBox.className = 'pos-checkout-panel';

    // 1. 客戶身分（預設散客，可選會員帶入等級折扣）
    const custLbl = document.createElement('label');
    custLbl.className = 'field-label';
    custLbl.textContent = '客戶身分（預設現場散客・可選會員自動套用等級批價）';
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
      opt.textContent = `[${m.member_id}] ${m.name}（${kLabel}｜${m.tier}）`;
      if (this.retailMember && this.retailMember.member_id === m.member_id) opt.selected = true;
      custSel.appendChild(opt);
    });

    custSel.addEventListener('change', () => {
      const mid = custSel.value;
      this.retailMember = mid ? (this.members.find(m => m.member_id === mid) || null) : null;
      this.retailCart.forEach(item => {
        const prod = this.productsByNormId[item.normId];
        if (prod) item.unitPrice = this._resolvePriceForMember(prod, this.retailMember);
      });
      this._renderRetailWorkspace();
    });

    rightBox.appendChild(custLbl);
    rightBox.appendChild(custSel);

    // 2. 銷售人員
    const spLbl = document.createElement('label');
    spLbl.className = 'field-label';
    spLbl.textContent = '負責銷售人員 *';
    const spNode = this._buildSalespersonSelect('pos-retail-salesperson');
    spNode.style.marginBottom = '10px';
    rightBox.appendChild(spLbl);
    rightBox.appendChild(spNode);

    // 3. 收款方式切換（現金 / 匯款 / 刷卡）
    const payLbl = document.createElement('label');
    payLbl.className = 'field-label';
    payLbl.textContent = '收款方式 *';
    const payGroup = document.createElement('div');
    payGroup.className = 'pos-pay-group';

    [
      { v: '現金', l: '💵 現金' },
      { v: '匯款', l: '🏦 匯款' },
      { v: '刷卡', l: '💳 刷卡' }
    ].forEach(pm => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pos-pay-btn' + (this.retailPayment === pm.v ? ' active' : '');
      b.textContent = pm.l;
      b.addEventListener('click', () => {
        this.retailPayment = pm.v;
        this._renderRetailWorkspace();
      });
      payGroup.appendChild(b);
    });
    rightBox.appendChild(payLbl);
    rightBox.appendChild(payGroup);

    // 金額試算
    const grossTotal = this.retailCart.reduce((s, it) => s + Math.round(it.unitPrice * it.qty), 0);
    const safeDisc = Math.min(grossTotal, Math.max(0, Number(this.retailDiscount) || 0));
    const netTotal = Math.max(0, grossTotal - safeDisc);

    // 現金找零計算器 或 匯款/刷卡備註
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

      const updateChangeDisplay = () => {
        const recNum = Number(cInp.value);
        if (cInp.value === '' || !Number.isFinite(recNum)) {
          changeLine.style.color = '#64748b';
          changeLine.textContent = '找零金額：NT$ 0';
        } else if (recNum >= netTotal) {
          changeLine.style.color = '#15803d';
          changeLine.textContent = `💰 應找現金：NT$ ${(recNum - netTotal).toLocaleString()}`;
        } else {
          changeLine.style.color = '#dc2626';
          changeLine.textContent = `⚠️ 尚差金額：NT$ ${(netTotal - recNum).toLocaleString()}`;
        }
      };
      updateChangeDisplay();

      cInp.addEventListener('input', () => {
        this.retailCashReceived = cInp.value;
        updateChangeDisplay();
      });

      const quickBills = document.createElement('div');
      quickBills.className = 'pos-quick-bills';
      [
        { label: '剛好', val: netTotal },
        { label: '$500', val: 500 },
        { label: '$1,000', val: 1000 },
        { label: '$2,000', val: 2000 },
        { label: '$3,000', val: 3000 }
      ].forEach(qb => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-outline btn-xs';
        btn.textContent = qb.label;
        btn.addEventListener('click', () => {
          this.retailCashReceived = String(qb.val);
          cInp.value = String(qb.val);
          updateChangeDisplay();
        });
        quickBills.appendChild(btn);
      });

      payExtraBox.appendChild(cLbl);
      payExtraBox.appendChild(cInp);
      payExtraBox.appendChild(quickBills);
      payExtraBox.appendChild(changeLine);
    } else {
      const pNoteLbl = document.createElement('label');
      pNoteLbl.className = 'field-label';
      pNoteLbl.textContent = this.retailPayment === '匯款' ? '匯款帳號後五碼 / 備註（選填）' : '刷卡末四碼 / 授權備註（選填）';
      const pNoteInp = document.createElement('input');
      pNoteInp.type = 'text';
      pNoteInp.id = 'pos-retail-pay-note';
      pNoteInp.className = 'input-ctrl full-width';
      pNoteInp.placeholder = this.retailPayment === '匯款' ? '例：後五碼 12345' : '例：末四碼 8899';
      payExtraBox.appendChild(pNoteLbl);
      payExtraBox.appendChild(pNoteInp);
    }
    rightBox.appendChild(payExtraBox);

    // 整單折讓與總計摘要
    const summaryBox = document.createElement('div');
    summaryBox.className = 'pos-total-summary';

    const rowGross = document.createElement('div');
    rowGross.className = 'pos-total-row';
    const gL = document.createElement('span');
    gL.textContent = `商品小計（共 ${this.retailCart.reduce((s, i) => s + i.qty, 0)} 件）`;
    const gR = document.createElement('span');
    gR.textContent = this._fmtMoney(grossTotal);
    rowGross.appendChild(gL);
    rowGross.appendChild(gR);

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
      this.retailDiscount = Math.max(0, Math.round(Number(dInp.value) || 0));
      this._renderRetailWorkspace();
    });
    rowDisc.appendChild(dL);
    rowDisc.appendChild(dInp);

    const rowGrand = document.createElement('div');
    rowGrand.className = 'pos-total-grand';
    const grL = document.createElement('span');
    grL.textContent = '實收總金額';
    const grR = document.createElement('span');
    grR.style.color = '#15803d';
    grR.textContent = this._fmtMoney(netTotal);
    rowGrand.appendChild(grL);
    rowGrand.appendChild(grR);

    summaryBox.appendChild(rowGross);
    summaryBox.appendChild(rowDisc);
    summaryBox.appendChild(rowGrand);
    rightBox.appendChild(summaryBox);

    const noteInp = document.createElement('input');
    noteInp.type = 'text';
    noteInp.id = 'pos-retail-note';
    noteInp.className = 'input-ctrl full-width';
    noteInp.style.marginBottom = '10px';
    noteInp.placeholder = '選填交易備註（例：贈品小袋、門市自取）';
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

    grid.appendChild(leftBox);
    grid.appendChild(rightBox);
    ws.appendChild(grid);
  },

  // ================= 3. 分頁二：倉庫訂單、庫存警戒區與正式銷售單 (`tab-pos-orders`) =================

  _renderOrdersScaffold: function() {
    const root = document.getElementById('pos-orders-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';

    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '倉庫訂單管理、庫存警戒確認區與正式銷售單稽核';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '訂單預扣庫存與正式銷售單雙庫分離；訂單轉銷售時原子核銷預扣量並扣減實體庫存，數據 100% 精準對標。';
    titleWrap.appendChild(h3);
    titleWrap.appendChild(desc);

    const tools = document.createElement('div');
    tools.className = 'toolbar-group';
    tools.style.gap = '8px';

    const btnInit = document.createElement('button');
    btnInit.type = 'button';
    btnInit.className = 'btn btn-outline';
    btnInit.textContent = '⚙️ 檢查雙庫分頁';
    btnInit.addEventListener('click', async () => {
      try {
        const json = await AdminCore.apiPost('initPosSchema', {});
        if (json.status !== 'success') throw new Error(json.message);
        alert('✅ ' + (json.message || 'POS 雙庫分頁已就緒'));
        await this.loadBootstrap();
      } catch (err) {
        alert('❌ 初始化失敗：' + err.message);
      }
    });

    const btnReload = document.createElement('button');
    btnReload.type = 'button';
    btnReload.id = 'btn-pos-reload-orders';
    btnReload.className = 'btn btn-primary';
    btnReload.textContent = '🔄 同步庫存與單據';
    btnReload.addEventListener('click', () => this.loadBootstrap());

    tools.appendChild(btnInit);
    tools.appendChild(btnReload);
    head.appendChild(titleWrap);
    head.appendChild(tools);
    root.appendChild(head);

    const kpiRow = document.createElement('div');
    kpiRow.id = 'pos-orders-kpi-row';
    kpiRow.className = 'pos-kpi-row';
    root.appendChild(kpiRow);

    const alertBanner = document.createElement('div');
    alertBanner.id = 'pos-orders-alert-banner';
    alertBanner.className = 'pos-alert-banner';
    alertBanner.style.display = 'none';
    root.appendChild(alertBanner);

    // 子分頁切換：倉庫訂單 vs 正式銷售單
    const subTabs = document.createElement('div');
    subTabs.className = 'pos-subtabs';

    const btnTabOrders = document.createElement('button');
    btnTabOrders.type = 'button';
    btnTabOrders.id = 'btn-pos-sub-orders';
    btnTabOrders.className = 'pos-subtab-btn active';
    btnTabOrders.textContent = '📦 倉庫訂單與預扣轉銷';
    btnTabOrders.addEventListener('click', () => this._switchOrdersSubTab('orders'));

    const btnTabSales = document.createElement('button');
    btnTabSales.type = 'button';
    btnTabSales.id = 'btn-pos-sub-sales';
    btnTabSales.className = 'pos-subtab-btn';
    btnTabSales.textContent = '🧾 正式銷售單紀錄（含散客／轉銷／直銷）';
    btnTabSales.addEventListener('click', () => this._switchOrdersSubTab('sales'));

    subTabs.appendChild(btnTabOrders);
    subTabs.appendChild(btnTabSales);
    root.appendChild(subTabs);

    // 面板 A：倉庫訂單列表
    const panelOrders = document.createElement('div');
    panelOrders.id = 'pos-panel-orders-list';

    const oBar = document.createElement('div');
    oBar.className = 'toolbar-group';
    oBar.style.cssText = 'margin-bottom:12px; gap:8px; flex-wrap:wrap;';

    const oStatusSel = document.createElement('select');
    oStatusSel.id = 'pos-order-status-filter';
    oStatusSel.className = 'input-ctrl';
    [
      { v: 'OPEN_ALL', l: '全部待處理訂單（含警戒待確認）' },
      { v: 'ALERT_ONLY', l: '🚨 只看庫存不足警戒待確認' },
      { v: '待備貨', l: '✅ 只看庫存充足待備貨' },
      { v: '已轉銷售', l: '📦 已轉正式銷售單' },
      { v: '已取消', l: '⬜ 已取消（已釋放預扣）' },
      { v: 'ALL', l: '顯示全部歷史訂單' }
    ].forEach(o => {
      const opt = document.createElement('option');
      opt.value = o.v;
      opt.textContent = o.l;
      oStatusSel.appendChild(opt);
    });
    oStatusSel.addEventListener('change', () => {
      this.orderStatusFilter = oStatusSel.value;
      this._renderOrdersTable();
    });

    const oSearchInp = document.createElement('input');
    oSearchInp.type = 'text';
    oSearchInp.className = 'input-ctrl';
    oSearchInp.style.minWidth = '240px';
    oSearchInp.placeholder = '搜尋訂單編號、客戶名稱、統編、電話或商品...';
    oSearchInp.addEventListener('input', () => {
      this.orderSearch = oSearchInp.value;
      this._renderOrdersTable();
    });

    oBar.appendChild(oStatusSel);
    oBar.appendChild(oSearchInp);
    panelOrders.appendChild(oBar);

    const ordersContainer = document.createElement('div');
    ordersContainer.id = 'pos-orders-cards-container';
    panelOrders.appendChild(ordersContainer);
    root.appendChild(panelOrders);

    // 面板 B：正式銷售單列表
    const panelSales = document.createElement('div');
    panelSales.id = 'pos-panel-sales-list';
    panelSales.style.display = 'none';

    const sBar = document.createElement('div');
    sBar.className = 'toolbar-group';
    sBar.style.cssText = 'margin-bottom:12px; gap:8px; flex-wrap:wrap;';

    const sChanSel = document.createElement('select');
    sChanSel.className = 'input-ctrl';
    ['ALL', '現場散客', '倉庫訂單轉銷', '倉庫直接銷售'].forEach(c => {
      const opt = document.createElement('option');
      opt.value = c;
      opt.textContent = c === 'ALL' ? '全部銷售管道' : c;
      sChanSel.appendChild(opt);
    });
    sChanSel.addEventListener('change', () => {
      this.saleChannelFilter = sChanSel.value;
      this._renderSalesTable();
    });

    const sPaySel = document.createElement('select');
    sPaySel.className = 'input-ctrl';
    ['ALL', '現金', '匯款', '刷卡'].forEach(p => {
      const opt = document.createElement('option');
      opt.value = p;
      opt.textContent = p === 'ALL' ? '全部收款方式' : p;
      sPaySel.appendChild(opt);
    });
    sPaySel.addEventListener('change', () => {
      this.salePaymentFilter = sPaySel.value;
      this._renderSalesTable();
    });

    const sSearchInp = document.createElement('input');
    sSearchInp.type = 'text';
    sSearchInp.className = 'input-ctrl';
    sSearchInp.style.minWidth = '220px';
    sSearchInp.placeholder = '搜尋銷售單號、客戶、銷售人員或商品...';
    sSearchInp.addEventListener('input', () => {
      this.saleSearch = sSearchInp.value;
      this._renderSalesTable();
    });

    sBar.appendChild(sChanSel);
    sBar.appendChild(sPaySel);
    sBar.appendChild(sSearchInp);
    panelSales.appendChild(sBar);

    const sWrap = document.createElement('div');
    sWrap.className = 'table-wrap';
    const sTbl = document.createElement('table');
    const sHead = document.createElement('thead');
    const shTr = document.createElement('tr');
    ['成交時間 / 單號', '管道 / 客戶', '銷售人員 / 收款', '成交明細摘要', '實收金額', '狀態 / 稽核'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      shTr.appendChild(th);
    });
    sHead.appendChild(shTr);
    sTbl.appendChild(sHead);
    const sBody = document.createElement('tbody');
    sBody.id = 'pos-sales-tbody';
    sTbl.appendChild(sBody);
    sWrap.appendChild(sTbl);
    panelSales.appendChild(sWrap);
    root.appendChild(panelSales);
  },

  _switchOrdersSubTab: function(tab) {
    this.ordersSubTab = tab;
    const isOrd = tab === 'orders';
    const pOrd = document.getElementById('pos-panel-orders-list');
    const pSal = document.getElementById('pos-panel-sales-list');
    const bOrd = document.getElementById('btn-pos-sub-orders');
    const bSal = document.getElementById('btn-pos-sub-sales');
    if (pOrd) pOrd.style.display = isOrd ? 'block' : 'none';
    if (pSal) pSal.style.display = isOrd ? 'none' : 'block';
    if (bOrd) bOrd.classList.toggle('active', isOrd);
    if (bSal) bSal.classList.toggle('active', !isOrd);
  },

  _renderOrdersKpisAndAlert: function() {
    const row = document.getElementById('pos-orders-kpi-row');
    const banner = document.getElementById('pos-orders-alert-banner');
    if (!row) return;
    row.textContent = '';

    const k = this.kpis || { alertOrdersCount: 0, pendingOrdersCount: 0, todaySalesCount: 0, todayRevenue: 0 };

    const makeCard = (label, val, sub, isDanger, onClick) => {
      const box = document.createElement('div');
      box.className = 'pos-kpi-box' + (isDanger ? ' danger' : '');
      const l = document.createElement('div');
      l.className = 'pos-kpi-label';
      l.textContent = label;
      const v = document.createElement('div');
      v.className = 'pos-kpi-val';
      v.textContent = val;
      const s = document.createElement('div');
      s.className = 'pos-kpi-sub';
      s.textContent = sub;
      box.appendChild(l);
      box.appendChild(v);
      box.appendChild(s);
      if (typeof onClick === 'function') box.addEventListener('click', onClick);
      return box;
    };

    row.appendChild(makeCard(
      '🚨 庫存警戒待確認訂單',
      `${k.alertOrdersCount} 張`,
      k.alertOrdersCount > 0 ? '點擊立即篩選並聯繫客戶確認' : '目前無缺貨警戒訂單',
      k.alertOrdersCount > 0,
      () => {
        this._switchOrdersSubTab('orders');
        this.orderStatusFilter = 'ALERT_ONLY';
        const sel = document.getElementById('pos-order-status-filter');
        if (sel) sel.value = 'ALERT_ONLY';
        this._renderOrdersTable();
      }
    ));
    row.appendChild(makeCard('📦 待備貨／待轉銷總單數', `${k.pendingOrdersCount} 張`, '已預扣保留庫存中', false));
    row.appendChild(makeCard('🧾 今日成交銷售單數', `${k.todaySalesCount} 筆`, '含散客 POS ＋ 倉庫銷售', false));
    row.appendChild(makeCard('💰 今日累計實收業績', this._fmtMoney(k.todayRevenue), '即時同步至正式銷售庫', false));

    if (banner) {
      banner.textContent = '';
      if (k.alertOrdersCount > 0) {
        banner.style.display = 'flex';
        const msgSpan = document.createElement('span');
        msgSpan.textContent = `🚨 系統提醒：目前共有 ${k.alertOrdersCount} 張訂單因部分商品庫存不足進入「警戒待確認區」，請於官方 LINE 與買方確認數量或交期後調整轉銷！`;
        const jumpBtn = document.createElement('button');
        jumpBtn.type = 'button';
        jumpBtn.className = 'btn btn-danger btn-xs';
        jumpBtn.textContent = '只看警戒訂單';
        jumpBtn.addEventListener('click', () => {
          this._switchOrdersSubTab('orders');
          this.orderStatusFilter = 'ALERT_ONLY';
          const sel = document.getElementById('pos-order-status-filter');
          if (sel) sel.value = 'ALERT_ONLY';
          this._renderOrdersTable();
        });
        banner.appendChild(msgSpan);
        banner.appendChild(jumpBtn);
      } else {
        banner.style.display = 'none';
      }
    }
  },

  _renderOrdersTable: function() {
    const container = document.getElementById('pos-orders-cards-container');
    if (!container) return;
    container.textContent = '';

    const kw = String(this.orderSearch || '').trim().toLowerCase();
    const f = this.orderStatusFilter;

    const list = this.orders.filter(o => {
      const isClosed = o.status === '已轉銷售' || o.status === '已取消';
      if (f === 'OPEN_ALL' && isClosed) return false;
      if (f === 'ALERT_ONLY' && (isClosed || !o.isAlert)) return false;
      if (f === '待備貨' && (isClosed || o.isAlert)) return false;
      if (f === '已轉銷售' && o.status !== '已轉銷售') return false;
      if (f === '已取消' && o.status !== '已取消') return false;

      if (kw) {
        const itemsText = (o.items || []).map(it => `${it.productId} ${it.name}`).join(' ').toLowerCase();
        const hit = String(o.order_id || '').toLowerCase().includes(kw) ||
          String(o.customerName || '').toLowerCase().includes(kw) ||
          String(o.matchKey || '').includes(kw) ||
          String(o.salesPerson || '').toLowerCase().includes(kw) ||
          itemsText.includes(kw);
        if (!hit) return false;
      }
      return true;
    });

    // 警戒待確認訂單自動置頂
    list.sort((a, b) => {
      const rank = item => {
        if (item.status === '已轉銷售' || item.status === '已取消') return 3;
        if (item.isAlert) return 0;
        return 1;
      };
      return rank(a) - rank(b);
    });

    if (list.length === 0) {
      const emptyDiv = document.createElement('div');
      emptyDiv.className = 'empty-cell';
      emptyDiv.textContent = this.loaded ? '沒有符合條件的倉庫訂單紀錄' : '切換至此分頁時自動載入倉庫訂單...';
      container.appendChild(emptyDiv);
      return;
    }

    list.forEach(ord => {
      const isClosed = ord.status === '已轉銷售' || ord.status === '已取消';
      const card = document.createElement('div');
      card.className = 'pos-order-card' + (!isClosed && ord.isAlert ? ' is-alert' : '');

      const head = document.createElement('div');
      head.className = 'pos-order-card-head';

      const info = document.createElement('div');
      const line1 = document.createElement('div');
      line1.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';

      const idStrong = document.createElement('strong');
      idStrong.style.fontSize = '14.5px';
      idStrong.textContent = ord.order_id;

      const stPill = document.createElement('span');
      stPill.className = 'pill ' + (ord.status === '已轉銷售' ? 'pill-ok' : (ord.status === '已取消' ? 'pill-off' : (ord.isAlert ? 'pill-wait' : 'pill-new')));
      stPill.textContent = ord.status;

      const srcPill = document.createElement('span');
      srcPill.className = 'pill pill-off';
      srcPill.textContent = `${ord.source || '訂單'} ｜ ${ord.reserveStatus}`;

      line1.appendChild(idStrong);
      line1.appendChild(stPill);
      line1.appendChild(srcPill);

      const line2 = document.createElement('div');
      line2.style.cssText = 'font-size:12.5px; color:#334155; margin-top:4px;';
      line2.textContent = `客戶：${ord.customerName}${ord.matchKey ? '（' + ord.matchKey + '）' : ''} ｜ 窗口：${ord.contactName || '-'} ｜ 銷售：${ord.salesPerson || '-'} ｜ 送單：${ord.createdAt}`;

      const line3 = document.createElement('div');
      line3.style.cssText = 'font-size:12.5px; font-weight:700; color:#0f172a; margin-top:2px;';
      line3.textContent = `預計總額：${this._fmtMoney(ord.estimatedTotal)}${ord.note ? ' ｜ 備註：' + ord.note : ''}`;

      info.appendChild(line1);
      info.appendChild(line2);
      info.appendChild(line3);

      const actions = document.createElement('div');
      actions.className = 'toolbar-group';
      actions.style.gap = '6px';

      if (!isClosed) {
        const btnConvert = document.createElement('button');
        btnConvert.type = 'button';
        btnConvert.className = 'btn btn-success btn-xs';
        btnConvert.textContent = '✅ 確認轉正式銷售';
        btnConvert.addEventListener('click', () => this.openConvertOrderModal(ord));

        const btnAdjust = document.createElement('button');
        btnAdjust.type = 'button';
        btnAdjust.className = 'btn btn-info btn-xs';
        btnAdjust.textContent = '✏️ 調整數量 / 重算預扣';
        btnAdjust.addEventListener('click', () => this.openAdjustOrderModal(ord));

        const btnCancel = document.createElement('button');
        btnCancel.type = 'button';
        btnCancel.className = 'btn btn-danger btn-xs';
        btnCancel.textContent = '✕ 取消並釋放預扣';
        btnCancel.addEventListener('click', () => this.cancelOrder(ord));

        actions.appendChild(btnConvert);
        actions.appendChild(btnAdjust);
        actions.appendChild(btnCancel);
      } else if (ord.convertedAt) {
        const doneTag = document.createElement('span');
        doneTag.style.cssText = 'font-size:12px; color:#15803d; font-weight:600;';
        doneTag.textContent = `轉銷時間：${ord.convertedAt}`;
        actions.appendChild(doneTag);
      }

      head.appendChild(info);
      head.appendChild(actions);
      card.appendChild(head);

      // 訂單明細表
      if (Array.isArray(ord.items) && ord.items.length > 0) {
        const itemsBox = document.createElement('div');
        itemsBox.className = 'pos-order-items-mini table-wrap';
        const tbl = document.createElement('table');
        const thead = document.createElement('thead');
        const hTr = document.createElement('tr');
        ['商品編號', '商品名稱', '批發單價', '需求數', '已預扣保留', '缺貨差額', '小計'].forEach(t => {
          const th = document.createElement('th');
          th.textContent = t;
          hTr.appendChild(th);
        });
        thead.appendChild(hTr);
        tbl.appendChild(thead);

        const tbody = document.createElement('tbody');
        ord.items.forEach(it => {
          const tr = document.createElement('tr');
          const cells = [
            it.productId,
            it.name,
            this._fmtMoney(it.unitPrice),
            String(it.requestedQty),
            String(it.reservedQty),
            it.shortageQty > 0 ? `⚠️ 缺 ${it.shortageQty}` : '充足',
            this._fmtMoney(it.subtotal)
          ];
          cells.forEach((cVal, cIdx) => {
            const td = document.createElement('td');
            if (cIdx === 5 && it.shortageQty > 0) {
              td.style.cssText = 'color:#dc2626; font-weight:700;';
            }
            td.textContent = cVal;
            tr.appendChild(td);
          });
          tbody.appendChild(tr);
        });
        tbl.appendChild(tbody);
        itemsBox.appendChild(tbl);
        card.appendChild(itemsBox);
      }

      container.appendChild(card);
    });
  },

  _renderSalesTable: function() {
    const tbody = document.getElementById('pos-sales-tbody');
    if (!tbody) return;
    tbody.textContent = '';

    const kw = String(this.saleSearch || '').trim().toLowerCase();
    const list = this.sales.filter(s => {
      if (this.saleChannelFilter !== 'ALL' && s.channel !== this.saleChannelFilter) return false;
      if (this.salePaymentFilter !== 'ALL' && s.paymentMethod !== this.salePaymentFilter) return false;
      if (kw) {
        const itemsText = (s.items || []).map(it => `${it.productId} ${it.name}`).join(' ').toLowerCase();
        const hit = String(s.sale_id || '').toLowerCase().includes(kw) ||
          String(s.customerName || '').toLowerCase().includes(kw) ||
          String(s.salesPerson || '').toLowerCase().includes(kw) ||
          String(s.relatedOrderId || '').toLowerCase().includes(kw) ||
          itemsText.includes(kw);
        if (!hit) return false;
      }
      return true;
    });

    if (list.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'empty-cell';
      td.textContent = '尚無符合條件之正式銷售單紀錄';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    list.forEach(s => {
      const tr = document.createElement('tr');

      const tdTime = document.createElement('td');
      const idEl = document.createElement('strong');
      idEl.textContent = s.sale_id;
      const tEl = document.createElement('div');
      tEl.style.cssText = 'font-size:11.5px; color:#64748b;';
      tEl.textContent = s.createdAt;
      tdTime.appendChild(idEl);
      tdTime.appendChild(tEl);

      const tdCust = document.createElement('td');
      const chPill = document.createElement('span');
      chPill.className = 'pill ' + (s.channel === '現場散客' ? 'pill-off' : (s.channel === '倉庫訂單轉銷' ? 'pill-new' : 'pill-ready'));
      chPill.textContent = s.channel;
      const cDiv = document.createElement('div');
      cDiv.style.cssText = 'font-size:12.5px; font-weight:600; margin-top:3px;';
      cDiv.textContent = s.customerName + (s.relatedOrderId ? `（原單 ${s.relatedOrderId}）` : '');
      tdCust.appendChild(chPill);
      tdCust.appendChild(cDiv);

      const tdPay = document.createElement('td');
      const spDiv = document.createElement('div');
      spDiv.textContent = `銷售：${s.salesPerson}`;
      const pmDiv = document.createElement('div');
      pmDiv.style.cssText = 'font-size:12px; color:#2563eb;';
      pmDiv.textContent = `${s.paymentMethod}（${s.paymentStatus}）${s.paymentNote ? '｜' + s.paymentNote : ''}`;
      tdPay.appendChild(spDiv);
      tdPay.appendChild(pmDiv);

      const tdItems = document.createElement('td');
      const summaryItems = (s.items || []).map(it => `[${it.productId}] ${it.name} ×${it.qty}`).join('、');
      tdItems.style.cssText = 'font-size:12px; color:#334155; max-width:260px;';
      tdItems.textContent = summaryItems || '—';

      const tdAmt = document.createElement('td');
      const netStrong = document.createElement('strong');
      netStrong.textContent = this._fmtMoney(s.netTotal);
      tdAmt.appendChild(netStrong);
      if (s.discountAmount > 0) {
        const discSub = document.createElement('div');
        discSub.style.cssText = 'font-size:11px; color:#64748b;';
        discSub.textContent = `已折讓 -${this._fmtMoney(s.discountAmount)}`;
        tdAmt.appendChild(discSub);
      }

      const tdAct = document.createElement('td');
      if (s.docStatus === '正常') {
        const okPill = document.createElement('span');
        okPill.className = 'pill pill-ok';
        okPill.textContent = '正常成交';
        okPill.style.marginRight = '6px';

        const voidBtn = document.createElement('button');
        voidBtn.type = 'button';
        voidBtn.className = 'btn btn-danger btn-xs';
        voidBtn.textContent = '🚫 作廢沖銷';
        voidBtn.addEventListener('click', () => this.voidSale(s));

        tdAct.appendChild(okPill);
        tdAct.appendChild(voidBtn);
      } else {
        const vPill = document.createElement('span');
        vPill.className = 'pill pill-wait';
        vPill.textContent = '已作廢回補';
        const vSub = document.createElement('div');
        vSub.style.cssText = 'font-size:11px; color:#991b1b; margin-top:2px;';
        vSub.textContent = s.voidReason || '';
        tdAct.appendChild(vPill);
        tdAct.appendChild(vSub);
      }

      tr.appendChild(tdTime);
      tr.appendChild(tdCust);
      tr.appendChild(tdPay);
      tr.appendChild(tdItems);
      tr.appendChild(tdAmt);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });
  },

  cancelOrder: async function(ord) {
    const reason = prompt(`確定要取消訂單 [${ord.order_id}] 並釋放已預扣的庫存嗎？\n請輸入取消原因（選填）：`);
    if (reason === null) return;
    try {
      const json = await AdminCore.apiPost('cancelWarehouseOrder', { order_id: ord.order_id, reason: reason });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      alert('✅ ' + (json.message || '訂單已取消並釋放預扣庫存'));
      await this.loadBootstrap();
    } catch (err) {
      alert('❌ 取消訂單失敗：' + err.message);
    }
  },

  voidSale: async function(sale) {
    const reason = prompt(`⚠️ 確定要作廢銷售單 [${sale.sale_id}]（實收 ${this._fmtMoney(sale.netTotal)}）並回補實體庫存嗎？\n請務必填寫作廢／退貨原因：`);
    if (reason === null) return;
    if (!reason.trim()) {
      alert('請填寫作廢或退貨原因以便留存財務稽核紀錄！');
      return;
    }
    try {
      const json = await AdminCore.apiPost('voidSaleRecord', { sale_id: sale.sale_id, reason: reason.trim() });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      alert('✅ ' + (json.message || '銷售單已作廢沖銷並回補實體庫存'));
      await this.loadBootstrap();
    } catch (err) {
      alert('❌ 作廢失敗：' + err.message);
    }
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
    h3.textContent = '倉庫直接銷售（下單即安排出貨・不經預扣訂單直接扣實體庫存）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '依公司 8 碼統編或個人電話自動套用經銷等級批價欄位（保留單品與整單自由折扣），結帳即時檢核可用庫存並開立銷售單。';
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

    // 左欄：掃碼與出貨明細
    const leftBox = document.createElement('div');
    leftBox.className = 'pos-box';

    const scanBar = document.createElement('div');
    scanBar.className = 'toolbar-group';
    scanBar.style.cssText = 'margin-bottom:12px; gap:8px; align-items:flex-start; flex-wrap:wrap;';

    const acWrap = document.createElement('div');
    acWrap.className = 'pos-ac-wrap';
    const scanInp = document.createElement('input');
    scanInp.type = 'text';
    scanInp.id = 'pos-direct-scan-input';
    scanInp.className = 'input-ctrl full-width';
    scanInp.placeholder = '📷 刷入出貨商品 QR Code 或輸入編號／品名加入...';
    const acList = document.createElement('div');
    acList.id = 'pos-direct-ac-list';
    acList.className = 'pos-ac-list';
    acWrap.appendChild(scanInp);
    acWrap.appendChild(acList);

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-outline';
    clearBtn.textContent = '🧹 清空清單';
    clearBtn.disabled = this.directCart.length === 0;
    clearBtn.addEventListener('click', () => {
      this.directCart = [];
      this.directDiscount = 0;
      this._renderDirectWorkspace();
    });

    this._bindHybridScanInput(
      scanInp,
      rawVal => {
        const hit = this._findProduct(rawVal) || (this._searchProducts(rawVal, 2)[0] || null);
        if (!hit) {
          if (window.ScannerEngine) ScannerEngine.feedback('error');
          alert(`查無商品「${rawVal}」`);
          return;
        }
        scanInp.value = '';
        acList.classList.remove('open');
        this._addProductToPosCart(this.directCart, hit, this.directMember, () => {
          this._renderDirectWorkspace();
          const nextInp = document.getElementById('pos-direct-scan-input');
          if (nextInp) nextInp.focus();
        });
      },
      val => {
        this._renderProductAutocomplete(acList, val, this.directMember, prod => {
          scanInp.value = '';
          acList.classList.remove('open');
          this._addProductToPosCart(this.directCart, prod, this.directMember, () => {
            this._renderDirectWorkspace();
            const nextInp = document.getElementById('pos-direct-scan-input');
            if (nextInp) nextInp.focus();
          });
        });
      }
    );

    scanBar.appendChild(acWrap);
    scanBar.appendChild(clearBtn);
    leftBox.appendChild(scanBar);

    const tWrap = document.createElement('div');
    tWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號 / 品名', '可用庫存', '批發單價(可調)', '出貨數量', '小計', '刪'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    if (this.directCart.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'empty-cell';
      td.textContent = '尚未加入直接銷售出貨商品（請先於右側選擇經銷商，再刷入商品 QR Code）';
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      this.directCart.forEach((item, idx) => {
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
          this._renderDirectWorkspace();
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
            alert(`⚠️ 商品 [${item.productId}] 可用庫存僅剩 ${item.available} 件，不可負庫存出貨！`);
            item.qty = Math.max(1, item.available);
          } else {
            item.qty = want;
          }
          this._renderDirectWorkspace();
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
        rmBtn.addEventListener('click', () => {
          this.directCart.splice(idx, 1);
          this._renderDirectWorkspace();
        });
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

    // 右欄：經銷商選擇（統編/電話）＋ 銷售人員 ＋ 收款與直接出貨結算
    const rightBox = document.createElement('div');
    rightBox.className = 'pos-checkout-panel';

    const mLbl = document.createElement('label');
    mLbl.className = 'field-label';
    mLbl.textContent = '經銷商 / 批發客戶（依公司統編或個人電話帶入等級批價）';
    const mSel = document.createElement('select');
    mSel.className = 'input-ctrl full-width';
    mSel.style.marginBottom = '8px';

    const walkinOpt = document.createElement('option');
    walkinOpt.value = '';
    walkinOpt.textContent = '📦 倉庫臨時批發客戶（依零售定價／可手動折讓）';
    mSel.appendChild(walkinOpt);

    this.members.forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.member_id;
      const kLabel = m.memberType === '公司經銷' ? `統編:${m.taxId}` : `電話:${m.phone}`;
      opt.textContent = `[${m.member_id}] ${m.name}（${kLabel}｜${m.tier}・${m.priceField === 'price' ? '定價' : m.priceField}）`;
      if (this.directMember && this.directMember.member_id === m.member_id) opt.selected = true;
      mSel.appendChild(opt);
    });

    mSel.addEventListener('change', () => {
      const mid = mSel.value;
      this.directMember = mid ? (this.members.find(m => m.member_id === mid) || null) : null;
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
      tierInfo.textContent = `✅ 已套用【${this.directMember.tier}】價格規則（優先抓 ${this.directMember.priceField === 'price' ? '零售定價' : this.directMember.priceField}）`;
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
    [
      { v: '匯款', l: '🏦 匯款' },
      { v: '現金', l: '💵 現金' },
      { v: '刷卡', l: '💳 刷卡' }
    ].forEach(pm => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pos-pay-btn' + (this.directPayment === pm.v ? ' active' : '');
      b.textContent = pm.l;
      b.addEventListener('click', () => {
        this.directPayment = pm.v;
        this._renderDirectWorkspace();
      });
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

    const summaryBox = document.createElement('div');
    summaryBox.className = 'pos-total-summary';

    const rowGross = document.createElement('div');
    rowGross.className = 'pos-total-row';
    const gL = document.createElement('span');
    gL.textContent = `批發小計（共 ${this.directCart.reduce((s, i) => s + i.qty, 0)} 件）`;
    const gR = document.createElement('span');
    gR.textContent = this._fmtMoney(grossTotal);
    rowGross.appendChild(gL);
    rowGross.appendChild(gR);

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
      this.directDiscount = Math.max(0, Math.round(Number(dInp.value) || 0));
      this._renderDirectWorkspace();
    });
    rowDisc.appendChild(dL);
    rowDisc.appendChild(dInp);

    const rowGrand = document.createElement('div');
    rowGrand.className = 'pos-total-grand';
    const grL = document.createElement('span');
    grL.textContent = '直接銷售實收總額';
    const grR = document.createElement('span');
    grR.style.color = '#15803d';
    grR.textContent = this._fmtMoney(netTotal);
    rowGrand.appendChild(grL);
    rowGrand.appendChild(grR);

    summaryBox.appendChild(rowGross);
    summaryBox.appendChild(rowDisc);
    summaryBox.appendChild(rowGrand);
    rightBox.appendChild(summaryBox);

    const noteInp = document.createElement('input');
    noteInp.type = 'text';
    noteInp.id = 'pos-direct-note';
    noteInp.className = 'input-ctrl full-width';
    noteInp.style.marginBottom = '10px';
    noteInp.placeholder = '出貨單備註（例：黑貓宅配、現場點交帶走）';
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

    grid.appendChild(leftBox);
    grid.appendChild(rightBox);
    ws.appendChild(grid);
  },

  submitDirectSale: async function(mode) {
    if (this.isSubmitting) return;
    const isRetail = mode === 'retail';
    const cart = isRetail ? this.retailCart : this.directCart;
    if (cart.length === 0) return;

    const salesPerson = this._readSalespersonValue(isRetail ? 'pos-retail-salesperson' : 'pos-direct-salesperson');
    if (!salesPerson) {
      alert('請選擇或填寫負責「銷售人員」！');
      return;
    }

    const memberObj = isRetail ? this.retailMember : this.directMember;
    const paymentMethod = isRetail ? this.retailPayment : this.directPayment;
    const paymentStatus = isRetail ? '已結清' : this.directPaymentStatus;
    const payNoteEl = document.getElementById(isRetail ? 'pos-retail-pay-note' : 'pos-direct-pay-note');
    const noteEl = document.getElementById(isRetail ? 'pos-retail-note' : 'pos-direct-note');
    const discountAmount = isRetail ? this.retailDiscount : this.directDiscount;

    const grossTotal = cart.reduce((s, it) => s + Math.round(it.unitPrice * it.qty), 0);
    const netTotal = Math.max(0, grossTotal - Math.min(grossTotal, Number(discountAmount) || 0));

    const confirmText = [
      `確定要完成【${isRetail ? '現場散客 POS' : '倉庫直接銷售'}】結帳並即時扣減實體庫存嗎？`,
      `• 客戶：${memberObj ? memberObj.name : (isRetail ? '現場散客' : '倉庫批發客戶')}`,
      `• 負責銷售：${salesPerson}`,
      `• 收款方式：${paymentMethod}（${paymentStatus}）`,
      `• 實收總額：${this._fmtMoney(netTotal)}`
    ].join('\n');
    if (!confirm(confirmText)) return;

    this.isSubmitting = true;
    const btn = document.getElementById(isRetail ? 'btn-pos-retail-checkout' : 'btn-pos-direct-checkout');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 鎖定扣庫存與開立銷售單中...'; }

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
        items: cart.map(it => ({
          productId: it.productId,
          qty: it.qty,
          unitPrice: it.unitPrice
        }))
      });

      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }

      const d = json.data || {};
      const lines = [
        `✅ 銷售結帳完成！單號：${d.sale_id || ''}`,
        `• 實收金額：${this._fmtMoney(d.netTotal || netTotal)}（${d.paymentMethod || paymentMethod}）`,
        '• 實體庫存與異動流水帳已同步扣減更新。'
      ];
      if (d.tierUpgrade) {
        lines.push(`🎉 恭喜！該會員累計消費已達門檻，自動升級為【${d.tierUpgrade}】！`);
      }
      alert(lines.join('\n'));

      if (isRetail) {
        this.retailCart = [];
        this.retailDiscount = 0;
        this.retailCashReceived = '';
      } else {
        this.directCart = [];
        this.directDiscount = 0;
      }

      await this.loadBootstrap();
    } catch (err) {
      alert('❌ 結帳失敗：' + err.message);
    } finally {
      this.isSubmitting = false;
      if (btn) btn.disabled = false;
    }
  },

  // ================= 5. 彈窗系統：訂單轉正式銷售 ＋ 調整數量重算預扣 =================

  _ensureModals: function() {
    this._ensureConvertModal();
    this._ensureAdjustModal();
  },

  _closeAllModals: function() {
    ['pos-convert-modal', 'pos-adjust-modal'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.remove('open');
    });
  },

  _ensureConvertModal: function() {
    if (document.getElementById('pos-convert-modal')) return;

    const overlay = document.createElement('div');
    overlay.id = 'pos-convert-modal';
    overlay.className = 'modal-overlay';

    const box = document.createElement('div');
    box.className = 'modal-box';
    box.style.maxWidth = '540px';

    const head = document.createElement('div');
    head.className = 'modal-head';
    const title = document.createElement('span');
    title.textContent = '✅ 倉庫訂單轉正式銷售單（核銷預扣並扣實體庫存）';
    const closeX = document.createElement('button');
    closeX.type = 'button';
    closeX.className = 'btn btn-icon-close';
    closeX.textContent = '✕';
    closeX.addEventListener('click', () => overlay.classList.remove('open'));
    head.appendChild(title);
    head.appendChild(closeX);

    const body = document.createElement('div');
    body.className = 'edit-modal-body';
    body.style.padding = '18px 20px';

    const infoBox = document.createElement('div');
    infoBox.id = 'pos-conv-info';
    infoBox.style.cssText = 'background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; padding:10px 12px; font-size:13px; margin-bottom:12px; line-height:1.6;';
    body.appendChild(infoBox);

    const grid = document.createElement('div');
    grid.className = 'edit-fields-grid';

    const spWrap = document.createElement('div');
    spWrap.className = 'edit-field-item';
    const spLbl = document.createElement('label');
    spLbl.textContent = '負責銷售人員 *';
    spWrap.appendChild(spLbl);
    spWrap.appendChild(this._buildSalespersonSelect('pos-conv-salesperson'));

    const pmWrap = document.createElement('div');
    pmWrap.className = 'edit-field-item';
    const pmLbl = document.createElement('label');
    pmLbl.textContent = '收款方式 *';
    const pmSel = document.createElement('select');
    pmSel.id = 'pos-conv-payment';
    pmSel.className = 'input-ctrl';
    ['匯款', '現金', '刷卡'].forEach(v => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = v;
      pmSel.appendChild(o);
    });
    pmWrap.appendChild(pmLbl);
    pmWrap.appendChild(pmSel);

    const psWrap = document.createElement('div');
    psWrap.className = 'edit-field-item';
    const psLbl = document.createElement('label');
    psLbl.textContent = '收款狀態';
    const psSel = document.createElement('select');
    psSel.id = 'pos-conv-pay-status';
    psSel.className = 'input-ctrl';
    ['已結清', '待對帳'].forEach(v => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = v;
      psSel.appendChild(o);
    });
    psWrap.appendChild(psLbl);
    psWrap.appendChild(psSel);

    const discWrap = document.createElement('div');
    discWrap.className = 'edit-field-item';
    const discLbl = document.createElement('label');
    discLbl.textContent = '整單折讓金額 (NT$)';
    const discInp = document.createElement('input');
    discInp.type = 'number';
    discInp.min = '0';
    discInp.id = 'pos-conv-discount';
    discInp.className = 'input-ctrl';
    discInp.value = '0';
    discWrap.appendChild(discLbl);
    discWrap.appendChild(discInp);

    const pNoteWrap = document.createElement('div');
    pNoteWrap.className = 'edit-field-item full-span';
    const pNoteLbl = document.createElement('label');
    pNoteLbl.textContent = '收款備註（匯款後五碼 / 卡號末四碼）';
    const pNoteInp = document.createElement('input');
    pNoteInp.type = 'text';
    pNoteInp.id = 'pos-conv-pay-note';
    pNoteInp.className = 'input-ctrl';
    pNoteWrap.appendChild(pNoteLbl);
    pNoteWrap.appendChild(pNoteInp);

    const noteWrap = document.createElement('div');
    noteWrap.className = 'edit-field-item full-span';
    const noteLbl = document.createElement('label');
    noteLbl.textContent = '出貨與銷售單備註';
    const noteInp = document.createElement('input');
    noteInp.type = 'text';
    noteInp.id = 'pos-conv-note';
    noteInp.className = 'input-ctrl';
    noteWrap.appendChild(noteLbl);
    noteWrap.appendChild(noteInp);

    grid.appendChild(spWrap);
    grid.appendChild(pmWrap);
    grid.appendChild(psWrap);
    grid.appendChild(discWrap);
    grid.appendChild(pNoteWrap);
    grid.appendChild(noteWrap);
    body.appendChild(grid);

    const foot = document.createElement('div');
    foot.className = 'modal-foot';
    const tools = document.createElement('div');
    tools.className = 'toolbar-group';
    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'btn btn-outline';
    btnCancel.textContent = '取消';
    btnCancel.addEventListener('click', () => overlay.classList.remove('open'));

    const btnConfirm = document.createElement('button');
    btnConfirm.type = 'button';
    btnConfirm.id = 'btn-pos-confirm-convert';
    btnConfirm.className = 'btn btn-success';
    btnConfirm.textContent = '🚀 確認轉正式銷售單並出貨';
    btnConfirm.addEventListener('click', () => this.confirmConvertOrderToSale());

    tools.appendChild(btnCancel);
    tools.appendChild(btnConfirm);
    foot.appendChild(document.createElement('span'));
    foot.appendChild(tools);

    box.appendChild(head);
    box.appendChild(body);
    box.appendChild(foot);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  },

  openConvertOrderModal: function(ord) {
    this.convertingOrder = ord;
    const infoEl = document.getElementById('pos-conv-info');
    if (infoEl) {
      infoEl.textContent = `訂單編號：${ord.order_id} ｜ 客戶：${ord.customerName} ｜ 預計總額：${this._fmtMoney(ord.estimatedTotal)}` +
        (ord.isAlert ? ' ｜ ⚠️ 此單為警戒單，轉銷時將嚴格檢核實體庫存是否足夠全數出貨' : '');
    }

    const spSel = document.getElementById('pos-conv-salesperson');
    const spCustom = document.getElementById('pos-conv-salesperson-custom');
    if (spSel && ord.salesPerson) {
      if (Array.from(spSel.options).some(o => o.value === ord.salesPerson)) {
        spSel.value = ord.salesPerson;
        if (spCustom) spCustom.style.display = 'none';
      } else {
        spSel.value = '__CUSTOM__';
        if (spCustom) { spCustom.style.display = 'block'; spCustom.value = ord.salesPerson; }
      }
    }

    document.getElementById('pos-conv-discount').value = '0';
    document.getElementById('pos-conv-pay-note').value = '';
    document.getElementById('pos-conv-note').value = ord.note || '';
    document.getElementById('pos-convert-modal').classList.add('open');
  },

  confirmConvertOrderToSale: async function() {
    if (!this.convertingOrder || this.isSubmitting) return;
    const salesPerson = this._readSalespersonValue('pos-conv-salesperson');
    if (!salesPerson) {
      alert('請選擇或輸入負責銷售人員！');
      return;
    }

    this.isSubmitting = true;
    const btn = document.getElementById('btn-pos-confirm-convert');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 核銷預扣與轉銷售中...'; }

    try {
      const json = await AdminCore.apiPost('convertOrderToSale', {
        order_id: this.convertingOrder.order_id,
        salesPerson: salesPerson,
        paymentMethod: document.getElementById('pos-conv-payment').value,
        paymentStatus: document.getElementById('pos-conv-pay-status').value,
        discountAmount: document.getElementById('pos-conv-discount').value,
        paymentNote: document.getElementById('pos-conv-pay-note').value.trim(),
        note: document.getElementById('pos-conv-note').value.trim()
      });

      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }

      const d = json.data || {};
      const lines = [
        `✅ 訂單已成功轉為正式銷售單！`,
        `• 銷售單號：${d.sale_id || ''}（原訂單 ${d.order_id || ''}）`,
        `• 實收總額：${this._fmtMoney(d.netTotal || 0)}（${d.paymentMethod || ''}）`,
        '• 進銷存預扣數量與實體庫存已同步核銷完成。'
      ];
      if (d.tierUpgrade) {
        lines.push(`🎉 該會員累計消費達標，已自動升級為【${d.tierUpgrade}】！`);
      }
      alert(lines.join('\n'));

      document.getElementById('pos-convert-modal').classList.remove('open');
      await this.loadBootstrap();
    } catch (err) {
      alert('❌ 訂單轉銷售失敗：' + err.message);
    } finally {
      this.isSubmitting = false;
      if (btn) { btn.disabled = false; btn.textContent = '🚀 確認轉正式銷售單並出貨'; }
    }
  },

  _ensureAdjustModal: function() {
    if (document.getElementById('pos-adjust-modal')) return;

    const overlay = document.createElement('div');
    overlay.id = 'pos-adjust-modal';
    overlay.className = 'modal-overlay';

    const box = document.createElement('div');
    box.className = 'modal-box edit-modal-box';
    box.style.maxWidth = '720px';

    const head = document.createElement('div');
    head.className = 'modal-head';
    const title = document.createElement('span');
    title.id = 'pos-adj-title';
    title.textContent = '✏️ 調整倉庫訂單數量與重算預扣';
    const closeX = document.createElement('button');
    closeX.type = 'button';
    closeX.className = 'btn btn-icon-close';
    closeX.textContent = '✕';
    closeX.addEventListener('click', () => overlay.classList.remove('open'));
    head.appendChild(title);
    head.appendChild(closeX);

    const body = document.createElement('div');
    body.className = 'edit-modal-body';
    body.style.padding = '18px 20px';

    const listWrap = document.createElement('div');
    listWrap.id = 'pos-adj-items-wrap';
    body.appendChild(listWrap);

    const optRow = document.createElement('div');
    optRow.style.cssText = 'margin-top:12px; display:flex; flex-direction:column; gap:8px;';

    const chkLbl = document.createElement('label');
    chkLbl.className = 'checkbox-label';
    const chkPartial = document.createElement('input');
    chkPartial.type = 'checkbox';
    chkPartial.id = 'pos-adj-allow-partial';
    chkLbl.appendChild(chkPartial);
    chkLbl.appendChild(document.createTextNode('允許部分缺貨仍保留為「⚠️ 警戒待確認」（取消勾選則要求全數庫存充足才可存檔）'));

    const noteInp = document.createElement('input');
    noteInp.type = 'text';
    noteInp.id = 'pos-adj-note';
    noteInp.className = 'input-ctrl full-width';
    noteInp.placeholder = '更新訂單備註（例：已於官方 LINE 與客戶確認調整數量）';

    optRow.appendChild(chkLbl);
    optRow.appendChild(noteInp);
    body.appendChild(optRow);

    const foot = document.createElement('div');
    foot.className = 'modal-foot';
    const tools = document.createElement('div');
    tools.className = 'toolbar-group';
    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'btn btn-outline';
    btnCancel.textContent = '取消';
    btnCancel.addEventListener('click', () => overlay.classList.remove('open'));

    const btnSave = document.createElement('button');
    btnSave.type = 'button';
    btnSave.id = 'btn-pos-save-adjust';
    btnSave.className = 'btn btn-primary';
    btnSave.textContent = '💾 確認調整並重算預扣';
    btnSave.addEventListener('click', () => this.saveAdjustedOrder());

    tools.appendChild(btnCancel);
    tools.appendChild(btnSave);
    foot.appendChild(document.createElement('span'));
    foot.appendChild(tools);

    box.appendChild(head);
    box.appendChild(body);
    box.appendChild(foot);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  },

  openAdjustOrderModal: function(ord) {
    this.adjustingOrder = ord;
    this.adjustingDraftItems = (ord.items || []).map(it => ({
      productId: it.productId,
      name: it.name,
      unitPrice: Number(it.unitPrice) || 0,
      qty: Number(it.requestedQty) || 1,
      reservedQty: Number(it.reservedQty) || 0,
      shortageQty: Number(it.shortageQty) || 0
    }));

    const title = document.getElementById('pos-adj-title');
    if (title) title.textContent = `✏️ 調整訂單明細與預扣：[${ord.order_id}] ${ord.customerName}`;
    document.getElementById('pos-adj-note').value = ord.note || '';
    document.getElementById('pos-adj-allow-partial').checked = false;

    this._renderAdjustItemsTable();
    document.getElementById('pos-adjust-modal').classList.add('open');
  },

  _renderAdjustItemsTable: function() {
    const wrap = document.getElementById('pos-adj-items-wrap');
    if (!wrap) return;
    wrap.textContent = '';

    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號', '商品名稱', '原已預扣', '目前總可配上限', '調整後數量', '單價', '刪'].forEach(t => {
      const th = document.createElement('th');
      th.textContent = t;
      hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    this.adjustingDraftItems.forEach((it, idx) => {
      const norm = this._normalizeCode(it.productId);
      const prod = this.productsByNormId[norm];
      const maxCanAllocate = (prod ? Number(prod.available || 0) : 0) + (Number(it.reservedQty) || 0);

      const tr = document.createElement('tr');

      const tdId = document.createElement('td');
      tdId.textContent = it.productId;
      const tdName = document.createElement('td');
      tdName.textContent = it.name;
      const tdResv = document.createElement('td');
      tdResv.textContent = String(it.reservedQty);
      const tdMax = document.createElement('td');
      tdMax.style.fontWeight = '700';
      tdMax.style.color = maxCanAllocate >= it.qty ? '#15803d' : '#dc2626';
      tdMax.textContent = `${maxCanAllocate} 件`;

      const tdQty = document.createElement('td');
      const qInp = document.createElement('input');
      qInp.type = 'number';
      qInp.min = '1';
      qInp.className = 'input-ctrl';
      qInp.style.width = '72px';
      qInp.value = String(it.qty);
      qInp.addEventListener('change', () => {
        it.qty = Math.max(1, Math.floor(Number(qInp.value) || 1));
        this._renderAdjustItemsTable();
      });
      tdQty.appendChild(qInp);

      const tdPrice = document.createElement('td');
      const pInp = document.createElement('input');
      pInp.type = 'number';
      pInp.min = '0';
      pInp.className = 'input-ctrl';
      pInp.style.width = '84px';
      pInp.value = String(it.unitPrice);
      pInp.addEventListener('change', () => {
        it.unitPrice = Math.max(0, Number(pInp.value) || 0);
      });
      tdPrice.appendChild(pInp);

      const tdDel = document.createElement('td');
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn-danger btn-xs';
      rmBtn.textContent = '✕';
      rmBtn.disabled = this.adjustingDraftItems.length <= 1;
      rmBtn.addEventListener('click', () => {
        this.adjustingDraftItems.splice(idx, 1);
        this._renderAdjustItemsTable();
      });
      tdDel.appendChild(rmBtn);

      tr.appendChild(tdId);
      tr.appendChild(tdName);
      tr.appendChild(tdResv);
      tr.appendChild(tdMax);
      tr.appendChild(tdQty);
      tr.appendChild(tdPrice);
      tr.appendChild(tdDel);
      tbody.appendChild(tr);
    });

    tbl.appendChild(tbody);
    wrap.appendChild(tbl);
  },

  saveAdjustedOrder: async function() {
    if (!this.adjustingOrder || this.isSubmitting) return;
    this.isSubmitting = true;
    const btn = document.getElementById('btn-pos-save-adjust');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 重算預扣庫存中...'; }

    try {
      const json = await AdminCore.apiPost('adjustWarehouseOrder', {
        order_id: this.adjustingOrder.order_id,
        allowPartialAlert: Boolean(document.getElementById('pos-adj-allow-partial').checked),
        note: document.getElementById('pos-adj-note').value.trim(),
        items: this.adjustingDraftItems.map(it => ({
          productId: it.productId,
          qty: it.qty,
          unitPrice: it.unitPrice
        }))
      });

      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }

      alert('✅ ' + (json.message || '訂單數量與預扣庫存已更新'));
      document.getElementById('pos-adjust-modal').classList.remove('open');
      await this.loadBootstrap();
    } catch (err) {
      alert('❌ 調整訂單失敗：' + err.message);
    } finally {
      this.isSubmitting = false;
      if (btn) { btn.disabled = false; btn.textContent = '💾 確認調整並重算預扣'; }
    }
  }
};

document.addEventListener('DOMContentLoaded', () => window.AdminPos.init());
