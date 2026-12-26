import {
  applyViaVidBeeFilename,
  FILENAME_STYLE_PREVIEWS,
  FILENAME_STYLES,
  VIA_VIDBEE_LABEL
} from '@vidbee/downloader-core/filename-style'
import {
  FOLLOW_INTERFACE_SUBTITLE_LANGUAGE,
  MAX_SUBTITLE_LANGUAGES
} from '@vidbee/downloader-core/subtitle-languages'
import { languages } from '@vidbee/i18n/languages'
import { ASR_TIER_IDS } from '@vidbee/transcription/asr'
import { z } from 'zod'
import { AGENT_THINKING_LEVELS } from '../../shared/agent-chat'
import type { AppSettings } from '../../shared/types'
import { TTS_FAMILIES, ttsModelIdSchema } from './tts-models'

const text = z.string().max(4096)

/** The names of the settings window's preview, so that a style can be chosen by its result. */
const filenameStyleExamples = FILENAME_STYLES.map(
  (style) => `${style}: "${FILENAME_STYLE_PREVIEWS[style].video}"`
).join('; ')

/** Explicit public setting fields; internal migration markers and enforced updates are excluded. */
export const agentSettingsSchema = z
  .object({
    downloadPath: text
      .min(1)
      .describe(
        'Absolute folder for new downloads. It is created when it does not exist. Files that are already downloaded stay where they are.'
      ),
    maxConcurrentDownloads: z.number().int().min(1).max(10),
    downloadWithoutChannelSubfolders: z
      .boolean()
      .describe(
        'true saves single videos directly in the Videos folder instead of in a subfolder per channel.'
      ),
    browserForCookies: text.describe(
      'Browser whose sign-ins downloads use: "none", a browser name such as "firefox" or "chrome", or browser:profile such as "chrome:Profile 1". The profile is a profile name or an absolute path to a profile folder.'
    ),
    cookiesPath: text.describe(
      'Absolute path of a Netscape cookies.txt file for downloads. An empty string clears it.'
    ),
    proxy: text.describe(
      'Proxy for downloads, such as "http://proxy.example:8080" (http, https, socks4, socks5 or socks5h). An empty string clears it.'
    ),
    configPath: text.describe(
      'Absolute path of an own yt-dlp configuration file. An empty string clears it.'
    ),
    language: z.enum(
      Object.keys(languages) as [AppSettings['language'], ...AppSettings['language'][]]
    ),
    theme: z.enum(['system', 'light', 'dark']),
    oneClickDownload: z
      .boolean()
      .describe(
        'true starts a pasted link at once with the oneClick values; false lets the user choose formats first.'
      ),
    oneClickDownloadType: z.enum(['video', 'audio']),
    oneClickQuality: z
      .enum(['best', 'good', 'normal', 'bad', 'worst'])
      .describe(
        'best takes the highest quality there is, good up to 1080p, normal up to 720p, bad up to 480p, worst the smallest one.'
      ),
    oneClickContainer: z
      .enum(['auto', 'mp4', 'mkv', 'webm', 'original'])
      .describe(
        'File type of videos. auto makes MP4, or MKV where the codecs do not fit into MP4; mp4, mkv and webm always make that type; original leaves the choice to yt-dlp. WebM cannot hold a cover picture.'
      ),
    closeToTray: z
      .boolean()
      .describe(
        'true keeps the app running in the tray when its window is closed; false quits it, except on macOS.'
      ),
    hideDockIcon: z
      .boolean()
      .describe('macOS only: hide the Dock icon while the window is closed.'),
    launchAtLogin: z
      .boolean()
      .describe('macOS and Windows only: open the app after the user signs in to the computer.'),
    subscriptionOnlyLatestDefault: z
      .boolean()
      .describe(
        'Starting value for new subscriptions: true skips older items and downloads only the newest one.'
      ),
    enableDownloadNotifications: z.boolean(),
    rememberLastAudioLanguage: z
      .boolean()
      .describe('true stores the audio language chosen last as preferredAudioLanguage.'),
    preferredAudioLanguage: text.describe(
      'Language code of the audio track to prefer, such as "en". An empty string means no preference.'
    ),
    downloadSubtitles: z
      .boolean()
      .describe('true saves subtitle files next to videos in the subtitleLanguages that exist.'),
    subtitleLanguages: z
      .array(z.string().min(1).max(100))
      .min(1)
      .max(MAX_SUBTITLE_LANGUAGES)
      .describe(
        `Language codes such as "en", "pt-BR" or "zh-Hans", the most wanted first. "${FOLLOW_INTERFACE_SUBTITLE_LANGUAGE}" stands for the language of the app. A video gets every listed language that exists; where only one caption file is fetched, the first that exists is used. The list replaces the saved one.`
      ),
    embedSubs: z.boolean().describe('true also puts the subtitles into the video file.'),
    writeAutoSubs: z
      .boolean()
      .describe('true uses automatic captions where the creator has no subtitles in the language.'),
    embedThumbnail: z
      .boolean()
      .describe(
        'true uses the thumbnail as cover picture. For WebM it is saved as a separate file.'
      ),
    embedMetadata: z.boolean(),
    embedChapters: z.boolean(),
    filenameStyle: z
      .enum(FILENAME_STYLES)
      .describe(
        `Naming of new files while sequentialFilenames and shareWatermark are false. Examples: ${filenameStyleExamples}. Audio names have no resolution or codec.`
      ),
    filenameViaVidBee: z
      .boolean()
      .describe(
        `true adds "${VIA_VIDBEE_LABEL}" to the names, such as "${applyViaVidBeeFilename(FILENAME_STYLE_PREVIEWS.basic.video, true)}".`
      ),
    shareWatermark: z
      .boolean()
      .describe(
        'true adds a watermark with title, author and app name to videos, and names the files by their title only.'
      ),
    sequentialFilenames: z
      .boolean()
      .describe(
        'true names new files 1, 2, 3 and so on in each folder, whatever filenameStyle says.'
      ),
    autoTranscribeAfterDownload: z
      .boolean()
      .describe(
        'true starts a local transcript on this computer after each download. Jobs that are already queued stay.'
      ),
    maxConcurrentTranscriptions: z.number().int().min(1).max(4),
    asrTier: z
      .enum(ASR_TIER_IDS)
      .describe('Local speech recognition model. It must be installed first.'),
    ttsModelId: ttsModelIdSchema.describe(
      'Speech model with which the built-in Agent dubs videos. Its files are downloaded on first use.'
    ),
    transcriptionProvider: z
      .enum(['local', 'cloud'])
      .describe(
        'local transcribes on this computer. cloud uploads the audio to VidBeep Cloud, needs a signed-in account and spends AI credits.'
      ),
    cloudTranscriptionModelId: z
      .string()
      .min(1)
      .max(200)
      .describe('Model for transcriptionProvider cloud. The models differ in price.'),
    downloadMirror: z
      .enum(['auto', 'cn', 'global'])
      .describe(
        'Source of yt-dlp, ffmpeg, Node and the transcript models: cn uses mirrors in China, global the official servers.'
      )
  } satisfies Record<
    Exclude<
      keyof AppSettings,
      'lastSeenWhatsNew' | 'agentManagementTools' | 'extensionCookieSources' | 'tiktokSignIn'
    >,
    z.ZodType
  >)
  .partial()
  .strict()

