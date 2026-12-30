---
type: Goal
title: Save plain text transcripts beside local videos
description: Automatically save new results and let people save existing transcripts from the gallery and player.
status: done
from: explorations/desktop-video-player
---

# Save plain text transcripts beside local videos

Benjamin [confirmed the brief](../../explorations/desktop-video-player/decisions/2026-12-29-confirm-transcript-brief.md)
and later authorized the [plan](PLAN.md) with “Go ahead & implement the goal.”

## Objective

Make a readable transcript easy to find in the actual video directory while
keeping the editable record in VidBeep. The [investigation](../../explorations/desktop-video-player/research/08-transcript-location.md)
explains why a previously transcribed video needs its own save action.

## Non-goals

No bulk backfill, continuous sync, extra automatic formats, changes to
download or audio import workflows, or changes to manual Export. See the
[brief](../../explorations/desktop-video-player/BRIEF.md) for reasons and code map.

## Constraints

Use the same desktop writer for both entry points. Resolve and validate the
current source in the main process. Keep the database result independent of
file success. Never overwrite, follow a destination symlink, or silently
redirect output. Test with synthetic videos and isolated storage only.

## Acceptance

See the [verification record](history/2026-12-29-verification.md) for the renderer,
Electron, filesystem and repository checks.

- [x] In the gallery tile menu and player menu, Save .txt beside video saves an existing or corrected transcript in one click. Verify no save dialog, model run or new queue job. Opening the folder, video or transcript creates no file.
- [x] In the gallery, transcribe a selection in different nested folders. Close the gallery while work runs. Each successful result appears beside its own source, including child/clip.v2.mp4 → child/clip.v2.txt. Verify a completed job reused by explicit Transcribe also produces the copy.
- [x] Compare the text with the default Transcript preview for a multi-speaker fixture. Preserve start timestamps and segment breaks without speaker labels. Verify manual Export still offers its other formats.
- [x] In temporary-directory tests run by `bun run test`, verify identical base and numbered copies retain their contents and modification times, even across gaps. Different text takes the first free name from clip.txt, clip (2).txt, clip (3).txt onward. Concurrent saves and symlinks never clobber data or leave partial files.
- [x] On the desktop, verify the saved or reused path and Show in folder. Simulate a missing or replaced source and a read-only folder. Report the destination and failure, preserve the completed database result, and allow a manual retry without writing elsewhere.
- [x] In queue tests run by `bun run test`, cover failed, cancelled, empty and unrelated jobs producing no copy. A single failed save leaves successful siblings intact.
- [x] Record results for `bun run check`, `bun run test`, `bun run deps:check`, `bun run port:check` and `bun run packets:check`. Distinguish renderer proof from native filesystem proof.

## Decisions

- [Automatic saving beside the source](../../explorations/desktop-video-player/decisions/2026-12-29-local-transcript-copy.md)
- [Plain text only](../../explorations/desktop-video-player/decisions/2026-12-29-local-transcript-format.md)
- [Reuse identical copies and number changes](../../explorations/desktop-video-player/decisions/2026-12-29-local-transcript-collisions.md)
- [One-click save for existing results](../../explorations/desktop-video-player/decisions/2026-12-29-save-existing-transcript.md)
