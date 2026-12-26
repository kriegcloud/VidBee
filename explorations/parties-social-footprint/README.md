---
type: Exploration
title: Parties account discovery and review
description: Decisions and research for offline review through selected friend sharing.
status: graduated
stage: graduated
next: "Use the delivered review workflow. Revisit D11 only for a measured gap."
---

# Parties account discovery and review

The [action plan](../../docs/plans/parties-social-footprint.md) holds the
roadmap, source map and [twelve earlier decisions](../../docs/plans/parties-social-footprint.md#decision-log).
Start with one Party, saved profiles and pasted URLs. The
[publisher study](../party-media-discovery/README.md) remains parked.

## Status

Benjamin [confirmed the brief](decisions/2026-12-25-offline-brief-confirmation.md).
The [first delivery](BRIEF.md) has no blocking questions. Benjamin's later
[delivery request](CAPTURE.md) activated [the implementation](../../goals/parties-offline-review/SPEC.md).
The [adapter research](research/01-adapter-boundaries.md) records evidence
limits and the reasons for deferring additional providers.

The [delivery record](../../goals/parties-offline-review/history/2026-12-26-delivery.md)
links the source checks, packaged verification and workstation install.

## Trail

- 2026-12-25 — Checked account corrections against the store test. Linking a current profile leaves the previous correction available to Undo. Opened the question of reversing an acceptance.
- 2026-12-25 — Benjamin chose [one account at a time through the Unlink preview](decisions/2026-12-25-correct-accepted-links.md). The next choice concerns the suggestion after unlinking.
- 2026-12-25 — Benjamin chose [withdrawn history until reopening or new identity evidence](decisions/2026-12-25-after-unlink.md). The correction flow is settled.
- 2026-12-25 — Following the [owner MCP brief](../mcp-agent-parity/BRIEF.md#appetite), proposed a scope for the first delivery. The open choice is whether to include a packaged check.
- 2026-12-25 — Benjamin included [one isolated packaged restart and correction check](decisions/2026-12-25-offline-review-scope.md) after desktop and owner MCP source tests. No goal opened.
- 2026-12-25 — Mapped the [first delivery](BRIEF.md#map) to code and tests at `3890a546`. The plan stays open.
- 2026-12-25 — Checked newer `main` at `5403c588`. Its v15 migration distinguishes current accounts from former handles. An explicit URL link can block Restore.
- 2026-12-25 — Benjamin chose [separate review for a matching former handle](decisions/2026-12-25-former-handle-review.md). All other eligible rows can proceed.
- 2026-12-25 — Benjamin [confirmed the brief](decisions/2026-12-25-offline-brief-confirmation.md) and asked to keep the plan open. No goal or implementation.
- 2026-12-26 — Benjamin [requested delivery](CAPTURE.md). Graduated to [parties-offline-review](../../goals/parties-offline-review/SPEC.md) with the confirmed first slice and the remaining agreed stages.
- 2026-12-26 — [PR 113](https://github.com/kriegcloud/VidBee/pull/113) delivered all seven stages. Verified the merged package and installed it for the next workstation launch.
