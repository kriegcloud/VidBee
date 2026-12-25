import { TitleBar } from '@renderer/components/ui/title-bar'
import { DesktopChromeContext } from '@renderer/desktop-chrome'
import { type ErrorComponentProps, useRouter } from '@tanstack/react-router'
import { useContext, useMemo } from 'react'
import { ErrorPage } from './ErrorPage'

/**
 * Show a failed page inside the app layout. The router clears the error when
 * its matches change, so opening another page or trying again removes it.
 */
export function RouteErrorPage({ error }: ErrorComponentProps) {
  const router = useRouter()
  const appVersion = useContext(DesktopChromeContext)?.appVersion
  const errorInfo = useMemo(
    () => ({
      error: error instanceof Error ? error : new Error(String(error)),
      timestamp: Date.now(),
      context: {
        platform: navigator.platform,
        url: window.location.href,
        userAgent: navigator.userAgent,
        version: appVersion
      }
    }),
    [appVersion, error]
  )

  return (
    <ErrorPage
      errorInfo={errorInfo}
      onGoHome={
        router.state.location.pathname === '/' ? undefined : () => void router.navigate({ to: '/' })
      }
      // Invalidating also reloads a page whose code or data failed to load.
      onRetry={() => void router.invalidate()}
    />
  )
}

/** The same page for routes that get no title bar from the layout. */
export function RouteErrorPageWithTitleBar(props: ErrorComponentProps) {
  return (
    <div className="flex h-full flex-col bg-background">
      <TitleBar platform={window.electron.process.platform} />
      <div className="min-h-0 flex-1">
        <RouteErrorPage {...props} />
      </div>
    </div>
  )
}

/** The root route draws the layout, so its error fills the whole window. */
export function RootErrorPage(props: ErrorComponentProps) {
  return (
    <div className="h-screen">
      <RouteErrorPageWithTitleBar {...props} />
    </div>
  )
}
