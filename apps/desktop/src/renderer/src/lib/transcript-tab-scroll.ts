import * as native from './TranscriptTabScroll.model'
export const findTranscriptTab = native.findTranscriptTab
export const transcriptTabScrollDeltaX = (
  viewport: Pick<HTMLElement, 'getBoundingClientRect' | 'scrollLeft'>,
  child: Pick<HTMLElement, 'getBoundingClientRect'>,
  padding = 8
) => native.transcriptTabScrollDeltaX(viewport, child, padding)
export const scrollTranscriptTabIntoView = (
  viewport: HTMLElement,
  child: HTMLElement,
  behavior: ScrollBehavior = 'auto'
) => native.scrollTranscriptTabIntoView(viewport, child, behavior)
