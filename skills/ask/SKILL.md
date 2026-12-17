---
name: ask
description: Answer questions from the team docs library (saved documentation sites and YouTube transcripts). Use when the user types /docs:ask, asks about "our docs" / "the docs library", or asks about something saved in it.
argument-hint: "<question> | list"
allowed-tools: mcp__plugin_docs_docs-library__search_docs, mcp__plugin_docs_docs-library__read_page, mcp__plugin_docs_docs-library__list_pages, mcp__plugin_docs_docs-library__list_sources
---

# Ask the docs library

The user's request: $ARGUMENTS

## `list`, or no request: show what's in the library

Call `list_sources` and show the sources as a short list with page counts. If there was no request, end by asking what they want to know. If the library is empty, say they can save a site or video with `/docs:add <url>`, and join the team library with `/docs:setup <repo url>`.

## Otherwise: answer the question

1. Call `search_docs` with the user's question as written. Add `site` only if they named a source.
2. Read the best one to three results with `read_page`. Snippets alone are not enough to answer from.
3. Answer conversationally in the user's language:
   - Start with the direct answer, then the detail that matters. Include code examples from the docs when the question is about how to do something.
   - Use only what the pages say. If the library doesn't cover it, say so plainly and suggest `/docs:add <url>` for a source that would. Don't fill gaps from general knowledge without saying that's what you're doing.
   - End with a short **Sources** list of the page titles as links. For YouTube results, link the timestamp from the transcript paragraph you used, e.g. `[Skydive intro (02:15)](https://www.youtube.com/watch?v=…&t=135s)`.
4. Never paste raw search output, scores or file paths at the user.
