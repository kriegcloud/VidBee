import { logger } from '@renderer/lib/logger'

/** Send a caught render error to the main process log. */
export const reportRendererError = (
  error: Error,
  componentStack?: string | null,
  version?: string
): void => {
  if (!window?.api) {
    return
  }
  try {
    window.api.send('error:renderer', {
      error: {
        name: error.name,
        message: error.message,
        stack: error.stack
      },
      errorInfo: { componentStack },
      timestamp: Date.now(),
      context: {
        url: window.location.href,
        userAgent: navigator.userAgent,
        platform: navigator.platform,
        version
      }
    })
  } catch (err) {
    logger.error('Failed to send error to main process:', err)
  }
}
