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
  the gallery and in the player. No second bar comes below it, so nothing jumps
  when a video opens.
- The window buttons keep 120 px at the end of the row, or 80 px at its start on
  macOS. Free space in the row moves the window. Everything that can be clicked or
  that has a tooltip needs the class `no-drag`.
- The part that moves the window comes before the controls in the document.
  Chromium takes the areas in this order, and the other way round the controls are
  dead.
- The name of the folder asks for 120 px and grows. When it has no such room, the
  tools move to a row of their own.
- Labels go in this order: “Subfolders” below 840 px, “Open video folder” and the
  harmless actions of a selection below 720 px. They stay as a tooltip and for a
  screen reader. “Move to trash” always shows its words.

## The player

- The player is dark in every theme, with its menus and notes. A question that
  opens over the window belongs to the app and follows the theme.
- In a window nothing lies on the upper edge of the picture. The bar dims to half
  while the video plays. It does not vanish, because the pointer over a row that
  moves the window sends no events and could not bring it back.
- In full screen the bar lies on the picture and hides completely.
- White text over a picture needs a dark veil, as low as the controls allow. Behind
  the lower controls it is 112 px high, and the darkest part is behind the controls.
- A button that can never be used here is not shown.

## States

| State | In the gallery | Over a video |
| --- | --- | --- |
| Pointer | A neutral plate, or a control that appears | White at 15% |
| On | The green plate, also under the pointer | White at 20%, also under the pointer |
| Off | No plate | An icon at 60% without a plate |
| Selected | A 3 px ring in `--primary-text` and a filled tick | |
| Keyboard | A 2 px line in `--foreground`, outside the ring | A white ring |

On a video, green means selected and nothing else. `--primary` is too dark for a line
on the dark page, so the ring and the tick use `--primary-text`. The rectangle for a
selection is white between two dark lines, because it has to be seen on any
picture.

## Surfaces

- The page and the videos are flat. Only what floats has a border and a shadow:
  the bar of a selection and the menus.
- Every picture has an edge of 1 px, black at 10% in the light theme and white at
  10% in the dark one. It is never tinted.
- A tile has the shape of its video between 9:16 and 16:9. A video beyond that sits
  on black, as in the player.
- Corners: 4 px for the small labels on a picture, 6 px for tiles and the buttons on
  them, 10 px for the floating bar, none for the picture that plays. Everything
  else has the corners of the shared components.

## Space and text

- Steps of 4 px. The tiles are 4 px apart and 12 px from the edge of the window, and
  the bar begins at the same 12 px.
- 14 px for names, counts and notes, 12 px for buttons, 11 px for the labels on a
  picture. Numbers that change have figures of equal width.
- A small button on a picture reacts 6 px beyond its edge.

## Motion

- Only opacity and position change, and never for longer than 300 ms. The bar of the
  player comes in 100 ms and goes in 300 ms. The bar of a selection comes in 160 ms
  from 8 px below, with `cubic-bezier(0.23, 1, 0.32, 1)`.
- One tile plays at a time.
- With reduced motion nothing changes its place and no tile plays by itself.
