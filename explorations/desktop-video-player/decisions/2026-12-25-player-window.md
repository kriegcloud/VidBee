---
type: Decision
title: Opened videos and folders get their own window
date: 2026-12-25
state: answered
chose: benjamin
asked: dialog
options:
  - "Its own window"
  - "The main VidBeep window"
recommended: "Its own window"
answer: "Its own window"
---

## Question

Which window shows a video or folder opened from the file manager?

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). A button in the main window opens a folder in the same kind of window.

## Rationale

Closing the video closes only the video, the main window keeps its place, and playback does not wait for the download engine check that [covers the main window](../../../apps/desktop/src/renderer/src/App.tsx) at start. The main window would have been less work, but each video would replace what was open there, and closing it hides VidBeep in the tray while the sound must be stopped separately. The [hidden capture window](../../../apps/desktop/src/main/lib/share-capture-window.ts) already showed a second page outside that check.

## Reverse

Mount the same page as a layer in the main window. The page does not depend on its window.
