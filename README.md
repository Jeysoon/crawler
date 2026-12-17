# docs-harvester

Crawl any documentation website (or save a YouTube video's transcript) into organized Markdown files, then let your agents search and read them through an MCP server.

## Harvest a site

```bash
npm install
node src/cli.js harvest https://angular.dev/                 # whole site
node src/cli.js harvest https://react.dev/reference/react    # only that section
node src/cli.js list                                         # what's in the library
node src/cli.js search "how do I create a reactive form with signals" --site angular.dev
```

Options: `--max <pages>` (default 5000), `--concurrency <n>` (default 4).

Always wrap URLs in quotes: zsh treats `?` and `&` in an unquoted URL as special characters.

How a site harvest works:
- Scope is the start URL's host and path: `https://site.com/docs` only collects pages under `/docs`.
- Pages are discovered from `sitemap.xml` (or the sitemaps listed in `robots.txt`) and by following links.
- `robots.txt` disallow rules for `*` are respected; redirect stubs are followed, not saved.
- The main content (`<main>`/`<article>`) is converted to Markdown; nav, sidebars, TOCs and footers are dropped. Links are rewritten to absolute URLs.
- Re-running a harvest overwrites pages with fresh copies.

## Save a YouTube video

Requires [yt-dlp](https://github.com/yt-dlp/yt-dlp) (`brew install yt-dlp`).

```bash
node src/cli.js harvest 'https://www.youtube.com/watch?v=VIDEO_ID'
node src/cli.js harvest 'https://youtu.be/VIDEO_ID' --lang es      # Spanish captions
```

The transcript is saved to `library/youtube/<channel>/<title>-<id>.md` with the title, channel, date, description and the transcript. The transcript is split by the video's chapters (or every 5 minutes), and each paragraph has a timestamp link that jumps to that moment in the video. It prefers captions written by the creator over automatic ones. Videos without captions can't be saved, and only single videos are supported (no playlists or channels).

## Library layout

```
library/
  angular.dev/
    index.md
    guide/
      signals.md
      signals/effect.md
    api/core/signal.md
```

Each file starts with frontmatter (`title`, `source`, `fetched`). Set `DOCS_LIBRARY=/some/dir` to store it elsewhere (use the same value for the MCP server).

## Ask in Claude Code with `/docs`

`skills/docs` is a Claude Code skill that answers in plain language from your library, with source links:

```
/docs how do I create a reactive form with signals
/docs add 'https://www.youtube.com/watch?v=VIDEO_ID'
/docs list
```

Install it for all projects by linking it into your user skills (it needs the MCP server below):

```bash
ln -s "$PWD/skills/docs" ~/.claude/skills/docs
```

The skill assumes the repo lives at `~/Documents/Development/Lab/docs-harvester`; edit the paths in `SKILL.md` if yours is elsewhere.

## MCP server

Tools exposed to agents:

| Tool | What it does |
| --- | --- |
| `list_sources` | Harvested sites (and `youtube`) with page counts and last fetch time |
| `list_pages` | Browse a site's pages, optionally by path prefix (`angular.dev/guide/forms`) |
| `search_docs` | Natural-language search (BM25 over page sections) with the matching section and a snippet; optionally limited to one source |
| `read_page` | Full Markdown of a page, by source URL or library path |

Register with Claude Code (available in every project):

```bash
claude mcp add --scope user docs-library -- node /absolute/path/to/docs-harvester/src/mcp.js
```

Other MCP clients (Claude Desktop, Cursor, …):

```json
{ "mcpServers": { "docs-library": { "command": "node", "args": ["/absolute/path/to/docs-harvester/src/mcp.js"] } } }
```

The server picks up new harvests automatically; no restart needed.
