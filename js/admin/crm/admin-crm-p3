// =========================================================================
// AdminCrm — 模組拆分檔 Part 3/4 (admin-crm-p3.js)
// 載入順序無關：自動合併至 window.AdminCrm
// =========================================================================
window.AdminCrm = Object.assign(window.AdminCrm || {}, {
  _renderTierRulesEditor: function() {
    const tbody = document.getElementById('crm-tiers-tbody');
    if (!tbody) return;
    tbody.textContent = '';

    const dynamicCols = Array.from(new Set(this.priceColumns.concat(this.tierRules.map(r => r.priceField).filter(Boolean))));

    this.tierRules.forEach(rule => {
      const tr = document.createElement('tr');
      const makeInputTd = (val, type, widthPx, key) => {
        const td = document.createElement('td');
        const inp = document.createElement('input');
        inp.type = type;
        inp.className = 'input-ctrl';
        if (widthPx) inp.style.width = widthPx;
        if (type === 'number') inp.step = 'any';
        inp.value = val !== undefined && val !== null ? String(val) : '';
        inp.addEventListener('input', () => { rule[key] = inp.value; });
        td.appendChild(inp);
        return td;
      };

      const tdField = document.createElement('td');
      const sel = document.createElement('select');
      sel.className = 'input-ctrl';
      dynamicCols.forEach(colName => {
        const opt = document.createElement('option');
        opt.value = colName;
        opt.textContent = this.formatPriceColLabel(colName);
        if ((rule.priceField || 'price') === colName) opt.selected = true;
        sel.appendChild(opt);
      });
      sel.addEventListener('change', () => { rule.priceField = sel.value; });
      tdField.appendChild(sel);

      tr.appendChild(makeInputTd(rule.name, 'text', '120px', 'name'));
      tr.appendChild(makeInputTd(rule.periodDays, 'number', '82px', 'periodDays'));
      tr.appendChild(makeInputTd(rule.threshold, 'number', '110px', 'threshold'));
      tr.appendChild(tdField);
      tr.appendChild(makeInputTd(rule.discountRate, 'number', '88px', 'discountRate'));
      tr.appendChild(makeInputTd(rule.sortOrder, 'number', '68px', 'sortOrder'));
      tr.appendChild(makeInputTd(rule.desc, 'text', '220px', 'desc'));
      tbody.appendChild(tr);
    });
  },

  saveTierRulesFromEditor: async function() {
    const btn = document.getElementById('btn-crm-save-tiers');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 儲存中...'; }
    try {
      const json = await AdminCore.apiPost('saveTierRules', { rules: this.tierRules });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      alert('✅ ' + (json.message || '等級批價對標規則已更新'));
      await this.loadOverview();
    } catch (err) {
      alert('❌ 儲存失敗：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '💾 儲存批價對標規則'; }
    }
  },

  // ================= 3. 分頁二：獨立會員申請審核區 (`tab-crm-apps`) =================

  _renderAppsScaffold: function() {
    const root = document.getElementById('crm-apps-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';

    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '會員申請審核區（查無原底檔之新客戶・自動帶入 LIFF_UID）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '顧客於 LIFF 輸入統編或電話查無原經銷底檔時，自動帶入 LIFF_UID 送入此審核表；管理員核准並指定主檔批價欄位即自動配發 MEYA 編號。';
    titleWrap.appendChild(h3);
    titleWrap.appendChild(desc);

    const tools = document.createElement('div');
    tools.className = 'toolbar-group';
    tools.style.gap = '8px';

    const statusSel = document.createElement('select');
    statusSel.id = 'crm-app-status-filter';
    statusSel.className = 'input-ctrl';
    ['待審核', 'ALL', '已核准', '已婉拒'].forEach(st => {
      const opt = document.createElement('option');
      opt.value = st;
      opt.textContent = st === 'ALL' ? '全部申請紀錄' : st;
      statusSel.appendChild(opt);
    });
    statusSel.addEventListener('change', () => {
      this.appStatusFilter = statusSel.value;
      this._renderApplicationsTable();
    });

    const btnNewApp = document.createElement('button');
    btnNewApp.type = 'button';
    btnNewApp.className = 'btn btn-info';
    btnNewApp.textContent = '＋ 登錄新會員申請';
    btnNewApp.addEventListener('click', () => {
      if (window.AdminCrmModals) AdminCrmModals.openNewApplicationModal();
    });

    const btnReload = document.createElement('button');
    btnReload.type = 'button';
    btnReload.id = 'btn-crm-reload-apps';
    btnReload.className = 'btn btn-outline';
    btnReload.textContent = '🔄 同步會員資料';
    btnReload.addEventListener('click', () => this.loadOverview());

    tools.appendChild(statusSel);
    tools.appendChild(btnNewApp);
    tools.appendChild(btnReload);
    head.appendChild(titleWrap);
    head.appendChild(tools);
    root.appendChild(head);

    const tWrap = document.createElement('div');
    tWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['申請時間 / 單號', '類型 / 客戶名稱', '統編 / 電話', '聯絡人 / LIFF_UID 狀態', 'Email / 備註', '審核狀態', '操作'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    tbody.id = 'crm-apps-tbody';
    tbl.appendChild(tbody);
    tWrap.appendChild(tbl);
    root.appendChild(tWrap);
  },

  _renderApplicationsTable: function() {
    const tbody = document.getElementById('crm-apps-tbody');
    if (!tbody) return;
    tbody.textContent = '';

    const list = this.applications.filter(a => this.appStatusFilter === 'ALL' || a.status === this.appStatusFilter);
    if (list.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.className = 'empty-cell';
      td.textContent = '目前沒有符合條件的會員申請紀錄';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    list.forEach(app => {
      const tr = document.createElement('tr');

      const tdTime = document.createElement('td');
      tdTime.textContent = `${app.appliedAt} (${app.app_id})`;

      const tdName = document.createElement('td');
      const nStrong = document.createElement('strong');
      nStrong.textContent = app.name;
      const tDiv = document.createElement('div');
      tDiv.style.cssText = 'font-size:11.5px; color:#64748b;';
      tDiv.textContent = app.memberType;
      tdName.appendChild(nStrong);
      tdName.appendChild(tDiv);

      const tdKey = document.createElement('td');
      tdKey.textContent = `${app.taxId ? '統編:' + app.taxId + ' ｜ ' : ''}電話:${app.phone}`;

      const tdContact = document.createElement('td');
      const cLine = document.createElement('div');
      cLine.textContent = `${app.contactName}（${app.contactRole || '負責人'}）`;
      const lLine = document.createElement('div');
      lLine.style.cssText = 'font-size:11.5px; color:' + (app.liffUid ? '#15803d' : '#64748b');
      lLine.textContent = app.liffUid ? `🟢 已抓 LIFF_UID (${app.liffUid.slice(0, 8)}...)` : '⚪ 後台手動登錄（待LIFF綁定）';
      tdContact.appendChild(cLine);
      tdContact.appendChild(lLine);

      const tdNote = document.createElement('td');
      const eLine = document.createElement('div');
      eLine.style.fontSize = '12px';
      eLine.textContent = app.email || '（未留 Email）';
      const nLine = document.createElement('div');
      nLine.style.cssText = 'font-size:11.5px; color:#64748b;';
      nLine.textContent = app.note || '';
      tdNote.appendChild(eLine);
      if (nLine.textContent) tdNote.appendChild(nLine);

      const tdStatus = document.createElement('td');
      const stPill = document.createElement('span');
      stPill.className = 'pill ' + (app.status === '已核准' ? 'pill-ok' : (app.status === '待審核' ? 'pill-wait' : 'pill-off'));
      stPill.textContent = app.status;
      tdStatus.appendChild(stPill);
      if (app.approvedMemberId) {
        const idSub = document.createElement('div');
        idSub.style.cssText = 'font-size:11.5px; font-weight:700; color:#2563eb; margin-top:2px;';
        idSub.textContent = '➔ ' + app.approvedMemberId;
        tdStatus.appendChild(idSub);
      }

      const tdAct = document.createElement('td');
      tdAct.style.whiteSpace = 'nowrap';
      if (app.status === '待審核') {
        const btnApprove = document.createElement('button');
        btnApprove.type = 'button';
        btnApprove.className = 'btn btn-success btn-xs';
        btnApprove.textContent = '✅ 核准轉正';
        btnApprove.style.marginRight = '4px';
        btnApprove.addEventListener('click', () => {
          if (window.AdminCrmModals) AdminCrmModals.openApproveModal(app);
        });

        const btnReject = document.createElement('button');
        btnReject.type = 'button';
        btnReject.className = 'btn btn-danger btn-xs';
        btnReject.textContent = '✕ 婉拒';
        btnReject.addEventListener('click', () => this.rejectApplication(app));

        tdAct.appendChild(btnApprove);
        tdAct.appendChild(btnReject);
      } else {
        tdAct.textContent = app.reviewedBy || '已處理';
      }

      tr.appendChild(tdTime);
      tr.appendChild(tdName);
      tr.appendChild(tdKey);
      tr.appendChild(tdContact);
      tr.appendChild(tdNote);
      tr.appendChild(tdStatus);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });
  },

  rejectApplication: async function(app) {
    const reason = prompt(`確定要婉拒「${app.name}」的申請嗎？可輸入婉拒備註（選填）：`);
    if (reason === null) return;
    try {
      const json = await AdminCore.apiPost('rejectMemberApplication', { app_id: app.app_id, reason: reason });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      await this.loadOverview();
    } catch (err) {
      alert('❌ 操作失敗：' + err.message);
    }
  },

  // ================= 4. 分頁三：公司專屬購物車與歷史復購 (`tab-crm-cart`) =================

  _renderCartScaffold: function() {
    const root = document.getElementById('crm-cart-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';
    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '公司專屬購物車、過往消費一鍵復購與轉入 POS 訂單';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '以公司（統編）或個人（電話）為單位共用購物車；送出訂單立即轉進 DB_POS 預扣／警戒區並自動清零購物車，同時寄出確認信。';
    titleWrap.appendChild(h3);
    titleWrap.appendChild(desc);
    head.appendChild(titleWrap);
    root.appendChild(head);

    const pickBar = document.createElement('div');
    pickBar.className = 'toolbar-group';
    pickBar.style.cssText = 'margin-bottom:14px; gap:8px; flex-wrap:wrap;';

    const quickSearch = document.createElement('input');
    quickSearch.type = 'text';
    quickSearch.id = 'crm-cart-account-search';
    quickSearch.className = 'input-ctrl';
    quickSearch.style.minWidth = '240px';
    quickSearch.placeholder = '輸入 8 碼統編、電話、公司名或 MEYA編號快搜...';
    quickSearch.addEventListener('input', () => this._syncCartMemberDropdown(quickSearch.value));

    const memberSel = document.createElement('select');
    memberSel.id = 'crm-cart-member-select';
    memberSel.className = 'input-ctrl';
    memberSel.style.minWidth = '320px';
    memberSel.addEventListener('change', () => {
      this.selectedMemberId = memberSel.value;
      this.hasQueriedArchive = false;
      this.archiveHistoryRecords = [];
      if (this.selectedMemberId) this.loadMemberCartAndHistory(this.selectedMemberId);
      else { this.activeDetail = null; this._renderCartWorkspace(); }
    });

    const btnRefresh = document.createElement('button');
    btnRefresh.type = 'button';
    btnRefresh.className = 'btn btn-outline';
    btnRefresh.textContent = '🔄 重新讀取購物車';
    btnRefresh.addEventListener('click', () => {
      if (this.selectedMemberId) this.loadMemberCartAndHistory(this.selectedMemberId);
    });

    pickBar.appendChild(quickSearch);
    pickBar.appendChild(memberSel);
    pickBar.appendChild(btnRefresh);
    root.appendChild(pickBar);

    const workspace = document.createElement('div');
    workspace.id = 'crm-cart-workspace';
    root.appendChild(workspace);
    this._renderCartWorkspace();
  },

  _syncCartMemberDropdown: function(filterText) {
    const sel = document.getElementById('crm-cart-member-select');
    if (!sel) return;

    const kw = String(filterText || '').trim().toLowerCase();
    const list = this.members.filter(m => {
      if (m.status === '停用') return false;
      if (!kw) return true;
      return String(m.member_id || '').toLowerCase().includes(kw) ||
        String(m.name || '').toLowerCase().includes(kw) ||
        String(m.taxId || '').includes(kw) ||
        String(m.phone || '').includes(kw);
    });

    sel.textContent = '';
    const defOpt = document.createElement('option');
    defOpt.value = '';
    defOpt.textContent = list.length > 0 ? `-- 請選擇公司／會員帳戶（符合 ${list.length} 戶）--` : '-- 尚無符合之會員帳戶 --';
    sel.appendChild(defOpt);

    list.forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.member_id;
      const keyLabel = m.memberType === '公司經銷' ? `統編:${m.taxId}` : `電話:${m.phone}`;
      const cartTag = m.cartQty > 0 ? ` [🛒${m.cartQty}件]` : '';
      opt.textContent = `[${m.member_id}] ${m.name}（${keyLabel}｜${m.tier}・${m.priceField}）${cartTag}`;
      if (m.member_id === this.selectedMemberId) opt.selected = true;
      sel.appendChild(opt);
    });

    if (kw && list.length === 1 && list[0].member_id !== this.selectedMemberId) {
      this.selectedMemberId = list[0].member_id;
      sel.value = this.selectedMemberId;
      this.loadMemberCartAndHistory(this.selectedMemberId);
    }
  },

  loadMemberCartAndHistory: async function(memberId) {
    const ws = document.getElementById('crm-cart-workspace');
    if (ws) {
      ws.textContent = '';
      const loadDiv = document.createElement('div');
      loadDiv.className = 'empty-cell';
      loadDiv.textContent = `⏳ 正在載入 [${memberId}] 的公司專屬購物車與過往消費紀錄...`;
      ws.appendChild(loadDiv);
    }

    try {
      const json = await AdminCore.apiPost('getMemberDetailAndCart', { member_id: memberId });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      this.activeDetail = json.data;
      this._renderCartWorkspace();
    } catch (err) {
      if (ws) {
        ws.textContent = '';
        const errDiv = document.createElement('div');
        errDiv.className = 'empty-cell';
        errDiv.style.color = '#dc2626';
        errDiv.textContent = '載入購物車失敗：' + err.message;
        ws.appendChild(errDiv);
      }
    }
  },

  _renderCartWorkspace: function() {
    const ws = document.getElementById('crm-cart-workspace');
    if (!ws) return;
    ws.textContent = '';

    if (!this.activeDetail || !this.activeDetail.member) {
      const emptyBox = document.createElement('div');
      emptyBox.className = 'phase2-placeholder';
      emptyBox.textContent = '請於上方輸入公司「統一編號」或個人「電話」選擇會員帳戶，即可管理該公司專屬購物車、檢視過往消費並一鍵復購轉單。';
      ws.appendChild(emptyBox);
      return;
    }

    const m = this.activeDetail.member;
    const cartItems = Array.isArray(this.activeDetail.cartItems) ? this.activeDetail.cartItems : [];

    const banner = document.createElement('div');
    banner.className = 'crm-account-banner';

    const leftInfo = document.createElement('div');
    const titleLine = document.createElement('div');
    titleLine.style.cssText = 'font-size:15px; font-weight:700; color:#0f172a;';
    titleLine.textContent = `${m.name}（${m.member_id}）`;

    const subLine = document.createElement('div');
    subLine.style.cssText = 'font-size:12.5px; color:#475569; margin-top:3px;';
    const keyDesc = m.memberType === '公司經銷' ? `公司統一編號：${m.taxId}` : `個人聯絡電話：${m.phone}`;
    const mailDesc = m.email ? `通知信箱：${m.email}` : '⚠️ 未設定通知 Email（送單僅寄管理員）';
    subLine.textContent = `${keyDesc} ｜ 等級：${m.tier}（對標主檔欄：${m.priceField}）｜ ${mailDesc}`;

    leftInfo.appendChild(titleLine);
    leftInfo.appendChild(subLine);

    const rightBtns = document.createElement('div');
    rightBtns.className = 'toolbar-group';
    const btnEditMember = document.createElement('button');
    btnEditMember.type = 'button';
    btnEditMember.className = 'btn btn-outline btn-xs';
    btnEditMember.textContent = '✏️ 調整等級／聯絡人';
    btnEditMember.addEventListener('click', () => {
      if (window.AdminCrmModals) AdminCrmModals.openMemberModal(m);
    });
    rightBtns.appendChild(btnEditMember);

    banner.appendChild(leftInfo);
    banner.appendChild(rightBtns);
    ws.appendChild(banner);

    const split = document.createElement('div');
    split.className = 'crm-cart-split';
    split.appendChild(this._buildCartColumn(m, cartItems));
    split.appendChild(this._buildHistoryColumn(m));
    ws.appendChild(split);
  },

});
