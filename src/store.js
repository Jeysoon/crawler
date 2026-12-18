// The library on disk: <library>/<folders>/<name>.md, each file with a small frontmatter header.
// Web pages and PDFs live under <host>/<url path>; videos under youtube/<channel>/<title>.
// This module is the only place that knows the layout, both for writing and for reading.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

// Lives outside the code so plugin updates never touch it.
export const LIBRARY_DIR = path.resolve(process.env.DOCS_LIBRARY || path.join(os.homedir(), '.docs-library'));
const STAMP = path.join(LIBRARY_DIR, '.updated');

/** Library folder segments for a web page, mirroring the site's URL structure. */
export function urlSegments(pageUrl) {
  const u = new URL(pageUrl);
  const segments = decodeURIComponent(u.pathname)
    .split('/')
    .filter(Boolean)
    .map((s) => s.replace(/\.(html?|php|aspx?|pdf)$/i, ''));
  if (segments.length === 0) segments.push('index');
  return [u.host, ...segments];
}

/** Turns arbitrary text (a title, a channel name) into a safe file/folder name. */
export function slugify(text) {
  return (
    text
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'untitled'
  );
}

function segmentsToFile(segments) {
  const clean = segments
    .map((s) => s.replace(/[<>:"\\|?*\x00-\x1f]/g, '_'))
    .filter((s) => s && s !== '.' && s !== '..');
  const file = path.join(LIBRARY_DIR, ...clean) + '.md';
  if (!file.startsWith(LIBRARY_DIR + path.sep)) throw new Error(`Unsafe library path: ${segments.join('/')}`);
  return file;
}

/** Saves a page. `segments` defaults to the URL-derived location. */
export async function savePage({ url, title, markdown, fetchedAt, segments = urlSegments(url) }) {
  const file = segmentsToFile(segments);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const header = `---\ntitle: ${JSON.stringify(title)}\nsource: ${JSON.stringify(url)}\nfetched: ${JSON.stringify(fetchedAt)}\n---\n\n`;
  await fs.writeFile(file, header + markdown + '\n');
  return file;
}

/** Signals readers (the MCP server) that the library changed and their cache is stale. */
export async function markUpdated() {
  await fs.mkdir(LIBRARY_DIR, { recursive: true });
  await fs.writeFile(STAMP, new Date().toISOString());
}

function parseFile(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n\n?/);
  const meta = {};
  if (m) {
    for (const line of m[1].split('\n')) {
      const i = line.indexOf(': ');
      if (i > 0) {
        try {
          meta[line.slice(0, i)] = JSON.parse(line.slice(i + 2));
        } catch {
          meta[line.slice(0, i)] = line.slice(i + 2);
        }
      }
    }
  }
  return { meta, body: m ? text.slice(m[0].length) : text };
}

async function walk(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  const out = [];
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(full)));
    else if (e.name.endsWith('.md')) out.push(full);
  }
  return out;
}

// ---------- Search index ----------

const STOPWORDS = new Set(
  `a about an and are as at be by can could do does did for from get got how i if in into is it its me my
   of on or should so that the their them then there these this to use using want was we what when where
   which who why will with would you your`.split(/\s+/),
);

/** Lowercase word tokens with stopwords removed and a light suffix stem ("forms" -> "form"). */
export function tokenize(text) {
  const out = [];
  for (const raw of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    if (raw.length < 2 || STOPWORDS.has(raw)) continue;
    out.push(stem(raw));
  }
  return out;
}

