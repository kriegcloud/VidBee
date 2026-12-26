---
type: Decision
title: The built-in Agent keeps asking before it writes into party folders
date: 2026-12-25
state: answered
options: ["Keep asking", "Allow party folders"]
recommended: "Keep asking"
chose: benjamin
asked: dialog
answer: "Keep asking"
decides: "goals/mcp-agent-parity#17"
---

## Question

The built-in Agent may write into the general download folder without a question. A party folder can lie outside it. May the Agent write there without a question too?

## Answer

No. It keeps asking, as for any other folder outside the general one.

## Rationale

A party folder can be anywhere, also on a shared or external drive. The question costs one click, and an unwanted write can overwrite someone’s files.

## Reverse

Add the party folders to the approved paths of the Agent’s file tools.
