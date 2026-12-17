---
name: docs
description: Answer questions from the user's personal docs library (harvested documentation sites and YouTube transcripts), or add a new link to it. Use when the user types /docs, asks about "my docs" / "my library", or asks about something they have harvested.
argument-hint: "<question> | add <url> [--lang es] | list"
allowed-tools: mcp__docs-library__search_docs, mcp__docs-library__read_page, mcp__docs-library__list_pages, mcp__docs-library__list_sources, Bash(node ~/Documents/Development/Lab/docs-harvester/src/cli.js harvest:*)
---

# Docs library

The user's request: $ARGUMENTS

Pick the mode from the request.

## `add <url>`: save a new source

Run the harvester. Always single-quote the URL, and pass `--lang <code>` only when the user gave one:

```bash
node ~/Documents/Development/Lab/docs-harvester/src/cli.js harvest '<url>'
```

Documentation sites can take several minutes, so run it with a long timeout. When it finishes, say what was saved in one or two sentences (the page count, or the video title). If it fails, explain the error in plain words. A rate-limit error means waiting a few minutes; a missing-captions error lists the languages that can be used with `--lang`.

## `list`, or no request: show what's in the library

Call `list_sources` and show the sources as a short list with page counts. If there was no request, end by asking what they want to know.

## Anything else: answer the question

1. Call `search_docs` with the user's question as written. Add `site` only if they named a source.
2. Read the best one to three results with `read_page`. Snippets alone are not enough to answer from.
3. Answer conversationally in the user's language:
   - Start with the direct answer, then the detail that matters. Include code examples from the docs when the question is about how to do something.
   - Use only what the pages say. If the library doesn't cover it, say so plainly and suggest `/docs add <url>` for a source that would. Don't fill gaps from general knowledge without saying that's what you're doing.
   - End with a short **Sources** list of the page titles as links. For YouTube results, link the timestamp from the transcript paragraph you used, e.g. `[Skydive intro (02:15)](https://www.youtube.com/watch?v=…&t=135s)`.
4. Never paste raw search output, scores or file paths at the user.