function stem(w) {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

/** Splits a Markdown body into sections at #, ## and ### headings (ignoring fenced code). */
function splitSections(body) {
  const sections = [];
  let current = { heading: '', lines: [] };
  let inFence = false;
  for (const line of body.split('\n')) {
    if (line.startsWith('```')) inFence = !inFence;
    const h = !inFence && line.match(/^#{1,3} (.+)/);
    if (h) {
      if (current.lines.join('').trim()) sections.push(current);
      current = { heading: h[1].trim(), lines: [] };
    } else {
      current.lines.push(line);
    }
  }
  if (current.lines.join('').trim() || current.heading) sections.push(current);
  return sections.map((s) => ({ heading: s.heading, text: s.lines.join('\n').trim() }));
}

function termFreq(tokens, weight, into = new Map()) {
  for (const t of tokens) into.set(t, (into.get(t) ?? 0) + weight);
  return into;
}

const TITLE_WEIGHT = 4;
const HEADING_WEIGHT = 3;

function buildIndex(docs) {
  const sections = [];
  const df = new Map();
  for (const doc of docs) {
    const titleTokens = tokenize(doc.title);
    for (const s of splitSections(doc.body)) {
      const tf = termFreq(tokenize(s.text), 1);
      termFreq(tokenize(s.heading), HEADING_WEIGHT, tf);
      termFreq(titleTokens, TITLE_WEIGHT, tf);
      let len = 0;
      for (const v of tf.values()) len += v;
      for (const t of tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
      sections.push({ doc, heading: s.heading, text: s.text, tf, len });
    }
  }
  const avgLen = sections.reduce((a, s) => a + s.len, 0) / (sections.length || 1);
  return { sections, df, avgLen };
}

let cache = { stamp: null, docs: [], index: null };

/** All stored docs, cached in memory and reloaded whenever the library changes. */
export async function loadDocs() {
  return (await load()).docs;
}

async function load() {
  const stamp = await fs.readFile(STAMP, 'utf8').catch(() => '');
  if (cache.stamp === stamp) return cache;
  const docs = [];
  for (const file of await walk(LIBRARY_DIR)) {
    const { meta, body } = parseFile(await fs.readFile(file, 'utf8'));
    const rel = path.relative(LIBRARY_DIR, file).split(path.sep);
    docs.push({
      site: rel[0],
      path: rel.join('/'),
      url: meta.source ?? null,
      title: meta.title ?? path.basename(file, '.md'),
      fetched: meta.fetched ?? null,
      body,
    });
  }
  cache = { stamp, docs, index: buildIndex(docs) };
  return cache;
}

/** Finds a doc by source URL or by library-relative path (e.g. "angular.dev/guide/signals.md"). */
export async function findDoc(ref) {
  const docs = await loadDocs();
  const clean = ref.trim().replace(/\/+$/, '').split('#')[0];
  return (
    docs.find((d) => d.url && d.url.replace(/\/+$/, '') === clean) ??
    docs.find((d) => d.path === clean || d.path === `${clean}.md` || d.path === `${clean}/index.md`) ??
    null
  );
}

/**
 * BM25 search over page sections; accepts natural-language questions.
 * Returns the best pages, each with its best-matching section as the snippet.
 */
export async function searchDocs(query, { site, limit = 10 } = {}) {
  const terms = [...new Set(tokenize(query))];
  if (terms.length === 0) return [];
  const { index } = await load();
  const N = index.sections.length;
  const k1 = 1.2;
  const b = 0.75;
  const idf = new Map(terms.map((t) => [t, Math.log(1 + (N - (index.df.get(t) ?? 0) + 0.5) / ((index.df.get(t) ?? 0) + 0.5))]));

  const best = new Map(); // doc -> { score, section }
  for (const s of index.sections) {
    if (site && s.doc.site !== site) continue;
    let score = 0;
    let matched = 0;
    for (const t of terms) {
      const f = s.tf.get(t);
      if (!f) continue;
      matched++;
      score += idf.get(t) * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * s.len) / index.avgLen)));
    }
    if (!score) continue;
    score *= 0.5 + 0.5 * (matched / terms.length); // favour sections covering more of the question
    const prev = best.get(s.doc);
    if (!prev || score > prev.score) best.set(s.doc, { score, section: s });
  }

  return [...best.entries()]
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, limit)
    .map(([d, { score, section }]) => ({
      title: d.title,
      section: section.heading && section.heading !== d.title ? section.heading : null,
      url: d.url,
      path: d.path,
      score: Math.round(score * 10) / 10,
      snippet: snippet(section.text, terms),
    }));
}

function snippet(text, terms) {
  const flat = text.replace(/\s+/g, ' ').trim();
  const lower = flat.toLowerCase();
  const hits = terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0);
  const start = hits.length ? Math.max(0, Math.min(...hits) - 100) : 0;
  return (start > 0 ? '…' : '') + flat.slice(start, start + 320) + (start + 320 < flat.length ? '…' : '');
}
