---
type: Plan
title: Deliver Parties discovery and sharing
description: Verify each input, the review transaction, the graph, friend reads and the next-launch build.
---

# Deliver Parties discovery and sharing

The [brief](../../explorations/parties-social-footprint/BRIEF.md) defines
step 1. The [roadmap](../../docs/plans/parties-social-footprint.md#agreed-order-after-review)
defines the remaining feature steps. Keep the packaged restart proof even
when the source suites pass.

| Step | Work and evidence | Status |
| --- | --- | --- |
| 1 | Save input positions, observations and decisions. Preview eligible selections, reopen evidence, correct one account and retain receipts. | done [Review tests](../../apps/desktop/test/parties/PartyDiscovery.spec.mjs) |
| 2 | Preview and import selected contacts and Instagram JSON, including archives. Read explicit links on saved pages. | done [Input tests](../../apps/desktop/test/parties/PartyParticipant.spec.mjs) |
| 3 | Read Discord connections and GitHub social declarations on request. Check response fixtures and unavailable services. | done [Adapter tests](../../apps/desktop/test/parties/PartyAcquisition.spec.mjs) |
| 4 | Run the pinned optional readers with site, response and time limits. Preserve cancellation and checkpoint state. | done [Reader tests](../../apps/desktop/party-sidecars/test_worker.py) |
| 5 | Group copied sources, track conflicts and show the reasons for ranking. Recompute on withdrawal. | done [Ranking tests](../../apps/desktop/test/parties/PartyDiscovery.spec.mjs) |
| 6 | Render one Party in Sigma with the same records and evidence as the keyboard list. | done [Graph check](../../scripts/desktop-foundation/packaged-parties-discovery.mjs) |
| 7 | Preview selected records and serve five read-only friend tools. Check isolation and immediate correction. | done [Endpoint tests](../../apps/desktop/test/parties/PartyFriendHttp.spec.mjs) |
| 8 | Run source checks, review the public MCP changes, build and verify the desktop, CLI and extension. | done [Source and package checks](history/2026-12-26-delivery.md#source-checks) |
| 9 | Merge the reviewed implementation into main. | done [PR 113](https://github.com/kriegcloud/VidBee/pull/113) |
| 10 | Build merged main, check the extracted package and switch the workstation targets for next launch. | done [Workstation installation](history/2026-12-26-delivery.md#workstation-installation) |
| 11 | Record proof and close this packet separately on main. | done [Delivery record](history/2026-12-26-delivery.md) |

## Closing note

The seven stages shipped together. The [integration notes](history/2026-12-26-integration.md)
trace the corrections found in review. Recording the exact source batch
keeps an explanation tied to the evidence the owner chose, even when two
imports contain the same account. Testing the packaged app caught a missed
Defer click and confirmed the fix for the file picker timeout.

The [delivery record](history/2026-12-26-delivery.md) distinguishes the tested pull
request build from the installed main build. The workstation uses the new
version on its next launch. D11 still needs a measured gap before any
provider trial.
