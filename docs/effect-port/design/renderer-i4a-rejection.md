# Inert renderer rejection contracts

These contracts are implementation scaffolding for I4a. Production renderer
selection remains on the existing IPC facade. This document does not qualify
I4a, the full renderer migration, or packaged behavior.

`shared/LegacyRejection.model.ts` defines the three serializable observations:
`Text`, `AbsentResult`, and `SerializationFailed`. `DownloadsFailure` appends
one optional trailing `legacyRejection` field. An absent field identifies an
ordinary native/transport failure; it does not authorize reconstructing legacy
Electron text from `message`. Original objects and serialization exceptions do
not cross the wire.

The main-only `LegacyOwnerRejection` carrier retains the original rejection,
including undefined. `tryLegacyHost` and `tryLegacySync` avoid computing a
message. They are intended only for selected escape paths after a per-site
failure audit. Existing `MainFailure` and `carry` remain unchanged.

`observeLegacyOwner` catches owner construction as well as execution, unwraps
only recognized carrier failures or a singleton owner defect, and preserves
compound causes and interruption. The boundary descriptor is trusted local
composition metadata. The driver preserves diagnostic order and performs one
receiver-bound `toString` call. A direct PDF override has no registrar log.
Non-string custom coercion results are outside this compatibility contract.
The adapters have not yet been installed across the selected supplier graph.

`invokeLegacyCapability` borrows the actual document invocation owner. It
constructs payloads inside `Effect.suspend`, waits every Completion cut before
examining success or failure, and preserves ordinary Electron Error messages.
An empty rejection observation resolves undefined. A serialization failure
posts a later MessageChannel task and rejects with `reply was never sent`.
This later-task timing is the accepted approximation of native GC-dependent
fallback timing; it is not an Electron process measurement.

Compatibility departure policy is selected before invocation admission. An
accepted compatibility call whose document departs remains pending while its
invocation, cut wait, and task reservations are released. A call attempted
after departure rejects with `IPC method called after context was released`.
Native and foundation callers retain the default DocumentClosed behavior.
Logical-client retirement while the document is live continues settling calls.
The generic existing `invokePromise` retains its original signature; the new
positional entry forwards policy explicitly through `invoke`.

The fallback queue allocates its MessageChannel lazily. Each pending task owns
a 128-byte reservation in the same document retention account. Task dispatch,
cancellation, and departure release that reservation idempotently; departure
also closes both ports and discards pending continuations.

`RendererCapabilities` and its unselected Layer describe cached primary and
dedicated deeplink clients over the borrowed Foundation transport. The Layer
has Registered-before-read gates and invokes synchronous application prefixes
before marking observations applied. The document exposes an inert acquisition
Effect which builds this Layer with its existing memo map and runtime scope.
Nothing acquires it during shipping foundation startup. Focused tests prove
one connection, the same ledger/service objects across repeated acquisitions,
three cached clients, zero initial request traffic, and final release.
Observer generation, lease replay and full transport tracing qualification remain required
before production selection.

The runtime positional facade maps all six families and retains explicit
OpenExternal, cookie-health and hidden-thumbnail legacy ports. File, browser
and thumbnail guards execute inside invocation acceptance. Binary arguments
become byte views, and omission of delete's optional argument remains distinct
from an explicit undefined. Array success projections narrow the mutable JSON
observation without copying it, before compatibility outcome arbitration.
A new type-only capability contract copies the six existing legacy signatures,
so strict consumers do not import unrelated AI-domain IPC contracts. Appended
bidirectional type proof checks it against the unchanged original IPC contract.

The shared `RendererTracePolicy` and `RendererTraceSelection` select named
foundation wrappers or untraced cores for admission/native retention, operation
accept/settle, subscription acquire/bind/close and observation pack/unpack
traversal. Omitted selection keeps foundation wrappers. Accepted native leases,
operations and registrations retain their selection across later contexts.
Authenticated request/tag association and the remaining client/server/codec sites
remain open, so this is not yet full construction-fixed transport tracing.

