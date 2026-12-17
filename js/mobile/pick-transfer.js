/**
 * 檔案路徑：/js/mobile/pick-transfer.js
 * 模組：手機現場作業核心中樞（雙密碼登入＋LINE 一鍵轉跳與掃碼 2FA＋閒置自動鎖定＋雙模掃碼＋四層儲位動線撿貨與門市自取＋急調與調撥）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 所有受保護資料、儲位更新與交易一律透過 POST JSON Body 驗證 Session Token，前端零硬編碼密鑰或試算表 ID
 * 3. 登出時主動呼叫後端 adminLogout 註銷憑證，立即停止相機串流並清空記憶體商品、儲位、訂單與調撥資料
 * 4. 撿貨防拿錯核對、移交門市自取鎖倉、儲位修改留痕與調撥掃碼二核均採前端防呆＋後端 LockService 原子鎖定雙重保護
 */
window.MobileOps = Object.assign(window.MobileOps || {}, {
  IDLE_LOCK_MS: 30 * 60 * 1000, // 手機無操作閒置 30 分鐘自動鎖定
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
  _idleTimer: null,
  _lastActivityMs: 0,
  _idleEventsBound: false,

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

  // ================= 1. 登入、LINE 一鍵轉跳＋掃碼 2FA 與安全登出 =================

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
          ? '輸入密碼後可一鍵開啟本機 LINE 或掃碼確認身分'
          : '請輸入一般人員或超級管理員密碼（閒置 30 分鐘自動鎖定）';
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

      // 1. 新增：手機直接點擊轉跳本機 LINE 驗證按鈕（免掃自己螢幕的 QR Code）
      const directBtn = document.createElement('a');
      directBtn.href = url;
      directBtn.target = '_blank';
      directBtn.rel = 'noopener noreferrer';
      directBtn.textContent = '開啟本機 LINE 驗證身分';
      directBtn.style.cssText = 'display:flex; align-items:center; justify-content:center; gap:6px; width:100%; min-height:44px; padding:10px 14px; margin:0 0 10px; background:#06C755; color:#ffffff; border-radius:8px; font-size:15px; font-weight:700; text-decoration:none; box-sizing:border-box;';
      qrBox.appendChild(directBtn);

      const orHint = document.createElement('div');
      orHint.textContent = '或以另一支手機 LINE 掃描下方 QR Code';
      orHint.style.cssText = 'font-size:12px; color:#64748b; margin-bottom:8px;';
      qrBox.appendChild(orHint);

      // 2. 保留：QR Code 供其他裝置掃描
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
    if (st) st.textContent = '密碼已確認，點擊上方按鈕開啟 LINE 驗證完成後，切回此頁將自動解鎖（限時 3 分鐘）...';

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
          if (st) st.textContent = '⚠️ 驗證逾時，請返回重新輸入密碼產生新連結與 QR Code。';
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

  _startIdleMonitor: function() {
    this._lastActivityMs = Date.now();
    if (!this._idleEventsBound) {
      this._idleEventsBound = true;
      const touchActivity = () => {
        const now = Date.now();
        if (now - this._lastActivityMs > 15000) this._lastActivityMs = now;
      };
      ['pointerdown', 'touchstart', 'keydown', 'scroll'].forEach(evt => {
        window.addEventListener(evt, touchActivity, { passive: true });
      });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.getSessionToken()) {
          if (Date.now() - this._lastActivityMs >= this.IDLE_LOCK_MS) {
            this.lockAndLogout('閒置超過 30 分鐘，系統已自動鎖定，請重新驗證身分');
          }
        }
      });
    }
    if (this._idleTimer) clearInterval(this._idleTimer);
    this._idleTimer = setInterval(() => {
      if (!this.getSessionToken()) return;
      if (Date.now() - this._lastActivityMs >= this.IDLE_LOCK_MS) {
        this.lockAndLogout('閒置超過 30 分鐘，系統已自動鎖定，請重新驗證身分');
      }
    }, 30000);
  },

  _stopIdleMonitor: function() {
    if (this._idleTimer) { clearInterval(this._idleTimer); this._idleTimer = null; }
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
    this._startIdleMonitor();
    this.switchTab(this.activeTab);
  },

  lockAndLogout: async function(lockReason) {
    this._stop2faPolling();
    this._stopIdleMonitor();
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

    this._cancel2fa(true);
    document.getElementById('m-app')?.classList.remove('unlocked');
    document.getElementById('m-login-screen')?.classList.remove('hidden');
    const inp = document.getElementById('m-login-token');
    if (inp) inp.value = '';
    const errEl = document.getElementById('m-login-err');
    if (errEl) {
      if (lockReason) {
        errEl.textContent = lockReason;
        errEl.style.display = 'block';
      } else {
        errEl.style.display = 'none';
      }
    }
  },

  // ================= 2. 載入真實雲端資料與分頁切換 =================

});

document.addEventListener('DOMContentLoaded', () => window.MobileOps.init());
