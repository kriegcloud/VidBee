---
type: Decision
title: The follow-up is installed on the workstation while VidBeep is closed
date: 2026-12-28
state: answered
chose: benjamin
asked: dialog
options:
  - "Yes, when VidBeep is closed"
  - "Prepare it, then ask me"
  - "Do not install it"
recommended: "Yes, when VidBeep is closed"
answer: "Yes, when VidBeep is closed"
---

## Question

May the version with the small player changes be installed on the workstation after the merge?

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). It is built and tested beside the installed version, the databases are backed up, and the switch happens only while VidBeep is not running. Nobody closes VidBeep for it. The old version stays available.

## Rationale

The window can only be judged in use, and the changes are part of that. Asking again would add a step without new information. The approval covers this one version.

## Reverse

Switch back to the previous version, which the [workstation installation](../../../scripts/workstation-install/index.mjs) keeps beside the new one.
