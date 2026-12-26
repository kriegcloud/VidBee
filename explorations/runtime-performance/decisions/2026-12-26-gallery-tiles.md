---
type: Decision
title: Show smaller cached copies in the gallery tiles
date: 2026-12-26
state: answered
chose: benjamin
asked: dialog
options:
  - "Yes, smaller copies"
  - "No, keep the originals"
recommended: "Yes, smaller copies"
answer: "Yes, smaller copies"
---

## Question

Every tile in a party's gallery loads the full-size original. 48 tiles take 322 to 555 MB of memory. May the tiles show cached copies of 480 or 800 pixels, picked by tile size?

## Answer

Yes, smaller copies.

## Rationale

Memory drops to about 80 to 98 MB. In the tests no difference was visible at 800 pixels. The copies take about 0.3 to 0.7 GB of disk. Opening a picture still shows the original. Animated pictures keep the original and transparent pictures stay transparent.

## Reverse

Point the tiles at the original again and delete the cached copies.
