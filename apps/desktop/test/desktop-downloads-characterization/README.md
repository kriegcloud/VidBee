# Downloads current-build observations

This is lane O's pre-change oracle for the frozen phase 9.1 design. It executes
actual application modules through the foundation source loader with explicitly
injected filesystem, process, Electron, queue, clock and downstream-owner hosts.
No implementation algorithm is copied into an expected-result builder. Tagged
observation trees preserve key order, own undefined, null, NaN and Infinity.
Only the exact checkout root in observed preload options becomes `<repo>`.

Run from the checkout with pinned Node 22.23.4 and installed frozen dependencies:

```sh
TMPDIR="$PWD/.cache/tmp" node --import tsx apps/desktop/test/desktop-downloads-characterization/run.mjs
TMPDIR="$PWD/.cache/tmp" node --import tsx apps/desktop/test/desktop-downloads-characterization/run.mjs --mutations "$PWD/.cache/downloads-mutations.json"
```

Both enter the foundation empty-root Bubblewrap boundary before importing any
application source. There is no uncontained fallback. Only that owned directory
is writable; the checkout and system/runtime inputs are read-only. Host profiles,
processes, sockets and network interfaces are absent. The parent uses the fixed
contained scratch-IO helper to export generated observations/mutation receipts.
Work directories remain available for diagnosis under the selected disk-backed
TMPDIR. No existing process is discovered or signalled.

`expected.json` is immutable after baseline admission. The explicit `--record`
operation requires every recorded application/package source digest in
`provenance.json` to match. It is for the original build only, never a way to
admit candidate drift. A candidate may change source and loader wiring; comparison
continues to use the original expected observations.

`observe.mjs` contains start/control/history/metadata/player scenarios;
`boundaries.mjs` measures 45 service methods in six controlled host modes through
the installed IPC decorator, files, import and image scheduling;
`views.mjs` observes projector presence, selected-format identity and cookies;
`lifetimes.mjs` observes actual renderer handler prefixes and Mermaid ownership.
`resources.mjs` observes coalescing, atomic thumbnail publication and grouping
compensation. The service probe creates host Promises in the same VM realm as
the actual service/decorator, avoiding cross-realm adoption turns.
The six modes are sync result/throw, resolved/rejected Promise and held success/
failure. Host Promises use an attached rejection observer, including deliberately
discarded void returns; this matrix does not claim unhandled-rejection parity.
The clock records each continuation through settlement, with a bounded failure
if it does not settle. It does not use elapsed wall time.

Mutation cases first pass unchanged, then execute fresh module state with an
in-memory source transform. Setup errors and non-assertion crashes fail the
mutation command. Receipts retain the intended regression, source path, actual
trace when available and exact assertion. No application or package file is
written. Mutation coverage is per named scenario, not every branch of every
scenario; see the coverage inventory and private handoff for unproved cases.

The new packaged mode reuses the foundation's original launch, build admission,
worker/renderer verification, contained scratch IO and owned-process cleanup:

```sh
TZ=UTC node scripts/desktop-foundation/packaged.mjs \
  --build apps/desktop/dist/linux-unpacked --scratch "$LANE" \
  --manifest "$LANE/candidate.json" --sha256 "$ASAR_SHA256" \
  --only-profile fresh --downloads-characterization
```

Scratch must be inside a lane with BRIEF.md. `--downloads-record` captures a new
baseline only when explicitly selected; it writes raw evidence in scratch and
never overwrites a tracked fixture. The worker compares against
`packaged.expected.json` otherwise. Nested packaged results are tagged before CDP serialization, preserving own
undefined and ordered keys. Only the exact admitted run root becomes
`<run>`; no error, timing, array or field filtering is used. Default foundation
profiles and expectations are unchanged. This is headless legacy IPC proof,
separate from native dialogs/clipboard interaction and MCP/HTTP/CLI goldens.

The continuation adds current-source groups K, B, A, P, F, C, H, D and R.
`COVERAGE.md` maps their recorded cases and mutation discriminators to every
section-12 row and the characterization portions of IR-1 through IR-5. The
original 30 cases remain byte-value equivalent to the checkpoint; recording
an added group checks every existing selected case before appending it.

The source suite includes real Effect queue/process/profile/subscription logic,
real Jotai writes, installed IPC decorators and actual component callback bodies.
React scheduling, native primitive results and downstream owners are controlled
explicitly. Native process EOF/reap uses a real owned child inside containment.
The package additions save/read/delete owned binary files, retain exact real
share PNGs and poster JPEG bytes, prepare a bundled-ffmpeg fixture and exercise
real Home/metadata/playlist and row controls. Active row controls call their real
native handlers; history-selection replies are controlled at the owned IPC seam.
Only the isolated throwaway window is shown to activate its virtualizer. Opaque poster
cache names are checked for repeated-call equality while exact poster bytes
are retained; raw native results remain in the private package evidence.

