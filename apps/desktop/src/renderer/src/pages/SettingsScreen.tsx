import { DraftInput } from '@renderer/components/settings/DraftInput'
import { SettingRow, SettingSwitchRow } from '@renderer/components/settings/SettingRow'
import {
  SETTINGS_NAV_ITEMS,
  type SettingsNavTab,
  SettingsSectionNav
} from '@renderer/components/settings/SettingsSectionNav'
import { TubeAlfredSettings } from '@renderer/components/settings/TubeAlfredSettings'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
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
import { TabItem, TabPanel, Tabs, TabsList } from '@renderer/components/ui/tabs'
import { TitleBar } from '@renderer/components/ui/title-bar'
import { AGENT_PERMISSION_MODES, parseAgentPermissionMode } from '@shared/agent-permissions'
import { completeProxyAddress, isProxyAddress } from '@shared/proxy-address'
import {
  type DownloadMirror,
  defaultSettings,
  type FilenameStyle,
  type OneClickContainerOption,
  type OneClickQualityPreset
} from '@shared/types'
import { useNavigate, useRouteContext, useSearch } from '@tanstack/react-router'
import {
  FILENAME_STYLE_PREVIEWS,
  FILENAME_STYLES,
  isFilenameStyle
} from '@vidbee/downloader-core/filename-style'
import {
  FOLLOW_INTERFACE_SUBTITLE_LANGUAGE,
  MAX_SUBTITLE_LANGUAGES
} from '@vidbee/downloader-core/subtitle-languages'
import { type LanguageCode, languageList, normalizeLanguageCode } from '@vidbee/i18n/languages'
import { DragRegion } from '@vidbee/ui/components/ui/drag-region'
import { SubtitleLanguagePicker } from '@vidbee/ui/components/ui/subtitle-language-picker'
import { TikTokSignInSelect } from '@vidbee/ui/components/ui/tiktok-sign-in'
import { WebmThumbnailNotice } from '@vidbee/ui/components/ui/webm-thumbnail-notice'
import { useAtom, useSetAtom } from 'jotai'
import { Film, Music } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { foundationClients } from '../lib/foundation'
import { SETTINGS_SCROLL_AREA } from '../lib/scroll-areas'
import type { SettingsPanels } from '../runtime/SettingsPanels'
import '../assets/title-bar.css'
import { ipcServices } from '../lib/ipc'
import { logger } from '../lib/logger'
import {
  loadSettingsAtom,
  saveSettingAtom,
  saveTikTokSignInAtom,
  settingsAtom
} from '../store/settings'

