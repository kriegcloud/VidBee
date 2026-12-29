# Parties · Evidence for the 24 design decisions

[Implementation plan](16-party-page-plan.md) · 29 December 2026 · [fork/main at 3c016504a](https://github.com/kriegcloud/VidBee/commit/3c016504ac515ad8a87676e4e68d9d2f3d4b880a) · Planning only

Each entry separates Benjamin’s response from the proposed route, the evidence in the repository and the test that would demonstrate the change. **“Keep it as is” refers to the offline exercise.** The routes are examples written by the agent. No individual click sequence or completion time was recorded.

D1 selected a comparison. D2–4 and D22–24 specified behavior. D5–21 record Benjamin’s experience in the offline exercises. The five labels below describe the principal work for each decision. They do not measure completion, effort or confidence.

| Work | Count | Meaning | Decisions |
| --- | ---: | --- | --- |
| Measure | 1 | A comparison to run with the same content. | [D1](#d01) |
| Keep | 3 | Protect an existing capability and verify the return path. | [D10](#d10) · [D14](#d14) · [D18](#d18) |
| Connect | 10 | Make existing actions or records reachable in the reviewed flow. | [D5](#d05) · [D6](#d06) · [D7](#d07) · [D8](#d08) · [D11](#d11) · [D12](#d12) · [D13](#d13) · [D15](#d15) · [D16](#d16) · [D20](#d20) |
| Extend | 6 | Change how data, layout or queue logic works. | [D3](#d03) · [D4](#d04) · [D17](#d17) · [D19](#d19) · [D21](#d21) · [D22](#d22) |
| Build | 4 | Add behavior that has no complete equivalent on main. | [D2](#d02) · [D9](#d09) · [D23](#d23) · [D24](#d24) |

<a id="sources"></a>
## Reading the evidence

- The December 29 **Parties · One party, one update** study contains a task map and 24 dated records in its `decisions/` folder. Each entry below preserves the displayed answer and the source filename. In D1 and D3 the task map includes the recommendation marker that the stored answer omits.
- The study’s Moth examples combine separate synthetic cases. The counts illustrate a test. The baseline package used Northline. The [verification notes](16-party-page-plan.md#baseline) explain the boundary.
- Links in **Main** and **Existing tests to extend** point to the exact commit. The tests cover nearby behavior. They have not established the proposed outcomes. Steps belong to this plan only.

## A · Browse and return

<a id="d01"></a>
### D1 · Use more of the window

**Measure** · [Step 1](16-party-page-plan.md#step-1) · Comparison choice

> Use more of the window (Recommended) — test the space above and beside the gallery while keeping today’s thumbnails.

**Study route** · Window study → Same window size → Compare space → Original view

This choice set the order of the comparison. The alternative layouts are estimates.

**On main** — The party page stops growing at 96rem. The heading, tools, folder and filters sit above the first tile. The latest Checks change already removed two status rows.

**Proposed work** — Compare the same window, records, notices and uniform thumbnails before changing tile geometry. Compact the header and let the gallery grow. Keep long text readable in detail views.

**Prove it** — At 1200 × 800 record the first tile’s top edge before and after. At 1920 and 2560 record usable grid width. Resize with a tool focused and verify it stays reachable. The old study’s pixel values are observations, never targets.

Study record · `2026-12-29-use-more-of-the-window.md`<br>
**Main** · [parties.css:48–56](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/parties.css#L48-L56) · [Parties.tsx:1125–1158](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/Parties.tsx#L1125-L1158) · [SPEC.md:22–26](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/goals/profile-checks/SPEC.md#L22-L26)<br>
**Existing tests to extend** · [PartyWorkspaceScreen.spec.mjs:629–645](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs#L629-L645)

<a id="d04"></a>
### D4 · Default to masonry

**Extend** · [Step 1](16-party-page-plan.md#step-1) · Direct choice

> I like this a lot better. Can we make the gallery masonry style by default?

**Study route** · Moth’s Library → Masonry → Compare grid → Masonry again

The exercise used fictional artwork. It cannot establish performance on a large library.

**On main** — Party thumbnails use a 16∶10 crop. The separate video gallery places items in the shortest column and handles spatial keys, but clamps video ratios. A Party tile carries no dimensions.

**Proposed work** — Adapt the positioning logic for full proportions, variable captions, posters and placeholders. Preserve order and bounded thumbnail loading. Offer the uniform grid retained in the prototype.

**Prove it** — Mix portrait, landscape, extreme ratios, audio, video, missing and late thumbnails. Append a page, resize, toggle layouts and use keyboard navigation in both directions. Nothing overlaps, jumps out of view or requires decoding every original.

Study record · `2026-12-29-masonry-default.md`<br>
**Main** · [parties.css:608–645](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/parties.css#L608-L645) · [Parties.model.ts:776–793](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/shared/Parties.model.ts#L776-L793) · [VideoGallery.model.ts:321–378](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/lib/VideoGallery.model.ts#L321-L378) · [PartyPicture.tsx:86–166](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyPicture.tsx#L86-L166)<br>
**Existing tests to extend** · [video-gallery-model.spec.ts:154–179](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/video-gallery-model.spec.ts#L154-L179) · [PartyPicture.spec.mjs:109–129](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyPicture.spec.mjs#L109-L129)

<a id="d08"></a>
### D8 · Read the source and one comment

**Connect** · [Step 1](16-party-page-plan.md#step-1) · Offline task report

> Keep it as is (Recommended if it felt clear) — I found the source and comments and got back without guessing.

**Study route** · Moth’s Library → Red canyon.jpg → Source & comments → Same thumbnail

This review covered a photo and its comments. Video playback remains untested.

**On main** — The viewer shows sources and can load saved comments when you ask. Closing can return focus to the photo, but the gallery can scroll while the viewer opens.

**Proposed work** — Put the source beside the filename. Keep other sources available. On close, return to the same photo at the same height in the window, even if new files arrived.

**Prove it** — Scroll to Red canyon.jpg. Open it, find @moth_studio, read a saved comment and close. Check that the same picture has keyboard focus and stays in place. Repeat with no saved comments. Neither visit should go online.

Study record · `2026-12-29-keep-viewer-flow.md`<br>
**Main** · [PartyViewer.tsx:702–713](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyViewer.tsx#L702-L713) · [PartyViewer.tsx:864–872](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyViewer.tsx#L864-L872) · [PartySocial.tsx:562–574](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartySocial.tsx#L562-L574) · [Parties.tsx:741–779](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/Parties.tsx#L741-L779)<br>
**Existing tests to extend** · [PartyWorkspaceScreen.spec.mjs:3357–3377](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs#L3357-L3377) · [PartySocial.spec.mjs:633–643](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartySocial.spec.mjs#L633-L643)

<a id="d17"></a>
### D17 · Find a party by a linked username

**Extend** · [Step 2](16-party-page-plan.md#step-2) · Offline task report

> Keep it as is (Recommended) — I found the right gallery and got back without guessing.

**Study route** · Parties → Search @silverpine → Open Iris Wynn → Same two results

The exercise used one handle shared across two sites. It did not cover an old username or a profile URL.

**On main** — Directory search already matches names and handle substrings. The summary omits the matching site and handle. The search text belongs to the list and can be lost when a party opens.

**Proposed work** — Normalize a leading @ for handle lookup and preserve name search. Include the matching site and username with each result. Open Library from the result and restore the previous search by party ID.

**Prove it** — Search @silverpine. Distinguish Instagram’s Iris Wynn from TikTok’s Alder Field. Open Iris, then return to both hits and the same focused row. Repeat after pagination and a stale search response.

Study record · `2026-12-29-keep-directory-search.md`<br>
**Main** · [PartyDirectory.ts:186–211](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDirectory.ts#L186-L211) · [Parties.model.ts:308–320](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/shared/Parties.model.ts#L308-L320) · [Parties.tsx:281–295](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/Parties.tsx#L281-L295) · [Parties.tsx:364–398](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/Parties.tsx#L364-L398)<br>
**Existing tests to extend** · [PartyWorkspaceScreen.spec.mjs:2459–2471](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs#L2459-L2471) · [PartyCounts.spec.mjs:1047–1058](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyCounts.spec.mjs#L1047-L1058)

<a id="d18"></a>
### D18 · Create a party without an account

**Keep** · [Step 2](16-party-page-plan.md#step-2) · Offline task report

> Keep it as is (Recommended) — I could create the group and find it again without guessing.

**Study route** · Parties → Create Cedar Trail → Empty Library → Find Cedar Trail

Benjamin did not say which type he chose. The distinction between Organization and Collective remains open.

**On main** — The existing form accepts name and type without a profile or picture. A request ID protects creation from duplicates. The new party opens immediately.

**Proposed work** — Keep that form short. Reveal the newly created party on return even when the previous search excludes it or the new row sorts beyond the first page. Preserve pending-link creation.

**Prove it** — Create Cedar Trail with no account, then return and find exactly one saved party. Cancel another creation without losing the query. Replay a lost response without duplicating it. The exercise established no preferred group type.

Study record · `2026-12-29-keep-party-creation.md`<br>
**Main** · [CreateParty.tsx:14–86](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/CreateParty.tsx#L14-L86) · [PartyDirectory.ts:144–170](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDirectory.ts#L144-L170) · [Parties.tsx:398–407](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/Parties.tsx#L398-L407)<br>
**Existing tests to extend** · [PartyWorkspaceScreen.spec.mjs:539–562](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs#L539-L562)

## B · Understand posts

<a id="d19"></a>
### D19 · Find a post with no saved files

**Extend** · [Step 3](16-party-page-plan.md#step-3) · Offline task report

> Keep it as is (Recommended) — I found the post, checked the count and got back without guessing.

**Study route** · Moth’s Library → X posts → Compare three-file posts → Same gallery position

A verified zero describes the current count. Download history is separate evidence.

**On main** — Posts shows counts and a coarse Hide fully saved posts filter. The query currently includes all non-saved coverage states together. Some row actions lead to an account-wide plan.

**Proposed work** — Add exact save-status filters to the paged read using effective evidence. Keep the current broad view available. Open a read-only post with the same count and only genuinely known positions.

**Prove it** — Under X, Not saved includes 1115000 at 0 of 3 and 1115001 at 0 of 2. It excludes Red canyon at 1 of 3 and uncertain records. Check totals across a page boundary and return to the row without starting a plan.

Study record · `2026-12-29-keep-unsaved-post.md`<br>
**Main** · [PartyMapped.tsx:133–174](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyMapped.tsx#L133-L174) · [PartyMapped.tsx:210–272](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyMapped.tsx#L210-L272) · [PartyLibrary.ts:275–296](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyLibrary.ts#L275-L296) · [Parties.model.ts:835–849](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/shared/Parties.model.ts#L835-L849)<br>
**Existing tests to extend** · [PartyWorkspaceScreen.spec.mjs:3074–3090](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs#L3074-L3090) · [PartyWorkspaceScreen.spec.mjs:3485–3500](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs#L3485-L3500)

<a id="d21"></a>
### D21 · Keep unverified results distinct

**Extend** · [Step 3](16-party-page-plan.md#step-3) · Offline task report

> Keep it as is (Recommended if clear) — I could tell which one was certain and get back without guessing.

**Study route** · Moth’s Library → Posts → Compare the two histories → Same gallery position

A file check must establish a loss before automatic recovery. The wording of an empty gallery remains open.

**On main** — The library-wide partial flag can turn an apparent zero into unknown. Unknown totals can coexist with known saved files. A zero count alone cannot prove that no download ever occurred.

**Proposed work** — Keep positive file evidence. Display a checked zero only where inventory is complete. Show history claims only if supported. Establish narrower completeness evidence before mixing different levels of certainty in one incomplete library.

**Prove it** — First use separate complete and incomplete profiles. Video 001 stays Unverified. Post 1115001 can show 0 of 2 in the complete profile. Also test one known file with no expected total and a formerly saved file that is now missing.

Study record · `2026-12-29-keep-unverified-distinct.md`<br>
**Main** · [PartySchema.ts:256–287](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartySchema.ts#L256-L287) · [PartyLibrary.ts:125–138](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyLibrary.ts#L125-L138) · [PartyHealth.ts:126–132](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyHealth.ts#L126-L132) · [PartyMapped.tsx:253–266](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyMapped.tsx#L253-L266)<br>
**Existing tests to extend** · [PartyStore.spec.mjs:446–457](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyStore.spec.mjs#L446-L457) · [PartyStore.spec.mjs:773–795](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyStore.spec.mjs#L773-L795) · [PartyHealthScreen.spec.mjs:142–162](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyHealthScreen.spec.mjs#L142-L162)

<a id="d07"></a>
### D7 · Count files and posts separately

**Connect** · [Step 4](16-party-page-plan.md#step-4) · Offline task report

> Keep it as is (Recommended if it felt clear) — I could tell what was saved and get back without guessing.

**Study route** · Posts → TikTok · @moth.clips → Check its Library → All files

The agent noticed that the empty gallery headline could suggest more certainty than the incomplete file check supports. Benjamin did not report that concern.

**On main** — Profiles compute separate post and file counts. Library and Posts already accept account scope. A filtered empty gallery has no direct route to its known posts.

**Proposed work** — Link account counts to the scoped views. Say how many files are listed locally without inferring a download history. Return to the unfiltered gallery with its earlier position.

**Prove it** — For @moth.clips open a known post, find 117 posts and 0 listed files, and reach the posts from that empty gallery. Back restores the original full gallery, filters and focus.

Study record · `2026-12-29-keep-library-posts-flow.md`<br>
**Main** · [PartyDirectory.ts:253–270](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDirectory.ts#L253-L270) · [Parties.tsx:573–640](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/Parties.tsx#L573-L640) · [Parties.tsx:1490–1517](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/Parties.tsx#L1490-L1517) · [PartyMapped.tsx:133–151](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyMapped.tsx#L133-L151)<br>
**Existing tests to extend** · [PartyWorkspaceScreen.spec.mjs:1261–1276](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs#L1261-L1276) · [PartyReturnScreen.spec.mjs:110–144](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyReturnScreen.spec.mjs#L110-L144)

<a id="d20"></a>
### D20 · See what went missing and what a retry might fetch

**Connect** · [Step 4](16-party-page-plan.md#step-4) · Offline task report

> Keep it as is (Recommended) — I found the name, understood what might download and got back without guessing.

**Study route** · Partially saved → Sunlit trail → Inspect Trail bend.jpg → Same gallery position

Reading a post starts no work. Decisions 22 and 23 cover recovery when you explicitly update the party.

**On main** — Check files knows missing member names and original tasks. The mapped row has a recovery hint. A surviving file plus a lost member can be classified as partial even when the Missing post count is zero.

**Proposed work** — Load the surviving and missing members together only when a post opens. Name the previous file and explain whole-download scope if supported. Keep inspection separate from the existing repeat action.

**Prove it** — Inspect Sunlit trail at 1 of 2. See Sunlit trail.jpg, missing Trail bend.jpg and the possibility of transferring both. Back restores that row, then the gallery. No scan, collection, recovery or queue admission is triggered by reading.

Study record · `2026-12-29-keep-file-history.md`<br>
**Main** · [PartyHealth.ts:111–132](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyHealth.ts#L111-L132) · [PartyHealth.ts:194–209](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyHealth.ts#L194-L209) · [PartyHealth.tsx:394–460](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyHealth.tsx#L394-L460) · [PartyMapped.tsx:99–115](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyMapped.tsx#L99-L115)<br>
**Existing tests to extend** · [PartyHealthQuery.spec.mjs:113–144](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyHealthQuery.spec.mjs#L113-L144) · [PartyHealthScan.spec.mjs:102–120](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyHealthScan.spec.mjs#L102-L120)

## C · Manage accounts

<a id="d06"></a>
### D6 · Link an account and see it in the list

**Connect** · [Step 5](16-party-page-plan.md#step-5) · Offline task report

> Keep it as is (Recommended if it felt clear) — I finished without guessing.

**Study route** · Accounts → Link account → Verify @moth.notes → Same gallery

The demo supplies a sample profile. It did not test typing a URL, duplicate resolution or the first automatic check.

**On main** — Accounts already supports saved profiles, pasted addresses, preview, partial success and conflict review. Websites are a separate kind of link. A new profile can land beyond the visible page.

**Proposed work** — Give Link account one obvious entry. Reveal the saved platform and username after the write. Preserve preview freshness, mixed pastes, conflicts and former-name review. Restore the gallery on close.

**Prove it** — Add Instagram @moth.notes. Verify the row after reopening, even with more than 25 links. Return to the same tile. Also check duplicates, stale previews, mixed success and cancellation. Linking by itself starts no update.

Study record · `2026-12-29-keep-link-account-flow.md`<br>
**Main** · [PartyAccounts.tsx:168–193](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyAccounts.tsx#L168-L193) · [PartyAccounts.tsx:328–379](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyAccounts.tsx#L328-L379) · [PartyAccounts.model.ts:41–76](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyAccounts.model.ts#L41-L76) · [PartyDirectory.ts:735–769](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDirectory.ts#L735-L769)<br>
**Existing tests to extend** · [PartyWorkspaceScreen.spec.mjs:2752–2768](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs#L2752-L2768) · [PartyStore.spec.mjs:535–545](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyStore.spec.mjs#L535-L545)

<a id="d10"></a>
### D10 · Preview removing the link

**Keep** · [Step 5](16-party-page-plan.md#step-5) · Offline task report

> Keep it as is (Recommended if it felt clear) — I understood both consequences and could back out.

**Study route** · Accounts → @moth_studio → Preview removal → Back to the account

The exercise covered the preview and cancellation. The number of photos that stay can depend on confirmed appearances and other sources.

**On main** — Unlink already previews the net gallery loss. Files retained by another source, a direct link or an appearance can stay. Removing a link changes the claim and can end related social collection.

**Proposed work** — Keep a distinct Remove from this party… action with the account, party and net loss. Say that files on disk stay intact. Keep Back and separate confirmation. Recheck the preview before any write.

**Prove it** — Preview @moth_studio with 34 exclusive files, then with overlapping sources, direct links, exclusions and confirmed appearances. Check the net count. Back changes nothing. Separately test stale confirmation and preservation of disk bytes.

Study record · `2026-12-29-keep-remove-link-preview.md`<br>
**Main** · [PartyAccounts.tsx:1057–1107](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyAccounts.tsx#L1057-L1107) · [PartyAccounts.tsx:1195–1227](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyAccounts.tsx#L1195-L1227) · [PartyDirectory.ts:239–252](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDirectory.ts#L239-L252) · [PartyDirectory.ts:542–574](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDirectory.ts#L542-L574) · [PartyDirectory.ts:606–626](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDirectory.ts#L606-L626)<br>
**Existing tests to extend** · [PartyWorkspaceScreen.spec.mjs:1365–1393](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs#L1365-L1393) · [PartyStore.spec.mjs:611–622](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyStore.spec.mjs#L611-L622)

<a id="d11"></a>
### D11 · Recognize a change of username

**Connect** · [Step 5](16-party-page-plan.md#step-5) · Offline task report

> Keep the choices as they are (Recommended if clear) — I knew which action to open.

**Study route** · Accounts → Two X names → Review username change → Back to the account

The review covered finding the action. Matching records and confirming a merge remain untested.

**On main** — Merge profiles joins the old account to a current one and moves observations. The chooser filters loaded rows. The service enforces further rules about site, ownership, live status and aliases.

**Proposed work** — Offer This account changed usernames when an eligible second profile exists. Check across pages. Show the old and current names in the right direction. Retain the existing final review, validation and undo.

**Prove it** — Find the route from X @moth_sketch to @moth_studio with the latter on page two. Cancel with the original two records intact. One profile, a different site or an invalid alias must never lead to an empty chooser.

Study record · `2026-12-29-keep-username-change-choice.md`<br>
**Main** · [PartyAccounts.tsx:475–482](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyAccounts.tsx#L475-L482) · [PartyAccounts.tsx:742–788](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyAccounts.tsx#L742-L788) · [PartyDirectory.ts:513–529](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDirectory.ts#L513-L529) · [PartyDirectory.ts:793–825](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDirectory.ts#L793-L825)<br>
**Existing tests to extend** · [PartyStore.spec.mjs:718–741](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyStore.spec.mjs#L718-L741) · [PartyStore.spec.mjs:994–1008](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyStore.spec.mjs#L994-L1008)

<a id="d12"></a>
### D12 · Review a reused username

**Connect** · [Step 5](16-party-page-plan.md#step-5) · Offline task report

> Keep it as is (Recommended if clear) — I knew which action to open and could get back.

**Study route** · Accounts → @moth_studio → Review Moonrise.jpg → Back to the account

The review covered choosing the action and leaving. Moving posts and confirming ownership remain untested.

**On main** — Separate accounts works on selected source observations. One post can have several. A split initially gives the separate account to the same party. It cannot identify the earlier owner by itself.

**Proposed work** — Use Someone else used this username in the account details. Show which post and which sources would be involved. Keep existing validation, confirmation and the separate former-handle linking review.

**Prove it** — Review Moonrise.jpg and back out. Verify that its sources, Moth’s other posts and the account claims are unchanged. Include a post with several observations and reject stale IDs or IDs belonging to another account.

Study record · `2026-12-29-keep-reused-username-choice.md`<br>
**Main** · [PartyAccounts.tsx:790–805](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyAccounts.tsx#L790-L805) · [PartyAccountsSources.tsx:561–628](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyAccountsSources.tsx#L561-L628) · [PartyDirectory.ts:530–539](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDirectory.ts#L530-L539) · [PartyDirectory.ts:780–792](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDirectory.ts#L780-L792)<br>
**Existing tests to extend** · [PartyStore.spec.mjs:805–822](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyStore.spec.mjs#L805-L822) · [PartyStore.spec.mjs:887–917](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyStore.spec.mjs#L887-L917)

<a id="d09"></a>
### D9 · Stop updates while keeping the account

**Build** · [Step 6](16-party-page-plan.md#step-6) · Offline task report

> Keep it as is (Recommended if it felt clear) — I knew what to choose and what would stay.

**Study route** · Accounts → @moth_studio → Stop updating → Files stay visible

The response covered the choice and what stays. It did not establish whether resuming was tried.

**On main** — Retire account changes live or historical standing across aliases and ends collection. Restoration can collide with another owner of the same name. Pausing one download batch affects only that batch.

**Proposed work** — Store reversible update eligibility on the party’s link. Keep ownership, aliases, posts and gallery membership intact. Show Stop updating this account and Resume updates. Preserve the separate historical-account correction.

**Prove it** — Stop X @moth_studio, restart and check its files and history. A new update skips this link. A stale continuation cannot start work. Resume without reclaiming the name. Verify another party, existing transfers and subscriptions remain independent.

Study record · `2026-12-29-keep-stop-updating.md`<br>
**Main** · [PartyAccounts.tsx:592–605](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyAccounts.tsx#L592-L605) · [PartyDirectory.ts:363–375](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDirectory.ts#L363-L375) · [PartyDirectory.ts:628–645](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDirectory.ts#L628-L645) · [PartyDownloadBatches.ts:275–281](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDownloadBatches.ts#L275-L281)<br>
**Existing tests to extend** · [PartyStore.spec.mjs:2063–2085](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyStore.spec.mjs#L2063-L2085) · [PartyWorkspaceScreen.spec.mjs:3266–3282](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs#L3266-L3282) · [PartyDestinations.spec.mjs:596–607](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyDestinations.spec.mjs#L596-L607)

## D · Update once

<a id="d02"></a>
### D2 · Update the whole party with one action

**Build** · [Step 7](16-party-page-plan.md#step-7) · Direct choice

> We don't need to give the user the ability to select which parts of a social account should be mapped. How do we simplify? A party has many social accounts. There should be one button which maps all media, all data available across all things for a party, media, following, followers, tags, captions everything should be 1 button that does it all.

**Study route** · Moth’s Library → Update party → All active accounts → Back to browsing

The fictional update cannot establish what each site will return.

**On main** — Map linked accounts and Social records have distinct coverage. Social records takes one account and selected listings. Both paths can acquire media. The current shared map queue can replace an earlier failed run.

**Proposed work** — Plan one explicit party request across all eligible links and every supported category. Deduplicate overlapping work before making requests. Keep manual Checks and account controls available. Report unsupported, restricted and unfinished coverage.

**Prove it** — Test a party with no active links, more than 100 profiles, more than 64 listings, a busy unrelated check and the same post discovered twice. Preserve foreign work, do nothing for zero eligible links and show an outcome for every planned category.

Study record · `2026-12-29-one-party-button.md`<br>
**Main** · [PartyMapAccounts.tsx:6–19](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyMapAccounts.tsx#L6-L19) · [PartySocial.tsx:83–118](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartySocial.tsx#L83-L118) · [PartyMapQueue.driver.ts:117–157](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/legacy/PartyMapQueue.driver.ts#L117-L157) · [Parties.model.ts:1425–1444](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/shared/Parties.model.ts#L1425-L1444) · [PartyCollections.ts:84–151](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyCollections.ts#L84-L151) · [collect.py:153–172](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/resources/party-collection/collect.py#L153-L172) · [PartyMapQueue.ts:716–732](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyMapQueue.ts#L716-L732)<br>
**Existing tests to extend** · [ProfileMapQueue.spec.ts:161–184](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/ProfileMapQueue.spec.ts#L161-L184) · [PartySocial.spec.mjs:178–203](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartySocial.spec.mjs#L178-L203) · [PartyCollectionDriver.spec.mjs:169–182](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyCollectionDriver.spec.mjs#L169-L182)

<a id="d03"></a>
### D3 · Save the accessible photos and videos too

**Extend** · [Step 8](16-party-page-plan.md#step-8) · Direct choice

> Save the files too (Recommended) — download accessible media that’s missing from the library in the same run, with no second step.

**Study route** · Moth’s Library → Update party → Two new files → Back to the gallery

The same run now also covers previously saved files that went missing. See decisions 22 and 23.

**On main** — Automatic mapper downloads depend on a shared preference. They can skip known URLs. The existing persistent download planner distinguishes new, partial, lost and unavailable work and reserves tasks.

**Proposed work** — Always save eligible media for this explicit update, even when automatic mapper downloads are off. Keep the other settings intact. Have one transfer path own each file. Recheck storage, destination and existing work. Report new saves only after the file is verified and indexed.

**Prove it** — With shared automatic downloading off, update Moth. Two photos complete Red canyon. A repeat saves nothing additional. Check a queued task, duplicate listings and a failed write. Standalone mapping and subscriptions retain their behavior.

Study record · `2026-12-29-save-media-too.md`<br>
**Main** · [PartyMapQueue.ts:252–264](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyMapQueue.ts#L252-L264) · [map-auto-download.ts:45–75](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/packages/ui/src/lib/map-auto-download.ts#L45-L75) · [PartyDownloadCandidates.ts:46–75](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDownloadCandidates.ts#L46-L75) · [PartyDownloadBatches.ts:129–182](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDownloadBatches.ts#L129-L182) · [Parties.model.ts:1798–1807](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/shared/Parties.model.ts#L1798-L1807)<br>
**Existing tests to extend** · [PartyDownloadCandidates.spec.mjs:213–233](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyDownloadCandidates.spec.mjs#L213-L233) · [PartyDownloadBatches.spec.mjs:119–137](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyDownloadBatches.spec.mjs#L119-L137) · [ProfileMapQueue.spec.ts:472–491](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/ProfileMapQueue.spec.ts#L472-L491)

<a id="d22"></a>
### D22 · Retry a confirmed loss during Update party

**Extend** · [Step 8](16-party-page-plan.md#step-8) · Direct choice

> Can we just have it automatically retry downloading the missing files when we update the party?

**Study route** · Moth’s Library → Update party → 1 restored → Same gallery position

The demo models a successful recovery. A failed attempt should leave the file marked missing.

**On main** — Check files and the manual recovery path already find missing members and check their receipts. A missing member may belong to a partially saved post. Changed files, unavailable storage and other copies have different outcomes.

**Proposed work** — Include confirmed recoverable losses automatically in the explicit update. Recheck individual evidence, exclusions, receipts, current copies and in-flight work. Prefer a single member. Keep unrecoverable losses visible with a reason.

**Prove it** — Recover Trail bend.jpg from a partial post. Count one restoration after indexing. Repeat without duplicates. Include an absent drive, changed bytes, an existing copy, a deliberate removal, a stale receipt and failed recovery. None may be called restored.

Study record · `2026-12-29-retry-missing-on-update.md`<br>
**Main** · [PartyHealth.ts:65–94](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyHealth.ts#L65-L94) · [PartyHealth.ts:125–132](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyHealth.ts#L125-L132) · [PartyHealthRecovery.ts:35–107](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyHealthRecovery.ts#L35-L107) · [PartyDownloadBatches.ts:449–483](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDownloadBatches.ts#L449-L483)<br>
**Existing tests to extend** · [PartyHealthScan.spec.mjs:102–120](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyHealthScan.spec.mjs#L102-L120) · [PartyHealthRecovery.spec.mjs:49–72](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyHealthRecovery.spec.mjs#L49-L72) · [PartyDownloadCandidates.spec.mjs:249–268](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyDownloadCandidates.spec.mjs#L249-L268)

<a id="d23"></a>
### D23 · Retry the whole download safely when required

**Build** · [Step 9](16-party-page-plan.md#step-9) · Direct choice

> Retry the original download automatically (Recommended) — use the extra bandwidth when needed, keep the existing photo untouched and add only the missing file.

**Study route** · Update party → 1 restored → Sunlit trail · 2 of 2 → Same gallery position

Benjamin accepted the extra bandwidth. The offline example simulates this result and cannot verify real disk writes.

**On main** — The desktop can repeat an original task and some providers can request individual members. Duplicate-task protection alone provides no guarantee that an existing companion will be untouched.

**Proposed work** — When a whole transfer is necessary, stage it privately, match members by reliable identity and publish only still-missing files without replacing anything. Reconcile receipts, clean up staged copies and count each verified restoration once.

**Prove it** — Force both Sunlit trail photos to transfer. Keep Sunlit trail.jpg at the same path with identical bytes, metadata and identity. Add Trail bend.jpg once. Test a competing restore, reordered files, an ambiguous member, cancellation, storage loss and a crash during publication.

Study record · `2026-12-29-retry-original-download.md`<br>
**Main** · [DownloadReconciliation.driver.ts:386–464](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/legacy/DownloadReconciliation.driver.ts#L386-L464) · [PartyDownloads.driver.ts:556–614](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/legacy/PartyDownloads.driver.ts#L556-L614) · [PartyDownloads.driver.ts:744–788](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/legacy/PartyDownloads.driver.ts#L744-L788)<br>
**Existing tests to extend** · [DownloadReconciliation.spec.mjs:336–360](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/DownloadReconciliation.spec.mjs#L336-L360) · [PartyDownloads.spec.mjs:606–636](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyDownloads.spec.mjs#L606-L636)

<a id="d05"></a>
### D5 · See what changed and return to the gallery

**Connect** · [Step 10](16-party-page-plan.md#step-10) · Offline task report

> Keep it as is (Recommended if it felt clear) — I finished without guessing.

**Study route** · Moth’s Library → Update party → Review results → Same gallery position

This earlier demo shows a partial result. The recovery example in decisions 22 and 23 shows a successful retry.

**On main** — Parties → Checks contains shared mapping activity and targeted retry. A separate return mechanism exists for transcripts. Neither gives a single party’s verified new and restored files across all stages.

**Proposed work** — Keep the gallery usable. Show this update’s progress, new files, restored files and unresolved accounts. Open exact results from the counts and retain a way to reach shared Checks. Preserve a stable gallery anchor across insertions.

**Prove it** — In the partial example, follow the unresolved count to a post and back. In the successful example follow 1 restored to Sunlit trail. Navigate away during work, come back and verify filters, focus and position. Another party’s controls never appear here.

Study record · `2026-12-29-keep-update-flow.md`<br>
**Main** · [SPEC.md:14–37](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/goals/profile-checks/SPEC.md#L14-L37) · [Parties.tsx:449–490](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/Parties.tsx#L449-L490) · [Parties.tsx:683–738](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/Parties.tsx#L683-L738) · [PartyMapQueue.ts:734–775](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyMapQueue.ts#L734-L775)<br>
**Existing tests to extend** · [PartyWorkspaceScreen.spec.mjs:315–386](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs#L315-L386) · [PartyReturnScreen.spec.mjs:110–144](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyReturnScreen.spec.mjs#L110-L144)

<a id="d24"></a>
### D24 · Finish only TikTok after sign-in

**Build** · [Step 11](16-party-page-plan.md#step-11) · Direct choice

> Finish just TikTok automatically (Recommended) — continue the interrupted update, including missing downloads, and leave the other accounts alone.

**Study route** · TikTok needs sign-in → Simulate sign-in → View TikTok video → Same gallery position

The restored video and counts are fictional. Benjamin chose the behavior. The agent tested the offline example without a real sign-in or download.

**On main** — The sign-in action resolves when the browser starts. It cannot certify sign-in success. Checks can retry selected failed steps in the current run. Other retries may restart unrelated failures.

**Proposed work** — Bind the notice to one update and account. Require verified sign-in with the chosen source and release of the session lock. Resume only unfinished TikTok checks and downloads once. Preserve all other results and manual options.

**Prove it** — Cancel at 37 files and keep the notice. After verified sign-in, first prove that the unverified video was saved before and is now absent. Restore Video 001.webm once, reach 38 and return to the same spot. Leave X and other failures alone. Reject stale, duplicate or unrelated sign-ins.

Study record · `2026-12-29-continue-tiktok-after-sign-in.md`<br>
**Main** · [social-session-manager.ts:49–95](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/social-session-manager.ts#L49-L95) · [PartyMapQueue.ts:734–775](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyMapQueue.ts#L734-L775) · [PartyDownloadBatches.ts:280–290](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyDownloadBatches.ts#L280-L290) · [retry-options.ts:6–27](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/retry-options.ts#L6-L27) · [2026-12-16-sign-in-source.md:18–30](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/explorations/tiktok-mapper-sign-in/decisions/2026-12-16-sign-in-source.md#L18-L30)<br>
**Existing tests to extend** · [TikTokSignIn.spec.mjs:71–106](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/TikTokSignIn.spec.mjs#L71-L106) · [ProfileMapQueue.spec.ts:1287–1332](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/ProfileMapQueue.spec.ts#L1287-L1332) · [ProfileMapQueue.spec.ts:1423–1455](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/ProfileMapQueue.spec.ts#L1423-L1455)

## E · Review people

<a id="d13"></a>
### D13 · Confirm who appears in a picture

**Connect** · [Step 12](16-party-page-plan.md#step-12) · Offline task report

> Keep it as is (Recommended if clear) — I could mark Moth and find the picture again.

**Study route** · Ridge portrait.jpg → Confirm Moth → Appearances → Find the portrait

The exercise covered one person in a fictional photo. It did not test recognition.

**On main** — The viewer already has review mode, a named person, versioned yes and no answers and a reset. Appearances can filter verdicts. The person shown may differ from the party that holds the file.

**Proposed work** — Ask about the named person in context. Make the confirmed results easy to find. Keep undo, other people’s answers and the file’s original sources intact.

**Prove it** — Confirm the hiker in Ridge portrait.jpg as Moth. Find the picture in confirmed Appearances, reopen and return. Check a separate undo, guest subject and stale edit. The reference and training selections stay unchanged.

Study record · `2026-12-29-keep-appearance-review.md`<br>
**Main** · [PartyViewer.tsx:457–478](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyViewer.tsx#L457-L478) · [PartyViewer.tsx:718–798](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyViewer.tsx#L718-L798) · [Parties.tsx:615–675](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/Parties.tsx#L615-L675) · [Parties.tsx:1434–1447](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/Parties.tsx#L1434-L1447)<br>
**Existing tests to extend** · [PartyStore.spec.mjs:1195–1218](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyStore.spec.mjs#L1195-L1218) · [PartyWorkspaceScreen.spec.mjs:1799–1819](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs#L1799-L1819)

<a id="d14"></a>
### D14 · Save and find a reference

**Keep** · [Step 12](16-party-page-plan.md#step-12) · Offline task report

> Keep it as is (Recommended) — I could save and find the reference without guessing.

**Study route** · Confirmed portrait → Use as reference → Filter Library → Find the reference

Saving a reference neither confirms an appearance nor selects a training image.

**On main** — Use as reference is reversible and Library already filters references. The command belongs to the party holding the picture, even during a guest review. Cover and curation comparison choices have separate purposes.

**Proposed work** — Keep immediate saved feedback and Library → Filter → References. Identify the party when the viewer could mean two different people. Keep changing the cover, confirming an appearance and choosing training files separate.

**Prove it** — Start with Ridge confirmed. Save it as a reference, see one result and return to all 34 files. Remove the reference in a separate check. The file, source, appearance and training choice remain intact.

Study record · `2026-12-29-keep-reference-flow.md`<br>
**Main** · [PartyViewer.tsx:799–827](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyViewer.tsx#L799-L827) · [Parties.tsx:1296–1306](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/Parties.tsx#L1296-L1306) · [PartyCuration.tsx:368–383](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyCuration.tsx#L368-L383)<br>
**Existing tests to extend** · [PartyWorkspaceScreen.spec.mjs:1959–1977](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyWorkspaceScreen.spec.mjs#L1959-L1977) · [PartyStore.spec.mjs:1149–1164](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyStore.spec.mjs#L1149-L1164)

<a id="d15"></a>
### D15 · See which training images are selected

**Connect** · [Step 13](16-party-page-plan.md#step-13) · Offline task report

> Keep it as is (Recommended) — I could select the portrait, check it and get back without guessing.

**Study route** · References → Choose a training image → Check the count → Same reference

Eligibility is simulated. The demo does not train a model or export any files.

**On main** — Person-only curation already saves a draft with training assessments. Eligibility requires a confirmed appearance, a hashed image, a current available copy and no exclusion. Saving checks a draft version and preview.

**Proposed work** — Open Training images from Appearances. Show eligible photos, the saved training count and selected thumbnails. Reuse the existing review and draft. Keep evaluation, reference and export approval independent. Restore the originating filter.

**Prove it** — From References select Ridge portrait.jpg. Reopen to verify exactly one saved training image, then return to the reference. Check failed saves, stale drafts, reserved images and removal. No training or export starts.

Study record · `2026-12-29-keep-training-selection.md`<br>
**Main** · [Parties.tsx:1200–1205](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/Parties.tsx#L1200-L1205) · [PartyCuration.tsx:544–556](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyCuration.tsx#L544-L556) · [PartyCuration.ts:41–46](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyCuration.ts#L41-L46) · [PartyCuration.ts:74–82](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyCuration.ts#L74-L82) · [PartyCuration.ts:183–216](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyCuration.ts#L183-L216) · [PartyCurationRules.model.ts:119–120](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/shared/PartyCurationRules.model.ts#L119-L120)<br>
**Existing tests to extend** · [PartyCurationScreen.spec.mjs:110–144](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyCurationScreen.spec.mjs#L110-L144) · [PartyCurationScreen.spec.mjs:919–938](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyCurationScreen.spec.mjs#L919-L938) · [PartyCuration.spec.mjs:458–478](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyCuration.spec.mjs#L458-L478)

<a id="d16"></a>
### D16 · Review one suggested face

**Connect** · [Step 14](16-party-page-plan.md#step-14) · Offline task report

> Keep it as is (Recommended) — I could confirm the match and find both photos without guessing.

**Study route** · Appearances → Faces → Confirm Stillwater → Both photos

This exercise covered one positive suggestion. No face recognition or training ran.

**On main** — Faces already distinguishes confirmation, rejection and approval as a matching example. Confirmation can add an appearance. An existing explicit absent verdict blocks a conflicting suggestion.

**Proposed work** — Open one marked face from Appearances with the full picture, name and source. Return to confirmed photos. Preserve batch review, the rules for correcting the last supporting match and explicit approval of matching examples.

**Prove it** — Back before answering leaves Stillwater.jpg pending. Confirm it and find two appearances. Only Ridge remains a reference and training image. No example is approved. Test conflicting verdicts, dismissal and correction independently.

Study record · `2026-12-29-keep-face-suggestion.md`<br>
**Main** · [PartyFaces.tsx:1021–1065](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/renderer/src/pages/parties/PartyFaces.tsx#L1021-L1065) · [PartyFaces.ts:252–271](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyFaces.ts#L252-L271) · [PartyFaces.ts:388–402](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/src/main/lib/parties/PartyFaces.ts#L388-L402)<br>
**Existing tests to extend** · [PartyFacesScreen.spec.mjs:326–357](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyFacesScreen.spec.mjs#L326-L357) · [PartyFaces.spec.mjs:875–909](https://github.com/kriegcloud/VidBee/blob/3c016504ac515ad8a87676e4e68d9d2f3d4b880a/apps/desktop/test/parties/PartyFaces.spec.mjs#L875-L909)
