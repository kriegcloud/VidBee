---
type: Plan
title: Party gallery and update delivery
description: Track the reviewed steps, independent checkpoints and verification.
---

The [acceptance criteria](SPEC.md) follow the [implementation sequence](../../docs/plans/party-library/16-party-page-plan.md). Work on the independent file evidence, account and people paths can overlap. Start with the gallery, keep browsing local and verify file protection before enabling automatic recovery.

| Step | Work | Status |
| --- | --- | --- |
| 1 | [Open a photo and get back to it](../../docs/plans/party-library/16-party-page-plan.md#step-1) | done |
| 2 | [Find or create a party](../../docs/plans/party-library/16-party-page-plan.md#step-2) | done |
| 3 | [Tell a checked zero from an incomplete check](../../docs/plans/party-library/16-party-page-plan.md#step-3) | done |
| 4 | [Inspect a post without starting work](../../docs/plans/party-library/16-party-page-plan.md#step-4) | done |
| 5 | [Link accounts and find corrections](../../docs/plans/party-library/16-party-page-plan.md#step-5) | done |
| 6 | [Stop updates without changing ownership](../../docs/plans/party-library/16-party-page-plan.md#step-6) | done |
| 7 | [Plan one update for the whole party](../../docs/plans/party-library/16-party-page-plan.md#step-7) | done |
| 8 | [Save new files and recover individual losses](../../docs/plans/party-library/16-party-page-plan.md#step-8) | done |
| 9 | [Recover one member of a larger download](../../docs/plans/party-library/16-party-page-plan.md#step-9) | done |
| 10 | [Show one action and explain the outcome](../../docs/plans/party-library/16-party-page-plan.md#step-10) | done |
| 11 | [Finish TikTok after successful sign-in](../../docs/plans/party-library/16-party-page-plan.md#step-11) | done |
| 12 | [Confirm who appears and save references](../../docs/plans/party-library/16-party-page-plan.md#step-12) | done |
| 13 | [Find the saved training selection](../../docs/plans/party-library/16-party-page-plan.md#step-13) | done |
| 14 | [Review one suggested face in context](../../docs/plans/party-library/16-party-page-plan.md#step-14) | done |
| 15 | Verify the integrated desktop on isolated fixtures, run source and packaged gates, resolve review findings and merge. | doing |
| 16 | Verify the installed application against merged main and record evidence. | todo |

## Current work

The gallery, directory, account controls, post details, update coordinator, file recovery, sign-in and people tools are integrated on the implementation branch. The [gallery measurements](history/2026-12-29-gallery.md) use the same 34 offline Moth illustrations at each size. Source checks, package verification and independent review belong to step 15.

The [isolated desktop test](../../scripts/desktop-foundation/packaged-parties-saved-plan.mjs) clicks **Update party** with two fictional X accounts. It checks eight listings for each account, saves three files, moves one out of the library and updates again. The second update restores one file. The companion keeps the same contents, inode, size and modification time. A third update makes no new transfer. The test uses a synthetic provider in an isolated Linux package.

[The Moth recovery test](../../apps/desktop/test/parties/PartyUpdateJourney.spec.mjs) runs the update and batch coordinators against a fresh SQLite library. Simulated mapping, file transfers and sign-in took 34 saved files to 37, kept 37 after cancellation, then restored one TikTok file to reach 38. Repeating the update added zero. The final result kept 119 unverified posts distinct from the two checked zeros.
