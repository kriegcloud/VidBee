# Parties quality loop — 2026-12-25

Scope: the Parties feature of the desktop app, from the page and its dialogs to the library
store, the scan, the download planner and the MCP tools that read them. The work also takes in the
unmerged branches `fix/ui-qa-parties` and `feat/party-counts-and-causes`, which pull request #86
replaces.

The request was to test every Parties feature with Codex and Freefall, to review the result against
the skills better-ui, design-taste-frontend and interface-design, and to run both inside the quality
review loop. All testing ran on hidden displays with made-up libraries. Nobody touched the owner's
screen, profile or running application.

## Result

| | |
| --- | --- |
| Base | `main` `de5566f9` |
| Merged | #86 as `9000b373` and #88 as `c07891c5`, on 26 December |
| Last code commit | `7b6a164c`, in #88 |
| Rounds | 3 of a budget of 3, then two more readers for the last fixes and the merge |
| Waivers | none |
| Required findings open | 0 |

### Testing

Codex operated the packaged app, with Freefall for the walks that need a person's eye. The checklist
was drawn from the source and had 863 checks. The blocked ones are listed under "Not reached".

| Pass | Build | Checks | Passed | Failed | Blocked | Skipped |
| --- | --- | --- | --- | --- | --- | --- |
| Library | r2 | 284 | 244 | 13 | 27 | 0 |
| Accounts and downloads | r2 | 308 | 248 | 11 | 38 | 11 |
| Maintenance and curation | r2 | 301 | 240 | 10 | 51 | 0 |
| Retest: library and accounts | r3 | 107 | 93 | 8 | 6 | 0 |
| Retest: maintenance and design | r3 | 64 | 57 | 4 | 3 | 0 |
| Retest: library and accounts | r4 | 11 | 6 | 5 | 0 | 0 |
| Retest: maintenance and design | r4 | 14 | 12 | 2 | 0 | 0 |
| Retest: library and accounts | r5 | 7 | 5 | 2 | 0 | 0 |

The design review with the three skills used 507 pictures of r2 and gave 9 findings. Every failure
in the table is fixed and passed a later retest, except the three that the backlog names (UP-12,
R5-AC-24 and AC-04, which belongs to History). The last fix for the testers, a paste warning that goes
away link by link (R5-AC-25), was confirmed on r6 without them.

That check of r6 also found one more fault. The rule that keeps the posts of a former account apart
compared the listing as well as the post. When the same person was linked again and mapped in another
listing, posts on disk counted as missing. It is fixed, has a test and was confirmed in the packaged
build of `ca9eb595`. That look showed two small faults on the Posts tab: a former account had the
same heading as the live one, and a post without reported media read "Files · 1 of 0". Both are fixed
and have tests.

Pull request #84 reached `main` after the testers had finished. It adds "Rename party", events for
agents and 17 agent tools, and it changed eleven files that #86 changes too. Its features were
not on the checklist of 863 checks. The merged version was checked with the tests of both sides, with
the packaged journeys and with a look at the rename dialog on a hidden display. The dialog cut a name
off at 160 characters without a word. It now keeps the name and says why it cannot be saved, as
"Create party" does, and has a test. #87, about the order in which queued tasks are saved, came in
without a conflict.

A second reader then read every file that both sides of the merge had changed, together with the four
fixes that had no second reader until then: the paste warning, the posts of a relinked account, the
Posts tab and the name limit. The reader found nothing required and one small gap. Agents that wait for
library events did not hear of an answer to an uncertain source. That was so on `main` before, but
since this work one answer can cover many files. It is fixed in #88 and has a test. Codex reviewed #88
and found nothing.

The packaged journeys `parties`, `foundation`, `bindings`, `curation` and `pilot` passed on r5 and r6.
#86 and #88 were merged before the complete gate had run on their last commits. It ran afterwards on
`4476f0c4`, whose files are the same as those of `c07891c5`, and found two sets of outdated test
expectations. The application was right in both cases:

- Five recordings of `rename_party` and `find_parties`, made in #84, still had the answers from before
  #86: without the new counts and gaps, and with `partial` set for a party that lacks nothing.
- The packaged `foundation` comparison expected a reset of the settings to send no event. Since #84 a
  reset tells every open window. The comparison now requires exactly that event.

The runs after that correction met a workstation that was short of memory. Two journeys failed because
they counted on a fast one:

- The `parties` journey pressed Tab every few milliseconds. An open dialog takes the focus back in the
  next frame, so with a late frame the test walked through the page behind the dialog. It now waits for
  that frame.
- Two settings checks in `foundation` read a control 1.5 seconds after a reload, before it was there or
  before it had its saved value. They now wait for that and still fail if the value never comes.
- The `background` profile of `foundation` starts with a hidden window. The test gave it the focus and
  read it at once. In one of about 20 starts it was not there yet. The test now waits up to 5 seconds and
  still fails without the focus. That one case did not come back when tried again on purpose.

