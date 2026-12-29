# Parties · One gallery, one update

**Implementation proposal** · 29 December 2026 · [fork/main at 3c016504a](https://github.com/kriegcloud/VidBee/commit/3c016504ac515ad8a87676e4e68d9d2f3d4b880a) · [All 24 decisions and source references](17-party-page-evidence.md)

Open a party to see its saved files. Open **Posts** to see what is still missing. Choose **Update party** once to check active linked accounts, save accessible media and recover confirmed losses. A photo, a post or an update result should lead back to the place where the person started.

**Start with a photo and the way back.** In one reviewable change, give the gallery more room, then make masonry the default. Open a picture, read a saved comment and return to the same tile. This tests the part of the design used on every visit. It can ship independently of account changes and automatic downloads.

The 24 decisions establish design direction. This document proposes the order, data changes and checks. It grants no implementation, release or installation approval. Numbers here are local to this plan. Earlier work packages, goals and their verification records retain their numbering.

## What prompted this

Benjamin described “wasted space”, asked “what is a "collection"?” and reported too many choices and related dialogs. Four account commands were unclear even to the creator. He asked for a masonry gallery and one action covering every linked account. Later, he reported completing 17 specific tasks in the offline examples without needing a change to those paths.

**Design recommendation.** Keep the gallery as the home of a party. Make the common action visible. Show consequences where a person makes a decision. Put an occasional correction beside the affected account. Keep detailed tools available without asking the person to configure an ordinary update.

| Where the person is | What belongs there | Existing ability to protect |
| --- | --- | --- |
| Parties | Find by name or username, see which site matched, create a party | Directory Checks, manual maintenance, pending links and creation without accounts |
| Library | Party name, account count, Update party, Accounts, pictures and compact filters | Grid option, sources, folders, websites, direct files, selections and other media types |
| Posts | Known posts by account and save status, file counts and history | Read first. Separate manual plans, Check files and recovery remain reachable |
| Viewer | Source, caption, tags and saved comments for this file | Multiple sources, review, references, cover, transcripts and return to the same tile |
| Accounts | Link, see counts, followers and following, stop future updates or review a correction | Former accounts, transfers, identity safeguards, review and undo |
| Appearances | Confirmed photos and face suggestions for a person | References stay in Library. Training choices use the existing curation draft |
| Update result | What changed for this party, what is unresolved and where to go next | Global Downloads owns transfers. Parties → Checks owns shared recovery and diagnostics |

## How to use this plan

The 14 steps describe independently testable outcomes. Group them into pull requests according to risk and shared code. Each decision has one primary step. Follow its link for the actual answer, the current source, the difference and a proposed test. A later step may exercise earlier decisions again.

| Work you can review | Steps | What should be possible afterward |
| --- | --- | --- |
| Gallery and directory | [1–2](#step-1) | Find a party, open a photo, read a saved comment and return to the right place |
| Post evidence | [3–4](#step-3) | Tell a checked zero, a partial post, a confirmed loss and an incomplete check apart |
| Accounts | [5–6](#step-5) | Link a profile or stop updates while keeping its history |
| Update party | [7–11](#step-7) | Save new and missing media once, then complete just the account interrupted by sign-in |
| People | [12–14](#step-12) | Review appearances, references, training selections and face suggestions independently |

**Order.** Start with step 1. Step 3 can run independently. The account and person work can branch after step 1. The update path needs reliable evidence from step 3 and account eligibility from step 6. Expose it to users only after the file protections in steps 8–9 pass. Step 11 requires a trustworthy sign-in result.

## A · Browse and return

| Step | Deliverable | Needs | Decisions |
| --- | --- | --- | --- |
| <a id="step-1"></a>**1** | **Open a photo and get back to it**. Give the gallery room, make masonry the default and return to the same photo after reading a comment. | — | [D1](17-party-page-evidence.md#d01) · [D4](17-party-page-evidence.md#d04) · [D8](17-party-page-evidence.md#d08) |
| <a id="step-2"></a>**2** | **Find or create a party**. Search by a remembered handle or create a party with no profile. Make the return target unambiguous. | 1 | [D17](17-party-page-evidence.md#d17) · [D18](17-party-page-evidence.md#d18) |

<a id="first-slice"></a>
### First delivery brief for an implementing agent

**Scope** · Only the three decisions in step 1. Use a disposable party with mixed media, multiple pages, a long account name, a picture with two origins and a saved comment. Include Red canyon.jpg well below the fold and another file without comments. Keep the data and window fixed between captures.

1. **Record the starting point.** Capture the current grid with the same files, controls, notices, locale, scale and sidebar. At 1200 × 800 measure the top of the first thumbnail. At widths 1920 and 2560 measure the usable gallery width. Include a narrow window. These are proposed test sizes. D1 set no pixel target.
2. **Compare space alone.** Keep the uniform tile dimensions and crop. Compact the area above the gallery and relax the page width cap for media. Retain the party identity, file count, active filters and access to tools. Record the same measurements and the number of fully visible tiles. Require a real space gain without clipped controls or hidden keyboard focus.
3. **Change layout separately.** Default to masonry with the whole picture visible. Keep Grid reachable. Adapt the [video placement logic](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/lib/VideoGallery.model.ts#L321-L378) while preserving the Party source order, labels and keyboard movement. Use reliable, orientation-aware proportions from saved media or thumbnail metadata. The [current tile](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/shared/Parties.model.ts#L776-L793) has no dimensions. Start with a stable placeholder for unknown sizes. Reflow around an anchor as measurements arrive. Keep [near-viewport thumbnail loading](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyPicture.tsx#L86-L166).
4. **Complete the round trip.** From the scrolled gallery, open Red canyon.jpg by keyboard, identify @moth_studio and read one saved comment. Close with Escape and repeat with the visible Back control. The same thumbnail has focus and the same viewport position. Check the source remains accurate when more than one account contributed. A missing comment never initiates a network request.
5. **Prove it survives change.** Append a page, resize, load late dimensions, insert two items before the anchor and remove the selected item in separate runs. Check no overlap, off-screen focus, stale action, lost selection or silent reset to the first page. Preserve the uniform fallback, localized labels, visible focus and readable details at high zoom. Compare thumbnail work with the [existing performance evidence](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/goals/runtime-performance/history/2026-12-26-parties-ui.md#L13-L22).

**Return behavior for every step.** Extend the [transcript return path](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/Parties.tsx#L683-L738). Keep the party, view, search, filters, sort, loaded depth, stable item or row ID, focus target and viewport offset per navigation entry. Re-read to the anchor if the [bounded cache](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyQueries.ts#L182-L205) has evicted it. Restore after layout settles without stealing focus from a newer action. If the item vanished, focus the nearest surviving row or the filtered view heading and explain the change. Back from a post restores its list first, then the original gallery. Test browser history and visible controls.

**First review.** Deliver same-content captures for current grid, roomier grid and masonry, plus the keyboard round trip and recorded dimensions. Include narrow and wide results. Leave update services, identity changes and data collection untouched.

## B · Understand posts

| Step | Deliverable | Needs | Decisions |
| --- | --- | --- | --- |
| <a id="step-3"></a>**3** | **Tell a checked zero from an incomplete check**. Resolve file status before filtering or counting. Prove the two cases separately before combining them. | — | [D19](17-party-page-evidence.md#d19) · [D21](17-party-page-evidence.md#d21) |
| <a id="step-4"></a>**4** | **Inspect a post without starting work**. Connect posts, files and prior download records. Preserve the account, row and gallery on return. | 1, 3 | [D7](17-party-page-evidence.md#d07) · [D20](17-party-page-evidence.md#d20) |

**Start with the original task.** From a scrolled Moth Library open Posts → X · @moth_studio. Of the two three-file examples, Red canyon has one saved file and Post 1115000 has none. Open the latter, check 0 of 3, return to the same results and then the original tile. No scan, login, update, download plan or transfer starts. Check the status and totals **before** pagination so filters describe the entire result.

| Evidence | What the interface can say | Automatic action during an explicit update |
| --- | --- | --- |
| Complete inventory, no saved members and reliable new candidate | Not saved · 0 of 3 | Save eligible missing media |
| One of three files present | Partially saved · 1 of 3 | Acquire eligible remaining members without replacing the survivor |
| One of two present, receipt confirms the other was lost | Partially saved · Trail bend.jpg is missing | Recover the lost member after a fresh check |
| Incomplete check with no confirmed matches | Unverified · saved count unknown | Resolve evidence first. Never guess that files are absent |
| One verified file, total unknown | 1 saved · total unknown | Retain positive evidence. Avoid inferring how many remain |
| Changed contents, offline drive, another copy or explicit exclusion | Show the applicable reason | Leave existing data alone. Explain blocked work where relevant |

A checked zero describes current storage. Saying **never downloaded** also requires sufficient history. The current inventory flag covers the library. Test complete and incomplete profiles separately first. To show a checked X zero and an uncertain TikTok zero together, establish completeness for the relevant scope, invalidate it when evidence changes and fall back to Unverified when it is absent. Never infer certainty from the site name.

## C · Manage accounts

| Step | Deliverable | Needs | Decisions |
| --- | --- | --- | --- |
| <a id="step-5"></a>**5** | **Link accounts and find corrections**. Keep linking easy. Put exceptional actions in the selected account and preserve the existing confirmation paths. | 1 | [D6](17-party-page-evidence.md#d06) · [D10](17-party-page-evidence.md#d10) · [D11](17-party-page-evidence.md#d11) · [D12](17-party-page-evidence.md#d12) |
| <a id="step-6"></a>**6** | **Stop updates without changing ownership**. Make update eligibility reversible for a linked account without retiring the identity or deleting history. | 5 | [D9](17-party-page-evidence.md#d09) |

Keep **Link account** straightforward. Reveal the committed row, even beyond the first page. A user should be able to inspect an exceptional action on one account and leave without a write.

| Current action | Proposed location and meaning |
| --- | --- |
| Retire account | Keep historical standing for ownership corrections. **Stop updating this account** is a new, reversible choice for this party’s future updates |
| Preview unlink | **Remove from this party…** previews how many files leave this gallery and states that disk files stay. Back precedes separate confirmation |
| Merge profiles | **This account changed usernames** opens review only when a suitable second profile exists. Check across pages |
| Separate accounts | **Someone else used this username** opens a review scoped to the selected account. Its source observations can describe more than one file or post |

For step 6, I propose treating existing live links as eligible unless explicitly stopped. Keep historical links ineligible. Bind a stop to the current ownership link, never a username string. Recheck link identity and eligibility before starting more work or continuing after sign-in. Resume makes the next update eligible. Existing transfers stay with Downloads. Do not change subscriptions, reclaim names or move files. Preserve the [former-handle review](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/explorations/parties-social-footprint/decisions/2026-12-25-former-handle-review.md#L21-L42) and [website rules](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/docs/plans/party-library/15-party-websites.md#L13-L25).

## D · Update once

| Step | Deliverable | Needs | Decisions |
| --- | --- | --- | --- |
| <a id="step-7"></a>**7** | **Plan one update for the whole party**. Build a durable plan of eligible accounts and supported work. Keep the new control out of the UI until the work is safe to run. | 3, 6 | [D2](17-party-page-evidence.md#d02) |
| <a id="step-8"></a>**8** | **Save new files and recover individual losses**. Give each file one writer. Use the existing transfer queue, verify every result and preserve manual settings. | 7 | [D3](17-party-page-evidence.md#d03) · [D22](17-party-page-evidence.md#d22) |
| <a id="step-9"></a>**9** | **Recover one member of a larger download**. Stage a whole transfer when necessary. Publish only the verified missing members and preserve companion files. | 8 | [D23](17-party-page-evidence.md#d23) |
| <a id="step-10"></a>**10** | **Show one action and explain the outcome**. Expose Update party, show only this party’s progress and link the results back to the exact posts. | 4, 9 | [D5](17-party-page-evidence.md#d05) |
| <a id="step-11"></a>**11** | **Finish TikTok after successful sign-in**. Resume only the interrupted TikTok work. Keep every unrelated result and preserve the manual recovery route. | 10 | [D24](17-party-page-evidence.md#d24) |

### Why the button needs coordination

One click must have one owner. A new map can abandon the previous run’s retryable work. The mapper and the social reader can both write media. Starting the existing commands together risks duplicate transfers, lost recovery and a misleading success count. Keep the renderer responsible for intent and navigation. Put coordination in the desktop service.

**Proposed service contract.** Model the schemas and persisted transitions first, then the service and [desktop operations](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyOperations.ts#L137-L152). Reuse the existing queues and records. The fields and transitions below are engineering proposals.

| Record | Minimum responsibility |
| --- | --- |
| Update | Stable request and update IDs, party ID, explicit save intent, revision, phase and stop reason. Delivering the same request twice must attach to the same work |
| Account and category | Stable account and claim identity, version, eligibility, supported reader, dependency, child job or checkpoint ID, state and reason. A display name cannot authorize work |
| Member | Source post and reliable member identity, destination, prior receipt, reservation, transfer identity and verified library outcome. Deduplicate across listings and retries |
| Result | Distinct new and restored files, post IDs for each result, unresolved reasons and most recent progress. Keep current work independent of expiring diagnostic history |
| Sign-in continuation | Expiring single-use correlation with the update, account, selected sign-in source, outstanding steps and checkpoint generation. Keep credentials out of this record |

**Planning and execution**

1. **Start explicitly.** Snapshot all eligible linked accounts across pages. Revalidate on changes. Show a clear empty outcome if none qualify. Never submit an empty scope to [the download planner](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/shared/Parties.model.ts#L1798-L1807), where empty lists mean all. Coalesce double clicks. Serialize work. Preserve any active, paused or retryable run, including earlier work on this party. A fresh run must never silently discard a pending retry. Show where any blocking work can be resolved.
2. **Plan coverage by provider.** Combine [mapper categories](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/legacy/PartyMapQueue.driver.ts#L424-L483) with [social listings](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/shared/Parties.model.ts#L1425-L1444). Instagram supports posts, highlights, tagged posts, comments, followers and following in the social reader. Facebook has photos, albums and reels, VSCO has gallery and TikTok has posts. X uses mapper support. Preserve available captions, tags and metadata with their source. Distinguish unsupported, restricted, incomplete, sign-in required and complete. Stop on access restrictions. Never follow discovered accounts recursively.
3. **Avoid duplicate writes.** Reuse existing metadata before asking for more. Coordinate the [social reader](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/resources/party-collection/collect.py#L153-L182) with mapper admissions. Choose one writer for a given member. Use a metadata-only path for overlapping reads or explicitly assign acquisition to one path with the same file protections. Keep the [64-listing limit](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyCollections.ts#L118-L148) by scheduling bounded work in waves. Schedule [dependent comments](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyCollections.ts#L157-L169) only after relevant files have been indexed. A count of comments does not establish that their text is present.
4. **Reserve and verify.** Plan for all eligible media in this party and its selected account scope. Apply destinations and deliberate exclusions, including forgotten items. An existing task or copy can satisfy a need. A queue reservation cannot. Use the [durable batches](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDownloadBatches.ts#L129-L182) and global download manager. Verify source metadata, contents and local membership before reporting a new or restored file. An unavailable destination remains unresolved.
5. **Recover at file level.** Use a reliable member request if available. Otherwise transfer the original set into private staging. Match by proven identity even if order changed. Recheck eligibility, member absence and destination immediately before publishing each missing member without replacement. Preserve existing paths, bytes, metadata, record IDs and judgments. Record the result once. On conflict, ambiguous identity or insufficient storage, leave companions alone and explain the outstanding loss. Reconcile a crash between publication and indexing before retry. Clean up only the update’s own staged data.
6. **Finish honestly.** Allow browsing and navigation during work. Show brief progress on this party and expose details on demand. Keep partial successes and failed steps. A pause or cancellation prevents further admissions. Already accepted tasks remain with Downloads. Restart leaves unfinished coordination paused and invalidates pending sign-in events. A repeat must not duplicate verified additions.
7. **Continue TikTok narrowly.** Use the [chosen sign-in source](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/explorations/tiktok-mapper-sign-in/decisions/2026-12-16-sign-in-source.md#L18-L30). Browser launch and exit cannot prove success. Require a positive authorized provider result after the session lock is released, then recheck identity, eligibility and the current checkpoint. Use the [selected retry](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyMapQueue.ts#L734-L775) only with the current run ID, a nonempty set of exact failed steps and a failures-only checkpoint. Rebuild any other outstanding work from this account’s saved plan. A whole-batch retry would also repeat unrelated failures. Reject stale, duplicate, cancelled, expired, paused, unlinked or unrelated attempts. If proof or safe selection is unavailable, retain the notice and manual recovery. Keep automatic continuation unshipped until this gate passes.

### Reconcile earlier decisions without changing their history

| Existing behavior | Scope of the new design |
| --- | --- |
| [C8–C11](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/docs/plans/party-library/11-social-collection.md#L114-L147) require explicit collection, limited access and graph invalidation | D2 uses one deliberate action for supported categories of all eligible linked accounts. No category form on this path. Keep earlier private-run permissions scoped, manual selection elsewhere, local browsing and graph invalidation. Tags and follows confer no ownership or appearance |
| [Shared Checks](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/goals/profile-checks/SPEC.md#L14-L37) provides account-scoped failures, selected retry and paused restart | D5 shows only this update on this party. Preserve shared diagnostics, redaction and manual retries. D24 covers a successful sign-in from the specific notice, never general restart or arbitrary logins |
| [Manual download plans](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/goals/parties-download-orchestration/SPEC.md#L14-L20) and [Check files](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/goals/parties-library-health/SPEC.md#L14-L20) retain operator control | D3, D22 and D23 authorize saving and recovery inside the requested design for **Update party**. Preserve the shared download preference, manual plans and subscriptions. No implicit retry on viewing or periodic background scan |

## E · Review people

| Step | Deliverable | Needs | Decisions |
| --- | --- | --- | --- |
| <a id="step-12"></a>**12** | **Confirm who appears and save references**. Make the named appearance question and reversible file reference easy to reach. Keep the two decisions independent. | 1 | [D13](17-party-page-evidence.md#d13) · [D14](17-party-page-evidence.md#d14) |
| <a id="step-13"></a>**13** | **Find the saved training selection**. Show the existing saved training choices with thumbnails. Return to the same reference filter. | 12 | [D15](17-party-page-evidence.md#d15) |
| <a id="step-14"></a>**14** | **Review one suggested face in context**. Confirm one named suggestion, then show both confirmed photos. Keep approval of a face example separate. | 12 | [D16](17-party-page-evidence.md#d16) |

Keep four facts independent. A person **appears** in a picture. A file is a **reference** for a party. A **training selection** is a saved assessment in the existing person-only draft. A **matching example** needs separate approval. One change must not silently set the other three. Retain negative judgments, correction rules, guest targets and the [synthetic-only pilot boundary](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/goals/party-lora-curation-pilot/PLAN.md#L15-L24).

## What would constitute acceptance

**Proposed examples, using synthetic data.** These are distinct test setups. D5 intentionally leaves a partial post. D22–24 model later successful recovery. The example counts assume that only the named files can be acquired. Keep other incomplete posts inaccessible in this fixture and verify their reasons. Include a second fixture where a checked zero can be filled. Do not make an earlier passing test depend on a failed download in every update.

| Setup and action | Expected result | Check the return or failure path |
| --- | --- | --- |
| Search @silverpine | Instagram’s Iris Wynn and TikTok’s Alder Field are distinguishable | Open Iris and go back to the same two results and focus |
| Create Cedar Trail with a name and type | One empty party with no account | Find its row on return. The exercise did not settle the type |
| Open @moth.clips before updating | 117 known posts and 0 listed files. Inventory certainty is shown separately | Open a post from the empty gallery. Return to all 34 files |
| Earlier update with a partial result | An affected count opens that exact set of posts | Inspect one, go back twice and keep the original filters, position and focus |
| Moth with 34 files and 156 known posts | Two new Red canyon files and restored Trail bend.jpg give 37 files | Sunlit trail is 2 of 2. Existing companion untouched. A repeat adds zero |
| Interrupted TikTok update at 37 | Cancel stays at 37. After verified sign-in from the notice, confirm that Video 001.webm was saved and is now missing. Restore it once to reach 38 | Original run totals are 2 new and 2 restored. Return from the video. The remaining 116 TikTok and 3 VSCO posts stay unverified. Two X posts keep their checked zero |
| Confirm Ridge, choose it as reference and for training, then confirm Stillwater | Two appearances, one reference, one saved training choice, zero newly approved matching examples | Reopen each view. Undo one independent choice without changing the others |

### Verification and rollback for a future change

- **Before editing** · Compare the working base with the pinned sources below and recheck changes in the affected areas. Follow the [port guide](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/docs/effect-port/PORT-GUIDE.md#L1-L11) where applicable. Add tests for each decision to its [listed suites](17-party-page-evidence.md) before changing the behavior. Test schema compatibility and upgrade from an existing library before enabling new writes.
- **First slice** · Start with `bunx --bun vitest run --maxWorkers 1 apps/desktop/test/parties/PartyReturnScreen.spec.mjs apps/desktop/test/parties/PartyPicture.spec.mjs apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs apps/desktop/test/video-gallery-model.spec.ts`. Verify real geometry in a rendered window. Use [Sample → Parties → North Loop Studio](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/docs/ui-preview.md#L1-L27) for quick review and extend its fictional data as needed.
- **Per step** · Run focused tests, `bun run test:parties` and `bun run check:i18n` for UI changes. Check keyboard-only paths, accessible names, narrow and wide windows, long translations, stale data and no network work from browsing. Check migrated and new profiles, interruption, repeated requests and failures at each persistent boundary.
- **Before product handoff** · Run `bun run check`, `bun run test`, `bun run deps:check` and `bun run port:check` as directed by the repository. Use the [packaged desktop harness](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/scripts/desktop-foundation/README.md#L301-L332) on an isolated candidate with simulated providers. Extend it for the new routes, disk preservation, restart and account isolation. A renderer demonstration cannot establish those outcomes.
- **Rollback** · Keep the existing grid, manual tools and queues available during migration. Gate new starts separately from reading existing results. If recovery, identity or sign-in checks fail, stop new admissions, preserve existing files and accepted tasks, reconcile pending writes and expose manual recovery. Exercise an upgrade and a disabled feature with saved results before rollout. Never remove user data to undo a UI change.

### Deferred deliberately

Keep the existing group types, account input and final correction workflows until those interactions are reviewed. The username exercises established discoverability and cancellation only. Do not redesign bulk training, cropping, recognition, correction or export based on single-image exercises. New providers, broader access, scheduling, changes to subscription behavior and recurring retries are outside these decisions. If a particular step causes hesitation later, compare that one change against the current version with identical content and offer to keep it as is.

<a id="baseline"></a>
## Verified baseline on 29 December

The reference is the project fork, **kriegcloud/VidBee**, at `3c016504ac515ad8a87676e4e68d9d2f3d4b880a` (#133). The local main matched it. The installed Linux VidBeep 2.4.0 receipt identifies [2f7e32b9c](https://github.com/kriegcloud/VidBee/commit/2f7e32b9c897c343e65d0a9ff3e4e8f895b645f7) (#132). The [seven intervening files](https://github.com/kriegcloud/VidBee/compare/2f7e32b9c897c343e65d0a9ff3e4e8f895b645f7...3c016504ac515ad8a87676e4e68d9d2f3d4b880a) were Markdown for Clear voice and Audio eraser. No Parties or executable source changed between the two.

An independent copy of that package passed **10 existing offline journeys** with disposable profiles. Six covered localization, social records, indexing, restart, negative cases and unavailable storage. File health and download planning each passed initial and restart checks. The harness used Node 22.23.4, UTC, the existing contained Linux launcher and synthetic media. The application archive SHA-256 was `840782ca65f781ea676303e6ba8e22c4bbcd807a525afe689e178890e0a42414`.

At 1280 × 820 the current Northline fixture showed two accounts, three Library files, cropped tiles and separate Accounts, Social records, Download posts and Check files controls. Posts offered **Hide fully saved posts** and a row at 0 of 1 with **Plan download**. This establishes the current baseline. The December 25 pictures, the Moth study, the renderer sample and this package use different fixtures. No comparison between them establishes space saved, live-provider support or implementation of the 24 decisions.
