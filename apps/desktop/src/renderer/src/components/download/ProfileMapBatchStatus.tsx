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
import { type Ref, useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { MapLabel, MapQueueState } from '../../../../shared/PartyMapQueue.model'
import {
  profileMapBusy,
  profileMapQueue,
  profileMapScope,
  useProfileMapQueue
} from '../../lib/map-queue-client'
import { partySite } from '../../lib/party-site'
import { usePartyQuery } from '../../pages/parties/PartyQueries'
import { partyClient } from '../../runtime/PartyClient.entry'

const labelText = (t: TFunction, { account, site, category, labelKey }: MapLabel) =>
  [account, site && partySite(site), labelKey ? t(labelKey) : category].filter(Boolean).join(' · ')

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
  [/mapping stopped before/, 'reason_stopped'],
  [
    /\b(X returned no downloadable posts|No media pins were found|No posts were found|No accessible Facebook photos)/,
    'reason_nothing'
  ]
] as const

const errorText = (t: TFunction, { code, label, message, state }: MapError): string => {
  switch (code) {
    case 'rateLimited':
      return t('instagramProfile.rateLimitedHint')
    case 'authRequired':
      return t('instagramProfile.partialHint')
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

export function ProfileMapBatchStatus({
  scope,
  progressRef
}: {
  scope: string
  progressRef?: Ref<HTMLFieldSetElement>
}) {
  const statusId = useId()
  const scopeId = useId()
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
    party.data?.name ??
    (named?.url && !named.current ? named.url.replace(/^https?:\/\/|\/$/g, '') : undefined)
  if (!state || (!busy && owner !== scope && !state.errorCount)) {
    return null
  }
  // Only one run exists, so say whose it is before offering its controls here.
  const otherCheck = scope !== 'directory' && owner !== '' && owner !== scope
  const otherProfile = otherCheck && state.partyId === null
  const separateProfile = otherProfile && scope.startsWith('party:')
  const singleOnlyFans =
    state.phase === 'mapping' &&
    !state.stopping &&
    state.total === 1 &&
    state.partyId === null &&
    state.url &&
    onlyFansProfile(state.url)
  const description = otherCheck ? scopeId : undefined
  const className = 'space-y-2 rounded-md border p-3 text-sm'
  const content = (
    <>
      {otherCheck && (
        <p className="font-medium" id={scopeId}>
          {t(otherProfile ? 'profileMapBatch.otherProfile' : 'profileMapBatch.otherParty')}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p id={progressRef ? statusId : undefined} role="status">
          {singleOnlyFans
            ? t('onlyFans.mapping')
            : t(`profileMapBatch.${state.stopping ? 'stopping' : state.phase}`, {
                processed: state.processed,
                total: state.total,
                errors: state.errorCount
              })}
          {ownerName && <bdi className="block break-words font-medium">{ownerName}</bdi>}
          {state.current && !separateProfile && (
            <span className="block break-all text-muted-foreground">
              {labelText(t, state.current)}
            </span>
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          {state.phase === 'paused' && state.problem !== 'invalid' && (
            <Button
              aria-describedby={description}
              onClick={() => void profileMapQueue.resume(state.runId)}
              size="sm"
            >
              {t('profileMapBatch.resume')}
            </Button>
          )}
          {busy && state.phase !== 'paused' && state.phase !== 'downloading' && (
            <Button
              aria-describedby={description}
              disabled={state.stopping}
              onClick={() => void profileMapQueue.pause(state.runId)}
              size="sm"
              variant="outline"
            >
              {t('profileMapBatch.pause')}
            </Button>
          )}
          {state.phase === 'finished' && state.errorCount > 0 && (
            <Button
              aria-describedby={description}
              onClick={() => void profileMapQueue.retry(state.runId)}
              size="sm"
            >
              {t('profileMapBatch.retry')}
            </Button>
          )}
          {/* The errors of a run that ended, also of a cancelled one, stay until someone discards it. */}
          {(busy || state.errorCount > 0) && (
            <Button
              aria-describedby={description}
              disabled={state.stopping}
              onClick={() => void profileMapQueue.cancel(state.runId)}
              size="sm"
              variant="outline"
            >
              {state.phase === 'paused' || !busy
                ? t('profileMapBatch.discard')
                : t('profileMapBatch.cancel')}
            </Button>
          )}
        </div>
      </div>
      {state.problem && <p role="alert">{t(`profileMapBatch.${state.problem}`)}</p>}
      {state.errorCount > 0 && (
        <details>
          <summary>{t('profileMapBatch.errors', { count: state.errorCount })}</summary>
          <ul className="max-h-40 list-disc space-y-1 overflow-auto ps-5">
            {state.errors.map((error) => (
              <li className="break-words" key={error.id}>
                {error.label && !separateProfile && `${labelText(t, error.label)} · `}
                <ErrorText error={error} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  )
  if (!progressRef) {
    return <div className={className}>{content}</div>
  }
  return (
    <fieldset
      aria-describedby={description}
      aria-labelledby={statusId}
      className={`min-w-0 scroll-my-1 ${className}`}
      ref={progressRef}
      tabIndex={-1}
    >
      {content}
    </fieldset>
  )
}
