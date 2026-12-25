import { TikTokSignIn } from '@vidbee/downloader-core/social-media'
import { type TranslationDictionary, translationResources } from '@vidbee/i18n'
import { normalizeLanguageCode } from '@vidbee/i18n/languages'
import { sanitizeOutput } from '@vidbee/task-queue-legacy'
import * as S from 'effect/Schema'
import { z } from 'zod'
import {
  agentAiSettingsSchema,
  agentSettingsSchema
} from '../../compatibility/shared/agent-settings'
import { SettingKey } from '../../shared/Settings.model'
import { WHATS_NEW_FEATURE_IDS, WHATS_NEW_ID } from '../../shared/whats-new'
import { getAgentSettings, manageAgentAi, updateAgentSettings } from '../lib/agent-capability-host'
import { buildAppReport, getAppRuntime } from '../lib/app-report'
import { getExtensionCookieConnection } from '../lib/extension-cookies'
import { resetAgentSettings, updateDesktopSettings } from '../lib/settings-host'
import { getDesktopTaskQueue } from '../lib/task-queue-host'
import { getYtDlpKernelService } from '../lib/ytdlp-kernel-host'
import { settingsManager } from '../settings.compatibility'
import { defineMcpSchemaTool, defineMcpTool, mcpId } from './tool'

const read = { readOnlyHint: true, idempotentHint: true }

function getSetting(key: SettingKey) {
  switch (key) {
    case 'agentManagementTools':
    case 'lastSeenWhatsNew':
      return settingsManager.get(key)
    case 'tiktokSignIn':
      return settingsManager.get(key) ?? 'auto'
    case 'extensionCookieSources':
      return getExtensionCookieConnection().sources.map(
        ({ id, browser, variant, lastConnectedAt }) => ({
          id,
          browser,
          variant,
          lastConnectedAt
        })
      )
    default: {
      // Keep the public projection, especially for the redacted proxy.
      const { settings } = getAgentSettings()
      return settings[key] ?? null
    }
  }
}

/** The texts of the release card in the language of the app. */
function whatsNewTexts() {
  const language = normalizeLanguageCode(settingsManager.get('language'))
  const translation = (translationResources[language] ?? translationResources.en)
    .translation as TranslationDictionary
  const { title, description, features } = translation.whatsNew
  return {
    title,
    description,
    features: WHATS_NEW_FEATURE_IDS.map((id) => ({
      id,
      title: features[id].title,
      description: features[id].description
    }))
  }
}

/** Publish app health and validated public settings while keeping saved credentials private. */
export function createMcpSettingsTools() {
  return [
    defineMcpTool(
      'get_app_status',
      'Read Desktop version and platform, the versions of the operating system, Electron, Chromium and Node, downloader readiness, extension connection and queue status. With report=true the answer also has the text of the problem report that the feedback buttons of the window make, without passwords and user names of paths. The report is only returned, never sent: the user decides whether to post it.',
      z.object({
        report: z.boolean().optional().describe('true adds the text of the problem report.'),
        reportTaskId: mcpId
          .optional()
          .describe(
            'ID of a finished or failed task from list_tasks. The report then also has its error, address, command and full log. Needs report=true.'
          )
      }),
      async ({ report, reportTaskId }) => {
        if (reportTaskId && !report) {
          throw new Error('reportTaskId needs report=true.')
        }
        return {
          ...getAppRuntime(),
          ytDlp: getYtDlpKernelService().getStatus(),
          extension: getExtensionCookieConnection(),
          queue: getDesktopTaskQueue().stats(),
          ...(report ? { report: sanitizeOutput(await buildAppReport(reportTaskId)) } : {})
        }
      },
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'get_settings',
      'Read public Desktop preferences. API keys, cookie contents and proxy credentials are never returned.',
      z.object({}),
      getAgentSettings,
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpSchemaTool(
      'get_setting',
      'Read one Desktop preference. agentManagementTools is read-only. For source removal revisions use get_extension_connection. Proxy credentials stay redacted.',
      S.Struct({ key: SettingKey }),
      ({ key }) => ({ key, value: getSetting(key) }),
      read
    ),
    defineMcpSchemaTool(
      'set_tiktok_sign_in',
      'Select which existing sign-in to use for TikTok downloads. No credentials are accepted and this does not open a sign-in window.',
      S.Struct({ mode: TikTokSignIn }),
      ({ mode }, signal) => {
        signal.throwIfAborted()
        updateDesktopSettings({ tiktokSignIn: mode })
        return { mode: getSetting('tiktokSignIn') }
      },
      { idempotentHint: true }
    ),
    defineMcpSchemaTool(
      'get_whats_new_status',
      'Read the current release card: its ID, whether Desktop should still show it, and its title, description and features in the language of the app. Dismiss it with mark_whats_new_seen.',
      S.Record(S.String, S.Never),
      () => ({
        id: WHATS_NEW_ID,
        shouldPrompt: settingsManager.shouldPromptWhatsNew(),
        ...whatsNewTexts()
      }),
      read
    ),
    defineMcpSchemaTool(
      'mark_whats_new_seen',
      'Dismiss the current release card using the ID from get_whats_new_status.',
      S.Struct({ id: S.Literal(WHATS_NEW_ID) }),
      (_, signal) => {
        signal.throwIfAborted()
        settingsManager.markWhatsNewSeen()
        return { id: WHATS_NEW_ID, shouldPrompt: settingsManager.shouldPromptWhatsNew() }
      },
      { idempotentHint: true }
    ),
    defineMcpSchemaTool(
      'reset_settings',
      'Reset Desktop preferences including paths, login, cookie sources and queue defaults. Preserves the built-in agent management permission. Review get_settings first and supply confirm=true. Does not remove downloaded media.',
      S.Struct({ confirm: S.Literal(true) }),
      (_, signal) => {
        signal.throwIfAborted()
        resetAgentSettings()
        return { reset: true, agentManagementTools: settingsManager.get('agentManagementTools') }
      },
      { destructiveHint: true }
    ),
    defineMcpTool(
      'update_settings',
      'Patch declared Desktop preferences, including download/subtitle defaults, language/theme, concurrency and ASR tier. Unspecified fields are preserved. Each field explains its values; the current ones are in get_settings. Paths must be absolute. Browsers and profiles for browserForCookies come from list_installed_browsers and get_browser_profile_path, models for cloudTranscriptionModelId from get_cloud_transcription_models. The ASR tier must be installed: install one with ensure_asr_tier.',
      agentSettingsSchema,
      (input, signal) => {
        if (input.proxy) {
          const proxy = URL.parse(input.proxy)
          if (!proxy || proxy.username || proxy.password || proxy.search || proxy.hash) {
            throw new Error('Use a proxy URL without credentials, query or fragment.')
          }
        }
        return updateAgentSettings(input, { approvedPath: true, signal })
      },
      { idempotentHint: true }
    ),
    defineMcpTool(
      'get_ai_settings',
      'Read configured AI providers and saved prompts without API keys or embedded endpoint credentials.',
      z.object({}),
      () => manageAgentAi({ action: 'list' }),
      { readOnlyHint: true, idempotentHint: true }
    ),
    defineMcpTool(
      'manage_ai_settings',
      'Manage provider models/capabilities, select or test saved providers, inspect/select Cloud models, and save/delete/restore prompts. Reuse saved keys through copyApiKeyFromId; configure new secrets inside Desktop Settings.',
      agentAiSettingsSchema,
      (input) => manageAgentAi(input),
      { destructiveHint: true, openWorldHint: true }
    )
  ]
}
