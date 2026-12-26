import { requestErrorText } from './DownloadGuidance.model'

/** Read the technical text of an error without the Electron transport prefix. A value that is no error has none. */
export const errorDetail = (error: unknown): string =>
  error instanceof Error ? requestErrorText(error) : ''
