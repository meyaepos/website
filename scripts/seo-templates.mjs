/**
 * 檔案路徑：/scripts/seo-templates.mjs
 * is Meya 全自動靜態 SEO 頁面模板與共用排版模組（搭配 scripts/build-seo.mjs）
 * 功能：
 *   1. 提供批發知識文、Q&A、標籤彙整頁共用 HTML 外框（含與首頁／商品頁一致的頂部跑馬燈）
 *   2. 內建跑馬燈平滑捲動腳本（優先同步站內公開快取公告，無快取時使用建置當下最新公告，滑鼠移入暫停）
 *   3. 嚴格資安防 XSS：所有動態文字均經 escapeHtml 跳脫，DOM 更新僅使用 textContent，零 innerHTML
 */

export const SEO_PAGE_STYLE = `
  .seo-main { max-width: 1120px; margin: 0 auto; padding: 36px 24px 72px; color: #333333; }
  .seo-main-narrow { max-width: 860px; }
  .seo-cat-pills { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 28px; }
  .seo-pill { display: inline-flex; align-items: center; padding: 7px 15px; border-radius: 999px; font-size: 13px; border: 1px solid #ddd6cc; color: #555555; background: #ffffff; text-decoration: none; transition: all 0.2s ease; cursor: pointer; }
  .seo-pill:hover, .seo-pill.active { background: #333333; color: #ffffff; border-color: #333333; }
  .seo-article-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 24px; }
  .seo-article-card { display: flex; flex-direction: column; background: #ffffff; border: 1px solid #ece7e0; border-radius: 6px; overflow: hidden; text-decoration: none; color: inherit; transition: transform 0.2s ease, box-shadow 0.2s ease; }
  .seo-article-card:hover { transform: translateY(-2px); box-shadow: 0 10px 26px rgba(0,0,0,0.06); }
  .seo-card-cover { width: 100%; aspect-ratio: 16 / 10; object-fit: cover; background: #f5f2ed; display: block; }
  .seo-card-body { padding: 22px; display: flex; flex-direction: column; flex: 1; }
  .seo-card-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; font-size: 12px; color: #8b7355; }
  .seo-card-cat { background: #f6f2eb; color: #7a6246; padding: 3px 10px; border-radius: 999px; font-weight: 500; }
  .seo-card-title { font-size: 18px; font-weight: 600; line-height: 1.48; margin: 0 0 10px; color: #222222; }
  .seo-card-desc { font-size: 14px; line-height: 1.7; color: #666666; margin: 0 0 16px; flex: 1; }
  .seo-card-more { font-size: 13px; font-weight: 500; color: #333333; letter-spacing: 0.04em; }
  .seo-article-header { border-bottom: 1px solid #ece7e0; padding-bottom: 22px; margin-bottom: 28px; }
  .seo-article-header h1 { font-size: clamp(24px, 3.6vw, 32px); line-height: 1.4; font-weight: 600; color: #222222; margin: 12px 0 14px; }
  .seo-article-meta { display: flex; flex-wrap: wrap; gap: 14px; font-size: 13px; color: #777777; align-items: center; }
  .seo-article-hero { width: 100%; max-height: 460px; object-fit: cover; border-radius: 6px; margin-bottom: 28px; display: block; }
  .seo-article-body { font-size: 16px; line-height: 1.95; color: #333333; }
  .seo-article-body h2 { font-size: 21px; font-weight: 600; color: #222222; margin: 34px 0 14px; padding-left: 12px; border-left: 3px solid #8b7355; line-height: 1.45; }
  .seo-article-body h3 { font-size: 18px; font-weight: 600; color: #333333; margin: 24px 0 10px; }
  .seo-article-body p { margin: 0 0 16px; }
  .seo-table-wrap { overflow-x: auto; margin: 22px 0; border: 1px solid #e7e1d8; border-radius: 6px; }
  .seo-table { width: 100%; border-collapse: collapse; font-size: 14.5px; background: #ffffff; }
  .seo-table th, .seo-table td { padding: 12px 15px; border-bottom: 1px solid #eee9e2; text-align: left; }
  .seo-table th { background: #f8f5f0; color: #333333; font-weight: 600; white-space: nowrap; }
  .seo-table tr:last-child td { border-bottom: none; }
  .seo-tags-section { margin-top: 36px; padding-top: 22px; border-top: 1px solid #ece7e0; }
  .seo-tags-label { font-size: 13px; color: #777777; margin-bottom: 10px; }
  .seo-tag-list { display: flex; flex-wrap: wrap; gap: 8px; }
  .seo-tag-chip { display: inline-block; padding: 5px 12px; border-radius: 999px; background: #f6f3ee; color: #5c4b37; font-size: 13px; text-decoration: none; border: 1px solid #e7dfd4; transition: all 0.2s ease; }
  .seo-tag-chip:hover { background: #333333; color: #ffffff; border-color: #333333; }
  .seo-cta-box { margin-top: 34px; padding: 26px 24px; background: #f8f5f0; border: 1px solid #e7dfd4; border-radius: 8px; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; }
  .seo-cta-box strong { display: block; font-size: 17px; color: #222222; margin-bottom: 4px; }
  .seo-cta-box p { margin: 0; font-size: 14px; color: #666666; }
  .seo-cta-btn { display: inline-flex; align-items: center; gap: 6px; padding: 11px 22px; border-radius: 4px; background: #222222; color: #ffffff; text-decoration: none; font-size: 14px; font-weight: 500; white-space: nowrap; }
  .seo-cta-btn:hover { background: #444444; }
  .seo-section-title { font-size: 20px; font-weight: 600; color: #222222; margin: 44px 0 18px; padding-bottom: 10px; border-bottom: 1px solid #ece7e0; }
  .seo-faq-list { display: flex; flex-direction: column; gap: 12px; }
  .seo-faq-item { border: 1px solid #e8e2d9; border-radius: 6px; background: #ffffff; overflow: hidden; }
  .seo-faq-item.is-hidden { display: none; }
  .seo-faq-q-btn { width: 100%; background: none; border: none; padding: 18px 20px; display: flex; align-items: center; justify-content: space-between; gap: 14px; text-align: left; cursor: pointer; }
  .seo-faq-q-left { display: flex; flex-direction: column; gap: 6px; }
  .seo-faq-q-cat { display: inline-block; width: fit-content; font-size: 11.5px; color: #7a6246; background: #f6f2eb; padding: 2px 9px; border-radius: 999px; }
  .seo-faq-q-btn h3 { margin: 0; font-size: 16px; font-weight: 600; color: #222222; line-height: 1.5; }
  .seo-faq-icon { font-size: 20px; color: #8b7355; flex-shrink: 0; transition: transform 0.2s ease; }
  .seo-faq-item.is-open .seo-faq-icon { transform: rotate(45deg); }
  .seo-faq-a-panel { display: none; padding: 0 20px 20px; border-top: 1px solid #f2ede6; }
  .seo-faq-item.is-open .seo-faq-a-panel { display: block; }
  .seo-faq-a-panel p { margin: 14px 0 0; font-size: 15px; line-height: 1.85; color: #4a4a4a; }
  .seo-faq-extra { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 14px; }
  .seo-rel-link { font-size: 13px; color: #7a6246; text-decoration: underline; margin-left: auto; }
  .seo-prod-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 18px; }
  .seo-prod-card { display: block; text-decoration: none; color: inherit; background: #ffffff; border: 1px solid #ece7e0; border-radius: 6px; overflow: hidden; }
  .seo-prod-card img { width: 100%; aspect-ratio: 3 / 4; object-fit: cover; display: block; background: #f6f3ee; }
  .seo-prod-info { padding: 12px; }
  .seo-prod-name { font-size: 13.5px; color: #222222; line-height: 1.45; margin-bottom: 4px; }
  .seo-prod-price { font-size: 13px; color: #7a6246; font-weight: 500; }
  .seo-empty { text-align: center; padding: 48px 16px; color: #777777; font-size: 14.5px; background: #faf8f5; border-radius: 6px; }
  @media (max-width: 640px) {
    .seo-main { padding: 24px 16px 56px; }
    .seo-article-body { font-size: 15.5px; }
    .seo-faq-q-btn { padding: 15px 16px; }
    .seo-faq-a-panel { padding: 0 16px 16px; }
  }
`;

