// =========================================================================
// AdminCrm — 模組拆分檔 Part 2/4 (admin-crm-p2.js)
// 載入順序無關：自動合併至 window.AdminCrm
// =========================================================================
window.AdminCrm = Object.assign(window.AdminCrm || {}, {
  _renderMembersScaffold: function() {
    const root = document.getElementById('crm-members-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';

    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '會員底檔對標、多聯絡人與經銷分級管理（MEYA000001 起編）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '直接對標原系統導入底檔之批價欄位；顧客進入 LIFF 時自動抓取 LIFF_UID 並以「統編」或「電話」比對原經銷底檔綁定。';
    titleWrap.appendChild(h3);
    titleWrap.appendChild(desc);

    const tools = document.createElement('div');
    tools.className = 'toolbar-group';
    tools.style.cssText = 'gap:8px; flex-wrap:wrap;';

    const btnCreate = document.createElement('button');
    btnCreate.type = 'button';
    btnCreate.className = 'btn btn-success';
    btnCreate.textContent = '＋ 新增公司／個人會員';
    btnCreate.addEventListener('click', () => {
      if (window.AdminCrmModals) AdminCrmModals.openMemberModal(null);
    });

    const btnImport = document.createElement('button');
    btnImport.type = 'button';
    btnImport.className = 'btn btn-info';
    btnImport.textContent = '📥 匯入原經銷底檔 (Excel/CSV)';
    btnImport.addEventListener('click', () => {
      if (window.AdminCrmModals) AdminCrmModals.openImportBaseModal();
    });

    const btnInit = document.createElement('button');
    btnInit.type = 'button';
    btnInit.className = 'btn btn-outline';
    btnInit.textContent = '⚙️ 同步主檔批價欄';
    btnInit.addEventListener('click', () => this.runInitCrmSchema());

    const btnReload = document.createElement('button');
    btnReload.type = 'button';
    btnReload.id = 'btn-crm-reload-members';
    btnReload.className = 'btn btn-primary';
    btnReload.textContent = '🔄 同步會員資料';
    btnReload.addEventListener('click', () => this.loadOverview());

    tools.appendChild(btnCreate);
    tools.appendChild(btnImport);
    tools.appendChild(btnInit);
    tools.appendChild(btnReload);
    head.appendChild(titleWrap);
    head.appendChild(tools);
    root.appendChild(head);

    const kpiGrid = document.createElement('div');
    kpiGrid.id = 'crm-kpi-grid';
    kpiGrid.className = 'crm-kpi-grid';
    root.appendChild(kpiGrid);

    const subTabs = document.createElement('div');
    subTabs.className = 'crm-subtabs';

    const btnList = document.createElement('button');
    btnList.type = 'button';
    btnList.id = 'btn-crm-sub-list';
    btnList.className = 'crm-subtab-btn active';
    btnList.textContent = '👥 會員底檔與 LIFF 綁定總表';
    btnList.addEventListener('click', () => this._switchMemberSubTab('list'));

    const btnTiers = document.createElement('button');
    btnTiers.type = 'button';
    btnTiers.id = 'btn-crm-sub-tiers';
    btnTiers.className = 'crm-subtab-btn';
    btnTiers.textContent = '🏆 經銷等級與主檔批價欄位對標設定';
    btnTiers.addEventListener('click', () => this._switchMemberSubTab('tiers'));

    subTabs.appendChild(btnList);
    subTabs.appendChild(btnTiers);
    root.appendChild(subTabs);

    // 子面板 A：會員列表
    const panelList = document.createElement('div');
    panelList.id = 'crm-panel-member-list';

    const fBar = document.createElement('div');
    fBar.className = 'toolbar-group';
    fBar.style.cssText = 'margin-bottom:12px; gap:8px; flex-wrap:wrap;';

    const searchInp = document.createElement('input');
    searchInp.type = 'text';
    searchInp.id = 'crm-member-search';
    searchInp.className = 'input-ctrl';
    searchInp.style.minWidth = '260px';
    searchInp.placeholder = '搜尋統編、電話、公司/客戶名、MEYA編號或聯絡人...';
    searchInp.addEventListener('input', () => {
      this.memberSearch = searchInp.value;
      this._renderMembersTable();
    });

    const typeSel = document.createElement('select');
    typeSel.id = 'crm-member-type-filter';
    typeSel.className = 'input-ctrl';
    [
      { v: 'ALL', l: '全部會員類型' },
      { v: '公司經銷', l: '🏢 公司經銷（統編對標）' },
      { v: '個人經銷', l: '👤 個人經銷（電話對標）' }
    ].forEach(o => {
      const opt = document.createElement('option');
      opt.value = o.v;
      opt.textContent = o.l;
      typeSel.appendChild(opt);
    });
    typeSel.addEventListener('change', () => {
      this.memberTypeFilter = typeSel.value;
      this._renderMembersTable();
    });

    const tierSel = document.createElement('select');
    tierSel.id = 'crm-member-tier-filter';
    tierSel.className = 'input-ctrl';
    const defOpt = document.createElement('option');
    defOpt.value = 'ALL';
    defOpt.textContent = '全部經銷等級';
    tierSel.appendChild(defOpt);
    tierSel.addEventListener('change', () => {
      this.memberTierFilter = tierSel.value;
      this._renderMembersTable();
    });

    fBar.appendChild(searchInp);
    fBar.appendChild(typeSel);
    fBar.appendChild(tierSel);
    panelList.appendChild(fBar);

    const tWrap = document.createElement('div');
    tWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['會員編號 / 類型', '客戶名稱 / 搜尋對標鍵', '聯絡窗口與 LIFF UID 綁定', '目前等級與主檔批價對標', '購物車 / 狀態', '操作'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    tbody.id = 'crm-members-tbody';
    const initTr = document.createElement('tr');
    const initTd = document.createElement('td');
    initTd.colSpan = 6;
    initTd.className = 'empty-cell';
    initTd.textContent = '切換至此分頁時自動載入會員底檔...';
    initTr.appendChild(initTd);
    tbody.appendChild(initTr);
    tbl.appendChild(tbody);
    tWrap.appendChild(tbl);
    panelList.appendChild(tWrap);
    root.appendChild(panelList);

    // 子面板 B：等級與主檔批價對標設定
    const panelTiers = document.createElement('div');
    panelTiers.id = 'crm-panel-tier-rules';
    panelTiers.style.display = 'none';

    const tNote = document.createElement('p');
    tNote.className = 'card-desc';
    tNote.style.marginBottom = '10px';
    tNote.textContent = '下拉選單自動抓取引進「進銷存商品主檔」的實際價格／批價欄位，直接對標原系統導入底檔；若某商品該欄未填金額，才依預設折扣率計算。';
    panelTiers.appendChild(tNote);

    const tierWrap = document.createElement('div');
    tierWrap.className = 'table-wrap';
    const tierTbl = document.createElement('table');
    const tierHead = document.createElement('thead');
    const thTr = document.createElement('tr');
    ['等級名稱', '統計週期(天)', '升級門檻金額(NT$)', '對標商品主檔欄位', '該欄空白時折數(0.01~1)', '排序', '規則說明'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      thTr.appendChild(th);
    });
    tierHead.appendChild(thTr);
    tierTbl.appendChild(tierHead);
    const tierBody = document.createElement('tbody');
    tierBody.id = 'crm-tiers-tbody';
    tierTbl.appendChild(tierBody);
    tierWrap.appendChild(tierTbl);
    panelTiers.appendChild(tierWrap);

    const tierActions = document.createElement('div');
    tierActions.className = 'action-right';
    tierActions.style.marginTop = '12px';

    const btnAddTier = document.createElement('button');
    btnAddTier.type = 'button';
    btnAddTier.className = 'btn btn-outline';
    btnAddTier.textContent = '＋ 新增等級階梯';
    btnAddTier.addEventListener('click', () => {
      this.tierRules.push({
        rule_id: 'LVL' + String(this.tierRules.length + 1).padStart(2, '0'),
        name: '新經銷等級',
        periodDays: 180,
        threshold: 200000,
        priceField: this.priceColumns[this.priceColumns.length - 1] || 'price',
        discountRate: 0.6,
        sortOrder: (this.tierRules.length + 1) * 10,
        desc: ''
      });
      this._renderTierRulesEditor();
    });

    const btnSaveTiers = document.createElement('button');
    btnSaveTiers.type = 'button';
    btnSaveTiers.id = 'btn-crm-save-tiers';
    btnSaveTiers.className = 'btn btn-success';
    btnSaveTiers.textContent = '💾 儲存批價對標規則';
    btnSaveTiers.addEventListener('click', () => this.saveTierRulesFromEditor());

    tierActions.appendChild(btnAddTier);
    tierActions.appendChild(btnSaveTiers);
    panelTiers.appendChild(tierActions);
    root.appendChild(panelTiers);
  },

  _switchMemberSubTab: function(tab) {
    this.memberSubTab = tab;
    const isList = tab === 'list';
    const pList = document.getElementById('crm-panel-member-list');
    const pTiers = document.getElementById('crm-panel-tier-rules');
    const bList = document.getElementById('btn-crm-sub-list');
    const bTiers = document.getElementById('btn-crm-sub-tiers');
    if (pList) pList.style.display = isList ? 'block' : 'none';
    if (pTiers) pTiers.style.display = isList ? 'none' : 'block';
    if (bList) bList.classList.toggle('active', isList);
    if (bTiers) bTiers.classList.toggle('active', !isList);
  },

  _renderMembersKpis: function() {
    const grid = document.getElementById('crm-kpi-grid');
    if (!grid) return;
    grid.textContent = '';

    const k = this.kpis || { totalMembers: 0, companyMembers: 0, personalMembers: 0, pendingApps: 0, activeCartAccounts: 0 };
    const makeCard = (label, valText, subText, onClick, isHighlight) => {
      const box = document.createElement('div');
      box.className = 'crm-kpi-box' + (isHighlight ? ' highlight' : '');
      const lEl = document.createElement('div');
      lEl.className = 'crm-kpi-label';
      lEl.textContent = label;
      const vEl = document.createElement('div');
      vEl.className = 'crm-kpi-val';
      vEl.textContent = valText;
      const sEl = document.createElement('div');
      sEl.className = 'crm-kpi-sub';
      sEl.textContent = subText;
      box.appendChild(lEl);
      box.appendChild(vEl);
      box.appendChild(sEl);
      if (typeof onClick === 'function') box.addEventListener('click', onClick);
      return box;
    };

    grid.appendChild(makeCard('👥 正式會員總數', `${k.totalMembers} 戶`, `公司 ${k.companyMembers} 戶 ｜ 個人 ${k.personalMembers} 戶`, () => {
      this.memberTypeFilter = 'ALL';
      const sel = document.getElementById('crm-member-type-filter');
      if (sel) sel.value = 'ALL';
      this._renderMembersTable();
    }, false));

    grid.appendChild(makeCard('🏢 公司經銷帳戶', `${k.companyMembers} 家`, '統一編號對標・多人共用購物車', () => {
      this.memberTypeFilter = '公司經銷';
      const sel = document.getElementById('crm-member-type-filter');
      if (sel) sel.value = '公司經銷';
      this._renderMembersTable();
    }, false));

    grid.appendChild(makeCard(
      '📝 待審核會員申請',
      `${k.pendingApps} 件`,
      k.pendingApps > 0 ? '點擊立即前往審核轉正' : '目前無待審核申請',
      () => AdminCore.activateTab('tab-crm-apps'),
      k.pendingApps > 0
    ));

    grid.appendChild(makeCard('🛒 購物車進行中帳戶', `${k.activeCartAccounts} 戶`, '點擊前往公司購物車作業', () => {
      AdminCore.activateTab('tab-crm-cart');
    }, false));
  },

  _syncTierFilterDropdown: function() {
    const sel = document.getElementById('crm-member-tier-filter');
    if (!sel) return;
    const prev = sel.value || 'ALL';
    sel.textContent = '';

    const allOpt = document.createElement('option');
    allOpt.value = 'ALL';
    allOpt.textContent = '全部經銷等級';
    sel.appendChild(allOpt);

    this.tierRules.forEach(r => {
      const opt = document.createElement('option');
      opt.value = r.name;
      opt.textContent = r.name;
      sel.appendChild(opt);
    });
    if (Array.from(sel.options).some(o => o.value === prev)) sel.value = prev;
  },

  _renderMembersTable: function() {
    const tbody = document.getElementById('crm-members-tbody');
    if (!tbody) return;
    tbody.textContent = '';

    const kw = String(this.memberSearch || '').trim().toLowerCase();
    const filtered = this.members.filter(m => {
      if (this.memberTypeFilter !== 'ALL' && m.memberType !== this.memberTypeFilter) return false;
      if (this.memberTierFilter !== 'ALL' && m.tier !== this.memberTierFilter) return false;
      if (kw) {
        const contactHaystack = (m.contacts || [])
          .map(c => `${c.name} ${c.role} ${c.phone} ${c.email} ${c.liffUid}`)
          .join(' ')
          .toLowerCase();
        const hit = String(m.member_id || '').toLowerCase().includes(kw) ||
          String(m.name || '').toLowerCase().includes(kw) ||
          String(m.taxId || '').includes(kw) ||
          String(m.phone || '').includes(kw) ||
          String(m.email || '').toLowerCase().includes(kw) ||
          contactHaystack.includes(kw);
        if (!hit) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'empty-cell';
      td.textContent = this.loaded ? '沒有符合條件的會員底檔資料' : '載入會員資料中...';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    filtered.forEach(m => {
      const tr = document.createElement('tr');

      const tdId = document.createElement('td');
      const idStrong = document.createElement('strong');
      idStrong.textContent = m.member_id;
      const typeWrap = document.createElement('div');
      typeWrap.style.marginTop = '3px';
      const typePill = document.createElement('span');
      typePill.className = 'pill ' + (m.memberType === '公司經銷' ? 'pill-new' : 'pill-off');
      typePill.textContent = m.memberType;
      typeWrap.appendChild(typePill);
      tdId.appendChild(idStrong);
      tdId.appendChild(typeWrap);

      const tdName = document.createElement('td');
      const nameDiv = document.createElement('strong');
      nameDiv.textContent = m.name;
      const keyDiv = document.createElement('div');
      keyDiv.style.cssText = 'font-size:12px; color:#2563eb; margin-top:2px;';
      keyDiv.textContent = m.memberType === '公司經銷'
        ? `統編對標：${m.taxId || '未填'}${m.phone ? ' ｜ 電話：' + m.phone : ''}`
        : `電話對標：${m.phone || '未填'}`;
      const mailDiv = document.createElement('div');
      mailDiv.style.cssText = 'font-size:11.5px; color:#64748b;';
      mailDiv.textContent = m.email ? ('通知信箱：' + m.email) : '（未留通知 Email）';
      tdName.appendChild(nameDiv);
      tdName.appendChild(keyDiv);
      tdName.appendChild(mailDiv);

      const tdContacts = document.createElement('td');
      const contacts = Array.isArray(m.contacts) ? m.contacts : [];
      if (contacts.length === 0) {
        const emptySpan = document.createElement('span');
        emptySpan.style.cssText = 'font-size:12px; color:#94a3b8;';
        emptySpan.textContent = '待 LIFF 進站對標綁定';
        tdContacts.appendChild(emptySpan);
      } else {
        contacts.slice(0, 2).forEach(c => {
          const line = document.createElement('div');
          line.style.cssText = 'font-size:12px; color:#334155; margin-bottom:2px;';
          const bindTag = c.liffUid ? '🟢 LIFF已綁定' : '⚪ 待LIFF綁定';
          line.textContent = `${c.name}（${c.role || '窗口'}）｜ ${bindTag}`;
          tdContacts.appendChild(line);
        });
        if (contacts.length > 2) {
          const more = document.createElement('div');
          more.style.cssText = 'font-size:11px; color:#2563eb;';
          more.textContent = `＋ 另有 ${contacts.length - 2} 位聯絡窗口`;
          tdContacts.appendChild(more);
        }
      }

      const tdTier = document.createElement('td');
      const tierPill = document.createElement('span');
      tierPill.className = 'pill pill-ok';
      tierPill.textContent = m.tier;
      const lockBadge = document.createElement('span');
      lockBadge.className = 'pill ' + (m.tierLock === '手動鎖定' ? 'pill-wait' : 'pill-off');
      lockBadge.style.marginLeft = '4px';
      lockBadge.textContent = m.tierLock;
      const priceSub = document.createElement('div');
      priceSub.style.cssText = 'font-size:11.5px; color:#475569; margin-top:3px;';
      const extraText = (m.extraDiscount > 0 && m.extraDiscount < 1) ? ` × ${(m.extraDiscount * 100).toFixed(0)} 折` : '';
      priceSub.textContent = `對標主檔欄：${m.priceField}${extraText}`;
      tdTier.appendChild(tierPill);
      tdTier.appendChild(lockBadge);
      tdTier.appendChild(priceSub);

      const tdCart = document.createElement('td');
      const cartPill = document.createElement('span');
      cartPill.className = 'pill ' + (m.cartQty > 0 ? 'pill-ready' : 'pill-off');
      cartPill.textContent = m.cartQty > 0 ? `🛒 購物車 ${m.cartQty} 件` : '購物車空';
      const stDiv = document.createElement('div');
      stDiv.style.cssText = 'font-size:11.5px; color:#64748b; margin-top:3px;';
      stDiv.textContent = `狀態：${m.status}`;
      tdCart.appendChild(cartPill);
      tdCart.appendChild(stDiv);

      const tdAct = document.createElement('td');
      tdAct.style.whiteSpace = 'nowrap';

      const btnCart = document.createElement('button');
      btnCart.type = 'button';
      btnCart.className = 'btn btn-success btn-xs';
      btnCart.textContent = '🛒 購物車與歷史';
      btnCart.style.marginRight = '4px';
      btnCart.addEventListener('click', () => {
        this.selectedMemberId = m.member_id;
        AdminCore.activateTab('tab-crm-cart');
        this._syncCartMemberDropdown();
        this.loadMemberCartAndHistory(m.member_id);
      });

      const btnEdit = document.createElement('button');
      btnEdit.type = 'button';
      btnEdit.className = 'btn btn-primary btn-xs';
      btnEdit.textContent = '✏️ 編輯 / 聯絡人';
      btnEdit.addEventListener('click', () => {
        if (window.AdminCrmModals) AdminCrmModals.openMemberModal(m);
      });

      tdAct.appendChild(btnCart);
      tdAct.appendChild(btnEdit);

      tr.appendChild(tdId);
      tr.appendChild(tdName);
      tr.appendChild(tdContacts);
      tr.appendChild(tdTier);
      tr.appendChild(tdCart);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });
  },

});
