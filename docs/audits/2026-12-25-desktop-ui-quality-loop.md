# Quality review fix loop — desktop interface, 2026-12-25

Scope: the whole VidBee Desktop interface except Parties: the app frame and
shared controls, Home and the download dialogs, Subscriptions, Transcript, Chat,
the player, the picture editor, Settings, About and all 14 languages. Parties
has its own review and its own pull request.

## Result

| | |
| --- | --- |
| Baseline commit | `fd2b395f` (`main`) |
| First reviewed head | `55818263` |
| Last code commit | `3ee3bd48`, then two merges of `main` up to `3e8ad923` |
| Base of the pull request | `main` `b83e9108` |
| Rounds | 3 of a budget of 3, then one more reader for the last repairs, in four reads that found 5, 5, 4 and 5, and a confirmation without a finding |
| Findings | 314 |
| Fixed here | 265 |
| Handed to the Parties loop | 36, see `docs/audits/2026-12-25-parties-quality-loop.md` |
| Rejected with a reason | 2 |
| Backlog | 11, all non-blocking |
| Waivers | none |
| Required findings open | 0 |

The findings came from four places: 96 from the source audit, 56 from the first use
of the packaged app, 63 seen while fixing, and 99 from the reviewer panel (42, 24
and 14 in the three rounds, 19 from the extra reader).

Codex agents used the packaged app through Freefall on private virtual displays
with synthetic data, and read the source against the `better-ui`,
`design-taste-frontend` and `interface-design` rules. Benjamin settled the eleven
questions of product behavior that came out of it. The owner's screen, profile and
running application were not touched.

Reviewer panel: the ten roles of the loop, paired so that every checklist was
kept, followed by one reviewer whose only task was to disprove the findings. In
round 3 two Codex testers also repeated 40 earlier repairs in the packaged app.
37 worked. Two did not, came back as V3A-02 and V3B-01 and are fixed. The testers
could not reach the last one, the range field of the playlist picker (SH-02). A
later check in the final package showed that it works.

The extra reader checked the repairs of round 3 against the running code. Ten held.
Its five findings: a proxy password with a double quote stayed readable in a problem
report (RC-01), a long line made the report slow (RC-02), links on the Parties page
lost their ink color (RC-03), a harmless address is hidden too (RC-04, accepted), and
a click on the tray icon during a quit opened a new window (RC-05).

The last look at the packaged app found one more: the GitHub button of a failed
download put the raw command, with the sign-in of the proxy, into the text of a
public issue. `main` does this too. It is fixed here and has its own test.

The extra reader then read these last repairs as well. They held, but the reader
found five more, one of them required: a proxy password with a quote or an angle
bracket still reached the AI agent, because the address was cut at that sign before
it was cleaned (AN-01). Secrets also stayed readable in fragments and encoded
addresses (AN-02), in the report of the download engine (AN-03) and in signed media
addresses (AN-05). These four are fixed, and their tests fail against the old code.
AN-04 is in the backlog.

The third read ran 3,553 proxies through the real download engine. It found one more
required gap: with an e-mail address as the user name and a quote in the password,
one error message of the engine still showed the password (AN-06). Three small ones
came with it: a backslash in front of a quote, an option name at the end of a line
that hid the next line, and a check that took 5 seconds on a text with 80,000 open
quotes. All four are fixed in `6107f3db`, and their tests fail against the old code.

The fourth read ran 5,992 proxies through the same engine and two other tools, and
found rare cases only. A proxy address with a backslash was accepted and cut there, so
a part of its password stayed readable (AN-07). Settings now refuse such an address,
as they do for "/", "?" and "#". Python writes a text that holds both kinds of quotes
with a backslash, and the address ended there (AN-08). A line with many escaped quotes
made the report slow (AN-09), and so did a very long option in a command for an agent,
which `main` does too. The agent also got no reason when it named a file such as
"-Live- in Berlin.mp4". All five are fixed in `3ee3bd48`, and their tests fail against
the code before it. 3,434,112 generated texts, made without the cases of AN-04, show no
part of a password. The same check finds about 315,000 in the code before it.

