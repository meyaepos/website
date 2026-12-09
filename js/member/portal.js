/**
 * 檔案路徑：/js/member/portal.js
 * 模組：is Meya 獨立經銷會員中心前端邏輯
 * 功能：統編對標驗證（預留電話末4碼與未來 LINE LIFF 插槽）、經銷申請表單、雲端購物車結帳（含宅配／門市自取／倉庫自取）、
 *       我的訂單狀態追蹤、匯款後五碼自助回報、歷史成交紀錄一鍵復購
 *
 * 內建第一階段基礎資安防護：
 * 1. 純 DOM 渲染防 XSS：全檔採 createElement ＋ textContent，零 innerHTML 拼接
 * 2. 零前端機密與憑證隔離：所有受保護操作經 POST JSON Body 驗證 MEYA_MEMBER_TOKEN（存於 sessionStorage，關閉分頁即失效）
 * 3. 防開放重導向（Open Redirect）：登入後僅允許返回白名單站內相對頁（./index.html、./products.html）
 * 4. 登出徹底清場：主動呼叫後端 memberLogout 撤銷憑證，並同步清除 sessionStorage 與記憶體內會員、購物車與訂單資料
 */
window.MeyaMemberPortal = {
  TOKEN_KEY: 'MEYA_MEMBER_TOKEN',
  CACHE_KEY: 'MEYA_MEMBER_SESSION_CACHE',

  policy: null,
  member: null,
  cart: [],
  orders: [],
  salesHistory: [],
  pricingMap: {},

  activeDashTab: 'cart',
  pickupMethod: '宅配寄送',
  shippingAddress: '',
  orderNote: '',
  isBusy: false,
  _toastTimer: null,

  init: function() {
    this._bindAuthEvents();
    this._bindDashEvents();
    this._applyInitialUrlTab();
    this._boot();
  },

  // ================= 0. 基礎工具與安全通訊 =================

  getToken: function() {
    return sessionStorage.getItem(this.TOKEN_KEY) || '';
  },

  _saveSessionCache: function(bundle) {
    try {
      const payload = {
        member: bundle.member || null,
        pricingMap: bundle.pricingMap || {},
        cartCount: Array.isArray(bundle.cart) ? bundle.cart.reduce((s, x) => s + Number(x.qty || 0), 0) : 0,
        savedAt: Date.now()
      };
      sessionStorage.setItem(this.CACHE_KEY, JSON.stringify(payload));
    } catch (_) {}
  },

  _clearLocalSession: function() {
    sessionStorage.removeItem(this.TOKEN_KEY);
    sessionStorage.removeItem(this.CACHE_KEY);
    this.member = null;
    this.cart = [];
    this.orders = [];
    this.salesHistory = [];
    this.pricingMap = {};
  },

  fmtMoney: function(n) {
    const num = Number(n);
    return Number.isFinite(num) ? ('NT$ ' + Math.round(num).toLocaleString()) : 'NT$ 0';
  },

  showToast: function(text) {
    const el = document.getElementById('mp-toast');
    if (!el) return;
    el.textContent = String(text || '');
    el.classList.add('show');
    if (this._toastTimer) clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
  },

  _setBoxMsg: function(elId, type, text) {
    const el = document.getElementById(elId);
    if (!el) return;
    if (!text) {
      el.textContent = '';
      el.className = 'mp-msg';
      return;
    }
    el.textContent = text;
    el.className = 'mp-msg show ' + (type === 'ok' ? 'ok' : 'err');
  },

  _resolveSafeRedirect: function() {
    const params = new URLSearchParams(window.location.search);
    const raw = String(params.get('redirect') || '').trim();
    const allowList = {
      'index.html': './index.html',
      './index.html': './index.html',
      'products.html': './products.html',
      './products.html': './products.html'
    };
    return allowList[raw] || '';
  },

  apiPost: async function(action, payload, withToken) {
    if (typeof CONFIG === 'undefined' || !CONFIG.GAS_API_URL) {
      throw new Error('系統尚未設定連線端點（js/config.js）');
    }
    const body = { action: action, ...(payload || {}) };
    if (withToken !== false) body.memberToken = this.getToken();

    const res = await fetch(CONFIG.GAS_API_URL, {
      method: 'POST',
      body: JSON.stringify(body)
    });
    if (!res.ok) throw new Error('伺服器連線異常（HTTP ' + res.status + '）');
    return res.json();
  },

  _handleAuthError: function(message) {
    const msg = String(message || '');
    if (msg.includes('Unauthorized')) {
      this._clearLocalSession();
      this._showAuthView();
      this._setBoxMsg('mp-login-msg', 'err', msg.replace(/^Unauthorized:\s*/, '') || '登入憑證已逾時，請重新驗證統編');
      return true;
    }
    return false;
  },

  // ================= 1. 啟動流程與認證切換 =================

  _applyInitialUrlTab: function() {
    const params = new URLSearchParams(window.location.search);
    const tab = String(params.get('tab') || '').trim().toLowerCase();
    if (tab === 'apply') this._switchAuthTab('apply');
    if (tab === 'cart' || tab === 'orders' || tab === 'history') this.activeDashTab = tab;
  },

  _boot: async function() {
    this._loadPublicPolicy();
    if (this.getToken()) {
      const ok = await this.loadMemberBundle(true);
      if (ok) {
        this._showDashboardView();
        return;
      }
    }
    this._showAuthView();
  },

  _loadPublicPolicy: async function() {
    try {
      if (typeof CONFIG === 'undefined' || !CONFIG.GAS_API_URL) return;
      const res = await fetch(CONFIG.GAS_API_URL + '?action=getMemberAuthPolicy');
      const json = await res.json();
      if (json.status !== 'success' || !json.policy) return;
      this.policy = json.policy;

      const noticeEl = document.getElementById('mp-auth-notice');
      if (noticeEl && this.policy.applyNotice) {
        noticeEl.textContent = '';
        const strong = document.createElement('strong');
        strong.textContent = '經銷專區說明：';
        noticeEl.appendChild(strong);
        noticeEl.appendChild(document.createTextNode(this.policy.applyNotice + '。'));
      }

      const phone4Wrap = document.getElementById('mp-login-phone4-wrap');
      if (phone4Wrap) {
        phone4Wrap.style.display = this.policy.requirePhoneLast4 ? 'block' : 'none';
      }
    } catch (_) {}
  },

  _bindAuthEvents: function() {
    const tabLogin = document.getElementById('mp-tab-btn-login');
    const tabApply = document.getElementById('mp-tab-btn-apply');
    const jumpApply = document.getElementById('mp-btn-jump-apply');
    if (tabLogin) tabLogin.addEventListener('click', () => this._switchAuthTab('login'));
    if (tabApply) tabApply.addEventListener('click', () => this._switchAuthTab('apply'));
    if (jumpApply) jumpApply.addEventListener('click', () => this._switchAuthTab('apply'));

    const loginForm = document.getElementById('mp-login-form');
    if (loginForm) loginForm.addEventListener('submit', e => { e.preventDefault(); this.submitLogin(); });

    const applyForm = document.getElementById('mp-apply-form');
    if (applyForm) applyForm.addEventListener('submit', e => { e.preventDefault(); this.submitApplication(); });

    // 統編欄位自動僅留數字
    ['mp-login-taxid', 'mp-app-taxid', 'mp-login-phone4'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', () => { el.value = el.value.replace(/\D/g, ''); });
    });
  },

  _bindDashEvents: function() {
    document.querySelectorAll('.mp-dash-tab[data-panel]').forEach(btn => {
      btn.addEventListener('click', () => this.switchDashTab(btn.getAttribute('data-panel')));
    });

    const btnRefresh = document.getElementById('mp-btn-refresh');
    if (btnRefresh) btnRefresh.addEventListener('click', () => this.loadMemberBundle(false, true));

    const btnLogout = document.getElementById('mp-btn-logout-top');
    if (btnLogout) btnLogout.addEventListener('click', () => this.logout());
  },

  _switchAuthTab: function(which) {
    const isLogin = which !== 'apply';
    document.getElementById('mp-tab-btn-login')?.classList.toggle('active', isLogin);
    document.getElementById('mp-tab-btn-apply')?.classList.toggle('active', !isLogin);
    const lf = document.getElementById('mp-login-form');
    const af = document.getElementById('mp-apply-form');
    if (lf) lf.style.display = isLogin ? 'block' : 'none';
    if (af) af.style.display = isLogin ? 'none' : 'block';
    this._setBoxMsg('mp-login-msg', '', '');
    this._setBoxMsg('mp-apply-msg', '', '');
  },

  _showAuthView: function() {
    const authSec = document.getElementById('mp-auth-section');
    const dashSec = document.getElementById('mp-dashboard-section');
    const logoutBtn = document.getElementById('mp-btn-logout-top');
    if (authSec) authSec.style.display = 'block';
    if (dashSec) dashSec.style.display = 'none';
    if (logoutBtn) logoutBtn.style.display = 'none';
  },

  _showDashboardView: function() {
    const authSec = document.getElementById('mp-auth-section');
    const dashSec = document.getElementById('mp-dashboard-section');
    const logoutBtn = document.getElementById('mp-btn-logout-top');
    if (authSec) authSec.style.display = 'none';
    if (dashSec) dashSec.style.display = 'block';
    if (logoutBtn) logoutBtn.style.display = 'inline-flex';
    this.switchDashTab(this.activeDashTab);
    this._renderProfile();
    this._renderAllPanels();
  },

  // ================= 2. 統編登入、申請成為經銷會員與登出 =================

  submitLogin: async function() {
    if (this.isBusy) return;
    const taxId = (document.getElementById('mp-login-taxid')?.value || '').replace(/\D/g, '').trim();
    const phone4 = (document.getElementById('mp-login-phone4')?.value || '').replace(/\D/g, '').trim();

    if (!/^\d{8}$/.test(taxId)) {
      this._setBoxMsg('mp-login-msg', 'err', '請輸入正確的 8 碼公司統一編號');
      return;
    }
    if (this.policy && this.policy.requirePhoneLast4 && phone4.length !== 4) {
      this._setBoxMsg('mp-login-msg', 'err', '請輸入登記聯絡電話末 4 碼');
      return;
    }

    this.isBusy = true;
    this._setBoxMsg('mp-login-msg', '', '');
    const btn = document.getElementById('mp-btn-login-submit');
    if (btn) { btn.disabled = true; btn.textContent = '驗證經銷身分中...'; }

    try {
      const json = await this.apiPost('memberLoginByTaxId', { taxId: taxId, phoneLast4: phone4 }, false);
      if (json.status !== 'success' || !json.data || !json.data.memberToken) {
        throw new Error(json.message || '統編驗證失敗');
      }

      sessionStorage.setItem(this.TOKEN_KEY, json.data.memberToken);
      this.member = json.data.member || null;
      await this.loadMemberBundle(false);

      const safeBack = this._resolveSafeRedirect();
      if (safeBack) {
        window.location.href = safeBack;
        return;
      }

      this._showDashboardView();
      this.showToast(`歡迎回來，${this.member ? this.member.name : '經銷夥伴'}！已解鎖專屬批價`);
    } catch (err) {
      const cleanMsg = String(err.message || err).replace(/^Unauthorized:\s*/, '');
      this._setBoxMsg('mp-login-msg', 'err', cleanMsg);
    } finally {
      this.isBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = '驗證統編並解鎖經銷批價'; }
    }
  },

  submitApplication: async function() {
    if (this.isBusy) return;
    const name = (document.getElementById('mp-app-company')?.value || '').trim();
    const taxId = (document.getElementById('mp-app-taxid')?.value || '').replace(/\D/g, '').trim();
    const contactName = (document.getElementById('mp-app-contact')?.value || '').trim();
    const phone = (document.getElementById('mp-app-phone')?.value || '').replace(/\D/g, '').trim();
    const address = (document.getElementById('mp-app-address')?.value || '').trim();
    const note = (document.getElementById('mp-app-note')?.value || '').trim();

    if (!name) { this._setBoxMsg('mp-apply-msg', 'err', '請填寫公司行號或店面名稱'); return; }
    if (!/^\d{8}$/.test(taxId)) { this._setBoxMsg('mp-apply-msg', 'err', '請填寫正確的 8 碼公司統一編號'); return; }
    if (!contactName) { this._setBoxMsg('mp-apply-msg', 'err', '請填寫主要聯絡人姓名'); return; }
    if (phone.length < 8) { this._setBoxMsg('mp-apply-msg', 'err', '請填寫正確的聯絡電話'); return; }

    this.isBusy = true;
    this._setBoxMsg('mp-apply-msg', '', '');
    const btn = document.getElementById('mp-btn-apply-submit');
    if (btn) { btn.disabled = true; btn.textContent = '送出申請資料中...'; }

    try {
      const json = await this.apiPost('submitPublicMemberApplication', {
        name: name, taxId: taxId, contactName: contactName,
        phone: phone, address: address, note: note
      }, false);
      if (json.status !== 'success') throw new Error(json.message || '申請送出失敗');

      const appId = json.data && json.data.app_id ? `（申請編號：${json.data.app_id}）` : '';
      this._setBoxMsg('mp-apply-msg', 'ok', `申請已送出${appId}！我們將於審核通過後開通您的經銷批價權限，屆時直接輸入統編即可登入。`);
      document.getElementById('mp-apply-form')?.reset();
    } catch (err) {
      this._setBoxMsg('mp-apply-msg', 'err', String(err.message || err));
    } finally {
      this.isBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = '送出經銷會員申請'; }
    }
  },

  logout: async function() {
    const tk = this.getToken();
    if (tk) {
      try { await this.apiPost('memberLogout', { memberToken: tk }, false); } catch (_) {}
    }
    this._clearLocalSession();
    this._showAuthView();
    const inp = document.getElementById('mp-login-taxid');
    if (inp) inp.value = '';
    this.showToast('已安全登出經銷會員專區');
  },

  // ================= 3. 載入會員完整資料包與分頁渲染 =================

  loadMemberBundle: async function(silentFail, showToastMsg) {
    const btn = document.getElementById('mp-btn-refresh');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 同步中...'; }

    try {
      const json = await this.apiPost('memberGetSessionBundle', {
        includePricing: true, includeOrders: true
      }, true);
      if (json.status !== 'success' || !json.data) {
        if (!silentFail && this._handleAuthError(json.message)) return false;
        throw new Error(json.message || '讀取會員資料失敗');
      }

      const d = json.data;
      this.member = d.member || null;
      this.pricingMap = d.pricingMap || {};
      this.cart = Array.isArray(d.cart) ? d.cart : [];
      this.orders = Array.isArray(d.orders) ? d.orders : [];
      this.salesHistory = Array.isArray(d.salesHistory) ? d.salesHistory : [];

      this._saveSessionCache(d);
      this._renderProfile();
      this._renderAllPanels();
      if (showToastMsg) this.showToast('✅ 已同步最新購物車與訂單進度');
      return true;
    } catch (err) {
      if (silentFail) {
        this._clearLocalSession();
      } else {
        this.showToast('❌ 同步失敗：' + err.message);
      }
      return false;
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '🔄 重新整理'; }
    }
  },

  switchDashTab: function(panelKey) {
    this.activeDashTab = panelKey || 'cart';
    document.querySelectorAll('.mp-dash-tab').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-panel') === this.activeDashTab);
    });
    document.querySelectorAll('.mp-panel').forEach(p => p.classList.remove('active'));
    document.getElementById('mp-panel-' + this.activeDashTab)?.classList.add('active');
  },

  _renderProfile: function() {
    const nameEl = document.getElementById('mp-profile-name');
    const metaEl = document.getElementById('mp-profile-meta');
    if (!this.member || !nameEl || !metaEl) return;

    nameEl.textContent = this.member.name || '合作經銷夥伴';
    metaEl.textContent = '';

    const items = [
      `統編：${this.member.taxId || '-'}`,
      `會員編號：${this.member.member_id || '-'}`,
      `聯絡人：${this.member.contactName || '-'}`,
      this.member.phoneMasked ? `電話：${this.member.phoneMasked}` : ''
    ].filter(Boolean);

    const tierPill = document.createElement('span');
    tierPill.className = 'mp-pill mp-pill-ok';
    tierPill.textContent = `專屬等級：${this.member.tier || '一般經銷'}`;
    metaEl.appendChild(tierPill);

    const infoSpan = document.createElement('span');
    infoSpan.textContent = items.join(' ｜ ');
    metaEl.appendChild(infoSpan);
  },

  _renderAllPanels: function() {
    const cartUnits = this.cart.reduce((s, x) => s + Number(x.qty || 0), 0);
    const tCart = document.getElementById('mp-dtab-cart');
    const tOrd = document.getElementById('mp-dtab-orders');
    const tHis = document.getElementById('mp-dtab-history');
    if (tCart) tCart.textContent = `🛒 經銷購物車 (${cartUnits})`;
    if (tOrd) tOrd.textContent = `📦 我的訂單進度 (${this.orders.length})`;
    if (tHis) tHis.textContent = `📜 歷史成交與一鍵復購 (${this.salesHistory.length})`;

    this._renderCartPanel();
    this._renderOrdersPanel();
    this._renderHistoryPanel();
  },

  _stockPillClass: function(statusText) {
    if (statusText === '現貨充足') return 'mp-pill mp-pill-ok';
    if (statusText === '少量現貨') return 'mp-pill mp-pill-warn';
    return 'mp-pill mp-pill-err';
  },

  // ================= 4. 面板 1：經銷購物車與自助送單 =================

  _renderCartPanel: function() {
    const root = document.getElementById('mp-cart-root');
    if (!root) return;
    root.textContent = '';

    if (this.cart.length === 0) {
      const card = document.createElement('div');
      card.className = 'mp-card mp-empty';
      const p = document.createElement('p');
      p.textContent = '您的經銷購物車目前是空的。';
      const goBtn = document.createElement('a');
      goBtn.href = './products.html';
      goBtn.className = 'mp-btn mp-btn-primary';
      goBtn.style.marginTop = '8px';
      goBtn.textContent = '🛍️ 前往所有商品目錄挑選（已顯示專屬批價）';
      card.appendChild(p);
      card.appendChild(goBtn);
      root.appendChild(card);
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'mp-cart-grid';

    // 左欄：購物車商品清單
    const leftCard = document.createElement('div');
    leftCard.className = 'mp-card';

    const leftHead = document.createElement('div');
    leftHead.style.cssText = 'display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;';
    const lhTitle = document.createElement('strong');
    lhTitle.style.fontSize = '15px';
    lhTitle.textContent = `購物車明細（共 ${this.cart.length} 款）`;
    const btnClr = document.createElement('button');
    btnClr.type = 'button'; btnClr.className = 'mp-btn mp-btn-outline mp-btn-sm';
    btnClr.textContent = '清空購物車';
    btnClr.addEventListener('click', () => this.clearCart());
    leftHead.appendChild(lhTitle); leftHead.appendChild(btnClr);
    leftCard.appendChild(leftHead);

    let totalUnits = 0;
    let totalAmount = 0;

    this.cart.forEach(item => {
      totalUnits += Number(item.qty || 0);
      totalAmount += Number(item.subtotal || 0);

      const row = document.createElement('div');
      row.className = 'mp-cart-item';

      const info = document.createElement('div');
      info.style.flex = '1';
      info.style.minWidth = '190px';

      const titleLine = document.createElement('div');
      const skuStrong = document.createElement('strong');
      skuStrong.textContent = item.productId;
      titleLine.appendChild(skuStrong);

      const stPill = document.createElement('span');
      stPill.className = this._stockPillClass(item.stockStatus);
      stPill.style.marginLeft = '6px';
      stPill.textContent = item.stockStatus || '現貨充足';
      titleLine.appendChild(stPill);

      if (item.isSpecialPrice) {
        const sp = document.createElement('span');
        sp.className = 'mp-pill mp-pill-warn';
        sp.style.marginLeft = '4px';
        sp.textContent = '🏷️ 特價品';
        titleLine.appendChild(sp);
      }

      const nameDiv = document.createElement('div');
      nameDiv.style.cssText = 'font-size:13.5px; color:#44403c; margin-top:2px;';
      nameDiv.textContent = item.name;

      const priceDiv = document.createElement('div');
      priceDiv.style.cssText = 'font-size:12.5px; color:var(--accent-dark); font-weight:600; margin-top:2px;';
      const hasDiscount = item.retailPrice > item.unitPrice;
      priceDiv.textContent = `經銷單價 ${this.fmtMoney(item.unitPrice)}` +
        (hasDiscount ? `（原定價 ${this.fmtMoney(item.retailPrice)}）` : '');

      info.appendChild(titleLine); info.appendChild(nameDiv); info.appendChild(priceDiv);

      const right = document.createElement('div');
      right.style.cssText = 'display:flex; align-items:center; gap:10px; flex-wrap:wrap;';

      const qtyCtrl = document.createElement('div');
      qtyCtrl.className = 'mp-qty-ctrl';

      const bMin = document.createElement('button');
      bMin.type = 'button'; bMin.className = 'mp-btn mp-btn-outline mp-btn-sm'; bMin.textContent = '－';
      bMin.addEventListener('click', () => this.updateCartItemQty(item.productId, Math.max(0, item.qty - 1)));

      const qInp = document.createElement('input');
      qInp.type = 'number'; qInp.min = '1'; qInp.className = 'mp-input mp-qty-input';
      qInp.value = String(item.qty);
      qInp.addEventListener('change', () => {
        const nextQty = Math.max(0, Math.floor(Number(qInp.value) || 0));
        this.updateCartItemQty(item.productId, nextQty);
      });

      const bPlus = document.createElement('button');
      bPlus.type = 'button'; bPlus.className = 'mp-btn mp-btn-outline mp-btn-sm'; bPlus.textContent = '＋';
      bPlus.addEventListener('click', () => this.updateCartItemQty(item.productId, item.qty + 1));

      qtyCtrl.appendChild(bMin); qtyCtrl.appendChild(qInp); qtyCtrl.appendChild(bPlus);

      const subEl = document.createElement('strong');
      subEl.style.cssText = 'min-width:86px; text-align:right; color:var(--ink);';
      subEl.textContent = this.fmtMoney(item.subtotal);

      const bDel = document.createElement('button');
      bDel.type = 'button'; bDel.className = 'mp-btn mp-btn-danger mp-btn-sm'; bDel.textContent = '✕';
      bDel.addEventListener('click', () => this.updateCartItemQty(item.productId, 0));

      right.appendChild(qtyCtrl); right.appendChild(subEl); right.appendChild(bDel);
      row.appendChild(info); row.appendChild(right);
      leftCard.appendChild(row);
    });

    // 右欄：取貨方式與送出訂單
    const rightCard = document.createElement('div');
    rightCard.className = 'mp-card';

    const rhTitle = document.createElement('strong');
    rhTitle.style.cssText = 'display:block; font-size:15px; margin-bottom:12px;';
    rhTitle.textContent = '送出經銷採購訂單';
    rightCard.appendChild(rhTitle);

    const pickField = document.createElement('div'); pickField.className = 'mp-field';
    const pickLbl = document.createElement('label'); pickLbl.className = 'mp-label'; pickLbl.textContent = '取貨／配送方式 *';
    const pickSel = document.createElement('select'); pickSel.className = 'mp-select';
    [
      { v: '宅配寄送', l: '🚚 宅配寄送（倉庫備齊後寄出）' },
      { v: '門市自取', l: '🏪 門市自取（倉庫備妥送至門市專區通知領取）' },
      { v: '倉庫自取', l: '📦 倉庫自取（預約至倉庫現場點交）' }
    ].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l;
      if (this.pickupMethod === o.v) opt.selected = true;
      pickSel.appendChild(opt);
    });
    pickSel.addEventListener('change', () => { this.pickupMethod = pickSel.value; this._renderCartPanel(); });
    pickField.appendChild(pickLbl); pickField.appendChild(pickSel);
    rightCard.appendChild(pickField);

    if (this.pickupMethod === '宅配寄送') {
      const addrField = document.createElement('div'); addrField.className = 'mp-field';
      const addrLbl = document.createElement('label'); addrLbl.className = 'mp-label'; addrLbl.textContent = '本次寄送地址（選填，留空依建檔地址）';
      const addrInp = document.createElement('input');
      addrInp.type = 'text'; addrInp.className = 'mp-input'; addrInp.maxLength = 200;
      addrInp.placeholder = '若需寄往其他收件地址請填寫';
      addrInp.value = this.shippingAddress;
      addrInp.addEventListener('input', () => { this.shippingAddress = addrInp.value; });
      addrField.appendChild(addrLbl); addrField.appendChild(addrInp);
      rightCard.appendChild(addrField);
    }

    const noteField = document.createElement('div'); noteField.className = 'mp-field';
    const noteLbl = document.createElement('label'); noteLbl.className = 'mp-label'; noteLbl.textContent = '訂單備註（選填）';
    const noteInp = document.createElement('textarea');
    noteInp.className = 'mp-textarea'; noteInp.rows = 2; noteInp.maxLength = 240;
    noteInp.placeholder = '例：預計取貨時間、三聯發票抬頭或特殊包裝需求';
    noteInp.value = this.orderNote;
    noteInp.addEventListener('input', () => { this.orderNote = noteInp.value; });
    noteField.appendChild(noteLbl); noteField.appendChild(noteInp);
    rightCard.appendChild(noteField);

    const sumBox = document.createElement('div');
    sumBox.style.cssText = 'padding:12px; border-radius:10px; background:var(--surface-soft); border:1px solid var(--border); margin-bottom:14px;';
    const sLine1 = document.createElement('div');
    sLine1.style.cssText = 'display:flex; justify-content:space-between; font-size:13px; color:#57534e;';
    const s1L = document.createElement('span'); s1L.textContent = `採購總件數`;
    const s1R = document.createElement('span'); s1R.textContent = `${totalUnits} 件`;
    sLine1.appendChild(s1L); sLine1.appendChild(s1R);

    const sLine2 = document.createElement('div');
    sLine2.style.cssText = 'display:flex; justify-content:space-between; font-size:17px; font-weight:700; color:var(--ink); margin-top:6px; padding-top:6px; border-top:1px dashed var(--border);';
    const s2L = document.createElement('span'); s2L.textContent = '預估採購總額';
    const s2R = document.createElement('span'); s2R.textContent = this.fmtMoney(totalAmount);
    sLine2.appendChild(s2L); sLine2.appendChild(s2R);
    sumBox.appendChild(sLine1); sumBox.appendChild(sLine2);
    rightCard.appendChild(sumBox);

    const btnCheckout = document.createElement('button');
    btnCheckout.type = 'button'; btnCheckout.id = 'mp-btn-checkout';
    btnCheckout.className = 'mp-btn mp-btn-primary mp-btn-full';
    btnCheckout.textContent = `確認送出訂單（${this.pickupMethod}）`;
    btnCheckout.addEventListener('click', () => this.submitCheckout());
    rightCard.appendChild(btnCheckout);

    const hint = document.createElement('p');
    hint.style.cssText = 'font-size:11.5px; color:var(--muted); margin:10px 0 0; line-height:1.6;';
    hint.textContent = '送單後系統將立即為您鎖定現貨；若有「需調貨預訂」商品，客服將於確認交期後通知您。';
    rightCard.appendChild(hint);

    grid.appendChild(leftCard); grid.appendChild(rightCard);
    root.appendChild(grid);
  },

  updateCartItemQty: async function(productId, qty) {
    if (this.isBusy) return;
    this.isBusy = true;
    try {
      const json = await this.apiPost('memberUpsertCart', {
        productId: productId, qty: qty, mode: 'SET'
      }, true);
      if (json.status !== 'success') { if (this._handleAuthError(json.message)) return; throw new Error(json.message); }
      this.cart = (json.data && Array.isArray(json.data.cart)) ? json.data.cart : [];
      this._saveSessionCache({ member: this.member, pricingMap: this.pricingMap, cart: this.cart });
      this._renderAllPanels();
      this.showToast(qty <= 0 ? '已從購物車移除商品' : '已更新商品數量');
    } catch (err) {
      alert('❌ 更新購物車失敗：' + err.message);
    } finally {
      this.isBusy = false;
    }
  },

  clearCart: async function() {
    if (this.isBusy || this.cart.length === 0) return;
    if (!confirm('確定要清空目前購物車內的所有商品嗎？')) return;
    this.isBusy = true;
    try {
      const json = await this.apiPost('memberClearCart', {}, true);
      if (json.status !== 'success') { if (this._handleAuthError(json.message)) return; throw new Error(json.message); }
      this.cart = [];
      this._saveSessionCache({ member: this.member, pricingMap: this.pricingMap, cart: [] });
      this._renderAllPanels();
      this.showToast('購物車已清空');
    } catch (err) {
      alert('❌ 清空失敗：' + err.message);
    } finally {
      this.isBusy = false;
    }
  },

  submitCheckout: async function() {
    if (this.isBusy || this.cart.length === 0) return;
    if (!confirm(`確定送出此筆經銷採購訂單？\n• 取貨方式：${this.pickupMethod}\n• 款數：${this.cart.length} 款`)) return;

    this.isBusy = true;
    const btn = document.getElementById('mp-btn-checkout');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 鎖定庫存送單中...'; }

    try {
      const json = await this.apiPost('memberCheckout', {
        pickupMethod: this.pickupMethod,
        shippingAddress: this.shippingAddress.trim(),
        note: this.orderNote.trim()
      }, true);
      if (json.status !== 'success') { if (this._handleAuthError(json.message)) return; throw new Error(json.message); }

      const d = json.data || {};
      this.orderNote = '';
      alert(
        `✅ 訂單送出成功！\n• 訂單編號：${d.order_id || ''}\n• 取貨方式：${d.pickupMethod || this.pickupMethod}\n• 預估總額：${this.fmtMoney(d.estimatedTotal || 0)}` +
        (d.needsRestockConfirm ? '\n⚠️ 本單含需調貨品項，門市人員將儘速與您確認交期。' : '')
      );
      this.activeDashTab = 'orders';
      await this.loadMemberBundle(false);
      this.switchDashTab('orders');
    } catch (err) {
      alert('❌ 送出訂單失敗：' + err.message);
    } finally {
      this.isBusy = false;
      if (btn) btn.disabled = false;
    }
  },

  // ================= 5. 面板 2：我的訂單進度與匯款後五碼回報 =================

  _renderOrdersPanel: function() {
    const root = document.getElementById('mp-orders-root');
    if (!root) return;
    root.textContent = '';

    if (this.orders.length === 0) {
      const card = document.createElement('div');
      card.className = 'mp-card mp-empty';
      card.textContent = '目前尚無進行中或歷史採購訂單紀錄。';
      root.appendChild(card);
      return;
    }

    this.orders.forEach(ord => {
      const isClosed = ord.status === '已轉銷售' || ord.status === '已取消';
      const isPickupReady = ord.pickupStatus === '已到門市待自取';
      const card = document.createElement('div');
      card.className = 'mp-order-card';
      if (isPickupReady) card.style.borderColor = '#86efac';

      const head = document.createElement('div');
      head.className = 'mp-order-head';

      const left = document.createElement('div');
      const idLine = document.createElement('div');
      idLine.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;';
      const idStrong = document.createElement('strong');
      idStrong.style.fontSize = '15px';
      idStrong.textContent = ord.order_id;

      const stPill = document.createElement('span');
      stPill.className = 'mp-pill ' + (
        ord.status === '已轉銷售' || isPickupReady ? 'mp-pill-ok'
          : (ord.status === '已取消' ? '' : (ord.status.includes('警戒') ? 'mp-pill-err' : 'mp-pill-warn'))
      );
      stPill.textContent = ord.status;

      const pickPill = document.createElement('span');
      pickPill.className = 'mp-pill';
      pickPill.textContent = `${ord.pickupMethod || '宅配寄送'}${ord.pickupStatus ? '・' + ord.pickupStatus : ''}`;

      idLine.appendChild(idStrong); idLine.appendChild(stPill); idLine.appendChild(pickPill);

      if (ord.remittanceCode) {
        const remPill = document.createElement('span');
        remPill.className = 'mp-pill mp-pill-ok';
        remPill.textContent = `已回報後五碼：${ord.remittanceCode}`;
        idLine.appendChild(remPill);
      }

      const subLine = document.createElement('div');
      subLine.style.cssText = 'font-size:12px; color:var(--muted); margin-top:4px;';
      subLine.textContent = `送單時間：${ord.createdAt} ｜ 預估總額：${this.fmtMoney(ord.estimatedTotal)}`;

      left.appendChild(idLine); left.appendChild(subLine);

      const right = document.createElement('div');
      right.style.cssText = 'display:flex; gap:6px; flex-wrap:wrap;';
      if (!isClosed) {
        const btnRemit = document.createElement('button');
        btnRemit.type = 'button';
        btnRemit.className = 'mp-btn mp-btn-outline mp-btn-sm';
        btnRemit.textContent = ord.remittanceCode ? '修改匯款後五碼' : '💳 回報匯款後五碼';
        btnRemit.addEventListener('click', () => this.reportRemittance(ord));
        right.appendChild(btnRemit);
      }
      if (Array.isArray(ord.items) && ord.items.length > 0) {
        const btnReadd = document.createElement('button');
        btnReadd.type = 'button';
        btnReadd.className = 'mp-btn mp-btn-outline mp-btn-sm';
        btnReadd.textContent = '🔄 整單加回購物車';
        btnReadd.addEventListener('click', () => this.readdItemsToCart(ord.items));
        right.appendChild(btnReadd);
      }

      head.appendChild(left); head.appendChild(right);
      card.appendChild(head);

      if (Array.isArray(ord.items) && ord.items.length > 0) {
        const itemsBox = document.createElement('div');
        itemsBox.className = 'mp-order-items';
        ord.items.forEach(it => {
          const r = document.createElement('div');
          r.className = 'mp-order-item-row';
          const l = document.createElement('span');
          l.textContent = `[${it.productId}] ${it.name} × ${it.qty}`;
          const rr = document.createElement('span');
          rr.textContent = this.fmtMoney(it.subtotal);
          r.appendChild(l); r.appendChild(rr);
          itemsBox.appendChild(r);
        });
        card.appendChild(itemsBox);
      }
      root.appendChild(card);
    });
  },

  reportRemittance: async function(ord) {
    const code = prompt(`請輸入訂單 [${ord.order_id}] 之匯款帳號末 5 碼數字：`, ord.remittanceCode || '');
    if (code === null) return;
    const clean = code.replace(/\D/g, '').trim();
    if (!/^\d{5}$/.test(clean)) {
      alert('請輸入剛好 5 位數字的匯款帳號後五碼！');
      return;
    }

    try {
      const json = await this.apiPost('memberReportRemittance', {
        order_id: ord.order_id, remittanceCode: clean
      }, true);
      if (json.status !== 'success') { if (this._handleAuthError(json.message)) return; throw new Error(json.message); }
      this.showToast(`✅ 已回報匯款後五碼：${clean}`);
      await this.loadMemberBundle(false);
    } catch (err) {
      alert('❌ 回報失敗：' + err.message);
    }
  },

  // ================= 6. 面板 3：歷史成交紀錄與一鍵復購 =================

  _renderHistoryPanel: function() {
    const root = document.getElementById('mp-history-root');
    if (!root) return;
    root.textContent = '';

    if (this.salesHistory.length === 0) {
      const card = document.createElement('div');
      card.className = 'mp-card mp-empty';
      card.textContent = '近 6 個月尚無正式成交紀錄。';
      root.appendChild(card);
      return;
    }

    this.salesHistory.forEach(sale => {
      const card = document.createElement('div');
      card.className = 'mp-order-card';

      const head = document.createElement('div');
      head.className = 'mp-order-head';

      const left = document.createElement('div');
      const idStrong = document.createElement('strong');
      idStrong.style.fontSize = '15px';
      idStrong.textContent = sale.sale_id;
      const meta = document.createElement('div');
      meta.style.cssText = 'font-size:12px; color:var(--muted); margin-top:3px;';
      meta.textContent = `成交時間：${sale.createdAt} ｜ ${sale.channel || '經銷成交'} ｜ ${sale.paymentMethod || ''} ｜ 實收 ${this.fmtMoney(sale.netTotal)}`;
      left.appendChild(idStrong); left.appendChild(meta);

      const btnReadd = document.createElement('button');
      btnReadd.type = 'button';
      btnReadd.className = 'mp-btn mp-btn-accent mp-btn-sm';
      btnReadd.textContent = '🔄 一鍵復購加回購物車';
      btnReadd.addEventListener('click', () => this.readdItemsToCart(sale.items || []));

      head.appendChild(left); head.appendChild(btnReadd);
      card.appendChild(head);

      if (Array.isArray(sale.items) && sale.items.length > 0) {
        const itemsBox = document.createElement('div');
        itemsBox.className = 'mp-order-items';
        sale.items.forEach(it => {
          const r = document.createElement('div');
          r.className = 'mp-order-item-row';
          const l = document.createElement('span');
          l.textContent = `[${it.productId}] ${it.name} × ${it.qty}`;
          const rr = document.createElement('span');
          rr.textContent = this.fmtMoney(it.subtotal);
          r.appendChild(l); r.appendChild(rr);
          itemsBox.appendChild(r);
        });
        card.appendChild(itemsBox);
      }
      root.appendChild(card);
    });
  },

  readdItemsToCart: async function(items) {
    if (this.isBusy || !Array.isArray(items) || items.length === 0) return;
    this.isBusy = true;
    try {
      const json = await this.apiPost('memberReaddHistoryToCart', {
        items: items.map(it => ({ productId: it.productId, qty: it.qty }))
      }, true);
      if (json.status !== 'success') { if (this._handleAuthError(json.message)) return; throw new Error(json.message); }
      this.cart = (json.data && Array.isArray(json.data.cart)) ? json.data.cart : [];
      this._saveSessionCache({ member: this.member, pricingMap: this.pricingMap, cart: this.cart });
      this._renderAllPanels();
      this.switchDashTab('cart');
      this.showToast(`✅ 已將 ${json.data?.addedCount || items.length} 款商品加回經銷購物車`);
    } catch (err) {
      alert('❌ 一鍵復購失敗：' + err.message);
    } finally {
      this.isBusy = false;
    }
  }
};

document.addEventListener('DOMContentLoaded', () => window.MeyaMemberPortal.init());
