---
type: Plan
title: Deliver party face review
description: Sequence the desktop changes and verify each acceptance criterion.
---

# Deliver party face review

**Current state** — Benjamin requested implementation, review, merge and installation on 2026-12-26. Integrated verification and UI review are in progress. Follow the [code map](../../explorations/party-face-review/BRIEF.md#map) and [acceptance criteria](SPEC.md#acceptance).

| Step | Status | Work and proof | Depends on |
| --- | --- | --- | --- |
| 1 | done | Read the port guide and prior recognition checks. Build isolated fixtures for two files with 12 detections, a lookalike, a recurring guest, a long video and a paged queue. Establish current behavior in host and screen tests. | Start request |
| 2 | doing | First vertical slice. Model explicit draft membership, exclusions and distinct file counts. Wire source preview, reset, zero guard, cancel and both assignment paths through to the person view. Prove A3 without writing verdicts. | 1 |
| 3 | doing | Extend shared query schemas before host handlers. Filter before paging and compute distinct counts. Wire review navigation, stale revision recovery, bounded selection and accessible status messages. Prove A1–A2. | 2 |
| 4 | doing | Add per-detection Ignore and Restore to schemas, migration, host queries, lifecycle cleanup and UI. Test persistence, new sightings and isolation from identity decisions. Prove A4. | 3 |
| 5 | doing | Connect person evidence filters, approved examples, viewer jumps and return state. Verify selection, correction, keyboard navigation, localization and curation boundaries for A5–A6. | 3, 4 |
| 6 | doing | Run targeted and repository checks. Package Linux, replay the full workflow offline in a disposable profile and record A7 evidence. Resolve failures before closeout. | 5 |

## Verification

Extend [host](../../apps/desktop/test/parties/PartyFaces.spec.mjs) and [screen](../../apps/desktop/test/parties/PartyFacesScreen.spec.mjs) suites with deterministic IDs, delayed responses and explicit before/after assertions. Include the existing curation tests. Follow the [previous packaged validation](../party-face-recognition/history/2026-12-25-validation.md) for local inference and video evidence. Separate deterministic fixture results from real inference. Never run against the owner’s live profile.

Run `bun run check`, `bun run test`, `bun run deps:check`, `bun run port:check` and `bun run packets:check`. Attach a dated history report mapping each acceptance item to its proof. Record the final installed revision separately from the branch build.
