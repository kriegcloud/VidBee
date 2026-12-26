import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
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
import { useExtensionCookieConnection } from '@renderer/hooks/use-extension-cookie-connection'
import { ipcServices } from '@renderer/lib/ipc'
import { logger } from '@renderer/lib/logger'
import { plainTranslate } from '@renderer/lib/plain-translate'
import { withDesktopUtm } from '@renderer/lib/url'
import { saveSettingAtom, settingsAtom } from '@renderer/store/settings'
import {
  buildBrowserCookiesSetting,
  parseBrowserCookiesSetting
} from '@vidbee/downloader-core/browser-cookies-setting'
import {
  COOKIES_GUIDE_URL,
  type CookieBrowserId,
  type CookieHealth,
  listSelectableCookieBrowsers,
  unconfiguredCookieHealth,
  VIDBEE_EXTENSION_CHROME_URL
} from '@vidbee/downloader-core/cookie-setup'
import * as Effect from 'effect/Effect'
import { useAtomValue, useSetAtom, useStore } from 'jotai'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { foundationClients } from '../../lib/foundation'
import {
  applyCookieBrowser,
  CookieSetupFailure,
  cookiePanelFacts,
  cookieProfileWarningKey,
  cookieSourceBadge,
  loadCookiePlatform,
  openCookieFilesSettings,
  openCookieLink,
  refreshCookieHealth,
  saveCookieSetting,
  selectCookieBrowser,
  selectCookieFile,
  validateCookieProfile
} from './CookiesSetupPanelPresentation.model'
import {
  cookieBrowserLabel,
  cookieHealthBadgeLabel,
  cookieHealthBadgeVariant,
  cookiesHealthDescription,
  cookiesSourceLabel
} from './CookiesSetupPresentation.model'
import { DraftInput } from './DraftInput'
import { ExtensionCookieSources } from './ExtensionCookieSources'

const adapt = <A,>(run: () => Promise<A> | A) =>
  Effect.tryPromise({
    try: async () => run(),
    catch: (error) => CookieSetupFailure.make({ error })
  })

interface CookiesSetupPanelProps {
  onHealthChange?: (health: CookieHealth) => void
  platform?: string
}

const browserLabel = cookieBrowserLabel
const healthBadgeLabel = cookieHealthBadgeLabel
const healthBadgeVariant = cookieHealthBadgeVariant
const sourceLabel = cookiesSourceLabel
const healthDescription = cookiesHealthDescription

/**
 * Guided cookies setup for Settings and the download-failure dialog.
 */
