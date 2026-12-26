---
type: Goal
title: Runtime performance
description: Lower VidBeep's memory and CPU use and make navigation quicker without changing what it does.
status: done
from: explorations/runtime-performance
---

## Objective

On 2026-12-26 Benjamin [asked](../../explorations/runtime-performance/CAPTURE.md) for an audit and "as many performance enhancements as possible without breaking functionality or features", first of all for memory and CPU, then for navigation and interaction. He [confirmed the plan](../../explorations/runtime-performance/decisions/2026-12-26-plan.md). This goal makes the fixes of the [inventory](../../explorations/runtime-performance/research/01-inventory.md), lands them on `main` and updates the workstation installation.

## Non-goals

- Native code. The inventory explains why it can wait.
- Changes to stored formats, to the database version or to what the user sees, except the [four small ones](../../explorations/runtime-performance/decisions/2026-12-26-small-changes.md).
- Fixes the inventory lists as left out.

## Constraints

- Every behaviour, setting, export, legacy signature and import order stays as it is. A fix that can't keep it is dropped and recorded.
- A database opened by the new build still opens in the previous build of `main`.
- Memory comes before time when a fix trades one for the other.
- Tests and measurements never touch the live profile or the running app, except the [one agreed restart](../../explorations/runtime-performance/decisions/2026-12-26-close-app.md).

## Acceptance

- [x] Each fix has a test that fails when the old behaviour returns, or a note in the history that names the measurement instead.
- [x] `bun run check`, `bun run test`, `bun run port:check`, `bun run deps:check` and `bun run packets:check` pass on the final head. ([Receipt](https://github.com/kriegcloud/VidBee/pull/111#issuecomment-8094181247) for `df94b4c2`.)
- [x] The packaged app starts, plays a video, opens Parties, Home, Subscriptions and Settings, and shows no new errors in a run with a disposable profile.
- [x] On the same machine, profile copy and script, the packaged app uses less memory and less start-up CPU than the build of `51fc7c01`, and no measured screen gets slower. The history holds both sets of figures. (Two exceptions: the first visit takes 10 ms longer on Subscriptions and 2 ms longer on About, where the runs can't tell it from chance. The agent [accepted them](../../explorations/runtime-performance/decisions/2026-12-26-subscriptions-first-visit.md) after an hour without an answer about Subscriptions, and Benjamin has not confirmed them.)
- [x] An independent review of every lane has no open required finding.
- [x] The pull request is merged into `main`, the main checkout is fast-forwarded and the installed VidBeep runs a build of that commit. (See [merge and installation](history/2026-12-26-after.md#merge-and-installation).)

## Decisions

Recorded in the exploration: [work in every area](../../explorations/runtime-performance/decisions/2026-12-26-overlap.md), [nothing visible changes](../../explorations/runtime-performance/decisions/2026-12-26-visible-change.md), [memory and CPU first](../../explorations/runtime-performance/decisions/2026-12-26-focus.md), [smaller gallery pictures](../../explorations/runtime-performance/decisions/2026-12-26-gallery-tiles.md), [5 GB of converted videos](../../explorations/runtime-performance/decisions/2026-12-26-video-copies.md), [process log kept for 30 days](../../explorations/runtime-performance/decisions/2026-12-26-process-log.md).