The permanent focused rejection suite independently loads the registrar from
`git show 4a112008` and executes the installed decorator with an injected
registration host. Document-lifetime tests use the actual invocation/document
owner with controlled synthetic envelopes and cuts. These checks are narrower
than the required selected-owner -> serialized transport -> complete facade
and DOM proof. The transport corpus separately checks all rejection variants
on every capability Completion and stream failure through the real JSON codec.

The facade suite additionally runs real client/server protocols and JSON
serialization for Files, Thumbnail and BrowserCookies, with typed handler
fakes. It covers binary bytes, optional keys, weak guards and explicit legacy
routes, rejection outcomes, asynchronous validation, and departure before a
held serialized reply. These handlers are not the merged application owners;
no full selected-owner, DOM, or packaged acceptance is claimed.

The selected Thumbnail supplier now adopts the existing cache singleton Promises
through the raw driver. Thumbnail, ThumbnailCache and LocalPoster contracts
carry the explicit MainFailure | LegacyOwnerRejection union. The two Thumbnail
RPC handlers supply static registrar descriptors to Completion; observation
runs inside the accepted application operation, before Completion encoding.
Default native Completion calls retain their original failure projection.
Files, Downloads and History still require their per-site raw-adoption audit
and boundary installation.

The Thumbnail differential loads both the positional owner and its guard policy
from git at 4a112008. Its candidate executes the actual selected supplier,
Thumbnail Layer, Thumbnail RPC handlers, Completion and application operations
over the real client/server JSON protocol. Only native cache hosts are replaced.
Both methods exercise synchronous throws and rejected Promises for every required
rejection class, diagnostic identity/order, successful paths, URL/poster guards,
and single coercion after diagnostics. This is selected Thumbnail proof; the
remaining families, full merged graph, tracing and DOM acceptance remain open.


The selected Player and BrowserCookies owners also carry raw failure unions.
Player initialization, synchronous host calls and preparation use raw adapters;
its existing preparation warning receives the original rejection. The three
Player handlers supply registrar descriptors. BrowserCookies supplies decorator
descriptors for its six selected methods; cookie-health retains its original
legacy route and adoption. The supplier borrows the existing extension functions
and keeps health separate from the selected raw adoptions.

Completion observes owner execution before applying an optional native reply
projection. Player result decoding and extension-connection view validation run
in that projection, within accepted application execution. A validation failure
retains its native failure fields and has no legacy diagnostics or rejection
observation. Recognized owner carriers retain their operation independently of
the installed channel used to format invoke diagnostics.

The Player differential loads the base player owner and positional entry from
git. The cookie differential loads its entry, file policy, sample policy and
home-path helper from git. Both candidates load the actual selected suppliers,
strict Layers and RPC handlers over serialized client/server transport.
Required scalar/error/throwing/counter outcomes cover synchronous host failures,
Player initialization/preparation rejections, profile discovery/path/validation
and extension connection/order/removal. Controls preserve warning identity/order,
successful retained observations and native reply-validation provenance.
These additions qualify those selected paths; full merged-graph, tracing,
binding/DOM and lifetime acceptance remain open.

Downloads now supplies static registrar descriptors for all 32 unary procedures.
The adapter binds dependencies before acceptance, suspends owner construction,
observes raw failures inside application work, and captures committed-prefix cuts
for successful and failed Completions. Its selected service contract admits the
raw carrier; lifecycle preparation, restoration and concurrency retain their native
failure contract. Direct synchronous and Promise host adoptions retain raw values.
Six shared control/admission programs now have separate default failure-carrier
and selected raw adapters over the same algorithm. Cleanup retains the default
profile-admission adapter. Concrete supplier tests cover startup, retry, cancellation
recovery, snapshot and enqueue acquisition failures; successful retry retains saved
options and current authentication. Later nonempty saved/playlist branches and the
concrete metadata producer still need their own qualification. This is not full
Downloads raw-parity acceptance.

The permanent facade suite exercises every Downloads unary boundary with original
raw rejection values, construction throws and singleton defects. The actual
facade-host supplier and strict Layer additionally run against the git-loaded
legacy download facade for eleven direct methods. Downloads Watch registers over
the real protocol before the active-download read. Mutation tests hold actual JSON
Completion frames or emitted-prefix cuts across all outcome classes and verify
live settlement versus departure abandonment. Fallback-task tests hold real native
MessageChannel delivery after posting, then verify settlement or abandonment and
exact closure of both ports. The merged fixture borrows one application operations
owner across its capability handlers; production graph/binding/DOM/tracing proof
remains open.


