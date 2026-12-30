---
type: Research
title: Where a local video transcript goes
description: A completed transcription in the gallery and what the Export dialog writes.
---

# Where a local video transcript goes

On 2026-12-29 Benjamin saw a transcript in the player and expected a file in
the opened folder. The selected MP4 was one directory below that folder.
The desktop transcript list returned one completed manual ASR record whose
source matched the exact path. The playback query reported 29 cues. Neither
the parent nor the video directory contained an export. A search of Downloads,
Documents, Desktop and Videos found no matching export by stem or .tts file.
This does not cover renamed files or other locations. No media or database
was modified. The names and transcript content are omitted for privacy.

## What the app does

- [Transcribe](06-library-fit.md) imports a reference to the local file.
  [Opening alone](../decisions/2026-12-25-open-with-action.md) does not transcribe.
- The [executor](../../../packages/transcription/src/TranscriptionExecutor.layer.ts)
  commits the result and returns the source path and transcript ID. The
  [desktop store](../../../apps/desktop/src/main/lib/legacy/TranscriptStore.entry.ts)
  uses [vidbee.db](../../../apps/desktop/src/main/lib/database-path.ts).
  [Segments and speakers](../../../packages/db/src/transcripts.ts) live there.
  Worker files under transcript-work serve processing and recovery.
- The [player](../../../apps/desktop/src/renderer/src/components/transcript/TranscriptPlaybackHost.tsx)
  makes an in-memory WebVTT URL. The [caption reader](../../../packages/transcription/src/CaptionFiles.layer.ts)
  also finds adjacent .vtt, .srt and .ass files. Writing one could make the
  same transcript appear again as a caption source.
- [Export Preview](../../../apps/desktop/src/renderer/src/components/transcript/TranscriptExportDialog.tsx)
  passes a filename and preview text on Export. [Files](../../../apps/desktop/src/main/lib/Files.layer.ts)
  suggests the download directory, writes only after confirmation and returns
  the chosen path for reveal. The pictured transcript format was .txt.
  No .tts output was found in this path.

The observed behavior fits the current code. The location is unclear in the
UI. The previous decisions do not promise an adjacent transcript file.

## Already completed videos

The [tile](../../../apps/desktop/src/renderer/src/pages/videos/VideoTile.tsx)
and [player](../../../apps/desktop/src/renderer/src/pages/videos/VideoPlayerView.tsx)
replace Transcribe with Open transcript when the library reports a transcript.
The [queue](../../../packages/transcription/src/Enqueue.layer.ts) can also
reuse a completed job. A completion hook alone cannot save older transcripts.