Two reds of `test:golden` had other causes:

- The app waits a random 0 to 3999 ms before it tries a failed download again. In one run that delay was
  26 ms, shorter than one poll of the test, and `browser-capture/drm-candidate` recorded the second
  attempt. The five cases that could meet this now run again when they missed the stop. A build that
  never waits still fails. With the stop missed on purpose in all five, the complete suite passed. With
  only one run allowed, the cases failed as they had in the gate.
- Every comparison matched, and then the DNS audit stopped at `static.ads.brave.com`, also on an
  untouched `main` `de5566f9`. The browser capture opens the installed Brave, and version 1.101.68,
  installed here on 23 December, asks for that name at every start. The suite runs without a network, so
  nothing left the machine. #106 added that one name to the list of the audit. The next version of Brave
  can bring another, so the run now also tells Brave not to look up its own names.

Then #90 and #92 reached `main`, and the packaged `curation` journey stopped before it started the app.
Its fixture named the schema versions one by one up to 17, and the app opens version 19. The fixture of
the measuring run had the same kind of list. Both now run the migrations that the app itself runs.

That fixture had also kept the measuring run from starting. Once it ran again, it failed for a reason
that is the application's fault and came from this work. A page of the gallery took 2.3 seconds to appear
in a library of 100,000 files, where the limit is 250 ms. A commit of #86 had added a mark to each tile
that says whether the file belongs to the party directly or only through an appearance. SQLite answered
that from the accounts of the party and read all their 250,000 matches for every tile. It now starts from
the file of the tile. In the benchmark of the library store the first page went from 2,560 ms to 14 ms. A
test reads the query plan of every gallery request and fails if one goes through the accounts again. The
runtime audit had found the same fault and made the same change, so it is on `main` since #111. The
testers' libraries were too small to show this, and the reviewers did not see it.

The next complete gate ran with #108 and #111 on `main`, and four packaged journeys stopped at things
that those two had changed on purpose. Each journey now expects exactly the new behavior:

- `parties` looked for a subscription tab by its whole name, which now also holds the state of the
  subscription. It also refused the question who is signed in, which the chat box of a transcript asks
  since #108. The journey answers that question itself while it visits a transcript. Anywhere else in
  Parties it still fails.
- `bindings` looked for "Fetch". The button says "Download Now" when one-click download is on.
- `foundation` typed a proxy and expected each keystroke to be saved. The field is saved with Enter or on
  leaving it. The comparison also states the four lines of the About page and the news that read
  differently now.
- `measure` read a picture before it had an address. It gets one after the app has looked for a saved
  copy. The journey waits for it, and a picture in view still has to load within 5.5 seconds.

#113 met the same outdated journeys and fixtures, and corrected them the same way. Its corrections are the
ones on `main`. The last pull request of this loop, #114, adds what a slow machine needs, the changes to
`test:golden` and this record. It changes no application code and has the receipts of the complete gate.

On r4 the `parties` journey caught a fault that the testers had missed: Tab could not leave the audio
player of the viewer. The cause was a focus fix from #86. It is repaired and has its own test.

### Review panel

| Round | Findings | Required | Outcome |
| --- | --- | --- | --- |
| 1 | 20 | 2 | all fixed |
| 2 | 14 | 1 | all fixed |
| 3 | 4 | 0 | all fixed |
| Last fixes | 4 | 1 | all fixed |
| Merge and later fixes | 1 | 0 | fixed |

The required findings were:

- Round 1: library scan errors left no log entry, and a curation save conflict whose Retry always sent
  the old version again.
- Round 2: the check for short downloads read far too much and was slow in a large library.
- Last fixes: undoing "take the former account back" also handed over posts whose files had been saved
  with the former account in the meantime. The fix for a tester's finding had caused it.

## What the loop changed

**Files and counts**

- The library, waiting and missing counts are separate, and each file counts once, however many
  downloads, accounts or categories brought it in.
- Every gap names its account, its cause and what to do about it.
- The Posts tab counts what the listing shows. Schema 17 recounts existing libraries.
- A file with several doubts is one question. A reason with many files is one question with samples,
  exceptions and Undo.

**Accounts**

- A handle that somebody else uses now no longer brings the former owner's posts and files along.
- Former accounts are named as such in Check files, Download posts, the Posts tab and the account
  filter.
- Restoring a former account is refused with a reason while another account has its name.
- A late file of a post that only a former account lists goes to that account.
- Undo says which change it takes back and names the account.

**Downloads and folders**

- A drive that is not connected stops a download or a move with a message instead of filling the
  empty mount point.
- A failed paste keeps its links, names the reason and offers Undo and another try. Its warnings go
  away once the links they name are settled.
- A mapping that fails to start says so on the page of the party it belongs to.
- A finished mapping that starts downloads by itself recognizes saved X and TikTok posts by their
  post number.

