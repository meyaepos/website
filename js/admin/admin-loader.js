// 檔案路徑：GitHub / js/admin/admin-loader.js
/**
 * 後台管理員頁面集中式模組載入器
 * 職責：
 * 1. 統一管理所有後台 JS 模組的載入順序與版本號，避免每次改版或升版都要整份重貼 Meya-hq-8k4x.html。
 * 2. 以嚴格路徑白名單與同步循序載入（維持與原生 <script> 完全相同的 DOMContentLoaded 時序）。
 * 3. 頁面就緒後自動將「調整商品分類」區塊掛載至 #master-cat-panel-root。
 */
(function () {
  'use strict';

  var DEFAULT_VER = '20261230a';
  var SAFE_JS_PATH = /^\.\/js\/[a-zA-Z0-9_\/\-]+\.js$/;
  var SAFE_VER = /^[a-zA-Z0-9_\-]+$/;

  // 載入順序必須嚴格維持（先底層與共用彈窗，再各業務模組）
  var SCRIPT_MANIFEST = [
    // 基礎設定、條碼掃描、定位與共用彈窗 DOM
    { path: './js/config.js', v: '20261209d' },
    { path: './js/admin/admin-modals-dom.js', v: DEFAULT_VER },
    { path: './js/scanner-engine.js', v: '20261209d' },
    { path: './js/location-widget.js', v: '20261209d' },

    // 核心與權限驗證
    { path: './js/admin/admin-core.js', v: '20261229d' },
    { path: './js/admin/admin-auth.js', v: '20261229e' },

    // 商品管理與圖庫上傳
    { path: './js/admin/admin-products.js', v: '20261229f' },
    { path: './js/admin/admin-products-p2.js', v: '20261229a' },
    { path: './js/admin/admin-products-p3.js', v: '20261229f' },
    { path: './js/admin/admin-products-p4.js', v: '20261215d' },
    { path: './js/admin/admin-media-upload.js', v: '20261209d' },

    // Excel 與內容管理
    { path: './js/admin/admin-excel.js', v: '20261215d' },
    { path: './js/admin/admin-excel-p2.js', v: '20261215d' },
    { path: './js/admin/admin-excel-p3.js', v: '20261215d' },
    { path: './js/admin/admin-content.js', v: '20261215d' },
    { path: './js/admin/admin-content-p2.js', v: '20261215d' },

    // 進銷存系統與供應商／中分類小分類基礎資料
    { path: './js/admin/inventory/admin-master-catalog.js', v: DEFAULT_VER },
    { path: './js/admin/inventory/admin-master-bulk-edit.js', v: '20261231a' },
    { path: './js/admin/inventory/admin-inventory.js', v: '20261215d' },
    { path: './js/admin/inventory/admin-inventory-p2.js', v: '20261215d' },
    { path: './js/admin/inventory/admin-inventory-p3.js', v: '20261215d' },
    { path: './js/admin/inventory/admin-inventory-ops.js', v: '20261229d' },
    { path: './js/admin/inventory/admin-inventory-ops-p2.js', v: '20261229d' },
    { path: './js/admin/inventory/admin-inventory-ops-p3.js', v: '20261229d' },
    { path: './js/admin/inventory/admin-transfers.js', v: '20261215d' },
    { path: './js/admin/inventory/admin-transfers-p2.js', v: '20261215d' },
    { path: './js/admin/inventory/admin-transfers-p3.js', v: '20261215d' },
    { path: './js/admin/inventory/admin-labels.js', v: '20261215d' },
    { path: './js/admin/inventory/admin-labels-p2.js', v: '20261229a' },
    { path: './js/admin/inventory/admin-labels-p3.js', v: '20261215d' },
    { path: './js/admin/inventory/admin-labels-p4.js', v: '20261229a' },

    // 會員 CRM 系統
    { path: './js/admin/crm/admin-crm.js', v: '20261215d' },
    { path: './js/admin/crm/admin-crm-p2.js', v: '20261215d' },
    { path: './js/admin/crm/admin-crm-p3.js', v: '20261215d' },
    { path: './js/admin/crm/admin-crm-p4.js', v: '20261215d' },
    { path: './js/admin/crm/admin-crm-modals.js', v: '20261215d' },
    { path: './js/admin/crm/admin-crm-modals-p2.js', v: '20261215d' },

    // POS 結帳、訂單、退貨與現金流
    { path: './js/admin/pos/admin-pos.js', v: '20261229d' },
    { path: './js/admin/pos/admin-pos-p2.js', v: '20261229d' },
    { path: './js/admin/pos/admin-pos-p3.js', v: DEFAULT_VER },
    { path: './js/admin/pos/admin-pos-p4.js', v: '20261215d' },
    { path: './js/admin/pos/admin-pos-orders.js', v: '20261215d' },
    { path: './js/admin/pos/admin-pos-orders-p2.js', v: '20261215d' },
    { path: './js/admin/pos/admin-pos-orders-p3.js', v: '20261215d' },
    { path: './js/admin/pos/admin-pos-returns.js', v: '20261215d' },
    { path: './js/admin/pos/admin-pos-returns-p2.js', v: '20261215d' },
    { path: './js/admin/pos/admin-pos-cash.js', v: '20261209d' },
    { path: './js/admin/pos/admin-invoice-panel.js', v: DEFAULT_VER },

    // 報表、六個月冷歸檔、網站設定、人員授權與出缺勤打卡
    { path: './js/admin/reports/admin-reports.js', v: '20261229d' },
    { path: './js/admin/reports/admin-reports-p2.js', v: '20261229d' },
    { path: './js/admin/reports/admin-archive.js', v: '20261209d' },
    { path: './js/admin/admin-site.js', v: '20261209d' },
    { path: './js/admin/admin-staff-auth.js', v: '20261215a' },
    { path: './js/admin/attendance/admin-attendance.js', v: '20261230a' },
    { path: './js/admin/attendance/admin-attendance-p2.js', v: '20261230a' }
  ];

  // 資安防護：僅允許白名單相對路徑與英數版本號，防止外部腳本注入
  function writeSafeScriptTag(entry) {
    if (!entry || !SAFE_JS_PATH.test(entry.path)) return;
    var ver = (entry.v && SAFE_VER.test(entry.v)) ? entry.v : DEFAULT_VER;
    var src = entry.path + '?v=' + ver;
    if (document.readyState === 'loading') {
      document.write('<script src="' + src + '"><\/script>');
    } else {
      var el = document.createElement('script');
      el.src = src;
      el.async = false;
      document.body.appendChild(el);
    }
  }

  for (var i = 0; i < SCRIPT_MANIFEST.length; i++) {
    writeSafeScriptTag(SCRIPT_MANIFEST[i]);
  }

  // 自動掛載「調整商品分類」區塊至進銷存商品管理頁面
  function initMasterCatalogMounts() {
    if (window.AdminMasterCatalog && typeof window.AdminMasterCatalog.mountCategoryAdjustPanel === 'function') {
      var panelRoot = document.getElementById('master-cat-panel-root');
      if (panelRoot && !panelRoot.dataset.mounted) {
        panelRoot.dataset.mounted = '1';
        window.AdminMasterCatalog.mountCategoryAdjustPanel(panelRoot);
      }
    }
    if (window.AdminInvoicePanel && typeof window.AdminInvoicePanel.init === 'function') {
      window.AdminInvoicePanel.init();
    }
    if (window.AdminMasterBulkEdit && typeof window.AdminMasterBulkEdit.init === 'function') {
      window.AdminMasterBulkEdit.init();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initMasterCatalogMounts);
  } else {
    setTimeout(initMasterCatalogMounts, 0);
  }

  window.AdminLoader = {
    version: DEFAULT_VER,
    count: SCRIPT_MANIFEST.length,
    getManifest: function () { return SCRIPT_MANIFEST.slice(); }
  };
})();
