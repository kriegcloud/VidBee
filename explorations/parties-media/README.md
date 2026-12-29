---
type: Exploration
title: Parties media management
description: Direct implementation request from Benjamin on 2026-12-16.
status: graduated
stage: graduated
next: Keep saved download plan validation separate from profile checks.
---

The [profile checks goal](../../goals/profile-checks/SPEC.md) covers both screenshot scenarios. The [saved download plan validation goal](../../goals/saved-download-plan-validation/SPEC.md) remains separate.

## Trail

- 2026-12-16 Benjamin requested portraits, large mapping queues, filesystem reconciliation and Map all in one PR. Opened the [goal](../../goals/parties-media/SPEC.md) directly.
- 2026-12-16 Benjamin chose [explicit moves](decisions/2026-12-16-directory.md).
- 2026-12-18 Benjamin requested persistent mapping and chose [paused recovery](decisions/2026-12-18-mapping-restart.md).
- 2026-12-19 Benjamin requested [Library Health](../../goals/parties-library-health/SPEC.md) for scoped coverage and recovery.
- 2026-12-19 Benjamin requested [persistent download orchestration](../../goals/parties-download-orchestration/SPEC.md) for saved maps.
- 2026-12-28 Benjamin chose [Checks in the Parties directory](decisions/2026-12-28-checks-home.md).
- 2026-12-28 Benjamin chose [A count on Accounts](decisions/2026-12-28-checks-accounts.md).
- 2026-12-28 Benjamin chose [Preview with optional account names](decisions/2026-12-28-checks-report.md).
- 2026-12-28 Benjamin chose [30 days of local history](decisions/2026-12-28-checks-history.md).
- 2026-12-28 Benjamin chose [Choose failed steps or retry all](decisions/2026-12-28-checks-retry.md).
- 2026-12-28 [Benjamin confirmed the profile checks brief](decisions/2026-12-28-checks-confirmation.md).
- 2026-12-28 Graduated the [brief](BRIEF.md) into [profile-checks](../../goals/profile-checks/SPEC.md) with both Library and Manage accounts regressions.
- 2026-12-29 Benjamin requested execution through completion. Follow the [plan](../../goals/profile-checks/PLAN.md).
- 2026-12-29 Benjamin chose [verified reuse for identical downloads](decisions/2026-12-29-identical-downloads.md).
- 2026-12-29 [PR #128](https://github.com/kriegcloud/VidBee/pull/128) delivered directory Checks, account-specific gaps, local reports and selective retry. Both screenshot scenarios passed in the isolated Linux desktop.
- 2026-12-29 Benjamin approved all five milestones and requested execution through completion in the [party media reconciliation goal](../../goals/party-media-reconciliation/SPEC.md).
