---
type: Exploration
title: Recover unfinished work
description: Identify work missing from main and decide what belongs in the current application.
status: active
stage: research
next: Verify the combined changes on current main and record the merge.
---

# Recover unfinished work

## Open questions

No open questions for the first recovery changes. Product and architecture changes require separate decisions.

## Trail

- 2026-12-29 [PR #143](https://github.com/kriegcloud/VidBee/pull/143) brings together the [work audit](../../docs/branches-and-worktrees.md#surviving-work) and 11 recovered tests for queue scheduling and retries, chat history, MCP retrieval and UI schemas. The report read 31 worktrees on the primary clone. The four released Party checkouts and their local branches were verified absent after cleanup.

- 2026-12-29 Benjamin chose [an audit at handoff and sweep](decisions/2026-12-29-handoff.md) without scheduled runs.

- 2026-12-29 The [initial sweep](research/01-unmerged-work.md) distinguished active work, intentional omissions and unpublished changes.

- 2026-12-29 Benjamin chose [staged recovery](decisions/2026-12-29-effect-scope.md) for the [unfinished Effect phases](../../docs/effect-port/PLAN.md). The existing completion criteria still apply.
