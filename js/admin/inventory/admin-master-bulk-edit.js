// 檔案路徑：GitHub / js/admin/inventory/admin-master-bulk-edit.js
/**
 * 商品主檔資料批量調整模組（後台獨立模組）
 * 職責：
 * 1. 於「進銷存系統 ／ 後台系統商品管理」工具列自動掛載「商品主檔資料批量調整」按鈕
 * 2. 支援選擇目標欄位（預設優先「中分類」「小分類」，亦支援其他可編修主檔欄位）
 * 3. 依欄位既有儲存值統計下拉篩選＋關鍵字搜尋，呈現「編號、中文商品名稱、中分類、小分類、目前欄位值」
 * 4. 勾選目標商品後，批量將特定儲存資料替換成另一筆指定資訊（支援建議清單與清空欄位）
 * 5. 呼叫既有後端 API `batchMergeMasterProducts`（強制 createBackup: true 建立隱藏備份快照）
 *
 * 第一階段基礎資安防護：
 * 1. 全檔 100% 純 DOM 建構（document.createElement ＋ textContent），零 innerHTML 杜絕 XSS
 * 2. 所有讀寫一律經 AdminCore.apiPost 走後端 `inventory` 權限驗證，前端零密鑰
 * 3. 寫入前強制二次確認並啟用後端試算表自動備份，阻擋覆蓋 id、更新時間等保護欄位
 */
