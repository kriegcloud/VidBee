---
type: Plan
title: Runtime performance plan
description: Lanes that make the fixes, then review, proof and installation.
---

# Plan

Each lane owns its files, works on its own branch and is merged into `t3/runtime-performance-audit`. Fixes are named by their inventory IDs.

| # | Step | Status |
| --- | --- | --- |
| 1 | Figures of the build before the work | done |
| 2 | Build: schema names, bundling, minified renderer, package contents | done |
| 3 | Start: second launch, listeners, yt-dlp wait, share page, languages, layout renders | done |
| 4 | Library scan and its queries | done |
| 5 | Face recognition | done |
| 6 | Parties screens and tile pictures | done |
| 7 | Downloads screens | done |
| 8 | Download queue, profile maps and process log | done |
| 9 | Messages between main process and window | done |
| 10 | Transcripts, chats and AI settings | done |
| 11 | Transcript, chat and subscription screens | done |
| 12 | Converted videos, posters and temporary files | done |
| 13 | Findings of the second sweep, native memory | done |
| 14 | Independent review and fixes | done |
| 15 | Full checks, packaged proof and figures after the work | done |
| 16 | Pull request merged, checkout updated, build installed | done |

## Closing note

The packaged app needs about a fifth less memory and 30% less CPU of the main process at start, and a party opens in half the time. The [figures after the work](history/2026-12-26-after.md) hold every number, the checks and what was not checked. Native code was not needed. Most of the cost was work that nobody asked for: a message packed and unpacked only to copy it, unchanged files saved again by every scan, and languages, tracing and package files loaded before anything used them.

Three things to know for the next work of this kind:

- Compare two packaged builds in turns, with the same copy of a real library. Memory repeats within a few percent, but times vary a lot while other agents work on the machine.
- Time limits of tests fail when several agents test at once. Run the file by itself on both commits before calling such a failure a regression.
- The packaged app has no `--version` option. Any start of the binary without a separate profile opens the live one.
