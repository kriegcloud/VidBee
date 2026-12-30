# Playing videos and browsing folders

VidBeep opens a video or a folder of videos of this computer in a window of its
own. Playing changes nothing in the library. The decisions behind it are in
[the exploration](../../explorations/desktop-video-player/README.md).

## Opening

- On Linux, choose VidBeep in a file manager under “Open With” for a video or a
  folder. The entry appears after the next installation of a build that has the
  file types. A default player that you have chosen stays. The Windows and macOS
  packages do not add the entry yet.
- In VidBeep, use “Open video folder”. The gallery has the same button for the next
  folder. In a narrow window it shows only its icon.
- In a terminal, pass files or folders: `vidbee ~/Videos/clip.mp4 ~/Videos`. Put
  `--` before a name that begins with a dash. The workstation installation puts
  this command in `~/.local/bin`. The other packages have none, so start their
  program file. The VidBee CLI is also called `vidbee` and opens no windows.

| Opened | Shown |
| --- | --- |
| One video | The player. Previous and next follow its folder by name, without subfolders. |
| Several videos | The player with the first one. Previous and next follow all of them, by name. |
| A folder | The gallery of its videos, with those of the folders inside it. |
| An audio file | Imported and transcribed in the main window, as before. |
| Only a file of another kind, or a video that is gone | The player, which says what is wrong. Next to a video or a folder such a file is left out. |

An open video window is used again. “Play in a new window” makes another one, up
to twelve. After that the last used window plays the video. Closing a window
closes only its video. On Linux and Windows a VidBeep that was started for a
video alone ends with its last video window, also when it closes to the tray
otherwise. If a download or a transcription is running or waits for its turn, it
goes on in the tray instead and stays there. Once its main window was opened,
VidBeep stays while that window is open. When it was closed again, the setting for
the tray decides.

## The gallery

Tiles show the whole picture and the length. A tile plays without sound while the
pointer rests on it or the keyboard is on it, but not when the computer asks for
reduced motion. One tile plays at a time. The resolution, a checkbox and the menu
appear with the pointer or the keyboard. A small tile leaves out the resolution.

| Key | Effect |
| --- | --- |
| Arrows, Page Up, Page Down, Home, End | Move through the tiles |
| Enter | Play the video |
| Space | Select the video |
| Ctrl+A | Select all, or none when all are selected |
| `/` or Ctrl+F | Filter by name |
| Delete | Move the selection or the focused video to the trash, after a question |
| Escape in the filter field | Clear the text, or leave the field when it is empty |
| Escape elsewhere | Clear the selection |

A folder is read up to 12 levels deep and up to 5,000 videos in 2,000 folders. A
note tells when something was left out. Hidden files and folders are skipped, but a
hidden video that was opened directly plays.

Links to folders are not followed. A note counts them, and each one can be opened
as a folder of its own. Another note counts the videos of kinds that VidBeep does
not show, such as FLV, VOB, M2TS or a camera’s MTS. Names that end in `.ts`, or in
`.mts` in small letters, are not counted, because most of them are source code.

## Transcript files

Choose **Transcribe** in the gallery or player to save a timestamped text
copy beside each video. For example, opening a parent folder and transcribing
`clips/interview.mp4` creates `clips/interview.txt`. VidBeep keeps the editable
transcript in its library. Click the completion notification to reveal the copy.

For a video with a transcript, choose **Save .txt beside video** in the tile
menu or the player’s “…” menu. This saves the current text, including corrections,
without running transcription again. Opening a transcript creates no file.

An identical copy is reused. If the text differs, VidBeep keeps the old file
and tries `interview (2).txt`, then `interview (3).txt`, and so on. Use **Show
in folder** to find the saved copy. If the folder is read-only or its filesystem
cannot create hard links, the transcript remains available in VidBeep. Use
**Export** to choose a different folder or format.

## The player

| Key | Effect |
| --- | --- |
| Space | Play or pause |
| Left, Right | Back or forward by 5 seconds |
| Up, Down | Volume |
| M, F | Mute, full screen |
| N or Page Down, P or Page Up | Next or previous video |
| Delete | Move the video to the trash, after a question |
| Escape | Leave full screen, then go back to the gallery if this window showed it before |

The bar at the top and the controls fade while a video plays and come back when the
pointer moves. In full screen the bar goes away completely. The player is dark in the
light theme too. In a very narrow window the buttons for the sound, repeating,
transcribing and adding to VidBeep are in the “…” menu.

A video starts again at its end. The repeat button turns that off, and VidBeep
remembers it, as it does with the volume and the speed.

A video that is longer than five minutes goes on where it was left, and a note
offers to start over. VidBeep keeps the paths and places of the last 100 long
videos on this computer. It keeps no place within five seconds of the beginning or
the end. A file that was renamed, moved or replaced by one whose length differs by
more than a second starts at the beginning, and so does one that failed while it
played.

A video that starts pauses a recording that plays in the main window. Other video
windows go on.

“Add to VidBeep” puts the video into the library and leaves the file where it
is. “Transcribe” is a separate action and leaves out files that are empty, gone or
without read permission.
A video that cannot be played says so and offers the default player of the
computer. If VidBeep itself is the default player, use “Show in folder” and choose
another player there. An empty file, a file without read permission and a file that
is gone say that instead. A file that has changed since, for example because its
copy is complete, starts by itself when you return to the window. When only the sound
cannot be played, the picture plays and a note offers the default player too.

The player plays what Chromium can decode. HEVC needs support from the graphics
card, and AVI, WMV and MPEG files usually need another player.

### Clear voice and Close-up

The button with the sound wave has two ways to change the sound while a video plays.
The file stays as it is. Both are off until you switch one on, and then it stays on
for the next videos of the same window. A new window starts without them. They want
opposite things, so switching one on switches the other one off.

**Hold to hear the original** plays the video as it was recorded for as long as you
hold it, with the pointer or with Space or Enter.

#### Clear voice

“Clear voice” lowers wind, traffic and other noise behind a voice. **Strength** says
how much quieter the noise gets. 30 dB is the most and the first choice. VidBeep
remembers it.

Everything that is not a voice gets quieter, music and laughter too. When next to
nothing is left of the sound, for example because a voice is too far away to be told
from the noise, the original is mixed in again, 12 dB quieter, or by the strength if
you chose less. A person who was filmed from the other end of a hall is easier to
understand without Clear voice.

The first use fetches a model of 10 MB. After that it needs no network. The sound of
your videos never leaves the computer. If the model cannot be fetched, or the
computer is too slow for it, the original plays on and a note says why.

#### Close-up

“Close-up” brings out breaths, sips, whispers and other small sounds, by up to 15 dB.
What is loud stays as loud as it is, and so does the steady sound of the room, so a
quiet room does not start to hiss. The left and the right side keep their places. It
also takes away the lowest rumble and makes high tones a little brighter.

It works best on a video from a quiet place. Steady rain or traffic covers the small
sounds, and then it changes little. It also changes less when somebody cut the pauses
of a recording to complete silence. After a cut to a louder place the noise of that
place can be louder for about three seconds. It needs no model and no network.

## For agents

The rules for the look of this window are in
[system.md](../../.interface-design/system.md).

The MCP tools are described in
[agent settings](../mcp-harness-setup.md#videos-of-a-folder-on-this-computer).
