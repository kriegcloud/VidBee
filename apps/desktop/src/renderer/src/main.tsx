import { getDesktopDocument } from './legacy/document'
import { DesktopAtomProvider } from './runtime/DesktopAtomProvider'
import '@vitejs/plugin-react/preamble'
import './assets/main.css'
import './assets/global.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { isShareCaptureHash } from '../../compatibility/shared/types/share-card'
import App from './App'
import { ShareCapturePage } from './pages/ShareCapture'
import './i18n'
import { bindTranscriptMediaPlayerClientsFromIpc } from './hooks/transcript-media-player-clients'
import { bindTranscriptPlaybackPositionClients } from './hooks/transcript-playback-position.clients'
import i18n from './i18n'
import { logger } from './lib/logger'
import { bindPlaybackCueSyncClients } from './store/transcript-playback-cues.clients'

bindTranscriptMediaPlayerClientsFromIpc()
bindPlaybackCueSyncClients()
bindTranscriptPlaybackPositionClients()

/** Effect logging runner for document-owned work. */
export const rendererLogging = getDesktopDocument().runtime

// Setup global error handlers
setupGlobalErrorHandlers()

// Get app version asynchronously
let appVersion: string | undefined
if (window?.api && window.electron?.ipcRenderer) {
  import('./lib/foundation')
    .then(({ foundationClients }) => foundationClients.app.getVersion())
    .then((version) => {
      appVersion = version
    })
    .catch((err) => {
      logger.warn('Failed to get app version for error reporting:', err)
    })
}

function setupGlobalErrorHandlers(): void {
  // Handle uncaught JavaScript errors
  window.addEventListener('error', (event) => {
    logger.error('Uncaught error:', event.error)
    if (window?.api) {
      try {
        window.api.send('error:renderer', {
          error: {
            name: event.error?.name || 'Error',
            message: event.error?.message || event.message || 'Unknown error',
            stack: event.error?.stack || event.filename
          },
          timestamp: Date.now(),
          context: {
            url: window.location.href,
            userAgent: navigator.userAgent,
            platform: navigator.platform,
            version: appVersion,
            filename: event.filename,
            lineno: event.lineno,
            colno: event.colno
          }
        })
      } catch (err) {
        logger.error('Failed to send error to main process:', err)
      }
    }
  })

  // Handle unhandled promise rejections
  window.addEventListener('unhandledrejection', (event) => {
    logger.error('Unhandled promise rejection:', event.reason)
    if (window?.api) {
      try {
        const error = event.reason instanceof Error ? event.reason : new Error(String(event.reason))

        window.api.send('error:renderer', {
          error: {
            name: error.name || 'UnhandledPromiseRejection',
            message: error.message || String(event.reason),
            stack: error.stack
          },
          timestamp: Date.now(),
          context: {
            url: window.location.href,
            userAgent: navigator.userAgent,
            platform: navigator.platform,
            version: appVersion
          }
        })
      } catch (err) {
        logger.error('Failed to send error to main process:', err)
      }
    }
  })
}

const rootElement = document.getElementById('root')
if (!rootElement) {
  throw new Error('Root element not found')
}
const documentOwner = getDesktopDocument()
const root = createRoot(rootElement)
const render = root.render.bind(root)
const unmount = root.unmount.bind(root)
// These are explicit permanent departures; React effect replay only borrows the registry.
root.render = (children) => {
  if (children === null) {
    void documentOwner.close()
  }
  render(children)
}
root.unmount = () => {
  void documentOwner.close()
  unmount()
}
root.render(
  <StrictMode>
    <DesktopAtomProvider
      document={documentOwner}
      failureMessage={() => i18n.t('errors.desktopConnectionLost')}
    >
      {isShareCaptureHash(window.location.hash) ? <ShareCapturePage /> : <App />}
    </DesktopAtomProvider>
  </StrictMode>
)
