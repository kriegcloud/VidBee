---
type: History
title: Local transcript verification
description: Renderer actions, native file and reveal behavior, and integration checks for local video transcripts.
---

# Local transcript verification

[PR 160](https://github.com/kriegcloud/VidBee/pull/160) landed as
`81b9b8d7e`. [PR 161](https://github.com/kriegcloud/VidBee/pull/161)
updated the download contract test for the reveal call and moved source
lines. Its merge `dcbbc4fa3` has the same tree as the tested `fe2a91e6a`.

## Renderer

The gallery, player and window specs use synthetic videos in happy-dom.
They cover the gallery command, the player menu entry, sending selected
paths, and revealing a returned numbered filename. Both menu entries call
the same save action. Opening the page did not call save. Saving an existing
record skipped transcription and sent the source revision directly to the
desktop without a save dialog. The [workflow](../../../docs/features/video-window.md)
also covers manual Export, whose dialog and formats stayed unchanged.

An additional temporary player test clicked **Save .txt beside video**
while the selected clip was playing. It dispatched exactly one save for
that clip and playback continued. The export dialog still defaults to
plain text, no grouping and visible timestamps. Markdown, subtitles,
segments, Whisper and video export remain available.

## Files and queue

The [driver tests](../../../apps/desktop/test/local-transcript-copy.spec.ts)
use real temporary files with fixture queue events and records. They cover
concurrent publication, edits, gaps, numbered-file modification times,
symlinks, missing and replaced media, permissions, completed reuse, and
failed, cancelled, unrelated and empty results. A two-speaker example used
the preview formatter and produced two timestamped blocks beginning at
`00:00.000` and `00:02.264`, with no speaker labels.

An isolated Linux Electron run under Xvfb exercised the main-process
drivers with a temporary home, synthetic MP4 paths, a fixture queue and
in-memory transcript records. After registering five requests, the test
closed its only BrowserWindow before delivering completion events.

- Both writable sibling directories received their own `clip.v2.txt`.
  Reusing a completed job preserved the base file's modification time.
  Two corrections produced `clip.v2 (2).txt` and `clip.v2 (3).txt`.
- A missing source, changed source and read-only directory each reported
  the expected destination and created no copy. Restoring write permission
  let the same stored result save successfully without another job.
- The harness captured Electron notifications and simulated the success
  click. Electron sent the exact `asd/child/clip.v2.txt` URI to the isolated
  file manager's D-Bus ShowItems method.

This splits renderer and native proof. It did not run a speech model,
inspect the live profile, display system notifications to the user or
exercise a packaged installation.

## Repository checks

The initial `bun run test` reached the final desktop stage with 2,077
passing, two skipped and one failure in the download contract census.
After PR 161's adjustment, all 291 tests across that census, the copy
driver, gallery, player, window and Parties transport passed together.
The focused run does not constitute a second full suite.
`bun run check`, `bun run deps:check` and `bun run port:check` passed
on the integrated tree. The port check reported zero violations.

`bun run packets:check` passed with the verification record included.
