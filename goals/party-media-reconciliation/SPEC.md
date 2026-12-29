---
type: Goal
title: Party media reconciliation and provenance
description: Connect mapped sources to existing originals and prevent duplicate downloads.
status: done
from: explorations/parties-media
carriedFrom: goals/parties-media
---

## Objective

On 2026-12-29 Benjamin approved all five milestones in the VidBeep mapping investigation and requested “Yes let's do all of that. Create the goal & run it through completion.” Make existing collections discoverable, preserve where each file came from and show the gaps that still require downloads. Start with browser mapping and the effective destination, verify one collection, then expand to all 69 character folders.

## Non-goals

No automatic removal, destructive renaming, quality reduction, inferred authorship, access bypass or automatic downloading of the entire archive.

## Constraints

Use disposable profiles for development and representative copies before repairs. Keep private paths, identifiers, reports and backups local. Check drive identity and file state before writes. Stop on disconnection. Preserve unrelated metadata, comments, pixels, every valid source and cross-party association. Never embed credentials, temporary signed links or invented dates. Keep ambiguous evidence available for review. Require a preview and a recovery path for changes.

## Acceptance

- [x] 1. Browser and desktop tests cover creator navigation, queue labels, inherited and explicit destinations, verified reuse and remap provenance. Record review, source gate, Linux packaging, extension, CLI, goldens, isolated journeys, merge, preserved installation and verification.
- [x] 2. Inventory tests demonstrate read-only incremental hashing, metadata, restart and drive checks. On isolated copies verify repeat runs, rollback and decoded equality. On the pilot verify the duplicate party resolution preserves associations, signed-in mapping reaches the intended profile and missing coverage is explained.
- [x] 3. Reconciliation fixtures and a local preview show verified links, multiple sources, original and tagged digest continuity, missing EXIF/XMP repair and audit. Review similar, cropped, watermarked or recompressed candidates separately and leave unknowns unassigned.
- [x] 4. Provider integration tests demonstrate shared duplicate prevention, collision safety and canonical manifest and recovery paths across browser and social providers. Library Health shows storage, coverage, exact duplicates, derivatives, metadata gaps, unknowns and multi-source counts. Verify scan, reconciliation, duplicate review, repair preview, missing downloads and export in localized isolated desktop journeys.
- [x] 5. Local reports account for all 69 folders, cross-party references, unresolved items, resumability, verified repairs and preservation. Record final packaged proof, merged delivery PRs and a separate closure PR. Verify with `bun run packets done party-media-reconciliation`.

See the [delivery and live verification](history/2026-12-29-delivery.md) and [inventory and rollback measurements](history/2026-12-29-inventory.md) for the evidence and limits of these checks.

## Decisions

Follow [Benjamin’s verified reuse and remap decision](../../explorations/parties-media/decisions/2026-12-29-identical-downloads.md) and the [Parties research](../../explorations/parties-media/README.md). File names and visual similarity alone cannot prove a source. Mapping and downloading remain separate actions.
