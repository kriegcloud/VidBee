---
type: Decision
title: Protect pixels outside the selection by default and offer wider blending
date: 2026-12-26
state: answered
chose: benjamin
asked: dialog
answer: "Protect outside by default, offer wider blending"
options: ["Protect outside by default, offer wider blending", "Always protect outside", "Let the model blend freely"]
recommended: "Protect outside by default, offer wider blending"
---

Question: What should a selected edit be allowed to change?

Rationale: Local compositing can preserve decoded pixels outside a visible support mask. Explicit expansion permits shadows. A strict-only rule can leave seams. Free blending risks unnoticed drift.

Answer: Protect outside by default, offer wider blending

Reverse: Change the default for new edits only. Retain the effective boundary on existing edits.
