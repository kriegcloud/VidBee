import { useSubscriptionCapabilities } from '@renderer/composition/SubscriptionCapabilitiesProvider'
import { withDesktopUtm } from '@renderer/lib/url'
import type { SubscriptionView } from '@renderer/runtime/SubscriptionClient.service'
import { resolveFeedAtom } from '@renderer/runtime/SubscriptionProjection.atoms'
import { settingsAtom } from '@renderer/store/settings'
import {
  SubscriptionFormDialog as SharedSubscriptionFormDialog,
  type SubscriptionFormData
} from '@vidbee/ui/components/subscription/subscription-form-dialog'
import { useAtom, useSetAtom } from 'jotai'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { logger } from '../../lib/logger'
import { profileFolder } from '../../pages/parties/PartyLauncher'

export type { SubscriptionFormData }

interface SubscriptionFormDialogProps {
  mode: 'add' | 'edit'
  subscription?: SubscriptionView
  open: boolean
  initialUrl?: string
  initialCategories?: string[]
  onSave: (data: SubscriptionFormData) => Promise<void>
  onClose: () => void
}

/**
 * Desktop wrapper around the shared subscription form.
 */
export function SubscriptionFormDialog({
  mode,
  subscription,
  open,
  initialUrl,
  initialCategories,
  onSave,
  onClose
}: SubscriptionFormDialogProps) {
  const { t } = useTranslation()
  const { selectDirectory, openExternal } = useSubscriptionCapabilities()
  const [settings] = useAtom(settingsAtom)
  const resolveFeed = useSetAtom(resolveFeedAtom)

  const handleSelectDirectory = useCallback(async () => {
    try {
      return await selectDirectory()
    } catch (error) {
      logger.error('Failed to select directory:', error)
      toast.error(t('subscriptions.notifications.directoryError'))
      return null
    }
  }, [selectDirectory, t])

  const handleOpenRssDocs = useCallback(async () => {
    try {
      await openExternal(withDesktopUtm('https://vidbee.org/docs/rss/'))
    } catch (error) {
      logger.error('Failed to open RSS documentation:', error)
      toast.error(t('subscriptions.notifications.openLinkError'))
    }
  }, [openExternal, t])

  return (
    <SharedSubscriptionFormDialog
      downloadDefaults={{
        downloadType: settings.oneClickDownloadType,
        downloadQuality: settings.oneClickQuality,
        downloadContainer: settings.oneClickContainer
      }}
      downloadPath={settings.downloadPath}
      initialCategories={initialCategories}
      initialUrl={initialUrl}
      mode={mode}
      onClose={onClose}
      onlyLatestDefault={settings.subscriptionOnlyLatestDefault}
      onOpenRssDocs={handleOpenRssDocs}
      onResolveFeed={resolveFeed}
      onSave={onSave}
      onSelectDirectory={handleSelectDirectory}
      open={open}
      resolveProfileFolder={profileFolder}
      subscription={subscription}
      supportsSubtitleDownloads
    />
  )
}
