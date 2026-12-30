---
type: Goal
title: One gallery and one update for a party
description: Deliver the 24 reviewed Parties interactions in the desktop and verify the local installation.
status: done
from: explorations/parties-media
carriedFrom: goals/profile-checks
---

## Objective

On December 29, 2026, after the [implementation proposal](../../docs/plans/party-library/16-party-page-plan.md) and the clarification that the new experience still required implementation, Benjamin asked “I want to see all of this through to completion.” This opens the goal directly. The [24 decisions](../../docs/plans/party-library/17-party-page-evidence.md) record his choices, the earlier offline tasks and the behavior to preserve. The proposal and exercises remain historical evidence.

Make saved media the first thing a person sees. One deliberate action checks all eligible accounts, saves new media and safely recovers missing files. Return to the same place after inspecting any result.

## Non-goals

No new provider access, scheduled recovery, live sign-in or private data collection for testing. Leave subscription settings, the final attribution decisions, training, export and recognition models unchanged.

## Constraints

Keep the global download manager and existing manual tools. Browsing stays local. Preserve account identity, evidence, independent human decisions, privacy, intentional exclusions and existing files. Incomplete evidence must remain explicit. Use disposable profiles and simulated providers. Never interrupt the owner's desktop or test on the live profile.

## Acceptance

- [x] D1, D4 and D8. Compare the same gallery at narrow and wide sizes. Open a whole picture from masonry, read a saved comment and return by keyboard. Verify the grid fallback and bounded thumbnail work. [Gallery measurements](history/2026-12-29-gallery.md), [layout](../../apps/desktop/test/parties/PartyGalleryLayout.spec.mjs) and [viewer return](../../apps/desktop/test/parties/PartyReturnScreen.spec.mjs).
- [x] D17 and D18. Search by handle across sites, open a party, return to the search and create a group without accounts. [Directory queries](../../apps/desktop/test/parties/PartyCounts.spec.mjs) and [search and creation](../../apps/desktop/test/parties/PartyPartsScreen.spec.mjs).
- [x] D7 and D19–21. Separate listed files, post totals, checked zeros, partial saves, prior losses and unverified records in scoped, paged reads and the detail view. Back restores the row and gallery without network work. [Post evidence](../../apps/desktop/test/parties/PartyPosts.spec.mjs) and [post navigation](../../apps/desktop/test/parties/PartyPostsScreen.spec.mjs).
- [x] D6 and D9–12. Link and find an account, stop and resume its future updates without changing ownership, preview removal and reach both identity corrections. Verify restart and stale changes. [Ownership and restart](../../apps/desktop/test/parties/PartyStore.spec.mjs) and [account controls](../../apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs).
- [x] D2, D3 and D5. Test one explicit update covering every eligible account and supported listing. Verify coordination, progress, return paths, no double admission and independence from other runs. [Update coordination](../../apps/desktop/test/parties/PartyUpdateCoordinator.spec.mjs) and [the packaged update](../../scripts/desktop-foundation/README.md#update-party).
- [x] D22–23. Test automatic recovery, including whole-set transfers, untouched companions, cancellation, uncertain storage, concurrent writes, restart and verified results. [Recovery planning](../../apps/desktop/test/parties/PartyUpdateFiles.spec.mjs) and [publishing files](../../apps/desktop/test/parties/PartyUpdateStaging.spec.mjs).
- [x] D24. Only a verified sign-in from the interrupted TikTok notice resumes its pending checks and downloads. Test cancellation, stale claims and unrelated failures. [Sign-in verification](../../apps/desktop/test/parties/PartySignIn.spec.mjs) and [account-specific retries](../../apps/desktop/test/parties/PartyUpdateJourney.spec.mjs).
- [x] D13–16. Verify one named appearance, a reference, a saved training selection and one face confirmation without coupling the decisions. [Appearances and references](../../apps/desktop/test/parties/PartyCurationScreen.spec.mjs), [training selection](../../apps/desktop/test/parties/PartyTrainingScreen.spec.mjs) and [face review](../../apps/desktop/test/parties/PartyFacesScreen.spec.mjs).
- [x] Pass source and package checks, review changes, merge through the repository gate and verify the local installation against the merged product tree. Record the separate evidence. [Source, package, review and installation evidence](history/2026-12-29-verification.md).

## Decisions

Use the [numbered design evidence](../../docs/plans/party-library/17-party-page-evidence.md), [existing Checks decisions](../profile-checks/SPEC.md#decisions) and [account rules](../../explorations/parties-social-footprint/decisions/2026-12-25-former-handle-review.md). The new party action is explicit. Preserve scoped checks, paused restart, unrelated manual choices and existing access restrictions.

On December 29 Benjamin selected two feature pull requests. The wider masonry gallery, viewer return, search and group creation go first. Post details, people, accounts and one-button updates follow together. The change to delivery order leaves all 24 decisions in place.
