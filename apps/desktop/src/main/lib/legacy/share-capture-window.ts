import {
  captureShareCardPages as characterizedCaptureShareCardPages,
  captureShareCardPng as characterizedCaptureShareCardPng,
  createShareCaptureHost as characterizedCreateShareCaptureHost,
  destroyShareCaptureWindow as characterizedDestroyShareCaptureWindow,
  exportMermaidDiagram as characterizedExportMermaidDiagram,
  isAppWindow as characterizedIsAppWindow,
  isShareCaptureWindow as characterizedIsShareCaptureWindow,
  shareCaptureOffsetScript as characterizedShareCaptureOffsetScript,
  stitchShareCaptureStrips as characterizedStitchShareCaptureStrips,
  writeShareImagePng as characterizedWriteShareImagePng
} from '../share-capture-window'

/** Keep the characterized capture host addressable from the legacy entry. */
export const captureShareCardPages = characterizedCaptureShareCardPages
export const captureShareCardPng = characterizedCaptureShareCardPng
export const createShareCaptureHost = characterizedCreateShareCaptureHost
export const destroyShareCaptureWindow = characterizedDestroyShareCaptureWindow
export const exportMermaidDiagram = characterizedExportMermaidDiagram
export const isAppWindow = characterizedIsAppWindow
export const isShareCaptureWindow = characterizedIsShareCaptureWindow
export const shareCaptureOffsetScript = characterizedShareCaptureOffsetScript
export const stitchShareCaptureStrips = characterizedStitchShareCaptureStrips
export const writeShareImagePng = characterizedWriteShareImagePng
