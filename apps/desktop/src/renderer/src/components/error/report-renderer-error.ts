import { logger } from '@renderer/lib/logger'

interface RendererErrorDetails {
  readonly error: { name: string; message: string; stack?: string }
  readonly componentStack?: string | null
  /** Replaces the version from the start of the app. */
  readonly version?: string
  /** Where in the page scripts an uncaught error came from. */
  readonly source?: { filename: string; lineno: number; colno: number }
}

let appVersion: string | undefined

/** Keep the app version for later reports. An error can arrive at a place that cannot ask for it. */
export const rememberAppVersion = (version: string): void => {
  appVersion = version
}

/** Send an error of this window to the main process log. */
export const reportRendererError = ({
  componentStack,
  error,
  source,
  version = appVersion
}: RendererErrorDetails): void => {
  if (!window?.api) {
    return
  }
  try {
    window.api.send('error:renderer', {
      error: { name: error.name, message: error.message, stack: error.stack },
      errorInfo: { componentStack },
      timestamp: Date.now(),
      context: {
        url: window.location.href,
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        version,
        ...source
      }
    })
  } catch (err) {
    logger.error('Failed to send error to main process:', err)
  }
}
