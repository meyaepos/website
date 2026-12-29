// 檔案路徑：GitHub / js/admin/attendance/admin-attendance.js
/**
 * 模組 4A：出缺勤打卡與雙檢核系統主介面（2026-12-29 升級版）
 * 新增功能：
 * 1. 當天早上首次登入自動彈窗提醒「上班打卡」（同日不重複打擾，支援彈窗內一鍵立即上班打卡）
 * 2. 傍晚 17:00（含之後）自動彈窗提醒「下班記得打卡」（同日若尚未打下班卡僅提醒一次，支援彈窗內一鍵立即下班打卡）
 * 3. 一般人員介面鎖定僅能按「月份下拉選單」查詢本人近 3 個月完整每日明細（無打卡顯示「無紀錄」）
 * 4. 老闆／會計／超級管理員介面支援「指定單日（看當天全員打卡）」與「指定日期區間＋指定人員」雙模式
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔 100% 純 DOM 建構（document.createElement ＋ textContent），嚴禁任何 innerHTML 拼接防範 XSS
 * 2. 打卡時間與 17:00 提醒判斷一律以伺服器校時偏移為準，後端同步強制驗權與近 3 個月邊界
 * 3. 一般人員不呈現他人名單與任意日期控制項，且管理員功能僅於後端確認 isAttendanceAdmin === true 時開放
 */
