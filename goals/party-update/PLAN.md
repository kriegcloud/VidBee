---
type: Plan
title: Party gallery and update delivery
description: Track the reviewed steps, independent checkpoints and verification.
---

The [acceptance criteria](SPEC.md) follow the [implementation sequence](../../docs/plans/party-library/16-party-page-plan.md). Work on the independent file evidence, account and people paths can overlap. Start with the gallery, keep browsing local and verify file protection before enabling automatic recovery.

| Step | Work | Status |
| --- | --- | --- |
| 1 | [Open a photo and get back to it](../../docs/plans/party-library/16-party-page-plan.md#step-1) | doing |
| 2 | [Find or create a party](../../docs/plans/party-library/16-party-page-plan.md#step-2) | doing |
| 3 | [Tell a checked zero from an incomplete check](../../docs/plans/party-library/16-party-page-plan.md#step-3) | doing |
| 4 | [Inspect a post without starting work](../../docs/plans/party-library/16-party-page-plan.md#step-4) | doing |
| 5 | [Link accounts and find corrections](../../docs/plans/party-library/16-party-page-plan.md#step-5) | doing |
| 6 | [Stop updates without changing ownership](../../docs/plans/party-library/16-party-page-plan.md#step-6) | doing |
| 7 | [Plan one update for the whole party](../../docs/plans/party-library/16-party-page-plan.md#step-7) | doing |
| 8 | [Save new files and recover individual losses](../../docs/plans/party-library/16-party-page-plan.md#step-8) | doing |
| 9 | [Recover one member of a larger download](../../docs/plans/party-library/16-party-page-plan.md#step-9) | doing |
| 10 | [Show one action and explain the outcome](../../docs/plans/party-library/16-party-page-plan.md#step-10) | doing |
| 11 | [Finish TikTok after successful sign-in](../../docs/plans/party-library/16-party-page-plan.md#step-11) | doing |
| 12 | [Confirm who appears and save references](../../docs/plans/party-library/16-party-page-plan.md#step-12) | doing |
| 13 | [Find the saved training selection](../../docs/plans/party-library/16-party-page-plan.md#step-13) | doing |
| 14 | [Review one suggested face in context](../../docs/plans/party-library/16-party-page-plan.md#step-14) | doing |
| 15 | Verify the integrated desktop on isolated fixtures, run source and packaged gates, resolve review findings and merge. | doing |
| 16 | Verify the installed application against merged main and record evidence. | todo |

## Current work

The first pull request covers steps 1 and 2. It brings the gallery, the return from the viewer, party search and group creation together. The existing Posts, Accounts and people tools stay available. The second pull request covers steps 3 to 14, including the new update command.

The [gallery measurements](history/2026-12-29-gallery.md) use the same 34 offline Moth illustrations at each size. The [workspace tests](../../apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs) read a saved comment and return to the same tile. The [layout tests](../../apps/desktop/test/parties/PartyGalleryLayout.spec.mjs) hold a picture or a control in place while other pictures change size. The [directory tests](../../apps/desktop/test/parties/PartyPartsScreen.spec.mjs) return to a search by handle and create a group without an account. Package verification belongs to step 15.
