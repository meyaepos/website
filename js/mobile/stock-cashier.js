/**
 * 檔案路徑：/js/mobile/stock-cashier.js
 * 模組：手機端「模式 3：雙據點即時查貨、四層儲位維護與 QR 實地盤點」＋「模式 4：現場快速收銀（對標門市 POS／倉庫 POS）」
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 儲位更新、實地盤點提交與快速收銀結帳一律經 MobileOps.apiPost（POST JSON Body 驗證 Session）
 * 3. 前端預檢統編、手機條碼載具、儲位格式與據點庫存，最終金額、扣倉鎖定、特價品防重折與儲位消毒由後端權威重算
 * 4. 登出時主動清空盤點草稿、查貨紀錄與收銀購物車，防共用手機殘留資料
 */
window.MobileStockCashier = {
  // 模式 3：雙據點查貨、儲位維護與實地盤點狀態
  stockLocation: '倉庫',
  stockMode: 'scan_add', // 'scan_add' | 'manual_set'
  showUnsetPanel: false,
  inspectedSku: '',
  stocktakeDraft: [],    // [{ id, normId, name, countedQty }]
  stocktakeNote: '',

  // 模式 4：手機快速收銀狀態
  posLocation: '門市',
  posMemberId: '',
  posCart: [],           // [{ productId, normId, name, isSpecialPrice, baseUnitPrice, itemDiscountRate, unitPrice, qty }]
  posPayment: '現金',
  posCashReceived: '',
  posPayNote: '',
  posDiscountMode: 'AMOUNT', // 'RATE' | 'AMOUNT'
  posDiscountRate: 100,
  posDiscountAmount: 0,
  posInvoiceType: '二聯式',
  posInvoiceTaxId: '',
  posCarrierType: '紙本',
  posCarrierCode: '',
  posNote: '',

  init: function() {},

  resetState: function() {
    this.inspectedSku = '';
    this.showUnsetPanel = false;
    this.stocktakeDraft = [];
    this.stocktakeNote = '';
    this._resetPosDraft();
    this.renderAll();
  },

  _resetPosDraft: function() {
    this.posMemberId = '';
    this.posCart = [];
    this.posCashReceived = '';
    this.posPayNote = '';
    this.posDiscountMode = 'AMOUNT';
    this.posDiscountRate = 100;
    this.posDiscountAmount = 0;
    this.posInvoiceType = this.posLocation === '倉庫' ? '三聯式' : '二聯式';
    this.posInvoiceTaxId = '';
    this.posCarrierType = '紙本';
    this.posCarrierCode = '';
    this.posNote = '';
  },

  getCartCount: function() {
    return this.posCart.reduce((s, x) => s + Number(x.qty || 0), 0);
  },

  renderAll: function() {
    this.renderStockTab();
    this.renderPosTab();
    if (window.MobileOps) MobileOps.updateNavBadges();
  },

  _getLocStock: function(prod, loc) {
    if (!prod) return { phys: 0, resv: 0, avail: 0 };
    if (loc === '門市') {
      return { phys: Number(prod.stPhysical || 0), resv: Number(prod.stReserved || 0), avail: Number(prod.stAvailable || 0) };
    }
    return {
      phys: Number(prod.whPhysical !== undefined ? prod.whPhysical : (prod.physical || 0)),
      resv: Number(prod.whReserved !== undefined ? prod.whReserved : (prod.reserved || 0)),
      avail: Number(prod.whAvailable !== undefined ? prod.whAvailable : (prod.available || 0))
    };
  },

  _getSelectedMember: function() {
    if (!this.posMemberId || !window.MobileOps) return null;
    return (MobileOps.members || []).find(m => m.member_id === this.posMemberId) || null;
  },

  _resolveBasePrice: function(prod, memberObj) {
    const retail = Number(prod ? prod.price : 0) || 0;
    if (!prod || prod.isSpecialPrice || !memberObj) return retail;
    const pField = String(memberObj.priceField || 'price').trim();
    const matchedTier = (MobileOps.tierRules || []).find(t => t.name === memberObj.tier);
    const tierDisc = (matchedTier && Number(matchedTier.discountRate) > 0 && Number(matchedTier.discountRate) <= 1)
      ? Number(matchedTier.discountRate) : 1;

    const mapVal = (prod.priceMap && Number(prod.priceMap[pField]) > 0) ? Number(prod.priceMap[pField]) : 0;
    if (mapVal > 0) return Math.round(mapVal);
    if (pField === '批價A' && Number(prod.wholesaleA) > 0) return Math.round(Number(prod.wholesaleA));
    if (pField === '批價B' && Number(prod.wholesaleB) > 0) return Math.round(Number(prod.wholesaleB));
    if (pField === '批價C' && Number(prod.wholesaleC) > 0) return Math.round(Number(prod.wholesaleC));
    if (pField !== 'price' && retail > 0 && tierDisc < 1) return Math.round(retail * tierDisc);
    return retail;
  },

  _calcPosSummary: function() {
    let specialSubtotal = 0, discountableSubtotal = 0, totalUnits = 0;
    this.posCart.forEach(it => {
      const sub = Math.round(Number(it.unitPrice || 0) * Number(it.qty || 0));
      totalUnits += Number(it.qty || 0);
      if (it.isSpecialPrice) specialSubtotal += sub;
      else discountableSubtotal += sub;
    });

    const grossTotal = specialSubtotal + discountableSubtotal;
    const safeRate = Math.max(1, Math.min(100, Number(this.posDiscountRate) || 100));
    let discountAmount = 0;
    if (this.posDiscountMode === 'RATE') {
      if (safeRate < 100 && discountableSubtotal > 0) {
        discountAmount = Math.round(discountableSubtotal * (1 - safeRate / 100));
      }
    } else {
      discountAmount = Math.min(discountableSubtotal, Math.max(0, Math.round(Number(this.posDiscountAmount) || 0)));
    }
    const netTotal = Math.max(0, grossTotal - discountAmount);
    return { totalUnits, grossTotal, specialSubtotal, discountableSubtotal, safeRate, discountAmount, netTotal };
  },

  // ================= 1. 模式 3：雙據點即時查貨、儲位維護與 QR 實地盤點 =================

  handleStockScan: function(normCode) {
    const prod = MobileOps.findProduct(normCode) || (MobileOps.searchProducts(normCode, 1)[0] || null);
    if (!prod) {
      MobileOps.feedback('error');
      MobileOps.showToast(`❌ 查無商品編號 [${normCode}]`, 'err');
      return;
    }

    this.inspectedSku = prod.normId;
    this._addStocktakeItem(prod);
    MobileOps.feedback('ok');
    const st = this._getLocStock(prod, this.stockLocation);
    const locTxt = this.stockLocation === '門市' ? prod.stLocation : prod.whLocation;
    MobileOps.showToast(
      `✅ [${prod.id}] ${locTxt ? '📍' + locTxt + '｜' : ''}${this.stockLocation}實 ${st.phys}/可用 ${st.avail}`,
      'ok'
    );
    this.renderStockTab();
  },

  _addStocktakeItem: function(prod) {
    const st = this._getLocStock(prod, this.stockLocation);
    const ex = this.stocktakeDraft.find(d => d.normId === prod.normId);
    if (ex) {
      if (this.stockMode === 'scan_add') ex.countedQty += 1;
      this.stocktakeDraft = [ex].concat(this.stocktakeDraft.filter(d => d !== ex));
    } else {
      this.stocktakeDraft.unshift({
        id: prod.id, normId: prod.normId, name: prod.name || '',
        countedQty: this.stockMode === 'scan_add' ? 1 : st.phys
      });
    }
  },

  renderStockTab: function() {
    const root = document.getElementById('m-stock-root');
    if (!root) return;
    root.textContent = '';

    // 盤點／整理據點切換（🟦 倉庫 ／ 🟩 門市）
    const locBar = document.createElement('div'); locBar.className = 'm-loc-toggle';
    const bWh = document.createElement('button'); bWh.type = 'button';
    bWh.className = 'm-loc-opt' + (this.stockLocation === '倉庫' ? ' active-wh' : '');
    bWh.textContent = '🟦 作業據點：倉庫';
    bWh.addEventListener('click', () => { this.stockLocation = '倉庫'; this.renderStockTab(); });

    const bSt = document.createElement('button'); bSt.type = 'button';
    bSt.className = 'm-loc-opt' + (this.stockLocation === '門市' ? ' active-st' : '');
    bSt.textContent = '🟩 作業據點：門市';
    bSt.addEventListener('click', () => { this.stockLocation = '門市'; this.renderStockTab(); });
    locBar.appendChild(bWh); locBar.appendChild(bSt);
    root.appendChild(locBar);

    // 盤點計數模式 ＋ 巡走道補儲位快捷鈕
    const unsetList = (MobileOps.products || []).filter(p => {
      const hasStock = this._getLocStock(p, this.stockLocation).phys > 0;
      const locStr = this.stockLocation === '門市' ? p.stLocation : p.whLocation;
      return hasStock && !locStr;
    });

    const modeRow = document.createElement('div');
    modeRow.style.cssText = 'display:grid; grid-template-columns:1fr 1fr auto; gap:6px; margin-bottom:10px;';
    const mAdd = document.createElement('button'); mAdd.type = 'button';
    mAdd.className = 'm-btn m-btn-sm ' + (this.stockMode === 'scan_add' ? 'm-btn-primary' : 'm-btn-outline');
    mAdd.textContent = '📷 連刷 (+1)';
    mAdd.addEventListener('click', () => { this.stockMode = 'scan_add'; this.renderStockTab(); });

    const mSet = document.createElement('button'); mSet.type = 'button';
    mSet.className = 'm-btn m-btn-sm ' + (this.stockMode === 'manual_set' ? 'm-btn-primary' : 'm-btn-outline');
    mSet.textContent = '✏️ 查碼帶實數';
    mSet.addEventListener('click', () => { this.stockMode = 'manual_set'; this.renderStockTab(); });

    const bUnset = document.createElement('button'); bUnset.type = 'button';
    bUnset.className = 'm-btn m-btn-sm ' + (this.showUnsetPanel ? 'm-btn-warning' : 'm-btn-outline');
    bUnset.textContent = `📍 未設儲位 (${unsetList.length})`;
    bUnset.addEventListener('click', () => { this.showUnsetPanel = !this.showUnsetPanel; this.renderStockTab(); });

    modeRow.appendChild(mAdd); modeRow.appendChild(mSet); modeRow.appendChild(bUnset);
    root.appendChild(modeRow);

    // 可展開：有庫存但尚未設定該據點儲位的商品清單（方便巡架逐一補齊）
    if (this.showUnsetPanel) {
      const uCard = document.createElement('div');
      uCard.className = 'm-card urgent';
      const uHead = document.createElement('div'); uHead.className = 'm-row-between';
      uHead.style.marginBottom = '8px';
      const uTitle = document.createElement('strong');
      uTitle.textContent = `📍 【${this.stockLocation}】有庫存但尚未設儲位（顯示前 15 款）`;
      const uClose = document.createElement('button');
      uClose.type = 'button'; uClose.className = 'm-btn m-btn-outline m-btn-xs'; uClose.textContent = '收合';
      uClose.addEventListener('click', () => { this.showUnsetPanel = false; this.renderStockTab(); });
      uHead.appendChild(uTitle); uHead.appendChild(uClose);
      uCard.appendChild(uHead);

      if (unsetList.length === 0) {
        const ok = document.createElement('div');
        ok.style.cssText = 'font-size:13px; color:#15803d; font-weight:700;';
        ok.textContent = `✅ 太棒了！【${this.stockLocation}】所有現貨商品皆已設定四層儲位。`;
        uCard.appendChild(ok);
      } else {
        unsetList.slice(0, 15).forEach(p => {
          const st = this._getLocStock(p, this.stockLocation);
          const row = document.createElement('div');
          row.className = 'm-row-between';
          row.style.cssText = 'padding:7px 0; border-top:1px dashed #fed7aa; font-size:12.5px;';
          const left = document.createElement('div');
          left.style.flex = '1';
          const sId = document.createElement('strong'); sId.textContent = `[${p.id}] `;
          const sNm = document.createElement('span'); sNm.textContent = `${p.name}（實 ${st.phys}）`;
          left.appendChild(sId); left.appendChild(sNm);

          const btnSet = document.createElement('button');
          btnSet.type = 'button'; btnSet.className = 'm-btn m-btn-blue m-btn-xs';
          btnSet.textContent = '＋ 設儲位';
          btnSet.addEventListener('click', () => MobileOps.openLocationEditor(p));

          row.appendChild(left); row.appendChild(btnSet);
          uCard.appendChild(row);
        });
      }
      root.appendChild(uCard);
    }

    // 最近掃描商品「雙據點庫存 ＋ 雙據點四層儲位」速查卡
    const inspected = this.inspectedSku ? MobileOps.productsByNormId[this.inspectedSku] : null;
    if (inspected) {
      const infoCard = document.createElement('div');
      infoCard.className = 'm-card';
      infoCard.style.borderColor = '#93c5fd';

      const r1 = document.createElement('div'); r1.className = 'm-row-between';
      const skuStrong = document.createElement('strong'); skuStrong.textContent = `[${inspected.id}] ${inspected.name}`;
      const priceEl = document.createElement('span'); priceEl.className = 'm-pill m-pill-ok';
      priceEl.textContent = MobileOps.fmtMoney(inspected.price) + (inspected.isSpecialPrice ? ' 🏷️特價' : '');
      r1.appendChild(skuStrong); r1.appendChild(priceEl);

      // 顯性雙據點儲位徽章列
      const locBarBox = document.createElement('div');
      locBarBox.className = 'm-loc-row';
      const locBadges = document.createElement('div');
      locBadges.className = 'm-loc-badges';
      locBadges.appendChild(MobileOps.createLocBadge(inspected.whLocation, '倉庫', { large: true }));
      locBadges.appendChild(MobileOps.createLocBadge(inspected.stLocation, '門市', { large: true }));
      locBarBox.appendChild(locBadges);

      const stockGrid = document.createElement('div');
      stockGrid.style.cssText = 'display:grid; grid-template-columns:1fr 1fr; gap:8px; margin:6px 0 10px;';
      const whBox = document.createElement('div');
      whBox.style.cssText = 'padding:7px 9px; border-radius:8px; background:#eff6ff; border:1px solid #bfdbfe; font-size:12px; color:#1e3a8a;';
      whBox.textContent = `🟦 倉庫：實 ${inspected.whPhysical ?? inspected.physical} / 扣 ${inspected.whReserved ?? inspected.reserved} / 可用 ${inspected.whAvailable ?? inspected.available}`;
      const stBox = document.createElement('div');
      stBox.style.cssText = 'padding:7px 9px; border-radius:8px; background:#f0fdf4; border:1px solid #bbf7d0; font-size:12px; color:#166534;';
      stBox.textContent = `🟩 門市：實 ${inspected.stPhysical ?? 0} / 扣 ${inspected.stReserved ?? 0} / 可用 ${inspected.stAvailable ?? 0}`;
      stockGrid.appendChild(whBox); stockGrid.appendChild(stBox);

      const quickActs = document.createElement('div');
      quickActs.style.cssText = 'display:grid; grid-template-columns:1fr 1fr 1fr; gap:6px;';

      const bEditLoc = document.createElement('button');
      bEditLoc.type = 'button'; bEditLoc.className = 'm-btn m-btn-blue m-btn-sm';
      bEditLoc.textContent = '📍 改儲位';
      bEditLoc.addEventListener('click', () => MobileOps.openLocationEditor(inspected));

      const bToPos = document.createElement('button');
      bToPos.type = 'button'; bToPos.className = 'm-btn m-btn-outline m-btn-sm';
      bToPos.textContent = '🧾 收銀';
      bToPos.addEventListener('click', () => { this.addProductToPosCart(inspected); MobileOps.switchTab('pos'); });

      const bToTr = document.createElement('button');
      bToTr.type = 'button'; bToTr.className = 'm-btn m-btn-outline m-btn-sm';
      bToTr.textContent = '⇄ 調撥';
      bToTr.addEventListener('click', () => {
        const from = MobileOps.getLocAvail(inspected, '倉庫') > 0 ? '倉庫' : '門市';
        MobileOps.openQuickTransferForProduct(inspected, from, from === '倉庫' ? '門市' : '倉庫');
      });

      quickActs.appendChild(bEditLoc); quickActs.appendChild(bToPos); quickActs.appendChild(bToTr);

      infoCard.appendChild(r1); infoCard.appendChild(locBarBox); infoCard.appendChild(stockGrid); infoCard.appendChild(quickActs);
      root.appendChild(infoCard);
    }

    // 待提交實盤清單
    if (this.stocktakeDraft.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'm-card m-empty';
      empty.textContent = `點上方「📷 掃碼」或輸入商品編號，即可查看雙據點庫存、設定四層儲位並加入【${this.stockLocation}】實地盤點清單`;
      root.appendChild(empty);
      return;
    }

    this.stocktakeDraft.forEach((d, idx) => {
      const live = MobileOps.productsByNormId[d.normId];
      const st = this._getLocStock(live, this.stockLocation);
      const curLocText = live ? (this.stockLocation === '門市' ? live.stLocation : live.whLocation) : '';
      const diff = d.countedQty - st.phys;
      const risk = d.countedQty < st.resv;

      const card = document.createElement('div');
      card.className = 'm-card' + (risk ? ' urgent' : '');

      const r1 = document.createElement('div'); r1.className = 'm-row-between';
      const title = document.createElement('strong'); title.textContent = `[${d.id}] ${d.name}`;
      const diffPill = document.createElement('span');
      diffPill.className = 'm-pill ' + (diff > 0 ? 'm-pill-ok' : (diff < 0 ? 'm-pill-err' : ''));
      diffPill.textContent = diff > 0 ? `盤盈 +${diff}` : (diff < 0 ? `盤虧 ${diff}` : '相符 0');
      r1.appendChild(title); r1.appendChild(diffPill);

      const locRow = document.createElement('div');
      locRow.className = 'm-loc-row';
      locRow.appendChild(MobileOps.createLocBadge(curLocText, this.stockLocation));
      const bLoc = document.createElement('button');
      bLoc.type = 'button'; bLoc.className = 'm-btn m-btn-outline m-btn-xs';
      bLoc.textContent = curLocText ? '✏️ 儲位' : '＋ 補儲位';
      bLoc.addEventListener('click', () => MobileOps.openLocationEditor(d.id));
      locRow.appendChild(bLoc);

      const sub = document.createElement('div');
      sub.style.cssText = 'font-size:12px; color:#64748b; margin-bottom:8px;';
      sub.textContent = `${this.stockLocation}系統實體 ${st.phys} ｜ 預扣 ${st.resv}` + (risk ? ' ｜ ⚠️ 實盤低於預扣！' : '');

      const ctrl = document.createElement('div');
      ctrl.style.cssText = 'display:grid; grid-template-columns:46px 1fr 46px 46px; gap:6px; align-items:center;';

      const bMin = document.createElement('button'); bMin.type = 'button'; bMin.className = 'm-btn m-btn-outline m-btn-sm'; bMin.textContent = '－';
      bMin.addEventListener('click', () => { d.countedQty = Math.max(0, d.countedQty - 1); this.renderStockTab(); });

      const qInp = document.createElement('input');
      qInp.type = 'number'; qInp.min = '0'; qInp.className = 'm-input'; qInp.style.cssText = 'text-align:center; padding:7px;';
      qInp.value = String(d.countedQty);
      qInp.addEventListener('change', () => { d.countedQty = Math.max(0, Math.floor(Number(qInp.value) || 0)); this.renderStockTab(); });

      const bPlus = document.createElement('button'); bPlus.type = 'button'; bPlus.className = 'm-btn m-btn-blue m-btn-sm'; bPlus.textContent = '＋';
      bPlus.addEventListener('click', () => { d.countedQty += 1; this.renderStockTab(); });

      const bDel = document.createElement('button'); bDel.type = 'button'; bDel.className = 'm-btn m-btn-danger m-btn-sm'; bDel.textContent = '✕';
      bDel.addEventListener('click', () => { this.stocktakeDraft.splice(idx, 1); this.renderStockTab(); });

      ctrl.appendChild(bMin); ctrl.appendChild(qInp); ctrl.appendChild(bPlus); ctrl.appendChild(bDel);
      card.appendChild(r1); card.appendChild(locRow); card.appendChild(sub); card.appendChild(ctrl);
      root.appendChild(card);
    });

    // 提交實盤卡
    const subCard = document.createElement('div'); subCard.className = 'm-card';
    const noteInp = document.createElement('input');
    noteInp.type = 'text'; noteInp.className = 'm-input'; noteInp.style.marginBottom = '10px';
    noteInp.placeholder = '盤點批次備註（選填，例：手機日常抽盤）';
    noteInp.value = this.stocktakeNote;
    noteInp.addEventListener('input', () => { this.stocktakeNote = noteInp.value; });

    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:grid; grid-template-columns:auto 1fr; gap:8px;';
    const bClr = document.createElement('button'); bClr.type = 'button'; bClr.className = 'm-btn m-btn-outline'; bClr.textContent = '清空';
    bClr.addEventListener('click', () => { this.stocktakeDraft = []; this.renderStockTab(); });

    const bSub = document.createElement('button'); bSub.type = 'button'; bSub.id = 'm-btn-submit-st'; bSub.className = 'm-btn m-btn-success';
    bSub.textContent = `✅ 提交【${this.stockLocation}】實盤校準 (${this.stocktakeDraft.length} 項)`;
    bSub.addEventListener('click', () => this.submitStocktake());

    btnRow.appendChild(bClr); btnRow.appendChild(bSub);
    subCard.appendChild(noteInp); subCard.appendChild(btnRow);
    root.appendChild(subCard);
  },

  submitStocktake: async function() {
    if (MobileOps.isSubmitting || this.stocktakeDraft.length === 0) return;
    if (!confirm(`確定提交【${this.stockLocation}】實地盤點並覆蓋該據點實體庫存？\n• 共 ${this.stocktakeDraft.length} 項商品`)) return;

    MobileOps.isSubmitting = true;
    const btn = document.getElementById('m-btn-submit-st');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 校準寫入中...'; }

    try {
      const json = await MobileOps.apiPost('submitStocktake', {
        location: this.stockLocation,
        note: this.stocktakeNote || '手機現場實盤',
        items: this.stocktakeDraft.map(d => ({ productId: d.id, countedQty: d.countedQty, note: this.stocktakeNote }))
      });
      if (json.status !== 'success') { if (MobileOps.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      const r = json.data || {};
      MobileOps.feedback('ok');
      MobileOps.showToast(`✅ 盤點完成！盈 ${r.gainSkus || 0} / 虧 ${r.lossSkus || 0} / 符 ${r.exactSkus || 0}`, 'ok');
      this.stocktakeDraft = [];
      this.stocktakeNote = '';
      await MobileOps.loadAllData(false);
    } catch (err) {
      MobileOps.feedback('error');
      alert('❌ 提交盤點失敗：' + err.message);
    } finally {
      MobileOps.isSubmitting = false;
      if (btn) btn.disabled = false;
    }
  },

  // ================= 2. 模式 4：手機現場快速收銀結帳（門市 POS ／ 倉庫 POS） =================

  handlePosScan: function(normCode) {
    const prod = MobileOps.findProduct(normCode) || (MobileOps.searchProducts(normCode, 1)[0] || null);
    if (!prod) {
      MobileOps.feedback('error');
      MobileOps.showToast(`❌ 查無商品編號 [${normCode}]`, 'err');
      return;
    }
    this.addProductToPosCart(prod);
  },

  addProductToPosCart: function(prod) {
    const loc = this.posLocation;
    const otherLoc = loc === '門市' ? '倉庫' : '門市';
    const avail = MobileOps.getLocAvail(prod, loc);
    const otherAvail = MobileOps.getLocAvail(prod, otherLoc);

    if (avail <= 0) {
      MobileOps.feedback('error');
      if (otherAvail > 0) {
        if (confirm(`⚠️ 【${loc}】庫存為 0，但【${otherLoc}】尚有 ${otherAvail} 件！\n是否立刻前往「調撥」移倉 [${prod.id}]？`)) {
          MobileOps.openQuickTransferForProduct(prod, otherLoc, loc);
        }
      } else {
        MobileOps.showToast(`🚨 [${prod.id}] 雙據點皆缺貨，不可結帳！`, 'err');
      }
      return;
    }

    const ex = this.posCart.find(i => i.normId === prod.normId);
    if (ex) {
      if (ex.qty + 1 > avail) {
        MobileOps.feedback('error');
        MobileOps.showToast(`⚠️ 已達【${loc}】可用上限 (${avail} 件)`, 'warn');
        return;
      }
      ex.qty += 1;
    } else {
      const baseP = this._resolveBasePrice(prod, this._getSelectedMember());
      this.posCart.unshift({
        productId: prod.id, normId: prod.normId, name: prod.name || '',
        isSpecialPrice: Boolean(prod.isSpecialPrice),
        baseUnitPrice: baseP, itemDiscountRate: 100, unitPrice: baseP, qty: 1
      });
    }

    MobileOps.feedback('ok');
    MobileOps.showToast(`✅ 已加入 [${prod.id}] ${prod.name}`, 'ok');
    this.renderPosTab();
    MobileOps.updateNavBadges();
  },

  _onMemberChange: function(memberId) {
    this.posMemberId = memberId || '';
    const memberObj = this._getSelectedMember();
    let defaultRatePct = 100;

    if (memberObj) {
      const pField = String(memberObj.priceField || 'price').trim();
      const tier = (MobileOps.tierRules || []).find(t => t.name === memberObj.tier);
      const tierDisc = (tier && Number(tier.discountRate) > 0 && Number(tier.discountRate) < 1) ? Number(tier.discountRate) : 1;
      const extraDisc = (Number(memberObj.extraDiscount) > 0 && Number(memberObj.extraDiscount) < 1) ? Number(memberObj.extraDiscount) : 1;
      if (extraDisc < 1) defaultRatePct = Math.round(extraDisc * 100);
      else if (pField === 'price' && tierDisc < 1) defaultRatePct = Math.round(tierDisc * 100);

      if (memberObj.taxId) {
        this.posInvoiceType = '三聯式';
        this.posInvoiceTaxId = memberObj.taxId;
      }
    }

    this.posCart.forEach(it => {
      const prod = MobileOps.productsByNormId[it.normId];
      if (!prod) return;
      it.baseUnitPrice = this._resolveBasePrice(prod, memberObj);
      it.unitPrice = Math.round(it.baseUnitPrice * (it.itemDiscountRate / 100));
    });

    if (defaultRatePct < 100) {
      this.posDiscountMode = 'RATE';
      this.posDiscountRate = defaultRatePct;
      this.posDiscountAmount = 0;
    } else {
      this.posDiscountRate = 100;
    }
    this.renderPosTab();
  },

  _switchPosLocation: function(nextLoc) {
    if (this.posLocation === nextLoc) return;
    if (this.posCart.length > 0 && !confirm(`切換為【${nextLoc === '門市' ? '門市 POS' : '倉庫 POS'}】將重新檢核各商品於${nextLoc}的可用庫存，確定切換嗎？`)) {
      return;
    }
    this.posLocation = nextLoc;
    if (!this.posMemberId) {
      this.posInvoiceType = nextLoc === '倉庫' ? '三聯式' : '二聯式';
    }
    this.renderPosTab();
  },

  renderPosTab: function() {
    const root = document.getElementById('m-pos-root');
    if (!root) return;
    root.textContent = '';

    const isStore = this.posLocation === '門市';
    const channelLabel = isStore ? '門市 POS' : '倉庫 POS';

    const locBar = document.createElement('div'); locBar.className = 'm-loc-toggle';
    const bSt = document.createElement('button'); bSt.type = 'button';
    bSt.className = 'm-loc-opt' + (isStore ? ' active-st' : '');
    bSt.textContent = '🟩 門市 POS（扣門市）';
    bSt.addEventListener('click', () => this._switchPosLocation('門市'));

    const bWh = document.createElement('button'); bWh.type = 'button';
    bWh.className = 'm-loc-opt' + (!isStore ? ' active-wh' : '');
    bWh.textContent = '🟦 倉庫 POS（扣倉庫）';
    bWh.addEventListener('click', () => this._switchPosLocation('倉庫'));
    locBar.appendChild(bSt); locBar.appendChild(bWh);
    root.appendChild(locBar);

    const custCard = document.createElement('div'); custCard.className = 'm-card';
    const custSel = document.createElement('select'); custSel.className = 'm-select';
    const walkOpt = document.createElement('option');
    walkOpt.value = '';
    walkOpt.textContent = isStore ? '🛍️ 門市一般客（免會員・依定價）' : '📦 倉庫臨時批發客戶（依定價）';
    custSel.appendChild(walkOpt);
    (MobileOps.members || []).forEach(m => {
      const o = document.createElement('option');
      o.value = m.member_id;
      o.textContent = `[${m.member_id}] ${m.name}（${m.tier}・${m.priceField}）`;
      if (this.posMemberId === m.member_id) o.selected = true;
      custSel.appendChild(o);
    });
    custSel.addEventListener('change', () => this._onMemberChange(custSel.value));
    custCard.appendChild(custSel);
    root.appendChild(custCard);

    let hasExceed = false;
    if (this.posCart.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'm-card m-empty';
      empty.textContent = `【${channelLabel}】收銀籃為空（鎖定扣除 ${this.posLocation} 庫存），請點上方「📷 掃碼」刷商品 QR 加入`;
      root.appendChild(empty);
      return;
    }

    this.posCart.forEach((it, idx) => {
      const live = MobileOps.productsByNormId[it.normId];
      const avail = MobileOps.getLocAvail(live, this.posLocation);
      if (it.qty > avail) hasExceed = true;

      const card = document.createElement('div');
      card.className = 'm-card' + (it.qty > avail ? ' urgent' : '');

      const r1 = document.createElement('div'); r1.className = 'm-row-between';
      const left = document.createElement('div');
      const idEl = document.createElement('strong'); idEl.textContent = it.productId;
      left.appendChild(idEl);
      if (it.isSpecialPrice) {
        const sp = document.createElement('span'); sp.className = 'm-pill m-pill-warn'; sp.style.marginLeft = '6px';
        sp.textContent = '🏷️特價不併整折';
        left.appendChild(sp);
      }
      const subEl = document.createElement('strong'); subEl.style.color = '#15803d';
      subEl.textContent = MobileOps.fmtMoney(it.unitPrice * it.qty);
      r1.appendChild(left); r1.appendChild(subEl);

      const nEl = document.createElement('div');
      nEl.style.cssText = 'font-size:12.5px; color:#475569; margin:4px 0 8px;';
      const curLocText = live ? (isStore ? live.stLocation : live.whLocation) : '';
      nEl.textContent = `${it.name} ｜ ${this.posLocation}可用 ${avail}` +
        (curLocText ? ` ｜ 📍${curLocText}` : '') +
        (it.qty > avail ? ' ⚠️ 超出庫存' : '');

      const ctrl = document.createElement('div');
      ctrl.style.cssText = 'display:grid; grid-template-columns:76px 64px 40px 44px 40px 40px; gap:5px; align-items:center;';

      const pInp = document.createElement('input');
      pInp.type = 'number'; pInp.min = '0'; pInp.className = 'm-input'; pInp.style.padding = '6px';
      pInp.title = '單價'; pInp.value = String(it.unitPrice);
      pInp.addEventListener('change', () => {
        const v = Math.max(0, Math.round(Number(pInp.value) || 0));
        it.baseUnitPrice = v; it.itemDiscountRate = 100; it.unitPrice = v;
        this.renderPosTab();
      });

      const rInp = document.createElement('input');
      rInp.type = 'number'; rInp.min = '1'; rInp.max = '100'; rInp.className = 'm-input'; rInp.style.padding = '6px';
      rInp.title = '單品折(%)'; rInp.value = String(it.itemDiscountRate || 100);
      rInp.addEventListener('change', () => {
        const pct = Math.max(1, Math.min(100, Math.round(Number(rInp.value) || 100)));
        it.itemDiscountRate = pct; it.unitPrice = Math.round(it.baseUnitPrice * (pct / 100));
        this.renderPosTab();
      });

      const bMin = document.createElement('button'); bMin.type = 'button'; bMin.className = 'm-btn m-btn-outline m-btn-sm'; bMin.textContent = '－';
      bMin.addEventListener('click', () => {
        if (it.qty <= 1) this.posCart.splice(idx, 1); else it.qty -= 1;
        this.renderPosTab(); MobileOps.updateNavBadges();
      });

      const qTxt = document.createElement('div'); qTxt.style.cssText = 'text-align:center; font-weight:700; font-size:15px;';
      qTxt.textContent = String(it.qty);

      const bPlus = document.createElement('button'); bPlus.type = 'button'; bPlus.className = 'm-btn m-btn-blue m-btn-sm'; bPlus.textContent = '＋';
      bPlus.addEventListener('click', () => {
        if (it.qty + 1 > avail) { MobileOps.showToast(`⚠️ 已達${this.posLocation}庫存上限`, 'warn'); return; }
        it.qty += 1; this.renderPosTab(); MobileOps.updateNavBadges();
      });

      const bDel = document.createElement('button'); bDel.type = 'button'; bDel.className = 'm-btn m-btn-danger m-btn-sm'; bDel.textContent = '✕';
      bDel.addEventListener('click', () => { this.posCart.splice(idx, 1); this.renderPosTab(); MobileOps.updateNavBadges(); });

      ctrl.appendChild(pInp); ctrl.appendChild(rInp); ctrl.appendChild(bMin);
      ctrl.appendChild(qTxt); ctrl.appendChild(bPlus); ctrl.appendChild(bDel);

      card.appendChild(r1); card.appendChild(nEl); card.appendChild(ctrl);
      root.appendChild(card);
    });

    const fin = this._calcPosSummary();
    const payCard = document.createElement('div'); payCard.className = 'm-card';

    const discRow = document.createElement('div');
    discRow.style.cssText = 'display:grid; grid-template-columns:1fr 100px; gap:8px; margin-bottom:10px;';
    const dSel = document.createElement('select'); dSel.className = 'm-select';
    [{ v: 'RATE', l: '整筆打折 (%)' }, { v: 'AMOUNT', l: '整筆折讓 ($)' }].forEach(o => {
      const opt = document.createElement('option'); opt.value = o.v; opt.textContent = o.l;
      if (this.posDiscountMode === o.v) opt.selected = true;
      dSel.appendChild(opt);
    });
    dSel.addEventListener('change', () => { this.posDiscountMode = dSel.value; this.renderPosTab(); });

    const dInp = document.createElement('input');
    dInp.type = 'number'; dInp.className = 'm-input'; dInp.style.textAlign = 'right';
    if (this.posDiscountMode === 'RATE') {
      dInp.min = '1'; dInp.max = '100'; dInp.value = String(fin.safeRate);
      dInp.addEventListener('change', () => { this.posDiscountRate = Math.max(1, Math.min(100, Math.round(Number(dInp.value) || 100))); this.renderPosTab(); });
    } else {
      dInp.min = '0'; dInp.value = String(this.posDiscountAmount || 0);
      dInp.addEventListener('change', () => { this.posDiscountAmount = Math.max(0, Math.round(Number(dInp.value) || 0)); this.renderPosTab(); });
    }
    discRow.appendChild(dSel); discRow.appendChild(dInp);
    payCard.appendChild(discRow);

    const pmRow = document.createElement('div');
    pmRow.style.cssText = 'display:grid; grid-template-columns:repeat(3, 1fr); gap:6px; margin-bottom:10px;';
    [{ v: '現金', l: '💵 現金' }, { v: '匯款', l: '🏦 匯款' }, { v: '刷卡', l: '💳 刷卡' }].forEach(pm => {
      const b = document.createElement('button'); b.type = 'button';
      b.className = 'm-btn m-btn-sm ' + (this.posPayment === pm.v ? 'm-btn-primary' : 'm-btn-outline');
      b.textContent = pm.l;
      b.addEventListener('click', () => { this.posPayment = pm.v; this.renderPosTab(); });
      pmRow.appendChild(b);
    });
    payCard.appendChild(pmRow);

    if (this.posPayment === '現金') {
      const cashInp = document.createElement('input');
      cashInp.type = 'number'; cashInp.min = '0'; cashInp.className = 'm-input';
      cashInp.placeholder = `實收現金（應收 ${fin.netTotal.toLocaleString()}）`;
      cashInp.value = this.posCashReceived;

      const chgDiv = document.createElement('div');
      chgDiv.style.cssText = 'font-size:13.5px; font-weight:700; margin:6px 0 8px;';
      const updChg = () => {
        const rec = Number(cashInp.value);
        if (cashInp.value === '' || !Number.isFinite(rec)) { chgDiv.style.color = '#64748b'; chgDiv.textContent = '找零：NT$ 0'; }
        else if (rec >= fin.netTotal) { chgDiv.style.color = '#15803d'; chgDiv.textContent = `💰 應找現金：NT$ ${(rec - fin.netTotal).toLocaleString()}`; }
        else { chgDiv.style.color = '#dc2626'; chgDiv.textContent = `⚠️ 尚差：NT$ ${(fin.netTotal - rec).toLocaleString()}`; }
      };
      updChg();
      cashInp.addEventListener('input', () => { this.posCashReceived = cashInp.value; updChg(); });

      const bills = document.createElement('div');
      bills.style.cssText = 'display:flex; gap:6px; flex-wrap:wrap; margin-top:6px;';
      [{ l: '剛好', v: fin.netTotal }, { l: '$500', v: 500 }, { l: '$1000', v: 1000 }, { l: '$2000', v: 2000 }].forEach(qb => {
        const b = document.createElement('button'); b.type = 'button'; b.className = 'm-btn m-btn-outline m-btn-sm'; b.textContent = qb.l;
        b.addEventListener('click', () => { this.posCashReceived = String(qb.v); cashInp.value = String(qb.v); updChg(); });
        bills.appendChild(b);
      });
      payCard.appendChild(cashInp); payCard.appendChild(bills); payCard.appendChild(chgDiv);
    } else {
      const pnInp = document.createElement('input');
      pnInp.type = 'text'; pnInp.className = 'm-input'; pnInp.style.marginBottom = '10px';
      pnInp.placeholder = this.posPayment === '匯款' ? '匯款後五碼（選填）' : '刷卡末四碼（選填）';
      pnInp.value = this.posPayNote;
      pnInp.addEventListener('input', () => { this.posPayNote = pnInp.value; });
      payCard.appendChild(pnInp);
    }

    const invRow = document.createElement('div');
    invRow.style.cssText = 'display:grid; grid-template-columns:1fr 1fr; gap:6px; margin-bottom:8px;';
    const invSel = document.createElement('select'); invSel.className = 'm-select';
    ['二聯式', '三聯式', '免開發票'].forEach(t => {
      const o = document.createElement('option'); o.value = t; o.textContent = '發票：' + t;
      if (this.posInvoiceType === t) o.selected = true;
      invSel.appendChild(o);
    });
    invSel.addEventListener('change', () => { this.posInvoiceType = invSel.value; this.renderPosTab(); });
    invRow.appendChild(invSel);

    if (this.posInvoiceType === '三聯式') {
      const tInp = document.createElement('input'); tInp.type = 'text'; tInp.maxLength = 8; tInp.className = 'm-input';
      tInp.placeholder = '8 碼統編'; tInp.value = this.posInvoiceTaxId;
      tInp.addEventListener('input', () => { this.posInvoiceTaxId = tInp.value.replace(/\D/g, '').slice(0, 8); });
      invRow.appendChild(tInp);
    } else if (this.posInvoiceType === '二聯式') {
      const cSel = document.createElement('select'); cSel.className = 'm-select';
      ['紙本', '手機條碼', '自然人憑證', '愛心碼'].forEach(c => {
        const o = document.createElement('option'); o.value = c; o.textContent = c;
        if (this.posCarrierType === c) o.selected = true;
        cSel.appendChild(o);
      });
      cSel.addEventListener('change', () => { this.posCarrierType = cSel.value; this.renderPosTab(); });
      invRow.appendChild(cSel);
    }
    payCard.appendChild(invRow);

    if (this.posInvoiceType === '二聯式' && this.posCarrierType !== '紙本') {
      const cInp = document.createElement('input'); cInp.type = 'text'; cInp.className = 'm-input'; cInp.style.marginBottom = '8px';
      cInp.placeholder = this.posCarrierType === '手機條碼' ? '例：/ABC1234' : '輸入載具編號';
      cInp.value = this.posCarrierCode;
      cInp.addEventListener('input', () => { this.posCarrierCode = cInp.value.trim().toUpperCase().slice(0, 32); });
      payCard.appendChild(cInp);
    }

    const sumBox = document.createElement('div');
    sumBox.style.cssText = 'padding:10px 12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; margin:8px 0 10px; font-size:13px; line-height:1.7;';
    const lines = [
      `共 ${fin.totalUnits} 件 ｜ 原小計 ${MobileOps.fmtMoney(fin.grossTotal)}`,
      fin.specialSubtotal > 0 ? `🏷️ 特價品不併折：${MobileOps.fmtMoney(fin.specialSubtotal)}` : '',
      fin.discountAmount > 0 ? `整筆折扣：-${MobileOps.fmtMoney(fin.discountAmount)}` : ''
    ].filter(Boolean);
    const subTxt = document.createElement('div'); subTxt.style.color = '#475569'; subTxt.textContent = lines.join(' ｜ ');
    const grandTxt = document.createElement('div'); grandTxt.style.cssText = 'font-size:19px; font-weight:700; color:#15803d; margin-top:2px;';
    grandTxt.textContent = `實收總額：${MobileOps.fmtMoney(fin.netTotal)}`;
    sumBox.appendChild(subTxt); sumBox.appendChild(grandTxt);
    payCard.appendChild(sumBox);

    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:grid; grid-template-columns:auto 1fr; gap:8px;';
    const bClr = document.createElement('button'); bClr.type = 'button'; bClr.className = 'm-btn m-btn-outline'; bClr.textContent = '清空';
    bClr.addEventListener('click', () => { this._resetPosDraft(); this.renderPosTab(); MobileOps.updateNavBadges(); });

    const bGo = document.createElement('button'); bGo.type = 'button'; bGo.id = 'm-btn-pos-checkout';
    bGo.className = 'm-btn m-btn-success'; bGo.disabled = hasExceed || this.posCart.length === 0;
    bGo.textContent = `✅ ${channelLabel} 結帳（${this.posPayment} ${MobileOps.fmtMoney(fin.netTotal)}）`;
    bGo.addEventListener('click', () => this.submitPosCheckout());

    btnRow.appendChild(bClr); btnRow.appendChild(bGo);
    payCard.appendChild(btnRow);
    root.appendChild(payCard);
  },

  submitPosCheckout: async function() {
    if (MobileOps.isSubmitting || this.posCart.length === 0) return;

    if (this.posInvoiceType === '三聯式' && this.posInvoiceTaxId && this.posInvoiceTaxId.length !== 8) {
      alert('三聯式發票統編須為 8 碼數字！');
      return;
    }
    if (this.posInvoiceType === '二聯式' && this.posCarrierType === '手機條碼' && this.posCarrierCode && !/^\/[0-9A-Z.\-+]{7}$/.test(this.posCarrierCode)) {
      alert('手機條碼載具格式須為「/」開頭加 7 碼英數符號（例如 /ABC1234）！');
      return;
    }

    const isStore = this.posLocation === '門市';
    const channelLabel = isStore ? '門市 POS' : '倉庫 POS';
    const fin = this._calcPosSummary();
    const memberObj = this._getSelectedMember();
    const salesPerson = (MobileOps.admin && MobileOps.admin.name) ? MobileOps.admin.name : '現場人員';
    if (!confirm(`確定完成【${channelLabel}】手機結帳？\n• 扣帳據點：${this.posLocation} ｜ 收款：${this.posPayment}\n• 實收：${MobileOps.fmtMoney(fin.netTotal)}`)) return;

    MobileOps.isSubmitting = true;
    const btn = document.getElementById('m-btn-pos-checkout');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 鎖定扣庫存結帳中...'; }

    try {
      const json = await MobileOps.apiPost('createDirectSale', {
        channel: channelLabel,
        location: this.posLocation,
        salesPerson: salesPerson,
        paymentMethod: this.posPayment,
        paymentStatus: '已結清',
        paymentNote: this.posPayNote.trim(),
        note: `手機 ${channelLabel}` + (this.posNote ? '｜' + this.posNote : ''),
        member_id: memberObj ? memberObj.member_id : '',
        matchKey: memberObj ? memberObj.matchKey : '',
        customerName: memberObj ? memberObj.name : (isStore ? '門市一般客' : '倉庫批發客戶'),
        orderDiscountMode: this.posDiscountMode,
        orderDiscountRate: this.posDiscountRate / 100,
        discountAmount: this.posDiscountAmount,
        invoiceType: this.posInvoiceType,
        invoiceTaxId: this.posInvoiceTaxId,
        carrierType: this.posCarrierType,
        carrierCode: this.posCarrierCode,
        items: this.posCart.map(it => ({
          productId: it.productId, qty: it.qty,
          baseUnitPrice: it.baseUnitPrice, itemDiscountRate: (it.itemDiscountRate || 100) / 100, unitPrice: it.unitPrice
        }))
      });
      if (json.status !== 'success') { if (MobileOps.handleAuthFailure(json.message)) return; throw new Error(json.message); }

      const d = json.data || {};
      MobileOps.feedback('ok');
      MobileOps.showToast(`✅ ${channelLabel} 結帳完成！單號 ${d.sale_id || ''}`, 'ok');
      if (d.tierUpgrade) alert(`🎉 會員消費達標，自動升級為【${d.tierUpgrade}】！`);
      this._resetPosDraft();
      await MobileOps.loadAllData(false);
    } catch (err) {
      MobileOps.feedback('error');
      alert('❌ 手機結帳失敗：' + err.message);
    } finally {
      MobileOps.isSubmitting = false;
      if (btn) btn.disabled = false;
    }
  }
};
