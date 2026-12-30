import * as MutableHashMap from 'effect/MutableHashMap'
import { Check, CircleAlert, History, LoaderCircle, Pause, Play, RefreshCw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FailureCode } from '../../../../shared/Parties.model'
import type { PartyUpdate, PartyUpdateCommand } from '../../../../shared/PartyUpdate.model'
import { Button } from '../../components/ui/button'
import { partyListing, partySite } from '../../lib/party-site'
import { partyClient } from '../../runtime/PartyClient.entry'
import { openProfileChecks } from './PartyGaps'
import type { PostTarget } from './PartyMapped'
import { failureCode, usePartyPoll, usePartyQuery } from './PartyQueries'
import './party-update.css'

const active = (result?: PartyUpdate | null) =>
  !!result && !['paused', 'cancelled', 'finished'].includes(result.phase)
type Group = 'partial' | 'missing' | 'unverified' | 'added' | 'restored'

/** Read local state on arrival. A command is sent only by a button on this party. */
export function usePartyUpdate(
  partyId: string,
  revision: number,
  onRevision: (revision: number) => void
) {
  const query = usePartyQuery(partyId, revision, async () =>
    (await partyClient())['Parties.UpdateParty']({ action: 'status', partyId })
  )
  const running = useRef(false)
  const [sending, setSending] = useState(false)
  const [failure, setFailure] = useState<FailureCode>()
  const [refused, setRefused] = useState<PartyUpdateCommand['action']>()
  const [hidden, setHidden] = useState<string>()
  const [result, setResult] = useState<PartyUpdate | null>()
  const current = result?.partyId === partyId ? result : null
  const button = useRef<HTMLButtonElement>(null)
  const busy = active(current)
  usePartyPoll(query, query.error ? undefined : busy, 750)
  useEffect(() => {
    if (query.loading || query.data === undefined || running.current) {
      return
    }
    setResult(query.data)
    if (query.data) {
      onRevision(query.data.revision)
    }
  }, [query.data, query.loading, onRevision])
  const send = async (command: PartyUpdateCommand) => {
    if (running.current) {
      return
    }
    running.current = true
    setSending(true)
    setFailure(undefined)
    setHidden(undefined)
    try {
      const next = await (await partyClient())['Parties.UpdateParty'](command)
      setResult(next)
      if (next) {
        onRevision(next.revision)
      }
    } catch (reason) {
      setFailure(failureCode(reason))
      setRefused(command.action)
    } finally {
      running.current = false
      setSending(false)
      query.retry()
    }
  }
  const stamp = current ? `${current.updateId}:${current.finishedAt}` : ''
  const dismiss = () => {
    setHidden(stamp)
    setFailure(undefined)
    button.current?.focus({ preventScroll: true })
  }
  return {
    button,
    partyId,
    current,
    sending,
    send,
    busy,
    hidden: stamp === hidden,
    dismiss,
    show: () => setHidden(undefined),
    failure: failure ?? query.error,
    /** The sign-in window of an earlier attempt is still open. */
    windowOpen: failure === 'pending' && refused === 'signIn',
    retry: () => {
      setFailure(undefined)
      query.retry()
    }
  }
}

type Controller = ReturnType<typeof usePartyUpdate>

