import { Button } from '@vidbee/ui/components/ui/button'
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AccountDraft, AccountGap, Profile } from '../../../../shared/Parties.model'
import type { PartyFolders } from '../../../../shared/PartyFolders.model'
import { partyClient } from '../../runtime/PartyClient.entry'
import { isLiveProfile } from './PartyAccounts.model'
import { PartyFolder } from './PartyFolder'
import { PartyAccountGap } from './PartyGaps'
import { usePartyPages, usePartyQuery } from './PartyQueries'
import { partySite } from './PartyUI'

function ReadProblem({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="party-notice" role="alert">
      {t('partyAccounts.readFailed')}
      <Button onClick={onRetry} size="sm" variant="outline">
        {t('partyAccounts.retry')}
      </Button>
    </div>
  )
}

/** One decision about the account, with what it does beside it. */
function Decision({
  disabled,
  help,
  label,
  onChoose
}: {
  disabled: boolean
  help: string
  label: string
  onChoose: () => void
}) {
  const helpId = useId()
  return (
    <li>
      <Button
        aria-describedby={helpId}
        disabled={disabled}
        onClick={onChoose}
        size="sm"
        variant="outline"
      >
        {label}
      </Button>
      <p className="party-muted" id={helpId}>
        {help}
      </p>
    </li>
  )
}

interface PartyAccountsSelectedProps {
  busy: boolean
  folders?: PartyFolders
  gap?: AccountGap
  onBack: () => void
  onCorrect: (action: 'join' | 'split', profile: Profile, accountId: string) => void
  onFolderChanged: (moved: boolean) => void
  onOpen: (url: string) => void
  onPreview: (draft: AccountDraft) => void
  /** Settles when the choice is saved or its problem is shown. */
  onUpdates: (accountId: string, stopped: boolean) => Promise<boolean>
  partyId: string
  /** The row that was chosen. It stands in until the account is read again. */
  profile: Profile & { accountId: string }
  renderProfile: (profile: Profile) => ReactNode
  revision: number
}

/** One linked account with everything that can be changed about it. */
export function PartyAccountsSelected({
  busy,
  folders,
  gap,
  onBack,
  onCorrect,
  onFolderChanged,
  onOpen,
  onPreview,
  onUpdates,
  partyId,
  profile: chosen,
  renderProfile,
  revision
}: PartyAccountsSelectedProps) {
  const { t } = useTranslation()
  const { accountId } = chosen
  const heading = useRef<HTMLHeadingElement>(null)
  const updatesText = useId()
  useEffect(() => heading.current?.focus(), [])
  const account = usePartyQuery(
    JSON.stringify(['account', partyId, accountId]),
    revision,
    async () => {
      const client = await partyClient()
      const { rows } = await client['Parties.Profiles']({ partyId, accountId, limit: 1 })
      return { profile: rows.find((row) => row.accountId === accountId) }
    }
  )
  const profile = account.data ? account.data.profile : chosen
  const live = profile !== undefined && isLiveProfile(profile)
  // The current username can stand on any page of the list, so the library looks for it.
  const renamed = usePartyQuery(
    JSON.stringify(['renamed', partyId, accountId]),
    revision,
    async () => {
      const client = await partyClient()
      const { rows } = await client['Parties.Profiles']({
        partyId,
        renamedFrom: accountId,
        limit: 1
      })
      return rows.length > 0
    },
    live
  )
  const disabled = busy || !account.data
  const label = t('partyAccounts.accountLabel', {
    site: partySite(chosen.site),
    account: chosen.account
  })
  const stopped = profile?.updatesStopped === true
  return (
    <section aria-label={label} className="party-account-blocks">
      <Button disabled={busy} onClick={onBack} size="sm" variant="outline">
        {t('partyAccounts.backToLinked')}
      </Button>
      <h3 className="party-break font-semibold" ref={heading} tabIndex={-1}>
        {label}
      </h3>
      {account.error && <ReadProblem onRetry={account.retry} />}
      {!profile && <p role="status">{t('partyAccountActions.gone')}</p>}
      {profile && (
        <>
          {renderProfile(profile)}
          {gap && <PartyAccountGap disabled={busy} gap={gap} partyId={partyId} />}
          {live && (
            <Button
              disabled={disabled}
              onClick={() => onOpen(profile.url)}
              size="sm"
              variant="outline"
            >
              {t('partyAccounts.openProfile')}
            </Button>
          )}
          {live && (
            <div className="party-account-updates">
              <p id={updatesText}>
                {t(stopped ? 'partyAccountActions.updatesOff' : 'partyAccountActions.updatesOn')}
              </p>
              {/* It stays focusable while it saves, because it turns into its own opposite. */}
              <Button
                aria-describedby={updatesText}
                aria-disabled={disabled}
                onClick={() => {
                  if (!disabled) {
                    void onUpdates(accountId, !stopped).then(account.retry)
                  }
                }}
                size="sm"
                variant="outline"
              >
                {t(stopped ? 'partyAccountActions.resume' : 'partyAccountActions.stop')}
              </Button>
            </div>
          )}
          {live && folders && (
            <PartyFolder
              account={{ id: accountId, label }}
              disabled={disabled}
              folders={folders}
              onChanged={onFolderChanged}
              partyId={partyId}
            />
          )}
          <ul
            aria-label={t('partyAccountActions.corrections')}
            className="party-account-list party-account-decisions"
          >
            {live && renamed.data && (
              <Decision
                disabled={disabled}
                help={t('partyAccountActions.renamedHelp')}
                label={t('partyAccountActions.renamed')}
                onChoose={() => onCorrect('join', profile, accountId)}
              />
            )}
            {live && (
              <Decision
                disabled={disabled}
                help={t('partyAccountActions.reusedHelp')}
                label={t('partyAccountActions.reused')}
                onChoose={() => onCorrect('split', profile, accountId)}
              />
            )}
            <Decision
              disabled={disabled}
              help={t(live ? 'partyAccounts.effect_retire' : 'partyAccounts.effect_restore')}
              label={t(live ? 'partyAccounts.retire' : 'partyAccounts.restore')}
              onChoose={() =>
                onPreview({ partyId, accountId, action: live ? 'retire' : 'restore' })
              }
            />
            <Decision
              disabled={disabled}
              help={t('partyAccountActions.removeHelp')}
              label={t('partyAccountActions.remove')}
              onChoose={() => onPreview({ partyId, accountId, action: 'unlink' })}
            />
          </ul>
        </>
      )}
    </section>
  )
}

