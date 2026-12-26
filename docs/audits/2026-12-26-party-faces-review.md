# Party faces: test and review — 2026-12-26

Scope: face recognition for Parties, merged in #92, the parts of the shared player that its viewer uses,
the review queues of #109 and #110, and the websites of a party from #99 and #103. This continues the [Parties quality loop](2026-12-25-parties-quality-loop.md), which had ended
before #92 reached `main`.

Codex operated the packaged app on hidden displays, with Freefall for the walks that need a person's
eye. The library was made up: drawn portraits of invented people, pictures of groups and short clips.
Nobody touched the owner's screen, profile or running application.

## Result

| | |
| --- | --- |
| Tested builds | `510105ec` (`main` with #92), `6fca1dd2` (first fixes), `c51d0c11` (all fixes) |
| Fixes | the pull request that adds this record |
| Waivers | none |
| Required findings open | 0 |

| Pass | Checks | Passed | Failed | Blocked |
| --- | --- | --- | --- | --- |
| Behavior | 53 | 37 | 15 | 1 |
| Design, against better-ui, design-taste-frontend and interface-design | 14 | 3 | 11 | 0 |
| Retest with queues and websites: behavior | 37 | 35 | 2 | 0 |
| Retest with queues and websites: design | 24 | 17 | 7 | 0 |
| Recheck of the last findings: behavior | 6 | 6 | 0 | 0 |
| Recheck of the last findings: design | 6 | 6 | 0 | 0 |

The blocked check needs a local transcription model, which the hidden desktop does not have. The
design pass used 636 pictures in light and dark, in several widths and languages.

## Findings of the first pass

The testers reported 19. Both of them met four of the faults, so there are 15 in all.

| Finding | Severity | What happened | What it does now |
| --- | --- | --- | --- |
| F-1, FD-1 | P1 | While a scan ran, naming a face failed with "The saved file changed", although nothing had | A decision checks the chosen faces, not the state of the whole library |
| F-4, FD-3 | P1 | A page could end in the middle of a group. "Select all" then covered a part without saying so | A page ends with a complete group. The counts say what is selected, loaded and there in total |
| F-5 | P1 | "Scan more closely" stored a face a second time, and its suggestion was lost | A face that overlaps a known one at the same moment is the same face |
| F-6, FD-8 | P1 | Naming a group named one frame of each visit. The others came back as unnamed people | A visit is one unit. Every frame of it follows the decision |
| F-8 | P1 | A file hidden for a person was still suggested for that person and could be confirmed | Hidden files are neither suggested nor accepted |
| F-2 | P2 | The list of people was empty when the first page held only organizations | The library is asked for people only |
| F-3, FD-4 | P2 | A failed file showed only the word "inference" | The file and the reason are listed, with the way to try again |
| F-7 | P2 | One missing file kept the scan "running" for ever | Files that are not there count as waiting |
| FD-2 | P2 | New faces pushed the focused button out of view | A scan never moves what is on screen. "Show new faces" brings them in |
| FD-5 | P2 | Eight checkboxes were called "Select all", and no control named its file | Controls name the group and the file. The viewer names the file |
| FD-7 | P2 | Choosing references moved the focus to another button | The focus stays |
| FD-9 | P2 | The time button of the player was 19.5 px high | It is 24 px high, in every player of the app |
| FD-10 | P2 | The player's controls had English names in every language | They follow the language of the app |
| FD-6 | P3 | "1 selected faces" | Singular and plural in all 14 languages |
| F-9 | P2 | Two portraits of a lookalike were suggested as the other person | Kept, see below |

### F-9 stays as it is

The two portraits are drawings that were made to look alike. They score 0.68 to 0.76 against each
other, and drawings of the same person 0.67 to 0.97. No threshold separates these two ranges. The
present one, 0.60, was chosen on photographs in the
[validation of 25 December](../../goals/party-face-recognition/history/2026-12-25-validation.md):
26 photographs gave 9 right suggestions, no wrong one and 5 faces left to the user, and the faces on
four pictures of twins stayed unnamed. Raising it for the drawings would cost right suggestions on
photographs. A suggestion never changes a file until someone confirms it.

## Findings of the retest

The upgrade from schema 19 to these fixes, which were schema 22 in the tested build, kept all 321 faces,
4 rejections, 4 confirmed appearances and 137 scan jobs, and started no new scan. All seven queues and all ten website checks passed. Seven findings were
new. Two more were the rest of FD-4 and FD-5.

| Finding | Severity | What happened | What it does now |
| --- | --- | --- | --- |
| G-1 | P1 | "Scan more closely" finds more frames of a visit. Those of a visit that was rejected for a person came back as a new suggestion for the same person | New frames within 3.5 seconds of a known visit of the same face join it and follow its decision |
| G-2, rest of F-3 | P2 | When the program could not read its own detection model, every video was called unreadable | The page says that the engine did not start. The files are not blamed |
| GD-1 | P2 | The preview of a paste with accounts and websites said "Changes 0" although a website would be saved | "Account changes" and "New websites" are two figures |
| GD-2 | P2 | Two websites on one host had the same name in the header, and every row had the same three button names | A name that would appear twice also shows the page. Each button names its website |
| GD-3 | P3 | The title of an open face stayed in the old language after a change of the language | It follows the language |
| GD-4 | P2 | When the library could not be read, two equal messages appeared, each with a "Retry" for another request | One message. "Retry" repeats both requests |
| GD-5, rest of FD-1 | P2 | A face that had been ignored in the meantime was reported as renamed | The message names all three possible causes |
| Rest of FD-4 | P3 | The bar was green although files had failed | It is neutral then. The page draws these bars itself, because the system ignored their colour |
| Rest of FD-5 | P2 | "Scan more closely" had the same name for a person and for the suggestions for this person | Every control names its group |

The recheck repeated each of these faults in the packaged app and met none of them. After two closer
scans all 100 frames of a rejected visit were still rejected, and another visit of the same video was
still suggested. A model that could not be read paused the scan with the message about the engine, and
"Resume" finished it. All 185 controls of a fully loaded page had different names.

## Findings of the pull request review

CodeRabbit reviewed the finished branch. Its ten findings came from reading the code, not from the
packaged app. Eight were faults and are fixed. Seven of them have a test that fails without the fix. The
last one in the table is a style rule and has none. The ninth finding was about a test fixture, which now
pages like the library does.

| What could happen | What it does now |
| --- | --- |
| The answer to "Keep the appearance or return it to review?" was also taken when other appearances had lost their support in the meantime | The answer counts only for the appearances that the question named. Otherwise nothing is saved, and the page asks to look again |
| An engine error of a scan that had been replaced paused the new scan | It pauses only the scan it belongs to |
| The upgrade put single frames with different rejections into one visit, so a frame could take over the answer of another | Only frames with the same answers become one visit |
| Two websites could still get one name when the longer name was already in use | The names are compared again until all differ |
| A pasted website was compared only with the websites already on screen | It is compared with all saved ones |
| A renamed person kept the old name on the page of faces | Each new list asks for the names again. "Load more" does not |
| "Clear" left the group open for naming without a selected face | There is nothing to name until faces are selected or the group is reset |
| Messages had no visible border in forced colours | They have one |

The tenth finding was declined. It asked to keep the approval of each single frame after the upgrade. The visit
is the unit of a decision now: it shows under "References" when one of its frames was approved, and
removing the name clears the approval of all of them. A test covers both.

## Together with the review queues

While the fixes were being made, another branch added review queues, exclusions and hidden faces
([goal](../../goals/party-face-review/SPEC.md), #109 and #110) to the same files. It went first, with
schema 21. Account review ([goal](../../goals/parties-offline-review/SPEC.md), #113) followed with
schema 22. These fixes sit on top as schema 23. The acceptance criteria still hold, with one
difference: a new scan result no longer invalidates a selection, because decisions no longer depend on
a revision of the whole library.

## Speed

Median time in milliseconds in the store, on DankStation, for 10,000 faces in 1,000 groups and for
100,000 faces in 5,000 groups. "Before" is `main` `8c30fd09`.

| Request | 10,000 before | 10,000 now | 100,000 before | 100,000 now |
| --- | --- | --- | --- | --- |
| First page | 11 | 21 | 64 | 150 |
| Unnamed faces | 41 | 15 | 363 | 138 |
| One person | 14 | 5 | 344 | 34 |
| Approve a reference | 512 | 72 | 5,025 | 627 |
| Name 48 faces | 22 | 2 | 428 | 4 |
| Save a video with 20 faces | 1,506 | 164 | 10,587 | 615 |

The first page is slower because it now counts complete groups, files and waiting faces.

The page also asked for the state of the scan all the time, even while its window was hidden. It now asks
only while the window is visible, and less often when nothing changes. The idea and the measurement came
from the performance audit.

## Backlog

Nothing from these passes is open. Two things were not reached in the packaged app:

- The limit of 500 faces for one decision. The largest selection was 62. The repository tests cover it.
- A scan that gives way to a running transcription, because the hidden desktop has no transcription
  model. It did give way to playback, and both use the same switch. No test covers the transcription
  part of it.