window.AdminMasterBulkEdit = (function () {
  'use strict';

  var PROTECTED_FIELDS = {
    'id': true,
    '更新時間': true,
    '倉庫實體': true,
    '倉庫預扣': true,
    '倉庫可用': true,
    '門市實體': true,
    '門市預扣': true,
    '門市可用': true,
    '現有庫存': true,
    '總庫存': true
  };

  var PRIORITY_FIELDS = ['中分類', '小分類', '大分類', '主分類', '商品狀態', '廠商', '品牌', '備註'];
  var EMPTY_SENTINEL = '__MEYA_EMPTY__';

  var state = {
    overlayEl: null,
    products: [],
    headers: [],
    selectedField: '中分類',
    filterValue: 'ALL',
    keyword: '',
    checkedIds: {},
    filteredProducts: [],
    loading: false,
    els: {}
  };

  function el(tag, attrs, text) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'className') node.className = attrs[k];
        else if (k === 'style' && typeof attrs[k] === 'object') Object.assign(node.style, attrs[k]);
        else if (k === 'disabled') node.disabled = Boolean(attrs[k]);
        else if (k === 'checked') node.checked = Boolean(attrs[k]);
        else node.setAttribute(k, String(attrs[k]));
      });
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function getProductId(p) {
    return String((p && (p.id || p['商品編號'])) || '').trim();
  }

  function getProductName(p) {
    return String((p && (p.name || p['商品名稱'] || p['中文商品名稱'] || p['品名'])) || '').trim();
  }

  function getFieldVal(p, field) {
    if (!p || !field) return '';
    var v = p[field];
    if (v === undefined || v === null) return '';
    return String(v).trim();
  }

  function isEditableField(h) {
    var name = String(h || '').trim();
    if (!name || name.charAt(0) === '_') return false;
    if (PROTECTED_FIELDS[name]) return false;
    return true;
  }

  function buildEditableFieldList(headers, products) {
    var seen = {};
    var result = [];

    function push(col) {
      var c = String(col || '').trim();
      if (!isEditableField(c) || seen[c]) return;
      seen[c] = true;
      result.push(c);
    }

    PRIORITY_FIELDS.forEach(push);
    (headers || []).forEach(push);
    (products || []).slice(0, 60).forEach(function (p) {
      if (!p || typeof p !== 'object') return;
      Object.keys(p).forEach(function (k) {
        if (k === 'name' || k === 'price' || typeof p[k] === 'object') return;
        push(k);
      });
    });

    if (!seen['中分類']) result.unshift('中分類');
    if (!seen['小分類']) {
      var midIdx = result.indexOf('中分類');
      result.splice(midIdx >= 0 ? midIdx + 1 : 0, 0, '小分類');
    }
    return result;
  }

  function showStatus(msg, isErr) {
    var box = state.els.statusBox;
    if (!box) return;
    box.textContent = msg || '';
    box.style.display = msg ? 'block' : 'none';
    box.style.background = isErr ? '#fef2f2' : '#f0fdfa';
    box.style.color = isErr ? '#991b1b' : '#115e59';
    box.style.borderColor = isErr ? '#fca5a5' : '#5eead4';
  }

  async function loadProductsData(forceRefresh) {
    if (!forceRefresh && window.AdminCore && AdminCore.state && Array.isArray(AdminCore.state.products) && AdminCore.state.products.length > 0) {
      state.products = AdminCore.state.products.slice();
      state.headers = Array.isArray(AdminCore.state.productHeaders) ? AdminCore.state.productHeaders.slice() : [];
      return;
    }
    if (typeof AdminCore === 'undefined' || typeof AdminCore.apiPost !== 'function') {
      throw new Error('尚未載入 AdminCore');
    }
    var res = await AdminCore.apiPost('getAdminDashboard', {});
    if (res.status !== 'success') {
      if (typeof AdminCore.handleAuthFailure === 'function' && AdminCore.handleAuthFailure(res.message)) {
        throw new Error('登入憑證已逾時，請重新登入');
      }
      throw new Error(res.message || '無法讀取商品主檔資料');
    }
    state.products = Array.isArray(res.products) ? res.products : [];
    state.headers = Array.isArray(res.productHeaders) ? res.productHeaders : [];
    if (AdminCore.state) {
      AdminCore.state.products = state.products;
      if (state.headers.length > 0) AdminCore.state.productHeaders = state.headers;
    }
  }

  function renderFieldOptions() {
    var sel = state.els.fieldSelect;
    if (!sel) return;
    var fields = buildEditableFieldList(state.headers, state.products);
    if (fields.indexOf(state.selectedField) === -1) {
      state.selectedField = fields[0] || '中分類';
    }
    clear(sel);
    fields.forEach(function (f) {
      var opt = el('option', { value: f }, f);
      if (f === state.selectedField) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  function renderValueFilterOptions() {
    var sel = state.els.filterValSelect;
    var datalist = state.els.newValDatalist;
    if (!sel) return;

    var counts = {};
    var emptyCount = 0;
    state.products.forEach(function (p) {
      var v = getFieldVal(p, state.selectedField);
      if (!v) {
        emptyCount++;
      } else {
        counts[v] = (counts[v] || 0) + 1;
      }
    });

    var distinctVals = Object.keys(counts).sort(function (a, b) {
      return counts[b] - counts[a] || a.localeCompare(b, 'zh-TW');
    });

    clear(sel);
    sel.appendChild(el('option', { value: 'ALL' }, '全部資料（共 ' + state.products.length + ' 筆）'));
    sel.appendChild(el('option', { value: EMPTY_SENTINEL }, '（空白／未填寫）（' + emptyCount + ' 筆）'));
    distinctVals.forEach(function (v) {
      sel.appendChild(el('option', { value: v }, v + '（' + counts[v] + ' 筆）'));
    });

    var validFilter = state.filterValue === 'ALL' || state.filterValue === EMPTY_SENTINEL || Object.prototype.hasOwnProperty.call(counts, state.filterValue);
    sel.value = validFilter ? state.filterValue : 'ALL';
    state.filterValue = sel.value;

    if (datalist) {
      clear(datalist);
      distinctVals.forEach(function (v) {
        datalist.appendChild(el('option', { value: v }));
      });
    }
  }

  function applyFilterAndRenderTable() {
    var kw = String(state.keyword || '').trim().toLowerCase();
    var field = state.selectedField;
    var fv = state.filterValue;

    state.filteredProducts = state.products.filter(function (p) {
      var val = getFieldVal(p, field);
      if (fv === EMPTY_SENTINEL) {
        if (val !== '') return false;
      } else if (fv !== 'ALL') {
        if (val !== fv) return false;
      }
      if (kw) {
        var hay = (
          getProductId(p) + ' ' +
          getProductName(p) + ' ' +
          getFieldVal(p, '中分類') + ' ' +
          getFieldVal(p, '小分類') + ' ' +
          val
        ).toLowerCase();
        if (hay.indexOf(kw) === -1) return false;
      }
      return true;
    });

    var extraHead = state.els.extraColHead;
    var showExtraCol = field !== '中分類' && field !== '小分類';
    if (extraHead) {
      extraHead.style.display = showExtraCol ? '' : 'none';
      extraHead.textContent = '目前「' + field + '」';
    }

    var tbody = state.els.tbody;
    clear(tbody);

    if (state.filteredProducts.length === 0) {
      var trEmpty = el('tr', {});
      trEmpty.appendChild(el('td', {
        colSpan: showExtraCol ? 6 : 5,
        style: { textAlign: 'center', padding: '24px', color: '#64748b' }
      }, '目前篩選條件無符合商品。'));
      tbody.appendChild(trEmpty);
      updateSelectionStats();
      return;
    }

    var MAX_DISPLAY = 500;
    var slice = state.filteredProducts.slice(0, MAX_DISPLAY);
    slice.forEach(function (p) {
      var pid = getProductId(p);
      if (!pid) return;
      var tr = el('tr', {});

      var tdChk = el('td', { style: { textAlign: 'center' } });
      var chk = el('input', { type: 'checkbox', checked: Boolean(state.checkedIds[pid]) });
      chk.addEventListener('change', function () {
        if (chk.checked) state.checkedIds[pid] = true;
        else delete state.checkedIds[pid];
        updateSelectionStats();
      });
      tdChk.appendChild(chk);
      tr.appendChild(tdChk);

      tr.appendChild(el('td', { style: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: '12.5px', fontWeight: '600' } }, pid));
      tr.appendChild(el('td', { style: { fontSize: '13px', color: '#0f172a' } }, getProductName(p) || '（無品名）'));

      var midVal = getFieldVal(p, '中分類');
      var subVal = getFieldVal(p, '小分類');
      tr.appendChild(el('td', {
        style: {
          fontSize: '12.5px',
          color: field === '中分類' ? '#0f766e' : '#334155',
          fontWeight: field === '中分類' ? '700' : '400'
        }
      }, midVal || '—'));
      tr.appendChild(el('td', {
        style: {
          fontSize: '12.5px',
          color: field === '小分類' ? '#0f766e' : '#334155',
          fontWeight: field === '小分類' ? '700' : '400'
        }
      }, subVal || '—'));

      if (showExtraCol) {
        tr.appendChild(el('td', {
          style: { fontSize: '12.5px', color: '#0f766e', fontWeight: '700' }
        }, getFieldVal(p, field) || '—'));
      }

      tbody.appendChild(tr);
    });

    if (state.filteredProducts.length > MAX_DISPLAY) {
      var trMore = el('tr', {});
      trMore.appendChild(el('td', {
        colSpan: showExtraCol ? 6 : 5,
        style: { textAlign: 'center', padding: '10px', fontSize: '12px', color: '#b45309', background: '#fffbeb' }
      }, '篩選結果共 ' + state.filteredProducts.length + ' 筆，畫面顯示前 ' + MAX_DISPLAY + ' 筆。建議先輸入關鍵字或選取指定欄位值縮小範圍後再勾選。'));
      tbody.appendChild(trMore);
    }

    updateSelectionStats();
  }

  function updateSelectionStats() {
    var checkedCount = Object.keys(state.checkedIds).length;
    if (state.els.matchPill) {
      state.els.matchPill.textContent = '符合篩選：' + state.filteredProducts.length + ' 筆';
    }
    if (state.els.checkedPill) {
      state.els.checkedPill.textContent = '已勾選：' + checkedCount + ' 筆';
    }
    if (state.els.applyBtn) {
      state.els.applyBtn.disabled = state.loading || checkedCount === 0;
      state.els.applyBtn.textContent = state.loading
        ? '寫入中，請稍候…'
        : ('✅ 確認批量調整（' + checkedCount + ' 筆）');
    }
  }

  async function executeBulkUpdate() {
    var ids = Object.keys(state.checkedIds);
    if (ids.length === 0) {
      showStatus('請先勾選至少 1 筆商品。', true);
      return;
    }

    var targetField = state.selectedField;
    if (!isEditableField(targetField)) {
      showStatus('欄位「' + targetField + '」受系統保護，無法批量覆蓋。', true);
      return;
    }

    var allowEmpty = Boolean(state.els.clearChk && state.els.clearChk.checked);
    var newValue = allowEmpty ? '' : String(state.els.newValInput ? state.els.newValInput.value : '').trim();
    if (!allowEmpty && !newValue) {
      showStatus('請輸入「欲替換的新資料」，或勾選「清空此欄位內容」。', true);
      return;
    }

    var oldLabel = state.filterValue === 'ALL'
      ? '已勾選之商品原值'
      : (state.filterValue === EMPTY_SENTINEL ? '（空白）' : ('「' + state.filterValue + '」'));
    var newLabel = allowEmpty ? '（清空為空白）' : ('「' + newValue + '」');

    var ok = window.confirm(
      '確定執行【商品主檔資料批量調整】？\n\n' +
      '・調整欄位：' + targetField + '\n' +
      '・目標範圍：' + oldLabel + '\n' +
      '・替換成新值：' + newLabel + '\n' +
      '・影響筆數：' + ids.length + ' 筆商品\n\n' +
      '（系統將自動於進銷存試算表建立隱藏備份快照）'
    );
    if (!ok) return;

    state.loading = true;
    updateSelectionStats();
    showStatus('正在建立備份快照並批量更新「' + targetField + '」…', false);

    try {
      var updates = ids.map(function (pid) {
        var fieldsObj = {};
        fieldsObj[targetField] = newValue;
        return { productId: pid, fields: fieldsObj };
      });

      var res = await AdminCore.apiPost('batchMergeMasterProducts', {
        updates: updates,
        createBackup: true,
        sourceName: '商品主檔資料批量調整（' + targetField + '）'
      });

      if (res.status !== 'success') {
        if (typeof AdminCore.handleAuthFailure === 'function' && AdminCore.handleAuthFailure(res.message)) {
          return;
        }
        throw new Error(res.message || '批量調整失敗');
      }

      var data = res.data || {};
      var idMap = {};
      ids.forEach(function (id) { idMap[id] = true; });
      state.products.forEach(function (p) {
        var pid = getProductId(p);
        if (idMap[pid]) p[targetField] = newValue;
      });
      if (window.AdminCore && AdminCore.state && Array.isArray(AdminCore.state.products)) {
        AdminCore.state.products.forEach(function (p) {
          var pid = getProductId(p);
          if (idMap[pid]) p[targetField] = newValue;
        });
      }

      state.checkedIds = {};
      renderValueFilterOptions();
      applyFilterAndRenderTable();

      var backupMsg = data.backupSheetName ? ('｜備份分頁：' + data.backupSheetName) : '';
      showStatus(
        '已完成批量調整：共更新 ' + (data.updatedCount || 0) + ' 筆商品之「' + targetField + '」為 ' + newLabel + backupMsg,
        false
      );

      // 嘗試同步重新整理原頁面表格
      var reloadBtn = document.getElementById('btn-inv-prod-reload');
      if (reloadBtn && typeof reloadBtn.click === 'function') {
        setTimeout(function () { reloadBtn.click(); }, 300);
      }
    } catch (err) {
      showStatus('批量調整失敗：' + (err.message || err), true);
    } finally {
      state.loading = false;
      updateSelectionStats();
    }
  }

  function buildModal() {
    var overlay = el('div', {
      id: 'master-bulk-edit-overlay',
      style: {
        position: 'fixed',
        inset: '0',
        background: 'rgba(15, 23, 42, 0.58)',
        zIndex: '9998',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '14px'
      }
    });
    overlay.addEventListener('click', function (ev) {
      if (ev.target === overlay) overlay.style.display = 'none';
    });

    var dialog = el('div', {
      style: {
        width: '100%',
        maxWidth: '920px',
        maxHeight: '92vh',
        display: 'flex',
        flexDirection: 'column',
        background: '#ffffff',
        borderRadius: '14px',
        boxShadow: '0 24px 60px rgba(15,23,42,0.32)',
        overflow: 'hidden',
        color: '#0f172a'
      }
    });

    // Header
    var head = el('div', {
      style: {
        padding: '14px 18px',
        borderBottom: '1px solid #e2e8f0',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '10px',
        background: '#f8fafc'
      }
    });
    var titleWrap = el('div', {});
    titleWrap.appendChild(el('h3', { style: { margin: '0 0 2px 0', fontSize: '17px', fontWeight: '800' } }, '商品主檔資料批量調整'));
    titleWrap.appendChild(el('div', { style: { fontSize: '12.5px', color: '#64748b' } }, '篩選特定欄位（中分類／小分類／其他欄位）的指定儲存資料，勾選商品後一鍵批量替換（自動備份）。'));
    head.appendChild(titleWrap);

    var closeBtn = el('button', {
      type: 'button',
      className: 'btn btn-outline',
      style: { padding: '6px 12px', fontSize: '13px' }
    }, '關閉');
    closeBtn.addEventListener('click', function () { overlay.style.display = 'none'; });
    head.appendChild(closeBtn);
    dialog.appendChild(head);

    // Body
    var body = el('div', {
      style: {
        padding: '14px 18px',
        overflowY: 'auto',
        flex: '1'
      }
    });

    var statusBox = el('div', {
      style: {
        display: 'none',
        padding: '10px 12px',
        borderRadius: '8px',
        border: '1px solid #5eead4',
        fontSize: '13px',
        fontWeight: '600',
        marginBottom: '12px'
      }
    });
    state.els.statusBox = statusBox;
    body.appendChild(statusBox);

    // Step 1: Field & Filter Controls
    var filterCard = el('div', {
      style: {
        background: '#f8fafc',
        border: '1px solid #e2e8f0',
        borderRadius: '10px',
        padding: '12px',
        marginBottom: '12px'
      }
    });
    filterCard.appendChild(el('div', { style: { fontWeight: '700', fontSize: '13px', marginBottom: '8px' } }, '1. 選擇要調整的欄位與篩選指定資料'));

    var filterRow = el('div', {
      style: {
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
        gap: '10px',
        alignItems: 'end'
      }
    });

    var fieldWrap = el('div', {});
    fieldWrap.appendChild(el('label', { style: { display: 'block', fontSize: '12px', color: '#475569', marginBottom: '4px' } }, '目標欄位'));
    var fieldSelect = el('select', { className: 'input-ctrl full-width' });
    fieldSelect.addEventListener('change', function () {
      state.selectedField = fieldSelect.value;
      state.filterValue = 'ALL';
      state.checkedIds = {};
      renderValueFilterOptions();
      applyFilterAndRenderTable();
    });
    state.els.fieldSelect = fieldSelect;
    fieldWrap.appendChild(fieldSelect);
    filterRow.appendChild(fieldWrap);

    var valWrap = el('div', {});
    valWrap.appendChild(el('label', { style: { display: 'block', fontSize: '12px', color: '#475569', marginBottom: '4px' } }, '篩選原儲存資料'));
    var filterValSelect = el('select', { className: 'input-ctrl full-width' });
    filterValSelect.addEventListener('change', function () {
      state.filterValue = filterValSelect.value;
      state.checkedIds = {};
      applyFilterAndRenderTable();
    });
    state.els.filterValSelect = filterValSelect;
    valWrap.appendChild(filterValSelect);
    filterRow.appendChild(valWrap);

    var kwWrap = el('div', {});
    kwWrap.appendChild(el('label', { style: { display: 'block', fontSize: '12px', color: '#475569', marginBottom: '4px' } }, '關鍵字篩選（編號／品名）'));
    var kwInput = el('input', {
      type: 'text',
      className: 'input-ctrl full-width',
      placeholder: '輸入編號或中文品名...'
    });
    kwInput.addEventListener('input', function () {
      state.keyword = kwInput.value;
      applyFilterAndRenderTable();
    });
    kwWrap.appendChild(kwInput);
    filterRow.appendChild(kwWrap);

    filterCard.appendChild(filterRow);
    body.appendChild(filterCard);

    // Step 2: Toolbar & Table
    var listBar = el('div', {
      style: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '8px',
        marginBottom: '8px'
      }
    });
    var listLeft = el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } });
    var matchPill = el('span', { className: 'pill pill-off' }, '符合篩選：0 筆');
    var checkedPill = el('span', { className: 'pill pill-ok' }, '已勾選：0 筆');
    state.els.matchPill = matchPill;
    state.els.checkedPill = checkedPill;
    listLeft.appendChild(el('strong', { style: { fontSize: '13px' } }, '2. 勾選欲調整商品：'));
    listLeft.appendChild(matchPill);
    listLeft.appendChild(checkedPill);
    listBar.appendChild(listLeft);

    var listRight = el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } });
    var btnSelectAll = el('button', { type: 'button', className: 'btn btn-outline', style: { padding: '5px 10px', fontSize: '12px' } }, '全選目前篩選');
    btnSelectAll.addEventListener('click', function () {
      state.filteredProducts.forEach(function (p) {
        var pid = getProductId(p);
        if (pid) state.checkedIds[pid] = true;
      });
      applyFilterAndRenderTable();
    });
    var btnClearSel = el('button', { type: 'button', className: 'btn btn-outline', style: { padding: '5px 10px', fontSize: '12px' } }, '取消全選');
    btnClearSel.addEventListener('click', function () {
      state.checkedIds = {};
      applyFilterAndRenderTable();
    });
    var btnReload = el('button', { type: 'button', className: 'btn btn-outline', style: { padding: '5px 10px', fontSize: '12px' } }, '🔄 重讀最新主檔');
    btnReload.addEventListener('click', async function () {
      try {
        showStatus('重新讀取最新商品主檔中…', false);
        await loadProductsData(true);
        renderFieldOptions();
        renderValueFilterOptions();
        applyFilterAndRenderTable();
        showStatus('已同步最新商品主檔（共 ' + state.products.length + ' 筆）。', false);
      } catch (err) {
        showStatus(err.message || '讀取失敗', true);
      }
    });
    listRight.appendChild(btnSelectAll);
    listRight.appendChild(btnClearSel);
    listRight.appendChild(btnReload);
    listBar.appendChild(listRight);
    body.appendChild(listBar);

    var tableWrap = el('div', {
      className: 'table-wrap',
      style: {
        maxHeight: '300px',
        overflowY: 'auto',
        border: '1px solid #e2e8f0',
        borderRadius: '10px',
        marginBottom: '12px'
      }
    });
    var table = el('table', { style: { width: '100%', borderCollapse: 'collapse' } });
    var thead = el('thead', {});
    var hr = el('tr', { style: { position: 'sticky', top: '0', background: '#f1f5f9', zIndex: '1' } });
    hr.appendChild(el('th', { style: { width: '48px', textAlign: 'center' } }, '選取'));
    hr.appendChild(el('th', { style: { width: '140px' } }, '商品編號'));
    hr.appendChild(el('th', {}, '中文商品名稱'));
    hr.appendChild(el('th', { style: { width: '130px' } }, '中分類'));
    hr.appendChild(el('th', { style: { width: '130px' } }, '小分類'));
    var extraColHead = el('th', { style: { width: '140px', display: 'none' } }, '目前欄位值');
    state.els.extraColHead = extraColHead;
    hr.appendChild(extraColHead);
    thead.appendChild(hr);
    table.appendChild(thead);

    var tbody = el('tbody', {});
    state.els.tbody = tbody;
    table.appendChild(tbody);
    tableWrap.appendChild(table);
    body.appendChild(tableWrap);

    // Step 3: Replace Value & Execute
    var applyCard = el('div', {
      style: {
        background: '#f0fdfa',
        border: '1px solid #99f6e4',
        borderRadius: '10px',
        padding: '12px'
      }
    });
    applyCard.appendChild(el('div', { style: { fontWeight: '700', fontSize: '13px', color: '#115e59', marginBottom: '8px' } }, '3. 設定欲替換的新資料並套用'));

    var applyRow = el('div', {
      style: {
        display: 'flex',
        flexWrap: 'wrap',
        gap: '10px',
        alignItems: 'center'
      }
    });

    var newValInput = el('input', {
      type: 'text',
      className: 'input-ctrl',
      list: 'master-bulk-new-val-datalist',
      placeholder: '輸入或選擇欲替換成的新資料...',
      style: { flex: '1', minWidth: '220px' }
    });
    var datalist = el('datalist', { id: 'master-bulk-new-val-datalist' });
    state.els.newValInput = newValInput;
    state.els.newValDatalist = datalist;
    applyRow.appendChild(newValInput);
    applyRow.appendChild(datalist);

    var clearLabel = el('label', { style: { display: 'flex', alignItems: 'center', gap: '5px', fontSize: '12.5px', color: '#334155', cursor: 'pointer' } });
    var clearChk = el('input', { type: 'checkbox' });
    clearChk.addEventListener('change', function () {
      newValInput.disabled = clearChk.checked;
      if (clearChk.checked) newValInput.value = '';
    });
    state.els.clearChk = clearChk;
    clearLabel.appendChild(clearChk);
    clearLabel.appendChild(document.createTextNode('清空此欄位內容'));
    applyRow.appendChild(clearLabel);

    var applyBtn = el('button', {
      type: 'button',
      className: 'btn btn-success',
      disabled: true
    }, '✅ 確認批量調整（0 筆）');
    applyBtn.addEventListener('click', executeBulkUpdate);
    state.els.applyBtn = applyBtn;
    applyRow.appendChild(applyBtn);

    applyCard.appendChild(applyRow);
    body.appendChild(applyCard);

    dialog.appendChild(body);
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);
    state.overlayEl = overlay;
  }

  async function openModal() {
    if (!state.overlayEl) buildModal();
    state.overlayEl.style.display = 'flex';
    state.checkedIds = {};
    showStatus('載入商品主檔中…', false);
    try {
      await loadProductsData(false);
      renderFieldOptions();
      renderValueFilterOptions();
      applyFilterAndRenderTable();
      showStatus('', false);
    } catch (err) {
      showStatus(err.message || '載入商品主檔失敗', true);
    }
  }

  function injectToolbarButton() {
    if (document.getElementById('btn-inv-bulk-edit')) return;
    var createBtn = document.getElementById('btn-inv-create-product');
    if (!createBtn || !createBtn.parentNode) return;

    var bulkBtn = el('button', {
      type: 'button',
      id: 'btn-inv-bulk-edit',
      className: 'btn btn-warning'
    }, '商品主檔資料批量調整');
    bulkBtn.addEventListener('click', openModal);
    createBtn.parentNode.insertBefore(bulkBtn, createBtn);
  }

  function init() {
    injectToolbarButton();
    if (typeof AdminCore !== 'undefined' && typeof AdminCore.onTabActivated === 'function') {
      AdminCore.onTabActivated('tab-inv-products', injectToolbarButton);
    }
  }

  return {
    init: init,
    openModal: openModal
  };
})();
