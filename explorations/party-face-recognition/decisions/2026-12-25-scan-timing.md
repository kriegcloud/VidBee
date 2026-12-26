---
type: Decision
title: Scan new imports automatically and start the existing library separately
date: 2026-12-25
state: answered
chose: benjamin
asked: dialog
answer: "Scan new media automatically and let me start the existing library scan separately"
options:
  - "Scan new media automatically and let me start the existing library scan separately"
  - "Scan both automatically, prioritizing new media over the existing library"
  - "Run scans only when I start them"
recommended: "Scan new media automatically and let me start the existing library scan separately"
---

## Question

When should VidBee scan existing and newly ingested media once recognition is enabled?

## Answer

Scan new media automatically and let me start the existing library scan separately.

Once recognition is enabled, offer a separate “Scan existing library” action.

## Rationale

Omoide separates scanning, media processing and clustering in `rust/crates/omoide-tasks/src/pipeline.rs`. VidBee’s [PartyScan](../../../apps/desktop/src/main/lib/parties/PartyScan.ts) refreshes completed tasks and saved maps. Its [workspace tests](../../../apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs) show pause and resume controls for background work. Recognition would need its own work queue or equivalent scheduling.

Starting the existing library separately keeps new results current without starting a potentially long video job on enablement. Automatic processing of both gives broader coverage without a second action. Manual scans offer predictable resource use but can leave recent imports unindexed. Progress and pause controls would help in all three cases.

## Reverse

Change the triggers in a superseding decision. Keep the distinction between completed and pending files to avoid rescanning unchanged media.
