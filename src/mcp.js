#!/usr/bin/env node
// MCP server (stdio) that lets agents browse and search the harvested documentation library.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { findDoc, loadDocs, searchDocs } from './store.js';
import { pullLibrary } from './sync.js';

const server = new McpServer({ name: 'docs-library', version: '1.0.0' });
const text = (t) => ({ content: [{ type: 'text', text: t }] });

server.registerTool(
  'list_sources',
  {
    description: 'List the sources in the local library (documentation sites, plus "youtube" for saved video transcripts) with page counts.',
    inputSchema: {},
  },
  async () => {
    const sites = new Map();
    for (const d of await loadDocs()) {
      const s = sites.get(d.site) ?? { site: d.site, pages: 0, lastFetched: '' };
      s.pages++;
      if (d.fetched > s.lastFetched) s.lastFetched = d.fetched;
      sites.set(d.site, s);
    }
    if (sites.size === 0) return text('The library is empty. Harvest a site first with: docs-harvest harvest <url>');
    return text(JSON.stringify([...sites.values()], null, 2));
  },
);

server.registerTool(
  'list_pages',
  {
    description:
      'List pages of a harvested site (title, url, path). Use prefix to browse a section, e.g. "angular.dev/guide/forms".',
    inputSchema: {
      site: z.string().describe('Site folder from list_sources, e.g. "angular.dev"'),
      prefix: z.string().optional().describe('Only paths starting with this, e.g. "angular.dev/guide"'),
      limit: z.number().int().min(1).max(2000).default(200),
    },
  },
  async ({ site, prefix, limit }) => {
    const pages = (await loadDocs())
      .filter((d) => d.site === site && (!prefix || d.path.startsWith(prefix)))
      .sort((a, b) => a.path.localeCompare(b.path));
    if (pages.length === 0) return text(`No pages found for site "${site}"${prefix ? ` with prefix "${prefix}"` : ''}.`);
    const lines = pages.slice(0, limit).map((d) => `${d.path}\t${d.title}\t${d.url}`);
    if (pages.length > limit) lines.push(`… ${pages.length - limit} more; narrow with prefix or raise limit.`);
    return text(lines.join('\n'));
  },
);

server.registerTool(
  'search_docs',
  {
    description:
      'Search the harvested documentation and YouTube transcripts. Accepts natural-language questions ' +
      '(e.g. "how do I create a reactive form with signals"). Returns the best pages with the matching ' +
      'section and a snippet; then call read_page for full content.',
    inputSchema: {
      query: z.string().min(1).describe('A question or keywords'),
      site: z.string().optional().describe('Restrict to one source from list_sources, e.g. "angular.dev" or "youtube"'),
      limit: z.number().int().min(1).max(50).default(10),
    },
  },
  async ({ query, site, limit }) => {
    const results = await searchDocs(query, { site, limit });
    if (results.length === 0) return text(`No results for "${query}".`);
    return text(results.map((r) => `## ${r.title}${r.section ? ` › ${r.section}` : ''}\nurl: ${r.url}\npath: ${r.path}\n${r.snippet}`).join('\n\n'));
  },
);

server.registerTool(
  'read_page',
  {
    description: 'Read the full Markdown of a harvested page by its source URL or library path.',
    inputSchema: {
      ref: z.string().min(1).describe('Source URL (https://angular.dev/guide/signals) or path (angular.dev/guide/signals.md)'),
    },
  },
  async ({ ref }) => {
    const doc = await findDoc(ref);
    if (!doc) return { ...text(`No harvested page matches "${ref}". Try search_docs or list_pages.`), isError: true };
    return text(`source: ${doc.url}\nfetched: ${doc.fetched}\n\n${doc.body}`);
  },
);

await server.connect(new StdioServerTransport());
// Pick up the team's latest saves in the background; searches use the new pages once the pull lands.
pullLibrary().catch((err) => console.error(`docs-library: could not sync the team library: ${err.message}`));
