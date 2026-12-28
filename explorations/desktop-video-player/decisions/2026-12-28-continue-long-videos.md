---
type: Decision
title: Videos longer than five minutes continue where they stopped
date: 2026-12-28
state: answered
chose: benjamin
asked: dialog
options:
  - "Yes, from 5 minutes on"
  - "Yes, from 1 minute on"
  - "No, always from the beginning"
recommended: "Yes, from 5 minutes on"
answer: "Yes, from 5 minutes on"
---

## Question

Does the player continue a longer video where it was left?

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). A video longer than five minutes continues there, and a short note offers to start over. Shorter videos start at the beginning.

## Rationale

The place in a long video is tedious to find again. A clip is meant to be seen whole, and nine of ten [measured videos](../research/07-playback-measurements.md) are shorter than 65 seconds. The transcript player already keeps [positions](../../../apps/desktop/src/renderer/src/lib/TranscriptPlaybackPosition.model.ts), so little is new. A limit of one minute would also catch about every tenth video, where starting over is as easy.

## Reverse

Change the limit, or stop reading the stored positions.
