// =========================================================================
// AdminCrm — 模組拆分檔 Part 2/4 (admin-crm-p2.js)
// 載入順序無關：自動合併至 window.AdminCrm
//
// 2026-12-28 升級：
// 1. 強化全域會員搜尋：支援電話（含 09 / 9 開頭與橫線模糊比對）、統編、姓名、公司名稱、MEYA 編號、原系統編號、卡號、地區、Email、營業點、備註與聯絡窗口
// 2. 新增「地區」動態篩選下拉選單、即時命中筆數提示與一鍵清除篩選
// 3. 會員總表直接完整呈現原系統延伸資料（原系統編號、卡號、地區、性別、生日、原價格／會員等級、積點、入會日、入會營業點、最近消費日），免開試算表
// =========================================================================
window.AdminCrm = Object.assign(window.AdminCrm || {}, {
  memberRegionFilter: 'ALL',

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
    desc.textContent = '直接對標原系統導入底檔之批價欄位與完整會員資料；支援電話、統編、姓名、公司名稱與地區即時檢索，免開試算表即可管理。';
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
    fBar.style.cssText = 'margin-bottom:12px; gap:8px; flex-wrap:wrap; align-items:center;';

    const searchInp = document.createElement('input');
    searchInp.type = 'text';
    searchInp.id = 'crm-member-search';
    searchInp.className = 'input-ctrl';
    searchInp.style.minWidth = '300px';
    searchInp.style.flex = '1 1 300px';
    searchInp.placeholder = '🔍 搜尋電話、統編、姓名、公司名稱、原編號(C0197)、MEYA編號、地區、Email或聯絡人...';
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

    const regionSel = document.createElement('select');
    regionSel.id = 'crm-member-region-filter';
    regionSel.className = 'input-ctrl';
    const defRegOpt = document.createElement('option');
    defRegOpt.value = 'ALL';
    defRegOpt.textContent = '全部地區';
    regionSel.appendChild(defRegOpt);
    regionSel.addEventListener('change', () => {
      this.memberRegionFilter = regionSel.value;
      this._renderMembersTable();
    });

    const btnResetFilter = document.createElement('button');
    btnResetFilter.type = 'button';
    btnResetFilter.className = 'btn btn-outline btn-xs';
    btnResetFilter.textContent = '✕ 清除篩選';
    btnResetFilter.addEventListener('click', () => {
      this.memberSearch = '';
      this.memberTypeFilter = 'ALL';
      this.memberTierFilter = 'ALL';
      this.memberRegionFilter = 'ALL';
      searchInp.value = '';
      typeSel.value = 'ALL';
      tierSel.value = 'ALL';
      regionSel.value = 'ALL';
      this._renderMembersTable();
    });

    const countBadge = document.createElement('span');
    countBadge.id = 'crm-member-count-badge';
    countBadge.style.cssText = 'font-size:12.5px; color:#475569; font-weight:600; margin-left:auto;';
    countBadge.textContent = '';

    fBar.appendChild(searchInp);
    fBar.appendChild(typeSel);
    fBar.appendChild(tierSel);
    fBar.appendChild(regionSel);
    fBar.appendChild(btnResetFilter);
    fBar.appendChild(countBadge);
    panelList.appendChild(fBar);

    const tWrap = document.createElement('div');
    tWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    [
      '會員編號 / 原編號',
      '客戶名稱 / 電話統編 / 地區個資',
      '聯絡窗口與 LIFF UID 綁定',
      '目前等級與主檔批價對標',
      '積點 / 消費與入會紀錄',
      '操作'
    ].forEach(txt => {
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
    if (sel) {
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
    }
    this._syncRegionFilterDropdown();
  },

  _syncRegionFilterDropdown: function() {
    const sel = document.getElementById('crm-member-region-filter');
    if (!sel) return;
    const prev = this.memberRegionFilter || sel.value || 'ALL';
    sel.textContent = '';

    const allOpt = document.createElement('option');
    allOpt.value = 'ALL';
    allOpt.textContent = '全部地區';
    sel.appendChild(allOpt);

    const counts = {};
    (this.members || []).forEach(m => {
      const reg = String(m.region || '').trim();
      if (!reg) return;
      counts[reg] = (counts[reg] || 0) + 1;
    });

    Object.keys(counts)
      .sort((a, b) => counts[b] - counts[a] || a.localeCompare(b, 'zh-Hant'))
      .forEach(reg => {
        const opt = document.createElement('option');
        opt.value = reg;
        opt.textContent = `📍 ${reg} (${counts[reg]})`;
        sel.appendChild(opt);
      });

    if (Array.from(sel.options).some(o => o.value === prev)) {
      sel.value = prev;
    } else {
      this.memberRegionFilter = 'ALL';
      sel.value = 'ALL';
    }
  },

  _renderMembersTable: function() {
    const tbody = document.getElementById('crm-members-tbody');
    if (!tbody) return;
    tbody.textContent = '';

    const kw = String(this.memberSearch || '').trim().toLowerCase();
    const kwDigits = kw.replace(/\D/g, '');
    const activeRegion = this.memberRegionFilter || 'ALL';

    const filtered = this.members.filter(m => {
      if (this.memberTypeFilter !== 'ALL' && m.memberType !== this.memberTypeFilter) return false;
      if (this.memberTierFilter !== 'ALL' && m.tier !== this.memberTierFilter) return false;
      if (activeRegion !== 'ALL' && String(m.region || '').trim() !== activeRegion) return false;

      if (kw) {
        const contactHaystack = (m.contacts || [])
          .map(c => `${c.name} ${c.role} ${c.phone} ${c.email} ${c.liffUid}`)
          .join(' ')
          .toLowerCase();
        const textHaystack = [
          m.member_id, m.legacyMemberId, m.cardNo, m.name, m.taxId, m.phone,
          m.email, m.region, m.gender, m.birthday, m.legacyPriceLevel,
          m.legacyMemberLevel, m.joinStore, m.note, contactHaystack
        ].join(' ').toLowerCase();

        let hit = textHaystack.includes(kw);
        if (!hit && kwDigits.length >= 3) {
          const digitHaystack = [
            m.taxId, m.phone, m.legacyMemberId, m.cardNo,
            (m.contacts || []).map(c => c.phone).join(' ')
          ].join(' ').replace(/\D/g, '');
          if (digitHaystack.includes(kwDigits)) hit = true;
        }
        if (!hit) return false;
      }
      return true;
    });

    const countBadge = document.getElementById('crm-member-count-badge');
    if (countBadge) {
      countBadge.textContent = this.loaded
        ? `顯示 ${filtered.length} / 共 ${this.members.length} 戶`
        : '';
    }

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

      // 第 1 欄：會員編號 / 類型 / 原系統編號與卡號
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

      if (m.legacyMemberId || m.cardNo) {
        const legDiv = document.createElement('div');
        legDiv.style.cssText = 'font-size:11.5px; color:#475569; margin-top:4px;';
        const parts = [];
        if (m.legacyMemberId) parts.push(`原編號：${m.legacyMemberId}`);
        if (m.cardNo && m.cardNo !== m.legacyMemberId) parts.push(`卡號：${m.cardNo}`);
        legDiv.textContent = parts.join(' ｜ ');
        tdId.appendChild(legDiv);
      }

      // 第 2 欄：客戶名稱 / 電話統編 / 地區、性別、生日、Email
      const tdName = document.createElement('td');
      const nameRow = document.createElement('div');
      nameRow.style.cssText = 'display:flex; align-items:center; gap:6px; flex-wrap:wrap;';
      const nameDiv = document.createElement('strong');
      nameDiv.textContent = m.name;
      nameRow.appendChild(nameDiv);
      if (m.region) {
        const regPill = document.createElement('span');
        regPill.className = 'pill pill-off';
        regPill.style.fontSize = '11px';
        regPill.textContent = `📍 ${m.region}`;
        nameRow.appendChild(regPill);
      }
      tdName.appendChild(nameRow);

      const keyDiv = document.createElement('div');
      keyDiv.style.cssText = 'font-size:12px; color:#2563eb; margin-top:2px;';
      const keyParts = [];
      if (m.taxId) keyParts.push(`統編：${m.taxId}`);
      if (m.phone) keyParts.push(`電話：${m.phone}`);
      keyDiv.textContent = keyParts.length > 0 ? keyParts.join(' ｜ ') : '（未填統編／電話）';
      tdName.appendChild(keyDiv);

      const metaParts = [];
      if (m.gender) metaParts.push(`性別：${m.gender}`);
      if (m.birthday) metaParts.push(`生日：${m.birthday}`);
      if (m.email) metaParts.push(m.email);
      if (metaParts.length > 0) {
        const metaDiv = document.createElement('div');
        metaDiv.style.cssText = 'font-size:11.5px; color:#64748b; margin-top:2px; word-break:break-all;';
        metaDiv.textContent = metaParts.join(' ｜ ');
        tdName.appendChild(metaDiv);
      }

      if (m.note) {
        const noteDiv = document.createElement('div');
        noteDiv.style.cssText = 'font-size:11px; color:#b45309; margin-top:2px;';
        noteDiv.textContent = `備註：${m.note}`;
        tdName.appendChild(noteDiv);
      }

      // 第 3 欄：聯絡窗口與 LIFF UID 綁定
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

      // 第 4 欄：目前等級與主檔批價對標 + 原系統等級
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

      if (m.legacyPriceLevel || m.legacyMemberLevel) {
        const legTierDiv = document.createElement('div');
        legTierDiv.style.cssText = 'font-size:11px; color:#64748b; margin-top:2px;';
        const ltParts = [];
        if (m.legacyPriceLevel) ltParts.push(`原價別：${m.legacyPriceLevel}`);
        if (m.legacyMemberLevel) ltParts.push(`原等級：${m.legacyMemberLevel}`);
        legTierDiv.textContent = ltParts.join(' ｜ ');
        tdTier.appendChild(legTierDiv);
      }

      // 第 5 欄：積點 / 消費 / 入會紀錄 / 購物車與狀態
      const tdCart = document.createElement('td');
      const statsDiv = document.createElement('div');
      statsDiv.style.cssText = 'font-size:12px; color:#0f172a; font-weight:600;';
      const pts = Number(m.points) || 0;
      const spent = Number(m.totalSpent) || 0;
      statsDiv.textContent = `積點：${pts.toLocaleString()} 點 ｜ 累計：${this._fmtMoney(spent)}`;
      tdCart.appendChild(statsDiv);

      if (m.lastPurchaseDate || m.joinDate || m.joinStore) {
        const dateDiv = document.createElement('div');
        dateDiv.style.cssText = 'font-size:11px; color:#475569; margin-top:2px; line-height:1.45;';
        const dParts = [];
        if (m.lastPurchaseDate) dParts.push(`最近消費：${m.lastPurchaseDate}`);
        if (m.joinDate) dParts.push(`入會：${m.joinDate}`);
        if (m.joinStore) dParts.push(`營業點：${m.joinStore}`);
        dateDiv.textContent = dParts.join(' ｜ ');
        tdCart.appendChild(dateDiv);
      }

      const statusWrap = document.createElement('div');
      statusWrap.style.cssText = 'margin-top:4px; display:flex; align-items:center; gap:6px; flex-wrap:wrap;';
      const cartPill = document.createElement('span');
      cartPill.className = 'pill ' + (m.cartQty > 0 ? 'pill-ready' : 'pill-off');
      cartPill.textContent = m.cartQty > 0 ? `🛒 購物車 ${m.cartQty} 件` : '購物車空';
      const stSpan = document.createElement('span');
      stSpan.style.cssText = 'font-size:11.5px; color:' + (m.status === '停用' ? '#dc2626' : '#16a34a') + '; font-weight:600;';
      stSpan.textContent = `● ${m.status}`;
      statusWrap.appendChild(cartPill);
      statusWrap.appendChild(stSpan);
      tdCart.appendChild(statusWrap);

      // 第 6 欄：操作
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
      btnEdit.textContent = '✏️ 完整資料 / 編輯';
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
