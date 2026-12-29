import {
  type OnlyFansProfileState,
  onlyFansProfile
} from '@vidbee/downloader-core/onlyfans-profile'
import type {
  InstagramCategoryState,
  InstagramInspectionErrorCode
} from '@vidbee/downloader-core/Profile.model'
import type { SocialProfileState } from '@vidbee/downloader-core/ProfilePersistence.model'
import { Button } from '@vidbee/ui/components/ui/button'
import type { TFunction } from 'i18next'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MapLabel, MapQueueState } from '../../../../shared/PartyMapQueue.model'
import { parsePartyProfile } from '../../../../shared/PartySourceUrls.model'
import {
  profileMapBusy,
  profileMapQueue,
  profileMapScope,
  useCheckHistory,
  useMapAutoDownload,
  useProfileMapQueue
} from '../../lib/map-queue-client'
import { partySite } from '../../lib/party-site'
import { usePartyQuery } from '../../pages/parties/PartyQueries'
import { partyClient } from '../../runtime/PartyClient.entry'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '../ui/dialog'
import { MapAutoDownloadToggle } from './MapAutoDownloadToggle'

const profileName = (account: string) => {
  const profile = parsePartyProfile(account)
  if (profile) {
    return `@${profile.account} · ${partySite(profile.site)}`
  }
  if (URL.canParse(account)) {
    return new URL(account).hostname
  }
  return account
}

export const labelText = (t: TFunction, { account, site, category, labelKey }: MapLabel) =>
  [
    site ? account : profileName(account),
    site && partySite(site),
    labelKey ? t(labelKey) : category
  ]
    .filter(Boolean)
    .join(' · ')

type MapError = MapQueueState['errors'][number]
/** What a site can answer instead of a finished map. */
type SiteState =
  | InstagramInspectionErrorCode
  | InstagramCategoryState
  | typeof SocialProfileState.Type
  | typeof OnlyFansProfileState.Type

// A new state without an entry here is a type error. `incomplete` is for states that name no cause.
const stateReasons: Readonly<Record<SiteState, string>> = {
  'rate-limited': 'reason_limited',
  'auth-required': 'reason_signIn',
  'not-found': 'reason_missing',
  network: 'reason_network',
  'binary-missing': 'reason_tool',
  unavailable: 'reason_unavailable',
  error: 'reason_unavailable',
  partial: 'reason_stopped',
  cancelled: 'incomplete',
  unscanned: 'incomplete',
  idle: 'incomplete',
  mapping: 'incomplete',
  ready: 'incomplete',
  empty: 'incomplete',
  complete: 'incomplete'
}
const isSiteState = (state: string): state is SiteState => Object.hasOwn(stateReasons, state)

// The site readers report English technical text.
const messageReasons = [
  [/\bRateLimited:/, 'reason_limited'],
  [/\bAuthRequired:/, 'reason_signIn'],
  [/The site limited requests/, 'reason_limited'],
  [/The site asked for a sign-in/, 'reason_signIn'],
  [/The site did not find the page/, 'reason_missing'],
  [/The connection to the site failed/, 'reason_network'],
  [/The site returned no media/, 'reason_nothing'],
  [/mapping stopped before/, 'reason_stopped'],
  [
    /\b(X returned no downloadable posts|No media pins were found|No posts were found|No accessible Facebook photos)/,
    'reason_nothing'
  ]
] as const

export const errorText = (t: TFunction, { code, label, message, state }: MapError): string => {
  switch (code) {
    case 'rateLimited':
      return t(
        label?.site === 'instagram'
          ? 'instagramProfile.rateLimitedHint'
          : 'profileMapBatch.reason_limited'
      )
    case 'authRequired':
      return t('profileMapBatch.reason_signIn')
    case 'unsupported':
      return t('profileMapBatch.unsupported')
    case 'invalid':
      return t('profileMapBatch.invalid')
    case 'chatMissing':
      return t('profileMapBatch.onlyFansChatMissing')
    case 'downloadFailed':
      return t('profileMapBatch.downloadsNotStarted')
    case 'previousFailure':
      return t('profileMapBatch.previousFailure')
    default: {
      // Without a label the accounts of the party could not be read, and the state is that failure.
      if (label === null && state !== null) {
        return t([`parties.error_${state}`, 'parties.error_unavailable'])
      }
      const known = messageReasons.find(([pattern]) => pattern.test(message ?? ''))?.[1]
      const answered = state !== null && isSiteState(state) ? stateReasons[state] : 'incomplete'
      return t(`profileMapBatch.${known ?? answered}`)
    }
  }
}

