// 檔案路徑：GitHub / js/admin/admin-modals-dom.js
/**
 * 後台共用 6 大彈窗純 DOM 建立模組（零 innerHTML，防範 XSS）
 * 職責：將原本寫死在 Meya-hq-8k4x.html 第 833～1182 行的 6 個共用彈窗抽離，
 * 100% 保留原有元素 ID、class、樣式與文字，讓現有所有模組無痛沿用。
 */
(function () {
  'use strict';

  function h(tag, attrs, children) {
    var el = document.createElement(tag);
    if (attrs) {
      var keys = Object.keys(attrs);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var v = attrs[k];
        if (v === null || v === undefined || v === false) continue;
        if (k === 'text') {
          el.textContent = String(v);
        } else if (k === 'className') {
          el.className = String(v);
        } else if (v === true) {
          el.setAttribute(k, '');
        } else {
          el.setAttribute(k, String(v));
        }
      }
    }
    if (Array.isArray(children)) {
      for (var j = 0; j < children.length; j++) {
        var c = children[j];
        if (c === null || c === undefined || c === false) continue;
        if (typeof c === 'string') {
          el.appendChild(document.createTextNode(c));
        } else {
          el.appendChild(c);
        }
      }
    }
    return el;
  }

  function makeSelect(id, options, attrs) {
    var selAttrs = Object.assign({ id: id, className: 'input-ctrl' }, attrs || {});
    var opts = [];
    for (var i = 0; i < options.length; i++) {
      var item = options[i];
      if (typeof item === 'string') {
        opts.push(h('option', { value: item, text: item }));
      } else {
        opts.push(h('option', { value: item.value, text: item.label }));
      }
    }
    return h('select', selAttrs, opts);
  }

  function makeBtn(id, cls, text, type) {
    return h('button', { type: type || null, id: id, className: cls, text: text });
  }

  function buildModal1Match() {
    return h('div', { id: 'match-modal', className: 'modal-overlay' }, [
      h('div', { className: 'modal-box gallery-modal-box' }, [
        h('div', { className: 'modal-head' }, [
          h('span', { id: 'match-modal-title', text: '形象網站圖庫對標與上架設定（零拷貝直連）' }),
          makeBtn('btn-close-modal-x', 'btn btn-icon-close', '✕')
        ]),
        h('div', { className: 'modal-body gallery-modal-body' }, [
          h('div', { className: 'modal-col' }, [
            h('div', { className: 'modal-col-head' }, [
              h('strong', { text: '1. 選擇或補傳原檔（直接連結原檔 ID）' }),
              h('div', { className: 'toolbar-group', style: 'gap:6px;' }, [
                makeBtn('btn-upload-raw-modal', 'btn btn-info btn-xs', '📤 上傳新原圖', 'button'),
                h('input', { type: 'file', id: 'inp-upload-raw-modal', accept: 'image/*', multiple: true, style: 'display:none;' }),
                makeBtn('btn-select-all-raw', 'btn btn-outline btn-xs', '全選', 'button'),
                makeBtn('btn-clear-all-raw', 'btn btn-outline btn-xs', '清空', 'button'),
                h('input', { type: 'text', id: 'raw-img-search', className: 'input-ctrl search-mini', placeholder: '篩選檔名...' })
              ])
            ]),
            h('div', { id: 'drive-raw-list', className: 'drive-list drive-list-tall', text: '載入中...' })
          ]),
          h('div', { className: 'modal-col' }, [
            h('div', { className: 'modal-col-head' }, [
              h('strong', { text: '2. 原圖高清預覽（點擊可放大 2K 檢視細節）' }),
              h('span', { id: 'selected-queue-count', className: 'pill pill-new', text: '已選 0 張' })
            ]),
            h('div', { className: 'canvas-stage', style: 'height:148px;' }, [
              h('img', {
                id: 'preview-cdn-img',
                src: '',
                alt: '',
                style: 'display:none; max-width:100%; max-height:100%; object-fit:contain; box-shadow:0 2px 10px rgba(0,0,0,0.18); background:#fff; cursor:zoom-in;'
              }),
              h('span', { id: 'preview-empty-hint', style: 'font-size:12px; color:#64748b;', text: '點選左側照片可即時預覽' })
            ]),
            h('div', { id: 'match-status-text', className: 'match-status', text: '勾選左側照片後排定主圖與順序，無需壓縮複製即可秒存上架。' }),
            h('div', { className: 'queue-section', style: 'margin-top:8px;' }, [
              h('div', { id: 'selected-queue-list', className: 'queue-list', style: 'height:108px;' }, [
                h('div', { className: 'queue-empty', style: 'padding:28px 10px;', text: '尚未勾選任何照片（第 1 張自動成為網站主圖）' })
              ])
            ]),
            h('div', {
              style: 'margin-top:10px; padding-top:10px; border-top:1px solid #e2e8f0; display:grid; grid-template-columns:repeat(2, 1fr); gap:8px 10px;'
            }, [
              h('div', null, [
                h('label', { className: 'field-label', style: 'font-size:11px; margin-bottom:3px;', text: '網站上架狀態' }),
                makeSelect('web-inp-status', [
                  { value: '上架', label: '上架（公開顯示）' },
                  { value: '下架', label: '下架（暫時隱藏）' }
                ], { className: 'input-ctrl full-width', style: 'padding:5px 8px; font-size:12px;' })
              ]),
              h('div', null, [
                h('label', { className: 'field-label', style: 'font-size:11px; margin-bottom:3px;', text: '前台排序權重（數字越小越前面）' }),
                h('input', { type: 'number', id: 'web-inp-sort', className: 'input-ctrl full-width', value: '100', style: 'padding:5px 8px; font-size:12px;' })
              ]),
              h('div', { style: 'grid-column: 1 / -1;' }, [
                h('div', { style: 'display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:4px;' }, [
                  h('label', { className: 'field-label', style: 'font-size:11px; margin:0;', text: '前台主分類定位（鎖定單一最相關主分類，定價 ≥ 2,000 自動入輕奢銀耀館）' }),
                  h('button', { type: 'button', id: 'btn-web-suggest-cat', className: 'btn btn-outline btn-xs', style: 'padding:2px 8px; font-size:11px;', text: '✨ 依品名自動建議' })
                ]),
                h('div', { id: 'web-cat-suggest-hint', style: 'display:none; font-size:11px; color:#2563eb; margin-bottom:4px;' }),
                h('div', { id: 'web-multi-cat-box', style: 'max-height:112px; overflow-y:auto; border:1px solid #cbd5e1; border-radius:6px; padding:6px 8px; background:#f8fafc; font-size:12px;' })
              ]),
              h('div', null, [
                h('label', { className: 'field-label', style: 'font-size:11px; margin-bottom:3px;', text: '前台售價（留空沿用主檔）' }),
                h('input', { type: 'number', id: 'web-inp-price', className: 'input-ctrl full-width', placeholder: '留空即抓主檔售價', style: 'padding:5px 8px; font-size:12px;' })
              ]),
              h('div', null, [
                h('label', { className: 'field-label', style: 'font-size:11px; margin-bottom:3px;', text: '前台行銷品名（留空沿用主檔）' }),
                h('input', { type: 'text', id: 'web-inp-title', className: 'input-ctrl full-width', placeholder: '留空即顯示主檔品名', style: 'padding:5px 8px; font-size:12px;' })
              ]),
              h('div', { style: 'grid-column: 1 / -1;' }, [
                h('label', { className: 'field-label', style: 'font-size:11px; margin-bottom:3px;', text: '前台商品文案說明（選填）' }),
                h('input', { type: 'text', id: 'web-inp-desc', className: 'input-ctrl full-width', placeholder: '例如：925純銀電鍍18K金・抗過敏親膚材質', style: 'padding:5px 8px; font-size:12px;' })
              ])
            ])
          ])
        ]),
        h('div', { className: 'modal-foot' }, [
          h('span', { style: 'font-size:12px; color:#64748b;', text: '⚡ 零拷貝架構：直接寫入原檔 File ID 與主分類至形象網站庫' }),
          h('div', { className: 'toolbar-group' }, [
            makeBtn('btn-cancel-modal', 'btn btn-outline', '取消'),
            h('button', { id: 'btn-upload-bind', className: 'btn btn-success', disabled: true, text: '✅ 確認寫入形象網站呈現庫' })
          ])
        ])
      ])
    ]);
  }

  function buildModal2EditProduct() {
    return h('div', { id: 'edit-product-modal', className: 'modal-overlay' }, [
      h('div', { className: 'modal-box edit-modal-box' }, [
        h('div', { className: 'modal-head' }, [
          h('span', { id: 'edit-modal-title', text: '編輯進銷存商品主檔' }),
          makeBtn('btn-close-edit-x', 'btn btn-icon-close', '✕')
        ]),
        h('div', { className: 'edit-modal-body' }, [
          h('div', { id: 'create-photo-panel', className: 'edit-photo-section', style: 'display:none;' }, [
            h('div', { className: 'modal-col-head', style: 'margin-bottom:10px;' }, [
              h('strong', { text: '📷 上傳商品原圖並同步設定形象網站（只存原檔區，零重複佔用空間）' }),
              h('span', { id: 'create-photo-count', className: 'pill pill-new', text: '待上傳 0 張' })
            ]),
            h('div', { id: 'create-photo-dropzone', className: 'create-photo-dropzone' }, [
              h('strong', { text: '📤 點擊挑選或將商品照片拖曳至此（可一次多選）' }),
              h('span', { text: '原檔自動歸檔至原檔區對應編號資料夾，並自動將 File ID 綁定至形象網站呈現庫' }),
              h('input', { type: 'file', id: 'inp-create-photos', accept: 'image/*', multiple: true, style: 'display:none;' })
            ]),
            h('div', { id: 'create-photo-queue', className: 'queue-list', style: 'height:auto; max-height:190px; margin-top:10px;' }),
            h('div', { style: 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-top:8px;' }, [
              h('label', { className: 'checkbox-label' }, [
                h('input', { type: 'checkbox', id: 'create-chk-publish', checked: true }),
                ' 圖片上傳完成後同步上架至形象網站'
              ]),
              h('span', { id: 'create-photo-status', style: 'font-size:12px; color:#2563eb; font-weight:500;' })
            ])
          ]),
          h('div', { id: 'edit-photo-shortcut', className: 'edit-photo-shortcut', style: 'display:none;' }, [
            h('div', { id: 'edit-photo-summary', style: 'font-size:13px; color:#334155;' }),
            makeBtn('btn-jump-to-match', 'btn btn-info', '🖼️ 管理網站圖庫 / 排序與上下架', 'button')
          ]),
          h('form', { id: 'edit-product-form' }, [
            h('div', { id: 'edit-fields-grid', className: 'edit-fields-grid' })
          ])
        ]),
        h('div', { className: 'modal-foot' }, [
          h('span', { id: 'edit-modal-hint', style: 'font-size:12px; color:#64748b;', text: '此表單修改寫入「進銷存資料庫 ➔ 商品主檔」' }),
          h('div', { className: 'toolbar-group' }, [
            makeBtn('btn-cancel-edit', 'btn btn-outline', '取消'),
            makeBtn('btn-save-edit', 'btn btn-success', '💾 儲存主檔變更')
          ])
        ])
      ])
    ]);
  }

  function buildModal3Article() {
    return h('div', { id: 'article-edit-modal', className: 'modal-overlay' }, [
      h('div', { className: 'modal-box edit-modal-box' }, [
        h('div', { className: 'modal-head' }, [
          h('span', { id: 'article-modal-head-title', text: '新增 / 編輯批發知識文章' }),
          makeBtn('btn-close-article-x', 'btn btn-icon-close', '✕')
        ]),
        h('div', { className: 'edit-modal-body' }, [
          h('input', { type: 'hidden', id: 'art-inp-id' }),
          h('div', { className: 'edit-fields-grid' }, [
            h('div', { className: 'edit-field-item full-span' }, [
              h('label', { text: '文章標題 *' }),
              h('input', { type: 'text', id: 'art-inp-title', className: 'input-ctrl', placeholder: '例如：925 銀飾品批發挑選指南' })
            ]),
            h('div', { className: 'edit-field-item' }, [
              h('label', { text: '文章分類 *' }),
              makeSelect('art-inp-category', ['批發選品', '開店經營', '材質知識', '飾品保養', '通路經營', '合作方案', '門市服務'])
            ]),
            h('div', { className: 'edit-field-item' }, [
              h('label', { text: '排序權重' }),
              h('input', { type: 'number', id: 'art-inp-sort', className: 'input-ctrl', value: '100' })
            ]),
            h('div', { className: 'edit-field-item' }, [
              h('label', { text: '上架狀態' }),
              makeSelect('art-inp-status', [
                { value: '上架', label: '上架（公開顯示）' },
                { value: '下架', label: '下架（草稿隱藏）' }
              ])
            ]),
            h('div', { className: 'edit-field-item full-span' }, [
              h('div', { style: 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:6px;' }, [
                h('label', { style: 'margin:0;', text: '#關鍵字標籤' }),
                h('div', { className: 'toolbar-group', style: 'gap:6px;' }, [
                  h('span', { id: 'art-tags-count', className: 'pill pill-new', text: '已選 0 個' }),
                  makeBtn('btn-art-tags-preset', 'btn btn-outline btn-xs', '全選 10 個預設', 'button'),
                  makeBtn('btn-art-tags-clear', 'btn btn-outline btn-xs', '清空', 'button')
                ])
              ]),
              h('div', { id: 'art-tags-box', style: 'display:flex; flex-wrap:wrap; gap:6px; padding:10px; border:1px solid #cbd5e1; border-radius:6px; background:#f8fafc;' }),
              h('div', { className: 'toolbar-group', style: 'gap:8px; margin-top:8px;' }, [
                h('input', { type: 'text', id: 'art-tag-custom-inp', className: 'input-ctrl flex-1', placeholder: '輸入自訂標籤（按 Enter 加入）' }),
                makeBtn('btn-art-tag-add', 'btn btn-outline btn-xs', '＋ 加入', 'button')
              ])
            ]),
            h('div', { className: 'edit-field-item full-span' }, [
              h('label', { text: '封面／分享圖（選填）' }),
              h('div', { className: 'toolbar-group', style: 'gap:8px;' }, [
                h('input', { type: 'text', id: 'art-inp-image', className: 'input-ctrl flex-1', placeholder: '留空為純文字文章；或點右側上傳圖片' }),
                makeBtn('btn-upload-article-cover', 'btn btn-info', '📤 上傳封面圖', 'button'),
                makeBtn('btn-clear-article-cover', 'btn btn-outline', '清空改純文字', 'button'),
                h('input', { type: 'file', id: 'inp-upload-article-cover', accept: 'image/*', style: 'display:none;' })
              ]),
              h('span', { id: 'art-upload-status', style: 'font-size:12px; color:#2563eb; margin-top:4px;' }),
              h('div', { id: 'art-cover-preview-box', style: 'display:none; margin-top:8px; align-items:center; gap:10px;' }, [
                h('img', { id: 'art-cover-preview-img', src: '', alt: '封面預覽', style: 'height:84px; border-radius:6px; border:1px solid #cbd5e1; object-fit:cover;' }),
                h('span', { style: 'font-size:12px; color:#64748b;', text: '已設定封面圖' })
              ])
            ]),
            h('div', { className: 'edit-field-item full-span' }, [
              h('label', { text: '列表摘要（選填）' }),
              h('input', { type: 'text', id: 'art-inp-summary', className: 'input-ctrl', placeholder: '留空自動擷取內文前 80 字' })
            ]),
            h('div', { className: 'edit-field-item full-span' }, [
              h('label', { text: '文章完整內文 *' }),
              h('textarea', { id: 'art-inp-content', className: 'input-ctrl', rows: '10', style: 'resize:vertical; line-height:1.7;' })
            ]),
            h('div', { className: 'edit-field-item full-span' }, [
              h('details', { id: 'art-seo-details', style: 'border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; background:#f8fafc;' }, [
                h('summary', { style: 'cursor:pointer; font-weight:600; font-size:13px; color:#334155;', text: '▸ 進階 SEO 設定（選填）' }),
                h('div', { className: 'edit-fields-grid', style: 'margin-top:12px;' }, [
                  h('div', { className: 'edit-field-item' }, [h('label', { text: '網址代稱 (slug)' }), h('input', { type: 'text', id: 'art-inp-slug', className: 'input-ctrl' })]),
                  h('div', { className: 'edit-field-item' }, [h('label', { text: '主關鍵字' }), h('input', { type: 'text', id: 'art-inp-focus-kw', className: 'input-ctrl' })]),
                  h('div', { className: 'edit-field-item' }, [h('label', { text: '作者名稱' }), h('input', { type: 'text', id: 'art-inp-author', className: 'input-ctrl', value: 'MEYA 選品團隊' })]),
                  h('div', { className: 'edit-field-item' }, [h('label', { text: 'robots' }), makeSelect('art-inp-robots', ['index,follow', 'noindex,follow', 'noindex,nofollow'])]),
                  h('div', { className: 'edit-field-item full-span' }, [h('label', { text: 'SEO 標題' }), h('input', { type: 'text', id: 'art-inp-seo-title', className: 'input-ctrl' })]),
                  h('div', { className: 'edit-field-item full-span' }, [h('label', { text: 'Meta 描述' }), h('input', { type: 'text', id: 'art-inp-seo-desc', className: 'input-ctrl' })]),
                  h('div', { className: 'edit-field-item full-span' }, [h('label', { text: '圖片 alt' }), h('input', { type: 'text', id: 'art-inp-img-alt', className: 'input-ctrl' })])
                ])
              ])
            ])
          ])
        ]),
        h('div', { className: 'modal-foot' }, [
          h('span', { style: 'font-size:12px; color:#64748b;', text: '儲存後將自動同步寫入並重編靜態 SEO 頁' }),
          h('div', { className: 'toolbar-group' }, [
            makeBtn('btn-cancel-article', 'btn btn-outline', '取消'),
            makeBtn('btn-save-article', 'btn btn-success', '💾 儲存文章')
          ])
        ])
      ])
    ]);
  }

  function buildModal4Faq() {
    return h('div', { id: 'faq-edit-modal', className: 'modal-overlay' }, [
      h('div', { className: 'modal-box edit-modal-box' }, [
        h('div', { className: 'modal-head' }, [
          h('span', { id: 'faq-modal-head-title', text: '新增 / 編輯常見問題 Q&A' }),
          makeBtn('btn-close-faq-x', 'btn btn-icon-close', '✕')
        ]),
        h('div', { className: 'edit-modal-body' }, [
          h('input', { type: 'hidden', id: 'faq-inp-id' }),
          h('div', { className: 'edit-fields-grid' }, [
            h('div', { className: 'edit-field-item' }, [
              h('label', { text: '問題分類 *' }),
              makeSelect('faq-inp-category', ['批發合作', '商品與材質', '出貨與門市'])
            ]),
            h('div', { className: 'edit-field-item' }, [h('label', { text: '排序權重' }), h('input', { type: 'number', id: 'faq-inp-sort', className: 'input-ctrl', value: '100' })]),
            h('div', { className: 'edit-field-item' }, [h('label', { text: '上架狀態' }), makeSelect('faq-inp-status', ['上架', '下架'])]),
            h('div', { className: 'edit-field-item full-span' }, [h('label', { text: '常見問題 (Q) *' }), h('input', { type: 'text', id: 'faq-inp-question', className: 'input-ctrl' })]),
            h('div', { className: 'edit-field-item full-span' }, [h('label', { text: '詳細回答 (A) *' }), h('textarea', { id: 'faq-inp-answer', className: 'input-ctrl', rows: '6', style: 'resize:vertical; line-height:1.7;' })]),
            h('div', { className: 'edit-field-item full-span' }, [
              h('div', { style: 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; margin-bottom:6px;' }, [
                h('label', { style: 'margin:0;', text: '#關鍵字標籤' }),
                h('div', { className: 'toolbar-group', style: 'gap:6px;' }, [
                  h('span', { id: 'faq-tags-count', className: 'pill pill-new', text: '已選 0 個' }),
                  makeBtn('btn-faq-tags-preset', 'btn btn-outline btn-xs', '全選 10 個預設', 'button'),
                  makeBtn('btn-faq-tags-clear', 'btn btn-outline btn-xs', '清空', 'button')
                ])
              ]),
              h('div', { id: 'faq-tags-box', style: 'display:flex; flex-wrap:wrap; gap:6px; padding:10px; border:1px solid #cbd5e1; border-radius:6px; background:#f8fafc;' }),
              h('div', { className: 'toolbar-group', style: 'gap:8px; margin-top:8px;' }, [
                h('input', { type: 'text', id: 'faq-tag-custom-inp', className: 'input-ctrl flex-1', placeholder: '輸入自訂標籤（按 Enter 加入）' }),
                makeBtn('btn-faq-tag-add', 'btn btn-outline btn-xs', '＋ 加入', 'button')
              ])
            ]),
            h('div', { className: 'edit-field-item full-span' }, [
              h('details', { id: 'faq-seo-details', style: 'border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; background:#f8fafc;' }, [
                h('summary', { style: 'cursor:pointer; font-weight:600; font-size:13px; color:#334155;', text: '▸ 進階站內導流設定（選填）' }),
                h('div', { className: 'edit-fields-grid', style: 'margin-top:12px;' }, [
                  h('div', { className: 'edit-field-item full-span' }, [h('label', { text: '相關連結' }), h('input', { type: 'text', id: 'faq-inp-related-url', className: 'input-ctrl' })])
                ])
              ])
            ])
          ])
        ]),
        h('div', { className: 'modal-foot' }, [
          h('span', { style: 'font-size:12px; color:#64748b;', text: '儲存後自動重編 /faq/ 靜態頁' }),
          h('div', { className: 'toolbar-group' }, [
            makeBtn('btn-cancel-faq', 'btn btn-outline', '取消'),
            makeBtn('btn-save-faq', 'btn btn-success', '💾 儲存 Q&A')
          ])
        ])
      ])
    ]);
  }

  function buildModal5QuickCat() {
    return h('div', { id: 'quick-cat-modal', className: 'modal-overlay' }, [
      h('div', { className: 'modal-box', style: 'max-width:580px;' }, [
        h('div', { className: 'modal-head' }, [
          h('span', { id: 'quick-cat-title', text: '🏷️ 設定官網單一主分類與排序定位' }),
          makeBtn('btn-close-qcat-x', 'btn btn-icon-close', '✕')
        ]),
        h('div', { className: 'edit-modal-body', style: 'padding:20px;' }, [
          h('div', { className: 'edit-fields-grid' }, [
            h('div', { className: 'edit-field-item full-span' }, [
              h('div', { style: 'display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;' }, [
                h('label', { style: 'margin:0;', text: '官網主分類（鎖定單一最相關類別）' }),
                makeBtn('btn-qcat-suggest', 'btn btn-outline btn-xs', '✨ 依品名自動建議', 'button')
              ]),
              h('div', { id: 'quick-cat-suggest-hint', style: 'display:none; font-size:12px; color:#2563eb; margin-bottom:6px;' }),
              h('div', { id: 'quick-multi-cat-box', style: 'max-height:240px; overflow-y:auto; border:1px solid #cbd5e1; border-radius:6px; padding:10px; background:#f8fafc; font-size:13px;' })
            ]),
            h('div', { className: 'edit-field-item full-span' }, [
              h('label', { text: '前台排序權重（1～12 會進入首頁精選輪播）' }),
              h('input', { type: 'number', id: 'quick-cat-sort', className: 'input-ctrl', value: '100' })
            ])
          ])
        ]),
        h('div', { className: 'modal-foot' }, [
          h('span', { style: 'font-size:12px; color:#64748b;', text: '同步寫入形象網站庫，不影響進銷存主檔' }),
          h('div', { className: 'toolbar-group' }, [
            makeBtn('btn-cancel-qcat', 'btn btn-outline', '取消'),
            makeBtn('btn-save-qcat', 'btn btn-success', '💾 儲存主分類定位')
          ])
        ])
      ])
    ]);
  }

  function buildModal6AutoBind() {
    return h('div', { id: 'auto-bind-modal', className: 'modal-overlay' }, [
      h('div', { className: 'modal-box', style: 'max-width:680px;' }, [
        h('div', { className: 'modal-head' }, [
          h('span', { text: '🤖 安全批量自動抓圖歸檔上架（防誤上架安全檢查）' }),
          makeBtn('btn-close-autobind-x', 'btn btn-icon-close', '✕')
        ]),
        h('div', { className: 'edit-modal-body', style: 'padding:20px;' }, [
          h('div', {
            style: 'background:#fef2f2; border:1px solid #fecaca; color:#991b1b; padding:12px 14px; border-radius:6px; font-size:13px; line-height:1.7; margin-bottom:14px;'
          }, [
            h('strong', { text: '⚠️ 安全警示與嚴格範圍鎖定：' }),
            h('br'),
            '僅抓取「從未上架官網」且「尚無任何已綁定圖片」之商品；曾下架或已上架商品前後端雙重排除。'
          ]),
          h('div', { style: 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:10px;' }, [
            h('div', { id: 'auto-bind-summary', style: 'font-size:13px; color:#334155;' }),
            h('div', { className: 'toolbar-group', style: 'gap:6px;' }, [
              h('span', { id: 'auto-bind-selected-count', className: 'pill pill-ok', text: '已勾選 0 件' }),
              makeBtn('btn-autobind-select-all', 'btn btn-outline btn-xs', '✅ 全選', 'button'),
              makeBtn('btn-autobind-clear-all', 'btn btn-outline btn-xs', '⬜ 全部取消', 'button')
            ])
          ]),
          h('div', { id: 'auto-bind-preview-list', style: 'max-height:240px; overflow-y:auto; border:1px solid #e2e8f0; border-radius:6px; padding:10px; background:#f8fafc; font-size:12.5px;' }),
          h('div', { id: 'auto-bind-progress-box', style: 'display:none; margin-top:12px; padding:10px 12px; border-radius:6px; background:#eff6ff; border:1px solid #bfdbfe; color:#1e40af; font-size:13px;' })
        ]),
        h('div', { className: 'modal-foot' }, [
          h('span', { style: 'font-size:12px; color:#64748b;', text: '每批自動分組處理 5 件，避免連線逾時' }),
          h('div', { className: 'toolbar-group' }, [
            makeBtn('btn-cancel-autobind', 'btn btn-outline', '關閉'),
            makeBtn('btn-confirm-autobind', 'btn btn-danger', '⚠️ 確認勾選項目，開始批量自動歸檔上架')
          ])
        ])
      ])
    ]);
  }

  function ensureAll() {
    var root = document.getElementById('admin-modals-root') || document.body;
    var items = [
      { id: 'match-modal', build: buildModal1Match },
      { id: 'edit-product-modal', build: buildModal2EditProduct },
      { id: 'article-edit-modal', build: buildModal3Article },
      { id: 'faq-edit-modal', build: buildModal4Faq },
      { id: 'quick-cat-modal', build: buildModal5QuickCat },
      { id: 'auto-bind-modal', build: buildModal6AutoBind }
    ];
    for (var i = 0; i < items.length; i++) {
      if (!document.getElementById(items[i].id)) {
        root.appendChild(items[i].build());
      }
    }
  }

  window.AdminModalsDom = { ensureAll: ensureAll };
  ensureAll();
})();
