---
type: Plan
title: Saved download plan validation delivery
description: Prove a single saved gallery first, then shared destinations and explicitly approved repairs.
---

No open product questions or known blockers. Benjamin launched execution on 2026-12-29. Follow the [acceptance tests and six decisions](SPEC.md) and the [source map](../../explorations/saved-download-plan-validation/BRIEF.md#map).

| Step | Work | Status |
| --- | --- | --- |
| 1 | Reproduce the linked account → saved post → three-file gallery journey in an isolated profile. Capture incomplete and disconnected-drive cases. | done |
| 2 | Define separate count and verification schemas, legacy decoding and approved work in the shared contracts. Test candidate expansion and deduplication. | done |
| 3 | Update preview, transfer feedback and scoped local checks. Prove slice 1 with delayed verification and no automatic retries. | done |
| 4 | Preserve participating parties and folder choices through queueing and restart. Prove slice 2 with overlapping media and exact batch navigation. | done |
| 5 | Add explicit gallery selection, revalidate each handoff and offer scoped review. Prove slice 3 with mixed outcomes, stale requests and storage pauses. | done |
| 6 | Exercise interruptions, legacy data, large plans, keyboard and locale coverage. Record source gates and isolated packaged results separately. | doing |
| 7 | Verify acceptance and merged implementation PRs, record lessons and close the packet through the repository gate. | todo |

After the closure PR merges, verify with `bun run packets done saved-download-plan-validation`.

## Verification in progress

On December 29 all 1,330 Parties tests passed at `3ab4bb66`, including the 50,000-item fixtures. The isolated Linux health and orchestration journeys passed before and after restart. The 128-download preview left the queue unchanged and the restored batch waited for Resume. These journeys cover the existing safeguards. The new saved-plan, shared, review and review-restart journeys passed on the rebuilt archive beginning `054e0169`. The fixtures use synthetic providers and the packaged queue. A final rebuild and source gate remain open.

Review caught a resumed task that could lose its original queue entry, a repeated post in the gallery count and stale file details after a drive returned. The screen suite at `c8671b34` also checks that a reconnect preserves the current page and keyboard focus. The locale checker passed for all 14 languages.
