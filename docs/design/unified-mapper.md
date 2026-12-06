# Design: one profile-mapper model for every site

Status: draft for the owner. No production code. Nothing here is implemented, tested or
launch-proven; every statement about current behavior cites a line read on `fork/main` at
`531d78c0`.

Path prefixes used below: **D** `packages/downloader-core/src/`, **B** `packages/browser-capture/src/`,
**Q** `packages/task-queue/src/`, **U** `packages/ui/src/`, **M** `apps/desktop/src/main/lib/`,
**R** `apps/desktop/src/renderer/src/`, **S** `apps/desktop/src/shared/`.

## 1. Summary

VidBee has three mapper engines (Instagram via gallery-dl, "social" via `SocialTraversal`, browser
capture for OnlyFans and Fansly). Each one defines its own item shape, dedupe key, state enum,
storage file, pacing, queue, counts, error mapping and dialog. The eight bugs seen this week are the
same four missing concepts showing up in different places:

| Missing concept | Bugs it causes |
| --- | --- |
| A media kind on every mapped item and every task | 1 (images shown as videos) |
| One pacer per site that every network actor goes through | 2 (OnlyFans navigations back to back) |
| An authoritative map separated from transient observations, with a rule for who may write which transition | 3 (one throttled refresh locks every sibling forever) |
| A normalized model: media identity, post occurrences, source coverage, one counts definition, one failure taxonomy | 4, 5, 6, 7, 8 |

**Proposal.** Keep the three engines. Put one shared schema (`ProfileMap.model.ts`) and four
services in front of them:

1. `ProfileMapper`: the per-site contract every engine is adapted to (resolve, inspect, map as a
   stream of observations, refresh one unit, resolve a download).
2. `MapStore`: the only writer of saved maps. It applies observations through a pure transition
   guard: a single-item refresh can upgrade an item but can never downgrade one, and never touches
   siblings.
3. `SitePacer`: per-site admission with one-at-a-time, jittered gap, exponential backoff, a site
   pause on 429/`Retry-After` and slow recovery. It also implements the existing `SourceAdmission`
   interface, so the task scheduler gets pacing without a new seam.
4. `MappingQueue`: PR #25's mapping-job queue, generalized to the browser mappers.

**What changes for the user.**

- Images open in an image view, never in a video player with transcript and AI video tabs.
- OnlyFans and Fansly slow down and pause by themselves when the site says so; a task waiting on a
  pause says "waiting for OnlyFans until 14:05", not "import cookies".
- A spuriously locked item can be retried; retry re-checks the post instead of refusing.
- Reposts: one row per post, one download per media. The dialog shows "1,234 media in 1,363 post
  attachments (129 reposts)".
- The dialog, the home group header and the batch progress bar show the same numbers, and cancelled
  items stay counted.
- Every mapper has the same dialog shell, the same queue and the same status words.
- The home list groups profile, then post, then item.

## 2. Current state

### 2.1 The divergence, per mapper

| | Instagram | Social (X, TikTok, VSCO, Threads, Snapchat, Pinterest, Facebook, Redgifs) | Browser capture (OnlyFans, Fansly) |
| --- | --- | --- | --- |
| Engine | gallery-dl per category, `runGalleryJson` (D `instagram-profile.ts:356`) | `SocialTraversal.map` with an `onItem` callback (D `SocialTraversal.service.ts:23-31`) | Playwright page, response listener (B `BrowserProfiles.layer.ts:379-442`) |
| Item shape | post: `id`, `url`, `assetCount`, `assetIds?`, `downloaded?` (D `Profile.model.ts:23`) | post: `id`, `url`, `author`, `images`, `videos`, `downloaded?` (D `ProfilePersistence.model.ts:24`) | media: `id`, `postId`, `category` photos/videos, `state`, `downloaded` (D `onlyfans-profile.ts:63-69`) |
| Media kind | none; enqueued with `type: "video"` (D `InstagramEnqueue.service.ts:130`) | counts only; enqueued with `type: "video"` (M `DownloadsControl.driver.ts:1345`) | `category`; enqueued as kind `video` or `social-media` (B `BrowserProfiles.layer.ts:732`); OnlyFans `gif` filed as photos (B `onlyfans-profile.ts:93`) |
| Dedupe key | `${category}:${postId}`, so one post in posts and tagged is two items (D `instagram-profile.ts:367`, `:413`) | post id per category; same id in one run summed except for pre-aggregated platforms (D `social-profile-manager.ts:66`, `:189-205`) | media id across the profile; the last post seen wins (B `BrowserProfiles.layer.ts:326-344`) |
| Profile/source state | per category: cancelled, unscanned, ready, empty, auth-required, unavailable (D `Profile.model.ts:5-12`) | per category: unscanned, mapping, partial, complete, auth-required, error (D `ProfilePersistence.model.ts:23`) | one per profile: idle, mapping, partial, complete, auth-required, error, plus one `category` field (D `onlyfans-profile.ts:56`, `:80`) |
| Item state | `downloaded` only | `downloaded` only | available, locked, drm, unsupported (D `onlyfans-profile.ts:55`) |
| Storage | `userData/instagram-profiles/instagram_<sha256(username)>.json` (M `task-queue-host.ts:223`, D `instagram-profile.ts:47`, `:179`) | `userData/social-profiles/<sha256(platform:owner)>.json` (M `social-profile-manager.ts:12`, D `social-profile-manager.ts:85-86`) | `userData/{onlyfans,fansly}-profiles/<keyOf>.json`, one file per chat route or purchased route (M `task-queue-host.ts:173`, `:182`; B `BrowserProfiles.layer.ts:60-68`, `:124`) |
| Who writes the file | scan checkpoints, scan end, and `withMapping` on every read when a completed task matches (D `instagram-profile.ts:216-236`, `:399`, `:467`) | every `onItem`, completion, failure (D `social-profile-manager.ts:204`, `:234`, `:241`) | every feed page, every download refresh, every download success (B `BrowserProfiles.layer.ts:349`, `:913`, `:948`) |
| Pacing | optional `admission.acquire` per category; global 15-minute cooldown after a rate limit (D `instagram-profile.ts:46`, `:323-333`, `:349-350`, `:448-451`) | `SocialAdmission`, whose default layer admits everything (D `social-media-service.ts:258-269`); gallery-dl `--sleep-request 1 --sleep-429 60` (D `gallery-dl-json-run.ts:174-177`) | scroll pause 1.5 s or 4 s (B `BrowserProfiles.layer.ts:550`); refresh retry after 1.5 s (`:902`); queue group cap 1 (`:710`); no inter-task gap |
| Map queue | one FIFO line across accounts (D `instagram-profile.ts:509-545`) | `ProfileBusy` refusal (D `social-profile-manager.ts:169-173`) | one operation per adapter, `ProfileBusy` (B `BrowserProfiles.layer.ts:605-606`) |
| Counts | `sourceCount`/`assetCount` per category, totals summed (D `instagram-profile.ts:465-466`) | `items.length` of the open tab (U `components/ui/social-profile-dialog.tsx:194`) | `items.length` filtered by tab (U `components/ui/onlyfans-profile-dialog.tsx:119-120`, `:237`) |
| Error mapping | `InstagramInspectionErrorCode` by message regex (D `Profile.model.ts:14`; D `instagram-profile.ts:439-442`) | string prefixes `AuthRequired:` and `RateLimited:` (D `social-media-service.ts:375-383`), read back with `Str.includes("AuthRequired")` (D `social-profile-manager.ts:224-232`) | HTTP 401/403 to auth-required, else error, 429 only in message text (B `BrowserProfiles.layer.ts:421-428`); every download failure becomes `auth-required` (B `ProfileExecutor.layer.ts:137`), whose hint is `import-cookies` (Q `classifier/index.ts:40-49`) |
| Dialog | `InstagramProfilePreview`, which redeclares the model types (U `components/ui/instagram-profile-preview.tsx:8-43`) | `SocialProfileDialog`, polls every 1.5 s (U `components/ui/social-profile-dialog.tsx:91`) | `OnlyFansProfileDialog`, polls every 1.5 s (U `components/ui/onlyfans-profile-dialog.tsx:88-90`) |

### 2.2 Shared surfaces that are already bespoke

