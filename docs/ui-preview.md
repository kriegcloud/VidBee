# Review the desktop UI in T3 Code

1. Run **Preview VidBeep UI** from the thread's actions or the command palette.
   The action opens the desktop renderer in the thread's browser. If the action
   is missing, import it from [t3.json](../t3.json) under **Settings → Projects
   → Actions**, or run `bun run preview:ui --t3` in the T3 terminal.
2. Use **Sample** above the sidebar logo to choose a library, a download in
   progress, a failed download, an empty library or the video player. Try
   **Parties → North Loop Studio** for linked media, or open a thumbnail on
   **Home** to read captions.
3. Use **Annotate preview** in the T3 browser toolbar. Select the element or
   draw on the area, attach it to the composer and describe the change. Include
   the screen, scenario and panel size so the agent can reproduce it.
4. Keep the tab open. Vite updates the renderer as files change. Reload to reset
   sample edits. Stop the original command with Ctrl+C when done. T3 also stops
   the action it started when you settle that thread.

## Where the data comes from

This is the desktop React renderer with its normal routes, theme, icons and
styles. Only the preview document loads a [browser host](../apps/desktop/scripts/preview-ui/bridge.mjs)
that by default answers requests from [fictional examples](../apps/desktop/scripts/preview-ui/samples.mjs)
in memory. The **Sample** label stays visible in both regular and incognito tabs.
The default server has no library endpoint.

You can try dialogs, change settings and create a sample party. Play or seek
through the silent samples to review the player and captions. The videos
hold the original thumbnail illustrations on screen. The audio tracks contain
silence. **Clear voice** in the player shows its download and its controls, but
no model runs. **Close-up** runs, but silence stays silent. Downloads, playback of
your files in Sample mode, AI calls and native file or window operations require the desktop app.
Use isolated Electron tests for those behaviors. Never pass secrets, a live profile
or a desktop bridge token to the preview.

## Review your library in read-only Live mode

Use **Preview VidBeep with read-only Live mode** in T3 or run
`bun run preview:ui --live --t3`. Stop an earlier
sample-only server for this checkout first. The preview opens on **Sample**.
Choose **Sample → Live library (read-only)**, or use `/?scenario=live#/`.
Open **Live** for the connection state, last successful check and **Refresh now**. Choose **Live → Sample library** to return to
fictional records. Stop the Live-enabled server to remove access.

Live requires a running VidBeep Desktop and the installed
[local MCP bridge](mcp-harness-setup.md). The server uses the bridge only
for listed reads. It never opens the desktop database. If Desktop is offline,
the Live button shows a red dot and the menu reports the last successful check.
It retries after 2 seconds and backs off to 30 seconds. A visible tab checks
Desktop every 5 seconds after each completed update. It catches up on return
to the tab. A missed event or reconnection triggers a full refresh. The
launcher retries an unexpected server exit up to three times while it remains
running. An intentional stop or a stopped launcher requires starting the action again. The browser receives
local media URLs assigned by the preview server. It cannot supply a file path.
FFmpeg on PATH generates thumbnails in memory. Playback depends on browser
codec support.

Home shows saved history, including failed entries. Search and filter it,
open a still image and try **Edit Image**, or browse **Parties** and their
galleries. The editor hides Save. Changes to preview settings stay in the
page. Downloads, edits to records, deletions and file saves cannot reach Desktop.
Home also shows active downloads. Subscriptions includes feed entries. Party
galleries follow the renderer’s existing revision checks. **Live → Recent chats
and transcripts** lists up to ten titles and statuses per group on demand.
Conversation messages and transcript bodies stay out of the preview. The
regular Chat workspace still uses the preview host. Download and feed links
show only the site origin. Home disables copying these links and hides Open in
Browser. On failed downloads, use **View diagnostics → Copy diagnostics** to copy the
redacted history error and task details. Live history omits raw downloader
output. **Troubleshoot** sends the report to the agent in Desktop only.

In Desktop, **View diagnostics** shows the saved failure even if the downloader
never started. Expand **Technical details** for the task, stage and recorded
category. Older entries can have a generic category that differs from the
failure detected in the message. Capture events, prior attempts and mapping
details appear when available. **Copy diagnostics** and **Troubleshoot** use
the same redacted text. **Export JSON** writes the structured version. The
panel shows all available redacted output. The shared report includes up to
8,000 characters from its end. Review task and media IDs before sharing.

Select several failed downloads and open their context menu to copy or
diagnose them together. When multiple failure groups can be retried, each
group has its own retry action. The existing retry action covers the entire
eligible selection.

Use this only on a trusted workstation. Private titles and images can appear
in the browser, annotations and screenshots. Do not share or tunnel this
server. The direct Vite fallback does not support Live mode.

## Run from a terminal

Use the repository's Node and Bun versions and `bun install --frozen-lockfile`
on a fresh checkout. Run `bun run preview:ui` and open the printed address.
The locked [Portless](https://portless.sh/llms.txt) CLI assigns a stable
`<checkout>-<id>.vidbeep.localhost` hostname per checkout. Multiple worktrees
can run together. Starting the same checkout again reuses its server.

To reproduce a screen, append a scenario before the desktop hash route, such
as `/?scenario=library#/parties`, `/?scenario=empty#/parties`,
`/?scenario=downloading#/`, `/?scenario=failed#/` or `/?scenario=player`. Use your own checkout's
address when following feedback from a different worktree.

Portless runs over HTTP on loopback port 1356 with separate per-user state. It
needs no global installation, certificate or hosts-file change. Stopping a
preview removes its route. The shared local proxy can stay up for other
worktrees. If that port is busy, choose another with
`PORTLESS_PORT=1357 bun run preview:ui`. For a direct, temporary Vite port use
`PORTLESS=0 bun run preview:ui`. T3 agents can also use the printed Vite port
when the browser runs on a different host.

### Private feedback

Navigate to the screen first, then choose **Live → Hide private content**.
This masks renderer text, images, video and embedded content for layout
screenshots. It disables pointer interaction with the masked renderer. Turn
it off from the same menu. The choice persists across reloads in this tab.
This is a visual mask only. Data remains in the page and annotation tools
may capture underlying text or URLs. Use Sample for anything shared publicly.

### Syncing a feedback checkout

The launcher warns when the checkout is behind the last fetched project main.
Use **Sync clean VidBeep preview with main** in T3 or `bun run preview:sync`
to fetch the project main and fast-forward an integrated preview branch.
The command refuses detached HEAD, main itself, local edits, untracked files
and unmerged commits. It does not reset, stash, rebase or push. Restart the
preview after a sync to pick up server changes. Run the normal frozen install
if the dependency lock changed.

### Test the editor themes

Run `bunx --bun vitest run apps/desktop/scripts/preview-ui/theme.test.mjs`
with Chromium at `/usr/bin/chromium` or Google Chrome installed. The repository
suite includes the same test. It starts an isolated Sample preview, substitutes
a local still image and compares rendered pixels against the current theme
tokens in both color schemes. On failure the matching screenshot goes to
`.cache/preview-ui/theme-light-failed.png` or `.cache/preview-ui/theme-dark-failed.png`.
