---
type: History
title: Party face review validation
description: How to verify queue boundaries, assignments, evidence, upgrades and keyboard access.
---

# Party face review validation

The [acceptance criteria](../SPEC.md#acceptance) separate recognition from a reviewer's decisions. Tests use disposable local profiles. No owner media, crops, embeddings or names are included.

## Source checks

- A1 and A2. The [screen tests](../../../apps/desktop/test/parties/PartyFacesScreen.spec.mjs) cover loading, errors, retries, response ordering, distinct file counts and selection across pages. Two different 501-face fixtures exercise the aggregate and single-group limits. A whole group above the cap cannot be submitted. Selecting just its last detection sends only that ID.
- A3. Twelve detections across two files include a deliberately mismatched crop. The review exposes repeated video samples. Exclusion, reset, an empty draft and cancellation write nothing. The existing-person and new-person paths each submit the eleven included IDs. Naming alone leaves the file verdict and example approval untouched.
- A4. [Host tests](../../../apps/desktop/test/parties/PartyFaces.spec.mjs) separate Ignore from rejection, check restoration and cover removal and deletion. The v21 migration follows the v20 website migration. The [upgrade tests](../../../apps/desktop/test/parties/PartyCounts.spec.mjs) include a populated v19 database. A reviewed v20 index retains its approvals and appearances when the empty ignore table is added.
- A5 and A6. Person history distinguishes confirmed appearances, suggestions and approved references. Review tests check return from the source viewer, separate confirmation and approval, rejection and the two outcomes after correcting the last supporting face. [Curation tests](../../../apps/desktop/test/parties/PartyCuration.spec.mjs) cover eligibility separately.

## Desktop replay

An isolated unpacked Linux build passed nine scenarios with networking disabled. Real local inference used a public NASA portrait and a one-hour video fixture. Source jumps reached 0, 1,798 and 3,596 seconds. For precise boundary cases the harness copied detections into a disposable database and replaced one crop with a drawing. The 1,308-row case selected the first 48 and kept exactly those after loading 96. The restart case added another sighting and verified that only the selected detections stayed ignored. The upgrade probe opened a copy of an earlier profile. These fixtures verify decisions and navigation. They do not measure recognition accuracy on a personal library.

## Review and limits

Review moved scan settings out of the main reading path, enlarged the contact sheet, kept the included count next to naming and opened additional detections during trimming. Follow-up checks covered narrow Tab order, focus after bulk actions, distinct control names, and stale and emptied drafts. The review applies to the loaded detections. New scan results can invalidate a revision and require a fresh selection. The earlier recognition engine's deep-scan deduplication and matching behavior are outside this review change.

## Integrated results

[PR #109](https://github.com/kriegcloud/VidBee/pull/109) merged at `c2b6de692b3cabf5bf01fd96576839eab316c35c`. Its tree `c00a592c2e058897e8acd08fead6537ff5798e88` matches the combined tree checked before merge. The only change to main after the source run began was the documentation in #107.

On DankStation, `bun run gate` at `efbe581f` passed check, port, dependencies and packets. In the test step 1,043 Parties tests passed, as did the transport, service, repository and foundation checks and all 31 Turbo tasks. One history test exceeded five seconds in the desktop stage. Rerunning that entire stage with two workers at the same timeout passed all 1,363 tests. The remaining test commands passed 5,909 and 12 tests, then finished all 47 subscription probes. The first gate receipt records the timeout. The retry completed the test sequence.

The standard Linux build, CLI and extension succeeded. The packaged application archive SHA-256 was `2486ed5bf75b958ad6c3a606c121c6f0a37b56fe403e0dd02dd22078607da457`. The packaged face, restart and cleared-index journeys passed, as did the six wider Parties journeys and all nine review scenarios above. The full Linux build includes the vendored downloader. An earlier unpacked build omitted its marker, which triggered an offline update attempt. With the standard build and the Brave startup DNS check from main #106, the golden suite passed 635 primary, four restart and 81 download comparisons plus the unavailable-browser case. No local speech recognition models were supplied for the optional ASR comparisons.

Keyboard replay confirmed forward and reverse Tab order on a narrow viewport, retained focus after selecting and clearing the loaded batch, and preserved the selection after returning from photo preview. The final light and dark captures had no horizontal overflow at 1440, 768 and 390 pixels. The Parties content and dialog passed the app inspector at all three widths. The full shell still flags the existing VidBeep and Subscribe labels near the far left edge behind the dialog. The dialog inherits the page heading from Parties. Screen reader speech and every locale in both themes were not exercised.

The contact sheet exposes representative moments and the other samples in the same group. Testing both a single oversized group and a batch spanning groups caught a gap that a total count alone could not cover. Keep the loading boundary explicit when changing grouping or paging.

## Installed build

After the local main checkout fast-forwarded, the workstation installer rebuilt VidBeep 2.4.0 from merge commit `c2b6de69`. The new application archive matched the tested SHA-256 above. The offline launch on a profile copy returned no problems and passed integrity checks. After a successful dry run, the installer backed up both databases and switched the launchers. The installation receipt, backup files and link targets were verified. The first normal launch migrates Parties from schema 17 to 21. No live app was started for verification.

## Follow-up

A later [test and repair of the face pages](../../../docs/audits/2026-12-26-party-faces-review.md) moved the library to schema 22. A decision now checks only the selected faces, so a new scan result no longer invalidates a selection. "Scan more closely" now keeps known faces and their decisions. The acceptance criteria above still hold.
