---
type: Decision
title: Opening a video only plays it, and the player can add it to VidBeep
date: 2026-12-25
state: answered
chose: benjamin
asked: dialog
options:
  - "Only play it"
  - "Play it and add it to VidBeep"
recommended: "Only play it"
answer: "Play it with an option to add it in the player UI."
---

## Question

What should opening a video with VidBeep from the file manager do?

## Answer

Benjamin answered in their own words in the [dialog](../CAPTURE.md). The video plays and nothing else happens. The player has a button that adds the file to the VidBeep library. Transcribe stays a separate action.

## Rationale

The recommendation was to only play and offer Transcribe. Benjamin added the option to put the file in the library. Before this, the same path created a library entry and started a transcription, which can go to a cloud provider. Adding every opened file would fill the library with files that were only watched once.

## Reverse

Call the import from the launch path again. The import itself is unchanged.
