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
| 2 | Build: schema names, bundling, minified renderer, package contents | doing |
| 3 | Start: second launch, listeners, yt-dlp wait, share page, languages, layout renders | doing |
| 4 | Library scan and its queries | doing |
| 5 | Face recognition | doing |
| 6 | Parties screens and tile pictures | doing |
| 7 | Downloads screens | doing |
| 8 | Download queue, profile maps and process log | doing |
| 9 | Messages between main process and window | doing |
| 10 | Transcripts, chats and AI settings | doing |
| 11 | Transcript, chat and subscription screens | doing |
| 12 | Converted videos, posters and temporary files | doing |
| 13 | Findings of the second sweep, native memory | doing |
| 14 | Independent review and fixes | todo |
| 15 | Full checks, packaged proof and figures after the work | todo |
| 16 | Pull request merged, checkout updated, build installed | todo |