/** Inspect available speech models or persist a validated default without downloading it. */
export const agentTtsModelSchema = z
  .object({
    action: z.enum(['status', 'select', 'prepare']),
    modelId: ttsModelIdSchema.optional(),
    query: z.string().max(200).optional(),
    language: z.string().max(30).optional(),
    family: z.enum(TTS_FAMILIES).optional(),
    offset: z.number().int().min(0).optional(),
    limit: z.number().int().min(1).max(30).optional(),
    refresh: z.boolean().optional()
  })
  .strict()

/** AI writes reuse existing secrets and expose only model and prompt configuration. */
export const agentAiSettingsSchema = z
  .object({
    action: z.enum([
      'list',
      'catalog',
      'select_cloud_model',
      'select_provider',
      'save_provider',
      'update_provider',
      'test_provider',
      'delete_provider',
      'save_prompt',
      'delete_prompt',
      'restore_prompts'
    ]),
    id: z.string().min(1).max(200).nullable().optional(),
    presetId: z.string().min(1).max(100).optional(),
    copyApiKeyFromId: z.string().min(1).max(200).optional(),
    baseUrl: z.string().max(4096).optional(),
    modelId: z.string().min(1).max(200).optional(),
    name: z.string().min(1).max(200).optional(),
    contextWindow: z.number().int().min(4096).max(2_000_000).optional(),
    maxTokens: z.number().int().min(1).max(2_000_000).optional(),
    vision: z.boolean().optional(),
    tools: z.boolean().optional(),
    reasoning: z.boolean().optional(),
    thinkingOnly: z.boolean().optional(),
    allowDisableThinking: z.boolean().optional(),
    thinkingLevels: z
      .array(z.enum(AGENT_THINKING_LEVELS))
      .max(AGENT_THINKING_LEVELS.length)
      .optional(),
    defaultThinkingLevel: z.enum(['auto', ...AGENT_THINKING_LEVELS]).optional(),
    description: z.string().min(1).max(1024).optional(),
    content: z.string().min(1).max(50_000).optional(),
    autoRun: z.boolean().optional()
  })
  .strict()