// 與 site-common.js MarqueeRunner 完全一致的無縫跑馬燈與導覽列捲動腳本（純 DOM textContent，零外部請求）
const SEO_MARQUEE_SCRIPT = `
(function(){
  var mainEl = document.getElementById('marquee-content');
  var cloneEl = document.getElementById('marquee-content-clone');
  var bar = document.querySelector('.announcement-bar');
  if (mainEl) {
    try {
      var cachedRaw = localStorage.getItem('MEYA_PUBLIC_WEBSITE_CACHE_V2');
      if (cachedRaw) {
        var cached = JSON.parse(cachedRaw);
        var list = cached && cached.data && Array.isArray(cached.data.announcements)
          ? cached.data.announcements.map(function(s){ return String(s || '').trim(); }).filter(Boolean)
          : [];
        if (list.length > 0) mainEl.textContent = list.join('　　✦　　');
      }
    } catch (e) {}
    var container = mainEl.parentElement;
    if (cloneEl) cloneEl.style.display = 'none';
    if (container) {
      container.style.display = 'block';
      container.style.width = '100%';
      container.style.overflow = 'hidden';
      mainEl.style.display = 'inline-block';
      mainEl.style.whiteSpace = 'nowrap';
      mainEl.style.animation = 'none';
      var paused = false;
      var speedPxPerSec = 72;
      var x = container.clientWidth || window.innerWidth;
      var lastTime = 0;
      mainEl.style.transform = 'translate3d(' + x + 'px, 0, 0)';
      if (bar) {
        bar.addEventListener('mouseenter', function(){ paused = true; });
        bar.addEventListener('mouseleave', function(){ paused = false; });
      }
      function step(now) {
        if (!lastTime) lastTime = now;
        var dt = Math.min((now - lastTime) / 1000, 0.05);
        lastTime = now;
        if (!paused) {
          x -= speedPxPerSec * dt;
          var textWidth = mainEl.offsetWidth || 200;
          var containerWidth = container.clientWidth || window.innerWidth;
          if (x < -textWidth) x = containerWidth;
          mainEl.style.transform = 'translate3d(' + x + 'px, 0, 0)';
        }
        requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    }
  }
  var header = document.getElementById('site-header');
  if (header) {
    window.addEventListener('scroll', function(){
      header.classList.toggle('scrolled', window.scrollY > 12);
    }, { passive: true });
  }
})();
`;

