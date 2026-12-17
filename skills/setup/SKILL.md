---
name: setup
description: Connect this computer to the team's shared docs library git repo, or pull the team's latest saves. Use when the user types /docs:setup.
argument-hint: "<team library git repo url> | sync"
disable-model-invocation: true
allowed-tools: Bash(docs-harvest setup:*), Bash(docs-harvest sync)
---

# Set up the team docs library

The user's request: $ARGUMENTS

- If they gave a git repo URL, run `docs-harvest setup '<url>'`. It downloads the team library to `~/.docs-library` (or uploads their existing local saves into it) and from then on every `/docs:add` is shared automatically.
- If they said `sync` or gave nothing, run `docs-harvest sync` to get the latest saves. If it says the library is not shared, ask for the team library repo URL.

If git can't reach the repo, it's usually access: they need to be added to the repo, and signed in to GitHub with git (for example `gh auth login`, or an SSH key with a `git@github.com:…` URL). Report the outcome in one or two plain sentences.
