# Parties account discovery and sharing

**Delivered · 17 decisions recorded · [Completed plan](../../goals/parties-offline-review/PLAN.md) · [Verification](../../goals/parties-offline-review/history/2026-12-26-delivery.md)**

Benjamin [confirmed the offline review brief](../../explorations/parties-social-footprint/BRIEF.md)
on December 25 and [activated delivery](../../explorations/parties-social-footprint/CAPTURE.md)
on December 26. The [follow-up decisions](../../explorations/parties-social-footprint/README.md#trail)
record the correction flow and the packaged check. See the
[adapter limits](../../explorations/parties-social-footprint/research/01-adapter-boundaries.md)
for supported fields and coverage. The [desktop guide](../party-account-review.md)
explains how to review, correct and share selected records.

The seven stages cover offline review, participant imports, Discord and
GitHub connections, bounded discovery, ranking, the Sigma graph and live
sharing. External search and paid extraction depend on a measured gap.

Help a participant bring together their accounts, see why each was suggested,
check the effect on their media, and choose records a friend's agent can read.
The gallery still opens locally. Discovery starts with a deliberate action on
one Party. The owner can still link a known account directly.

The December 25 package in `~/Downloads/SOCIAL_FOOTPRINT` supplies the feature description.
Read its README, implementation brief, research report (§§4, 7–12), repository
audit and design review together. Use the tool catalog for individual adapters.
The seed inspected `1fe906ea`. This plan checks the code at `9f644939` against
the [library decisions](party-library/00-status.md) and
[social collection decisions](party-library/11-social-collection.md).
The explicit Discover action extends the earlier deferral of suggestions
in [the original linking decision](party-library/00-status.md#d5--link-accounts-explicitly-in-batches).
The earlier [publisher study](../../explorations/party-media-discovery/README.md)
stays parked.

**Library baseline.** The [store](https://github.com/kriegcloud/VidBee/blob/17e6c121b6140f50aad37539ae0c4f947e4952a5/apps/desktop/src/main/lib/parties/PartyStore.ts)
in the delivered build migrates through version 22, following Websites
in version 20 and [face review](../../goals/party-face-review/SPEC.md) in version 21.
[Version 15](https://github.com/kriegcloud/VidBee/blob/17e6c121b6140f50aad37539ae0c4f947e4952a5/apps/desktop/src/main/lib/parties/PartySchema.ts#L823-L828)
distinguishes former handles from current accounts. [Version 17](https://github.com/kriegcloud/VidBee/blob/17e6c121b6140f50aad37539ae0c4f947e4952a5/apps/desktop/src/main/lib/parties/PartySchema.ts#L880-L896)
records the accounts and posts needed to undo a restored name.
Version 22 adds account review, sharing selections and history for known captions and comments.
Version 23 came after this delivery. It joins [whole visits for faces](../audits/2026-12-26-party-faces-review.md).
Preserve historical accounts, their files and their existing correction
actions. Retiring a linked account keeps its ownership. Unlink removes it.
The one-at-a-time decision in D13 concerns current profile acceptances.
The existing Undo for a batch of former names remains separate.

## First delivery · offline review

**Locked by Benjamin (D1–D4, D13–D16).** The original Accounts screen let
the owner select saved profiles and pasted URLs, preview their combined
effect and apply a link. Offline review adds explanations and saves
decisions so the owner can leave and return after a restart.

| Step | Existing behavior and code | Review requirements |
| --- | --- | --- |
| Select a Party and open Accounts | [PartyAccounts](../../apps/desktop/src/renderer/src/pages/parties/PartyAccounts.tsx) and [revision-aware reads](../../apps/desktop/src/renderer/src/pages/parties/PartyQueries.ts) | Put **Discover accounts** beside **Add links**. Show unfinished reviews without starting any jobs. |
| Choose inputs | [Offline URL parsing](../../apps/desktop/src/shared/PartySourceUrls.model.ts), [batch rules](../../apps/desktop/src/renderer/src/pages/parties/PartyAccounts.model.ts) and [ResolveAccounts](../../apps/desktop/src/shared/Parties.rpc.ts) | Retain who supplied each input. Use the current limit of 100 URLs, 2,048 characters each. Show invalid, duplicate, ambiguous, already linked and conflicting rows individually. |
| Save the review | [Parties models](../../apps/desktop/src/shared/Parties.model.ts), [library schema](https://github.com/kriegcloud/VidBee/blob/17e6c121b6140f50aad37539ae0c4f947e4952a5/apps/desktop/src/main/lib/parties/PartySchema.ts#L17) and [store](../../apps/desktop/src/main/lib/parties/PartyStore.ts) | Model run, seeds, evidence versions and origins, candidate support, contradictions and decisions before services. Append migration 22. The existing temporary `discovery` table belongs to file scans. |
| Decide | [Directory](../../apps/desktop/src/main/lib/parties/PartyDirectory.ts), [session](../../apps/desktop/src/main/lib/parties/PartySession.ts) and [account worker](../../apps/desktop/src/main/lib/legacy/PartyChangeWorker.entry.ts) | Show platform, URL, known ID, reason, contrary evidence and media impact. Accept selected eligible rows through preview and apply. Defer keeps a candidate pending. Reject suppresses it across reruns for this Party. |
| Return to the library | [Host](../../apps/desktop/src/main/lib/parties/PartyHost.entry.ts) and [operations](../../apps/desktop/src/main/lib/parties/PartyOperations.ts) | Refresh accounts, media and folder assignments through the existing path. Preserve correction history, undo and collection cancellation. Leave mapping, downloads and moves as separate actions. |

**Acceptance must survive a crash.** Bind the existing two-minute preview to the
client, draft and library revision, plus candidate and evidence versions. Check
ownership and contradictions again in the write. Save the decision, account
change and durable receipt together under one request ID. A retry returns that
receipt. [Review receipts](../../apps/desktop/src/main/lib/parties/PartyDiscovery.ts)
survive restart in SQLite.

Link previews must use the database connection that holds the temporary file
scan results. The [worker command](../../apps/desktop/src/main/lib/parties/PartyChangeWorker.model.ts)
carries the draft and revision for commit. A review also carries the
[selection](../../apps/desktop/src/shared/PartyDiscovery.model.ts)
with the IDs and versions needed to check it in that same write.

**Two details matter for mixed batches (D3).** The [original paste helper](https://github.com/kriegcloud/VidBee/blob/9f644939b1aaf2661165cb7e51caa71130348622/apps/desktop/src/renderer/src/pages/parties/PartyAccounts.model.ts#L8-L14)
removed exact repeats. Review keeps each input position so the owner
can see which row it duplicates. Only the eligible selection enters preview.
When two saved accounts share a recycled handle, the [existing picker](https://github.com/kriegcloud/VidBee/blob/9f644939b1aaf2661165cb7e51caa71130348622/apps/desktop/src/renderer/src/pages/parties/PartyAccounts.tsx#L750-L770)
offers a separate preview by account ID. Preserve that path. A pasted URL
alone cannot choose between them, as the [split-account test](https://github.com/kriegcloud/VidBee/blob/9f644939b1aaf2661165cb7e51caa71130348622/apps/desktop/test/parties/PartyStore.spec.mjs#L949-L961)
demonstrates.

When only a former handle for this Party matches the pasted URL, keep that
row visible outside the bulk preview. Explain the choice between **Restore**
and linking a separate current account. Preview the chosen action separately
and let the other eligible rows proceed. A name alone cannot distinguish a
returning account from someone else using the handle.

Follow the existing [owner agent parity decision](../../goals/mcp-agent-parity/SPEC.md).
Give each new Parties procedure an owner MCP tool using the same Effect schema,
host operation and preview checks as the window. Extend the
[procedure-to-tool test](../../apps/desktop/test/mcp-parties.spec.ts).
The friend's read-only view in step 7 uses a separate set of tools.

**Example.** The owner pastes three valid profile URLs, one invalid URL and an
account owned by another Party. They select two of the three valid profiles
and see the combined media impact. After they accept, the third remains
pending and the other two rows explain their problems. Returning tomorrow
shows the two accepted decisions. Transferring the other Party's account
still requires a separate correction.

If one accepted account was a mistake, open **Unlink** from its review
history and preview that account's current media impact. Leave the other
accepted links in place. If the owner changed, show the new state and block
the stale action. After linking a current profile, [Undo can still refer to an earlier transfer](https://github.com/kriegcloud/VidBee/blob/9f644939b1aaf2661165cb7e51caa71130348622/apps/desktop/test/parties/PartyStore.spec.mjs#L685-L704).
Keep it separate from this action.
After Unlink succeeds, mark the original acceptance **Withdrawn**. Keep it
in history across restarts and repeat pastes. Reopen only on request or a
material identity change, showing what changed. A fresh acceptance still
requires a preview.

## Agreed order after review

The main sequence follows D12. Search and extraction are conditional trials
alongside it. Either can be skipped without blocking the next delivery.

| Order | Slice | Scope and proof |
| --- | --- | --- |
| 2 | Participant anchors | Include selected vCard/jCard import (D2). Preview the categories in an Instagram JSON export first (D10). Consider explicit links from one confirmed profile. Preserve the declaring source, import date and parser version. Replay overlapping imports without duplicates. Bound archive paths, entries and expanded bytes. |
| 3 | Official accounts | Discord connections first, then GitHub social links (D5). Consider Bluesky DIDs, Mastodon actor URIs and YouTube channel IDs later. Test what each actually returns. Account control, a declared link and a reviewed claim are distinct facts. |
| 4 | Bounded username discovery | Use the two sidecars on demand for selected sites (D6). No automatic follow-up searches. Set request, byte, page, time and result caps. Checkpoint and cancel. Keep failed, blocked and ambiguous responses out of confirmed links. |
| Optional after 4 | Search | Try one search source only for a demonstrated gap after the local tools (D11). Compare incremental useful results and time spent reviewing them. |
| Optional after search | Measured extraction | Proceed only if search left that measured gap open (D11). Compare one provider on additional useful records, review time and settled cost. Reserve and reconcile units. A timeout can leave billing unknown. No provider, signup or spend is selected. |
| 5 | Evidence ranking | Rank for human review using independent origins, dated facts and already confirmed neighbors. Count three copies of one bio once. Exclude the proposed link when scoring it. Show conflicting and missing evidence. Leave probabilities unset. |
| 6 | One Connections view | Use Graphology and Sigma for a one-hop view centered on the Party (D7). Show edge direction, date, coverage and **Why linked?**. Keep the same review actions available from a keyboard-accessible list. Keep edits in the list and evidence panel. |
| 7 | Records for a friend's agent | Start with owner preview and a live read-only MCP view for one friend (D9). Offer separate selections for facts, accounts, media previews, relationships and evidence explanations (D8). Verify that omitted records cannot change visible results. |

## Rules that apply across slices

- Keep `parties.db` authoritative. Each account has at most one confirmed
  Party owner. Rebuild affected views explicitly during a
  migration. Keep opaque local IDs, nonunique handles and typed string IDs
  scoped to the provider, app or instance. Retain original values and dates.
  Separate platforms get separate accounts. A same-site join remains a
  one-level reconciliation for accounts with the same owner. A shared account
  can belong to a collective.
- Capture versioned observations from the first run. Preserve source time and
  acquisition time separately. Older captions and comments may have been
  overwritten. Import only the known current value with that limitation.
  When evidence disappears, recompute dependent suggestions and retain
  independently supported facts. Keep tentative matches out of `owl:sameAs`.
- [Social ingestion](../../apps/desktop/src/main/lib/parties/PartySocial.ts)
  keeps file tags more specific than post or listing tags. Follows, mentions
  and resemblance cannot establish ownership or appearance. Verified byte
  equality collapses copies while retaining sources. Similar files keep
  separate judgments.
- Profile mapping covers more sites than the [social reader](../../apps/desktop/src/main/lib/parties/PartyCollection.model.ts),
  which accepts Instagram, Facebook, TikTok and VSCO. Use the existing
  [process boundary](../../apps/desktop/src/main/lib/legacy/PartyCollection.driver.ts)
  for supervised Python work later. Main owns the Party, job limits and
  credentials. Model each adapter's supported fields and pagination. The
  [collection finish path](../../apps/desktop/src/main/lib/parties/PartyCollections.ts)
  can map zero rows to unavailable. Distinguish a verified empty list from
  partial, private, blocked, rate-limited, unsupported and failed reads. Only compare
  equivalent complete lists. A count supplies no individual follow edges.
- Follow the [provider settings pattern](../../apps/desktop/src/main/lib/ai-store.ts)
  to show connection status in the window and keep credentials in main.
  If OS encryption is unavailable, keep new credentials in memory for the
  session. The [existing AI helper](../../apps/desktop/src/main/lib/ai-secrets.ts)
  can fall back to plaintext. Keep credentials out of job arguments, logs
  and exports. Treat imported text as source data, including in agent tools.
- The [JSON-LD projection](../../apps/desktop/src/main/lib/parties/PartyGraph.ts)
  and [whole-library export](../../apps/desktop/src/main/lib/legacy/PartyExport.driver.ts)
  stay local to the owner. Build a friend's view from selected rows before
  counts, search, traversal, evidence, thumbnails and links. Use a distinct
  client ID per friend. Keep the [owner MCP client ID](../../apps/desktop/src/main/mcp/party-tool-runtime.ts)
  (`-1`) and the owner's token exclusive to owner tools.
  Bind cursors and caches to the friend, selection and revision. Changing or
  stopping a live selection invalidates old reads. A sent copy stays with the
  recipient. Use metadata-free previews by default. Keep library, publisher
  and revision with any exchanged records. Imported claims remain attributed
  observations until reviewed locally.

## Dependency inventory for this pass

Exact versions live in the [root catalog](../../package.json).
[Desktop](../../apps/desktop/package.json) references the JavaScript packages
with `catalog:`. The inventory includes libraries for possible future
adapters. The [adapter study](../../explorations/parties-social-footprint/research/01-adapter-boundaries.md)
lists the sources available in this delivery.

| Installed on December 25 | Intended use |
| --- | --- |
| `@atproto/lex` 0.8.5, `masto` 8.0.1, `@octokit/rest` 22.0.1, `googleapis` 191.0.0 | AT Protocol Lexicons and XRPC, Mastodon via masto.js, GitHub and YouTube. |
| `microformats-parser` 2.0.6, `cheerio` 1.2.0, `tldts` 7.6.10 | Parse h-card, rel=me, explicit links and domain boundaries while preserving platform-specific locators. |
| `ical.js` 2.2.1, `libphonenumber-js` 1.13.19 | Selected vCard/jCard fields and phone formatting with country context. Preserve the supplied value. |
| `exiftool-vendored` 39.6.0 | Inspect media metadata with original timestamps and timezone uncertainty. |
| `graphology` 0.26.0, `sigma` 4.1.4 | A rebuildable in-memory graph and the chosen WebGL renderer. |
| `n3` 2.13.12 | Read and write RDF formats such as Turtle and N-Quads. The existing SQL-generated JSON-LD export has no general RDF reader/writer. |
| `maigret` 0.5.0, `socid-extractor` 0.0.27 | Optional username leads and parsing fields from already collected responses. Neither can write a claim. |

The [desktop setup command](../../apps/desktop/scripts/setup-party-sidecars.js),
`bun run --cwd apps/desktop setup:party-sidecars`, checks the catalog against
the [Python lock](../../apps/desktop/party-sidecars/uv.lock) before running
`uv sync --locked`, as the [yt-dlp build](../../apps/desktop/scripts/build-vendored-ytdlp.js)
does. The lock pins the distribution hashes, which cover Maigret's bundled
site rules. On Linux the commands are `maigret` and `socid_extractor` in
`apps/desktop/party-sidecars/.venv/bin/`. This environment stays outside
the app resources and the separate yt-dlp environment.

The Linux build runs the same setup with `--package`. It uses the already
staged Python runtime and a separate `.packaged` directory. The
[packaging rules](../../apps/desktop/electron-builder.yml) copy the locked
libraries, `pins.json` and `worker.py` to `resources/party-sidecars`.
The [driver](../../apps/desktop/src/main/lib/legacy/PartySidecar.driver.ts)
uses `resources/face-recognition/runtime/bin/python3` in isolated mode.
The worker reads the matching `lib/pythonX.Y/site-packages` directory and
checks both package versions against the pins before loading them.
Development installs and the user's PATH are unnecessary for the packaged readers.

Maigret 0.6.0 through 0.6.7 require the excluded `curl_cffi`. Release 0.5.0
requires socid-extractor 0.0.27 and caps `certifi` below the
[security fix for compromised certificate authorities](https://osv.dev/vulnerability/GHSA-6q48-6c7w-9gw2).
The [uv override](../../apps/desktop/party-sidecars/pyproject.toml) lets Requests
use the catalog's patched `certifi` bundle. Setup checks that pin too.
`uv pip check` still reports Maigret's published upper bound. Remove the
override when a compatible Maigret release accepts a patched bundle without
requiring `curl_cffi`. Live site coverage remains unmeasured.
Leave the existing downloaders, FFmpeg/ffprobe and Playwright alone.
This checkout lists `sharp` among trusted packages only. No additional copy
was requested or added.

## How to tell whether the work helps

First prove with isolated fixtures that restart and replay preserve decisions,
stale previews fail, rejected rows stay suppressed and a mixed batch never
silently transfers another Party's account. Upgrade a v14 fixture with split
handles, a v15 fixture with current and historical rows and a v17 fixture
with a restored name. After upgrading the v17 fixture, verify that
[Undo returns the name and its posts to the prior account](https://github.com/kriegcloud/VidBee/blob/9f644939b1aaf2661165cb7e51caa71130348622/apps/desktop/test/parties/PartyStore.spec.mjs#L2104-L2130).
Exercise forget, recovery, folder refresh and tag refinement.
Test a mixed paste where one URL matches a former handle. Accepting the
other rows must leave Restore available and preserve the former account's
files. A new claim between preview and commit must invalidate the preview.
Extend the [Parties tests](../../apps/desktop/test/parties) and
[account UI tests](../../apps/desktop/test/party-accounts.spec.ts).
Verify that opening, returning to or refreshing a Party issues no network
requests. After the desktop and owner MCP source tests, run one
[isolated packaged journey](../../scripts/desktop-foundation/README.md#parties-desktop-checks)
with a disposable profile. Accept two accounts, defer another and reject
a fourth. Restart with the same test library. Verify all four outcomes,
then preview and unlink just one accepted account. Check that the other
stays linked, the withdrawn decision stays in history and a repeated paste
leaves it out of the queue. Report this result separately from source tests.

For later adapters compare newly confirmed accounts, useful media and actual
edges per review minute against the same disclosed baseline. Report false links,
duplicate origins, gaps, and settled costs separately. Stop an adapter trial if
it adds no useful records. Test friend views with omitted parties, changed
selections, stale cursors and a multi-person photo.

## Decision log

Benjamin answered through the structured interview on 2026-12-25. The
decision numbers below belong to this plan. The earlier library has its own
numbering.

### D1 · First slice

Benjamin chose “Review saved profiles and pasted URLs offline, with accept,
reject, defer and restart recovery.” I recommended this because Accounts
already handles both inputs and previews their effect. Saving the reasons and
decisions gives every later source the same review path. Saved profiles alone
would skip mixed input. Export parsing and live connections can follow once
the offline flow survives a restart.

### D2 · Contact import

Benjamin chose “Keep the first slice to saved profiles and pasted URLs, then
add selected vCard/jCard import with participant inputs.” I recommended a
separate selection step because one file can contain several people, stale
numbers and conflicting links. Use `ical.js` there, keeping the original
fields and treating them as supplied observations.

### D3 · Mixed batches

Benjamin chose “Preview and accept selected eligible rows together, keeping
problem rows visible for separate action.” I recommended this so one invalid
URL cannot stall the rest and a bulk link cannot silently take an account
from another Party. Keep the original input list and per-row reasons. Only
the selected eligible subset enters the existing impact preview. A later
conflict invalidates that preview and requires a fresh selection or preview.
Transfers stay in the existing correction flow.

The paste in **Manage accounts** follows this rule since
[websites were added](party-library/15-party-websites.md#w1--build-websites-and-unblock-mixed-batches-together).
[Persistent review](../../apps/desktop/src/main/lib/parties/PartyDiscovery.ts)
adds resumable decisions while Add links retains its direct save path.

### D4 · Reopening a rejection

Benjamin chose “Reopen manually or on new identity evidence, showing exactly
what changed.” I recommended this to respect a rejection across repeat runs
without hiding a different account behind a recycled handle. Keep the original
decision for that Party. Manual restore or a materially different identity
observation, such as a changed namespaced ID, can put the suggestion back
into review with the previous and new evidence side by side. A copied bio,
another provider repeating the same assertion or a later fetch alone cannot
reopen it. Reopening never accepts the account.

### D5 · First official connections

Benjamin chose “Discord connections, then GitHub social links for
cross-platform account discovery.” I recommended Discord because one sign-in
can supply several declared external IDs. Use the participant's own identity
and connections, preserving type, native ID, verification, visibility and
revocation. Keep the friends list out of this step. Then use GitHub's profile
and social links to check declared URLs. Retain the origin of each link and
send it to review. Neither step confirms another account by itself.

### D6 · Python sidecars

Benjamin chose “Use both on demand with selected sites, hard limits and no
automatic follow-up searches.” I recommended keeping them optional after
official connections because the compatible pins have older site rules.
Maigret may suggest accounts for explicitly selected handles and sites.
Socid-extractor parses responses already available to VidBee. Cap requests,
bytes, pages, elapsed time and results, support cancellation and never expand
a returned link automatically. Missing tools leave offline review usable.
Check fixtures and packaging before offering either tool in a desktop build.

### D7 · Graph renderer

Benjamin chose “Sigma with Graphology for exploration, with decisions in the
list and evidence panel.” I recommended this pair because the graph is for
understanding a focused neighborhood and both imports bundled successfully.
Keep decisions and corrections in accessible controls using the established
previews. Direct graph editing is outside this slice. Use one renderer and
leave Cytoscape out.

### D8 · What a friend's agent receives

Benjamin chose “Selected facts, accounts, media previews, relationships and
evidence explanations, each chosen separately.” I recommended these separate
choices so the agent can explain a link using only included sources. Choosing
a Party adds no other rows automatically. Both endpoints of a displayed
relationship must be present. If a supporting source was left out, omit its
details and any clues to hidden records. Send previews stripped of embedded
metadata. Keep originals, raw provider payloads, local paths, credentials
and file digests out of the first share.

### D9 · First sharing method

Benjamin chose “Live read-only MCP first, with owner preview and corrections
reflected on the next read.” I recommended this so the owner sees exactly
what each friend sees and corrections take effect without sending a new file.
Use the same selected records for the preview and the live response. Dropping
a record or stopping the selection affects subsequent reads, including cached
pages. A portable snapshot can wait until there is demand for offline exchange.

### D10 · First participant archive

Benjamin chose “Instagram JSON first, previewing the available profile,
connection and media categories.” I recommended this because Instagram already
has post, tag and directed follow handling in Parties, while ordinary personal
accounts have gaps in official API coverage. Alongside selected contacts,
start with one owner-selected archive. Show present and missing categories
before import. Preserve the export owner, date and member origin. Repeat
imports must not duplicate evidence or create relationships from counts.

### D11 · External search and paid extraction

Benjamin chose “Try one search source only for a measured gap, then one
extractor only if the gap remains.” I recommended this so a vendor never
blocks reinforcement, the graph or sharing. Compare against imports, official
connections and local tools on the same participant set. Identify the missing
field or record, measure new confirmed results and review minutes, and stop
when there is no useful increment. Any future paid pilot needs its own
budget decision. No provider, account or spending was authorized here.

### D12 · Delivery order

Benjamin chose “Bounded discovery → ranking → Sigma graph → friend sharing,
so each view builds on reviewed evidence.” I recommended that sequence after
offline review, participant inputs, Discord and GitHub. It gives the graph
evidence to explain and the owner a way to inspect the records before sharing.
The two optional provider trials run separately only when D11 applies.

### D13 · Correcting an accepted account

Benjamin chose [“Preview Unlink for one account at a time from review history”](../../explorations/parties-social-footprint/decisions/2026-12-25-correct-accepted-links.md).
I recommended this because a fresh preview shows what would leave the library
and preserves the other accepted accounts. A batch reversal can wait.

### D14 · Returning after Unlink

Benjamin chose [“Keep it in history until I reopen it or the identity evidence changes”](../../explorations/parties-social-footprint/decisions/2026-12-25-after-unlink.md).
I recommended this because an unlink withdraws a previous decision without
implying that the owner rejected the account. Seeing the same suggestion
again on the next run would undo the point of taking it out of review.

### D15 · First delivery and verification

Benjamin chose [“Include one isolated packaged restart and correction check after the desktop and owner MCP tests”](../../explorations/parties-social-footprint/decisions/2026-12-25-offline-review-scope.md).
I recommended this because the worker commits the account changes, the
window reloads them and only a restart proves the packaged application can
recover decisions without its old in-memory session.

### D16 · A pasted URL matches a former handle

Benjamin chose [“Review that row separately and let the rest of the batch proceed”](../../explorations/parties-social-footprint/decisions/2026-12-25-former-handle-review.md).
I recommended this when the Party has a former handle and there is no current
account at that address. Linking a separate current account can block Restore.
The owner needs to see that consequence before choosing.

### D17 · Brief confirmation and stopping point

Benjamin chose [“The brief matches. Keep the plan open without starting a goal or implementation”](../../explorations/parties-social-footprint/decisions/2026-12-25-offline-brief-confirmation.md).
I recommended this because the first delivery covers review, recovery and
correction before adding imports or network sources.

## Optional extensions

The seven agreed stages are complete. These extensions depend on evidence
from later use.

- Choose later platform adapters and any external provider only after measuring
  what imports, Discord, GitHub and the local tools miss. No spend is planned.
- Evaluate live site coverage separately from parser fixtures. Revisit the
  site list or the Linux packaging choice only for a demonstrated need.
- Tune ranking and graph layout against the reviewed examples. Decide whether
  to add portable snapshots only if friends need offline copies.

D15 bounds the first packaged check. The subsequent
[delivery request](../../explorations/parties-social-footprint/CAPTURE.md)
extends through the seven stages, the main branch and the workstation build.
