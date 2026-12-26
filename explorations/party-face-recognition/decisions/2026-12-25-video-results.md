---
type: Decision
title: Group nearby video matches into clickable moments
date: 2026-12-25
state: answered
chose: benjamin
asked: dialog
answer: "One video with nearby matches grouped into moments, each with a thumbnail and a jump button"
options:
  - "One video with nearby matches grouped into moments, each with a thumbnail and a jump button"
  - "One video with a separate jump point for every matched frame"
  - "One video with only the clearest match and a jump button"
recommended: "One video with nearby matches grouped into moments, each with a thumbnail and a jump button"
---

## Question

How should VidBee show repeated appearances in a video?

## Answer

One video with nearby matches grouped into moments, each with a thumbnail and a jump button.

Jump to a matched frame in each moment. Keep appearance confirmation per video.

## Rationale

Omoide’s `rust/crates/omoide-tasks/src/processors/faces.rs` stores timestamps and can limit sampled scene frames. VidBee’s [transcript player](../../../apps/desktop/src/renderer/src/components/transcript/TranscriptVideoJsPlayer.model.ts) supports seeking and [playback tests](../../../apps/desktop/test/renderer-transcript-playback.spec.ts) cover resume positions. Seeking from a face result needs new integration.

Grouping nearby samples keeps separate visits easy to find. A jump should land on a matched frame. Samples cannot establish continuous presence between detections. Individual timestamps preserve detail but repeat similar frames. A single best match is compact but hides later visits. The existing confirmation remains per file.

## Reverse

Change how timestamped matches are presented in a superseding decision. Preserve existing file verdicts.