export function PartyUpdateAction({ update }: { update: Controller }) {
  const { t, i18n } = useTranslation()
  const { button, partyId, current, busy, sending, send, show } = update
  const paused = current?.phase === 'paused'
  const signingIn = current?.phase === 'signingIn'
  const Icon = paused ? Play : signingIn ? X : busy ? Pause : RefreshCw
  const label = paused
    ? t('partyHealth.resume')
    : signingIn
      ? t('parties.cancel')
      : busy
        ? t('partyHealth.pause')
        : t('partyUpdate.start')
  const run = () => {
    if (current && (busy || paused)) {
      void send({
        action: paused ? 'resume' : signingIn ? 'cancel' : 'pause',
        partyId,
        updateId: current.updateId
      })
    } else {
      void send({ action: 'start', partyId, requestId: crypto.randomUUID() })
    }
  }
  const time = current?.finishedAt ? new Date(current.finishedAt) : null
  const details = t('partyUpdate.details')
  const description = time
    ? current?.phase === 'cancelled' || current?.reason === 'empty'
      ? details
      : t('partyUpdate.checked', {
          time: time.toLocaleString(
            i18n.language,
            time.toDateString() === new Date().toDateString()
              ? { hour: 'numeric', minute: '2-digit' }
              : { month: 'short', day: 'numeric', year: 'numeric' }
          )
        })
    : ''
  return (
    <div className="party-row party-update-action">
      {time && !busy && (
        <button
          aria-expanded={!update.hidden}
          aria-label={description === details ? details : `${description} · ${details}`}
          className="party-update-time"
          onClick={update.hidden ? show : update.dismiss}
          title={time.toLocaleString(i18n.language)}
          type="button"
        >
          <History aria-hidden="true" size={16} />
          <span>{description}</span>
        </button>
      )}
      <Button
        className="party-update-button"
        disabled={sending}
        onClick={run}
        ref={button}
        title={busy || paused ? label : t('partyUpdate.hint')}
      >
        <Icon aria-hidden="true" size={16} />
        {label}
      </Button>
    </div>
  )
}

