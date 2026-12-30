import { type ReactNode, useId } from 'react'
import { useTranslation } from 'react-i18next'
import type { AccountGap } from '../../../../shared/Parties.model'
import { useCheckReplacement } from '../../components/download/ProfileMapBatchStatus'
import { Button } from '../../components/ui/button'
import {
  mapPartyAccount,
  profileMapBusy,
  useHasProfileCheck,
  useProfileMapQueue
} from '../../lib/map-queue-client'
import { gapText } from './PartyUI'

/** Ask for the list of profile checks, for one account or, without one, for all of them. */
export const openProfileChecks = (detail?: { partyId: string; accountId: string }) =>
  window.dispatchEvent(new CustomEvent('open-profile-checks', { detail }))

/**
 * A button that starts a profile check. Only one check runs at a time, so a blocked button says so and leads to the
 * current one. The section keeps the keyboard focus here when that link goes away.
 */
export function PartyCheckStart({
  children,
  className,
  describedBy,
  disabled = false,
  onStart,
  size = 'sm'
}: {
  children: ReactNode
  className?: string
  describedBy?: string
  /** Unavailable for a reason other than the current check. */
  disabled?: boolean
  onStart: (runId: string | null) => void
  size?: 'sm' | 'default'
}) {
  const { t } = useTranslation()
  const queue = useProfileMapQueue()
  const replacement = useCheckReplacement(queue)
  const busy = profileMapBusy(queue)
  const busyId = useId()
  const blocked = busy && !disabled
  return (
    <section className="party-check-start">
      <Button
        aria-describedby={[describedBy, blocked && busyId].filter(Boolean).join(' ') || undefined}
        className={className}
        disabled={disabled || busy}
        onClick={() => replacement.request(onStart)}
        size={size}
        variant="outline"
      >
        {children}
      </Button>
      {replacement.dialog}
      {blocked && (
        <>
          <span className="party-muted" id={busyId}>
            {t('partyAccounts.checkBusy')}
          </span>
          <Button className="px-0" onClick={() => openProfileChecks()} size="sm" variant="link">
            {t('partyAccounts.openChecks')}
          </Button>
        </>
      )}
    </section>
  )
}

/** The unfinished post check of one linked account, with its saved check or, without one, a new check. */
export function PartyAccountGap({
  disabled,
  gap,
  partyId
}: {
  disabled: boolean
  gap: AccountGap
  partyId: string
}) {
  const { t, i18n } = useTranslation()
  const textId = useId()
  const { accountId } = gap
  const hasCheck = useHasProfileCheck(partyId, accountId)
  return (
    <div className="party-gap">
      <span id={textId}>{gapText(t, i18n.language, gap)}</span>
      {hasCheck ? (
        <Button
          aria-describedby={textId}
          onClick={() => openProfileChecks({ partyId, accountId })}
          size="sm"
          variant="outline"
        >
          {t('partyAccounts.viewCheck')}
        </Button>
      ) : (
        <PartyCheckStart
          describedBy={textId}
          disabled={disabled}
          onStart={(runId) => void mapPartyAccount(partyId, accountId, runId)}
        >
          {t('parties.gapCheckAgain')}
        </PartyCheckStart>
      )}
    </div>
  )
}