- **Media kind exists four times and none of them reaches the detail view.** `SocialAssetKind`
  image/video/audio (D `social-media.ts:14`), `PlaylistMediaKind` photo/video/recording
  (D `MediaInfo.model.ts:3`), task option `sourceMediaKind` image/video/mixed (S `types/Desktop.model.ts:237`,
  set in M `DownloadsControl.driver.ts:187-193` and re-derived from collection counts in
  Q `projection/index.ts:152-155`), and the renderer's `SourceMediaKind` audio/video
  (S `source-media-kind.ts:22`), whose classifier returns `video` for anything that is not audio
  (S `source-media-kind.ts:52-66`). The detail contents model only asks the last one
  (R `components/download/DownloadPresentation.model.ts:331-350`). The browser executor writes
  `images: 1, videos: 0` for every `social-media` task (B `ProfileExecutor.layer.ts:79-95`).
- **Task kinds** are a closed `LiteralKit` (Q `Task.model.ts:4-23`) and executors are chosen by kind
  (Q `TaskExecutor.layer.ts:10`, `:20`). `TaskInput.options` is an open
  `Record<string, unknown>` (Q `Task.model.ts:88`), which is where batch metadata already rides
  (D `InstagramEnqueue.service.ts:137-145`).
- **Admission.** `SourceAdmission` is a per-host mutex with no gap and no backoff
  (Q `SourceAdmission.layer.ts:19-38`, `:54-79`). The scheduler takes it with `tryAcquire` per task
  URL (Q `scheduler/Scheduler.layer.ts:105-111`). Its `subscribe` hook already exists for waking
  the scheduler (Q `SourceAdmission.service.ts:7`).
- **Home grouping** recovers the profile from task URLs and titles (U `lib/saved-social-profile-groups.ts:15-31`,
  `:59-97`) and counts the records it finds (R `lib/DownloadList.model.ts:575-622`); the header
  counts `completed` and `error` records (R `components/download/PlaylistDownloadGroup.tsx:58-59`).
  Social downloads get a fresh `batchId` per click (M `DownloadsControl.driver.ts:1333`), so one
  profile becomes several groups.
- **Subscriptions** re-map social profiles through `mapAndWait` (M `profile-subscriptions.ts:138`),
  so the social store is also a subscription input.
- **The Instagram file is an interface to vendored Python.** Its path is passed to the custom
  extractor as `vidbee-known-profile` (D `instagram-profile.ts:341-343`). Vendored Python is out of
  scope for the port (PLAN A9), so that file's format cannot change underneath it.
- **PR #25** (`feat/mapping-queue`, three commits) adds `MappingJob` with
  `mapper: instagram | social` (`D MappingJob.model.ts` on that branch, lines 5-25),
  `listMappingJobs`/`cancelMappingJob` (`downloader-core-legacy/src/mapping-jobs.ts`), the
  `Downloads.ListMappingJobs`/`CancelMappingJob` RPCs and a PLAN amendment admitting both to the
  frozen IPC surface. OnlyFans and Fansly are not in it.

### 2.3 How each observed bug arises

| # | Mechanism |
| --- | --- |
| 1 | Kind is lost at enqueue (table above), then the detail view classifies by type/extension and falls back to video. |
| 2 | OnlyFans tasks share group cap 1 and the onlyfans.com host mutex; when one finishes the next is admitted immediately, and each task performs a page navigation (B `BrowserProfiles.layer.ts:882`). |
| 3 | `download` re-reads the post and calls `collect(profile, payload)` (B `BrowserProfiles.layer.ts:913`), which rewrites the state of every item in that payload and saves. `onlyFansItems` marks an item `locked` whenever the payload has no media URL and no DRM block (B `onlyfans-profile.ts:94-101`), which is what a throttled or degraded response looks like. The next attempt refuses any item not `available` (B `BrowserProfiles.layer.ts:849-852`). Nothing can upgrade it except a full re-map. |
| 4 | Items keyed by media id; the post id is overwritten by the last occurrence (B `BrowserProfiles.layer.ts:337-344`). |
| 5 | Each surface counts a different set. The OnlyFans dialog labels a mapped `media` map as unscanned when the open tab is `photos` (U `components/ui/onlyfans-profile-dialog.tsx:224-233`). The home header shows completed of total and counts active and error records (R `components/download/PlaylistDownloadGroup.tsx:58-61`); cancelled records are in the total and in no bucket. |
| 6 | Browser items are media rows with a `postId` string and no post entity; the home list has no post level. |
| 7 | PR #25 covers two families; the browser layer keeps its own single `active` slot. |
| 8 | Stringly errors (2.1 table) and a hard-coded `auth-required` in the browser executor. |

## 3. Data model

All schemas live in one new module, `D ProfileMap.model.ts`, next to the engines (PLAN D21). Style
follows the repo: `LiteralKit` from `@vidbee/schema/LiteralKit` (`packages/schema/package.json`
exports `./LiteralKit`, defined in `packages/schema/src/LiteralKit/LiteralKit.schema.ts:383`),
`S.Class<Self, { readonly brand: unique symbol }>(identifier)(fields)` as in
`packages/db/src/Subscriptions.model.ts:6`, `S.TaggedError` as in `B Capture.errors.ts:3-5`, and
`S.brand` as in `packages/identity/src/Identity.model.ts:33`.

Code blocks are grouped by topic, not in declaration order (3.2 uses classes defined in 3.3 and 3.8).
Two conventions differ from the global rules and were checked against the installed Effect 4.1.4:

- `Base.extend<Self>(identifier)(fields)` takes an identifier string in 4.1.4
  (`node_modules/effect/dist/Schema.d.ts:11757`); `extend<Self>()` with no argument does not
  type-check.
- No file in `packages/*/src` uses `declare namespace X { type Encoded }` yet. It is used here for
  the persisted snapshot only, where the encoded JSON shape matters to migration.

### 3.1 Identity and kind

```ts
import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as S from "effect/Schema";

const $Id = (name: string) => `@vidbee/downloader-core/ProfileMap/${name}`;
const Counter = S.Finite.check(S.isInt(), S.isGreaterThanOrEqualTo(0));
const Millis = S.Finite.check(S.isInt(), S.isGreaterThanOrEqualTo(0));

/** Every site a mapper exists for; superset of MappedProfilePlatform (D ProfilePersistence.model.ts:12). */
export const SiteId = LiteralKit(["instagram", "x", "tiktok", "redgifs", "facebook", "vsco",
  "threads", "pinterest", "snapchat", "onlyfans", "fansly"]);
export type SiteId = typeof SiteId.Type;

/** What the file is. One definition; PlaylistMediaKind, SocialAssetKind and sourceMediaKind derive from it. */
export const MediaKind = LiteralKit(["image", "video", "audio"]);
export type MediaKind = typeof MediaKind.Type;

/** Where the kind came from. A file observation outranks the site's claim. */
export const KindSource = LiteralKit(["site", "file", "inferred"]);

/** `onlyfans:creator`, `onlyfans:chat:123`, `instagram:someone`. Lower-cased owner. */
export const ProfileKey = S.String.check(S.isPattern(/^[a-z]+:[^\s:]+(?::[^\s]+)?$/)).pipe(S.brand("ProfileKey"));
/** A tab or feed inside a profile: `posts`, `media`, `tagged`, `chat:gallery`, `purchased:all`. */
export const SourceId = S.String.check(S.isPattern(/^[a-z0-9:_-]{1,64}$/)).pipe(S.brand("SourceId"));
/** `onlyfans:post:987`, `instagram:post:Cx12ab`. Site-scoped, never category-scoped. */
export const PostKey = S.String.check(S.isPattern(/^[a-z]+:post:[^\s]+$/)).pipe(S.brand("PostKey"));
/** `onlyfans:media:555`. Only for sites that expose a stable media id. */
export const MediaKey = S.String.check(S.isPattern(/^[a-z]+:media:[^\s]+$/)).pipe(S.brand("MediaKey"));
export type ProfileKey = typeof ProfileKey.Type;
export type SourceId = typeof SourceId.Type;
export type PostKey = typeof PostKey.Type;
export type MediaKey = typeof MediaKey.Type;
```

Instagram's `${category}:${postId}` ids become `instagram:post:<shortcode>` plus a source list;
social ids become `<site>:post:<id>`; browser items become a `MediaKey` and a `PostKey`.

### 3.2 Posts, media and units

