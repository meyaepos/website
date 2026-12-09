/**
 * 檔案路徑：/js/mobile/pick-transfer.js
 * 模組：手機現場作業核心中樞（雙密碼登入與 2FA 待機 ＋ 雙模掃碼 ＋ 四層儲位動線撿貨與門市自取 ＋ 急調與調撥）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 所有受保護資料、儲位更新與交易一律透過 POST JSON Body 驗證 Session Token，前端零硬編碼密鑰或試算表 ID
 * 3. 登出時主動呼叫後端 adminLogout 註銷憑證，立即停止相機串流並清空記憶體商品、儲位、訂單與調撥資料
 * 4. 撿貨防拿錯核對、移交門市自取鎖倉、儲位修改留痕與調撥掃碼二核均採前端防呆＋後端 LockService 原子鎖定雙重保護
 */
window.MobileOps = {
  activeTab: 'pick',
  isLoading: false,
  isSubmitting: false,

  admin: null,
  products: [],
  productsByNormId: {},
  members: [],
  tierRules: [],
  salespeople: [],
  orders: [],
  transfers: [],
  transferKpis: null,

  // 模式 1：真實倉庫訂單撿貨與門市自取狀態
  activeOrderId: '',
  pickCounts: {},
  pickPayment: '匯款',
  pickInvoiceType: '三聯式',

  // 模式 2：調撥檢視與現場移倉狀態
  transferStatusFilter: '待下架確認',
  quickTrFrom: '倉庫',
  quickTrTo: '門市',
  quickTrOpen: false,

  _html5Qr: null,
  _camRunning: false,
  _lastCamCode: '',
  _lastCamTime: 0,
  _toastTimer: null,
  _twoFaTimer: null,
  _challengeId: '',

  init: function() {
    this._bindCoreEvents();
    if (window.MobileStockCashier && typeof MobileStockCashier.init === 'function') {
      MobileStockCashier.init();
    }
    this.initAuth();
  },

  // ================= 0. 基礎工具、儲位即時編輯與通知 =================

  getSessionToken: function() {
    return sessionStorage.getItem('MEYA_SESSION_TOKEN') || '';
  },

  normalizeCode: function(raw) {
    if (window.ScannerEngine && typeof ScannerEngine.normalizeCode === 'function') {
      return ScannerEngine.normalizeCode(raw);
    }
    let s = String(raw === null || raw === undefined ? '' : raw);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    return s.toUpperCase().replace(/[^A-Z0-9\-]/g, '').trim().slice(0, 64);
  },

  fmtMoney: function(val) {
    const n = Number(val);
    return Number.isFinite(n) ? ('NT$ ' + Math.round(n).toLocaleString()) : 'NT$ 0';
  },

  getLocAvail: function(prod, loc) {
    if (!prod) return 0;
    if (loc === '門市') return Number(prod.stAvailable || 0);
    return Number(prod.whAvailable !== undefined ? prod.whAvailable : (prod.available || 0));
  },

  createLocBadge: function(locText, siteType, options) {
    if (window.MeyaLocationWidget && typeof MeyaLocationWidget.createBadge === 'function') {
      return MeyaLocationWidget.createBadge(locText, siteType, options);
    }
    const span = document.createElement('span');
    span.className = 'm-pill ' + (siteType === '門市' ? 'm-pill-st' : 'm-pill-wh');
    span.textContent = `📍 ${siteType === '門市' ? '🟩門：' : '🟦倉：'}${locText || '未設儲位'}`;
    return span;
  },

  /**
   * 全手機端統一快速設定／修改雙據點四層儲位（即時寫入主檔＋儲位異動紀錄並同步畫面）
   */
  openLocationEditor: function(prodOrId) {
    const prod = (typeof prodOrId === 'string') ? this.findProduct(prodOrId) : prodOrId;
    if (!prod) {
      this.showToast('找不到該商品主檔資料', 'err');
      return;
    }
    if (!window.MeyaLocationWidget || typeof MeyaLocationWidget.openQuickEditModal !== 'function') {
      alert('四層儲位元件尚未載入，請重新整理頁面後再試');
      return;
    }

    const liveProd = this.productsByNormId[this.normalizeCode(prod.id || prod.productId)] || prod;
    MeyaLocationWidget.openQuickEditModal({
      product: liveProd,
      onSave: async payload => {
        const json = await this.apiPost('updateProductLocations', {
          productId: payload.productId,
          whLocation: payload.whLocation,
          stLocation: payload.stLocation,
          note: payload.note || '手機現場更新儲位'
        });
        if (json.status !== 'success') {
          if (this.handleAuthFailure(json.message)) return;
          throw new Error(json.message || '更新儲位失敗');
        }
        const upd = json.data || {};
        const norm = this.normalizeCode(upd.productId || payload.productId);
        const whLoc = upd.whLocation !== undefined ? upd.whLocation : payload.whLocation;
        const stLoc = upd.stLocation !== undefined ? upd.stLocation : payload.stLocation;
        const whKey = upd.whSortKey || MeyaLocationWidget.buildSortKey(whLoc);
        const stKey = upd.stSortKey || MeyaLocationWidget.buildSortKey(stLoc);

        if (this.productsByNormId[norm]) {
          this.productsByNormId[norm].whLocation = whLoc;
          this.productsByNormId[norm].stLocation = stLoc;
          this.productsByNormId[norm].whSortKey = whKey;
          this.productsByNormId[norm].stSortKey = stKey;
        }
        this.orders.forEach(ord => {
          (ord.items || []).forEach(it => {
            if (this.normalizeCode(it.productId) === norm) {
              it.whLocation = whLoc;
              it.stLocation = stLoc;
              it.whSortKey = whKey;
              it.stSortKey = stKey;
            }
          });
        });

        this.feedback('ok');
        this.showToast(`✅ [${payload.productId}] 儲位已更新並記錄異動`, 'ok');
        this.renderPickTab();
        this.renderTransferTab();
        if (window.MobileStockCashier && typeof MobileStockCashier.renderAll === 'function') {
          MobileStockCashier.renderAll();
        }
      }
    });
  },

  findProduct: function(raw) {
    const norm = this.normalizeCode(raw);
    if (norm && this.productsByNormId[norm]) return this.productsByNormId[norm];
    const q = String(raw || '').trim().toLowerCase();
    if (!q) return null;
    return this.products.find(p => String(p.id || '').toLowerCase() === q) || null;
  },

  searchProducts: function(raw, limit) {
    const q = String(raw || '').trim().toLowerCase();
    const qNorm = this.normalizeCode(raw).toLowerCase();
    if (!q) return [];
    const maxLen = limit || 10;
    const out = [];
    for (let i = 0; i < this.products.length; i++) {
      const p = this.products[i];
      if (String(p.id || '').toLowerCase().includes(q) ||
          (qNorm && String(p.normId || '').toLowerCase().includes(qNorm)) ||
          String(p.name || '').toLowerCase().includes(q) ||
          String(p.whLocation || '').toLowerCase().includes(q) ||
          String(p.stLocation || '').toLowerCase().includes(q)) {
        out.push(p);
        if (out.length >= maxLen) break;
      }
    }
    return out;
  },

  showToast: function(msg, type) {
    const el = document.getElementById('m-toast');
    if (!el) return;
    el.textContent = String(msg || '');
    el.className = 'm-toast show ' + (type || '');
    if (this._toastTimer) clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => { el.className = 'm-toast'; }, 2800);
  },

  feedback: function(kind) {
    if (window.ScannerEngine && typeof ScannerEngine.feedback === 'function') {
      ScannerEngine.feedback(kind);
    }
  },

  apiPost: async function(action, payload) {
    if (typeof CONFIG === 'undefined' || !CONFIG.GAS_API_URL) {
      throw new Error('找不到 js/config.js 或 GAS_API_URL 尚未設定');
    }
    const res = await fetch(CONFIG.GAS_API_URL, {
      method: 'POST',
      body: JSON.stringify({
        action: action,
        token: this.getSessionToken(),
        ...(payload || {})
      })
    });
    if (!res.ok) throw new Error('HTTP 狀態異常：' + res.status);
    return res.json();
  },

  handleAuthFailure: function(message) {
    const msg = String(message || '');
    if (msg.includes('Unauthorized')) {
      alert('登入憑證無效或已逾時，請重新登入。');
      this.lockAndLogout();
      return true;
    }
    if (msg.includes('Forbidden')) {
      alert('權限不足：您的帳號無權限執行此作業。');
      return true;
    }
    return false;
  },

  // ================= 1. 登入、LINE 2FA 待機與安全登出 =================

  _bindCoreEvents: function() {
    const form = document.getElementById('m-login-form');
    if (form) form.addEventListener('submit', e => { e.preventDefault(); this.executeLogin(); });

    const btnCancel2fa = document.getElementById('m-btn-cancel-2fa');
    if (btnCancel2fa) btnCancel2fa.addEventListener('click', () => this._cancel2fa(false));

    const btnSync = document.getElementById('m-btn-sync');
    if (btnSync) btnSync.addEventListener('click', () => this.loadAllData(true));

    const btnLogout = document.getElementById('m-btn-logout');
    if (btnLogout) btnLogout.addEventListener('click', () => this.lockAndLogout());

    document.querySelectorAll('.m-nav-btn[data-mtab]').forEach(btn => {
      btn.addEventListener('click', () => this.switchTab(btn.getAttribute('data-mtab')));
    });

    const camOpen = document.getElementById('m-btn-open-cam');
    if (camOpen) camOpen.addEventListener('click', () => this.openCameraScanner());
    const camClose = document.getElementById('m-btn-close-cam');
    if (camClose) camClose.addEventListener('click', () => this.closeCameraScanner());

    const scanInp = document.getElementById('m-global-scan-input');
    if (scanInp) {
      let burst = '';
      let lastTs = 0;
      let streak = 0;

      scanInp.addEventListener('keydown', e => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const now = Date.now();
        const delta = now - lastTs;
        lastTs = now;

        if (e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter') {
          e.preventDefault();
          const fast = streak >= 2 && burst.length >= 2;
          const resolved = fast ? this.normalizeCode(burst) : String(scanInp.value || '').trim();
          burst = '';
          streak = 0;
          scanInp.value = '';
          if (resolved) this.dispatchScannedCode(resolved);
          return;
        }
        if (delta > 110) { burst = ''; streak = 0; }
        if (window.ScannerEngine && typeof ScannerEngine.extractPhysicalKeyChar === 'function') {
          const ch = ScannerEngine.extractPhysicalKeyChar(e);
          if (ch) {
            if (delta <= 110) streak++;
            burst = (burst + ch).slice(0, 64);
          }
        }
      });
    }
  },

  initAuth: async function() {
    if (this.getSessionToken()) {
      const ok = await this.loadAllData(false, true);
      if (ok) { this._unlockUI(); return; }
      sessionStorage.removeItem('MEYA_SESSION_TOKEN');
    }

    const descEl = document.getElementById('m-login-desc');
    try {
      const res = await fetch(CONFIG.GAS_API_URL + '?action=getAuthPolicy');
      const json = await res.json();
      if (json.status === 'success' && json.policy && descEl) {
        descEl.textContent = json.policy.requireLine2fa
          ? '輸入密碼後需掃描官方 LINE QR 確認身分'
          : '請輸入一般人員或超級管理員密碼（關閉分頁自動登出）';
      }
    } catch (_) {
      if (descEl) descEl.textContent = '無法連線驗證伺服器，請確認網路連線';
    }
  },

  executeLogin: async function() {
    const inp = document.getElementById('m-login-token');
    const errEl = document.getElementById('m-login-err');
    const btn = document.getElementById('m-btn-login');
    const pwd = inp ? inp.value.trim() : '';
    if (!pwd) {
      if (errEl) { errEl.textContent = '請輸入登入密碼'; errEl.style.display = 'block'; }
      return;
    }

    if (errEl) errEl.style.display = 'none';
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 驗證中...'; }

    try {
      const res = await fetch(CONFIG.GAS_API_URL, {
        method: 'POST',
        body: JSON.stringify({ action: 'adminLogin', adminToken: pwd, includeDashboard: false })
      });
      const json = await res.json();
      if (json.status !== 'success') throw new Error(json.message || '驗證失敗');

      if (json.data && json.data.requireLine2fa && json.data.challengeId) {
        this._enter2faStep(json.data);
        return;
      }

      sessionStorage.setItem('MEYA_SESSION_TOKEN', json.data.sessionToken);
      this.admin = json.data.admin || { name: '現場人員', roleGroup: '一般人員' };
      this._unlockUI();
      await this.loadAllData(false);
    } catch (err) {
      if (errEl) {
        errEl.textContent = String(err.message || err).replace(/^Unauthorized:\s*/, '');
        errEl.style.display = 'block';
      }
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '🔒 登入現場作業'; }
    }
  },

  _enter2faStep: function(chalData) {
    this._stop2faPolling();
    this._challengeId = String(chalData.challengeId || '');
    const form = document.getElementById('m-login-form');
    const panel = document.getElementById('m-login-2fa-panel');
    const qrBox = document.getElementById('m-login-2fa-qr');
    const st = document.getElementById('m-login-2fa-status');
    if (form) form.style.display = 'none';
    if (panel) panel.style.display = 'block';

    const staffLiffId = String(chalData.staffLiffId || '').trim();
    const baseDir = window.location.origin + window.location.pathname.replace(/[^/]*$/, '');
    const url = staffLiffId
      ? `https://liff.line.me/${encodeURIComponent(staffLiffId)}?challenge=${encodeURIComponent(this._challengeId)}`
      : `${baseDir}liff-staff-auth.html?challenge=${encodeURIComponent(this._challengeId)}`;

    if (qrBox) {
      qrBox.textContent = '';
      if (typeof window.qrcode === 'function') {
        const qr = window.qrcode(0, 'M');
        qr.addData(url);
        qr.make();
        const img = document.createElement('img');
        img.src = qr.createDataURL(5, 8);
        img.alt = 'LINE 2FA QR';
        img.style.cssText = 'width:180px; height:180px; border-radius:8px; border:1px solid #cbd5e1;';
        qrBox.appendChild(img);
      }
    }
    if (st) st.textContent = '密碼已確認，請於 3 分鐘內以官方 LINE 掃碼完成登入...';

    this._twoFaTimer = setInterval(async () => {
      try {
        const r = await fetch(CONFIG.GAS_API_URL, {
          method: 'POST',
          body: JSON.stringify({ action: 'pollLine2fa', challengeId: this._challengeId, includeDashboard: false })
        });
        const j = await r.json();
        if (j.status !== 'success' || !j.data) return;
        if (j.data.state === 'APPROVED' && j.data.sessionToken) {
          this._stop2faPolling();
          sessionStorage.setItem('MEYA_SESSION_TOKEN', j.data.sessionToken);
          this.admin = j.data.admin || { name: '現場人員', roleGroup: '一般人員' };
          this._cancel2fa(true);
          this._unlockUI();
          await this.loadAllData(false);
        } else if (j.data.state === 'EXPIRED') {
          this._stop2faPolling();
          if (st) st.textContent = '⚠️ 驗證逾時，請返回重新輸入密碼。';
        }
      } catch (_) {}
    }, 2500);
  },

  _stop2faPolling: function() {
    if (this._twoFaTimer) { clearInterval(this._twoFaTimer); this._twoFaTimer = null; }
    this._challengeId = '';
  },

  _cancel2fa: function(silent) {
    this._stop2faPolling();
    const form = document.getElementById('m-login-form');
    const panel = document.getElementById('m-login-2fa-panel');
    if (panel) panel.style.display = 'none';
    if (form) form.style.display = 'block';
    if (!silent) {
      const inp = document.getElementById('m-login-token');
      if (inp) { inp.value = ''; inp.focus(); }
    }
  },

  _unlockUI: function() {
    document.getElementById('m-login-screen')?.classList.add('hidden');
    document.getElementById('m-app')?.classList.add('unlocked');
    const uEl = document.getElementById('m-user-label');
    if (uEl) {
      const name = (this.admin && this.admin.name) ? this.admin.name : '現場作業人員';
      const role = (this.admin && this.admin.roleGroup) ? ` [${this.admin.roleGroup}]` : '';
      uEl.textContent = `👤 ${name}${role}`;
    }
    this.switchTab(this.activeTab);
  },

  lockAndLogout: async function() {
    this._stop2faPolling();
    await this.closeCameraScanner();

    const tk = this.getSessionToken();
    if (tk && typeof CONFIG !== 'undefined' && CONFIG.GAS_API_URL) {
      try {
        await fetch(CONFIG.GAS_API_URL, { method: 'POST', body: JSON.stringify({ action: 'adminLogout', token: tk }) });
      } catch (_) {}
    }

    sessionStorage.removeItem('MEYA_SESSION_TOKEN');
    this.admin = null;
    this.products = [];
    this.productsByNormId = {};
    this.members = [];
    this.tierRules = [];
    this.salespeople = [];
    this.orders = [];
    this.transfers = [];
    this.activeOrderId = '';
    this.pickCounts = {};

    if (window.MobileStockCashier && typeof MobileStockCashier.resetState === 'function') {
      MobileStockCashier.resetState();
    }

    document.getElementById('m-app')?.classList.remove('unlocked');
    document.getElementById('m-login-screen')?.classList.remove('hidden');
    const inp = document.getElementById('m-login-token');
    if (inp) inp.value = '';
  },

  // ================= 2. 載入真實雲端資料與分頁切換 =================

  loadAllData: async function(showDoneToast, silentAuthCheck) {
    if (this.isLoading) return false;
    this.isLoading = true;
    const syncBtn = document.getElementById('m-btn-sync');
    if (syncBtn) { syncBtn.disabled = true; syncBtn.textContent = '⏳'; }

    try {
      const [posJson, trJson] = await Promise.all([
        this.apiPost('getPosBootstrap', {}),
        this.apiPost('getTransferOverview', { limit: 100 })
      ]);

      if (posJson.status !== 'success') {
        if (!silentAuthCheck && this.handleAuthFailure(posJson.message)) return false;
        throw new Error(posJson.message || '同步失敗');
      }

      const pd = posJson.data || {};
      this.products = Array.isArray(pd.products) ? pd.products : [];
      this.productsByNormId = {};
      this.products.forEach(p => { this.productsByNormId[p.normId] = p; });
      this.members = Array.isArray(pd.members) ? pd.members : [];
      this.tierRules = Array.isArray(pd.tierRules) ? pd.tierRules : [];
      this.salespeople = Array.isArray(pd.salespeople) ? pd.salespeople : [];
      this.orders = Array.isArray(pd.orders) ? pd.orders : [];

      if (trJson && trJson.status === 'success' && trJson.data) {
        this.transferKpis = trJson.data.kpis || null;
        this.transfers = Array.isArray(trJson.data.items) ? trJson.data.items : [];
      }

      if (!this.admin) {
        this.admin = { name: (this.salespeople[0] || '現場人員'), roleGroup: '現場模式' };
        const uEl = document.getElementById('m-user-label');
        if (uEl) uEl.textContent = `👤 ${this.admin.name}`;
      }

      this.updateNavBadges();
      this.renderPickTab();
      this.renderTransferTab();
      if (window.MobileStockCashier && typeof MobileStockCashier.renderAll === 'function') {
        MobileStockCashier.renderAll();
      }
      if (showDoneToast) this.showToast('✅ 已同步最新雙據點庫存、儲位與單據', 'ok');
      return true;
    } catch (err) {
      if (!silentAuthCheck) this.showToast('❌ 同步失敗：' + err.message, 'err');
      return false;
    } finally {
      this.isLoading = false;
      if (syncBtn) { syncBtn.disabled = false; syncBtn.textContent = '🔄 同步'; }
    }
  },

  updateNavBadges: function() {
    const setB = (id, count) => {
      const el = document.getElementById(id);
      if (!el) return;
      const n = Math.max(0, Number(count) || 0);
      el.textContent = String(n);
      el.classList.toggle('show', n > 0);
    };
    const openOrders = this.orders.filter(o => o.status !== '已轉銷售' && o.status !== '已取消').length;
    const pendingTr = this.transfers.filter(t => t.status === '待下架確認').length;
    setB('m-badge-pick', openOrders);
    setB('m-badge-transfer', pendingTr);
    if (window.MobileStockCashier && typeof MobileStockCashier.getCartCount === 'function') {
      setB('m-badge-pos', MobileStockCashier.getCartCount());
    }
  },

  switchTab: function(tabKey) {
    this.activeTab = tabKey || 'pick';
    document.querySelectorAll('.m-tab-panel').forEach(p => p.classList.remove('active'));
    document.querySelectorAll('.m-nav-btn').forEach(b => b.classList.toggle('active', b.getAttribute('data-mtab') === this.activeTab));
    document.getElementById('m-tab-' + this.activeTab)?.classList.add('active');

    const titles = {
      pick: '📦 倉庫撿貨與門市自取',
      transfer: '🟠 門市急調支援與調撥',
      stock: '📋 雙據點查貨、儲位與盤點',
      pos: '🧾 手機現場快速收銀'
    };
    const placeholders = {
      pick: '刷入商品 QR 核對本張訂單（防拿錯）...',
      transfer: '刷入實品 QR 自動比對待下架調撥單...',
      stock: '刷入商品 QR 查庫存／改儲位或加入盤點...',
      pos: '刷入商品 QR 加入收銀籃（連刷 +1）...'
    };
    const tEl = document.getElementById('m-topbar-title');
    if (tEl) tEl.textContent = titles[this.activeTab] || '現場作業';
    const inp = document.getElementById('m-global-scan-input');
    if (inp) inp.placeholder = placeholders[this.activeTab] || '刷入商品 QR Code...';

    if (this.activeTab === 'pick') this.renderPickTab();
    else if (this.activeTab === 'transfer') this.renderTransferTab();
    else if (window.MobileStockCashier && typeof MobileStockCashier.renderAll === 'function') {
      MobileStockCashier.renderAll();
    }
  },

  // ================= 3. 手機後鏡頭掃碼與條碼派發 =================

  openCameraScanner: async function() {
    const modal = document.getElementById('m-cam-modal');
    const hint = document.getElementById('m-cam-hint');
    if (modal) modal.classList.add('open');

    if (typeof Html5Qrcode === 'undefined') {
      if (hint) hint.textContent = '⚠️ 相機掃碼套件未載入，請改用上方輸入框搭配藍牙掃描器。';
      return;
    }

    try {
      if (!this._html5Qr) this._html5Qr = new Html5Qrcode('m-qr-reader');
      if (this._camRunning) return;
      this._camRunning = true;
      if (hint) hint.textContent = '請將商品標籤 QR Code 置於掃描框中央...';

      await this._html5Qr.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        decodedText => {
          const clean = this.normalizeCode(decodedText);
          const now = Date.now();
          if (!clean || (clean === this._lastCamCode && now - this._lastCamTime < 1400)) return;
          this._lastCamCode = clean;
          this._lastCamTime = now;
          this.dispatchScannedCode(clean);
        },
        () => {}
      );
    } catch (err) {
      this._camRunning = false;
      if (hint) hint.textContent = '無法啟動後鏡頭（請確認相機權限並使用 HTTPS）：' + (err.message || err);
    }
  },

  closeCameraScanner: async function() {
    const modal = document.getElementById('m-cam-modal');
    if (modal) modal.classList.remove('open');
    if (this._html5Qr && this._camRunning) {
      try { await this._html5Qr.stop(); } catch (_) {}
      this._camRunning = false;
    }
  },

  dispatchScannedCode: function(rawCode) {
    const code = this.normalizeCode(rawCode);
    if (!code) return;
    if (this.activeTab === 'pick') this.handlePickScan(code);
    else if (this.activeTab === 'transfer') this.handleTransferScan(code);
    else if (this.activeTab === 'stock' && window.MobileStockCashier) MobileStockCashier.handleStockScan(code);
    else if (this.activeTab === 'pos' && window.MobileStockCashier) MobileStockCashier.handlePosScan(code);
  },

  // ================= 4. 模式 1：四層儲位動線撿貨 ＋ 門市自取交接與核銷 =================

  renderPickTab: function() {
    const root = document.getElementById('m-pick-root');
    if (!root) return;
    root.textContent = '';

    const openOrders = this.orders.filter(o => o.status !== '已轉銷售' && o.status !== '已取消');
    const activeOrd = this.activeOrderId ? openOrders.find(o => o.order_id === this.activeOrderId) : null;

    if (!activeOrd) {
      this.activeOrderId = '';
      if (openOrders.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'm-card m-empty';
        empty.textContent = '✅ 目前沒有待備貨或待門市自取的訂單！';
        root.appendChild(empty);
        return;
      }

      const intro = document.createElement('div');
      intro.style.cssText = 'font-size:12.5px; color:#475569; margin-bottom:8px; font-weight:600;';
      intro.textContent = `請點選要撿貨或辦理門市自取的訂單（共 ${openOrders.length} 張待處理）：`;
      root.appendChild(intro);

      openOrders.forEach(ord => {
        const isArrivedStore = ord.pickupStatus === '已到門市待自取';
        const isStorePickup = ord.pickupMethod === '門市自取';
        const card = document.createElement('div');
        card.className = 'm-card' + (isArrivedStore ? ' done' : ((ord.isAlert || ord.storeSupportCount > 0) ? ' urgent' : ''));

        const head = document.createElement('div'); head.className = 'm-card-head';
        const left = document.createElement('div');
        const idEl = document.createElement('strong'); idEl.textContent = ord.order_id;
        const custEl = document.createElement('div'); custEl.style.cssText = 'font-size:13px; color:#334155; margin-top:2px;';
        custEl.textContent = `${ord.customerName} ｜ ${(ord.items || []).length} 項 ｜ ${this.fmtMoney(ord.estimatedTotal)}`;
        left.appendChild(idEl); left.appendChild(custEl);

        const pill = document.createElement('span');
        pill.className = 'm-pill ' + (isArrivedStore ? 'm-pill-ok' : (ord.isAlert ? 'm-pill-err' : (ord.storeSupportCount > 0 ? 'm-pill-warn' : 'm-pill-wh')));
        pill.textContent = ord.status;
        head.appendChild(left); head.appendChild(pill);

        const tags = document.createElement('div');
        tags.style.cssText = 'display:flex; gap:6px; flex-wrap:wrap; margin-bottom:8px;';
        const pTag = document.createElement('span');
        pTag.className = 'm-pill ' + (isStorePickup ? 'm-pill-st' : '');
        pTag.textContent = (isStorePickup ? '🏪 ' : '🚚 ') + (ord.pickupMethod || '宅配寄送');
        tags.appendChild(pTag);
        if (ord.remittanceCode) {
          const rTag = document.createElement('span');
          rTag.className = 'm-pill m-pill-wh';
          rTag.textContent = `💳 匯款後五碼 ${ord.remittanceCode}`;
          tags.appendChild(rTag);
        }

        const sub = document.createElement('div');
        sub.style.cssText = 'font-size:11.5px; color:#64748b; margin-bottom:10px;';
        sub.textContent = `送單：${ord.createdAt} ｜ ${ord.reserveStatus}`;

        const btnStart = document.createElement('button');
        btnStart.type = 'button';
        btnStart.className = 'm-btn ' + (isArrivedStore ? 'm-btn-success' : 'm-btn-primary') + ' m-btn-full';
        btnStart.textContent = isArrivedStore ? '🟢 辦理門市客人取貨核銷 ➔' : '📦 依儲位動線開始掃碼撿貨 ➔';
        btnStart.addEventListener('click', () => {
          this.activeOrderId = ord.order_id;
          if (!this.pickCounts[ord.order_id]) this.pickCounts[ord.order_id] = {};
          this.pickPayment = ord.remittanceCode ? '匯款' : (isArrivedStore ? '現金' : '匯款');
          this.pickInvoiceType = /^\d{8}$/.test(String(ord.matchKey || '')) ? '三聯式' : '二聯式';
          this.renderPickTab();
        });

        card.appendChild(head); card.appendChild(tags); card.appendChild(sub); card.appendChild(btnStart);
        root.appendChild(card);
      });
      return;
    }

    const isArrivedStore = activeOrd.pickupStatus === '已到門市待自取';
    const isStorePickup = activeOrd.pickupMethod === '門市自取';
    const counts = this.pickCounts[activeOrd.order_id] || (this.pickCounts[activeOrd.order_id] = {});
    let totalReq = 0, totalPicked = 0;

    // 依四層儲位動線排序（未到門市前按「倉庫儲位」走道排序；已到門市按「門市儲位」參考）
    const rawItems = (activeOrd.items || []).map(it => {
      const liveProd = this.productsByNormId[this.normalizeCode(it.productId)];
      return {
        ...it,
        whLocation: (liveProd && liveProd.whLocation) || it.whLocation || '',
        stLocation: (liveProd && liveProd.stLocation) || it.stLocation || ''
      };
    });
    const sortedItems = (window.MeyaLocationWidget && typeof MeyaLocationWidget.sortByRoute === 'function')
      ? MeyaLocationWidget.sortByRoute(rawItems, isArrivedStore ? 'stLocation' : 'whLocation')
      : rawItems;

    sortedItems.forEach(it => {
      const norm = this.normalizeCode(it.productId);
      const req = Number(it.requestedQty || 0);
      const pk = Math.min(req, Math.max(0, Number(counts[norm] || 0)));
      counts[norm] = pk;
      totalReq += req; totalPicked += pk;
    });
    const pct = totalReq > 0 ? Math.round((totalPicked / totalReq) * 100) : 0;
    const allDone = totalReq > 0 && totalPicked >= totalReq;

    const topCard = document.createElement('div');
    topCard.className = 'm-card' + ((allDone || isArrivedStore) ? ' done' : (activeOrd.storeSupportCount > 0 ? ' urgent' : ''));

    const topRow = document.createElement('div'); topRow.className = 'm-row-between';
    const backBtn = document.createElement('button');
    backBtn.type = 'button'; backBtn.className = 'm-btn m-btn-outline m-btn-sm'; backBtn.textContent = '← 換一張單';
    backBtn.addEventListener('click', () => { this.activeOrderId = ''; this.renderPickTab(); });

    const progPill = document.createElement('span');
    progPill.className = 'm-pill ' + ((allDone || isArrivedStore) ? 'm-pill-ok' : 'm-pill-wh');
    progPill.textContent = isArrivedStore
      ? '🟢 已到門市・待客自取'
      : (allDone ? `✅ 全部撿齊 (${totalPicked}/${totalReq})` : `撿貨進度 ${totalPicked} / ${totalReq} 件 (${pct}%)`);
    topRow.appendChild(backBtn); topRow.appendChild(progPill);

    const ordTitle = document.createElement('div');
    ordTitle.style.cssText = 'font-size:14.5px; font-weight:700; margin-top:8px;';
    ordTitle.textContent = `${activeOrd.order_id} ｜ ${activeOrd.customerName}`;

    const metaLine = document.createElement('div');
    metaLine.style.cssText = 'font-size:12px; color:#475569; margin-top:3px;';
    metaLine.textContent = `取貨：${activeOrd.pickupMethod || '宅配寄送'}` +
      (activeOrd.remittanceCode ? ` ｜ 💳 匯款後五碼：${activeOrd.remittanceCode}` : '');

    const pBar = document.createElement('div'); pBar.className = 'm-progress-bar';
    const pFill = document.createElement('div'); pFill.className = 'm-progress-fill' + (allDone ? ' complete' : '');
    pFill.style.width = pct + '%';
    pBar.appendChild(pFill);

    topCard.appendChild(topRow); topCard.appendChild(ordTitle); topCard.appendChild(metaLine); topCard.appendChild(pBar);

    if (!isArrivedStore && activeOrd.storeSupportCount > 0) {
      const supNote = document.createElement('div');
      supNote.style.cssText = 'margin-top:8px; font-size:12px; color:#c2410c; font-weight:700;';
      supNote.textContent = '🟠 此單含門市急調支援商品，請先於「調撥」頁確認撥入倉庫再轉銷出貨。';
      topCard.appendChild(supNote);
    }
    root.appendChild(topCard);

    if (!isArrivedStore) {
      const routeBanner = document.createElement('div');
      routeBanner.className = 'm-route-banner';
      routeBanner.textContent = '🧭 已自動依「🟦 倉庫儲位（道 ➔ 架 ➔ 層 ➔ 格）」由小到大排列，順著走道一路撿齊免折返';
      root.appendChild(routeBanner);
    }

    sortedItems.forEach((it, idx) => {
      const norm = this.normalizeCode(it.productId);
      const req = Number(it.requestedQty || 0);
      const pk = Number(counts[norm] || 0);
      const isOk = pk >= req;

      const card = document.createElement('div');
      card.className = 'm-card' + (isOk ? ' done' : '');

      const r1 = document.createElement('div'); r1.className = 'm-row-between';
      const idEl = document.createElement('strong'); idEl.textContent = `${idx + 1}. ${it.productId}`;
      const stEl = document.createElement('span');
      stEl.className = 'm-pill ' + (isOk ? 'm-pill-ok' : 'm-pill-warn');
      stEl.textContent = isOk ? `✅ 已核對 ${pk}/${req}` : `待核對 ${pk} / ${req} 件`;
      r1.appendChild(idEl); r1.appendChild(stEl);

      // 大字顯性四層儲位列（方便新人一眼看懂「幾道幾架幾層幾格」）
      const locRow = document.createElement('div');
      locRow.className = 'm-loc-row';
      const badges = document.createElement('div');
      badges.className = 'm-loc-badges';
      if (isArrivedStore) {
        const spBadge = document.createElement('span');
        spBadge.className = 'm-pill m-pill-ok';
        spBadge.textContent = '🏪 門市自取專區已鎖定';
        badges.appendChild(spBadge);
        if (it.stLocation) badges.appendChild(this.createLocBadge(it.stLocation, '門市'));
      } else {
        badges.appendChild(this.createLocBadge(it.whLocation, '倉庫', { large: true }));
        if (it.stSupportQty > 0 || it.stLocation) {
          badges.appendChild(this.createLocBadge(it.stLocation, '門市'));
        }
      }

      const btnEditLoc = document.createElement('button');
      btnEditLoc.type = 'button';
      btnEditLoc.className = 'm-btn m-btn-outline m-btn-xs';
      btnEditLoc.textContent = it.whLocation ? '✏️ 儲位' : '＋ 補儲位';
      btnEditLoc.addEventListener('click', () => this.openLocationEditor(it.productId));

      locRow.appendChild(badges);
      locRow.appendChild(btnEditLoc);

      const nEl = document.createElement('div');
      nEl.style.cssText = 'font-size:12.5px; color:#475569; margin-bottom:8px;';
      nEl.textContent = it.name + (!isArrivedStore && it.stSupportQty > 0 ? `（含門市急調 ${it.stSupportQty} 件）` : '');

      const ctrl = document.createElement('div'); ctrl.className = 'm-row-between';
      const priceEl = document.createElement('span'); priceEl.style.cssText = 'font-size:12px; color:#64748b;';
      priceEl.textContent = `單價 ${this.fmtMoney(it.unitPrice)}`;

      const btnGrp = document.createElement('div'); btnGrp.style.cssText = 'display:flex; gap:6px;';
      const bMinus = document.createElement('button');
      bMinus.type = 'button'; bMinus.className = 'm-btn m-btn-outline m-btn-sm'; bMinus.textContent = '－1';
      bMinus.disabled = pk <= 0;
      bMinus.addEventListener('click', () => { counts[norm] = Math.max(0, pk - 1); this.renderPickTab(); });

      const bPlus = document.createElement('button');
      bPlus.type = 'button'; bPlus.className = 'm-btn m-btn-blue m-btn-sm'; bPlus.textContent = '＋1 確認';
      bPlus.disabled = pk >= req;
      bPlus.addEventListener('click', () => { counts[norm] = Math.min(req, pk + 1); this.feedback('ok'); this.renderPickTab(); });

      btnGrp.appendChild(bMinus); btnGrp.appendChild(bPlus);
      ctrl.appendChild(priceEl); ctrl.appendChild(btnGrp);

      card.appendChild(r1); card.appendChild(locRow); card.appendChild(nEl); card.appendChild(ctrl);
      root.appendChild(card);
    });

    // 底部交接／結案操作卡
    const shipCard = document.createElement('div'); shipCard.className = 'm-card';
    const sTitle = document.createElement('div'); sTitle.style.cssText = 'font-weight:700; margin-bottom:8px;';
    sTitle.textContent = isArrivedStore
      ? '🟢 門市現場交付：核銷門市專區庫存並結案'
      : '🚚 核對完成：移交門市自取或倉庫直接轉銷';
    shipCard.appendChild(sTitle);

    if (!isArrivedStore && !activeOrd.isAlert) {
      const btnSendStore = document.createElement('button');
      btnSendStore.type = 'button'; btnSendStore.id = 'm-btn-send-store';
      btnSendStore.className = 'm-btn ' + (isStorePickup ? 'm-btn-blue' : 'm-btn-outline') + ' m-btn-full';
      btnSendStore.style.marginBottom = '10px';
      btnSendStore.textContent = isStorePickup
        ? '🏪 撿齊送往門市自取專區（鎖定門市預扣防誤賣）'
        : '🏪 改送往門市自取專區';
      btnSendStore.addEventListener('click', () => this.markActiveOrderReadyForStorePickup(activeOrd));
      shipCard.appendChild(btnSendStore);
    }

    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:10px;';

    const pmSel = document.createElement('select'); pmSel.className = 'm-select';
    ['現金', '匯款', '刷卡'].forEach(p => {
      const o = document.createElement('option'); o.value = p; o.textContent = '收款：' + p;
      if (this.pickPayment === p) o.selected = true;
      pmSel.appendChild(o);
    });
    pmSel.addEventListener('change', () => { this.pickPayment = pmSel.value; });

    const invSel = document.createElement('select'); invSel.className = 'm-select';
    ['三聯式', '二聯式', '免開發票'].forEach(t => {
      const o = document.createElement('option'); o.value = t; o.textContent = '發票：' + t;
      if (this.pickInvoiceType === t) o.selected = true;
      invSel.appendChild(o);
    });
    invSel.addEventListener('change', () => { this.pickInvoiceType = invSel.value; });

    grid.appendChild(pmSel); grid.appendChild(invSel);
    shipCard.appendChild(grid);

    const btnConvert = document.createElement('button');
    btnConvert.type = 'button'; btnConvert.id = 'm-btn-pick-convert';
    btnConvert.className = 'm-btn m-btn-success m-btn-full';
    if (isArrivedStore) {
      btnConvert.textContent = `🟢 確認客人已取貨（扣門市・${this.fmtMoney(activeOrd.estimatedTotal)}）`;
    } else {
      btnConvert.textContent = allDone
        ? `✅ 倉庫出貨轉銷售（${this.fmtMoney(activeOrd.estimatedTotal)}）`
        : `⚠️ 尚餘 ${totalReq - totalPicked} 件未核對（仍可強制轉銷）`;
    }
    btnConvert.addEventListener('click', () => this.convertActiveOrderToSale(activeOrd, allDone, isArrivedStore));
    shipCard.appendChild(btnConvert);
    root.appendChild(shipCard);
  },

  handlePickScan: function(normCode) {
    if (!this.activeOrderId) {
      this.feedback('error');
      this.showToast('請先點選一張訂單再開始掃碼核對', 'warn');
      return;
    }
    const ord = this.orders.find(o => o.order_id === this.activeOrderId);
    if (!ord) return;

    const item = (ord.items || []).find(it => this.normalizeCode(it.productId) === normCode);
    if (!item) {
      this.feedback('error');
      this.showToast(`❌ 拿錯商品！此訂單不含 [${normCode}]`, 'err');
      return;
    }

    const counts = this.pickCounts[ord.order_id] || (this.pickCounts[ord.order_id] = {});
    const cur = Number(counts[normCode] || 0);
    const req = Number(item.requestedQty || 0);
    if (cur >= req) {
      this.feedback('error');
      this.showToast(`⚠️ [${item.productId}] 已核對齊全 ${req} 件，請勿多拿！`, 'warn');
      return;
    }

    counts[normCode] = cur + 1;
    this.feedback('ok');
    this.showToast(`✅ [${item.productId}] 已核對 ${cur + 1} / ${req} 件`, 'ok');
    this.renderPickTab();
  },

  markActiveOrderReadyForStorePickup: async function(ord) {
    if (this.isSubmitting) return;
    if (!confirm(`確定將訂單 [${ord.order_id}] 送往「🟩 門市自取專區」並鎖定門市預扣嗎？\n• 客戶：${ord.customerName}\n• 鎖定後門市現場 POS 無法誤賣此預訂品`)) return;

    this.isSubmitting = true;
    const btn = document.getElementById('m-btn-send-store');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 移交鎖倉中...'; }

    try {
      const json = await this.apiPost('markOrderReadyForStorePickup', {
        order_id: ord.order_id,
        note: '手機撿貨核對完畢送達門市自取專區'
      });
      if (json.status !== 'success') { if (this.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      this.feedback('ok');
      this.showToast('✅ 已送往門市自取專區並鎖定預扣！', 'ok');
      delete this.pickCounts[ord.order_id];
      this.activeOrderId = '';
      await this.loadAllData(false);
    } catch (err) {
      this.feedback('error');
      alert('❌ 移交門市自取失敗：' + err.message);
    } finally {
      this.isSubmitting = false;
      if (btn) btn.disabled = false;
    }
  },

  convertActiveOrderToSale: async function(ord, allDone, isArrivedStore) {
    if (this.isSubmitting) return;
    const warnTxt = (!isArrivedStore && !allDone) ? '⚠️ 注意：尚有商品未掃碼核對完畢！\n' : '';
    const titleDesc = isArrivedStore ? '確認門市客人已取貨並扣門市庫存' : '轉為正式銷售單並扣倉庫實體庫存';
    if (!confirm(`${warnTxt}確定將訂單 [${ord.order_id}] ${titleDesc}嗎？\n• 客戶：${ord.customerName}\n• 收款：${this.pickPayment} ｜ 發票：${this.pickInvoiceType}`)) return;

    this.isSubmitting = true;
    const btn = document.getElementById('m-btn-pick-convert');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 核銷結案中...'; }

    try {
      const actionName = isArrivedStore ? 'completeStorePickupOrder' : 'convertOrderToSale';
      const json = await this.apiPost(actionName, {
        order_id: ord.order_id,
        salesPerson: (this.admin && this.admin.name) ? this.admin.name : '現場人員',
        paymentMethod: this.pickPayment,
        paymentStatus: '已結清',
        paymentNote: ord.remittanceCode ? (`匯款後五碼:${ord.remittanceCode}`) : '',
        invoiceType: this.pickInvoiceType,
        invoiceTaxId: /^\d{8}$/.test(String(ord.matchKey || '')) ? ord.matchKey : '',
        note: isArrivedStore ? '手機門市自取核銷結案' : '手機掃碼撿貨核對轉銷'
      });
      if (json.status !== 'success') { if (this.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      this.feedback('ok');
      this.showToast(`✅ ${isArrivedStore ? '門市取貨結案' : '轉銷出貨'}完成！單號 ${json.data?.sale_id || ''}`, 'ok');
      delete this.pickCounts[ord.order_id];
      this.activeOrderId = '';
      await this.loadAllData(false);
    } catch (err) {
      this.feedback('error');
      alert('❌ 核銷結案失敗：' + err.message);
    } finally {
      this.isSubmitting = false;
      if (btn) btn.disabled = false;
    }
  },

  // ================= 5. 模式 2：門市急調支援與跨倉調撥（附雙據點儲位動線） =================

  openQuickTransferForProduct: function(prod, fromLoc, toLoc) {
    this.quickTrFrom = fromLoc || '倉庫';
    this.quickTrTo = toLoc || '門市';
    this.quickTrOpen = true;
    this.switchTab('transfer');
    setTimeout(() => {
      const inp = document.getElementById('m-qtr-sku');
      if (inp && prod && prod.id) inp.value = prod.id;
    }, 30);
  },

  renderTransferTab: function() {
    const root = document.getElementById('m-transfer-root');
    if (!root) return;
    root.textContent = '';

    const urgentCount = this.transfers.filter(t => t.status === '待下架確認' && t.type === '門市急調支援').length;
    if (urgentCount > 0) {
      const alertCard = document.createElement('div');
      alertCard.className = 'm-card urgent';
      alertCard.style.cssText = 'font-weight:700; color:#9a3412;';
      alertCard.textContent = `🚨 門市急調通知：有 ${urgentCount} 項倉庫訂單急缺商品待門市下架！請依卡片上的「門市儲位」取貨並點上方「📷 掃碼」立即完成撥倉。`;
      root.appendChild(alertCard);
    }

    const bar = document.createElement('div');
    bar.className = 'm-row-between';
    bar.style.marginBottom = '10px';

    const leftBtns = document.createElement('div'); leftBtns.style.cssText = 'display:flex; gap:6px;';
    [{ v: '待下架確認', l: '🟠 待確認' }, { v: '已完成', l: '✅ 已完成' }].forEach(o => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'm-btn m-btn-sm ' + (this.transferStatusFilter === o.v ? 'm-btn-primary' : 'm-btn-outline');
      b.textContent = o.l;
      b.addEventListener('click', () => { this.transferStatusFilter = o.v; this.renderTransferTab(); });
      leftBtns.appendChild(b);
    });

    const btnQuick = document.createElement('button');
    btnQuick.type = 'button'; btnQuick.className = 'm-btn m-btn-sm m-btn-blue';
    btnQuick.textContent = this.quickTrOpen ? '✕ 收合移倉' : '＋ 快速調撥';
    btnQuick.addEventListener('click', () => { this.quickTrOpen = !this.quickTrOpen; this.renderTransferTab(); });

    bar.appendChild(leftBtns); bar.appendChild(btnQuick);
    root.appendChild(bar);

    if (this.quickTrOpen) root.appendChild(this._buildQuickTransferCard());

    const getSortKey = tr => {
      const p = this.productsByNormId[this.normalizeCode(tr.productId)];
      if (!p) return 'ZZZZ';
      return tr.fromLocation === '門市' ? (p.stSortKey || 'ZZZZ') : (p.whSortKey || 'ZZZZ');
    };

    const list = this.transfers
      .filter(t => t.status === this.transferStatusFilter)
      .sort((a, b) =>
        ((a.type === '門市急調支援' ? 0 : 1) - (b.type === '門市急調支援' ? 0 : 1)) ||
        String(getSortKey(a)).localeCompare(String(getSortKey(b)))
      );

    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'm-card m-empty';
      empty.textContent = this.transferStatusFilter === '待下架確認' ? '✅ 目前沒有待確認的跨據點調撥單' : '尚無已完成調撥紀錄';
      root.appendChild(empty);
      return;
    }

    list.forEach(tr => {
      const isPending = tr.status === '待下架確認';
      const isUrgent = isPending && tr.type === '門市急調支援';
      const liveProd = this.productsByNormId[this.normalizeCode(tr.productId)] || null;
      const fromLocText = liveProd ? (tr.fromLocation === '門市' ? liveProd.stLocation : liveProd.whLocation) : '';
      const toLocText = liveProd ? (tr.toLocation === '門市' ? liveProd.stLocation : liveProd.whLocation) : '';

      const card = document.createElement('div');
      card.className = 'm-card' + (isUrgent ? ' urgent' : '');

      const head = document.createElement('div'); head.className = 'm-card-head';
      const tagWrap = document.createElement('div'); tagWrap.style.cssText = 'display:flex; gap:6px; flex-wrap:wrap;';
      const tPill = document.createElement('span');
      tPill.className = 'm-pill ' + (tr.type === '門市急調支援' ? 'm-pill-warn' : 'm-pill-wh');
      tPill.textContent = tr.type === '門市急調支援' ? '🚨 門市急調' : '⇄ 主動調撥';
      const dirPill = document.createElement('span');
      dirPill.className = 'm-pill';
      dirPill.textContent = `${tr.fromLocation === '門市' ? '🟩門市' : '🟦倉庫'} ➔ ${tr.toLocation === '門市' ? '🟩門市' : '🟦倉庫'}`;
      tagWrap.appendChild(tPill); tagWrap.appendChild(dirPill);

      const qtyPill = document.createElement('span');
      qtyPill.className = 'm-pill m-pill-ok';
      qtyPill.textContent = `× ${tr.qty} 件`;
      head.appendChild(tagWrap); head.appendChild(qtyPill);

      const title = document.createElement('div');
      title.style.cssText = 'font-size:14.5px; font-weight:700; margin-bottom:4px;';
      title.textContent = `[${tr.productId}] ${tr.name}`;

      // 雙據點儲位導引列：取貨儲位 ➔ 放貨儲位
      const locRow = document.createElement('div');
      locRow.className = 'm-loc-row';
      const locBadges = document.createElement('div');
      locBadges.className = 'm-loc-badges';
      locBadges.appendChild(this.createLocBadge(fromLocText, tr.fromLocation, { large: isPending }));
      const arrow = document.createElement('span');
      arrow.style.cssText = 'font-weight:700; color:#64748b;';
      arrow.textContent = '➔';
      locBadges.appendChild(arrow);
      locBadges.appendChild(this.createLocBadge(toLocText, tr.toLocation));

      const btnLoc = document.createElement('button');
      btnLoc.type = 'button'; btnLoc.className = 'm-btn m-btn-outline m-btn-xs';
      btnLoc.textContent = '✏️ 儲位';
      btnLoc.addEventListener('click', () => this.openLocationEditor(tr.productId));
      locRow.appendChild(locBadges); locRow.appendChild(btnLoc);

      const meta = document.createElement('div');
      meta.style.cssText = 'font-size:12px; color:#64748b; margin-bottom:10px;';
      meta.textContent = `${tr.transferId}${tr.relatedOrderId ? ' ｜ 訂單 ' + tr.relatedOrderId : ''} ｜ ${tr.requestedBy} (${tr.requestedAt})`;

      card.appendChild(head); card.appendChild(title); card.appendChild(locRow); card.appendChild(meta);

      if (isPending) {
        const acts = document.createElement('div');
        acts.style.cssText = 'display:grid; grid-template-columns:1fr auto; gap:8px;';
        const btnOk = document.createElement('button');
        btnOk.type = 'button'; btnOk.className = 'm-btn m-btn-success';
        btnOk.textContent = isUrgent ? '✅ 確認下架並撥入倉庫' : '✅ 確認交接完成';
        btnOk.addEventListener('click', () => this._confirmTransfer(tr, ''));

        const btnCan = document.createElement('button');
        btnCan.type = 'button'; btnCan.className = 'm-btn m-btn-outline';
        btnCan.textContent = '取消';
        btnCan.addEventListener('click', () => this._cancelTransfer(tr));

        acts.appendChild(btnOk); acts.appendChild(btnCan);
        card.appendChild(acts);
      }
      root.appendChild(card);
    });
  },

  _buildQuickTransferCard: function() {
    const card = document.createElement('div');
    card.className = 'm-card';
    card.style.borderColor = '#93c5fd';

    const title = document.createElement('div');
    title.style.cssText = 'font-weight:700; margin-bottom:8px; color:#1e3a8a;';
    title.textContent = '⇄ 現場立即移倉調撥（免回電腦）';
    card.appendChild(title);

    const locRow = document.createElement('div'); locRow.className = 'm-loc-toggle';
    const b1 = document.createElement('button'); b1.type = 'button';
    b1.className = 'm-loc-opt' + (this.quickTrFrom === '倉庫' ? ' active-wh' : '');
    b1.textContent = '🟦 倉庫 ➔ 🟩 門市';
    b1.addEventListener('click', () => { this.quickTrFrom = '倉庫'; this.quickTrTo = '門市'; this.renderTransferTab(); });

    const b2 = document.createElement('button'); b2.type = 'button';
    b2.className = 'm-loc-opt' + (this.quickTrFrom === '門市' ? ' active-st' : '');
    b2.textContent = '🟩 門市 ➔ 🟦 倉庫';
    b2.addEventListener('click', () => { this.quickTrFrom = '門市'; this.quickTrTo = '倉庫'; this.renderTransferTab(); });
    locRow.appendChild(b1); locRow.appendChild(b2);
    card.appendChild(locRow);

    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid; grid-template-columns:1fr 84px; gap:8px; margin-bottom:8px;';
    const skuInp = document.createElement('input');
    skuInp.type = 'text'; skuInp.id = 'm-qtr-sku'; skuInp.className = 'm-input'; skuInp.placeholder = '輸入商品編號';
    const qtyInp = document.createElement('input');
    qtyInp.type = 'number'; qtyInp.id = 'm-qtr-qty'; qtyInp.className = 'm-input'; qtyInp.min = '1'; qtyInp.value = '1';
    grid.appendChild(skuInp); grid.appendChild(qtyInp);
    card.appendChild(grid);

    const btnGo = document.createElement('button');
    btnGo.type = 'button'; btnGo.className = 'm-btn m-btn-blue m-btn-full';
    btnGo.textContent = `🚀 立即移倉（${this.quickTrFrom} ➔ ${this.quickTrTo}）`;
    btnGo.addEventListener('click', async () => {
      const sku = this.normalizeCode(skuInp.value);
      const qty = Math.max(1, parseInt(qtyInp.value, 10) || 1);
      if (!sku) { alert('請輸入要調撥的商品編號'); return; }
      if (!confirm(`確定立即移倉 [${sku}] × ${qty} 件（${this.quickTrFrom} ➔ ${this.quickTrTo}）？`)) return;
      try {
        const json = await this.apiPost('createTransferRequest', {
          fromLocation: this.quickTrFrom, toLocation: this.quickTrTo,
          immediate: true, note: '手機現場立即移倉', items: [{ productId: sku, qty: qty }]
        });
        if (json.status !== 'success') { if (this.handleAuthFailure(json.message)) return; throw new Error(json.message); }
        this.feedback('ok');
        this.showToast('✅ 立即移倉完成！', 'ok');
        this.quickTrOpen = false;
        await this.loadAllData(false);
      } catch (err) {
        this.feedback('error');
        alert('❌ 移倉失敗：' + err.message);
      }
    });
    card.appendChild(btnGo);
    return card;
  },

  handleTransferScan: function(normCode) {
    const match = this.transfers
      .filter(t => t.status === '待下架確認' && this.normalizeCode(t.productId) === normCode)
      .sort((a, b) => (a.type === '門市急調支援' ? 0 : 1) - (b.type === '門市急調支援' ? 0 : 1))[0];

    if (!match) {
      this.feedback('error');
      this.showToast(`查無商品 [${normCode}] 的待下架調撥單`, 'warn');
      return;
    }
    this.feedback('ok');
    this._confirmTransfer(match, normCode);
  },

  _confirmTransfer: async function(tr, scannedCode) {
    if (this.isSubmitting) return;
    if (!confirm(`確定完成調撥交接？\n• [${tr.productId}] ${tr.name} × ${tr.qty} 件\n• ${tr.fromLocation} ➔ ${tr.toLocation}`)) return;
    this.isSubmitting = true;
    try {
      const json = await this.apiPost('confirmTransferReceipt', {
        transferId: tr.transferId, scannedCode: scannedCode || ''
      });
      if (json.status !== 'success') { if (this.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      this.feedback('ok');
      this.showToast(`✅ [${tr.productId}] 已交接撥入${tr.toLocation}！`, 'ok');
      await this.loadAllData(false);
    } catch (err) {
      this.feedback('error');
      alert('❌ 確認交接失敗：' + err.message);
    } finally {
      this.isSubmitting = false;
    }
  },

  _cancelTransfer: async function(tr) {
    const reason = prompt(`確定取消調撥單 [${tr.transferId}] 並釋放來源鎖定？備註（選填）：`);
    if (reason === null) return;
    try {
      const json = await this.apiPost('cancelTransferRequest', { transferId: tr.transferId, reason: reason });
      if (json.status !== 'success') { if (this.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      this.showToast('✅ 已取消調撥並釋放預扣', 'ok');
      await this.loadAllData(false);
    } catch (err) {
      alert('❌ 取消失敗：' + err.message);
    }
  }
};

document.addEventListener('DOMContentLoaded', () => window.MobileOps.init());
