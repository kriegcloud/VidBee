---
type: History
title: First integrated desktop face recognition builds
description: Scope of source checks, isolated Linux runs, synthetic video measurements and remaining acceptance work.
---

# First integrated desktop builds

The [goal](../SPEC.md) remains active. Branch `t3/party-media-facial-recognition` on the kriegcloud fork contains the first integration at `a53b0414`, fork sync at `4f7b931b` and person-first reference selection, rejection persistence and package tests at `5090e01b`. The two builds below predate the fork sync and the final explicit boolean check for the optional unnamed filter.

## Local verification

- Nine Python worker tests passed. The desktop run covering face review, workspace, ingestion, health, migration and social behavior passed 89 tests. A later targeted run passed 21 face tests including initial reference selection. Counts overlap. The real worker smoke used the [original drawing](../../../scripts/face-recognition/tests/drawn.png).
- The tests cover human-only confirmation, identity-specific rejection, independent verdicts, both correction choices, ignored content, duplicate copies and separate automatic and historical admission. SQLite migrations 15 and 16 store the index in dedicated tables. Managed backups omit the index.
- Port ownership and strict compiler checks passed at commit. The locale checker and dependency check passed. Full repository verification remains pending.

## Isolated Linux package

The [worker notes](../../../scripts/face-recognition/README.md) link the model sources and licenses. The builds bundled Python 3.12.13, NumPy 2.2.6 and OpenCV headless 4.12.0.88 with digest-checked YuNet 2023mar and SFace 2021dec. Node 22.23.4 ran the [offline harness](../../../scripts/desktop-foundation/README.md#parties-desktop-checks) in UTC with a private profile, synthetic tasks and the original drawing. Use the normal candidate manifest and digest arguments with the following flags.

| Flag | SHA-256 of app.asar | Evidence |
| --- | --- | --- |
| `--faces` | `6580ad7aab51ed47e68d34079117a65d0bd9b416d1a3700a6bf5e3e00f41cdc4` | Three launches. Linked an unnamed group, jumped between two visits in 12 seconds, approved references before confirming two files, removed support while keeping both verdicts, disabled, restarted, cancelled deletion, confirmed deletion and checked the empty index after another restart. |
| `--faces-long` | `b5870ae776b905c0d22639ab7b1e764bc840ed281246389c44a1dad5cd89be91` | Three launches. Repeated review and cleanup, sought all three visits in one hour, then created another person, approved one photo reference, confirmed the suggested video and deep-scanned it. Two unique indexed items completed, zero failed. Three party/file appearances survived the rescan. |

The initial standalone packaged worker processed a 320 × 320, 2 fps VP9 clip with the drawing visible at 0–3.5, 1797.5–1802.5 and 3595.5–3599.5 seconds. The host was a Threadripper 9970X. Elapsed time includes worker startup. Linux child peak RSS excludes Electron.

| Mode | Detections | Missed visits | Detections outside labeled windows | Wall seconds | Peak KiB |
| --- | --- | --- | --- | --- | --- |
| Default | 6 | 0/3 | 0/6 | 6.41 | 165184 |
| Deep | 15 | 0/3 | 0/15 | 11.75 | 165552 |

## Remaining evidence

These timings concern one repeated drawing against black. They establish timestamp handling only. They cannot calibrate identity similarity or predict performance on ordinary high-resolution footage. The cosine cutoffs of 0.45 for references and 0.50 for grouping remain provisional.

Use independent permitted subjects, a lookalike, multiple faces, and fixed-shot entries to measure mistakes and curation effects. Reconcile a larger heterogeneous inventory, measure disk and interaction costs with playback and transcription, and exercise interrupted scans, forget and cleanup. Check the final integrated package again and record full gates and merge evidence before closing.