export function SettingsScreen({ panels }: { panels: SettingsPanels }) {
  const {
    AccountPanel,
    AiPromptsPanel,
    AiProvidersPanel,
    AsrModelPicker,
    CloudTranscriptionSettings,
    CookiesSetupPanel,
    McpPanel
  } = panels
  const { t, i18n: i18nInstance } = useTranslation()
  const { theme, setTheme } = useTheme()
  const { platform: chromePlatform } = useRouteContext({ from: '__root__' })
  const navigate = useNavigate({ from: '/settings' })
  const { tab: activeTab = 'general' } = useSearch({ from: '/settings' })
  const [settings, _setSettings] = useAtom(settingsAtom)
  const loadSettings = useSetAtom(loadSettingsAtom)
  const saveSetting = useSetAtom(saveSettingAtom)
  const saveTikTokSignIn = useSetAtom(saveTikTokSignInAtom)
  const [platform, setPlatform] = useState<string>('')

  useEffect(() => {
    try {
      loadSettings()
    } catch (error) {
      logger.error('[Settings] Failed to load settings:', error)
    }
  }, [loadSettings])

  useEffect(() => {
    const fetchPlatform = async () => {
      try {
        const platformInfo = await foundationClients.app.getPlatform()
        setPlatform(platformInfo)
      } catch (error) {
        logger.error('Failed to get platform info:', error)
      }
    }

    fetchPlatform()
  }, [])

  const autoLaunchSupported = platform === 'darwin' || platform === 'win32'

  /** Save one setting and show an error when it was not saved. Resolves to whether it was saved. */
  const handleSettingChange = useCallback(
    async (
      key: keyof typeof settings,
      value: (typeof settings)[keyof typeof settings]
    ): Promise<boolean> => {
      const saved = await saveSetting({ key, value })
      if (!saved) {
        toast.error(t('settings.saveError'))
      }
      return saved
    },
    [saveSetting, t]
  )

  const handleSelectPath = async () => {
    try {
      const path = await ipcServices.fs.selectDirectory()
      if (path) {
        await handleSettingChange('downloadPath', path)
      }
    } catch (error) {
      logger.error('Failed to select directory:', error)
      toast.error(t('settings.directorySelectError'))
    }
  }

  const handleSelectConfigFile = async () => {
    try {
      const path = await ipcServices.fs.selectFile()
      if (path) {
        await handleSettingChange('configPath', path)
      }
    } catch (error) {
      logger.error('Failed to select file:', error)
      toast.error(t('settings.fileSelectError'))
    }
  }

  const handleThemeChange = async (value: 'light' | 'dark' | 'system') => {
    const currentTheme = (theme ?? settings.theme ?? 'system') as 'light' | 'dark' | 'system'
    if (currentTheme === value) {
      return
    }

    setTheme(value)
    await handleSettingChange('theme', value)
  }

  const languageOptions = languageList
  const activeLanguageCode = normalizeLanguageCode(i18nInstance.language)
  const currentLanguage =
    languageOptions.find((option) => option.value === activeLanguageCode) ?? languageOptions[0]
  const subtitleLanguageOptions = [
    {
      label: t('settings.followInterfaceLanguage', { language: currentLanguage.name }),
      languageTag: currentLanguage.hreflang,
      value: FOLLOW_INTERFACE_SUBTITLE_LANGUAGE
    },
    ...languageOptions.map((option) => ({
      label: option.name,
      languageTag: option.hreflang,
      value: option.value
    }))
  ]

  /**
   * Show a settings section. The URL holds the open section.
   *
   * @param tab Target settings section id.
   */
  const handleTabChange = useCallback(
    (tab: string) => {
      if (SETTINGS_NAV_ITEMS.some((item) => item.value === tab)) {
        void navigate({ search: { tab: tab as SettingsNavTab }, to: '/settings' })
      }
    },
    [navigate]
  )

  const handleLanguageChange = async (value: LanguageCode) => {
    if (activeLanguageCode === value) {
      return
    }

    if (await handleSettingChange('language', value)) {
      await i18nInstance.changeLanguage(value)
    }
  }

  const activeNavLabelKey =
    SETTINGS_NAV_ITEMS.find((item) => item.value === activeTab)?.labelKey ?? 'settings.general'

  return (
    <div className="flex h-full min-h-0 bg-background">
      <aside className="flex w-60 shrink-0 flex-col border-border/60 border-e bg-muted/30">
        <DragRegion className="h-10 shrink-0" />
        <div className="px-6 pt-1 pb-4">
          <h1 className="ps-3 font-bold text-lg tracking-tight">{t('settings.title')}</h1>
        </div>
        <SettingsSectionNav activeTab={activeTab} onChange={handleTabChange} />
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {chromePlatform === 'darwin' ? (
          <DragRegion className="h-10 shrink-0" />
        ) : (
          <TitleBar className="h-10 shrink-0" platform={chromePlatform} />
        )}
        <div
          className="min-h-0 flex-1 overflow-y-auto"
          data-scroll-restoration-id={SETTINGS_SCROLL_AREA}
        >
          <div className="mx-auto max-w-3xl space-y-6 p-6">
            <div className="space-y-1">
              <h2 className="font-semibold text-2xl leading-tight">{t(activeNavLabelKey)}</h2>
            </div>
            <Tabs onValueChange={handleTabChange} value={activeTab}>
              <TabPanel className="space-y-4" value="account">
                <AccountPanel />
              </TabPanel>
              <TabPanel className="space-y-4" value="general">
                <ItemGroup>
                  <SettingRow
                    description={t('settings.downloadPathDescription')}
                    title={t('settings.downloadPath')}
                  >
                    {(label) => (
                      <div className="flex w-full max-w-md gap-2">
                        <Input
                          {...label}
                          className="flex-1"
                          dir="ltr"
                          readOnly
                          value={settings.downloadPath}
                        />
                        <Button onClick={handleSelectPath}>{t('settings.selectPath')}</Button>
                      </div>
                    )}
                  </SettingRow>

                  <ItemSeparator />

                  <SettingRow
                    description={t('settings.themeDescription')}
                    title={t('settings.theme')}
                  >
                    {(label) => (
                      <Select
                        onValueChange={(value) =>
                          void handleThemeChange(value as 'light' | 'dark' | 'system')
                        }
                        value={theme ?? settings.theme ?? 'system'}
                      >
                        <SelectTrigger {...label} className="w-fit min-w-32">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="light">{t('settings.light')}</SelectItem>
                          <SelectItem value="dark">{t('settings.dark')}</SelectItem>
                          <SelectItem value="system">{t('settings.system')}</SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  </SettingRow>

                  <ItemSeparator />

                  <SettingRow
                    description={t('settings.languageDescription')}
                    title={t('settings.language')}
                  >
                    {(label) => (
                      <Select
                        onValueChange={(value) => void handleLanguageChange(value as LanguageCode)}
                        value={currentLanguage.value}
                      >
                        <SelectTrigger {...label} className="w-48">
                          <SelectValue placeholder={currentLanguage.name}>
                            <span lang={currentLanguage.hreflang}>{currentLanguage.name}</span>
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                          {languageOptions.map((option) => {
                            const isActive = option.value === currentLanguage.value
                            return (
                              <SelectItem
                                className={isActive ? 'bg-muted font-semibold' : undefined}
                                key={option.value}
                                value={option.value}
                              >
                                <span lang={option.hreflang}>{option.name}</span>
                              </SelectItem>
                            )
                          })}
                        </SelectContent>
                      </Select>
                    )}
                  </SettingRow>
                </ItemGroup>

                <ItemGroup>
                  <SettingSwitchRow
                    checked={settings.oneClickDownload}
                    description={t('settings.oneClickDownloadDescription')}
                    onToggle={() =>
                      void handleSettingChange('oneClickDownload', !settings.oneClickDownload)
                    }
                    title={t('settings.oneClickDownload')}
                  />

                  {settings.oneClickDownload && (
                    <>
                      <ItemSeparator />
                      <SettingRow
                        description={t('settings.oneClickDownloadTypeDescription')}
                        title={t('settings.oneClickDownloadType')}
                      >
                        {(label) => (
                          <Select
                            onValueChange={(value) =>
                              handleSettingChange('oneClickDownloadType', value)
                            }
                            value={settings.oneClickDownloadType}
                          >
                            <SelectTrigger {...label} className="w-fit min-w-32">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="video">{t('download.video')}</SelectItem>
                              <SelectItem value="audio">{t('download.audio')}</SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                      </SettingRow>
                      <ItemSeparator />
                      <SettingRow
                        description={t('settings.oneClickQualityDescription')}
                        title={t('settings.oneClickQuality')}
                      >
                        {(label) => (
                          <Select
                            onValueChange={(value) =>
                              handleSettingChange('oneClickQuality', value as OneClickQualityPreset)
                            }
                            value={settings.oneClickQuality}
                          >
                            <SelectTrigger {...label} className="w-fit min-w-40">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="best">
                                {t('settings.oneClickQualityOptions.best')}
                              </SelectItem>
                              <SelectItem value="good">
                                {t('settings.oneClickQualityOptions.good')}
                              </SelectItem>
                              <SelectItem value="normal">
                                {t('settings.oneClickQualityOptions.normal')}
                              </SelectItem>
                              <SelectItem value="bad">
                                {t('settings.oneClickQualityOptions.bad')}
                              </SelectItem>
                              <SelectItem value="worst">
                                {t('settings.oneClickQualityOptions.worst')}
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                      </SettingRow>
                      <ItemSeparator />
                      <SettingRow
                        description={t('settings.oneClickContainerDescription')}
                        note={<WebmThumbnailNotice container={settings.oneClickContainer} />}
                        title={t('settings.oneClickContainer')}
                      >
                        {(label) => (
                          <Select
                            onValueChange={(value) =>
                              handleSettingChange(
                                'oneClickContainer',
                                value as OneClickContainerOption
                              )
                            }
                            value={settings.oneClickContainer ?? 'auto'}
                          >
                            <SelectTrigger {...label} className="w-fit min-w-40">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="auto">
                                {t('settings.oneClickContainerOptions.auto')}
                              </SelectItem>
                              <SelectItem value="mp4">
                                {t('settings.oneClickContainerOptions.mp4')}
                              </SelectItem>
                              <SelectItem value="mkv">
                                {t('settings.oneClickContainerOptions.mkv')}
                              </SelectItem>
                              <SelectItem value="webm">
                                {t('settings.oneClickContainerOptions.webm')}
                              </SelectItem>
                              <SelectItem value="original">
                                {t('settings.oneClickContainerOptions.original')}
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                      </SettingRow>
                    </>
                  )}
                </ItemGroup>

                <ItemGroup>
                  {platform === 'darwin' && (
                    <>
                      <SettingSwitchRow
                        checked={settings.hideDockIcon}
                        description={t('settings.hideDockIconDescription')}
                        onToggle={() =>
                          void handleSettingChange('hideDockIcon', !settings.hideDockIcon)
                        }
                        title={t('settings.hideDockIcon')}
                      />
                      <ItemSeparator />
                    </>
                  )}

                  <SettingSwitchRow
                    checked={settings.launchAtLogin}
                    description={
                      autoLaunchSupported
                        ? t('settings.launchAtLoginDescription')
                        : t('settings.launchAtLoginUnsupported')
                    }
                    disabled={!autoLaunchSupported}
                    onToggle={() =>
                      void handleSettingChange('launchAtLogin', !settings.launchAtLogin)
                    }
                    title={t('settings.launchAtLogin')}
                  />
                </ItemGroup>
              </TabPanel>

              <TabPanel className="space-y-4" value="metadata">
                <FilenameStylePicker
                  filenameViaVidBee={
                    settings.filenameViaVidBee ?? defaultSettings.filenameViaVidBee
                  }
                  onChange={(style) => handleSettingChange('filenameStyle', style)}
                  onFilenameViaVidBeeChange={(enabled) =>
                    handleSettingChange('filenameViaVidBee', enabled)
                  }
                  value={settings.filenameStyle}
                />

                <ItemGroup>
                  <SettingSwitchRow
                    checked={settings.downloadWithoutChannelSubfolders ?? false}
                    description={t('settings.downloadWithoutChannelSubfoldersDescription')}
                    onToggle={() =>
                      void handleSettingChange(
                        'downloadWithoutChannelSubfolders',
                        !(settings.downloadWithoutChannelSubfolders ?? false)
                      )
                    }
                    title={t('settings.downloadWithoutChannelSubfolders')}
                  />
                </ItemGroup>

                <ItemGroup>
                  <SettingSwitchRow
                    checked={settings.downloadSubtitles}
                    description={t('settings.downloadSubtitlesDescription')}
                    onToggle={() =>
                      void handleSettingChange('downloadSubtitles', !settings.downloadSubtitles)
                    }
                    title={t('settings.downloadSubtitles')}
                  />

                  {settings.downloadSubtitles && (
                    <>
                      <ItemSeparator />

                      <SettingRow
                        description={t('settings.subtitleLanguagesDescription')}
                        title={t('settings.subtitleLanguages')}
                      >
                        {() => (
                          <SubtitleLanguagePicker
                            ariaLabel={t('settings.subtitleLanguages')}
                            emptyLabel={t('settings.subtitleLanguageEmpty')}
                            limitLabel={t('settings.subtitleLanguageLimit', {
                              count: MAX_SUBTITLE_LANGUAGES
                            })}
                            maxSelections={MAX_SUBTITLE_LANGUAGES}
                            onValueChange={(values) =>
                              void handleSettingChange('subtitleLanguages', values)
                            }
                            options={subtitleLanguageOptions}
                            searchPlaceholder={t('settings.subtitleLanguageSearch')}
                            values={settings.subtitleLanguages}
                          />
                        )}
                      </SettingRow>

                      <ItemSeparator />

                      <SettingSwitchRow
                        checked={settings.writeAutoSubs ?? true}
                        description={t('settings.writeAutoSubsDescription')}
                        onToggle={() =>
                          void handleSettingChange(
                            'writeAutoSubs',
                            !(settings.writeAutoSubs ?? true)
                          )
                        }
                        title={t('settings.writeAutoSubs')}
                      />

                      <ItemSeparator />

                      <SettingSwitchRow
                        checked={settings.embedSubs ?? false}
                        description={t('settings.embedSubsDescription')}
                        onToggle={() =>
                          void handleSettingChange('embedSubs', !(settings.embedSubs ?? false))
                        }
                        title={t('settings.embedSubs')}
                      />
                    </>
                  )}

                  <ItemSeparator />

                  <SettingSwitchRow
                    checked={settings.embedThumbnail ?? false}
                    description={t('settings.embedThumbnailDescription')}
                    note={<WebmThumbnailNotice container={settings.oneClickContainer} />}
                    onToggle={() =>
                      void handleSettingChange(
                        'embedThumbnail',
                        !(settings.embedThumbnail ?? false)
                      )
                    }
                    title={t('settings.embedThumbnail')}
                  />

                  <ItemSeparator />

                  <SettingSwitchRow
                    checked={settings.embedMetadata ?? false}
                    description={t('settings.embedMetadataDescription')}
                    onToggle={() =>
                      void handleSettingChange('embedMetadata', !(settings.embedMetadata ?? false))
                    }
                    title={t('settings.embedMetadata')}
                  />

                  <ItemSeparator />

                  <SettingSwitchRow
                    checked={settings.embedChapters ?? true}
                    description={t('settings.embedChaptersDescription')}
                    onToggle={() =>
                      void handleSettingChange('embedChapters', !(settings.embedChapters ?? true))
                    }
                    title={t('settings.embedChapters')}
                  />
                </ItemGroup>
              </TabPanel>

              <TabPanel className="space-y-4" value="providers">
                <AiProvidersPanel />
                <ItemGroup>
                  <Item className="items-start" variant="muted">
                    <ItemContent className="min-w-0 basis-64">
                      <ItemTitle id="agent-permissions-label">
                        {t('settings.agentManagementTools')}
                      </ItemTitle>
                      <ItemDescription id="agent-permissions-description">
                        {t('settings.agentManagementToolsDescription')}
                      </ItemDescription>
                    </ItemContent>
                    <ItemActions className="w-full sm:w-auto">
                      <Select
                        onValueChange={(value) => {
                          handleSettingChange(
                            'agentManagementTools',
                            parseAgentPermissionMode(value)
                          )
                        }}
                        value={parseAgentPermissionMode(settings.agentManagementTools)}
                      >
                        <SelectTrigger
                          aria-describedby="agent-permissions-description"
                          aria-labelledby="agent-permissions-label"
                          className="w-full sm:w-48"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {AGENT_PERMISSION_MODES.map((mode) => (
                            <SelectItem key={mode} value={mode}>
                              {t(`settings.agentManagementToolsOptions.${mode}`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </ItemActions>
                  </Item>
                </ItemGroup>
              </TabPanel>

              <TabPanel className="space-y-4" value="prompts">
                <AiPromptsPanel />
              </TabPanel>

              <TabPanel className="space-y-4" value="transcribe">
                <CloudTranscriptionSettings
                  onChange={handleSettingChange}
                  onOpenAccount={() => handleTabChange('account')}
                  settings={settings}
                />
                <TubeAlfredSettings />
                <AsrModelPicker
                  activeTier={settings.asrTier ?? 'minimal'}
                  autoTranscribe={
                    settings.autoTranscribeAfterDownload ??
                    defaultSettings.autoTranscribeAfterDownload
                  }
                  concurrency={settings.maxConcurrentTranscriptions ?? 1}
                  onChangeConcurrency={(value) =>
                    handleSettingChange('maxConcurrentTranscriptions', value)
                  }
                  onSelectTier={(tier) => handleSettingChange('asrTier', tier)}
                  onToggleAutoTranscribe={() =>
                    handleSettingChange(
                      'autoTranscribeAfterDownload',
                      !(
                        settings.autoTranscribeAfterDownload ??
                        defaultSettings.autoTranscribeAfterDownload
                      )
                    )
                  }
                  provider={settings.transcriptionProvider}
                />
              </TabPanel>

              <TabPanel className="space-y-4" value="advanced">
                <ItemGroup>
                  <SettingSwitchRow
                    checked={settings.shareWatermark ?? false}
                    description={t('settings.shareWatermarkDescription')}
                    onToggle={() =>
                      void handleSettingChange(
                        'shareWatermark',
                        !(settings.shareWatermark ?? false)
                      )
                    }
                    title={t('settings.shareWatermark')}
                  />
                </ItemGroup>

                <ItemGroup>
                  <SettingRow
                    description={t('settings.maxConcurrentDownloadsDescription')}
                    title={t('settings.maxConcurrentDownloads')}
                  >
                    {(label) => (
                      <Select
                        onValueChange={(value) =>
                          void handleSettingChange('maxConcurrentDownloads', Number(value))
                        }
                        value={String(settings.maxConcurrentDownloads ?? 5)}
                      >
                        <SelectTrigger {...label} className="w-20">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((num) => (
                            <SelectItem key={num} value={num.toString()}>
                              {num}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </SettingRow>

                  <ItemSeparator />

                  <SettingRow
                    description={t('settings.proxyDescription')}
                    title={t('settings.proxy')}
                  >
                    {(label) => (
                      <div className="w-64 space-y-1">
                        <DraftInput
                          {...label}
                          complete={completeProxyAddress}
                          dir="ltr"
                          onCommit={(value) => handleSettingChange('proxy', value)}
                          onRefused={(problem) =>
                            toast.error(t('settings.proxy'), { description: problem })
                          }
                          placeholder={t('settings.proxyPlaceholder')}
                          validate={(value) =>
                            isProxyAddress(value) ? null : t('settings.proxyInvalid')
                          }
                          value={settings.proxy ?? ''}
                        />
                      </div>
                    )}
                  </SettingRow>

                  <ItemSeparator />

                  <SettingRow
                    description={t('settings.downloadMirrorDescription')}
                    title={t('settings.downloadMirror')}
                  >
                    {(label) => (
                      <Select
                        onValueChange={(value) => {
                          handleSettingChange('downloadMirror', value as DownloadMirror)
                        }}
                        value={settings.downloadMirror ?? defaultSettings.downloadMirror}
                      >
                        <SelectTrigger {...label} className="w-fit min-w-52">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="auto">{t('settings.downloadMirrorAuto')}</SelectItem>
                          <SelectItem value="cn">{t('settings.downloadMirrorChina')}</SelectItem>
                          <SelectItem value="global">
                            {t('settings.downloadMirrorGlobal')}
                          </SelectItem>
                        </SelectContent>
                      </Select>
                    )}
                  </SettingRow>
                </ItemGroup>

                <ItemGroup>
                  <SettingRow
                    description={t('settings.configFileDescription')}
                    title={t('settings.configFile')}
                  >
                    {(label) => (
                      <div className="flex w-full max-w-md gap-2">
                        <Input
                          {...label}
                          className="flex-1"
                          dir="ltr"
                          readOnly
                          value={settings.configPath ?? ''}
                        />
                        <Button onClick={handleSelectConfigFile}>{t('settings.selectPath')}</Button>
                        <Button
                          disabled={!settings.configPath}
                          onClick={() => void handleSettingChange('configPath', '')}
                          variant="secondary"
                        >
                          {t('settings.clearConfigFile')}
                        </Button>
                      </div>
                    )}
                  </SettingRow>
                </ItemGroup>

                <ItemGroup>
                  <SettingSwitchRow
                    checked={settings.enableDownloadNotifications ?? true}
                    description={t('settings.enableDownloadNotificationsDescription')}
                    onToggle={() =>
                      void handleSettingChange(
                        'enableDownloadNotifications',
                        !(settings.enableDownloadNotifications ?? true)
                      )
                    }
                    title={t('settings.enableDownloadNotifications')}
                  />

                  <ItemSeparator />

                  <SettingSwitchRow
                    checked={settings.rememberLastAudioLanguage ?? true}
                    description={t('settings.rememberLastAudioLanguageDescription')}
                    onToggle={() =>
                      void handleSettingChange(
                        'rememberLastAudioLanguage',
                        !(settings.rememberLastAudioLanguage ?? true)
                      )
                    }
                    title={t('settings.rememberLastAudioLanguage')}
                  />
                </ItemGroup>

                <section aria-labelledby="mcp-settings-heading" className="space-y-3 pt-2">
                  <h3 className="font-medium text-sm" id="mcp-settings-heading">
                    {t('settings.mcp.tab')}
                  </h3>
                  <McpPanel />
                </section>
              </TabPanel>

              <TabPanel className="mt-2 space-y-4" value="cookies">
                <CookiesSetupPanel platform={platform} />
                <div className="rounded-md bg-muted/40 p-4">
                  <TikTokSignInSelect
                    preference={{
                      value: settings.tiktokSignIn,
                      browserForCookies: settings.browserForCookies,
                      hasFile: Boolean(settings.cookiesPath?.trim()),
                      save: saveTikTokSignIn
                    }}
                  />
                </div>
              </TabPanel>
            </Tabs>
          </div>
        </div>
      </div>
    </div>
  )
}

/**
 * Insert `via VidBeep` before the preview file extension.
 *
 * @param fileName Preview filename with an extension.
 * @param enabled Whether the via VidBeep suffix should be applied.
 * @returns The original preview, or the same name with `via VidBeep` added.
 */
const formatFilenamePreview = (fileName: string, enabled: boolean): string => {
  if (!enabled || fileName.includes('via VidBeep')) {
    return fileName
  }

  const lastDot = fileName.lastIndexOf('.')
  if (lastDot <= 0) {
    return `${fileName} via VidBeep`
  }

  return `${fileName.slice(0, lastDot)} via VidBeep${fileName.slice(lastDot)}`
}

/**
 * Segmented filename-style control with video and audio previews.
 *
 * @param props.value Current filename style from settings.
 * @param props.onChange Persist the selected style.
 * @param props.filenameViaVidBee Whether via VidBeep is appended to filenames.
 * @param props.onFilenameViaVidBeeChange Persist the via VidBeep toggle.
 */
const FilenameStylePicker = ({
  filenameViaVidBee,
  onChange,
  onFilenameViaVidBeeChange,
  value
}: {
  filenameViaVidBee: boolean
  onChange: (style: FilenameStyle) => void
  onFilenameViaVidBeeChange: (enabled: boolean) => void
  value?: FilenameStyle
}) => {
  const { t } = useTranslation()
  const selectedStyle = isFilenameStyle(value) ? value : 'pretty'
  const preview = FILENAME_STYLE_PREVIEWS[selectedStyle]

  return (
    <ItemGroup>
      <Item className="flex-col items-stretch gap-3" variant="muted">
        <ItemContent>
          <ItemTitle>{t('settings.filenameStyle')}</ItemTitle>
          <ItemDescription>{t('settings.filenameStyleDescription')}</ItemDescription>
        </ItemContent>
        <Tabs
          className="w-full"
          onValueChange={(style) => {
            if (isFilenameStyle(style)) {
              onChange(style)
            }
          }}
          value={selectedStyle}
        >
          <TabsList aria-label={t('settings.filenameStyle')} className="flex w-full">
            {FILENAME_STYLES.map((style) => (
              <TabItem
                className="flex-1 justify-center"
                key={style}
                label={t(`settings.filenameStyleOptions.${style}`)}
                value={style}
              />
            ))}
          </TabsList>
        </Tabs>
      </Item>

      <ItemSeparator />

      <Item variant="muted">
        <ItemMedia variant="icon">
          <Film />
        </ItemMedia>
        <ItemContent>
          <ItemTitle className="w-full min-w-0 max-w-full break-all font-medium">
            {formatFilenamePreview(preview.video, filenameViaVidBee)}
          </ItemTitle>
          <ItemDescription>{t('settings.filenameStylePreviewVideo')}</ItemDescription>
        </ItemContent>
      </Item>

      <ItemSeparator />

      <Item variant="muted">
        <ItemMedia variant="icon">
          <Music />
        </ItemMedia>
        <ItemContent>
          <ItemTitle className="w-full min-w-0 max-w-full break-all font-medium">
            {formatFilenamePreview(preview.audio, filenameViaVidBee)}
          </ItemTitle>
          <ItemDescription>{t('settings.filenameStylePreviewAudio')}</ItemDescription>
        </ItemContent>
      </Item>

      <ItemSeparator />

      <SettingSwitchRow
        checked={filenameViaVidBee}
        description={t('settings.filenameViaVidBeeDescription')}
        onToggle={() => onFilenameViaVidBeeChange(!filenameViaVidBee)}
        title={t('settings.filenameViaVidBee')}
      />

      <ItemSeparator />

      <Item variant="muted">
        <ItemContent>
          <ItemDescription>{t('settings.filenameStyleNote')}</ItemDescription>
        </ItemContent>
      </Item>
    </ItemGroup>
  )
}
