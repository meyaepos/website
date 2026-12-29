// 檔案路徑：GitHub / js/admin/attendance/admin-attendance.js
/**
 * 檔案路徑：GitHub / js/admin/attendance/admin-attendance.js
 * 模組 4A：出缺勤打卡與雙檢核系統主介面（即時伺服器時鐘、四大打卡按鈕、被動 GPS 定位、午間智慧補登與勞基法工時 KPI）
 * 搭配子模組：GitHub / js/admin/attendance/admin-attendance-p2.js（每日明細清單與老闆／會計雙重驗證事後修正彈窗）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔 100% 純 DOM 建構（document.createElement ＋ textContent），嚴禁任何 innerHTML 拼接防範 XSS
 * 2. 打卡時間一律以後端 GAS 伺服器台灣時間為準，前端即時時鐘僅作視覺輔助
 * 3. 一般人員僅能檢視個人資料，員工篩選器僅於後端確認 isAttendanceAdmin === true 時顯示
 * 4. 不綁定 IP、不強制地理圍欄鎖死；GPS 授權遭拒或逾時仍允許順利打卡，僅被動記錄狀態供查核
 */
window.AdminAttendance = Object.assign(window.AdminAttendance || {}, {
  state: {
    initialized: false,
    loading: false,
    punching: false,
    startDate: '',
    endDate: '',
    employeeFilter: 'ALL',
    dashboard: null,
    serverOffsetMs: 0,
    clockTimer: null,
    lastNotice: '',
    lastNoticeType: 'info'
  },

  init: function() {
    if (this.state.initialized) return;
    this.state.initialized = true;

    const today = this._localDateIso(new Date());
    this.state.startDate = today.slice(0, 8) + '01';
    this.state.endDate = today;

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-attendance', () => this.onActivate());
    }
  },

  onActivate: function() {
    this._startClockTicker();
    this.loadDashboard();
  },

  _localDateIso: function(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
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
      const now = new Date(Date.now() + this.state.serverOffsetMs);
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
      const res = await AdminCore.apiPost('getAttendanceDashboard', {
        startDate: this.state.startDate,
        endDate: this.state.endDate,
        employeeName: this.state.employeeFilter || 'ALL'
      });
      if (res.status !== 'success') {
        if (AdminCore.handleAuthFailure(res.message)) return;
        throw new Error(res.message || '載入出缺勤資料失敗');
      }
      this.state.dashboard = res.data || {};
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

    // 1. 今日快速打卡與雙檢核狀態卡
    root.appendChild(this._buildPunchCard(data));

    // 2. 查詢區間與篩選列
    root.appendChild(this._buildFilterBar(data));

    // 3. 勞基法工時與三色燈號 KPI 卡片
    root.appendChild(this._buildKpiGrid(data));

    // 4. 每日明細清單掛載區（由 admin-attendance-p2.js 渲染）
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

    // 標頭列：員工身分 ＋ 伺服器即時時鐘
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
      `目前登入：${data.currentEmployee || '-'} ｜ 今日系統操作軌跡：${Number(today.opCount || 0)} 筆 ｜ 不鎖 IP、不鎖地理圍欄，僅被動記錄位置`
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

    // 動作回報訊息列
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

    // 忘記上班打卡警告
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

    // 午間智慧閒置偵測：下午復工一鍵補登午休提醒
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

    // 4 顆平板友善打卡大按鈕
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

    // 選填打卡備註列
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
    const bar = this._el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', justifyContent: 'space-between' } });

    const left = this._el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' } });
    left.appendChild(this._el('label', { style: { fontSize: '13px', fontWeight: '600', color: '#334155' } }, '查詢區間：'));

    const inpStart = this._el('input', { type: 'date', className: 'input-ctrl', value: this.state.startDate });
    inpStart.addEventListener('change', () => { this.state.startDate = inpStart.value; });
    left.appendChild(inpStart);

    left.appendChild(this._el('span', { style: { color: '#64748b' } }, '～'));

    const inpEnd = this._el('input', { type: 'date', className: 'input-ctrl', value: this.state.endDate });
    inpEnd.addEventListener('change', () => { this.state.endDate = inpEnd.value; });
    left.appendChild(inpEnd);

    // 快捷區間按鈕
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
      const d = new Date();
      return { start: this._localDateIso(new Date(d.getFullYear(), d.getMonth(), 1)), end: this._localDateIso(d) };
    }));
    left.appendChild(makeQuickBtn('上月', () => {
      const d = new Date();
      return {
        start: this._localDateIso(new Date(d.getFullYear(), d.getMonth() - 1, 1)),
        end: this._localDateIso(new Date(d.getFullYear(), d.getMonth(), 0))
      };
    }));
    left.appendChild(makeQuickBtn('近 7 天', () => {
      const d = new Date();
      const s = new Date(d.getTime() - 6 * 86400000);
      return { start: this._localDateIso(s), end: this._localDateIso(d) };
    }));

    // 員工篩選器：僅老闆／會計（isAttendanceAdmin）可切換全部員工
    if (data.isAttendanceAdmin === true) {
      const selEmp = this._el('select', { className: 'input-ctrl' });
      const optAll = this._el('option', { value: 'ALL' }, '全部員工');
      selEmp.appendChild(optAll);
      (data.employeeOptions || []).forEach(name => {
        const opt = this._el('option', { value: name }, name);
        selEmp.appendChild(opt);
      });
      selEmp.value = this.state.employeeFilter || 'ALL';
      selEmp.addEventListener('change', () => {
        this.state.employeeFilter = selEmp.value;
        this.loadDashboard();
      });
      left.appendChild(selEmp);
    }

    const btnSearch = this._el('button', { type: 'button', className: 'btn btn-primary' }, '🔍 查詢出缺勤');
    btnSearch.addEventListener('click', () => this.loadDashboard());
    left.appendChild(btnSearch);
    bar.appendChild(left);

    const right = this._el('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } });
    if (data.isAttendanceAdmin === true || (window.AdminCore && AdminCore.hasPermission('website'))) {
      const btnInit = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs' }, '⚙️ 初始化出缺勤分頁');
      btnInit.addEventListener('click', () => this.handleInitSchema());
      right.appendChild(btnInit);
    }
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
