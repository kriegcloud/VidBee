import { ClipboardList } from 'lucide-react'
import { useContext, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Page, Profile } from '../../../../shared/Parties.model'
import type { CheckAttempt } from '../../../../shared/PartyMapQueue.model'
import {
  browserRoute,
  parsePartyProfile,
  profileForAccount
} from '../../../../shared/PartySourceUrls.model'
import {
  errorText,
  labelText,
  ProfileMapBatchStatus,
  savedWork
} from '../../components/download/ProfileMapBatchStatus'
import { Button } from '../../components/ui/button'
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from '../../components/ui/dialog'
import { DesktopChromeContext } from '../../desktop-chrome'
import {
  mapAllProfileSources,
  mapPartyAccount,
  profileMapBusy,
  useCheckHistory,
  useProfileMapQueue
} from '../../lib/map-queue-client'
import { partyClient } from '../../runtime/PartyClient.entry'
import { checkReport, currentReport, type ReportAttempt } from './check-report'
import { usePartyQuery } from './PartyQueries'
import { PartyDialogContent } from './PartyUI'

interface Scope {
  partyId: string
  accountId: string
}
const openEvent = 'open-profile-checks'

export function ChecksButton() {
  const { t } = useTranslation()
  const queue = useProfileMapQueue()
  const count = queue?.phase === 'cancelled' ? 0 : (queue?.errorCount ?? 0)
  return (
    <Button
      data-testid="profile-checks"
      onClick={() => window.dispatchEvent(new CustomEvent(openEvent))}
      variant="outline"
    >
      <ClipboardList aria-hidden="true" />
      {t('profileChecks.title')}
      {count > 0 && <span className="rounded-full bg-muted px-2 tabular-nums">{count}</span>}
      {profileMapBusy(queue) && (
        <span className="text-muted-foreground">
          {t(queue?.phase === 'paused' ? 'profileMapBatch.resume' : 'profileChecks.active')}
        </span>
      )}
    </Button>
  )
}

export function ProfileChecks() {
  const { t } = useTranslation()
  const [scope, setScope] = useState<Scope | null | undefined>(undefined)
  const origin = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const open = (event: Event) => {
      origin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      setScope(event instanceof CustomEvent && event.detail?.accountId ? event.detail : null)
    }
    window.addEventListener(openEvent, open)
    return () => window.removeEventListener(openEvent, open)
  }, [])
  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          setScope(undefined)
        }
      }}
      open={scope !== undefined}
    >
      <PartyDialogContent
        className="party-health"
        onCloseAutoFocus={(event) => {
          if (origin.current?.isConnected) {
            event.preventDefault()
            origin.current.focus()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('profileChecks.title')}</DialogTitle>
          <DialogDescription>
            {t(scope ? 'profileChecks.filtered' : 'profileChecks.description')}
          </DialogDescription>
        </DialogHeader>
        {scope && (
          <Button onClick={() => setScope(null)} size="sm" variant="outline">
            {t('profileChecks.all')}
          </Button>
        )}
        {scope !== undefined && <CheckLog key={JSON.stringify(scope)} scope={scope} />}
      </PartyDialogContent>
    </Dialog>
  )
}

export function CheckLog({ scope }: { scope: Scope | null }) {
  const { t } = useTranslation()
  const queue = useProfileMapQueue()
  const history = useCheckHistory()
  const [limit, setLimit] = useState(25)
  const [report, setReport] = useState<readonly ReportAttempt[] | null>(null)
  const attempts = history
    .filter((row) => !scope || (row.partyId === scope.partyId && row.accountId === scope.accountId))
    .sort((a, b) => b.at - a.at)
  if (report) {
    return <ReportPreview attempts={report} close={() => setReport(null)} />
  }
  return (
    <div className="space-y-4">
      {!scope && queue && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3>{t(profileMapBusy(queue) ? 'profileChecks.active' : 'profileChecks.details')}</h3>
            {queue.errors.length > 0 && (
              <Button
                onClick={() => setReport(currentReport(queue, history))}
                size="sm"
                variant="outline"
              >
                {t('profileChecks.copy')}
              </Button>
            )}
          </div>
          <ProfileMapBatchStatus scope="directory" />
        </section>
      )}
      {!attempts.length && (scope || !queue) && (
        <p className="text-muted-foreground">{t('profileChecks.empty')}</p>
      )}
      {attempts.length > 0 && (
        <section className="space-y-2">
          <h3>{t('profileChecks.history')}</h3>
          <ol className="divide-y">
            {attempts.slice(0, limit).map((item) => (
              <li
                className="py-3 text-sm"
                key={JSON.stringify([item.attemptId, item.stepId, item.at])}
              >
                <details>
                  <summary className="cursor-pointer break-words">
                    <span className="font-medium">
                      {labelText(t, item.label) || t('profileChecks.party')}
                    </span>
                    {' · '}
                    <span className={item.outcome === 'failed' ? 'text-destructive' : ''}>
                      {t(`profileChecks.${item.outcome}`)}
                    </span>
                    <small className="mt-1 block">
                      {t(item.partyId ? 'profileChecks.party' : 'profileChecks.standalone')} ·{' '}
                      {new Date(item.at).toLocaleString()}
                    </small>
                  </summary>
                  <div className="mt-2 space-y-2 break-words rounded bg-muted p-3">
                    <p>
                      {item.outcome === 'failed'
                        ? errorText(t, { ...item, id: 0, code: item.code ?? 'failed' })
                        : t(`profileChecks.${item.outcome}`)}
                      {item.message && <small className="block">{item.message}</small>}
                    </p>
                    <p>
                      {t('profileChecks.saved')} · {savedWork(t, item.saved)}
                    </p>
                    {item.omitted && <small>{t('profileChecks.partial')}</small>}
                    <p className="font-mono text-xs">
                      {[item.stage, item.code, item.state, item.attemptId]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        onClick={() =>
                          setReport(
                            attempts.filter((row) => row.incidentId === item.incidentId).reverse()
                          )
                        }
                        size="sm"
                        variant="outline"
                      >
                        {t('profileChecks.copy')}
                      </Button>
                      {item.outcome !== 'succeeded' &&
                        history.findLast((row) => row.stepId === item.stepId) === item &&
                        !profileMapBusy(queue) &&
                        (queue?.phase === 'cancelled' ||
                          !queue?.errors.some((error) => error.stepId === item.stepId)) && (
                          <FreshCheck
                            item={item}
                            key={queue?.runId}
                            replaceRunId={
                              queue?.errorCount && queue.phase !== 'cancelled' ? queue.runId : null
                            }
                          />
                        )}
                    </div>
                  </div>
                </details>
              </li>
            ))}
          </ol>
          {attempts.length > limit && (
            <Button onClick={() => setLimit(limit + 25)} variant="outline">
              {t('profileChecks.more')}
            </Button>
          )}
        </section>
      )}
    </div>
  )
}