export function CookiesSetupPanel({
  onHealthChange,
  platform: platformProp
}: CookiesSetupPanelProps) {
  const { t } = useTranslation()
  const profileWarningId = useId()
  const store = useStore()
  const settings = useAtomValue(settingsAtom)
  const saveSetting = useSetAtom(saveSettingAtom)
  const [platform, setPlatform] = useState(platformProp ?? '')
  const [health, setHealth] = useState<CookieHealth>(unconfiguredCookieHealth())
  const [healthLoading, setHealthLoading] = useState(false)
  const [profileValidation, setProfileValidation] = useState<{
    valid: boolean
    reason?: string
  }>({ valid: false })

  const parsedBrowserCookies = parseBrowserCookiesSetting(settings.browserForCookies)
  const browserForCookiesValue = parsedBrowserCookies.browser
  const browserCookiesProfileValue = parsedBrowserCookies.profile
  const selectableBrowsers = useMemo(() => listSelectableCookieBrowsers(platform), [platform])
  const {
    currentBrowserUnsupported,
    cookiesPathValue,
    browserActive,
    fileActive,
    selectedBrowserValue,
    showProfileField,
    showBrowserProfileWarning,
    extensionActive,
    fileConfigured,
    browserConfigured,
    showStatusBadge
  } = cookiePanelFacts({
    platform,
    browser: browserForCookiesValue,
    profile: browserCookiesProfileValue,
    cookiesPath: settings.cookiesPath,
    selectable: selectableBrowsers,
    health,
    loading: healthLoading,
    validation: profileValidation
  })
  const notices = useMemo(
    () => ({
      log: (message: string, ...details: unknown[]) => logger.error(message, ...details),
      error: (key: string) => toast.error(t(key) || 'Failed to save setting'),
      success: (key: string) => toast.success(t(key))
    }),
    [t]
  )
  const handleSettingChange = useCallback(
    (key: 'browserForCookies' | 'cookiesPath', value: string): Promise<boolean> =>
      Effect.runPromise(
        saveCookieSetting(key, value, {
          save: (input) => adapt(() => saveSetting(input)),
          ...notices
        })
      ),
    [saveSetting, notices]
  )
  // Only the latest health check may change what the panel shows.
  const healthRequest = useRef(0)
  const refreshHealth = useCallback((): Promise<CookieHealth> => {
    const request = ++healthRequest.current
    return Effect.runPromise(
      refreshCookieHealth(
        {
          browser: parsedBrowserCookies.browser,
          cookiesPath: settings.cookiesPath ?? '',
          profile: parsedBrowserCookies.profile
        },
        {
          inspect: () =>
            adapt(() =>
              ipcServices.browserCookies.inspectCookieHealth({
                browser: parsedBrowserCookies.browser,
                cookiesPath: settings.cookiesPath ?? '',
                profile: parsedBrowserCookies.profile
              })
            ),
          active: () => request === healthRequest.current,
          loading: setHealthLoading,
          publish: setHealth,
          notify: onHealthChange,
          log: (message, error) => logger.error(message, error)
        }
      )
    )
  }, [
    onHealthChange,
    parsedBrowserCookies.browser,
    parsedBrowserCookies.profile,
    settings.cookiesPath
  ])
  const connection = useExtensionCookieConnection(refreshHealth)

  useEffect(() => {
    void Effect.runPromise(
      loadCookiePlatform(platformProp, {
        get: () => adapt(() => foundationClients.app.getPlatform()),
        publish: setPlatform,
        log: (message, error) => logger.error(message, error)
      })
    )
  }, [platformProp])

  useEffect(() => {
    void refreshHealth()
    return () => {
      healthRequest.current++
    }
  }, [refreshHealth])

  useEffect(() => {
    let isActive = true
    void Effect.runPromise(
      validateCookieProfile(browserForCookiesValue, browserCookiesProfileValue, {
        validate: () =>
          adapt(() =>
            ipcServices.browserCookies.validateBrowserProfilePath(
              browserForCookiesValue,
              browserCookiesProfileValue
            )
          ),
        active: () => isActive,
        publish: setProfileValidation,
        log: (message, error) => logger.error(message, error)
      })
    )
    return () => {
      isActive = false
    }
  }, [browserCookiesProfileValue, browserForCookiesValue])

  /** Save a typed profile, unless the browser it belongs to was replaced in the meantime. */
  const saveProfile = async (profile: string): Promise<boolean> => {
    const current = parseBrowserCookiesSetting(store.get(settingsAtom).browserForCookies)
    if (current.browser !== browserForCookiesValue) {
      return true
    }
    return handleSettingChange(
      'browserForCookies',
      buildBrowserCookiesSetting(browserForCookiesValue, profile)
    )
  }

  const applyBrowser = (browser: CookieBrowserId): Promise<void> =>
    Effect.runPromise(
      applyCookieBrowser(browser, {
        profile: (browser) =>
          adapt(() => ipcServices.browserCookies.getBrowserProfilePath(browser)),
        setting: (key, value) => Effect.promise(() => handleSettingChange(key, value)),
        ...notices
      })
    )
  const handleSelectCookiesFile = (): Promise<void> =>
    Effect.runPromise(
      selectCookieFile({
        select: () => adapt(() => ipcServices.fs.selectFile()),
        validate: (selectedPath) => adapt(() => ipcServices.fs.validateCookiesFile(selectedPath)),
        setting: (key, value) => Effect.promise(() => handleSettingChange(key, value)),
        ...notices
      })
    )

  const handleOpenLink = (url: string): Promise<void> =>
    Effect.runPromise(
      openCookieLink(url, {
        decorate: (value) => value,
        open: (url) => adapt(() => ipcServices.fs.openExternal(withDesktopUtm(url))),
        ...notices
      })
    )
  const handleOpenFilesSettings = (): Promise<void> =>
    Effect.runPromise(
      openCookieFilesSettings({
        open: () => adapt(() => ipcServices.fs.openMacFilesAndFoldersSettings()),
        ...notices
      })
    )
  const getBrowserProfileWarningMessage = (reason?: string) => t(cookieProfileWarningKey(reason))
  const sourceBadge = (active: boolean, configured: boolean) => {
    const badge = cookieSourceBadge({ active, configured, extensionActive })
    return badge === null ? null : <Badge variant={badge.variant}>{t(badge.key)}</Badge>
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1 px-1">
        <p className="font-medium text-sm">{t('settings.cookiesSetup.whyTitle')}</p>
        <p className="text-muted-foreground text-sm">{t('settings.cookiesSetup.whyDescription')}</p>
      </div>
      <ItemGroup>
        <Item className="flex-col items-stretch sm:flex-row sm:items-start" variant="muted">
          <ItemContent>
            <div className="flex flex-wrap items-center gap-2">
              <ItemTitle className="text-base">
                {sourceLabel(health, connection.browser, plainTranslate(t))}
              </ItemTitle>
              {showStatusBadge ? (
                <Badge variant={healthLoading ? 'outline' : healthBadgeVariant(health)}>
                  {healthLoading
                    ? t('settings.cookiesSetup.checking')
                    : healthBadgeLabel(health, plainTranslate(t))}
                </Badge>
              ) : null}
            </div>
            <ItemDescription>{healthDescription(health, plainTranslate(t))}</ItemDescription>
            {health.sites.length > 0 ? (
              <ItemDescription>
                {t('settings.cookiesSetup.sitesLabel', {
                  sites: health.sites.map((site) => site.label).join(', ')
                })}
              </ItemDescription>
            ) : null}
            {health.reason === 'macos-files-permission' ? (
              <div className="flex flex-wrap gap-2 pt-2">
                <Button onClick={() => void handleOpenFilesSettings()} size="sm" variant="outline">
                  {t('download.cookiesSetupOpenFilesSettings')}
                </Button>
              </div>
            ) : null}
          </ItemContent>
          <ItemActions>
            <Button
              disabled={healthLoading}
              onClick={() => void refreshHealth()}
              size="sm"
              variant="outline"
            >
              {t('settings.cookiesSetup.checkStatus')}
            </Button>
          </ItemActions>
        </Item>
      </ItemGroup>

      <section className="space-y-2">
        <h3 className="px-1 font-medium text-sm">{t('settings.cookiesSetup.sourceHeading')}</h3>
        <ItemGroup>
          <Item className="flex-col items-stretch sm:flex-row sm:items-center" variant="muted">
            <ItemContent>
              <div className="flex flex-wrap items-center gap-2">
                <ItemTitle>{t('settings.cookiesSetup.extensionTitle')}</ItemTitle>
                <Badge>{t('settings.cookiesSetup.modeAuto')}</Badge>
                {sourceBadge(extensionActive, false)}
              </div>
              <ItemDescription>
                {connection.connected
                  ? t('settings.cookiesSetup.extensionConnectedShort', {
                      browser: browserLabel(
                        connection.browser ?? health.browser ?? '',
                        plainTranslate(t)
                      )
                    })
                  : t('settings.cookiesSetup.extensionShortHint')}
              </ItemDescription>
            </ItemContent>
            {connection.connected ? null : (
              <ItemActions>
                <Button onClick={() => void handleOpenLink(VIDBEE_EXTENSION_CHROME_URL)} size="sm">
                  {t('settings.cookiesSetup.extensionInstallChrome')}
                </Button>
              </ItemActions>
            )}
            <ExtensionCookieSources
              connection={connection}
              onOrderChange={() => void refreshHealth()}
            />
          </Item>
          <ItemSeparator />
          <Item className="flex-col items-stretch sm:flex-row sm:items-center" variant="muted">
            <ItemContent>
              <div className="flex flex-wrap items-center gap-2">
                <ItemTitle>{t('settings.cookiesSetup.browserTitle')}</ItemTitle>
                <Badge variant="outline">{t('settings.cookiesSetup.modeSemiAuto')}</Badge>
                {sourceBadge(browserActive, browserConfigured)}
              </div>
              <ItemDescription>{t('settings.cookiesSetup.browserShortHint')}</ItemDescription>
              {currentBrowserUnsupported ? (
                <ItemDescription className="text-destructive">
                  {t('settings.cookiesSetup.windowsUnsupportedCurrent', {
                    browser: browserLabel(browserForCookiesValue, plainTranslate(t))
                  })}
                </ItemDescription>
              ) : null}
            </ItemContent>
            <ItemActions>
              <Select
                onValueChange={(value) =>
                  void Effect.runPromise(
                    selectCookieBrowser(value, {
                      setting: (key, next) => Effect.promise(() => handleSettingChange(key, next)),
                      apply: (value) =>
                        Effect.sync(() => {
                          void applyBrowser(value as CookieBrowserId)
                        })
                    })
                  )
                }
                value={selectedBrowserValue}
              >
                <SelectTrigger
                  aria-label={t('settings.cookiesSetup.browserTitle')}
                  className="w-36"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t('settings.none')}</SelectItem>
                  {selectableBrowsers.map((browser) => (
                    <SelectItem key={browser} value={browser}>
                      {browserLabel(browser, plainTranslate(t))}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </ItemActions>
            {showProfileField ? (
              <div className="basis-full space-y-1">
                <DraftInput
                  aria-describedby={showBrowserProfileWarning ? profileWarningId : undefined}
                  aria-label={t('settings.browserForCookiesProfile')}
                  key={browserForCookiesValue}
                  onCommit={saveProfile}
                  placeholder={t('settings.browserForCookiesProfilePlaceholder')}
                  value={browserCookiesProfileValue}
                />
                {showBrowserProfileWarning ? (
                  <p
                    className="text-amber-700 text-sm dark:text-amber-400"
                    id={profileWarningId}
                    role="status"
                  >
                    {getBrowserProfileWarningMessage(profileValidation.reason)}
                  </p>
                ) : null}
              </div>
            ) : null}
          </Item>
          <ItemSeparator />
          <Item className="flex-col items-stretch sm:flex-row sm:items-center" variant="muted">
            <ItemContent className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <ItemTitle>{t('settings.cookiesFile')}</ItemTitle>
                <Badge variant="outline">{t('settings.cookiesSetup.modeManual')}</Badge>
                {sourceBadge(fileActive, fileConfigured)}
              </div>
              <ItemDescription className={fileConfigured ? 'break-all' : undefined}>
                {fileConfigured ? (
                  <bdi dir="ltr">{cookiesPathValue}</bdi>
                ) : (
                  t('settings.cookiesSetup.fileShortHint')
                )}
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              {fileConfigured ? (
                <Button
                  onClick={() => void handleSettingChange('cookiesPath', '')}
                  size="sm"
                  variant="ghost"
                >
                  {t('settings.clearCookiesFile')}
                </Button>
              ) : null}
              <Button onClick={() => void handleSelectCookiesFile()} size="sm" variant="outline">
                {t('settings.selectPath')}
              </Button>
            </ItemActions>
          </Item>
        </ItemGroup>
        <Button
          className="h-auto px-1"
          onClick={() => void handleOpenLink(COOKIES_GUIDE_URL)}
          variant="link"
        >
          {t('settings.cookiesGuideLink')}
        </Button>
      </section>
    </div>
  )
}

/**
 * True when cookie health is good enough to retry an authenticated download.
 *
 * @param health Cookie health snapshot.
 */
export const isCookieHealthReady = (health: CookieHealth): boolean => health.status === 'ok'