**Faults and recovery**

- A full disk, an unwritable backup folder and an unreadable library each have their own text and way
  out.
- Data that is loading again is shown as loading, never as current.

**Interface**

- Dialogs return the focus at once when they close, so a quick Escape and Tab stays in place.
- Long dialogs keep their title and close button in view.
- Tab can leave the audio player and every other element of the viewer.
- Toasts have enough contrast in the light theme, in the whole app.
- All Parties texts exist in the 14 languages with every plural form each language needs.

**Around Parties**

- Agents that wait for library events hear of an answered source.
- Task logs are no longer packed into the app. A log that grew during packing damaged `app.asar`.

## Behavior to know about

- If the same person takes an abandoned handle back, the posts that the former account lists stay with
  it, and the ones that were not saved yet are no longer offered for download. A post that the new
  account lists in another category belongs to both. To get everything back, unlink the new account
  and restore the former one.
- A drive that is unplugged between the check and the start of a download, or in the middle of a
  move, can still have its folder created again on the empty mount point.
- Libraries that already mixed two owners of one handle are not repaired.
- "Preview undo" undoes the newest correction. After an unlink that is the unlink itself. Linking an
  account records no correction.
- Undoing the retirement of an account records nothing. If that displaced an account with the same
  name, the earlier unlink of that second account can no longer be undone.
- A library opened with a test build of this branch from before r5 lacks two tables. No released build
  and no build of `main` used schema 16 or 17.
- A folder that is itself a mount point still exists while its drive is away, so the app cannot tell.
  Mount points that the system creates on demand, such as those under `/run/media`, are recognized.
- The agent tools no longer create a folder again that the library already used and that is gone. Its
  drive may be disconnected. Create the folder first, or connect the drive.
- A late file is not collected when its account is retired and nobody uses the name now. `main` does
  the same.
- A cancelled paste waits for the running request and then takes everything back.
- Two identical files without a post number, in one post of unknown size, count as one.
- Check files reads about 480 ms at 100,000 files, up from 250 ms. It runs when the dialog opens.

## Backlog

### P2

- **Unreadable folders and drives leave no cause in the log.** Source: reviewer for effect and
  observability. Evidence: `PartyDownloads.driver.ts`, `PartyDownloadBatches.ts` (`task`),
  `PartyScan.ts`. Also on `main`. Done when a failed read of a folder logs its error code.
- **Download errors are raw English.** The message for a missing folder follows the other queue
  errors. Done when the queue reports codes that the window translates.
- **`test:golden` can fail where Brave is not Arch's package.** Evidence: the rule against Brave's own
  names is in `brave-flags.conf`, which only the launcher of that package reads
  (`apps/desktop/scripts/port/golden/browser-capture-display.sh`). Done when the suite brings its own
  browser.

### P3

- **UP-12.** A Tab within about 5 ms after a mouse click on Close in Training images is lost with the
  closing dialog.
- **R5-AC-24.** When a move is refused because the drive is away, neither the message in the window nor
  the one of the tool names the folder.
- **AC-04.** History says "Remove 1 items". The sweep of the rest of the app has it.
- A post that two listings of an account show, such as Posts and Media, is two rows on the Posts tab and
  counts twice in "Posts · N". `main` does the same.
- The progress of a mapping started from the start notice shows only in Accounts when the party has no
  gaps.
- The library-wide "partial" mark of a retired account stays until the next scan.
- A partial `staging.db` can stay behind after a restore on a full disk.
- The preview of an undone merge shows the merged account's numbers under both names. The total is
  right.
- An unanswered notification service delays quitting by about 95 seconds per finished download.
- `locale-set.mjs` refuses a singular form with `{{count}}` where English has none.
- The heaviest screen, file and subscription tests exceed the 5-second limit on a loaded machine.
- While the window draws no frame, Tab can leave an open dialog, because Base UI takes the focus back in
  the next one. With frames held back by 300 ms, a held Tab key reached six controls behind the dialog.
  Then the focus came back by itself. With frames 50 ms late it never left. This is the same for every
  dialog of the app.
- `apps/cli/dist/index.mjs` is tracked and has been out of date on `main` since 19 November.

## Not reached

- The fixture cannot produce a deferred browser download, a failed image task, a request of the link
  dialog that stops halfway, or a post with stronger evidence and no folder of its own.
- The rig cannot refuse one of two download targets, fail a single image page, minimize the window,
  show the system's overwrite question or load the browser extension.
- Some short states ended before anybody could see them: the moment between two presses on a double
  check, and a source list with more than 100 selections.
- 11 blocked checks expected something that the app never promised. They were not repeated.
- Everything ran on Linux. The rules for Windows and macOS paths were only read.
- No real library was upgraded. The packaged app upgraded a made-up library of the installed build
  (schema 14), and tests upgrade older ones.
- No native speaker read the translations.
- The HEIC preview failure from the earlier notes did not occur again.
