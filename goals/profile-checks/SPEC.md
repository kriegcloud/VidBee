---
type: Goal
title: Investigate and recover profile checks in Parties
description: Keep party screens scoped and make failure evidence useful after restart.
status: active
from: explorations/parties-media
carriedFrom: goals/parties-persistent-mapping
---

## Objective

Benjamin [confirmed the brief](../../explorations/parties-media/decisions/2026-12-28-checks-confirmation.md) on December 28 and launched implementation on December 29 with “Execute the `profile-checks` goal & see it through to completion.” Deliver both slices in the [brief and source map](../../explorations/parties-media/BRIEF.md). Reproduce both screenshots using isolated fixtures with two different parties and a standalone profile.

## Non-goals

App-wide activity, concurrent checks, automatic resume, provider changes, remote reporting and raw log storage are outside this goal.

## Constraints

Keep the serialized worker, paused restart and download preferences. Use disposable profiles. Validate schemas and migration before renderer work. Retain keyboard navigation and translations. Never match a standalone run to a party by display text.

## Acceptance

### 1. Find and explain a failed check

- [x] PartyWorkspaceScreen.spec.mjs reproduces a standalone check with two failures alongside an unrelated party’s incomplete Instagram categories. Library filters follow the tabs without either status row. Check files still exposes file gaps. Accounts counts affected linked accounts once and hides zero.
- [x] Manage accounts → Linked on a second party shows its own start action and download preference followed by linked rows. No shared panel, foreign issue count, Retry or Discard. Show missing categories and View check only on matching rows. Test running, paused, failed and owned runs. Explain blocking only beside a blocked action and restore keyboard focus.
- [x] ProfileMapResumeScreen.spec.mjs verifies directory Checks is always reachable, counts unresolved steps without duplication and identifies party or standalone owner. Verify all three DownloadDialog profile entry points avoid unrelated controls. Keyboard users can reach the correct check and return.
- [x] ProfileMapQueue.spec.ts verifies restart with legacy and new failures. Expand each labeled step in Checks to see known cause, impact, saved work, next action and dated attempt evidence. Legacy missing reasons are explicit. One processed account with two failures never reads as success.
- [x] Isolated history tests cover repeated attempts, recovery, 30-day expiry, size pressure, more than 100 failures and truncated messages. Counts update on resolution. History pruning leaves recovery usable.
- [x] Copy for agent tests compare exact preview and clipboard in both identity modes. Verify all brief fields, consistent aliases and hostile message fixtures containing handles, profile URLs, credentials, cookies, signed URLs and paths. Allow only explicitly selected handles. Mark missing evidence.

### 2. Recover selected failures

- [x] ProfileMapQueue.spec.ts exercises selected and all-failed retries across accounts and categories. Restart after choosing one of two failures. The untouched step remains retryable, completed work stays skipped and a download-only failure reuses its map.
- [x] Checks previews targets, rejects stale selections, respects download settings and distinguishes a fresh check from a retry. Confirm discard explains the loss of recovery and preserves media and history. Test a superseded batch and a removed account.
- [x] Verify paused restart makes no requests before Resume. Exercise both screenshots and the full retry flow in an isolated desktop. Record local and packaged proof separately.
- [ ] Run bun run check, bun run test, bun run deps:check, bun run port:check and bun run packets:check. Record outcomes and merge evidence before closure.

See the [test cases and packaged desktop evidence](PLAN.md#verification-on-december-29).

## Decisions

Follow the [directory placement](../../explorations/parties-media/decisions/2026-12-28-checks-home.md),
[account scope](../../explorations/parties-media/decisions/2026-12-28-checks-accounts.md),
[report](../../explorations/parties-media/decisions/2026-12-28-checks-report.md),
[history](../../explorations/parties-media/decisions/2026-12-28-checks-history.md),
[retry](../../explorations/parties-media/decisions/2026-12-28-checks-retry.md) and
[paused restart](../../explorations/parties-media/decisions/2026-12-18-mapping-restart.md) rulings.
