# docs: a team docs library for Claude Code

Save documentation sites, PDFs and YouTube video transcripts as Markdown, share them with your team through a git repo, and ask Claude questions about them.

```
/docs:add https://angular.dev/
/docs:add https://www.youtube.com/watch?v=VIDEO_ID
/docs:add https://example.com/manual.pdf
/docs:ask how do I create a reactive form with signals
```

## Install (each teammate, once)

Needs Claude Code, Node.js 20+, git, and for YouTube videos [yt-dlp](https://github.com/yt-dlp/yt-dlp) (`brew install yt-dlp`).

In Claude Code:

```
/plugin marketplace add Jeysoon/crawler
/plugin install docs@crawler
```

Restart Claude Code, then join the team library:

```
/docs:setup https://github.com/<org>/<team-docs-library>.git
```

You need access to that repo, and git must be signed in to GitHub (`gh auth login`, or use an SSH URL).

## Commands

| Command | What it does |
| --- | --- |
| `/docs:ask <question>` | Answers from the library in plain language, with source links (video links jump to the right timestamp). `/docs:ask list` shows what's saved. |
| `/docs:add <url>` | Saves a docs site (every page under that link's path), a PDF's text, or a YouTube video's transcript, then shares it with the team. Add `--lang es` for non-English captions or scanned PDFs. |
| `/docs:setup <repo url>` | Connects this computer to the team library. `/docs:setup sync` gets the latest saves. |

Claude can also use the library on its own while working: ask it something like "check our docs library for how routing guards work".

## How it works

- **Library:** `~/.docs-library/<site>/<url path>.md` for web pages and PDFs and `~/.docs-library/youtube/<channel>/<title>-<id>.md` for videos. Each file has frontmatter with `title`, `source` and `fetched`. Set `DOCS_LIBRARY` to use another folder.
- **Team sharing:** the library is a git repo. Every save pulls first, then commits and pushes. Claude pulls the team's latest saves each time a session starts. If two people save the same page, the newer download wins.
- **Crawling:** it stays on the start URL's host and path, finds pages from `sitemap.xml` and links, respects `robots.txt`, follows redirect stubs, and keeps only the main content (no nav, sidebars or footers). It stops at 5000 pages per run.
- **YouTube:** it uses captions written by the creator first, then automatic captions in the spoken language. The transcript is split by chapter (or every 5 minutes) with timestamp links. Videos without captions, playlists and channels aren't supported.
- **PDFs:** a link to a PDF saves that file, and a docs site crawl also saves the PDFs it links to (on the same host and path). PDFs are recognized by their content, so links without `.pdf` work too. Each PDF gets a section per page. Scanned pages are read with OCR (Tesseract): pass `--lang es` (etc.) for non-English scans. Each OCR language model (a few MB) downloads once on first use to `~/.cache/docs-harvester/tesseract`. PDFs over 100 MB are skipped.
- **Search:** BM25 ranking over page sections, so natural-language questions work. It matches words, not meaning.
- **MCP tools** (server `docs-library`): `list_sources`, `list_pages`, `search_docs`, `read_page`.

## Without the plugin

The same features from a terminal, after `npm install` in this repo:

```bash
node src/cli.js harvest 'https://angular.dev/'           # quote URLs: zsh breaks on ? and &
node src/cli.js harvest 'https://youtu.be/VIDEO_ID' --lang es
node src/cli.js harvest 'https://example.com/manual.pdf' --lang es   # --lang is the OCR language for scans
node src/cli.js search "how do I create a reactive form with signals" --site angular.dev
node src/cli.js setup https://github.com/<org>/<team-docs-library>.git
node src/cli.js sync
node src/cli.js list
```

Other MCP clients (Claude Desktop, Cursor, …) can use the library read-only:

```json
{ "mcpServers": { "docs-library": { "command": "node", "args": ["/absolute/path/to/crawler/src/mcp.js"] } } }
```

## Development

```bash
npm install
npm test
claude plugin validate .
```
