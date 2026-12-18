import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

// The library location is read at import time, so point it at a temp dir first.
process.env.DOCS_LIBRARY = await fs.mkdtemp(path.join(os.tmpdir(), 'docs-harvester-test-'));
const { savePage, markUpdated, searchDocs, findDoc } = await import('../src/store.js');
const { youtubeVideoId, parseJson3, videoToMarkdown } = await import('../src/youtube.js');
const { pdfTitle, pdfToMarkdown, scannedPages, tesseractLang } = await import('../src/pdf.js');
const { urlSegments } = await import('../src/store.js');

test.after(() => fs.rm(process.env.DOCS_LIBRARY, { recursive: true, force: true }));

test('youtubeVideoId understands common URL forms', () => {
  const id = 'dQw4w9WgXcQ';
  for (const u of [
    `https://www.youtube.com/watch?v=${id}&list=PL123`,
    `https://youtu.be/${id}?t=10`,
    `https://m.youtube.com/watch?v=${id}`,
    `https://www.youtube.com/shorts/${id}`,
    `https://www.youtube.com/embed/${id}`,
  ]) {
    assert.equal(youtubeVideoId(u), id, u);
  }
  assert.equal(youtubeVideoId('https://angular.dev/guide'), null);
  assert.equal(youtubeVideoId('https://www.youtube.com/playlist?list=PL123'), null);
  assert.equal(youtubeVideoId('https://www.youtube.com/watch?v=tooshort'), null);
  assert.equal(youtubeVideoId('https://evil.com/watch?v=dQw4w9WgXcQ'), null);
});

test('videoToMarkdown splits transcript by chapters with timestamp links', () => {
  const cues = parseJson3({
    events: [
      { tStartMs: 0, segs: [{ utf8: 'Welcome to' }, { utf8: ' the\nvideo' }] },
      { tStartMs: 1000, segs: [{ utf8: '\n' }] },
      { tStartMs: 70_000, segs: [{ utf8: 'Signals are reactive values' }] },
    ],
  });
  assert.deepEqual(cues.map((c) => c.text), ['Welcome to the video', 'Signals are reactive values']);

  const md = videoToMarkdown(
    {
      id: 'dQw4w9WgXcQ',
      title: 'Signals intro',
      channel: 'Angular',
      duration: 120,
      upload_date: '20261201',
      chapters: [
        { start_time: 0, title: 'Intro' },
        { start_time: 60, title: 'Signals' },
      ],
    },
    cues,
  );
  assert.match(md, /^# Signals intro/);
  assert.match(md, /- Published: 2026-12-01/);
  assert.match(md, /### Intro\n\n\[00:00\]\(https:\/\/www\.youtube\.com\/watch\?v=dQw4w9WgXcQ&t=0s\) Welcome to the video/);
  assert.match(md, /### Signals\n\n\[01:10\]\(.*&t=70s\) Signals are reactive values/);
});

test('search answers natural-language questions and finds videos', async () => {
  await savePage({
    url: 'https://example.dev/guide/forms/signals',
    title: 'Forms with Signals',
    markdown: '# Forms with Signals\n\n## Creating a form\n\nCreate a reactive form model with signals using form().',
    fetchedAt: 'now',
  });
  await savePage({
    url: 'https://example.dev/guide/http',
    title: 'HTTP client',
    markdown: '# HTTP client\n\nMake requests. Forms are not covered here.',
    fetchedAt: 'now',
  });
  await savePage({
    url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    title: 'Routing deep dive',
    markdown: '# Routing deep dive\n\n## Transcript\n\n### Intro\n\nToday we lazy load routes.',
    fetchedAt: 'now',
    segments: ['youtube', 'angular', 'routing-deep-dive-dQw4w9WgXcQ'],
  });
  await markUpdated();

  const [top] = await searchDocs('how do I create a reactive form with signals');
  assert.equal(top.url, 'https://example.dev/guide/forms/signals');
  assert.equal(top.section, 'Creating a form');

  const [video] = await searchDocs('lazy loading routes', { site: 'youtube' });
  assert.equal(video.path, 'youtube/angular/routing-deep-dive-dQw4w9WgXcQ.md');
  assert.equal((await findDoc('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).title, 'Routing deep dive');
});

test('PDFs are titled and split into page sections', () => {
  const url = 'https://example.com/manuales/KWALKIE6BFS.pdf';
  assert.deepEqual(urlSegments(url), ['example.com', 'manuales', 'KWALKIE6BFS']);

  assert.equal(pdfTitle('Microsoft Word - Radio manual.docx', url), 'Radio manual');
  assert.equal(pdfTitle('', url), 'KWALKIE6BFS');
  assert.equal(pdfTitle(undefined, url), 'KWALKIE6BFS');

  const md = pdfToMarkdown({ title: 'Radio manual', url, pages: ['Intro  \n\n\n\nWelcome', '   ', 'Channels'] });
  assert.match(md, /^# Radio manual\n\n- PDF: https:\/\/example\.com\/manuales\/KWALKIE6BFS\.pdf\n- Pages: 3/);
  assert.match(md, /## Page 1\n\nIntro\n\nWelcome/);
  assert.doesNotMatch(md, /## Page 2/);
  assert.match(md, /## Page 3\n\nChannels$/);
});

test('scanned pages are picked for OCR and --lang maps to Tesseract models', () => {
  const pages = [
    { textLength: 1200, imageCoverage: 0.9 }, // text with a big photo: keep its text
    { textLength: 0, imageCoverage: 1 }, // a scan
    { textLength: 3, imageCoverage: 0.8 }, // a scan with a stamped page number
    { textLength: 0, imageCoverage: 0 }, // blank page: nothing to read
  ];
  assert.deepEqual(scannedPages(pages), [2, 3]);
  assert.equal(tesseractLang('es'), 'spa');
  assert.equal(tesseractLang('pt-BR'), 'por');
  assert.throws(() => tesseractLang('xx'), /Supported: /);
});