window.AdminAttendance = Object.assign(window.AdminAttendance || {}, {
  state: {
    initialized: false,
    loading: false,
    punching: false,
    selectedMonth: '',
    adminQueryMode: 'SINGLE_DAY',
    singleDate: '',
    startDate: '',
    endDate: '',
    employeeFilter: 'ALL',
    dashboard: null,
    serverOffsetMs: 0,
    clockTimer: null,
    reminderWatcherTimer: null,
    loginBootstrapDone: false,
    reminderChecking: false,
    lastNotice: '',
    lastNoticeType: 'info'
  },

  init: function() {
    if (this.state.initialized) return;
    this.state.initialized = true;

    const now = new Date();
    const today = this._localDateIso(now);
    this.state.singleDate = today;
    this.state.selectedMonth = today.slice(0, 7);
    this.state.startDate = today.slice(0, 8) + '01';
    this.state.endDate = today;

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-attendance', () => this.onActivate());
    }

    // 啟動登入首次上班提醒與傍晚 17:00 下班提醒背景監控
    this._startReminderWatcher();
  },

  onActivate: function() {
    this._startClockTicker();
    this.loadDashboard();
  },

  _isCurrentUserAttAdmin: function() {
    if (this.state.dashboard && typeof this.state.dashboard.isAttendanceAdmin === 'boolean') {
      return this.state.dashboard.isAttendanceAdmin;
    }
    const admin = window.AdminState && AdminState.admin ? AdminState.admin : null;
    const perms = window.AdminState && AdminState.permissions ? AdminState.permissions : null;
    return Boolean(
      (admin && (admin.attendanceAdmin === true || admin.roleGroup === '超級管理員')) ||
      (perms && perms.attendanceAdmin === true)
    );
  },

  _localDateIso: function(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  },

  _getServerNow: function() {
    return new Date(Date.now() + this.state.serverOffsetMs);
  },

  _syncServerClockOffset: function(serverTimeStr) {
    const raw = String(serverTimeStr || '').trim();
    const m = raw.match(/^(\d{4})[\/-](\d{2})[\/-](\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?/);
    if (!m) return;
    const serverDate = new Date(
      Number(m[1]), Number(m[2]) - 1, Number(m[3]),
      Number(m[4]), Number(m[5]), Number(m[6] || 0)
    );
    if (!isNaN(serverDate.getTime())) {
      this.state.serverOffsetMs = serverDate.getTime() - Date.now();
    }
  },

  _startClockTicker: function() {
    if (this.state.clockTimer) clearInterval(this.state.clockTimer);
    const updateClock = () => {
      const el = document.getElementById('att-live-clock');
      if (!el) return;
      const now = this._getServerNow();
      const y = now.getFullYear();
      const mo = String(now.getMonth() + 1).padStart(2, '0');
      const d = String(now.getDate()).padStart(2, '0');
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      const ss = String(now.getSeconds()).padStart(2, '0');
      const wk = ['日', '一', '二', '三', '四', '五', '六'][now.getDay()];
      el.textContent = `${y}/${mo}/${d}（週${wk}） ${hh}:${mm}:${ss}`;
    };
    updateClock();
    this.state.clockTimer = setInterval(updateClock, 1000);
  },

  // ================= 每日首次登入提醒上班 ＋ 傍晚 17:00 提醒下班 =================

  _hasActiveSession: function() {
    return Boolean(
      window.AdminCore &&
      typeof AdminCore.getSessionToken === 'function' &&
      AdminCore.getSessionToken() &&
      window.AdminState &&
      AdminState.admin &&
      AdminState.admin.name
    );
  },

  _reminderStorageKey: function(kind, dateIso, empName) {
    const safeEmp = encodeURIComponent(String(empName || 'staff').trim());
    return `meya_att_rem_${kind}_${dateIso}_${safeEmp}`;
  },

  _isReminded: function(kind, dateIso, empName) {
    try {
      return localStorage.getItem(this._reminderStorageKey(kind, dateIso, empName)) === '1';
    } catch (_) {
      return false;
    }
  },

  _markReminded: function(kind, dateIso, empName) {
    try {
      localStorage.setItem(this._reminderStorageKey(kind, dateIso, empName), '1');
    } catch (_) {}
  },

  _startReminderWatcher: function() {
    if (this.state.reminderWatcherTimer) clearInterval(this.state.reminderWatcherTimer);

    const tick = async () => {
      if (!this._hasActiveSession()) {
        this.state.loginBootstrapDone = false;
        return;
      }
      if (this.state.reminderChecking) return;

      const empName = String(AdminState.admin.name || '').trim();
      const serverNow = this._getServerNow();
      const todayIso = this._localDateIso(serverNow);
      const isAfterFivePm = serverNow.getHours() >= 17;

      // 1. 當天首次登入檢查（尚未打上班卡即跳出提醒）
      if (!this.state.loginBootstrapDone) {
        this.state.loginBootstrapDone = true;
        await this._checkAndShowReminder('MORNING', empName);
        return;
      }

      // 2. 傍晚 17:00（含之後）檢查（尚未打下班卡即跳出提醒，同日只跳一次）
      if (isAfterFivePm && !this._isReminded('EVENING', todayIso, empName)) {
        await this._checkAndShowReminder('EVENING', empName);
      }
    };

    // 前期每 3 秒偵測是否完成登入，登入後改由每 30 秒輕量檢查是否到達 17:00
    setTimeout(tick, 2200);
    this.state.reminderWatcherTimer = setInterval(tick, 30000);
  },

  _checkAndShowReminder: async function(kind, empName) {
    if (this.state.reminderChecking) return;
    this.state.reminderChecking = true;
    try {
      const res = await AdminCore.apiPost('getAttendanceDashboard', {
        month: this.state.selectedMonth || this._localDateIso(new Date()).slice(0, 7)
      });
      if (!res || res.status !== 'success' || !res.data) return;

      const data = res.data;
      const today = data.todayStatus || {};
      const dateIso = String(today.date || this._localDateIso(new Date())).slice(0, 10);
      const realEmp = String(data.currentEmployee || empName || '').trim();

      if (today.serverTime) {
        this._syncServerClockOffset(today.serverTime);
      }

      if (kind === 'MORNING') {
        if (!today.clockIn && !this._isReminded('MORNING', dateIso, realEmp)) {
          this._markReminded('MORNING', dateIso, realEmp);
          this._openAttendanceReminderModal('MORNING', realEmp, today);
        }
        // 若首次登入時本身就已經超過 17:00 且已上班未下班，也檢查傍晚提醒
        const srvNow = this._getServerNow();
        if (srvNow.getHours() >= 17 && today.clockIn && !today.clockOut && !this._isReminded('EVENING', dateIso, realEmp)) {
          this._markReminded('EVENING', dateIso, realEmp);
          this._openAttendanceReminderModal('EVENING', realEmp, today);
        }
      } else if (kind === 'EVENING') {
        const srvNow = this._getServerNow();
        if (srvNow.getHours() >= 17 && !this._isReminded('EVENING', dateIso, realEmp)) {
          this._markReminded('EVENING', dateIso, realEmp);
          if (!today.clockOut) {
            this._openAttendanceReminderModal('EVENING', realEmp, today);
          }
        }
      }
    } catch (_) {
      // 背景提醒靜默容錯，不中斷主要作業
    } finally {
      this.state.reminderChecking = false;
    }
  },

  _openAttendanceReminderModal: function(kind, empName, todayStatus) {
    const existing = document.getElementById('att-auto-reminder-modal');
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

    const isMorning = kind === 'MORNING';
    const punchType = isMorning ? '上班' : '下班';

    const overlay = this._el('div', {
      id: 'att-auto-reminder-modal',
      className: 'modal-overlay active',
      style: { display: 'flex', zIndex: '9999' }
    });
    const box = this._el('div', {
      className: 'modal-box',
      style: { maxWidth: '460px', width: '92%', borderRadius: '14px', overflow: 'hidden' }
    });

    const head = this._el('div', {
      className: 'modal-head',
      style: {
        background: isMorning ? '#0f766e' : '#c2410c',
        color: '#ffffff'
      }
    });
    head.appendChild(this._el('span', { style: { fontWeight: '700' } },
      isMorning ? '🌅 早安！上班打卡提醒' : '🌇 傍晚 17:00 下班打卡提醒'
    ));
    const btnX = this._el('button', {
      type: 'button',
      className: 'btn btn-icon-close',
      style: { color: '#ffffff' }
    }, '✕');
    btnX.addEventListener('click', () => overlay.remove());
    head.appendChild(btnX);
    box.appendChild(head);

    const body = this._el('div', { className: 'edit-modal-body', style: { padding: '20px' } });
    body.appendChild(this._el('div', {
      style: { fontSize: '16px', fontWeight: '700', color: '#0f172a', marginBottom: '8px' }
    }, isMorning
      ? `${empName} 您好，今天尚未完成「上班打卡」喔！`
      : `${empName} 您好，現在已達傍晚 17:00，下班前記得打「下班卡」！`
    ));

    const detailMsg = isMorning
      ? `今日日期：${(todayStatus && todayStatus.date) || this._localDateIso(this._getServerNow())}。您可直接點選下方按鈕立即完成上班打卡，或前往出缺勤系統查看紀錄。`
      : `今日上班打卡：${(todayStatus && todayStatus.clockIn) || '尚未紀錄'} ｜ 下班打卡：尚未紀錄。若準備下班，請記得點擊打卡以利正確計算工時。`;
    body.appendChild(this._el('p', {
      style: { fontSize: '13.5px', color: '#475569', lineHeight: '1.65', margin: '0 0 14px 0' }
    }, detailMsg));

    const statusLine = this._el('div', {
      style: { fontSize: '13px', fontWeight: '600', color: '#1e40af', display: 'none', marginBottom: '8px' }
    });
    body.appendChild(statusLine);
    box.appendChild(body);

    const foot = this._el('div', {
      className: 'modal-foot',
      style: { justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }
    });

    const btnLater = this._el('button', { type: 'button', className: 'btn btn-outline' }, '稍後再說');
    btnLater.addEventListener('click', () => overlay.remove());

    const btnGoPage = this._el('button', { type: 'button', className: 'btn btn-info' }, '📍 前往打卡頁面');
    btnGoPage.addEventListener('click', () => {
      overlay.remove();
      if (window.AdminCore && typeof AdminCore.activateTab === 'function') {
        AdminCore.activateTab('tab-attendance');
      }
    });

    const btnQuickPunch = this._el('button', {
      type: 'button',
      className: isMorning ? 'btn btn-success' : 'btn btn-warning'
    }, isMorning ? '🟢 立即上班打卡' : '🌙 立即下班打卡');

    btnQuickPunch.addEventListener('click', async () => {
      btnQuickPunch.disabled = true;
      btnLater.disabled = true;
      btnGoPage.disabled = true;
      statusLine.style.display = 'block';
      statusLine.style.color = '#1e40af';
      statusLine.textContent = `⏳ 正在寫入「${punchType}」打卡紀錄...`;
      try {
        const gps = await this._capturePassiveGps();
        const res = await AdminCore.apiPost('clockPunch', {
          punchType: punchType,
          lat: gps.lat,
          lng: gps.lng,
          note: isMorning ? '首次登入提醒打卡' : '17:00 提醒下班打卡'
        });
        if (res.status !== 'success') {
          if (AdminCore.handleAuthFailure(res.message)) { overlay.remove(); return; }
          throw new Error(res.message || '打卡失敗');
        }
        const d = res.data || {};
        if (isMorning && typeof AdminCore.dismissMissedClockInToast === 'function') {
          AdminCore.dismissMissedClockInToast();
        }
        statusLine.style.color = '#15803d';
        statusLine.textContent = `✅ 「${punchType}」打卡完成！時間：${d.serverTime || ''}`;
        this._setNotice(`✅ 「${punchType}」打卡成功！伺服器時間：${d.serverTime || ''}`, 'success');
        setTimeout(() => {
          overlay.remove();
          if (window.AdminState && AdminState.activeTabId === 'tab-attendance') {
            this.loadDashboard();
          }
        }, 1200);
      } catch (err) {
        statusLine.style.color = '#b91c1c';
        statusLine.textContent = '❌ 打卡失敗：' + err.message;
        btnQuickPunch.disabled = false;
        btnLater.disabled = false;
        btnGoPage.disabled = false;
      }
    });

    foot.appendChild(btnLater);
    foot.appendChild(btnGoPage);
    foot.appendChild(btnQuickPunch);
    box.appendChild(foot);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  },

  // ================= 通用 DOM 建構與資料載入 =================

  _el: function(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(k => {
        if (k === 'className') node.className = attrs[k];
        else if (k === 'style' && typeof attrs[k] === 'object') Object.assign(node.style, attrs[k]);
        else if (k === 'disabled') node.disabled = Boolean(attrs[k]);
        else node.setAttribute(k, String(attrs[k]));
      });
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  },

  _setNotice: function(msg, type) {
    this.state.lastNotice = String(msg || '');
    this.state.lastNoticeType = type || 'info';
  },

  _buildQueryPayload: function() {
    const isAdmin = this._isCurrentUserAttAdmin();
    if (!isAdmin) {
      return {
        month: this.state.selectedMonth || this._localDateIso(new Date()).slice(0, 7)
      };
    }
    if (this.state.adminQueryMode === 'SINGLE_DAY') {
      const d = this.state.singleDate || this._localDateIso(new Date());
      return {
        startDate: d,
        endDate: d,
        employeeName: this.state.employeeFilter || 'ALL'
      };
    }
    return {
      startDate: this.state.startDate,
      endDate: this.state.endDate,
      employeeName: this.state.employeeFilter || 'ALL'
    };
  },

  loadDashboard: async function() {
    const root = document.getElementById('attendance-root');
    if (!root) return;
    if (this.state.loading) return;
    this.state.loading = true;

    if (!this.state.dashboard) {
      root.textContent = '';
      const loadingCard = this._el('div', { className: 'card' });
      loadingCard.appendChild(this._el('div', {
        style: { padding: '28px', textAlign: 'center', color: '#64748b', fontSize: '14px' }
      }, '⏳ 正在同步出缺勤打卡資料與伺服器時間...'));
      root.appendChild(loadingCard);
    }

    try {
      const res = await AdminCore.apiPost('getAttendanceDashboard', this._buildQueryPayload());
      if (res.status !== 'success') {
        if (AdminCore.handleAuthFailure(res.message)) return;
        throw new Error(res.message || '載入出缺勤資料失敗');
      }
      this.state.dashboard = res.data || {};
      if (this.state.dashboard.selectedMonth) {
        this.state.selectedMonth = this.state.dashboard.selectedMonth;
      }
      if (this.state.dashboard.todayStatus && this.state.dashboard.todayStatus.serverTime) {
        this._syncServerClockOffset(this.state.dashboard.todayStatus.serverTime);
      }
      if (this.state.dashboard.todayStatus && this.state.dashboard.todayStatus.clockIn) {
        if (typeof AdminCore.dismissMissedClockInToast === 'function') {
          AdminCore.dismissMissedClockInToast();
        }
      }
      this.render();
    } catch (err) {
      root.textContent = '';
      const errCard = this._el('div', { className: 'card', style: { padding: '20px' } });
      errCard.appendChild(this._el('div', {
        style: { color: '#b91c1c', fontWeight: '700', marginBottom: '10px' }
      }, '❌ 無法載入出缺勤系統：' + err.message));
      const retryBtn = this._el('button', { type: 'button', className: 'btn btn-primary' }, '🔄 重新載入');
      retryBtn.addEventListener('click', () => this.loadDashboard());
      errCard.appendChild(retryBtn);
      root.appendChild(errCard);
    } finally {
      this.state.loading = false;
    }
  },

  _capturePassiveGps: function() {
    return new Promise(resolve => {
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        resolve({ lat: '', lng: '' });
        return;
      }
      let settled = false;
      const done = coord => {
        if (settled) return;
        settled = true;
        resolve(coord);
      };
      const timer = setTimeout(() => done({ lat: '', lng: '' }), 3500);
      try {
        navigator.geolocation.getCurrentPosition(
          pos => {
            clearTimeout(timer);
            const c = pos && pos.coords ? pos.coords : null;
            done(c ? { lat: Number(c.latitude.toFixed(6)), lng: Number(c.longitude.toFixed(6)) } : { lat: '', lng: '' });
          },
          () => {
            clearTimeout(timer);
            done({ lat: '', lng: '' });
          },
          { enableHighAccuracy: false, timeout: 3000, maximumAge: 60000 }
        );
      } catch (_) {
        clearTimeout(timer);
        done({ lat: '', lng: '' });
      }
    });
  },

  handlePunch: async function(punchType) {
    if (this.state.punching) return;
    this.state.punching = true;
    const noteEl = document.getElementById('att-punch-note');
    const note = noteEl ? String(noteEl.value || '').trim().slice(0, 120) : '';

    this._setNotice(`⏳ 正在寫入「${punchType}」打卡紀錄（伺服器校時中）...`, 'info');
    this.render();

    try {
      const gps = await this._capturePassiveGps();
      const res = await AdminCore.apiPost('clockPunch', {
        punchType: punchType,
        lat: gps.lat,
        lng: gps.lng,
        note: note
      });
      if (res.status !== 'success') {
        if (AdminCore.handleAuthFailure(res.message)) return;
        throw new Error(res.message || '打卡失敗');
      }
      const d = res.data || {};
      if (punchType === '上班' && typeof AdminCore.dismissMissedClockInToast === 'function') {
        AdminCore.dismissMissedClockInToast();
      }
      if (noteEl) noteEl.value = '';
      this._setNotice(
        `✅ 「${punchType}」打卡成功！伺服器時間：${d.serverTime || ''}（定位紀錄：${d.gpsStatus || '已記錄'}）`,
        'success'
      );
      this.state.punching = false;
      await this.loadDashboard();
    } catch (err) {
      this._setNotice(`❌ 「${punchType}」打卡失敗：${err.message}`, 'error');
      this.state.punching = false;
      this.render();
    }
  },

  handleInitSchema: async function() {
    if (!confirm('確定要手動檢查並初始化出缺勤四張標準分頁嗎？\n（既有資料絕不會被覆蓋或刪除）')) return;
    try {
      const res = await AdminCore.apiPost('initAttendanceSchema', {});
      if (res.status !== 'success') {
        if (AdminCore.handleAuthFailure(res.message)) return;
        throw new Error(res.message || '初始化失敗');
      }
      this._setNotice('✅ ' + (res.message || '出缺勤分頁初始化完成！'), 'success');
      await this.loadDashboard();
    } catch (err) {
      this._setNotice('❌ 初始化失敗：' + err.message, 'error');
      this.render();
    }
  },

  render: function() {
    const root = document.getElementById('attendance-root');
    const data = this.state.dashboard;
    if (!root || !data) return;

    root.textContent = '';

    root.appendChild(this._buildPunchCard(data));
    root.appendChild(this._buildFilterBar(data));
    root.appendChild(this._buildKpiGrid(data));

    const detailSlot = this._el('div', { id: 'att-daily-details-slot' });
    root.appendChild(detailSlot);
    if (typeof this.renderDailyDetailsSection === 'function') {
      this.renderDailyDetailsSection(detailSlot, data);
    }

    this._startClockTicker();
  },

  _buildPunchCard: function(data) {
    const today = data.todayStatus || {};
    const card = this._el('div', { className: 'card', style: { marginBottom: '16px' } });

    const head = this._el('div', {
      className: 'card-head',
      style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }
    });

    const leftInfo = this._el('div');
    const titleRow = this._el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } });
    titleRow.appendChild(this._el('h3', { style: { margin: '0' } }, '⏱️ 今日出缺勤打卡（伺服器自動校時）'));
    titleRow.appendChild(this._el('span', {
      className: data.isAttendanceAdmin ? 'pill pill-ok' : 'pill pill-new'
    }, data.isAttendanceAdmin ? '👑 出缺勤管理權限（老闆／會計）' : `👤 本人紀錄：${data.currentEmployee || ''}`));
    leftInfo.appendChild(titleRow);

    leftInfo.appendChild(this._el('p', { className: 'card-desc', style: { marginTop: '4px' } },
      `目前登入：${data.currentEmployee || '-'} ｜ 今日系統操作軌跡：${Number(today.opCount || 0)} 筆 ｜ 首次登入自動提醒上班、17:00 自動提醒下班`
    ));
    head.appendChild(leftInfo);

    const clockWrap = this._el('div', {
      style: {
        background: '#0f172a', color: '#f8fafc', padding: '10px 16px',
        borderRadius: '10px', textAlign: 'right', minWidth: '220px'
      }
    });
    clockWrap.appendChild(this._el('div', { style: { fontSize: '11px', color: '#94a3b8' } }, '台北標準時間（與伺服器同步）'));
    clockWrap.appendChild(this._el('div', {
      id: 'att-live-clock',
      style: { fontSize: '18px', fontWeight: '700', letterSpacing: '0.04em', marginTop: '2px' }
    }, today.serverTime || '--'));
    head.appendChild(clockWrap);
    card.appendChild(head);

    if (this.state.lastNotice) {
      const palette = this.state.lastNoticeType === 'error'
        ? { bg: '#fef2f2', bd: '#fca5a5', fg: '#991b1b' }
        : this.state.lastNoticeType === 'success'
          ? { bg: '#f0fdf4', bd: '#86efac', fg: '#166534' }
          : { bg: '#eff6ff', bd: '#93c5fd', fg: '#1e40af' };
      card.appendChild(this._el('div', {
        style: {
          marginBottom: '12px', padding: '10px 14px', borderRadius: '8px',
          background: palette.bg, border: `1px solid ${palette.bd}`, color: palette.fg,
          fontSize: '13.5px', fontWeight: '600'
        }
      }, this.state.lastNotice));
    }

    if (today.missedClockInAlert === true) {
      const warn = this._el('div', {
        style: {
          marginBottom: '12px', padding: '12px 16px', borderRadius: '10px',
          background: '#fffbeb', border: '2px solid #f59e0b', color: '#92400e',
          fontSize: '13.5px', fontWeight: '600', display: 'flex', justifyContent: 'space-between',
          alignItems: 'center', flexWrap: 'wrap', gap: '10px'
        }
      });
      warn.appendChild(this._el('span', null,
        `⚠️ 系統已偵測到您今日有 ${Number(today.opCount || 0)} 筆後台操作軌跡，但尚未打「上班卡」，請立即補打卡！`
      ));
      const quickInBtn = this._el('button', {
        type: 'button', className: 'btn btn-warning', disabled: this.state.punching
      }, '🟢 立即補打上班卡');
      quickInBtn.addEventListener('click', () => this.handlePunch('上班'));
      warn.appendChild(quickInBtn);
      card.appendChild(warn);
    }

    if (today.noonIdlePrompt) {
      const np = today.noonIdlePrompt;
      const noonBox = this._el('div', {
        style: {
          marginBottom: '12px', padding: '12px 16px', borderRadius: '10px',
          background: '#eff6ff', border: '1px solid #60a5fa', color: '#1e3a8a',
          fontSize: '13.5px', display: 'flex', justifyContent: 'space-between',
          alignItems: 'center', flexWrap: 'wrap', gap: '10px'
        }
      });
      noonBox.appendChild(this._el('span', { style: { fontWeight: '600' } },
        `🍱 午間智慧偵測：您在 ${np.suggestedStart}～${np.suggestedEnd}（約 ${np.gapMinutes} 分鐘）無系統操作，是否為午休時間？`
      ));
      const btnOpenNoon = this._el('button', { type: 'button', className: 'btn btn-primary' }, '✅ 確認並一鍵補登午休');
      btnOpenNoon.addEventListener('click', () => this.openNoonBackfillModal(np));
      noonBox.appendChild(btnOpenNoon);
      card.appendChild(noonBox);
    }

    const btnGrid = this._el('div', {
      style: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
        gap: '12px',
        marginBottom: '12px'
      }
    });

    const punchDefs = [
      { type: '上班', icon: '🟢', label: '上班打卡', stamped: today.clockIn, bg: '#16a34a', doneLock: true },
      { type: '開始午休', icon: '🍱', label: '開始午休', stamped: today.lunchStart, bg: '#0284c7', doneLock: true },
      { type: '結束午休', icon: '⚡', label: '結束午休', stamped: today.lunchEnd, bg: '#7c3aed', doneLock: true },
      { type: '下班', icon: '🌙', label: '下班打卡', stamped: today.clockOut, bg: '#ea580c', doneLock: false }
    ];

    punchDefs.forEach(def => {
      const isDone = Boolean(def.stamped);
      const isDisabled = this.state.punching || (def.doneLock && isDone);
      const btn = this._el('button', {
        type: 'button',
        disabled: isDisabled,
        style: {
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          gap: '6px', padding: '18px 12px', borderRadius: '12px', border: 'none',
          background: isDisabled ? '#e2e8f0' : def.bg,
          color: isDisabled ? '#475569' : '#ffffff',
          cursor: isDisabled ? 'not-allowed' : 'pointer',
          boxShadow: isDisabled ? 'none' : '0 4px 12px rgba(15, 23, 42, 0.14)',
          transition: 'transform 0.12s ease'
        }
      });
      btn.appendChild(this._el('span', { style: { fontSize: '20px', fontWeight: '700' } }, `${def.icon} ${def.label}`));
      btn.appendChild(this._el('span', {
        style: { fontSize: '13px', opacity: isDisabled ? '0.9' : '0.95' }
      }, isDone ? `已打卡：${def.stamped}${def.doneLock ? '' : '（可更新下班時間）'}` : '點擊立即打卡'));

      btn.addEventListener('click', () => this.handlePunch(def.type));
      btnGrid.appendChild(btn);
    });
    card.appendChild(btnGrid);

    const noteRow = this._el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } });
    noteRow.appendChild(this._el('input', {
      type: 'text',
      id: 'att-punch-note',
      className: 'input-ctrl flex-1',
      maxlength: '120',
      placeholder: '打卡備註（選填，例如：外出送貨、代班、門市支援...）'
    }));
    card.appendChild(noteRow);

    return card;
  },

  _buildFilterBar: function(data) {
    const card = this._el('div', { className: 'card', style: { marginBottom: '16px', padding: '14px 16px' } });
    const bar = this._el('div', {
      style: { display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', justifyContent: 'space-between' }
    });

    // === 一般人員介面：僅限按「月份」查詢本人近 3 個月完整每日明細 ===
    if (data.isAttendanceAdmin !== true) {
      const left = this._el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' } });
      left.appendChild(this._el('label', { style: { fontSize: '13px', fontWeight: '700', color: '#334155' } }, '查詢月份（本人近 3 個月）：'));

      const allowed = Array.isArray(data.allowedMonths) && data.allowedMonths.length > 0
        ? data.allowedMonths
        : [this.state.selectedMonth || this._localDateIso(new Date()).slice(0, 7)];

      const monthLabels = ['本月', '上個月', '前 2 個月'];
      const selMonth = this._el('select', { className: 'input-ctrl', id: 'att-personal-month-select' });
      allowed.forEach((ym, idx) => {
        const tag = monthLabels[idx] ? `（${monthLabels[idx]}）` : '';
        selMonth.appendChild(this._el('option', { value: ym }, `${ym}${tag}`));
      });
      selMonth.value = allowed.indexOf(this.state.selectedMonth) !== -1 ? this.state.selectedMonth : allowed[0];
      selMonth.addEventListener('change', () => {
        this.state.selectedMonth = selMonth.value;
        this.loadDashboard();
      });
      left.appendChild(selMonth);

      const btnQuery = this._el('button', { type: 'button', className: 'btn btn-primary' }, '🔍 查詢整月紀錄');
      btnQuery.addEventListener('click', () => {
        this.state.selectedMonth = selMonth.value;
        this.loadDashboard();
      });
      left.appendChild(btnQuery);
      bar.appendChild(left);

      const right = this._el('div');
      right.appendChild(this._el('span', {
        className: 'pill pill-new',
        style: { fontSize: '12px' }
      }, '🔒 個人最多查詢近 3 個月，整月每日列出（無打卡標示「無紀錄」）'));
      bar.appendChild(right);

      card.appendChild(bar);
      return card;
    }

    // === 老闆／會計／超級管理員介面：雙模式（指定單日全員 vs 指定日期區間＋指定人員） ===
    const left = this._el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' } });

    const modeWrap = this._el('div', { style: { display: 'inline-flex', gap: '4px', marginRight: '4px' } });
    const btnModeDay = this._el('button', {
      type: 'button',
      className: this.state.adminQueryMode === 'SINGLE_DAY' ? 'btn btn-primary btn-xs' : 'btn btn-outline btn-xs'
    }, '📅 指定單日（當天全員）');
    btnModeDay.addEventListener('click', () => {
      this.state.adminQueryMode = 'SINGLE_DAY';
      this.loadDashboard();
    });

    const btnModeRange = this._el('button', {
      type: 'button',
      className: this.state.adminQueryMode === 'RANGE' ? 'btn btn-primary btn-xs' : 'btn btn-outline btn-xs'
    }, '📆 指定區間／指定人員');
    btnModeRange.addEventListener('click', () => {
      this.state.adminQueryMode = 'RANGE';
      this.loadDashboard();
    });
    modeWrap.appendChild(btnModeDay);
    modeWrap.appendChild(btnModeRange);
    left.appendChild(modeWrap);

    if (this.state.adminQueryMode === 'SINGLE_DAY') {
      const inpDay = this._el('input', { type: 'date', className: 'input-ctrl', value: this.state.singleDate });
      inpDay.addEventListener('change', () => {
        this.state.singleDate = inpDay.value || this._localDateIso(new Date());
        this.loadDashboard();
      });
      left.appendChild(inpDay);

      const btnToday = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs' }, '今天全員');
      btnToday.addEventListener('click', () => {
        this.state.singleDate = this._localDateIso(this._getServerNow());
        this.state.employeeFilter = 'ALL';
        this.loadDashboard();
      });
      left.appendChild(btnToday);

      const btnYest = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs' }, '昨天全員');
      btnYest.addEventListener('click', () => {
        const y = new Date(this._getServerNow().getTime() - 86400000);
        this.state.singleDate = this._localDateIso(y);
        this.state.employeeFilter = 'ALL';
        this.loadDashboard();
      });
      left.appendChild(btnYest);
    } else {
      const inpStart = this._el('input', { type: 'date', className: 'input-ctrl', value: this.state.startDate });
      inpStart.addEventListener('change', () => { this.state.startDate = inpStart.value; });
      left.appendChild(inpStart);

      left.appendChild(this._el('span', { style: { color: '#64748b' } }, '～'));

      const inpEnd = this._el('input', { type: 'date', className: 'input-ctrl', value: this.state.endDate });
      inpEnd.addEventListener('change', () => { this.state.endDate = inpEnd.value; });
      left.appendChild(inpEnd);

      const makeQuickBtn = (label, calcFn) => {
        const b = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs' }, label);
        b.addEventListener('click', () => {
          const range = calcFn();
          this.state.startDate = range.start;
          this.state.endDate = range.end;
          this.loadDashboard();
        });
        return b;
      };

      left.appendChild(makeQuickBtn('本月', () => {
        const d = this._getServerNow();
        return {
          start: this._localDateIso(new Date(d.getFullYear(), d.getMonth(), 1)),
          end: this._localDateIso(new Date(d.getFullYear(), d.getMonth() + 1, 0))
        };
      }));
      left.appendChild(makeQuickBtn('上月', () => {
        const d = this._getServerNow();
        return {
          start: this._localDateIso(new Date(d.getFullYear(), d.getMonth() - 1, 1)),
          end: this._localDateIso(new Date(d.getFullYear(), d.getMonth(), 0))
        };
      }));
      left.appendChild(makeQuickBtn('近 7 天', () => {
        const d = this._getServerNow();
        const s = new Date(d.getTime() - 6 * 86400000);
        return { start: this._localDateIso(s), end: this._localDateIso(d) };
      }));
    }

    const selEmp = this._el('select', { className: 'input-ctrl' });
    selEmp.appendChild(this._el('option', { value: 'ALL' }, '全部管理員／員工'));
    (data.employeeOptions || []).forEach(name => {
      selEmp.appendChild(this._el('option', { value: name }, name));
    });
    selEmp.value = this.state.employeeFilter || 'ALL';
    selEmp.addEventListener('change', () => {
      this.state.employeeFilter = selEmp.value;
      this.loadDashboard();
    });
    left.appendChild(selEmp);

    const btnSearch = this._el('button', { type: 'button', className: 'btn btn-primary' }, '🔍 查詢出缺勤');
    btnSearch.addEventListener('click', () => this.loadDashboard());
    left.appendChild(btnSearch);
    bar.appendChild(left);

    const right = this._el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } });
    const btnInit = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs' }, '⚙️ 初始化出缺勤分頁');
    btnInit.addEventListener('click', () => this.handleInitSchema());
    right.appendChild(btnInit);
    bar.appendChild(right);

    card.appendChild(bar);
    return card;
  },

  _buildKpiGrid: function(data) {
    const s = data.summary || {};
    const grid = this._el('div', { className: 'kpi-grid', style: { marginBottom: '16px' } });

    const makeCard = (label, value, sub, borderAccent) => {
      const c = this._el('div', {
        className: 'kpi-card',
        style: borderAccent ? { borderLeft: `4px solid ${borderAccent}` } : {}
      });
      c.appendChild(this._el('div', { className: 'kpi-label' }, label));
      c.appendChild(this._el('div', { className: 'kpi-value', style: { fontSize: '22px' } }, value));
      if (sub) c.appendChild(this._el('div', { style: { fontSize: '12px', color: '#64748b', marginTop: '4px' } }, sub));
      return c;
    };

    grid.appendChild(makeCard(
      '區間出勤筆數 ／ 總實作工時',
      `${Number(s.totalWorkHours || 0)} 小時`,
      `共 ${Number(s.daysCount || 0)} 筆出勤紀錄`,
      '#2563eb'
    ));
    grid.appendChild(makeCard(
      '勞基法正常工時（每日 ≤ 8h）',
      `${Number(s.totalRegHours || 0)} 小時`,
      '已自動扣除午休時間',
      '#16a34a'
    ));
    grid.appendChild(makeCard(
      '勞基法加班級距統計',
      `前2h：${Number(s.totalOt1 || 0)}h`,
      `超過 2 小時（第 11h 起）：${Number(s.totalOt2 || 0)} 小時`,
      '#d97706'
    ));
    grid.appendChild(makeCard(
      '系統軌跡雙檢核燈號',
      `🟢 ${Number(s.greenCnt || 0)} ｜ 🟡 ${Number(s.yellowCnt || 0)} ｜ 🔴 ${Number(s.redCnt || 0)}`,
      '結合打卡、GPS 漂移與系統操作活躍度',
      '#7c3aed'
    ));

    return grid;
  },

  openNoonBackfillModal: function(promptInfo) {
    const existing = document.getElementById('att-noon-backfill-modal');
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

    const overlay = this._el('div', {
      id: 'att-noon-backfill-modal',
      className: 'modal-overlay active',
      style: { display: 'flex' }
    });
    const box = this._el('div', { className: 'modal-box', style: { maxWidth: '460px', width: '92%' } });

    const head = this._el('div', { className: 'modal-head' });
    head.appendChild(this._el('span', null, '🍱 午間智慧偵測：一鍵補登午休時間'));
    const btnClose = this._el('button', { type: 'button', className: 'btn btn-icon-close' }, '✕');
    btnClose.addEventListener('click', () => overlay.remove());
    head.appendChild(btnClose);
    box.appendChild(head);

    const body = this._el('div', { className: 'edit-modal-body', style: { padding: '18px' } });
    body.appendChild(this._el('p', { style: { fontSize: '13.5px', color: '#334155', lineHeight: '1.6', marginTop: '0' } },
      '請確認您今日實際午休的開始與結束時間。送出後系統會自動補寫午休紀錄並重新計算今日工時：'
    ));

    const grid = this._el('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginTop: '12px' } });
    const g1 = this._el('div');
    g1.appendChild(this._el('label', { className: 'field-label' }, '開始午休 (HH:MM)'));
    const inpS = this._el('input', { type: 'time', className: 'input-ctrl full-width', value: (promptInfo && promptInfo.suggestedStart) || '12:00' });
    g1.appendChild(inpS);
    grid.appendChild(g1);

    const g2 = this._el('div');
    g2.appendChild(this._el('label', { className: 'field-label' }, '結束午休 (HH:MM)'));
    const inpE = this._el('input', { type: 'time', className: 'input-ctrl full-width', value: (promptInfo && promptInfo.suggestedEnd) || '13:00' });
    g2.appendChild(inpE);
    grid.appendChild(g2);
    body.appendChild(grid);

    const errLine = this._el('div', { style: { color: '#b91c1c', fontSize: '13px', marginTop: '10px', display: 'none' } });
    body.appendChild(errLine);
    box.appendChild(body);

    const foot = this._el('div', { className: 'modal-foot', style: { justifyContent: 'flex-end', gap: '8px' } });
    const btnCancel = this._el('button', { type: 'button', className: 'btn btn-outline' }, '取消');
    btnCancel.addEventListener('click', () => overlay.remove());

    const btnSubmit = this._el('button', { type: 'button', className: 'btn btn-success' }, '✅ 確認補登午休');
    btnSubmit.addEventListener('click', async () => {
      errLine.style.display = 'none';
      btnSubmit.disabled = true;
      btnSubmit.textContent = '⏳ 寫入中...';
      try {
        const res = await AdminCore.apiPost('confirmNoonLunchBackfill', {
          lunchStart: inpS.value,
          lunchEnd: inpE.value
        });
        if (res.status !== 'success') {
          if (AdminCore.handleAuthFailure(res.message)) return;
          throw new Error(res.message || '午休補登失敗');
        }
        overlay.remove();
        this._setNotice(`✅ 已完成午休補登（${inpS.value}～${inpE.value}），工時已重新計算！`, 'success');
        await this.loadDashboard();
      } catch (err) {
        errLine.textContent = '❌ ' + err.message;
        errLine.style.display = 'block';
        btnSubmit.disabled = false;
        btnSubmit.textContent = '✅ 確認補登午休';
      }
    });

    foot.appendChild(btnCancel);
    foot.appendChild(btnSubmit);
    box.appendChild(foot);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  }
});
