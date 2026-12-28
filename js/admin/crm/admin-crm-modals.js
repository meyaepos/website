/**
 * 檔案路徑：/js/admin/crm/admin-crm-modals.js
 * 模組：會員系統彈窗子模組（會員主檔與 LIFF_UID 綁定管理 ＋ 申請核准轉正 ＋ 原經銷底檔 Excel/CSV 匯入）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全程採純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 所有寫入皆透過 AdminCore.apiPost 安全通道送出，不硬編碼任何試算表 ID 或密鑰
 *
 * 2026-12-28 升級：
 * 編輯會員視窗完整納入 11 個原系統與延伸欄位（原系統編號、會員卡號、地區、性別、生日、原價格等級、原會員等級、入會營業點、入會日期、積點、最近消費日），在後台即可直接檢視與編修，無須開啟試算表。
 */
window.AdminCrmModals = Object.assign(window.AdminCrmModals || {}, {
  isSaving: false,
  editingMember: null,
  editingContacts: [],
  approvingApp: null,
  importPreviewRows: [],

  init: function() {
    this._ensureMemberEditModal();
    this._ensureApproveAppModal();
    this._ensureNewAppModal();
    this._ensureImportBaseModal();
  },

  closeAll: function() {
    this.editingMember = null;
    this.editingContacts = [];
    this.approvingApp = null;
    this.importPreviewRows = [];
    ['crm-member-modal', 'crm-approve-modal', 'crm-new-app-modal', 'crm-import-base-modal'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.remove('open');
    });
  },

  _populatePriceColumnSelect: function(selEl, selectedVal) {
    if (!selEl) return;
    selEl.textContent = '';
    const cols = (window.AdminCrm && Array.isArray(AdminCrm.priceColumns))
      ? AdminCrm.priceColumns
      : ['price', '批價A', '批價B', '批價C'];

    const merged = Array.from(new Set(cols.concat(selectedVal ? [selectedVal] : [])));
    merged.forEach(col => {
      const opt = document.createElement('option');
      opt.value = col;
      opt.textContent = (window.AdminCrm && AdminCrm.formatPriceColLabel)
        ? AdminCrm.formatPriceColLabel(col)
        : col;
      if (selectedVal && col === selectedVal) opt.selected = true;
      selEl.appendChild(opt);
    });
  },

  // ================= 1. 新增 / 編修會員與聯絡人（顯示 LIFF_UID 自動綁定狀態 ＋ 原系統完整欄位） =================

  _ensureMemberEditModal: function() {
    if (document.getElementById('crm-member-modal')) return;

    const overlay = document.createElement('div');
    overlay.id = 'crm-member-modal';
    overlay.className = 'modal-overlay';

    const box = document.createElement('div');
    box.className = 'modal-box edit-modal-box';
    box.style.maxWidth = '820px';

    const head = document.createElement('div');
    head.className = 'modal-head';
    const title = document.createElement('span');
    title.id = 'crm-mem-modal-title';
    title.textContent = '新增 / 編輯會員底檔與聯絡人';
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

    const makeInput = (id, label, type, placeholder, fullSpan) => {
      const w = document.createElement('div');
      w.className = 'edit-field-item' + (fullSpan ? ' full-span' : '');
      const l = document.createElement('label');
      l.setAttribute('for', id);
      l.textContent = label;
      const inp = document.createElement('input');
      inp.type = type;
      inp.id = id;
      inp.className = 'input-ctrl';
      inp.placeholder = placeholder || '';
      w.appendChild(l);
      w.appendChild(inp);
      return w;
    };

    const makeSelect = (id, label, options) => {
      const w = document.createElement('div');
      w.className = 'edit-field-item';
      const l = document.createElement('label');
      l.setAttribute('for', id);
      l.textContent = label;
      const sel = document.createElement('select');
      sel.id = id;
      sel.className = 'input-ctrl';
      (options || []).forEach(o => {
        const opt = document.createElement('option');
        opt.value = o.v;
        opt.textContent = o.l;
        sel.appendChild(opt);
      });
      w.appendChild(l);
      w.appendChild(sel);
      return w;
    };

    const idField = makeInput('crm-f-id', '會員編號（自動 MEYA000001 起編）', 'text', '儲存時自動配發');
    idField.querySelector('input').readOnly = true;

    grid.appendChild(idField);
    grid.appendChild(makeSelect('crm-f-type', '會員類型 *', [
      { v: '公司經銷', l: '🏢 公司經銷（8 碼統編對標）' },
      { v: '個人經銷', l: '👤 個人經銷（電話對標）' }
    ]));
    grid.appendChild(makeInput('crm-f-name', '公司名稱 / 客戶姓名 *', 'text', '例：經銷-陳馨尹 / 星光飾品有限公司', true));
    grid.appendChild(makeInput('crm-f-taxid', '統一編號（公司經銷必填 8 碼）', 'text', '例：93428866'));
    grid.appendChild(makeInput('crm-f-phone', '主要聯絡電話（個人經銷必填）', 'text', '例：0912345678'));
    grid.appendChild(makeInput('crm-f-email', '訂單通知 Email（留空則下單不寄給買方）', 'email', 'buyer@example.com', true));
    grid.appendChild(makeSelect('crm-f-tier', '目前經銷等級', []));
    grid.appendChild(makeSelect('crm-f-tier-lock', '等級調整模式', [
      { v: '自動計算', l: '自動計算（依週期消費門檻升降）' },
      { v: '手動鎖定', l: '手動鎖定（管理員特批・不自動降級）' }
    ]));
    grid.appendChild(makeSelect('crm-f-price-field', '對標商品主檔批價欄位', []));
    grid.appendChild(makeInput('crm-f-extra-disc', '專屬額外折扣率（1 = 不折，0.95 = 再95折）', 'number', '1'));
    grid.appendChild(makeSelect('crm-f-status', '帳戶狀態', [
      { v: '啟用', l: '啟用' },
      { v: '停用', l: '停用' }
    ]));
    grid.appendChild(makeInput('crm-f-note', '內部備註', 'text', '選填客戶屬性或合作條件', true));
    body.appendChild(grid);

    // 原系統與延伸會員資料區塊（免開試算表直接檢視／修改）
    const extSec = document.createElement('div');
    extSec.style.cssText = 'margin-top:16px; padding-top:14px; border-top:1px solid #e2e8f0;';
    const extTitle = document.createElement('strong');
    extTitle.style.cssText = 'display:block; font-size:13.5px; color:#0f172a; margin-bottom:10px;';
    extTitle.textContent = '📋 原系統與延伸會員資料（地區、卡號、生日、積點與入會消費紀錄）';
    extSec.appendChild(extTitle);

    const extGrid = document.createElement('div');
    extGrid.className = 'edit-fields-grid';
    extGrid.appendChild(makeInput('crm-f-legacy-id', '原系統會員編號', 'text', '例：C0197'));
    extGrid.appendChild(makeInput('crm-f-card-no', '會員卡號', 'text', '例：C0197'));
    extGrid.appendChild(makeInput('crm-f-region', '地區', 'text', '例：台北市 / 梧棲 / 台中'));
    extGrid.appendChild(makeInput('crm-f-gender', '性別', 'text', '例：F / M'));
    extGrid.appendChild(makeInput('crm-f-birthday', '生日（YYYY-MM-DD）', 'text', '例：1982-03-28'));
    extGrid.appendChild(makeInput('crm-f-points', '積點', 'number', '0'));
    extGrid.appendChild(makeInput('crm-f-legacy-price', '原價格等級', 'text', '例：現在售價'));
    extGrid.appendChild(makeInput('crm-f-legacy-level', '原會員等級', 'text', '例：1'));
    extGrid.appendChild(makeInput('crm-f-join-store', '入會營業點', 'text', '例：韓王朝服飾精品店'));
    extGrid.appendChild(makeInput('crm-f-join-date', '入會日期（YYYY-MM-DD）', 'text', '例：2026-04-14'));
    extGrid.appendChild(makeInput('crm-f-last-purchase', '最近消費日（YYYY-MM-DD）', 'text', '例：2026-09-30'));
    extSec.appendChild(extGrid);
    body.appendChild(extSec);

    // 多聯絡人與 LIFF_UID 自動綁定狀態區塊
    const contactSec = document.createElement('div');
    contactSec.style.cssText = 'margin-top:16px; padding-top:14px; border-top:1px solid #e2e8f0;';

    const cHead = document.createElement('div');
    cHead.style.cssText = 'display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; flex-wrap:wrap; gap:6px;';
    const cTitle = document.createElement('strong');
    cTitle.style.fontSize = '13.5px';
    cTitle.textContent = '👤 公司／帳戶聯絡窗口（顧客掃碼進 LIFF 後自動抓取 LIFF_UID 綁定，免人工填寫）';
    const btnAddC = document.createElement('button');
    btnAddC.type = 'button';
    btnAddC.className = 'btn btn-outline btn-xs';
    btnAddC.textContent = '＋ 新增聯絡窗口';
    btnAddC.addEventListener('click', () => {
      this.editingContacts.push({
        contact_id: '', name: '', role: '採購窗口', phone: '', email: '', liffUid: '', canOrder: true, status: '啟用'
      });
      this._renderModalContactsList();
    });
    cHead.appendChild(cTitle);
    cHead.appendChild(btnAddC);
    contactSec.appendChild(cHead);

    const cList = document.createElement('div');
    cList.id = 'crm-modal-contacts-list';
    contactSec.appendChild(cList);
    body.appendChild(contactSec);

    const foot = document.createElement('div');
    foot.className = 'modal-foot';
    const hint = document.createElement('span');
    hint.style.cssText = 'font-size:12px; color:#64748b;';
    hint.textContent = '儲存至 DB_CRM ➔ 會員主檔 ＋ 會員聯絡人';
    const tools = document.createElement('div');
    tools.className = 'toolbar-group';

    const btnCancel = document.createElement('button');
    btnCancel.type = 'button';
    btnCancel.className = 'btn btn-outline';
    btnCancel.textContent = '取消';
    btnCancel.addEventListener('click', () => overlay.classList.remove('open'));

    const btnSave = document.createElement('button');
    btnSave.type = 'button';
    btnSave.id = 'btn-crm-save-member';
    btnSave.className = 'btn btn-success';
    btnSave.textContent = '💾 儲存會員資料';
    btnSave.addEventListener('click', () => this.saveMemberFromModal());

    tools.appendChild(btnCancel);
    tools.appendChild(btnSave);
    foot.appendChild(hint);
    foot.appendChild(tools);

    box.appendChild(head);
    box.appendChild(body);
    box.appendChild(foot);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  },

  openMemberModal: function(member) {
    this.editingMember = member || null;
    const title = document.getElementById('crm-mem-modal-title');
    if (title) {
      title.textContent = member
        ? `✏️ 編輯會員：[${member.member_id}] ${member.name}`
        : '＋ 新增公司／個人經銷會員（自動配發 MEYA 六碼編號）';
    }

    const tierRules = (window.AdminCrm && AdminCrm.tierRules) ? AdminCrm.tierRules : [];
    const tierSel = document.getElementById('crm-f-tier');
    if (tierSel) {
      tierSel.textContent = '';
      tierRules.forEach(r => {
        const opt = document.createElement('option');
        opt.value = r.name;
        opt.textContent = r.name;
        tierSel.appendChild(opt);
      });
      tierSel.onchange = () => {
        const hit = tierRules.find(r => r.name === tierSel.value);
        const pfSel = document.getElementById('crm-f-price-field');
        if (hit && pfSel) pfSel.value = hit.priceField || 'price';
      };
    }

    const pfSel = document.getElementById('crm-f-price-field');
    this._populatePriceColumnSelect(pfSel, member ? member.priceField : '批價A');

    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v !== undefined && v !== null ? String(v) : ''; };
    setVal('crm-f-id', member ? member.member_id : '');
    setVal('crm-f-type', member ? member.memberType : '公司經銷');
    setVal('crm-f-name', member ? member.name : '');
    setVal('crm-f-taxid', member ? member.taxId : '');
    setVal('crm-f-phone', member ? member.phone : '');
    setVal('crm-f-email', member ? member.email : '');
    setVal('crm-f-tier', member ? member.tier : '初階經銷');
    setVal('crm-f-tier-lock', member ? member.tierLock : '自動計算');
    setVal('crm-f-extra-disc', member ? member.extraDiscount : 1);
    setVal('crm-f-status', member ? member.status : '啟用');
    setVal('crm-f-note', member ? member.note : '');

    // 原系統與延伸欄位
    setVal('crm-f-legacy-id', member ? member.legacyMemberId : '');
    setVal('crm-f-card-no', member ? member.cardNo : '');
    setVal('crm-f-region', member ? member.region : '');
    setVal('crm-f-gender', member ? member.gender : '');
    setVal('crm-f-birthday', member ? member.birthday : '');
    setVal('crm-f-points', member ? (member.points || 0) : 0);
    setVal('crm-f-legacy-price', member ? member.legacyPriceLevel : '');
    setVal('crm-f-legacy-level', member ? member.legacyMemberLevel : '');
    setVal('crm-f-join-store', member ? member.joinStore : '');
    setVal('crm-f-join-date', member ? member.joinDate : '');
    setVal('crm-f-last-purchase', member ? member.lastPurchaseDate : '');

    this.editingContacts = (member && Array.isArray(member.contacts) && member.contacts.length > 0)
      ? member.contacts.map(c => ({ ...c }))
      : [{ contact_id: '', name: '', role: '負責人', phone: '', email: '', liffUid: '', canOrder: true, status: '啟用' }];

    this._renderModalContactsList();
    document.getElementById('crm-member-modal').classList.add('open');
  },

  _renderModalContactsList: function() {
    const container = document.getElementById('crm-modal-contacts-list');
    if (!container) return;
    container.textContent = '';

    this.editingContacts.forEach((c, idx) => {
      const row = document.createElement('div');
      row.className = 'crm-contact-row';

      const makeInp = (ph, val, key) => {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = 'input-ctrl';
        inp.placeholder = ph;
        inp.value = val || '';
        inp.addEventListener('input', () => { c[key] = inp.value; });
        return inp;
      };

      const roleSel = document.createElement('select');
      roleSel.className = 'input-ctrl';
      ['負責人', '採購窗口', '會計對帳', '門市店長'].forEach(r => {
        const opt = document.createElement('option');
        opt.value = r;
        opt.textContent = r;
        if ((c.role || '採購窗口') === r) opt.selected = true;
        roleSel.appendChild(opt);
      });
      roleSel.addEventListener('change', () => { c.role = roleSel.value; });

      // LIFF_UID 自動抓取狀態顯示（唯讀，若換手機可點解除重綁）
      const liffBox = document.createElement('div');
      liffBox.style.cssText = 'display:flex; align-items:center; gap:4px; font-size:11.5px;';
      const liffPill = document.createElement('span');
      liffPill.className = 'pill ' + (c.liffUid ? 'pill-ok' : 'pill-off');
      liffPill.textContent = c.liffUid ? `🟢 LIFF已綁 (${c.liffUid.slice(0, 6)}..)` : '⚪ 待LIFF自動抓UID';
      liffBox.appendChild(liffPill);
      if (c.liffUid) {
        const unbindBtn = document.createElement('button');
        unbindBtn.type = 'button';
        unbindBtn.className = 'btn btn-outline btn-xs';
        unbindBtn.textContent = '解綁';
        unbindBtn.title = '解除此聯絡人的 LIFF_UID 綁定以便重新驗證';
        unbindBtn.addEventListener('click', () => {
          c.liffUid = '';
          this._renderModalContactsList();
        });
        liffBox.appendChild(unbindBtn);
      }

      const chkLbl = document.createElement('label');
      chkLbl.style.cssText = 'font-size:11.5px; display:flex; align-items:center; gap:4px; white-space:nowrap;';
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = c.canOrder !== false;
      chk.addEventListener('change', () => { c.canOrder = chk.checked; });
      chkLbl.appendChild(chk);
      chkLbl.appendChild(document.createTextNode('可下單'));

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'btn btn-danger btn-xs';
      rmBtn.textContent = '✕';
      rmBtn.addEventListener('click', () => {
        this.editingContacts.splice(idx, 1);
        this._renderModalContactsList();
      });

      row.appendChild(makeInp('聯絡人姓名 *', c.name, 'name'));
      row.appendChild(roleSel);
      row.appendChild(makeInp('手機號碼', c.phone, 'phone'));
      row.appendChild(makeInp('Email', c.email, 'email'));
      row.appendChild(liffBox);
      row.appendChild(chkLbl);
      row.appendChild(rmBtn);
      container.appendChild(row);
    });
  },

  saveMemberFromModal: async function() {
    if (this.isSaving) return;
    const getVal = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };

    const payload = {
      member_id: getVal('crm-f-id'),
      memberType: getVal('crm-f-type'),
      name: getVal('crm-f-name'),
      taxId: getVal('crm-f-taxid'),
      phone: getVal('crm-f-phone'),
      email: getVal('crm-f-email'),
      tier: getVal('crm-f-tier'),
      tierLock: getVal('crm-f-tier-lock'),
      priceField: getVal('crm-f-price-field'),
      extraDiscount: getVal('crm-f-extra-disc') || '1',
      status: getVal('crm-f-status'),
      note: getVal('crm-f-note'),
      legacyMemberId: getVal('crm-f-legacy-id'),
      cardNo: getVal('crm-f-card-no'),
      region: getVal('crm-f-region'),
      gender: getVal('crm-f-gender'),
      birthday: getVal('crm-f-birthday'),
      points: getVal('crm-f-points') || '0',
      legacyPriceLevel: getVal('crm-f-legacy-price'),
      legacyMemberLevel: getVal('crm-f-legacy-level'),
      joinStore: getVal('crm-f-join-store'),
      joinDate: getVal('crm-f-join-date'),
      lastPurchaseDate: getVal('crm-f-last-purchase'),
      contacts: this.editingContacts.filter(c => String(c.name || '').trim() !== '')
    };

    this.isSaving = true;
    const btn = document.getElementById('btn-crm-save-member');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ 儲存中...'; }

    try {
      const json = await AdminCore.apiPost('saveMemberRecord', payload);
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const d = json.data || {};
      alert(`✅ 會員資料已儲存！（會員編號：${d.member_id || payload.member_id}）`);
      document.getElementById('crm-member-modal').classList.remove('open');
      if (window.AdminCrm) {
        await AdminCrm.loadOverview();
        if (AdminCrm.selectedMemberId && AdminCrm.selectedMemberId === (d.member_id || payload.member_id)) {
          await AdminCrm.loadMemberCartAndHistory(AdminCrm.selectedMemberId);
        }
      }
    } catch (err) {
      alert('❌ 儲存會員失敗：' + err.message);
    } finally {
      this.isSaving = false;
      if (btn) { btn.disabled = false; btn.textContent = '💾 儲存會員資料'; }
    }
  },

  // ================= 2. 申請核准轉正視窗 =================

  _ensureApproveAppModal: function() {
    if (document.getElementById('crm-approve-modal')) return;

    const overlay = document.createElement('div');
    overlay.id = 'crm-approve-modal';
    overlay.className = 'modal-overlay';

    const box = document.createElement('div');
    box.className = 'modal-box';
    box.style.maxWidth = '520px';

    const head = document.createElement('div');
    head.className = 'modal-head';
    const title = document.createElement('span');
    title.textContent = '✅ 核准新會員申請並對標主檔批價';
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

    const infoDiv = document.createElement('div');
    infoDiv.id = 'crm-approve-info';
    infoDiv.style.cssText = 'background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; padding:10px 12px; font-size:13px; margin-bottom:12px; line-height:1.6;';
    body.appendChild(infoDiv);

    const grid = document.createElement('div');
    grid.className = 'edit-fields-grid';

    const tWrap = document.createElement('div');
    tWrap.className = 'edit-field-item';
    const tLbl = document.createElement('label');
    tLbl.textContent = '核准起始等級';
    const tSel = document.createElement('select');
    tSel.id = 'crm-app-approve-tier';
    tSel.className = 'input-ctrl';
    tWrap.appendChild(tLbl);
    tWrap.appendChild(tSel);

    const pWrap = document.createElement('div');
    pWrap.className = 'edit-field-item';
    const pLbl = document.createElement('label');
    pLbl.textContent = '對標商品主檔批價欄位';
    const pSel = document.createElement('select');
    pSel.id = 'crm-app-approve-price';
    pSel.className = 'input-ctrl';
    pWrap.appendChild(pLbl);
    pWrap.appendChild(pSel);

    grid.appendChild(tWrap);
    grid.appendChild(pWrap);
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

    const btnConfirm = document.createElement('button');
    btnConfirm.type = 'button';
    btnConfirm.id = 'btn-crm-confirm-approve';
    btnConfirm.className = 'btn btn-success';
    btnConfirm.textContent = '✅ 確認核准並配發編號';
    btnConfirm.addEventListener('click', () => this.confirmApproveApplication());

    tools.appendChild(btnCancel);
    tools.appendChild(btnConfirm);
    foot.appendChild(document.createElement('span'));
    foot.appendChild(tools);

    box.appendChild(head);
    box.appendChild(body);
    box.appendChild(foot);
    overlay.appendChild(box);
    document.body.appendChild(overlay);
  },

});
