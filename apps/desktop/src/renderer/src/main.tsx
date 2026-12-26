import { getDesktopDocument, releaseDesktopDocument } from './legacy/document'
import { DesktopAtomProvider } from './runtime/DesktopAtomProvider'
import '@vitejs/plugin-react/preamble'
import './assets/main.css'
import './assets/global.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { isShareCaptureHash } from '../../compatibility/shared/types/share-card'
import App from './App'
import { rememberAppVersion, reportRendererError } from './components/error/report-renderer-error'
import { ShareCapturePage } from './pages/ShareCapture'
import './i18n'
import i18n from './i18n'
import { logger } from './lib/logger'

/** Effect logging runner for document-owned work. */
export const rendererLogging = getDesktopDocument().runtime

// Setup global error handlers
const releaseGlobalErrorHandlers = setupGlobalErrorHandlers()

// Every error report names the app version, so ask for it early.
if (window?.api && window.electron?.ipcRenderer) {
  import('./lib/foundation')
    .then(({ foundationClients }) => foundationClients.app.getVersion())
    .then(rememberAppVersion)
    .catch((err) => {
      logger.warn('Failed to get app version for error reporting:', err)
    })
}

function setupGlobalErrorHandlers() {
  // Handle uncaught JavaScript errors
  const onError = (event: ErrorEvent) => {
    logger.error('Uncaught error:', event.error)
    reportRendererError({
      error: {
        name: event.error?.name || 'Error',
        message: event.error?.message || event.message || 'Unknown error',
        stack: event.error?.stack || event.filename
      },
      source: { filename: event.filename, lineno: event.lineno, colno: event.colno }
    })
  }

  // Handle unhandled promise rejections
  const onRejection = (event: PromiseRejectionEvent) => {
    logger.error('Unhandled promise rejection:', event.reason)
    const error = event.reason instanceof Error ? event.reason : new Error(String(event.reason))
    reportRendererError({
      error: {
        name: error.name || 'UnhandledPromiseRejection',
        message: error.message || String(event.reason),
        stack: error.stack
      }
    })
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
      {isShareCaptureHash(window.location.hash) ? <ShareCapturePage /> : <App />}
    </DesktopAtomProvider>
  </StrictMode>
)
