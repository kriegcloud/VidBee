---
type: Decision
title: Favor fewer false matches in default suggestions
date: 2026-12-25
state: answered
decides: "goals/party-face-recognition#1"
chose: benjamin
asked: dialog
answer: "Prioritize fewer false matches, even if I need to find some missed appearances manually"
options:
  - "Prioritize fewer false matches, even if I need to find some missed appearances manually"
  - "Show more possible appearances, even if I have to reject more lookalikes"
  - "Offer a broader search on demand while keeping default suggestions conservative"
recommended: "Prioritize fewer false matches, even if I need to find some missed appearances manually"
---

## Question

When two people look alike, what should VidBee prioritize in the default suggestions?

## Answer

Prioritize fewer false matches, even if I need to find some missed appearances manually.

## Rationale

Benjamin accepted the recommendation because a lookalike can slip through bulk confirmation. Keep uncertain faces available for manual identification. A lower threshold adds review work. A separate broader search would add a second matching mode. Neither was selected. Only explicit review can confirm an appearance.

## Reverse

Revisit after comparing false suggestions and missed appearances on independent labeled media. Preserve previous human decisions when changing the matching policy.
