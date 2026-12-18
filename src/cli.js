#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { harvest } from './crawl.js';
import { harvestVideo, isYouTubeUrl, youtubeVideoId } from './youtube.js';
import { LIBRARY_DIR, loadDocs, searchDocs } from './store.js';
import { publishLibrary, pullLibrary, setupLibrary } from './sync.js';

const USAGE = `Usage:
  docs-harvest harvest <url> [--max 5000] [--concurrency 4]   Crawl a docs site (pages and PDFs) into Markdown
  docs-harvest harvest <pdf url> [--lang en]                   Save one PDF (--lang sets the OCR language for scans)
  docs-harvest harvest <youtube url> [--lang en]               Save a video's transcript (needs yt-dlp)
  docs-harvest list                                            Show harvested sites
  docs-harvest setup <git repo url>                            Share the library with your team through a git repo
  docs-harvest sync                                            Get the team's latest saves
  docs-harvest search <query> [--site angular.dev]             Search harvested docs

Library: ${LIBRARY_DIR} (override with DOCS_LIBRARY)`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    max: { type: 'string', default: '5000' },
    concurrency: { type: 'string', default: '4' },
    site: { type: 'string' },
    lang: { type: 'string', default: 'en' },
    help: { type: 'boolean', short: 'h' },
  },
});

const [command, ...rest] = positionals;

switch (values.help ? 'help' : command) {
  case 'harvest': {
    const url = rest[0];
    if (!url || !URL.canParse(url)) fail('harvest needs a full URL, e.g. https://angular.dev/');
    await pullLibrary().catch((err) => console.error(`Could not get the team's latest saves: ${err.message}`));
    if (isYouTubeUrl(url)) {
      if (!youtubeVideoId(url)) fail('Only single YouTube videos are supported (not playlists or channels).');
      try {
        const v = await harvestVideo(url, { lang: values.lang });
        console.log(`Saved "${v.title}" (${v.cues} caption lines, ${v.captions} captions) to ${v.file}`);
        await share(`Add video: ${v.title}`);
      } catch (err) {
        console.error(err.message);
        process.exitCode = 1;
      }
      break;
    }
    const maxPages = positiveInt(values.max, '--max');
    const concurrency = positiveInt(values.concurrency, '--concurrency');
    console.log(`Harvesting ${url} into ${LIBRARY_DIR}`);
    const t0 = Date.now();
    const r = await harvest(url, { maxPages, concurrency, lang: values.lang });
    console.log(
      `Done in ${Math.round((Date.now() - t0) / 1000)}s: ${r.saved} saved, ${r.skipped} skipped, ${r.failed} failed.` +
        (r.limitReached ? ` Stopped at --max ${maxPages}; more pages remain.` : ''),
    );
    process.exitCode = r.saved === 0 ? 1 : 0;
    if (r.saved) await share(`Add ${r.saved} pages from ${url}`);
    break;
  }
  case 'setup': {
    const remote = rest[0];
    if (!remote) fail('setup needs the team library git URL, e.g. https://github.com/acme/docs-library.git');
    await setupLibrary(remote);
    console.log(`Library at ${LIBRARY_DIR} is now shared through ${remote}.`);
    break;
  }
  case 'sync': {
    if (!(await pullLibrary())) {
      console.log('Library is not shared (run setup first).');
      break;
    }
    await share('Sync local saves');
    console.log('Library is up to date with the team.');
    break;
  }
  case 'list': {
    const bySite = new Map();
    for (const d of await loadDocs()) bySite.set(d.site, (bySite.get(d.site) ?? 0) + 1);
    if (bySite.size === 0) console.log('Library is empty. Run: docs-harvest harvest <url>');
    for (const [site, n] of bySite) console.log(`${site}\t${n} pages`);
    break;
  }
  case 'search': {
    const query = rest.join(' ');
    if (!query) fail('search needs a query');
    for (const r of await searchDocs(query, { site: values.site })) {
      console.log(`${r.title}${r.section ? ` › ${r.section}` : ''}\n  ${r.url}\n  ${r.snippet}\n`);
    }
    break;
  }
  default:
    console.log(USAGE);
    if (command && command !== 'help') process.exitCode = 1;
}

async function share(message) {
  try {
    if (await publishLibrary(message)) console.log('Shared with the team.');
  } catch (err) {
    console.error(`Saved locally, but sharing failed: ${err.message}\nRun "docs-harvest sync" later to retry.`);
    process.exitCode = 1;
  }
}

function positiveInt(raw, name) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) fail(`${name} must be a positive integer`);
  return n;
}

function fail(msg) {
  console.error(`${msg}\n\n${USAGE}`);
  process.exit(1);
}