Mounted production Downloads RPC handlers, capability-specific token adapters,
new native attachment and completion/cut consumers do not exist on this build.
The 77-member census is executable, and the existing foundation subscription,
original-failure and observation codecs are characterized independently. The
absence observation names the mounted groups and the prerequisites for the
future implementation tests. Physical native, authenticated remote and other
platform behavior requires the environments listed in COVERAGE.md. These are
not inferred from controlled hosts or headless package runs.

A packaged mutation is explicit and comparison-only: add
`--downloads-mutation binary-write` to the packaged comparison command. It changes
only the owned destination's native write primitive, reverses the saved bytes,
and must fail the immutable `fileBytes` assertion. It cannot be combined with
recording. The complete raw result is retained as `downloads-observations.json`
inside the owned run even when comparison fails.

`continuationRecordedBuild` pins the explicit rebuilt baseline used for the last
packaged addition. Recording requires an exact pinned archive/executable/resource
manifest, all original source and observer-input hashes, the immutable previous
fixture hash, and byte-value equality of every previous packaged case before an
append. The original build provenance remains intact. A ported candidate cannot
be recorded by this path because its source hashes differ.

The playback addition uses a real Chromium media element to load the prepared
MP4, play, pause and seek under the owned display. `playback-corrupt` is a second
comparison-only mutation: it corrupts only that owned prepared file before the
media element loads it. UI toast expiry is controlled by acquiring the real
Sonner auto-close callbacks and executing the first expiry at the recorded phase;
no toast result, button array or text is filtered from the immutable observations.
Raw poster URLs/prepare results are retained in `downloads-media-native.json`;
the cross-run oracle checks repeated URL identity and exact JPEG bytes.


FIX1 closes the independent audit's control-delivery, native-error, getter/timing,
diagnostic, edge-selection and actual rendered media-consumer gaps. See the
FIX1 table in COVERAGE.md for exact boundaries. The immutable inventory now has
97 entries: 96 runnable source observations plus one architecture provenance
entry excluded from candidate parity. There are 35 packaged observations.
`--candidate-mounts` is a separate normative integration gate; the current build
fails it because the production Downloads handlers are absent. Adding required
mounts does not fail behavioral parity. `--reverse` reverses source case order.
Both comparison and recording validate the prior fixture hash and admitted case
inventory, and unknown groups fail instead of passing with zero observations.


FIX2 appends native parser-original identity/cause, native settings reads and
fallback-path reads, reentrant coalescer ordering, and a complete source diagnostic
census. The inventory has 101 entries: 100 runnable cases plus baseline-only
architecture provenance. All 97 prior entries and 35 packaged entries are preserved.
The census records every other runnable case (99), including the earlier aggregate
censuses and the three new focused scenarios. It forwards real ESM and CJS native
Effect loggers/tracers, captures custom Logger.make deliveries and scoped loggers,
and records span names/parents and start/end order with per-case sequential IDs.
Only variable wall timestamps, fiber IDs, random trace/span IDs and stack frames
are excluded; ordered arguments, native errors/causes and stable stack headlines remain.

All audit defects run from one command, with immutable baseline comparison first:

```sh
TMPDIR="$PWD/.cache/tmp" node --import tsx apps/desktop/test/desktop-downloads-characterization/run.mjs \
  --mutations "$PWD/.cache/downloads-all-mutations.json"
```

This includes all 34 audit defects and the original/extra discriminators. Receipts
and console lines name each as `round-1/M01` through `round-1/M20` or
`round-2/N01` through `round-2/N14`. The runner requires all 34 unique names in a
full mutation run. Add `--audit-only` for just the 34 audit mutations after the
full source comparison; `--reverse` reverses source observation order.

The new diagnostic trace is compact JSON text containing the existing `observed`
lossless tagged tree, inside each named census row's `trace` field. Parsing that
string recovers every event and argument, including own undefined, null, key order
and non-finite values. No event sampling, hashing or sorting replaces the trace.
Contained temporary transfers use gzip through the same foundation scratch IO
boundary, and are decoded to ordinary JSON at the requested receipt destination;
this avoids the helper's 64 MiB stdout buffer without increasing limits or weakening
path admission. The public expected values are ordinary JSON with the same digest
and inventory admission checks.

The scoped-argument oracle is the union with the preserved FIX1 diagnostic-line
census: six cross-realm TypeError arguments in the original scenarios have their
full native shape there. The new native trace records those deliveries and their
ordering; it does not replace the richer existing argument observations. Native
Effect log arguments/causes are recorded in the new census. See the handoff's
scoped-error coverage references when inspecting the union.
