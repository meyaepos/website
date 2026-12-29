// 檔案路徑：GitHub / js/admin/admin-auth.js
/**
 * 模組 1B：管理員專區驗證子模組（雙層密碼登入、LINE LIFF 一鍵轉跳＋掃碼 2FA 輪詢、跨頁工作階段同步、閒置自動鎖定與切換人員）
 * 掛載於 window.AdminCore，完全相容所有既有模組之呼叫介面
 *
 * 內建第一階段基礎資安防護：
 * 1. 絕不透過 URL 參數傳遞 Session Token；同源跨頁同步採 localStorage + 嚴格閒置逾時戳記雙重檢核
 * 2. 登出或閒置鎖定時同步呼叫後端 adminLogout 註銷快取憑證，並透過 storage 事件即時連帶鎖定同裝置所有分頁
 * 3. LINE 2FA 挑戰碼僅保存於短期（3 分鐘）暫存鍵，逾時或核准後立即清除，防手機切換 App 重載導致驗證無限循環
 * 4. 全檔採用純 DOM (createElement + textContent)，零 innerHTML 防 XSS
 */
window.AdminCore = Object.assign(window.AdminCore || {}, {
  SESSION_KEY: 'MEYA_SESSION_TOKEN',
  SESSION_ACT_KEY: 'MEYA_SESSION_LAST_ACT',
  SESSION_PROFILE_KEY: 'MEYA_ADMIN_PROFILE',
  PENDING_2FA_KEY: 'MEYA_PENDING_2FA_ADMIN',
  IDLE_LOCK_MS: 60 * 60 * 1000, // 預設 1 小時無操作自動鎖定（與後端 Auth.SESSION_TTL_SEC 同步）
  _idleTimer: null,
  _lastActivityMs: 0,
  _idleEventsBound: false,
  _resumeEventsBound: false,
  _twoFaPollInFlight: false,

  _readStorage: function(key) {
    try {
      const lv = localStorage.getItem(key);
      if (lv) return lv;
    } catch (_) {}
    try {
      return sessionStorage.getItem(key) || '';
    } catch (_) {
      return '';
    }
  },

  _saveSession: function(token, adminInfo) {
    const clean = String(token || '').trim();
    if (!clean) return;
    const nowStr = String(Date.now());
    try {
      localStorage.setItem(this.SESSION_KEY, clean);
      localStorage.setItem(this.SESSION_ACT_KEY, nowStr);
      if (adminInfo && typeof adminInfo === 'object') {
        localStorage.setItem(this.SESSION_PROFILE_KEY, JSON.stringify({
          name: String(adminInfo.name || ''),
          roleGroup: String(adminInfo.roleGroup || '')
        }));
      }
    } catch (_) {}
    try {
      sessionStorage.setItem(this.SESSION_KEY, clean);
    } catch (_) {}
    this._lastActivityMs = Date.now();
  },

  _clearSessionStorage: function() {
    [this.SESSION_KEY, this.SESSION_ACT_KEY, this.SESSION_PROFILE_KEY].forEach(k => {
      try { localStorage.removeItem(k); } catch (_) {}
      try { sessionStorage.removeItem(k); } catch (_) {}
    });
  },

  _isSessionIdleExpired: function() {
    const raw = this._readStorage(this.SESSION_ACT_KEY);
    if (!raw) return false;
    const lastMs = parseInt(raw, 10);
    if (!Number.isFinite(lastMs) || lastMs <= 0) return false;
    return (Date.now() - lastMs) >= this.IDLE_LOCK_MS;
  },

  _touchSharedActivity: function() {
    const now = Date.now();
    this._lastActivityMs = now;
    try {
      if (localStorage.getItem(this.SESSION_KEY)) {
        localStorage.setItem(this.SESSION_ACT_KEY, String(now));
      }
    } catch (_) {}
  },

  _savePending2fa: function(chalData) {
    const challengeId = String((chalData && chalData.challengeId) || '').trim();
    if (!challengeId) return;
    const ttlSec = Math.max(60, Number(chalData.expiresInSec || 180));
    const record = {
      challengeId: challengeId,
      passwordTier: String(chalData.passwordTier || 'STAFF'),
      staffLiffId: String(chalData.staffLiffId || ''),
      expiresAt: Date.now() + ttlSec * 1000
    };
    try { localStorage.setItem(this.PENDING_2FA_KEY, JSON.stringify(record)); } catch (_) {}
    try { sessionStorage.setItem(this.PENDING_2FA_KEY, JSON.stringify(record)); } catch (_) {}
  },

  _readPending2fa: function() {
    const raw = this._readStorage(this.PENDING_2FA_KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.challengeId) return null;
      if (Number(parsed.expiresAt || 0) <= Date.now()) {
        this._clearPending2fa();
        return null;
      }
      return parsed;
    } catch (_) {
      this._clearPending2fa();
      return null;
    }
  },

  _clearPending2fa: function() {
    try { localStorage.removeItem(this.PENDING_2FA_KEY); } catch (_) {}
    try { sessionStorage.removeItem(this.PENDING_2FA_KEY); } catch (_) {}
  },

  _bindResumeEvents: function() {
    if (this._resumeEventsBound) return;
    this._resumeEventsBound = true;

    const resumeCheck = () => {
      if (document.visibilityState && document.visibilityState !== 'visible') return;
      if (this._activeChallengeId) {
        this._pollLine2faOnce();
        return;
      }
      const pending = this._readPending2fa();
      if (pending && !this.getSessionToken()) {
        this.enterLine2faStep(pending, true);
      }
    };

    document.addEventListener('visibilitychange', resumeCheck);
    window.addEventListener('pageshow', resumeCheck);
    window.addEventListener('focus', resumeCheck);

    // 跨分頁即時登出同步：任一分頁點擊登出時，本頁立即鎖定清場
    window.addEventListener('storage', e => {
      if (e.key === this.SESSION_KEY && !e.newValue) {
        const appEl = document.getElementById('admin-app');
        if (appEl && appEl.classList.contains('unlocked')) {
          this.lockAndLogout('偵測到您已於其他分頁登出，本分頁已同步安全鎖定', true);
        }
      }
    });
  },

  getSessionToken: function() {
    if (this._isSessionIdleExpired()) {
      this._clearSessionStorage();
      return '';
    }
    return this._readStorage(this.SESSION_KEY);
  },

  initAuth: async function() {
    this._bindResumeEvents();

    const descEl = document.getElementById('login-policy-desc');
    try {
      const res = await fetch(CONFIG.GAS_API_URL + '?action=getAuthPolicy');
      const json = await res.json();
      if (json.status === 'success' && json.policy) {
        AdminState.authPolicy = json.policy;
        if (Number(json.policy.idleTimeoutSec) >= 300) {
          this.IDLE_LOCK_MS = Number(json.policy.idleTimeoutSec) * 1000;
        }
        if (descEl) {
          const mins = Math.round(this.IDLE_LOCK_MS / 60000);
          descEl.textContent = json.policy.requireLine2fa
            ? `雙重安全驗證模式：輸入密碼後可開啟本機 LINE 或掃碼確認身分（閒置 ${mins} 分鐘自動鎖定）`
            : `雙層分權安全模式（支援超級管理員與一般人員密碼・閒置 ${mins} 分鐘自動鎖定）`;
        }
      }
    } catch (_) {
      if (descEl) descEl.textContent = '無法連線至驗證伺服器，請確認網路與 GAS 部署設定';
    }

    if (this.getSessionToken()) {
      const restored = await this.tryRestoreSession();
      if (restored) return;
    }

    // 手機切去 LINE 驗證時若原分頁被系統重載，自動接續未逾期的 2FA 挑戰碼並立刻核對
    const pending2fa = this._readPending2fa();
    if (pending2fa) {
      this.enterLine2faStep(pending2fa, true);
      return;
    }

    const tokenInput = document.getElementById('login-token-input');
    if (tokenInput) tokenInput.focus();
  },

  tryRestoreSession: async function() {
    const descEl = document.getElementById('login-policy-desc');
    if (descEl) descEl.textContent = '⏳ 偵測到尚未登出的工作階段，正在核對身分...';

    try {
      const data = await this.apiPost('getAdminDashboard');
      if (data.status === 'success') {
        this._clearPending2fa();
        this._saveSession(this.getSessionToken(), data.admin || null);
        this.unlockAdminUI(data, true);
        return true;
      }
    } catch (_) {}
    this._clearSessionStorage();
    return false;
  },

  executeLogin: async function() {
    const errBox = document.getElementById('login-error-msg');
    const btn = document.getElementById('btn-login-submit');
    const inputEl = document.getElementById('login-token-input');
    const adminToken = inputEl ? inputEl.value.trim() : '';

    if (!adminToken) {
      if (errBox) { errBox.textContent = '請輸入登入密碼'; errBox.style.display = 'block'; }
      return;
    }

    if (errBox) errBox.style.display = 'none';
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 驗證並同步後台資料中...'; }

    try {
      const res = await fetch(CONFIG.GAS_API_URL, {
        method: 'POST',
        body: JSON.stringify({
          action: 'adminLogin',
          adminToken: adminToken,
          includeDashboard: true
        })
      });
      const loginJson = await res.json();
      if (loginJson.status !== 'success') {
        throw new Error(loginJson.message || '驗證失敗');
      }

      // 若後端開啟 LINE 2FA，自動切入 LINE 一鍵轉跳／掃碼二次驗證步驟
      if (loginJson.data && loginJson.data.requireLine2fa === true && loginJson.data.challengeId) {
        this.enterLine2faStep(loginJson.data, false);
        return;
      }

      this._clearPending2fa();
      this._saveSession(loginJson.data.sessionToken, loginJson.data.admin || null);

      if (loginJson.dashboard && loginJson.dashboard.status === 'success') {
        this.unlockAdminUI(loginJson.dashboard, false);
      } else {
        const dashData = await this.apiPost('getAdminDashboard');
        if (dashData.status !== 'success') throw new Error(dashData.message || '讀取後台資料失敗');
        this.unlockAdminUI(dashData, false);
      }
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message.replace(/^Unauthorized:\s*/, '');
        errBox.style.display = 'block';
      }
      if (inputEl) inputEl.select();
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '🔒 登入管理專區'; }
    }
  },

  // ================= LINE LIFF 轉跳與掃碼二次驗證流程 =================

  enterLine2faStep: function(chalData, isResumed) {
    this._stop2faPolling(false);
    this._activeChallengeId = String(chalData.challengeId || '').trim();
    if (!this._activeChallengeId) return;

    if (!isResumed) {
      this._savePending2fa(chalData);
    }

    const formEl = document.getElementById('login-form');
    const panelEl = document.getElementById('login-2fa-panel');
    const qrBox = document.getElementById('login-2fa-qr-box');
    const statusEl = document.getElementById('login-2fa-status');
    if (formEl) formEl.style.display = 'none';
    if (panelEl) panelEl.style.display = 'block';

    const staffLiffId = String(chalData.staffLiffId || (AdminState.authPolicy && AdminState.authPolicy.staffLiffId) || '').trim();
    const baseDir = window.location.origin + window.location.pathname.replace(/[^/]*$/, '');
    const authUrl = staffLiffId
      ? `https://liff.line.me/${encodeURIComponent(staffLiffId)}?challenge=${encodeURIComponent(this._activeChallengeId)}`
      : `${baseDir}liff-staff-auth.html?challenge=${encodeURIComponent(this._activeChallengeId)}`;

    if (qrBox) {
      qrBox.textContent = '';

      // 1. 手機／平板／電腦一鍵轉跳 LINE 驗證按鈕（免拿第二支手機掃碼）
      const directBtn = document.createElement('a');
      directBtn.href = authUrl;
      directBtn.target = '_blank';
      directBtn.rel = 'noopener noreferrer';
      directBtn.textContent = '開啟本機 LINE 驗證身分';
      directBtn.style.cssText = 'display:flex; align-items:center; justify-content:center; gap:6px; width:100%; padding:11px 14px; margin:0 0 10px; background:#06C755; color:#ffffff; border-radius:8px; font-size:14px; font-weight:700; text-decoration:none; box-sizing:border-box;';
      qrBox.appendChild(directBtn);

      const orHint = document.createElement('div');
      orHint.textContent = '或以手機 LINE 掃描下方 QR Code';
      orHint.style.cssText = 'font-size:12px; color:#64748b; margin-bottom:8px;';
      qrBox.appendChild(orHint);

      // 2. QR Code 供另一台手機掃描
      if (typeof window.qrcode === 'function') {
        const qr = window.qrcode(0, 'M');
        qr.addData(authUrl);
        qr.make();
        const img = document.createElement('img');
        img.src = qr.createDataURL(5, 8);
        img.alt = 'LINE 人員二次驗證 QR Code';
        img.style.cssText = 'width:190px; height:190px; display:block; margin:0 auto; border:1px solid #e2e8f0; border-radius:8px;';
        qrBox.appendChild(img);
      } else {
        const fallback = document.createElement('div');
        fallback.textContent = '請點擊上方綠色按鈕開啟 LINE 完成驗證';
        qrBox.appendChild(fallback);
      }
    }

    if (statusEl) {
      const roleHint = chalData.passwordTier === 'SUPER_ADMIN' ? '超級管理員' : '一般人員';
      statusEl.textContent = isResumed
        ? `⏳ 偵測到進行中的 LINE 驗證（${roleHint}），正在自動核對結果...`
        : `密碼已驗證（${roleHint}），驗證完成後切回此分頁將自動解鎖（限時 3 分鐘）...`;
    }

    if (isResumed) {
      this._pollLine2faOnce();
    }
    this._twoFaPollTimer = setInterval(() => this._pollLine2faOnce(), 2500);
  },

  _pollLine2faOnce: async function() {
    if (!this._activeChallengeId || this._twoFaPollInFlight) return;
    this._twoFaPollInFlight = true;
    try {
      const res = await fetch(CONFIG.GAS_API_URL, {
        method: 'POST',
        body: JSON.stringify({
          action: 'pollLine2fa',
          challengeId: this._activeChallengeId,
          includeDashboard: true
        })
      });
      const json = await res.json();
      if (json.status !== 'success' || !json.data) return;

      if (json.data.state === 'APPROVED' && json.data.sessionToken) {
        this._stop2faPolling(true);
        this._saveSession(json.data.sessionToken, json.data.admin || null);
        this.cancelLine2faFlow(true);
        if (json.dashboard && json.dashboard.status === 'success') {
          this.unlockAdminUI(json.dashboard, false);
        } else {
          const dash = await this.apiPost('getAdminDashboard');
          if (dash.status === 'success') this.unlockAdminUI(dash, false);
        }
      } else if (json.data.state === 'EXPIRED') {
        this._stop2faPolling(true);
        const statusEl = document.getElementById('login-2fa-status');
        if (statusEl) statusEl.textContent = '⚠️ 驗證已逾時，請返回重新輸入密碼產生新連結與 QR Code。';
      }
    } catch (_) {
    } finally {
      this._twoFaPollInFlight = false;
    }
  },

  _stop2faPolling: function(clearStorage) {
    if (this._twoFaTimer) {
      clearInterval(this._twoFaTimer);
      this._twoFaTimer = null;
    }
    if (this._twoFaPollTimer) {
      clearInterval(this._twoFaPollTimer);
      this._twoFaPollTimer = null;
    }
    this._activeChallengeId = '';
    this._twoFaPollInFlight = false;
    if (clearStorage !== false) {
      this._clearPending2fa();
    }
  },

  cancelLine2faFlow: function(silent) {
    this._stop2faPolling(true);
    const formEl = document.getElementById('login-form');
    const panelEl = document.getElementById('login-2fa-panel');
    if (panelEl) panelEl.style.display = 'none';
    if (formEl) formEl.style.display = 'block';
    if (!silent) {
      const inp = document.getElementById('login-token-input');
      if (inp) { inp.value = ''; inp.focus(); }
    }
  },

  // ================= 平板／手機閒置自動鎖定與保護 =================

  _startIdleMonitor: function() {
    this._touchSharedActivity();
    if (!this._idleEventsBound) {
      this._idleEventsBound = true;
      const touchActivity = () => {
        const now = Date.now();
        if (now - this._lastActivityMs > 15000) {
          this._touchSharedActivity();
        }
      };
      ['pointerdown', 'touchstart', 'keydown', 'scroll'].forEach(evt => {
        window.addEventListener(evt, touchActivity, { passive: true });
      });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this._readStorage(this.SESSION_KEY)) {
          if (this._isSessionIdleExpired() || (Date.now() - this._lastActivityMs >= this.IDLE_LOCK_MS)) {
            const mins = Math.round(this.IDLE_LOCK_MS / 60000);
            this.lockAndLogout(`閒置超過 ${mins} 分鐘，系統已自動鎖定，請重新驗證身分`);
          }
        }
      });
    }

    if (this._idleTimer) clearInterval(this._idleTimer);
    this._idleTimer = setInterval(() => {
      if (!this._readStorage(this.SESSION_KEY)) return;
      if (this._isSessionIdleExpired() || (Date.now() - this._lastActivityMs >= this.IDLE_LOCK_MS)) {
        const mins = Math.round(this.IDLE_LOCK_MS / 60000);
        this.lockAndLogout(`閒置超過 ${mins} 分鐘，系統已自動鎖定，請重新驗證身分`);
      }
    }, 30000);
  },

  _stopIdleMonitor: function() {
    if (this._idleTimer) {
      clearInterval(this._idleTimer);
      this._idleTimer = null;
    }
  },

  // ================= 解鎖與安全登出清場 =================

  unlockAdminUI: function(dashData, isRestored) {
    document.getElementById('login-screen').classList.add('hidden');
    document.getElementById('admin-app').classList.add('unlocked');

    const adminInfo = dashData.admin || { name: '系統管理員', roleGroup: '超級管理員' };
    const perms = adminInfo.permissions || { website: true, pos: true, crm: true, inventory: true, reports: true };
    AdminState.admin = adminInfo;
    AdminState.permissions = perms;

    const idBadge = document.getElementById('admin-identity-badge');
    if (idBadge) {
      const groupText = adminInfo.roleGroup ? ' [' + adminInfo.roleGroup + ']' : '';
      const displayName = (adminInfo.name || '人員') + groupText;
      const picUrl = String(adminInfo.pictureUrl || '').trim();
      idBadge.textContent = '';

      if (/^https:\/\//i.test(picUrl)) {
        const avatarImg = document.createElement('img');
        avatarImg.className = 'admin-identity-avatar';
        avatarImg.src = picUrl;
        avatarImg.alt = adminInfo.name || '人員頭像';
        avatarImg.referrerPolicy = 'no-referrer';
        avatarImg.onerror = function() {
          const fallback = document.createElement('span');
          fallback.textContent = '👤';
          if (avatarImg.parentNode) avatarImg.parentNode.replaceChild(fallback, avatarImg);
        };
        idBadge.appendChild(avatarImg);
      } else {
        const iconSpan = document.createElement('span');
        iconSpan.textContent = '👤';
        idBadge.appendChild(iconSpan);
      }

      const nameSpan = document.createElement('span');
      nameSpan.textContent = displayName;
      idBadge.appendChild(nameSpan);

      const issuedHint = adminInfo.issuedAt
        ? new Date(adminInfo.issuedAt).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })
        : '';
      idBadge.style.display = 'inline-flex';
      idBadge.style.cursor = 'pointer';
      idBadge.title = `目前身分：${displayName}${issuedHint ? '（驗證時間 ' + issuedHint + '）' : ''}｜點擊可切換人員或重新驗證`;
      idBadge.onclick = () => {
        const msg = `目前登入身分：${displayName}${issuedHint ? '\n上次 LINE 驗證時間：' + issuedHint : ''}\n\n要立即登出並切換其他人員／重新驗證嗎？`;
        if (window.confirm(msg)) {
          this.lockAndLogout('已切換登出，請重新輸入密碼並以 LINE 確認身分');
        }
      };
    }

    this._startIdleMonitor();
    this.applyRoleVisibility(perms);
    this.applyDashboardData(dashData);

    if (isRestored) {
      const descEl = document.getElementById('login-policy-desc');
      if (descEl) descEl.textContent = '雙重安全驗證模式：輸入密碼後可開啟本機 LINE 或掃碼確認身分';
    }
  },

  lockAndLogout: async function(lockReason, skipRemoteRevoke) {
    this._stop2faPolling(true);
    this._stopIdleMonitor();
    const token = this._readStorage(this.SESSION_KEY);
    if (!skipRemoteRevoke && token && typeof CONFIG !== 'undefined' && CONFIG.GAS_API_URL) {
      try {
        await fetch(CONFIG.GAS_API_URL, {
          method: 'POST',
          body: JSON.stringify({ action: 'adminLogout', token: token })
        });
      } catch (_) {}
    }

    this._clearSessionStorage();
    AdminState.admin = null;
    AdminState.permissions = { website: false, pos: false, crm: false, inventory: false, reports: false };
    AdminState.categories = [];
    AdminState.categoryRules = [];
    AdminState.seoTags = [];
    AdminState.products = [];
    AdminState.rawFolderNames = [];
    AdminState.rawFoldersNeedSync = false;
    AdminState.rawFoldersScanning = false;
    AdminState.announcements = [];
    AdminState.articles = [];
    AdminState.faqs = [];
    AdminState.errors = [];

    this.cancelLine2faFlow(true);
    document.getElementById('admin-app').classList.remove('unlocked');
    document.getElementById('login-screen').classList.remove('hidden');
    const inp = document.getElementById('login-token-input');
    if (inp) { inp.value = ''; inp.focus(); }
    const errBox = document.getElementById('login-error-msg');
    if (errBox) {
      if (lockReason) {
        errBox.textContent = lockReason;
        errBox.style.display = 'block';
      } else {
        errBox.style.display = 'none';
      }
    }
  }
});
