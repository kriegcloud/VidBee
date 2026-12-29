---
type: History
title: Clear voice in the packaged app
description: Ten minutes in the packaged app with the numbers, and why the proof needs its own share of the processors.
---

# Clear voice in the packaged app

Measured on 2026-12-29 with [the proof script](../../../scripts/clear-voice/prove.mjs) and a package built from `d3185d5e0`. Later commits of the branch change tests, lists, comments and formatting. The app ran in a new profile without a screen, beside the installed version. Nobody has listened yet.

## Ten minutes

The clip has a voice, two pauses and steady noise. The script jumps, plays at 2× and runs over the end of the video, so it repeats. Up to 54 programs wanted one of the 64 processors at that time, because all checks of the repository ran too.

| What | Limit | Measured |
| --- | --- | --- |
| Delay of the sound | under 100 ms | 95.0 ms |
| Longest gap that Clear voice made | none | none |
| Noise in the pauses, at 30 dB | at least 10 dB down | 12.6 dB down |
| Voice | within 3 dB | 0.0 dB |
| Cleaned sound that came too late | under 1% of the time | 0.03%, at most 124 ms at once |
| Killed process, until the original is back | 1 s | 30 ms |
| Process that hangs, until the original stays | about 3 s | 3.0 s |
| Memory of the process | none set | 181 MB |

In a pause the model leaves nearly nothing. It does the same when it erases a voice by mistake, so the safeguard takes the 12 dB version there. That is why the noise goes down by 12 dB and not by 30 dB.

Before the first use there was no audio context, no process and no model. Without a network, with a wrong file and after a cancel the original played on, and the next try worked. Holding the button brought the original back, the slider worked with the keyboard, and the strength was remembered after a reload. Switched off, the sound of the video was exactly the original.

With the real model, a voice 12 or 18 dB below the noise was gone for at most 1.8 s in a row. The limit is 2.5 s.

## Its own share of the processors

An earlier run of ten minutes failed, because Clear voice gave up on its own. The script had been started from an agent, and Linux then puts the app into the same group as every test of that agent. An installed app has a group of its own. Two runs of four minutes at the same time showed the difference:

| Group | Cleaned sound too late | Most at once |
| --- | --- | --- |
| Shared with the tests | 2.49% | 1,881 ms |
| Its own | 0.01% | 25 ms |

So the script belongs into a group of its own on a computer where agents work. Its first lines say how. A person whose computer is that busy inside one group hears the original and reads why.

## After the review

The review found that the safeguard still used sound from before a jump, and that the original dropped for a moment when somebody switched Clear voice off before it began. Both are fixed. The script now measures the second one: 10.8 dB too quiet for 10 ms before the change, nothing after it.

A package of `e8b7f47d7` then ran for ten minutes in a group of its own, with up to 35 programs for the 64 processors. Everything held again: 95.0 ms delay, no gap, noise 12.9 dB down, voice 0.0 dB, 25 ms of cleaned sound too late, the original back 70 ms after a killed process.

Windows and macOS are not measured.
