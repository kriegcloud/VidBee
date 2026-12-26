---
type: Decision
title: The macOS share menu stays with the person
date: 2026-12-25
state: answered
options: ["Leave it to the person", "Build a tool", "Keep it open"]
recommended: "Leave it to the person"
chose: benjamin
asked: dialog
answer: "Leave it to the person"
decides: "goals/mcp-agent-parity#12"
---

## Question

On a Mac, the picture made from a transcript has a Share button that opens the macOS share menu. It was the last window action with neither an agent tool nor a recorded reason. How should agents be treated?

## Answer

Leave it to the person. The parity table records the reason “system share menu”.

## Rationale

Agents already save the same picture with `export_caption_share_image`. The menu needs a person to pick who gets it. It does not exist on Linux, where the app is tested.

## Reverse

Add a tool that opens the menu, name it in the `Files.ShareFile` row of `Parity.table.ts`, and remove the reason from `WindowReason`.
