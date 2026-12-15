// =========================================================================
// AdminLabels — 模組拆分檔 Part 4/4 (admin-labels-p4.js)
// 載入順序無關：自動合併至 window.AdminLabels
// =========================================================================
window.AdminLabels = Object.assign(window.AdminLabels || {}, {
  _buildTagCardElement: function(prod, isPreview) {
    const s = this.settings;
    const totalH = this._getTotalTagHeightMm(s);
    const cleanCode = this.normalizeScanCode(prod.id);
    const catTag = this.getCategoryShortTag(prod);
    const priceNum = Number(prod.price || 0);

    const card = document.createElement('div');
    card.className = 'qr-tag-card' + (isPreview ? ' qr-tag-demo-frame' : '');
    card.style.width = `${s.widthMm}mm`;
    card.style.height = `${totalH}mm`;

    // 建立「QR Code ＋ 人眼辨識碼」區域
    const makeQrBlock = (heightMm, includeMeta) => {
      const zone = document.createElement('div');
      zone.className = 'qr-print-zone';
      zone.style.height = `${heightMm}mm`;

      const qrWrap = document.createElement('div');
      qrWrap.className = 'qr-svg-wrap';
      qrWrap.appendChild(this._createQrSvgElement(cleanCode, s.qrSizeMm));
      zone.appendChild(qrWrap);

      const codeLine = document.createElement('div');
      codeLine.className = 'qr-code-human';
      codeLine.style.fontSize = `${s.codeFontSizePt}pt`;
      codeLine.textContent = cleanCode;
      zone.appendChild(codeLine);

      if (includeMeta) {
        if ((s.showCategory && catTag) || s.showName) {
          const metaLine = document.createElement('div');
          metaLine.className = 'qr-meta-line';
          metaLine.style.fontSize = `${s.metaFontSizePt}pt`;
          if (s.showCategory && catTag) {
            const catBox = document.createElement('span');
            catBox.className = 'qr-meta-cat';
            catBox.textContent = catTag;
            metaLine.appendChild(catBox);
          }
          if (s.showName && prod.name) {
            metaLine.appendChild(document.createTextNode(String(prod.name)));
          }
          zone.appendChild(metaLine);
        }

        if (s.showPrice && priceNum > 0) {
          const priceLine = document.createElement('div');
          priceLine.className = 'qr-price-line';
          priceLine.style.fontSize = `${s.metaFontSizePt + 0.5}pt`;
          priceLine.textContent = 'NT$ ' + priceNum.toLocaleString();
          zone.appendChild(priceLine);
        }
      }

      return zone;
    };

    // 建立「純品名／類別／售價」區域（雙面折疊模式下半用）
    const makeMetaOnlyBlock = (heightMm) => {
      const zone = document.createElement('div');
      zone.className = 'qr-print-zone';
      zone.style.height = `${heightMm}mm`;

      const codeLine = document.createElement('div');
      codeLine.className = 'qr-code-human';
      codeLine.style.fontSize = `${Math.max(7, s.codeFontSizePt - 1)}pt`;
      codeLine.textContent = cleanCode;
      zone.appendChild(codeLine);

      if ((s.showCategory && catTag) || s.showName) {
        const metaLine = document.createElement('div');
        metaLine.className = 'qr-meta-line';
        metaLine.style.fontSize = `${s.metaFontSizePt}pt`;
        if (s.showCategory && catTag) {
          const catBox = document.createElement('span');
          catBox.className = 'qr-meta-cat';
          catBox.textContent = catTag;
          metaLine.appendChild(catBox);
        }
        if (s.showName && prod.name) {
          metaLine.appendChild(document.createTextNode(String(prod.name)));
        }
        zone.appendChild(metaLine);
      }

      if (s.showPrice && priceNum > 0) {
        const priceLine = document.createElement('div');
        priceLine.className = 'qr-price-line';
        priceLine.style.fontSize = `${s.metaFontSizePt + 1}pt`;
        priceLine.textContent = 'NT$ ' + priceNum.toLocaleString();
        zone.appendChild(priceLine);
      }

      return zone;
    };

    if (s.layoutMode === 'full_single') {
      card.appendChild(makeQrBlock(s.printHeightMm, true));
    } else if (s.layoutMode === 'split_dual') {
      card.appendChild(makeQrBlock(s.topBlankMm, false));
      const cut = document.createElement('div');
      cut.className = 'qr-cut-divider' + (isPreview ? ' preview-only' : '');
      cut.style.height = `${s.cutGapMm}mm`;
      card.appendChild(cut);
      card.appendChild(makeMetaOnlyBlock(s.printHeightMm));
    } else {
      // 預設模式 bottom_only：上半部完全留白，下半部（預設 40×45mm）為真實 QR ＋ 辨識碼列印區
      const blank = document.createElement('div');
      blank.className = 'qr-blank-zone' + (isPreview ? ' preview-only' : '');
      blank.style.height = `${s.topBlankMm}mm`;
      if (isPreview && s.topBlankMm >= 8) {
        blank.textContent = `上半部空白保留區 (${s.topBlankMm}mm・列印不輸出)`;
      }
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

    window.print();
  }
});
