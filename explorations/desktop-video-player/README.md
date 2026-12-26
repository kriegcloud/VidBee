---
type: Exploration
title: Playing videos and browsing folders in VidBeep
description: How should VidBeep open a video like any desktop player and show a folder as a gallery?
status: active
stage: shape
next: Nothing open. Build and review the pull request.
---

# Playing videos and browsing folders in VidBeep

The [request](CAPTURE.md) has two parts. VidBeep should appear in the file
manager’s “Open With” menu and play the video. Opening a folder should show its
videos as a masonry gallery that plays a tile on hover, as Omoide does.

Until now a video path given to VidBeep started an
[import for transcription](../../apps/desktop/src/main/index.ts) and never played,
and the installed launcher registered no video types.

## Settled

- [Opening a video only plays it, and the player can add it to VidBeep](decisions/2026-12-25-open-with-action.md).
- [Opened videos and folders get their own window](decisions/2026-12-25-player-window.md).
- [An opened folder shows the videos of its subfolders too](decisions/2026-12-25-folder-scope.md).
- [Tiles show the whole picture and the length](decisions/2026-12-25-tile-look.md).

Smaller choices follow the research. One video plays at a time, because eight at
once drop frames. A video that cannot be shown is still a tile and can be opened
with another player. Moving files to the trash always asks first and checks that
the file is still the one that was listed. VLC stays the default player.

Left for later: renaming a file from the gallery, dropping files into a video
window, and a gallery of pictures.

## Research

- [Opening files and folders from the operating system](research/01-os-integration.md).
- [The existing player and what a plain file viewer can reuse](research/02-player.md).
- [Main-process support for a folder of videos](research/03-folder-backend.md).
- [Renderer side of the masonry gallery](research/04-gallery-ui.md).
- [Omoide gallery behaviour and what it learned](research/05-omoide-behaviour.md).
- [How a player and a folder gallery fit the rest of VidBeep](research/06-library-fit.md).
- [What decodes, how fast a hovered video appears and how long a folder takes to read](research/07-playback-measurements.md).

## Trail

- 2026-12-25 — Request captured. Playback and folder reading measured.
- 2026-12-26 — Benjamin used the mockup and settled the four choices. Building started.
