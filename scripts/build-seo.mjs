/**
 * is Meya 全自動靜態 SEO 編轉引擎（零相依 Node.js 20+）
 * 功能：從 GAS 公開唯讀端點抓取已上架之批發知識文章、常見問題 Q&A、共用 #關鍵字標籤與公開商品，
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

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// ================= 1. 網域與全站基礎設定（未來換正式網域只需改此處或設定環境變數 SITE_URL） =================

const DEFAULT_SITE_URL = 'https://meyaepos.github.io/website';
const RAW_SITE_URL = (process.env.SITE_URL || DEFAULT_SITE_URL).trim().replace(/\/+$/, '');
const PARSED_SITE = new URL(RAW_SITE_URL);
const SITE_ORIGIN = PARSED_SITE.origin;
const BASE_PATH = PARSED_SITE.pathname === '/' ? '' : PARSED_SITE.pathname.replace(/\/+$/, '');

const OFFICIAL_LINE_URL = 'https://lin.ee/7gVn9gX';
const DEFAULT_AUTHOR = 'MEYA 選品團隊';
const ASSET_VER = '20261206';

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

// ================= 4. 文章內文語意化編轉（保留原文一字不動：H2/H3、比較表格、段落） =================

function renderArticleBodyHtml(rawContent) {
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

// ================= 5. 全站共用頁面外框與精品雜誌風格 CSS =================

const SEO_PAGE_STYLE = `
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
  freeShippingText = ''
}) {
  const canonicalUrl = absUrl(canonicalPath);
  const finalOgImage = sanitizeImageUrl(ogImage, 1200) || absUrl('/assets/images/logo.png');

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

// ================= 6. 主建置流程 =================

async function main() {
  const gasUrl = resolveGasApiUrl();
  console.log(`[SEO Build] 基準網址：${RAW_SITE_URL}`);
  console.log('[SEO Build] 正在讀取公開 GAS 端點資料...');

  const data = await fetchPublicWebsiteData(gasUrl);
  const rawArticles = Array.isArray(data.articles) ? data.articles : [];
  const rawFaqs = Array.isArray(data.faqs) ? data.faqs : [];
  const rawProducts = Array.isArray(data.products) ? data.products : [];
  const rawTags = Array.isArray(data.seoTags) ? data.seoTags : [];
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
    freeShippingText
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
      freeShippingText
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

    // 自動計算 3 篇關聯延伸閱讀（同分類 ＋ 共同 #關鍵字優先，免手動維護互連）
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
          ${renderArticleBodyHtml(art.content)}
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
      freeShippingText
    }));

    if (!art.robots.toLowerCase().includes('noindex')) {
      sitemapEntries.push({ path: artPath, lastmod: toSitemapDate(art.updatedAt || art.publishedAt), priority: '0.8' });
    }
  });

  // ---------------- D. 常見問題獨立頁 /faq/（完整 15 題原文直出 HTML ＋ FAQPage Schema） ----------------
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
    freeShippingText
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
      freeShippingText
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

  console.log(`✅ [SEO Build 完成] 知識文 ${articles.length} 篇、分類 ${ARTICLE_CATEGORIES.length} 頁、Q&A ${faqs.length} 題、標籤頁 ${tagMapByName.size} 頁（開放收錄 ${indexableTagsCount} 頁）、Sitemap 共 ${sitemapEntries.length} 筆網址。`);
}

main().catch(err => {
  console.error('❌ [SEO Build 失敗]', err);
  process.exit(1);
});
