---
type: Decision
title: "Choose failed steps or retry all"
date: 2026-12-28
state: answered
options: ["Choose failed steps or retry all","Retry all failed steps together","Retry by account"]
recommended: "Choose failed steps or retry all"
chose: benjamin
asked: dialog
answer: "Choose failed steps or retry all"
---

## Question

How much retry control should the first version offer?

## Answer

Choose failed steps or retry all. Preview accounts and categories, retain unselected failures and skip completed work. Offer a fresh check when only history remains.

## Rationale

Whole-batch retry can contact unrelated sites. Account selection alone cannot isolate one category. The added queue work buys precise control.

## Reverse

Remove selection while retaining explicit scope and successful checkpoints.
