---
type: Exploration
title: Recognizing people in ingested media
description: How should VidBee connect visible faces to person parties?
status: graduated
stage: graduated
next: Verify conservative matching and complete the active party-face-recognition goal.
---

# Recognizing people in ingested media

[Request](CAPTURE.md) · [Brief](BRIEF.md) · [Goal](../../goals/party-face-recognition/SPEC.md) · [Plan](../../goals/party-face-recognition/PLAN.md)

## Evidence

Omoide at `0a2b8a0` in `~/YeeBois/workstation-apps/Omoide` stores unassigned faces with thumbnails from scene frames in `rust/crates/omoide-tasks/src/processors/faces.rs`. Its `rust/crates/omoide-web/src/people/detail.rs` offers similar people and merging. The matching code in `rust/crates/omoide-ml/src/cluster/mod.rs` supports both grouping and comparison to known people. The fixture tests in `rust/tools/parity/tests/faces.rs` check detector and embedding parity. They do not establish accuracy on VidBee media. A mistaken group can mix people, so review needs enough source context to spot an outlier.

VidBee at `5957101c` already [separates links from appearances](../party-media-links/decisions/2026-12-24-link-meaning.md). [PartySchema](../../apps/desktop/src/main/lib/parties/PartySchema.ts) records one appears or absent verdict per party and item. A positive verdict can bring an item into the party library. [Curation tests](../../apps/desktop/test/parties/PartyCuration.spec.mjs) cover multiple parties in one item. [PartyCuration](../../apps/desktop/src/main/lib/parties/PartyCuration.ts) uses confirmed still images and checks for co-appearances. Suggestions must stay separate from these verdicts until review.

## Settled

[Prefer fewer false matches](decisions/2026-12-25-suggestion-precision.md) while keeping uncertain faces available for manual identification.

Benjamin chose [both directions](decisions/2026-12-25-workflow.md). Search from a person party or link a recurring unnamed face to a new or existing person party. Parties remain the home for named people.

[Review first](decisions/2026-12-25-confirmation.md). Show suggestions immediately. Only files selected and confirmed by the reviewer get a positive verdict. Support bulk confirmation. Naming a group alone does not confirm every file.

[Include all eligible local images and videos](decisions/2026-12-25-scan-scope.md), even when no party is linked.

[Scan new imports automatically](decisions/2026-12-25-scan-timing.md) once recognition is enabled. Start historical processing only through “Scan existing library”.

[Suggest useful reference faces for batch approval](decisions/2026-12-25-face-references.md). Confirming a file does not approve its faces as examples.

[Ask when the last supporting face is corrected](decisions/2026-12-25-last-match.md). Offer a bulk choice to keep affected appearances or return them to review.

[Group nearby video matches into moments](decisions/2026-12-25-video-results.md). Show one video with a thumbnail and a jump to a matched frame for each moment.

[Sample at cuts and during long shots](decisions/2026-12-25-video-sampling.md). Offer a deeper scan for selected videos on demand.

[Run recognition locally with a VidBee-owned face index](decisions/2026-12-25-runtime.md). Omoide is a behavioral reference only.

[Keep the index while recognition is off](decisions/2026-12-25-index-retention.md). Disclose retained data and offer a separately confirmed Delete face data action. Preserve media, parties and confirmed appearances.

[Run at low priority](decisions/2026-12-25-background-work.md), slow down during playback or transcription, and offer Pause and Resume.

[Deliver the complete desktop feature](decisions/2026-12-25-first-milestone.md), including long videos, full-library scans and packaged validation in the first milestone.

## Graduation

Benjamin [confirmed the full brief](decisions/2026-12-25-brief-confirmation.md) and requested the goal and plan only. No product question blocks the first slice. The [brief](BRIEF.md#rabbit-holes) explains the engineering measurements and why agent and CLI controls are deferred.

## Trail

- 2026-12-25 — Benjamin chose conservative suggestions during implementation. No product question remains open.
- 2026-12-25 — Benjamin separately launched implementation. Track work in the goal.
- 2026-12-25 — Graduated after Benjamin’s explicit confirmation. Implementation remains unstarted.
- 2026-12-25 — Benjamin chose complete desktop delivery over the recommended pilot. Revised the brief for confirmation.
- 2026-12-25 — Benjamin chose low priority, throttling and pause controls. Drafted the brief for scope review.
- 2026-12-25 — Benjamin chose retention while off and separate deletion. Opened background resource use.
- 2026-12-25 — Benjamin chose independent local recognition. Opened index retention.
- 2026-12-25 — Benjamin chose sampling at cuts and during long shots with deeper scans on demand. Opened the Omoide dependency question.
- 2026-12-25 — Benjamin chose grouped video moments with thumbnails and playback jumps. Opened video sampling.
- 2026-12-25 — Benjamin chose a bulk prompt when correcting the last supporting face. Opened video results.
- 2026-12-25 — Benjamin chose batch approval of suggested reference faces. Opened correction behavior.
- 2026-12-25 — Benjamin chose automatic new scans and a separately started library scan. Opened reference selection.
- 2026-12-25 — Benjamin included unlinked images and videos. Opened scan timing.
- 2026-12-25 — Benjamin chose review with bulk confirmation. Opened scan scope.
- 2026-12-25 — Benjamin chose both workflows. Opened appearance confirmation.
- 2026-12-25 — Compared the two checkouts and opened the workflow question.