The primary key question has no single answer, because the engines see different things: browser
capture sees media ids; gallery-dl and the social traversals see posts with counts. The model keeps
both and normalizes them.

```ts
export class AssetCounts extends S.Class<AssetCounts, { readonly brand: unique symbol }>($Id("AssetCounts"))(
  { image: Counter, video: Counter, audio: Counter }
) {}

/** One post as it occurs on the profile. A repost is a post whose author is not the profile owner. */
export class PostRef extends S.Class<PostRef, { readonly brand: unique symbol }>($Id("PostRef"))({
  key: PostKey, url: S.String, author: S.optional(S.String), publishedAt: S.optional(Millis), firstSeenAt: Millis,
  sources: S.NonEmptyArray(SourceId), // tabs it appeared in; replaces Instagram's category-prefixed duplicates
}) {}

/** `media`: ordered attachments when the site exposes media ids, empty for post-level mappers.
 *  `expected`: what the site reported; for post-level mappers the only count. */
export class MappedPost extends S.Class<MappedPost, { readonly brand: unique symbol }>($Id("MappedPost"))(
  { ref: PostRef, media: S.Array(MediaKey), expected: AssetCounts }
) {}

/** One media file, however many posts it appears in. */
export class MappedMedia extends S.Class<MappedMedia, { readonly brand: unique symbol }>($Id("MappedMedia"))({
  key: MediaKey,
  kind: MediaKind,
  kindSource: KindSource,
  /** Every post this media occurs in, in first-seen order. Never empty. */
  occurrences: S.NonEmptyArray(PostKey),
  /** The post the item links to and is grouped under (rule in 3.4). */
  canonicalPost: PostKey,
  availability: Availability,
  /** Last non-authoritative observation, shown but never used as the gate (3.3). */
  overlay: S.optional(AvailabilityOverlay),
  downloaded: S.optional(DownloadMark),
}) {}

/** What one download task fetches: a media file, or a whole post when media ids are unknown. */
export const UnitRef = S.Union([
  S.TaggedStruct("Media", { profile: ProfileKey, key: MediaKey }),
  S.TaggedStruct("Post", { profile: ProfileKey, key: PostKey }),
]);
export type UnitRef = typeof UnitRef.Type;
```

`MappedPost.expected` and `MappedMedia.kind` together answer "is this an image": for media units the
kind is known; for post units the post is image-only, video-only or mixed by its counts. The
`mixed` value of today's `sourceMediaKind` stays a property of a post, not of a file.

### 3.3 Availability and who may write it

```ts
export const AvailabilityState = LiteralKit(["unknown", "available", "locked", "drm", "unsupported", "gone"]);
export type AvailabilityState = typeof AvailabilityState.Type;

/** Who produced an observation. Order is authority for downgrades, not for upgrades. */
export const Observer = LiteralKit(["full-map", "item-refresh", "download-result", "legacy-import"]);
export type Observer = typeof Observer.Type;

/** Classified per response before any item in it is believed. */
export const ResponseHealth = LiteralKit(["healthy", "throttled", "auth-lost", "server-error", "degraded"]);
export type ResponseHealth = typeof ResponseHealth.Type;

export class Availability extends S.Class<Availability, { readonly brand: unique symbol }>($Id("Availability"))(
  { state: AvailabilityState, observer: Observer, observedAt: Millis }
) {}
export class AvailabilityOverlay extends S.Class<AvailabilityOverlay, { readonly brand: unique symbol }>(
  $Id("AvailabilityOverlay")
)({ claimed: AvailabilityState, observer: Observer, health: ResponseHealth, observedAt: Millis }) {}

/** `fileKind` is what was actually written; it promotes MappedMedia.kind to kindSource "file". */
export class DownloadMark extends S.Class<DownloadMark, { readonly brand: unique symbol }>($Id("DownloadMark"))(
  { at: Millis, taskId: S.String, fileKind: MediaKind }
) {}
```

A response is `degraded` when it is HTTP 200 but would downgrade more than a threshold of items
that are currently `available` (proposal: more than 3, or every media item in the payload). A
throttled CDN or API typically strips signed URLs in bulk; a real paywall change rarely flips a
whole page at once. Degraded responses feed the pacer as throttling (4.3).

**Transition table.** Rows are the stored state, columns the observer and its scope. Each cell is
`apply`, `overlay` (store as `AvailabilityOverlay`, keep `availability`), or `reject` (log only).
Every observer requires `health = healthy` to apply anything except an upgrade to `available`,
which any health may apply because a signed URL in hand is proof.

| Stored state → claimed | full-map (healthy page) | item-refresh, target unit | item-refresh, sibling in same payload | download-result |
| --- | --- | --- | --- | --- |
| unknown → available | apply | apply | apply | apply on success |
| unknown → locked/drm/unsupported | apply | apply | overlay | reject |
| available → locked/drm/unsupported | apply unless page is degraded | overlay | reject | reject |
| locked/drm/unsupported → available | apply | apply | apply | apply on success |
| locked ↔ drm ↔ unsupported | apply | overlay | reject | reject |
| any → gone | apply only when the source finished `complete` and the item was absent | overlay (404 on target) | reject | overlay (404) |
| stored by `legacy-import` → anything | apply | apply | apply | apply on success |

`downloaded` is orthogonal. Only `download-result` sets it. It is cleared only when a full map
shows the media identity changed (the rule Instagram already applies with `assetIds`,
D `instagram-profile.ts:116-137`).

**Download gate.** A unit may be enqueued and attempted unless its availability is `locked`,
`drm` or `gone` from a `full-map` observation newer than a freshness window (proposal 24 h).
Anything else is attempted and re-checked by `refresh`. This is the change that makes bug 3's
"refused forever" impossible: an item locked by a refresh, by legacy data, or by a stale map is
always retryable.

### 3.4 Repost resolution

When the store sees media `M` in post `P` and `M` already exists:

1. Append `P` to `occurrences` if absent.
2. Re-pick `canonicalPost` among `occurrences`: posts authored by the profile owner first, then the
   earliest `publishedAt`, then the earliest `firstSeenAt`. The choice is stable: it changes only
   when an earlier qualifying occurrence appears.
3. Merge `kind` (a `file` kind wins over `site`), and availability by the transition table with the
   new post's observer.

Downloads key on `MediaKey`, so a repost is downloaded once; the post list still shows every post.

### 3.5 Coverage, snapshot and profile

```ts
export const CoverageState = LiteralKit(["unmapped", "mapping", "partial", "complete", "failed"]);

/** Static per site: which sources exist and which UI views each one covers. */
/** `covers`: views answered by this source, e.g. OnlyFans `media` covers `all`, `photos`, `videos`. */
export class SourceSpec extends S.Class<SourceSpec, { readonly brand: unique symbol }>($Id("SourceSpec"))(
  { id: SourceId, labelKey: S.String, requiresSession: S.Boolean, covers: S.NonEmptyArray(S.String) }
) {}

export class SourceCoverage extends S.Class<SourceCoverage, { readonly brand: unique symbol }>($Id("SourceCoverage"))({
  source: SourceId, state: CoverageState, mappedAt: S.optional(Millis),
  cursor: S.optional(S.String), lastFailure: S.optional(MapperFailureRecord),
}) {}

export class ProfileHeader extends S.Class<ProfileHeader, { readonly brand: unique symbol }>($Id("ProfileHeader"))({
  key: ProfileKey, site: SiteId, owner: S.String, profileUrl: S.String,
  displayName: S.optional(S.String), avatarUrl: S.optional(S.String),
  /** OnlyFans chat and purchased maps resolve to their creator for grouping (B BrowserProfiles.layer.ts:196-219). */
  groupUnder: S.optional(ProfileKey),
}) {}

export class MapSnapshot extends ProfileHeader.extend<MapSnapshot>($Id("MapSnapshot"))({
  version: S.Literal(2), coverage: S.Array(SourceCoverage),
  posts: S.Array(MappedPost), media: S.Array(MappedMedia), updatedAt: Millis,
}) {}
export declare namespace MapSnapshot {
  /** The JSON written to `<store>/<file>.map.json` (section 7.1). */
  export type Encoded = typeof MapSnapshot.Encoded;
}
```

A tab shows "not mapped" only when **no** source covering that view has `mappedAt`. That removes
bug 5's label mismatch by construction.

