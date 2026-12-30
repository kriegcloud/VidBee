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
import { ChevronRight } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  AccountDraft,
  AccountPreview,
  CorrectionResult,
  Page,
  PartyWebsite,
  Profile,
  Request
} from '../../../../shared/Parties.model'
import type { PartyFolders } from '../../../../shared/PartyFolders.model'
import { partyClient } from '../../runtime/PartyClient.entry'
import {
  accountDraftUrls,
  accountPreviewToken,
  canPreviewAccountUrls,
  isLiveProfile,
  isRefusedProfile,
  type PastedAddresses,
  partyAccountBatchLimit,
  savedWebsiteKey,
  sortPastedAddresses
} from './PartyAccounts.model'
import { PartyAccountsRename, PartyAccountsSelected } from './PartyAccountsSelected'
import { PartyAccountsSources } from './PartyAccountsSources'
import { PartyConnections } from './PartyConnections'
import { PartyDiscovery } from './PartyDiscovery'
import { PartyAccountGap } from './PartyGaps'
import { openPartyProfile } from './PartyLauncher'
import { PartyMapAccounts } from './PartyMapAccounts'
import { failureCode, usePartyPages, usePartyQuery, usePartySearchField } from './PartyQueries'
import { partyProfileLinks } from './PartyShortcuts.model'
import { PartyDialogContent, partySite } from './PartyUI'
import { PartyWebsiteList } from './PartyWebsites'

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
  onChanged: (revision?: number) => void
  revision: number
  /** The section shown first. A pasted link always starts at its own section. */
  initialSection?: Section
}

type Section = 'linked' | 'link' | 'discover' | 'connections' | 'review'
interface Correction {
  action: 'join' | 'split'
  profile: Profile
  accountId: string
}
interface PreviewRequest {
  draft: AccountDraft
  review?: Request<'PreviewReview'>
  /** Everything that was in the address box. Only its accounts are part of the draft. */
  pasted?: PastedAddresses
}
interface Preview extends PreviewRequest {
  /** Absent when only websites were pasted. They need no preview of the library. */
  data?: AccountPreview
  /** The keys of all websites that the party had, when websites were pasted. */
  saved?: HashSet.HashSet<string>
}

const actionLabels = {
  link: 'partyAccounts.applyLink',
  retire: 'partyAccounts.retire',
  restore: 'partyAccounts.restore',
  transfer: 'partyAccounts.applyTransfer',
  unlink: 'partyAccountActions.removeConfirm',
  join: 'partyAccounts.applyJoin',
  split: 'partyAccounts.applySplit',
  undo: 'partyAccounts.applyUndo'
} as const

type Landing = Pick<Profile, 'accountId' | 'account' | 'site' | 'standing'>

/** The rows to show after a change. A new link gets its account ID only when it is saved. */
const landingRows = (draft: AccountDraft, rows: readonly Profile[]): readonly Landing[] => {
  switch (draft.action) {
    case 'unlink':
      return []
    case 'link':
      return rows.filter(({ state }) => state === 'unclaimed')
    case 'join':
      return rows.filter(({ accountId }) => accountId === draft.targetId)
    default:
      return rows
  }
}
const isLanding = (row: Profile, landing: readonly Landing[]) =>
  landing.some((sought) =>
    sought.accountId
      ? sought.accountId === row.accountId
      : sought.site === row.site &&
        sought.standing === row.standing &&
        sought.account.toLowerCase() === row.account.toLowerCase()
  )

const profileStates = {
  unclaimed: 'partyAccounts.unclaimed',
  claimed: 'partyAccounts.claimed',
  ambiguous: 'partyAccounts.ambiguous',
  invalid: 'partyAccounts.invalid',
  duplicate: 'partyAccounts.duplicate'
} as const

