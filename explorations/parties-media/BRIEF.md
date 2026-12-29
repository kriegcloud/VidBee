---
type: Brief
title: Investigate and recover profile checks
description: Desktop profile checks follow-up to persistent mapping, scoped to Benjamin’s December 28 screenshot.
---

## Problem

A party’s Library shows its incomplete post coverage beside controls for a standalone profile. The screenshot proves neither that the failures belong to Instagram nor that the missing files resulted from them. PartyWorkspaceScreen.spec.mjs currently expects controls for other owners. ProfileMapBatchStatus hides standalone labels here. The saved Step contains only key and label, so PartyMapQueue restores previousFailure without a cause. A completed account count says nothing about successful categories.

## Appetite

One desktop feature delivered in testable increments. Cover both party and standalone checks with the existing serialized worker. Preserve [explicit resume](decisions/2026-12-18-mapping-restart.md). Leave unrelated download plan work independent.

## Sketch

- Open [Checks](decisions/2026-12-28-checks-home.md) from the Parties directory, even when empty. Count unresolved steps once across attempts. Separate active or paused work, needs attention and recent history. Identify party or standalone profile, site, handle, category, time and outcome. A finished run with failures reads “1 account checked · 2 steps failed”. Show progress separately from outcome.
- Remove both rows above Library filters. [Accounts](decisions/2026-12-28-checks-accounts.md) counts distinct linked accounts with incomplete post checks, hides zero and opens to affected handles and missing categories. Link by verified ownership. When no matching attempt exists, offer a new check. File gaps remain accessible through Check files. Explain a busy queue at the blocked action with a link to Checks. Preserve keyboard focus on return.
- Manage accounts → Linked keeps Check all accounts for posts and the download preference. Put missing categories and View check beside the affected account. Do not mount the shared panel above the list, even for an owned run. The second screenshot shows the same standalone warning in another party’s dialog.
- Show impact, saved work, known cause and next action per step. Example, only with evidence of throttling, “Instagram limited requests. Posts already found are saved. Wait before retrying Stories.” Distinguish a download that never started from a failed post check. For legacy rows show the saved label and “This earlier check didn’t save a reason.” Offer retry to capture details when possible. Never infer a cause from nearby coverage gaps.
- Expand a timestamped attempt log. [Copy for agent](decisions/2026-12-28-checks-report.md) previews the exact plain text. Include version, stable incident and attempt references, site, category, stage, outcome, timestamps, codes, safe messages, retry sequence and saved results where known. Alias identities consistently within a report including free text. Allow explicit handle inclusion for that copy. Exclude credentials, cookies, signed URLs and local paths in both modes. Omit unsafe text and flag omissions or truncation. No automatic transmission.
- Keep [30 days of bounded local history](decisions/2026-12-28-checks-history.md). Prune oldest history first under size pressure. Never prune live recovery with history. Resolved steps leave the count immediately. Keep current coverage separate from historical failures.
- [Retry selected or all failed steps](decisions/2026-12-28-checks-retry.md) after showing exact targets. Keep unselected failures across restart, reuse completed mapping for download retries and honor download preferences. Guard stale actions against a changed run. History alone offers a clearly labeled new check when a target still exists. Explain what discarding recovery removes before confirmation. Keep saved media and history.

## Rabbit holes

The live view caps errors at 100 and messages at 1,000 characters. Build diagnostics at the worker boundary before display truncation. Page large lists and disclose omitted evidence. Use durable identifiers because runId changes on restart. Test legacy checkpoints, repeated attempts, redaction, stale controls and pruning independently. A separate profile may have a URL for a name.

## No-gos

No concurrent queue or automatic resume because signed-in work stays user-controlled. No app-wide Activity redesign because Checks has a directory home. No raw log archive or remote reporting because the handoff is deliberate and local. No reconstruction of discarded causes.

## Map

Proposed goal `profile-checks`. First slice follows a failed standalone check through restart into Checks and a safe report while an unrelated party remains clear.

| Area | Existing source or new work |
| --- | --- |
| Evidence and restart | apps/desktop/src/main/lib/parties/PartyMapQueue{.model,}.ts and apps/desktop/src/shared/PartyMapQueue.model.ts. NET-NEW bounded attempt store, stable references, safe report projection and legacy decoding |
| Directory and detail | apps/desktop/src/renderer/src/pages/Parties.tsx, parties/PartyGaps.tsx, PartyAccounts.tsx and PartyMapAccounts.tsx. NET-NEW Checks list, attempt detail and scoped links |
| Feedback | apps/desktop/src/renderer/src/components/download/ProfileMapBatchStatus.tsx and DownloadDialog.tsx, packages/i18n/src/locales/en.json. NET-NEW preview and copy |
| Proof | apps/desktop/test/parties/ProfileMapQueue.spec.ts, PartyWorkspaceScreen.spec.mjs and ProfileMapResumeScreen.spec.mjs. Replace cross-owner expectations, verify focus and add isolated report fixtures |
| Following increment | renderer lib/map-queue-client.ts through shared commands to PartyMapQueue.retry. NET-NEW step selection and persistence of untouched failures |
