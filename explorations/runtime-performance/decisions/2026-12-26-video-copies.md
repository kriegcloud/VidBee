---
type: Decision
title: Keep the newest 5 GB of converted video copies
date: 2026-12-26
state: answered
chose: benjamin
asked: dialog
options:
  - "Keep the newest 5 GB"
  - "Remove after 30 unused days"
  - "Never delete"
recommended: "Keep the newest 5 GB"
answer: "Keep the newest 5 GB"
---

## Question

VidBeep keeps converted copies of videos its player can't play directly (`html5-preview`, 99 files, 9.5 GB) and never deletes any. May the app remove old copies?

## Answer

Keep the newest 5 GB. Once the folder is over 5 GB, the app deletes the copies that have gone unplayed the longest.

## Rationale

It stops the folder growing. A removed copy is made again from the original at the next playback, so only that playback starts later. Originals live elsewhere and are never touched. The app must record when a copy is played, because file access times are not reliable. It never deletes a copy that is being played or made.

## Reverse

Remove the limit. Deleted copies come back one by one as their videos are played.
