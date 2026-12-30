---
type: Plan
title: Local video transcript implementation sequence
description: Prove saving an existing transcript first, then connect automatic saves and verify both paths.
---

# Local video transcript implementation sequence

Benjamin subsequently requested “Go ahead & implement the goal.”

| Step | Work | Status |
| --- | --- | --- |
| 1 | Deliver the existing-transcript slice from the [map](../../explorations/desktop-video-player/BRIEF.md#map). Define request and outcome schemas, read the current record, format it, and test safe writes in temporary directories. Connect both localized menu actions and show the path or failure. Verify with a previously transcribed fixture. | done |
| 2 | Carry explicit local requests through the queue. Use the same writer after commit or completed-result reuse. Test batches, window closure, retries and exclusion of unrelated jobs. | done |
| 3 | Verify [acceptance](SPEC.md#acceptance) in an isolated desktop and the automated suites. Document the user workflow, record evidence and track integration before closeout. | done |

## Choices

The [decisions](SPEC.md#decisions) govern both slices. Saving an existing
result first isolates formatting and file safety from queue timing and
covers the original missing-file report without rerunning transcription.

## Closeout

[PR 160](https://github.com/kriegcloud/VidBee/pull/160) added both save
paths. The main process follows explicit transcription requests so a gallery
can close without losing the copy. The database remains the editable source.
The [verification record](history/2026-12-29-verification.md) explains the
isolated desktop checks and the [PR 161](https://github.com/kriegcloud/VidBee/pull/161)
test update. Adding a reveal action also changes the download contract census,
so future changes to file actions should include that test in the first run.
