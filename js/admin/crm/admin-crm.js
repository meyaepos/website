/**
 * 檔案路徑：/js/admin/crm/admin-crm.js
 * 模組：會員系統與公司專屬購物車前端引擎（公司統編／個人電話雙軌 ＋ 多聯絡人與 LINE ID ＋ 申請審核 ＋ 歷史復購轉 POS 訂單）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 所有讀寫 API 皆經 AdminCore.apiPost 安全通道（POST JSON Body 驗證 Session），前端零硬編碼機密或資料庫 ID
 * 3. 登出時主動清空記憶體中的會員個資（統編、電話、Email、LINE ID）與購物車狀態，防止共用裝置殘留客資
 * 4. 購物車加品欄支援 2D 掃描器實體鍵位轉大寫純英數（免疫中文輸入法），送單前強制二次確認並顯示缺貨警戒與寄信回報
 */
window.AdminCrm = {
  loaded: false,
  isLoading: false,
  isSavingMember: false,
  isSubmittingOrder: false,

  kpis: null,
  members: [],
  tierRules: [],
  applications: [],

  // 會員列表與規則子分頁狀態
  memberSubTab: 'list', // 'list' | 'tiers'
  memberSearch: '',
  memberTypeFilter: 'ALL',
  memberTierFilter: 'ALL',
  editingMember: null,
  editingContacts: [],

  // 申請審核狀態
  appStatusFilter: '待審核',
  approvingApp: null,

  // 公司購物車與歷史復購狀態
  selectedMemberId: '',
  activeDetail: null, // { member, tierRules, cartItems, recentHistory, readdSummary }
  archiveHistoryRecords: [],
  archiveScannedSources: [],
  hasQueriedArchive: false,

  init: function() {
    this._ensureStyles();
    this._renderMembersScaffold();
    this._renderAppsScaffold();
    this._renderCartScaffold();
    this._ensureModals();

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-crm-members', () => this._onTabEnter('members'));
      AdminCore.onTabActivated('tab-crm-apps', () => this._onTabEnter('apps'));
      AdminCore.onTabActivated('tab-crm-cart', () => this._onTabEnter('cart'));
    }

    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', () => this.resetMemoryState());
    }
    const reloadBtn = document.getElementById('btn-reload');
    if (reloadBtn) {
      reloadBtn.addEventListener('click', () => {
        this.loaded = false;
        if (String(AdminState.activeTabId || '').startsWith('tab-crm-')) {
          this.loadOverview();
        }
      });
    }
  },

  resetMemoryState: function() {
    this.loaded = false;
    this.kpis = null;
    this.members = [];
    this.tierRules = [];
    this.applications = [];
    this.editingMember = null;
    this.editingContacts = [];
    this.approvingApp = null;
    this.selectedMemberId = '';
    this.activeDetail = null;
    this.archiveHistoryRecords = [];
    this.archiveScannedSources = [];
    this.hasQueriedArchive = false;

    this._closeAllModals();
    this._renderMembersTable();
    this._renderApplicationsTable();
    this._renderCartWorkspace();
  },

  _onTabEnter: function(section) {
    if (!AdminCore.getSessionToken()) return;
    if (!this.loaded && !this.isLoading) {
      this.loadOverview().then(() => {
        if (section === 'cart' && this.selectedMemberId) {
          this.loadMemberCartAndHistory(this.selectedMemberId);
        }
      });
    } else if (section === 'cart' && this.selectedMemberId && !this.activeDetail) {
      this.loadMemberCartAndHistory(this.selectedMemberId);
    }
  },

  // ================= 0. 共用工具與樣式 =================

  _normalizeCode: function(raw) {
    if (window.ScannerEngine && typeof ScannerEngine.normalizeCode === 'function') {
      return ScannerEngine.normalizeCode(raw);
    }
    let s = String(raw === null || raw === undefined ? '' : raw);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    return s.toUpperCase().replace(/[^A-Z0-9\-]/g, '').trim().slice(0, 64);
  },

  _fmtMoney: function(val) {
    const n = Number(val);
    return Number.isFinite(n) ? ('NT$ ' + Math.round(n).toLocaleString()) : 'NT$ 0';
  },

  _bindHybridScanInput: function(inputEl, onEnterCode, onInputChange) {
    if (!inputEl) return;
    let burstBuffer = '';
    let lastTime = 0;
    let fastStreak = 0;

    inputEl.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const now = Date.now();
      const delta = now - lastTime;
      lastTime = now;

      if (e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        const isFastScan = fastStreak >= 2 && burstBuffer.length >= 2;
        const resolved = isFastScan ? this._normalizeCode(burstBuffer) : String(inputEl.value || '').trim();
        burstBuffer = '';
        fastStreak = 0;
        if (resolved && typeof onEnterCode === 'function') {
          onEnterCode(resolved, isFastScan);
        }
        return;
      }

      if (delta > 110) {
        burstBuffer = '';
        fastStreak = 0;
      }

      if (window.ScannerEngine && typeof ScannerEngine.extractPhysicalKeyChar === 'function') {
        const ch = ScannerEngine.extractPhysicalKeyChar(e);
        if (ch) {
          if (delta <= 110) fastStreak++;
          burstBuffer = (burstBuffer + ch).slice(0, 64);
        }
      }
    });

    if (typeof onInputChange === 'function') {
      inputEl.addEventListener('input', () => onInputChange(inputEl.value));
    }
  },

  _ensureStyles: function() {
    if (document.getElementById('meya-crm-module-style')) return;
    const style = document.createElement('style');
    style.id = 'meya-crm-module-style';
    style.textContent = `
      .crm-kpi-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:12px; margin-bottom:16px; }
      .crm-kpi-box { background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; cursor:pointer; transition:border-color 0.15s ease; }
      .crm-kpi-box:hover { border-color:#64748b; }
      .crm-kpi-box.highlight { background:#fffbeb; border-color:#fde68a; }
      .crm-kpi-label { font-size:12px; color:#64748b; margin-bottom:4px; }
      .crm-kpi-val { font-size:21px; font-weight:700; color:#0f172a; }
      .crm-kpi-sub { font-size:11.5px; color:#64748b; margin-top:2px; }
      .crm-subtabs { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:14px; border-bottom:1px solid #e2e8f0; padding-bottom:10px; }
      .crm-subtab-btn { padding:7px 14px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#334155; font-size:13px; font-weight:600; cursor:pointer; }
      .crm-subtab-btn.active { background:#0f172a; color:#ffffff; border-color:#0f172a; }
      .crm-contact-row { display:grid; grid-template-columns:1.1fr 0.9fr 1.1fr 1.3fr 1.1fr auto auto; gap:6px; align-items:center; padding:8px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; margin-bottom:6px; }
      @media (max-width: 780px) { .crm-contact-row { grid-template-columns:1fr 1fr; } }
      .crm-account-banner { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px; padding:14px 16px; background:#f8fafc; border:1px solid #cbd5e1; border-radius:8px; margin-bottom:14px; }
      .crm-cart-split { display:grid; grid-template-columns:1.35fr 1fr; gap:16px; align-items:start; }
      @media (max-width: 1024px) { .crm-cart-split { grid-template-columns:1fr; } }
      .crm-panel-box { border:1px solid #e2e8f0; border-radius:8px; padding:14px; background:#ffffff; }
      .crm-panel-title { font-size:14.5px; font-weight:700; color:#0f172a; margin:0 0 10px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; }
      .crm-history-card { border:1px solid #e2e8f0; border-radius:8px; padding:10px 12px; margin-bottom:10px; background:#f8fafc; }
      .crm-history-head { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; }
      .crm-history-items { margin-top:8px; padding-top:8px; border-top:1px dashed #cbd5e1; display:flex; flex-direction:column; gap:5px; }
      .crm-history-item-line { display:flex; justify-content:space-between; align-items:center; gap:8px; font-size:12.5px; background:#ffffff; padding:5px 8px; border-radius:5px; border:1px solid #e2e8f0; }
      .crm-ac-wrap { position:relative; flex:1; min-width:220px; }
      .crm-ac-list { position:absolute; left:0; right:0; top:100%; margin-top:4px; background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; box-shadow:0 10px 24px rgba(15,23,42,0.14); max-height:250px; overflow-y:auto; z-index:45; display:none; }
      .crm-ac-list.open { display:block; }
      .crm-ac-item { display:flex; justify-content:space-between; align-items:center; gap:8px; padding:8px 12px; border-bottom:1px solid #f1f5f9; cursor:pointer; font-size:12.5px; }
      .crm-ac-item:hover { background:#eff6ff; }
    `;
    document.head.appendChild(style);
  },

  // ================= 1. 載入後端會員總覽 =================

  loadOverview: async function() {
    if (this.isLoading) return;
    this.isLoading = true;
    this._setSyncBusy(true);

    try {
      const json = await AdminCore.apiPost('getCrmOverview', {});
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message || '讀取會員資料失敗');
      }

      const d = json.data || {};
      this.kpis = d.kpis || null;
      this.members = Array.isArray(d.members) ? d.members : [];
      this.tierRules = Array.isArray(d.tierRules) ? d.tierRules : [];
      this.applications = Array.isArray(d.applications) ? d.applications : [];
      this.loaded = true;

      this._updatePendingAppBadge();
      this._renderMembersKpis();
      this._syncTierFilterDropdown();
      this._renderMembersTable();
      this._renderTierRulesEditor();
      this._renderApplicationsTable();
      this._syncCartMemberDropdown();
    } catch (err) {
      this._renderTableError('crm-members-tbody', 6, '讀取會員系統失敗：' + err.message);
    } finally {
      this.isLoading = false;
      this._setSyncBusy(false);
    }
  },

  _setSyncBusy: function(busy) {
    ['btn-crm-reload-members', 'btn-crm-reload-apps'].forEach(id => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.disabled = busy;
      btn.textContent = busy ? '⏳ 同步中...' : '🔄 同步會員資料';
    });
  },

  _updatePendingAppBadge: function() {
    const badge = document.getElementById('nav-crm-app-badge');
    if (!badge) return;
    const cnt = this.applications.filter(a => a.status === '待審核').length;
    badge.textContent = String(cnt);
    badge.style.display = cnt > 0 ? 'inline-block' : 'none';
  },

  _renderTableError: function(tbodyId, cols, msg) {
    const tbody = document.getElementById(tbodyId);
    if (!tbody) return;
    tbody.textContent = '';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = cols;
    td.className = 'empty-cell';
    td.style.color = '#dc2626';
    td.textContent = msg;
    tr.appendChild(td);
    tbody.appendChild(tr);
  },

  runInitCrmSchema: async function() {
    if (!confirm('確定要檢查並初始化 DB_CRM 的 5 張標準分頁與 4 級預設批價規則嗎？\n（已有資料絕不會被覆蓋）')) return;
    try {
      const json = await AdminCore.apiPost('initCrmSchema', {});
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      alert('✅ ' + (json.message || '初始化完成'));
      await this.loadOverview();
    } catch (err) {
      alert('❌ 初始化失敗：' + err.message);
    }
  },

  // ================= 2. 分頁一：會員資料與分級管理 (`tab-crm-members`) =================

  _renderMembersScaffold: function() {
    const root = document.getElementById('crm-members-root');
    if (!root) return;
    root.textContent = '';

    const head = document.createElement('div');
    head.className = 'card-head';

    const titleWrap = document.createElement('div');
    const h3 = document.createElement('h3');
    h3.textContent = '會員資料、公司多聯絡人與經銷分級管理（MEYA000001 起編）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '公司經銷以「8 碼統編」對標、個人經銷以「電話」對標；同一公司可綁定多位負責人／採購／會計與官方 LINE ID。';
    titleWrap.appendChild(h3);
    titleWrap.appendChild(desc);

    const tools = document.createElement('div');
    tools.className = 'toolbar-group';
    tools.style.gap = '8px';

    const btnCreate = document.createElement('button');
    btnCreate.type = 'button';
    btnCreate.className = 'btn btn-success';
    btnCreate.textContent = '＋ 新增公司／個人會員';
    btnCreate.addEventListener('click', () => this.openMemberModal(null));

    const btnInit = document.createElement('button');
    btnInit.type = 'button';
    btnInit.className = 'btn btn-outline';
    btnInit.textContent = '⚙️ 檢查欄位';
    btnInit.addEventListener('click', () => this.runInitCrmSchema());

    const btnReload = document.createElement('button');
    btnReload.type = 'button';
    btnReload.id = 'btn-crm-reload-members';
    btnReload.className = 'btn btn-primary';
    btnReload.textContent = '🔄 同步會員資料';
    btnReload.addEventListener('click', () => this.loadOverview());

    tools.appendChild(btnCreate);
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
    btnList.textContent = '👥 會員主檔與聯絡窗口總表';
    btnList.addEventListener('click', () => this._switchMemberSubTab('list'));

    const btnTiers = document.createElement('button');
    btnTiers.type = 'button';
    btnTiers.id = 'btn-crm-sub-tiers';
    btnTiers.className = 'crm-subtab-btn';
    btnTiers.textContent = '🏆 經銷等級門檻與批價規則設定';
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
    searchInp.placeholder = '搜尋統編、電話、公司/客戶名、MEYA編號或 LINE ID...';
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
    ['會員編號 / 類型', '客戶名稱 / 搜尋對標鍵', '聯絡人與官方 LINE ID', '目前等級與批價規則', '購物車 / 狀態', '操作'].forEach(txt => {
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
    initTd.textContent = '切換至此分頁時自動載入會員資料...';
    initTr.appendChild(initTd);
    tbody.appendChild(initTr);
    tbl.appendChild(tbody);
    tWrap.appendChild(tbl);
    panelList.appendChild(tWrap);
    root.appendChild(panelList);

    // 子面板 B：等級規則設定
    const panelTiers = document.createElement('div');
    panelTiers.id = 'crm-panel-tier-rules';
    panelTiers.style.display = 'none';

    const tNote = document.createElement('p');
    tNote.className = 'card-desc';
    tNote.style.marginBottom = '10px';
    tNote.textContent = '設定不同統計週期與累計消費門檻對應的經銷等級與預設批價欄位（若該商品未填特定批價欄，則自動依定價 × 預設折扣率計算）。';
    panelTiers.appendChild(tNote);

    const tierWrap = document.createElement('div');
    tierWrap.className = 'table-wrap';
    const tierTbl = document.createElement('table');
    const tierHead = document.createElement('thead');
    const thTr = document.createElement('tr');
    ['等級名稱', '統計週期(天)', '升級門檻金額(NT$)', '對應批價欄位', '無批價時預設折數(0.01~1)', '排序', '規則說明'].forEach(txt => {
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
        priceField: '批價C',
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
    btnSaveTiers.textContent = '💾 儲存等級批價規則';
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
          .map(c => `${c.name} ${c.role} ${c.phone} ${c.email} ${c.lineId}`)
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
      td.textContent = this.loaded ? '沒有符合條件的會員資料' : '載入會員資料中...';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    filtered.forEach(m => {
      const tr = document.createElement('tr');

      // 1. 會員編號 / 類型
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

      // 2. 客戶名稱 / 搜尋對標鍵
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

      // 3. 聯絡人與官方 LINE ID
      const tdContacts = document.createElement('td');
      const contacts = Array.isArray(m.contacts) ? m.contacts : [];
      if (contacts.length === 0) {
        const emptySpan = document.createElement('span');
        emptySpan.style.cssText = 'font-size:12px; color:#94a3b8;';
        emptySpan.textContent = '尚未設定聯絡人';
        tdContacts.appendChild(emptySpan);
      } else {
        contacts.slice(0, 2).forEach(c => {
          const line = document.createElement('div');
          line.style.cssText = 'font-size:12px; color:#334155; margin-bottom:2px;';
          line.textContent = `${c.name}（${c.role || '窗口'}）${c.lineId ? ' ｜ LINE: ' + c.lineId : ''}`;
          tdContacts.appendChild(line);
        });
        if (contacts.length > 2) {
          const more = document.createElement('div');
          more.style.cssText = 'font-size:11px; color:#2563eb;';
          more.textContent = `＋ 另有 ${contacts.length - 2} 位聯絡窗口`;
          tdContacts.appendChild(more);
        }
      }

      // 4. 等級與批價規則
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
      const extraText = (m.extraDiscount > 0 && m.extraDiscount < 1) ? ` × 專屬 ${(m.extraDiscount * 100).toFixed(0)} 折` : '';
      priceSub.textContent = `批價欄：${m.priceField === 'price' ? '零售定價' : m.priceField}${extraText}`;
      tdTier.appendChild(tierPill);
      tdTier.appendChild(lockBadge);
      tdTier.appendChild(priceSub);

      // 5. 購物車 / 狀態
      const tdCart = document.createElement('td');
      const cartPill = document.createElement('span');
      cartPill.className = 'pill ' + (m.cartQty > 0 ? 'pill-ready' : 'pill-off');
      cartPill.textContent = m.cartQty > 0 ? `🛒 購物車 ${m.cartQty} 件` : '購物車空';
      const stDiv = document.createElement('div');
      stDiv.style.cssText = 'font-size:11.5px; color:#64748b; margin-top:3px;';
      stDiv.textContent = `狀態：${m.status}`;
      tdCart.appendChild(cartPill);
      tdCart.appendChild(stDiv);

      // 6. 操作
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
      btnEdit.addEventListener('click', () => this.openMemberModal(m));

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

  _renderTierRulesEditor: function() {
    const tbody = document.getElementById('crm-tiers-tbody');
    if (!tbody) return;
    tbody.textContent = '';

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
      [
        { v: 'price', l: 'price (零售定價)' },
        { v: '批價A', l: '批價A (初階經銷)' },
        { v: '批價B', l: '批價B (進階經銷)' },
        { v: '批價C', l: '批價C (VIP經銷)' }
      ].forEach(o => {
        const opt = document.createElement('option');
        opt.value = o.v;
        opt.textContent = o.l;
        if ((rule.priceField || 'price') === o.v) opt.selected = true;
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
      alert('✅ ' + (json.message || '等級批價規則已更新'));
      await this.loadOverview();
    } catch (err) {
      alert('❌ 儲存失敗：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '💾 儲存等級批價規則'; }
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
    h3.textContent = '會員申請審核區（獨立申請分頁・核准自動配發 MEYA 六碼編號）';
    const desc = document.createElement('p');
    desc.className = 'card-desc';
    desc.textContent = '顧客提交之會員申請資料（含統編、聯絡人、Email 與官方 LINE ID）獨立暫存於此，管理員核准並指定批價等級後才轉入正式會員主檔。';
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
    btnNewApp.addEventListener('click', () => this.openNewApplicationModal());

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
    ['申請時間 / 單號', '類型 / 客戶名稱', '統編 / 電話', '聯絡人 / 官方 LINE ID', 'Email / 備註', '審核狀態', '操作'].forEach(txt => {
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

    const list = this.applications.filter(a =>
      this.appStatusFilter === 'ALL' || a.status === this.appStatusFilter
    );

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
      lLine.style.cssText = 'font-size:11.5px; color:#15803d;';
      lLine.textContent = app.lineId ? ('官方 LINE ID：' + app.lineId) : '（未填 LINE ID）';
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
        btnApprove.addEventListener('click', () => this.openApproveModal(app));

        const btnReject = document.createElement('button');
        btnReject.type = 'button';
        btnReject.className = 'btn btn-danger btn-xs';
        btnReject.textContent = '✕ 婉拒';
        btnReject.addEventListener('click', () => this.rejectApplication(app));

        tdAct.appendChild(btnApprove);
        tdAct.appendChild(btnReject);
      } else {
        tdAct.textContent = app.reviewedBy ? `${app.reviewedBy}` : '已處理';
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

    // 會員帳戶選擇列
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
      if (this.selectedMemberId) {
        this.loadMemberCartAndHistory(this.selectedMemberId);
      } else {
        this.activeDetail = null;
        this._renderCartWorkspace();
      }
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
    defOpt.textContent = list.length > 0
      ? `-- 請選擇公司／會員帳戶（符合 ${list.length} 戶）--`
      : '-- 尚無符合之會員帳戶，請先至「會員資料」建立 --';
    sel.appendChild(defOpt);

    list.forEach(m => {
      const opt = document.createElement('option');
      opt.value = m.member_id;
      const keyLabel = m.memberType === '公司經銷' ? `統編:${m.taxId}` : `電話:${m.phone}`;
      const cartTag = m.cartQty > 0 ? ` [🛒${m.cartQty}件]` : '';
      opt.textContent = `[${m.member_id}] ${m.name}（${keyLabel}｜${m.tier}）${cartTag}`;
      if (m.member_id === this.selectedMemberId) opt.selected = true;
      sel.appendChild(opt);
    });

    // 若輸入完整 8 碼統編或完整電話且唯一命中，自動切換載入該公司購物車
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
      loadDiv.textContent = `⏳ 正在載入 [${memberId}] 的公司專屬購物車、最新可用庫存與過往消費紀錄...`;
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

    // 1. 帳戶身份與對標資訊橫幅
    const banner = document.createElement('div');
    banner.className = 'crm-account-banner';

    const leftInfo = document.createElement('div');
    const titleLine = document.createElement('div');
    titleLine.style.cssText = 'font-size:15px; font-weight:700; color:#0f172a;';
    titleLine.textContent = `${m.name}（${m.member_id}）`;

    const subLine = document.createElement('div');
    subLine.style.cssText = 'font-size:12.5px; color:#475569; margin-top:3px;';
    const keyDesc = m.memberType === '公司經銷' ? `公司統一編號：${m.taxId}` : `個人聯絡電話：${m.phone}`;
    const mailDesc = m.email ? `通知信箱：${m.email}` : '⚠️ 未設定通知 Email（送單將僅寄給管理員）';
    subLine.textContent = `${keyDesc} ｜ 等級：${m.tier}（預設抓 ${m.priceField === 'price' ? '零售定價' : m.priceField}）｜ ${mailDesc}`;

    leftInfo.appendChild(titleLine);
    leftInfo.appendChild(subLine);

    const rightBtns = document.createElement('div');
    rightBtns.className = 'toolbar-group';
    const btnEditMember = document.createElement('button');
    btnEditMember.type = 'button';
    btnEditMember.className = 'btn btn-outline btn-xs';
    btnEditMember.textContent = '✏️ 調整等級／聯絡人';
    btnEditMember.addEventListener('click', () => this.openMemberModal(m));
    rightBtns.appendChild(btnEditMember);

    banner.appendChild(leftInfo);
    banner.appendChild(rightBtns);
    ws.appendChild(banner);

    // 2. 左右雙欄：左「公司專屬購物車與結帳轉單」、右「過往消費與一鍵復購」
    const split = document.createElement('div');
    split.className = 'crm-cart-split';

    split.appendChild(this._buildCartColumn(m, cartItems));
    split.appendChild(this._buildHistoryColumn(m));
    ws.appendChild(split);
  },

  _buildCartColumn: function(member, cartItems) {
    const box = document.createElement('div');
    box.className = 'crm-panel-box';

    const title = document.createElement('div');
    title.className = 'crm-panel-title';
    const tSpan = document.createElement('span');
    tSpan.textContent = `🛒 公司專屬購物車（共 ${cartItems.length} 項商品）`;
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-outline btn-xs';
    clearBtn.textContent = '🧹 清空購物車';
    clearBtn.disabled = cartItems.length === 0;
    clearBtn.addEventListener('click', async () => {
      if (!confirm(`確定要清空「${member.name}」的專屬購物車嗎？`)) return;
      try {
        const json = await AdminCore.apiPost('clearMemberCart', { member_id: member.member_id });
        if (json.status !== 'success') throw new Error(json.message);
        this.activeDetail = json.data;
        this._renderCartWorkspace();
        this.loadOverview();
      } catch (err) {
        alert('❌ 清空失敗：' + err.message);
      }
    });
    title.appendChild(tSpan);
    title.appendChild(clearBtn);
    box.appendChild(title);

    // 加入商品列（支援 2D 掃描器刷 QR Code 或輸入關鍵字）
    const addBar = document.createElement('div');
    addBar.className = 'toolbar-group';
    addBar.style.cssText = 'margin-bottom:10px; gap:6px; align-items:flex-start; flex-wrap:wrap;';

    const acWrap = document.createElement('div');
    acWrap.className = 'crm-ac-wrap';
    const prodInp = document.createElement('input');
    prodInp.type = 'text';
    prodInp.id = 'crm-cart-prod-input';
    prodInp.className = 'input-ctrl full-width';
    prodInp.placeholder = '📷 刷入商品 QR Code 或輸入編號／品名加入購物車...';
    const acList = document.createElement('div');
    acList.id = 'crm-cart-ac-list';
    acList.className = 'crm-ac-list';
    acWrap.appendChild(prodInp);
    acWrap.appendChild(acList);

    const qtyInp = document.createElement('input');
    qtyInp.type = 'number';
    qtyInp.id = 'crm-cart-add-qty';
    qtyInp.className = 'input-ctrl';
    qtyInp.min = '1';
    qtyInp.value = '1';
    qtyInp.style.width = '68px';

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-primary';
    addBtn.textContent = '＋ 加入';

    const submitAddProduct = async rawVal => {
      const clean = String(rawVal || '').trim();
      if (!clean) return;
      const norm = this._normalizeCode(clean);
      const products = AdminState.products || [];
      const hit = products.find(p => this._normalizeCode(p.id) === norm) ||
        products.find(p => String(p.name || '').toLowerCase().includes(clean.toLowerCase()));
      if (!hit) {
        if (window.ScannerEngine) ScannerEngine.feedback('error');
        alert(`查無商品「${clean}」`);
        return;
      }
      const q = Math.max(1, parseInt(qtyInp.value, 10) || 1);
      prodInp.value = '';
      acList.classList.remove('open');
      if (window.ScannerEngine) ScannerEngine.feedback('ok');
      await this._upsertCartItem(member.member_id, hit.id, 'add', q);
    };

    this._bindHybridScanInput(prodInp, val => submitAddProduct(val), val => {
      this._renderProductAutocomplete(acList, val, prod => {
        prodInp.value = '';
        acList.classList.remove('open');
        const q = Math.max(1, parseInt(qtyInp.value, 10) || 1);
        this._upsertCartItem(member.member_id, prod.id, 'add', q);
      });
    });
    addBtn.addEventListener('click', () => submitAddProduct(prodInp.value));

    addBar.appendChild(acWrap);
    addBar.appendChild(qtyInp);
    addBar.appendChild(addBtn);
    box.appendChild(addBar);

    // 購物車明細表
    const tWrap = document.createElement('div');
    tWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號 / 品名', '等級批價(可調)', '數量', '可用庫存狀態', '小計', '刪'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    let totalAmount = 0;
    let shortageCount = 0;

    if (cartItems.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'empty-cell';
      td.textContent = '目前購物車為空（可於上方刷碼加入，或從右側過往消費紀錄一鍵復購）';
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      cartItems.forEach(item => {
        totalAmount += Number(item.subtotal || 0);
        if (item.isShortage) shortageCount++;

        const tr = document.createElement('tr');

        const tdProd = document.createElement('td');
        const idEl = document.createElement('strong');
        idEl.textContent = item.productId;
        const nameEl = document.createElement('div');
        nameEl.style.cssText = 'font-size:12px; color:#475569;';
        nameEl.textContent = item.name;
        tdProd.appendChild(idEl);
        tdProd.appendChild(nameEl);

        const tdPrice = document.createElement('td');
        const pInp = document.createElement('input');
        pInp.type = 'number';
        pInp.min = '0';
        pInp.className = 'input-ctrl';
        pInp.style.width = '84px';
        pInp.value = String(item.unitPrice);
        pInp.title = `零售定價 NT$ ${Number(item.retailPrice || 0).toLocaleString()}`;
        pInp.addEventListener('change', () => {
          const newP = Math.max(0, Number(pInp.value) || 0);
          this._upsertCartItem(member.member_id, item.productId, 'set', item.qty, newP);
        });
        tdPrice.appendChild(pInp);

        const tdQty = document.createElement('td');
        const qInp = document.createElement('input');
        qInp.type = 'number';
        qInp.min = '0';
        qInp.className = 'input-ctrl';
        qInp.style.width = '66px';
        qInp.value = String(item.qty);
        qInp.addEventListener('change', () => {
          const newQ = Math.max(0, Math.floor(Number(qInp.value) || 0));
          this._upsertCartItem(member.member_id, item.productId, 'set', newQ, item.unitPrice);
        });
        tdQty.appendChild(qInp);

        const tdStock = document.createElement('td');
        const stPill = document.createElement('span');
        if (item.isShortage) {
          stPill.className = 'pill pill-wait';
          stPill.textContent = `⚠️ 可用 ${item.availableStock}（缺 ${item.shortageQty}）`;
        } else {
          stPill.className = 'pill pill-ok';
          stPill.textContent = `充足（可用 ${item.availableStock}）`;
        }
        tdStock.appendChild(stPill);

        const tdSub = document.createElement('td');
        tdSub.style.fontWeight = '700';
        tdSub.textContent = this._fmtMoney(item.subtotal);

        const tdDel = document.createElement('td');
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-danger btn-xs';
        delBtn.textContent = '✕';
        delBtn.addEventListener('click', () => {
          this._upsertCartItem(member.member_id, item.productId, 'set', 0);
        });
        tdDel.appendChild(delBtn);

        tr.appendChild(tdProd);
        tr.appendChild(tdPrice);
        tr.appendChild(tdQty);
        tr.appendChild(tdStock);
        tr.appendChild(tdSub);
        tr.appendChild(tdDel);
        tbody.appendChild(tr);
      });
    }

    tbl.appendChild(tbody);
    tWrap.appendChild(tbl);
    box.appendChild(tWrap);

    // 庫存不足預警提示條
    if (shortageCount > 0) {
      const warnBanner = document.createElement('div');
      warnBanner.style.cssText = 'margin-top:10px; padding:10px 12px; border-radius:6px; background:#fef2f2; border:1px solid #fecaca; color:#991b1b; font-size:12.5px; line-height:1.6;';
      warnBanner.textContent = `⚠️ 注意：目前購物車中有 ${shortageCount} 項商品超過現有可用庫存。送出訂單時系統將自動保留現有可用量（絕不變負數），並將整筆訂單送入 POS「🚨 警戒待確認區」與發信通知買賣雙方聯繫官方 LINE 確認交期。`;
      box.appendChild(warnBanner);
    }

    // 送出訂單表單區
    const checkoutBox = document.createElement('div');
    checkoutBox.style.cssText = 'margin-top:12px; padding:12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;';

    const metaGrid = document.createElement('div');
    metaGrid.style.cssText = 'display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:8px; margin-bottom:10px;';

    // 聯絡人選單
    const cWrap = document.createElement('div');
    const cLbl = document.createElement('label');
    cLbl.className = 'field-label';
    cLbl.textContent = '下單聯絡人';
    const cSel = document.createElement('select');
    cSel.id = 'crm-order-contact-select';
    cSel.className = 'input-ctrl full-width';
    const contacts = Array.isArray(member.contacts) ? member.contacts : [];
    if (contacts.length === 0) {
      const opt = document.createElement('option');
      opt.value = member.name;
      opt.textContent = member.name;
      cSel.appendChild(opt);
    } else {
      contacts.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c.name;
        opt.textContent = `${c.name}（${c.role || '窗口'}）`;
        cSel.appendChild(opt);
      });
    }
    cWrap.appendChild(cLbl);
    cWrap.appendChild(cSel);

    // 銷售人員
    const sWrap = document.createElement('div');
    const sLbl = document.createElement('label');
    sLbl.className = 'field-label';
    sLbl.textContent = '負責銷售人員';
    const sInp = document.createElement('input');
    sInp.type = 'text';
    sInp.id = 'crm-order-salesperson';
    sInp.className = 'input-ctrl full-width';
    sInp.placeholder = '填入銷售人員姓名';
    sWrap.appendChild(sLbl);
    sWrap.appendChild(sInp);

    // 訂單備註
    const nWrap = document.createElement('div');
    const nLbl = document.createElement('label');
    nLbl.className = 'field-label';
    nLbl.textContent = '訂單備註';
    const nInp = document.createElement('input');
    nInp.type = 'text';
    nInp.id = 'crm-order-note';
    nInp.className = 'input-ctrl full-width';
    nInp.placeholder = '例：貨到通知、門市自取';
    nWrap.appendChild(nLbl);
    nWrap.appendChild(nInp);

    metaGrid.appendChild(cWrap);
    metaGrid.appendChild(sWrap);
    metaGrid.appendChild(nWrap);
    checkoutBox.appendChild(metaGrid);

    const footRow = document.createElement('div');
    footRow.style.cssText = 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;';

    const totalStrong = document.createElement('strong');
    totalStrong.style.cssText = 'font-size:16px; color:#0f172a;';
    totalStrong.textContent = `購物車預計總額：${this._fmtMoney(totalAmount)}`;

    const btnCheckout = document.createElement('button');
    btnCheckout.type = 'button';
    btnCheckout.id = 'btn-crm-checkout-order';
    btnCheckout.className = 'btn btn-success';
    btnCheckout.disabled = cartItems.length === 0;
    btnCheckout.textContent = '🚀 送出訂單轉入 POS（並清零購物車）';
    btnCheckout.addEventListener('click', () => this.checkoutCurrentMemberCart());

    footRow.appendChild(totalStrong);
    footRow.appendChild(btnCheckout);
    checkoutBox.appendChild(footRow);
    box.appendChild(checkoutBox);

    return box;
  },

  _buildHistoryColumn: function(member) {
    const box = document.createElement('div');
    box.className = 'crm-panel-box';

    const title = document.createElement('div');
    title.className = 'crm-panel-title';
    const tSpan = document.createElement('span');
    tSpan.textContent = '📜 過往消費紀錄（點擊直接加入購物車復購）';
    title.appendChild(tSpan);
    box.appendChild(title);

    // 6 個月前歷史歸檔查詢列
    const arcBar = document.createElement('div');
    arcBar.className = 'toolbar-group';
    arcBar.style.cssText = 'margin-bottom:10px; gap:6px; flex-wrap:wrap;';

    const periodInp = document.createElement('input');
    periodInp.type = 'text';
    periodInp.id = 'crm-archive-period-input';
    periodInp.className = 'input-ctrl';
    periodInp.style.width = '140px';
    periodInp.placeholder = '年月篩選（如 2026-05）';

    const btnQueryArc = document.createElement('button');
    btnQueryArc.type = 'button';
    btnQueryArc.id = 'btn-crm-query-archive';
    btnQueryArc.className = 'btn btn-info btn-xs';
    btnQueryArc.textContent = '🗄️ 查詢 6 個月前歷史歸檔';
    btnQueryArc.addEventListener('click', async () => {
      btnQueryArc.disabled = true;
      btnQueryArc.textContent = '⏳ 跨檔查詢歸檔中...';
      try {
        const json = await AdminCore.apiPost('queryMemberArchiveHistory', {
          member_id: member.member_id,
          matchKey: member.matchKey,
          archivePeriod: periodInp.value.trim()
        });
        if (json.status !== 'success') throw new Error(json.message);
        const d = json.data || {};
        this.hasQueriedArchive = true;
        this.archiveHistoryRecords = Array.isArray(d.records) ? d.records : [];
        this.archiveScannedSources = Array.isArray(d.scannedSources) ? d.scannedSources : [];
        this._renderCartWorkspace();
      } catch (err) {
        alert('❌ 查詢歷史歸檔失敗：' + err.message);
      } finally {
        btnQueryArc.disabled = false;
        btnQueryArc.textContent = '🗄️ 查詢 6 個月前歷史歸檔';
      }
    });

    arcBar.appendChild(periodInp);
    arcBar.appendChild(btnQueryArc);
    box.appendChild(arcBar);

    const records = this.hasQueriedArchive
      ? this.archiveHistoryRecords
      : (Array.isArray(this.activeDetail.recentHistory) ? this.activeDetail.recentHistory : []);

    if (this.hasQueriedArchive && this.archiveScannedSources.length > 0) {
      const srcNote = document.createElement('div');
      srcNote.style.cssText = 'font-size:11.5px; color:#2563eb; margin-bottom:8px;';
      srcNote.textContent = '已檢索資料來源：' + this.archiveScannedSources.join('、');
      box.appendChild(srcNote);
    }

    if (records.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-cell';
      empty.textContent = this.hasQueriedArchive
        ? '近 6 個月與歷史歸檔庫中皆查無此會員消費紀錄'
        : '近 6 個月尚無消費紀錄（可點上方按鈕查詢 6 個月前歷史歸檔）';
      box.appendChild(empty);
      return box;
    }

    records.forEach(rec => {
      const card = document.createElement('div');
      card.className = 'crm-history-card';

      const cHead = document.createElement('div');
      cHead.className = 'crm-history-head';

      const info = document.createElement('div');
      const dTitle = document.createElement('strong');
      dTitle.style.fontSize = '13px';
      dTitle.textContent = `${rec.docId}（${rec.docType}）`;
      const dSub = document.createElement('div');
      dSub.style.cssText = 'font-size:11.5px; color:#64748b;';
      dSub.textContent = `${rec.date} ｜ ${rec.sourceLabel} ｜ 金額 ${this._fmtMoney(rec.totalAmount)}`;
      info.appendChild(dTitle);
      info.appendChild(dSub);

      const btnReaddAll = document.createElement('button');
      btnReaddAll.type = 'button';
      btnReaddAll.className = 'btn btn-success btn-xs';
      btnReaddAll.textContent = '🛒 整單加入購物車';
      btnReaddAll.disabled = !Array.isArray(rec.items) || rec.items.length === 0;
      btnReaddAll.addEventListener('click', () => {
        this._readdItemsToCart(member.member_id, rec.items);
      });

      cHead.appendChild(info);
      cHead.appendChild(btnReaddAll);
      card.appendChild(cHead);

      if (Array.isArray(rec.items) && rec.items.length > 0) {
        const itemsWrap = document.createElement('div');
        itemsWrap.className = 'crm-history-items';

        rec.items.forEach(it => {
          const line = document.createElement('div');
          line.className = 'crm-history-item-line';

          const left = document.createElement('span');
          left.textContent = `[${it.productId}] ${it.name} × ${it.qty}（原購 ${this._fmtMoney(it.unitPrice)}）`;

          const btnOne = document.createElement('button');
          btnOne.type = 'button';
          btnOne.className = 'btn btn-outline btn-xs';
          btnOne.textContent = '＋ 復購';
          btnOne.addEventListener('click', () => {
            this._readdItemsToCart(member.member_id, [{ productId: it.productId, qty: it.qty }]);
          });

          line.appendChild(left);
          line.appendChild(btnOne);
          itemsWrap.appendChild(line);
        });

        card.appendChild(itemsWrap);
      }

      box.appendChild(card);
    });

    return box;
  },

  _renderProductAutocomplete: function(listEl, rawQuery, onPick) {
    if (!listEl) return;
    const q = String(rawQuery || '').trim().toLowerCase();
    const qNorm = this._normalizeCode(rawQuery).toLowerCase();
    listEl.textContent = '';

    if (!q) {
      listEl.classList.remove('open');
      return;
    }

    const matches = (AdminState.products || []).filter(p => {
      const idLow = String(p.id || '').toLowerCase();
      const normLow = this._normalizeCode(p.id).toLowerCase();
      const nameLow = String(p.name || '').toLowerCase();
      return idLow.includes(q) || (qNorm && normLow.includes(qNorm)) || nameLow.includes(q);
    }).slice(0, 12);

    if (matches.length === 0) {
      listEl.classList.remove('open');
      return;
    }

    matches.forEach(p => {
      const row = document.createElement('div');
      row.className = 'crm-ac-item';
      const left = document.createElement('span');
      left.textContent = `[${p.id}] ${p.name}`;
      const right = document.createElement('span');
      right.style.cssText = 'font-size:11.5px; color:#64748b;';
      const avail = p['可用庫存'] !== undefined && p['可用庫存'] !== '' ? p['可用庫存'] : (p['庫存數量'] ?? '-');
      right.textContent = `定價 $${Number(p.price || 0).toLocaleString()} ｜ 可用 ${avail}`;
      row.appendChild(left);
      row.appendChild(right);
      row.addEventListener('click', () => onPick(p));
      listEl.appendChild(row);
    });
    listEl.classList.add('open');
  },

  _upsertCartItem: async function(memberId, productId, mode, qty, customPrice) {
    try {
      const payload = {
        member_id: memberId,
        productId: productId,
        mode: mode,
        qty: qty
      };
      if (customPrice !== undefined) payload.customPrice = customPrice;

      const json = await AdminCore.apiPost('upsertMemberCartItem', payload);
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      this.activeDetail = json.data;
      this._renderCartWorkspace();
      this.loadOverview();
    } catch (err) {
      alert('❌ 更新購物車失敗：' + err.message);
    }
  },

  _readdItemsToCart: async function(memberId, items) {
    try {
      const json = await AdminCore.apiPost('readdHistoryToCart', {
        member_id: memberId,
        items: items.map(it => ({ productId: it.productId, qty: it.qty }))
      });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      this.activeDetail = json.data;
      this._renderCartWorkspace();
      this.loadOverview();

      const sum = (json.data && json.data.readdSummary) ? json.data.readdSummary : {};
      const lines = [`✅ 已將 ${sum.addedCount || 0} 項歷史商品依「現行等級批價」加入公司購物車！`];
      if (Array.isArray(sum.warnings) && sum.warnings.length > 0) {
        lines.push('\n⚠️ 庫存／品項提醒：');
        sum.warnings.forEach(w => lines.push('• ' + w));
      }
      alert(lines.join('\n'));
    } catch (err) {
      alert('❌ 復購加入購物車失敗：' + err.message);
    }
  },

  checkoutCurrentMemberCart: async function() {
    if (this.isSubmittingOrder || !this.activeDetail || !this.activeDetail.member) return;
    const member = this.activeDetail.member;
    const contactName = (document.getElementById('crm-order-contact-select').value || '').trim();
    const salesPerson = (document.getElementById('crm-order-salesperson').value || '').trim();
    const note = (document.getElementById('crm-order-note').value || '').trim();

    if (!confirm(`確定要將「${member.name}」的購物車送出轉入 POS 訂單資料庫嗎？\n（送出後將自動預扣庫存、寄出確認信，並清空此購物車）`)) {
      return;
    }

    this.isSubmittingOrder = true;
    const btn = document.getElementById('btn-crm-checkout-order');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 檢核庫存並轉入 POS 訂單中...'; }

    try {
      const json = await AdminCore.apiPost('checkoutMemberCart', {
        member_id: member.member_id,
        contactName: contactName,
        salesPerson: salesPerson,
        note: note
      });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }

      const d = json.data || {};
      const mailInfo = d.emailReport || {};
      const msgLines = [
        d.buyerAlertMessage || '✅ 訂單已送出！',
        `• POS 訂單編號：${d.order_id || ''}`,
        `• 訂單狀態：${d.orderStatus || ''}`,
        `• 預計總額：${this._fmtMoney(d.estimatedTotal || 0)}`,
        mailInfo.sent
          ? `• 📧 訂單確認信已寄出至：${(mailInfo.sentTo || []).join('、')}`
          : `• 📧 寄信狀態：${mailInfo.reason || '未寄送'}`
      ];
      alert(msgLines.join('\n'));

      await this.loadMemberCartAndHistory(member.member_id);
      await this.loadOverview();
    } catch (err) {
      alert('❌ 送出訂單失敗：' + err.message);
    } finally {
      this.isSubmittingOrder = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = '🚀 送出訂單轉入 POS（並清零購物車）';
      }
    }
  },

  // ================= 5. 彈窗系統：新增/編修會員、申請審核與登錄申請 =================

  _ensureModals: function() {
    this._ensureMemberEditModal();
    this._ensureApproveAppModal();
    this._ensureNewAppModal();
  },

  _closeAllModals: function() {
    ['crm-member-modal', 'crm-approve-modal', 'crm-new-app-modal'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.remove('open');
    });
  },

  _ensureMemberEditModal: function() {
    if (document.getElementById('crm-member-modal')) return;

    const overlay = document.createElement('div');
    overlay.id = 'crm-member-modal';
    overlay.className = 'modal-overlay';

    const box = document.createElement('div');
    box.className = 'modal-box edit-modal-box';
    box.style.maxWidth = '780px';

    const head = document.createElement('div');
    head.className = 'modal-head';
    const title = document.createElement('span');
    title.id = 'crm-mem-modal-title';
    title.textContent = '新增 / 編輯會員主檔與聯絡人';
    const closeX = document.createElement('button');
    closeX.type = 'button';
    closeX.className = 'btn btn-icon-close';
    closeX.textContent = '✕';
    closeX.addEventListener('click', () => overlay.classList.remove('open'));
    head.appendChild(title);
    head.appendChild(closeX);

    const body = document.createElement('div');
    body.className = 'edit-modal-body';
    body.style.padding = '18px 20px';

    const grid = document.createElement('div');
    grid.className = 'edit-fields-grid';

    const makeInput = (id, label, type, placeholder, fullSpan) => {
      const w = document.createElement('div');
      w.className = 'edit-field-item' + (fullSpan ? ' full-span' : '');
      const l = document.createElement('label');
      l.setAttribute('for', id);
      l.textContent = label;
      const inp = document.createElement('input');
      inp.type = type;
      inp.id = id;
      inp.className = 'input-ctrl';
      inp.placeholder = placeholder || '';
      w.appendChild(l);
      w.appendChild(inp);
      return w;
    };

    const makeSelect = (id, label, options) => {
      const w = document.createElement('div');
      w.className = 'edit-field-item';
      const l = document.createElement('label');
      l.setAttribute('for', id);
      l.textContent = label;
      const sel = document.createElement('select');
      sel.id = id;
      sel.className = 'input-ctrl';
      options.forEach(o => {
        const opt = document.createElement('option');
        opt.value = o.v;
        opt.textContent = o.l;
        sel.appendChild(opt);
      });
      w.appendChild(l);
      w.appendChild(sel);
      return w;
    };

    const idField = makeInput('crm-f-id', '會員編號（自動 MEYA000001 起編）', 'text', '儲存時自動配發');
    idField.querySelector('input').readOnly = true;

    grid.appendChild(idField);
    grid.appendChild(makeSelect('crm-f-type', '會員類型 *', [
      { v: '公司經銷', l: '🏢 公司經銷（統編為主要對標鍵）' },
      { v: '個人經銷', l: '👤 個人經銷（電話為主要對標鍵）' }
    ]));
    grid.appendChild(makeInput('crm-f-name', '公司名稱 / 客戶姓名 *', 'text', '例：星光飾品有限公司 / 王小姐', true));
    grid.appendChild(makeInput('crm-f-taxid', '統一編號（公司經銷必填 8 碼）', 'text', '例：93428866'));
    grid.appendChild(makeInput('crm-f-phone', '主要聯絡電話（個人經銷必填）', 'text', '例：0912345678'));
    grid.appendChild(makeInput('crm-f-email', '訂單通知 Email（留空則下單不寄給買方）', 'email', 'buyer@example.com', true));
    grid.appendChild(makeSelect('crm-f-tier', '目前經銷等級', [{ v: '一般會員', l: '一般會員' }]));
    grid.appendChild(makeSelect('crm-f-tier-lock', '等級調整模式', [
      { v: '自動計算', l: '自動計算（依週期消費門檻升降）' },
      { v: '手動鎖定', l: '手動鎖定（管理員特批・不自動降級）' }
    ]));
    grid.appendChild(makeSelect('crm-f-price-field', '適用批價欄位', [
      { v: 'price', l: 'price（零售定價）' },
      { v: '批價A', l: '批價A（初階經銷）' },
      { v: '批價B', l: '批價B（進階經銷）' },
      { v: '批價C', l: '批價C（VIP經銷）' }
    ]));
    grid.appendChild(makeInput('crm-f-extra-disc', '專屬額外折扣率（1 = 不折，0.95 = 再95折）', 'number', '1'));
    grid.appendChild(makeSelect('crm-f-status', '帳戶狀態', [
      { v: '啟用', l: '啟用' },
      { v: '停用', l: '停用' }
    ]));
    grid.appendChild(makeInput('crm-f-note', '內部備註', 'text', '選填客戶屬性或合作條件', true));

    body.appendChild(grid);

    // 多聯絡人與官方 LINE ID 區塊
    const contactSec = document.createElement('div');
    contactSec.style.cssText = 'margin-top:16px; padding-top:14px; border-top:1px solid #e2e8f0;';

    const cHead = document.createElement('div');
    cHead.style.cssText = 'display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;';
    const cTitle = document.createElement('strong');
    cTitle.style.fontSize = '13.5px';
    cTitle.textContent = '👤 公司／帳戶聯絡人員清單（同一公司可設多位窗口與官方 LINE ID）';
    const btnAddC = document.createElement('button');
    btnAddC.type = 'button';
    btnAddC.className = 'btn btn-outline btn-xs';
    btnAddC.textContent = '＋ 新增聯絡窗口';
    btnAddC.addEventListener('click', () => {
      this.editingContacts.push({
        contact_id: '',
        name: '',
        role: '採購窗口',
        phone: '',
        email: '',
        lineId: '',
        canOrder: true,
        status: '啟用'
      });
      this._renderModalContactsList();
    });
    cHead.appendChild(cTitle);
    cHead.appendChild(btnAddC);
    contactSec.appendChild(cHead);

    const cList = document.createElement('div');
    cList.id = 'crm-modal-contacts-list';
    contactSec.appendChild(cList);
    body.appendChild(contactSec);

    const foot = document.createElement('div');
    foot.className = 'modal-foot';
    const hint = document.createElement('span');
    hint.style.cssText = 'font-size:12px; color:#64748b;';
    hint.textContent = '儲存至 DB_CRM ➔ 會員主檔 ＋ 會員聯絡人';
    const tools = document.createElement('div');
    tools.className = 'toolbar-group';

    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'btn btn-outline';
    btnCancel.textContent = '取消';
    btnCancel.addEventListener('click', () => overlay.classList.remove('open'));

    const btnSave = document.createElement('button');
    btnSave.type = 'button';
    btnSave.id = 'btn-crm-save-member';
    btnSave.className = 'btn btn-success';
    btnSave.textContent = '💾 儲存會員資料';
    btnSave.addEventListener('click', () => this.saveMemberFromModal());

    tools.appendChild(btnCancel);
    tools.appendChild(btnSave);
    foot.appendChild(hint);
    foot.appendChild(tools);

    box.appendChild(head);
    box.appendChild(body);
    box.appendChild(foot);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  },

  openMemberModal: function(member) {
    this.editingMember = member || null;
    const title = document.getElementById('crm-mem-modal-title');
    if (title) {
      title.textContent = member
        ? `✏️ 編輯會員：[${member.member_id}] ${member.name}`
        : '＋ 新增公司／個人經銷會員（自動配發 MEYA 六碼編號）';
    }

    const tierSel = document.getElementById('crm-f-tier');
    if (tierSel) {
      tierSel.textContent = '';
      this.tierRules.forEach(r => {
        const opt = document.createElement('option');
        opt.value = r.name;
        opt.textContent = r.name;
        tierSel.appendChild(opt);
      });
      tierSel.addEventListener('change', () => {
        const hit = this.tierRules.find(r => r.name === tierSel.value);
        const pfSel = document.getElementById('crm-f-price-field');
        if (hit && pfSel) pfSel.value = hit.priceField || 'price';
      });
    }

    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v !== undefined && v !== null ? String(v) : ''; };
    setVal('crm-f-id', member ? member.member_id : '');
    setVal('crm-f-type', member ? member.memberType : '公司經銷');
    setVal('crm-f-name', member ? member.name : '');
    setVal('crm-f-taxid', member ? member.taxId : '');
    setVal('crm-f-phone', member ? member.phone : '');
    setVal('crm-f-email', member ? member.email : '');
    setVal('crm-f-tier', member ? member.tier : '初階經銷');
    setVal('crm-f-tier-lock', member ? member.tierLock : '自動計算');
    setVal('crm-f-price-field', member ? member.priceField : '批價A');
    setVal('crm-f-extra-disc', member ? member.extraDiscount : 1);
    setVal('crm-f-status', member ? member.status : '啟用');
    setVal('crm-f-note', member ? member.note : '');

    this.editingContacts = (member && Array.isArray(member.contacts) && member.contacts.length > 0)
      ? member.contacts.map(c => ({ ...c }))
      : [{ contact_id: '', name: '', role: '負責人', phone: '', email: '', lineId: '', canOrder: true, status: '啟用' }];

    this._renderModalContactsList();
    document.getElementById('crm-member-modal').classList.add('open');
  },

  _renderModalContactsList: function() {
    const container = document.getElementById('crm-modal-contacts-list');
    if (!container) return;
    container.textContent = '';

    this.editingContacts.forEach((c, idx) => {
      const row = document.createElement('div');
      row.className = 'crm-contact-row';

      const makeInp = (ph, val, key) => {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'input-ctrl';
        inp.placeholder = ph;
        inp.value = val || '';
        inp.addEventListener('input', () => { c[key] = inp.value; });
        return inp;
      };

      const roleSel = document.createElement('select');
      roleSel.className = 'input-ctrl';
      ['負責人', '採購窗口', '會計對帳', '門市店長'].forEach(r => {
        const opt = document.createElement('option');
        opt.value = r;
        opt.textContent = r;
        if ((c.role || '採購窗口') === r) opt.selected = true;
        roleSel.appendChild(opt);
      });
      roleSel.addEventListener('change', () => { c.role = roleSel.value; });

      const chkLbl = document.createElement('label');
      chkLbl.style.cssText = 'font-size:11.5px; display:flex; align-items:center; gap:4px; white-space:nowrap;';
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = c.canOrder !== false;
      chk.addEventListener('change', () => { c.canOrder = chk.checked; });
      chkLbl.appendChild(chk);
      chkLbl.appendChild(document.createTextNode('可下單'));

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn-danger btn-xs';
      rmBtn.textContent = '✕';
      rmBtn.addEventListener('click', () => {
        this.editingContacts.splice(idx, 1);
        this._renderModalContactsList();
      });

      row.appendChild(makeInp('聯絡人姓名 *', c.name, 'name'));
      row.appendChild(roleSel);
      row.appendChild(makeInp('手機號碼', c.phone, 'phone'));
      row.appendChild(makeInp('Email', c.email, 'email'));
      row.appendChild(makeInp('官方 LINE ID（預留）', c.lineId, 'lineId'));
      row.appendChild(chkLbl);
      row.appendChild(rmBtn);
      container.appendChild(row);
    });
  },

  saveMemberFromModal: async function() {
    if (this.isSavingMember) return;
    const getVal = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };

    const payload = {
      member_id: getVal('crm-f-id'),
      memberType: getVal('crm-f-type'),
      name: getVal('crm-f-name'),
      taxId: getVal('crm-f-taxid'),
      phone: getVal('crm-f-phone'),
      email: getVal('crm-f-email'),
      tier: getVal('crm-f-tier'),
      tierLock: getVal('crm-f-tier-lock'),
      priceField: getVal('crm-f-price-field'),
      extraDiscount: getVal('crm-f-extra-disc') || '1',
      status: getVal('crm-f-status'),
      note: getVal('crm-f-note'),
      contacts: this.editingContacts.filter(c => String(c.name || '').trim() !== '')
    };

    this.isSavingMember = true;
    const btn = document.getElementById('btn-crm-save-member');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 儲存中...'; }

    try {
      const json = await AdminCore.apiPost('saveMemberRecord', payload);
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const d = json.data || {};
      alert(`✅ 會員資料已儲存！（會員編號：${d.member_id || payload.member_id}）`);
      document.getElementById('crm-member-modal').classList.remove('open');
      await this.loadOverview();
      if (this.selectedMemberId && this.selectedMemberId === (d.member_id || payload.member_id)) {
        await this.loadMemberCartAndHistory(this.selectedMemberId);
      }
    } catch (err) {
      alert('❌ 儲存會員失敗：' + err.message);
    } finally {
      this.isSavingMember = false;
      if (btn) { btn.disabled = false; btn.textContent = '💾 儲存會員資料'; }
    }
  },

  _ensureApproveAppModal: function() {
    if (document.getElementById('crm-approve-modal')) return;

    const overlay = document.createElement('div');
    overlay.id = 'crm-approve-modal';
    overlay.className = 'modal-overlay';

    const box = document.createElement('div');
    box.className = 'modal-box';
    box.style.maxWidth = '500px';

    const head = document.createElement('div');
    head.className = 'modal-head';
    const title = document.createElement('span');
    title.textContent = '✅ 核准會員申請並設定起始等級';
    const closeX = document.createElement('button');
    closeX.type = 'button';
    closeX.className = 'btn btn-icon-close';
    closeX.textContent = '✕';
    closeX.addEventListener('click', () => overlay.classList.remove('open'));
    head.appendChild(title);
    head.appendChild(closeX);

    const body = document.createElement('div');
    body.className = 'edit-modal-body';
    body.style.padding = '18px 20px';

    const infoDiv = document.createElement('div');
    infoDiv.id = 'crm-approve-info';
    infoDiv.style.cssText = 'background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; padding:10px 12px; font-size:13px; margin-bottom:12px; line-height:1.6;';
    body.appendChild(infoDiv);

    const grid = document.createElement('div');
    grid.className = 'edit-fields-grid';

    const tWrap = document.createElement('div');
    tWrap.className = 'edit-field-item';
    const tLbl = document.createElement('label');
    tLbl.textContent = '核准起始等級';
    const tSel = document.createElement('select');
    tSel.id = 'crm-app-approve-tier';
    tSel.className = 'input-ctrl';
    tWrap.appendChild(tLbl);
    tWrap.appendChild(tSel);

    const pWrap = document.createElement('div');
    pWrap.className = 'edit-field-item';
    const pLbl = document.createElement('label');
    pLbl.textContent = '適用批價欄位';
    const pSel = document.createElement('select');
    pSel.id = 'crm-app-approve-price';
    pSel.className = 'input-ctrl';
    ['price', '批價A', '批價B', '批價C'].forEach(v => {
      const opt = document.createElement('option');
      opt.value = v;
      opt.textContent = v === 'price' ? '零售定價 (price)' : v;
      pSel.appendChild(opt);
    });
    pWrap.appendChild(pLbl);
    pWrap.appendChild(pSel);

    grid.appendChild(tWrap);
    grid.appendChild(pWrap);
    body.appendChild(grid);

    const foot = document.createElement('div');
    foot.className = 'modal-foot';
    const tools = document.createElement('div');
    tools.className = 'toolbar-group';
    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'btn btn-outline';
    btnCancel.textContent = '取消';
    btnCancel.addEventListener('click', () => overlay.classList.remove('open'));

    const btnConfirm = document.createElement('button');
    btnConfirm.type = 'button';
    btnConfirm.id = 'btn-crm-confirm-approve';
    btnConfirm.className = 'btn btn-success';
    btnConfirm.textContent = '✅ 確認核准並配發編號';
    btnConfirm.addEventListener('click', () => this.confirmApproveApplication());

    tools.appendChild(btnCancel);
    tools.appendChild(btnConfirm);
    foot.appendChild(document.createElement('span'));
    foot.appendChild(tools);

    box.appendChild(head);
    box.appendChild(body);
    box.appendChild(foot);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  },

  openApproveModal: function(app) {
    this.approvingApp = app;
    const infoEl = document.getElementById('crm-approve-info');
    if (infoEl) {
      infoEl.textContent = `申請客戶：${app.name}（${app.memberType}）｜ 聯絡人：${app.contactName} ｜ LINE ID：${app.lineId || '未填'}`;
    }
    const tSel = document.getElementById('crm-app-approve-tier');
    const pSel = document.getElementById('crm-app-approve-price');
    if (tSel) {
      tSel.textContent = '';
      this.tierRules.forEach(r => {
        const opt = document.createElement('option');
        opt.value = r.name;
        opt.textContent = r.name;
        if (r.name === '初階經銷') opt.selected = true;
        tSel.appendChild(opt);
      });
    }
    if (pSel) pSel.value = '批價A';
    document.getElementById('crm-approve-modal').classList.add('open');
  },

  confirmApproveApplication: async function() {
    if (!this.approvingApp) return;
    const btn = document.getElementById('btn-crm-confirm-approve');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 轉正建檔中...'; }
    try {
      const json = await AdminCore.apiPost('approveMemberApplication', {
        app_id: this.approvingApp.app_id,
        tier: document.getElementById('crm-app-approve-tier').value,
        priceField: document.getElementById('crm-app-approve-price').value
      });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const d = json.data || {};
      alert(d.mergedIntoExisting
        ? `✅ 偵測到同統編／電話公司已存在，已自動將此聯絡人併入既有會員 [${d.member_id}]！`
        : `✅ 核准完成！已自動配發正式會員編號：${d.member_id}`);
      document.getElementById('crm-approve-modal').classList.remove('open');
      await this.loadOverview();
    } catch (err) {
      alert('❌ 核准失敗：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '✅ 確認核准並配發編號'; }
    }
  },

  _ensureNewAppModal: function() {
    if (document.getElementById('crm-new-app-modal')) return;

    const overlay = document.createElement('div');
    overlay.id = 'crm-new-app-modal';
    overlay.className = 'modal-overlay';

    const box = document.createElement('div');
    box.className = 'modal-box';
    box.style.maxWidth = '560px';

    const head = document.createElement('div');
    head.className = 'modal-head';
    const title = document.createElement('span');
    title.textContent = '＋ 登錄新會員申請（進入獨立申請審核表）';
    const closeX = document.createElement('button');
    closeX.type = 'button';
    closeX.className = 'btn btn-icon-close';
    closeX.textContent = '✕';
    closeX.addEventListener('click', () => overlay.classList.remove('open'));
    head.appendChild(title);
    head.appendChild(closeX);

    const body = document.createElement('div');
    body.className = 'edit-modal-body';
    body.style.padding = '18px 20px';

    const grid = document.createElement('div');
    grid.className = 'edit-fields-grid';

    const makeInp = (id, lblTxt, ph, full) => {
      const w = document.createElement('div');
      w.className = 'edit-field-item' + (full ? ' full-span' : '');
      const l = document.createElement('label');
      l.textContent = lblTxt;
      const i = document.createElement('input');
      i.type = 'text';
      i.id = id;
      i.className = 'input-ctrl';
      i.placeholder = ph || '';
      w.appendChild(l);
      w.appendChild(i);
      return w;
    };

    const typeW = document.createElement('div');
    typeW.className = 'edit-field-item';
    const typeL = document.createElement('label');
    typeL.textContent = '申請類型 *';
    const typeS = document.createElement('select');
    typeS.id = 'crm-newapp-type';
    typeS.className = 'input-ctrl';
    ['公司經銷', '個人經銷'].forEach(v => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = v;
      typeS.appendChild(o);
    });
    typeW.appendChild(typeL);
    typeW.appendChild(typeS);

    grid.appendChild(typeW);
    grid.appendChild(makeInp('crm-newapp-taxid', '統一編號（公司經銷 8 碼）', '93428866'));
    grid.appendChild(makeInp('crm-newapp-name', '公司／店鋪／客戶名稱 *', '例：晨光選品店', true));
    grid.appendChild(makeInp('crm-newapp-contact', '申請聯絡人姓名 *', '例：林小姐'));
    grid.appendChild(makeInp('crm-newapp-role', '職稱角色', '負責人 / 採購窗口'));
    grid.appendChild(makeInp('crm-newapp-phone', '聯絡電話 *', '0912345678'));
    grid.appendChild(makeInp('crm-newapp-line', '官方 LINE ID（預留）', 'LINE 顯示名稱或 ID'));
    grid.appendChild(makeInp('crm-newapp-email', '通知 Email（選填）', 'buyer@example.com', true));
    grid.appendChild(makeInp('crm-newapp-note', '申請備註', '例：Instagram 直播主 / 實體飾品店', true));
    body.appendChild(grid);

    const foot = document.createElement('div');
    foot.className = 'modal-foot';
    const tools = document.createElement('div');
    tools.className = 'toolbar-group';
    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'btn btn-outline';
    btnCancel.textContent = '取消';
    btnCancel.addEventListener('click', () => overlay.classList.remove('open'));

    const btnSub = document.createElement('button');
    btnSub.type = 'button';
    btnSub.id = 'btn-crm-submit-newapp';
    btnSub.className = 'btn btn-primary';
    btnSub.textContent = '📝 送入申請審核表';
    btnSub.addEventListener('click', () => this.submitNewApplicationFromModal());

    tools.appendChild(btnCancel);
    tools.appendChild(btnSub);
    foot.appendChild(document.createElement('span'));
    foot.appendChild(tools);

    box.appendChild(head);
    box.appendChild(body);
    box.appendChild(foot);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  },

  openNewApplicationModal: function() {
    ['crm-newapp-taxid', 'crm-newapp-name', 'crm-newapp-contact', 'crm-newapp-phone', 'crm-newapp-line', 'crm-newapp-email', 'crm-newapp-note'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    document.getElementById('crm-new-app-modal').classList.add('open');
  },

  submitNewApplicationFromModal: async function() {
    const getVal = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
    const btn = document.getElementById('btn-crm-submit-newapp');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 送出中...'; }
    try {
      const json = await AdminCore.apiPost('submitMemberApplication', {
        memberType: getVal('crm-newapp-type'),
        taxId: getVal('crm-newapp-taxid'),
        name: getVal('crm-newapp-name'),
        contactName: getVal('crm-newapp-contact'),
        contactRole: getVal('crm-newapp-role') || '負責人',
        phone: getVal('crm-newapp-phone'),
        lineId: getVal('crm-newapp-line'),
        email: getVal('crm-newapp-email'),
        note: getVal('crm-newapp-note')
      });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      alert('✅ ' + (json.message || '已登錄至會員申請審核表'));
      document.getElementById('crm-new-app-modal').classList.remove('open');
      await this.loadOverview();
    } catch (err) {
      alert('❌ 登錄申請失敗：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '📝 送入申請審核表'; }
    }
  }
};

document.addEventListener('DOMContentLoaded', () => window.AdminCrm.init());
