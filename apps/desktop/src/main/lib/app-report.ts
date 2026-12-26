import { buildFeedbackReport } from '@vidbee/ui/lib/feedback-diagnostics'
import { app } from 'electron'
import { DesktopApp } from '../App.service'
import { foundationRuntime, runFoundation } from '../legacy/foundation-runtime'
import { settingsManager } from '../settings.compatibility'
import { historyManager } from './history-manager'
import { getYtDlpKernelService } from './ytdlp-kernel-host'

/** The versions that the problem report of the window names. */
export function getAppRuntime() {
  return {
    version: app.getVersion(),
    platform: process.platform,
    osVersion: runFoundation(
      (call) => foundationRuntime.runSync(DesktopApp).forCall(call).getOsVersion
    ),
    electronVersion: process.versions.electron,
    chromiumVersion: process.versions.chrome,
    nodeVersion: process.versions.node
  }
}

/**
 * Write the report that the feedback buttons of the window write, with the same environment fields
 * as its `useAppInfo`. It is only returned, never sent.
 */
export async function buildAppReport(taskId?: string): Promise<string> {
  const { version, osVersion, ...versions } = getAppRuntime()
  const kernel = getYtDlpKernelService().getStatus()
  const settings = settingsManager.getAll()
  const task = taskId === undefined ? undefined : await historyManager.getHistoryById(taskId)
  if (taskId !== undefined && !task) {
    throw new Error('No finished or failed task has this ID. Read list_tasks and try again.')
  }
  return buildFeedbackReport({
    appInfo: {
      appVersion: version,
      osVersion,
      diagnostics: {
        ...versions,
        ytDlpVersion: kernel.ytDlpVersion,
        jsRuntimeVersion: kernel.nodeVersion,
        kernelState: kernel.state,
        kernelSource: kernel.source,
        kernelReady: kernel.ready,
        cookieBrowser: settings.browserForCookies,
        customCookiesFileConfigured: Boolean(settings.cookiesPath),
        proxyConfigured: Boolean(settings.proxy),
        customConfigConfigured: Boolean(settings.configPath),
        maxConcurrentDownloads: settings.maxConcurrentDownloads,
        oneClickQuality: settings.oneClickQuality,
        oneClickContainer: settings.oneClickContainer,
        downloadSubtitles: settings.downloadSubtitles,
        subtitleLanguages: settings.subtitleLanguages?.join(', '),
        embedSubs: settings.embedSubs,
        writeAutoSubs: settings.writeAutoSubs,
        embedThumbnail: settings.embedThumbnail,
        embedMetadata: settings.embedMetadata,
        embedChapters: settings.embedChapters
      }
    },
    task,
    stage: task ? 'download' : undefined,
    error: task?.error,
    sourceUrl: task?.url,
    ytDlpCommand: task?.ytDlpCommand,
    ytDlpLog: task?.ytDlpLog,
    language: settings.language
  })
}
