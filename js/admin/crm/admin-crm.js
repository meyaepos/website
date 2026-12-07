/**
 * 檔案路徑：/js/admin/crm/admin-crm.js
 * 模組：會員系統主控引擎（動態對標商品主檔批價欄位 ＋ LIFF_UID 自動綁定狀態 ＋ 公司購物車與歷史復購）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 所有讀寫 API 皆經 AdminCore.apiPost 安全通道（POST JSON Body 驗證 Session），前端零硬編碼機密或資料庫 ID
 * 3. 登出時主動清空記憶體中的會員個資（統編、電話、Email、LIFF_UID）與購物車狀態，防止共用裝置殘留客資
 */
window.AdminCrm = {
  loaded: false,
  isLoading: false,
  isSubmittingOrder: false,

  kpis: null,
  priceColumns: ['price', '批價A', '批價B', '批價C'],
  members: [],
  tierRules: [],
  applications: [],

  memberSubTab: 'list',
  memberSearch: '',
  memberTypeFilter: 'ALL',
  memberTierFilter: 'ALL',

  appStatusFilter: '待審核',

  selectedMemberId: '',
  activeDetail: null,
  archiveHistoryRecords: [],
  archiveScannedSources: [],
  hasQueriedArchive: false,

  init: function() {
    this._ensureStyles();
    this._renderMembersScaffold();
    this._renderAppsScaffold();
    this._renderCartScaffold();

    if (window.AdminCrmModals && typeof AdminCrmModals.init === 'function') {
      AdminCrmModals.init();
    }

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-crm-members', () => this._onTabEnter('members'));
      AdminCore.onTabActivated('tab-crm-apps', () => this._onTabEnter('apps'));
      AdminCore.onTabActivated('tab-crm-cart', () => this._onTabEnter('cart'));
    }

    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) logoutBtn.addEventListener('click', () => this.resetMemoryState());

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
    this.selectedMemberId = '';
    this.activeDetail = null;
    this.archiveHistoryRecords = [];
    this.archiveScannedSources = [];
    this.hasQueriedArchive = false;

    if (window.AdminCrmModals && typeof AdminCrmModals.closeAll === 'function') {
      AdminCrmModals.closeAll();
    }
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

  formatPriceColLabel: function(colName) {
    const clean = String(colName || 'price').trim();
    return clean === 'price' ? 'price（主檔零售定價）' : `${clean}（主檔批價欄）`;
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
        if (resolved && typeof onEnterCode === 'function') onEnterCode(resolved, isFastScan);
        return;
      }

      if (delta > 110) { burstBuffer = ''; fastStreak = 0; }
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
      .crm-contact-row { display:grid; grid-template-columns:1.1fr 0.9fr 1fr 1.2fr 1.1fr auto auto; gap:6px; align-items:center; padding:8px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; margin-bottom:6px; }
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
      if (Array.isArray(d.priceColumns) && d.priceColumns.length > 0) {
        this.priceColumns = d.priceColumns;
      }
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
    if (!confirm('確定要檢查並同步 DB_CRM 欄位與商品主檔批價欄位嗎？\n（已有資料絕不會被覆蓋）')) return;
    try {
      const json = await AdminCore.apiPost('initCrmSchema', {});
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const cols = (json.data && json.data.priceColumns) ? json.data.priceColumns.join('、') : '';
      alert(`✅ 同步完成！目前已偵測到商品主檔價格／批價欄位：\n${cols}`);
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

    const addBar = document.createElement('div');
    addBar.className = 'toolbar-group';
    addBar.style.cssText = 'margin-bottom:10px; gap:6px; align-items:flex-start; flex-wrap:wrap;';

    const acWrap = document.createElement('div');
    acWrap.className = 'crm-ac-wrap';
    const prodInp = document.createElement('input');
    prodInp.type = 'text';
    prodInp.className = 'input-ctrl full-width';
    prodInp.placeholder = '📷 刷入商品 QR Code 或輸入編號／品名加入...';
    const acList = document.createElement('div');
    acList.className = 'crm-ac-list';
    acWrap.appendChild(prodInp);
    acWrap.appendChild(acList);

    const qtyInp = document.createElement('input');
    qtyInp.type = 'number';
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
      if (!hit) { alert(`查無商品「${clean}」`); return; }
      const q = Math.max(1, parseInt(qtyInp.value, 10) || 1);
      prodInp.value = '';
      acList.classList.remove('open');
      await this._upsertCartItem(member.member_id, hit.id, 'add', q);
    };

    this._bindHybridScanInput(prodInp, val => submitAddProduct(val), val => {
      const q = String(val || '').trim().toLowerCase();
      acList.textContent = '';
      if (!q) { acList.classList.remove('open'); return; }
      const matches = (AdminState.products || []).filter(p =>
        String(p.id || '').toLowerCase().includes(q) || String(p.name || '').toLowerCase().includes(q)
      ).slice(0, 10);
      if (matches.length === 0) { acList.classList.remove('open'); return; }
      matches.forEach(p => {
        const row = document.createElement('div');
        row.className = 'crm-ac-item';
        row.textContent = `[${p.id}] ${p.name}（定價 $${Number(p.price || 0).toLocaleString()}）`;
        row.addEventListener('click', () => {
          prodInp.value = '';
          acList.classList.remove('open');
          this._upsertCartItem(member.member_id, p.id, 'add', Math.max(1, parseInt(qtyInp.value, 10) || 1));
        });
        acList.appendChild(row);
      });
      acList.classList.add('open');
    });
    addBtn.addEventListener('click', () => submitAddProduct(prodInp.value));

    addBar.appendChild(acWrap);
    addBar.appendChild(qtyInp);
    addBar.appendChild(addBtn);
    box.appendChild(addBar);

    const tWrap = document.createElement('div');
    tWrap.className = 'table-wrap';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['商品編號 / 品名', '對標批價(可調)', '數量', '可用庫存', '小計', '刪'].forEach(txt => {
      const th = document.createElement('th');
      th.textContent = txt;
      hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    tbl.appendChild(thead);

    const tbody = document.createElement('tbody');
    let totalAmount = 0;

    if (cartItems.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'empty-cell';
      td.textContent = '目前購物車為空（可刷碼加入或從右側歷史消費一鍵復購）';
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      cartItems.forEach(item => {
        totalAmount += Number(item.subtotal || 0);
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
        pInp.addEventListener('change', () => {
          this._upsertCartItem(member.member_id, item.productId, 'set', item.qty, Math.max(0, Number(pInp.value) || 0));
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
          this._upsertCartItem(member.member_id, item.productId, 'set', Math.max(0, Math.floor(Number(qInp.value) || 0)), item.unitPrice);
        });
        tdQty.appendChild(qInp);

        const tdStock = document.createElement('td');
        const stPill = document.createElement('span');
        stPill.className = 'pill ' + (item.isShortage ? 'pill-wait' : 'pill-ok');
        stPill.textContent = item.isShortage ? `⚠️ 可用 ${item.availableStock}（缺 ${item.shortageQty}）` : `充足 (${item.availableStock})`;
        tdStock.appendChild(stPill);

        const tdSub = document.createElement('td');
        tdSub.style.fontWeight = '700';
        tdSub.textContent = this._fmtMoney(item.subtotal);

        const tdDel = document.createElement('td');
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn-danger btn-xs';
        delBtn.textContent = '✕';
        delBtn.addEventListener('click', () => this._upsertCartItem(member.member_id, item.productId, 'set', 0));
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

    const checkoutBox = document.createElement('div');
    checkoutBox.style.cssText = 'margin-top:12px; padding:12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;';

    const metaGrid = document.createElement('div');
    metaGrid.style.cssText = 'display:grid; grid-template-columns:repeat(auto-fit, minmax(170px, 1fr)); gap:8px; margin-bottom:10px;';

    const cSel = document.createElement('select');
    cSel.id = 'crm-order-contact-select';
    cSel.className = 'input-ctrl';
    const contacts = Array.isArray(member.contacts) ? member.contacts : [];
    if (contacts.length === 0) {
      const opt = document.createElement('option');
      opt.value = member.name;
      opt.textContent = '下單窗口：' + member.name;
      cSel.appendChild(opt);
    } else {
      contacts.forEach(c => {
        const opt = document.createElement('option');
        opt.value = c.name;
        opt.textContent = `窗口：${c.name}（${c.role || '採購'}）`;
        cSel.appendChild(opt);
      });
    }

    const sInp = document.createElement('input');
    sInp.type = 'text';
    sInp.id = 'crm-order-salesperson';
    sInp.className = 'input-ctrl';
    sInp.placeholder = '負責銷售人員姓名';

    const nInp = document.createElement('input');
    nInp.type = 'text';
    nInp.id = 'crm-order-note';
    nInp.className = 'input-ctrl';
    nInp.placeholder = '訂單備註（選填）';

    metaGrid.appendChild(cSel);
    metaGrid.appendChild(sInp);
    metaGrid.appendChild(nInp);
    checkoutBox.appendChild(metaGrid);

    const footRow = document.createElement('div');
    footRow.style.cssText = 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;';
    const totalStrong = document.createElement('strong');
    totalStrong.style.fontSize = '16px';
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
    title.textContent = '📜 過往消費紀錄（點擊直接加入購物車復購）';
    box.appendChild(title);

    const arcBar = document.createElement('div');
    arcBar.className = 'toolbar-group';
    arcBar.style.cssText = 'margin-bottom:10px; gap:6px; flex-wrap:wrap;';

    const periodInp = document.createElement('input');
    periodInp.type = 'text';
    periodInp.className = 'input-ctrl';
    periodInp.style.width = '140px';
    periodInp.placeholder = '年月篩選（如 2026-05）';

    const btnQueryArc = document.createElement('button');
    btnQueryArc.type = 'button';
    btnQueryArc.className = 'btn btn-info btn-xs';
    btnQueryArc.textContent = '🗄️ 查詢 6 個月前歷史歸檔';
    btnQueryArc.addEventListener('click', async () => {
      btnQueryArc.disabled = true;
      btnQueryArc.textContent = '⏳ 查詢中...';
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

    if (records.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-cell';
      empty.textContent = this.hasQueriedArchive ? '查無歷史歸檔紀錄' : '近 6 個月尚無消費紀錄';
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
      dSub.textContent = `${rec.date} ｜ ${rec.sourceLabel} ｜ ${this._fmtMoney(rec.totalAmount)}`;
      info.appendChild(dTitle);
      info.appendChild(dSub);

      const btnReaddAll = document.createElement('button');
      btnReaddAll.type = 'button';
      btnReaddAll.className = 'btn btn-success btn-xs';
      btnReaddAll.textContent = '🛒 整單加入購物車';
      btnReaddAll.addEventListener('click', () => this._readdItemsToCart(member.member_id, rec.items || []));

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
          left.textContent = `[${it.productId}] ${it.name} × ${it.qty}`;
          const btnOne = document.createElement('button');
          btnOne.type = 'button';
          btnOne.className = 'btn btn-outline btn-xs';
          btnOne.textContent = '＋ 復購';
          btnOne.addEventListener('click', () => this._readdItemsToCart(member.member_id, [{ productId: it.productId, qty: it.qty }]));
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

  _upsertCartItem: async function(memberId, productId, mode, qty, customPrice) {
    try {
      const payload = { member_id: memberId, productId: productId, mode: mode, qty: qty };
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
      alert(`✅ 已將 ${sum.addedCount || 0} 項歷史商品依「現行對標批價」加入購物車！`);
    } catch (err) {
      alert('❌ 復購加入失敗：' + err.message);
    }
  },

  checkoutCurrentMemberCart: async function() {
    if (this.isSubmittingOrder || !this.activeDetail || !this.activeDetail.member) return;
    const member = this.activeDetail.member;
    if (!confirm(`確定要將「${member.name}」的購物車送出轉入 POS 訂單並清空購物車嗎？`)) return;

    this.isSubmittingOrder = true;
    const btn = document.getElementById('btn-crm-checkout-order');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 轉單處理中...'; }

    try {
      const json = await AdminCore.apiPost('checkoutMemberCart', {
        member_id: member.member_id,
        contactName: document.getElementById('crm-order-contact-select').value.trim(),
        salesPerson: document.getElementById('crm-order-salesperson').value.trim(),
        note: document.getElementById('crm-order-note').value.trim()
      });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const d = json.data || {};
      alert(`${d.buyerAlertMessage || '✅ 訂單已送出！'}\n• POS 單號：${d.order_id || ''}\n• 狀態：${d.orderStatus || ''}`);
      await this.loadMemberCartAndHistory(member.member_id);
      await this.loadOverview();
    } catch (err) {
      alert('❌ 送出訂單失敗：' + err.message);
    } finally {
      this.isSubmittingOrder = false;
      if (btn) { btn.disabled = false; btn.textContent = '🚀 送出訂單轉入 POS（並清零購物車）'; }
    }
  }
};

document.addEventListener('DOMContentLoaded', () => window.AdminCrm.init());
