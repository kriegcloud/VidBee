---
type: Decision
title: Include all eligible local images and videos regardless of party links
date: 2026-12-25
state: answered
chose: benjamin
asked: dialog
answer: "All eligible local images and videos, including files with no party link"
options:
  - "All eligible local images and videos, including files with no party link"
  - "Only eligible images and videos already in a party library"
  - "Only images and videos I explicitly select for recognition"
recommended: "All eligible local images and videos, including files with no party link"
---

## Question

Which ingested media should be eligible for face recognition?

## Answer

All eligible local images and videos, including files with no party link.

## Rationale

[PartySchema](../../../apps/desktop/src/main/lib/parties/PartySchema.ts) separates content and available copies from party membership. [PartyStore T2](../../../apps/desktop/test/parties/PartyStore.spec.mjs) covers discoveries without an account link. A library-wide search could find a guest in a standalone interview before anyone links the file. Restricting scope to party libraries reduces work but misses that interview. Manual selection gives the most control and requires repeated choices.

Scope concerns available local media permitted for recognition. Whether and when to process the backlog and future imports is a separate decision.

## Reverse

Narrow eligibility in a superseding decision and specify how to handle previously indexed faces outside the new scope.