Three actual facade wrappers now validate mutable renderer views without changing
wire schemas: downloadSocialMedia, validateCookiesFile and
validateBrowserProfilePath. The decoder establishes the view proof and the
adapter returns the received observation itself; it does not return a decoded
copy. Permanent tests compile these constructed wrappers in both assignment
directions and perform real result-field and nested-array writes. Serialized
transport tests retain key order, extra keys, absent reasons and object identity.
Twenty-four browser profile cases and five cookie-file samples compare against
git-loaded base producers. A malformed cookie reason rejects the Promise during
view validation.

## OWNER-REVIEW candidates

Downloads.DownloadFanslyProfile uses OF.OnlyFansDownloadSchema at
`apps/desktop/src/shared/Downloads.rpc.ts:60`. The legacy enqueue at
`apps/desktop/src/main/lib/download-facade.ts:550-553` does not parse its input.
The legacy Fansly command signature also includes photos/videos categories while
the frozen command payload accepts media/posts. These are preserved frozen-contract
discrepancies: **no Fansly-native input totality claimed for the dormant adapter**.
The differential keeps wire-valid fixtures; neither a schema widening nor a new
input parse is applied to the legacy enqueue path.

Round 10 adds selected raw metadata reads without changing native hydration or
the legacy metadata facade. Shared metadata programs select their failure mapper
and Promise adopter at construction. The selected process capture uses the same
listener owner without eager carrier text. The three Downloads metadata reads
and playlist admission select these raw reads. A git-loaded producer differential
and actual JSON/Completion/facade tests cover seven failure sites, all eleven
required rejection classes, recovery, diagnostic identity/order and coercion
counts; actual process-driver spawn failures retain raw identity. Existing native
metadata tests remain passing. This does not complete the supplier graph audit.

The metadata producer's runtime outputs are wider than its declared VideoInfo
return type: `main/lib/yt-dlp-info.ts:48-59,81` parses JSON without validating that
shape. Base and selected producers return false, zero, strings, arrays and
partial objects successfully. Their preservation is now exercised through JSON.
A renderer view restricted to `shared/types/Desktop.model.ts:87` would reject
these values, violating totality; no such view or full facade conformance proof
is claimed. The command producer retains the same broad info values. The lane
handoff records this parity/type conflict for the orchestrator.


Round 11 extends the concrete Downloads supplier differential with 346 cases.
Saved-profile selection covers VSCO, X and TikTok with nonempty selections,
duplicate selected IDs, missing/invalid URLs, empty selection, shared batch IDs,
ordered batch positions, current settings, destinations and result counts.
Playlist cases cover explicit IDs and reversed ranges, audio options, media-kind
admission ordering, empty results, directory warnings, per-entry recovery and
throwing diagnostic callbacks. All eleven rejection classes run at later UUID,
settings, fetch and enqueue sites, with synchronous acquisition and rejected
Promise controls and raw diagnostic identity/coercion assertions.

Cancellation cases use the git-loaded owner's real pending registry and a
separate primitive registry for the actual selected supplier. They compare
mutation/delete/event order, serial snapshot union order and cancellation
counts, including tasks that complete or disappear before the failed-count
read. These tests use deterministic primitive queue/projection/clock/UUID hosts;
queue acquisition and restoration traffic is deliberately excluded from the
semantic trace comparison. This is algorithm and serialized boundary proof,
not proof of the complete live queue or merged document topology. Ten new
behavioral plants verify sensitivity to these paths. Full binding, tracing,
merged transport, mutable facade and DOM obligations remain open.


Round 12 adds 51 executed tracing cases over git-loaded `f28d553c` owner and
observation programs. They compare names, parent names, kinds, attributes, links
and success/failure status tags for foundation, including omitted-policy positive
controls. Compatibility suppresses the twelve conditional sites implemented here.
Cases include detached operation success/failure/incomplete/interruption, opposite
cleanup contexts, native resource accounting, subscription replacement/disconnect/
scope-close/failed-install, recursive observation order and scalar/invalid controls.
Twelve assertion-killed plants qualify those sites. The round-12 ruling permits
exactly eight in-place span declaration replacements; original algorithm lines
stay ordered and the new frozen-needle check reports no occurrence changes.

