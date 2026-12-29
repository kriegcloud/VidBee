---
type: Plan
title: Clear voice, then Close-up
description: The steps to a Clear voice control in the video player, with the proof for each.
---

# Clear voice, then Close-up

**Current blocker** — none.

| # | Status | Step and exit evidence |
| --- | --- | --- |
| 1 | done | Trial on three outdoor videos, which can stop the work. The [report](../../explorations/audio-eraser/research/08-outdoor-trial.md) finds nothing against it. |
| 2 | done | Schemas for the settings, the messages between the window and the process, and the state that the control shows. Then the contract of a `denoiser` in the Sherpa service and the model in the catalog. |
| 3 | done | Cleaning in a process of its own, with the safeguard and a reset. [Tests](../../apps/desktop/test/clear-voice.spec.ts) with a fake model and with the real one. |
| 4 | done | The path of the sound in the window: worklet, first use, off, jump, repeat, speed, failure. |
| 5 | done | The control in the player, with all locales. |
| 6 | done | The proof script in Electron: ten minutes, delay, no gap, not silent, killed process. [Numbers](history/2026-12-29-clear-voice.md) from the packaged app. |
| 7 | done | Close-up beside Clear voice. [Tests](../../apps/desktop/test/close-up-mix.spec.ts) of the mixer on fixed sounds, and [numbers](history/2026-12-29-close-up.md) from the real app. |
| 8 | done | Proof in the packaged app and [installation](../../explorations/audio-eraser/decisions/2026-12-29-install-clear-voice.md). Benjamin kept both as they are, without comparing the sound first. |

## Choices along the way

- The brief wanted Benjamin to compare the three trial videos. The answer to the dialog said that the agent tries them, and Benjamin had asked for the agent’s judgement before. So the numbers decided, and Benjamin hears the result in the player at step 8.
- **On stays on for the next videos of the same window,** also after a visit to the gallery. A new window starts without it, so nothing happens that nobody asked for in that window. The strength is remembered everywhere, like the volume.
- **Switching off does not stop the download.** It goes on in the background, and the next try joins it. A download that stands still for 20 seconds is given up.
- **The model file is checked at every start.** The manager checks it only when it fetches it, so a damaged file would have switched Clear voice off for good.
- **The strength is applied in the window,** not in the process, so the slider and the comparison act at once.
- **The panel closes with a click on the picture,** like the “…” menu beside it, and that click does not pause the video.
- **A voice that is only in the difference of left and right** cannot be heard by the model, which gets the middle of both. The mix then takes the careful 12 dB, as it does when a voice may be erased.
- **Pieces of sound are copied on their way to the process.** Electron delivers a message that hands its memory over as nothing at all. Tests with stand-ins cannot show that, and the proof script did.
- **A cleaned piece that comes too late is covered up.** The process can wait for its turn, and only 30 ms are spare. That is rare for an installed app and common for one that shares its processors with tests, see [the numbers](history/2026-12-29-clear-voice.md#its-own-share-of-the-processors). The original then begins as loud as the cleaned sound was and is at its full level after half a second. Before that, such a moment let a burst of noise through.
- **Clear voice gives up when a computer cannot keep up.** That is after three seconds without cleaned sound, or when more than a sixth of it is late for a while. Linux without PulseAudio plays 43 ms at a time, so pieces are late there even on an idle computer.
- **The sound thread counts its late pieces** and writes the sum to the log of the window at the end. Covered holes are hard to hear and hard to measure, so the proof script reads that line.
- **A cancel needs no note.** The specification asked for one, but a person who switches it off knows why. The box now says so.
- **The video has holes of its own.** Every jump leaves 10 to 45 ms of silence in the sound of the video itself. The proof script tells them from a gap that Clear voice makes.
- **Only one of the two can be on,** because Clear voice lowers the sounds that Close-up raises. Switching one on switches the other one off. One button in the bar opens the panel for both, so a narrow window needs no more room.
- **Close-up is not a model.** It raises what is quiet and louder than the room, in the sound thread of the window. So it needs no process, no download and no network.
- **The room is the quietest fifth of a second of the last ten seconds with sound.** Without that, a quiet room would hiss between two breaths. A jump forgets it, because another place in the video can have another room. What is quieter than −90 dB is a pause or a cut and no room, and it does not count as time. So the room from before a long silence is still known after it.
- **Two steady seconds are a room as well.** A fade-in or a cut to a louder place would otherwise hiss for ten seconds. It now fades down after about three. In [real recordings](history/2026-12-29-close-up.md#real-recordings) two seconds of breathing, drinking or pouring never stayed within 3 dB. A long loud note does not count, so the breath after it is raised.
- **The volume of the player does not change what Close-up does.** The browser makes the sound quieter before it reaches Close-up, so the window tells it the volume. Without that, a voice at a fifth of the volume counted as a small sound. Clear voice needs no such word, its result is the same within 0.2 dB down to a twentieth of the volume.
- **A recording that was cut to silence between its sounds gains less.** Close-up then finds no room and takes the quietest sound for it. On made-up sounds breaths got 8 dB louder in place of 12, and short sips 6 dB in place of 9. That is still an improvement, so there is no special case for it.
- **Close-up has no slider.** Benjamin [kept its strength](../../explorations/audio-eraser/decisions/2026-12-29-keep-close-up-strength.md). That was not a judgement by ear yet.
- **The panel was looked at in the UI preview** with `?scenario=player`, at 1000 × 640 and 420 × 520 pixels, in full screen and in Arabic. It showed the download, a failure and the held button.

## Closing note

Clear voice came with [#130](https://github.com/kriegcloud/VidBee/pull/130) and Close-up with [#132](https://github.com/kriegcloud/VidBee/pull/132). Nobody has compared the sound by ear yet, and Windows and macOS were not measured. If a mode sounds wrong, a new goal starts from the decisions on its strength. A saved copy and sliders for voice, music and other sounds stay in the [brief](../../explorations/audio-eraser/BRIEF.md) and wait for a word from Benjamin.

For the next work on sound:

- Measure in the real app early. Electron lost messages that hand their memory over, and test stand-ins could not show it.
- Run a sound test in a group of its own with `systemd-run --slice=app.slice`. Beside other tests the process waits too long for a processor, which looks like a fault of the code.
- Try real recordings before made-up noise. They showed at once how a steady room differs from breathing and pouring.
- Ask about sound only when it was heard. A page with many versions of each clip was too hard to judge, and a question right after the installation got an answer before the player was open.
