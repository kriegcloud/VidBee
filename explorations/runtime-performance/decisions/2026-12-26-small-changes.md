---
type: Decision
title: Allow four small visible changes
date: 2026-12-26
state: answered
chose: benjamin
asked: dialog
options:
  - "All four"
  - "Only some of them"
  - "None"
recommended: "All four"
answer: "All four"
---

## Question

Fixes should [change nothing visible](2026-12-26-visible-change.md). Four come close to that line. Which are fine?

## Answer

All four. The dialog had one box for each and Benjamin ticked every box.

- While a library scan runs, an open gallery updates every 2 seconds instead of every 0.6 seconds.
- The crop preview starts 0.2 seconds after the last change to a number.
- Party shortcuts in the download list stay visible while new rows are looked up.
- Images and covers outside the visible area load when they are scrolled into view.

## Rationale

Each one removes repeated work and is hard to notice. Everything else keeps to the earlier rule.

## Reverse

Each change is a separate commit and can be undone alone.