This focused collector shares unchanged boundary/resource dependencies and projects
parent names/status tags. It does not replace the required recursively git-loaded
merged transport comparison with deterministic IDs, full exit causes and persisted
site coverage. Client/server/codec/helper policy propagation and all remaining
binding, transport, state-table and DOM proof remain I4a work before selection.

## OWNER-REVIEW candidates

For `getVideoInfo` and `getVideoInfoWithCommand`, **legacy declared type is not
total over base outputs**. The git-base producer at `main/lib/yt-dlp-info.ts:48-59,
81,101,113-125` accepts parsed false, zero, strings, arrays and partial objects
under its declared VideoInfo. The existing differential at
`test/renderer-capability-facade.spec.ts:3174` proves those successes. The round-12
ruling dispositions these two methods as unbridgeable to the old declared shape.
`RendererCapabilityShape` records decoded wire observations, and the actual facade
methods compile against that truthful contract in both directions. No narrowing
or runtime validation was added. `LegacyBridgeableCapabilityShape` excludes only
those two methods from the legacy assignment obligation. Active/history and all
other methods still require complete identity-preserving mutable-view conformance.
Their eventual call-site selection remains an I4b decision.

Fansly discrepancies remain as previously dispositioned: **no Fansly-native input
totality claimed for the dormant adapter**. No frozen wire schema or enqueue
validation was changed.


## Structural result views and persisted download formats

The dormant facade validates saved-path, playlist information, playlist admission
and extension-connection successes against their structural legacy schemas, then
returns the original received observation. Nominal wire brands do not become
renderer result requirements. Tests exercise the actual wrappers in both
assignment directions and perform writes to paths, playlist entries and arrays,
extension sources and sites. JSON tests retain identity, key order, extras and
optional keys. They do not select production consumers.

The git-loaded `4a112008` producer in `main/lib/projection.ts` passes
`options.selectedFormat` through at lines 78, 274–275 and 440–441. The active
list, history list and history detail retain it at the frozen ObservedValue
type. The differential covers undefined, null, false, zero, NaN, an empty
string, an arbitrary string and an object without the required VideoFormat
fields. It verifies received identity and writes to the decoded rows and lists.

The git-base task options and desktop projector also forward weak persisted
values through the three dormant reads. The merged renderer view keeps the
frozen wire type for each experimentally demonstrated property. All other
properties retain the legacy assignment contract. The bound facade suite
independently varies each property, checks the original projection, checks
that the legacy schema would reject it, and forwards it through the JSON
receiver. The mutable conformance fixture checks both assignment directions.

### OWNER-REVIEW candidates

A malformed RPC request can include spanId without traceId. Effect's
automatic tracer gives it an external parent with an undefined traceId.
The reconstructed Foundation span in the expanded server starts a fresh
trace and preserves the link to the document span. The git-base differential
checks the permitted difference and compares the other trace records.
Requests with a complete external context or no external context retain
their existing tracing.

## Mutable summaries and client codec tracing

The dormant facade now validates cancellation counts, queue status, history
counts, split-image save results and the social inspection envelope using
mutable renderer views. It returns the received object after validation, keeping
key order, extra fields, nested identities and null save results. Permanent JSON
tests write every scalar slot and replace both social envelope fields. Frozen
RPC schemas and production call sites are unchanged.

The existing client transport now retains each logical client's local trace
policy for run, close, control, send and encoding rollback. The retained policy
survives request retirement and overrides the caller's later ambient selection.
The codec owner accepts an optional local policy when constructing a schema;
each logical client borrows that same codec owner through a codec-bound view of
the existing Protocol. Run/send functions, queues, connection, ledger and runtime
remain shared. This view allocates no second transport or codec owner. Both
codec directions select named Foundation wrappers or untraced capability cores
before transformation and propagate that policy through observation traversal.
An omitted policy preserves Foundation behavior.

