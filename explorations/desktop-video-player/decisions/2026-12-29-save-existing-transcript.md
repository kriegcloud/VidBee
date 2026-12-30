---
type: Decision
title: Save the current transcript from the gallery or player on demand
date: 2026-12-29
state: answered
chose: benjamin
asked: dialog
options:
  - "Add “Save .txt beside video”"
  - "Save when I choose Open transcript"
  - "Keep manual Export for older transcripts"
recommended: "Add “Save .txt beside video”"
answer: "Add “Save .txt beside video”"
---

## Question

How should VidBeep handle existing transcripts like the one in asd?

## Answer

Benjamin chose “Save .txt beside video” in both the gallery and player.
One click saves the current transcript without running transcription again.
Open transcript stays read-only.

## Rationale

An explicit action helps recover a missing file or save corrections using the
[same collision rule](2026-12-29-local-transcript-collisions.md). Saving on
open would write files during viewing. Export alone requires a save dialog
and choosing the destination again.

## Reverse

Remove the two menu entries and keep manual Export. Leave existing files alone.
