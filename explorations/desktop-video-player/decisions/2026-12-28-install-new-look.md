---
type: Decision
title: The new look is installed on the workstation while VidBeep is closed
date: 2026-12-28
state: answered
chose: benjamin
asked: dialog
options:
  - "Yes, when VidBeep is closed"
  - "Not now"
recommended: "Yes, when VidBeep is closed"
answer: "Yes, when VidBeep is closed"
---

## Question

May the version with the [new look](2026-12-28-new-look.md) be installed on the workstation after the merge and the checks?

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). It is installed the next time VidBeep is not running, and nobody closes VidBeep for it. The databases are backed up first and the version before it stays available.

## Rationale

The approval of the [version before](2026-12-28-install-after-merge.md) covered only that one. This approval covers this one version too.

## Reverse

Switch back to the previous version, which the [workstation installation](../../../scripts/workstation-install/index.mjs) keeps beside the new one.
