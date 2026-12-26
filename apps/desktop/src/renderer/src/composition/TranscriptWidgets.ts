import {
  displayGpuName,
  formatBytes,
  formatRam,
  toModelStatusView
} from '@renderer/components/settings/asr-model-shared'
import { SpeakerAvatar } from '@renderer/components/transcript/SpeakerAvatar'
import { TabUnderline } from '@renderer/components/transcript/TabUnderline'
import type { TranscriptWidgetPorts } from '@renderer/components/transcript/TranscriptWidgets.props'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { ItemGroup } from '@renderer/components/ui/item'
import { Label } from '@renderer/components/ui/label'
import { Progress } from '@renderer/components/ui/progress'
import { ScrollArea } from '@renderer/components/ui/scroll-area'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { Switch } from '@renderer/components/ui/switch'
import { AsrModelRow } from '@renderer/composition/AsrSettings'
import i18n from '@renderer/i18n'
import { formatClock } from '@renderer/lib/format-clock'
import { ipcEvents, ipcServices } from '@renderer/lib/ipc'
import { logger } from '@renderer/lib/logger'
import { transcriptActions } from '@renderer/lib/transcript-routes'
import { cn } from '@renderer/lib/utils'
import type { TranscriptSnapshotView } from '@renderer/store/TranscriptLibrary.model'
import { buildAssDocument, buildSrtDocument } from '@shared/subtitle-export'
import { DownloadPlatformIcon } from '@vidbee/ui/components/ui/download-platform-icon'
import { formatDateTime } from '@vidbee/ui/lib/format-date-time'
import {
  buildExportUnits,
  buildTranscriptExportFileName,
  buildTranscriptExportText,
  buildVideoSubtitleExportFileName
} from '../../../compatibility/shared/transcript-export'

const dialogs = {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
}
const selects = { Select, SelectContent, SelectItem, SelectTrigger, SelectValue }
const logError = (message: string, error: unknown) => logger.error(message, error)
const run: TranscriptWidgetPorts['upgrade']['run'] = (invoke, onSuccess, onError, onSettled) => {
  const complete = async () => {
    try {
      onSuccess(await invoke())
    } catch (error) {
      onError(error)
    } finally {
      onSettled?.()
    }
  }
  void complete()
}

/** Bind the transcript widgets to the current document and the existing desktop controls. */
export const transcriptWidgetPorts: TranscriptWidgetPorts = {
  source: selects,
  speakers: {
    Button,
    SpeakerAvatar,
    TabUnderline,
    cn,
    formatClock,
    info: {
      formatBytes,
      formatClock,
      formatDate: (date) => formatDateTime(date, i18n.language),
      DownloadPlatformIcon
    }
  },
  speakerCount: {
    ...dialogs,
    ...selects,
    run,
    rediarize: (input) => transcriptActions().rediarize(input) as Promise<TranscriptSnapshotView>,
    logError
  },
  upgrade: {
    ...dialogs,
    AsrModelRow,
    ItemGroup,
    run,
    status: async () => toModelStatusView(await transcriptActions().getModelStatus()),
    upgrade: (input) => transcriptActions().upgrade(input) as Promise<TranscriptSnapshotView>,
    logError,
    formatRam,
    displayGpuName: (machine, fallback) => displayGpuName(machine.gpuName, machine.gpu, fallback)
  },
  export: {
    run,
    ...dialogs,
    ...selects,
    Badge,
    DialogClose,
    Label,
    Progress,
    ScrollArea,
    Switch,
    cn,
    saveText: (options) => ipcServices.fs.saveTextFile(options),
    openFileLocation: (path) => ipcServices.fs.openFileLocation(path),
    exportVideo: (options) => transcriptActions().exportVideo(options),
    cancelVideoExport: () => transcriptActions().cancelVideoExport(),
    onProgress: (listener) => {
      const onProgress = (...args: unknown[]) => {
        const payload = args[0] as { percent?: number | null }
        listener(typeof payload?.percent === 'number' ? payload.percent : null)
      }
      const off = ipcEvents.on('transcript:export-progress', onProgress)
      return () => {
        ipcEvents.removeListener('transcript:export-progress', off ?? onProgress)
      }
    },
    buildUnits: buildExportUnits,
    buildText: buildTranscriptExportText,
    textFilename: buildTranscriptExportFileName,
    videoFilename: buildVideoSubtitleExportFileName,
    buildSrt: buildSrtDocument,
    buildAss: buildAssDocument
  }
}
