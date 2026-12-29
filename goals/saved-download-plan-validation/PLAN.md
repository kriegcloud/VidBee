---
type: Plan
title: Saved download plan validation delivery
description: Prove a single saved gallery first, then shared destinations and explicitly approved repairs.
---

No open product questions or known blockers. Benjamin launched execution on 2026-12-29. Follow the [acceptance tests and six decisions](SPEC.md) and the [source map](../../explorations/saved-download-plan-validation/BRIEF.md#map).

| Step | Work | Status |
| --- | --- | --- |
| 1 | Reproduce the linked account → saved post → three-file gallery journey in an isolated profile. Capture incomplete and disconnected-drive cases. | doing |
| 2 | Define separate count and verification schemas, legacy decoding and approved work in the shared contracts. Test candidate expansion and deduplication. | doing |
| 3 | Update preview, transfer feedback and scoped local checks. Prove slice 1 with delayed verification and no automatic retries. | doing |
| 4 | Preserve participating parties and folder choices through queueing and restart. Prove slice 2 with overlapping media and exact batch navigation. | doing |
| 5 | Add explicit gallery selection, revalidate each handoff and offer scoped review. Prove slice 3 with mixed outcomes, stale requests and storage pauses. | doing |
| 6 | Exercise interruptions, legacy data, large plans, keyboard and locale coverage. Record source gates and isolated packaged results separately. | todo |
| 7 | Verify acceptance and merged implementation PRs, record lessons and close the packet through the repository gate. | todo |

After the closure PR merges, verify with `bun run packets done saved-download-plan-validation`.

## Source checks in progress

On December 29 the renderer and workspace suites passed 135 tests at `60653e2b`. The fixtures exercise preview counts, mixed file outcomes, shared navigation, separate folder choices, gallery approval and renewal of an expired review. These use simulated service responses. The locale checker passed for all 14 languages. The packaged harness built its disposable orchestration and health fixtures. Actual queue, storage, restart and packaged evidence remains open.
