---
type: History
title: First integrated desktop face recognition builds
description: Scope of source checks, isolated Linux runs, synthetic video measurements and remaining acceptance work.
---

# First integrated desktop builds

The [goal](../SPEC.md) remains active. Branch `t3/party-media-facial-recognition` on the kriegcloud fork contains the first integration at `a53b0414`, fork sync at `4f7b931b` and person-first reference selection, rejection persistence and package tests at `5090e01b`. The first two builds below predate the fork sync and the final explicit boolean check for the optional unnamed filter.

## Local verification

- Nine Python worker tests passed. The desktop run covering face review, workspace, ingestion, health, migration and social behavior passed 89 tests. A later targeted run passed 21 face tests including initial reference selection. Counts overlap. The real worker smoke used the [original drawing](../../../scripts/face-recognition/tests/drawn.png).
- The tests cover human-only confirmation, identity-specific rejection, independent verdicts, both correction choices, ignored content, duplicate copies and separate automatic and historical admission. The preview builds used migrations 15 and 16 for the face index. The integrated schema now uses 16 and 17. Managed backups omit the index.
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

## Fork integration and verification

The remote run on `a53b0414` stopped at the shared schema inventory and the MCP parity test. It also reported baseline failures, timing failures and sandbox limitations in other suites. The agent and CLI deferral in the [brief](../../../explorations/party-face-recognition/BRIEF.md#rabbit-holes) still applies. The parity suite now verifies the exact two desktop-only RPCs separately from agent-accessible procedures.

The fork added historical account standing in migration 15. The integrated store distinguishes that version from both earlier face previews using the table and column inventory. The focused run passed 139 tests across seven files, including preservation of approved examples from both previews and an empty disabled face index on upgrade from the fork. The shared check compiled 1,890 examples and checked 123 files with zero findings. The complete local `bun run check` passed, including 21 workspace tasks and zero port violations. Dependency and packet checks passed. The full test suite remains unverified.

The Linux package built from the source integrated at `ce49145b` passed `--faces-long` on all three launches with schema 17. The app.asar digest was `ae818691d37a650ad21a8708c3eace6316d215b90a60118adbe8918cc3657cd1`. This repeats the one-hour navigation, review, correction, deletion, new reference and deep scan checks after the historical account migration was integrated.

## Remaining evidence

These timings concern one repeated drawing against black. They establish timestamp handling only. They cannot calibrate identity similarity or predict performance on ordinary high-resolution footage. The cosine cutoffs of 0.45 for references and 0.50 for grouping remain provisional.

Use independent permitted subjects, a lookalike, multiple faces, and fixed-shot entries to measure mistakes and curation effects. Reconcile a larger heterogeneous inventory, measure disk and interaction costs with playback and transcription, and exercise interrupted scans, forget and cleanup. Check the final integrated package again and record full gates and merge evidence before closing.

## Full-suite follow-up

The second worker request for `5090e01b` ended in a provider timeout with no test report. On `1cfb6cee`, two local `bun run test` attempts each passed 703 of 704 Parties tests before the command stopped. The first timed out at the forget snapshot interruption and the second at the staged restore of a version-one database. Each passed in the other run. The unchanged recovery file then passed 26/26 in 22.34 seconds. The separate library reader run discovered 45 tests, with 37 passing and eight skipped. Dependency, port and packet checks passed.

Neither attempt reached the remaining repository stages. These results leave A9 open. No timeout, assertion or diagnostic was relaxed.