### 3.6 One counts definition

```ts
export const UnitKind = LiteralKit(["media", "post"]);

export class ProfileCounts extends S.Class<ProfileCounts, { readonly brand: unique symbol }>($Id("ProfileCounts"))({
  unitKind: UnitKind,
  posts: Counter,
  /** Post attachments as the site counts them. occurrences >= units when units are media. */
  occurrences: Counter,
  units: Counter,
  byKind: AssetCounts,
  availability: S.Struct({ available: Counter, unknown: Counter, locked: Counter, drm: Counter, unsupported: Counter, gone: Counter }),
  /** Over the units that may be downloaded (available + unknown). Cancelled is a state, not an absence. */
  progress: S.Struct({ notQueued: Counter, queued: Counter, active: Counter, waiting: Counter, done: Counter, failed: Counter, cancelled: Counter }),
}) {}
```

Invariants, enforced by a filter on the class and by property tests:

- `sum(availability) = units`
- `sum(progress) = availability.available + availability.unknown`
- `byKind.image + byKind.video + byKind.audio = units` for media units; for post units it is the
  sum of `expected`
- `units <= occurrences` for media units

One pure function computes it: `computeCounts(snapshot, view, tasks: ReadonlyArray<UnitTaskStatus>)`.
The dialog, the home group header and the batch progress bar all call it; none of them counts
records. `waiting` is the new bucket for tasks held by a site pause.

### 3.7 Mapping jobs

```ts
export const MappingJobState = LiteralKit(["queued", "running", "done", "failed", "cancelled"]);
export const MappingJobMapper = LiteralKit(["instagram", "social", "browser"]);

/** PR #25's MappingJob, widened: browser mapper, terminal states kept briefly, progress counts. */
export class MappingJob extends S.Class<MappingJob, { readonly brand: unique symbol }>($Id("MappingJob"))({
  id: S.String, mapper: MappingJobMapper, site: SiteId, profile: ProfileKey, profileUrl: S.String,
  source: SourceId, state: MappingJobState, enqueuedAt: Millis,
  startedAt: S.optional(Millis), finishedAt: S.optional(Millis),
  seen: S.Struct({ posts: Counter, media: Counter }),
  failure: S.optional(MapperFailureRecord),
}) {}
```

PR #25's struct (`mapper: instagram | social`, `state: queued | running`) decodes into this one
unchanged because every new field is optional or a widened literal. The `ListMappingJobs` RPC
result schema does change, so the widening rides PR #25's amendment only if it lands before that
PR merges; otherwise it needs its own amendment row (section 7.3).

### 3.8 Failures

```ts
export const FailureCategory = LiteralKit([
  "rate-limited", "auth-required", "not-mapped", "locked", "drm",
  "not-found", "network", "engine-missing", "site-changed", "cancelled", "unknown",
]);
export type FailureCategory = typeof FailureCategory.Type;

const failureFields = { site: SiteId, operation: S.String, legacyMessage: S.String, cause: S.optional(S.Defect()) };

export class MapperRateLimited extends S.TaggedError<MapperRateLimited, { readonly brand: unique symbol }>(
  "@vidbee/downloader-core/MapperRateLimited"
)("MapperRateLimited", { ...failureFields, retryAfterMs: S.optional(Millis) }) {}
// Same pattern, one class each (extra fields after failureFields):
//   MapperAuthRequired    { session: LiteralKit(["dedicated-browser", "cookies"]) }
//   MapperNotMapped       { unit: UnitRef }
//   MapperUnitUnavailable { unit: UnitRef, state: AvailabilityState }
//   MapperSiteChanged     { observedPaths: S.Array(S.String) }  // B BrowserProfiles.layer.ts:558-562 already collects these
//   MapperEngineFailure   { category: FailureCategory }

export type MapperFailure = MapperRateLimited | MapperAuthRequired | MapperNotMapped
  | MapperUnitUnavailable | MapperSiteChanged | MapperEngineFailure;

/** Persisted form for coverage and job rows (errors are not stored as classes). */
export class MapperFailureRecord extends S.Class<MapperFailureRecord, { readonly brand: unique symbol }>(
  $Id("MapperFailureRecord")
)({ category: FailureCategory, messageKey: S.String, at: Millis, retryAfter: S.optional(Millis) }) {}
```

`legacyMessage` stays on every error for facade parity (PLAN A6). One table maps a category to the
task queue's existing `ClassifiedError` (Q `Task.model.ts:162-170`) and to the UI:

| FailureCategory | Task `ErrorCategory` | `uiActionHints` | Retryable |
| --- | --- | --- | --- |
| rate-limited | `http-429`, `suggestedRetryAfterMs` = pacer pause end | `retry-later` | yes |
| auth-required (dedicated browser) | `auth-required` | `open-browser` (new hint) | no |
| auth-required (cookies) | `auth-required` | `import-cookies` | no |
| not-mapped | `not-found` | `remap` (new hint) | no |
| locked / drm | `not-found` | `recheck` (new hint) / none | no |
| site-changed | `unknown` | `report-bug` | no |
| network | `network-transient` | `retry` | yes |
| engine-missing | `binary-missing` | `report-bug` | no |

This keeps `ErrorCategory` closed (the classifier says its order is normative,
Q `classifier/index.ts:22-30`) and adds three hint strings plus their i18n keys.

## 4. Service contracts

Every Effect API below was checked against `node_modules/effect/dist/*.d.ts` of the installed
`effect@4.1.4` or against existing use in this repo; table 4.6 lists them. Contracts follow the repo
pattern `class X extends Context.Service<X, Shape>()("key") {}` (D `social-profile-manager.ts:51-53`).

### 4.1 `ProfileMapper` (per site) and the registry

```ts
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect"; import type * as Option from "effect/Option";
import type * as Scope from "effect/Scope"; import type * as Stream from "effect/Stream";

export class SourceRef extends S.Class<SourceRef, { readonly brand: unique symbol }>($Id("SourceRef"))(
  { profile: ProfileKey, source: SourceId, url: S.String }
) {}

/** One thing a mapper learned. Signed URLs never enter observations; adapters keep them in memory as today (B BrowserProfiles.layer.ts:87). */
export const MapObservation = S.Union([
  S.TaggedStruct("PostSeen", {
    post: PostRef,
    expected: AssetCounts,
    media: S.Array(S.Struct({ key: MediaKey, kind: MediaKind, claimed: AvailabilityState })),
  }),
  S.TaggedStruct("PageHealth", { health: ResponseHealth, status: S.optional(Counter), retryAfterMs: S.optional(Millis) }),
  S.TaggedStruct("CoverageMoved", { source: SourceId, state: CoverageState, cursor: S.optional(S.String) }),
  S.TaggedStruct("HeaderSeen", { header: ProfileHeader }),
]);
export type MapObservation = typeof MapObservation.Type;

export interface MapRunOptions {
  readonly incremental: boolean;
  /** Units already stored; lets incremental runs stop early (D social-profile-manager.ts:206). */
  readonly knownPosts: ReadonlyArray<PostKey>;
}

/** `route` picks one of the existing executors; none is replaced. */
export class DownloadPlan extends S.Class<DownloadPlan, { readonly brand: unique symbol }>($Id("DownloadPlan"))({
  unit: UnitRef, kind: MediaKind, url: S.String, outputName: S.String,
  route: LiteralKit(["browser-transfer", "gallery-dl", "yt-dlp"]),
}) {}

export interface ProfileMapperShape {
  readonly site: SiteId;
  readonly catalog: ReadonlyArray<SourceSpec>;
  readonly resolve: (url: string) => Effect.Effect<SourceRef, MapperFailure>;
  readonly inspect: (ref: SourceRef) => Effect.Effect<ProfileHeader, MapperFailure>;
  /** Pull-based: the consumer's pace is the mapper's pace; every page fetch takes a SitePacer permit. */
  readonly map: (ref: SourceRef, options: MapRunOptions) => Stream.Stream<MapObservation, MapperFailure, Scope.Scope>;
  /** Re-reads one unit; returns every observation the response carried, siblings included, tagged by the store. */
  readonly refresh: (unit: UnitRef) => Effect.Effect<ReadonlyArray<MapObservation>, MapperFailure>;
  readonly resolveDownload: (unit: UnitRef) => Effect.Effect<DownloadPlan, MapperFailure>;
}

export class ProfileMappers extends Context.Service<
  ProfileMappers,
  {
    readonly forUrl: (url: string) => Effect.Effect<ProfileMapperShape, MapperFailure>;
    readonly forSite: (site: SiteId) => Effect.Effect<ProfileMapperShape, MapperFailure>;
    readonly sites: ReadonlyArray<SiteId>;
  }
>()("@vidbee/downloader-core/ProfileMappers.service/ProfileMappers") {}
```

