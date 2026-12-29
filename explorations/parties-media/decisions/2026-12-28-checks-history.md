---
type: Decision
title: "30 days of local history"
date: 2026-12-28
state: answered
options: ["30 days of local history","Only unresolved issues","Until I clear it"]
recommended: "30 days of local history"
chose: benjamin
asked: dialog
answer: "30 days of local history"
---

## Question

How long should Checks keep the diagnostic log?

## Answer

30 days of local history. Keep a size-limited local log of attempts and recoveries across restarts. Remove resolved issues from the count immediately. Keep active recovery separate.

## Rationale

Success would erase intermittent failure evidence under unresolved-only retention. Indefinite retention increases storage and privacy costs.

## Reverse

Change pruning without expiring recovery checkpoints.
