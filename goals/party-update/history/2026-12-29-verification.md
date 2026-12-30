---
type: History
title: Party gallery and update verification
description: Evidence for the two feature pull requests, the isolated desktop checks and the local installation.
---

The [24 decisions](../../../docs/plans/party-library/17-party-page-evidence.md) describe the experience Benjamin reviewed. The [acceptance list](../SPEC.md#acceptance) links to the tests for each group of decisions.

## What landed

| Feature | Pull request | Merge on main |
| --- | --- | --- |
| Gallery, viewer return, directory and group creation | [#150](https://github.com/kriegcloud/VidBee/pull/150) | e756fc3e3df28be47d357e5806ef623456db6d9e |
| Post details, people, accounts, updates and corrections from gallery review | [#163](https://github.com/kriegcloud/VidBee/pull/163) | ac3ce3111f03178a43d615a9515152ce2396497a |

The first feature was merged before its last check finished. The integrated run found two formatting errors in the retry fixtures. [#152](https://github.com/kriegcloud/VidBee/pull/152) corrected them. The second feature includes that repair and the [saved-plan record](https://github.com/kriegcloud/VidBee/pull/153).

## Source checks

The [second feature pull request](https://github.com/kriegcloud/VidBee/pull/163) records the full results. A clean checkout of `cb141d9da4b68a955d64432aace7c8c4011b2832` passed all five source steps with Bun 1.4.4 and Node 22.23.4. The accepted code and its merge have the same Git tree, `521907c57b1b29e46e97b1af1d507955c1ec6b72`.

The first integrated run caught a stale contract test after [#155](https://github.com/kriegcloud/VidBee/pull/155). Comparing all 184 procedures showed one changed payload. Reddit and PimpBunny became valid platforms in `Subscriptions.Update`. The corrected test pins the full payload and keeps the original corpus intact.

The isolated subscription test also needed the renderer’s production flag after [Live preview](https://github.com/kriegcloud/VidBee/pull/156) began checking for development mode. With that flag supplied by the test loader, all 46 comparisons passed. Sample data exercised the preview callback with and without the marker. The packaged renderer excludes it.

The Home listener test now follows the subscription through mount, cleanup and reload when another effect comes first. The 141 foundation tests passed. The downloads contract test tracks seven existing calls moved by Live preview. Both recorded fixtures remain intact.

The saved-post route in the [download facade](../../../apps/desktop/src/main/lib/download-facade.ts) changed in #155. The comparison with `91d2ccd8` checks the exact Reddit routing change and still requires all other historical lines in order. The [facade tests](../../../apps/desktop/test/desktop-downloads-d1-facade-reads.mjs) cover X, TikTok, a Reddit submission and comment, and VSCO with local queue substitutes.

The [recovery tests](../../../apps/desktop/test/parties/PartyUpdateFiles.spec.mjs) and [staging tests](../../../apps/desktop/test/parties/PartyUpdateStaging.spec.mjs) reproduced six failures before the correction. The six focused suites passed all 114 tests with the fix. They cover files from another post, forgotten downloads and an apparent match contradicted by the actual bytes.

Five browser capture checks skipped because the host ran Chromium 159 and the recordings used Chromium 157. Two optional Clear Voice tests skipped without their separate model and speech fixtures. Both database drivers ran their own tests after the default run skipped the driver-specific cases. The 39 lint messages about hook dependencies, CSS overrides, boolean casts, template strings and logging all point to files unchanged from main. The Sample renderer still logs the React script tag warning seen before this change. The Parties tests used isolated libraries and fictional accounts.

The [update coordinator tests](../../../apps/desktop/test/parties/PartyUpdateCoordinator.spec.mjs) open earlier libraries from versions 23, 24 and 25. The upgrade preserves stored listings and keeps interrupted work paused. Setting `VIDBEEP_DISABLE_PARTY_UPDATES=1` before launch prevents starts and resumes. Existing results stay readable and a paused update can still be cancelled. See [which accounts are included](../../../docs/plans/party-library/18-account-updates.md) and [how a file is recovered](../../../docs/plans/party-library/18-party-update-files.md).

### The Moth example

The [simulated journey](../../../apps/desktop/test/parties/PartyUpdateJourney.spec.mjs) uses the update and download coordinators with a fresh SQLite library. The providers, file transfers and sign-in response are simulated.

| Step | Saved files | What the test checks |
| --- | ---: | --- |
| Start | 34 | Files, posts and incomplete evidence are counted separately |
| Check the eligible accounts | 37 | Two new files and one restored file |
| Cancel TikTok sign-in | 37 | No retry runs |
| Confirm sign-in from the outstanding notice | 38 | Only the interrupted TikTok work continues |
| Repeat | 38 | No additional files |

The final result distinguishes 119 unverified posts from two checked zeros. The [sign-in tests](../../../apps/desktop/test/parties/PartySignIn.spec.mjs) also cover a visitor, a changed source and a window that closes without a successful sign-in. No test used a live TikTok account.

## Packaged desktop

A fresh Linux build of `cb141d9da4b68a955d64432aace7c8c4011b2832` passed all 25 packaged Parties journeys, 15 foundation profiles and the separate bindings check. The offline readers passed 122 library tests and 44 social tests without skips. The original, restart and download comparisons covered 752 cases. The transcription runs with local models covered another 21. All 773 matched. The extension passed 230 tests and its zip integrity check. A clean rebuild reproduced the CLI bundle.

The Linux package used by those journeys had application archive SHA-256 `0d9bff8cf8fab6d40961f905c8b68501a31d27bf526be33cd0c952ddf7974978`. The packaged files matched the 12,817-entry inventory.

The [update fixture](../../../scripts/desktop-foundation/README.md#update-party) has two fictional accounts. Each reports the same post across eight listings. Sixteen source records remain available, and the interface shows two posts with three files. After one file is removed, the next update restores that file. The other member of the pair keeps its bytes, size, modification time and inode. The third update checks again without transferring a file.

The [curation fixture](../../../scripts/desktop-foundation/packaged-parties-curation.mjs) opens the training selection, changes it and returns to the gallery without changing the download queue. The [face review tests](../../../apps/desktop/test/parties/PartyFacesScreen.spec.mjs) check that confirming a person and approving examples for matching stay independent.

### Navigation and feedback

The [size comparison](2026-12-29-gallery.md) uses the same 34 illustrations in Sample. Separate instrumented runs exercised the packaged desktop on fictional libraries. Only the isolated test driver changed for those measurements.

- Reading a saved comment on Red canyon and pressing Escape returned to the same tile with zero displacement at 420 and 1280 pixels. Night ferry did not inherit the comment. These checks used the Sample renderer.
- In the packaged directory, opening row 58 of 72 and returning moved it 0 pixels. An insertion, a rename and a shrinking result set moved the selected record from row 48 to row 49. Focus followed the record. The largest displacement across those three cases was 0 pixels.
- The package completed nine edit and cancel cycles for a website. Opening the notice for a skipped account at 420 and 1280 pixels left the queue unchanged.
- The large-library run measured 240 samples with 100,000 items and 250,000 observations. The largest displacement across four layout and page boundary cases was 0 pixels.

## Review

The final review found that downloading a forgotten photo again could hide new media. The reviewers disagreed about whether to block the merge. We reproduced the failure, corrected it and had the recovery reviewer check the change. No required findings remain and none were waived. CodeRabbit skipped its automatic review because the change exceeded its 100-file limit.

### Corrections and evidence

The first review covered all ten roles on `f28aa25fd`. The table covers eight required corrections and one additional correction to the gallery badge.

| Action | What failed | Fix and proof |
| --- | --- | --- |
| Resume or retry (PU-R1-01) | Pausing an update or waiting for another sign-in could make Downloads reject posts the user had already approved. | `e456e2849` keeps the approved batch valid while still checking cancellation, library identity and ownership. The coordinator tests exercise both Resume and Retry. |
| Read the result (QR1-01) | A photo already present, hidden or deliberately forgotten could cause an unnecessary Download error. | `e456e2849` consults the current evidence when reporting failures. Actual losses and health problems remain visible. |
| Check both versions of a file (QR1-02) | A tag changed the digest of a forgotten photo. A new photo from the same post could then be withheld. | `861adcfc4` checks original and tagged bytes together and repeats the check when reusing a local file. |
| Account for multiple downloads (QR1-03) | The same photo in two downloads looked like two different photos. | `861adcfc4`, `85a7deb57` and `5fb1ab867` count distinct copies when the owner forgets the photo. The update needs separate evidence for each copy. A different post or a dismissed file cannot complete that count. |
| Read a badge after a split (optional A) | The badge on a shared picture could disagree with the post and the party count. | `e456e2849` checks the same evidence across the party's linked accounts. |
| Follow a result from an open post (R1-01) | Clicking a result could leave the old post in front of its results. | `a08ebc577` opens the filtered list. The packaged check goes from post 78002 to Restored, sees only 78001, then goes back to 78002 and the Library. |
| Return to Posts (R1-02, R1-03) | A late response could steal focus. A missing row could leave focus offscreen. | `a08ebc577` respects more recent actions and explains an unavailable row. The renderer tests delay the response and remove a row. |
| Find a newly linked account (R1-04) | Refresh could lose the new link on a page after the first 25 accounts. | `aede98202` keeps the link visible across refresh. The account tests cover a link beyond the first page. |

The review also raised a race when another process restores the same file. In `9762b7994` only a task that put the file back takes credit for restoring it. The other task can reuse the copy safely. The fixture now distinguishes that case from resuming the same interrupted task.

Two tests reproduced the ambiguity between a replacement at the site and an unlabelled loss. The update leaves it unresolved if a file on that post was deliberately forgotten and neither a member ID nor the original bytes identify the loss. Earlier receipts keep their per-download counts. They may hold back a new photo if they cannot establish which copies were the same. The app does not retain the forgotten paths or member IDs for this check.

After the corrections, seven focused suites passed all 162 tests. An independent check exercised 744 combinations of file order, repeated partial downloads, embedded tags and missing identifiers. It used 12 synthetic library histories. The earlier randomized comparison motivated the cases. We did not rerun that generator. Integrating [#159](https://github.com/kriegcloud/VidBee/pull/159) at `84914c9b6` preserved the tested tree exactly.

An independent upgrade check used the actual version 24 code on `8766ce98d` to write four synthetic receipts and opened copies of that database on `84914c9b6`. The per-download counts stayed at 7, 1, 1 and 2. All four older receipts correctly had unknown post-wide counts. The resulting schema matched a fresh version 26 database. SQLite reported a clean integrity check and no foreign key violations. The checks also covered clearing one ignored item, opening a version 24 backup, rolling back a failed upgrade and retrying it successfully. This check ran in Bun with a separate SQLite check. All six desktop type checks passed. The worker lacked a slot for a second Vitest run, so the focused test results above come from the workstation.

### A later download of a forgotten photo

Both reviewers identified one remaining path in QR1-03. After the owner forgot a photo, an ordinary download could return the ignored bytes. A new receipt lacked the post-wide count. On a two-photo post that grew to three, Update party could then count two forgotten photos and skip the new one. A second case lost the evidence for two distinct members with identical bytes when the earlier task left the history. Both failed in the service fixture before the correction.

The [evidence writer](../../../apps/desktop/src/main/lib/parties/PartyEvidence.ts) in `cb141d9da` carries the count only when the ignored bytes, observed account, listing and post agree. A retained observation or the original download receipt establishes that connection. A fixed count of one would lose the distinction between members with identical bytes. Older records without that information, uncertain sources and unrelated posts still get separate counts. The change adds no member ID or path to the record.

All 20 [file planning tests](../../../apps/desktop/test/parties/PartyUpdateFiles.spec.mjs) passed. An independent in-memory SQLite check ran the published write and read statements over 384 combinations of receipt type, earlier count, digest, attribution, source certainty and removal of the first task. Each count matched the expected result. This check used synthetic rows. The service tests also exercised the ingestion and update decisions together.

### Remaining follow-ups

All of these suggestions are low priority (P3). The last column describes how to check a future change.

| Review area | Evidence and impact | Follow-up and acceptance |
| --- | --- | --- |
| Sign-in errors (roles 5 and 7) | [PartyUpdates](../../../apps/desktop/src/main/lib/parties/PartyUpdates.ts) returns to the same notice when the sign-in browser fails to open and when the owner closes it. Neither path resumes the update. | Distinguish an unavailable browser from dismissal with a short explanation. Simulate both outcomes and check that neither starts a task or records private details. |
| Recovery after a crash (role 5) | [PartyUpdateWork](../../../apps/desktop/src/main/lib/parties/PartyUpdateWork.ts) can refuse to continue if the app exits after mapping finishes and before its result is recorded. The owner can start a fresh update. | Test this exact exit point. Reuse a finished mapping only when the run, checkpoint and links still match. A different run must stay untouched. |
| File error diagnosis (role 7) | [The staging driver](../../../apps/desktop/src/main/lib/legacy/PartyUpdateStaging.driver.ts) replaces an unknown error with a general failure. It can be hard to tell which step failed. | Check that the existing logs identify the failed step. If needed, add a fixed operation name and a reason code. Test with a simulated error and verify that paths and account data stay out of logs. |
| Account query names (role 9, R1-08) | [PartyDirectory](../../../apps/desktop/src/main/lib/parties/PartyDirectory.ts) exposes a list of eligible accounts that only the tests currently use. [PartyUpdateStore](../../../apps/desktop/src/main/lib/parties/PartyUpdateStore.ts) uses the same SQL to validate an earlier snapshot. Both functions are named `updateLinks`. | Give the two queries distinct names or remove the unused entry point. Update the account notes and verify that stale and resumed links still fail the snapshot check. |
| Account translations (role 9, R1-07) | The previous account form left seven unused keys in [the English catalog](../../../packages/i18n/src/locales/en.json) and its translations. | Recheck dynamic callers before removing `addLinks`, `join`, `joinHelp`, `joinTarget`, `chooseProfile`, `unlink` and `applyUnlink` from `partyAccounts`. Verify every locale and both identity correction paths. |
| Back controls (R1-01 follow-up) | The [navigation trail](../../../apps/desktop/src/renderer/src/pages/Parties.tsx) and [post detail](../../../apps/desktop/src/renderer/src/pages/parties/PartyPost.tsx) can both say “Back to posts” when a second post is opened from a result. One returns to the prior view and one to the result list. | Give the two destinations distinct labels. Check both routes with a keyboard and a screen reader, including the path from a result to another result. |

### Other follow-ups from the final review

- A partial update still shows a warning and a count. The specific download reason can disappear on resume when it came only from a completed post. Check the result before and after resuming a collection with one unresolved file.
- On storage without hard links or a file birth time, a task resuming after interruption can credit its own restoration as a copy. Check the displayed counts on that storage before changing how the task identifies the file.
- Check keyboard focus after a slow linked account lookup, after returning to an update result that has no account filter and after a second removal of a neighboring post. The closing review raised these as possibilities. The delayed response and page return checks above did not reproduce them.
- If the first download receipt has gone, or a task contains several posts and only the first has an unknown count, a later scan can still withhold new media for safety. Check task removal and a two-post transfer before broadening what counts as the same receipt. Seeing new identical bytes after a deliberate removal is not a second removal.

## Workstation

The installer built [merged main ac3ce3111](https://github.com/kriegcloud/VidBee/commit/ac3ce3111f03178a43d615a9515152ce2396497a) from a clean checkout. An offline launch on a copy of the databases passed all six application routes without alerts. The copy of the Parties database upgraded from version 24 to 26 and passed its integrity check.

After the owner quit VidBeep normally, the installer backed up both databases, the file recovery generation, the desktop entry and the previous launcher targets. The installed hashes, desktop entry and all three links matched the receipt. The first normal launch applies the upgrade to the owner's library. The installer left the app closed and recorded rollback instructions.