Focused executed tests load the client and codec implementations from git
`f28d553c`. They compare ordered names, parent names, kinds, attributes, links
and status tags; exercise control termination, encoding rollback, explicit
interruption and zero-worker cleanup; and check codec success, invalid input,
capacity refusal and zero residual leases in both directions. Actual typed
clients on one transport prove independent construction policies, including
opposite caller policies and nested observation packing. Invalid encode input
can fail schema validation before entering the transform; that case has no codec
span on either side. These focused tests use current shared boundary/resource
dependencies and do not prove the full recursive baseline, deterministic IDs,
complete causes, server classification, stored server teardown policy or merged
renderer scenario matrix required by design section 7. Those remain I4a work.


## Authenticated server trace policy and reconstruction

The server accepts a trusted local tag classifier from FoundationServer. It
calls the existing native authorization exactly once before classification;
unauthorized traffic and pre-tag controls retain the document policy. Each
admitted request stores its classification and each logical client stores its
initial classification. Request-associated responses and termination use the
request record while available; client teardown and its final Defect send use
the immutable client policy after request retirement. All six server lifecycle
sites select named Foundation wrappers or untraced capability cores before
execution. The accepted handler explicitly supplies its request policy to
codec traversal, subscriptions and application operation acceptance.

FoundationServer mounts one RpcServer on its Protocol. The expanded server
disables automatic request tracing and reconstructs Foundation request spans
at the existing onRequest boundary. That callback captures ParentSpan
synchronously, calls acceptance once at construction and supplies the base
server name, attributes, external parent and links. The original Foundation
and native Downloads mount paths continue to use automatic tracing.
The malformed external-context case is documented above.

Focused executed tests load the server implementation from git
f28d553c and exercise response, forced termination, admission rejection before
any request record exists, unauthorized requests, teardown after the last
request record, and actual RpcServer success/failure/Deferred/empty-parent handling. The ordinary complete-context Foundation trees match the baseline collector's ordered parent names, kinds,
attributes, links and status tags. Capability request, admission, codec and
response names are absent in the actual serialized RpcServer paths. The
baseline removes a Deferred request record before its eventual reply, so that
reply is suppressed; the differential preserves this base behavior.

This is isolated server proof with current shared boundary/resource modules.
The document drain remains a document-lifetime span as in base, not a
per-message span: its mixed-client classification still needs reconciliation
with the design inventory. Full recursive deterministic-ID/full-cause tracer
comparison, all selected procedures and streams, binding/DOM and the complete
merged owner matrix remain open. No production renderer call site is selected.

DocumentClosed sends explicitly keep the Foundation policy even when a
capability response's wire failure initiates document shutdown. Both policy
controls exercise that failure and retain the baseline's repeated document
close attempt: the second attempt runs after the ledger has disconnected and
fails before reaching the wire. The focused assertion counts both attempted
named control sends; an ambient-policy regression is assertion-killed.


## Downloads and History helper tracing

`RendererTracePolicy.service.ts` now supplies a reusable selection transform:
Foundation executes the named wrapper; LegacyCapability executes the same
untraced program. Downloads run/complete/GetActiveDownloads, stream owner and
bindOptional, and History make/GetHistory/complete/execute/run all use it.
The server derives request selection from authenticated declarations; detached
operations retain their accepted context through the existing operation owner.

Four focused serialized-transport controls execute the ten sites with native
and capability policy, success and History failure. Native controls load the
three helper modules from git `4a112008`. Those modules do not exist at
`f28d553c`; these controls cannot replace the required full renderer baseline.
The tests compare complete unfiltered native records for names, parent names,
kinds, attributes, links and status tags. Capability controls require that all
ten helper names are absent.

The independent native control exposed an earlier regression: round 7 moved
native Downloads completion into ApplicationOperations, adding accept/settle
spans and changing its parent. Foundation/native requests now keep the original
direct completion path; capability requests still accept detached application
work. The final control requires exact native record equality. The first
mismatch is retained only as a development receipt, never as accepted parity.
The shared serialized fixture defaults to the real server's authenticated
LegacyCapability classification for capability declarations; explicit native
controls select Foundation.

