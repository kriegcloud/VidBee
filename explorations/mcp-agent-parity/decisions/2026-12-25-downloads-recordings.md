---
type: Decision
title: Changed answers in the frozen Downloads recordings
date: 2026-12-25
state: answered
options: ["Change the 16", "Keep them, list exceptions", "Take the changes back"]
recommended: "Change the 16"
chose: benjamin
asked: dialog
answer: "Change the 16"
decides: "goals/mcp-agent-parity#8"
---

## Question

VidBeep keeps 81 recorded answers of the Downloads part from before the Effect port. The recorder accepts only the old package. The new answers for agents differ on purpose from 16 of them. May these recordings change?

## Answer

Change the 16.

## Rationale

The changes add information for agents and remove none: why a task stopped, versions, the cause of a failed skill run, errors that name the next call, and the window's file name for exported videos. Only these values are edited, as in the ruling of 2026-12-03 for the yt-dlp version. The check that protects the recorder stays.

## Reverse

Revert the commit that edited the recordings. Then either take the changes out of the answers, or give the comparison a list of allowed differences.
