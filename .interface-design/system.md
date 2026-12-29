# Look of the video window

The rules for the gallery and the player of VidBeep. They come from a review with
before and after pictures that Benjamin approved on
[28 December 2026](../explorations/desktop-video-player/decisions/2026-12-28-new-look.md).
The rest of the app has its own components and tokens in `packages/ui`, and this
window uses them too. A rule below says only what is special here. The code has the
last word on exact values.

## Direction

A light table for your own clips. The pictures have the colour, everything around
them is quiet. What helps with the video that is under the pointer appears with the
pointer, and the rest stays out of the way.

## One bar per window

- The row of the window buttons is the bar. It is 44 px high, or 40 px on macOS, in
  the gallery and in the player. In a wide window no second bar comes below it, so
  nothing jumps when a video opens.
- The window buttons keep 120 px at the end of the row, or 80 px at its start on
  macOS. Nothing may reach into that room, in any language and with any name.
- Free space in the row moves the window. In the player 64 px stay free beside the
  longest name, and 16 px below 400 px. Everything that can be clicked or that has a
  tooltip needs the class `no-drag`.
- The part that moves the window comes before the controls in the document.
  Chromium takes the areas in this order, and the other way round the controls are
  dead.
- The tools of the gallery move to a row of their own when the window has no room for
  them. The group before them, with the name and the count, asks for 360 px whatever
  it says, or 440 px on macOS. So a number that changes never moves the tools. The
  two groups share one row from about 1080 to 1200 px on, depending on the language.
  Below 900 px there are always two rows, except on macOS.
- The count says one thing at a time: what a filter leaves, how far the reading is,
  or how many videos there are. It is cut before the name of the folder is, and its
  tooltip has the whole text.
- Labels go in this order: those in the bar of the player below 900 px, “Subfolders”
  below 840 px, “Open video folder” and the harmless actions of a selection below
  720 px. They stay for a screen reader and as a tooltip. The tooltip of
  “Subfolders” says what it does instead. “Move to trash” always shows its words.
- The bar of the player also gives up the position in the list below 600 px. Below
  520 px Clear voice, Repeat, Transcribe and “Add to VidBeep” move into its “…”
  menu.

## The player

- The player is dark in every theme, with its menus and notes. A question that
  opens over the window and a short message such as “Path copied” belong to the app
  and follow the theme.
- In a window no control lies on the upper edge of the picture. The bar dims to half
  while the video plays. It does not vanish, because the pointer over a row that
  moves the window sends no events and could not bring it back.
- In full screen the bar lies on the picture and hides completely.
- White text over a picture needs a dark veil, as low as the controls allow. Behind
  the lower controls it is 112 px high, and the darkest part is behind the controls.
- A player below 512 px has no room for all controls in one row. Picture in picture
  and full screen lie right above the others, and the veil is 152 px high.
- A button that can never be used here is not shown.
- A panel of a button in the bar opens below it, also when that button has moved into
  the “…” menu. Like that menu, it closes with a click on the picture, and that click
  does not pause the video. The player gets the keys back.

## States

| State | In the gallery | Over a video |
| --- | --- | --- |
| Pointer | The green plate of the shared buttons, or a control that appears | White at 15% |
| On | The green plate, also under the pointer | White at 20%, also under the pointer |
| Off | No plate, and a neutral one under the pointer | An icon at 60% without a plate, and white at 10% under the pointer |
| Selected | A 3 px ring in `--primary-text` and a filled tick | |
| Keyboard | A video has a 2 px line in `--foreground`, outside the ring. Everything else has the ring of the shared parts. | A white ring. The window buttons keep theirs. |

A button in a note over a video rests on white at 20% and goes to 30% under the
pointer.

On a video, green means selected and nothing else. `--primary` is too dark for a line
on the dark page, so the ring and the tick use `--primary-text`. The rectangle for a
selection is white between two dark lines, because it has to be seen on any
picture.

## Surfaces

- The page and the videos are flat. Only what floats has a shadow: the bar of a
  selection and the menus. The filter and the outlined buttons have a border.
- Every picture has an edge of 1 px, black at 10% in the light theme and white at
  10% in the dark one. It is never tinted. On a selected video this edge is a full
  line in `--background`, between the ring and the picture.
- A tile has the shape of its video between 9:16 and 16:9. A video beyond that sits
  on black, as in the player. A difference of up to 1% is only the rounding of its
  size.
- Corners: 4 px for the small labels on a picture, 6 px for tiles and the buttons on
  them, 10 px for the floating bar, none for the picture that plays. Everything
  else has the corners of the shared components.

## Space and text

- Steps of 4 px. The tiles are 4 px apart and 12 px from the edge of the window, and
  the bar begins at the same 12 px.
- 14 px for names, the count of the gallery and the notes of the player. 12 px for
  buttons, the texts in the bar of the player and the notes of the gallery. 11 px for
  the labels on a picture. Numbers that change have figures of equal width.
- A small button on a picture reacts 6 px beyond its edge. In a tile of 150 px or
  less it does so only towards its corner, so the middle still plays the video.

## Motion

- Only opacity and position change, and never for longer than 300 ms. The bar of the
  player comes in 100 ms and goes in 300 ms. The bar of a selection comes in 160 ms
  from 8 px below, with `cubic-bezier(0.23, 1, 0.32, 1)`.
- One tile plays at a time.
- With reduced motion nothing changes its place and no tile plays by itself.
- This holds for what the window draws itself. Menus and questions have the motion of
  the shared components: they also grow from 95%, and all but the “…” menu of the
  player do so with reduced motion too.
