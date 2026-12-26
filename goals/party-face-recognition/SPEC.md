---
type: Goal
title: Recognize people across VidBee Desktop media
description: Deliver locally reviewed party recognition for images and videos with full-library and packaged Linux acceptance.
status: done
from: explorations/party-face-recognition
---

# Recognize people across VidBee Desktop media

Benjamin [confirmed the brief and requested planning only](../../explorations/party-face-recognition/decisions/2026-12-25-brief-confirmation.md). His subsequent explicit launch request is recorded in the [plan](PLAN.md).

## Objective

Find a known person across eligible ingested media and turn recurring unnamed faces into links to existing or new person parties. Give reviewers control over which files count as appearances and which faces become examples. Deliver the [complete desktop milestone](../../explorations/party-face-recognition/BRIEF.md#appetite), including long videos, full-library scanning and packaged Linux proof.

## Non-goals

No Omoide dependency or identity import, remote recognition, automatic verdicts, training or export rule changes. Agent and CLI controls are [deferred](../../explorations/party-face-recognition/BRIEF.md#rabbit-holes). Installation into the owner’s environment and production release are outside this goal.

## Constraints

- Follow the [port guide](../../docs/effect-port/PORT-GUIDE.md). Model the boundary schemas before services and drivers. Preserve existing library, exclusion, recovery and curation semantics.
- Run inference locally with a separate VidBee index. Verify runtime and weight licensing before use. Record versions, provenance and packaging permissions. Keep evaluation examples separate from approved references.
- Use permitted fixtures, private disposable profiles and owned processes. Leave the owner’s running application and live library alone. Use the [isolated package harness](../../scripts/desktop-foundation/README.md#parties-desktop-checks). Keep personal data and derived face artifacts out of repository evidence.

## Acceptance

All checks apply to the first milestone. See the [local and packaged results](history/2026-12-25-validation.md) and [merged implementation](https://github.com/kriegcloud/VidBee/pull/92).

- [x] **A1 · Parties → person.** With actual local inference, approve selected reference faces together. Find the person in another unlinked image. Show suggestions before confirmation. Reject a lookalike without changing membership, file verdicts or curation eligibility. Confirm selected files in bulk and verify only those files change.
- [x] **A2 · Unnamed faces.** Group repeated sightings across files. Link one group to an existing person and create a person from another. Verify no group action silently confirms files or approves examples. Confirming a group photo must leave face reference choices independent.
- [x] **A3 · Review and correction.** Remove and reassign mistaken faces. Exercise both bulk choices when the last supporting match changes. Returning to review clears the affected confirmation without recording absence. Preserve independent verdicts, other people and files with remaining support. Verify that a missed detection never marks anyone absent.
- [x] **A4 · Recognition settings and scan progress.** Enabling queues new eligible local images and videos automatically, including unlinked imports. Existing files wait for “Scan existing library”. Reconcile the complete fixture inventory with completed, skipped and failed items and explain every difference. Exercise duplicate copies, new arrivals during a backlog, Pause, Resume and interruption recovery. Verify no lost work or duplicate suggestions.
- [x] **A5 · Video results and player.** Exercise short and long videos with labeled early, middle and late visits, scene changes and a guest entering a fixed shot. Show each video once with separate thumbnail moments that jump to matched frames. Check default sampling and an on-demand deeper scan. Preserve confirmed choices across rescans. Report false matches and missed appearances with denominators for both modes.
- [x] **A6 · Desktop under load.** Compare scan work before, during and after playback and transcription. Verify low-priority operation, observable throttling and responsive pause controls. Record hardware, model, fixture counts, durations, elapsed time, throughput, peak memory, disk growth and UI responsiveness. Document limitations and justify defaults from measurements.
- [x] **A7 · Settings and Forget.** Disable during active work. Verify detection and matching stop, retained data is disclosed and re-enabling preserves approved examples. Forget an item while disabled and verify its face data stays gone after restart. Cancel deletion once, then confirm it. Verify face crops, embeddings, assignments, references and suggestions are removed while media, parties and confirmed file appearances survive.
- [x] **A8 · Packaged Linux desktop.** Identify the build and model, run offline with real inference, and repeat both entry points, correction, full-library scanning, long-video seeks, load checks and cleanup. Quit and restart the owned package against the same disposable profile. Verify reviewed choices persist and deleted data stays deleted. Record evidence independently of unit tests.
- [x] **A9 · Repository verification.** Pass `bun run check`, `bun run test`, `bun run deps:check`, `bun run port:check` and `bun run packets:check`. Link evidence and confirm all implementation PRs have merged before closing.

## Decisions

[Prioritize fewer false matches](../../explorations/party-face-recognition/decisions/2026-12-25-suggestion-precision.md) and keep uncertain faces reviewable.

The [exploration evidence](../../explorations/party-face-recognition/README.md#evidence), [twelve rulings](../../explorations/party-face-recognition/README.md#settled) and [confirmed brief](../../explorations/party-face-recognition/BRIEF.md) govern this goal. Keep later rulings in the owning exploration and link them here.
