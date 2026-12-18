/**
 * 檔案路徑：/js/admin/admin-staff-auth.js
 * 進階管理員專區（超級管理員限定）：內部人員 LINE 申請審核、五大模組授權與取消資格管理
 *
 * 內建第一階段基礎資安防護：
 * 1. 所有寫入操作一律走 AdminCore.apiPost，後端強制二次驗證超級管理員權限
 * 2. 全畫面採用 DOM API 與 textContent 渲染，零未跳脫 innerHTML（杜絕 XSS）
 * 3. 取消資格（停用）即時觸發後端撤銷快取，並由後端防鎖死保護最後一位超級管理員
 * 4. 內建獨立 DOMContentLoaded 保底掛載與重試按鈕，徹底解決切頁卡在「載入模組中...」問題
 */
window.AdminStaffAuth = {
  initialized: false,
  isLoading: false,
  items: [],
  summary: null,

  init: function() {
    if (this.initialized) return;
    this.initialized = true;

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-staff-auth', () => this.load());
    }

    // 雙重保底：直接監聽側邊欄按鈕點擊，避免載入時序差異造成未觸發
    const navItem = document.querySelector('.nav-item[data-tab="tab-staff-auth"]');
    if (navItem) {
      navItem.addEventListener('click', () => {
        setTimeout(() => {
          const panel = document.getElementById('tab-staff-auth');
          if (panel && panel.classList.contains('active') && !this.isLoading) {
            this.load();
          }
        }, 40);
      });
    }

    // 若載入完成當下已停留在「內部人員權限管理」分頁，立即自動載入
    const activePanel = document.getElementById('tab-staff-auth');
    if (activePanel && activePanel.classList.contains('active')) {
      setTimeout(() => this.load(), 60);
    }
  },

  load: async function() {
    const root = document.getElementById('staff-auth-root');
    if (!root || this.isLoading) return;
    this.isLoading = true;

    root.textContent = '';
    const loading = document.createElement('p');
    loading.style.cssText = 'color:#64748b; padding:18px 0;';
    loading.textContent = '⏳ 正在載入內部人員權限名單與申請紀錄...';
    root.appendChild(loading);

    try {
      const json = await AdminCore.apiPost('getStaffAuthList', {});
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message || '載入人員名單失敗');
      }
      const data = json.data || {};
      this.items = Array.isArray(data.items) ? data.items : [];
      this.summary = data.summary || {};

      // 同步更新側邊欄待審核紅點
      const pendingCnt = this.items.filter(x => x.status === '待審核').length;
      const staffBadge = document.getElementById('nav-staff-app-badge');
      if (staffBadge) {
        staffBadge.textContent = String(pendingCnt);
        staffBadge.style.display = pendingCnt > 0 ? 'inline-block' : 'none';
      }
      this.render();
    } catch (err) {
      root.textContent = '';
      const errWrap = document.createElement('div');
      errWrap.style.cssText = 'padding:16px; background:#fee2e2; border:1px solid #fecaca; border-radius:8px; color:#b91c1c;';
      const errP = document.createElement('p');
      errP.style.margin = '0 0 10px';
      errP.textContent = '❌ 載入內部人員權限名單失敗：' + (err && err.message ? err.message : '未知錯誤');
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'btn btn-outline';
      retryBtn.textContent = '🔄 重新載入';
      retryBtn.addEventListener('click', () => this.load());
      errWrap.appendChild(errP);
      errWrap.appendChild(retryBtn);
      root.appendChild(errWrap);
    } finally {
      this.isLoading = false;
    }
  },

  _el: function(tag, attrs, text) {
    const node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(k => {
        if (k === 'style') node.style.cssText = attrs[k];
        else if (k === 'className') node.className = attrs[k];
        else node.setAttribute(k, attrs[k]);
      });
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  },

  render: function() {
    const root = document.getElementById('staff-auth-root');
    if (!root) return;
    root.textContent = '';

    const sum = this.summary || {};

    // 1. 頂部工具列與狀態摘要
    const headerBar = this._el('div', {
      style: 'display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px; margin-bottom:16px;'
    });
    const titleWrap = this._el('div');
    titleWrap.appendChild(this._el('h3', { style: 'margin:0 0 4px;' }, '🛡️ 內部人員 LINE 權限與審核管理（超級管理員限定）'));
    const subText = `目前狀態：共 ${sum.total || 0} 筆（待審核 ${sum.pending || 0}｜啟用 ${sum.active || 0}｜停用 ${sum.disabled || 0}）｜LINE 2FA：${sum.requireLine2fa ? '🔒 已開啟' : '🔓 待機中'}`;
    titleWrap.appendChild(this._el('div', { style: 'font-size:12.5px; color:#64748b;' }, subText));
    headerBar.appendChild(titleWrap);

    const actionsWrap = this._el('div', { style: 'display:flex; gap:8px; flex-wrap:wrap;' });
    const btnRefresh = this._el('button', { type: 'button', className: 'btn btn-outline' }, '🔄 重新整理');
    btnRefresh.addEventListener('click', () => this.load());
    actionsWrap.appendChild(btnRefresh);

    if (sum.staffLiffId) {
      const btnCopyLiff = this._el('button', { type: 'button', className: 'btn btn-outline' }, '📋 複製員工申請／驗證 LIFF 網址');
      btnCopyLiff.addEventListener('click', () => {
        const url = `https://liff.line.me/${sum.staffLiffId}`;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(() => alert('✅ 已複製內部人員 LIFF 網址：\n' + url));
        } else {
          window.prompt('請複製內部人員 LIFF 網址：', url);
        }
      });
      actionsWrap.appendChild(btnCopyLiff);
    }
    headerBar.appendChild(actionsWrap);
    root.appendChild(headerBar);

    // 2. 待審核申請區
    const pendingItems = this.items.filter(x => x.status === '待審核');
    if (pendingItems.length > 0) {
      const pendCard = this._el('div', {
        style: 'background:#fffbeb; border:1px solid #fcd34d; border-radius:10px; padding:14px 16px; margin-bottom:18px;'
      });
      pendCard.appendChild(this._el('h4', { style: 'margin:0 0 10px; color:#92400e;' }, `🔔 待審核內部人員申請（${pendingItems.length} 筆）`));

      pendingItems.forEach(item => {
        const rowBox = this._el('div', {
          style: 'background:#ffffff; border:1px solid #fde68a; border-radius:8px; padding:12px; margin-bottom:10px; display:flex; flex-wrap:wrap; justify-content:space-between; align-items:center; gap:10px;'
        });

        const info = this._el('div', { style: 'flex:1; min-width:220px;' });
        info.appendChild(this._el('div', { style: 'font-weight:700; font-size:14.5px;' }, `${item.name || '未填姓名'}  (${item.maskedUid})`));
        info.appendChild(this._el('div', { style: 'font-size:12.5px; color:#475569; margin-top:4px;' }, `申請時間：${item.appliedAt || '-'}｜備註：${item.note || '無'}`));
        rowBox.appendChild(info);

        const btns = this._el('div', { style: 'display:flex; gap:8px; flex-wrap:wrap;' });
        const btnApprove = this._el('button', { type: 'button', className: 'btn btn-primary' }, '✅ 設定權限並核准');
        btnApprove.addEventListener('click', () => this.openEditModal(item, true));
        btns.appendChild(btnApprove);

        const btnReject = this._el('button', { type: 'button', className: 'btn btn-danger' }, '🗑️ 婉拒刪除');
        btnReject.addEventListener('click', () => this.handleDelete(item));
        btns.appendChild(btnReject);

        rowBox.appendChild(btns);
        pendCard.appendChild(rowBox);
      });
      root.appendChild(pendCard);
    }

    // 3. 全部內部人員授權總表
    const tableWrap = this._el('div', { style: 'overflow-x:auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:10px;' });
    const table = this._el('table', { className: 'data-table', style: 'width:100%; border-collapse:collapse;' });

    const thead = document.createElement('thead');
    const headTr = document.createElement('tr');
    ['狀態', '姓名 / LINE UID', '角色分組', '已授權模組', '備註 / 審核紀錄', '操作'].forEach(h => {
      headTr.appendChild(this._el('th', null, h));
    });
    thead.appendChild(headTr);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    const managedItems = this.items.filter(x => x.status !== '待審核');
    if (managedItems.length === 0) {
      const emptyTr = document.createElement('tr');
      const emptyTd = this._el('td', { colspan: '6', style: 'text-align:center; padding:24px; color:#64748b;' }, '目前尚無已建檔之內部管理人員，請先讓管理員開啟內部 LIFF 送出申請並在此核准。');
      emptyTr.appendChild(emptyTd);
      tbody.appendChild(emptyTr);
    } else {
      managedItems.forEach(item => {
        const tr = document.createElement('tr');

        const tdStatus = document.createElement('td');
        const pill = this._el('span', {
          className: 'pill ' + (item.status === '啟用' ? 'pill-ok' : 'pill-off'),
          style: item.status === '啟用'
            ? 'background:#dcfce7; color:#15803d; padding:3px 8px; border-radius:999px; font-size:12px; font-weight:600;'
            : 'background:#fee2e2; color:#b91c1c; padding:3px 8px; border-radius:999px; font-size:12px; font-weight:600;'
        }, item.status);
        tdStatus.appendChild(pill);
        tr.appendChild(tdStatus);

        const tdName = document.createElement('td');
        tdName.appendChild(this._el('div', { style: 'font-weight:700;' }, item.name || '-'));
        tdName.appendChild(this._el('div', { style: 'font-size:11.5px; color:#64748b;' }, item.maskedUid));
        tr.appendChild(tdName);

        tr.appendChild(this._el('td', { style: 'font-weight:600;' }, item.roleGroup));

        const tdPerms = document.createElement('td');
        const pWrap = this._el('div', { style: 'display:flex; flex-wrap:wrap; gap:4px;' });
        const perms = item.permissions || {};
        const defs = [
          ['website', '形象網站'],
          ['pos', 'POS'],
          ['crm', '會員'],
          ['inventory', '進銷存'],
          ['reports', '報表']
        ];
        let anyPerm = false;
        defs.forEach(([k, label]) => {
          if (perms[k] === true) {
            anyPerm = true;
            pWrap.appendChild(this._el('span', {
              style: 'font-size:11.5px; padding:2px 7px; border-radius:6px; background:#eff6ff; color:#1d4ed8; border:1px solid #bfdbfe;'
            }, label));
          }
        });
        if (!anyPerm) pWrap.appendChild(this._el('span', { style: 'font-size:12px; color:#94a3b8;' }, '無模組權限'));
        tdPerms.appendChild(pWrap);
        tr.appendChild(tdPerms);

        const tdNote = document.createElement('td');
        tdNote.appendChild(this._el('div', { style: 'font-size:12.5px;' }, item.note || '-'));
        tdNote.appendChild(this._el('div', { style: 'font-size:11px; color:#64748b; margin-top:2px;' }, `審核：${item.reviewedBy || '-'}｜更新：${item.updatedAt || '-'}`));
        tr.appendChild(tdNote);

        const tdOps = document.createElement('td');
        const opsWrap = this._el('div', { style: 'display:flex; gap:6px; flex-wrap:wrap;' });

        const btnEdit = this._el('button', { type: 'button', className: 'btn btn-outline', style: 'padding:5px 10px; font-size:12px;' }, '✏️ 授權調整');
        btnEdit.addEventListener('click', () => this.openEditModal(item, false));
        opsWrap.appendChild(btnEdit);

        if (item.status === '啟用') {
          const btnRevoke = this._el('button', { type: 'button', className: 'btn btn-danger', style: 'padding:5px 10px; font-size:12px;' }, '🚫 取消資格');
          btnRevoke.addEventListener('click', () => this.handleToggleStatus(item, '停用'));
          opsWrap.appendChild(btnRevoke);
        } else {
          const btnRestore = this._el('button', { type: 'button', className: 'btn btn-primary', style: 'padding:5px 10px; font-size:12px;' }, '🔄 重新啟用');
          btnRestore.addEventListener('click', () => this.handleToggleStatus(item, '啟用'));
          opsWrap.appendChild(btnRestore);

          const btnDel = this._el('button', { type: 'button', className: 'btn btn-outline', style: 'padding:5px 10px; font-size:12px; color:#b91c1c;' }, '🗑️ 刪除');
          btnDel.addEventListener('click', () => this.handleDelete(item));
          opsWrap.appendChild(btnDel);
        }

        tdOps.appendChild(opsWrap);
        tr.appendChild(tdOps);
        tbody.appendChild(tr);
      });
    }

    table.appendChild(tbody);
    tableWrap.appendChild(table);
    root.appendChild(tableWrap);
  },

  openEditModal: function(item, isApproval) {
    const old = document.getElementById('staff-auth-modal-backdrop');
    if (old) old.remove();

    const backdrop = this._el('div', {
      id: 'staff-auth-modal-backdrop',
      style: 'position:fixed; inset:0; background:rgba(15,23,42,0.55); z-index:9999; display:flex; align-items:center; justify-content:center; padding:16px;'
    });
    const box = this._el('div', {
      style: 'background:#ffffff; width:100%; max-width:480px; border-radius:12px; padding:20px; box-shadow:0 16px 40px rgba(0,0,0,0.2);'
    });

    box.appendChild(this._el('h4', { style: 'margin:0 0 12px;' }, isApproval ? '✅ 審核並開通內部人員權限' : '✏️ 編輯人員資料與模組權限'));

    const makeField = (labelText, inputEl) => {
      const wrap = this._el('div', { style: 'margin-bottom:12px;' });
      wrap.appendChild(this._el('label', { style: 'display:block; font-size:12.5px; font-weight:600; margin-bottom:4px;' }, labelText));
      wrap.appendChild(inputEl);
      return wrap;
    };

    const nameInp = this._el('input', { type: 'text', className: 'input', style: 'width:100%; padding:8px 10px; border:1px solid #cbd5e1; border-radius:6px;' });
    nameInp.value = item.name || '';
    box.appendChild(makeField('人員姓名 *', nameInp));

    const roleSel = this._el('select', { style: 'width:100%; padding:8px 10px; border:1px solid #cbd5e1; border-radius:6px;' });
    ['一般人員', '超級管理員'].forEach(r => {
      const opt = this._el('option', { value: r }, r);
      if (item.roleGroup === r) opt.selected = true;
      roleSel.appendChild(opt);
    });
    box.appendChild(makeField('角色分組', roleSel));

    const permBox = this._el('div', { style: 'margin-bottom:12px; padding:10px 12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;' });
    permBox.appendChild(this._el('div', { style: 'font-size:12.5px; font-weight:600; margin-bottom:8px;' }, '授權模組勾選：'));
    const perms = item.permissions || {};
    const cbs = {};
    [
      ['pos', '🧾 POS 系統（收銀、訂單、退換貨）', isApproval ? true : perms.pos === true],
      ['crm', '👥 會員系統（經銷客戶、審核、購物車）', isApproval ? true : perms.crm === true],
      ['inventory', '📦 進銷存系統（庫存、調撥、儲位、標籤）', isApproval ? true : perms.inventory === true],
      ['website', '🌐 形象網站與人員管理（超級管理員限定）', perms.website === true],
      ['reports', '📊 業績報表與 6 個月歸檔（超級管理員限定）', perms.reports === true]
    ].forEach(([key, label, checked]) => {
      const lbl = this._el('label', { style: 'display:flex; align-items:center; gap:8px; font-size:13px; margin-bottom:6px; cursor:pointer;' });
      const cb = this._el('input', { type: 'checkbox' });
      cb.checked = checked;
      cbs[key] = cb;
      lbl.appendChild(cb);
      lbl.appendChild(document.createTextNode(label));
      permBox.appendChild(lbl);
    });
    roleSel.addEventListener('change', () => {
      const isSuper = roleSel.value === '超級管理員';
      cbs.website.checked = isSuper;
      cbs.reports.checked = isSuper;
      if (isSuper) { cbs.pos.checked = true; cbs.crm.checked = true; cbs.inventory.checked = true; }
    });
    box.appendChild(permBox);

    const noteInp = this._el('input', { type: 'text', style: 'width:100%; padding:8px 10px; border:1px solid #cbd5e1; border-radius:6px;' });
    noteInp.value = item.note || '';
    box.appendChild(makeField('備註', noteInp));

    const btnBar = this._el('div', { style: 'display:flex; justify-content:flex-end; gap:8px; margin-top:16px;' });
    const btnCancel = this._el('button', { type: 'button', className: 'btn btn-outline' }, '取消');
    btnCancel.addEventListener('click', () => backdrop.remove());
    const btnSave = this._el('button', { type: 'button', className: 'btn btn-primary' }, isApproval ? '✅ 核准並啟用' : '💾 儲存變更');

    btnSave.addEventListener('click', async () => {
      const cleanName = String(nameInp.value || '').trim();
      if (!cleanName) { alert('請填寫人員姓名'); return; }
      btnSave.disabled = true;
      btnSave.textContent = '儲存中...';
      try {
        const res = await AdminCore.apiPost('saveStaffMember', {
          lineUid: item.lineUid,
          name: cleanName,
          roleGroup: roleSel.value,
          status: isApproval ? '啟用' : item.status,
          note: String(noteInp.value || '').trim(),
          permissions: {
            website: cbs.website.checked,
            pos: cbs.pos.checked,
            crm: cbs.crm.checked,
            inventory: cbs.inventory.checked,
            reports: cbs.reports.checked
          }
        });
        if (res.status !== 'success') {
          if (AdminCore.handleAuthFailure(res.message)) return;
          throw new Error(res.message || '儲存失敗');
        }
        backdrop.remove();
        alert('✅ ' + (res.message || '人員權限已更新'));
        this.load();
      } catch (err) {
        alert('❌ ' + err.message);
        btnSave.disabled = false;
        btnSave.textContent = isApproval ? '✅ 核准並啟用' : '💾 儲存變更';
      }
    });

    btnBar.appendChild(btnCancel);
    btnBar.appendChild(btnSave);
    box.appendChild(btnBar);
    backdrop.appendChild(box);
    document.body.appendChild(backdrop);
  },

  handleToggleStatus: async function(item, targetStatus) {
    const actionLabel = targetStatus === '停用' ? '取消資格（停用並立即踢出已登入連線）' : '重新啟用';
    if (!window.confirm(`確定要將「${item.name}」執行【${actionLabel}】嗎？`)) return;
    const reason = targetStatus === '停用'
      ? (window.prompt('可輸入取消資格原因（選填）：', '職務異動／離職') || '')
      : '';

    try {
      const res = await AdminCore.apiPost('setStaffMemberStatus', {
        lineUid: item.lineUid,
        status: targetStatus,
        reason: reason
      });
      if (res.status !== 'success') {
        if (AdminCore.handleAuthFailure(res.message)) return;
        throw new Error(res.message || '狀態更新失敗');
      }
      alert('✅ ' + (res.message || '已更新狀態'));
      this.load();
    } catch (err) {
      alert('❌ ' + err.message);
    }
  },

  handleDelete: async function(item) {
    if (!window.confirm(`確定要刪除「${item.name || item.maskedUid}」的紀錄嗎？此動作無法復原。`)) return;
    try {
      const res = await AdminCore.apiPost('deleteStaffMember', { lineUid: item.lineUid });
      if (res.status !== 'success') {
        if (AdminCore.handleAuthFailure(res.message)) return;
        throw new Error(res.message || '刪除失敗');
      }
      alert('✅ ' + (res.message || '已刪除紀錄'));
      this.load();
    } catch (err) {
      alert('❌ ' + err.message);
    }
  }
};

// 獨立保底初始化：不論腳本載入先後，皆確保分頁事件正確掛載
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => window.AdminStaffAuth.init());
} else {
  window.AdminStaffAuth.init();
}
