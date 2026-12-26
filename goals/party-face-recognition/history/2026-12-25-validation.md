---
type: History
title: Desktop recognition validation
description: Local identity calibration, fixed-shot sampling, review checks and offline Linux results.
---

# Desktop recognition validation

The [first build record](2026-12-25-implementation.md) covers model provenance and the earlier smoke tests. This pass incorporates the account and correction migrations through fork PR #88. Face migrations use slots 18 and 19. Upgrade tests cover existing databases and earlier face previews. The recovery copy checks actual table presence before scrubbing.

## Local inference and review

The [precision decision](../../../explorations/party-face-recognition/decisions/2026-12-25-suggestion-precision.md) favors manual identification when a match is uncertain. Require a cosine score of at least 0.60. A competing identity or another face plausibly matching the same person in the frame at 0.45 or above blocks the suggestion. These scores are similarities, not probabilities.

The optional Parties evaluation used 26 public NASA photographs in private temporary storage. Eight people each contributed one reference. Among 14 other single-person photos, VidBee suggested the right person nine times, suggested the wrong person zero times and left five for manual identification. All eight faces in four additional two-person twin photos remained separate and unnamed. The earlier permissive comparison proposed both faces in three of those four frames. These small calibration counts cannot predict accuracy across a whole library. No photographs, subject identifiers, crops or embeddings accompany the report.

The local test with both opt-in inputs passed 14/14. Rejecting one proposed file left gallery and curation empty. Confirming two added exactly those two, and returning them to review removed eligibility without an absence. A separate two-face regression exercises independent confirmation, correction and approval. The ingestion test introduces a file during backfill, disables recognition and forgets an item through library recovery. It verifies the forgotten face stays gone after reopening, re-enabling and rescanning.

## Video sampling

With the bundled runtime, the 32-second fixed-camera test uses three visits below the scene-cut threshold. The default three-second interval caught two visits and missed the one from 15.5 to 16.5 seconds. It matched zero of nine sampled empty frames. The closer 0.75-second interval caught all three and matched zero of 32 empty frames. This supports keeping the cheaper default and offering a closer scan for brief visits. These are synthetic timing checks using a drawing. The separate photo evaluation measures identity confusion.

## Packaged Linux measurements

The offline unpacked Linux x64 build has app.asar SHA-256 `9724e28deb6a20eb8d43d74496dccdd1e4b7744446a2e663e0f05785ca2783d1`. Tests used the pinned Node 22.23.4 harness, an AMD Ryzen Threadripper 9970X and CPU inference with the same YuNet and SFace assets as the [first build](2026-12-25-implementation.md). No live application, media library or cloud inference was involved.

The load fixture contained 68 completed tasks. The image and its duplicate produced one job, the hour-long video produced one and the audio produced none. All 64 distinct older images waited for explicit backfill. All 66 eligible jobs completed across two input pages with zero failures, zero extra jobs and zero staged leftovers. Backfill took 38.76 seconds (1.65 images/s) and the logical Parties database grew by 110,592 bytes from before enablement. This excludes recovery copies, the write-ahead log and model files.

While scanning the one-hour 320×320 VP9 fixture more closely, the same low-priority worker (nice +2) was sampled 20 times per phase, 100 ms apart plus renderer round trips.

| Phase | CPU ticks | Samples stopped out of 20 | Longest renderer round trip |
| --- | ---: | ---: | ---: |
| Before playback | 526 | 0 | 3 ms |
| Muted playback | 60 | 16 | 11 ms |
| After playback | 338 | 0 | 9 ms |
| Local transcription | 73 | 16 | 5 ms |
| After transcription | 308 | 0 | 6 ms |

The largest sampled worker high-water mark was 173,956 KiB. The isolated app ran the minimal local speech model on repeated generated speech and the harness cancelled that job after measurement. Deep scanning completed afterward. Suspending work for four of every five 200 ms intervals substantially reduced CPU use during both activities while allowing progress. Renderer probes measure scripting round trips, not frame rate. Small test images and a two-frame-per-second clip cannot predict high-resolution library throughput.

## Packaged review

The 12-second journey passed three launches against the same disposable profile. The reviewer created a person from an unnamed group. Creation offered only a person, linked the selected observations and left confirmations and approved examples empty. After separate approval and confirmation, the reviewer moved the observations to the existing guest and returned both files to review. The harness checked zero appearances, supports and approvals at that point. A second confirmation and correction retained both file verdicts. The next launch checked retained examples, cancelled deletion and then confirmed deletion. The third launch checked empty face tables and both file verdicts before starting a fresh person-first review and deep scan. Both labeled short visits were found in default and deep results, with no moments outside those visits.

The hour-long run linked the unnamed group to an existing person, jumped to early, middle and closing matches, and acknowledged Pause in 144 ms. Interrupted staging was discarded. The reviewer resumed, approved, confirmed and corrected the observations. Restart preserved those choices, and the next deletion preserved both judgments.

The third launch verified deletion again, started from a new person and confirmed just the suggested video. Disabling during a live closer scan cleared incomplete rows without losing the reference. Re-enabling completed the same video. Default sampling produced six detections over three visits and the final deeper result contained 15 over the same three visits. Neither mode missed a labeled visit or produced a moment outside the three labeled intervals. All three file judgments and the one approved reference remained.

## Repository checks

On the integrated source through `c7c67943`, the desktop screen tests passed 14/14 and face service tests passed 12/12. All nine Python tests passed. The fixed-camera test repeated successfully with the final package. `bun run check` passed with existing warnings, including extra plural keys. Dependency and port checks passed.