Plants 141-150 restore one capability helper name each; plant 151 removes the
Foundation wrappers as a positive control. Plants 152/153 kill loss of native direct completion and bypass of capability
operation admission. Plant 154 removes native-mount Foundation classification and is killed by the
existing server integration assertion. All fourteen are assertion-killed with
exact-byte restoration. These tests do not cover the full server drain,
renderer helper/atom names, recursive span identifiers/causes, or binding/DOM
lifecycle. All earlier global proof gaps remain open.

The original FoundationServer mountDownloads branch retains Foundation policy.
Expanded capability mounting alone classifies non-Foundation declarations as
LegacyCapability. The unchanged 37-case integration suite verifies both branches.

## Merged document registration and delivery

The expanded FoundationServer, main Electron wire, preload bridge and renderer
document runtime share one authenticated connection in the merged integration
test. The primary and deeplink Watches use distinct logical clients. Replacing
Watch with WatchDeeplink on the primary retires the original token. Replacing
it in the opposite direction retires the primary deeplink stream while the
dedicated client's stream still delivers.

The fixture holds the first serialized Registered frame and observes both
renderer requests and native reads. The active and history reads start after
delivery and use the original primary client. Later it delivers a mutation
reply while holding the corresponding stream observation. Both the false result
and the legacy rejection wait for the synchronous application prefix and its
watermark. On document departure a third held-cut invocation stays unsettled
while the invocation, cut, task and native subscription owners release.

## Document observer and departure receipts

The dormant visible binding owns the Jotai projection for the document. Its
release handle checks identity before clearing the ledger, metadata and cookie
sessions. Same-turn lease replay reuses the streams. When the layout leaves,
each observer with no listeners closes after the microtask grace period. A
retained deeplink wrapper keeps its own stream alive. A remount obtains a new
Watch token over the same logical client, and a late serialized frame from the
previous generation does not run the application prefix. A differential
executes the git-loaded preload with an EventEmitter and compares wrapper
identity, duplicates, raw callback removal and reentrant dispatch.

The capture entry shares one registration pair across two setup attempts. The
merged server test holds each Registered frame independently and observes two
Ready-0 calls after both have arrived. The test drives the actual preload
bridge and document runtime. Capture-page rendering, React StrictMode and
HMR remain separate gates.

The merged visible cases hold Thumbnail completion frames before decode,
Downloads mutation observations after completion decode, and actual
MessageChannel fallback tasks after posting. They cover success, text,
absent result and the three serialization-failure inputs. Accepted legacy
promises remain pending after departure and late release, while default
native invocations reject DocumentClosed. Closed-before-acceptance sends
no request. The tests assert zero remaining invocation, cut, task, data,
control and resource-owner counts after teardown.

## Integrated census and result qualification

The declaration corpus appends `successWithLegacyRejection` and
`errorWithLegacyRejection` on all 181 rows. The 72 capability unary success
digests contain the optional rejection field inside Completion; the five
capability stream error unions are covered separately by the Downloads
transport corpus. The original keys and digests compare against `4a112008`.
The frozen source census fixture stays byte-identical. The strict census test
adds six dormant registration/invocation anchors (Downloads.Watch,
Downloads.WatchDeeplink, Player.WatchIconMenu, ShareCapture.Watch,
ShareCapture.WatchMermaid and ShareCapture.Ready) and overlays 69 dormant
facade invocation coordinates. Their `renderer` and `rendererGap` observations
are computed by the census test without rewriting legacy anchors.

The structural ledger carries the two LegacyRejection subjects and the
RendererTracePolicy subject. The shared assignment check still compares
LegacyCapabilityShape bidirectionally against the existing six IPC groups.
The additional facade test root separately compiles the binding's actual
result and writes mutable legacy-shaped results.

### OWNER-REVIEW candidates

The frozen active and history projections preserve weak values in
`selectedFormat`, `description`, `sourceMediaKind`, `channel`, `uploader`,
`viewCount`, `tags`, `duration`, `playlistTitle`, `playlistSize`, `mediaKind`,
`batchId`, `batchKind`, `batchTitle`, `batchCategory`, `batchOrder`,
`batchSourceCount`, `batchAssetCount`, `fileSize`, `startedAt` and
`completedAt`. History also preserves weak `downloadPath` and derives
`downloadedAt` from the same persisted `startedAt`. See git-base desktop
`projection.ts:78,193–275,323–325,362–441` and task-queue
`projection/index.ts:112–143`. The permanent bound facade differential checks
each property separately. I4b owns consumer handling.

