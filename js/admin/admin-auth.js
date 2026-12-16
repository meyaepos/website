/**
 * 檔案路徑：/js/admin/admin-auth.js
 * 模組 1B：管理員專區驗證子模組（雙層密碼登入、官方 LINE LIFF 掃碼 2FA 輪詢與登出清場）
 * 掛載於 window.AdminCore，完全相容所有既有模組之呼叫介面
 */
window.AdminCore = Object.assign(window.AdminCore || {}, {
  getSessionToken: function() {
    return sessionStorage.getItem('MEYA_SESSION_TOKEN') || '';
  },

  initAuth: async function() {
    if (this.getSessionToken()) {
      const restored = await this.tryRestoreSession();
      if (restored) return;
    }

    const descEl = document.getElementById('login-policy-desc');
    try {
      const res = await fetch(CONFIG.GAS_API_URL + '?action=getAuthPolicy');
      const json = await res.json();
      if (json.status === 'success' && json.policy) {
        AdminState.authPolicy = json.policy;
        if (descEl) {
          descEl.textContent = json.policy.requireLine2fa
            ? '雙重安全驗證模式：輸入密碼後需以官方 LINE 掃碼確認身分'
            : '雙層分權安全模式（支援超級管理員與一般人員密碼・關閉分頁即登出）';
        }
      }
    } catch (_) {
      if (descEl) descEl.textContent = '無法連線至驗證伺服器，請確認網路與 GAS 部署設定';
    }

    const tokenInput = document.getElementById('login-token-input');
    if (tokenInput) tokenInput.focus();
  },

  tryRestoreSession: async function() {
    const descEl = document.getElementById('login-policy-desc');
    if (descEl) descEl.textContent = '⏳ 偵測到有效工作階段，正在恢復後台...';

    try {
      const data = await this.apiPost('getAdminDashboard');
      if (data.status === 'success') {
        this.unlockAdminUI(data);
        return true;
      }
    } catch (_) {}
    sessionStorage.removeItem('MEYA_SESSION_TOKEN');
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

      // 若後端開啟 REQUIRE_LINE_2FA，自動切入 LINE 掃碼二次驗證步驟
      if (loginJson.data && loginJson.data.requireLine2fa === true && loginJson.data.challengeId) {
        this.enterLine2faStep(loginJson.data);
        return;
      }

      sessionStorage.setItem('MEYA_SESSION_TOKEN', loginJson.data.sessionToken);

      if (loginJson.dashboard && loginJson.dashboard.status === 'success') {
        this.unlockAdminUI(loginJson.dashboard);
      } else {
        const dashData = await this.apiPost('getAdminDashboard');
        if (dashData.status !== 'success') throw new Error(dashData.message || '讀取後台資料失敗');
        this.unlockAdminUI(dashData);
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

  // ================= LINE LIFF 掃碼二次驗證流程 =================

  enterLine2faStep: function(chalData) {
    this._stop2faPolling();
    this._activeChallengeId = String(chalData.challengeId || '');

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
        fallback.textContent = '請使用 LINE 開啟人員驗證頁完成登入';
        qrBox.appendChild(fallback);
      }
    }

    if (statusEl) {
      const roleHint = chalData.passwordTier === 'SUPER_ADMIN' ? '超級管理員' : '一般人員';
      statusEl.textContent = `密碼已驗證（${roleHint}），請於 3 分鐘內以手機 LINE 掃碼確認身分...`;
    }

    this._twoFaPollTimer = setInterval(() => this._pollLine2faOnce(), 2500);
  },

  _pollLine2faOnce: async function() {
    if (!this._activeChallengeId) return;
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
        this._stop2faPolling();
        sessionStorage.setItem('MEYA_SESSION_TOKEN', json.data.sessionToken);
        this.cancelLine2faFlow(true);
        if (json.dashboard && json.dashboard.status === 'success') {
          this.unlockAdminUI(json.dashboard);
        } else {
          const dash = await this.apiPost('getAdminDashboard');
          if (dash.status === 'success') this.unlockAdminUI(dash);
        }
      } else if (json.data.state === 'EXPIRED') {
        this._stop2faPolling();
        const statusEl = document.getElementById('login-2fa-status');
        if (statusEl) statusEl.textContent = '⚠️ 掃碼驗證已逾時，請返回重新輸入密碼產生新 QR Code。';
      }
    } catch (_) {}
  },

  _stop2faPolling: function() {
    if (this._twoFaPollTimer) {
      clearInterval(this._twoFaPollTimer);
      this._twoFaPollTimer = null;
    }
    this._activeChallengeId = '';
  },

  cancelLine2faFlow: function(silent) {
    this._stop2faPolling();
    const formEl = document.getElementById('login-form');
    const panelEl = document.getElementById('login-2fa-panel');
    if (panelEl) panelEl.style.display = 'none';
    if (formEl) formEl.style.display = 'block';
    if (!silent) {
      const inp = document.getElementById('login-token-input');
      if (inp) { inp.value = ''; inp.focus(); }
    }
  },

  // ================= 解鎖與安全登出清場 =================

  unlockAdminUI: function(dashData) {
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
      idBadge.style.display = 'inline-flex';
    }

    this.applyRoleVisibility(perms);
    this.applyDashboardData(dashData);
  },

  lockAndLogout: async function() {
    this._stop2faPolling();
    const token = this.getSessionToken();
    if (token && typeof CONFIG !== 'undefined' && CONFIG.GAS_API_URL) {
      try {
        await fetch(CONFIG.GAS_API_URL, {
          method: 'POST',
          body: JSON.stringify({ action: 'adminLogout', token: token })
        });
      } catch (_) {}
    }

    sessionStorage.removeItem('MEYA_SESSION_TOKEN');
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
    if (errBox) errBox.style.display = 'none';
  }
});
