import { TikTokSignIn } from '@vidbee/downloader-core/social-media'
import * as S from 'effect/Schema'
import { app } from 'electron'
import { z } from 'zod'
import { agentSettingsSchema } from '../../compatibility/shared/agent-settings'
import { SettingKey } from '../../shared/Settings.model'
import { WHATS_NEW_ID } from '../../shared/whats-new'
import { agentAiInputSchema, agentSkillsInputSchema } from '../lib/agent-ai-schema'
import { getAgentSettings, manageAgentAi, updateAgentSettings } from '../lib/agent-capability-host'
import { getExtensionCookieConnection } from '../lib/extension-cookies'
import { resetAgentSettings, updateDesktopSettings } from '../lib/settings-host'
import { getDesktopTaskQueue } from '../lib/task-queue-host'
import { getYtDlpKernelService } from '../lib/ytdlp-kernel-host'
import { settingsManager } from '../settings.compatibility'
import { defineMcpSchemaTool, defineMcpTool } from './tool'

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

/** Publish app health and validated public settings while keeping saved credentials private. */
export function createMcpSettingsTools() {
  return [
    defineMcpTool(
      'get_app_status',
      'Read Desktop version/platform, downloader readiness, extension connection and queue status.',
      z.object({}),
      () => ({
        version: app.getVersion(),
        platform: process.platform,
        ytDlp: getYtDlpKernelService().getStatus(),
        extension: getExtensionCookieConnection(),
        queue: getDesktopTaskQueue().stats()
      }),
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
      'Check whether Desktop should show the current release card.',
      S.Record(S.String, S.Never),
      () => ({ id: WHATS_NEW_ID, shouldPrompt: settingsManager.shouldPromptWhatsNew() }),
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
      'Patch declared Desktop preferences, including download/subtitle defaults, language/theme, concurrency and ASR tier. Unspecified fields are preserved. Paths must be absolute; the ASR tier must be installed.',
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
      'Manage the AI providers, their models, saved prompts and the TubeAlfred key. Read ids and prompt names from get_ai_settings first. One provider entry can hold several models that share address, name and key; providers with the same groupId are one entry. Reading: catalog lists the provider presets and Cloud models; list_catalog_models lists the known models of a presetId; get_model_capabilities returns context size, vision and thinking values of a presetId and modelId, or null when unknown; list_remote_models asks the provider which models the saved key can use and fails with the reason when the list cannot be read; tubealfred_status checks the TubeAlfred key and its credit balance. Providers: save_provider creates an entry from presetId and modelId; add_model adds modelId to the entry of id; update_provider changes id, and name, baseUrl and presetId then apply to its whole entry; clear empties optional values; test_provider sends one short paid request with the saved values of id, with changed values that are not saved, or with a presetId and modelId; select_provider chooses id, or null for Cloud; select_cloud_model chooses a Cloud modelId. delete_provider deletes one model, or the whole entry with allModels=true, and its saved key goes with it. Prompts are skills: save_prompt writes name, description and content, and saving a built-in one makes a personal copy whose name is returned as savedPromptName; delete_prompt deletes a personal skill and its folder; restore_prompts brings back missing built-in ones. To install skills or change where they appear use manage_ai_skills. Both deletions and remove_tubealfred_key cannot be undone and need confirm=true. Keys are never accepted or returned: the user enters them in Desktop Settings. A saved key, also through copyApiKeyFromId, is only used for the server it was saved for. catalog, select_cloud_model, list_remote_models, test_provider and tubealfred_status use the network.',
      agentAiInputSchema,
      (input) => manageAgentAi(input),
      { destructiveHint: true, openWorldHint: true }
    ),
    defineMcpTool(
      'manage_ai_skills',
      'List, install and set up skills. A skill is a SKILL.md text, with optional files, that later steers the built-in Agent of the app, so install one only when the user asked for that skill, and show the user the returned name, description and files. Nothing in a skill is run by installing it. install_file installs a .md or .zip file from an absolute path on this computer (at most 10 MB). find_github looks for skills in a public GitHub repository and returns repository, revision and the paths of the SKILL.md files; install_github takes these values with one path and installs that skill. Both use the network. An existing skill is never replaced: a taken name is an error. customize makes a personal copy of a built-in skill, with auto-run off, and returns its new name. set_auto_run decides whether a skill runs by itself when a new transcript is ready, which can use paid AI requests. set_sidebar shows or hides its shortcut beside transcripts. folder returns the folder of a personal skill, or of the whole library without a name; the app notices edits there. Write, delete or restore skills with manage_ai_settings, read their text with get_ai_settings and save one as a file with export_skill_document.',
      agentSkillsInputSchema,
      async (input, signal) =>
        await (await import('../lib/agent-ai-skills')).manageAgentSkills(input, signal),
      { openWorldHint: true }
    )
  ]
}
