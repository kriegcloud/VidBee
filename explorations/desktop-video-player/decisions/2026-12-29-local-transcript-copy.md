---
type: Decision
title: Transcribe automatically saves a copy beside the local video
date: 2026-12-29
state: answered
chose: benjamin
asked: dialog
answer: "Save a copy beside the video automatically"
options:
  - "Save a copy beside the video automatically"
  - "Offer a Save beside video button"
  - "Keep manual Export only"
recommended: "Save a copy beside the video automatically"
---

## Question

What should Transcribe do for a video opened from disk?

## Answer

Benjamin chose the recommended option. After explicit transcription, keep
the editable database record and automatically save a copy in the directory
containing the video, even when the gallery opened a parent directory.
Protect existing files and report any save failure. Opening a folder alone
does not trigger a write.

## Rationale

An automatic copy beside the actual video meets the expectation in the
[report](../research/08-transcript-location.md), even for a nested file.
Protect existing files and surface failures. A button avoids automatic writes
to shared folders. Manual Export keeps format and destination under explicit
control but requires the user to find it and complete a dialog.

## Reverse

Return to manual Export for future transcriptions. Leave existing copies intact.