/** Every saved website of a party, also those that the list on screen has not loaded yet. */
const savedWebsiteKeys = async (partyId: string): Promise<HashSet.HashSet<string>> => {
  const client = await partyClient()
  let keys = HashSet.empty<string>()
  let cursor: string | null = null
  do {
    // A library that changes in between refuses the cursor.
    const page: Page<PartyWebsite> = await client['Parties.Websites']({
      partyId,
      limit: 100,
      ...(cursor ? { cursor } : {})
    })
    keys = HashSet.union(
      keys,
      HashSet.fromIterable(page.rows.map(({ url }) => savedWebsiteKey(url)))
    )
    cursor = page.next
  } while (cursor !== null)
  return keys
}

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
  const [selected, setSelected] = useState<Profile & { accountId: string }>()
  // The rows that the list goes to, however many pages it has to load. `saved` marks them as just changed.
  const [landing, setLanding] = useState<{ rows: readonly Landing[]; saved: boolean }>()
  const seeking = useRef(false)
  const list = useRef<HTMLUListElement>(null)
  const [preview, setPreview] = useState<Preview>()
  const dialogTitle = useRef<HTMLHeadingElement>(null)
  const previewTitle = useRef<HTMLHeadingElement>(null)
  const correctionTitle = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (correction) {
      correctionTitle.current?.focus()
    }
  }, [correction])
  useEffect(() => {
    if (preview) {
      previewTitle.current?.focus()
    }
  }, [preview])
  const [request, setRequest] = useState<PreviewRequest>()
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
  // A list that read long pages keeps them. With short ones, its next refresh would drop the row it went to.
  const pageSize = useRef({ scope, limit: 25 })
  const linked = usePartyPages(scope, revision, async (cursor) => {
    const client = await partyClient()
    if (pageSize.current.scope !== scope) {
      pageSize.current = { scope, limit: 25 }
    }
    if (seeking.current) {
      pageSize.current.limit = 100
    }
    return client['Parties.Profiles']({
      partyId,
      limit: pageSize.current.limit,
      ...(cursor ? { cursor } : {})
    })
  })
  const listShown = section === 'linked' && !(busy || request || correction || selected)
  useEffect(() => {
    if (
      !(seeking.current && landing && listShown && linked.data) ||
      linked.loading ||
      linked.error
    ) {
      return
    }
    const row = linked.data.rows.find((entry) => isLanding(entry, landing.rows))
    if (!row && linked.data.next) {
      linked.more()
      return
    }
    seeking.current = false
    const button = Array.from(list.current?.querySelectorAll('button') ?? []).find(
      (node) => node.dataset.account === row?.accountId
    )
    button?.scrollIntoView({ block: 'nearest' })
    button?.focus()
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
  // Its rows stay while they are read again, because each one can hold an open form and the focus.
  const websites = usePartyPages(partyId, revision, async (cursor) => {
    const client = await partyClient()
    return client['Parties.Websites']({ partyId, limit: 100, ...(cursor ? { cursor } : {}) })
  })
  const membership = usePartyQuery(scope, revision, async () => {
    const client = await partyClient()
    return { party: await client['Parties.Get']({ partyId }) }
  })
  // A late account row can move Rename or Remove out from under the pointer.
  // Wait only on opening. Later reads must keep website drafts and their focus.
  const [showWebsites, setShowWebsites] = useState(false)
  useEffect(() => {
    if (!(linked.loading || membership.loading)) {
      setShowWebsites(true)
    }
  }, [linked.loading, membership.loading])
  const urls = accountDraftUrls(paste)
  const validUrls = canPreviewAccountUrls(urls)
  const pasted = sortPastedAddresses(urls)
  const selectedProfileUrls = HashSet.fromIterable(pasted.accounts.map(({ url }) => url))

  const describeError = (reason: unknown) => {
    switch (failureCode(reason)) {
      case 'collecting':
        return 'partyDiscovery.sourceBusy'
      case 'claimed':
      case 'staleCursor':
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
  /** Tells whether the work was done. A failure is shown in the dialog. */
  const run = async (work: () => Promise<void>, outdated?: string): Promise<boolean> => {
    if (pending.current) {
      return false
    }
    hold(true)
    setError(undefined)
    setNotice(undefined)
    try {
      await work()
      return true
    } catch (reason) {
      if (failureCode(reason) !== 'cancelled') {
        const problem = describeError(reason)
        setError(problem === 'partyAccounts.refreshPreview' ? (outdated ?? problem) : problem)
      }
      return false
    } finally {
      hold(false)
    }
  }

  const askPreview = (draft: AccountDraft, addresses?: PastedAddresses) => {
    void run(async () => {
      const next = { draft, pasted: addresses }
      setRequest(next)
      setPreview(undefined)
      const saved = addresses?.websites.length ? await savedWebsiteKeys(partyId) : undefined
      if (addresses?.accounts.length === 0) {
        setPreview({ ...next, saved })
        return
      }
      const client = await partyClient()
      setPreview({ ...next, data: await client['Parties.PreviewAccounts'](draft), saved })
    })
  }

  const askReview = (review: Request<'PreviewReview'>) => {
    void run(async () => {
      const action =
        review.action === 'accept' || review.action === 'separate' ? 'link' : review.action
      const next: PreviewRequest = { draft: { partyId, action }, review }
      setRequest(next)
      setPreview(undefined)
      const client = await partyClient()
      setPreview({ ...next, data: await client['Parties.PreviewReview'](review) })
    })
  }

  const retryPreview = ({ review, draft, pasted }: PreviewRequest) =>
    review ? askReview(review) : askPreview(draft, pasted)

  const clearPreview = () => {
    setRequest(undefined)
    setPreview(undefined)
    setError(undefined)
  }

  const changePaste = (text: string) => {
    setPaste(text)
    clearPreview()
  }

  const toggleSavedProfile = (profile: Profile) => {
    if (HashSet.has(selectedProfileUrls, profile.url)) {
      const inputs = HashSet.fromIterable(
        pasted.accounts.filter(({ url }) => url === profile.url).map(({ input }) => input)
      )
      changePaste(urls.filter((input) => !HashSet.has(inputs, input)).join('\n'))
    } else {
      changePaste([...urls, profile.url].join('\n'))
    }
  }

  const chooseSection = (next: Section) => {
    setSection(next)
    setCorrection(undefined)
    setSelected(undefined)
    clearPreview()
    setNotice(undefined)
  }

  const updateAfterCommit = (committedRevision?: number) => {
    setGeneration((value) => value + 1)
    websites.retry()
    onChanged(committedRevision)
  }

  const goTo = (rows: readonly Landing[], saved: boolean) => {
    seeking.current = rows.length > 0
    setLanding({ rows, saved })
  }

  const changeUpdates = (accountId: string, stopped: boolean) =>
    run(async () => {
      const client = await partyClient()
      const result = await client['Parties.SetAccountUpdates']({ partyId, accountId, stopped })
      updateAfterCommit(result.revision)
      setNotice(
        t(stopped ? 'partyAccountActions.stoppedNotice' : 'partyAccountActions.resumedNotice')
      )
    }, 'partyAccountActions.changed')

  const token = accountPreviewToken(preview?.data, revision)
  const isStale = !!preview?.data && preview.data.revision < revision
  const isLink = preview?.draft.action === 'link'
  const isRefused = (row?: Profile) => isLink && !!row && isRefusedProfile(row, partyId)
  const savedWebsites = preview?.saved ?? HashSet.empty<string>()
  const newWebsites = (preview?.pasted?.websites ?? []).filter(
    ({ key }) => !HashSet.has(savedWebsites, key)
  )
  const canSave = !isStale && (token !== null || newWebsites.length > 0)
  const refused =
    (preview?.data?.rows.filter(isRefused).length ?? 0) + (preview?.pasted?.problems.length ?? 0)
  const allSaved = isLink && !(isStale || canSave) && refused === 0
  const previewHeading = t(
    preview?.pasted ? 'partyAccounts.previewPasted' : 'partyAccounts.preview'
  )

  const apply = () => {
    if (!(preview && canSave)) {
      return
    }
    const { data, pasted: addresses } = preview
    void run(async () => {
      // A token is single-use. Keep the draft available if the server rejects it.
      setPreview(undefined)
      const client = await partyClient()
      if (token) {
        // Before the websites, because saving those makes the token stale.
        const result = await client['Parties.ApplyAccounts']({ token })
        if (!preview.review) {
          goTo(landingRows(preview.draft, data?.rows ?? []), true)
        }
        updateAfterCommit(result.revision)
      }
      setRequest(undefined)
      if (!addresses) {
        if (!preview.review) {
          setSection('linked')
        }
        setCorrection(undefined)
        // A retired or restored account is still the one in view.
        if (preview.draft.action !== 'retire' && preview.draft.action !== 'restore') {
          setSelected(undefined)
        }
        if (preview.draft.action === 'unlink') {
          dialogTitle.current?.focus()
        }
        setNotice(t('partyAccounts.accountChanged'))
        return
      }
      const kept = [
        // The preview has one row for each address of its draft, in the same order.
        ...addresses.accounts.filter((_, index) => isRefused(data?.rows[index])),
        ...addresses.problems
      ].map(({ input }) => input)
      let saved = token ? (data?.changes ?? 0) : 0
      if (newWebsites.length > 0) {
        // If this fails, the box holds everything that is not saved yet, and the notice says what is.
        setPaste([...kept, ...newWebsites.map(({ input }) => input)].join('\n'))
        if (token) {
          setNotice(t('partyAccounts.accountChanged'))
        }
        // Another window can have saved one since the preview, so the library does the counting.
        const { added } = await client['Parties.AddWebsites']({
          partyId,
          urls: newWebsites.map(({ url }) => url)
        })
        saved += added.length
        updateAfterCommit()
      }
      setPaste(kept.join('\n'))
      if (kept.length > 0) {
        setNotice(t('partyAccounts.linksPartlySaved', { saved, kept: kept.length }))
        return
      }
      setSection('linked')
      setNotice(saved > 0 ? t('partyAccounts.linksSaved', { saved }) : t('partyAccounts.allSaved'))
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

  const renderCounts = (profile: Profile) => (
    <span className="party-row party-muted">
      <span>
        {t('parties.localMedia')} · {profile.files}
      </span>
      <span>
        {t('parties.mapped')} · {profile.posts}
      </span>
    </span>
  )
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
      {profile.site && renderCounts(profile)}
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
  const mapGaps = (membership.data?.party.gaps ?? []).filter(({ cause }) => cause === 'map')
  // The list loads in pages. An unfinished account shows at its end until its own row is there.
  const laterGaps = linked.data?.next
    ? mapGaps.filter((gap) => !linkedRows.some(({ accountId }) => accountId === gap.accountId))
    : []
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
          <DialogDescription>{t('partyAccounts.help')}</DialogDescription>
        </DialogHeader>
        <nav aria-label={t('partyAccounts.sections')} className="party-segments">
          {(
            [
              ['linked', 'partyAccounts.linked'],
              ['discover', 'partyDiscovery.title'],
              ['connections', 'partyDiscovery.graph'],
              ['review', 'partyAccounts.review']
            ] as const
          ).map(([id, label]) => (
            <Button
              aria-pressed={section === id || (id === 'linked' && section === 'link')}
              disabled={busy}
              key={id}
              onClick={() => chooseSection(id)}
              size="sm"
              variant={
                section === id || (id === 'linked' && section === 'link') ? 'secondary' : 'ghost'
              }
            >
              {t(label)}
            </Button>
          ))}
        </nav>
        <div aria-busy={busy} className="party-account-blocks party-break">
          {notice && (
            <p className="party-notice" role="status">
              {notice}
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

          {!request && section === 'linked' && !correction && !selected && (
            <>
              <Button disabled={busy} onClick={() => chooseSection('link')} size="sm">
                {t('partyAccountActions.linkAccount')}
              </Button>
              {/* A background read must not insert a loading line above the controls. */}
              {(!linked.data || linked.error) && readMessage(linked)}
              <PartyMapAccounts
                disabled={
                  busy ||
                  !(
                    linkedRows.some(
                      (row) => isLiveProfile(row) && row.site !== 'discord' && row.site !== 'github'
                    ) || linked.data?.next
                  )
                }
                partyId={partyId}
              />
              {linked.data && linkedRows.length === 0 && !linked.error && (
                <p className="text-muted-foreground text-sm">{t('partyAccounts.noLinked')}</p>
              )}
              {linkedRows.length > 0 && (
                <ul aria-busy={linked.loading} className="party-account-list" ref={list}>
                  {linkedRows.map((profile) => {
                    const id = profile.accountId
                    const gap = mapGaps.find(({ accountId }) => accountId === id)
                    return (
                      <li className="space-y-2" key={id ?? profile.url}>
                        <button
                          aria-current={
                            (landing?.saved && isLanding(profile, landing.rows)) || undefined
                          }
                          className="party-account-row"
                          data-account={id}
                          disabled={busy || !id}
                          onClick={() => {
                            if (id) {
                              setNotice(undefined)
                              setError(undefined)
                              setSelected({ ...profile, accountId: id })
                            }
                          }}
                          type="button"
                        >
                          <span className="grid min-w-0 gap-1">
                            <span className="party-break font-medium text-sm">
                              {t('partyAccounts.accountLabel', {
                                site: partySite(profile.site),
                                account: profile.account
                              })}
                            </span>
                            {!isLiveProfile(profile) && (
                              <strong>{t('partyAccounts.former')}</strong>
                            )}
                            {profile.updatesStopped && (
                              <strong>{t('partyAccountActions.updatesStopped')}</strong>
                            )}
                            {renderCounts(profile)}
                          </span>
                          <ChevronRight aria-hidden="true" size={16} />
                        </button>
                        {gap && <PartyAccountGap disabled={busy} gap={gap} partyId={partyId} />}
                      </li>
                    )
                  })}
                  {laterGaps.map((gap) => (
                    <li key={gap.accountId}>
                      <PartyAccountGap disabled={busy} gap={gap} partyId={partyId} />
                    </li>
                  ))}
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
              {websites.error && readMessage(websites)}
              {showWebsites && (
                <PartyWebsiteList
                  busy={busy}
                  change={(save, text) =>
                    run(async () => {
                      await save(await partyClient())
                      setNotice(text)
                      updateAfterCommit()
                    })
                  }
                  websites={websites}
                />
              )}
            </>
          )}

          {!request && section === 'linked' && selected && !correction && (
            <PartyAccountsSelected
              busy={busy}
              folders={folders}
              gap={mapGaps.find(({ accountId }) => accountId === selected.accountId)}
              onBack={() => {
                chooseSection('linked')
                goTo([selected], false)
              }}
              onCorrect={(action, profile, accountId) => {
                clearPreview()
                setNotice(undefined)
                setCorrection({ action, profile, accountId })
              }}
              onFolderChanged={onFolderChanged}
              onOpen={(url) => {
                onOpenChange(false)
                openPartyProfile(url)
              }}
              onPreview={askPreview}
              onUpdates={changeUpdates}
              partyId={partyId}
              profile={selected}
              renderProfile={renderProfile}
              revision={revision}
            />
          )}

          {!request && section === 'linked' && correction && (
            <section className="party-account-blocks">
              <Button
                disabled={busy}
                onClick={() => {
                  clearPreview()
                  setCorrection(undefined)
                }}
                size="sm"
                variant="outline"
              >
                {t('partyAccountActions.backToAccount')}
              </Button>
              <h3
                className="font-medium"
                // The button that opened this view is gone, so the heading takes the focus.
                ref={correctionTitle}
                tabIndex={-1}
              >
                {t(
                  correction.action === 'join'
                    ? 'partyAccountActions.renamed'
                    : 'partyAccountActions.reused'
                )}
              </h3>
              {renderProfile(correction.profile)}
              {correction.action === 'join' ? (
                <PartyAccountsRename
                  accountId={correction.accountId}
                  busy={busy}
                  onPreview={askPreview}
                  partyId={partyId}
                  profile={correction.profile}
                  revision={revision}
                />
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

          {!request && section === 'link' && (
            <section className="party-account-blocks">
              <div className="space-y-2">
                <label className="font-medium text-sm" htmlFor={pasteId}>
                  {t('partyAccounts.addresses')}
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
                  {t('partyAccounts.addressesHelp')}
                </p>
              </div>
              {urls.length > 0 && !validUrls && (
                <p className="party-notice" role="alert">
                  {t('partyAccounts.invalidDraft')}
                </p>
              )}
              <Button
                disabled={busy || !validUrls}
                onClick={() =>
                  askPreview(
                    { partyId, action: 'link', urls: pasted.accounts.map(({ url }) => url) },
                    pasted
                  )
                }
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

          {section === 'connections' && (
            <div hidden={Boolean(request)}>
              <PartyConnections
                busy={busy}
                generation={generation}
                key={partyId}
                name={name ?? membership.data?.party.name ?? ''}
                onChanged={updateAfterCommit}
                onPreview={askReview}
                partyId={partyId}
                revision={revision}
                run={run}
              />
            </div>
          )}

          {section === 'discover' && (
            <div hidden={Boolean(request)}>
              <PartyDiscovery
                busy={busy}
                generation={generation}
                key={partyId}
                onChanged={updateAfterCommit}
                onPreview={askReview}
                partyId={partyId}
                revision={revision}
                run={run}
              />
            </div>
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
            <section aria-label={previewHeading} className="party-account-blocks">
              <h3 className="font-semibold text-sm" ref={previewTitle} tabIndex={-1}>
                {previewHeading}
              </h3>
              <dl className="party-metrics">
                {preview.data && (
                  <div>
                    <dt>{t('partyAccounts.changes')}</dt>
                    <dd>{preview.data.changes}</dd>
                  </div>
                )}
                {!!preview.pasted?.websites.length && (
                  <div>
                    <dt>{t('partyAccounts.newWebsites')}</dt>
                    <dd>{newWebsites.length}</dd>
                  </div>
                )}
                {preview.data && (
                  <>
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
                  </>
                )}
              </dl>
              {!!preview.data?.rows.length && (
                <ul className="party-account-list">
                  {preview.data.rows.map((profile, index) => (
                    <li
                      className="space-y-1"
                      key={preview.pasted?.accounts[index]?.input ?? profile.url}
                    >
                      {renderProfile(profile)}
                      {preview.draft.action === 'join' && (
                        <p className="font-medium text-sm">
                          {t(
                            profile.accountId === preview.draft.targetId
                              ? 'partyAccountActions.currentName'
                              : 'partyAccountActions.oldName'
                          )}
                        </p>
                      )}
                      {(!profile.owner || profile.state !== 'claimed') && (
                        <p className="party-muted">{t(profileStates[profile.state])}</p>
                      )}
                      {isLink &&
                        profile.owner &&
                        profile.owner.id !== partyId &&
                        profile.accountId && (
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
                    </li>
                  ))}
                </ul>
              )}
              {!!preview.data?.changes && (
                <AccountImpact data={preview.data} draft={preview.draft} name={name} />
              )}
              {preview.pasted && (
                <PastedLinks pasted={preview.pasted} savedWebsites={savedWebsites} />
              )}
              {(!canSave || refused > 0) && (
                <p className="text-muted-foreground text-sm" role="status">
                  {t(
                    isStale
                      ? 'partyAccounts.refreshPreview'
                      : canSave
                        ? 'partyAccounts.previewPartly'
                        : allSaved
                          ? 'partyAccounts.allSaved'
                          : 'partyAccounts.previewNothing'
                  )}
                </p>
              )}
              <div className="party-actions">
                <Button disabled={busy} onClick={clearPreview} variant="outline">
                  {t('partyAccounts.cancelPreview')}
                </Button>
                {isStale && (
                  <Button disabled={busy} onClick={() => retryPreview(preview)} variant="outline">
                    {t('partyAccounts.previewAgain')}
                  </Button>
                )}
                {allSaved ? (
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
                    disabled={busy || !canSave}
                    onClick={apply}
                    variant={preview.draft.action === 'unlink' ? 'destructive' : 'default'}
                  >
                    {t(
                      preview.pasted
                        ? 'partyAccounts.saveLinks'
                        : preview.review && preview.draft.action === 'link'
                          ? 'partyDiscovery.accept'
                          : actionLabels[preview.draft.action]
                    )}
                  </Button>
                )}
              </div>
            </section>
          ) : (
            request &&
            error && (
              <div className="party-actions">
                <Button disabled={busy} onClick={clearPreview} variant="outline">
                  {t('partyAccounts.cancelPreview')}
                </Button>
                <Button disabled={busy} onClick={() => retryPreview(request)} variant="outline">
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

/** The websites of a pasted text and the addresses that cannot be saved, each with its reason. */
function PastedLinks({
  pasted: { problems, websites },
  savedWebsites
}: {
  pasted: PastedAddresses
  savedWebsites: HashSet.HashSet<string>
}) {
  const { t } = useTranslation()
  return (
    <>
      {websites.length > 0 && (
        <div className="party-account-blocks">
          <div>
            <h4 className="font-semibold text-sm">{t('partyAccounts.websites')}</h4>
            <p className="party-muted">{t('partyAccounts.websitesHelp')}</p>
          </div>
          <ul className="party-account-list">
            {websites.map(({ key, url }) => (
              <li className="space-y-1" key={key}>
                <p className="font-medium text-sm">
                  <bdi dir="ltr">{url}</bdi>
                </p>
                {HashSet.has(savedWebsites, key) && (
                  <p className="party-muted">{t('partyAccounts.websiteSaved')}</p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {problems.length > 0 && (
        <div className="party-account-blocks">
          <h4 className="font-semibold text-sm">{t('partyAccounts.problems')}</h4>
          <ul className="party-account-list">
            {problems.map(({ input, reason }) => (
              <li className="space-y-1" key={input}>
                <p className="font-medium text-sm">
                  <bdi dir="ltr">{input}</bdi>
                </p>
                <p className="party-muted">{t(`partyAccounts.problem_${reason}`)}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

function AccountImpact({
  data,
  draft,
  name
}: {
  data: AccountPreview
  draft: AccountDraft
  name?: string
}) {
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
        {outgoing && (
          <p>
            {draft.action === 'unlink' && name
              ? t('partyAccountActions.removeFiles', { lost: data.lost, name })
              : t('partyAccounts.lostFiles', { lost: data.lost })}
          </p>
        )}
      </div>
      {(incoming || outgoing || draft.action === 'join' || draft.action === 'split') && (
        <div>
          <h4>{t('parties.whatStays')}</h4>
          {draft.action === 'join' && <p>{t('partyAccounts.joinStays')}</p>}
          {draft.action === 'split' && <p>{t('partyAccounts.splitStays')}</p>}
          {draft.action === 'unlink' && <p>{t('partyAccountActions.removeDisk')}</p>}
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
