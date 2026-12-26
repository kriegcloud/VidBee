import { getDesktopDocument, releaseDesktopDocument } from './legacy/document'
import { DesktopAtomProvider } from './runtime/DesktopAtomProvider'
import '@vitejs/plugin-react/preamble'
import './assets/main.css'
import './assets/global.css'

import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { isShareCaptureHash } from '../../compatibility/shared/types/share-card'
import App from './App'
import './i18n'
import i18n from './i18n'
import { logger } from './lib/logger'

// Only the hidden capture window needs this page and its math and HTML parsers.
const ShareCapturePage = lazy(() =>
  import('./pages/ShareCapture').then((module) => ({ default: module.ShareCapturePage }))
)

/** Effect logging runner for document-owned work. */
export const rendererLogging = getDesktopDocument().runtime

// Setup global error handlers
const releaseGlobalErrorHandlers = setupGlobalErrorHandlers()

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

function setupGlobalErrorHandlers() {
  // Handle uncaught JavaScript errors
  const onError = (event: ErrorEvent) => {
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
  }

  // Handle unhandled promise rejections
  const onRejection = (event: PromiseRejectionEvent) => {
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
  }

  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onRejection)
  return () => {
    window.removeEventListener('error', onError)
    window.removeEventListener('unhandledrejection', onRejection)
  }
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
    releaseDesktopDocument(documentOwner)
  }
  render(children)
}
root.unmount = () => {
  releaseDesktopDocument(documentOwner)
  unmount()
}
import.meta.hot?.dispose(() => {
  root.unmount()
  releaseGlobalErrorHandlers()
})
root.render(
  <StrictMode>
    <DesktopAtomProvider
      document={documentOwner}
      failureMessage={() => i18n.t('errors.desktopConnectionLost')}
    >
      {isShareCaptureHash(window.location.hash) ? (
        <Suspense fallback={null}>
          <ShareCapturePage />
        </Suspense>
      ) : (
        <App />
      )}
    </DesktopAtomProvider>
  </StrictMode>
)
