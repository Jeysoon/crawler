---
name: add
description: Save a documentation site, a PDF or a YouTube video's transcript into the team docs library. Use when the user types /docs:add or asks to add, save or harvest a docs link or video.
argument-hint: "<url> [--lang es]"
disable-model-invocation: true
allowed-tools: Bash(docs-harvest harvest:*)
---

# Add to the docs library

The user's request: $ARGUMENTS

Run the harvester with the URL in single quotes. Pass `--lang <code>` only when the user gave one, or when a PDF they are adding is clearly in another language (e.g. a Spanish manual: `--lang es`):

```bash
docs-harvest harvest '<url>'
```

- A documentation site saves every page under that link's path and can take several minutes, so use a long timeout (10 minutes). A YouTube link saves that one video's transcript. A PDF link saves that PDF's text, and a site crawl also saves the PDFs it links to. Scanned PDFs are read with OCR, in the `--lang` language.
- When it finishes, say in one or two sentences what was saved (the page count, or the video or PDF title) and whether it was shared with the team ("Shared with the team." in the output).
- If it fails, explain the error in plain words:
  - Rate-limited by YouTube: wait a few minutes and try again.
  - No captions in that language: the error lists the languages that work with `--lang`.
  - `yt-dlp is not installed`: they need `brew install yt-dlp` (macOS) or `pipx install yt-dlp`.
  - OCR does not support that `--lang`: the error lists the languages that work.
  - PDF has no text, and OCR found none either: the file is blank or unreadable.
  - Sharing failed: the save is kept locally and is retried on the next add.
