---
type: Decision
title: Recover compatible Effect work in stages
date: 2026-12-29
state: answered
options: ["Recover compatible work in stages", "Track unfinished ports only", "Resume the full port"]
recommended: "Recover compatible work in stages"
chose: benjamin
asked: dialog
answer: "Recover compatible work in stages"
---

## Question

How far should this recovery go into unfinished Effect work?

## Answer

Recover compatible work in stages. Test and land behavior-preserving pieces on current main, bring architecture or product changes back for separate decisions.

## Rationale

The [phase table](../../../docs/effect-port/PLAN.md) still lists UI, AI chat and MCP/API as incomplete. The November branches include a SQLite host, download rules and standards changes. Staged recovery lets each change demonstrate compatibility with the current application. Tracking alone would leave usable work behind. Resuming every phase would expand this sweep into a full port. Current Party fixes and verified closeouts continue independently.

## Reverse

Record a new decision before expanding to the full port or limiting recovery to documentation.
