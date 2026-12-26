---
type: Goal
title: Review faces across VidBee Parties
description: Review and correct batches of local face detections and verify each person’s appearances.
status: done
from: explorations/party-face-review
carriedFrom: goals/party-face-recognition
---

# Review faces across VidBee Parties

## Objective

From Parties, narrow a mixed group to the intended faces, link them to a person and verify the result against source media. Let reviewers set aside irrelevant detections without losing future sightings. The [confirmed brief](../../explorations/party-face-review/BRIEF.md) opens this [plan](PLAN.md). Benjamin authorized implementation, review, merge and installation on 2026-12-26.

## Non-goals

No automatic confirmation, score-wide acceptance, bulk deletion, training by implication or change to recognition thresholds and models. No duplicate merges, graph, events, timeline, tags, demographic filters or second identity directory. See the [inventory and reasons](../../explorations/party-face-review/research/01-omoide-inventory.md).

## Constraints

Keep existing local recognition, conservative matching, ingestion, deep scans and face-data lifecycle from [party-face-recognition](../party-face-recognition/SPEC.md). A detection, a person assignment, a confirmed file appearance and an approved example have distinct effects. Respect revisions and the 500-ID limit. Preserve existing data on upgrade. No Omoide runtime dependency. Use isolated test profiles and keep private captures outside Git.

## Acceptance

- [x] A1. Parties → Faces shows All unassigned, Groups, Suggestions and Ignored. In PartyFacesScreen.spec.mjs exercise pending, empty, failure, retry and populated states. A delayed reply cannot replace a newer view.
- [x] A2. With 48 of 1,308 detections loaded, Select loaded targets 48. Show selected, loaded and total counts with distinct file counts. In PartyFaces.spec.mjs and screen tests verify paging never expands selection, filter changes clear it, stale writes fail safely and 501 IDs cannot silently truncate or broaden a command.
- [x] A3. In Groups, inspect 12 detections across two files. Exclude one, see 11, reset to 12, then exclude every member and verify assignment is disabled. Cancel without writing. Exercise both existing and new person paths with 11. The excluded face remains reviewable. Assignment alone creates no confirmed appearance or approved example.
- [x] A4. Ignore a selected subset, restart, find only that subset under Ignored and restore one then several. Verify a new detection of the same guest still surfaces. PartyFaces.spec.mjs distinguishes Ignore, temporary exclusion and wrong-person rejection. Check upgrade, recognition off/on, file removal and face-data deletion with preserved parties and confirmed file verdicts.
- [x] A5. On a person, switch between confirmed appearances and suggestions, identify approved examples, open a photo and seek to separated matched moments in one long video. Return to the same queue and context without silently selecting new results. Verify keyboard access, focus return and accessible counts in the desktop screen tests.
- [x] A6. Confirm only selected files, approve examples separately, reject a lookalike and correct the last supporting face. Exercise keep and return-to-review in bulk. Verify unconfirmed files do not become eligible for curation through assignment, Ignore or restoration.
- [x] A7. Run the repository checks in [PLAN](PLAN.md) and replay A1–A6 in an isolated packaged Linux desktop using real local images and video plus deterministic fixtures for boundary cases. Record build, inputs, observed results and remaining limits in goal history without private media.

See the [Linux validation and installation record](history/2026-12-26-validation.md).

## Decisions

- [Scope](../../explorations/party-face-review/decisions/2026-12-26-scope.md)
- [Ignore and restore](../../explorations/party-face-review/decisions/2026-12-26-ignore.md)
- [Brief confirmation and stopping point](../../explorations/party-face-review/decisions/2026-12-26-brief.md)
- [Inherited recognition decisions](../../explorations/party-face-recognition/README.md)
