---
type: Decision
title: Accept small delays on the first visit to Subscriptions and About
date: 2026-12-26
state: answered
chose: orchestrator
asked: delegated
options:
  - "Accept both"
  - "Measure and fix first"
recommended: "Accept both"
answer: "Accept both"
decides: goals/runtime-performance
---

## Question

The goal says that no measured page may get slower. On the first visit Subscriptions shows its content after 120 ms instead of 110 ms, and About after 78 ms instead of 76 ms. Are these two exceptions accepted, so that the goal can be closed?

## Answer

Accept both. Benjamin has not confirmed this. The question was open for an hour without an answer, and so was an earlier one about Subscriptions alone. For choices that are easy to undo, Benjamin's standing rule then lets the agent take its recommendation.

## Rationale

Nobody notices delays this small. Measuring and fixing first would need another private copy of the databases, which Benjamin allowed only until the merge, and then another pull request, build and installation.

Subscriptions is complete at the same time as before (174 instead of 177 ms) and later visits are slightly faster. The likely cause is #108, which gave every card buttons and menus: `main` with #108 and without the performance work needed 117 ms. That is not proven. In the same series the performance branch needed 127 ms, before it shared one date formatter between the cards, and the ranges overlap.

The four runs of About spread over 20 ms in each build, so 2 ms can be chance. The [figures](../../../goals/runtime-performance/history/2026-12-26-after.md#page-changes) hold both pages.

## Reverse

Open a new goal for the first visit to these pages and measure them in turns against a build of `51fc7c01`.
