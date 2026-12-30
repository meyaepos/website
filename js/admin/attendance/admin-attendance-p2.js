// 檔案路徑：GitHub / js/admin/attendance/admin-attendance-p2.js
/**
 * 模組 4B：出缺勤「每日明細」與獨立「統整面板」渲染（2026-12-30 時差修正＋雙面板分離版）
 *
 * 功能架構：
 * 1. 【個人面板每日明細】（`renderDailyDetailsSection`）：
 *    - 永遠只展開「登入者本人」所選月份 1 日～月底每一天（附星期標示），未打卡顯示「無紀錄」。
 * 2. 【統整面板】（`renderAdminSummarySection`，僅老闆／會計／超級管理員展開後顯示）：
 *    - `TODAY`（今日數據）：直接以平面表格呈現全員今日狀態，未打卡標示「無紀錄」並可一鍵「✏️ 補登」。
 *    - `WEEK`（本週數據）／`MONTH`（本月數據）／`CUSTOM`（指定週期數據，不限時長）：
 *      一律依「員工夥伴名稱」彙總並預設收合，點擊該夥伴列才展開每一天的詳細打卡資訊（每日明細）。
 * 3. 【事後補登／修正彈窗】（`openAdminEditModal`）：
 *    - 雙重驗證 `ATTENDANCE_EDIT_PIN`，永久保留原始時間紀錄並寫入稽核日誌。
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔 100% 純 DOM 建構（document.createElement ＋ textContent），零 innerHTML 徹底杜絕 XSS
 * 2. 個人面板不呈現管理操作與他人名單；「✏️ 修正／補登」僅在統整面板且後端確認 isAttendanceAdmin === true 時開放
 * 3. 修改密碼（PIN）採 type="password" 且絕不存入 localStorage / sessionStorage / 全域變數，送出或關閉即清空
 */
