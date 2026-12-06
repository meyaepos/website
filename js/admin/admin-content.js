/**
 * 模組 7：批發知識文章與常見問題 Q&A 後台管理引擎（極簡 SEO ＋ 共用 #關鍵字標籤複選 ＋ 自動編轉通知）
 * 支援：圖文／純文字文章新增編修、封面圖直傳原檔區（零拷貝）、7 大知識分類與 3 大 Q&A 分類、
 *       10 個預設 #關鍵字複選與自訂標籤（Enter 新增）、留空由底層自動補全進階 SEO、即時上下架與刪除
 * 安全防護：
 * 1. 全程採用純 DOM (createElement + textContent) 與 AdminCore.sanitizeImageUrl 防止 XSS
 * 2. 相關連結嚴格限制為站內相對路徑 (/...) 或 https:// 協定，阻擋 javascript: 注入
 * 3. 所有寫入與手動重編皆透過 AdminCore.apiPost 並由後端 Auth.assertAuthorized 強制驗權
 */
window.AdminContent = {
  MAX_COVER_MB: 10,

  ARTICLE_CATEGORIES: ['批發選品', '開店經營', '材質知識', '飾品保養', '通路經營', '合作方案', '門市服務'],
  FAQ_CATEGORIES: ['批發合作', '商品與材質', '出貨與門市'],

  // 10 個預設 #關鍵字標籤備援（正常情況由後端 SEO標籤 工作表同步）
  FALLBACK_PRESET_TAGS: [
    '韓國飾品批發',
    '設計師飾品批發',
    '飾品經銷',
    '飾品盤商',
    '韓國飾品',
    '飾品買賣',
    '925銀飾品批發',
    '莫桑石飾品批發',
    '台中飾品批發',
    '飾品進貨'
  ],

  articleSelectedTags: [],
  faqSelectedTags: [],

  init: function() {
    // 1. 文章管理事件
    const btnNewArt = document.getElementById('btn-create-article');
    if (btnNewArt) btnNewArt.addEventListener('click', () => this.openArticleModal(null));

    const artSearch = document.getElementById('article-search');
    if (artSearch) artSearch.addEventListener('input', () => this.renderArticlesTable());

    document.getElementById('btn-close-article-x').addEventListener('click', () => this.closeArticleModal());
    document.getElementById('btn-cancel-article').addEventListener('click', () => this.closeArticleModal());
    document.getElementById('btn-save-article').addEventListener('click', () => this.saveArticle());

    const btnUploadCover = document.getElementById('btn-upload-article-cover');
    const inpUploadCover = document.getElementById('inp-upload-article-cover');
    if (btnUploadCover && inpUploadCover) {
      btnUploadCover.addEventListener('click', () => inpUploadCover.click());
      inpUploadCover.addEventListener('change', e => {
        if (e.target.files && e.target.files[0]) this.uploadCoverImage(e.target.files[0]);
        e.target.value = '';
      });
    }

    const btnClearCover = document.getElementById('btn-clear-article-cover');
    if (btnClearCover) {
      btnClearCover.addEventListener('click', () => {
        document.getElementById('art-inp-image').value = '';
        this.updateCoverPreview('');
      });
    }

    const artImgInp = document.getElementById('art-inp-image');
    if (artImgInp) {
      artImgInp.addEventListener('input', e => {
        const val = e.target.value.trim();
        this.updateCoverPreview(/^https:\/\//i.test(val) ? val : '');
      });
    }

    // 文章 #關鍵字標籤控制
    this.bindTagPickerControls('article', 'art-tag-custom-inp', 'btn-art-tag-add', 'btn-art-tags-preset', 'btn-art-tags-clear');

    // 2. Q&A 管理事件
    const btnNewFaq = document.getElementById('btn-create-faq');
    if (btnNewFaq) btnNewFaq.addEventListener('click', () => this.openFaqModal(null));

    const faqSearch = document.getElementById('faq-search');
    if (faqSearch) faqSearch.addEventListener('input', () => this.renderFaqsTable());

    document.getElementById('btn-close-faq-x').addEventListener('click', () => this.closeFaqModal());
    document.getElementById('btn-cancel-faq').addEventListener('click', () => this.closeFaqModal());
    document.getElementById('btn-save-faq').addEventListener('click', () => this.saveFaq());

    // Q&A #關鍵字標籤控制
    this.bindTagPickerControls('faq', 'faq-tag-custom-inp', 'btn-faq-tag-add', 'btn-faq-tags-preset', 'btn-faq-tags-clear');

    // 3. 手動觸發 SEO 靜態頁重編備援按鍵（平時存檔即自動觸發，此處供直接改試算表後補按）
    ['btn-trigger-seo-rebuild', 'btn-trigger-seo-rebuild-faq'].forEach(btnId => {
      const btn = document.getElementById(btnId);
      if (btn) btn.addEventListener('click', () => this.triggerManualSeoRebuild(btn));
    });
  },

  renderAll: function() {
    this.renderArticlesTable();
    this.renderFaqsTable();
  },

  // ================= 0. 共用 #關鍵字標籤選擇器與消毒輔助 =================

  sanitizeRelatedUrl: function(rawUrl) {
    const clean = String(rawUrl || '').replace(/[\r\n\t\u0000]/g, '').trim().slice(0, 255);
    if (!clean) return '';
    if (clean.charAt(0) === '/' && clean.indexOf('//') !== 0) return clean;
    if (/^https:\/\//i.test(clean)) return clean;
    return '';
  },

  normalizeSingleTag: function(raw) {
    const clean = String(raw || '').replace(/^#+/, '').replace(/[\r\n\t\u0000]/g, '').trim();
    if (clean.length < 2 || clean.length > 20) return '';
    return clean;
  },

  getSharedTagCatalog: function() {
    const fromServer = Array.isArray(AdminState.seoTags) ? AdminState.seoTags : [];
    const presetNames = [];
    const customNames = [];
    const seen = new Set();

    if (fromServer.length > 0) {
      fromServer.forEach(t => {
        const name = this.normalizeSingleTag(t && t.name);
        if (!name || seen.has(name)) return;
        seen.add(name);
        if (t.isPreset) presetNames.push(name);
        else customNames.push(name);
      });
    }

    this.FALLBACK_PRESET_TAGS.forEach(name => {
      if (!seen.has(name)) {
        seen.add(name);
        presetNames.push(name);
      }
    });

    return { presetNames, customNames, allNames: presetNames.concat(customNames) };
  },

  bindTagPickerControls: function(scope, inpId, addBtnId, presetBtnId, clearBtnId) {
    const inp = document.getElementById(inpId);
    const addBtn = document.getElementById(addBtnId);
    const presetBtn = document.getElementById(presetBtnId);
    const clearBtn = document.getElementById(clearBtnId);

    const doAdd = () => {
      if (!inp) return;
      const raw = inp.value.trim();
      if (!raw) return;
      const parts = raw.split(/[,，、;；\s]+/).map(x => this.normalizeSingleTag(x)).filter(Boolean);
      if (parts.length === 0) {
        alert('標籤名稱需為 2～20 字（無需輸入 #，系統會自動補上）');
        return;
      }
      const list = scope === 'article' ? this.articleSelectedTags : this.faqSelectedTags;
      parts.forEach(t => {
        if (!list.includes(t)) list.push(t);
      });
      inp.value = '';
      this.renderTagPicker(scope);
    };

    if (addBtn) addBtn.addEventListener('click', doAdd);
    if (inp) {
      inp.addEventListener('keydown', e => {
        if (e.key === 'Enter') {
          e.preventDefault();
          doAdd();
        }
      });
    }
    if (presetBtn) {
      presetBtn.addEventListener('click', () => {
        const { presetNames } = this.getSharedTagCatalog();
        const list = scope === 'article' ? this.articleSelectedTags : this.faqSelectedTags;
        presetNames.forEach(t => {
          if (!list.includes(t)) list.push(t);
        });
        this.renderTagPicker(scope);
      });
    }
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        if (scope === 'article') this.articleSelectedTags = [];
        else this.faqSelectedTags = [];
        this.renderTagPicker(scope);
      });
    }
  },

  renderTagPicker: function(scope) {
    const boxId = scope === 'article' ? 'art-tags-box' : 'faq-tags-box';
    const countId = scope === 'article' ? 'art-tags-count' : 'faq-tags-count';
    const box = document.getElementById(boxId);
    if (!box) return;

    const selected = scope === 'article' ? this.articleSelectedTags : this.faqSelectedTags;
    const { allNames } = this.getSharedTagCatalog();
    const displayNames = allNames.slice();
    selected.forEach(t => {
      if (!displayNames.includes(t)) displayNames.push(t);
    });

    box.textContent = '';
    displayNames.forEach(tagName => {
      const isSelected = selected.includes(tagName);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.textContent = '#' + tagName;
      chip.style.cssText = [
        'display:inline-flex',
        'align-items:center',
        'padding:4px 10px',
        'border-radius:16px',
        'font-size:12px',
        'cursor:pointer',
        'transition:all 0.15s ease',
        'border:1px solid ' + (isSelected ? '#2563eb' : '#cbd5e1'),
        'background:' + (isSelected ? '#eff6ff' : '#ffffff'),
        'color:' + (isSelected ? '#1d4ed8' : '#475569'),
        'font-weight:' + (isSelected ? '600' : '400')
      ].join(';');

      chip.addEventListener('click', () => {
        const targetList = scope === 'article' ? this.articleSelectedTags : this.faqSelectedTags;
        const idx = targetList.indexOf(tagName);
        if (idx === -1) targetList.push(tagName);
        else targetList.splice(idx, 1);
        this.renderTagPicker(scope);
      });

      box.appendChild(chip);
    });

    const countEl = document.getElementById(countId);
    if (countEl) {
      countEl.textContent = `已選 ${selected.length} 個`;
    }
  },

  populateCategorySelect: function(elId, standardList, currentVal, fallbackDefault) {
    const el = document.getElementById(elId);
    if (!el) return;
    const val = String(currentVal || '').trim() || fallbackDefault;

    if (el.tagName !== 'SELECT') {
      el.value = val;
      return;
    }

    el.textContent = '';
    standardList.forEach(cat => {
      const opt = document.createElement('option');
      opt.value = cat;
      opt.textContent = cat;
      el.appendChild(opt);
    });
    if (val && !standardList.includes(val)) {
      const extraOpt = document.createElement('option');
      extraOpt.value = val;
      extraOpt.textContent = val + '（既有分類）';
      el.appendChild(extraOpt);
    }
    el.value = val;
  },

  triggerManualSeoRebuild: async function(btn) {
    if (!confirm('確定要立即通知 GitHub Actions 重新編轉全部靜態 SEO 頁面（/journal/、/faq/、/tag/ 與 sitemap.xml）嗎？\n（平時於後台儲存文章或 Q&A 時系統即會自動觸發，約 30～60 秒更新完成）')) {
      return;
    }
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = '⏳ 觸發重編中...';
    try {
      const json = await AdminCore.apiPost('triggerSeoRebuild', {});
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const d = json.data || {};
      if (d.triggered) {
        alert('✅ 已成功通知 GitHub Actions 啟動靜態 SEO 編轉，約 30～60 秒後全站公開頁面即更新完成！');
      } else if (d.reason === 'DEBOUNCED_COOLDOWN') {
        alert('⏳ 剛才 15 秒內已發送過重編訊號，請稍候片刻避免重複建置。');
      } else if (d.reason === 'GITHUB_PAT_OR_REPO_NOT_CONFIGURED') {
        alert('⚠️ 尚未於 GAS 指令碼屬性設定 GITHUB_PAT 或 GITHUB_REPO，請先完成一次性權杖設定後即可自動編轉。');
      } else {
        alert('⚠️ 觸發回傳異常（請檢查系統異常報錯中心與 GITHUB_PAT 權限）。');
      }
    } catch (err) {
      alert('❌ 觸發重編失敗：' + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  },

  // ================= 1. 批發知識文章列表與彈窗 =================

  renderArticlesTable: function() {
    const tbody = document.getElementById('articles-admin-tbody');
    if (!tbody) return;

    const kw = (document.getElementById('article-search').value || '').trim().toLowerCase();
    const list = (AdminState.articles || []).filter(a => {
      if (!kw) return true;
      const tagsText = Array.isArray(a.tags) ? a.tags.join(' ').toLowerCase() : '';
      return String(a.title || '').toLowerCase().includes(kw) ||
        String(a.category || '').toLowerCase().includes(kw) ||
        String(a.summary || '').toLowerCase().includes(kw) ||
        String(a.slug || '').toLowerCase().includes(kw) ||
        String(a.focusKeyword || '').toLowerCase().includes(kw) ||
        tagsText.includes(kw);
    });

    tbody.textContent = '';
    if (list.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">尚無批發知識文章（點擊右上角「＋ 新增知識文章」開始建立）</td></tr>';
      return;
    }

    list.forEach(art => {
      const tr = document.createElement('tr');
      const isUp = art.status === '上架';
      const safeThumb = AdminCore.sanitizeImageUrl(art.imageUrl ? art.imageUrl + '=w200' : '');

      // 類型／縮圖欄
      const tdType = document.createElement('td');
      if (safeThumb) {
        const img = document.createElement('img');
        img.className = 'thumb-mini';
        img.src = safeThumb;
        img.alt = '';
        img.style.width = '54px';
        img.style.height = '38px';
        tdType.appendChild(img);
      } else {
        const pill = document.createElement('span');
        pill.className = 'pill pill-off';
        pill.textContent = '純文字';
        tdType.appendChild(pill);
      }

      // 分類與排序
      const tdSort = document.createElement('td');
      const catPill = document.createElement('span');
      catPill.className = 'pill pill-new';
      catPill.textContent = art.category || '批發選品';
      const sortDiv = document.createElement('div');
      sortDiv.style.cssText = 'font-size:11px; color:#64748b; margin-top:4px;';
      sortDiv.textContent = '排序 #' + (art.sortOrder !== undefined ? art.sortOrder : 100);
      tdSort.appendChild(catPill);
      tdSort.appendChild(sortDiv);

      // 標題、獨立網址代稱、摘要與 #關鍵字標籤
      const tdTitle = document.createElement('td');
      const strong = document.createElement('strong');
      strong.textContent = art.title || '';
      tdTitle.appendChild(strong);

      if (art.slug) {
        const slugDiv = document.createElement('div');
        slugDiv.style.cssText = 'font-size:11px; color:#2563eb; margin-top:2px;';
        slugDiv.textContent = '/journal/' + art.slug + '/';
        tdTitle.appendChild(slugDiv);
      }

      const sumDiv = document.createElement('div');
      sumDiv.style.cssText = 'font-size:12px; color:#64748b; margin-top:3px; max-width:360px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;';
      sumDiv.textContent = art.summary || '';
      tdTitle.appendChild(sumDiv);

      const tags = Array.isArray(art.tags) ? art.tags : [];
      if (tags.length > 0) {
        const tagWrap = document.createElement('div');
        tagWrap.style.cssText = 'display:flex; flex-wrap:wrap; gap:4px; margin-top:4px;';
        tags.slice(0, 4).forEach(t => {
          const sp = document.createElement('span');
          sp.className = 'pill pill-off';
          sp.style.cssText = 'font-size:10.5px; padding:1px 6px;';
          sp.textContent = '#' + t;
          tagWrap.appendChild(sp);
        });
        if (tags.length > 4) {
          const more = document.createElement('span');
          more.style.cssText = 'font-size:10.5px; color:#64748b; align-self:center;';
          more.textContent = '+' + (tags.length - 4);
          tagWrap.appendChild(more);
        }
        tdTitle.appendChild(tagWrap);
      }

      // 狀態
      const tdStatus = document.createElement('td');
      const stPill = document.createElement('span');
      stPill.className = 'pill ' + (isUp ? 'pill-ok' : 'pill-off');
      stPill.textContent = art.status || '下架';
      tdStatus.appendChild(stPill);

      // 更新時間
      const tdTime = document.createElement('td');
      tdTime.style.cssText = 'font-size:12px; color:#64748b; white-space:nowrap;';
      tdTime.textContent = art.updatedAt || '-';

      // 操作
      const tdAct = document.createElement('td');
      tdAct.style.whiteSpace = 'nowrap';

      const btnEdit = document.createElement('button');
      btnEdit.className = 'btn btn-info btn-xs';
      btnEdit.textContent = '編輯';
      btnEdit.addEventListener('click', () => this.openArticleModal(art));

      const btnToggle = document.createElement('button');
      btnToggle.className = 'btn btn-outline btn-xs';
      btnToggle.style.marginLeft = '6px';
      btnToggle.textContent = isUp ? '設為下架' : '設為上架';
      btnToggle.addEventListener('click', () => this.toggleArticle(art.id));

      const btnDel = document.createElement('button');
      btnDel.className = 'btn btn-danger btn-xs';
      btnDel.style.marginLeft = '6px';
      btnDel.textContent = '刪除';
      btnDel.addEventListener('click', () => this.deleteArticle(art));

      tdAct.appendChild(btnEdit);
      tdAct.appendChild(btnToggle);
      tdAct.appendChild(btnDel);

      tr.appendChild(tdType);
      tr.appendChild(tdSort);
      tr.appendChild(tdTitle);
      tr.appendChild(tdStatus);
      tr.appendChild(tdTime);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });
  },

  openArticleModal: function(art) {
    document.getElementById('article-modal-head-title').textContent = art
      ? `編輯批發知識文章 [${art.id}]`
      : '＋ 新增批發知識文章（極簡填寫・進階 SEO 自動補全）';

    document.getElementById('art-inp-id').value = art ? art.id : '';
    document.getElementById('art-inp-title').value = art ? (art.title || '') : '';
    this.populateCategorySelect('art-inp-category', this.ARTICLE_CATEGORIES, art ? art.category : '', '批發選品');
    document.getElementById('art-inp-sort').value = art && art.sortOrder !== undefined ? art.sortOrder : 100;
    document.getElementById('art-inp-status').value = art ? (art.status || '上架') : '上架';
    document.getElementById('art-inp-image').value = art ? (art.imageRef || '') : '';
    document.getElementById('art-inp-summary').value = art ? (art.summary || '') : '';
    document.getElementById('art-inp-content').value = art ? (art.content || '') : '';
    document.getElementById('art-upload-status').textContent = '';

    // 載入已選 #關鍵字標籤
    this.articleSelectedTags = (art && Array.isArray(art.tags))
      ? art.tags.map(t => this.normalizeSingleTag(t)).filter(Boolean)
      : [];
    const customInp = document.getElementById('art-tag-custom-inp');
    if (customInp) customInp.value = '';
    this.renderTagPicker('article');

    // 載入進階 SEO 欄位（預設收合不干擾一般編輯）
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
    setVal('art-inp-slug', art ? (art.slug || '') : '');
    setVal('art-inp-focus-kw', art ? (art.focusKeyword || '') : '');
    setVal('art-inp-seo-title', art ? (art.seoTitle || '') : '');
    setVal('art-inp-seo-desc', art ? (art.seoDescription || '') : '');
    setVal('art-inp-author', art ? (art.authorName || 'MEYA 選品團隊') : 'MEYA 選品團隊');
    setVal('art-inp-img-alt', art ? (art.imageAlt || '') : '');
    setVal('art-inp-robots', art ? (art.robots || 'index,follow') : 'index,follow');

    const seoDetails = document.getElementById('art-seo-details');
    if (seoDetails) seoDetails.open = false;

    this.updateCoverPreview(art && art.imageUrl ? art.imageUrl + '=w600' : '');
    document.getElementById('article-edit-modal').classList.add('open');
  },

  updateCoverPreview: function(previewUrl) {
    const box = document.getElementById('art-cover-preview-box');
    const img = document.getElementById('art-cover-preview-img');
    const safeUrl = AdminCore.sanitizeImageUrl(previewUrl);
    if (safeUrl) {
      img.src = safeUrl;
      box.style.display = 'flex';
    } else {
      img.src = '';
      box.style.display = 'none';
    }
  },

  uploadCoverImage: async function(file) {
    if (!(file.type || '').startsWith('image/')) {
      return alert('請選擇圖片檔案（JPG / PNG / WebP）');
    }
    if (file.size > this.MAX_COVER_MB * 1024 * 1024) {
      return alert(`圖片大小不可超過 ${this.MAX_COVER_MB} MB`);
    }

    const statusEl = document.getElementById('art-upload-status');
    const btn = document.getElementById('btn-upload-article-cover');
    btn.disabled = true;
    statusEl.textContent = '⏳ 正在將封面圖上傳至原檔區 (_ARTICLES)...';

    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('讀取圖片失敗'));
        reader.readAsDataURL(file);
      });

      const base64Data = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const json = await AdminCore.apiPost('uploadArticleImage', {
        fileName: file.name,
        mimeType: file.type || 'image/jpeg',
        base64Data: base64Data
      });

      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }

      document.getElementById('art-inp-image').value = json.data.fileId;
      this.updateCoverPreview(json.data.previewUrl || dataUrl);
      statusEl.textContent = '✅ 封面圖已上傳並綁定成功（零拷貝直連）';
    } catch (err) {
      statusEl.textContent = '❌ 上傳失敗：' + err.message;
      alert('封面圖上傳失敗：' + err.message);
    } finally {
      btn.disabled = false;
    }
  },

  saveArticle: async function() {
    const getVal = id => {
      const el = document.getElementById(id);
      return el ? el.value.trim() : '';
    };

    const payload = {
      id: getVal('art-inp-id'),
      title: getVal('art-inp-title'),
      category: getVal('art-inp-category') || '批發選品',
      sortOrder: getVal('art-inp-sort') || 100,
      status: getVal('art-inp-status') || '上架',
      imageRef: getVal('art-inp-image'),
      summary: getVal('art-inp-summary'),
      content: getVal('art-inp-content'),
      tags: this.articleSelectedTags.slice(),
      slug: getVal('art-inp-slug'),
      focusKeyword: getVal('art-inp-focus-kw'),
      seoTitle: getVal('art-inp-seo-title'),
      seoDescription: getVal('art-inp-seo-desc'),
      authorName: getVal('art-inp-author'),
      imageAlt: getVal('art-inp-img-alt'),
      robots: getVal('art-inp-robots')
    };

    if (!payload.title || !payload.content) {
      return alert('請填寫文章「標題」與「內文」');
    }

    const btn = document.getElementById('btn-save-article');
    btn.disabled = true;
    btn.textContent = '⏳ 儲存並同步 SEO 編轉中...';

    try {
      const json = await AdminCore.apiPost('saveArticle', payload);
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const d = json.data || {};
      const rebuildTip = (d.seoRebuild && d.seoRebuild.triggered)
        ? '\n🚀 已自動通知 GitHub 編轉獨立 SEO 網頁（約 30～60 秒上線）'
        : '';
      alert('✅ ' + (json.message || '文章已儲存！') + (d.slug ? `\n獨立網址：/journal/${d.slug}/` : '') + rebuildTip);
      this.closeArticleModal();
      AdminCore.loadDashboard();
    } catch (err) {
      alert('❌ 儲存文章失敗：' + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '💾 儲存文章';
    }
  },

  toggleArticle: async function(id) {
    try {
      const json = await AdminCore.apiPost('toggleArticleStatus', { id });
      if (json.status === 'success') AdminCore.loadDashboard();
      else if (!AdminCore.handleAuthFailure(json.message)) alert('切換狀態失敗：' + json.message);
    } catch (err) {
      alert('操作失敗：' + err.message);
    }
  },

  deleteArticle: async function(art) {
    if (!confirm(`確定要永久刪除文章「${art.title}」嗎？`)) return;
    try {
      const json = await AdminCore.apiPost('deleteArticle', { id: art.id });
      if (json.status === 'success') AdminCore.loadDashboard();
      else if (!AdminCore.handleAuthFailure(json.message)) alert('刪除失敗：' + json.message);
    } catch (err) {
      alert('刪除失敗：' + err.message);
    }
  },

  closeArticleModal: function() {
    document.getElementById('article-edit-modal').classList.remove('open');
  },

  // ================= 2. 常見問題 Q&A 列表與彈窗 =================

  renderFaqsTable: function() {
    const tbody = document.getElementById('faq-admin-tbody');
    if (!tbody) return;

    const kw = (document.getElementById('faq-search').value || '').trim().toLowerCase();
    const list = (AdminState.faqs || []).filter(f => {
      if (!kw) return true;
      const tagsText = Array.isArray(f.tags) ? f.tags.join(' ').toLowerCase() : '';
      return String(f.question || '').toLowerCase().includes(kw) ||
        String(f.answer || '').toLowerCase().includes(kw) ||
        String(f.category || '').toLowerCase().includes(kw) ||
        tagsText.includes(kw);
    });

    tbody.textContent = '';
    if (list.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">尚無 Q&A 項目（點擊右上角「＋ 新增 Q&A」開始建立）</td></tr>';
      return;
    }

    list.forEach(faq => {
      const tr = document.createElement('tr');
      const isUp = faq.status === '上架';

      const tdSort = document.createElement('td');
      const catPill = document.createElement('span');
      catPill.className = 'pill pill-new';
      catPill.textContent = faq.category || '批發合作';
      const sortDiv = document.createElement('div');
      sortDiv.style.cssText = 'font-size:11px; color:#64748b; margin-top:4px;';
      sortDiv.textContent = '排序 #' + (faq.sortOrder !== undefined ? faq.sortOrder : 100);
      tdSort.appendChild(catPill);
      tdSort.appendChild(sortDiv);

      const tdQa = document.createElement('td');
      const qStrong = document.createElement('strong');
      qStrong.textContent = 'Q：' + (faq.question || '');
      const aDiv = document.createElement('div');
      aDiv.style.cssText = 'font-size:12px; color:#64748b; margin-top:4px; max-width:440px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;';
      aDiv.textContent = 'A：' + (faq.answer || '');
      tdQa.appendChild(qStrong);
      tdQa.appendChild(aDiv);

      const tags = Array.isArray(faq.tags) ? faq.tags : [];
      if (tags.length > 0 || faq.relatedUrl) {
        const metaWrap = document.createElement('div');
        metaWrap.style.cssText = 'display:flex; flex-wrap:wrap; gap:4px; margin-top:4px; align-items:center;';
        tags.forEach(t => {
          const sp = document.createElement('span');
          sp.className = 'pill pill-off';
          sp.style.cssText = 'font-size:10.5px; padding:1px 6px;';
          sp.textContent = '#' + t;
          metaWrap.appendChild(sp);
        });
        if (faq.relatedUrl) {
          const relSpan = document.createElement('span');
          relSpan.style.cssText = 'font-size:10.5px; color:#2563eb; margin-left:4px;';
          relSpan.textContent = '🔗 ' + faq.relatedUrl;
          metaWrap.appendChild(relSpan);
        }
        tdQa.appendChild(metaWrap);
      }

      const tdStatus = document.createElement('td');
      const stPill = document.createElement('span');
      stPill.className = 'pill ' + (isUp ? 'pill-ok' : 'pill-off');
      stPill.textContent = faq.status || '下架';
      tdStatus.appendChild(stPill);

      const tdTime = document.createElement('td');
      tdTime.style.cssText = 'font-size:12px; color:#64748b; white-space:nowrap;';
      tdTime.textContent = faq.updatedAt || '-';

      const tdAct = document.createElement('td');
      tdAct.style.whiteSpace = 'nowrap';

      const btnEdit = document.createElement('button');
      btnEdit.className = 'btn btn-info btn-xs';
      btnEdit.textContent = '編輯';
      btnEdit.addEventListener('click', () => this.openFaqModal(faq));

      const btnToggle = document.createElement('button');
      btnToggle.className = 'btn btn-outline btn-xs';
      btnToggle.style.marginLeft = '6px';
      btnToggle.textContent = isUp ? '設為下架' : '設為上架';
      btnToggle.addEventListener('click', () => this.toggleFaq(faq.id));

      const btnDel = document.createElement('button');
      btnDel.className = 'btn btn-danger btn-xs';
      btnDel.style.marginLeft = '6px';
      btnDel.textContent = '刪除';
      btnDel.addEventListener('click', () => this.deleteFaq(faq));

      tdAct.appendChild(btnEdit);
      tdAct.appendChild(btnToggle);
      tdAct.appendChild(btnDel);

      tr.appendChild(tdSort);
      tr.appendChild(tdQa);
      tr.appendChild(tdStatus);
      tr.appendChild(tdTime);
      tr.appendChild(tdAct);
      tbody.appendChild(tr);
    });
  },

  openFaqModal: function(faq) {
    document.getElementById('faq-modal-head-title').textContent = faq
      ? `編輯常見問題 [${faq.id}]`
      : '＋ 新增常見問題 Q&A（自動產出 FAQPage 結構化資料）';

    document.getElementById('faq-inp-id').value = faq ? faq.id : '';
    this.populateCategorySelect('faq-inp-category', this.FAQ_CATEGORIES, faq ? faq.category : '', '批發合作');
    document.getElementById('faq-inp-sort').value = faq && faq.sortOrder !== undefined ? faq.sortOrder : 100;
    document.getElementById('faq-inp-status').value = faq ? (faq.status || '上架') : '上架';
    document.getElementById('faq-inp-question').value = faq ? (faq.question || '') : '';
    document.getElementById('faq-inp-answer').value = faq ? (faq.answer || '') : '';

    const relInp = document.getElementById('faq-inp-related-url');
    if (relInp) relInp.value = faq ? (faq.relatedUrl || '') : '';

    this.faqSelectedTags = (faq && Array.isArray(faq.tags))
      ? faq.tags.map(t => this.normalizeSingleTag(t)).filter(Boolean)
      : [];
    const customInp = document.getElementById('faq-tag-custom-inp');
    if (customInp) customInp.value = '';
    this.renderTagPicker('faq');

    const faqDetails = document.getElementById('faq-seo-details');
    if (faqDetails) faqDetails.open = false;

    document.getElementById('faq-edit-modal').classList.add('open');
  },

  saveFaq: async function() {
    const getVal = id => {
      const el = document.getElementById(id);
      return el ? el.value.trim() : '';
    };

    const rawRelUrl = getVal('faq-inp-related-url');
    if (rawRelUrl && !this.sanitizeRelatedUrl(rawRelUrl)) {
      return alert('相關連結格式不合法：請填寫站內路徑（如 /journal/...）或 https:// 開頭的安全網址');
    }

    const payload = {
      id: getVal('faq-inp-id'),
      category: getVal('faq-inp-category') || '批發合作',
      sortOrder: getVal('faq-inp-sort') || 100,
      status: getVal('faq-inp-status') || '上架',
      question: getVal('faq-inp-question'),
      answer: getVal('faq-inp-answer'),
      tags: this.faqSelectedTags.slice(),
      relatedUrl: this.sanitizeRelatedUrl(rawRelUrl)
    };

    if (!payload.question || !payload.answer) {
      return alert('請填寫「問題」與「回答」內容');
    }

    const btn = document.getElementById('btn-save-faq');
    btn.disabled = true;
    btn.textContent = '⏳ 儲存並同步 SEO 編轉中...';

    try {
      const json = await AdminCore.apiPost('saveFaq', payload);
      if (json.status !== 'success') {
        if (AdminCore.handleAuthFailure(json.message)) return;
        throw new Error(json.message);
      }
      const d = json.data || {};
      const rebuildTip = (d.seoRebuild && d.seoRebuild.triggered)
        ? '\n🚀 已自動通知 GitHub 重編 /faq/ 靜態頁與 FAQPage 結構化資料（約 30～60 秒上線）'
        : '';
      alert('✅ ' + (json.message || 'Q&A 已儲存！') + rebuildTip);
      this.closeFaqModal();
      AdminCore.loadDashboard();
    } catch (err) {
      alert('❌ 儲存 Q&A 失敗：' + err.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '💾 儲存 Q&A';
    }
  },

  toggleFaq: async function(id) {
    try {
      const json = await AdminCore.apiPost('toggleFaqStatus', { id });
      if (json.status === 'success') AdminCore.loadDashboard();
      else if (!AdminCore.handleAuthFailure(json.message)) alert('切換狀態失敗：' + json.message);
    } catch (err) {
      alert('操作失敗：' + err.message);
    }
  },

  deleteFaq: async function(faq) {
    if (!confirm(`確定要刪除 Q&A「${faq.question}」嗎？`)) return;
    try {
      const json = await AdminCore.apiPost('deleteFaq', { id: faq.id });
      if (json.status === 'success') AdminCore.loadDashboard();
      else if (!AdminCore.handleAuthFailure(json.message)) alert('刪除失敗：' + json.message);
    } catch (err) {
      alert('刪除失敗：' + err.message);
    }
  },

  closeFaqModal: function() {
    document.getElementById('faq-edit-modal').classList.remove('open');
  }
};
