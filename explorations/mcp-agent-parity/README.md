---
type: Exploration
title: Agent parity through the Desktop MCP server
description: Can an agent do everything a person can do in the VidBeep Desktop window?
status: graduated
stage: graduated
next: Which events need replay, and what current state can agents read to recover after a gap?
---

# Agent parity through the Desktop MCP server

Benjamin asked by name for a goal that maps every window action to an MCP tool, starting with Parties ([capture](CAPTURE.md)). This packet records the request and subsequent decisions. The work lives in [goals/mcp-agent-parity](../../goals/mcp-agent-parity/SPEC.md).

## Trail

- 2026-12-16: Request captured and graduated directly into `goals/mcp-agent-parity`.
- 2026-12-19 — Benjamin chose [polling with bounded event replay](decisions/2026-12-19-event-replay.md).
- 2026-12-19 — Benjamin chose [read-only agent permissions preserved on reset](decisions/2026-12-19-management-permission.md).
- 2026-12-24 — Benjamin asked for per-party download folders and full party parity. They chose [platform subfolders](decisions/2026-12-24-party-folder-layout.md), [an optional move of existing files](decisions/2026-12-24-party-folder-existing-files.md), [linked accounts and pasted links](decisions/2026-12-24-party-folder-scope.md) and [one shared mapping queue](decisions/2026-12-24-shared-mapping-queue.md).
- 2026-12-25 — Benjamin asked to [finish the domains outside Parties](decisions/2026-12-25-remaining-domains.md). They chose to [hide sign-ins from agents](decisions/2026-12-25-hide-sign-ins.md), to offer [rename as the only party edit](decisions/2026-12-25-party-edits.md), to keep [made files in the general folder](decisions/2026-12-25-made-files.md) and to let the built-in Agent [keep asking for party folders](decisions/2026-12-25-party-folder-permission.md). They left the [macOS share menu](decisions/2026-12-25-share-menu.md) to the person. For the frozen Downloads recordings they chose to [change the 16 whose answers differ](decisions/2026-12-25-downloads-recordings.md).