/** Choose the username that an account has now, from every page of the linked accounts. */
export function PartyAccountsRename({
  accountId,
  busy,
  onPreview,
  partyId,
  profile,
  revision
}: {
  accountId: string
  busy: boolean
  onPreview: (draft: AccountDraft) => void
  partyId: string
  profile: Profile
  revision: number
}) {
  const { t } = useTranslation()
  const [target, setTarget] = useState('')
  const names = usePartyPages(
    JSON.stringify(['names', partyId, accountId]),
    revision,
    async (cursor) => {
      const client = await partyClient()
      return client['Parties.Profiles']({
        partyId,
        renamedFrom: accountId,
        limit: 100,
        ...(cursor ? { cursor } : {})
      })
    }
  )
  if (names.error) {
    return <ReadProblem onRetry={names.retry} />
  }
  if (!names.data) {
    return <p role="status">{t('partyAccounts.loading')}</p>
  }
  const { next, rows } = names.data
  if (rows.length === 0) {
    return <p role="status">{t('partyAccountActions.noNames')}</p>
  }
  return (
    <>
      <p className="text-muted-foreground text-sm">{t('partyAccountActions.renamedHelp')}</p>
      <p className="party-break text-sm">
        {t('partyAccountActions.oldName')} · <bdi className="font-medium">{profile.account}</bdi>
      </p>
      <label className="grid gap-2 font-medium text-sm">
        {t('partyAccountActions.currentName')}
        <select
          className="min-w-0 max-w-full"
          disabled={busy}
          onChange={(event) => setTarget(event.target.value)}
          value={target}
        >
          <option value="">{t('partyAccountActions.chooseName')}</option>
          {rows.map((row) => (
            <option key={row.accountId} value={row.accountId ?? ''}>
              {row.account}
            </option>
          ))}
        </select>
      </label>
      {next && (
        <Button disabled={busy || names.loading} onClick={names.more} size="sm" variant="outline">
          {t('partyAccounts.moreProfiles')}
        </Button>
      )}
      <Button
        disabled={busy || !rows.some((row) => row.accountId === target)}
        onClick={() => onPreview({ partyId, action: 'join', accountId, targetId: target })}
        size="sm"
      >
        {t('partyAccounts.previewJoin')}
      </Button>
    </>
  )
}