A registry rather than one `ProfileMapper` service because one tag holds one implementation and the
app runs eleven. The three adapters, each a thin layer over an engine that stays where it is:

| Adapter | Wraps | `map` stream built from | `refresh` |
| --- | --- | --- | --- |
| `InstagramMapper` | `InstagramProfileInspector` scan and its checkpoint callback (D `instagram-profile.ts:362-400`) | checkpoint items → `PostSeen` | re-scan one post URL through gallery-dl |
| `SocialMapper` (8 sites) | `SocialTraversal.map` and `onItem` (D `SocialTraversal.service.ts:26-29`) | `onItem` → `PostSeen` with counts, result → `CoverageMoved` | not supported (post units are fetched whole) |
| `BrowserMapper` (2 sites) | the response handler and `adapter.items` (B `BrowserProfiles.layer.ts:379-442`, B `onlyfans-profile.ts:37-109`) | each feed response → `PageHealth` then `PostSeen` per post | the current refresh navigation (B `BrowserProfiles.layer.ts:859-903`) |

The callback engines become streams with `Stream.callback` (`Stream.d.ts:595`), offering into the
provided queue. That the engines' synchronous callbacks can offer without losing backpressure is
**unverified**; the Instagram checkpoint is an Effect (`Effect.fn` at D `instagram-profile.ts:362`)
and the social `onItem` returns an Effect, so both can `Queue.offer` and wait, but this has not been
prototyped.

### 4.2 `MapStore`

```ts
/** For item-refresh, `target` is the unit asked for; every other unit in the batch is a sibling. */
export class ObservationBatch extends S.Class<ObservationBatch, { readonly brand: unique symbol }>($Id("ObservationBatch"))({
  profile: ProfileKey, observer: Observer, target: S.optional(UnitRef),
  observations: S.Array(MapObservation), at: Millis,
}) {}

export class RejectedTransition extends S.Class<RejectedTransition, { readonly brand: unique symbol }>($Id("RejectedTransition"))(
  { key: MediaKey, from: AvailabilityState, claimed: AvailabilityState, observer: Observer, reason: S.String }
) {}

export class MapStoreFailure extends S.TaggedError<MapStoreFailure, { readonly brand: unique symbol }>(
  "@vidbee/downloader-core/MapStoreFailure"
)("MapStoreFailure", { operation: S.String, legacyMessage: S.String, cause: S.optional(S.Defect()) }) {}

/** What the dialogs and the home list read: one definition of counts, computed in main. */
export class MapView extends S.Class<MapView, { readonly brand: unique symbol }>($Id("MapView"))({
  snapshot: MapSnapshot,
  counts: S.Array(S.Struct({ view: S.String, counts: ProfileCounts })),
  tasks: S.Array(S.Struct({ unit: UnitRef, taskIds: S.Array(S.String) })),
  jobs: S.Array(MappingJob),
}) {}

export class MapStore extends Context.Service<
  MapStore,
  {
    readonly get: (profile: ProfileKey) => Effect.Effect<Option.Option<MapSnapshot>, MapStoreFailure>;
    readonly list: Effect.Effect<ReadonlyArray<ProfileHeader>, MapStoreFailure>;
    /** The only write path. Serialized per profile; applies `decideTransition` to every claim. */
    readonly commit: (
      batch: ObservationBatch
    ) => Effect.Effect<{ readonly applied: number; readonly rejected: ReadonlyArray<RejectedTransition> }, MapStoreFailure>;
    readonly markDownloaded: (unit: UnitRef, mark: DownloadMark) => Effect.Effect<void, MapStoreFailure>;
    readonly changes: (profile: ProfileKey) => Stream.Stream<MapSnapshot>;
  }
>()("@vidbee/downloader-core/MapStore.service/MapStore") {}

/** Pure; the whole of section 3.3. Property-tested over every (state, observer, scope, health). */
export declare const decideTransition: (input: {
  readonly stored: Availability; readonly claimed: AvailabilityState; readonly observer: Observer;
  readonly scope: "target" | "sibling" | "page"; readonly health: ResponseHealth;
  readonly freshMapWindowMs: number; readonly now: number;
}) => { readonly _tag: "Apply" } | { readonly _tag: "Overlay" } | { readonly _tag: "Reject"; readonly reason: string };
```

Implementation notes: per-profile serialization with `Semaphore.make(1)` and
`Semaphore.withPermits` (`Semaphore.d.ts:253`, `:344`); `changes` from a `SubscriptionRef`
(`SubscriptionRef.d.ts:93`, `:134`) so the dialogs stop polling every 1.5 s. Writes are the
existing atomic temp-file-and-rename (D `social-profile-manager.ts:96-97`). Rejected transitions
are logged through Effect's `Logger` (PLAN D33) and the last 200 kept in memory for the dialog's
"details" disclosure.

### 4.3 `SitePacer`

```ts
/** `concurrency` is 1 everywhere for now; `recoverAfter` = consecutive OK outcomes per backoff step down;
 *  `galleryDlSleepRequestS` feeds gallery-dl's --sleep-request so one policy drives both layers. */
export class SitePolicy extends S.Class<SitePolicy, { readonly brand: unique symbol }>($Id("SitePolicy"))({
  site: SiteId, concurrency: S.Literal(1), minGapMs: Millis,
  jitterRatio: S.Finite.check(S.isGreaterThanOrEqualTo(0), S.isLessThanOrEqualTo(1)),
  backoffBaseMs: Millis, backoffMaxMs: Millis, recoverAfter: Counter,
  galleryDlSleepRequestS: S.optional(S.Finite),
}) {}

export const PacePurpose = LiteralKit(["map-page", "refresh", "media-transfer", "task-start"]);
export const PaceOutcome = S.Union([
  S.TaggedStruct("Ok", {}),
  S.TaggedStruct("Throttled", { retryAfterMs: S.optional(Millis) }),
  S.TaggedStruct("Failed", {}),
]);

export class SitePaceState extends S.Class<SitePaceState, { readonly brand: unique symbol }>($Id("SitePaceState"))({
  site: SiteId, level: Counter, nextAllowedAt: Millis, waiting: Counter,
  pausedUntil: S.optional(Millis), holder: S.optional(PacePurpose),
}) {}

export interface Permit {
  readonly site: SiteId;
  readonly purpose: typeof PacePurpose.Type;
  readonly report: (outcome: typeof PaceOutcome.Type) => Effect.Effect<void>;
}

export class SitePacer extends Context.Service<
  SitePacer,
  {
    /** Waits for the site slot, the gap and any pause; released when the scope closes. */
    readonly permit: (site: SiteId, purpose: typeof PacePurpose.Type) => Effect.Effect<Permit, never, Scope.Scope>;
    readonly state: (site: SiteId) => Effect.Effect<SitePaceState>;
    readonly changes: Stream.Stream<SitePaceState>;
    /** The scheduler-facing view: same shape as SourceAdmission (Q SourceAdmission.service.ts:5-9). */
    readonly admission: import("@vidbee/task-queue/SourceAdmission.service").AdmissionState;
  }
>()("@vidbee/downloader-core/SitePacer.service/SitePacer") {}
```

Algorithm, per site:

- `gap(level) = min(backoffMaxMs, max(minGapMs, backoffBaseMs * 2^(level-1)))` for `level > 0`,
  `minGapMs` at level 0; each wait is multiplied by a uniform factor in `[1 - jitter, 1 + jitter]`.
- `Throttled` (HTTP 429, a `degraded` page, or an explicit site message): `level += 1`,
  `pausedUntil = now + max(retryAfterMs ?? 0, gap(level))`, reset the success streak.
- `Ok`: streak += 1; when `streak = recoverAfter`, `level -= 1` and the streak resets. Recovery is
  one level per `recoverAfter` successes, so a site that throttled at level 3 needs three clean
  streaks to return to `minGapMs`.
