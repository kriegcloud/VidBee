---
type: Plan
title: Deliver and validate desktop party recognition
description: Sequence the first photo workflow through both entry points, video processing, library-scale recovery and packaged evidence.
---

# Desktop party recognition plan

## Current state

Benjamin requested “Start implementation of the party-face-recognition goal.” on 2026-12-25 after [confirming the brief](../../explorations/party-face-recognition/decisions/2026-12-25-brief-confirmation.md). The desktop milestone is complete. The [first Linux builds](history/2026-12-25-implementation.md) passed synthetic review and restart journeys. The [integrated validation](history/2026-12-25-validation.md) covers held-out photos, larger inventory and contention. All five repository commands passed. [PR #92](https://github.com/kriegcloud/VidBee/pull/92) merged into the fork at `08cebce34921ccd6ab84a89abcaf9fa1bc87322b`.

## Steps

The [source map](../../explorations/party-face-recognition/BRIEF.md#map) identifies existing components and new work. Steps 1–3 form the first vertical slice. All steps belong to the same [desktop milestone](SPEC.md#acceptance).

| # | Work and evidence | Status |
| --- | --- | --- |
| 1 | Verify runtime and model rights, local packaging and offline execution. Prepare permitted, labeled reference and evaluation sets, including a lookalike and an unlinked photo. Measure false suggestions and misses, favoring [fewer false matches](../../explorations/party-face-recognition/decisions/2026-12-25-suggestion-precision.md). Record the model identity and fixture inventory. | done [evidence](history/2026-12-25-validation.md) |
| 2 | Define schemas and local service boundaries. Separate face observations, approved examples, suggestions and human verdicts. Connect ingestion to local inference and verify stable item identity across duplicate copies. | done [evidence](history/2026-12-25-validation.md) |
| 3 | Exercise the first slice from a person party. Approve a face in an unlinked photo, find it in a second file, reject a distractor and confirm only the second file. Check library and curation effects against A1. | done [evidence](history/2026-12-25-validation.md) |
| 4 | Add unnamed group review, person creation and linking, batch reference selection, bulk confirmation and correction. Test several people in one file and both last-match outcomes for A2–A3. | done [evidence](history/2026-12-25-validation.md) |
| 5 | Add scene and long-shot sampling, deeper scans and timestamped thumbnail navigation. Compare both scan modes on labeled short and long videos for A5. | done [evidence](history/2026-12-25-validation.md) |
| 6 | Connect automatic ingestion and explicit backlog processing. Add progress, low priority, playback and transcription throttling, pause, resume and recovery. Reconcile the full isolated inventory and measure contention for A4 and A6. | done [evidence](history/2026-12-25-validation.md) |
| 7 | Verify disable, re-enable, individual forget and confirmed index deletion. Test interrupted cleanup and restart without restoring deleted data for A7. | done [evidence](history/2026-12-25-validation.md) |
| 8 | Exercise the complete workflow in the isolated Linux package. Capture A8 evidence with build identity, offline inference, real restart, long videos, full-library counts, performance and review outcomes. | done [evidence](history/2026-12-25-validation.md) |
| 9 | Run A9 checks, review all evidence against the specification, resolve failures and verify merges before recording completion. | done [evidence](history/2026-12-25-validation.md) |

## Choices and evidence

The [scope ruling](../../explorations/party-face-recognition/decisions/2026-12-25-first-milestone.md) keeps the full desktop feature in the first milestone. Calibration favored fewer false matches. The manual identification path remains important for ambiguous photos, and a closer scan recovered a brief visit between default samples. Keeping Pause in place prevents new arrivals from moving Scan under the pointer. The [validation record](history/2026-12-25-validation.md) separates local calibration from packaged evidence. Installation, production release and agent controls remain outside this milestone.
