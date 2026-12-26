---
type: Plan
title: Agent parity plan
description: Census the Desktop surface, map Parties first, then the remaining domains, then guard parity in a test.
---

# Agent parity plan

| # | Step | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Census every renderer RPC group and legacy IPC service with current MCP coverage. | done | [Census](history/2026-12-16-census.md) |
| 2 | Turn the census into one ledger row per user action, removing the RPC and legacy facade overlap. | done | [Action table](history/2026-12-25-app-actions.md#the-table) |
| 3 | Share one Parties operation table between the renderer RPC layer and the MCP server. | done | [`PartyOperations.ts`](../../apps/desktop/src/main/lib/parties/PartyOperations.ts) |
| 4 | Add Effect-Schema MCP tools so tool input reuses the RPC contract. | done | `defineMcpSchemaTool` in [`tool.ts`](../../apps/desktop/src/main/mcp/tool.ts) |
| 5 | Expose all 37 Parties procedures and account mapping, with a chosen path for each of the four file dialogs. | done | [Parties map](history/2026-12-16-parties.md) |
| 6 | Prove Parties parity and safeguards in a unit spec. | done | `apps/desktop/test/mcp-parties.spec.ts`, 8 tests |
| 7 | Run the Parties journey against an isolated live instance over MCP. | done | [Live rehearsal](history/2026-12-16-live.md) |
| 8 | Regenerate the `mcp--tools-list` golden and add Party goldens. | done | [Party goldens](history/2026-12-18-goldens.md) |
| 9 | Decide how agents get map auto-download. Decided 2026-12-18: explicit download tools; the window loop stays window-only. Step 18 replaces this. | done | [Window-only](history/2026-12-16-parties.md#window-only) |
| 10 | Map and implement Downloads, History and Files. | done | [64 procedures, tool routes and window exclusions](history/2026-12-19-downloads.md) |
| 11 | Map and implement Transcript, Settings and BrowserCookies. | done | [44 procedures and verification](history/2026-12-19-settings.md) |
| 12 | Map and implement AI, account, ShareCapture and Thumbnail; record window-only exclusions. | done | [App actions](history/2026-12-25-app-actions.md) |
| 13 | Decide how agents receive Desktop events. | done | [event delivery decision](../../explorations/mcp-agent-parity/decisions/2026-12-19-event-replay.md) |
| 14 | Add an all-domain parity guard test over RPC procedures and IPC handlers. | done | `apps/desktop/test/mcp-parity.spec.ts` |
| 15 | Implement bounded event replay over stateless MCP. Map event sources, document recovery reads and test cursor continuity, overflow and restart. | done | [Event replay](history/2026-12-25-app-actions.md#event-replay), `apps/desktop/test/mcp-event-replay.spec.ts`, [event delivery decision](../../explorations/mcp-agent-parity/decisions/2026-12-19-event-replay.md) |
| 16 | Census party actions the window performs outside the Parties RPC, and check each against its tool. | done | [Party actions](history/2026-12-24-party-actions.md) |
| 17 | Give a party its own download folder in the window and through MCP: read, set, clear, optional move. | done | [ledger](history/2026-12-24-party-actions.md#folders), [layout](../../explorations/mcp-agent-parity/decisions/2026-12-24-party-folder-layout.md), [existing files](../../explorations/mcp-agent-parity/decisions/2026-12-24-party-folder-existing-files.md), [scope](../../explorations/mcp-agent-parity/decisions/2026-12-24-party-folder-scope.md) |
| 18 | Move the mapping queue into the main process and share it between the window and MCP. | done | [ledger](history/2026-12-24-party-actions.md#mapping-queue), [shared queue decision](../../explorations/mcp-agent-parity/decisions/2026-12-24-shared-mapping-queue.md) |
| 19 | Close the remaining gaps from the step 16 census. | done | [Tools and open rows](history/2026-12-24-party-actions.md#open) |
| 20 | Remove the user name and password from every address that agents see. | done | [decision](../../explorations/mcp-agent-parity/decisions/2026-12-25-hide-sign-ins.md), `apps/desktop/test/mcp-results.spec.ts` |
| 21 | Rename a party in the window and through MCP. | done | [decision](../../explorations/mcp-agent-parity/decisions/2026-12-25-party-edits.md) |

## Current boundary

Every action of the window has a tool or a recorded reason, and the [guard](history/2026-12-25-app-actions.md#the-table) keeps it that way. A new window action needs a row in the table before the tests pass.

Parties are mapped, implemented, rehearsed live in an isolated offline instance and covered by goldens. Party folders, the shared mapping queue and pasted links reached the window and the tools together on 2026-12-24. A map of a real site remains unproven here, because every rehearsal runs offline.

## Choices

- [Management permission](../../explorations/mcp-agent-parity/decisions/2026-12-19-management-permission.md) is read-only through MCP and survives an MCP settings reset.

- Parties reuse their RPC schemas instead of duplicating them in Zod. Zod-based tools elsewhere stay until their domain is mapped.
- MCP calls run as Party client `-1`. Renderer transport clients are non-negative, so agent cursors and preview tokens never collide with a window's.
- `map_party_account` routes like the window's “open account controls” button. Saved social maps need a category when a profile has several. OnlyFans and Fansly use the dedicated browser. Everything else is an Instagram inspection, which returns admission instead of waiting for the map.
- Dialog-driven actions take the path an agent names through `PartyChosenPath`: graph export, curation publish, media moves (a folder) and portraits (an image). The window still opens its dialog.
- Map auto-download was a window behaviour (Benjamin, 2026-12-18). On 2026-12-24 Benjamin chose [one shared queue](../../explorations/mcp-agent-parity/decisions/2026-12-24-shared-mapping-queue.md) in the main process, so the window and agents see and control the same run.
- Files made from a party's video stay in the [general folder](../../explorations/mcp-agent-parity/decisions/2026-12-25-made-files.md), and the built-in Agent [keeps asking](../../explorations/mcp-agent-parity/decisions/2026-12-25-party-folder-permission.md) before it writes into a party folder outside it (Benjamin, 2026-12-25).
- `agentJson` removes sign-ins once, where a result leaves the app: in the MCP server, in the tools of the built-in Agent and in its prompt. The hosts keep full addresses, so downloads and feeds still work. An agent that writes a feed address back without its sign-in does not remove it.
- A party folder is configuration, not graph data. It lives next to the account folders in `party-destinations.json`, so the Party database schema stays the same and restoring a backup keeps the folder.

## Repository checks

On 2026-12-16 `bun run check`, `bun run deps:check`, `bun run port:check` and `bun run packets:check` passed.

The first aggregate `bun run test` stopped in `test:parties`. A `PartyIntegration.spec.mjs` scan-settling wait timed out under load; that spec then passed 14/14 twice alone. The second aggregate run passed every component up to `test:subscriptions`. That component failed because the `mcp-boundary` observer did not stub the new `party-tools` module, which then loaded Electron. After adding the stub, `bun run test:subscriptions` passed all 47 probes.

On 2026-12-18, after rebasing onto main `1dde693a`, `bun run check`, `bun run deps:check`, `bun run port:check` and `bun run packets:check` passed. The aggregate `bun run test` passed on `dd68cbde`, which holds the Party tools and the chosen-path drivers.

A later aggregate run hit a host load average near 100 from unrelated jobs. Specs that import none of this branch's files, among them `PartyRecovery`, `PartyStore` and `bootstrap-activation-i3a`, then exceeded their 5-second limits. Each rerun failed a different set of them. `bun run test:parties` alone failed only `PartyRecovery`, and the four Party specs that import changed files passed.

Changes after `dd68cbde` touch only the golden harness, one tool description, goldens and docs. Every test that loads them passed:
- the MCP specs and the golden harness tests: 10 files, 100 tests;
- `normalize.test.mjs` under `node:test`: 5 of 5;
- `test:subscriptions`: all 47 probes, exit 0.

Golden results are in the [Party goldens](history/2026-12-18-goldens.md).

Step 11 passed code, dependency, port and packet checks. The first aggregate test run stopped after Party timeouts and unsettled work. A repeat encountered a different gallery callback timeout. The complete Party suite then passed all 294 tests at the original limits and the Python readers passed with three skips. All remaining stages of the root test command passed separately, including subscriptions. See the [step 11 ledger](history/2026-12-19-settings.md) for the 265 packaged MCP comparisons and isolated reset proof.

Steps 16 to 19 passed the static checks on 2026-12-25: `bun run check`, `bun run deps:check`, `bun run port:check`, `bun run packets:check` and the locale check. The stages of `bun run test` ran separately and side by side at their unchanged limits, and all passed on the sources before `d457b90a`. That commit changes one tool description and its test. The long desktop list and `test:subscriptions` passed again on it, and so did all MCP specs (13 files, 141 tests), the latter with a 40-second limit per test.

Packaged proof is separate. All 672 golden cases matched, but the golden run ended with its known DNS audit failure. The packaged Party journeys and an offline rehearsal over MCP passed. See the [folder and queue goldens](history/2026-12-24-goldens.md).

Steps 2, 12, 14, 15, 20 and 21 passed the same checks on 2026-12-25 on commit `4e1424b7`. All 13 stages of `bun run test` and all 7 stages of `bun run check` passed at their unchanged limits, run separately and side by side. `bun run deps:check`, `bun run port:check` and `bun run packets:check` passed too.

On the package of that commit the Party journeys, the 100,000-item journey and the rehearsal over MCP passed. All 711 golden cases matched, but the golden run ended with its known DNS audit failure. 16 of the 81 Downloads recordings had been changed before, because the answers changed on purpose. The [app action goldens](history/2026-12-25-app-goldens.md#downloads-recordings) list them.

A review of `43b08b8b` then found cases in which a task could still start before it was saved, or stay behind without a way to start. They were fixed after the merge, with tests in [`review-queue.test.ts`](../../packages/task-queue/test/review-queue.test.ts). The package was not built again for that change.
