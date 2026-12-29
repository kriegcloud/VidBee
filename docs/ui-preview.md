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
Reload for current history. Choose **Live → Sample library** to return to
fictional records. Stop the Live-enabled server to remove access.

Live requires a running VidBeep Desktop and the installed
[local MCP bridge](mcp-harness-setup.md). The server uses the bridge only
for listed reads. It never opens the desktop database. If Desktop is offline,
the preview shows a notice. Reload after it comes online. The browser receives
local media URLs assigned by the preview server. It cannot supply a file path.
FFmpeg on PATH generates thumbnails in memory. Playback depends on browser
codec support.

Home shows saved history, including failed entries. Search and filter it,
open a still image and try **Edit Image**, or browse **Parties** and their
galleries. The editor hides Save. Changes to preview settings stay in the
page. Downloads, edits to records, deletions and file saves cannot reach Desktop.
Other panels, including Chat, subscriptions and active queues, do not show
live activity. Source links show only the site origin.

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