At the end the reader ran 6,144 proxies, all accepted by the new rule, through the
engine once more and confirmed that commit. Of 2,079 messages with a password in them,
only the cases of AN-04 still showed a part of it.

Reviewers never edited files.

### Checks

Source checks at `3ee3bd48`, every part of `bun run test` on its own, on `tbk-worker`,
a machine that other agents kept busy:

| Part | Result |
| --- | --- |
| `check`, `port:check`, `deps:check` | pass |
| `test:shell`, `test:parties:readers`, `test:foundation`, keyring and cookies, `test:subscriptions` | pass |
| D1 node tests | 5910 pass |
| `browser-capture-legacy`, audit and unit | 328 pass |
| `test:parties` | 1004 pass, 1 time limit |
| `test:transport` | 4532 pass, 35 time limits |
| `test:services` | 140 pass, 2 time limits |
| `test:audit:other` | 725 pass, 1 time limit |
| Package tests with Turbo | 1835 pass, 1 time limit |
| Large Vitest run | 1435 pass, 2 time limits |
| `build:linux`, `build:extension`, CLI build with `verify-dist` and its tests | pass |

No failure was a wrong value. Seven of these tests also time out on `main` `8c30fd09` on
that machine. The others passed when they ran again.

Source checks at `3e8ad923`, on `DankStation`: `check`, `port:check`, `deps:check`,
`packets:check`, `test:shell` and the language checks pass. The comment with the gate
receipts on the pull request has the full run for the head that is proposed.

Packaged proof at `3e8ad923`, on `DankStation`:

| Part | Result |
| --- | --- |
| `test:golden` | 635, 4 and 81 cases, no difference, exit 0 |
| `test:golden --downloads-only` | 81 cases, no difference, exit 0 |
| Hand check of the report, the proxy field and the face dialog | 22 of 22 |
| Hand check of the websites of a party, new on `main`, light and dark | 52 of 52 |

The local speech recognition part of the goldens was skipped, because no models were given.

## What the loop changed

- **Questions before anything is lost.** Deleting a file from one row, removing a
  subscription, a key, a provider or a skill, and leaving the picture editor with
  unsaved edits all ask first. Removing a playlist keeps its files by default.
- **Failures say what to do.** One table maps errors to a sentence in the app
  language, and Home, the rows, the dialogs and Subscriptions share it. Settings
  report a failed save. A failed page keeps the window frame around it.
- **Nothing the user typed is lost.** Chat drafts, caption texts, proxy addresses
  and a failed link stay in place after an error. A caption text survives when its
  line scrolls away, and a typed proxy is saved when the app quits with Ctrl+Q.
- **Sign-ins stay private.** A proxy or link with a password is shown to the AI
  agent and written to problem reports without it. The prefilled text of a public
  GitHub issue follows the same rule. The few error texts in which a part can still
  show are in the backlog (AN-04).
- **Keyboard and screen readers.** Dialogs opened from menus and popovers give
  the focus back to where it came from. A button that switches itself off or
  disappears hands the focus on. Every control has a name.
- **Languages.** Each language has exactly the plural forms it needs, one form of
  address and no left-over English sentences. Arabic pages are mirrored, while
  paths, addresses and playback run from left to right.
- **Look.** Dark styles follow the theme chosen in VidBee, switches use the app
  green and show their off state, provider cards share one height, and menus and
  dialogs stay inside the window and above its drag areas. Green text has enough
  contrast in both themes.
- **Downloads.** Direct links with an unknown codec are accepted, the chosen
  quality survives a look at the other tab, and a group header stays while its
  downloads start and finish.
- **True promises.** No text says that a transcript is made on this computer when
  Cloud is chosen, and the button in "Add URL" reads "Download Now" when it starts
  downloads at once.
- **Links.** A window link opens only web pages and mail addresses.

## Backlog

Non-blocking findings that remain, highest value first.

### P3

- **Playback without a control.** A started video keeps playing on Chat,
  Subscriptions, Settings and About, where the playback bar is hidden by rule
  (`shouldShowPlaybackBar`). Whether to show the bar or to pause is a product
  question. Same on `main`.
