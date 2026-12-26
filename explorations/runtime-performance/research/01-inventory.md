---
type: Research
title: Inventory of performance findings
description: What makes VidBeep slow or heavy, what each fix saves and what stays out.
---

# Inventory of performance findings

Twelve agents read the app by area and one looked for gaps. Ten others tried to disprove each finding. Of 162 findings 94 held up, many of them duplicates, which leaves about 75 fixes. IDs are the finders' own. Figures come from benches with the real code, Electron 43 or a private database copy, on a busy machine. "Not timed" means the saving was read from the code. Whole-app figures before and after are in the goal's history.

## Memory first

| ID | Problem | Saving |
| --- | --- | --- |
| parties-ui-04, parties-io-03 | Gallery tiles load full-size originals | 322–555 MB to 80–98 MB for 48 pictures at 480 px |
| boot-main-missed-01, main-startup-04 | `drizzle-orm` and OpenTelemetry stay outside the bundle and load a second copy of Effect | main heap 69 to 53 MB, resident share about 248 to 216 MB |
| renderer-startup-02 | Every window loads the share-image page with KaTeX and Shiki | renderer heap 26 to 22 MB |
| renderer-startup-04 | Renderer code is not minified | about 10 MB |
| renderer-startup-03 | All 14 languages are parsed at start | about 8 MB in main with their source text, 3.6 MB in each window |
| heap-01 | Scripts are kept in memory with comments, and one character outside Latin-1 doubles a whole file | estimate: 15 MB in main, up to 6 MB in the windows |
| native-02 | `app.asar` lists 31,054 files, and each process that opens it keeps the whole list in memory | estimate: up to 25 MB in main and in each window |
| native-01 | Two databases keep up to 36 MB of pages after a scan or visit, also at rest | 27 MB measured at rest |
| main-startup-06 | A second launch loads the whole app before it finds the running one | about 285 MB and 1 s for that moment |
| parties-db-04 | Every scan decodes all saved maps | the largest short-lived peak of a scan |
| download-engine-05, download-engine-12, transcription-ai-17 | Profile snapshots, gallery-dl output and job logs stay in memory without need or limit | up to 25 MB, 64 MB and unbounded |

## CPU

| ID | Problem | Saving |
| --- | --- | --- |
| main-startup-02, renderer-startup-01 | Schema names are looked up in a 917-row list, twice per name | about 0.9 s per start in main, 0.4–0.6 s in each window |
| parties-db-01, parties-io-01 | Each library scan writes every mapped post again, changed or not | 4.3 to 1.3–1.6 s per scan |
| parties-io-02, idle-memory-cli-ext-01 | Every event on a finished download starts a full scan | one scan per repeated event, bursts join |
| parties-io-v01 | Each face-recognition process starts maths threads it never uses | about 3 s per file |
| parties-io-06, parties-db-05 | Face vectors are compared as JSON inside SQLite | 80–230 ms to under 1 ms per face |
| parties-db-03 | The health report recounts the library every second during a health scan | 0.26 s per second |
| parties-ui-01, idle-memory-cli-ext-03 | The Parties page renders again on every unchanged status answer | about 240 ms per 30 s at rest |
| ipc-01, ipc-04, ipc-05 | Each message is copied through a schema codec and measured letter by letter | 28 to 0.5 ms for 278 items, larger for long transcripts |
| download-engine-02 | Every start compares 137,000 old process rows | 80–150 ms, and it stops growing |
| download-engine-03, download-engine-04 | A profile map is written in full for every post | up to 3.5 s for 2,000 posts |
| other-ui-01 | Diagrams in a streaming answer are drawn again per text update | about 1 ms per update and diagram |
| other-ui-02, other-ui-03, other-ui-12, renderer-startup-14 | The playback clock renders the whole page and layout four times a second, one timer never stops | 5–20 ms per second of playback |
| transcription-ai-04, transcription-ai-05, transcription-ai-08, transcription-ai-16 | Checkpoints, partial results and chat answers are sent or stored in full again and again | half the traffic, not timed |

## Navigation and interaction