/** What went wrong in plain words, then the site's own message. A code or state is never shown. */
function ErrorText({ error }: { error: MapError }) {
  const { t } = useTranslation()
  return (
    <>
      {errorText(t, error)}
      {error.message && (
        <small className="block text-muted-foreground" lang="en">
          {error.message}
        </small>
      )}
    </>
  )
}

export function ProfileMapBatchStatus({ scope }: { scope: string }) {
  const { t } = useTranslation()
  const state = useProfileMapQueue()
  const busy = profileMapBusy(state)
  const owner = state ? profileMapScope(state) : ''
  // The directory shows every party, so it says which one this check belongs to.
  const named = scope === 'directory' ? state : null
  const party = usePartyQuery(
    named?.partyId ?? '',
    0,
    async () => (await partyClient())['Parties.Get']({ partyId: named?.partyId ?? '' }),
    Boolean(named?.partyId)
  )
  const ownerName =
    party.data?.name ?? (named?.url && !named.current ? profileName(named.url) : undefined)
  if (busy && state && scope !== 'directory' && !scope.startsWith('party:') && owner !== scope) {
    return (
      <p className="text-muted-foreground text-sm" role="status">
        {t('profileChecks.busy')}
      </p>
    )
  }
  if (!state || (scope !== 'directory' && (scope.startsWith('party:') || owner !== scope))) {
    return null
  }
  const singleOnlyFans =
    state.phase === 'mapping' &&
    !state.stopping &&
    state.total === 1 &&
    state.partyId === null &&
    state.url &&
    onlyFansProfile(state.url)

  const className = 'space-y-2 rounded-md border p-3 text-sm'
  const content = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status">
          {singleOnlyFans
            ? t('onlyFans.mapping')
            : t(
                state.phase === 'finished' && state.errorCount
                  ? 'profileChecks.summary'
                  : `profileMapBatch.${state.stopping ? 'stopping' : state.phase}`,
                {
                  processed: state.processed,
                  total: state.total,
                  errors: state.errorCount
                }
              )}
          {ownerName && <bdi className="block break-words font-medium">{ownerName}</bdi>}
          {state.current && (
            <span className="block break-all text-muted-foreground">
              {labelText(t, state.current)}
            </span>
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          {state.phase === 'paused' && state.problem !== 'invalid' && (
            <Button onClick={() => void profileMapQueue.resume(state.runId)} size="sm">
              {t('profileMapBatch.resume')}
            </Button>
          )}
          {busy && state.phase !== 'paused' && state.phase !== 'downloading' && (
            <Button
              disabled={state.stopping}
              onClick={() => void profileMapQueue.pause(state.runId)}
              size="sm"
              variant="outline"
            >
              {t('profileMapBatch.pause')}
            </Button>
          )}
          {(busy || state.errorCount > 0) && <StopCheck key={state.runId} state={state} />}
        </div>
      </div>
      {state.problem && <p role="alert">{t(`profileMapBatch.${state.problem}`)}</p>}
      {state.phase !== 'cancelled' && state.errorCount > 0 && (
        <Failures
          key={JSON.stringify([state.runId, state.phase, state.errors.map((e) => e.stepId)])}
          state={state}
        />
      )}
    </>
  )
  return <div className={className}>{content}</div>
}

function StopCheck({ state }: { state: MapQueueState }) {
  const { t } = useTranslation()
  const [confirm, setConfirm] = useState(false)
  const discard = state.phase === 'paused' || !profileMapBusy(state)
  if (confirm && discard) {
    return (
      <div className="space-y-2">
        <p>{t('profileChecks.discardWarning')}</p>
        <Button onClick={() => setConfirm(false)} size="sm" variant="outline">
          {t('profileChecks.back')}
        </Button>
        <Button
          onClick={() => void profileMapQueue.cancel(state.runId)}
          size="sm"
          variant="destructive"
        >
          {t('profileChecks.confirmDiscard')}
        </Button>
      </div>
    )
  }
  return (
    <Button
      disabled={state.stopping}
      onClick={() => (discard ? setConfirm(true) : void profileMapQueue.cancel(state.runId))}
      size="sm"
      variant="outline"
    >
      {t(discard ? 'profileMapBatch.discard' : 'profileMapBatch.cancel')}
    </Button>
  )
}

export const savedWork = (t: TFunction, saved: string | null) =>
  saved === 'map'
    ? t('profileChecks.fullMap')
    : saved === 'partial'
      ? t('profileChecks.partialMap')
      : t('profileChecks.unknown')

function Failures({ state }: { state: MapQueueState }) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState<readonly string[]>([])
  const [review, setReview] = useState<'all' | 'selected' | null>(null)
  const [limit, setLimit] = useState(25)
  const retryable =
    state.phase === 'finished' &&
    state.problem !== 'invalid' &&
    state.errors.some((error) => error.stepId && error.label)
  const targets = state.errors.filter(
    (error) => error.stepId && (review === 'all' || selected.includes(error.stepId))
  )
  const rows = review ? targets : state.errors
  const downloads = useMapAutoDownload()
  const history = useCheckHistory()
  const downloadBlocked =
    review &&
    !downloads &&
    targets.some(
      (row) =>
        row.downloadOnly ||
        row.code === 'downloadFailed' ||
        history.some((item) => item.stepId === row.stepId && item.stage === 'download')
    )
  const legacy = rows.length > 1 && rows.every((row) => row.code === 'previousFailure')
  return (
    <section className="space-y-2">
      <h3 className="font-medium">
        {t(review ? 'profileChecks.targets' : 'profileChecks.unresolved')} · {rows.length}
      </h3>
      {legacy && <p className="text-muted-foreground">{t('profileMapBatch.previousFailure')}</p>}
      <ul className="max-h-64 divide-y overflow-auto">
        {rows.slice(0, limit).map((error) => {
          const id = error.stepId
          const label = error.label
          const category = label?.labelKey ? t(label.labelKey) : label?.category
          const name =
            label &&
            (state.url && label.account === state.url && category ? category : labelText(t, label))
          const saved = id && history.findLast((item) => item.stepId === id)?.saved
          return (
            <li className="flex items-start gap-2 break-words py-2" key={error.id}>
              {retryable && id && !review && (
                <input
                  aria-label={name || t('profileChecks.select')}
                  checked={selected.includes(id)}
                  className="mt-1"
                  onChange={(event) =>
                    setSelected(
                      event.target.checked
                        ? [...selected, id]
                        : selected.filter((key) => key !== id)
                    )
                  }
                  type="checkbox"
                />
              )}
              <div className="min-w-0">
                {name && (
                  <strong>
                    {name}
                    {!legacy && ' · '}
                  </strong>
                )}
                {!legacy && <ErrorText error={error} />}
                {saved && (
                  <small className="block">
                    {t('profileChecks.saved')} · {savedWork(t, saved)}
                  </small>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      {rows.length > limit && (
        <Button onClick={() => setLimit(limit + 25)} size="sm" variant="outline">
          {t('profileChecks.more')}
        </Button>
      )}
      {downloadBlocked && (
        <div className="space-y-2">
          <p role="status">{t('parties.mapAutoOff')}</p>
          <MapAutoDownloadToggle />
        </div>
      )}
      {retryable && (
        <div className="flex flex-wrap gap-2">
          {review ? (
            <>
              <Button onClick={() => setReview(null)} size="sm" variant="outline">
                {t('profileChecks.back')}
              </Button>
              <Button
                disabled={!targets.length || Boolean(downloadBlocked)}
                onClick={() =>
                  void profileMapQueue.retry(
                    state.runId,
                    targets.flatMap((row) => (row.stepId ? [row.stepId] : []))
                  )
                }
                size="sm"
              >
                {t('profileChecks.confirm')}
              </Button>
            </>
          ) : (
            <>
              <Button disabled={!selected.length} onClick={() => setReview('selected')} size="sm">
                {t('profileChecks.selected', { count: selected.length })}
              </Button>
              <Button onClick={() => setReview('all')} size="sm" variant="outline">
                {t('profileChecks.retryAll')}
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  )
}

export function useCheckReplacement(queue: MapQueueState | null) {
  const { t } = useTranslation()
  const [pending, setPending] = useState<{
    runId: string
    start: (runId: string | null) => void
  } | null>(null)
  const request = (start: (runId: string | null) => void) => {
    if (queue?.errorCount && queue.phase !== 'cancelled') {
      setPending({ runId: queue.runId, start })
    } else {
      start(null)
    }
  }
  const dialog = pending && (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          setPending(null)
        }
      }}
      open
    >
      <DialogContent>
        <DialogTitle>{t('profileChecks.fresh')}</DialogTitle>
        <DialogDescription>{t('profileChecks.newWarning')}</DialogDescription>
        <DialogFooter>
          <Button onClick={() => setPending(null)} variant="outline">
            {t('profileChecks.back')}
          </Button>
          <Button
            onClick={() => {
              setPending(null)
              pending.start(pending.runId)
            }}
          >
            {t('profileChecks.fresh')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
  return { request, dialog }
}
