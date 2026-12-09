/**
 * 檔案路徑：/js/location-widget.js
 * 模組：is Meya 標準四層次儲位共用元件（道－架－層－格｜倉庫儲位 ＋ 門市儲位）
 * 用途：供電腦後台（進銷存／進貨入庫／POS 訂單）與手機現場作業端（撿貨排動線／查貨改儲位）統一複用
 *
 * 標準 SOP 編碼規格：
 * - 格式：XX道-XX架-XX層-XX格（例：01道-02架-03層-05格、A道-02架-03層-05格）
 * - 走道：分區或第幾道（01, 02... 或 A, B...）
 * - 貨架：進走道由前到後，左單右雙（01, 03 在左；02, 04 在右）
 * - 層數：由下往上編（01層在最底，未來加高往上加層免重貼標籤）
 * - 格位：同層由左到右第幾格／零件盒
 *
 * 內建第一階段基礎資安防護：
 * 1. 全檔採用純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 輸入即時過濾試算表危險開頭符號（= + - @）並僅允許 1～4 碼英數，前端預檢＋後端 LocationEngine 權威二次消毒
 * 3. 本元件僅掛載於內部管理後台與手機作業端，不掛載於任何公開形象網站或經銷會員頁面
 */
window.MeyaLocationWidget = {
  FORMULA_PREFIX_REGEX: /^[\t\r\n ]*[=+\-@]/,

  // ================= 1. 解析、正規化與撿貨動線排序 =================

  normalizeSegment: function(raw) {
    if (raw === null || raw === undefined) return '';
    let s = String(raw);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    s = s.trim();
    if (!s || this.FORMULA_PREFIX_REGEX.test(s)) return '';
    s = s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
    if (!s) return '';
    if (/^\d+$/.test(s)) return s.length === 1 ? ('0' + s) : s;
    return s;
  },

  parse: function(input) {
    const empty = { aisle: '', rack: '', level: '', bin: '' };
    if (input === null || input === undefined) return empty;

    if (typeof input === 'object') {
      return {
        aisle: this.normalizeSegment(input.aisle || input['道']),
        rack: this.normalizeSegment(input.rack || input['架']),
        level: this.normalizeSegment(input.level || input['層']),
        bin: this.normalizeSegment(input.bin || input['格'])
      };
    }

    let raw = String(input).replace(/^'+/, '').trim();
    if (!raw || this.FORMULA_PREFIX_REGEX.test(raw)) return empty;
    if (typeof raw.normalize === 'function') raw = raw.normalize('NFKC');
    const upper = raw.toUpperCase();

    if (/[道架層格]/.test(upper)) {
      const mA = upper.match(/([A-Z0-9]+)\s*道/);
      const mR = upper.match(/([A-Z0-9]+)\s*架/);
      const mL = upper.match(/([A-Z0-9]+)\s*層/);
      const mB = upper.match(/([A-Z0-9]+)\s*格/);
      return {
        aisle: mA ? this.normalizeSegment(mA[1]) : '',
        rack: mR ? this.normalizeSegment(mR[1]) : '',
        level: mL ? this.normalizeSegment(mL[1]) : '',
        bin: mB ? this.normalizeSegment(mB[1]) : ''
      };
    }

    const parts = upper.split(/[-/_\s]+/).filter(Boolean);
    return {
      aisle: parts[0] ? this.normalizeSegment(parts[0]) : '',
      rack: parts[1] ? this.normalizeSegment(parts[1]) : '',
      level: parts[2] ? this.normalizeSegment(parts[2]) : '',
      bin: parts[3] ? this.normalizeSegment(parts[3]) : ''
    };
  },

  tryFormat: function(input) {
    const p = this.parse(input);
    if (!p.aisle && !p.rack && !p.level && !p.bin) {
      return { ok: true, value: '', parts: p, error: '' };
    }
    if (!p.aisle || !p.rack) {
      return { ok: false, value: '', parts: p, error: '至少須填寫「道」與「架」（建議完整填寫 道－架－層－格）' };
    }
    if (p.bin && !p.level) {
      return { ok: false, value: '', parts: p, error: '填寫「格」時請一併填寫「層」' };
    }
    const tokens = [p.aisle + '道', p.rack + '架'];
    if (p.level) tokens.push(p.level + '層');
    if (p.bin) tokens.push(p.bin + '格');
    return { ok: true, value: tokens.join('-'), parts: p, error: '' };
  },

  formatDisplay: function(input) {
    const res = this.tryFormat(input);
    if (res.ok && res.value) return res.value;
    return String(input || '').replace(/^'+/, '').trim();
  },

  extractAisle: function(formattedLoc) {
    const m = String(formattedLoc || '').toUpperCase().match(/([A-Z0-9]+)\s*道/);
    return m ? (m[1] + '道') : '';
  },

  buildSortKey: function(formattedLoc) {
    const p = this.parse(formattedLoc);
    if (!p.aisle) return 'ZZZZ-ZZZZ-ZZZZ-ZZZZ';
    const pad = s => {
      if (!s) return '0000';
      return /^\d+$/.test(s) ? s.padStart(4, '0') : s.padEnd(4, '0');
    };
    return [pad(p.aisle), pad(p.rack), pad(p.level), pad(p.bin)].join('-');
  },

  /**
   * 依四層儲位動線排序（不修改原陣列；未設儲位固定排最末）
   */
  sortByRoute: function(list, locField) {
    const field = locField || 'whLocation';
    return (Array.isArray(list) ? list.slice() : []).sort((a, b) => {
      const ka = this.buildSortKey(a ? a[field] : '');
      const kb = this.buildSortKey(b ? b[field] : '');
      if (ka !== kb) return ka.localeCompare(kb);
      const ia = String((a && (a.productId || a.id)) || '');
      const ib = String((b && (b.productId || b.id)) || '');
      return ia.localeCompare(ib);
    });
  },

  // ================= 2. 樣式注入與顯性儲位徽章 =================

  ensureStyles: function() {
    if (document.getElementById('meya-loc-widget-style')) return;
    const style = document.createElement('style');
    style.id = 'meya-loc-widget-style';
    style.textContent = `
      .mloc-badge {
        display:inline-flex; align-items:center; gap:4px; padding:3px 9px; border-radius:6px;
        font-size:12px; font-weight:700; letter-spacing:0.02em; line-height:1.35; white-space:nowrap;
      }
      .mloc-badge-wh { background:#eff6ff; color:#1e3a8a; border:1px solid #93c5fd; }
      .mloc-badge-st { background:#f0fdf4; color:#166534; border:1px solid #86efac; }
      .mloc-badge-empty { background:#f8fafc; color:#64748b; border:1px dashed #cbd5e1; font-weight:500; }
      .mloc-badge-lg { font-size:14px; padding:5px 11px; }

      .mloc-editor {
        border:1px solid #cbd5e1; border-radius:10px; padding:11px 12px; background:#f8fafc;
      }
      .mloc-editor.site-wh { border-color:#bfdbfe; background:#f8fbff; }
      .mloc-editor.site-st { border-color:#bbf7d0; background:#f7fdf9; }
      .mloc-editor-head {
        display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:8px;
      }
      .mloc-editor-title { font-size:13px; font-weight:700; color:#0f172a; }
      .mloc-grid4 {
        display:grid; grid-template-columns:repeat(4, minmax(0, 1fr)); gap:6px;
      }
      .mloc-cell {
        display:flex; align-items:center; background:#ffffff; border:1px solid #cbd5e1;
        border-radius:7px; overflow:hidden; transition:border-color 0.15s ease;
      }
      .mloc-cell:focus-within { border-color:#2563eb; box-shadow:0 0 0 2px rgba(37, 99, 235, 0.14); }
      .mloc-cell-inp {
        width:100%; min-width:0; border:none; outline:none; padding:8px 4px 8px 8px;
        font-size:16px; font-weight:700; color:#0f172a; text-align:center; background:transparent;
      }
      .mloc-cell-unit {
        flex-shrink:0; padding:0 7px 0 3px; font-size:13px; font-weight:700; color:#475569;
        background:#f1f5f9; align-self:stretch; display:flex; align-items:center; border-left:1px solid #e2e8f0;
      }
      .mloc-editor-foot {
        display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;
        margin-top:8px; font-size:12px;
      }
      .mloc-err { color:#dc2626; font-weight:600; }
      .mloc-sop-hint { color:#64748b; font-size:11.5px; margin-top:6px; line-height:1.5; }
      .mloc-clear-btn {
        background:#ffffff; border:1px solid #cbd5e1; color:#475569; border-radius:6px;
        padding:3px 9px; font-size:11.5px; font-weight:600; cursor:pointer;
      }
      .mloc-clear-btn:hover { border-color:#94a3b8; color:#0f172a; }

      .mloc-modal-overlay {
        position:fixed; inset:0; z-index:95; background:rgba(15, 23, 42, 0.58);
        display:none; align-items:center; justify-content:center; padding:14px;
      }
      .mloc-modal-overlay.open { display:flex; }
      .mloc-modal-box {
        width:100%; max-width:520px; max-height:92vh; overflow-y:auto;
        background:#ffffff; border-radius:14px; box-shadow:0 20px 44px rgba(15, 23, 42, 0.28);
      }
      .mloc-modal-head {
        padding:13px 16px; background:#0f172a; color:#ffffff;
        display:flex; justify-content:space-between; align-items:center; gap:8px; font-weight:700;
      }
      .mloc-modal-close {
        background:rgba(255,255,255,0.16); color:#ffffff; border:none; border-radius:6px;
        width:30px; height:30px; font-size:15px; cursor:pointer;
      }
      .mloc-modal-body { padding:16px; display:flex; flex-direction:column; gap:12px; }
      .mloc-modal-foot {
        padding:12px 16px; border-top:1px solid #e2e8f0; background:#f8fafc;
        display:flex; justify-content:flex-end; gap:8px;
      }
    `;
    document.head.appendChild(style);
  },

  /**
   * 產生顯性中文儲位徽章（例：📍 倉：01道-02架-03層-05格）
   */
  createBadge: function(locText, siteType, options) {
    this.ensureStyles();
    const opts = options || {};
    const formatted = this.formatDisplay(locText);
    const isStore = siteType === '門市' || siteType === 'st';
    const prefix = opts.noPrefix ? '' : (isStore ? '🟩 門：' : '🟦 倉：');

    const span = document.createElement('span');
    if (formatted) {
      span.className = 'mloc-badge ' + (isStore ? 'mloc-badge-st' : 'mloc-badge-wh') + (opts.large ? ' mloc-badge-lg' : '');
      span.textContent = `📍 ${prefix}${formatted}`;
    } else {
      span.className = 'mloc-badge mloc-badge-empty' + (opts.large ? ' mloc-badge-lg' : '');
      span.textContent = opts.emptyText || `📍 ${prefix}未設儲位`;
    }
    return span;
  },

  // ================= 3. 可複用 4 格（道－架－層－格）輸入器 =================

  createFourTierEditor: function(options) {
    this.ensureStyles();
    const opts = options || {};
    const isStore = opts.siteType === '門市' || opts.siteType === 'st';

    const wrap = document.createElement('div');
    wrap.className = 'mloc-editor ' + (isStore ? 'site-st' : 'site-wh');

    const head = document.createElement('div');
    head.className = 'mloc-editor-head';
    const titleEl = document.createElement('span');
    titleEl.className = 'mloc-editor-title';
    titleEl.textContent = opts.label || (isStore ? '🟩 門市儲位（道－架－層－格）' : '🟦 倉庫儲位（道－架－層－格）');

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'mloc-clear-btn';
    clearBtn.textContent = '清空';
    head.appendChild(titleEl);
    head.appendChild(clearBtn);
    wrap.appendChild(head);

    const grid = document.createElement('div');
    grid.className = 'mloc-grid4';

    const defs = [
      { key: 'aisle', unit: '道', ph: '01 / A' },
      { key: 'rack', unit: '架', ph: '02' },
      { key: 'level', unit: '層', ph: '01下起' },
      { key: 'bin', unit: '格', ph: '05' }
    ];
    const inputs = {};

    const foot = document.createElement('div');
    foot.className = 'mloc-editor-foot';
    const previewHost = document.createElement('div');
    const errEl = document.createElement('span');
    errEl.className = 'mloc-err';
    foot.appendChild(previewHost);
    foot.appendChild(errEl);

    const readParts = () => ({
      aisle: inputs.aisle.value.trim(),
      rack: inputs.rack.value.trim(),
      level: inputs.level.value.trim(),
      bin: inputs.bin.value.trim()
    });

    const syncPreview = triggerChange => {
      const check = this.tryFormat(readParts());
      previewHost.textContent = '';
      if (check.ok) {
        errEl.textContent = '';
        previewHost.appendChild(this.createBadge(check.value, isStore ? '門市' : '倉庫', {
          emptyText: '尚未填寫（留空即清除儲位）'
        }));
      } else {
        errEl.textContent = '⚠️ ' + check.error;
      }
      if (triggerChange && typeof opts.onChange === 'function') {
        opts.onChange(check);
      }
      return check;
    };

    const setValue = rawVal => {
      const p = this.parse(rawVal);
      inputs.aisle.value = p.aisle;
      inputs.rack.value = p.rack;
      inputs.level.value = p.level;
      inputs.bin.value = p.bin;
      return syncPreview(false);
    };

    defs.forEach((def, idx) => {
      const cell = document.createElement('div');
      cell.className = 'mloc-cell';

      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'mloc-cell-inp';
      inp.maxLength = 16;
      inp.placeholder = def.ph;
      inp.setAttribute('aria-label', (opts.label || '儲位') + ' - ' + def.unit);
      inputs[def.key] = inp;

      const unit = document.createElement('span');
      unit.className = 'mloc-cell-unit';
      unit.textContent = def.unit;

      // 支援貼上整段編碼（如 1-2-3-5 或 01道-02架-03層-05格）自動拆入 4 格
      inp.addEventListener('paste', e => {
        const text = (e.clipboardData || window.clipboardData)?.getData('text') || '';
        if (/[-/_\s道架層格]/.test(text)) {
          e.preventDefault();
          setValue(text);
          syncPreview(true);
        }
      });

      // 按 - 或 / 自動跳下一格加速手打
      inp.addEventListener('keydown', e => {
        if ((e.key === '-' || e.key === '/' || e.key === ' ') && idx < defs.length - 1) {
          e.preventDefault();
          inputs[defs[idx + 1].key].focus();
          inputs[defs[idx + 1].key].select();
        }
      });

      inp.addEventListener('input', () => {
        const clean = inp.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4);
        if (inp.value !== clean) inp.value = clean;
        syncPreview(true);
      });

      inp.addEventListener('blur', () => {
        const norm = this.normalizeSegment(inp.value);
        if (norm) inp.value = norm;
        syncPreview(true);
      });

      cell.appendChild(inp);
      cell.appendChild(unit);
      grid.appendChild(cell);
    });

    clearBtn.addEventListener('click', () => {
      setValue('');
      syncPreview(true);
      inputs.aisle.focus();
    });

    wrap.appendChild(grid);
    wrap.appendChild(foot);

    if (opts.showSopHint !== false) {
      const hint = document.createElement('div');
      hint.className = 'mloc-sop-hint';
      hint.textContent = isStore
        ? 'SOP：道(區)－架(展示櫃/背牆)－層(由下往上01起)－格(由左到右抽屜/盒位)'
        : 'SOP：道(走道)－架(左單右雙)－層(由下往上01起)－格(由左到右盒位)；純數字自動補零';
      wrap.appendChild(hint);
    }

    setValue(opts.value || '');

    return {
      element: wrap,
      getParts: readParts,
      getFormatted: () => {
        const r = this.tryFormat(readParts());
        return r.ok ? r.value : '';
      },
      validate: () => syncPreview(false),
      setValue: setValue,
      clear: () => { setValue(''); syncPreview(true); }
    };
  },

  // ================= 4. 全站共用「雙據點儲位快速設定」彈窗 =================

  openQuickEditModal: function(options) {
    this.ensureStyles();
    const opts = options || {};
    const prod = opts.product || {};

    const old = document.getElementById('meya-loc-quick-modal');
    if (old) old.remove();

    const overlay = document.createElement('div');
    overlay.id = 'meya-loc-quick-modal';
    overlay.className = 'mloc-modal-overlay open';

    const box = document.createElement('div');
    box.className = 'mloc-modal-box';

    const head = document.createElement('div');
    head.className = 'mloc-modal-head';
    const title = document.createElement('span');
    title.textContent = `📍 設定雙據點儲位：[${prod.id || prod.productId || ''}]`;
    const btnCloseX = document.createElement('button');
    btnCloseX.type = 'button';
    btnCloseX.className = 'mloc-modal-close';
    btnCloseX.textContent = '✕';
    head.appendChild(title);
    head.appendChild(btnCloseX);

    const body = document.createElement('div');
    body.className = 'mloc-modal-body';

    const prodBanner = document.createElement('div');
    prodBanner.style.cssText = 'font-size:13.5px; font-weight:700; color:#0f172a; padding:9px 11px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;';
    prodBanner.textContent = `${prod.id || prod.productId || ''} ｜ ${prod.name || ''}`;
    body.appendChild(prodBanner);

    const whEd = this.createFourTierEditor({
      siteType: '倉庫',
      label: '🟦 倉庫儲位（揀貨／進貨主位）',
      value: prod.whLocation || ''
    });
    const stEd = this.createFourTierEditor({
      siteType: '門市',
      label: '🟩 門市儲位（展售／急調找貨）',
      value: prod.stLocation || ''
    });
    body.appendChild(whEd.element);
    body.appendChild(stEd.element);

    const noteInp = document.createElement('input');
    noteInp.type = 'text';
    noteInp.style.cssText = 'width:100%; padding:9px 11px; font-size:15px; border:1px solid #cbd5e1; border-radius:8px;';
    noteInp.placeholder = '移位備註（選填，例：新品入庫上架、換季調整櫃位）';
    body.appendChild(noteInp);

    const foot = document.createElement('div');
    foot.className = 'mloc-modal-foot';

    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.style.cssText = 'padding:9px 16px; border-radius:8px; border:1px solid #cbd5e1; background:#ffffff; color:#334155; font-size:13.5px; font-weight:700; cursor:pointer;';
    btnCancel.textContent = '取消';

    const btnSave = document.createElement('button');
    btnSave.type = 'button';
    btnSave.style.cssText = 'padding:9px 18px; border-radius:8px; border:none; background:#15803d; color:#ffffff; font-size:13.5px; font-weight:700; cursor:pointer;';
    btnSave.textContent = '💾 儲存雙據點儲位';

    foot.appendChild(btnCancel);
    foot.appendChild(btnSave);

    box.appendChild(head);
    box.appendChild(body);
    box.appendChild(foot);
    overlay.appendChild(box);
    document.body.appendChild(overlay);

    const closeModal = () => overlay.remove();
    btnCloseX.addEventListener('click', closeModal);
    btnCancel.addEventListener('click', closeModal);
    overlay.addEventListener('click', e => { if (e.target === overlay) closeModal(); });

    btnSave.addEventListener('click', async () => {
      const whRes = whEd.validate();
      const stRes = stEd.validate();
      if (!whRes.ok) { alert('倉庫儲位格式有誤：' + whRes.error); return; }
      if (!stRes.ok) { alert('門市儲位格式有誤：' + stRes.error); return; }

      if (typeof opts.onSave !== 'function') { closeModal(); return; }
      btnSave.disabled = true;
      btnSave.textContent = '⏳ 寫入儲位中...';
      try {
        await opts.onSave({
          productId: prod.id || prod.productId,
          whLocation: whRes.value,
          stLocation: stRes.value,
          note: noteInp.value.trim()
        });
        closeModal();
      } catch (err) {
        alert('❌ 儲存儲位失敗：' + (err.message || err));
        btnSave.disabled = false;
        btnSave.textContent = '💾 儲存雙據點儲位';
      }
    });
  }
};
