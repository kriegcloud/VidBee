---
type: Plan
title: Local video transcript implementation sequence
description: Prove saving an existing transcript first, then connect automatic saves and verify both paths.
---

# Local video transcript implementation sequence

Benjamin subsequently requested “Go ahead & implement the goal.”
The remaining work is verification and integration.

| Step | Work | Status |
| --- | --- | --- |
| 1 | Deliver the existing-transcript slice from the [map](../../explorations/desktop-video-player/BRIEF.md#map). Define request and outcome schemas, read the current record, format it, and test safe writes in temporary directories. Connect both localized menu actions and show the path or failure. Verify with a previously transcribed fixture. | done |
| 2 | Carry explicit local requests through the queue. Use the same writer after commit or completed-result reuse. Test batches, window closure, retries and exclusion of unrelated jobs. | done |
| 3 | Verify [acceptance](SPEC.md#acceptance) in an isolated desktop and the automated suites. Document the user workflow, record evidence and track integration before closeout. | doing |

## Choices

The [decisions](SPEC.md#decisions) govern both slices. Saving an existing
result first isolates formatting and file safety from queue timing and
covers the original missing-file report without rerunning transcription.
