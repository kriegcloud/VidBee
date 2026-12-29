---
type: Decision
title: Reuse identical files in the party folder and link the new source
date: 2026-12-29
state: answered
options: ["Reuse the existing file and link the new source after verifying identical bytes", "Show matches for review before linking, keeping the new file separate until confirmed", "Keep both files and report duplicates only"]
recommended: "Reuse the existing file and link the new source after verifying identical bytes"
chose: benjamin
asked: dialog
answer: "Reuse the existing file and link the new source after verifying identical bytes"
---

## Question

What happens when a download matches a file already in the party's ORIGINAL folder?

## Answer

Reuse the existing file after verifying identical bytes. Associate the incoming source with that path. Leave existing files alone.

## Rationale

Automatic reuse saves space and preserves provenance. Manual review delays linking, and reporting alone leaves a second copy. Names and visual similarity cannot establish equality.

## Reverse

Disable reuse for future downloads. Preserve existing source links.

## Follow-up

Benjamin clarified in chat that a verified match on a remap should link back
to the saved media and carry its source in the image. This permits adding
missing source metadata. Existing comments and other files stay in place.
