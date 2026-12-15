/**
 * 檔案路徑：/js/admin/inventory/admin-inventory.js
 * 模組：雙據點多維庫存總覽（🟦 倉庫 ／ 🟩 門市 色塊隔離 ＋ 四層次儲位 道－架－層－格 ＋ 🏷️ 特價品標記 ＋ 不可竄改異動流水帳）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全渲染，零未消毒 innerHTML 防 XSS
 * 2. 所有庫存與儲位讀寫請求一律走 AdminCore.apiPost（POST JSON Body 驗證 inventory 權限），前端零硬編碼機密或試算表 ID
 * 3. 匯出補貨 CSV 強制防試算表公式注入消毒 (=、+、-、@ 與控制字元)，登出時清空記憶體進價、批價與儲位資料
 */
window.AdminInventory = Object.assign(window.AdminInventory || {}, {
  PAGE_SIZE: 50,
  FORMULA_PREFIX_REGEX: /^[\t\r\n ]*[=+\-@]/,

  loaded: false,
  isLoading: false,

  kpis: null,
  items: [],
  recentLedger: [],
  recentPurchases: [],
  recentStocktakes: [],
  locationAisles: { wh: [], st: [] },
  locationSummary: null,

  stockSubTab: 'overview',
  stockPage: 1,
  stockFilter: 'ALL',
  stockAisleFilter: 'ALL',
  stockSortMode: 'ALERT_FIRST', // 'ALERT_FIRST' | 'WH_ROUTE' | 'ST_ROUTE'
  stockSearch: '',
  ledgerTypeFilter: 'ALL',
  ledgerLocFilter: 'ALL',
  ledgerSkuFilter: '',
  editingItem: null,

  init: function() {
    this._ensureStyles();
    this._renderStockRootScaffold();
    this._ensureSettingsModal();

    if (window.AdminInventoryOps && typeof AdminInventoryOps.init === 'function') {
      AdminInventoryOps.init();
    }

    if (window.AdminCore && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-inv-stock', () => this._onTabEnter());
      AdminCore.onTabActivated('tab-inv-ops', () => this._onTabEnter());
    }

    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) logoutBtn.addEventListener('click', () => this.resetMemoryState());

    const reloadBtn = document.getElementById('btn-reload');
    if (reloadBtn) {
      reloadBtn.addEventListener('click', () => {
        this.loaded = false;
        if (AdminState.activeTabId === 'tab-inv-stock' || AdminState.activeTabId === 'tab-inv-ops') {
          this.loadOverview();
        }
      });
    }
  },

  resetMemoryState: function() {
    this.loaded = false;
    this.kpis = null;
    this.items = [];
    this.recentLedger = [];
    this.recentPurchases = [];
    this.recentStocktakes = [];
    this.locationAisles = { wh: [], st: [] };
    this.locationSummary = null;
    this.editingItem = null;
    this.closeSettingsModal();
    this._syncAisleFilterOptions();
    this._renderStockOverviewTable();
    this._renderLedgerTable();
    if (window.AdminInventoryOps && typeof AdminInventoryOps.resetDrafts === 'function') {
      AdminInventoryOps.resetDrafts();
    }
  },

  _onTabEnter: function() {
    if (!AdminCore.getSessionToken()) return;
    if (!this.loaded && !this.isLoading) {
      this.loadOverview();
    } else {
      this._renderStockOverviewTable();
      this._renderLedgerTable();
      if (window.AdminInventoryOps && typeof AdminInventoryOps.renderAll === 'function') {
        AdminInventoryOps.renderAll();
      }
    }
  },

  // ================= 0. 共用工具：掃碼解譯、儲位輔助、安全消毒與樣式 =================

  _normalizeCode: function(raw) {
    if (window.ScannerEngine && typeof ScannerEngine.normalizeCode === 'function') {
      return ScannerEngine.normalizeCode(raw);
    }
    let s = String(raw === null || raw === undefined ? '' : raw);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    return s.toUpperCase().replace(/[^A-Z0-9\-]/g, '').trim().slice(0, 64);
  },

  _fmtMoney: function(val) {
    if (val === '' || val === null || val === undefined) return '—';
    const n = Number(val);
    return Number.isFinite(n) ? ('$' + n.toLocaleString()) : '—';
  },

  _sanitizeCsvCell: function(value) {
    let s = String(value === null || value === undefined ? '' : value).replace(/\u0000/g, '').trim();
    if (this.FORMULA_PREFIX_REGEX.test(s) || /^[\t\r\n]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  },

  _extractAisleLabel: function(locText) {
    if (window.MeyaLocationWidget && typeof MeyaLocationWidget.extractAisle === 'function') {
      return MeyaLocationWidget.extractAisle(locText);
    }
    const m = String(locText || '').toUpperCase().match(/([A-Z0-9]+)\s*道/);
    return m ? (m[1] + '道') : '';
  },

  _buildLocSortKey: function(locText) {
    if (window.MeyaLocationWidget && typeof MeyaLocationWidget.buildSortKey === 'function') {
      return MeyaLocationWidget.buildSortKey(locText);
    }
    return String(locText || '').trim() || 'ZZZZ-ZZZZ-ZZZZ-ZZZZ';
  },

  createLocBadge: function(locText, siteType, options) {
    if (window.MeyaLocationWidget && typeof MeyaLocationWidget.createBadge === 'function') {
      return MeyaLocationWidget.createBadge(locText, siteType, options);
    }
    const isStore = siteType === '門市' || siteType === 'st';
    const span = document.createElement('span');
    span.className = 'pill ' + (locText ? (isStore ? 'inv-loc-pill-st' : 'inv-loc-pill-wh') : 'pill-off');
    span.textContent = `📍 ${locText || '未設儲位'}`;
    return span;
  },

  /**
   * 電腦後台共用：單筆快速設定／修改雙據點四層儲位（寫入主檔＋儲位異動紀錄並同步畫面）
   */
  openLocationEditor: function(itemOrId, onUpdated) {
    const item = typeof itemOrId === 'string' ? this.findItemByQuery(itemOrId) : itemOrId;
    if (!item) {
      alert('找不到該商品主檔資料');
      return;
    }
    if (!window.MeyaLocationWidget || typeof MeyaLocationWidget.openQuickEditModal !== 'function') {
      alert('四層儲位元件尚未載入，請確認 Meya-hq-8k4x.html 已掛載 location-widget.js 並強制重新整理。');
      return;
    }

    MeyaLocationWidget.openQuickEditModal({
      product: item,
      onSave: async payload => {
        const json = await AdminCore.apiPost('updateProductLocations', {
          productId: payload.productId,
          whLocation: payload.whLocation,
          stLocation: payload.stLocation,
          note: payload.note || '後台進銷存更新儲位'
        });
        if (json.status !== 'success') {
          if (AdminCore.handleAuthFailure(json.message)) return;
          throw new Error(json.message || '更新儲位失敗');
        }
        const upd = json.data || {};
        const whLoc = upd.whLocation !== undefined ? upd.whLocation : payload.whLocation;
        const stLoc = upd.stLocation !== undefined ? upd.stLocation : payload.stLocation;
        const whKey = upd.whSortKey || this._buildLocSortKey(whLoc);
        const stKey = upd.stSortKey || this._buildLocSortKey(stLoc);

        const targetNorm = this._normalizeCode(item.id);
        this.items.forEach(row => {
          if (row.normId === targetNorm) {
            row.whLocation = whLoc;
            row.stLocation = stLoc;
            row.whSortKey = whKey;
            row.stSortKey = stKey;
          }
        });

        this._rebuildLocationStatsFromItems();
        this._syncAisleFilterOptions();
        this._renderStockKpis();
        this._renderStockOverviewTable();
        if (window.AdminInventoryOps && typeof AdminInventoryOps.renderAll === 'function') {
          AdminInventoryOps.renderAll();
        }
        if (typeof onUpdated === 'function') onUpdated({ whLocation: whLoc, stLocation: stLoc });
      }
    });
  },

  _rebuildLocationStatsFromItems: function() {
    const whSet = {};
    const stSet = {};
    let whCount = 0;
    let stCount = 0;
    this.items.forEach(it => {
      if (it.whLocation) {
        whCount++;
        const a = this._extractAisleLabel(it.whLocation);
        if (a) whSet[a] = true;
      }
      if (it.stLocation) {
        stCount++;
        const a = this._extractAisleLabel(it.stLocation);
        if (a) stSet[a] = true;
      }
    });
    this.locationAisles = { wh: Object.keys(whSet).sort(), st: Object.keys(stSet).sort() };
    this.locationSummary = {
      totalSkus: this.items.length,
      whSetCount: whCount,
      whUnsetCount: Math.max(0, this.items.length - whCount),
      stSetCount: stCount,
      stUnsetCount: Math.max(0, this.items.length - stCount)
    };
  },

  findItemByQuery: function(rawQuery) {
    const norm = this._normalizeCode(rawQuery);
    if (!norm) return null;
    return this.items.find(it => it.normId === norm || String(it.id).toUpperCase() === norm) || null;
  },

  searchMatchingItems: function(rawQuery, limit) {
    const q = String(rawQuery || '').trim().toLowerCase();
    const qNorm = this._normalizeCode(rawQuery).toLowerCase();
    if (!q) return [];
    const maxLen = limit || 12;
    const exact = [];
    const partial = [];
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i];
      const idLow = String(it.id || '').toLowerCase();
      const normLow = String(it.normId || '').toLowerCase();
      const nameLow = String(it.name || '').toLowerCase();
      const supLow = String(it.supplier || '').toLowerCase();
      const locLow = `${it.whLocation || ''} ${it.stLocation || ''}`.toLowerCase();
      if (qNorm && normLow === qNorm) exact.push(it);
      else if (idLow.includes(q) || (qNorm && normLow.includes(qNorm)) || nameLow.includes(q) || supLow.includes(q) || locLow.includes(q)) partial.push(it);
      if (exact.length + partial.length >= maxLen * 2) break;
    }
    return exact.concat(partial).slice(0, maxLen);
  },

  bindHybridScanInput: function(inputEl, onEnterCode, onInputChange) {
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
    if (document.getElementById('meya-inv-module-style')) return;
    const style = document.createElement('style');
    style.id = 'meya-inv-module-style';
    style.textContent = `
      .inv-subtabs { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:14px; border-bottom:1px solid #e2e8f0; padding-bottom:10px; }
      .inv-subtab-btn { padding:7px 14px; border-radius:6px; border:1px solid #cbd5e1; background:#ffffff; color:#334155; font-size:13px; font-weight:600; cursor:pointer; }
      .inv-subtab-btn.active { background:#0f172a; color:#ffffff; border-color:#0f172a; }
      .inv-kpi-row { display:grid; grid-template-columns:repeat(auto-fit, minmax(185px, 1fr)); gap:12px; margin-bottom:16px; }
      .inv-kpi-box { background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px; cursor:pointer; transition:border-color 0.15s ease; }
      .inv-kpi-box:hover { border-color:#64748b; }
      .inv-kpi-box.wh-card { background:#eff6ff; border-color:#bfdbfe; }
      .inv-kpi-box.st-card { background:#f0fdf4; border-color:#bbf7d0; }
      .inv-kpi-box.alert-card { background:#fef2f2; border-color:#fecaca; }
      .inv-kpi-label { font-size:12px; color:#475569; margin-bottom:4px; font-weight:600; }
      .inv-kpi-val { font-size:20px; font-weight:700; color:#0f172a; }
      .inv-kpi-sub { font-size:11.5px; color:#64748b; margin-top:2px; }
      .inv-loc-stack { display:flex; flex-direction:column; gap:4px; align-items:flex-start; }
      .inv-loc-block { display:inline-flex; flex-direction:column; gap:2px; padding:5px 8px; border-radius:6px; font-size:11.5px; min-width:118px; line-height:1.4; }
      .inv-loc-wh { background:#eff6ff; border:1px solid #bfdbfe; color:#1e3a8a; }
      .inv-loc-st { background:#f0fdf4; border:1px solid #bbf7d0; color:#166534; }
      .inv-loc-click { cursor:pointer; background:transparent; border:none; padding:0; text-align:left; }
      .inv-loc-click:hover { opacity:0.84; }
      .inv-loc-pill-wh { background:#dbeafe; color:#1d4ed8; border:1px solid #93c5fd; }
      .inv-loc-pill-st { background:#dcfce7; color:#15803d; border:1px solid #86efac; }
      .inv-special-pill { background:#fff7ed; color:#c2410c; border:1px solid #fdba74; margin-left:4px; }
      .inv-badge-over { background:#fee2e2; color:#991b1b; border:1px solid #fca5a5; }
      .inv-price-line { font-size:11.5px; color:#475569; line-height:1.5; white-space:nowrap; }
      .inv-autocomplete-wrap { position:relative; flex:1; min-width:240px; }
      .inv-autocomplete-list { position:absolute; left:0; right:0; top:100%; margin-top:4px; background:#ffffff; border:1px solid #cbd5e1; border-radius:6px; box-shadow:0 10px 24px rgba(15,23,42,0.14); max-height:260px; overflow-y:auto; z-index:40; display:none; }
      .inv-autocomplete-list.open { display:block; }
      .inv-ac-item { display:flex; justify-content:space-between; align-items:center; gap:8px; padding:8px 12px; border-bottom:1px solid #f1f5f9; cursor:pointer; font-size:12.5px; }
      .inv-ac-item:hover { background:#eff6ff; }
      .inv-num-pos { color:#15803d; font-weight:700; }
      .inv-num-neg { color:#dc2626; font-weight:700; }
      .inv-num-zero { color:#64748b; }
      .inv-summary-bar { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-top:14px; padding:12px 14px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; }
      .inv-history-block { margin-top:18px; padding-top:16px; border-top:1px dashed #cbd5e1; }
      .inv-mode-toggle { display:inline-flex; border:1px solid #cbd5e1; border-radius:6px; overflow:hidden; }
      .inv-mode-toggle button { border:none; background:#ffffff; color:#334155; padding:6px 12px; font-size:12.5px; font-weight:600; cursor:pointer; }
      .inv-mode-toggle button.active { background:#2563eb; color:#ffffff; }
    `;
    document.head.appendChild(style);
  },

  // ================= 1. 並行載入雙據點進銷存與四層儲位總覽 =================

  loadOverview: async function() {
    if (this.isLoading) return;
    this.isLoading = true;
    this._setReloadBtnBusy(true);

    try {
      const [json, locJson] = await Promise.all([
        AdminCore.apiPost('getInventoryOverview', { ledgerLimit: 120 }),
        AdminCore.apiPost('getLocationMap', {}).catch(() => null)
      ]);
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message || '讀取進銷存資料失敗');
      }

      const d = json.data || {};
      const locData = (locJson && locJson.status === 'success' && locJson.data) ? locJson.data : null;
      const locByNorm = (locData && locData.byNormId) ? locData.byNormId : {};

      this.kpis = d.kpis || null;
      this.items = (Array.isArray(d.items) ? d.items : []).map(it => {
        const loc = locByNorm[it.normId] || {};
        const whLoc = loc.whLocation || '';
        const stLoc = loc.stLocation || '';
        return {
          ...it,
          whLocation: whLoc,
          stLocation: stLoc,
          whSortKey: loc.whSortKey || this._buildLocSortKey(whLoc),
          stSortKey: loc.stSortKey || this._buildLocSortKey(stLoc)
        };
      });
      this.recentLedger = Array.isArray(d.recentLedger) ? d.recentLedger : [];
      this.recentPurchases = Array.isArray(d.recentPurchases) ? d.recentPurchases : [];
      this.recentStocktakes = Array.isArray(d.recentStocktakes) ? d.recentStocktakes : [];
      this._rebuildLocationStatsFromItems();
      this.loaded = true;

      this._syncAisleFilterOptions();
      this._renderStockKpis();
      this._renderStockOverviewTable();
      this._renderLedgerTable();
      if (window.AdminInventoryOps && typeof AdminInventoryOps.renderAll === 'function') {
        AdminInventoryOps.renderAll();
      }
    } catch (err) {
      this._renderStockTableError('讀取進銷存資料失敗：' + err.message);
    } finally {
      this.isLoading = false;
      this._setReloadBtnBusy(false);
    }
  },

  _setReloadBtnBusy: function(busy) {
    ['btn-inv-reload-stock', 'btn-inv-reload-ops'].forEach(id => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.disabled = busy;
      btn.textContent = busy ? '⏳ 同步中...' : '🔄 同步雙據點庫存';
    });
  },

  runInitSchema: async function() {
    if (!confirm('確定要檢查並非破壞性補齊「商品主檔」雙據點庫存、特價品與四層儲位（倉庫儲位／門市儲位）欄位嗎？\n（既有庫存與儲位資料絕不清除）')) return;
    const btn = document.getElementById('btn-inv-init-schema');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 檢查補欄中...'; }
    try {
      const invRes = await AdminCore.apiPost('initInventorySchema', {});
      if (invRes.status !== 'success') {
        if (AdminCore.handleAuthFailure(invRes.message)) return;
        throw new Error(invRes.message);
      }
      const locRes = await AdminCore.apiPost('initLocationSchema', {}).catch(() => null);
      const d = invRes.data || {};
      const locNote = (locRes && locRes.status === 'success') ? '已確認（倉庫儲位／門市儲位＋儲位異動紀錄）' : '尚未於 GAS 部署 LocationEngine.gs';
      alert(`✅ 雙據點進銷存與儲位欄位檢查完成！\n• 掃描主檔分頁：${d.masterSheetsScanned || 1} 張\n• 儲位架構：${locNote}`);
      await this.loadOverview();
    } catch (err) {
      alert('❌ 初始化失敗：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '⚙️ 檢查欄位'; }
    }
  },

  // ================= 2. 雙據點庫存與儲位總覽骨架 (`tab-inv-stock`) =================

});

document.addEventListener('DOMContentLoaded', () => window.AdminInventory.init());

