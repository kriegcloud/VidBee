import { Link } from '@tanstack/react-router'
import { Button } from '@vidbee/ui/components/ui/button'
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@vidbee/ui/components/ui/dialog'
import { Input } from '@vidbee/ui/components/ui/input'
import { Textarea } from '@vidbee/ui/components/ui/textarea'
import * as HashSet from 'effect/HashSet'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  AccountDraft,
  AccountPreview,
  CorrectionResult,
  Profile
} from '../../../../shared/Parties.model'
import type { PartyFolders } from '../../../../shared/PartyFolders.model'
import { partyClient } from '../../runtime/PartyClient.entry'
import {
  accountDraftUrls,
  canApplyAccountPreview,
  canPreviewAccountUrls,
  isLiveProfile,
  partyAccountBatchLimit
} from './PartyAccounts.model'
import { PartyAccountsSources } from './PartyAccountsSources'
import { PartyFolder } from './PartyFolder'
import { openPartyProfile } from './PartyLauncher'
import { PartyMapAccounts } from './PartyMapAccounts'
import { failureCode, usePartyPages, usePartyQuery, usePartySearchField } from './PartyQueries'
import { partyProfileLink, partyProfileLinks } from './PartyShortcuts.model'
import { PartyDialogContent, partySite } from './PartyUI'

interface PartyAccountsProps {
  /** Absent until the folders of the party are read. */
  folders?: PartyFolders
  /** Told whether files were moved too. */
  onFolderChanged: (moved: boolean) => void
  name?: string
  partyId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  initialUrl?: string
  onChanged: () => void
  revision: number
  /** The section shown first. A pasted link always starts at its own section. */
  initialSection?: Section
}

type Section = 'linked' | 'link' | 'review'
interface Correction {
  action: 'join' | 'split'
  profile: Profile
  accountId: string
}
interface Preview {
  draft: AccountDraft
  data: AccountPreview
}

const actionLabels = {
  link: 'partyAccounts.applyLink',
  retire: 'partyAccounts.retire',
  restore: 'partyAccounts.restore',
  transfer: 'partyAccounts.applyTransfer',
  unlink: 'partyAccounts.applyUnlink',
  join: 'partyAccounts.applyJoin',
  split: 'partyAccounts.applySplit',
  undo: 'partyAccounts.applyUndo'
} as const

const profileStates = {
  unclaimed: 'partyAccounts.unclaimed',
  claimed: 'partyAccounts.claimed',
  ambiguous: 'partyAccounts.ambiguous',
  invalid: 'partyAccounts.invalid',
  duplicate: 'partyAccounts.duplicate'
} as const

/** Controlled account dialog. A new opening starts a new local draft. */
export function PartyAccounts(props: PartyAccountsProps) {
  return props.open ? <AccountDialog key={props.partyId} {...props} /> : null
}

