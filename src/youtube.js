// YouTube video -> Markdown transcript, using yt-dlp to fetch metadata and captions.
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { markUpdated, savePage, slugify } from './store.js';

const run = promisify(execFile);
const BLOCK_SECONDS = 300; // section length when the video has no chapters
const PARAGRAPH_SECONDS = 45;

const YOUTUBE_HOSTS = new Set(['youtube.com', 'youtu.be', 'youtube-nocookie.com']);

function youtubeHost(raw) {
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^(www|m|music)\./, '');
    return YOUTUBE_HOSTS.has(host) ? { u, host } : null;
  } catch {
    return null;
  }
}

export const isYouTubeUrl = (raw) => youtubeHost(raw) !== null;

/** Returns the 11-char video id for any common YouTube URL form, or null. */
export function youtubeVideoId(raw) {
  const yt = youtubeHost(raw);
  if (!yt) return null;
  const { u, host } = yt;
  let id = null;
  if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = u.searchParams.get('v') ?? u.pathname.match(/^\/(?:shorts|live|embed|v)\/([^/]+)/)?.[1] ?? null;
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

function timestamp(seconds) {
  const s = Math.floor(seconds);
  const hh = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return hh ? `${hh}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Caption cues ({ start, text }) from yt-dlp's json3 subtitle format. */
export function parseJson3(json) {
  const cues = [];
  for (const ev of json.events ?? []) {
    if (!ev.segs) continue;
    const text = ev.segs.map((s) => s.utf8 ?? '').join('').replace(/\s+/g, ' ').trim();
    if (text) cues.push({ start: (ev.tStartMs ?? 0) / 1000, text });
  }
  return cues;
}

/** Builds the Markdown document: metadata, description, then the transcript split into sections. */
export function videoToMarkdown(info, cues) {
  const url = `https://www.youtube.com/watch?v=${info.id}`;
  const link = (sec) => `[${timestamp(sec)}](${url}&t=${Math.floor(sec)}s)`;

  const chapters = info.chapters?.length
    ? info.chapters.map((c) => ({ start: c.start_time, title: c.title }))
    : Array.from({ length: Math.max(1, Math.ceil((info.duration ?? 0) / BLOCK_SECONDS)) }, (_, i) => ({
        start: i * BLOCK_SECONDS,
        title: `${timestamp(i * BLOCK_SECONDS)} – ${timestamp(Math.min((i + 1) * BLOCK_SECONDS, info.duration ?? 0))}`,
      }));

  const out = [`# ${info.title}`, ''];
  out.push(`- Channel: ${info.channel ?? info.uploader ?? 'unknown'}`);
  if (info.upload_date) out.push(`- Published: ${info.upload_date.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3')}`);
  if (info.duration) out.push(`- Duration: ${timestamp(info.duration)}`);
  out.push(`- Video: ${url}`, '');
  if (info.description?.trim()) out.push('## Description', '', info.description.trim(), '');

  out.push('## Transcript', '');
  chapters.forEach((ch, i) => {
    const end = chapters[i + 1]?.start ?? Infinity;
    const inChapter = cues.filter((c) => c.start >= ch.start && c.start < end);
    if (!inChapter.length) return;
    out.push(`### ${ch.title}`, '');
    let para = null;
    for (const cue of inChapter) {
      if (!para || cue.start - para.start >= PARAGRAPH_SECONDS) {
        if (para) out.push(`${link(para.start)} ${para.text.join(' ')}`, '');
        para = { start: cue.start, text: [] };
      }
      para.text.push(cue.text);
    }
    out.push(`${link(para.start)} ${para.text.join(' ')}`, '');
  });
  return out.join('\n').trim();
}

/**
 * Chooses exactly one caption track so only one subtitle request is made (YouTube rate-limits these):
 * creator-written subtitles first, then automatic captions in the spoken language, then auto-translated.
 * Returns { lang, auto } or null.
 */
export function pickCaptionTrack(info, lang) {
  const manual = Object.keys(info.subtitles ?? {});
  const auto = Object.keys(info.automatic_captions ?? {});
  const manualMatch = manual.find((l) => l === lang) ?? manual.find((l) => l.startsWith(`${lang}-`));
  if (manualMatch) return { lang: manualMatch, auto: false };
  if (auto.includes(`${lang}-orig`)) return { lang: `${lang}-orig`, auto: true };
  if (auto.includes(lang)) return { lang, auto: true };
  return null;
}

function availableLanguages(info) {
  const manual = Object.keys(info.subtitles ?? {}).filter((l) => l !== 'live_chat');
  const spoken = Object.keys(info.automatic_captions ?? {})
    .filter((l) => l.endsWith('-orig'))
    .map((l) => l.replace(/-orig$/, ''));
  return [...new Set([...manual, ...spoken])];
}

async function ytdlp(args) {
  try {
    return await run('yt-dlp', args, { maxBuffer: 64 * 1024 * 1024, timeout: 120_000 });
  } catch (err) {
    if (err.code === 'ENOENT') throw new Error('yt-dlp is not installed. Install it with: brew install yt-dlp');
    const msg = (err.stderr || err.message).trim().split('\n').at(-1);
    if (msg.includes('429')) {
      throw new Error('YouTube is rate-limiting requests from your network (HTTP 429). Wait a few minutes and try again.');
    }
    throw new Error(`yt-dlp failed: ${msg}`);
  }
}

/**
 * Downloads a video's captions and saves them to library/youtube/<channel>/<title>-<id>.md.
 * @param {string} rawUrl any YouTube video URL
 * @param {{ lang?: string }} opts caption language code (default "en")
 */
export async function harvestVideo(rawUrl, { lang = 'en' } = {}) {
  const id = youtubeVideoId(rawUrl);
  if (!id) throw new Error(`Not a YouTube video URL: ${rawUrl}`);
  if (!/^[a-z]{2,3}(-[A-Za-z]+)?$/.test(lang)) throw new Error(`Invalid language code: ${lang}`);
  const url = `https://www.youtube.com/watch?v=${id}`;

  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'docs-harvester-yt-'));
  try {
    // 1) Metadata, including which caption tracks exist.
    const { stdout } = await ytdlp(['--skip-download', '--no-playlist', '--dump-single-json', '--', url]);
    const info = JSON.parse(stdout);
    const track = pickCaptionTrack(info, lang);
    if (!track) {
      const langs = availableLanguages(info);
      throw new Error(
        `No "${lang}" captions for this video.` +
          (langs.length ? ` Available: ${langs.join(', ')} (use --lang <code>).` : ' It has no captions at all.'),
      );
    }

    // 2) Exactly that one track, reusing the metadata instead of fetching it again.
    const infoFile = path.join(tmp, 'info.json');
    await fs.writeFile(infoFile, stdout);
    await ytdlp([
      '--load-info-json', infoFile,
      '--skip-download',
      track.auto ? '--write-auto-subs' : '--write-subs',
      '--sub-langs', track.lang,
      '--sub-format', 'json3',
      '--output', path.join(tmp, 'captions.%(ext)s'),
    ]);
    const captionFile = (await fs.readdir(tmp)).find((f) => f.endsWith('.json3'));
    if (!captionFile) throw new Error(`yt-dlp did not produce the "${track.lang}" captions.`);
    const cues = parseJson3(JSON.parse(await fs.readFile(path.join(tmp, captionFile), 'utf8')));

    const saved = await savePage({
      url,
      title: info.title,
      markdown: videoToMarkdown(info, cues),
      fetchedAt: new Date().toISOString(),
      segments: ['youtube', slugify(info.channel ?? info.uploader ?? 'unknown'), `${slugify(info.title)}-${id}`],
    });
    await markUpdated();
    return { file: saved, title: info.title, cues: cues.length, captions: track.lang + (track.auto ? ' (automatic)' : '') };
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
}
