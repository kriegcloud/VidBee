---
type: History
title: Saved download plan acceptance
description: Source checks and isolated packaged Linux results for linked posts, shared folders and approved gallery repairs.
---

## Delivery

[PR #138](https://github.com/kriegcloud/VidBee/pull/138) merged implementation `246b4fbba3ee98d4952a58f168dbacb1d104fd81` into main at `f29f1e4e451e079df72dd3d51d30ad663761ed99`. The recorded decisions remain in the [goal](../SPEC.md).

## Packaged desktop

The unpacked Linux build used Node 22.23.4 and UTC. Its app.asar SHA-256 was `69e9138a8522bb546ab6b4804711a8b02846b9494382a53da1462eeb773c28d0`. The [isolated runner](../../../scripts/desktop-foundation/README.md) passed both `--health` journeys and all six `--orchestration` journeys. It ran the packaged renderer, queue, database and filesystem with fictional accounts, disposable profiles and a synthetic downloader. The drive test used a private mount. No live provider, workstation installation or owner profile was involved.

- **Preview and files.** From linked accounts, the previews showed 12 posts and 18 downloads, then one post and 100 downloads. The queue stayed unchanged until approval. A gallery with an unknown total omitted the estimate and later verified two files. The other galleries reported three of three, two of three, and an unavailable drive. The saved-post route reused the map. The unrelated rows and scan stayed unchanged and no automatic repair was requested.
- **Shared batches.** Alice, Bob and Cara chose two independent destinations for five downloads. Each party saw its own counts and chosen locations. With two shared batches visible, both links reached the intended batch. Only the directory offered controls for those batches. Alice kept controls over her own download. The party header showed an active transfer for Alice and no unrelated activity for Cara. Existing sentinel files stayed in place.
- **Repair consent.** Two ten-file galleries with one missing file each started unchecked. Individual and group choices changed the start count without starting work. With both unchecked, one restored file was skipped, one expanded repair was held, and only the unchanged repair transferred. After restart the new preview contained only the held gallery and required explicit consent. The two unapproved galleries stayed incomplete.
- **Interruption.** A missing drive paused admission. In the 128-download backlog, restart admitted no new work until Resume and preserved tasks already in Downloads. The health journeys also passed before and after restart.

## Source checks

The implementation gate on `246b4fbba` passed the source check, 1,373 Parties tests and 4,416 transport tests before interruption. No final receipt was produced for that run. The optional CodeRabbit review was cancelled.

The closure PR carries the complete `bun run gate` receipt on the combined revision, including #139–142 and the viewer guard cleanup. It covers `bun run check`, `bun run test`, `bun run port:check`, `bun run deps:check` and `bun run packets:check`. The package results above were obtained independently.

The Parties suites cover delayed verification, recovery after interruption, folder changes, repeated media, unknown historical owners, low space, duplicate queue entries and the 50,000-item candidate, scheduling and summary fixtures. Renderer tests cover focus return, keyboard dismissal, exact shared navigation, review renewal and keeping the selected file page and keyboard focus after reconnect. Agent tests exercise the preview token, approval choices and scoped review identifiers. The locale checker covers 14 languages.

Local checks establish presence for recorded files. They cannot prove playability, content identity or completeness of a provider's remote catalog. These scoped package runs do not cover the extension build or every desktop golden.

## Reproduction

- The [saved plan journeys](../../../scripts/desktop-foundation/packaged-parties-saved-plan.mjs) check the queue before approval, recorded downloader requests, files on disk and visible results. Use the packaged runner with `--orchestration` and `--health`.
- The [plan suite](../../../apps/desktop/test/parties/PartyDownloadPlan.spec.mjs) exercises interrupted verification, lost storage, legacy records, shared approvals, restored files and changed destinations. The [batch suite](../../../apps/desktop/test/parties/PartyDownloadBatches.spec.mjs) covers interruption around admission, bounded dispatch and stale requests. The [candidate suite](../../../apps/desktop/test/parties/PartyDownloadCandidates.spec.mjs) exercises the last item in the large plan.
- The [dialog suite](../../../apps/desktop/test/parties/PartyDownloadsScreen.spec.mjs) checks the controls and focus. The [agent suite](../../../apps/desktop/test/mcp-parties.spec.ts) checks the corresponding operations.
