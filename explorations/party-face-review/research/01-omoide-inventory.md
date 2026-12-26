---
type: Research
title: Omoide face review inventory
description: Live desktop observations, capture references and recommendations for VidBee.
---

# Omoide face review inventory

On 2026-12-26 the local Omoide UI reported v0.7.6. Freefall ran against a disposable X11 virtual display with image loading disabled. After an initial display-size failure it selected the loaded faces and reported the toolbar. The exact clear label differed from the prompt, so the session ended at its time limit with a temporary selection. Closing that browser discarded it. A separate incognito T3 browser supplied the live screenshots and recordings and verified Select None. No assignments, restores, merges, deletions, settings, clustering or training actions were submitted. Playback and browsing may affect ordinary view history.

Capture numbers identify private PNGs and letters identify MP4s in the local evidence index. No personal names, media, crops or traces belong in this packet. Counts describe one library at one moment. They do not measure recognition accuracy.

## What to keep, adapt or omit

| Live Omoide behavior | Evidence | VidBee recommendation and reason |
| --- | --- | --- |
| All showed 1,308 faces, 48 loaded. Select All picked 48. Delete all still targeted 1,308. Select None cleared the selection. | 01–02, A, virtual result | **Improve** with Select loaded, explicit face and file counts and no queue-wide destructive neighbor. Never silently expand a selection when more results arrive. |
| A frame opened its video with scene ranges, timeline, People, Similar, tags, annotations, metadata and processors. | 03, A | **Keep** VidBee’s matched-moment jumps and one row per video. Show the surrounding source for context. The scene panel alone did not prove an exact face seek. |
| Groups loaded seven clusters. One contained 12 detections from two sources. Removing one changed the batch to 11. Both naming dialogs reflected the smaller batch. Reset restored 12. | 08–12, C | **Bring over** reversible exclusions, the remaining count, Reset and the existing/new person choice. **Improve** by previewing affected files and using “files” for mixed media. Exclusion has no lasting identity effect. |
| Group cards displayed mean and minimum cosine. Suggestions offered a minimum score, selected acceptance and acceptance above the cutoff. 48 selected at 0.48 cleared when changing the filter. Returning to 0.48 showed zero during loading, then 48 available and none selected. | 31–35, H | **Improve** with loading, empty and error states and explicit review. **Leave out** mass acceptance by cutoff. Scores vary by model and are not probabilities. Never infer a count from a loading frame. |
| Ignored showed five items, individual restore, selected restore and restore all. Selecting five exposed Clear. | 06–07, B | **Bring over** a recoverable queue for irrelevant detections. Keep it distinct from rejecting a particular person, excluding a face temporarily and hiding a whole person. No restore was executed. |
| People showed search, sort, category filters, selection, clustering status and commands. Hidden People has its own recovery screen. | 15–16, 29, E | **Keep** Parties as the identity directory and current scan controls. **Leave out** demographic filters, a second directory and hiding entire parties from face review. |
| Media Appearances and Faces were separate. Faces switched between confirmed and scored suggestions. Confirmed offered sorting and detach/profile shortcuts. Suggested offered a result limit and refresh. | 36–37, 43, G, I | **Bring over** direct switches and a return path. **Keep** VidBee’s distinct file verdict, face label and approved example. A profile portrait must never silently become training evidence. Avoid single-key writes. |
| Similar People showed two scored candidates and merge controls. Selecting two people in the directory opened a survivor picker with an irreversible warning. Canceled. | 19, 28, 39, I | **Defer** duplicate review per [scope](../decisions/2026-12-26-scope.md). A merge would need conflict handling for accounts, libraries and verdicts. Do not auto-merge. |
| Relationship Graph offered generations and edge weights. Timeline grouped dated media and offered events. Tags allowed attaching labels to a person. | 40–42, I | **Defer** graph, events and tag editing. Co-occurrence says little about a relationship. Date browsing is useful after review but does not resolve a mistaken match. |
| Configuration showed Buffalo L, presets, detection confidence, ambiguity margin, overlap, face size, sharpness and clustering minimums. | 30 | **Keep** conservative local matching. **Leave out** engine tuning and automatic identity creation. Omoide settings are not calibrated for VidBee. |

## Source checks and boundaries

Omoide checkout c6d3c0c, under frontend/src/components, confirms local removal and reset in FaceReviewViews.tsx, immediate assignment on picker choice, and the separate merge dialog in PeopleGrid.tsx. PersonContentTabs.tsx distinguishes similar-person actions. No picker result was chosen. Keyboard writes, persistence after mutations, undo behavior, model changes and merge outcomes were not tested. This was a workflow comparison, not an engine benchmark.

[VidBee review](../../../apps/desktop/src/renderer/src/pages/parties/PartyFaces.tsx) already supports group selection, assignment, rejection, correction and reference approval. An empty selection currently falls back to the whole unnamed group. An explicitly emptied draft must disable assignment. The [contract](../../../apps/desktop/src/shared/PartyFaces.model.ts) caps commands at 500 IDs. A loaded page cannot stand for the full queue. [Earlier decisions](../../party-face-recognition/README.md) govern precision, local processing, media scope, deletion and confirmation.