### Integrated facade coordinates

```text
ShareCapture.Ready (legacy/RendererBinding.entry.ts): 268 → 297
Downloads.FanslyProfileCommand: 107 → 109
Downloads.ListFanslyProfiles: 111 → 113
Downloads.DownloadFanslyProfile: 113 → 115
Downloads.OnlyFansProfileCommand: 115 → 117
Downloads.ListOnlyFansProfiles: 117 → 119
Downloads.DownloadOnlyFansProfile: 119 → 121
Downloads.InspectSocialMedia: 122 → 124
Downloads.OpenSocialProfileLogin: 125 → 127
Downloads.GetSocialProfile: 126 → 128
Downloads.ListSocialProfiles: 128 → 130
Downloads.MapSocialProfile: 130 → 132
Downloads.StopSocialProfile: 132 → 134
Downloads.DownloadSocialProfileItems: 135 → 140
Downloads.DownloadSocialMedia: 139 → 149
Downloads.GetVideoInfo: 141 → 151
Downloads.ResolveUrl: 142 → 152
Downloads.GetVideoInfoWithCommand: 144 → 154
Downloads.GetPlaylistInfo: 146 → 156
Downloads.ListInstagramProfiles: 148 → 158
Downloads.CancelInstagramProfileMapping: 151 → 161
Downloads.InspectInstagramProfile: 158 → 166
Downloads.StartDownload: 161 → 169
Downloads.CancelDownload: 162 → 170
Downloads.CancelAllDownloads: 165 → 173
Downloads.PauseDownload: 167 → 175
Downloads.ResumeDownload: 168 → 176
Downloads.RetryDownload: 169 → 177
Downloads.GetQueueStatus: 171 → 179
Downloads.GetActiveDownloads: 175 → 184
Downloads.UpdateDownloadInfo: 179 → 188
Downloads.StartPlaylistDownload: 182 → 191
Downloads.StartInstagramProfileDownload: 186 → 195
History.GetHistory: 192 → 203
History.GetHistoryById: 194 → 208
History.AddHistoryItem: 195 → 210
History.RemoveHistoryItem: 196 → 211
History.RemoveHistoryItems: 198 → 213
History.RemoveHistoryByPlaylistId: 200 → 215
History.ClearHistory: 201 → 216
History.GetHistoryCount: 203 → 218
Files.ReadClipboardFilePaths: 207 → 222
Files.SelectDirectory: 208 → 223
Files.SelectFile: 209 → 224
Files.SelectMediaFiles: 210 → 225
Files.SaveTextFile: 215 → 230
Files.SaveMarkdownPdf: 222 → 237
Files.SaveBinaryFile: 229 → 244
Files.SaveSplitShareImage: 234 → 249
Files.ShareFile: 238 → 253
Files.ValidateCookiesFile: 246 → 261
Files.GetDefaultDownloadPath: 249 → 264
Files.OpenFileLocation: 252 → 267
Files.OpenFile: 256 → 271
Files.CopyFileToClipboard: 260 → 275
Files.OpenMacFilesAndFoldersSettings: 263 → 278
Files.ShowDownloadCompletedNotification: 266 → 281
Files.FileExists: 270 → 285
Files.DeleteFile: 277 → 292
Player.Attach: 282 → 297
Player.Detach: 283 → 298
Player.SyncIconMenu: 284 → 299
BrowserCookies.ListInstalledBrowsers: 289 → 304
BrowserCookies.GetExtensionConnection: 293 → 308
BrowserCookies.SetExtensionSourceOrder: 297 → 312
BrowserCookies.RemoveExtensionSource: 301 → 316
BrowserCookies.GetBrowserProfilePath: 305 → 320
BrowserCookies.ValidateBrowserProfilePath: 313 → 328
Thumbnail.GetThumbnailPath: 323 → 338
Thumbnail.GetLocalPoster: 329 → 344
```
