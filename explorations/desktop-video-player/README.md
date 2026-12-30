---
type: Exploration
title: Playing videos and browsing folders in VidBeep
description: How should VidBeep open a video like any desktop player and show a folder as a gallery?
status: graduated
stage: graduated
next: Verify and integrate goals/local-video-transcript-copies.
---

# Playing videos and browsing folders in VidBeep

The [request](CAPTURE.md) has two parts. VidBeep should appear in the file
manager’s “Open With” menu and play the video. Opening a folder should show its
videos as a masonry gallery that plays a tile on hover, as Omoide does.

Until now a video path given to VidBeep started an
[import for transcription](../../apps/desktop/src/main/index.ts) and never played,
and the installed launcher registered no video types.

## Settled

- [Transcribe automatically saves a copy beside the local video](decisions/2026-12-29-local-transcript-copy.md).
- [Save only a plain text transcript beside the video](decisions/2026-12-29-local-transcript-format.md).
- [Reuse identical text and number different copies](decisions/2026-12-29-local-transcript-collisions.md).
- [Save the current transcript from the gallery or player](decisions/2026-12-29-save-existing-transcript.md).
- [Opening a video only plays it, and the player can add it to VidBeep](decisions/2026-12-25-open-with-action.md).
- [Opened videos and folders get their own window](decisions/2026-12-25-player-window.md).
- [An opened folder shows the videos of its subfolders too](decisions/2026-12-25-folder-scope.md).
- [Tiles show the whole picture and the length](decisions/2026-12-25-tile-look.md).
- [A video repeats until its repeat switch is turned off](decisions/2026-12-28-end-of-video.md).
- [A VidBeep started for a video quits with its last video window](decisions/2026-12-28-close-means-quit.md).
- [Videos longer than five minutes continue where they stopped](decisions/2026-12-28-continue-long-videos.md).
- [Starting a video pauses the main window and no other video window](decisions/2026-12-28-sound-of-the-main-window.md).
- [VidBeep asks before every move to the trash](decisions/2026-12-28-trash-asks.md).
- [VLC stays the player for a double-click](decisions/2026-12-28-default-player.md).
- [The look of the video window is reviewed and shown before it changes](decisions/2026-12-28-design-review.md).
- [No new feature until Benjamin has used the video window](decisions/2026-12-28-use-before-more.md).
- [The follow-up is agreed, with its smaller details](decisions/2026-12-28-shared-understanding.md).
- [The follow-up is installed while VidBeep is closed](decisions/2026-12-28-install-after-merge.md).
- [The video window gets all ten changes of the design review](decisions/2026-12-28-new-look.md).
- [The design rules of the video window are kept in the repository](decisions/2026-12-28-save-design-rules.md).
- [The new look is installed while VidBeep is closed](decisions/2026-12-28-install-new-look.md).

Smaller choices follow the research. One tile plays at a time, because eight at
once drop frames. A video that cannot be shown is still a tile and can be opened
with another player. A move to the trash checks that the file is still the one
that was listed.

Left for later: renaming a file from the gallery, dropping files into a video
window, and a gallery of pictures.

## Local transcript copies

Benjamin [confirmed](decisions/2026-12-29-confirm-transcript-brief.md) the [brief](BRIEF.md). The [goal](../../goals/local-video-transcript-copies/SPEC.md) is prepared. No design questions block its first slice.

## Research

- [Opening files and folders from the operating system](research/01-os-integration.md).
- [The existing player and what a plain file viewer can reuse](research/02-player.md).
- [Main-process support for a folder of videos](research/03-folder-backend.md).
- [Renderer side of the masonry gallery](research/04-gallery-ui.md).
- [Omoide gallery behaviour and what it learned](research/05-omoide-behaviour.md).
- [How a player and a folder gallery fit the rest of VidBeep](research/06-library-fit.md).
- [What decodes, how fast a hovered video appears and how long a folder takes to read](research/07-playback-measurements.md).
- [Where a local video transcript goes](research/08-transcript-location.md).

## Trail

- 2026-12-25 — Request captured. Playback and folder reading measured.
- 2026-12-26 — Benjamin used the mockup and settled the four choices. Building started.
- 2026-12-26 — Merged as [#115](https://github.com/kriegcloud/VidBee/pull/115) and installed on the workstation.
- 2026-12-28 — Benjamin settled what comes next and confirmed the shared understanding.
- 2026-12-28 — Repeat, quitting, continuing and the sound of the main window were merged as [#118](https://github.com/kriegcloud/VidBee/pull/118) and installed on the workstation.
- 2026-12-28 — Benjamin saw the design review and approved all ten changes.
- 2026-12-28 — The new look, with its behaviour in narrow windows, was merged as [#120](https://github.com/kriegcloud/VidBee/pull/120).
- 2026-12-29 — Traced a completed local transcription from the gallery to the database and checked the export destination.
- 2026-12-29 — Benjamin chose automatic saving beside the video with existing files protected and failures reported.
- 2026-12-29 — Benjamin chose a single .txt file like the transcript preview.
- 2026-12-29 — Benjamin chose to reuse identical text and number different copies without overwriting files.
- 2026-12-29 — Benjamin chose “Save .txt beside video” in the gallery and player. The brief is ready for review.
- 2026-12-29 — Benjamin confirmed the brief and requested goal preparation only. All implementation steps remain pending.
- 2026-12-29 — Benjamin requested implementation. The goal is underway.
