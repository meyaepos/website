// =========================================================================
// AdminContent — 模組拆分檔 Part 2/2 (admin-content-p2.js)
// 載入順序無關：自動合併至 window.AdminContent
// =========================================================================
window.AdminContent = Object.assign(window.AdminContent || {}, {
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
});
