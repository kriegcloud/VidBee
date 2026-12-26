import { cookieBrowserLabel, getCookieSetupFailureKind } from '@vidbee/downloader-core/cookie-setup'
import { resolveDownloadPlatform } from '@vidbee/ui/lib/download-platform'
import { isBrowserOpenableUrl } from '@vidbee/ui/lib/url-kind'
import { useAtomValue, useSetAtom } from 'jotai'
import { AlertCircle, Pause } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useGroupNotices, useResumeNotices } from '../../hooks/use-download-notices'
import type { DownloadNotice } from '../../lib/DownloadNotices.model'
import { ipcServices } from '../../lib/ipc'
import { logger } from '../../lib/logger'
import { partySite } from '../../lib/party-site'
import type { StartFailureGroup } from '../../lib/StartFailures.model'
import { cookieSetupRequestAtom } from '../../store/cookie-setup'
import {
  clearStartFailures,
  dismissNoticeAtom,
  startFailureGroupsAtom
} from '../../store/download-notices'
import type { DownloadRecord } from '../../store/downloads'
import { settingsAtom } from '../../store/settings'
import { Button } from '../ui/button'
import { noticeCopy } from './DownloadNoticePresentation.model'

interface NoticeBoxProps {
  children: ReactNode
  detail: string
  paused?: boolean
  title: string
}

