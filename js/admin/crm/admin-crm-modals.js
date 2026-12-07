/**
 * 檔案路徑：/js/admin/crm/admin-crm-modals.js
 * 模組：會員系統彈窗子模組（會員主檔與 LIFF_UID 綁定管理 ＋ 申請核准轉正 ＋ 原經銷底檔 Excel/CSV 匯入）
 *
 * 內建第一階段基礎資安防護：
 * 1. 全程採純 DOM (createElement + textContent) 安全建構，零 innerHTML 防 XSS
 * 2. 所有寫入皆透過 AdminCore.apiPost 安全通道送出，不硬編碼任何試算表 ID 或密鑰
 */
window.AdminCrmModals = {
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

  // ================= 1. 新增 / 編修會員與聯絡人（顯示 LIFF_UID 自動綁定狀態） =================

  _ensureMemberEditModal: function() {
    if (document.getElementById('crm-member-modal')) return;

    const overlay = document.createElement('div');
    overlay.id = 'crm-member-modal';
    overlay.className = 'modal-overlay';

    const box = document.createElement('div');
    box.className = 'modal-box edit-modal-box';
    box.style.maxWidth = '780px';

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
    grid.appendChild(makeInput('crm-f-name', '公司名稱 / 客戶姓名 *', 'text', '例：星光飾品有限公司 / 王小姐', true));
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
    box.style.maxWidth = '720px';

    const head = document.createElement('div');
    head.className = 'modal-head';
    const title = document.createElement('span');
    title.textContent = '📥 匯入原系統經銷會員底檔（供 LIFF 進站統編／電話自動對標）';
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
    guide.textContent = '支援 .xlsx / .xls / .csv；系統自動辨識「客戶名稱/公司名稱、統編、電話/手機、聯絡人、Email、等級、批價欄位」，匯入後顧客刷進 LIFF 輸入統編或電話即可自動完成綁定。';
    body.appendChild(guide);

    const topCtrl = document.createElement('div');
    topCtrl.className = 'toolbar-group';
    topCtrl.style.cssText = 'gap:10px; margin-bottom:12px; flex-wrap:wrap;';

    const fileInp = document.createElement('input');
    fileInp.type = 'file';
    fileInp.id = 'crm-import-file-inp';
    fileInp.accept = '.xlsx,.xls,.csv';
    fileInp.className = 'input-ctrl';
    fileInp.addEventListener('change', e => {
      if (e.target.files && e.target.files[0]) this._parseImportBaseFile(e.target.files[0]);
    });

    const defColSel = document.createElement('select');
    defColSel.id = 'crm-import-default-pricecol';
    defColSel.className = 'input-ctrl';
    defColSel.title = '若檔案未指定批價欄位時套用的預設商品主檔欄位';

    topCtrl.appendChild(fileInp);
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
    ['客戶名稱', '統編', '電話', '等級', '對標主檔批價欄', 'Email'].forEach(t => {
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

    this._populatePriceColumnSelect(document.getElementById('crm-import-default-pricecol'), '批價A');
    document.getElementById('crm-import-base-modal').classList.add('open');
  },

  _parseImportBaseFile: function(file) {
    if (typeof XLSX === 'undefined') {
      alert('Excel 解析套件尚未載入，請重新整理頁面後再試');
      return;
    }
    const reader = new FileReader();
    reader.onload = e => {
      try {
        const wb = XLSX.read(new Uint8Array(e.target.result), { type: 'array' });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const jsonRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
        const defPriceCol = document.getElementById('crm-import-default-pricecol').value || '批價A';

        this.importPreviewRows = jsonRows.map(r => {
          const name = String(r['客戶名稱'] || r['公司名稱'] || r['名稱'] || r['姓名'] || r.name || '').trim();
          const taxId = String(r['統編'] || r['統一編號'] || r.taxId || '').replace(/\D/g, '').slice(0, 8);
          const phone = String(r['主要電話'] || r['電話'] || r['手機'] || r.phone || '').replace(/\D/g, '');
          const tier = String(r['目前等級'] || r['會員等級'] || r['等級'] || r.tier || '初階經銷').trim();
          const priceField = String(r['適用批價欄位'] || r['批價欄位'] || r['批價別'] || r.priceField || defPriceCol).trim();
          const email = String(r['通知Email'] || r['Email'] || r.email || '').trim();
          const contactName = String(r['聯絡人姓名'] || r['聯絡人'] || name).trim();
          const note = String(r['備註'] || r.note || '').trim();
          return { name, taxId, phone, tier, priceField, email, contactName, note };
        }).filter(x => x.name && (x.taxId.length === 8 || x.phone.length >= 8));

        const st = document.getElementById('crm-import-status');
        if (st) st.textContent = `已解析出 ${this.importPreviewRows.length} 筆有效經銷底檔（以下預覽前 20 筆）：`;

        const tbody = document.getElementById('crm-import-preview-tbody');
        if (tbody) {
          tbody.textContent = '';
          this.importPreviewRows.slice(0, 20).forEach(r => {
            const tr = document.createElement('tr');
            [r.name, r.taxId || '—', r.phone || '—', r.tier, r.priceField, r.email || '—'].forEach(val => {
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
};
