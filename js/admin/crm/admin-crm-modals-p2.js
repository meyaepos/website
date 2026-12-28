// =========================================================================
// AdminCrmModals — 模組拆分檔 Part 2/2 (admin-crm-modals-p2.js)
// 載入順序無關：自動合併至 window.AdminCrmModals
//
// 2026-12-28 升級：
// 1. 智慧偵測標題列：自動跳過舊系統匯出 CSV/Excel 第 1 列「會員資料」大標題，精準鎖定真實欄位列
// 2. 保留原始姓名與全部 11 個延伸欄位（會員編號、會員卡號、地區、性別、生日、價格等級、會員等級、入會營業點、入會日期、積點、最近消費日）
// 3. 自動補回台灣 9 碼手機開頭 0（9xxxxxxxx -> 09xxxxxxxx）、清除 Email &nbsp;、正規化日期，並提供預設經銷等級與批價欄位選擇
// =========================================================================
window.AdminCrmModals = Object.assign(window.AdminCrmModals || {}, {
  openApproveModal: function(app) {
    this.approvingApp = app;
    const infoEl = document.getElementById('crm-approve-info');
    if (infoEl) {
      const uidStatus = app.liffUid ? `🟢 已自動抓取 LIFF_UID（核准後立即完成綁定）` : '⚪ 手動登錄（待顧客進 LIFF 自動綁定）';
      infoEl.textContent = `申請客戶：${app.name}（${app.memberType}）｜ 聯絡人：${app.contactName} ｜ ${uidStatus}`;
    }
    const tierRules = (window.AdminCrm && AdminCrm.tierRules) ? AdminCrm.tierRules : [];
    const tSel = document.getElementById('crm-app-approve-tier');
    const pSel = document.getElementById('crm-app-approve-price');
    this._populatePriceColumnSelect(pSel, '批價A');

    if (tSel) {
      tSel.textContent = '';
      tierRules.forEach(r => {
        const opt = document.createElement('option');
        opt.value = r.name;
        opt.textContent = r.name;
        if (r.name === '初階經銷') opt.selected = true;
        tSel.appendChild(opt);
      });
      tSel.onchange = () => {
        const hit = tierRules.find(r => r.name === tSel.value);
        if (hit && pSel) pSel.value = hit.priceField || 'price';
      };
    }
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
      if (window.AdminCrm) await AdminCrm.loadOverview();
    } catch (err) {
      alert('❌ 核准失敗：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '✅ 確認核准並配發編號'; }
    }
  },

  // ================= 3. 手動登錄新申請視窗 =================

  _ensureNewAppModal: function() {
    if (document.getElementById('crm-new-app-modal')) return;

    const overlay = document.createElement('div');
    overlay.id = 'crm-new-app-modal';
    overlay.className = 'modal-overlay';

    const box = document.createElement('div');
    box.className = 'modal-box';
    box.style.maxWidth = '540px';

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
    grid.appendChild(makeInp('crm-newapp-email', '通知 Email（選填）', 'buyer@example.com'));
    grid.appendChild(makeInp('crm-newapp-note', '申請備註', '核准後顧客掃碼進 LIFF 將自動對標綁定 LIFF_UID', true));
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
    ['crm-newapp-taxid', 'crm-newapp-name', 'crm-newapp-contact', 'crm-newapp-phone', 'crm-newapp-email', 'crm-newapp-note'].forEach(id => {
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
        email: getVal('crm-newapp-email'),
        note: getVal('crm-newapp-note')
      });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      alert('✅ ' + (json.message || '已登錄至會員申請審核表'));
      document.getElementById('crm-new-app-modal').classList.remove('open');
      if (window.AdminCrm) await AdminCrm.loadOverview();
    } catch (err) {
      alert('❌ 登錄申請失敗：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '📝 送入申請審核表'; }
    }
  },

  // ================= 4. 原經銷會員底檔 Excel / CSV 匯入視窗 =================

  _ensureImportBaseModal: function() {
    if (document.getElementById('crm-import-base-modal')) return;

    const overlay = document.createElement('div');
    overlay.id = 'crm-import-base-modal';
    overlay.className = 'modal-overlay';

    const box = document.createElement('div');
    box.className = 'modal-box edit-modal-box';
    box.style.maxWidth = '860px';

    const head = document.createElement('div');
    head.className = 'modal-head';
    const title = document.createElement('span');
    title.textContent = '📥 匯入原系統經銷會員底檔（完整保留原欄位 ＋ 自動補齊手機前導 0）';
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

    const guide = document.createElement('p');
    guide.className = 'card-desc';
    guide.style.marginBottom = '10px';
    guide.textContent = '支援 .xlsx / .xls / .csv；自動略過首列大標題（如「會員資料」），完整保留原姓名、會員編號、卡號、地區、性別、生日、原等級、入會營業點、入會日期、積點與最近消費日，並自動修正 9 碼手機缺 0 與 Email 空白字元。';
    body.appendChild(guide);

    const topCtrl = document.createElement('div');
    topCtrl.className = 'toolbar-group';
    topCtrl.style.cssText = 'gap:8px; margin-bottom:12px; flex-wrap:wrap; align-items:center;';

    const fileInp = document.createElement('input');
    fileInp.type = 'file';
    fileInp.id = 'crm-import-file-inp';
    fileInp.accept = '.xlsx,.xls,.csv';
    fileInp.className = 'input-ctrl';
    fileInp.addEventListener('change', e => {
      if (e.target.files && e.target.files[0]) this._parseImportBaseFile(e.target.files[0]);
    });

    const defTierSel = document.createElement('select');
    defTierSel.id = 'crm-import-default-tier';
    defTierSel.className = 'input-ctrl';
    defTierSel.title = '匯入時套用的預設經銷等級（若檔案僅含舊數字等級將套用此值）';

    const defColSel = document.createElement('select');
    defColSel.id = 'crm-import-default-pricecol';
    defColSel.className = 'input-ctrl';
    defColSel.title = '若檔案未指定批價欄位時套用的預設商品主檔欄位';

    defTierSel.addEventListener('change', () => {
      const rules = (window.AdminCrm && AdminCrm.tierRules) ? AdminCrm.tierRules : [];
      const hit = rules.find(r => r.name === defTierSel.value);
      if (hit && hit.priceField) defColSel.value = hit.priceField;
      if (fileInp.files && fileInp.files[0]) this._parseImportBaseFile(fileInp.files[0]);
    });
    defColSel.addEventListener('change', () => {
      if (fileInp.files && fileInp.files[0]) this._parseImportBaseFile(fileInp.files[0]);
    });

    topCtrl.appendChild(fileInp);
    topCtrl.appendChild(defTierSel);
    topCtrl.appendChild(defColSel);
    body.appendChild(topCtrl);

    const statusLine = document.createElement('div');
    statusLine.id = 'crm-import-status';
    statusLine.style.cssText = 'font-size:13px; color:#2563eb; margin-bottom:8px; font-weight:600;';
    body.appendChild(statusLine);

    const previewWrap = document.createElement('div');
    previewWrap.className = 'table-wrap scroll-box-md';
    const tbl = document.createElement('table');
    const thead = document.createElement('thead');
    const hTr = document.createElement('tr');
    ['原編號', '客戶名稱（保留原樣）', '電話 / 統編', '地區', '新等級 / 批價欄', '積點 / 最近消費日', 'Email'].forEach(t => {
      const th = document.createElement('th');
      th.textContent = t;
      hTr.appendChild(th);
    });
    thead.appendChild(hTr);
    tbl.appendChild(thead);
    const tbody = document.createElement('tbody');
    tbody.id = 'crm-import-preview-tbody';
    tbl.appendChild(tbody);
    previewWrap.appendChild(tbl);
    body.appendChild(previewWrap);

    const foot = document.createElement('div');
    foot.className = 'modal-foot';
    const tools = document.createElement('div');
    tools.className = 'toolbar-group';
    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'btn btn-outline';
    btnCancel.textContent = '取消';
    btnCancel.addEventListener('click', () => overlay.classList.remove('open'));

    const btnExec = document.createElement('button');
    btnExec.type = 'button';
    btnExec.id = 'btn-crm-exec-import';
    btnExec.className = 'btn btn-success';
    btnExec.disabled = true;
    btnExec.textContent = '🚀 確認匯入會員底檔';
    btnExec.addEventListener('click', () => this.executeImportBaseRows());

    tools.appendChild(btnCancel);
    tools.appendChild(btnExec);
    foot.appendChild(document.createElement('span'));
    foot.appendChild(tools);

    box.appendChild(head);
    box.appendChild(body);
    box.appendChild(foot);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  },

  openImportBaseModal: function() {
    this.importPreviewRows = [];
    const fInp = document.getElementById('crm-import-file-inp');
    if (fInp) fInp.value = '';
    const st = document.getElementById('crm-import-status');
    if (st) st.textContent = '請選擇原系統匯出的經銷商 Excel 或 CSV 檔案';
    const tbody = document.getElementById('crm-import-preview-tbody');
    if (tbody) tbody.textContent = '';
    const btn = document.getElementById('btn-crm-exec-import');
    if (btn) btn.disabled = true;

    const tierRules = (window.AdminCrm && Array.isArray(AdminCrm.tierRules) && AdminCrm.tierRules.length > 0)
      ? AdminCrm.tierRules
      : [{ name: '初階經銷', priceField: '批價A' }];
    const tierSel = document.getElementById('crm-import-default-tier');
    if (tierSel) {
      tierSel.textContent = '';
      tierRules.forEach(r => {
        const opt = document.createElement('option');
        opt.value = r.name;
        opt.textContent = `預設等級：${r.name}`;
        if (r.name === '初階經銷') opt.selected = true;
        tierSel.appendChild(opt);
      });
    }

    const defaultHit = tierRules.find(r => r.name === (tierSel ? tierSel.value : '初階經銷')) || tierRules[0];
    this._populatePriceColumnSelect(
      document.getElementById('crm-import-default-pricecol'),
      (defaultHit && defaultHit.priceField) ? defaultHit.priceField : '批價A'
    );
    document.getElementById('crm-import-base-modal').classList.add('open');
  },

  _normalizeImportPhone: function(raw) {
    let digits = String(raw === null || raw === undefined ? '' : raw).replace(/\D/g, '');
    if (digits.startsWith('886') && digits.length >= 11) digits = '0' + digits.slice(3);
    if (digits.length === 9 && digits.startsWith('9')) digits = '0' + digits;
    return digits;
  },

  _normalizeImportDate: function(raw) {
    if (raw === null || raw === undefined || raw === '') return '';
    if (raw instanceof Date && !isNaN(raw.getTime())) {
      const y = raw.getFullYear();
      const m = String(raw.getMonth() + 1).padStart(2, '0');
      const d = String(raw.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    const s = String(raw).replace(/&nbsp;/gi, '').trim();
    if (!s) return '';
    const m8 = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m8) return `${m8[1]}-${m8[2]}-${m8[3]}`;
    const mYmd = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
    if (mYmd) return `${mYmd[1]}-${String(mYmd[2]).padStart(2, '0')}-${String(mYmd[3]).padStart(2, '0')}`;
    return s;
  },

  _cleanImportEmail: function(raw) {
    return String(raw === null || raw === undefined ? '' : raw)
      .replace(/&nbsp;/gi, '')
      .replace(/\u00a0/g, '')
      .replace(/\s+/g, '')
      .trim();
  },

  _parseImportBaseFile: function(file) {
    if (typeof XLSX === 'undefined') {
      alert('Excel 解析套件尚未載入，請重新整理頁面後再試');
      return;
    }
    const reader = new FileReader();
    reader.onload = e => {
      try {
        const wb = XLSX.read(new Uint8Array(e.target.result), { type: 'array', raw: false });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });

        // 智慧掃描前 10 列找出真正的標題列（自動跳過「會員資料」大標題列）
        const headerSignals = ['姓名', '客戶名稱', '公司名稱', '手機號碼', '主要電話', '電話', '統編', '會員編號'];
        let headerRowIdx = 0;
        let bestScore = -1;
        for (let i = 0; i < Math.min(matrix.length, 10); i++) {
          const row = Array.isArray(matrix[i]) ? matrix[i] : [];
          let score = 0;
          row.forEach(cell => {
            const c = String(cell || '').trim();
            if (headerSignals.includes(c)) score++;
          });
          if (score > bestScore) {
            bestScore = score;
            headerRowIdx = i;
          }
        }

        const headers = (matrix[headerRowIdx] || []).map(h => String(h || '').trim());
        const dataRows = matrix.slice(headerRowIdx + 1);
        const defTier = (document.getElementById('crm-import-default-tier') || {}).value || '初階經銷';
        const defPriceCol = (document.getElementById('crm-import-default-pricecol') || {}).value || '批價A';

        const toObj = arr => {
          const obj = {};
          headers.forEach((h, idx) => {
            if (h) obj[h] = arr[idx] !== undefined && arr[idx] !== null ? arr[idx] : '';
          });
          return obj;
        };

        this.importPreviewRows = dataRows.map(arr => {
          const r = toObj(arr);
          const name = String(r['客戶名稱'] || r['公司名稱'] || r['名稱'] || r['姓名'] || r.name || '').trim();
          const taxId = String(r['統編'] || r['統一編號'] || r.taxId || '').replace(/\D/g, '').slice(0, 8);
          const phone = this._normalizeImportPhone(r['主要電話'] || r['手機號碼'] || r['電話'] || r['手機'] || r.phone);

          const rawTier = String(r['目前等級'] || r['等級'] || r.tier || '').trim();
          const tier = (rawTier && !/^\d+$/.test(rawTier)) ? rawTier : defTier;
          const priceField = String(r['適用批價欄位'] || r['批價欄位'] || r['批價別'] || r.priceField || defPriceCol).trim();
          const email = this._cleanImportEmail(r['通知Email'] || r['電子郵件'] || r['Email'] || r.email);
          const contactName = String(r['聯絡人姓名'] || r['聯絡人'] || name).trim();
          const note = String(r['備註'] || r.note || '').trim();

          const legacyMemberId = String(r['原系統編號'] || r['會員編號'] || '').trim();
          const cardNo = String(r['會員卡號'] || '').trim();
          const region = String(r['地區'] || '').trim();
          const gender = String(r['性別'] || '').trim();
          const birthday = this._normalizeImportDate(r['生日']);
          const legacyPriceLevel = String(r['原價格等級'] || r['價格等級名稱'] || r['價格等級'] || '').trim();
          const legacyMemberLevel = String(r['原會員等級'] || r['會員等級名稱'] || r['會員等級'] || '').trim();
          const joinStore = String(r['入會營業點名稱'] || r['入會營業點'] || '').trim();
          const joinDate = this._normalizeImportDate(r['入會日期']);
          const points = String(r['積點'] || '0').replace(/[^0-9.-]/g, '').trim() || '0';
          const lastPurchaseDate = this._normalizeImportDate(r['最近消費日']);
          const status = String(r['狀態'] || r['會員狀態'] || '').trim();

          return {
            name, taxId, phone, tier, priceField, email, contactName, note,
            legacyMemberId, cardNo, region, gender, birthday,
            legacyPriceLevel, legacyMemberLevel, joinStore, joinDate,
            points, lastPurchaseDate, status
          };
        }).filter(x => x.name && (x.taxId.length === 8 || x.phone.length >= 8));

        const st = document.getElementById('crm-import-status');
        if (st) {
          st.textContent = `已偵測第 ${headerRowIdx + 1} 列為欄名，成功解析出 ${this.importPreviewRows.length} 筆有效會員底檔（以下預覽前 20 筆）：`;
        }

        const tbody = document.getElementById('crm-import-preview-tbody');
        if (tbody) {
          tbody.textContent = '';
          this.importPreviewRows.slice(0, 20).forEach(r => {
            const tr = document.createElement('tr');
            const phoneTax = [r.phone, r.taxId ? `統編:${r.taxId}` : ''].filter(Boolean).join(' / ') || '—';
            const ptsLast = `${r.points || 0} 點` + (r.lastPurchaseDate ? ` / ${r.lastPurchaseDate}` : '');
            [
              r.legacyMemberId || '—',
              r.name,
              phoneTax,
              r.region || '—',
              `${r.tier} / ${r.priceField}`,
              ptsLast,
              r.email || '—'
            ].forEach(val => {
              const td = document.createElement('td');
              td.textContent = val;
              tr.appendChild(td);
            });
            tbody.appendChild(tr);
          });
        }

        const btn = document.getElementById('btn-crm-exec-import');
        if (btn) btn.disabled = this.importPreviewRows.length === 0;
      } catch (err) {
        alert('❌ 解析檔案失敗：' + err.message);
      }
    };
    reader.readAsArrayBuffer(file);
  },

  executeImportBaseRows: async function() {
    if (this.importPreviewRows.length === 0) return;
    const btn = document.getElementById('btn-crm-exec-import');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 寫入會員底檔中...'; }

    try {
      const json = await AdminCore.apiPost('importMemberBase', { rows: this.importPreviewRows });
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const d = json.data || {};
      alert(`✅ 原經銷會員底檔匯入完成！\n• 新增建檔：${d.insertedCount || 0} 戶\n• 既有對標更新：${d.updatedCount || 0} 戶\n• 略過無效列：${d.skippedCount || 0} 列`);
      document.getElementById('crm-import-base-modal').classList.remove('open');
      if (window.AdminCrm) await AdminCrm.loadOverview();
    } catch (err) {
      alert('❌ 匯入失敗：' + err.message);
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '🚀 確認匯入會員底檔'; }
    }
  }
});
