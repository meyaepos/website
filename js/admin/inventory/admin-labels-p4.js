// =========================================================================
// AdminLabels — 模組拆分檔 Part 4/4 (admin-labels-p4.js)
// 檔案路徑：/js/admin/inventory/admin-labels-p4.js
// 載入順序無關：自動合併至 window.AdminLabels
// 修復：改用 admin-labels-p3 之 _createQrSvgElement 產生向量 QR，排除重新同步資料報錯
// =========================================================================
window.AdminLabels = Object.assign(window.AdminLabels || {}, {
  _buildTagCardElement: function(prod, isPreview) {
    const s = this.settings;
    const card = document.createElement('div');
    card.className = 'qr-tag-card' + (isPreview ? ' preview-mode' : '');
    card.style.width = `${s.widthMm}mm`;

    const makeQrBlock = (blockHeightMm, includeContent) => {
      const blk = document.createElement('div');
      blk.className = 'qr-tag-half';
      blk.style.height = `${blockHeightMm}mm`;
      if (!includeContent) return blk;

      const qrBox = document.createElement('div');
      qrBox.className = 'qr-svg-wrap';
      qrBox.style.width = `${s.qrSizeMm}mm`;
      qrBox.style.height = `${s.qrSizeMm}mm`;
      if (typeof this._createQrSvgElement === 'function') {
        qrBox.appendChild(this._createQrSvgElement(prod.id, s.qrSizeMm));
      } else {
        const fallback = document.createElement('div');
        fallback.style.cssText = `width:${s.qrSizeMm}mm; height:${s.qrSizeMm}mm; border:1px dashed #94a3b8; display:flex; align-items:center; justify-content:center; font-size:9px; color:#64748b;`;
        fallback.textContent = 'QR';
        qrBox.appendChild(fallback);
      }
      blk.appendChild(qrBox);

      const idEl = document.createElement('div');
      idEl.className = 'qr-tag-id';
      idEl.textContent = prod.id;
      blk.appendChild(idEl);

      if (s.showName && prod.name) {
        const nm = document.createElement('div');
        nm.className = 'qr-tag-name';
        nm.textContent = prod.name;
        blk.appendChild(nm);
      }

      if (s.showPrice && Number(prod.price) > 0) {
        const pr = document.createElement('div');
        pr.className = 'qr-tag-price';
        pr.textContent = `NT$ ${Number(prod.price).toLocaleString()}`;
        blk.appendChild(pr);
      }
      return blk;
    };

    if (s.layoutMode === 'full_single') {
      card.appendChild(makeQrBlock(s.printHeightMm, true));
    } else if (s.layoutMode === 'fold_double') {
      card.appendChild(makeQrBlock(s.topBlankMm, true));
      if (s.cutGapMm > 0) {
        const cut = document.createElement('div');
        cut.className = 'qr-cut-divider' + (isPreview ? ' preview-only' : '');
        cut.style.height = `${s.cutGapMm}mm`;
        card.appendChild(cut);
      }
      card.appendChild(makeQrBlock(s.printHeightMm, true));
    } else {
      const blank = document.createElement('div');
      blank.className = 'qr-tag-blank' + (isPreview ? ' preview-only' : '');
      blank.style.height = `${s.topBlankMm}mm`;
      card.appendChild(blank);

      if (s.cutGapMm > 0) {
        const cut = document.createElement('div');
        cut.className = 'qr-cut-divider' + (isPreview ? ' preview-only' : '');
        cut.style.height = `${s.cutGapMm}mm`;
        card.appendChild(cut);
      }

      card.appendChild(makeQrBlock(s.printHeightMm, true));
    }

    return card;
  },

  renderLivePreview: function(sampleProd) {
    const container = document.getElementById('label-live-preview');
    if (!container) return;

    const s = this.settings;
    const prod = sampleProd || this.printQueue[0] || (AdminState.products && AdminState.products[0]) || {
      id: '3822039N1GM',
      name: '莫桑石3mm無限符號項鍊',
      price: 1280
    };

    const totalH = this._getTotalTagHeightMm(s);
    const modeLabel = s.layoutMode === 'bottom_only'
      ? `上半空白 ${s.topBlankMm}mm ＋ 下半列印 ${s.widthMm}×${s.printHeightMm}mm`
      : (s.layoutMode === 'full_single'
          ? `單面全版 ${s.widthMm}×${s.printHeightMm}mm`
          : `雙面折疊（上 ${s.topBlankMm}mm ＋ 下 ${s.printHeightMm}mm）`);

    container.textContent = '';
    container.appendChild(this._buildTagCardElement(prod, true));

    const info = document.createElement('div');
    info.style.cssText = 'font-size:12px; color:#475569; text-align:center; line-height:1.6;';
    info.textContent = `實際紙張總高 ${totalH}mm ｜ ${modeLabel} ｜ QR ${s.qrSizeMm}mm ｜ 偏移 (X:${s.offsetXMm}, Y:${s.offsetYMm})`;
    container.appendChild(info);
  },

  _applyDynamicPrintPageRule: function() {
    const s = this.settings;
    let pageStyle = document.getElementById('meya-qr-print-page-rule');
    if (!pageStyle) {
      pageStyle = document.createElement('style');
      pageStyle.id = 'meya-qr-print-page-rule';
      document.head.appendChild(pageStyle);
    }

    if (s.printerType === 'roll' && s.cols === 1) {
      const totalH = this._getTotalTagHeightMm(s);
      pageStyle.textContent = `@media print { @page { size: ${s.widthMm}mm ${totalH}mm; margin: 0; } }`;
    } else if (s.printerType === 'a4') {
      pageStyle.textContent = '@media print { @page { size: A4 portrait; margin: 0; } }';
    } else {
      const rowWidth = (s.widthMm * s.cols) + (s.colGapMm * Math.max(0, s.cols - 1));
      const totalH = this._getTotalTagHeightMm(s);
      pageStyle.textContent = `@media print { @page { size: ${rowWidth}mm ${totalH}mm; margin: 0; } }`;
    }
  },

  _openPrintControlModal: function(targetItems, totalCount) {
    const old = document.getElementById('meya-print-modal-backdrop');
    if (old) old.remove();

    const s = this.settings;
    const totalH = this._getTotalTagHeightMm(s);

    const backdrop = document.createElement('div');
    backdrop.id = 'meya-print-modal-backdrop';
    backdrop.className = 'no-print';
    backdrop.style.cssText = 'position:fixed; inset:0; background:rgba(15,23,42,0.62); z-index:9999; display:flex; align-items:center; justify-content:center; padding:16px;';

    const box = document.createElement('div');
    box.style.cssText = 'background:#ffffff; width:100%; max-width:640px; max-height:90vh; border-radius:14px; display:flex; flex-direction:column; overflow:hidden; box-shadow:0 20px 48px rgba(0,0,0,0.28);';

    const head = document.createElement('div');
    head.style.cssText = 'padding:14px 18px; border-bottom:1px solid #e2e8f0; display:flex; justify-content:space-between; align-items:center; gap:10px; background:#f8fafc;';
    const title = document.createElement('div');
    title.style.cssText = 'font-weight:700; font-size:15.5px; color:#0f172a;';
    title.textContent = `🖨️ 列印確認預覽（共 ${totalCount} 張｜${s.widthMm}×${totalH}mm）`;
    const closeX = document.createElement('button');
    closeX.type = 'button';
    closeX.className = 'btn btn-outline btn-xs';
    closeX.textContent = '✕ 關閉';
    closeX.addEventListener('click', () => backdrop.remove());
    head.appendChild(title);
    head.appendChild(closeX);
    box.appendChild(head);

    const tip = document.createElement('div');
    tip.style.cssText = 'padding:10px 18px; background:#eff6ff; border-bottom:1px solid #bfdbfe; font-size:12.5px; color:#1e40af; line-height:1.55;';
    tip.textContent = s.printerType === 'a4'
      ? '提示：目前已選 A4 排版；點下方「開始列印」後若設定卡住，隨時按返回即可回到此視窗重試。'
      : '提示：安卓平板點「開始列印」若預覽跳成「ISO A4」，請於列印視窗切換紙張尺寸或改用標籤機 App（如 Niimbot／Xprinter）；取消後仍會停留在本畫面，不會跳離後台。';
    box.appendChild(tip);

    const body = document.createElement('div');
    body.style.cssText = 'padding:16px 18px; overflow-y:auto; flex:1; background:#f1f5f9; display:flex; flex-wrap:wrap; gap:10px; justify-content:center; align-items:flex-start;';
    const maxPreview = Math.min(totalCount, 12);
    let rendered = 0;
    targetItems.forEach(item => {
      const qty = Math.max(1, Math.min(500, Number(item.qty) || 1));
      for (let i = 0; i < qty && rendered < maxPreview; i++) {
        body.appendChild(this._buildTagCardElement(item, true));
        rendered++;
      }
    });
    if (totalCount > maxPreview) {
      const more = document.createElement('div');
      more.style.cssText = 'width:100%; text-align:center; font-size:12px; color:#64748b; padding:6px 0;';
      more.textContent = `（預覽顯示前 ${maxPreview} 張，實際將列印完整 ${totalCount} 張）`;
      body.appendChild(more);
    }
    box.appendChild(body);

    const foot = document.createElement('div');
    foot.style.cssText = 'padding:12px 18px; border-top:1px solid #e2e8f0; display:flex; flex-wrap:wrap; justify-content:flex-end; gap:8px; background:#ffffff;';

    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'btn btn-outline';
    backBtn.textContent = '← 關閉返回標籤頁';
    backBtn.addEventListener('click', () => backdrop.remove());

    const printBtn = document.createElement('button');
    printBtn.type = 'button';
    printBtn.className = 'btn btn-primary';
    printBtn.style.cssText = 'font-weight:700; padding:8px 18px;';
    printBtn.textContent = `🖨️ 開始列印（${totalCount} 張）`;
    printBtn.addEventListener('click', () => {
      this._applyDynamicPrintPageRule();
      window.print();
    });

    foot.appendChild(backBtn);
    foot.appendChild(printBtn);
    box.appendChild(foot);

    backdrop.appendChild(box);
    document.body.appendChild(backdrop);
  },

  executeVectorPrint: function(onlyChecked) {
    const targetItems = onlyChecked
      ? this.printQueue.filter(it => this.queueCheckedSet.has(it.id))
      : this.printQueue;

    if (targetItems.length === 0) return;

    const totalCount = targetItems.reduce((sum, it) => sum + (Number(it.qty) || 0), 0);
    if (totalCount > this.MAX_PRINT_CONFIRM_TAGS) {
      if (!confirm(`本次即將列印 ${totalCount} 張二維碼標籤，確定要繼續嗎？`)) return;
    }

    this.readSettingsFromForm();
    this._applyDynamicPrintPageRule();

    const sheet = document.getElementById('label-print-sheet');
    if (!sheet) return;

    const s = this.settings;
    sheet.textContent = '';
    sheet.style.gridTemplateColumns = `repeat(${s.cols}, ${s.widthMm}mm)`;
    sheet.style.columnGap = `${s.colGapMm}mm`;
    sheet.style.rowGap = `${s.rowGapMm}mm`;
    sheet.style.paddingLeft = `${Math.max(0, s.offsetXMm)}mm`;
    sheet.style.paddingTop = `${Math.max(0, s.offsetYMm)}mm`;

    targetItems.forEach(item => {
      const qty = Math.max(1, Math.min(500, Number(item.qty) || 1));
      for (let i = 0; i < qty; i++) {
        sheet.appendChild(this._buildTagCardElement(item, false));
      }
    });

    this._openPrintControlModal(targetItems, totalCount);
  }
});
