---
type: Decision
title: Finish the domains outside Parties and guard them with a test
date: 2026-12-25
state: answered
options: ["Yes, all of it", "Only the live updates", "Stop after Parties"]
recommended: "Yes, all of it"
chose: benjamin
asked: dialog
answer: "Yes, all of it"
decides: "goals/mcp-agent-parity#12"
---

## Question

Parties are at parity. Should the work go on with the parts of the window outside Parties?

## Answer

Yes, all of it: installing and importing AI skills, AI credit history, account and sharing actions, and live updates through [event replay](2026-12-19-event-replay.md). A test fails when a new window action has no agent tool.

## Rationale

The goal covers the whole window. The test keeps the result: without it every new feature can open a gap again.

## Reverse

Remove single tools and record their action as window-only in the ledger, so the test stays true.
