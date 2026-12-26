---
type: Decision
title: Files made from a party’s video stay in the general folder
date: 2026-12-25
state: answered
options: ["General folder", "The party’s folder", "Next to the video"]
recommended: "General folder"
chose: benjamin
asked: dialog
answer: "General folder"
decides: "goals/mcp-agent-parity#17"
---

## Question

VidBeep can make files from a party’s video: subtitled videos, share images, notes and conversions. A party can have its own [download folder](2026-12-24-party-folder-layout.md). Where do these files go?

## Answer

They stay in `Exports` and `Conversions` of the general download folder. Nothing changes.

## Rationale

The party folder holds what was downloaded for the party. An export belongs to the person who made it, and it stays easy to find in one place. An agent can still name a folder in the export tools.

## Reverse

Resolve the party of the source file in the export hosts and use its folder.
