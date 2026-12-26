---
type: Research
title: What a Parties observation can establish
description: Map the December 25 research package to the supported inputs, limits and remaining gaps.
---

# What a Parties observation can establish

The source is the 2026-12-25 `SOCIAL_FOOTPRINT` package. Its implementation
brief, graph research report, repository audit, design review and tool catalog
describe [the starting revision](https://github.com/kriegcloud/VidBee/tree/1fe906eac039298c4d1909dbd65e2e41304d5e78).
The catalog is an inventory. The [agreed order](../../../docs/plans/parties-social-footprint.md#agreed-order-after-review)
selects a small set of its readers. All examples used to check them are synthetic.

## Sources and gaps

| Input | What reaches review | What the result leaves open |
| --- | --- | --- |
| Saved account or paste | Offline profile address, handle, library account and known native ID when unambiguous. The shared [address parser](../../../apps/desktop/src/shared/PartyAddresses.model.ts) unwraps known trackers locally. | A name may be reused. A portfolio, repository or invitation belongs in Add links. No profile lookups occur during review. |
| Contact | Selected vCard or jCard properties with the supplied value, contact group and field position. | People in the same file can have conflicting numbers and URLs. Preview each selection. |
| Instagram JSON or ZIP | Recognized profile, connection and media observations with source time where present, acquisition time and parser. Preserve member names for recognized ZIP inputs. | An absent export category says nothing about the corresponding activity. Counts alone supply no edges. No media is downloaded. |
| Saved HTML | Explicit [rel=me](https://microformats.org/wiki/rel-me) or [h-card](https://microformats.org/wiki/h-card) URLs resolved against the stated page. | An ordinary link cannot establish identity. No crawling or script execution. |
| Discord | A one-time [authorization code](https://discord.com/developers/docs/topics/oauth2) exchange, [current user and connections](https://discord.com/developers/docs/resources/user#get-current-user-connections) with available native IDs and visibility, verification and revocation fields. | Requires a public client configured for the loopback redirect. No friend list or background refresh. |
| GitHub | Public [user](https://docs.github.com/en/rest/users/users#get-a-user) and [declared social accounts](https://docs.github.com/en/rest/users/social-accounts#list-social-accounts-for-a-user) for one exact login. | A public declaration is a lead. It cannot prove that another account belongs to this Party. |
| Maigret and socid-extractor | One handle at chosen sites or a locally supplied response, parsed using the [pinned rules](../../../apps/desktop/party-sidecars/worker.py). | Rules age. A block, timeout, unsupported page or missing field supplies no negative evidence. |

## Bounds and identity

The [participant reader](../../../apps/desktop/src/main/lib/legacy/PartyParticipant.driver.ts)
accepts 24 MiB of input and returns at most 5,000 fields. Import at most 500
positions at a time. ZIP limits include 10,000 entries, 128 MiB expanded,
32 MiB per selected member and 64 MiB total selected data. The reader rejects
unsafe paths, links and excessive expansion. It reads members in memory.

The [host](../../../apps/desktop/src/main/lib/parties/PartyHost.entry.ts)
admits one job per source. Each step has 20 seconds, or 180 seconds for the
Discord sign-in. For a saved page or response, the desktop reserves the job
before opening the picker. Its 20 seconds start when the owner chooses a
file. Owner MCP supplies a path directly, so its timer starts immediately.
Cancelling the job discards a late selection.
[Main](../../../apps/desktop/src/main/lib/legacy/PartyAcquisition.driver.ts)
bounds each response to 512 KiB and each request to eight seconds. A step
returns at most 100 observations. A Discord job can make three requests,
GitHub two and Maigret one per chosen site. Maigret supports GitHub, Pinterest,
TikTok and VSCO. The saved-response reader supports GitHub, Instagram,
Pinterest and TikTok. No response initiates another search. There is no
provider cache, recurring schedule, billing or credential store.

The [ranking query](../../../apps/desktop/src/main/lib/parties/PartyDiscovery.ts)
counts an origin once, even when encountered through multiple readers. Each
of the first three origins contributes three points. Up to two independent
confirmed neighbors contribute one point each. A recent observation within
90 days adds one point. A native ID and a verified declaration each add two.
No active origin, a conflicting identity or a contradiction gives zero.
Scores order review only. Removing a source recalculates support. Namespaced
IDs stay strings so a 19-digit identifier cannot lose precision.

An Instagram export may identify the declaring profile even when the owner
selects only its website field. The reader derives a Party-specific identifier
from the normalized profile URL. A copy of the same page supplied as HTML
therefore supports the same origin without adding the unselected username
to the evidence. Withdrawing one copy leaves the other copy active. Contact
fields with distinct native IDs stay separate so the owner can see a conflict
before linking. A Discord user URL already identifies its numeric account.
Reading the same ID from Discord later cannot reopen a rejection.

## Evaluation boundary

[The tests](../../../apps/desktop/test/parties) cover parser outputs, stale
and changed identities, copied sources, interruptions, omissions and owner
corrections. They do not measure provider recall or a live OAuth sign-in.
D11 requires a specific unanswered question after participant inputs, official
connections and the local tools. Measure additional confirmed records and
review minutes on the same inputs before trying a second source. No such
cohort or paid trial is part of this delivery. A later adapter must first
identify what it can add, including its ID namespace and coverage limits.
