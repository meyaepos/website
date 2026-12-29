// 檔案路徑：GitHub / js/admin/attendance/admin-attendance-p2.js
/**
 * 模組 4B：出缺勤「每日明細」清單（2026-12-29 升級版）
 * 新增功能：
 * 1. 個人查詢（整月模式）：自動將該月份 1 日～月底每一天完整展開（附星期標示），未打卡日期清楚顯示「無紀錄」
 * 2. 老闆／會計「指定單日（當天全員）」模式：自動列出所有啟用中管理員／員工，未打卡人員直接標示「無紀錄」並可一鍵「✏️ 補登」
 * 3. 老闆／會計「指定區間＋指定人員」模式（31 天內）：亦自動展開每日明細並標示「無紀錄」日期，核對出缺勤零死角
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔 100% 純 DOM 建構（document.createElement ＋ textContent），零 innerHTML 徹底杜絕 XSS
 * 2. 「✏️ 修正／補登」按鈕與彈窗僅於後端確認 isAttendanceAdmin === true 時呈現，送出強制驗證 ATTENDANCE_EDIT_PIN
 * 3. 修改密碼（PIN）採 type="password" 且絕不存入 localStorage / sessionStorage / 全域變數，送出或關閉彈窗即清空
 */
window.AdminAttendance = Object.assign(window.AdminAttendance || {}, {
  _lightFilter: 'ALL',

  _normalizeTimeForInput: function(val) {
    const s = String(val || '').trim();
    const m = s.match(/(\d{2}):(\d{2})/);
    return m ? `${m[1]}:${m[2]}` : '';
  },

  _weekdayLabel: function(dateIso) {
    const m = String(dateIso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return '';
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (isNaN(d.getTime())) return '';
    return ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
  },

  _enumerateDateRange: function(startIso, endIso, maxDays) {
    const sM = String(startIso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const eM = String(endIso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!sM || !eM) return [];
    const cur = new Date(Number(sM[1]), Number(sM[2]) - 1, Number(sM[3]));
    const end = new Date(Number(eM[1]), Number(eM[2]) - 1, Number(eM[3]));
    if (isNaN(cur.getTime()) || isNaN(end.getTime()) || cur > end) return [];
    const out = [];
    const limit = maxDays || 31;
    while (cur <= end && out.length < limit) {
      out.push(this._localDateIso(cur));
      cur.setDate(cur.getDate() + 1);
    }
    return out;
  },

  _buildDisplayRows: function(data) {
    const isAdmin = data.isAttendanceAdmin === true;
    const rawRows = Array.isArray(data.dailyDetails) ? data.dailyDetails : [];
    const range = data.range || {};
    const startDate = String(range.startDate || '').slice(0, 10);
    const endDate = String(range.endDate || '').slice(0, 10);

    // 情境 A：一般人員 → 強制展開該月份 1 日～月底每一天（無打卡顯示「無紀錄」）
    if (!isAdmin) {
      const days = this._enumerateDateRange(startDate, endDate, 31);
      const mapByDate = {};
      rawRows.forEach(r => {
        const d = String(r['日期'] || '').replace(/\//g, '-').slice(0, 10);
        if (d) mapByDate[d] = r;
      });
      return days.map(d => mapByDate[d] || {
        _noRecord: true,
        '日期': d,
        '員工姓名': data.currentEmployee || ''
      });
    }

    // 情境 B：老闆／會計「指定單日（當天全員）」→ 列出全部人員，未打卡者標示「無紀錄」
    if (startDate && startDate === endDate && (this.state.employeeFilter === 'ALL' || !this.state.employeeFilter)) {
      const mapByEmp = {};
      rawRows.forEach(r => {
        const emp = String(r['員工姓名'] || '').trim();
        if (emp) mapByEmp[emp] = r;
      });
      const staffList = Array.isArray(data.employeeOptions) && data.employeeOptions.length > 0
        ? data.employeeOptions
        : Object.keys(mapByEmp).sort();
      return staffList.map(emp => mapByEmp[emp] || {
        _noRecord: true,
        '日期': startDate,
        '員工姓名': emp
      });
    }

    // 情境 C：老闆／會計查詢「單一指定人員」且區間 ≤ 31 天 → 展開該區間每一天含「無紀錄」
    if (this.state.employeeFilter && this.state.employeeFilter !== 'ALL' && startDate && endDate) {
      const days = this._enumerateDateRange(startDate, endDate, 31);
      if (days.length > 0) {
        const sD = new Date(startDate);
        const eD = new Date(endDate);
        const diffDays = Math.round((eD - sD) / 86400000) + 1;
        if (diffDays <= 31) {
          const mapByDate = {};
          rawRows.forEach(r => {
            const d = String(r['日期'] || '').replace(/\//g, '-').slice(0, 10);
            if (d) mapByDate[d] = r;
          });
          return days.map(d => mapByDate[d] || {
            _noRecord: true,
            '日期': d,
            '員工姓名': this.state.employeeFilter
          });
        }
      }
    }

    // 情境 D：老闆／會計多日＋全部人員 → 顯示既有出勤紀錄
    return rawRows;
  },

  renderDailyDetailsSection: function(container, data) {
    if (!container || !data) return;
    container.textContent = '';

    const isAdmin = data.isAttendanceAdmin === true;
    const allRows = this._buildDisplayRows(data);
    const filtered = allRows.filter(r => {
      if (this._lightFilter === 'ALL') return true;
      if (this._lightFilter === 'NONE') return r._noRecord === true;
      if (r._noRecord === true) return false;
      const light = String(r['異常燈號'] || '');
      return light.indexOf(this._lightFilter) !== -1;
    });

    const card = this._el('div', { className: 'card' });

    const head = this._el('div', {
      className: 'card-head',
      style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }
    });

    const range = data.range || {};
    const rangeLabel = (range.startDate && range.endDate)
      ? (range.startDate === range.endDate ? range.startDate : `${range.startDate} ～ ${range.endDate}`)
      : '';

    const titleBox = this._el('div');
    const titleLine = this._el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } });
    titleLine.appendChild(this._el('h3', { style: { margin: '0' } },
      `📋 每日明細${rangeLabel ? `（${rangeLabel}）` : ''}`
    ));
    titleLine.appendChild(this._el('span', { className: 'pill pill-ok' }, `顯示 ${filtered.length} / ${allRows.length} 筆`));
    titleBox.appendChild(titleLine);
    titleBox.appendChild(this._el('p', { className: 'card-desc', style: { marginTop: '4px' } },
      '🟢 正常（系統操作 ≥5 次且最大間隔 ≤3h）｜ 🟡 注意（間隔 >3h、GPS 偏移或漏打上班卡）｜ 🔴 異常（操作 <5 次或僅打卡）｜ ⚪ 無紀錄'
    ));
    head.appendChild(titleBox);

    const tools = this._el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } });
    const lightOptions = [
      { key: 'ALL', label: '全部' },
      { key: '🟢', label: '🟢 正常' },
      { key: '🟡', label: '🟡 注意' },
      { key: '🔴', label: '🔴 異常' },
      { key: 'NONE', label: '⚪ 無紀錄' }
    ];
    lightOptions.forEach(opt => {
      const isAct = this._lightFilter === opt.key;
      const btn = this._el('button', {
        type: 'button',
        className: isAct ? 'btn btn-primary btn-xs' : 'btn btn-outline btn-xs'
      }, opt.label);
      btn.addEventListener('click', () => {
        this._lightFilter = opt.key;
        this.renderDailyDetailsSection(container, data);
      });
      tools.appendChild(btn);
    });

    if (isAdmin) {
      const btnBackfill = this._el('button', {
        type: 'button',
        className: 'btn btn-warning btn-xs',
        style: { marginLeft: '6px' }
      }, '✏️ 補登缺漏日期');
      btnBackfill.addEventListener('click', () => this.openAdminEditModal(null, data));
      tools.appendChild(btnBackfill);
    }

    head.appendChild(tools);
    card.appendChild(head);

    const tableWrap = this._el('div', { className: 'table-wrap' });
    const table = this._el('table');
    const thead = this._el('thead');
    const headTr = this._el('tr');

    const cols = [
      '日期', '員工姓名', '上班 ／ 午休 ／ 下班', '勞基法工時（小時）',
      '系統操作軌跡', 'GPS 定位狀態', '雙檢核燈號', '備註與原始時間紀錄'
    ];
    if (isAdmin) cols.push('管理操作');

    cols.forEach(c => headTr.appendChild(this._el('th', null, c)));
    thead.appendChild(headTr);
    table.appendChild(thead);

    const tbody = this._el('tbody');
    if (filtered.length === 0) {
      const trEmpty = this._el('tr');
      const tdEmpty = this._el('td', {
        colspan: String(cols.length),
        className: 'empty-cell',
        style: { padding: '24px' }
      }, '目前查詢條件下無符合的每日明細紀錄。');
      trEmpty.appendChild(tdEmpty);
      tbody.appendChild(trEmpty);
    } else {
      filtered.forEach(row => {
        tbody.appendChild(row._noRecord === true
          ? this._buildNoRecordRow(row, isAdmin, data)
          : this._buildDailyRow(row, isAdmin, data)
        );
      });
    }

    table.appendChild(tbody);
    tableWrap.appendChild(table);
    card.appendChild(tableWrap);
    container.appendChild(card);
  },

  _buildNoRecordRow: function(row, isAdmin, data) {
    const wk = this._weekdayLabel(row['日期']);
    const isWeekend = wk === '六' || wk === '日';
    const tr = this._el('tr', {
      style: { background: isWeekend ? '#f8fafc' : '#ffffff', color: '#94a3b8' }
    });

    const dateText = wk ? `${row['日期']}（${wk}）` : (row['日期'] || '-');
    tr.appendChild(this._el('td', {
      style: { fontWeight: '600', whiteSpace: 'nowrap', color: isWeekend ? '#64748b' : '#475569' }
    }, dateText));

    tr.appendChild(this._el('td', {
      style: { fontWeight: '600', whiteSpace: 'nowrap', color: '#475569' }
    }, row['員工姓名'] || '-'));

    const tdTime = this._el('td', { style: { whiteSpace: 'nowrap' } });
    tdTime.appendChild(this._el('span', {
      style: {
        display: 'inline-block', padding: '2px 10px', borderRadius: '999px',
        background: '#f1f5f9', color: '#64748b', fontSize: '12.5px', fontWeight: '600'
      }
    }, '無紀錄'));
    tr.appendChild(tdTime);

    tr.appendChild(this._el('td', { style: { fontSize: '12.5px' } }, '-'));
    tr.appendChild(this._el('td', { style: { fontSize: '12.5px' } }, '-'));
    tr.appendChild(this._el('td', { style: { fontSize: '12.5px' } }, '-'));

    const tdLight = this._el('td', { style: { whiteSpace: 'nowrap' } });
    tdLight.appendChild(this._el('span', {
      style: {
        display: 'inline-block', padding: '3px 10px', borderRadius: '999px',
        background: '#f1f5f9', color: '#64748b', border: '1px solid #e2e8f0',
        fontSize: '12px', fontWeight: '600'
      }
    }, '無紀錄'));
    tr.appendChild(tdLight);

    tr.appendChild(this._el('td', { style: { fontSize: '12.5px' } }, '-'));

    if (isAdmin) {
      const tdAct = this._el('td', { style: { whiteSpace: 'nowrap' } });
      const btnFill = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs' }, '✏️ 補登');
      btnFill.addEventListener('click', () => this.openAdminEditModal({
        _prefillOnly: true,
        '日期': row['日期'],
        '員工姓名': row['員工姓名'],
        '上班時間': '09:00',
        '午休開始': '12:00',
        '午休結束': '13:00',
        '下班時間': '18:00'
      }, data));
      tdAct.appendChild(btnFill);
      tr.appendChild(tdAct);
    }

    return tr;
  },

  _buildDailyRow: function(row, isAdmin, data) {
    const tr = this._el('tr');
    const wk = this._weekdayLabel(row['日期']);
    const dateText = wk ? `${row['日期']}（${wk}）` : (row['日期'] || '-');

    tr.appendChild(this._el('td', { style: { fontWeight: '600', whiteSpace: 'nowrap' } }, dateText));
    tr.appendChild(this._el('td', { style: { fontWeight: '600', whiteSpace: 'nowrap' } }, row['員工姓名'] || '-'));

    const tdTime = this._el('td', { style: { whiteSpace: 'nowrap', fontSize: '13px', lineHeight: '1.5' } });
    const inStr = row['上班時間'] || '--:--';
    const outStr = row['下班時間'] || '--:--';
    tdTime.appendChild(this._el('div', { style: { fontWeight: '600', color: '#0f172a' } }, `上 ${inStr} ➔ 下 ${outStr}`));
    const ls = row['午休開始'] || '';
    const le = row['午休結束'] || '';
    const lm = Number(row['午休分鐘'] || 0);
    const lunchText = (ls || le)
      ? `午休 ${ls || '--'}～${le || '--'}${lm > 0 ? `（${lm}分）` : ''}`
      : '未紀錄午休';
    tdTime.appendChild(this._el('div', { style: { fontSize: '12px', color: '#64748b' } }, lunchText));
    tr.appendChild(tdTime);

    const tdHours = this._el('td', { style: { whiteSpace: 'nowrap', fontSize: '13px', lineHeight: '1.5' } });
    const workH = Number(row['實作工時'] || 0);
    const regH = Number(row['正常工時'] || 0);
    const ot1 = Number(row['加班前2小時'] || 0);
    const ot2 = Number(row['加班超過2小時'] || 0);
    tdHours.appendChild(this._el('div', { style: { fontWeight: '700', color: '#1e40af' } }, `實作 ${workH}h`));
    tdHours.appendChild(this._el('div', { style: { fontSize: '12px', color: '#475569' } },
      `正常 ${regH}h ｜ 前2h ${ot1}h ｜ 超2h ${ot2}h`
    ));
    tr.appendChild(tdHours);

    const tdOps = this._el('td', { style: { whiteSpace: 'nowrap', fontSize: '13px' } });
    const opCnt = Number(row['系統操作次數'] || 0);
    const maxGap = Number(row['最大操作間隔(小時)'] || 0);
    tdOps.appendChild(this._el('div', { style: { fontWeight: '600' } }, `${opCnt} 次操作`));
    tdOps.appendChild(this._el('div', {
      style: { fontSize: '12px', color: maxGap > 3 ? '#b45309' : '#64748b' }
    }, `最大間隔 ${maxGap}h`));
    tr.appendChild(tdOps);

    const gpsText = String(row['GPS定位狀態'] || '未提供GPS');
    const isDrift = gpsText.indexOf('偏移異常') !== -1;
    const tdGps = this._el('td', { style: { fontSize: '12.5px' } });
    tdGps.appendChild(this._el('span', {
      style: {
        display: 'inline-block', padding: '2px 8px', borderRadius: '999px',
        background: isDrift ? '#fef2f2' : '#f1f5f9',
        color: isDrift ? '#b91c1c' : '#334155',
        fontWeight: isDrift ? '700' : '500'
      }
    }, gpsText));
    tr.appendChild(tdGps);

    const lightStr = String(row['異常燈號'] || '');
    const lightPalette = lightStr.indexOf('🔴') !== -1
      ? { bg: '#fef2f2', fg: '#b91c1c', bd: '#fecaca' }
      : lightStr.indexOf('🟡') !== -1
        ? { bg: '#fffbeb', fg: '#b45309', bd: '#fde68a' }
        : { bg: '#f0fdf4', fg: '#15803d', bd: '#bbf7d0' };
    const tdLight = this._el('td', { style: { whiteSpace: 'nowrap' } });
    tdLight.appendChild(this._el('span', {
      style: {
        display: 'inline-block', padding: '3px 10px', borderRadius: '999px',
        background: lightPalette.bg, color: lightPalette.fg, border: `1px solid ${lightPalette.bd}`,
        fontSize: '12.5px', fontWeight: '700'
      }
    }, lightStr || '🟢 正常'));
    tr.appendChild(tdLight);

    const tdNote = this._el('td', { style: { fontSize: '12.5px', maxWidth: '240px', lineHeight: '1.5' } });
    const noteText = String(row['備註'] || '').trim();
    const origText = String(row['原始時間紀錄'] || '').trim();
    if (noteText) {
      tdNote.appendChild(this._el('div', { style: { color: '#334155' } }, noteText));
    }
    if (origText) {
      tdNote.appendChild(this._el('div', {
        style: { fontSize: '11.5px', color: '#64748b', marginTop: noteText ? '3px' : '0' }
      }, `原始紀錄：${origText}`));
    }
    if (!noteText && !origText) {
      tdNote.textContent = '-';
    }
    tr.appendChild(tdNote);

    if (isAdmin) {
      const tdAct = this._el('td', { style: { whiteSpace: 'nowrap' } });
      const btnEdit = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs' }, '✏️ 修正');
      btnEdit.addEventListener('click', () => this.openAdminEditModal(row, data));
      tdAct.appendChild(btnEdit);
      tr.appendChild(tdAct);
    }

    return tr;
  },

  openAdminEditModal: function(row, data) {
    if (!data || data.isAttendanceAdmin !== true) {
      alert('權限不足：僅限具備「出缺勤管理權限」（老闆／會計）之帳號可事後修正。');
      return;
    }

    const existing = document.getElementById('att-admin-edit-modal');
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

    const isCreateMode = !row || row._prefillOnly === true;
    const todayIso = this._localDateIso(new Date());

    const overlay = this._el('div', {
      id: 'att-admin-edit-modal',
      className: 'modal-overlay active',
      style: { display: 'flex' }
    });
    const box = this._el('div', { className: 'modal-box', style: { maxWidth: '560px', width: '94%' } });

    const head = this._el('div', { className: 'modal-head' });
    head.appendChild(this._el('span', null,
      isCreateMode ? '✏️ 事後補登缺漏出缺勤（老闆／會計雙重驗證）' : '✏️ 事後修正出缺勤紀錄（老闆／會計雙重驗證）'
    ));
    const btnX = this._el('button', { type: 'button', className: 'btn btn-icon-close' }, '✕');
    const closeModal = () => {
      if (inpPin) inpPin.value = '';
      overlay.remove();
    };
    btnX.addEventListener('click', closeModal);
    head.appendChild(btnX);
    box.appendChild(head);

    const body = this._el('div', { className: 'edit-modal-body', style: { padding: '18px' } });

    body.appendChild(this._el('div', {
      style: {
        background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b',
        padding: '10px 12px', borderRadius: '8px', fontSize: '12.5px', lineHeight: '1.6', marginBottom: '14px'
      }
    }, '🛡️ 稽核留痕保護：系統將永久保留「原始時間紀錄」不予覆蓋，並將本次修改前後摘要、修改人員與原因寫入「出缺勤修改稽核日誌」。'));

    const grid = this._el('div', { className: 'edit-fields-grid' });

    const fDate = this._el('div', { className: 'edit-field-item' });
    fDate.appendChild(this._el('label', null, '出缺勤日期 *'));
    const inpDate = this._el('input', {
      type: 'date',
      className: 'input-ctrl',
      value: row && row['日期'] ? String(row['日期']).replace(/\//g, '-').slice(0, 10) : todayIso
    });
    if (row && !row._prefillOnly) inpDate.readOnly = true;
    fDate.appendChild(inpDate);
    grid.appendChild(fDate);

    const fEmp = this._el('div', { className: 'edit-field-item' });
    fEmp.appendChild(this._el('label', null, '員工姓名 *'));
    let empControl;
    if (isCreateMode && Array.isArray(data.employeeOptions) && data.employeeOptions.length > 0) {
      empControl = this._el('select', { className: 'input-ctrl' });
      data.employeeOptions.forEach(name => {
        empControl.appendChild(this._el('option', { value: name }, name));
      });
      if (row && row['員工姓名']) empControl.value = String(row['員工姓名']);
    } else {
      empControl = this._el('input', {
        type: 'text',
        className: 'input-ctrl',
        value: row && row['員工姓名'] ? String(row['員工姓名']) : ''
      });
      if (row && !row._prefillOnly) empControl.readOnly = true;
    }
    fEmp.appendChild(empControl);
    grid.appendChild(fEmp);

    const makeTimeField = (label, initVal) => {
      const wrap = this._el('div', { className: 'edit-field-item' });
      wrap.appendChild(this._el('label', null, label));
      const inp = this._el('input', { type: 'time', className: 'input-ctrl', value: this._normalizeTimeForInput(initVal) });
      wrap.appendChild(inp);
      grid.appendChild(wrap);
      return inp;
    };

    const inpIn = makeTimeField('上班時間 (HH:MM)', row ? row['上班時間'] : '09:00');
    const inpOut = makeTimeField('下班時間 (HH:MM)', row ? row['下班時間'] : '18:00');
    const inpLs = makeTimeField('午休開始 (HH:MM)', row ? row['午休開始'] : '12:00');
    const inpLe = makeTimeField('午休結束 (HH:MM)', row ? row['午休結束'] : '13:00');

    const fReason = this._el('div', { className: 'edit-field-item full-span' });
    fReason.appendChild(this._el('label', null, '事後修正／補登原因 *（必填，寫入稽核日誌）'));
    const inpReason = this._el('input', {
      type: 'text',
      className: 'input-ctrl',
      maxlength: '200',
      placeholder: '例如：員工忘記打下班卡，經核對門市監視器與關帳時間確認為 18:15'
    });
    fReason.appendChild(inpReason);
    grid.appendChild(fReason);

    const fPin = this._el('div', { className: 'edit-field-item full-span' });
    fPin.appendChild(this._el('label', null, '🔐 出缺勤事後修改密碼（PIN）*'));
    const inpPin = this._el('input', {
      type: 'password',
      className: 'input-ctrl',
      autocomplete: 'off',
      placeholder: '請輸入於 GAS 指令碼屬性設定之 ATTENDANCE_EDIT_PIN'
    });
    fPin.appendChild(inpPin);
    grid.appendChild(fPin);

    body.appendChild(grid);

    const errMsg = this._el('div', {
      style: { color: '#b91c1c', fontSize: '13px', fontWeight: '600', marginTop: '10px', display: 'none' }
    });
    body.appendChild(errMsg);
    box.appendChild(body);

    const foot = this._el('div', { className: 'modal-foot', style: { justifyContent: 'flex-end', gap: '8px' } });
    const btnCancel = this._el('button', { type: 'button', className: 'btn btn-outline' }, '取消');
    btnCancel.addEventListener('click', closeModal);

    const btnSave = this._el('button', { type: 'button', className: 'btn btn-danger' }, '🔒 驗證 PIN 並寫入修正');
    btnSave.addEventListener('click', async () => {
      errMsg.style.display = 'none';
      const targetDate = String(inpDate.value || '').trim();
      const targetEmp = String(empControl.value || '').trim();
      const reason = String(inpReason.value || '').trim();
      const pinVal = String(inpPin.value || '').trim();

      if (!targetDate || !targetEmp) {
        errMsg.textContent = '❌ 請填寫完整的日期與員工姓名';
        errMsg.style.display = 'block';
        return;
      }
      if (!reason) {
        errMsg.textContent = '❌ 請填寫事後修正／補登原因（供稽核留存）';
        errMsg.style.display = 'block';
        return;
      }
      if (!pinVal) {
        errMsg.textContent = '❌ 請輸入出缺勤事後修改密碼（PIN）';
        errMsg.style.display = 'block';
        return;
      }

      btnSave.disabled = true;
      btnSave.textContent = '⏳ 驗證並寫入稽核中...';

      try {
        const res = await AdminCore.apiPost('adminEditAttendanceRecord', {
          date: targetDate,
          employeeName: targetEmp,
          clockIn: inpIn.value || '',
          lunchStart: inpLs.value || '',
          lunchEnd: inpLe.value || '',
          clockOut: inpOut.value || '',
          reason: reason,
          editPin: pinVal
        });
        inpPin.value = '';
        if (res.status !== 'success') {
          if (AdminCore.handleAuthFailure(res.message)) return;
          throw new Error(res.message || '事後修正失敗');
        }
        overlay.remove();
        this._setNotice(`✅ 已完成「${targetEmp}（${targetDate}）」出缺勤修正並寫入稽核日誌！`, 'success');
        await this.loadDashboard();
      } catch (err) {
        errMsg.textContent = '❌ ' + err.message;
        errMsg.style.display = 'block';
        btnSave.disabled = false;
        btnSave.textContent = '🔒 驗證 PIN 並寫入修正';
      }
    });

    foot.appendChild(btnCancel);
    foot.appendChild(btnSave);
    box.appendChild(foot);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  }
});
