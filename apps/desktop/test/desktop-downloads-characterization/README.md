# Downloads current-build observations

This is lane O's pre-change oracle for the frozen phase 9.1 design. It executes
actual application modules through the foundation source loader with explicitly
injected filesystem, process, Electron, queue, clock and downstream-owner hosts.
No implementation algorithm is copied into an expected-result builder. Tagged
observation trees preserve key order, own undefined, null, NaN and Infinity.
Only the exact checkout root in observed preload options becomes `<repo>`.

Run from the checkout with pinned Node 22.23.4 and installed frozen dependencies:

```sh
TMPDIR="$PWD/.cache/tmp" node apps/desktop/test/desktop-downloads-characterization/run.mjs
TMPDIR="$PWD/.cache/tmp" node apps/desktop/test/desktop-downloads-characterization/run.mjs --mutations "$PWD/.cache/downloads-mutations.json"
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

This suite is a partial characterization inventory, not completion of section 12.
It does not certify the new Downloads RPC contract, token barriers, reply cuts,
shared admission graph or new native implementations. Those are absent on the
recording build and require the responsible implementation lanes. Physical native,
remote authenticated and other-platform observations cannot be obtained from this
contained Linux headless profile. The inventory names additional executable
coverage that is still owed; existing tests are not silently counted as new proof.
