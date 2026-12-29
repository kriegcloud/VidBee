---
type: Research
title: What Audio Eraser does, and who else does it
description: Samsung’s two features under one name, the same idea in other products and the open projects worth reading.
---

# What Audio Eraser does, and who else does it

Read on 2026-12-28. Facts come from the linked pages unless marked as measured here.

## Samsung ships two features under one name

| | While a video plays | In the Gallery editor |
| --- | --- | --- |
| Controls | A switch, one **Strength** slider and **Voice focus** | One slider for each sound type it found, and **Auto** |
| Sound types | None to choose | Voices, music, wind, nature, crowd, noise |
| Result | Heard at once, nothing saved | **Save copy** |
| Where | Quick panel, over apps such as YouTube | Saved clips |

Sources: [UK support page](https://www.samsung.com/uk/support/mobile-devices/reduce-unwanted-sound-with-audio-eraser-on-samsung-galaxy/), [S26 feature story](https://news.samsung.com/us/feature-story-audio-eraser-galaxy-s26-series). The screenshot in the [request](../CAPTURE.md) shows the first one.

- **Auto keeps voices and music** and lowers the rest. Voice focus lowers music too.
- Samsung detects which sounds are present, then separates them, [on the phone](https://news.samsung.com/global/interview-designing-with-the-user-in-mind-inside-the-advanced-research-behind-audio-eraser). It names no model, paper or score.
- Samsung [warns](https://r2.community.samsung.com/t5/CamCyclopedia/Audio-Eraser/ba-p/19980757) that quality can drop on sound that was already edited, mixed or compressed several times. Most downloaded videos are like that, so VidBeep has the harder input. The second sentence is our inference.

## The same idea elsewhere

| Product | Controls | Worth copying |
| --- | --- | --- |
| [Google Photos on Pixel](https://support.google.com/photos/answer/14674995?hl=en) | Auto, a slider per sound found, Save copy | Show only sliders for sounds that exist |
| [Apple TV](https://support.apple.com/guide/tv/change-audio-settings-atvba773c3c9/tvos) | Off, Enhance, Enhance More, and Isolate after an opt-in | Say what each step costs the original mix |
| [Sonos](https://support.sonos.com/en-us/article/make-dialogue-easier-to-hear-with-speech-enhancement) | Low, Medium, High, Max | A moderate default |
| [Adobe Podcast](https://podcast.adobe.com/en/enhance-speech-v2) | Speech, music and ambience sliders, in the cloud, paid | Three sliders are enough for people |
| [Descript](https://help.descript.com/effects-animations-transitions/studio-sound) | A switch and Intensity | Very loud noise can end in silence. Say so |
| [DaVinci Resolve](https://documents.blackmagicdesign.com/SupportNotes/DaVinci_Resolve_19_New_Features_Guide.pdf) | Voice Isolation first, Dialogue Separator behind a menu | The simple tool is visible, the mixer one step away |

“Audio Eraser” is the feature name of Samsung and Google. VidBeep should use its own, such as “Clear voice”.

## Open projects to read

| Project | Licence | What it proves |
| --- | --- | --- |
| [Sakina](https://github.com/hachemi-abdeldjalil/sakina) | MIT | Voice, music and effects sliders **during** playback. It runs MRX ahead of the playhead and lines the result up with the original by comparing the two. It uses a live filter for the first seconds and at other speeds than 1× |
| [Music Filter](https://github.com/HighWatersDev/music-filter) | Apache-2.0 | DPDFNet live in an AudioWorklet, with about 0.1 s delay |
| [Shotcut’s RNNoise link in MLT](https://github.com/mltframework/mlt/blob/master/src/modules/rnnoise/link_rnnoise.c) | LGPL-2.1 | Reads ahead in the file, so cleaning adds no delay. It delays the original by the same amount before mixing |
| [OBS noise filter](https://github.com/obsproject/obs-studio/blob/master/plugins/obs-filters/noise-suppress-filter.c) | GPL-2.0 | Fixed blocks, a queue of times and a reset after a jump. Read the idea, do not copy the code |
| [WorkAdventure noise suppression](https://github.com/workadventure/noise-suppression) | MIT | DeepFilterNet3 as a ready AudioWorklet for microphones, with a published model comparison |
| [Sukoon’s trial notes](https://github.com/ruwadgroup/sukoon/blob/main/docs/research/extension-trials.md) | Apache-2.0 | Why a heavy separator in step with a live stream failed. Its reasons were the browser and YouTube, not local files |

Sakina and Music Filter are small projects. Their figures are their own and were not repeated here. No common open-source video player with built-in voice, music and effects sliders was found, in a limited search.
