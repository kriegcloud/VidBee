---
type: Research
title: Playback and folder-reading measurements
description: What Electron can decode on the workstation, how fast a hovered video appears, and how long a folder takes to read.
---

# Playback and folder-reading measurements

Measured 2026-12-25 on the owner’s workstation (AMD Navi 48 GPUs, Wayland) in a
separate Electron 43.8.10 process with its own profile and synthetic clips. The
running app and its profile were not involved. The library figures come from
`ffprobe` metadata of the owner’s download folder. No video was viewed.

## What plays

| Clip | GPU on | `--disable-gpu` |
| --- | --- | --- |
| H.264 in mp4 and mkv | plays | plays |
| VP9 in mp4, AV1 in webm | plays | plays |
| AC-3 audio in mkv (H.264 video) | picture plays, **silent** | picture plays, silent |
| HEVC 8-bit and 10-bit in mp4 | plays | **no picture and no error event** |
| MPEG-4 in avi | `DEMUXER_ERROR_COULD_NOT_OPEN` | same error |

Chromium decodes HEVC only in hardware. A player must therefore notice missing
frames itself (`videoWidth` stays 0) and fall back to a converted preview. It
cannot rely on `error`.

## How fast a hovered video appears

Time from mounting a muted `<video>` to its first shown frame, after one warm-up
clip, six attempts each, rendered offscreen at 60 fps.

| Source | First attempt | Later attempts |
| --- | --- | --- |
| H.264 1080×1920 | 53 ms | 15 to 21 ms |
| HEVC 1080×1920 | 44 ms | 15 to 17 ms |
| HEVC 3840×2160 | 16 ms | 15 to 32 ms |

After sweeping over 30 tiles at 60 ms each, the next video appeared in 28 ms.
Eight 1080×1920 HEVC videos at once all played, but dropped more than half of
their frames in this offscreen setup. Play one tile at a time.

A first run in a hidden, non-offscreen window gave about 765 ms for every clip.
That was window throttling and says nothing about decoding.

Hover playback can use the original files here. It needs no preview clips.

## Sound

| Audio | Result |
| --- | --- |
| AAC, FLAC and Opus in mkv, AAC in mov and m4v | plays |
| AC-3, E-AC-3 and DTS in mkv, AC-3 in mp4 | picture plays without sound and **without an error** |

The player must compare the file’s audio codec with this list. Waiting for an
error would leave such a video silent. Sound starts without a click, because
Electron allows it by default.

## What a real library looks like

361 mp4 files in 103 folders.

- 219 HEVC (61%), 127 H.264, 15 VP9. None is 4K. One has no sound.
- 317 portrait, 41 landscape, 3 square. **301 are taller than 3:2**, so Omoide’s
  height limit of 1.5 would crop most tiles. A limit of 16:9 keeps them whole.
- Median length 13 s, 90th percentile 65 s, longest 24 min.
- The median folder holds one video and the largest 138. A gallery that ignores
  subfolders would usually show a single tile.

## How long reading takes

| Step | Time |
| --- | --- |
| List all files | under 10 ms |
| Read size, length and codec of all 361 (4 at a time) | 4.5 to 4.8 s |
| Make 40 posters, 480 px wide (2 at a time) | 1.7 s, 40 KB each |

The grid can appear at once and fill in as sizes and posters arrive. Sizes
should be remembered per file, so that a second visit does not move tiles.
