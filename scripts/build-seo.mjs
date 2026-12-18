/**
 * 檔案路徑：/scripts/build-seo.mjs
 * is Meya 全自動靜態 SEO 編轉引擎（零相依 Node.js 20+）
 * 搭配子模組：/scripts/seo-templates.mjs（共用頁面外框、頂部跑馬燈、卡片與內文編轉）
 * 功能：從 GAS 公開唯讀端點抓取已上架之批發知識文章、常見問題 Q&A、最新跑馬燈公告、共用 #關鍵字標籤與公開商品，
 *       自動編轉產出 /journal/、/journal/category/、/journal/{slug}/、/faq/、/tag/{slug}/ 與 sitemap.xml。
 *
 * 內建第一階段基礎資安防護：
 * 1. 零密鑰：僅讀取公開白名單 API（?action=getWebsiteInitData），不含任何 Token、草稿或成本批價
 * 2. 嚴格路徑防穿越：所有 slug 僅允許小寫英數連字號，寫檔前驗證目標路徑必須落於專案根目錄內
 * 3. 防 XSS 與 JSON-LD 注入：全部動態文字經 escapeHtml 跳脫，結構化資料經 safeJsonLd 轉義，連結強制協定白名單
 * 4. 防空資料覆蓋：若 API 回傳異常或文章與 Q&A 皆為空，直接中止建置保留既有靜態頁
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createSeoRenderer, renderArticleBodyHtml } from './seo-templates.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// ================= 1. 網域與全站基礎設定 =================

const DEFAULT_SITE_URL = 'https://www.kking.com.tw';
const RAW_SITE_URL = (process.env.SITE_URL || DEFAULT_SITE_URL).trim().replace(/\/+$/, '');
const PARSED_SITE = new URL(RAW_SITE_URL);
const SITE_ORIGIN = PARSED_SITE.origin;
const BASE_PATH = PARSED_SITE.pathname === '/' ? '' : PARSED_SITE.pathname.replace(/\/+$/, '');

const OFFICIAL_LINE_URL = 'https://lin.ee/7gVn9gX';
const DEFAULT_AUTHOR = 'MEYA 選品團隊';
const ASSET_VER = '20261217';

const ARTICLE_CATEGORIES = [
  { name: '批發選品', slug: 'wholesale-selection' },
  { name: '開店經營', slug: 'store-opening' },
  { name: '材質知識', slug: 'material-guide' },
  { name: '飾品保養', slug: 'jewelry-care' },
  { name: '通路經營', slug: 'channel-operation' },
  { name: '合作方案', slug: 'partnership-plan' },
  { name: '門市服務', slug: 'showroom-service' }
];

const FAQ_CATEGORIES = [
  { name: '批發合作', code: 'wholesale' },
  { name: '商品與材質', code: 'products' },
  { name: '出貨與門市', code: 'shipping-store' }
];

const TAG_PRODUCT_MATCH_HINTS = {
  '925銀飾品批發': ['925', '純銀', '銀'],
  '莫桑石飾品批發': ['莫桑石', '輕奢'],
  '韓國飾品批發': ['耳環', '項鍊', '戒指', '手鍊', '髮夾'],
  '韓國飾品': ['耳環', '項鍊', '戒指', '手鍊', '髮夾'],
  '設計師飾品批發': ['莫桑石', '設計', '輕奢', '珍珠'],
  '不鏽鋼飾品批發': ['鋼', '不鏽鋼', '醫療鋼'],
  '飾品保養': ['925', '純銀', '莫桑石']
};

// ================= 2. 資安消毒、網址正規化與安全寫檔工具 =================

function escapeHtml(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonLd(obj) {
  return JSON.stringify(obj, null, 2)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function siteHref(subPath) {
  const clean = String(subPath || '/').trim();
  if (/^https:\/\//i.test(clean)) return clean;
  const normalized = clean.startsWith('/') ? clean : '/' + clean;
  return (BASE_PATH + normalized).replace(/\/{2,}/g, '/');
}

function absUrl(subPath) {
  const clean = String(subPath || '/').trim();
  if (/^https:\/\//i.test(clean)) return clean;
  return SITE_ORIGIN + siteHref(clean);
}

function sanitizeImageUrl(url, widthPx) {
  const clean = String(url || '').trim();
  if (!clean || !/^https:\/\//i.test(clean)) return '';
  if (widthPx && clean.includes('googleusercontent.com/') && !/=w\d+|=s\d+/i.test(clean)) {
    return `${clean}=w${widthPx}`;
  }
  return clean;
}

function sanitizeRelatedUrl(rawUrl) {
  const clean = String(rawUrl || '').replace(/[\r\n\t\u0000]/g, '').trim().slice(0, 255);
  if (!clean) return '';
  if (clean.startsWith('/') && !clean.startsWith('//')) return siteHref(clean);
  if (/^https:\/\//i.test(clean)) return clean;
  return '';
}

function sanitizeSlug(rawSlug, fallbackText) {
  const cleaned = String(rawSlug || '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
  if (cleaned && /^[a-z0-9-]+$/.test(cleaned)) return cleaned;
  const hash = crypto.createHash('md5').update(String(fallbackText || Date.now())).digest('hex').slice(0, 8);
  return 'item-' + hash;
}

function toIso8601Taipei(rawDateStr) {
  const s = String(rawDateStr || '').trim();
  const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (m) {
    const yyyy = m[1];
    const mm = String(m[2]).padStart(2, '0');
    const dd = String(m[3]).padStart(2, '0');
    const hh = String(m[4] || '00').padStart(2, '0');
    const mi = String(m[5] || '00').padStart(2, '0');
    const ss = String(m[6] || '00').padStart(2, '0');
    return `${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}+08:00`;
  }
  return new Date().toISOString();
}

function toSitemapDate(rawDateStr) {
  return toIso8601Taipei(rawDateStr).slice(0, 10);
}

function writeFileSafe(relFilePath, content) {
  const resolved = path.resolve(ROOT_DIR, relFilePath);
  if (!resolved.startsWith(ROOT_DIR + path.sep)) {
    throw new Error('安全攔截：禁止寫入專案根目錄以外之路徑 -> ' + relFilePath);
  }
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content, 'utf8');
}

function cleanGeneratedDir(dirName) {
  const allowed = new Set(['journal', 'faq', 'tag']);
  if (!allowed.has(dirName)) throw new Error('安全攔截：僅允許清理指定 SEO 生成目錄');
  const target = path.resolve(ROOT_DIR, dirName);
  if (!target.startsWith(ROOT_DIR + path.sep)) throw new Error('安全攔截：非法目錄路徑');
  if (fs.existsSync(target)) {
    fs.rmSync(target, { recursive: true, force: true });
  }
}

// ================= 3. 讀取公開 GAS 端點與抓取最新資料 =================

function resolveGasApiUrl() {
  const fromEnv = (process.env.GAS_API_URL || '').trim();
  if (fromEnv) {
    if (!/^https:\/\/script\.google\.com\//i.test(fromEnv)) {
      throw new Error('GAS_API_URL 必須為 https://script.google.com/ 開頭之安全端點');
    }
    return fromEnv;
  }

  const configPath = path.join(ROOT_DIR, 'js', 'config.js');
  if (!fs.existsSync(configPath)) {
    throw new Error('找不到 js/config.js，且未設定 GAS_API_URL 環境變數');
  }
  const configText = fs.readFileSync(configPath, 'utf8');
  const match = configText.match(/GAS_API_URL\s*:\s*['"](https:\/\/script\.google\.com\/[^'"]+)['"]/);
  if (!match || !match[1]) {
    throw new Error('無法從 js/config.js 解析公開 GAS_API_URL');
  }
  return match[1];
}

async function fetchPublicWebsiteData(gasUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(`${gasUrl}?action=getWebsiteInitData`, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) throw new Error(`GAS API 回傳 HTTP ${res.status}`);
    const json = await res.json();
    if (json.status !== 'success') {
      throw new Error(json.message || 'GAS API 回傳非成功狀態');
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

const {
  renderLayoutHtml,
  buildBreadcrumbSchema,
  renderArticleCardHtml,
  renderCategoryPillsHtml,
  renderTagChipsHtml
} = createSeoRenderer({
  ASSET_VER,
  OFFICIAL_LINE_URL,
  ARTICLE_CATEGORIES,
  escapeHtml,
  safeJsonLd,
  siteHref,
  absUrl,
  sanitizeImageUrl,
  toSitemapDate
});

// ================= 4. 主建置流程 =================

async function main() {
  const gasUrl = resolveGasApiUrl();
  console.log(`[SEO Build] 基準網址：${RAW_SITE_URL}`);
  console.log('[SEO Build] 正在讀取公開 GAS 端點資料...');

  const data = await fetchPublicWebsiteData(gasUrl);
  const rawArticles = Array.isArray(data.articles) ? data.articles : [];
  const rawFaqs = Array.isArray(data.faqs) ? data.faqs : [];
  const rawProducts = Array.isArray(data.products) ? data.products : [];
  const rawTags = Array.isArray(data.seoTags) ? data.seoTags : [];
  const rawAnnouncements = Array.isArray(data.announcements)
    ? data.announcements.map(s => String(s || '').trim()).filter(Boolean)
    : [];
  const marqueeText = rawAnnouncements.length > 0
    ? rawAnnouncements.join('　　✦　　')
    : '歡迎蒞臨 is Meya 官方形象網站';
  const freeShippingText = (data.config && data.config.free_shipping) ? String(data.config.free_shipping) : '';

  if (rawArticles.length === 0 && rawFaqs.length === 0) {
    throw new Error('安全中止：API 回傳文章與 Q&A 皆為空，保留既有靜態頁不覆蓋。');
  }

  // 正規化文章並確保 slug 唯一
  const usedSlugs = new Set();
  const articles = rawArticles.map(a => {
    let slug = sanitizeSlug(a.slug, a.id || a.title);
    let n = 2;
    while (usedSlugs.has(slug)) {
      slug = `${slug.slice(0, 72)}-${n++}`;
    }
    usedSlugs.add(slug);

    const catMeta = ARTICLE_CATEGORIES.find(c => c.name === a.category) || ARTICLE_CATEGORIES[0];
    const tags = Array.isArray(a.tags) ? a.tags.map(t => String(t).replace(/^#+/, '').trim()).filter(Boolean) : [];
    const plainFallback = String(a.content || '').replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim().slice(0, 80);

    return {
      ...a,
      slug,
      category: a.category || catMeta.name,
      categorySlug: catMeta.slug,
      tags,
      focusKeyword: String(a.focusKeyword || '').trim(),
      seoTitle: String(a.seoTitle || '').trim() || `${a.title}｜MEYA`,
      seoDescription: String(a.seoDescription || '').trim() || String(a.summary || '').trim() || plainFallback,
      authorName: String(a.authorName || '').trim() || DEFAULT_AUTHOR,
      imageAlt: String(a.imageAlt || '').trim() || String(a.title || '').trim(),
      robots: String(a.robots || 'index,follow').trim() || 'index,follow'
    };
  });

  const faqs = rawFaqs.map(f => {
    const catMeta = FAQ_CATEGORIES.find(c => c.name === f.category) || FAQ_CATEGORIES[0];
    return {
      ...f,
      category: f.category || catMeta.name,
      categoryCode: catMeta.code,
      tags: Array.isArray(f.tags) ? f.tags.map(t => String(t).replace(/^#+/, '').trim()).filter(Boolean) : [],
      relatedUrl: sanitizeRelatedUrl(f.relatedUrl)
    };
  });

  // 建立完整共用標籤字典（確保文章與 Q&A 中每個標籤都有對應 /tag/{slug}/）
  const tagMapByName = new Map();
  const usedTagSlugs = new Set();

  const registerTag = (name, preferredSlug) => {
    const cleanName = String(name || '').replace(/^#+/, '').trim();
    if (cleanName.length < 2 || tagMapByName.has(cleanName)) return;
    let slug = sanitizeSlug(preferredSlug || '', cleanName);
    if (slug.startsWith('item-') && preferredSlug) slug = sanitizeSlug(preferredSlug, cleanName);
    let n = 2;
    while (usedTagSlugs.has(slug)) {
      slug = `${slug.slice(0, 72)}-${n++}`;
    }
    usedTagSlugs.add(slug);
    tagMapByName.set(cleanName, { name: cleanName, slug });
  };

  rawTags.forEach(t => registerTag(t.name, t.slug));
  articles.forEach(a => a.tags.forEach(t => registerTag(t, '')));
  faqs.forEach(f => f.tags.forEach(t => registerTag(t, '')));

  // 清理舊的自動生成目錄後重建
  cleanGeneratedDir('journal');
  cleanGeneratedDir('faq');
  cleanGeneratedDir('tag');

  const todayDate = new Date().toISOString().slice(0, 10);
  const sitemapEntries = [
    { path: '/', lastmod: todayDate, priority: '1.0' },
    { path: '/products.html', lastmod: todayDate, priority: '0.9' }
  ];

  // ---------------- A. 知識文列表頁 /journal/ ----------------
  const journalListPath = '/journal/';
  const journalListBc = [
    { name: '首頁', path: '/' },
    { name: '批發知識文章', path: journalListPath }
  ];
  const journalListSchema = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: '飾品批發知識文：選品、材質、經銷經營｜MEYA',
    description: 'MEYA 批發知識文，整理 925 銀與莫桑石飾品選品、材質介紹、日常保養、陳列與經銷合作重點，協助店家與經銷夥伴經營飾品銷售。',
    url: absUrl(journalListPath)
  };
  const journalListBody = `
    ${renderCategoryPillsHtml('')}
    <div class="seo-article-grid">
      ${articles.length > 0 ? articles.map(renderArticleCardHtml).join('\n') : '<div class="seo-empty">知識文章準備中。</div>'}
    </div>
    <div class="seo-cta-box">
      <div>
        <strong>想進一步了解 MEYA 批發與經銷方案？</strong>
        <p>歡迎聯繫官方 LINE 專屬客服，或預約台中門市現場看貨選品。</p>
      </div>
      <a class="seo-cta-btn" href="${OFFICIAL_LINE_URL}" target="_blank" rel="noopener noreferrer">聯繫官方 LINE ↗</a>
    </div>
  `;
  writeFileSafe('journal/index.html', renderLayoutHtml({
    title: '飾品批發知識文：選品、材質、經銷經營｜MEYA',
    description: 'MEYA 批發知識文，整理 925 銀與莫桑石飾品選品、材質介紹、日常保養、陳列與經銷合作重點，協助店家與經銷夥伴經營飾品銷售。',
    canonicalPath: journalListPath,
    schemas: [journalListSchema, buildBreadcrumbSchema(journalListBc)],
    activeNav: 'journal',
    bannerEn: 'JOURNAL',
    bannerTitle: '批發知識文章',
    breadcrumbs: journalListBc,
    bodyHtml: journalListBody,
    freeShippingText,
    marqueeText
  }));
  sitemapEntries.push({ path: journalListPath, lastmod: todayDate, priority: '0.9' });

  // ---------------- B. 7 大分類頁 /journal/category/{slug}/ ----------------
  ARTICLE_CATEGORIES.forEach(cat => {
    const catArticles = articles.filter(a => a.category === cat.name);
    const catPath = `/journal/category/${cat.slug}/`;
    const catTitle = `${cat.name}｜MEYA 批發知識文`;
    const catDesc = `MEYA ${cat.name}相關文章整理。`;
    const catBc = [
      { name: '首頁', path: '/' },
      { name: '批發知識文章', path: '/journal/' },
      { name: cat.name, path: catPath }
    ];
    const catSchema = {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: catTitle,
      description: catDesc,
      url: absUrl(catPath)
    };
    const catBody = `
      ${renderCategoryPillsHtml(cat.slug)}
      <div class="seo-article-grid">
        ${catArticles.length > 0 ? catArticles.map(renderArticleCardHtml).join('\n') : `<div class="seo-empty">「${escapeHtml(cat.name)}」文章陸續上架中，歡迎先瀏覽其他分類。</div>`}
      </div>
    `;
    writeFileSafe(`journal/category/${cat.slug}/index.html`, renderLayoutHtml({
      title: catTitle,
      description: catDesc,
      canonicalPath: catPath,
      robots: catArticles.length > 0 ? 'index,follow' : 'noindex,follow',
      schemas: [catSchema, buildBreadcrumbSchema(catBc)],
      activeNav: 'journal',
      bannerEn: 'JOURNAL CATEGORY',
      bannerTitle: cat.name,
      breadcrumbs: catBc,
      bodyHtml: catBody,
      freeShippingText,
      marqueeText
    }));
    if (catArticles.length > 0) {
      sitemapEntries.push({ path: catPath, lastmod: todayDate, priority: '0.7' });
    }
  });

  // ---------------- C. 單篇知識文獨立頁 /journal/{slug}/ ----------------
  articles.forEach(art => {
    const artPath = `/journal/${art.slug}/`;
    const pubIso = toIso8601Taipei(art.publishedAt || art.updatedAt);
    const modIso = toIso8601Taipei(art.updatedAt || art.publishedAt);
    const safeCover = sanitizeImageUrl(art.image, 1200);
    const schemaImg = safeCover || absUrl('/assets/images/logo.png');

    const keywordsArr = [];
    if (art.focusKeyword) keywordsArr.push(art.focusKeyword);
    art.tags.forEach(t => { if (!keywordsArr.includes(t)) keywordsArr.push(t); });

    const artBc = [
      { name: '首頁', path: '/' },
      { name: '批發知識文章', path: '/journal/' },
      { name: art.category, path: `/journal/category/${art.categorySlug}/` },
      { name: art.title, path: artPath }
    ];

    const articleSchema = {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: art.title,
      description: art.seoDescription,
      image: schemaImg,
      author: { '@type': 'Organization', name: art.authorName },
      publisher: {
        '@type': 'Organization',
        name: 'MEYA',
        logo: { '@type': 'ImageObject', url: absUrl('/assets/images/logo.png') }
      },
      datePublished: pubIso,
      dateModified: modIso,
      articleSection: art.category,
      keywords: keywordsArr.join(', '),
      mainEntityOfPage: absUrl(artPath)
    };

    const relatedArticles = articles
      .filter(other => other.slug !== art.slug)
      .map(other => {
        let score = other.category === art.category ? 3 : 0;
        other.tags.forEach(t => { if (art.tags.includes(t)) score += 2; });
        return { other, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map(x => x.other);

    const artBodyHtml = `
      <article>
        <header class="seo-article-header">
          <a class="seo-card-cat" style="text-decoration:none;" href="${escapeHtml(siteHref(`/journal/category/${art.categorySlug}/`))}">${escapeHtml(art.category)}</a>
          <h1>${escapeHtml(art.title)}</h1>
          <div class="seo-article-meta">
            <span>作者：${escapeHtml(art.authorName)}</span>
            <span>發佈日期：${escapeHtml(pubIso.slice(0, 10))}</span>
            ${modIso.slice(0, 10) !== pubIso.slice(0, 10) ? `<span>更新日期：${escapeHtml(modIso.slice(0, 10))}</span>` : ''}
          </div>
        </header>

        ${safeCover ? `<img class="seo-article-hero" src="${escapeHtml(safeCover)}" alt="${escapeHtml(art.imageAlt)}">` : ''}

        <div class="seo-article-body">
          ${renderArticleBodyHtml(art.content, { escapeHtml })}
        </div>

        ${art.tags.length > 0 ? `
          <div class="seo-tags-section">
            <div class="seo-tags-label">相關主題標籤</div>
            ${renderTagChipsHtml(art.tags, tagMapByName)}
          </div>
        ` : ''}

        <div class="seo-cta-box">
          <div>
            <strong>洽詢 MEYA 批發與經銷合作</strong>
            <p>歡迎加入官方 LINE 索取最新飾品型錄、經銷分級方案，或預約台中門市現場選品。</p>
          </div>
          <a class="seo-cta-btn" href="${OFFICIAL_LINE_URL}" target="_blank" rel="noopener noreferrer">聯繫官方 LINE ↗</a>
        </div>
      </article>

      ${relatedArticles.length > 0 ? `
        <section aria-label="延伸閱讀">
          <h2 class="seo-section-title">延伸閱讀</h2>
          <div class="seo-article-grid">
            ${relatedArticles.map(renderArticleCardHtml).join('\n')}
          </div>
        </section>
      ` : ''}
    `;

    writeFileSafe(`journal/${art.slug}/index.html`, renderLayoutHtml({
      title: art.seoTitle,
      description: art.seoDescription,
      canonicalPath: artPath,
      robots: art.robots,
      ogType: 'article',
      ogImage: safeCover,
      articleMeta: { publishedIso: pubIso, modifiedIso: modIso, tags: art.tags },
      schemas: [articleSchema, buildBreadcrumbSchema(artBc)],
      activeNav: 'journal',
      bannerEn: 'JOURNAL',
      bannerTitle: '',
      breadcrumbs: artBc,
      bodyHtml: artBodyHtml,
      narrow: true,
      freeShippingText,
      marqueeText
    }));

    if (!art.robots.toLowerCase().includes('noindex')) {
      sitemapEntries.push({ path: artPath, lastmod: toSitemapDate(art.updatedAt || art.publishedAt), priority: '0.8' });
    }
  });

  // ---------------- D. 常見問題獨立頁 /faq/ ----------------
  const faqPath = '/faq/';
  const faqBc = [
    { name: '首頁', path: '/' },
    { name: '常見問題', path: faqPath }
  ];
  const faqPageSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map(f => ({
      '@type': 'Question',
      name: f.question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: f.answer
      }
    }))
  };

  const faqFilterButtons = [
    `<button type="button" class="seo-pill active" data-faq-filter="all">全部問題 (${faqs.length})</button>`,
    ...FAQ_CATEGORIES.map(c => {
      const cnt = faqs.filter(f => f.category === c.name).length;
      return `<button type="button" class="seo-pill" data-faq-filter="${escapeHtml(c.code)}">${escapeHtml(c.name)} (${cnt})</button>`;
    })
  ].join('');

  const faqItemsHtml = faqs.map((f, idx) => {
    const answerParas = String(f.answer || '')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean)
      .map(line => `<p>${escapeHtml(line)}</p>`)
      .join('');

    const tagsHtml = renderTagChipsHtml(f.tags, tagMapByName);
    const relLinkHtml = f.relatedUrl
      ? `<a class="seo-rel-link" href="${escapeHtml(f.relatedUrl)}">相關延伸閱讀 ↗</a>`
      : '';

    return `<div class="seo-faq-item${idx === 0 ? ' is-open' : ''}" data-faq-cat="${escapeHtml(f.categoryCode)}">
      <button type="button" class="seo-faq-q-btn" aria-expanded="${idx === 0 ? 'true' : 'false'}">
        <div class="seo-faq-q-left">
          <span class="seo-faq-q-cat">${escapeHtml(f.category)}</span>
          <h3>${escapeHtml(f.question)}</h3>
        </div>
        <span class="seo-faq-icon" aria-hidden="true">+</span>
      </button>
      <div class="seo-faq-a-panel">
        ${answerParas}
        ${(tagsHtml || relLinkHtml) ? `<div class="seo-faq-extra">${tagsHtml}${relLinkHtml}</div>` : ''}
      </div>
    </div>`;
  }).join('\n');

  const faqBodyHtml = `
    <div class="seo-cat-pills" id="faq-filter-bar" role="group" aria-label="常見問題分類篩選">
      ${faqFilterButtons}
    </div>
    <div class="seo-faq-list" id="faq-list">
      ${faqItemsHtml}
    </div>
    <div class="seo-cta-box">
      <div>
        <strong>還有其他經銷、批價或門市預約問題？</strong>
        <p>點擊右側按鈕加入官方 LINE，由專屬客服為您說明最新經銷分級方案。</p>
      </div>
      <a class="seo-cta-btn" href="${OFFICIAL_LINE_URL}" target="_blank" rel="noopener noreferrer">聯繫官方 LINE ↗</a>
    </div>
  `;

  const faqInlineScript = `
    (function(){
      var items = Array.prototype.slice.call(document.querySelectorAll('.seo-faq-item'));
      var btns = Array.prototype.slice.call(document.querySelectorAll('[data-faq-filter]'));
      items.forEach(function(item){
        var qBtn = item.querySelector('.seo-faq-q-btn');
        if(!qBtn) return;
        qBtn.addEventListener('click', function(){
          var open = item.classList.toggle('is-open');
          qBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
        });
      });
      function applyFilter(code){
        btns.forEach(function(b){ b.classList.toggle('active', b.getAttribute('data-faq-filter') === code); });
        items.forEach(function(item){
          var show = (code === 'all') || (item.getAttribute('data-faq-cat') === code);
          item.classList.toggle('is-hidden', !show);
        });
      }
      btns.forEach(function(b){
        b.addEventListener('click', function(){ applyFilter(b.getAttribute('data-faq-filter')); });
      });
      var params = new URLSearchParams(window.location.search);
      var initCat = (params.get('category') || '').trim();
      if(initCat && btns.some(function(b){ return b.getAttribute('data-faq-filter') === initCat; })){
        applyFilter(initCat);
      }
    })();
  `;

  writeFileSafe('faq/index.html', renderLayoutHtml({
    title: '飾品經銷批發常見問題：門檻、分級、材質與出貨｜MEYA',
    description: 'MEYA 韓國飾品經銷常見問題：經銷門檻與分級、925銀與莫桑石材質、出貨補貨、台中門市預約看貨，一次整理經銷夥伴最常問的問題。',
    canonicalPath: faqPath,
    robots: 'index,follow',
    schemas: [faqPageSchema, buildBreadcrumbSchema(faqBc)],
    activeNav: 'faq',
    bannerEn: 'F.A.Q',
    bannerTitle: '常見問題 Q&A',
    breadcrumbs: faqBc,
    bodyHtml: faqBodyHtml,
    narrow: true,
    extraScript: faqInlineScript,
    freeShippingText,
    marqueeText
  }));
  sitemapEntries.push({ path: faqPath, lastmod: todayDate, priority: '0.9' });

  // ---------------- E. 共用標籤彙整頁 /tag/{slug}/（未滿 3 篇自動 noindex,follow） ----------------
  let indexableTagsCount = 0;
  tagMapByName.forEach(tagInfo => {
    const matchedArticles = articles.filter(a => a.tags.includes(tagInfo.name));
    const matchedFaqs = faqs.filter(f => f.tags.includes(tagInfo.name));

    const prodHints = TAG_PRODUCT_MATCH_HINTS[tagInfo.name] || [];
    const matchedProducts = prodHints.length > 0
      ? rawProducts.filter(p => {
          const text = `${p.name || ''} ${p['分類'] || ''} ${p.mainCategory || ''} ${p.subCategory || ''} ${p['商品說明'] || ''}`.toLowerCase();
          return prodHints.some(kw => text.includes(kw.toLowerCase()));
        }).slice(0, 8)
      : [];

    const contentCount = matchedArticles.length + matchedFaqs.length;
    const isIndexable = contentCount >= 3;
    if (isIndexable) indexableTagsCount++;

    const tagPath = `/tag/${tagInfo.slug}/`;
    const tagTitle = `#${tagInfo.name} 相關文章與商品｜MEYA`;
    const tagDesc = `整理 MEYA 所有 #${tagInfo.name} 相關批發知識文章、常見問題與精選飾品款式。`;
    const tagBc = [
      { name: '首頁', path: '/' },
      { name: '批發知識文章', path: '/journal/' },
      { name: `#${tagInfo.name}`, path: tagPath }
    ];
    const tagSchema = {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: tagTitle,
      description: tagDesc,
      url: absUrl(tagPath)
    };

    const artBlock = matchedArticles.length > 0
      ? `<h2 class="seo-section-title" style="margin-top:0;">相關批發知識文章（${matchedArticles.length}）</h2>
         <div class="seo-article-grid">${matchedArticles.map(renderArticleCardHtml).join('\n')}</div>`
      : '';

    const faqBlock = matchedFaqs.length > 0
      ? `<h2 class="seo-section-title">相關常見問題 Q&amp;A（${matchedFaqs.length}）</h2>
         <div class="seo-faq-list">${matchedFaqs.map(f => `
           <div class="seo-faq-item is-open">
             <div class="seo-faq-q-btn" style="cursor:default;">
               <div class="seo-faq-q-left">
                 <span class="seo-faq-q-cat">${escapeHtml(f.category)}</span>
                 <h3>${escapeHtml(f.question)}</h3>
               </div>
             </div>
             <div class="seo-faq-a-panel" style="display:block;">
               <p>${escapeHtml(f.answer)}</p>
               <div class="seo-faq-extra"><a class="seo-rel-link" href="${escapeHtml(siteHref('/faq/'))}">查看全部常見問題 ↗</a></div>
             </div>
           </div>
         `).join('\n')}</div>`
      : '';

    const prodBlock = matchedProducts.length > 0
      ? `<h2 class="seo-section-title">相關精選飾品推薦</h2>
         <div class="seo-prod-grid">${matchedProducts.map(p => {
           const img = sanitizeImageUrl(p.image, 420);
           const priceNum = Number(String(p.price || '').replace(/[^0-9.-]/g, '')) || 0;
           const priceText = priceNum > 0 ? `NT$ ${priceNum.toLocaleString()}` : '價格請洽官方 LINE';
           return `<a class="seo-prod-card" href="${escapeHtml(siteHref(`/products.html?q=${encodeURIComponent(p.id || p.name || '')}`))}">
             ${img ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(p.name || '')}" loading="lazy">` : ''}
             <div class="seo-prod-info">
               <div class="seo-prod-name">${escapeHtml(p.name || '')}</div>
               <div class="seo-prod-price">${escapeHtml(priceText)}</div>
             </div>
           </a>`;
         }).join('\n')}</div>`
      : '';

    const tagBodyHtml = (artBlock || faqBlock || prodBlock)
      ? `${artBlock}${faqBlock}${prodBlock}`
      : `<div class="seo-empty">此主題內容陸續整理上架中，歡迎前往 <a href="${escapeHtml(siteHref('/journal/'))}">批發知識文章</a> 或 <a href="${escapeHtml(siteHref('/products.html'))}">所有商品目錄</a> 瀏覽。</div>`;

    writeFileSafe(`tag/${tagInfo.slug}/index.html`, renderLayoutHtml({
      title: tagTitle,
      description: tagDesc,
      canonicalPath: tagPath,
      robots: isIndexable ? 'index,follow' : 'noindex,follow',
      schemas: [tagSchema, buildBreadcrumbSchema(tagBc)],
      activeNav: 'journal',
      bannerEn: 'TOPIC TAG',
      bannerTitle: `#${tagInfo.name}`,
      breadcrumbs: tagBc,
      bodyHtml: tagBodyHtml,
      freeShippingText,
      marqueeText
    }));

    if (isIndexable) {
      sitemapEntries.push({ path: tagPath, lastmod: todayDate, priority: '0.6' });
    }
  });

  // ---------------- F. 產出 sitemap.xml 與同步更新 robots.txt ----------------
  const sitemapXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...sitemapEntries.map(entry => [
      '  <url>',
      `    <loc>${escapeHtml(absUrl(entry.path))}</loc>`,
      `    <lastmod>${escapeHtml(entry.lastmod)}</lastmod>`,
      `    <priority>${escapeHtml(entry.priority)}</priority>`,
      '  </url>'
    ].join('\n')),
    '</urlset>',
    ''
  ].join('\n');
  writeFileSafe('sitemap.xml', sitemapXml);

  const robotsTxt = [
    'User-agent: *',
    'Allow: /',
    'Disallow: /scripts/',
    'Disallow: /.github/',
    '',
    `Sitemap: ${absUrl('/sitemap.xml')}`,
    ''
  ].join('\n');
  writeFileSafe('robots.txt', robotsTxt);

  console.log(`✅ [SEO Build 完成] 知識文 ${articles.length} 篇、分類 ${ARTICLE_CATEGORIES.length} 頁、Q&A ${faqs.length} 題、標籤頁 ${tagMapByName.size} 頁（開放收錄 ${indexableTagsCount} 頁）、跑馬燈公告 ${rawAnnouncements.length} 則、Sitemap 共 ${sitemapEntries.length} 筆網址。`);
}

main().catch(err => {
  console.error('❌ [SEO Build 失敗]', err);
  process.exit(1);
});