- `admission.tryAcquire(url)` returns `none` while the slot is held, the gap has not elapsed or the
  site is paused; when that condition ends the pacer runs the `subscribe` listeners, which the
  scheduler already uses to retry (Q `SourceAdmission.layer.ts:66-76`). Hosts not mapped to a
  `SiteId` keep today's plain mutex.

Starting policies (owner decision 5, option (a), decided 2026-12-06):

| Site | `minGapMs` | jitter | backoff base → max | `recoverAfter` |
| --- | --- | --- | --- | --- |
| onlyfans, fansly | 4 000 | 0.3 | 60 s → 15 min | 20 |
| instagram | 2 000 | 0.3 | 5 min → 15 min (today's cooldown, D `instagram-profile.ts:46`) | 10 |
| gallery-dl sites | 1 000 (= today's `--sleep-request 1`) | 0.2 | 60 s → 10 min | 10 |

### 4.4 `MappingQueue`

```ts
export class MapRequest extends S.Class<MapRequest, { readonly brand: unique symbol }>($Id("MapRequest"))(
  { url: S.String, source: SourceId, incremental: S.Boolean }
) {}

export class MappingQueue extends Context.Service<
  MappingQueue,
  {
    /** Joins a queued or running job for the same (profile, source), as PR #25 decided. */
    readonly submit: (request: MapRequest) => Effect.Effect<MappingJob, MapperFailure>;
    readonly cancel: (id: string) => Effect.Effect<boolean>;
    readonly list: Effect.Effect<ReadonlyArray<MappingJob>>;
    readonly changes: Stream.Stream<ReadonlyArray<MappingJob>>;
  }
>()("@vidbee/downloader-core/MappingQueue.service/MappingQueue") {}
```

Lanes: jobs for one profile run in order (they share a file). Jobs are also serialized per site for
the browser mappers, which share one Playwright page (B `BrowserProfiles.layer.ts:88-89`), and for
Instagram, which keeps PR #25's single line. Other sites interleave page by page under the
`SitePacer`. A running job is
`mapper.map(ref, opts)` piped through `Stream.runForEach` (`Stream.d.ts:15953`) into
`MapStore.commit` with observer `full-map`. Terminal jobs stay listed for 10 minutes so the home
view never loses a count while the user looks.

### 4.5 How the task queue consumes it

No new `TaskKind`. Enqueue writes one more option and keeps the existing ones for unported readers:

```ts
/** Rides TaskInput.options (Q Task.model.ts:88); no task schema or DB change. */
export class MapTaskRef extends S.Class<MapTaskRef, { readonly brand: unique symbol }>($Id("MapTaskRef"))({
  unit: UnitRef, kind: MediaKind, canonicalPost: PostKey, occurrenceCount: Counter,
  expected: S.optional(AssetCounts), // post units only: how mixed the post is
}) {}
```

| Existing field | Derived from `MapTaskRef.kind` |
| --- | --- |
| `options.type` | `audio` for audio, else `video` (legacy executors read it) |
| `options.sourceMediaKind` | `image`, `video`, or `mixed` for post units with both counts |
| `options.mediaKind` (`PlaylistMediaKind`) | `photo`, `video`; `recording` untouched |
| task `kind` | unchanged per engine (`instagram-profile-category`, `social-media`, `video`) |

The executor reports the file kind back through `MapStore.markDownloaded`, and the browser executor
stops hard-coding `images: 1` (B `ProfileExecutor.layer.ts:83-86`). Failure classification goes
through 3.8 instead of `virtualError("auth-required", …)` (B `ProfileExecutor.layer.ts:137`). A
`MapperRateLimited` becomes a `retry-scheduled` task with `nextRetryAt` = the pacer's
`pausedUntil`, shown as `waiting` in `ProfileCounts`.

### 4.6 Effect APIs used, and where they were checked

| API | Checked at |
| --- | --- |
| `Context.Service<Self, Shape>()(key)` | repo, D `social-profile-manager.ts:51` |
| `S.Class<Self, Brand>(id)(fields)` | repo, `packages/db/src/Subscriptions.model.ts:6`; `Schema.d.ts:11840` |
| `Base.extend<Self>(id)(fields)` | `Schema.d.ts:11757` (identifier argument required) |
| `S.TaggedError<Self, Brand>(id)(tag, fields)` | repo, B `Capture.errors.ts:3-5`; `Schema.d.ts:12082` |
| `S.TaggedStruct`, `S.Union`, `S.Literal`, `S.NonEmptyArray`, `S.brand`, `S.isPattern`, `S.isInt`, `S.Defect` | `Schema.d.ts:5200`, `:4173`, `:2242`, `:3972`, `:4438`, `:5627`, `:6205`, `:6994` |
| `S.isLessThanOrEqualTo`, `S.isGreaterThanOrEqualTo` | `Schema.d.ts:6137`; repo, D `ProfilePersistence.model.ts:11` |
| `Stream.Stream`, `Stream.callback`, `Stream.runForEach` | `Stream.d.ts:94`, `:595`, `:15953` |
| `Semaphore.make`, `Semaphore.withPermits` | `Semaphore.d.ts:253`, `:344` |
| `SubscriptionRef.make`, `SubscriptionRef.changes` | `SubscriptionRef.d.ts:93`, `:134` |
| `Effect.sleep`, `Duration.Input` | `Effect.d.ts:8625`, `Duration.d.ts:118` |
| `LiteralKit(...)` | `packages/schema/src/LiteralKit/LiteralKit.schema.ts:383` |

The `export declare const decideTransition` form above is documentation shorthand for a signature;
the implementation is a plain exported function.

## 5. Flows

### 5.1 Map run

```mermaid
sequenceDiagram
  participant UI as Mapper dialog
  participant MQ as MappingQueue
  participant M as Site mapper (adapter)
  participant P as SitePacer
  participant E as Engine (gallery-dl / traversal / Playwright)
  participant MS as MapStore
  UI->>MQ: submit(url, source)
  MQ-->>UI: MappingJob (queued or joined)
  MQ->>M: ProfileMappers.forUrl(url), then map(ref, {incremental, knownPosts})
  loop each page
    M->>P: permit(site, map-page)
    P-->>M: permit after gap / pause
    M->>E: fetch next page
    E-->>M: response
    M->>P: report(Ok | Throttled)
    M-->>MQ: PageHealth, PostSeen*, CoverageMoved
    MQ->>MS: commit(observer = full-map)
    MS-->>UI: changes(snapshot) and counts
  end
  MQ->>MS: commit(CoverageMoved complete | partial)
```

### 5.2 Download with refresh under rate limiting

```mermaid
sequenceDiagram
  participant SCH as Scheduler
  participant P as SitePacer (as SourceAdmission)
  participant X as Profile executor
  participant M as Browser mapper
  participant MS as MapStore
  SCH->>P: tryAcquire(task url)
  P-->>SCH: none (gap not elapsed)
  P-->>SCH: subscribe listener fires at gap end
  SCH->>P: tryAcquire
  P-->>SCH: release handle
  SCH->>X: run(task with MapTaskRef)
  X->>M: resolveDownload(unit)
  M->>M: refresh(unit): navigate to post
  M-->>X: HTTP 429 or degraded payload
  M->>P: report(Throttled, retryAfter)
  P->>P: level+1, pausedUntil = now + max(retryAfter, gap)
  X->>MS: commit(item-refresh, target = unit, siblings claimed locked)
  MS-->>X: target overlay, siblings rejected, nothing downgraded
  X-->>SCH: MapperRateLimited -> http-429, retry at pausedUntil
  Note over SCH: task shows "waiting for OnlyFans until hh:mm"
```

### 5.3 Retry of a spuriously locked item

```mermaid
sequenceDiagram
  participant U as User
  participant D as Dialog / home row
  participant G as Download gate
  participant X as Executor
  participant M as Mapper
  participant MS as MapStore
  U->>D: Retry
  D->>G: enqueue(unit)
  G->>MS: availability = locked (observer item-refresh or legacy-import)
  G-->>D: allowed: not a fresh full-map lock
  G->>X: task
  X->>M: refresh(unit)
  M-->>X: healthy, signed URL present
  X->>MS: commit(item-refresh): locked -> available (apply)
  X->>X: transfer file
  X->>MS: markDownloaded(unit, fileKind)
```

### 5.4 Repost resolution

```mermaid
flowchart TD
  A[PostSeen P with media M] --> B{M stored?}
  B -- no --> C[create MappedMedia, occurrences = P, canonical = P]
  B -- yes --> D[append P to occurrences if new]
  D --> E{P ranks before canonical? owner-authored first, then earliest}
  E -- yes --> F[canonical = P]
  E -- no --> G[keep canonical]
  C --> H[merge availability by transition table]
  F --> H
  G --> H
  H --> I[counts: posts +1 if P new, occurrences +1, units unchanged for repost]
```

### 5.5 Item availability

```mermaid
stateDiagram-v2
  [*] --> unknown
  unknown --> available: any observer sees a signed URL
  unknown --> locked: full-map, or refresh of the target
  unknown --> drm: full-map, or refresh of the target
  unknown --> unsupported: full-map, or refresh of the target
  available --> locked: full-map only, healthy and not degraded
  available --> drm: full-map only
  available --> unsupported: full-map only
  locked --> available: any observer sees a signed URL
  drm --> available: any observer
  unsupported --> available: any observer
  locked --> drm: full-map
  available --> gone: full-map, source complete, item absent
  gone --> available: any observer sees it again
  note right of locked
    item-refresh downgrades land in overlay,
    sibling downgrades are rejected
  end note
```

## 6. UI consequences

### 6.1 One dialog shell

`ProfileMapperDialog` replaces the body of the three dialogs; each becomes a wrapper that supplies
actions from its existing IPC methods until section 7.3's read method exists.

| Region | Driven by |
| --- | --- |
| Title, avatar, session button | `ProfileHeader`; session button when any `SourceSpec.requiresSession` |
| Tabs | `catalog` views; badge from the coverage of the source that covers the view |
| Status line | one label table over `CoverageState` × `FailureCategory` (replaces three `stateLabels` maps: U `onlyfans-profile-dialog.tsx:126-133`, U `social-profile-dialog.tsx:120-127`, U `instagram-profile-preview.tsx:260-284`) |
| Queue position | `MappingJob` from `MappingQueue.changes` (PR #25's panel generalized) |
| Counts bar | `ProfileCounts` for the view |
| List | posts, each expandable to its media; repost marker when `occurrences > 1`; per-row availability with the overlay shown as "last check: locked (throttled)" |
| Selection | units; "select not downloaded" selects `available` and `unknown` units |

### 6.2 Home list: profile, post, item

A grouping model replaces URL and title parsing (U `lib/saved-social-profile-groups.ts:59-97`):
`group = ProfileHeader.groupUnder ?? profile`, `subgroup = canonicalPost`, `row = unit`. The join
of tasks to units happens in main, by `MapTaskRef.unit` (the projection does not carry task options
wholesale, Q `projection/index.ts:109-150`), and reaches the renderer in `MapView` (4.2). Rows
without a `MapTaskRef` (every existing task) are resolved by the read-forward resolver in 7.2 or
stay ungrouped. Until the read method exists, the renderer keeps today's URL-based resolver. The header, its progress bar and the batch bar read
`ProfileCounts.progress`; a cancelled task stays in `cancelled`, it does not leave the denominator.

### 6.3 Detail view by media kind

`resolveMediaKind(record) = sourceMediaKind ?? collectionSummary counts ?? savedFileName extension ??
type`, where `sourceMediaKind` is set from `MapTaskRef.kind` at enqueue (4.5) and already reaches the
renderer through the projection (Q `projection/index.ts:134`). `image` opens an image viewer with metadata and no transcript, AI video
or player tabs; `video` keeps today's tabs; `audio` gets the player and transcript. The renderer's
`SourceMediaKind` (S `source-media-kind.ts:22`) gains `image` and stops defaulting to video.

## 7. Migration and rollout

### 7.1 Stores: read forward, no destructive migration

Each legacy file has a pure, tested codec into `MapSnapshot`:

| Legacy | Into the unified model |
| --- | --- |
| Instagram category items (D `Profile.model.ts:23`) | `instagram:post:<shortcode from url>`, `sources += category`, `expected.image = assetCount` (kind unknown until download, `kindSource: inferred`) |
| Social category items (D `ProfilePersistence.model.ts:24`) | `<site>:post:<id>`, `sources += category`, `expected = {image: images, video: videos}` |
| Browser items (D `onlyfans-profile.ts:63-69`) | `MappedMedia` with one occurrence (the surviving `postId`), `kind` from `category`, availability `{state, observer: "legacy-import"}` |
| Browser profile `state` + `category` (D `onlyfans-profile.ts:79-80`) | one `SourceCoverage` for the saved category |

Writes go to a sidecar `<same name>.map.json` (version 2) in the same directory; the legacy file
keeps being written as a projection of the snapshot by the existing code path, for three reasons:
the Instagram file is read by the vendored extractor (2.2); the strict legacy decoders drop unknown
keys on rewrite (D `ProfilePersistence.model.ts:76`), so a rollback build (PLAN D16) would silently
strip in-place additions; and subscriptions read the social file through `mapAndWait`. When the
sidecar is missing the codec builds it from the legacy file on first read. Deleting the legacy
files is a later decision (owner decision 1).

`legacy-import` availability ranks below every live observer (3.3), so the thousands of spuriously
locked OnlyFans items become retryable the day the gate ships, without rewriting a file.

### 7.2 Existing task rows

No row is rewritten. A read-forward resolver gives old tasks a `UnitRef` for grouping and counts:

| Old task carries | Resolved as |
| --- | --- |
| `options.onlyFansProfile` + `onlyFansMediaId` (B `BrowserProfiles.layer.ts:735-738`) | `Media` unit of that profile |
| `options.batchKind = instagram-profile`, post URL (D `InstagramEnqueue.service.ts:121-145`) | `Post` unit by shortcode |
| social `batchId` + post URL (M `DownloadsControl.driver.ts:1333-1352`) | `Post` unit by URL lookup in the snapshot, as `indexSavedSocialProfileGroups` does today (U `lib/saved-social-profile-groups.ts:15-31`) |
| anything else | ungrouped, unchanged |

### 7.3 Port phases and frozen surfaces

This is feature work on `main`, written Effect-native in the ported packages (PLAN D11); it is not a
port phase, so A2's no-behavior-change rule does not block it, but every ported package keeps its
differential oracle green (PLAN amendments 2026-11-18).

| Change | Surface | Route |
| --- | --- | --- |
| `ProfileMap.model.ts`, `MapStore`, `SitePacer`, `ProfileMappers`, adapters | `downloader-core`, `browser-capture`, `task-queue` (ported) | none; internal |
| `SitePacer` behind `SourceAdmission` | same `AdmissionState` interface (Q `SourceAdmission.service.ts:5-9`) | none |
| `MapTaskRef`, kind fields | `TaskInput.options` (open record) and the existing `sourceMediaKind`/`mediaKind` projection fields (Q `projection/index.ts:134-136`) | none |
| New hint strings and i18n keys | `ClassifiedError.uiActionHints` is `string[]` (Q `Task.model.ts:167`) | none |
| Widened `MappingJob` (browser mapper, terminal states) | `Downloads.ListMappingJobs` result schema | ride PR #25's amendment if it has not merged, else a new amendment row |
| Browser mapping through `MappingQueue` | existing `onlyFansProfileCommand`/`fanslyProfileCommand` `map`/`stop` actions | rides existing methods |
| One unified read: `download.getProfileMap(url) → MapView`, `download.listProfileMaps()` | frozen download IPC and `Downloads.rpc.ts` | amendment: fixture, manifest digest, shared ledger, audit oracle, transport corpora, as PR #25 did |
| Renderer post grouping and image detail | `packages/ui` (phase 7, unported) and renderer | none; unported code keeps legacy Biome presets |

Widening any existing method's result schema (for example adding occurrences to
`OnlyFansProfile`) would also be a frozen-surface change; the design avoids that by adding one read
method instead of widening three.

### 7.4 Rollout, each step shippable

| Step | Content | Bugs closed | Depends on |
| --- | --- | --- | --- |
| 0 | The two stopgap PRs in flight: browser-capture pacing + no-downgrade refresh; renderer media-kind helper, image detail, post grouping, counts | 1, 2, 3 (stopgap), 5 (partly), 6 (partly) | — |
| 1 | `ProfileMap.model.ts`, `decideTransition`, `computeCounts`, legacy codecs; property tests only, no wiring | — | — |
| 2 | `SitePacer` as the `SourceAdmission` layer; browser mapper scroll, refresh and transfer take permits; gallery-dl sleep args from policy | 2 (durably) | 1 |
| 3 | `MapStore` for the browser stores (sidecar), refresh commits as `item-refresh`, download gate per 3.3 | 3 (durably) | 1 |
| 4 | Occurrences and canonical post for browser maps; counts with reposts | 4 | 3 |
| 5 | `MapTaskRef` at all three enqueue sites; executor reports file kind; failure table 3.8 in the browser executor | 1 (durably), 8 | 1 |
| 6 | `MappingQueue` with the browser mapper; widened `MappingJob` | 7 | PR #25, 3 |
| 7 | `MapStore` for Instagram and social (sidecar), adapters for both engines | 5, 6 for every site | 3 |
| 8 | Amendment + `getProfileMap`; `ProfileMapperDialog`; home grouping by `MapTaskRef`, counts from `ProfileCounts` | 5, 6, 7 (UI) | 7 |

Each step ends with the repo gate (`bun run check`, `test`, `deps:check`, `port:check`) and, from
step 2 on, a packaged offline launch against a copied profile; golden/packaged proof is reported
separately from static and unit checks (repo `CLAUDE.md`). No step touches the live profile.

## 8. Trade-offs and rejected alternatives

| Choice | Rejected | Why |
| --- | --- | --- |
| Adapters over the three engines | A rewrite onto one engine | gallery-dl, the social traversals and Playwright capture solve different site problems and carry most of the site knowledge; the bugs are in the model around them. A rewrite also re-opens parity for code the port has just proven. Cost: three adapters to maintain, and the model can only be as precise as the least precise engine (post-level for eight sites). |
| Normalized posts + media, unit = media when known | Media identity only | Loses post grouping and the site's occurrence count (bugs 4, 6). |
| | Post occurrence only | Downloads reposts twice and keeps today's arbitrary-link bug in reverse. |
| Guarded snapshot + bounded rejected-transition log | Event log of observations, snapshot as a fold | The log answers "why is this locked" perfectly, but grows without bound on a 1,363-item creator re-mapped weekly, needs compaction, and a fold over observations from a throttled period is still wrong unless the same guard runs inside the fold. The guard is the real fix; the log is debugging. If the owner wants the audit trail, it belongs in SQLite (decision 1, option c), not in JSON. |
| Only full maps may downgrade | Trust the freshest observation | Freshest is exactly what bug 3 trusted. |
| Pacer as the `SourceAdmission` implementation | Pacing inside each mapper; pacing as a scheduler feature | Inside mappers is today's state. A scheduler feature misses map runs and browser navigations, which do not go through the scheduler. |
| No new `TaskKind` | `image` task kind | Executors dispatch by kind (Q `TaskExecutor.layer.ts:10`); a new kind is a queue, persistence and IPC change for information the options can carry. |
| Sidecar JSON per profile | SQLite table now | SQLite is the better home (queries for counts, an audit log), but it is a `db` schema change with a migration (PLAN A1) and a larger first step; it fits the architecture session (PLAN section 10). |
| Registry of per-site mappers | One `ProfileMapper` service | One tag, one implementation. |

**Where I would push back on the framing.**

1. "Make it impossible" holds only for writes that go through `MapStore`. Two writers sit outside
   it today: Instagram's scan checkpoints save from inside the engine (D `instagram-profile.ts:399`),
   and the vendored extractor reads the Instagram file directly (D `instagram-profile.ts:342`).
   Step 7 has to move the checkpoint writes behind `commit`; the extractor will keep reading the
   legacy projection.
2. Media kind is not knowable at map time for eight of eleven sites: gallery-dl and the traversals
   report posts with counts. A carousel is a post, not an image. The honest unit there is the post,
   with `image`/`video`/`mixed` resolved per file after download. The design does not promise a
   per-file kind before download for those sites.
3. "Counts should match the site" cannot hold in general: locked, deleted and DRM media are counted
   by the site and not downloadable. The design shows the site's number (occurrences) and ours
   (units) side by side instead of forcing one to equal the other.
4. Pacing costs time. At 4 s plus jitter per page, a 1,363-item OnlyFans map of roughly 30-item
   pages takes a few minutes more than today; a download of 1,234 media at a 4 s gap takes about
   80 minutes at minimum. That is the price of not being throttled, and the policy is per site so
   it can be tuned.
5. The stopgaps are worth keeping only if step 3 replaces their no-downgrade rule with the table in
   3.3; two downgrade rules in two places would be bug 3's successor.

## 9. Open decisions for the owner

Decided by the owner on 2026-12-05: 1 (a) sidecar file, 2 (a) attempt unless a healthy full map
locked the item in the last 24 h, 4 (a) posts and unique media with the repost count, 6 (a) one read
amendment. Decided on 2026-12-06: 3 (a) the task `ErrorCategory` stays closed and the three hints
`open-browser`, `remap` and `recheck` carry the precision, 5 (a) the conservative pacer table in 4.3.
No decision is open.

1. **Where the unified map lives.**
   (a) Sidecar `<name>.map.json` next to each legacy file, legacy file still written as a projection
   (recommended: rollback-safe under D16, keeps the Instagram extractor and subscriptions working,
   no `db` migration).
   (b) Add fields to the legacy files in place (simplest, but a rollback build strips them and the
   strict Instagram decoder rejects the shape change).
   (c) A SQLite table in `@vidbee/db` now (best long-term home, larger first step, migration required).
2. **Download gate for items that are locked but not by a fresh full map.**
   (a) Attempt with a refresh unless the lock came from a healthy full map in the last 24 h
   (recommended: fixes "refused forever", still avoids hammering truly paywalled items).
   (b) Always attempt (simplest; wastes refreshes on real paywalls, each one paced).
   (c) Keep refusing, add a per-item "Re-check" button (explicit, but the user has to find it).
3. **Error categories.**
   (a) Keep the task `ErrorCategory` closed and carry precision in `uiMessageKey` and three new hints
   `open-browser`, `remap`, `recheck` (recommended: no classifier-order change, no RPC schema change).
   (b) Add `not-mapped`, `locked` and `session` categories (cleaner filters, needs the classifier
   table and its design document updated and the projection re-checked).
4. **What the count line shows for reposts.**
   (a) Posts and unique media, with "N reposts" (recommended: honest about what will download and why
   it differs from the site).
   (b) Occurrences, to match the site (familiar, but over-promises files).
   (c) Unique media only (simple, hides the difference).
5. **Pacer defaults.**
   (a) The conservative table in 4.3 (recommended: slower but avoids the throttle that caused bug 3).
   (b) Minimal gap, react only to 429/`Retry-After` (fast until it is not).
   (c) Per-site settings in the Settings page on top of (a) (flexible, more UI and i18n).
6. **IPC route for the unified read.**
   (a) One amendment now for `download.getProfileMap` and `download.listProfileMaps`; writes keep
   riding the per-family methods (recommended: one frozen-surface change instead of widening three).
   (b) No amendment until phase 10's RPC move; the renderer projects the three legacy shapes itself
   (no surface change, but the counts definition then lives in the renderer too).
   (c) A full unified command surface now (cleanest API, largest amendment).

## 10. Not verified

- No code was written or run; the schemas above have not been type-checked as a module (each API
  was looked up individually, table 4.6).
- `Stream.callback` bridging for the callback engines is unprototyped (4.1).
- The "degraded page" threshold (3.3) is a proposal, not measured against real OnlyFans or Fansly
  responses; the claim that throttled responses strip signed URLs in bulk is inferred from bug 3's
  symptom and B `onlyfans-profile.ts:94-101`, not captured.
- Whether OnlyFans `gif` media are image or video files (today filed as photos,
  B `onlyfans-profile.ts:93`); the design resolves it from the downloaded file's kind.
- Whether `DownloadItem` (S `types/Desktop.model.ts:236`) is covered by the frozen-IPC audit beyond
  method signatures; the frozen audit oracle was not run.
- The two stopgap PRs were not read; step 0 assumes their titles describe them.
- The pacing time estimate in 8 assumes ~30 items per OnlyFans page, which was not measured.
