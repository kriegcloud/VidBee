---
type: Decision
title: A VidBeep started for a video quits with its last video window
date: 2026-12-28
state: answered
chose: benjamin
asked: dialog
options:
  - "Quit"
  - "Stay in the tray"
recommended: "Quit"
answer: "Quit"
---

## Question

What does VidBeep do when it was started for a video and that window closes, while “close to tray” is on?

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). It quits. It stays when the main window was opened too, or while a download or a transcription is running. A VidBeep that was already running before the video stays as it was.

## Rationale

Another video player is gone when it is closed. “Close to tray” is on by default and is about the main window, which nobody opened here. Staying in the tray would open the next video faster, but would keep VidBeep running and using memory after every video.

## Reverse

Let the setting count again in `quitsWithLastVideoWindow` in [LaunchTargets.model.ts](../../../apps/desktop/src/main/lib/LaunchTargets.model.ts).
