---
type: Brief
title: Find people in VidBee photos and videos
description: Complete local face recognition for VidBee Desktop, including library-scale and packaged validation.
---

# Find people in VidBee photos and videos

## Problem

A guest can appear in a video published by someone else. A linked account tells us where the file came from. Finding who appears in it still takes manual review. Benjamin wants to find both known people and recurring unnamed guests across ingested media. See the [request](CAPTURE.md) and [settled decisions](README.md#settled).

## Appetite

[The first milestone covers the complete desktop feature](decisions/2026-12-25-first-milestone.md). Both workflows must work with real local inference across photos, short clips and long videos. Completion requires a full scan of an isolated, representative library and verification in the packaged desktop app. The first slice is an internal checkpoint.

## Sketch

1. Enable recognition. Automatically queue newly ingested eligible local images and videos, including unlinked files. Start older items separately with “Scan existing library”. Run at low priority with progress, Pause and Resume. Slow down during playback and transcription.
2. Open a person party, approve suggested face examples in a batch and find candidate files. From a recurring unnamed group, link to an existing person or create one. Keep candidates separate from confirmed appearances.
3. Review a group photo with a lookalike. Confirm selected files together. Remove a lookalike from a group or reassign a mistaken face. Keep file confirmation separate from face reference approval. When the last supporting face changes, ask whether to keep or revisit the affected verdicts in bulk.
4. Sample at cuts and periodically during long shots. Show a video once. Group nearby detections into moments with thumbnails that seek to matching frames. Test a cut, a guest entering a fixed shot and a later return. Offer deeper scanning on demand.
5. Disable recognition and show that data remains. Resume without losing approved examples. Separately confirm deletion of face data and verify media, parties and confirmed file verdicts survive. Forgetting a file must also remove its face data.

## Desktop acceptance

- Use the [isolated Linux package harness](../../scripts/desktop-foundation/README.md#parties-desktop-checks) with an identified build, a disposable profile and permitted test media. Exercise both entry points and the review, correction, disable and deletion flows offline with the actual model. Verify approved examples and verdicts across a real restart.
- Inventory the full test library before scanning. Reconcile every eligible item against completed, skipped and failed work. Include duplicates, unlinked files and new imports during a backlog. Exercise pause, resume and interrupted recovery. Verify no lost work, duplicate suggestions or silent omissions.
- Use long videos with known early, middle and late appearances, including a brief guest in a fixed shot. Verify thumbnail jumps and compare default and deeper scans against labeled moments. Report misses and false matches with counts and denominators.
- Record library size, video durations, hardware, model, elapsed time, throughput, peak memory, disk growth and UI responsiveness. Check playback and transcription under load and verify throttling. Report local checks and packaged evidence separately.

## Rabbit holes

- Verify model and runtime licensing before using weights. Measure sampling intervals, thresholds and concurrency on representative media before choosing defaults. Keep evaluation examples separate from approved reference examples to avoid measuring self-matches.
- Defer agent and CLI controls until desktop review semantics are verified. This avoids exposing new ways to change identity records before corrections are tested.

## No-gos

No live profile, external media uploads, Omoide dependency or automatic appearance verdicts. No use of unapproved faces as named reference examples. No inference of absence from a missed detection. No changes to training or export rules.

## Map

Proposed goal slug is `party-face-recognition`. First slice — ingest a permitted unlinked photo, approve a face for an existing person, find it in a second file and confirm only that file. Verify a rejected suggestion leaves the library unchanged.

| Part | Starting point and new work |
| --- | --- |
| Ingestion | [PartyScan](../../apps/desktop/src/main/lib/parties/PartyScan.ts) and [PartyEvidence](../../apps/desktop/src/main/lib/parties/PartyEvidence.ts). NET-NEW eligibility and recognition queue for linked and unlinked content. |
| Model and storage | [Parties models](../../apps/desktop/src/shared/Parties.model.ts) and [PartySchema](../../apps/desktop/src/main/lib/parties/PartySchema.ts). NET-NEW local inference, face index, grouping, suggestion and reference records. |
| Review | [PartyViewer](../../apps/desktop/src/renderer/src/pages/parties/PartyViewer.tsx) and [PartyMedia](../../apps/desktop/src/main/lib/parties/PartyMedia.ts). NET-NEW group and party review screens, selection and correction prompts. |
| Video | [Frame capture](../../apps/desktop/src/main/lib/agent-media.ts) and [playback](../../apps/desktop/src/renderer/src/components/transcript/TranscriptVideoJsPlayer.model.ts). NET-NEW sampling, moments and seek integration. |
| Lifecycle | [PartyHealthScan](../../apps/desktop/src/main/lib/parties/PartyHealthScan.ts) and [PartyRecovery](../../apps/desktop/src/main/lib/parties/PartyRecovery.ts). NET-NEW load controls, cleanup and recovery tests. |
| Proof | [PartyStore](../../apps/desktop/test/parties/PartyStore.spec.mjs) and [workspace tests](../../apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs). [Packaged runner](../../scripts/desktop-foundation/packaged-parties.mjs). NET-NEW labeled fixtures, full-library reconciliation, long-video playback, restart and performance checks. |
