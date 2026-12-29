---
type: Decision
title: "Preview with optional account names"
date: 2026-12-28
state: answered
options: ["Preview with optional account names","Include account names by default","Always anonymize"]
recommended: "Preview with optional account names"
chose: benjamin
asked: dialog
answer: "Preview with optional account names"
---

## Question

What should “Copy for agent” include?

## Answer

Preview with optional account names. Preview the exact report with stable aliases by default and opt-in handles. Include outcome, failed steps, timestamps, app version, codes, sanitized messages, retry history and saved results. Exclude credentials, signed URLs and local paths.

## Rationale

Preview lets Benjamin check the disclosure. Default names risk accidental sharing and permanent anonymity makes reproduction harder.

## Reverse

Change preview defaults separately from the safety exclusions.
