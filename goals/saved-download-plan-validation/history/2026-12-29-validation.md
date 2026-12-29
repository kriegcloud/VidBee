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

## Combined verification

After [recovery feedback](https://github.com/kriegcloud/VidBee/pull/139), [Connections refresh](https://github.com/kriegcloud/VidBee/pull/140), [viewer navigation](https://github.com/kriegcloud/VidBee/pull/141) and [subscription folders](https://github.com/kriegcloud/VidBee/pull/142) landed, the same eight journeys passed again on the unpacked Linux build from `c2c75466a`. Its app.asar SHA-256 was `52a94e036b0d70ea1c3f9f5907d920a859cd4d46d3f08cfbb761126f5996adbd`.

A separate instrumented run of the shared journey held Alice’s last transfer, opened Connections and released the transfer. Across 60 animation frames the top of the dialog stayed at 16 px, the list never emptied and the original canvas stayed mounted. With Close viewer focused, Right selected another image and Left returned to the original. Escape restored focus to the gallery tile. A recovery preview with no candidates explained the result and offered Close without a queue action. A second run recorded 65 frames with the same result. These samples cover two isolated refreshes.

The second run also opened View account and Add subscription. Both showed Alice’s account folder. Opening the dialogs started no downloads. The fixture allowed profile reads only after the View account action. The [subscription folder tests](../../../apps/desktop/test/parties/SubscriptionFolderScreen.spec.mjs) and [queue routing tests](../../../apps/desktop/test/parties/PartyDestinations.spec.mjs) cover inheritance and custom destinations. A saved subscription has no flag for an explicit choice of the exact default Subscriptions directory, so that value follows the inherited route.

The combined workspace suite exposed a duplicate React key when the party detail and mapper were siblings. Distinct keys restored all 110 workspace tests. The download contract census then needed the new source locations of existing calls. Both census tests passed after updating those locations. The census change in `914eefabf` affects tests only.

The bootstrap suite also caught a new settings lookup on ordinary downloads with no saved routes. After the early return was restored in `5f11e978e323b2edf80a69cf7441a4328f041140`, the rebuilt archive `32818291e1ea8cd6c7dc17541a0453c18860b60c0a8267176db3a0c2bb133d04` passed all eight journeys. The instrumented shared run also passed again, including both folder displays, arrow navigation, recovery feedback and 57 frames without any dialog movement or missing results.

The next build included [reused profile files](https://github.com/kriegcloud/VidBee/pull/144) and consistent German recovery prompts. On `6cb62f0de20bea077fb19d8a4e198296d5f39583`, archive `56f35af90cd6fbd8677d61d2f38a389842d1fc279ec1813d53083dd9b22bc4cd` passed all eight journeys and the additional shared-folder run. The graph remained mounted for all 60 sampled frames while the download finished.

### Changing profiles in Add subscription

All eight journeys and the instrumented shared run passed on `eab8efa87fcaad8931a47122b381dca6096cf2d4` (Linux app.asar SHA-256 `2c6e36f79cce86a361a988629ac04223fb5929aed731a4c289ea47193f76e7b5`). In one form, Alice’s **Download folder** matched View account. Changing the URL to an unlinked profile restored **Custom directory** and the general Subscriptions path. Changing it again to Bob showed **Download folder** with Bob’s path. Neither change retained Alice’s folder.

During the transfer, Connections stayed at the same position across 62 frames. No frame lost the list or detached the canvas. Arrow navigation, focus return and the empty recovery preview also passed.

### Integrated Linux package

The shared Linux package built from `0326d45ef24e25336e36493f24dc2783e0083176` had an `app.asar` SHA-256 of `d6a5837866b5e99f2cd0cfd5730c3fed2a4ebd9f6122b187b4670791f5aa3e35`. All eight journeys passed in isolated profiles on this build. They covered two file health scenarios, two download orchestration scenarios and four saved plan scenarios, including review after restart.

A separate instrumented run on the same package confirmed that Right Arrow advanced the viewer, Left Arrow returned to the original file and Escape restored gallery focus. Across 62 frames during a download completion, Connections moved zero pixels, the list stayed visible and the graph remained mounted. The linked and unlinked folder checks and empty recovery preview also passed. These results apply only to this package.

## Source checks

The implementation gate on `246b4fbba` passed the source check, 1,373 Parties tests and 4,416 transport tests before interruption. No final receipt was produced for that run. The optional CodeRabbit review was cancelled.

On `7caa74b3f`, `bun run check` failed because Biome rejected the formatting of `loopback--retry-completed.json` and `transcription--retry.json`. The gate continued into tests. Three groups passed with 40, 1,402 and 181 tests respectively before SIGTERM interrupted the transport stage. This run produced no complete receipt.

The closure PR still requires a fresh `bun run gate` receipt on the repaired, integrated revision. Before merging, post the results of `bun run check`, `bun run test`, `bun run port:check`, `bun run deps:check` and `bun run packets:check` on the PR.

The Parties suites cover delayed verification, recovery after interruption, folder changes, repeated media, unknown historical owners, low space, duplicate queue entries and the 50,000-item candidate, scheduling and summary fixtures. Renderer tests cover focus return, keyboard dismissal, exact shared navigation, review renewal and keeping the selected file page and keyboard focus after reconnect. Agent tests exercise the preview token, approval choices and scoped review identifiers. The locale checker covers 14 languages.

Local checks establish presence for recorded files. They cannot prove playability, content identity or completeness of a provider's remote catalog. These scoped package runs do not cover the extension build or every desktop golden.

## Reproduction

- The [saved plan journeys](../../../scripts/desktop-foundation/packaged-parties-saved-plan.mjs) check the queue before approval, recorded downloader requests, files on disk and visible results. Use the packaged runner with `--orchestration` and `--health`.
- The [plan suite](../../../apps/desktop/test/parties/PartyDownloadPlan.spec.mjs) exercises interrupted verification, lost storage, legacy records, shared approvals, restored files and changed destinations. The [batch suite](../../../apps/desktop/test/parties/PartyDownloadBatches.spec.mjs) covers interruption around admission, bounded dispatch and stale requests. The [candidate suite](../../../apps/desktop/test/parties/PartyDownloadCandidates.spec.mjs) exercises the last item in the large plan.
- The [dialog suite](../../../apps/desktop/test/parties/PartyDownloadsScreen.spec.mjs) checks the controls and focus. The [agent suite](../../../apps/desktop/test/mcp-parties.spec.ts) checks the corresponding operations.
