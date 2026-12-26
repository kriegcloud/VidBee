---
type: Decision
title: Suggest reference faces for batch approval
date: 2026-12-25
state: answered
chose: benjamin
asked: dialog
answer: "Suggest useful faces and let me approve them in batches"
options:
  - "Suggest useful faces and let me approve them in batches"
  - "Use every face I explicitly identify as that person, without a separate approval"
  - "Use only faces I handpick, with no suggestions"
recommended: "Suggest useful faces and let me approve them in batches"
---

## Question

Which faces should VidBee use as examples for future matches?

## Answer

Suggest useful faces and let me approve them in batches.

Only approved faces serve as examples for future party matches. Confirming a file alone does not approve its faces.

## Rationale

[PartyDirectory](../../../apps/desktop/src/main/lib/parties/PartyDirectory.ts) can show an account picture by default. [PartySchema](../../../apps/desktop/src/main/lib/parties/PartySchema.ts) stores references by item. [PartyStore](../../../apps/desktop/test/parties/PartyStore.spec.mjs) separates references and appearance decisions. Neither a display picture nor a file verdict picks out one face in a group. Omoide’s `rust/crates/omoide-ml/src/cluster/prototypes.rs` shows how multiple examples can support matching.

Suggesting clear examples from different views lets a reviewer catch mistakes before they influence later matches. Using every individually identified face reduces review work but includes low-quality examples. Handpicking gives full control at the cost of finding varied examples manually.

## Reverse

Change the selection rule by superseding this decision. Preserve approved examples and their provenance.
