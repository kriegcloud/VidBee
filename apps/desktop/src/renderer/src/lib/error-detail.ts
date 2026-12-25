const REMOTE_PREFIX = /^Error invoking remote method '[^']*': (?:\w*Error: )?/

/** Read the technical text of an error without the Electron transport prefix. */
export const errorDetail = (error: unknown): string =>
  (error instanceof Error ? error.message : '').replace(REMOTE_PREFIX, '').trim()