| ID | Problem | Saving |
| --- | --- | --- |
| parties-db-02 | Each gallery page checks every tile against all matches of the party | 20–35 times |
| renderer-startup-06 | The app waits for `yt-dlp --version` | 0.5–0.7 s |
| ipc-07, parties-ui-03, parties-ui-09 | Every library change reloads all open pages, and going back starts from nothing | one reload per 2 s, no second load |
| parties-ui-05, parties-ui-07, parties-ui-11, parties-ui-15 | Covers, face crops, crop previews and shortcuts load more often than needed | not timed |
| downloads-ui-01, 02, 03, 04, 05, 07, 13, 16 | Whole-history work per row, per event or per render | 32 to 0 ms at 5,000 rows |
| downloads-ui-06, 08, 10, 11, renderer-startup-07, 09, ipc-08, idle-memory-cli-ext-07, 08 | One download's progress renders all rows, pictures are read twice, idle polls render the page | not timed |
| ipc-02, ipc-03, other-ui-09, other-ui-10, other-ui-11 | Lists, transcripts and chats are sent or read in full for small changes | 30 ms per repeated message |
| other-ui-04, other-ui-07, other-ui-13 | Bilingual captions, the chat box and the closed export dialog do work nobody sees | 113 to 0.2 ms for 3,000 lines |
| transcription-ai-01, 02, 03, 06, core-db-01, 07 | Chats, skills and transcripts are loaded whole for a small answer | 20–100 ms per use |
| parties-db-07, 08, 09, download-engine-01, 06, 08, 11, 13 | Missing indexes, row decoders built per query, serial clean-up | 0.4–0.6 s per scan for the decoders |

## Second sweep

Four more passes read what the first round had skipped: curation and follower lists, agent sessions and speech, playback, and the packaged files.

| ID | Problem | Saving |
| --- | --- | --- |
| critic-03 | Every MKV and MOV is copied before it plays, although Electron plays most of them directly | about 3 full writes of each file and the start delay |
| critic-04 | Converted copies are never deleted | 9.5 GB to at most 5 GB |
| critic-02, critic-06 | The face runtime recompiles Python modules per file and carries files it never uses | about 110 ms CPU per file, 64 MB on disk |
| critic-05 | The package holds modules that nothing loads | about 90 MB on disk |
| critic-09 | Cookie files of signed-in accounts can stay in the temporary folder after closing | privacy, not speed |
| parties-rest-01 | The image review scans every file of the library for each page of 48 | 195 to 39 ms for 851 images |
| parties-rest-02 | Each account of a follower list is its own save with a wait for the drive | 34–50 s of short pauses for 7,875 follows, estimated |
| parties-rest-03 | A review decision compares all pictures with each other twice | up to 75 ms at 300 pictures |
| agent-rest-01 | The agent run journal is forced to disk up to 10 times a second and never read again | about 60 MB of writes for two minutes, estimated |
| agent-rest-02, agent-rest-03 | Tool progress and finished messages save the whole run again | not timed |
| agent-rest-04 | A share picture is encoded and decoded twice | about 0.3 s for a tall picture |
| agent-rest-06 | X and TikTok starts run a blocking `which` | 3–11 ms per start |

Left out: critic-07 (8 ms beside 300 ms per file) and agent-rest-05 (30 ms once).

## Bugs found on the way

- ipc-m01: a live transcript of more than about 9,000 timed words is refused by a size check and the stream ends.
- main-startup-08: opening the main window again doubles its listeners, so events and log lines arrive twice.
- critic-v01: an AV1 video converted for playback loses its picture, and a rotated one plays sideways.
- transcripts-ai-missed-01: a retry of a later chat answer seems to send the first question again. It is checked before anything changes.

## Left out

- **More memory for less time:** a compile cache for the main process (main-startup-03) saves 0.26 s of CPU and costs about 30 MB of resident memory.
- **Visible change:** help text for the command line tool (idle-memory-cli-ext-10), larger progress steps in the health dialog (parties-db-10).
- **Stored format:** chat runs that keep the whole earlier conversation (second step of transcription-ai-02).
- **Disproved:** renderer-startup-12, 13, 15, idle-memory-cli-ext-09, ipc-10, other-ui-14, parties-io-08, parties-ui-16, transcription-ai-07, 11, 13, 14.
- **Real but not worth the risk or effort at this size:** the remaining 50 or so, such as list virtualisation in Parties, timers that cost 0.03% of a core, and repeated reads of small settings files.

## Rust

Not now. In every slow loop the cost comes from repeated work, not from the language. Moving a loop to Rust adds a build step for each platform and a copy of the data at the border. Face recognition is the only later candidate, as a separate program that replaces the Python worker.
