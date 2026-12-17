// HTML page -> { title, markdown, links }.
import * as cheerio from 'cheerio';
import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

const CONTENT_ROOTS = ['main', 'article', '[role="main"]', '#content', '.content', 'body'];
const NOISE =
  'script, style, noscript, template, svg, iframe, form, button, nav, aside, footer, ' +
  '[role="navigation"], [role="banner"], [role="contentinfo"], [aria-hidden="true"], ' +
  '[class*="breadcrumb"], [class*="table-of-contents"]';
// Custom elements (e.g. <docs-breadcrumb>) can't be matched by a CSS substring selector.
const NOISE_TAG = /breadcrumb|table-of-contents|(^|-)toc($|-)/;

const turndown = new TurndownService({
  headingStyle: 'atx',
  codeBlockStyle: 'fenced',
  bulletListMarker: '-',
});
turndown.use(gfm);
// In-page anchor links (heading permalinks, "#section") carry no value outside the page.
turndown.addRule('inPageAnchor', {
  filter: (node) => node.nodeName === 'A' && (node.getAttribute('href') || '').startsWith('#'),
  replacement: (content) => content,
});
// Icon-only links (e.g. "Edit this page" pencils) render as empty "[](...)".
turndown.addRule('emptyLink', {
  filter: (node) => node.nodeName === 'A' && !node.textContent.trim() && !node.querySelector('img'),
  replacement: () => '',
});

function absolutize(value, base) {
  try {
    return new URL(value, base).href;
  } catch {
    return null;
  }
}

export function htmlToDoc(html, pageUrl) {
  const $ = cheerio.load(html);
  // Relative URLs resolve against <base href> when the page declares one (angular.dev uses "/").
  const base = absolutize($('base[href]').attr('href') ?? pageUrl, pageUrl) ?? pageUrl;

  // <meta http-equiv="refresh"> stubs are redirects: report the target instead of a page.
  const refresh = $('meta[http-equiv="refresh" i]').attr('content')?.match(/url\s*=\s*['"]?([^'"\s]+)/i);
  if (refresh) {
    const target = absolutize(refresh[1], base);
    return { title: '', markdown: '', links: target ? [target] : [] };
  }

  // Links are collected from the whole page (nav included) so the crawler can discover siblings.
  const links = new Set();
  $('a[href]').each((_, el) => {
    const abs = absolutize($(el).attr('href'), base);
    if (abs) links.add(abs.split('#')[0]);
  });

  const title =
    $('main h1, article h1, h1').first().text().trim() ||
    $('title').text().trim() ||
    new URL(pageUrl).pathname;

  const root = $(CONTENT_ROOTS.find((sel) => $(sel).length) ?? 'body').first();
  root.find(NOISE).remove();
  if (root.is('body')) root.find('header').remove();
  root.find('*').each((_, el) => {
    if (NOISE_TAG.test(el.tagName ?? '')) $(el).remove();
  });

  root.find('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (href.startsWith('#')) return;
    const abs = absolutize(href, base);
    if (abs) $(el).attr('href', abs);
  });
  root.find('img[src]').each((_, el) => {
    const abs = absolutize($(el).attr('src'), base);
    if (abs) $(el).attr('src', abs);
  });

  const markdown = turndown
    .turndown($.html(root))
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { title, markdown, links: [...links] };
}
