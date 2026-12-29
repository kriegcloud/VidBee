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

## Second verification

A change in inode number on exFAT caused the first visual comparison to skip files. Rechecking the stored digest against the file when only the inode changed allowed the full pilot to finish. No image remained unreadable or undecodable. The comparison is bounded and its candidates are for human review only.

A second read-only pass over all 69 roots rehashed the 1,061 historical matches before accepting the local preview. Four ambiguous observations stayed in review. None of the matched images needed a source field added. The remaining 27,258 files have no confirmed source in those two manifests. They may have other acquisition records or embedded hints. No download count can be inferred from this gap.

The Linux desktop driver was exercised on an isolated folder and profile. It rejected a token from another window and a second use of an already consumed token. A separate fixture verified recovery after reopening the report. The confirmation includes every matched source even when the status display is truncated.
