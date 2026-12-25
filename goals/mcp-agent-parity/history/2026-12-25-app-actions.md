---
type: History
title: App actions outside Parties
description: The full action table with its guard, the tools added for the remaining domains, and what stays with the person.
---

# App actions outside Parties

After the [decision to finish the remaining domains](../../../explorations/mcp-agent-parity/decisions/2026-12-25-remaining-domains.md) every action of the window has a tool or a recorded reason. This file names the tools that came with it and the limits an agent meets.

## The table

[`Parity.table.ts`](../../../apps/desktop/test/mcp-parity/Parity.table.ts) is the ledger. It has one row for each renderer RPC, each legacy channel and `@IpcMethod`, each preload bridge name and each custom protocol. A row names a tool with the fields that do the job, or one of four other answers: the same action as another row, a tool argument that replaces a dialog, a start by the app itself, or a reason to stay with the person.

[`mcp-parity.spec.ts`](../../../apps/desktop/test/mcp-parity.spec.ts) reads the sources and the tool list, so a new window action without a row fails, and so do a row for a removed action, an unknown tool, an unknown field and a tool that no row uses. The reasons to stay with the person form a closed list in [`Parity.model.ts`](../../../apps/desktop/test/mcp-parity/Parity.model.ts).

Print the table for reading:

```sh
bun apps/desktop/test/mcp-parity/ledger.ts
```

The older ledgers for [Downloads, History and Files](2026-12-19-downloads.md) and [Transcript, Settings and BrowserCookies](2026-12-19-settings.md) keep the details of each tool. Where they differ, the table is right, because a test checks it.

## Added tools

| Window action | Agent route |
| --- | --- |
| Read profile, playlist, collection and post groups with their counts | `list_download_groups` |
| Read the notice under a group that stopped after repeated failures, then continue it | `list_download_groups` returns `problems`, `manage_task` resume with `groupId` and an optional `cause` |
| Try all failed downloads of a selection or a group again | `manage_task` retry with `ids` or `groupId`. It uses the present cookies, proxy and sign-in, as the window does. |
| Read why the downloads of a map did not start | `get_map_queue` returns `startFailures` |
| Choose one format, or one video out of a post | `download_media` with `formatId` or `singleVideo` |
| Download only what is new from a mapped profile | `newOnly` on the profile download tools |
| See which OnlyFans files are on disk, then download or restore a selection, also during a map | `get_onlyfans_files` and `manage_onlyfans_files` |
| See the cover of a download | `get_download_picture` returns an image |
| Show a file in its folder, open its folder or source page | `open_download_file` with `target` |
| Delete the files of a selection | `preview_delete_download_file` and `delete_download_file` with `downloadIds` |
| Follow a subtitle video export | `get_subtitled_video_export` |
| Rename a party | `rename_party` with the name the agent last read as `expectedName` |
| Start a chat without a video, open a skill tab, troubleshoot a failed download | `create_agent_thread` |
| Attach or remove images, answer an interactive card, regenerate a reply | `attach_agent_images`, `manage_agent_thread` and `send_agent_message` |
| Choose the model and thinking level of a chat | `get_agent_options`, `manage_agent_thread` set_thinking_level |
| Save a file the Agent made, mark a Cloud reply as not helpful | `save_agent_file`, `dislike_agent_reply` |
| Install, import, customize and arrange AI skills | `manage_ai_skills` |
| Browse the model catalog, test and delete a provider | `manage_ai_settings` |
| See the account, credits, credit history and invitations | `get_account`, `get_ai_credits`, `list_ai_credit_history`, `get_invitations` |
| Release credits held by a Cloud task | `cancel_ai_credit_reservation` |
| Read the problem report and the release card | `get_app_status` with `report=true`, `get_whats_new_status` |
| Learn what changed since the last look | `get_desktop_events` |

## Event replay

`get_desktop_events` follows the [event delivery decision](../../../explorations/mcp-agent-parity/decisions/2026-12-19-event-replay.md). It answers at once with what changed after a cursor. The app keeps 2,000 ordinary events and 200 rare ones, opened links and files, in memory. Each reader brings its own cursor, so readers do not take events from each other.

After a restart, or when events were pushed out, the answer has a `gap`. It names the kinds that are affected, the tools that read the present state, and what is lost for good. Only opened links and files cannot be read again. Percentages, log lines and partial captions are not recorded, because they change many times a second and the state tools show them.

## Changes for existing agents

- `manage_agent_thread` delete, `delete_transcript_segments`, `delete_provider` and `delete_prompt` need `confirm=true`. So does an `update_provider` that would delete a saved key.
- `update_provider` applies name, address and preset to the whole provider, as the window does. A new model starts with the values of the model catalog, and a value in the call takes their place.
- A saved key is reused only for the same server. For another address the person enters it in Settings.
- `save_prompt` on a built-in skill no longer takes over its automatic start.
- `control_map_queue` start refuses the address of an account that is no longer linked, and names the account to use. An address that no party knows still starts.
- A profile download that an agent starts shows the same notice in the window as one started there, with its failures and the retry button. When Home already said that these downloads did not start, that notice goes away, also when the window was closed at the time and opens again before VidBeep quits.

## Long queues

`manage_onlyfans_files` with `all=true` can queue thousands of files with one call. Two causes then stopped the app for seconds, and both are fixed:

- Queueing the files kept the main process busy without a break. The app now does other work between two files.
- For every added task, and in its check every 15 seconds, the queue looked at all waiting tasks of a full group or a busy site again. A task that cannot start is now set aside until its group can have room, or a site or a download slot is free. The order of the tasks is the same. This also helps profile maps, playlists and downloads that a person starts.

With a map of 10,000 files, 1,500 of them waiting, the app used to stop for two to four seconds at a time. Now no pause is longer than 0.15 seconds.

## Stays with the person

| Action | Reason |
| --- | --- |
| Sign in, sign out, enter a key, read or replace the MCP token | Sign-in or credentials |
| Turn the MCP server on or off | MCP server control |
| Buy credits | A payment. `get_ai_credits` says where the window offers it. |
| Copy to the clipboard, drag and drop, window buttons, zoom, playback | Presentation only |
| Open the macOS share menu for a transcript picture | A person picks who gets it, by [decision](../../../explorations/mcp-agent-parity/decisions/2026-12-25-share-menu.md). `export_caption_share_image` saves the same picture. |
| Edit an image | `save_edited_image_copy` saves an image that was edited elsewhere |

## Limits

- An agent cannot arm a skill for the moment a transcript is ready. It waits for the transcript and starts the skill then.
- `get_task` shows a yt-dlp command only for older downloads, because the app no longer saves one.
- The problem report is text. The tool does not open the prepared issue page.
- Real sign-ins, the account server, model providers, VidBee Cloud and GitHub were replaced by fakes in the tests. The [app action goldens](2026-12-25-app-goldens.md) have the results of the packaged app.
- Queueing a large OnlyFans selection takes minutes, because the app reads the whole map again for each file. The app stays usable meanwhile, and `get_onlyfans_files` shows the progress.
