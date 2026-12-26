import { WINDOW_MAXIMIZED_CHANNEL, WINDOW_UNMAXIMIZED_CHANNEL } from '@shared/constants'
import { TitleBar as SharedTitleBar } from '@vidbee/ui/components/ui/title-bar'
import { type ReactNode, useEffect, useState } from 'react'
import IconFluentDismiss20Regular from '~icons/fluent/dismiss-20-regular'
import IconFluentMaximize20Regular from '~icons/fluent/maximize-20-regular'
import IconFluentSquareMultiple20Regular from '~icons/fluent/square-multiple-20-regular'
import IconFluentSubtract20Regular from '~icons/fluent/subtract-20-regular'
import { foundationClients, isFoundationDeparture } from '../../lib/foundation'
import { ipcEvents } from '../../lib/ipc'
import { logger } from '../../lib/logger'
import '../../assets/title-bar.css'

interface TitleBarProps {
  className?: string
  platform?: string
  children?: ReactNode
}

// Pages that draw their own title bar replace the old one, so the next one
// starts with the last known state instead of flashing the wrong icon.
let lastMaximized = false

export function TitleBar({ children, className, platform }: TitleBarProps) {
  const [isMaximized, setIsMaximized] = useState(lastMaximized)

  useEffect(() => {
    // Every event or newer read makes an unfinished read outdated.
    let revision = 0
    const update = (value: boolean) => {
      revision += 1
      lastMaximized = value
      setIsMaximized(value)
    }
    const read = async () => {
      // The main process answers for the focused window only.
      if (!document.hasFocus()) {
        return
      }
      revision += 1
      const started = revision
      try {
        const value = await foundationClients.window.isMaximized()
        if (started === revision) {
          update(value)
        }
      } catch (error) {
        if (!isFoundationDeparture(error)) {
          logger.warn('Failed to read the window state:', error)
        }
      }
    }

    // The preload bridge wraps callbacks; only the returned one can be removed.
    const maximized = ipcEvents.on(WINDOW_MAXIMIZED_CHANNEL, () => update(true))
    const unmaximized = ipcEvents.on(WINDOW_UNMAXIMIZED_CHANNEL, () => update(false))
    window.addEventListener('focus', read)
    void read()

    return () => {
      revision += 1
      ipcEvents.removeListener(WINDOW_MAXIMIZED_CHANNEL, maximized)
      ipcEvents.removeListener(WINDOW_UNMAXIMIZED_CHANNEL, unmaximized)
      window.removeEventListener('focus', read)
    }
  }, [])

  return (
    <SharedTitleBar
      className={className}
      icons={{
        close: IconFluentDismiss20Regular,
        maximize: IconFluentMaximize20Regular,
        minimize: IconFluentSubtract20Regular,
        restore: IconFluentSquareMultiple20Regular
      }}
      isMaximized={isMaximized}
      onClose={() => foundationClients.window.close()}
      onMaximize={() => foundationClients.window.maximize()}
      onMinimize={() => foundationClients.window.minimize()}
      platform={platform}
    >
      {children}
    </SharedTitleBar>
  )
}
