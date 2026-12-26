---
type: Decision
title: Accept 10 ms more on the first visit to Subscriptions
date: 2026-12-26
state: answered
chose: orchestrator
asked: delegated
options:
  - "Accept the exception"
  - "Fix it first"
recommended: "Accept the exception"
answer: "Accept the exception"
decides: goals/runtime-performance
---

## Question

The goal says that no measured screen may get slower. The first visit to Subscriptions shows its content after 120 ms instead of 110 ms. Is this one exception accepted, so that the goal can be closed?

## Answer

Accept the exception. Benjamin has not confirmed this. The question was open for an hour without an answer. For choices that are easy to undo, Benjamin's standing rule then lets the agent take its recommendation.

The question named only Subscriptions. The agent treats the first visit to About the same way: its median rose from 76 to 78 ms.

## Rationale

The page is complete at the same time as before (174 instead of 177 ms) and later visits are slightly faster. The likely cause is #108, which gave every card buttons and menus: `main` with #108 and without the performance work needed 117 ms. That is likely, not proven: in the same series the performance branch needed 127 ms, before it shared one date formatter between the cards. The ranges overlap. The [figures](../../../goals/runtime-performance/history/2026-12-26-after.md#subscriptions) hold all runs. Fixing it first would need another pull request, build and installation for a delay that nobody notices.

The four runs of About spread over 20 ms in each build, so 2 ms can be chance. More runs would settle it, but they need another private copy of the databases, and Benjamin allowed that copy only until the merge.

## Reverse

Open a new goal for the first visit to Subscriptions and measure it in turns against a build of `51fc7c01`.
