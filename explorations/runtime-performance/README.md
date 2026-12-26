---
type: Exploration
title: Runtime performance and resource use
description: Find what makes VidBeep slow or heavy, and decide what to change.
status: active
stage: research
next: goals/runtime-performance
---

# Runtime performance and resource use

See the [request](CAPTURE.md). The audit by area is finished. See the [inventory](research/01-inventory.md).

## Open questions

None block the work. The goal is [runtime performance](../../goals/runtime-performance/SPEC.md).

## Trail

- 2026-12-26 Benjamin [asked for an audit, the fixes and an updated installation](CAPTURE.md).
- 2026-12-26 Benjamin chose to [work in every area now](decisions/2026-12-26-overlap.md) and to [change nothing visible](decisions/2026-12-26-visible-change.md).
- 2026-12-26 Benjamin put [memory, CPU, navigation and interaction first](decisions/2026-12-26-focus.md) and is open to Rust.
- 2026-12-26 Benjamin allowed [a private copy of the databases](decisions/2026-12-26-profile-copy.md), set [no limit on helpers](decisions/2026-12-26-helpers.md) and allowed [closing an idle VidBeep once](decisions/2026-12-26-close-app.md) for the update.
- 2026-12-26 Benjamin chose to [keep the newest 5 GB of converted video copies](decisions/2026-12-26-video-copies.md) and to [delete helper-program log rows after 30 days](decisions/2026-12-26-process-log.md).
- 2026-12-26 The [inventory](research/01-inventory.md) was written. Benjamin allowed [smaller cached gallery pictures](decisions/2026-12-26-gallery-tiles.md) and [four small visible changes](decisions/2026-12-26-small-changes.md), and confirmed the [plan](decisions/2026-12-26-plan.md): one pull request, no Rust now.
- 2026-12-26 The work was merged as [#111](https://github.com/kriegcloud/VidBee/pull/111) and installed. The private copies of the databases were deleted.
- 2026-12-26 The agent accepted [small delays on the first visit to Subscriptions and About](decisions/2026-12-26-first-visits.md) after an hour without an answer. Benjamin has not confirmed them.