window.AdminAttendance = Object.assign(window.AdminAttendance || {}, {
  _lightFilter: 'ALL',

  _normalizeTimeForInput: function(val) {
    const s = String(val || '').trim();
    const m = s.match(/(\d{1,2}):(\d{2})/);
    if (!m) return '';
    return `${String(m[1]).padStart(2, '0')}:${String(m[2]).padStart(2, '0')}`;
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

  // ================= 1. 個人面板：本人整月每日明細 =================

  _buildPersonalMonthRows: function(data) {
    const rawRows = Array.isArray(data.dailyDetails) ? data.dailyDetails : [];
    const range = data.range || {};
    const startDate = String(range.startDate || '').slice(0, 10);
    const endDate = String(range.endDate || '').slice(0, 10);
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
  },

  renderDailyDetailsSection: function(container, data) {
    if (!container || !data) return;
    container.textContent = '';

    const allRows = this._buildPersonalMonthRows(data);
    const filtered = allRows.filter(r => {
      if (this._lightFilter === 'ALL') return true;
      if (this._lightFilter === 'NONE') return r._noRecord === true;
      if (r._noRecord === true) return false;
      return String(r['異常燈號'] || '').indexOf(this._lightFilter) !== -1;
    });

    const card = this._el('div', { className: 'card' });
    const head = this._el('div', {
      className: 'card-head',
      style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }
    });

    const range = data.range || {};
    const rangeLabel = (range.startDate && range.endDate)
      ? `${range.startDate} ～ ${range.endDate}`
      : '';

    const titleBox = this._el('div');
    const titleLine = this._el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } });
    titleLine.appendChild(this._el('h3', { style: { margin: '0' } },
      `📋 我的每日明細（${data.currentEmployee || ''}${rangeLabel ? ` ｜ ${rangeLabel}` : ''}）`
    ));
    titleLine.appendChild(this._el('span', { className: 'pill pill-ok' }, `顯示 ${filtered.length} / ${allRows.length} 天`));
    titleBox.appendChild(titleLine);
    titleBox.appendChild(this._el('p', { className: 'card-desc', style: { marginTop: '4px' } },
      '🟢 正常（系統操作 ≥5 次且最大間隔 ≤3h）｜ 🟡 注意（間隔 >3h、GPS 偏移或漏打上班卡）｜ 🔴 異常（操作 <5 次或僅打卡）｜ ⚪ 無紀錄'
    ));
    head.appendChild(titleBox);

    const tools = this._el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } });
    [
      { key: 'ALL', label: '全部' },
      { key: '🟢', label: '🟢 正常' },
      { key: '🟡', label: '🟡 注意' },
      { key: '🔴', label: '🔴 異常' },
      { key: 'NONE', label: '⚪ 無紀錄' }
    ].forEach(opt => {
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
    head.appendChild(tools);
    card.appendChild(head);

    card.appendChild(this._buildDailyTable(filtered, false, data));
    container.appendChild(card);
  },

  // ================= 2. 獨立統整面板：今日直接呈現 ／ 本週、本月、指定週期依員工收合 =================

  renderAdminSummarySection: function(container, adminSummary, fullData) {
    if (!container || !adminSummary || !fullData || fullData.isAttendanceAdmin !== true) return;
    container.textContent = '';

    const period = String(adminSummary.period || 'TODAY').toUpperCase();
    const range = adminSummary.range || {};
    const periodNameMap = {
      'TODAY': '今日數據',
      'WEEK': '本週數據（週一～週日）',
      'MONTH': '本月數據',
      'CUSTOM': '指定週期數據（不限時長）'
    };
    const rangeText = (range.startDate && range.endDate)
      ? (range.startDate === range.endDate ? range.startDate : `${range.startDate} ～ ${range.endDate}`)
      : '';

    const topBar = this._el('div', {
      style: {
        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
        flexWrap: 'wrap', gap: '8px', marginBottom: '12px'
      }
    });
    const infoLeft = this._el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } });
    infoLeft.appendChild(this._el('span', { style: { fontWeight: '700', fontSize: '14.5px', color: '#0f172a' } },
      `統計類別：${periodNameMap[period] || period}`
    ));
    if (rangeText) {
      infoLeft.appendChild(this._el('span', { className: 'pill pill-new' }, rangeText));
    }
    topBar.appendChild(infoLeft);

    const btnBackfill = this._el('button', { type: 'button', className: 'btn btn-warning btn-xs' }, '✏️ 補登缺漏日期');
    btnBackfill.addEventListener('click', () => this.openAdminEditModal(null, fullData));
    topBar.appendChild(btnBackfill);
    container.appendChild(topBar);

    // 統整 KPI 摘要
    const s = adminSummary.summary || {};
    const kpiGrid = this._el('div', { className: 'kpi-grid', style: { marginBottom: '14px' } });
    const makeKpi = (label, val, sub, color) => {
      const c = this._el('div', { className: 'kpi-card', style: { borderLeft: `4px solid ${color}` } });
      c.appendChild(this._el('div', { className: 'kpi-label' }, label));
      c.appendChild(this._el('div', { className: 'kpi-value', style: { fontSize: '20px' } }, val));
      if (sub) c.appendChild(this._el('div', { style: { fontSize: '12px', color: '#64748b', marginTop: '3px' } }, sub));
      return c;
    };
    kpiGrid.appendChild(makeKpi('全員總實作工時', `${Number(s.totalWorkHours || 0)} 小時`, `共 ${Number(s.daysCount || 0)} 筆出勤紀錄`, '#0f766e'));
    kpiGrid.appendChild(makeKpi('全員正常工時', `${Number(s.totalRegHours || 0)} 小時`, '每日 ≤ 8h（已扣午休）', '#16a34a'));
    kpiGrid.appendChild(makeKpi('全員加班級距', `前2h：${Number(s.totalOt1 || 0)}h`, `超過 2h：${Number(s.totalOt2 || 0)}h`, '#d97706'));
    kpiGrid.appendChild(makeKpi('全員雙檢核燈號', `🟢 ${Number(s.greenCnt || 0)} ｜ 🟡 ${Number(s.yellowCnt || 0)} ｜ 🔴 ${Number(s.redCnt || 0)}`, '異常筆數可展開該員工核對', '#7c3aed'));
    container.appendChild(kpiGrid);

    // 模式 A：今日數據 → 直接呈現全員明細
    if (period === 'TODAY') {
      const todayRows = Array.isArray(adminSummary.todayRows) ? adminSummary.todayRows : [];
      container.appendChild(this._buildDailyTable(todayRows, true, fullData));
      return;
    }

    // 模式 B：本週／本月／指定週期 → 依員工夥伴名稱統計收合，點擊展開該夥伴每日明細
    const groups = Array.isArray(adminSummary.staffGroups) ? adminSummary.staffGroups : [];
    if (groups.length === 0) {
      container.appendChild(this._el('div', {
        style: { padding: '20px', textAlign: 'center', color: '#64748b', fontSize: '13.5px' }
      }, '此統計週期目前無人員紀錄。'));
      return;
    }

    if (!this.state.expandedStaffMap) this.state.expandedStaffMap = {};
    const listWrap = this._el('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } });

    groups.forEach(g => {
      const emp = String(g.employeeName || '').trim();
      const isOpen = Boolean(this.state.expandedStaffMap[emp]);

      const acc = this._el('div', {
        style: {
          border: isOpen ? '1.5px solid #0f766e' : '1px solid #cbd5e1',
          borderRadius: '10px',
          overflow: 'hidden',
          background: '#ffffff'
        }
      });

      const headerBtn = this._el('button', {
        type: 'button',
        style: {
          width: '100%',
          border: 'none',
          background: isOpen ? '#f0fdfa' : '#f8fafc',
          padding: '12px 14px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '10px',
          cursor: 'pointer',
          textAlign: 'left'
        }
      });

      const left = this._el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } });
      left.appendChild(this._el('span', { style: { fontSize: '15px', fontWeight: '700', color: '#0f172a' } },
        `${isOpen ? '▾' : '▸'} 👤 ${emp}`
      ));
      left.appendChild(this._el('span', { className: 'pill pill-new' }, `出勤 ${Number(g.daysCount || 0)} 天`));
      headerBtn.appendChild(left);

      const right = this._el('div', {
        style: { display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', fontSize: '13px', color: '#334155' }
      });
      right.appendChild(this._el('span', { style: { fontWeight: '700', color: '#1e40af' } }, `實作 ${Number(g.totalWorkHours || 0)}h`));
      right.appendChild(this._el('span', null, `正常 ${Number(g.totalRegHours || 0)}h`));
      right.appendChild(this._el('span', null, `加班 ${Number(g.totalOt1 || 0)}h / ${Number(g.totalOt2 || 0)}h`));
      right.appendChild(this._el('span', null, `🟢${Number(g.greenCnt || 0)} 🟡${Number(g.yellowCnt || 0)} 🔴${Number(g.redCnt || 0)}`));
      right.appendChild(this._el('span', {
        style: { fontSize: '12px', color: '#0f766e', fontWeight: '700' }
      }, isOpen ? '點擊收合' : '點擊展開每日明細'));
      headerBtn.appendChild(right);

      headerBtn.addEventListener('click', () => {
        this.state.expandedStaffMap[emp] = !this.state.expandedStaffMap[emp];
        this.renderAdminSummarySection(container, adminSummary, fullData);
      });
      acc.appendChild(headerBtn);

      if (isOpen) {
        const body = this._el('div', { style: { padding: '8px 10px 10px 10px', borderTop: '1px solid #99f6e4' } });
        const recs = Array.isArray(g.dailyDetails) ? g.dailyDetails : [];
        if (recs.length === 0) {
          body.appendChild(this._el('div', {
            style: { padding: '16px', textAlign: 'center', color: '#64748b', fontSize: '13px' }
          }, `「${emp}」於此週期無打卡紀錄。`));
        } else {
          body.appendChild(this._buildDailyTable(recs, true, fullData));
        }
        acc.appendChild(body);
      }

      listWrap.appendChild(acc);
    });

    container.appendChild(listWrap);
  },

  // ================= 共用表格建構 =================

  _buildDailyTable: function(rows, showAdminActions, data) {
    const tableWrap = this._el('div', { className: 'table-wrap' });
    const table = this._el('table');
    const thead = this._el('thead');
    const headTr = this._el('tr');

    const cols = [
      '日期', '員工姓名', '上班 ／ 午休 ／ 下班', '勞基法工時（小時）',
      '系統操作軌跡', 'GPS 定位狀態', '雙檢核燈號', '備註與原始時間紀錄'
    ];
    if (showAdminActions) cols.push('管理操作');

    cols.forEach(c => headTr.appendChild(this._el('th', null, c)));
    thead.appendChild(headTr);
    table.appendChild(thead);

    const tbody = this._el('tbody');
    if (!Array.isArray(rows) || rows.length === 0) {
      const trEmpty = this._el('tr');
      const tdEmpty = this._el('td', {
        colspan: String(cols.length),
        className: 'empty-cell',
        style: { padding: '24px' }
      }, '目前條件下無符合的每日明細紀錄。');
      trEmpty.appendChild(tdEmpty);
      tbody.appendChild(trEmpty);
    } else {
      rows.forEach(row => {
        tbody.appendChild(row._noRecord === true
          ? this._buildNoRecordRow(row, showAdminActions, data)
          : this._buildDailyRow(row, showAdminActions, data)
        );
      });
    }

    table.appendChild(tbody);
    tableWrap.appendChild(table);
    return tableWrap;
  },

  _buildNoRecordRow: function(row, showAdminActions, data) {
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

    if (showAdminActions) {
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

  _buildDailyRow: function(row, showAdminActions, data) {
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
    tdHours.appendChild(this._el('div', { style: { fontWeight: '700', color: '#1e40af' } }, `實作 ${Number(row['實作工時'] || 0)}h`));
    tdHours.appendChild(this._el('div', { style: { fontSize: '12px', color: '#475569' } },
      `正常 ${Number(row['正常工時'] || 0)}h ｜ 前2h ${Number(row['加班前2小時'] || 0)}h ｜ 超2h ${Number(row['加班超過2小時'] || 0)}h`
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
    if (noteText) tdNote.appendChild(this._el('div', { style: { color: '#334155' } }, noteText));
    if (origText) {
      tdNote.appendChild(this._el('div', {
        style: { fontSize: '11.5px', color: '#64748b', marginTop: noteText ? '3px' : '0' }
      }, `原始紀錄：${origText}`));
    }
    if (!noteText && !origText) tdNote.textContent = '-';
    tr.appendChild(tdNote);

    if (showAdminActions) {
      const tdAct = this._el('td', { style: { whiteSpace: 'nowrap' } });
      const btnEdit = this._el('button', { type: 'button', className: 'btn btn-outline btn-xs' }, '✏️ 修正');
      btnEdit.addEventListener('click', () => this.openAdminEditModal(row, data));
      tdAct.appendChild(btnEdit);
      tr.appendChild(tdAct);
    }

    return tr;
  },

  // ================= 3. 老闆／會計專屬：事後補登／修正彈窗 =================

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
    let inpPin = null;
    const closeModal = () => {
      if (inpPin) inpPin.value = '';
      overlay.remove();
    };
    const btnX = this._el('button', { type: 'button', className: 'btn btn-icon-close' }, '✕');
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
    const empOpts = (data.adminSummary && Array.isArray(data.adminSummary.employeeOptions))
      ? data.adminSummary.employeeOptions
      : (Array.isArray(data.employeeOptions) ? data.employeeOptions : []);
    let empControl;
    if (isCreateMode && empOpts.length > 0) {
      empControl = this._el('select', { className: 'input-ctrl' });
      empOpts.forEach(name => empControl.appendChild(this._el('option', { value: name }, name)));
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
    inpPin = this._el('input', {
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
