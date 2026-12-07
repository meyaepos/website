/**
 * 檔案路徑：/js/mobile-ops.js
 * 手機現場作業專區主控腳本（純 QR Code 高速掃碼 ＋ 自動轉大寫純英數 ＋ 第一階段基礎資安加固版）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全程採 POST JSON Body 傳遞 Session Token，呼叫最小權限 getMobileOpsProducts（絕不下發成本與批價）
 * 2. 保留 LINE LIFF getIDToken() 後端驗簽登入流程（絕不傳送未驗證之 userId）
 * 3. 全檔採用純 DOM (createElement + textContent) 安全渲染，零 innerHTML 防 XSS，圖片強制驗證 https:// 白名單
 * 4. 登出主動呼叫後端撤銷憑證，並立即清空記憶體商品清單、撿貨單、購物車與畫面狀態
 */
window.MobileOps = {
  activeMode: 'picking',
  products: [],
  operator: { name: '未登入', roleGroup: '' },

  pickingOrderId: '',
  pickingItems: [],
  posCart: [],

  init: async function() {
    this.bindEvents();
    ScannerEngine.init((code, source) => this.handleIncomingScan(code, source));
    await this.initAuth();
  },

  _normalizeCode: function(raw) {
    if (window.ScannerEngine && typeof ScannerEngine.normalizeCode === 'function') {
      return ScannerEngine.normalizeCode(raw);
    }
    let s = String(raw === null || raw === undefined ? '' : raw);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    return s.toUpperCase().replace(/[^A-Z0-9\-]/g, '').trim().slice(0, 64);
  },

  _sanitizeImageUrl: function(rawUrl) {
    const clean = String(rawUrl || '').trim();
    return /^https:\/\//i.test(clean) ? clean : '';
  },

  bindEvents: function() {
    document.getElementById('m-login-form').addEventListener('submit', e => {
      e.preventDefault();
      this.executeLogin();
    });
    document.getElementById('m-btn-logout').addEventListener('click', () => this.lockAndLogout());
    document.getElementById('m-btn-sync').addEventListener('click', () => this.syncProducts());

    document.getElementById('m-btn-toggle-cam').addEventListener('click', () => this.toggleCamera());

    // 掛載 2D 掃描器與手動輸入框：免疫中文輸入法並自動轉換為大寫純英數
    const manualInput = document.getElementById('m-manual-input');
    const orderInput = document.getElementById('m-order-id-input');

    const submitManualInput = codeVal => {
      const clean = this._normalizeCode(codeVal);
      if (!clean) return;
      ScannerEngine.submitManualCode(clean);
      if (manualInput) manualInput.value = '';
    };

    if (manualInput && window.ScannerEngine && typeof ScannerEngine.attachScannerInput === 'function') {
      ScannerEngine.attachScannerInput(manualInput, code => submitManualInput(code));
    }

    if (orderInput && window.ScannerEngine && typeof ScannerEngine.attachScannerInput === 'function') {
      ScannerEngine.attachScannerInput(orderInput, code => {
        orderInput.value = code;
        this.pickingOrderId = code;
        this.showToast(`已帶入訂單編號：${code}`, 'info');
      });
    }

    document.getElementById('m-manual-scan-form').addEventListener('submit', e => {
      e.preventDefault();
      if (!manualInput) return;
      submitManualInput(manualInput.value);
    });

    document.querySelectorAll('.m-nav-btn').forEach(btn => {
      btn.addEventListener('click', () => this.switchMode(btn.dataset.mode));
    });

    document.getElementById('m-btn-demo-order').addEventListener('click', () => this.loadSamplePickingOrder());
    document.getElementById('m-btn-add-pick-sku').addEventListener('click', () => this.promptAddPickingItem());
    document.getElementById('m-btn-finish-pick').addEventListener('click', () => this.finishPickingOrder());

    document.getElementById('m-btn-clear-cart').addEventListener('click', () => {
      this.posCart = [];
      this.renderPosCart();
    });
    document.getElementById('m-btn-pos-checkout').addEventListener('click', () => {
      alert('POS 快速收銀草稿已就緒！將於階段 2-5 正式接軌 DB_POS 結帳與防負庫存扣帳。');
    });
  },

  // ================= 1. 認證邏輯（含 LINE LIFF ID Token 後端驗簽插槽） =================

  getSessionToken: function() {
    return sessionStorage.getItem('MEYA_SESSION_TOKEN') || '';
  },

  tryLineLiffLogin: async function() {
    if (typeof liff === 'undefined' || typeof CONFIG === 'undefined' || !CONFIG.MOBILE_LIFF_ID) {
      return false;
    }
    try {
      await liff.init({ liffId: CONFIG.MOBILE_LIFF_ID });
      if (!liff.isLoggedIn()) return false;
      const idToken = liff.getIDToken();
      if (!idToken) return false;

      const res = await fetch(CONFIG.GAS_API_URL, {
        method: 'POST',
        body: JSON.stringify({
          action: 'lineLiffLogin',
          idToken: idToken,
          module: 'inventory'
        })
      });
      const json = await res.json();
      if (json.status === 'success' && json.data && json.data.sessionToken) {
        sessionStorage.setItem('MEYA_SESSION_TOKEN', json.data.sessionToken);
        if (json.data.admin) this.operator = json.data.admin;
        return await this.syncProducts(true);
      }
    } catch (_) {}
    return false;
  },

  initAuth: async function() {
    if (this.getSessionToken()) {
      const ok = await this.syncProducts(true);
      if (ok) return;
    }

    const liffOk = await this.tryLineLiffLogin();
    if (liffOk) return;

    const descEl = document.getElementById('m-login-desc');
    try {
      const res = await fetch(CONFIG.GAS_API_URL + '?action=getAuthPolicy');
      const json = await res.json();
      if (json.status === 'success' && json.policy) {
        descEl.textContent = '嚴格安全驗證模式：輸入管理密鑰即可開啟現場 QR 掃碼作業';
      }
    } catch (_) {
      descEl.textContent = '無法連線至 GAS，請確認網路與設定';
    }
  },

  executeLogin: async function() {
    const errEl = document.getElementById('m-login-error');
    const btn = document.getElementById('m-login-btn');
    const adminToken = document.getElementById('m-token-input').value.trim();

    if (!adminToken) {
      errEl.textContent = '請輸入管理密鑰';
      errEl.style.display = 'block';
      return;
    }

    errEl.style.display = 'none';
    btn.disabled = true;
    btn.textContent = '⏳ 驗證中...';

    try {
      const res = await fetch(CONFIG.GAS_API_URL, {
        method: 'POST',
        body: JSON.stringify({ action: 'adminLogin', adminToken })
      });
      const json = await res.json();
      if (json.status !== 'success') throw new Error(json.message || '驗證失敗');

      sessionStorage.setItem('MEYA_SESSION_TOKEN', json.data.sessionToken);
      if (json.data.admin) this.operator = json.data.admin;

      await this.syncProducts(true);
    } catch (err) {
      errEl.textContent = err.message.replace(/^Unauthorized:\s*/, '');
      errEl.style.display = 'block';
    } finally {
      btn.disabled = false;
      btn.textContent = '🔒 進入手機作業區';
    }
  },

  lockAndLogout: async function() {
    await ScannerEngine.stopCamera('m-scan-status');
    document.getElementById('m-camera-wrap').style.display = 'none';
    this._updateCamBtn(false);

    const token = this.getSessionToken();
    if (token && typeof CONFIG !== 'undefined' && CONFIG.GAS_API_URL) {
      try {
        await fetch(CONFIG.GAS_API_URL, {
          method: 'POST',
          body: JSON.stringify({ action: 'adminLogout', token })
        });
      } catch (_) {}
    }

    sessionStorage.removeItem('MEYA_SESSION_TOKEN');
    this.products = [];
    this.pickingOrderId = '';
    this.pickingItems = [];
    this.posCart = [];
    this.operator = { name: '未登入', roleGroup: '' };

    this.renderPickingList();
    this.renderPosCart();
    const lookupBox = document.getElementById('m-lookup-result');
    if (lookupBox) lookupBox.textContent = '等待掃描商品二維碼 (QR Code)...';
    const toastEl = document.getElementById('m-scan-toast');
    if (toastEl) toastEl.style.display = 'none';

    document.getElementById('m-app').classList.remove('unlocked');
    document.getElementById('m-login-screen').classList.remove('hidden');
    document.getElementById('m-token-input').value = '';
  },

  /**
   * 【最小權限讀取】走 POST 呼叫 getMobileOpsProducts，不於 URL 暴露 Token 且不回傳成本進價
   */
  syncProducts: async function(unlockOnSuccess = false) {
    try {
      const res = await fetch(CONFIG.GAS_API_URL, {
        method: 'POST',
        body: JSON.stringify({
          action: 'getMobileOpsProducts',
          token: this.getSessionToken()
        })
      });
      const data = await res.json();

      if (data.status !== 'success') {
        if (String(data.message).includes('Unauthorized') || String(data.message).includes('Forbidden')) {
          sessionStorage.removeItem('MEYA_SESSION_TOKEN');
          return false;
        }
        throw new Error(data.message);
      }

      this.products = (data.products || []).map(p => ({
        ...p,
        _normId: this._normalizeCode(p.id),
        _normBarcode: this._normalizeCode(p['條碼']),
        _normIntlBarcode: this._normalizeCode(p['國際條碼'])
      }));
      if (data.admin) this.operator = data.admin;

      document.getElementById('m-operator-label').textContent =
        `操作人員：${this.operator.name} [${this.operator.roleGroup || '現場模式'}]`;
      document.getElementById('m-db-count-pill').textContent = `已同步 ${this.products.length} 件商品`;

      if (unlockOnSuccess) {
        document.getElementById('m-login-screen').classList.add('hidden');
        document.getElementById('m-app').classList.add('unlocked');
      }
      return true;
    } catch (err) {
      this.showToast('資料同步失敗：' + err.message, 'err');
      return false;
    }
  },

  // ================= 2. 掃碼分流與鏡頭控制 =================

  toggleCamera: async function() {
    const wrap = document.getElementById('m-camera-wrap');
    if (ScannerEngine.isCameraRunning) {
      await ScannerEngine.stopCamera('m-scan-status');
      wrap.style.display = 'none';
      this._updateCamBtn(false);
    } else {
      wrap.style.display = 'block';
      const started = await ScannerEngine.startCamera('m-qr-reader', 'm-scan-status');
      if (!started) wrap.style.display = 'none';
      this._updateCamBtn(started);
    }
  },

  _updateCamBtn: function(running) {
    const btn = document.getElementById('m-btn-toggle-cam');
    btn.classList.toggle('active', running);
    btn.textContent = running ? '⏹ 關閉鏡頭' : '📷 開啟鏡頭';
  },

  switchMode: function(mode) {
    this.activeMode = mode;
    document.querySelectorAll('.m-nav-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
    document.querySelectorAll('.m-panel').forEach(p => p.classList.remove('active'));
    const targetPanel = document.getElementById('m-panel-' + mode);
    if (targetPanel) targetPanel.classList.add('active');
  },

  findProductByCode: function(rawCode) {
    const normTarget = this._normalizeCode(rawCode);
    if (!normTarget) return null;

    return this.products.find(p =>
      p._normId === normTarget ||
      (p._normBarcode && p._normBarcode === normTarget) ||
      (p._normIntlBarcode && p._normIntlBarcode === normTarget)
    ) || null;
  },

  handleIncomingScan: function(code, source) {
    const cleanCode = this._normalizeCode(code);
    if (!cleanCode) return;

    if (this.activeMode === 'picking') this.processPickingScan(cleanCode, source);
    else if (this.activeMode === 'lookup') this.processLookupScan(cleanCode, source);
    else if (this.activeMode === 'pos') this.processPosScan(cleanCode, source);
  },

  showToast: function(msg, type = 'info') {
    const el = document.getElementById('m-scan-toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'm-scan-toast toast-' + type;
    el.style.display = 'block';
  },

  // ================= 3. 模式一：出貨 QR 掃碼核對撿貨 =================

  loadSamplePickingOrder: function() {
    if (this.products.length === 0) return alert('尚無商品資料，請先點擊上方「同步」。');
    const samples = this.products.slice(0, 3);
    this.pickingOrderId = 'DEMO-' + String(Date.now()).slice(-6);
    document.getElementById('m-order-id-input').value = this.pickingOrderId;

    this.pickingItems = samples.map((p, idx) => ({
      id: this._normalizeCode(p.id) || String(p.id),
      barcode: this._normalizeCode(p['條碼'] || p.id),
      name: String(p.name || ''),
      required: idx === 0 ? 2 : 1,
      picked: 0
    }));

    this.renderPickingList();
    this.showToast(`已載入實品測試單 ${this.pickingOrderId}，請掃描清單內商品 QR Code 測試防呆`, 'info');
  },

  promptAddPickingItem: function() {
    const raw = prompt('請輸入要加入撿貨單的商品編號（自動轉大寫英數）：');
    if (!raw) return;
    const normCode = this._normalizeCode(raw);
    if (!normCode) return;

    const prod = this.findProductByCode(normCode);
    const id = prod ? (prod._normId || String(prod.id)) : normCode;
    const existing = this.pickingItems.find(i => this._normalizeCode(i.id) === id);
    if (existing) {
      existing.required++;
    } else {
      this.pickingItems.push({
        id: id,
        barcode: prod ? (prod._normBarcode || id) : id,
        name: prod ? String(prod.name) : '自訂編碼品項',
        required: 1,
        picked: 0
      });
    }
    this.renderPickingList();
  },

  processPickingScan: function(code) {
    if (this.pickingItems.length === 0) {
      ScannerEngine.feedback('error');
      this.showToast('請先載入出貨單，再開始掃碼核對！', 'err');
      return;
    }

    const normCode = this._normalizeCode(code);
    const matchedProd = this.findProductByCode(normCode);
    const matchedProdNormId = matchedProd ? matchedProd._normId : '';

    const hit = this.pickingItems.find(i => {
      const itemNormId = this._normalizeCode(i.id);
      const itemNormBar = this._normalizeCode(i.barcode);
      return itemNormId === normCode ||
        (itemNormBar && itemNormBar === normCode) ||
        (matchedProdNormId && itemNormId === matchedProdNormId);
    });

    if (!hit) {
      ScannerEngine.feedback('error');
      this.showToast(`🚨 拿錯商品！編碼 [${normCode}] 不在此張出貨單內！`, 'err');
      return;
    }

    if (hit.picked >= hit.required) {
      ScannerEngine.feedback('error');
      this.showToast(`⚠️ 超量重複刷碼！[${hit.id}] 已撿足 ${hit.required} 件！`, 'err');
      return;
    }

    hit.picked++;
    const allDone = this.pickingItems.every(i => i.picked === i.required);
    ScannerEngine.feedback(allDone ? 'complete' : 'ok');
    this.showToast(
      allDone
        ? `🎉 全部核對完成！最後一件 [${hit.id}] 確認無誤`
        : `✅ 核對正確：[${hit.id}] ${hit.name}（${hit.picked}/${hit.required}）`,
      'ok'
    );
    this.renderPickingList();
  },

  renderPickingList: function() {
    const listEl = document.getElementById('m-pick-list');
    const progEl = document.getElementById('m-pick-progress');
    const finishBtn = document.getElementById('m-btn-finish-pick');
    if (!listEl || !progEl || !finishBtn) return;

    listEl.textContent = '';

    if (this.pickingItems.length === 0) {
      progEl.textContent = '尚未載入出貨單（可先點「載入實品測試單」體驗 QR 掃碼核對）';
      finishBtn.disabled = true;
      return;
    }

    const totalReq = this.pickingItems.reduce((s, i) => s + i.required, 0);
    const totalPicked = this.pickingItems.reduce((s, i) => s + i.picked, 0);
    const allDone = totalReq > 0 && totalPicked === totalReq;

    progEl.textContent = `撿貨進度：${totalPicked} / ${totalReq} 件${allDone ? ' — ✅ 全部核對完畢' : ''}`;
    finishBtn.disabled = !allDone;

    this.pickingItems.forEach(item => {
      const isDone = item.picked === item.required;

      const div = document.createElement('div');
      div.className = 'm-pick-item' + (isDone ? ' done' : '');

      const meta = document.createElement('div');
      meta.className = 'm-pick-meta';

      const sku = document.createElement('div');
      sku.className = 'm-pick-sku';
      sku.textContent = item.id;

      const name = document.createElement('div');
      name.className = 'm-pick-name';
      name.textContent = item.name;

      meta.appendChild(sku);
      meta.appendChild(name);

      const badge = document.createElement('span');
      badge.className = 'm-pick-badge';
      badge.textContent = `${isDone ? '✔ ' : ''}${item.picked} / ${item.required}`;

      div.appendChild(meta);
      div.appendChild(badge);
      listEl.appendChild(div);
    });
  },

  finishPickingOrder: function() {
    const orderVal = this._normalizeCode(document.getElementById('m-order-id-input').value);
    const orderId = orderVal || this.pickingOrderId || '未命名訂單';
    alert(
      `✅ 出貨核對完成紀錄（架構預覽）\n` +
      `訂單編號：${orderId}\n` +
      `操作人員：${this.operator.name}\n` +
      `總計件數：${this.pickingItems.reduce((s, i) => s + i.picked, 0)} 件`
    );
    this.pickingItems = [];
    this.renderPickingList();
  },

  // ================= 4. 模式二：QR 即時查貨與盤點 =================

  _formatStockSummary: function(prod) {
    const hasThreeDim = prod['實體庫存'] !== undefined && prod['實體庫存'] !== '';
    if (hasThreeDim) {
      const phys = Number(prod['實體庫存']) || 0;
      const resv = Number(prod['預扣數量']) || 0;
      const avail = Math.max(0, phys - resv);
      return `實體 ${phys} ｜ 預扣 ${resv} ｜ 可用 ${avail}`;
    }
    const legacyStock = (prod['庫存數量'] !== undefined && prod['庫存數量'] !== '') ? prod['庫存數量'] : '-';
    return `庫存：${legacyStock}`;
  },

  processLookupScan: function(code) {
    const box = document.getElementById('m-lookup-result');
    if (!box) return;

    const normCode = this._normalizeCode(code);
    const prod = this.findProductByCode(normCode);
    box.textContent = '';

    if (!prod) {
      ScannerEngine.feedback('error');
      this.showToast(`查無商品編碼：${normCode}`, 'err');
      const errDiv = document.createElement('div');
      errDiv.style.color = '#b91c1c';
      errDiv.textContent = `找不到編號為「${normCode}」的商品`;
      box.appendChild(errDiv);
      return;
    }

    ScannerEngine.feedback('ok');
    this.showToast(`已查得：[${prod._normId || prod.id}] ${prod.name}`, 'ok');

    const card = document.createElement('div');
    card.className = 'm-lookup-card';

    const safeImg = this._sanitizeImageUrl(prod.image);
    if (safeImg) {
      const img = document.createElement('img');
      img.className = 'm-lookup-img';
      img.src = safeImg;
      img.alt = String(prod.name || '');
      img.decoding = 'async';
      card.appendChild(img);
    } else {
      const noImg = document.createElement('div');
      noImg.className = 'm-lookup-img';
      noImg.style.cssText = 'display:flex; align-items:center; justify-content:center; color:#94a3b8; font-size:12px;';
      noImg.textContent = '尚無圖';
      card.appendChild(noImg);
    }

    const info = document.createElement('div');
    info.style.cssText = 'flex:1; min-width:0;';

    const skuEl = document.createElement('div');
    skuEl.style.cssText = 'font-size:12px; color:#64748b; font-family:monospace; font-weight:700;';
    skuEl.textContent = `編號：${prod._normId || prod.id}`;

    const nameEl = document.createElement('div');
    nameEl.style.cssText = 'font-size:15px; font-weight:700; color:#1e293b; margin:2px 0 6px;';
    nameEl.textContent = String(prod.name || '');

    const priceEl = document.createElement('div');
    const priceNum = Number(prod.price || 0);
    priceEl.style.cssText = 'font-size:16px; font-weight:700; color:#15803d; margin-bottom:6px;';
    priceEl.textContent = priceNum > 0 ? 'NT$ ' + priceNum.toLocaleString() : '價格洽詢';

    const stockEl = document.createElement('div');
    stockEl.style.cssText = 'font-size:12px; color:#475569;';
    stockEl.textContent = `狀態：${prod['狀態'] || '正常'} ｜ ${this._formatStockSummary(prod)}`;

    info.appendChild(skuEl);
    info.appendChild(nameEl);
    info.appendChild(priceEl);
    info.appendChild(stockEl);

    card.appendChild(info);
    box.appendChild(card);
  },

  // ================= 5. 模式三：POS 快速收銀草稿 =================

  processPosScan: function(code) {
    const normCode = this._normalizeCode(code);
    const prod = this.findProductByCode(normCode);
    if (!prod) {
      ScannerEngine.feedback('error');
      this.showToast(`查無商品編碼：${normCode}`, 'err');
      return;
    }

    ScannerEngine.feedback('ok');
    const prodId = prod._normId || String(prod.id);
    const existing = this.posCart.find(i => i.id === prodId);
    if (existing) {
      existing.qty++;
    } else {
      this.posCart.push({
        id: prodId,
        name: String(prod.name || ''),
        price: Number(prod.price || 0),
        qty: 1
      });
    }
    this.showToast(`＋ 已加入收銀車：[${prodId}] ${prod.name}`, 'ok');
    this.renderPosCart();
  },

  renderPosCart: function() {
    const listEl = document.getElementById('m-pos-cart-list');
    const totalEl = document.getElementById('m-pos-total-amount');
    const checkoutBtn = document.getElementById('m-btn-pos-checkout');
    if (!listEl || !totalEl || !checkoutBtn) return;

    listEl.textContent = '';

    if (this.posCart.length === 0) {
      const emptyDiv = document.createElement('div');
      emptyDiv.className = 'm-empty';
      emptyDiv.textContent = '購物車目前為空，請掃描商品 QR Code 加入';
      listEl.appendChild(emptyDiv);
      totalEl.textContent = 'NT$ 0';
      checkoutBtn.disabled = true;
      return;
    }

    let sum = 0;
    this.posCart.forEach((item, idx) => {
      const sub = item.price * item.qty;
      sum += sub;

      const div = document.createElement('div');
      div.className = 'm-pick-item';

      const meta = document.createElement('div');
      meta.className = 'm-pick-meta';

      const sku = document.createElement('div');
      sku.className = 'm-pick-sku';
      sku.textContent = `${item.id} × ${item.qty}`;

      const name = document.createElement('div');
      name.className = 'm-pick-name';
      name.textContent = item.name;

      meta.appendChild(sku);
      meta.appendChild(name);

      const right = document.createElement('div');
      right.style.cssText = 'display:flex; align-items:center; gap:6px;';

      const priceStrong = document.createElement('strong');
      priceStrong.textContent = 'NT$ ' + sub.toLocaleString();

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'm-btn-sm m-btn-outline';
      rmBtn.textContent = '✕';
      rmBtn.addEventListener('click', () => {
        this.posCart.splice(idx, 1);
        this.renderPosCart();
      });

      right.appendChild(priceStrong);
      right.appendChild(rmBtn);

      div.appendChild(meta);
      div.appendChild(right);
      listEl.appendChild(div);
    });

    totalEl.textContent = 'NT$ ' + sum.toLocaleString();
    checkoutBtn.disabled = false;
  }
};

document.addEventListener('DOMContentLoaded', () => window.MobileOps.init());
