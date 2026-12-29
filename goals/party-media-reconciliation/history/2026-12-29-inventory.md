---
type: History
title: Inventory and recovery pilot
description: Read-only measurements and isolated recovery tests for the party media goal.
---

## What was verified

The Linux inventory completed 69 roots on a UUID-checked removable volume. Every recognized image or video received a digest and dimensions. A repeat scan of the pilot reused every digest. The cross-folder pair was read and hashed again. Local reports and paths stay outside the repository.

The pilot used isolated copies of an existing JPEG pair with two fictional source pages. Preview left both files untouched. Applying the repair preserved the existing second copy and the first image's decoded 16-bit RGB values. Scanning again initially selected the untouched sibling. The corrected selector retained the verified tagged path after reopening the database. Restoring the backup returned the original hash. A damaged backup and a subsequent unrelated image edit both prevented restoration in fixtures.

Comparing the archive with social manifests showed that the desktop had renamed downloaded images to their SHA-256 digest. The manifests still named their original paths. Only records whose measured bytes, media type and embedded post identifier agreed were eligible for the historical preview. Several records had multiple candidates and stayed in review. No live archive writes were made.

## Scope and reproduction

Run `python3 -I -B -m unittest discover -s scripts/party-library/tests` on Linux with ExifTool and ImageMagick. The offline gallery adapter tests in `apps/desktop/test/test_social_media.py` need the pinned gallery-dl, yt-dlp and FFmpeg. They exercise the same-directory rename and a false hash name containing changed bytes.

The inventory is a measurement of files on disk. The desktop map was partial and automatic downloading was enabled at the time of this check. Unknown coverage cannot be counted as missing downloads. Authenticated mapping, live party consolidation, packaged verification and the user-facing review flow remain separate acceptance steps.
