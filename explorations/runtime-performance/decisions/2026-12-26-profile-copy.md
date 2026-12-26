---
type: Decision
title: Measure on a private copy of the real databases
date: 2026-12-26
state: answered
chose: benjamin
asked: dialog
options:
  - "Yes, copy the databases"
  - "Made-up data only"
recommended: "Yes, copy the databases"
answer: "Yes, copy the databases"
---

## Question

May the measurements use a copy of `vidbee.db` and `parties.db` in a separate, isolated VidBeep?

## Answer

Yes. The copy is made read-only, the way `workstation:install --stage` makes one for its launch test. It stays on this machine outside the repository, the app that uses it has no network, and it is deleted when the work is merged. Only counts and timings are written down.

## Rationale

Real library sizes show where the cost is. Generated data would give estimates and could miss what is particular to this library.

## Reverse

Delete the copy and measure with generated data.
