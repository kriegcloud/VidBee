import * as native from './TranscriptVirtual.model'
export const CAPTION_LIST_OVERSCAN = native.CAPTION_LIST_OVERSCAN
export const CAPTION_LIST_PADDING_PX = native.CAPTION_LIST_PADDING_PX
export const CAPTION_ROW_CHAR_WIDTH_PX = native.CAPTION_ROW_CHAR_WIDTH_PX
export const CAPTION_ROW_GAP_PX = native.CAPTION_ROW_GAP_PX
export const CAPTION_ROW_HEADER_PX = native.CAPTION_ROW_HEADER_PX
export const CAPTION_ROW_H_INSET_PX = native.CAPTION_ROW_H_INSET_PX
export const CAPTION_ROW_LINE_PX = native.CAPTION_ROW_LINE_PX
export const CAPTION_LIST_ESTIMATE_WIDTH_PX = native.CAPTION_LIST_ESTIMATE_WIDTH_PX
export const CAPTION_LIST_INITIAL_RECT = native.CAPTION_LIST_INITIAL_RECT
export const captionCharsPerLine = native.captionCharsPerLine
export const estimateCaptionRowHeight = (
  textLength: number,
  listWidthPx = CAPTION_LIST_ESTIMATE_WIDTH_PX
) => native.estimateCaptionRowHeight(textLength, listWidthPx)
export const estimateCaptionListOffset = (
  textLengths: readonly number[],
  index: number,
  viewportHeight: number,
  listWidthPx = CAPTION_LIST_ESTIMATE_WIDTH_PX
) => native.estimateCaptionListOffset(textLengths, index, viewportHeight, listWidthPx)
export const resolveCaptionListRect = (
  rect: { height: number; width: number },
  fallback = CAPTION_LIST_INITIAL_RECT
) => native.resolveCaptionListRect(rect, fallback)
export const observeCaptionListRect = native.observeCaptionListRect
export const measureCaptionRow = native.measureCaptionRow
