---
type: Decision
title: The version with Clear voice and Close-up is installed on the workstation
date: 2026-12-29
state: answered
decides: goals/clear-voice
chose: benjamin
asked: dialog
options:
  - "Yes, when VidBeep is closed"
  - "Not now"
recommended: "Yes, when VidBeep is closed"
answer: "Yes, when VidBeep is closed"
---

## Question

May the version with Clear voice and Close-up be installed on the workstation, so that Benjamin can hear them?

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md) and closed VidBeep a moment later. `main-2f7e32b9` took the place of `main-44702e41`.

## Rationale

Nobody has judged the sound by ear, and that needs the installed player. Like the [approval of the new look](../../desktop-video-player/decisions/2026-12-28-install-new-look.md), this one covers only this version.

## Reverse

The version before it is still beside the new one. The [workstation installation](../../../scripts/workstation-install/index.mjs) wrote down how to go back. No database changed its form. The settings files were copied by hand into the same backup.
