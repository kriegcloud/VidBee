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