function AccountDialog({
  name,
  partyId,
  open,
  onOpenChange,
  initialUrl,
  onChanged,
  folders,
  onFolderChanged,
  revision,
  initialSection = 'linked'
}: PartyAccountsProps) {
  const { t } = useTranslation()
  const prefill = partyProfileLinks(initialUrl).join('\n')
  const [section, setSection] = useState<Section>(prefill ? 'link' : initialSection)
  const [paste, setPaste] = useState(prefill)
  const [search, setSearch] = useState('')
  const { search: savedSearch, onKeyDown: applySearch } = usePartySearchField(search.trim())
  const [correction, setCorrection] = useState<Correction>()
  const [target, setTarget] = useState('')
  const [preview, setPreview] = useState<Preview>()
  const dialogTitle = useRef<HTMLHeadingElement>(null)
  const previewTitle = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (preview) {
      previewTitle.current?.focus()
    }
  }, [preview])
  const [draft, setDraft] = useState<AccountDraft>()
  const [error, setError] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const [reviewResult, setReviewResult] = useState<CorrectionResult>()
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const [generation, setGeneration] = useState(0)
  const searchId = useId()
  const pasteId = useId()
  const undoText = useId()
  const addressField = useRef<HTMLTextAreaElement>(null)
  const scope = JSON.stringify([partyId, generation])
  const linked = usePartyPages(scope, revision, async (cursor) => {
    const client = await partyClient()
    return client['Parties.Profiles']({ partyId, limit: 25, ...(cursor ? { cursor } : {}) })
  })
  const saved = usePartyPages(
    JSON.stringify([scope, savedSearch]),
    revision,
    async (cursor) => {
      const client = await partyClient()
      return client['Parties.Profiles']({
        limit: 20,
        ...(savedSearch ? { search: savedSearch } : {}),
        ...(cursor ? { cursor } : {})
      })
    },
    section === 'link'
  )
  const membership = usePartyQuery(scope, revision, async () => {
    const client = await partyClient()
    return { party: await client['Parties.Get']({ partyId }) }
  })
  const urls = accountDraftUrls(paste)
  const validUrls = canPreviewAccountUrls(urls)
  const selectedProfileUrls = HashSet.fromIterable(urls.map((url) => partyProfileLink(url) ?? url))

  const describeError = (reason: unknown) => {
    switch (failureCode(reason)) {
      case 'claimed':
      case 'stalePreview':
      case 'conflict':
      case 'changed':
        return 'partyAccounts.refreshPreview'
      case 'invalid':
      case 'oversize':
        return 'partyAccounts.invalidDraft'
      case 'space':
        return 'parties.error_space'
      case 'nameInUse':
        return 'parties.error_nameInUse'
      default:
        return 'partyAccounts.writeFailed'
    }
  }

  const hold = (saving: boolean) => {
    pending.current = saving
    setBusy(saving)
  }
  const run = async (work: () => Promise<void>) => {
    if (pending.current) {
      return
    }
    hold(true)
    setError(undefined)
    setNotice(undefined)
    try {
      await work()
    } catch (reason) {
      setError(describeError(reason))
    } finally {
      hold(false)
    }
  }

  const askPreview = (next: AccountDraft) => {
    void run(async () => {
      setDraft(next)
      setPreview(undefined)
      const client = await partyClient()
      const data = await client['Parties.PreviewAccounts'](next)
      setPreview({ draft: next, data })
    })
  }

  const clearPreview = () => {
    setDraft(undefined)
    setPreview(undefined)
    setError(undefined)
  }

  const changePaste = (text: string) => {
    setPaste(text)
    clearPreview()
  }

  const removePastedProfile = (url: string) =>
    changePaste(urls.filter((value) => (partyProfileLink(value) ?? value) !== url).join('\n'))

  const toggleSavedProfile = (profile: Profile) => {
    if (HashSet.has(selectedProfileUrls, profile.url)) {
      removePastedProfile(profile.url)
    } else {
      changePaste([...urls, profile.url].join('\n'))
    }
  }

  const chooseSection = (next: Section) => {
    setSection(next)
    setCorrection(undefined)
    setTarget('')
    clearPreview()
    setNotice(undefined)
  }

  const updateAfterCommit = () => {
    setGeneration((value) => value + 1)
    onChanged()
  }

  const apply = () => {
    if (!(preview && canApplyAccountPreview(preview.draft, preview.data, revision))) {
      return
    }
    const token = preview.data.token
    if (!token) {
      return
    }
    void run(async () => {
      // A token is single-use. Keep the draft available if the server rejects it.
      setPreview(undefined)
      const client = await partyClient()
      await client['Parties.ApplyAccounts']({ token })
      if (preview.draft.action === 'link' && preview.draft.urls) {
        setPaste('')
      }
      setSection('linked')
      setCorrection(undefined)
      setTarget('')
      setDraft(undefined)
      setNotice('partyAccounts.accountChanged')
      updateAfterCommit()
    })
  }

  const resolve: NonNullable<Parameters<typeof PartyAccountsSources>[0]['onResolve']> = (
    action,
    rows
  ) => {
    void run(async () => {
      const client = await partyClient()
      const result = await client['Parties.ResolveSources']({ partyId, action, rows })
      setReviewResult(result)
      updateAfterCommit()
    })
  }

  const renderProfile = (profile: Profile) => (
    <span className="grid min-w-0 gap-1">
      <span className="party-break font-medium text-sm">
        {profile.site && profile.account ? (
          t('partyAccounts.accountLabel', {
            site: partySite(profile.site),
            account: profile.account
          })
        ) : (
          <bdi dir="ltr">{profile.url}</bdi>
        )}
      </span>
      {!isLiveProfile(profile) && <strong>{t('partyAccounts.former')}</strong>}
      {profile.site && profile.account && (
        <span className="party-break party-muted">
          <bdi dir="ltr">{profile.url}</bdi>
        </span>
      )}
      {profile.site && (
        <span className="party-row party-muted">
          <span>
            {t('parties.localMedia')} · {profile.files}
          </span>
          <span>
            {t('parties.mapped')} · {profile.posts}
          </span>
        </span>
      )}
      {profile.owner && (
        <span className="text-sm">
          {profile.owner.id === partyId ? (
            <span className="party-muted">
              {name ? t('partyAccounts.heldBy', { name }) : t('partyAccounts.thisParty')}
            </span>
          ) : (
            <Link
              className="party-break underline underline-offset-4"
              onClick={() => onOpenChange(false)}
              params={{ partyId: profile.owner.id }}
              to="/parties/$partyId"
            >
              {t('partyAccounts.heldBy', { name: profile.owner.name })}
            </Link>
          )}
        </span>
      )}
    </span>
  )
  const readMessage = (query: { error?: string; loading: boolean; retry: () => void }) => (
    <>
      {query.loading && (
        <p className="text-muted-foreground text-sm" role="status">
          {t('partyAccounts.loading')}
        </p>
      )}
      {query.error && (
        <div className="party-notice" role="alert">
          {t('partyAccounts.readFailed')}
          <Button onClick={query.retry} size="sm" variant="outline">
            {t('partyAccounts.retry')}
          </Button>
        </div>
      )}
    </>
  )
  const linkedRows = linked.data?.rows ?? []
  let seen = HashSet.empty<string>()
  let recycled = HashSet.empty<string>()
  // A former account cannot be linked by its address. Its row is in the linked list, where it can be restored.
  const savedRows = (saved.data?.rows ?? []).filter(isLiveProfile)
  for (const profile of savedRows) {
    if (HashSet.has(seen, profile.url)) {
      recycled = HashSet.add(recycled, profile.url)
    }
    seen = HashSet.add(seen, profile.url)
  }
  const joinTargets = linkedRows.filter(
    (row) =>
      isLiveProfile(row) &&
      row.accountId &&
      row.accountId !== correction?.accountId &&
      row.site === correction?.profile.site &&
      row.owner?.id === partyId
  )
  const blocked = preview && !canApplyAccountPreview(preview.draft, preview.data, revision)
  const excludedPreviewRows =
    preview?.draft.action === 'link'
      ? preview.data.rows.filter(
          (row) =>
            row.state === 'invalid' ||
            row.state === 'ambiguous' ||
            (row.owner !== null && row.owner.id !== partyId)
        )
      : []
  const allLinked =
    preview?.draft.action === 'link' &&
    preview.data.revision >= revision &&
    preview.data.rows.length > 0 &&
    excludedPreviewRows.length === 0 &&
    preview.data.rows.every((row) => row.owner?.id === partyId || row.state === 'duplicate')

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!pending.current) {
          onOpenChange(next)
        }
      }}
      open={open}
    >
      <PartyDialogContent
        className="party-accounts-dialog"
        initialFocus={prefill ? addressField : true}
      >
        <DialogHeader>
          <DialogTitle ref={dialogTitle} tabIndex={-1}>
            {t('partyAccounts.title')}
            {name && (
              <>
                {' · '}
                <bdi>{name}</bdi>
              </>
            )}
          </DialogTitle>
          <DialogDescription>{t('partyAccounts.description')}</DialogDescription>
        </DialogHeader>
        <nav aria-label={t('partyAccounts.sections')} className="party-segments">
          {(
            [
              ['linked', 'partyAccounts.linked'],
              ['link', 'partyAccounts.link'],
              ['review', 'partyAccounts.review']
            ] as const
          ).map(([id, label]) => (
            <Button
              aria-pressed={section === id}
              disabled={busy}
              key={id}
              onClick={() => chooseSection(id)}
              size="sm"
              variant={section === id ? 'secondary' : 'ghost'}
            >
              {t(label)}
            </Button>
          ))}
        </nav>
        <div aria-busy={busy} className="party-account-blocks party-break">
          {notice && (
            <p className="party-notice" role="status">
              {t(notice)}
            </p>
          )}
          {error && (
            <p className="party-notice" role="alert">
              {t(error)}
            </p>
          )}
          {membership.error && readMessage(membership)}
          {!!membership.data?.party.gaps.length && (
            <p className="text-muted-foreground text-sm">{t('partyAccounts.gaps')}</p>
          )}

          {!draft && section === 'linked' && !correction && (
            <>
              {readMessage(linked)}
              <PartyMapAccounts
                disabled={busy || !(linkedRows.some(isLiveProfile) || linked.data?.next)}
                fallback={dialogTitle}
                partyId={partyId}
              />
              {linkedRows.length === 0 && !linked.loading && !linked.error && (
                <p className="text-muted-foreground text-sm">{t('partyAccounts.noLinked')}</p>
              )}
              {linkedRows.length > 0 && (
                <ul className="party-account-list">
                  {linkedRows.map((profile) => {
                    const id = profile.accountId
                    return (
                      <li className="space-y-4" key={id ?? profile.url}>
                        {renderProfile(profile)}
                        <div className="party-account-actions">
                          {isLiveProfile(profile) && (
                            <Button
                              disabled={busy}
                              onClick={() => {
                                onOpenChange(false)
                                openPartyProfile(profile.url)
                              }}
                              size="sm"
                              variant="ghost"
                            >
                              {t('partyAccounts.openProfile')}
                            </Button>
                          )}
                          {id && (
                            <>
                              <Button
                                disabled={busy}
                                onClick={() =>
                                  askPreview({
                                    partyId,
                                    accountId: id,
                                    action: isLiveProfile(profile) ? 'retire' : 'restore'
                                  })
                                }
                                size="sm"
                                variant="outline"
                              >
                                {t(
                                  isLiveProfile(profile)
                                    ? 'partyAccounts.retire'
                                    : 'partyAccounts.restore'
                                )}
                              </Button>
                              {isLiveProfile(profile) && (
                                <>
                                  <Button
                                    disabled={busy}
                                    onClick={() => {
                                      clearPreview()
                                      setCorrection({ action: 'join', profile, accountId: id })
                                    }}
                                    size="sm"
                                    variant="ghost"
                                  >
                                    {t('partyAccounts.join')}
                                  </Button>
                                  <Button
                                    disabled={busy}
                                    onClick={() => {
                                      clearPreview()
                                      setCorrection({ action: 'split', profile, accountId: id })
                                    }}
                                    size="sm"
                                    variant="ghost"
                                  >
                                    {t('partyAccounts.split')}
                                  </Button>
                                </>
                              )}
                              <Button
                                disabled={busy}
                                onClick={() =>
                                  askPreview({ partyId, action: 'unlink', accountId: id })
                                }
                                size="sm"
                                variant="outline"
                              >
                                {t('partyAccounts.unlink')}
                              </Button>
                            </>
                          )}
                        </div>
                        {id && isLiveProfile(profile) && folders && (
                          <PartyFolder
                            account={{
                              id,
                              label: t('partyAccounts.accountLabel', {
                                site: partySite(profile.site),
                                account: profile.account
                              })
                            }}
                            disabled={busy}
                            folders={folders}
                            onChanged={onFolderChanged}
                            partyId={partyId}
                          />
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
              {(linked.data?.next || membership.data?.party.undoId) && (
                <div className="party-row">
                  {linked.data?.next && (
                    <Button
                      disabled={busy || linked.loading}
                      onClick={linked.more}
                      size="sm"
                      variant="outline"
                    >
                      {t('partyAccounts.moreProfiles')}
                    </Button>
                  )}
                  {membership.data?.party.undoId && (
                    <Button
                      aria-describedby={undoText}
                      disabled={busy}
                      onClick={() => {
                        const undoId = membership.data?.party.undoId
                        if (undoId) {
                          askPreview({ partyId, action: 'undo', undoId })
                        }
                      }}
                      size="sm"
                      variant="outline"
                    >
                      {t('partyAccounts.undo')}
                    </Button>
                  )}
                  {/* A later link of the same address cannot be undone here, so name the change. */}
                  {membership.data?.party.undoes && (
                    <span className="party-muted" id={undoText}>
                      {`${t(actionLabels[membership.data.party.undoes.action])} · ${t(
                        'partyAccounts.accountLabel',
                        {
                          account: membership.data.party.undoes.account,
                          site: partySite(membership.data.party.undoes.site)
                        }
                      )}`}
                    </span>
                  )}
                </div>
              )}
            </>
          )}

          {!draft && section === 'linked' && correction && (
            <section className="party-account-blocks">
              <Button
                disabled={busy}
                onClick={() => chooseSection('linked')}
                size="sm"
                variant="outline"
              >
                {t('partyAccounts.backToLinked')}
              </Button>
              <h3 className="font-medium">
                {t(correction.action === 'join' ? 'partyAccounts.join' : 'partyAccounts.split')}
              </h3>
              {renderProfile(correction.profile)}
              {correction.action === 'join' ? (
                <>
                  <p className="text-muted-foreground text-sm">{t('partyAccounts.joinHelp')}</p>
                  <label className="grid gap-2 font-medium text-sm">
                    {t('partyAccounts.joinTarget')}
                    <select
                      className="min-w-0 max-w-full"
                      disabled={busy}
                      onChange={(event) => {
                        setTarget(event.target.value)
                        clearPreview()
                      }}
                      value={target}
                    >
                      <option value="">{t('partyAccounts.chooseProfile')}</option>
                      {joinTargets.map((row) => (
                        <option key={row.accountId} value={row.accountId ?? ''}>
                          {row.account}
                        </option>
                      ))}
                    </select>
                  </label>
                  {linked.data?.next && (
                    <Button
                      disabled={busy || linked.loading}
                      onClick={linked.more}
                      size="sm"
                      variant="outline"
                    >
                      {t('partyAccounts.moreProfiles')}
                    </Button>
                  )}
                  <Button
                    disabled={busy || !joinTargets.some((row) => row.accountId === target)}
                    onClick={() =>
                      askPreview({
                        partyId,
                        action: 'join',
                        accountId: correction.accountId,
                        targetId: target
                      })
                    }
                    size="sm"
                  >
                    {t('partyAccounts.previewJoin')}
                  </Button>
                </>
              ) : (
                <PartyAccountsSources
                  accountId={correction.accountId}
                  busy={busy}
                  key={correction.accountId}
                  onSplit={(observationIds) =>
                    askPreview({
                      partyId,
                      action: 'split',
                      accountId: correction.accountId,
                      observationIds
                    })
                  }
                  partyId={partyId}
                  revision={revision}
                />
              )}
            </section>
          )}

          {!draft && section === 'link' && (
            <section className="party-account-blocks">
              <div className="space-y-2">
                <label className="font-medium text-sm" htmlFor={pasteId}>
                  {t('partyAccounts.paste')}
                </label>
                <Textarea
                  aria-describedby={`${pasteId}-help`}
                  dir="ltr"
                  disabled={busy}
                  id={pasteId}
                  onChange={(event) => changePaste(event.target.value)}
                  ref={addressField}
                  rows={3}
                  value={paste}
                />
                <p className="party-muted" id={`${pasteId}-help`}>
                  {t('partyAccounts.pasteHelp')}
                </p>
              </div>
              {urls.length > 0 && !validUrls && (
                <p className="party-notice" role="alert">
                  {t('partyAccounts.invalidDraft')}
                </p>
              )}
              <Button
                disabled={busy || !validUrls}
                onClick={() => askPreview({ partyId, action: 'link', urls })}
                size="sm"
              >
                {t('partyAccounts.previewLink')}
              </Button>
              <div className="space-y-2 border-[var(--party-line)] border-t pt-5">
                <label className="font-medium text-sm" htmlFor={searchId}>
                  {t('partyAccounts.savedProfiles')}
                </label>
                <Input
                  disabled={busy}
                  id={searchId}
                  maxLength={256}
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={applySearch}
                  placeholder={t('partyAccounts.search')}
                  type="search"
                  value={search}
                />
                {readMessage(saved)}
                {savedRows.length > 0 ? (
                  <ul className="party-account-list">
                    {savedRows.map((profile) => {
                      const repeated = HashSet.has(recycled, profile.url)
                      const chosen = !repeated && HashSet.has(selectedProfileUrls, profile.url)
                      // A held profile cannot be chosen, and its row links to the holder.
                      const Choice = profile.owner ? 'div' : 'label'
                      return (
                        <li key={profile.accountId ?? profile.url}>
                          <Choice className="party-account-choice">
                            <input
                              aria-label={t('partyAccounts.selectProfile', {
                                account: profile.account,
                                site: partySite(profile.site)
                              })}
                              checked={chosen}
                              className="mt-0.5"
                              disabled={
                                busy ||
                                repeated ||
                                profile.owner !== null ||
                                (!chosen && urls.length >= partyAccountBatchLimit) ||
                                profile.state === 'invalid' ||
                                profile.state === 'ambiguous'
                              }
                              onChange={() => toggleSavedProfile(profile)}
                              type="checkbox"
                            />
                            {renderProfile(profile)}
                          </Choice>
                          {profile.accountId &&
                            profile.owner?.id !== partyId &&
                            (profile.owner || repeated) && (
                              <Button
                                disabled={busy}
                                onClick={() => {
                                  if (profile.accountId) {
                                    askPreview({
                                      partyId,
                                      action: profile.owner ? 'transfer' : 'link',
                                      accountId: profile.accountId
                                    })
                                  }
                                }}
                                size="sm"
                                variant="outline"
                              >
                                {t(
                                  profile.owner
                                    ? 'partyAccounts.previewTransfer'
                                    : 'partyAccounts.previewLink'
                                )}
                              </Button>
                            )}
                        </li>
                      )
                    })}
                  </ul>
                ) : (
                  !(saved.loading || saved.error || saved.data?.next) && (
                    <p className="text-muted-foreground text-sm">{t('partyAccounts.noSaved')}</p>
                  )
                )}
                {saved.data?.next && (
                  <Button
                    disabled={busy || saved.loading}
                    onClick={saved.more}
                    size="sm"
                    variant="outline"
                  >
                    {t('partyAccounts.moreProfiles')}
                  </Button>
                )}
              </div>
            </section>
          )}

          {section === 'review' && (membership.data || membership.error) && (
            <PartyAccountsSources
              busy={busy}
              counts={membership.data?.party}
              key={generation}
              onResolve={resolve}
              onSaving={hold}
              partyId={partyId}
              result={reviewResult}
              revision={revision}
            />
          )}

          {preview ? (
            <section aria-label={t('partyAccounts.preview')} className="party-account-blocks">
              <h3 className="font-semibold text-sm" ref={previewTitle} tabIndex={-1}>
                {t('partyAccounts.preview')}
              </h3>
              <dl className="party-metrics">
                <div>
                  <dt>{t('partyAccounts.changes')}</dt>
                  <dd>{preview.data.changes}</dd>
                </div>
                <div>
                  <dt>{t('parties.localMedia')}</dt>
                  <dd>{preview.data.files}</dd>
                </div>
                <div>
                  <dt>{t('parties.mapped')}</dt>
                  <dd>{preview.data.posts}</dd>
                </div>
                <div>
                  <dt>{t('partyAccounts.uncertain')}</dt>
                  <dd>{preview.data.uncertain}</dd>
                </div>
              </dl>
              {preview.data.rows.length > 0 && (
                <ul className="party-account-list">
                  {preview.data.rows.map((profile, index) => (
                    <li className="space-y-1" key={preview.draft.urls?.[index] ?? profile.url}>
                      {renderProfile(profile)}
                      {preview.draft.action === 'join' &&
                        profile.accountId === preview.draft.targetId && (
                          <p className="font-medium text-sm">{t('partyAccounts.joinTarget')}</p>
                        )}
                      {(!profile.owner || profile.state !== 'claimed') && (
                        <p className="party-muted">{t(profileStates[profile.state])}</p>
                      )}
                      {excludedPreviewRows.includes(profile) && (
                        <div className="party-row">
                          <Button
                            disabled={busy}
                            onClick={() => removePastedProfile(profile.url)}
                            size="sm"
                            variant="ghost"
                          >
                            {t('partyAccounts.removeInput')}
                          </Button>
                          {profile.owner && profile.owner.id !== partyId && profile.accountId && (
                            <Button
                              disabled={busy}
                              onClick={() => {
                                if (profile.accountId) {
                                  askPreview({
                                    partyId,
                                    action: 'transfer',
                                    accountId: profile.accountId
                                  })
                                }
                              }}
                              size="sm"
                              variant="outline"
                            >
                              {t('partyAccounts.previewTransfer')}
                            </Button>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {preview.data.changes > 0 && <AccountImpact name={name} preview={preview} />}
              {blocked && (
                <p className="text-muted-foreground text-sm" role="status">
                  {t(
                    allLinked
                      ? 'partyAccounts.allLinked'
                      : preview.data.revision >= revision
                        ? 'partyAccounts.previewBlocked'
                        : 'partyAccounts.refreshPreview'
                  )}
                </p>
              )}
              <div className="party-actions">
                <Button disabled={busy} onClick={clearPreview} variant="outline">
                  {t('partyAccounts.cancelPreview')}
                </Button>
                {preview.data.revision < revision && (
                  <Button
                    disabled={busy}
                    onClick={() => askPreview(preview.draft)}
                    variant="outline"
                  >
                    {t('partyAccounts.previewAgain')}
                  </Button>
                )}
                {allLinked ? (
                  <Button
                    disabled={busy}
                    onClick={() => {
                      chooseSection('linked')
                      dialogTitle.current?.focus()
                    }}
                  >
                    {t('partyAccounts.backToLinked')}
                  </Button>
                ) : (
                  <Button
                    disabled={busy || Boolean(blocked)}
                    onClick={apply}
                    variant={preview.draft.action === 'unlink' ? 'destructive' : 'default'}
                  >
                    {t(actionLabels[preview.draft.action])}
                  </Button>
                )}
              </div>
            </section>
          ) : (
            draft &&
            error && (
              <div className="party-actions">
                <Button disabled={busy} onClick={clearPreview} variant="outline">
                  {t('partyAccounts.cancelPreview')}
                </Button>
                <Button disabled={busy} onClick={() => askPreview(draft)} variant="outline">
                  {t('partyAccounts.previewAgain')}
                </Button>
              </div>
            )
          )}
          {busy && (
            <p className="party-notice" role="status">
              {t('partyAccounts.working')}
            </p>
          )}
        </div>
      </PartyDialogContent>
    </Dialog>
  )
}

function AccountImpact({ name, preview: { draft, data } }: { name?: string; preview: Preview }) {
  const { t } = useTranslation()
  const previous = data.rows[0]?.owner
  const incoming =
    draft.action === 'link' || draft.action === 'transfer' || data.gained + data.existing > 0
  const outgoing =
    draft.action === 'unlink' ||
    draft.action === 'transfer' ||
    data.lost + data.retainedByAccount + data.retainedByAppearance > 0
  return (
    <div className="party-account-impact text-sm">
      <div>
        <h4>{t('parties.whatChanges')}</h4>
        <p>
          {draft.action === 'transfer' && previous && name
            ? t('partyAccounts.transferOwners', { previous: previous.name, next: name })
            : t(`partyAccounts.effect_${draft.action}`)}
        </p>
        {incoming && <p>{t('partyAccounts.newFiles', { gained: data.gained })}</p>}
        {outgoing && <p>{t('partyAccounts.lostFiles', { lost: data.lost })}</p>}
      </div>
      {(incoming || outgoing || draft.action === 'join' || draft.action === 'split') && (
        <div>
          <h4>{t('parties.whatStays')}</h4>
          {draft.action === 'join' && <p>{t('partyAccounts.joinStays')}</p>}
          {draft.action === 'split' && <p>{t('partyAccounts.splitStays')}</p>}
          {outgoing && <p>{t('partyAccounts.answersStay')}</p>}
          {incoming && <p>{t('partyAccounts.existingFiles', { existing: data.existing })}</p>}
          {outgoing && (
            <>
              <p>{t('partyAccounts.keptSources', { source: data.retainedByAccount })}</p>
              <p>{t('partyAccounts.keptAppearances', { appearance: data.retainedByAppearance })}</p>
            </>
          )}
        </div>
      )}
    </div>
  )
}
