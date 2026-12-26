---
type: History
title: App action goldens
description: Recording and comparing the MCP tool list and the cases of the remaining domains against a packaged build.
---

# App action goldens

Recorded and compared on 2026-12-25 on packages built from `feat/mcp-app-parity`, which holds main `fd2b395f`. The compare, the journeys and the rehearsal below ran on the package of commit `4e1424b7`, the head that was merged. The golden runner used its isolated, loopback-only instance.

## What changed

- `mcp--tools-list.json` grows from 169 to 186 tools: `attach_agent_images`, `cancel_ai_credit_reservation`, `dislike_agent_reply`, `get_account`, `get_agent_options`, `get_ai_credits`, `get_desktop_events`, `get_download_picture`, `get_invitations`, `get_onlyfans_files`, `get_subtitled_video_export`, `list_ai_credit_history`, `list_download_groups`, `manage_ai_skills`, `manage_onlyfans_files`, `rename_party` and `save_agent_file`. None was removed.
- `create_agent_thread`, `start_transcription` and `manage_transcription` now say with `openWorldHint` that they can reach the network.
- [`app-tool-cases.mjs`](../../../apps/desktop/scripts/port/golden/app-tool-cases.mjs) calls the new tools, except `rename_party`, whose cases are in [`party-cases.mjs`](../../../apps/desktop/scripts/port/golden/party-cases.mjs). The fixture is signed out and offline, so the account cases record the refusal an agent gets.
- `get_task` and `list_tasks` return `statusReason`, and `get_task` adds `ytDlpCommandNote` where the command is missing. Lists return `nextOffset`. `get_map_queue` returns `startFailures` and their count.
- `get_app_status` shows the versions of the machine it runs on. The recordings now hold placeholders for them.
- A run with `--subscriptions-only` sets the TikTok sign-in first, as the full run does.

## Runs

| Run | Result |
| --- | --- |
| `--subset mcp/ --update` | 314 cases, 0 failures. |
| `--subscriptions-only --update` | 17 and 1 cases, 0 failures. |
| `--subset loopback/`, `browser-capture/` and `cli-additions/` with `--update` | 21, 28 and 35 cases, 0 failures. |
| Compare, full suite | 626 primary, 4 restart and 81 Downloads cases, 0 failures. The run ended with exit 1 because of its DNS audit alone. |
| Compare, `browser-capture-unavailable.mjs` | Passed. |

The DNS audit named `static.ads.brave.com`, a name that the browser of the host asks for. It named nothing else. Local ASR goldens were skipped because no `--models` were supplied.

## Downloads recordings

The 81 Downloads cases describe the app before the port, and their recorder accepts only the package of that time. The first full compare, on commit `47fc7608`, found that 16 of them differ, each because of an intended change:

| Change | Cases |
| --- | --- |
| Tasks have `statusReason`, and `ytDlpCommandNote` where the command is missing | `create_task/convert-clip`, `download_batch/mixed-admission`, `download_media/loopback-admission`, `manage_task/{pause-running,resume-paused,retry-failed}`, `resources/{tasks,task-detail}` |
| Settings have `proxyHasSignIn` | `resources/settings`, `update_settings/download-preferences` |
| The status has the versions of the system, Electron, Chromium and Node | `resources/status` |
| A failed skill run has its cause, the next step and `thinkingCharacters` | `start_ai_prompt/fixture-offline-provider` |
| Two errors name the next call | `create_agent_thread/unknown-download`, `start_ai_prompt/missing-transcript` |
| An exported video has the file name that the window gives it | `export_subtitled_video/{burn-fixture,soft-fixture}` |

No field is missing from an answer. By [decision](../../../explorations/mcp-agent-parity/decisions/2026-12-25-downloads-recordings.md) of the owner, the 53 values that changed were edited in these recordings, and all 81 cases match since then. The check of the recorder stays.

## Packaged Party journeys

`packaged-parties.mjs` ran on the same package. The main, orchestration, health, curation and pilot journeys passed, each with its restart where it has one. The 100,000-item journey passed as well: 240 visits, a median paint of 52 ms, a 95th percentile of 66 ms and a maximum of 169 ms.

## Rehearsal over MCP

A separate script drove the isolated, offline package over MCP with a synthetic profile and videos from a local server, then restarted it. All 53 checks passed, before and after the restart. It covered:

- renaming a party: the open window showed the new name at once, and a rename that named an old name was refused;
- downloads, a failed one with its retry, the picture of a saved photo and the download groups;
- a password in a download address, which no tool and no event showed;
- OnlyFans files from a map on disk: the two accessible items were queued and the locked one was left out;
- installing a skill from a file, letting it run by itself and switching that off again;
- a chat without a download, with an image attached and removed, then deleted with `confirm`;
- a video with its subtitles burnt in;
- the account tools without a sign-in;
- the event log: no event came twice, and a cursor from before the restart was told that events are missing.

After the restart the party name and the skill were still there.

No real site, account server, model provider or GitHub download was used.