export function PartyUpdateSummary({
  update,
  openPosts,
  onAccounts
}: {
  update: Controller
  openPosts: (target: PostTarget) => void
  onAccounts: () => void
}) {
  const { t } = useTranslation()
  const { current: result, failure, hidden, dismiss, send, retry, partyId, busy, sending } = update
  if (failure) {
    const checks = failure === 'pending' && !update.windowOpen
    return (
      <div className="party-row party-update-notice">
        <CircleAlert aria-hidden="true" size={16} />
        <span role="alert">
          {update.windowOpen
            ? t('socialMedia.profileSessionHint')
            : checks
              ? t('partyUpdate.blocked')
              : failure === 'changed'
                ? t('partyUpdate.stale')
                : failure === 'collecting'
                  ? t('partyUpdate.occupied')
                  : t(`parties.error_${failure}`)}
        </span>
        {checks && (
          <Button onClick={() => openProfileChecks()} size="sm" variant="outline">
            {t('partyAccounts.openChecks')}
          </Button>
        )}
        <Button onClick={retry} size="sm" variant="ghost">
          {t('parties.close')}
        </Button>
      </div>
    )
  }
  if (!result || hidden) {
    return null
  }
  const { updateId, phase, reason, noticeId } = result
  const paused = phase === 'paused'
  const cancelled = phase === 'cancelled'
  const empty = reason === 'empty'
  const unsupportedOnly = empty && result.issues.length > 0
  const savedFiles = result.added > 0 || result.restored > 0
  const number = (group: Group) =>
    result[group] > 0 && (
      <button
        className={
          group === 'added' || group === 'restored' ? 'party-update-success' : 'party-update-link'
        }
        key={group}
        onClick={() => openPosts({ update: { updateId, result: group } })}
        type="button"
      >
        {t(`partyUpdate.${group}`, { count: result[group] })}
      </button>
    )
  const signIn = result.issues.find((issue) => issue.canSignIn)
  const message = () => {
    switch (phase) {
      case 'checking':
        return t('partyUpdate.checking', { checked: result.checked, total: result.total })
      case 'verifying':
        return t('partyUpdate.verifying')
      case 'collecting':
        return t('partyUpdate.collecting')
      case 'saving':
        return t('partyUpdate.saving', { pending: result.pending })
      case 'signingIn':
        return t('partyUpdate.signingIn')
      case 'paused':
        return t('partyDownloads.paused')
      case 'cancelled':
        return t('partyUpdate.cancelled')
      default:
        break
    }
    if (empty) {
      return unsupportedOnly ? t('partyUpdate.unsupported') : t('partyUpdate.empty')
    }
    if (savedFiles) {
      return (
        <>
          {number('added')}
          {number('restored')}
        </>
      )
    }
    if (reason === 'changed') {
      return null
    }
    if (reason === 'downloads') {
      return t('partyUpdate.downloads')
    }
    return result.issues.length ? t('partyUpdate.issue_incomplete') : t('partyUpdate.noNew')
  }
  const issues = Array.from(
    MutableHashMap.fromIterable(
      result.issues.map(
        (issue) => [JSON.stringify([issue.accountId, issue.reason, issue.listing]), issue] as const
      )
    )
  )
  const problem = !!(
    issues.length ||
    result.missing ||
    result.unverified ||
    result.partial ||
    reason
  )
  const Icon = busy ? LoaderCircle : problem || paused || cancelled ? CircleAlert : Check
  return (
    <section aria-label={t('partyUpdate.details')} className="party-row party-update-notice">
      <Icon
        aria-hidden="true"
        className={
          busy ? 'party-update-spin' : problem ? 'party-update-warning' : 'party-update-success'
        }
        size={16}
      />
      <div aria-live="polite" className="party-row party-update-main" role="status">
        {message()}
        {/* The update goes on when the window closes, which nothing else on the page says. */}
        {phase === 'signingIn' && <span>{t('socialMedia.profileSessionHint')}</span>}
        {(cancelled || phase === 'finished') && reason === 'changed' && (
          <span>{t('partyUpdate.stale')}</span>
        )}
        {paused && reason && (
          <span>
            {reason === 'checks'
              ? t('partyUpdate.blocked')
              : reason === 'downloads'
                ? t('partyUpdate.downloads')
                : reason === 'changed'
                  ? t('partyUpdate.stale')
                  : reason === 'space'
                    ? t('parties.error_space')
                    : reason === 'account'
                      ? t('parties.error_collecting')
                      : reason === 'interrupted'
                        ? t('partyUpdate.interrupted')
                        : t('parties.error_unavailable')}
          </span>
        )}
      </div>
      {!(busy || paused || cancelled) && noticeId && signIn && (
        <button
          className="party-update-link party-update-warning"
          disabled={sending}
          onClick={() =>
            void send({
              action: 'signIn',
              partyId,
              updateId,
              noticeId,
              accountId: signIn.accountId
            })
          }
          type="button"
        >
          {t('partyUpdate.signIn', { account: signIn.account.replace(/^@/, '') })}
        </button>
      )}
      {empty && (
        <Button onClick={onAccounts} size="sm" variant="outline">
          {t('parties.accounts')}
        </Button>
      )}
      {paused && (
        <Button
          disabled={sending}
          onClick={() => void send({ action: 'cancel', partyId, updateId })}
          size="sm"
          variant="outline"
        >
          {t('parties.cancel')}
        </Button>
      )}
      {!busy && (!empty || unsupportedOnly) && (
        <details className="party-update-details">
          <summary>{t('partyUpdate.more')}</summary>
          {!empty && (
            <div className="party-row">
              <span>
                {t('partyUpdate.checkedAccounts', { checked: result.checked, total: result.total })}
              </span>
              {number('partial')}
              {number('missing')}
              {number('unverified')}
              {(paused || cancelled) && (
                <>
                  {number('added')}
                  {number('restored')}
                </>
              )}
            </div>
          )}
          {reason === 'downloads' && !paused && (savedFiles || cancelled) && (
            <p>{t('partyUpdate.downloads')}</p>
          )}
          {issues.length > 0 && (
            <ul>
              {issues.map(([id, { site, account, reason: why, listing }]) => (
                <li key={id}>
                  <bdi>
                    {partySite(site)} · {'@'}
                    {account.replace(/^@/, '')}
                  </bdi>
                  {listing && (
                    <span>
                      {' '}
                      · <bdi>{partyListing(t, listing)}</bdi>
                    </span>
                  )}
                  {' · '}
                  {t(`partyUpdate.issue_${why}`)}
                </li>
              ))}
            </ul>
          )}
          {!empty && (issues.length > 0 || reason === 'checks') && (
            <button className="party-update-link" onClick={() => openProfileChecks()} type="button">
              {t('partyAccounts.openChecks')}
            </button>
          )}
          {(paused || cancelled) && <p>{t('partyUpdate.queued')}</p>}
        </details>
      )}
      {!(busy || paused) && (
        <Button
          aria-label={t('parties.close')}
          className="party-update-dismiss"
          onClick={dismiss}
          size="sm"
          title={t('parties.close')}
          variant="ghost"
        >
          <X aria-hidden="true" size={15} />
        </Button>
      )}
    </section>
  )
}
