// 檔案路徑：GitHub / js/admin/attendance/admin-attendance-p2.js
/**
 * 檔案路徑：GitHub / js/admin/attendance/admin-attendance-p2.js
 * 模組 4B：出缺勤「每日明細」清單、異常燈號篩選與老闆／會計專屬雙重驗證事後修正彈窗
 * 搭配主模組：GitHub / js/admin/attendance/admin-attendance.js
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔 100% 純 DOM 建構（document.createElement ＋ textContent），零 innerHTML 徹底杜絕 XSS
 * 2. 「✏️ 修正／補登」按鈕與彈窗僅於後端確認 isAttendanceAdmin === true 時呈現，且送出時必須輸入 GAS 指令碼屬性設定之 ATTENDANCE_EDIT_PIN
 * 3. 修改密碼（PIN）採 type="password" 且絕不存入 localStorage / sessionStorage / 全域變數，送出或關閉彈窗即清空
 * 4. 完整呈現「原始時間紀錄」，確保任何事後修正皆有完整稽核留痕、不可抹除原始打卡紀錄
 */
window.AdminAttendance = Object.assign(window.AdminAttendance || {}, {
  _lightFilter: 'ALL',

  _normalizeTimeForInput: function(val) {
    const s = String(val || '').trim();
    const m = s.match(/(\d{2}):(\d{2})/);
    return m ? `${m[1]}:${m[2]}` : '';
  },

  renderDailyDetailsSection: function(container, data) {
    if (!container || !data) return;
    container.textContent = '';

    const isAdmin = data.isAttendanceAdmin === true;
    const allRows = Array.isArray(data.dailyDetails) ? data.dailyDetails : [];
    const filtered = allRows.filter(r => {
      if (this._lightFilter === 'ALL') return true;
      const light = String(r['異常燈號'] || '');
      return light.indexOf(this._lightFilter) !== -1;
    });

    const card = this._el('div', { className: 'card' });

    // 卡片標頭：每日明細 ＋ 燈號快速篩選 ＋ 管理員補登按鈕
    const head = this._el('div', {
      className: 'card-head',
      style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }
    });

    const titleBox = this._el('div');
    const titleLine = this._el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } });
    titleLine.appendChild(this._el('h3', { style: { margin: '0' } }, '📋 每日明細'));
    titleLine.appendChild(this._el('span', { className: 'pill pill-ok' }, `顯示 ${filtered.length} / ${allRows.length} 筆`));
    titleBox.appendChild(titleLine);
    titleBox.appendChild(this._el('p', { className: 'card-desc', style: { marginTop: '4px' } },
      '🟢 正常（系統操作 ≥5 次且最大間隔 ≤3h）｜ 🟡 注意（間隔 >3h、GPS 偏移或漏打上班卡）｜ 🔴 異常（系統操作 <5 次或僅有打卡）'
    ));
    head.appendChild(titleBox);

    const tools = this._el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } });
    const lightOptions = [
      { key: 'ALL', label: '全部' },
      { key: '🟢', label: '🟢 正常' },
      { key: '🟡', label: '🟡 注意' },
      { key: '🔴', label: '🔴 異常' }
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

    // 每日明細表格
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
      }, '目前查詢區間內無符合條件的每日明細紀錄。');
      trEmpty.appendChild(tdEmpty);
      tbody.appendChild(trEmpty);
    } else {
      filtered.forEach(row => {
        tbody.appendChild(this._buildDailyRow(row, isAdmin, data));
      });
    }

    table.appendChild(tbody);
    tableWrap.appendChild(table);
    card.appendChild(tableWrap);
    container.appendChild(card);
  },

  _buildDailyRow: function(row, isAdmin, data) {
    const tr = this._el('tr');

    // 1. 日期
    tr.appendChild(this._el('td', { style: { fontWeight: '600', whiteSpace: 'nowrap' } }, row['日期'] || '-'));

    // 2. 員工姓名
    tr.appendChild(this._el('td', { style: { fontWeight: '600', whiteSpace: 'nowrap' } }, row['員工姓名'] || '-'));

    // 3. 上班 / 午休 / 下班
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

    // 4. 勞基法工時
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

    // 5. 系統操作軌跡
    const tdOps = this._el('td', { style: { whiteSpace: 'nowrap', fontSize: '13px' } });
    const opCnt = Number(row['系統操作次數'] || 0);
    const maxGap = Number(row['最大操作間隔(小時)'] || 0);
    tdOps.appendChild(this._el('div', { style: { fontWeight: '600' } }, `${opCnt} 次操作`));
    tdOps.appendChild(this._el('div', {
      style: { fontSize: '12px', color: maxGap > 3 ? '#b45309' : '#64748b' }
    }, `最大間隔 ${maxGap}h`));
    tr.appendChild(tdOps);

    // 6. GPS 定位狀態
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

    // 7. 雙檢核燈號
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

    // 8. 備註與原始時間紀錄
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

    // 9. 管理操作（嚴格僅限老闆／會計）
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

    const isCreateMode = !row;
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

    // 資安與稽核留痕警示框
    body.appendChild(this._el('div', {
      style: {
        background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b',
        padding: '10px 12px', borderRadius: '8px', fontSize: '12.5px', lineHeight: '1.6', marginBottom: '14px'
      }
    }, '🛡️ 稽核留痕保護：系統將永久保留「原始時間紀錄」不予覆蓋，並將本次修改前後摘要、修改人員與原因寫入「出缺勤修改稽核日誌」。'));

    const grid = this._el('div', { className: 'edit-fields-grid' });

    // 日期
    const fDate = this._el('div', { className: 'edit-field-item' });
    fDate.appendChild(this._el('label', null, '出缺勤日期 *'));
    const inpDate = this._el('input', {
      type: 'date',
      className: 'input-ctrl',
      value: isCreateMode ? todayIso : String(row['日期'] || todayIso).replace(/\//g, '-').slice(0, 10)
    });
    if (!isCreateMode) inpDate.readOnly = true;
    fDate.appendChild(inpDate);
    grid.appendChild(fDate);

    // 員工姓名
    const fEmp = this._el('div', { className: 'edit-field-item' });
    fEmp.appendChild(this._el('label', null, '員工姓名 *'));
    let empControl;
    if (isCreateMode && Array.isArray(data.employeeOptions) && data.employeeOptions.length > 0) {
      empControl = this._el('select', { className: 'input-ctrl' });
      data.employeeOptions.forEach(name => {
        empControl.appendChild(this._el('option', { value: name }, name));
      });
    } else {
      empControl = this._el('input', {
        type: 'text',
        className: 'input-ctrl',
        value: isCreateMode ? '' : String(row['員工姓名'] || '')
      });
      if (!isCreateMode) empControl.readOnly = true;
    }
    fEmp.appendChild(empControl);
    grid.appendChild(fEmp);

    // 四個時間欄位
    const makeTimeField = (label, initVal) => {
      const wrap = this._el('div', { className: 'edit-field-item' });
      wrap.appendChild(this._el('label', null, label));
      const inp = this._el('input', { type: 'time', className: 'input-ctrl', value: this._normalizeTimeForInput(initVal) });
      wrap.appendChild(inp);
      grid.appendChild(wrap);
      return inp;
    };

    const inpIn = makeTimeField('上班時間 (HH:MM)', isCreateMode ? '09:00' : row['上班時間']);
    const inpOut = makeTimeField('下班時間 (HH:MM)', isCreateMode ? '18:00' : row['下班時間']);
    const inpLs = makeTimeField('午休開始 (HH:MM)', isCreateMode ? '12:00' : row['午休開始']);
    const inpLe = makeTimeField('午休結束 (HH:MM)', isCreateMode ? '13:00' : row['午休結束']);

    // 修正原因（必填）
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

    // 出缺勤修改密碼（PIN，必填）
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
