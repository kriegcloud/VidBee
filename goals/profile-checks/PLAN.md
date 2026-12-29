---
type: Plan
title: Profile checks delivery
description: Prove scoped diagnostics first and selective recovery second.
---

Benjamin launched this goal on 2026-12-29. No product question blocks execution. See the [acceptance criteria and decisions](SPEC.md).

| Step | Work | Status |
| --- | --- | --- |
| 1 | Reproduce both screenshots, cross-owner controls and lost causes after restart with isolated fixtures. | done |
| 2 | Define durable attempt schemas, legacy decoding, safe report projection and bounded local history. Verify redaction and pruning before wiring the UI. | done |
| 3 | Build directory Checks, scoped Accounts rows, file gap access and report preview. Replace shared panels and prove the first slice across restart. | done |
| 4 | Extend retry commands and checkpoints for selected steps, stale actions, pending downloads and untouched failures. | done |
| 5 | Add target preview, retry all, fresh check and discard explanation. Verify the second slice across restart. | done |
| 6 | Verify keyboard flows, locales, isolated desktop scenarios and repository gates. Record evidence before closure. | done |

## Verification on December 29

[Implementation PR #128](https://github.com/kriegcloud/VidBee/pull/128) merged as [ff8d7d42](https://github.com/kriegcloud/VidBee/commit/ff8d7d42fa070a3ef65e1f37e78a25ef9cfb90a9). The merge and the reviewed head had the same Git tree. The source gate and the packaged Linux exercises are separate evidence.

### Source and renderer

- `PartyWorkspaceScreen.spec.mjs`, `PartyPartsScreen.spec.mjs` and `PartyReturnScreen.spec.mjs` cover the two unrelated party surfaces, distinct affected accounts, file gaps, blocked actions, confirmation before replacing recovery and focus restoration.
- `ProfileMapResumeScreen.spec.mjs` exercises the permanent Checks entry, owner boundaries, confirmation targets, a missing linked account, a fresh check of a discarded browser route and the exact text copied with and without handles. Hostile fixtures include credentials, signed addresses, local paths and cookies.
- `ProfileMapQueue.spec.ts` exercises interrupted and successful retries, stale choices, account removal, download-only recovery with no history, legacy reasons, age and size pruning, recovery after restart and discard. The queue, recovery-screen and MCP suites passed together with 162 tests.

### Packaged Linux desktop

A Linux x64 AppImage and Debian package built at `9665ecb1`. The native Sherpa check passed. The unpacked application archive had SHA-256 `df5803db94b985a8fec09bcb1dfd11d9c8df59c9f0143b9e78b501df18da30b8`. The packaged renderer ran at 1440 × 900 in a separate home, process namespace and offline network with fictional profiles.

1. Restore a standalone Instagram checkpoint with three completed categories and two older failures. Review just Stories, retry it and reopen Checks after restart. The report kept its attempt reference and timestamp. Highlights retained the same checkpoint reference and explicitly unknown time and cause.
2. Interrupt an actual Highlights retry after its checkpoint write. Restart, leave Checks open across a poll and verify two outstanding steps, no new attempts and an unchanged checkpoint. Resume and verify only Highlights ran. Stories and the three completed categories stayed intact.
3. Open a party with no linked profiles. Then link a different Instagram account with incomplete Reels and Stories to a second party. Library went directly to filters. Accounts counted one affected account and named both missing categories beside its handle. Neither party exposed the standalone run's controls.

The offline attempts demonstrate failure and restart behavior. Successful recovery is covered by the controlled queue tests. These exercises used no live provider session or owner profile.

The six packaged Parties journeys passed on the same archive using Node 22.23.4 and UTC. They covered localization, social profiles, indexing, restart, incomplete coverage through Check files and unavailable storage. Both dedicated suites passed their initial and restart journeys for file health and download orchestration.

### Workstation staging

The clean build of merge commit `ff8d7d42` produced the same application archive as the tested branch. The installer verified the executable, launcher, AppImage and archive hashes. Its offline launch used a copy of the disposable two-party fixture. Home, Parties, Subscriptions, Transcripts, Chat and Settings loaded without alerts. Both parties were listed and the database integrity checks passed. The running installation and its profile stayed untouched.

## Closing note

The first implementation PR merged before its full gate returned. It left two issues on main. [PR #129](https://github.com/kriegcloud/VidBee/pull/129) registered the history module with the ported Biome rules and adjusted the download contract census for the lines added by the confirmation dialog. It merged as [f901549a](https://github.com/kriegcloud/VidBee/commit/f901549a9c625411ed4bb259213f9fa094471dbe).

The full source gate passed at `52b32b1d` on `ff8d7d42` with Node 22.23.4 and Bun 1.4.4 on DankStation. The receipt on PR #129 records passes for `bun run check`, `bun run test`, `bun run port:check`, `bun run deps:check` and `bun run packets:check`. All 1,296 Parties tests passed. The two screenshot regressions, the diagnostic handoff and selective recovery are covered by the evidence above.
