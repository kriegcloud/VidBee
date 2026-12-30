---
type: Decision
title: Reuse identical transcript text and number different copies
date: 2026-12-29
state: answered
chose: benjamin
asked: dialog
options:
  - "Reuse identical text, otherwise save clip (2).txt"
  - "Refresh only an unchanged VidBeep copy"
  - "Skip the save and notify me"
recommended: "Reuse identical text, otherwise save clip (2).txt"
answer: "Reuse identical text, otherwise save clip (2).txt"
---

## Question

What should happen if clip.txt already exists when transcription finishes for clip.mp4?

## Answer

Benjamin chose to reuse identical text and preserve different versions.
Check the base name and existing numbered copies for the same video before
creating a file. If clip.txt differs, save clip (2).txt, then clip (3).txt
as needed. If clip (2).txt already matches, reuse it without rewriting it.
Never overwrite a file, including one created concurrently.

## Rationale

This avoids duplicate retries and preserves manual edits and earlier results.
Refreshing an app-owned copy needs ownership tracking and loses the previous
version. Skipping a conflict leaves the new result available only in the app.

## Reverse

Change the collision rule for future saves. Keep all existing copies.