export function renderArticleBodyHtml(rawContent, { escapeHtml }) {
  const lines = String(rawContent || '').replace(/\r\n/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i++;
      continue;
    }

    // Markdown 表格偵測（例如第 4 篇材質比較表、第 9 篇合作比較表）
    if (line.startsWith('|') && line.endsWith('|') && i + 1 < lines.length) {
      const nextLine = lines[i + 1].trim();
      if (/^\|[\s\-:|]+\|$/.test(nextLine)) {
        const parseCells = rowStr => rowStr.slice(1, -1).split('|').map(c => c.trim());
        const headers = parseCells(line);
        const bodyRows = [];
        i += 2;
        while (i < lines.length) {
          const rLine = lines[i].trim();
          if (!rLine.startsWith('|') || !rLine.endsWith('|')) break;
          bodyRows.push(parseCells(rLine));
          i++;
        }

        const theadHtml = `<thead><tr>${headers.map(h => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>`;
        const tbodyHtml = `<tbody>${bodyRows.map(cols =>
          `<tr>${cols.map(c => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`
        ).join('')}</tbody>`;
        blocks.push(`<div class="seo-table-wrap"><table class="seo-table">${theadHtml}${tbodyHtml}</table></div>`);
        continue;
      }
    }

    // H3 / H2 標題
    if (line.startsWith('### ')) {
      blocks.push(`<h3>${escapeHtml(line.slice(4).trim())}</h3>`);
      i++;
      continue;
    }
    if (line.startsWith('## ')) {
      blocks.push(`<h2>${escapeHtml(line.slice(3).trim())}</h2>`);
      i++;
      continue;
    }

    // 一般段落（逐行完整保留原文與步驟分段）
    blocks.push(`<p>${escapeHtml(line)}</p>`);
    i++;
  }

  return blocks.join('\n');
}

export function createSeoRenderer(ctx) {
  const {
    ASSET_VER,
    OFFICIAL_LINE_URL,
    ARTICLE_CATEGORIES,
    escapeHtml,
    safeJsonLd,
    siteHref,
    absUrl,
    sanitizeImageUrl,
    toSitemapDate
  } = ctx;

  function renderLayoutHtml({
    title,
    description,
    canonicalPath,
    robots = 'index,follow',
    ogType = 'website',
    ogImage = '',
    articleMeta = null,
    schemas = [],
    activeNav = 'journal',
    bannerEn = 'JOURNAL',
    bannerTitle = '',
    breadcrumbs = [],
    bodyHtml = '',
    narrow = false,
    extraScript = '',
    freeShippingText = '',
    marqueeText = '歡迎蒞臨 is Meya 官方形象網站'
  }) {
    const canonicalUrl = absUrl(canonicalPath);
    const finalOgImage = sanitizeImageUrl(ogImage, 1200) || absUrl('/assets/images/logo.png');
    const finalMarqueeText = String(marqueeText || '').trim() || '歡迎蒞臨 is Meya 官方形象網站';

    const articleOgLines = articleMeta
      ? [
          articleMeta.publishedIso ? `<meta property="article:published_time" content="${escapeHtml(articleMeta.publishedIso)}">` : '',
          articleMeta.modifiedIso ? `<meta property="article:modified_time" content="${escapeHtml(articleMeta.modifiedIso)}">` : '',
          ...(articleMeta.tags || []).map(t => `<meta property="article:tag" content="${escapeHtml(t)}">`)
        ].filter(Boolean).join('\n  ')
      : '';

    const schemaBlocks = schemas
      .map(sc => `<script type="application/ld+json">\n${safeJsonLd(sc)}\n  </script>`)
      .join('\n  ');

    const bcHtml = breadcrumbs
      .map((b, idx) => {
        const isLast = idx === breadcrumbs.length - 1;
        if (isLast || !b.path) return `<span>${escapeHtml(b.name)}</span>`;
        return `<a href="${escapeHtml(siteHref(b.path))}">${escapeHtml(b.name)}</a><span class="bc-sep">/</span>`;
      })
      .join('');

    const navHomeNew = siteHref('/index.html?section=catalog');
    const navProducts = siteHref('/products.html');
    const navJournal = siteHref('/journal/');
    const navFaq = siteHref('/faq/');

    return `<!DOCTYPE html>
<html lang="zh-TW">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <meta name="robots" content="${escapeHtml(robots)}">
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">
  <meta property="og:type" content="${escapeHtml(ogType)}">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:image" content="${escapeHtml(finalOgImage)}">
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}">
  <meta property="og:locale" content="zh_TW">
  ${articleOgLines}
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Alex+Brush&family=Cormorant+Garamond:wght@400;500;600&family=Noto+Sans+TC:wght@300;400;500;700&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="${escapeHtml(siteHref('/css/variables.css'))}?v=${ASSET_VER}">
  <link rel="stylesheet" href="${escapeHtml(siteHref('/css/style.css'))}?v=${ASSET_VER}">
  <style>${SEO_PAGE_STYLE}</style>
  ${schemaBlocks}
</head>
<body class="cart-disabled">
  <div class="announcement-bar">
    <div class="marquee-container">
      <div class="marquee-content" id="marquee-content">${escapeHtml(finalMarqueeText)}</div>
      <div class="marquee-content" id="marquee-content-clone" aria-hidden="true"></div>
    </div>
  </div>

  <header class="site-header" id="site-header">
    <div class="header-container">
      <a href="${escapeHtml(siteHref('/'))}" class="site-logo" aria-label="返回 is Meya 首頁">
        <img src="${escapeHtml(siteHref('/assets/images/logo.png'))}" alt="Meya" class="logo-img" onerror="this.style.display='none'; this.nextElementSibling.style.display='inline-block';">
        <span class="logo-script">Meya</span>
      </a>

      <nav class="site-nav" aria-label="主選單">
        <a href="${escapeHtml(navHomeNew)}" class="nav-link"><span class="nav-zh">新品上市</span><span class="nav-en">NEW IN</span></a>
        <a href="${escapeHtml(navProducts)}" class="nav-link"><span class="nav-zh">所有商品</span><span class="nav-en">SHOP ALL</span></a>
        <a href="${escapeHtml(navJournal)}" class="nav-link${activeNav === 'journal' ? ' active' : ''}"><span class="nav-zh">批發知識文章</span><span class="nav-en">JOURNAL</span></a>
        <a href="${escapeHtml(navFaq)}" class="nav-link${activeNav === 'faq' ? ' active' : ''}"><span class="nav-zh">Q&amp;A</span><span class="nav-en">F.A.Q</span></a>
        <a href="#contact" class="nav-link"><span class="nav-zh">聯絡我們</span><span class="nav-en">CONTACT</span></a>
      </nav>

      <div class="header-actions">
        <a href="${escapeHtml(navProducts)}" class="icon-btn" title="瀏覽所有商品" aria-label="瀏覽所有商品">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"></circle><line x1="20" y1="20" x2="16.65" y2="16.65"></line></svg>
        </a>
        <a href="#contact" class="icon-btn" title="門市與聯絡資訊" aria-label="門市與聯絡資訊">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>
        </a>
      </div>
    </div>

    <nav class="mobile-nav" aria-label="行動裝置選單">
      <a href="${escapeHtml(navHomeNew)}" class="mobile-nav-link"><span class="nav-zh">新品上市</span><span class="nav-en">NEW IN</span></a>
      <a href="${escapeHtml(navProducts)}" class="mobile-nav-link"><span class="nav-zh">所有商品</span><span class="nav-en">SHOP ALL</span></a>
      <a href="${escapeHtml(navJournal)}" class="mobile-nav-link${activeNav === 'journal' ? ' active' : ''}"><span class="nav-zh">批發知識文章</span><span class="nav-en">JOURNAL</span></a>
      <a href="${escapeHtml(navFaq)}" class="mobile-nav-link${activeNav === 'faq' ? ' active' : ''}"><span class="nav-zh">Q&amp;A</span><span class="nav-en">F.A.Q</span></a>
      <a href="#contact" class="mobile-nav-link"><span class="nav-zh">聯絡我們</span><span class="nav-en">CONTACT</span></a>
    </nav>
  </header>

  <section class="page-banner" aria-label="頁面位置">
    <div class="page-banner-inner">
      <div class="page-banner-title-group">
        <span class="page-banner-en">${escapeHtml(bannerEn)}</span>
        ${bannerTitle ? `<h1>${escapeHtml(bannerTitle)}</h1>` : ''}
      </div>
      <nav class="breadcrumb" aria-label="麵包屑導覽">${bcHtml}</nav>
    </div>
  </section>

  <main class="seo-main${narrow ? ' seo-main-narrow' : ''}">
    ${bodyHtml}
  </main>

  <footer id="contact" class="site-footer">
    <div class="footer-top">
      <a href="${escapeHtml(siteHref('/'))}" class="footer-logo" aria-label="回到首頁">
        <img src="${escapeHtml(siteHref('/assets/images/logo.png'))}" alt="Meya" class="footer-logo-img" onerror="this.style.display='none'; this.nextElementSibling.style.display='inline-block';">
        <span class="logo-script footer-script">Meya</span>
      </a>

      <div class="footer-nav">
        <a href="${escapeHtml(navHomeNew)}">新品上市</a><span class="divider">|</span>
        <a href="${escapeHtml(navProducts)}">所有商品</a><span class="divider">|</span>
        <a href="${escapeHtml(navJournal)}">批發知識文章</a><span class="divider">|</span>
        <a href="${escapeHtml(navFaq)}">Q&amp;A</a><span class="divider">|</span>
        <a href="#contact">聯絡我們</a>
      </div>

      <div class="footer-social">
        <a href="https://www.facebook.com/profile.php?id=61586086650529" target="_blank" rel="noopener noreferrer" aria-label="Facebook" title="Facebook">
          <svg viewBox="0 0 24 24" fill="currentColor"><path d="M14 13.5h2.5l1-4H14v-2c0-1.03 0-2 2-2h1.5V2.14c-.326-.043-1.557-.14-2.857-.14C11.928 2 10 3.657 10 6.7v2.8H7v4h3V22h4v-8.5z"/></svg>
        </a>
        <a href="https://www.instagram.com/meya__official/" target="_blank" rel="noopener noreferrer" aria-label="Instagram" title="Instagram">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="5" ry="5"></rect><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"></path><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"></line></svg>
        </a>
        <a href="${OFFICIAL_LINE_URL}" target="_blank" rel="noopener noreferrer" aria-label="LINE 官方帳號" title="LINE 官方帳號">
          <svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" clip-rule="evenodd"><path d="M19.365 9.863c.349 0 .63.285.63.631 0 .345-.281.63-.63.63H17.61v1.125h1.755c.349 0 .63.283.63.63 0 .344-.281.629-.63.629h-2.386c-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63h2.386c.346 0 .627.285.627.63 0 .349-.281.63-.63.63H17.61v1.125h1.755zm-3.855 3.016c0 .27-.174.51-.432.596-.064.021-.133.031-.199.031-.211 0-.391-.09-.51-.25l-2.443-3.317v2.94c0 .344-.279.629-.631.629-.346 0-.626-.285-.626-.629V8.108c0-.27.173-.51.43-.595.06-.023.136-.033.194-.033.195 0 .375.104.495.254l2.462 3.33V8.108c0-.345.282-.63.63-.63.345 0 .63.285.63.63v4.771zm-5.741 0c0 .344-.282.629-.631.629-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63.346 0 .628.285.628.63v4.771zm-2.466.629H4.917c-.345 0-.63-.285-.63-.629V8.108c0-.345.285-.63.63-.63.348 0 .63.285.63.63v4.141h1.756c.348 0 .629.283.629.63 0 .344-.282.629-.629.629M24 10.314C24 4.943 18.615.572 12 .572S0 4.943 0 10.314c0 4.811 4.27 8.842 10.035 9.608.391.082.923.258 1.058.59.12.301.079.766.038 1.08l-.164 1.02c-.045.301-.24 1.186 1.049.645 1.291-.539 6.916-4.078 9.436-6.975C23.176 14.393 24 12.458 24 10.314"/></svg>
        </a>
      </div>
    </div>

    <div class="footer-info-grid">
      <div class="footer-contact">
        <div class="cs-label">CUSTOMER SERVICE</div>
        <a href="tel:0422589779" class="cs-phone">04-2258-9779</a>
        <div class="cs-list">
          <p><span>E-mail</span><span class="pipe">|</span><a href="mailto:meyalady1@gmail.com">meyalady1@gmail.com</a></p>
          <p><span>Address</span><span class="pipe">|</span>台中市南屯區大墩12街642號</p>
          <p>MON.-SUN. 09:00 - 18:00</p>
        </div>
        <div class="cs-company">
          <p><span>統編</span><span class="pipe">|</span>93428866</p>
          <p>韓王朝精品服飾</p>
          ${freeShippingText ? `<p class="cs-shipping">${escapeHtml(freeShippingText)}</p>` : ''}
        </div>
      </div>

      <div class="footer-map">
        <div class="map-frame-wrap">
          <a href="https://maps.app.goo.gl/72mxX2nRsWgNAhMPA" target="_blank" rel="noopener noreferrer" class="map-open-badge">在 Google 地圖中開啟 ↗</a>
          <iframe title="is Meya 門市位置地圖" tabindex="-1" src="https://maps.google.com/maps?q=%E9%87%91%E7%8E%89%E5%90%8D%E5%AA%9B%20%E5%8F%B0%E4%B8%AD%E5%B8%82%E5%8D%97%E5%B1%AF%E5%8D%80%E5%A4%A7%E5%A2%A9%E5%8D%81%E4%BA%8C%E8%A1%97642%E8%99%9F&t=&z=16&ie=UTF8&iwloc=&output=embed" loading="lazy" referrerpolicy="no-referrer-when-downgrade" allowfullscreen></iframe>
        </div>
      </div>
    </div>

    <div class="footer-bottom">
      <div class="footer-bottom-inner">
        <p>Copyright &copy; 2026 is Meya. All rights reserved.</p>
        <div class="footer-policies">
          <a href="${escapeHtml(siteHref('/policy.html?tab=notice'))}">購物須知</a><span>/</span>
          <a href="${escapeHtml(siteHref('/policy.html?tab=terms'))}">服務條款</a><span>/</span>
          <a href="${escapeHtml(siteHref('/policy.html?tab=privacy'))}">隱私權政策</a><span>/</span>
          <a href="${escapeHtml(siteHref('/policy.html?tab=user-data'))}">用戶資料刪除</a>
        </div>
      </div>
    </div>
  </footer>

  <div class="floating-dock" aria-label="快速聯絡按鈕">
    <a href="${OFFICIAL_LINE_URL}" target="_blank" rel="noopener noreferrer" class="dock-btn dock-line" title="LINE 官方帳號">
      <svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" clip-rule="evenodd"><path d="M19.365 9.863c.349 0 .63.285.63.631 0 .345-.281.63-.63.63H17.61v1.125h1.755c.349 0 .63.283.63.63 0 .344-.281.629-.63.629h-2.386c-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63h2.386c.346 0 .627.285.627.63 0 .349-.281.63-.63.63H17.61v1.125h1.755zm-3.855 3.016c0 .27-.174.51-.432.596-.064.021-.133.031-.199.031-.211 0-.391-.09-.51-.25l-2.443-3.317v2.94c0 .344-.279.629-.631.629-.346 0-.626-.285-.626-.629V8.108c0-.27.173-.51.43-.595.06-.023.136-.033.194-.033.195 0 .375.104.495.254l2.462 3.33V8.108c0-.345.282-.63.63-.63.345 0 .63.285.63.63v4.771zm-5.741 0c0 .344-.282.629-.631.629-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63.346 0 .628.285.628.63v4.771zm-2.466.629H4.917c-.345 0-.63-.285-.63-.629V8.108c0-.345.285-.63.63-.63.348 0 .63.285.63.63v4.141h1.756c.348 0 .629.283.629.63 0 .344-.282.629-.629.629M24 10.314C24 4.943 18.615.572 12 .572S0 4.943 0 10.314c0 4.811 4.27 8.842 10.035 9.608.391.082.923.258 1.058.59.12.301.079.766.038 1.08l-.164 1.02c-.045.301-.24 1.186 1.049.645 1.291-.539 6.916-4.078 9.436-6.975C23.176 14.393 24 12.458 24 10.314"/></svg>
    </a>
    <a href="https://www.facebook.com/profile.php?id=61586086650529" target="_blank" rel="noopener noreferrer" class="dock-btn dock-fb" title="Facebook 粉絲專頁">
      <svg viewBox="0 0 24 24" fill="currentColor"><path d="M14 13.5h2.5l1-4H14v-2c0-1.03 0-2 2-2h1.5V2.14c-.326-.043-1.557-.14-2.857-.14C11.928 2 10 3.657 10 6.7v2.8H7v4h3V22h4v-8.5z"/></svg>
    </a>
    <a href="https://www.instagram.com/meya__official/" target="_blank" rel="noopener noreferrer" class="dock-btn dock-ig" title="Instagram">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="5" ry="5"></rect><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"></path><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"></line></svg>
    </a>
    <button id="btn-scroll-top" class="dock-btn dock-top" title="回到頂端" aria-label="回到頂端" onclick="window.scrollTo({top:0,behavior:'smooth'})">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="18 15 12 9 6 15"></polyline></svg>
    </button>
  </div>
  <script>${SEO_MARQUEE_SCRIPT}</script>
  ${extraScript ? `<script>${extraScript}</script>` : ''}
</body>
</html>`;
  }

  function buildBreadcrumbSchema(items) {
    return {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: items.map((item, idx) => ({
        '@type': 'ListItem',
        position: idx + 1,
        name: item.name,
        item: absUrl(item.path)
      }))
    };
  }

  function renderArticleCardHtml(art) {
    const href = siteHref(`/journal/${art.slug}/`);
    const safeCover = sanitizeImageUrl(art.image, 720);
    const coverHtml = safeCover
      ? `<img class="seo-card-cover" src="${escapeHtml(safeCover)}" alt="${escapeHtml(art.imageAlt || art.title)}" loading="lazy">`
      : '';
    const dateText = toSitemapDate(art.publishedAt || art.updatedAt);

    return `<a class="seo-article-card" href="${escapeHtml(href)}">
    ${coverHtml}
    <div class="seo-card-body">
      <div class="seo-card-meta">
        <span class="seo-card-cat">${escapeHtml(art.category)}</span>
        <span>${escapeHtml(dateText)}</span>
      </div>
      <h2 class="seo-card-title">${escapeHtml(art.title)}</h2>
      <p class="seo-card-desc">${escapeHtml(art.summary || art.seoDescription)}</p>
      <span class="seo-card-more">閱讀全文 →</span>
    </div>
  </a>`;
  }

  function renderCategoryPillsHtml(activeSlug) {
    const pills = [
      `<a class="seo-pill${!activeSlug ? ' active' : ''}" href="${escapeHtml(siteHref('/journal/'))}">全部文章</a>`,
      ...ARTICLE_CATEGORIES.map(c =>
        `<a class="seo-pill${activeSlug === c.slug ? ' active' : ''}" href="${escapeHtml(siteHref(`/journal/category/${c.slug}/`))}">${escapeHtml(c.name)}</a>`
      )
    ];
    return `<div class="seo-cat-pills" aria-label="知識文分類">${pills.join('')}</div>`;
  }

  function renderTagChipsHtml(tagNames, tagMapByName) {
    const chips = (tagNames || []).map(name => {
      const info = tagMapByName.get(name);
      if (!info) return '';
      return `<a class="seo-tag-chip" href="${escapeHtml(siteHref(`/tag/${info.slug}/`))}">#${escapeHtml(info.name)}</a>`;
    }).filter(Boolean);
    if (chips.length === 0) return '';
    return `<div class="seo-tag-list">${chips.join('')}</div>`;
  }

  return {
    renderLayoutHtml,
    buildBreadcrumbSchema,
    renderArticleCardHtml,
    renderCategoryPillsHtml,
    renderTagChipsHtml
  };
}
