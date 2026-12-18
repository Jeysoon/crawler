// Crawls every page and PDF under a start URL (same host, same path prefix) and saves each as Markdown.
import { htmlToDoc } from './convert.js';
import { isPdf, pdfToDoc } from './pdf.js';
import { savePage, markUpdated } from './store.js';

const USER_AGENT = 'docs-harvester/1.0 (+local documentation mirror)';
const MAX_PDF_BYTES = 100 * 1024 * 1024;
const SKIP_EXT = /\.(png|jpe?g|gif|svg|webp|ico|zip|gz|tgz|mp4|mp3|woff2?|ttf|css|js|json|xml|txt)$/i;

/** Canonical form used for de-duplication: no hash, no query, no trailing slash. */
export function normalize(raw) {
  const u = new URL(raw);
  u.hash = '';
  u.search = '';
  if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '');
  return u.href;
}

export function makeScope(startUrl) {
  const start = new URL(startUrl);
  const prefix = start.pathname.replace(/\/+$/, '');
  return (raw) => {
    let u;
    try {
      u = new URL(raw);
    } catch {
      return false;
    }
    if (!/^https?:$/.test(u.protocol) || u.host !== start.host || SKIP_EXT.test(u.pathname)) return false;
    return prefix === '' || u.pathname === prefix || u.pathname.startsWith(prefix + '/');
  };
}

/** Fetches a URL. A PDF response comes back as `bytes`; anything else as `text`. */
async function fetchUrl(url, { retries = 2 } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'user-agent': USER_AGENT, accept: 'text/html,application/xml;q=0.9,application/pdf;q=0.8,*/*;q=0.5' },
        redirect: 'follow',
        signal: AbortSignal.timeout(120_000),
      });
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
        continue;
      }
      const type = res.headers.get('content-type') ?? '';
      const out = { ok: res.ok, status: res.status, url: res.url, type, text: '' };
      if (!res.ok) return out;
      // Servers often label PDFs application/octet-stream, so trust a .pdf path too.
      if (type.includes('application/pdf') || /\.pdf$/i.test(new URL(res.url).pathname)) {
        if (Number(res.headers.get('content-length')) > MAX_PDF_BYTES) throw new Error('PDF is larger than 100 MB');
        out.bytes = new Uint8Array(await res.arrayBuffer());
        if (isPdf(out.bytes)) return out;
        out.text = new TextDecoder().decode(out.bytes);
        delete out.bytes;
        return out;
      }
      out.text = await res.text();
      return out;
    } catch (err) {
      if (attempt >= retries) throw err;
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
    }
  }
}

/** Disallow rules for "User-agent: *" from robots.txt, plus any sitemaps it lists. */
async function readRobots(origin) {
  const res = await fetchUrl(`${origin}/robots.txt`).catch(() => null);
  const rules = { disallow: [], sitemaps: [] };
  if (!res?.ok || res.type.includes('html')) return rules;
  let applies = false;
  for (const line of res.text.split('\n')) {
    const [key, ...rest] = line.split(':');
    const k = key.trim().toLowerCase();
    const v = rest.join(':').trim();
    if (k === 'user-agent') applies = v === '*';
    else if (k === 'disallow' && applies && v) rules.disallow.push(v);
    else if (k === 'sitemap' && v) rules.sitemaps.push(v);
  }
  return rules;
}

async function readSitemap(url, depth = 0) {
  const res = await fetchUrl(url).catch(() => null);
  if (!res?.ok || !res.text.includes('<loc>')) return [];
  const locs = [...res.text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) =>
    m[1].replace(/&amp;/g, '&'),
  );
  if (res.text.includes('<sitemapindex') && depth < 2) {
    return (await Promise.all(locs.map((l) => readSitemap(l, depth + 1)))).flat();
  }
  return locs;
}

/**
 * @param {string} startUrl
 * @param {{ maxPages?: number, concurrency?: number, lang?: string, log?: (msg: string) => void }} opts
 *   lang: OCR language for scanned PDFs, as a --lang code
 */
export async function harvest(startUrl, { maxPages = 5000, concurrency = 4, lang = 'en', log = console.log } = {}) {
  const start = normalize(startUrl);
  const inScope = makeScope(start);
  const origin = new URL(start).origin;

  const robots = await readRobots(origin);
  const allowed = (url) => !robots.disallow.some((p) => new URL(url).pathname.startsWith(p));

  const seen = new Set();
  const queue = [];
  const enqueue = (raw) => {
    let url;
    try {
      url = normalize(raw);
    } catch {
      return;
    }
    if (seen.has(url) || !inScope(url) || !allowed(url)) return;
    seen.add(url);
    queue.push(url);
  };

  enqueue(start);
  const sitemapUrls = robots.sitemaps.length ? robots.sitemaps : [`${origin}/sitemap.xml`];
  for (const sm of sitemapUrls) (await readSitemap(sm)).forEach(enqueue);
  log(`Discovered ${queue.length} pages from sitemap; following links as well.`);

  const stats = { saved: 0, skipped: 0, failed: 0 };
  let processed = 0;

  async function worker() {
    while (queue.length && processed < maxPages) {
      const url = queue.shift();
      processed++;
      try {
        const res = await fetchUrl(url);
        if (!res.ok || !(res.bytes || res.type.includes('html'))) {
          stats.skipped++;
          log(`  skip ${url} (${res.status} ${res.type.split(';')[0]})`);
          continue;
        }
        // A redirect may leave the scope (e.g. to a login page); don't store that.
        if (!inScope(res.url)) {
          stats.skipped++;
          continue;
        }
        if (res.bytes) {
          const source = normalize(res.url);
          const pdf = await pdfToDoc(res.bytes, source, { lang });
          await savePage({ url: source, title: pdf.title, markdown: pdf.markdown, fetchedAt: new Date().toISOString() });
          stats.saved++;
          log(`  PDF "${pdf.title}" (${pdf.pages} pages${pdf.ocrPages ? `, ${pdf.ocrPages} read with OCR` : ''})`);
          continue;
        }
        const doc = htmlToDoc(res.text, res.url);
        doc.links.forEach(enqueue);
        if (!doc.markdown) {
          stats.skipped++;
          continue;
        }
        await savePage({ url: normalize(res.url), title: doc.title, markdown: doc.markdown, fetchedAt: new Date().toISOString() });
        stats.saved++;
        if (stats.saved % 25 === 0) log(`  ${stats.saved} saved, ${queue.length} queued`);
      } catch (err) {
        stats.failed++;
        log(`  fail ${url}: ${err.message}`);
      }
    }
  }

  // Workers can drain the queue while others are still discovering links, so loop until idle.
  while (queue.length && processed < maxPages) {
    await Promise.all(Array.from({ length: concurrency }, worker));
  }
  await markUpdated();
  return { ...stats, limitReached: processed >= maxPages && queue.length > 0 };
}
