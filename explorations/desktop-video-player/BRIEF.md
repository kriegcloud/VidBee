---
type: Brief
title: Plain text transcripts beside local videos
description: Save new local transcriptions automatically and offer a one-click copy for existing results.
---

## Problem

A [completed transcript](research/08-transcript-location.md) was visible in
VidBeep but absent from the video folder. The editable record lives in the
database. Export asks the user to choose a destination again.

## Appetite

One desktop change covering the local video gallery and player. Use the
existing text formatter and one shared file writer for both actions.

## Sketch

- [Automatically save](decisions/2026-12-29-local-transcript-copy.md) each
  successful explicit local video transcription beside the actual source.
  For folder/child/clip.mp4 the destination is folder/child/clip.txt.
  Handle each selected video independently even if its window closes.
- [Plain text only](decisions/2026-12-29-local-transcript-format.md).
  Match the default Transcript preview with start times, original segment
  breaks and no speaker labels. Use the video stem, retaining internal dots.
- [Save .txt beside video](decisions/2026-12-29-save-existing-transcript.md)
  appears alongside Open transcript in the tile and player menus. Save the
  current stored text including corrections without a model run or dialog.
  Opening a video, folder or transcript writes no copy.
- [Reuse identical text](decisions/2026-12-29-local-transcript-collisions.md)
  anywhere in the matching numbered series. Otherwise use the first free
  name starting with clip.txt, then clip (2).txt. Show the actual saved or
  reused path with Show in folder.
- If saving fails, tell the user the transcript remains in VidBeep and
  identify the failed destination. Offer the existing save action for retry.
  Never redirect the write to Downloads or mark transcription as failed.

## Rabbit holes

Verify the source still matches before saving. Test read-only directories,
missing media, concurrent writers, gaps in numbering, symlinks and identical
retries. Avoid partial files and overwrites. Skip empty or failed results.
Keep automatic writes tied to explicit local video requests so unrelated
queue completions cannot write into arbitrary folders.

## No-gos

No bulk backfill or writes on open because browsing must stay read-only.
No continuous sync after edits because users can save a new copy explicitly.
Leave manual Export, download workflows, audio imports and caption discovery
alone. Additional formats remain available in Export.

## Map

Proposed goal `local-video-transcript-copies`. First slice: save a previously
transcribed clip from both menus, then reuse that writer after transcription.
Paths below are relative to apps/desktop.

| Part | Existing owner and new work |
| --- | --- |
| Actions | src/renderer/src/pages/videos/VideoTile.tsx and VideoPlayerView.tsx, src/renderer/src/hooks/use-video-actions.ts. NET-NEW menu action and result notice. |
| Desktop boundary | src/shared/LocalVideos.rpc.ts, src/renderer/src/runtime/LocalVideosClient.entry.ts and src/main/ipc/LocalVideosRpc.layer.ts. NET-NEW request and result schemas. |
| Read and render | src/main/lib/legacy/transcript-host.ts and src/shared/transcript-export.ts. Read the current transcript and use buildTranscriptExportText. |
| Destination | NET-NEW desktop writer for source validation, identical content checks and exclusive file creation. |
| Automatic save | src/main/lib/legacy/LocalVideos.driver.ts and src/main/lib/task-queue-host.ts. NET-NEW tracking of explicit local requests through completion and reuse. |
| Proof | Extend test/renderer-video-window.spec.ts. NET-NEW temporary directory and queue tests covering both paths, errors and unrelated jobs. |
