---
name: add
description: Save a documentation site or a YouTube video's transcript into the team docs library. Use when the user types /docs:add or asks to add, save or harvest a docs link or video.
argument-hint: "<url> [--lang es]"
disable-model-invocation: true
allowed-tools: Bash(docs-harvest harvest:*)
---

# Add to the docs library

The user's request: $ARGUMENTS

Run the harvester with the URL in single quotes. Pass `--lang <code>` only when the user gave one:

```bash
docs-harvest harvest '<url>'
```

- A documentation site saves every page under that link's path and can take several minutes, so use a long timeout (10 minutes). A YouTube link saves that one video's transcript.
- When it finishes, say in one or two sentences what was saved (the page count, or the video title) and whether it was shared with the team ("Shared with the team." in the output).
- If it fails, explain the error in plain words:
  - Rate-limited by YouTube: wait a few minutes and try again.
  - No captions in that language: the error lists the languages that work with `--lang`.
  - `yt-dlp is not installed`: they need `brew install yt-dlp` (macOS) or `pipx install yt-dlp`.
  - Sharing failed: the save is kept locally and is retried on the next add.