function FreshCheck({ item, replaceRunId }: { item: CheckAttempt; replaceRunId: string | null }) {
  const { partyId, accountId, label } = item
  const profile =
    !partyId && label
      ? label.site
        ? profileForAccount({ site: label.site, account: label.account })
        : parsePartyProfile(label.account)
      : null
  const route = !partyId && label && !label.site ? browserRoute(label.account) : null
  const standalone =
    profile && profile.site !== 'github' && profile.site !== 'discord'
      ? profile
      : route?.chatId || route?.purchasedUserId
        ? { account: route.profileUrl, url: route.profileUrl }
        : null
  const { t } = useTranslation()
  const [review, setReview] = useState(false)
  const target = usePartyQuery(
    JSON.stringify([partyId, accountId]),
    0,
    async (active) => {
      if (!(partyId && accountId)) {
        return standalone?.account ?? null
      }
      const client = await partyClient()
      let cursor: string | null = null
      do {
        const page: Page<Profile> = await client['Parties.Profiles']({
          partyId,
          limit: 100,
          ...(cursor ? { cursor } : {})
        })
        const row = page.rows.find((profile) => profile.accountId === accountId)
        if (row) {
          return row.standing === 'live' ? row.account : null
        }
        cursor = page.next
      } while (cursor && active())
      return null
    },
    review
  )
  if (!(standalone || (partyId && accountId))) {
    return null
  }
  if (!review) {
    return (
      <Button onClick={() => setReview(true)} size="sm" variant="outline">
        {t('profileChecks.fresh')}
      </Button>
    )
  }
  return (
    <div className="space-y-2">
      <p>
        {target.data
          ? t('profileChecks.newWarning')
          : target.loading
            ? t('profileMapBatch.loading')
            : t('profileMapBatch.reason_missing')}
      </p>
      {standalone && target.data && (
        <p>
          {t('settings.downloadPath')} · {t('partyFolders.general')}
        </p>
      )}
      <Button onClick={() => setReview(false)} size="sm" variant="outline">
        {t('profileChecks.back')}
      </Button>
      {target.data && (
        <Button
          onClick={() => {
            setReview(false)
            if (partyId && accountId) {
              void mapPartyAccount(partyId, accountId, replaceRunId)
            } else if (standalone) {
              void mapAllProfileSources(standalone.url, undefined, replaceRunId)
            }
          }}
          size="sm"
        >
          {t('profileChecks.confirmNew')} · {target.data}
        </Button>
      )}
    </div>
  )
}

function ReportPreview({
  attempts,
  close
}: {
  attempts: readonly ReportAttempt[]
  close: () => void
}) {
  const { t } = useTranslation()
  const version = useContext(DesktopChromeContext)?.appVersion ?? ''
  const [names, setNames] = useState(false)
  const [feedback, setFeedback] = useState('')
  const preview = checkReport(attempts, version, names)
  return (
    <section className="space-y-3">
      <h3>{t('profileChecks.preview')}</h3>
      <label className="flex items-center gap-2">
        <input
          checked={names}
          onChange={(event) => {
            setNames(event.target.checked)
            setFeedback('')
          }}
          type="checkbox"
        />
        {t('profileChecks.names')}
      </label>
      <textarea
        aria-label={t('profileChecks.preview')}
        className="w-full font-mono text-sm"
        readOnly
        rows={14}
        value={preview}
      />
      <div className="flex gap-2">
        <Button onClick={close} variant="outline">
          {t('profileChecks.back')}
        </Button>
        <Button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(preview)
              setFeedback('profileChecks.copied')
            } catch {
              setFeedback('profileChecks.copyError')
            }
          }}
        >
          {t('profileChecks.clipboard')}
        </Button>
      </div>
      <p role="status">{feedback && t(feedback)}</p>
    </section>
  )
}