/** One notice line: what stopped the downloads, what to do, and the buttons for it. */
function NoticeBox({ children, detail, paused = false, title }: NoticeBoxProps) {
  const Icon = paused ? Pause : AlertCircle
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2"
      data-download-notice=""
      role="status"
    >
      <div className="flex min-w-0 flex-1 basis-64 items-start gap-2">
        <Icon
          aria-hidden="true"
          className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400"
        />
        <div className="min-w-0">
          <p className="font-medium text-foreground text-sm" dir="auto">
            {title}
          </p>
          {detail ? (
            <p
              className="line-clamp-2 break-words text-muted-foreground text-xs"
              dir="auto"
              title={detail}
            >
              {detail}
            </p>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">{children}</div>
    </div>
  )
}

/** Notice for one cause, with the buttons that fix it and start the downloads again. */
function GroupNotice({ notice }: { notice: DownloadNotice }) {
  const { t } = useTranslation()
  const { browserForCookies } = useAtomValue(settingsAtom)
  const dismiss = useSetAtom(dismissNoticeAtom)
  const setCookieSetupRequest = useSetAtom(cookieSetupRequestAtom)
  const resume = useResumeNotices()
  const [resuming, setResuming] = useState(false)
  const { cause, detail, paused, url } = notice
  const site = resolveDownloadPlatform(url).label
  const copy = noticeCopy({
    browser: cookieBrowserLabel(browserForCookies) ?? t('downloadNotice.yourBrowser'),
    notice,
    site,
    t: (key, values) => t(key, values)
  })

  const openSite = async () => {
    try {
      if (!(await ipcServices.fs.openExternal(url))) {
        toast.error(t('notifications.openInBrowserFailed'))
      }
    } catch (error) {
      logger.error('Failed to open the site of a download notice:', error)
      toast.error(t('notifications.openInBrowserFailed'))
    }
  }

  const handleResume = async (button: HTMLElement) => {
    passFocusOn(button)
    setResuming(true)
    await resume([notice])
    setResuming(false)
  }

  return (
    <NoticeBox detail={copy.detail} paused={paused > 0} title={copy.title}>
      <Button
        className="h-7 px-2.5 text-xs"
        onClick={(event) => {
          passFocusOn(event.currentTarget)
          dismiss(notice)
        }}
        size="sm"
        type="button"
        variant="ghost"
      >
        {t('downloadNotice.dismiss')}
      </Button>
      {cause?.kind === 'browser-check' && isBrowserOpenableUrl(url) ? (
        <Button
          className="h-7 px-2.5 text-xs"
          onClick={() => void openSite()}
          size="sm"
          type="button"
          variant="outline"
        >
          {t('downloadNotice.openSite', { site })}
        </Button>
      ) : null}
      {cause?.kind === 'cookies' ? (
        <Button
          className="h-7 px-2.5 text-xs"
          onClick={() =>
            setCookieSetupRequest({ failureKind: getCookieSetupFailureKind(detail) ?? 'needed' })
          }
          size="sm"
          type="button"
          variant="outline"
        >
          {t('download.cookiesSetupAction')}
        </Button>
      ) : null}
      {cause ? (
        <Button
          className="h-7 px-2.5 text-xs"
          disabled={resuming}
          onClick={(event) => void handleResume(event.currentTarget)}
          size="sm"
          type="button"
        >
          {paused > 0
            ? t('download.resume')
            : t('playlist.groupRetryFailed', { count: notice.failed })}
        </Button>
      ) : null}
    </NoticeBox>
  )
}

/** The notices under one group header. Renders nothing while the group has no open cause. */
export function DownloadNotices({ records }: { records: DownloadRecord[] }) {
  const { shown } = useGroupNotices(records)
  if (shown.length === 0) {
    return null
  }
  return (
    <div className="mx-6 mt-1.5 mb-1 space-y-1.5" data-marquee-ignore="">
      {shown.map((notice) => (
        <GroupNotice key={notice.cause?.key ?? 'different'} notice={notice} />
      ))}
    </div>
  )
}

/** One mapped profile whose downloads did not start by themselves. Its party can add a way to try again. */
export function StartFailureNotice({
  children,
  failure
}: {
  children?: ReactNode
  failure: StartFailureGroup
}) {
  const { t } = useTranslation()
  const setCookieSetupRequest = useSetAtom(cookieSetupRequestAtom)
  const { message, owner, site } = failure
  const cookieFailureKind = getCookieSetupFailureKind(message)
  // A name can be in use on several sites. An address already shows its own.
  const profile = site !== null && owner.startsWith('@') ? `${owner} (${partySite(site)})` : owner
  return (
    <NoticeBox
      detail={message || t('notifications.downloadFailed')}
      title={t('downloadNotice.startFailed', { owner: profile })}
    >
      <Button
        className="h-7 px-2.5 text-xs"
        onClick={(event) => {
          passFocusOn(event.currentTarget)
          clearStartFailures(failure.names)
        }}
        size="sm"
        type="button"
        variant="ghost"
      >
        {t('downloadNotice.dismiss')}
      </Button>
      {cookieFailureKind ? (
        <Button
          className="h-7 px-2.5 text-xs"
          onClick={() => setCookieSetupRequest({ failureKind: cookieFailureKind })}
          size="sm"
          type="button"
          variant="outline"
        >
          {t('download.cookiesSetupAction')}
        </Button>
      ) : null}
      {children}
    </NoticeBox>
  )
}

/** Notices for automatic downloads after a map that could not start, so no group holds them. */
export function StartFailureNotices() {
  const failures = useAtomValue(startFailureGroupsAtom)
  if (failures.length === 0) {
    return null
  }
  return (
    <div className="mx-6 mt-4 space-y-1.5">
      {failures.map((failure) => (
        <StartFailureNotice failure={failure} key={failure.names[0]} />
      ))}
    </div>
  )
}

/** A notice that goes away takes its buttons along. The next notice, its group or the list gets the focus. */
function passFocusOn(button: HTMLElement) {
  const notice = button.closest('[data-download-notice]')
  const neighbour = notice?.nextElementSibling ?? notice?.previousElementSibling
  const target =
    neighbour?.querySelector('button') ??
    button.closest('[data-index]')?.querySelector<HTMLElement>('[aria-expanded]') ??
    button
      .closest('[data-download-transfer-list]')
      ?.querySelector<HTMLElement>('[role="group"][tabindex="-1"]')
  target?.focus({ preventScroll: true })
}