- **Retry of a missing single video (R1-A03)** uses the one-click settings
  instead of the choices of the first download. `main` has stored `task.input`
  that could be used.
- **Two buttons can read "Retry 1 failed" (OW-35)** and mean different things: the
  notice and the group header.
- **Words for the transcript differ within a language (R1-G08).** A glossary per
  language would settle it.
- **The tracked CLI bundle is stale (R1-F03).** `apps/cli/dist` does not match its
  source on `main`, and no check compares them.
- **Two download checks are broken on `main`:**
  `apps/desktop/test/desktop-downloads-characterization/run.mjs` ("Cannot read
  properties of undefined (reading 'ast')") and two cases of
  `desktop-downloads-d1-load.spec.mjs`. No npm script runs either.
- **Tests that only measure how busy the machine is.** These keep the 5 s default
  and time out under load, on `main` too: `files-activation-i3b.spec.mjs`,
  `renderer-transcript-playback-ui.spec.ts`, `settings-model.spec.ts`,
  `parties/PartyChanges.spec.mjs`, `subscriptions/SubscriptionIntegration.spec.mjs`,
  `transcription/TranscriptScreen.spec.mjs` and `services-corpus/review.spec.mjs`.
  The stream tests in `foundation-transport.spec.ts` have limits of their own. The
  "very long line" test in `packages/task-queue` allows 2.5 s for a line and once
  needed 2.59 s there. `ccc825bc` gave two other specs more time.
- **A connection timeout is tried once, a lost connection five times (OW-62).**
  Both now read as a lost connection. The retry rule in `packages/task-queue` is
  pinned by a characterization test, so a change there is a decision of its own.
- **A profile folder without write permission stops the app from starting**, with
  no message.
- **A quit may hang when stopping the services fails.** A suspicion of the extra
  reader, not reproduced. The bootstrap test pins this behavior to the frozen
  original, so it is not counted as a finding.
- 351 translation keys are not used by any code.
- Quitting with unsaved picture edits drops them without a question.
- Opening a row menu selects the row and leaves it selected.
- Focus is lost when a waiting recovery request is cancelled, and in switches and
  checkboxes that are disabled while they save (skill details, cookie sources).
- After Enter or Escape in the caption editor the focus does not go back to the
  line.
- After "Try again" on the player notice, and after "Delete file" in the dialog of
  an open transcript, the focus goes to the page (OW-59).
- The line that sums up running jobs counts a failed one as finished (OW-60).
- A problem report also hides part of a harmless address when its path has an "@",
  such as `http://nas:8080/videos/talk@1080p.mp4` (RC-04). The rule cannot tell it
  from a sign-in, and hiding too much is the safe side.
- In an error text, a proxy password that contains a space, or a quote followed by a
  comma, a colon or a bracket, can stay partly readable in a problem report, and so
  can a sign-in without "http://" in front (AN-04). Nothing in such a text says where
  the password ends. Comparing it with the proxy from the settings would. The same
  holds for a proxy with a backslash that was saved before Settings refused it. The
  person sees the report before sending it.
- After a slow reply to Retry, a running row can read "waiting" for a moment
  (R2-A05).
- One type is exported although only its own file uses it, and a test list has
  three entries too many (R2-D05).
- The Info pane names a model although there is no transcript.
- A caption that mixes Arabic with several English words is laid out from the
  right.
- File sizes use a dot in German, and switches are not mirrored in Arabic.
- "Try again" on a failed page does not help when the page's own file failed.
- Decorative icons inside the picture editor are not hidden from screen readers.

Pre-existing and out of scope: the `noReactForwardRef` message in
`packages/ui/src/components/ui/button.tsx`, and one Biome warning in
`UnifiedDownloadHistory.tsx`.

## Not verified

- Only synthetic data was used. No real account, paid page or cloud transcription
  was tried, and the test machine has no secure key storage.
- Windows and macOS were not tested. The window frame there follows other rules.
- The testers did not reach these: the recovery of a missing library item, bulk
  removal with undo, text search in the library, moving a caption to another
  speaker, a model's answer in Chat, and a walk through the app with the keyboard
  only. Unit tests cover the first four.
