// 檔案路徑：GitHub / js/mobile/liff-staff-auth.js
/**
 * 內部管理人員官方 LINE LIFF 掃碼 2FA 核准、單一登入轉跳與權限申請控制器
 *
 * 內建第一階段基礎資安防護：
 * 1. 零前端硬編碼 LIFF ID：動態由 GAS 公開 getAuthPolicy 讀取 staffLiffId
 * 2. 絕不傳送偽造 UID：一律傳送 liff.getIDToken() 由後端向 LINE 官方端點驗簽
 * 3. 點擊「前往手機現場作業端／前往完整管理後台」前，先由後端 lineLiffLogin 簽發真實 Session 並寫入同源儲存，絕不透過 URL 暴露 Token
 * 4. 防重複初始化旗標 window.__liffStaffAuthInit 與純文字 textContent 防 XSS
 */
(function() {
  if (window.__liffStaffAuthInit) return;
  window.__liffStaffAuthInit = true;

  const StaffLiffApp = {
    SESSION_KEY: 'MEYA_SESSION_TOKEN',
    SESSION_ACT_KEY: 'MEYA_SESSION_LAST_ACT',
    SESSION_PROFILE_KEY: 'MEYA_ADMIN_PROFILE',
    idToken: '',
    challengeId: '',
    lastPermissions: null,
    submitting: false,
    navigating: false,

    _setStatus: function(text, level) {
      const box = document.getElementById('liff-status-box');
      if (!box) return;
      box.className = 'status-box' + (level ? ' ' + level : '');
      box.textContent = String(text || '');
    },

    _showPanel: function(panelId) {
      ['panel-authorized', 'panel-apply', 'panel-fallback'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.toggle('show', id === panelId);
      });
    },

    _readChallengeId: function() {
      const params = new URLSearchParams(window.location.search || '');
      let chal = String(params.get('challenge') || '').trim();
      if (!chal) {
        const liffState = String(params.get('liff.state') || '').trim();
        if (liffState) {
          const qIdx = liffState.indexOf('?');
          const inner = new URLSearchParams(qIdx !== -1 ? liffState.slice(qIdx + 1) : liffState);
          chal = String(inner.get('challenge') || '').trim();
        }
      }
      return chal;
    },

    _apiPost: async function(action, payload) {
      if (typeof CONFIG === 'undefined' || !CONFIG.GAS_API_URL) {
        throw new Error('缺少 js/config.js 或 GAS_API_URL 設定');
      }
      const res = await fetch(CONFIG.GAS_API_URL, {
        method: 'POST',
        body: JSON.stringify(Object.assign({ action: action }, payload || {}))
      });
      if (!res.ok) throw new Error('伺服器連線異常（HTTP ' + res.status + '）');
      return res.json();
    },

    _fetchAuthPolicy: async function() {
      if (typeof CONFIG === 'undefined' || !CONFIG.GAS_API_URL) {
        throw new Error('缺少 js/config.js 或 GAS_API_URL 設定');
      }
      const url = CONFIG.GAS_API_URL + (CONFIG.GAS_API_URL.indexOf('?') === -1 ? '?' : '&') + 'action=getAuthPolicy';
      const res = await fetch(url);
      if (!res.ok) throw new Error('無法讀取系統登入政策（HTTP ' + res.status + '）');
      const json = await res.json();
      if (json.status !== 'success' || !json.policy) {
        throw new Error(json.message || '讀取登入政策失敗');
      }
      return json.policy;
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
    },

    _resolveLoginModule: function(targetHref) {
      const perms = this.lastPermissions || {};
      const isMobileTarget = String(targetHref || '').includes('Meya-m-7p2v');
      const candidates = isMobileTarget
        ? ['inventory', 'pos', 'crm', 'website', 'reports']
        : ['website', 'pos', 'crm', 'inventory', 'reports'];
      for (let i = 0; i < candidates.length; i++) {
        if (perms[candidates[i]] === true) return candidates[i];
      }
      return isMobileTarget ? 'inventory' : 'pos';
    },

    /**
     * 點擊前往手機現場作業端／管理後台前，先向後端換取有效 Session Token 並寫入同源儲存，
     * 避免進入目標頁後因無憑證而再度跳回登入與 LINE 驗證形成無限循環。
     */
    _enterWorkspaceWithLiffSession: async function(targetHref, triggerEl) {
      if (this.navigating) return;
      if (!this.idToken) {
        window.location.href = targetHref;
        return;
      }

      this.navigating = true;
      const origText = triggerEl ? triggerEl.textContent : '';
      if (triggerEl) {
        triggerEl.style.pointerEvents = 'none';
        triggerEl.textContent = '⏳ 正在建立安全登入憑證...';
      }
      this._setStatus('⏳ 正在建立安全工作階段，完成後將直接進入作業畫面...', '');

      try {
        const primaryMod = this._resolveLoginModule(targetHref);
        const fallbackMods = [primaryMod, 'inventory', 'pos', 'crm', 'website', 'reports']
          .filter((v, idx, arr) => v && arr.indexOf(v) === idx);

        let issued = null;
        let lastErr = '';
        for (let i = 0; i < fallbackMods.length; i++) {
          const res = await this._apiPost('lineLiffLogin', {
            idToken: this.idToken,
            module: fallbackMods[i]
          });
          if (res.status === 'success' && res.data && res.data.sessionToken) {
            issued = res.data;
            break;
          }
          lastErr = res.message || '建立工作階段失敗';
          if (!String(lastErr).includes('Forbidden')) break;
        }

        if (!issued) {
          throw new Error(lastErr || '無法建立安全工作階段');
        }

        this._saveSession(issued.sessionToken, issued.admin || null);
        window.location.href = targetHref;
      } catch (err) {
        this._setStatus('❌ 無法自動帶入登入狀態：' + err.message, 'danger');
        if (triggerEl) {
          triggerEl.style.pointerEvents = '';
          triggerEl.textContent = origText;
        }
        this.navigating = false;
      }
    },

    _renderAuthorizedPanel: function(info, is2faApproved) {
      this.lastPermissions = info.permissions || null;
      const summaryEl = document.getElementById('auth-user-summary');
      const pillsEl = document.getElementById('auth-perm-pills');
      if (summaryEl) {
        summaryEl.textContent = '';
        const line1 = document.createElement('div');
        line1.textContent = `人員姓名：${info.name || '已授權人員'}（${info.roleGroup || '一般人員'}）`;
        summaryEl.appendChild(line1);
        if (info.maskedUid) {
          const line2 = document.createElement('div');
          line2.style.color = '#64748b';
          line2.style.fontSize = '12.5px';
          line2.textContent = `LINE 識別碼：${info.maskedUid}`;
          summaryEl.appendChild(line2);
        }
      }

      if (pillsEl) {
        pillsEl.textContent = '';
        const perms = info.permissions || {};
        const labels = [
          ['website', '🌐 形象網站'],
          ['pos', '🧾 POS 收銀'],
          ['crm', '👥 會員系統'],
          ['inventory', '📦 進銷存'],
          ['reports', '📊 業績報表']
        ];
        labels.forEach(([key, label]) => {
          if (perms[key] === true) {
            const pill = document.createElement('span');
            pill.className = 'perm-pill';
            pill.textContent = label;
            pillsEl.appendChild(pill);
          }
        });
      }

      this._setStatus(
        is2faApproved
          ? '✅ 二次驗證成功！您可切回原瀏覽器（將自動解鎖），或直接點下方按鈕進入手機現場作業端。'
          : '✅ 您已是已授權之內部管理人員，點擊下方按鈕即可直接免重登進入作業頁面。',
        'ok'
      );
      this._showPanel('panel-authorized');
    },

    _openApplyPanel: function(displayName, customMsg) {
      const nameInput = document.getElementById('apply-name');
      if (nameInput && !nameInput.value && displayName) {
        nameInput.value = displayName;
      }
      this._setStatus(
        customMsg || '此 LINE 帳號尚未在內部人員權限名單中，請填寫下方資料送出申請，待超級管理員核准即可啟用。',
        'warn'
      );
      this._showPanel('panel-apply');
    },

    _handleSubmitApplication: async function(e) {
      e.preventDefault();
      if (this.submitting) return;
      if (!this.idToken) {
        this._setStatus('❌ 無法取得 LINE 驗證憑證，請關閉後從官方 LINE 重新開啟。', 'danger');
        return;
      }

      const nameEl = document.getElementById('apply-name');
      const deptEl = document.getElementById('apply-dept');
      const noteEl = document.getElementById('apply-note');
      const btn = document.getElementById('btn-submit-apply');

      const name = String(nameEl ? nameEl.value : '').trim();
      if (!name) {
        this._setStatus('⚠️ 請先填寫您的真實姓名。', 'warn');
        if (nameEl) nameEl.focus();
        return;
      }

      this.submitting = true;
      if (btn) { btn.disabled = true; btn.textContent = '⏳ 申請資料送出中...'; }

      try {
        const json = await this._apiPost('submitStaffAccessApplication', {
          idToken: this.idToken,
          name: name,
          department: String(deptEl ? deptEl.value : '').trim(),
          note: String(noteEl ? noteEl.value : '').trim()
        });

        if (json.status !== 'success') {
          throw new Error(json.message || '送出申請失敗');
        }

        const d = json.data || {};
        this._setStatus(
          '✅ ' + (d.message || '已送出內部人員權限申請，請通知超級管理員至後台「內部人員權限管理」核准開通！'),
          'ok'
        );
        this._showPanel('panel-fallback');
      } catch (err) {
        this._setStatus('❌ ' + err.message, 'danger');
      } finally {
        this.submitting = false;
        if (btn) { btn.disabled = false; btn.textContent = '📤 送出內部人員權限申請'; }
      }
    },

    _closeWindow: function() {
      if (typeof liff !== 'undefined' && liff.isInClient && liff.isInClient()) {
        liff.closeWindow();
      } else {
        window.close();
      }
    },

    run: async function() {
      this._showPanel('');
      this._setStatus('⏳ 正在讀取系統設定並初始化官方 LINE 驗證...', '');

      try {
        if (typeof liff === 'undefined') {
          throw new Error('無法載入 LINE LIFF SDK，請檢查網路連線後重試');
        }

        this.challengeId = this._readChallengeId();
        const policy = await this._fetchAuthPolicy();
        const staffLiffId = String(policy.staffLiffId || '').trim();
        if (!staffLiffId) {
          throw new Error('系統尚未於 GAS 指令碼屬性設定 STAFF_LIFF_ID，請聯繫超級管理員');
        }

        await liff.init({ liffId: staffLiffId });

        if (!liff.isLoggedIn()) {
          liff.login({ redirectUri: window.location.href });
          return;
        }

        const idToken = liff.getIDToken();
        if (!idToken) {
          throw new Error('無法取得 LINE ID Token，請確認 LINE Developers 後台 LIFF Scopes 已勾選 openid 與 profile');
        }
        this.idToken = idToken;

        // 情境 A：從電腦／平板／手機端 2FA 進入（網址帶有 challenge）
        if (this.challengeId) {
          this._setStatus('⏳ 正在核對內部人員身分並核准登入...', '');
          const res2fa = await this._apiPost('completeLine2fa', {
            challengeId: this.challengeId,
            idToken: this.idToken
          });

          if (res2fa.status !== 'success') {
            throw new Error(res2fa.message || '掃碼驗證失敗');
          }

          const d = res2fa.data || {};
          if (d.approved === true) {
            this._renderAuthorizedPanel(d, true);
            return;
          }
          if (d.staffState === 'UNREGISTERED') {
            this._openApplyPanel(d.displayName || '', d.message);
            return;
          }
          if (d.staffState === 'PENDING') {
            this._setStatus('⏳ ' + (d.message || '您的內部人員申請正在審核中，核准後請重新掃碼登入。'), 'warn');
            this._showPanel('panel-fallback');
            return;
          }
          this._setStatus('🚫 ' + (d.message || '此帳號權限已被停用，請聯繫超級管理員。'), 'danger');
          this._showPanel('panel-fallback');
          return;
        }

        // 情境 B：直接從官方 LINE 開啟內部管理系統 LIFF（檢查身分或送出申請）
        this._setStatus('⏳ 正在查詢您的內部人員授權狀態...', '');
        const stRes = await this._apiPost('checkStaffLiffStatus', { idToken: this.idToken });
        if (stRes.status !== 'success' || !stRes.data) {
          throw new Error(stRes.message || '查詢身分狀態失敗');
        }

        const st = stRes.data;
        if (st.state === 'AUTHORIZED') {
          this._renderAuthorizedPanel(st, false);
        } else if (st.state === 'UNREGISTERED') {
          this._openApplyPanel(st.displayName || '', '');
        } else if (st.state === 'PENDING') {
          this._setStatus(
            `⏳ 您的申請（${st.name || '內部人員'}）目前正等待超級管理員審核中${st.appliedAt ? '（申請時間：' + st.appliedAt + '）' : ''}。`,
            'warn'
          );
          this._showPanel('panel-fallback');
        } else {
          this._setStatus('🚫 您的內部管理權限目前為「停用」狀態，請聯繫超級管理員重新開通。', 'danger');
          this._showPanel('panel-fallback');
        }
      } catch (err) {
        this._setStatus('❌ ' + err.message, 'danger');
        this._showPanel('panel-fallback');
      }
    },

    init: function() {
      const form = document.getElementById('staff-apply-form');
      if (form) form.addEventListener('submit', e => this._handleSubmitApplication(e));

      const retryBtn = document.getElementById('btn-retry-liff');
      if (retryBtn) retryBtn.addEventListener('click', () => this.run());

      ['btn-close-liff-ok', 'btn-close-liff-end'].forEach(id => {
        const b = document.getElementById(id);
        if (b) b.addEventListener('click', () => this._closeWindow());
      });

      // 攔截「前往手機現場作業端／前往完整管理後台」按鈕，先以已驗簽之 LINE ID Token 建立後端 Session 再轉跳
      const authPanel = document.getElementById('panel-authorized');
      if (authPanel) {
        authPanel.querySelectorAll('a[href*="Meya-m-7p2v"], a[href*="Meya-hq-8k4x"]').forEach(link => {
          link.addEventListener('click', e => {
            e.preventDefault();
            const href = link.getAttribute('href');
            if (href) this._enterWorkspaceWithLiffSession(href, link);
          });
        });
      }

      this.run();
    }
  };

  document.addEventListener('DOMContentLoaded', () => StaffLiffApp.init());
})();
