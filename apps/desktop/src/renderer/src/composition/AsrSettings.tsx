import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemSeparator,
  ItemTitle
} from '@renderer/components/ui/item'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { Switch } from '@renderer/components/ui/switch'
import { useCloudAccount } from '@renderer/hooks/use-cloud-account'
import { logger } from '@renderer/lib/logger'
import { transcriptActions } from '@renderer/lib/transcript-routes'
import type { AsrTierId } from '@vidbee/transcription/Literal.model'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { AsrModelPicker as ModelPicker } from '../components/settings/AsrModelPicker'
import type {
  AsrModelPickerProps,
  AsrModelRowProps,
  AsrPickerPorts,
  CloudTranscriptionPorts
} from '../components/settings/AsrSettings.props'
import { AsrModelRow as ModelRow } from '../components/settings/asr-model-row'
import { isCancelledDownload, toModelStatusView } from '../components/settings/asr-model-shared'
import { CloudTranscriptionSettings as CloudSettings } from '../components/settings/CloudTranscriptionSettings'
import type { SettingsPanels } from '../runtime/SettingsPanels'

const rowControls = {
  Badge,
  Button,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemSeparator,
  ItemTitle
}

/** Supply app settings primitives to the ASR model row. */
export const AsrModelRow = (props: AsrModelRowProps) => (
  <ModelRow {...props} controls={rowControls} />
)

const useRefresh: AsrPickerPorts['useRefresh'] = (setStatus) => {
  const refresh = useCallback(async () => {
    try {
      setStatus(toModelStatusView(await transcriptActions().getModelStatus()))
    } catch (error) {
      logger.error('Failed to load transcription model status', error)
    }
  }, [setStatus])

  return refresh
}

const useModelActions: AsrPickerPorts['useModelActions'] = ({
  status,
  onSelectTier,
  markBusy,
  refresh
}) => {
  const { t } = useTranslation()
  /**
   * Download a missing model if needed, then make it the active default.
   */
  const handleSelect = async (tier: AsrTierId) => {
    const ready = status?.tiers.find((item) => item.id === tier)?.ready === true
    markBusy(tier, true)
    try {
      await transcriptActions().setTier(tier)
      await onSelectTier(tier)
      await refresh()
    } catch (error) {
      if (!ready && isCancelledDownload(error)) {
        logger.info('ASR model download cancelled', { tier })
        await refresh()
        return
      }
      logger.error('Failed to download and use ASR tier', error)
      toast.error(t(ready ? 'settings.asrTierActivateError' : 'settings.asrDownloadError'))
    } finally {
      markBusy(tier, false)
    }
  }

  /**
   * Abort an in-progress model download.
   */
  const handleCancel = async (tier: AsrTierId) => {
    try {
      await transcriptActions().cancelTier(tier)
      await refresh()
    } catch (error) {
      logger.error('Failed to cancel ASR download', error)
      toast.error(t('settings.asrCancelError'))
    }
  }

  /**
   * Remove a downloaded model that is not currently in use.
   */
  const handleDelete = async (tier: AsrTierId) => {
    markBusy(tier, true)
    try {
      await transcriptActions().deleteTier(tier)
      await refresh()
    } catch (error) {
      logger.error('Failed to delete ASR tier', error)
      toast.error(t('settings.asrDeleteError'))
    } finally {
      markBusy(tier, false)
    }
  }

  return { handleSelect, handleCancel, handleDelete }
}

const sharedControls = {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
}
const pickerPorts: AsrPickerPorts = {
  ...sharedControls,
  AsrModelRow,
  ItemSeparator,
  Switch,
  useRefresh,
  useModelActions,
  every: (callback, interval) => {
    const timer = window.setInterval(callback, interval)
    return () => window.clearInterval(timer)
  }
}

/** Mount the local model settings against the visible document's selected binding. */
export const AsrModelPicker = (props: AsrModelPickerProps) => (
  <ModelPicker {...props} ports={pickerPorts} />
)

const cloudPorts: CloudTranscriptionPorts = {
  ...sharedControls,
  Button,
  readCatalog: () => transcriptActions().getCloudModels(),
  useAccount: useCloudAccount,
  signIn: async (onFailure) => {
    try {
      await window.requestAuth()
    } catch {
      onFailure()
    }
  },
  showError: toast.error
}

/** Mount Cloud settings with the current Account owner. */
export const CloudTranscriptionSettings: SettingsPanels['CloudTranscriptionSettings'] = (props) => (
  <CloudSettings {...props} ports={cloudPorts} />
)
