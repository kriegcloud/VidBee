import { Link, useLocation, useNavigate, useParams, useSearch } from '@tanstack/react-router'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleDashed,
  Download,
  Ellipsis,
  FolderInput,
  LayoutDashboard,
  LayoutGrid,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  SlidersHorizontal,
  X
} from 'lucide-react'
import {
  type FocusEvent,
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'
import type {
  FailureCode,
  LibraryQuery,
  Party,
  PostStatus,
  Status,
  Summary,
  Tile
} from '../../../shared/Parties.model'
import { PartyFailure } from '../../../shared/Parties.model'
import { DownloadDialog } from '../components/download/DownloadDialog'
import { labelText } from '../components/download/ProfileMapBatchStatus'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { useProfileMapQueue } from '../lib/map-queue-client'
import { partyClient } from '../runtime/PartyClient.entry'
import { CreateParty } from './parties/CreateParty'
import { PartyAccounts } from './parties/PartyAccounts'
import { PartyCuration } from './parties/PartyCuration'
import { type DownloadPlan, PartyDownloads } from './parties/PartyDownloads'
import { PartyFaces } from './parties/PartyFaces'
import { PartyFolder, unmovedFiles, usePartyFolders } from './parties/PartyFolder'
import { type GalleryPoint, rememberGallery, restoreGallery } from './parties/PartyGalleryLayout'
import { PartyHealth } from './parties/PartyHealth'
import {
  ForgetPartyItem,
  PartyExclusions,
  PartyMaintenance,
  PartyUnavailable
} from './parties/PartyMaintenance'
import { PartyMapped, type PostTarget } from './parties/PartyMapped'
import { type PartyFiles, PartyParts, requestedFiles } from './parties/PartyParts'
import { PartyPortrait } from './parties/PartyPortrait'
import {
  failureCode,
  fileName,
  type LoadedPages,
  type PartyAnswers,
  usePartyPages,
  usePartyQuery,
  usePartyRetained,
  usePartySearch,
  usePartySearchField,
  usePartyStatus
} from './parties/PartyQueries'
import { partyProfileLinks } from './parties/PartyShortcuts.model'
import { PartySocial } from './parties/PartySocial'
import { PartyStartFailures } from './parties/PartyStartFailures'
import { PartyTraining } from './parties/PartyTraining'
import {
  EmptyPartyView,
  guardFocus,
  PartyCover,
  PartyError,
  PartyGallery,
  PartyPageFooter,
  partyProfile,
  partySite
} from './parties/PartyUI'
import { PartyUpdateAction, PartyUpdateSummary, usePartyUpdate } from './parties/PartyUpdate'
import { PartyViewer } from './parties/PartyViewer'
import { PartyWebsiteLinks } from './parties/PartyWebsites'
import { ChecksButton, ProfileChecks } from './parties/ProfileChecks'
import { RenameParty } from './parties/RenameParty'
import { usePartyPaste } from './parties/usePartyPaste'
import './parties/parties.css'

const mediaKinds = ['image', 'video', 'audio'] as const
const views = ['library', 'mapped', 'appearances'] as const
const verdicts = ['unjudged', 'appears', 'absent'] as const
type View = (typeof views)[number]
type Verdict = (typeof verdicts)[number]
type IndexState = ReturnType<typeof usePartyStatus>

// What the directory and the last parties showed. Going back shows it again while it reloads.
const keptDirectory: PartyAnswers<LoadedPages<Summary>> = MutableHashMap.empty()
const keptParties: PartyAnswers<Party> = MutableHashMap.empty()
const keptMedia: PartyAnswers<LoadedPages<Tile>> = MutableHashMap.empty()

// When the pane widens, the disclosure disappears and its controls take its place.
function focusRevealedControl(event: FocusEvent<HTMLButtonElement>) {
  const toggle = event.currentTarget
  if (event.relatedTarget || !toggle.isConnected || toggle.getClientRects().length) {
    return
  }
  const id = toggle.getAttribute('aria-controls')
  if (id) {
    document
      .getElementById(id)
      ?.querySelector<HTMLElement>('button:enabled, select:enabled')
      ?.focus()
  }
}

function PartyTools({
  children,
  compact = false,
  initiallyOpen = false
}: {
  children: ReactNode
  compact?: boolean
  initiallyOpen?: boolean
}) {
  const { t } = useTranslation()
  // A resize must keep a focused tool (or a dialog's return target) visible.
  const [expanded, setExpanded] = useState(initiallyOpen)
  const toolsId = useId()
  return (
    <>
      <Button
        aria-controls={toolsId}
        aria-expanded={expanded}
        className="party-tools-toggle"
        onBlur={focusRevealedControl}
        onClick={() => setExpanded(!expanded)}
        size="sm"
        title={compact ? t('parties.tools') : undefined}
        variant="outline"
      >
        <span className={compact ? 'sr-only' : undefined}>{t('parties.tools')}</span>
        {compact ? <Ellipsis aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
      </Button>
      <div className="party-row party-tools" id={toolsId} onFocusCapture={() => setExpanded(true)}>
        {children}
      </div>
    </>
  )
}

function IndexControls({
  partyId,
  index,
  reportedError,
  onMaintenance
}: {
  partyId?: string
  index: IndexState
  reportedError?: FailureCode
  onMaintenance: () => void
}) {
  const { t, i18n } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<FailureCode>()
  const status = index.status
  const problem = error ?? index.error ?? (status?.cleanup ? 'cleanup' : undefined)
  const refresh = async () => {
    setBusy(true)
    setError(undefined)
    try {
      index.acceptStatus(await (await partyClient())['Parties.Refresh'](partyId ? { partyId } : {}))
    } catch (reason) {
      setError(failureCode(reason))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="party-index">
      <div className="party-row party-between">
        <span className="party-muted" role="status">
          {status?.scanning
            ? status.pending > 0
              ? t('parties.indexing', { count: status.pending })
              : t('parties.refreshing')
            : status && status.pending > 0
              ? t('parties.pendingCount', { count: status.pending })
              : status?.lastRefresh
                ? t('parties.updated', {
                    when: new Date(status.lastRefresh).toLocaleString(i18n.language)
                  })
                : t('parties.localIndex')}
        </span>
        <div className="party-row">
          <Button
            disabled={busy || status?.scanning}
            onClick={() => void refresh()}
            size="sm"
            variant="ghost"
          >
            <RefreshCw aria-hidden="true" />
            {t('parties.refresh')}
          </Button>
          <Button onClick={onMaintenance} size="sm" variant="ghost">
            <Settings2 aria-hidden="true" />
            {t('parties.maintenance')}
          </Button>
        </div>
      </div>
      {problem !== reportedError && <PartyError code={problem} />}
    </div>
  )
}

/**
 * The total beside a heading. While another search loads, the last total keeps its place but is
 * dimmed like the rows, and a screen reader hears that the new one is on its way.
 */
function HeadingTotal({
  total,
  loading,
  waiting
}: {
  total?: number
  loading: boolean
  /** The rows on screen answer an earlier search. */
  waiting: boolean
}) {
  const { t } = useTranslation()
  const last = useRef(total)
  useEffect(() => {
    if (total !== undefined) {
      last.current = total
    }
  }, [total])
  // An empty list is not kept while another search loads, so its total is kept here.
  const value = total ?? (loading ? last.current : undefined)
  if (value === undefined) {
    return null
  }
  const pending = waiting || total === undefined
  return (
    <>
      <span
        aria-hidden={pending || undefined}
        className={pending ? 'party-count opacity-55' : 'party-count'}
      >
        {' '}
        {value}
      </span>
      {pending && loading && <span className="sr-only">{t('parties.loading')}</span>}
    </>
  )
}

const arrowControls = [
  'input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"]',
  'audio, video, .party-stage:not([data-kind="image"]), [role="slider"]',
  '.party-target-picker, [role="tablist"], [role="radiogroup"]'
].join(', ')
const openOverlay =
  ':is([role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], dialog[open])' +
  ':not([hidden], [aria-hidden="true"], [data-closed], [data-state="closed"])'

/** Let fields with unsaved text handle Escape themselves. */
const isPageEscape = (event: KeyboardEvent) => {
  const { target } = event
  if (target instanceof HTMLInputElement) {
    return /^(button|checkbox|radio|range|submit|reset)$/.test(target.type) || target.value === ''
  }
  if (target instanceof HTMLTextAreaElement) {
    return target.value === ''
  }
  return !(target instanceof HTMLElement && target.isContentEditable)
}

/**
 * Going back can wait for a read. Whoever clicks, types, scrolls or moves the focus in the meantime
 * has gone on, so the return gives way for good. After a failed read only Retry can continue it.
 */
function createReturnGuard() {
  const actions = ['click', 'keydown', 'pointerdown', 'wheel'] as const
  let acts = 0
  let from: { acts: number; focus: Element | null } | undefined
  let failed = false
  const act = (event: Event) => {
    // A modifier does nothing by itself, for example Alt of the shortcut that goes back.
    if (!(event instanceof KeyboardEvent && /^(Alt|Control|Meta|Shift)$/.test(event.key))) {
      acts += 1
    }
  }
  /** Wait from here on. A control that has the focus now may keep it. */
  const begin = () => {
    from = { acts, focus: document.activeElement }
    failed = false
  }
  return {
    begin,
    mayContinue: (error?: FailureCode) => {
      const active = document.activeElement
      const idle =
        from?.acts === acts &&
        (!active || active === document.body || active === from.focus) &&
        !document.querySelector(openOverlay)
      failed = error !== undefined && (failed || idle)
      return idle || failed
    },
    retry: () => {
      if (failed) {
        begin()
      }
    },
    watch: () => {
      begin()
      for (const action of actions) {
        document.addEventListener(action, act, { capture: true, passive: true })
      }
      return () => {
        for (const action of actions) {
          document.removeEventListener(action, act, { capture: true })
        }
      }
    }
  }
}

function useReturnGuard() {
  const [guard] = useState(createReturnGuard)
  useLayoutEffect(() => guard.watch(), [guard])
  return guard
}

// Store only an entry key in navigation state. Handles and search terms stay in this window.
interface DirectoryPoint {
  search: string
  /** The row to return to. An edited search has none. */
  partyId?: string
  offset?: number
  /** A new party has no previous position in the results for its name. */
  depth?: { loaded: number; total: number }
}
const directoryPoints = MutableHashMap.empty<string, DirectoryPoint>()
const directoryOrigin = (state: object) =>
  'partyDirectory' in state && typeof state.partyDirectory === 'string' ? state.partyDirectory : ''

function shouldReadNextDirectoryPage(target: DirectoryPoint, page: LoadedPages<Summary>) {
  if (!target.depth) {
    // The first search for a newly created party can have several pages of similar names.
    return page.rows.length < page.total
  }
  const growth = page.total - target.depth.total
  // A rename can move the last row across a page boundary without changing the count.
  // Look one page ahead in that case, then stop if the row has left the results.
  return growth === 0
    ? page.rows.length <= target.depth.loaded
    : page.rows.length < target.depth.loaded + Math.max(0, growth)
}

function rememberDirectory(entry: string, point: DirectoryPoint) {
  if (!entry) {
    return
  }
  MutableHashMap.remove(directoryPoints, entry)
  MutableHashMap.set(directoryPoints, entry, point)
  if (MutableHashMap.size(directoryPoints) > 20) {
    const oldest = Array.from(MutableHashMap.keys(directoryPoints))[0]
    if (oldest !== undefined) {
      MutableHashMap.remove(directoryPoints, oldest)
    }
  }
}

function Directory({
  link,
  index,
  onMaintenance
}: {
  link?: string
  index: IndexState
  onMaintenance: () => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const entry = useLocation({ select: ({ state }) => state.__TSR_key ?? state.key ?? '' })
  const origin = useLocation({ select: ({ state }) => directoryOrigin(state) })
  const [point] = useState(
    () =>
      Option.getOrUndefined(MutableHashMap.get(directoryPoints, entry)) ??
      Option.getOrUndefined(MutableHashMap.get(directoryPoints, origin))
  )
  const restoreRow = useRef(point?.partyId ? point : undefined)
  const guard = useReturnGuard()
  const [typed, setTyped] = useState(point?.search ?? '')
  const { search, onKeyDown } = usePartySearchField(typed)
  const directory = useRef<HTMLUListElement>(null)
  const [batchId] = useState(
    useLocation({
      select: ({ state }) =>
        'downloadBatch' in state && typeof state.downloadBatch === 'string'
          ? state.downloadBatch
          : undefined
    })
  )
  useEffect(() => {
    if (batchId) {
      void navigate({
        to: '/parties',
        search: link ? { link } : {},
        state: (previous) => ({ ...previous, downloadBatch: undefined }),
        replace: true
      })
    }
  }, [batchId, navigate, link])
  const searchField = useRef<HTMLInputElement>(null)
  const [creating, setCreating] = useState(false)
  const found = usePartyPages(
    search,
    index.revision,
    async (cursor) =>
      (await partyClient())['Parties.Find']({ search, ...(cursor ? { cursor } : {}), limit: 48 }),
    true,
    keptDirectory
  )
  const rows = usePartyRetained(found, '')
  const waiting = rows.held || typed !== search
  const create = () => setCreating(true)
  const remember = (partyId: string) => {
    const list = directory.current
    const pane = list?.closest('.party-page')?.parentElement
    const row = Array.from(list?.children ?? []).find(
      (el) => el.getAttribute('data-party') === partyId
    )
    const offset =
      row && pane ? row.getBoundingClientRect().top - pane.getBoundingClientRect().top : undefined
    rememberDirectory(entry, {
      partyId,
      search,
      offset,
      depth: rows.data && { loaded: rows.data.rows.length, total: rows.data.total }
    })
  }
  useLayoutEffect(() => {
    const target = restoreRow.current
    const list = directory.current
    if (!(target && list)) {
      return
    }
    if (!guard.mayContinue(rows.error)) {
      restoreRow.current = undefined
      return
    }
    if (waiting || rows.loading || rows.error || rows.stale || !rows.data) {
      return
    }
    const row = Array.from(list.children).find(
      (el) => el.getAttribute('data-party') === target.partyId
    )
    if (!row && rows.data.next && shouldReadNextDirectoryPage(target, rows.data)) {
      rows.more()
      return
    }
    restoreRow.current = undefined
    const trigger = row?.querySelector<HTMLAnchorElement>('.party-entry')
    const pane = list.closest('.party-page')?.parentElement
    if (row && trigger && pane && target.offset !== undefined) {
      pane.scrollTop +=
        row.getBoundingClientRect().top - pane.getBoundingClientRect().top - target.offset
      trigger.focus({ preventScroll: true })
    } else {
      ;(trigger ?? searchField.current)?.focus()
    }
  }, [guard, waiting, rows.loading, rows.stale, rows.data, rows.error, rows.more])
  return (
    <>
      <header className="party-row party-between party-directory-heading">
        <h1>
          {t('parties.title')}
          <HeadingTotal
            loading={rows.loading || typed !== search}
            total={rows.data?.total}
            waiting={waiting}
          />
        </h1>
        <div className="party-row">
          <ChecksButton />
          <Button onClick={create}>
            <Plus aria-hidden="true" />
            {t('parties.create')}
          </Button>
        </div>
      </header>
      {link && (
        <p className="party-notice">
          {t('parties.chooseForLink', { url: link.replaceAll('\n', ', ') })}
        </p>
      )}
      <div className="party-row party-between party-directory-toolbar">
        <label className="party-search">
          <Search aria-hidden="true" size={16} />
          <Input
            aria-label={t('parties.search')}
            maxLength={256}
            onChange={(event) => {
              restoreRow.current = undefined
              // The next visit to this entry shows this search, not the one it came back with.
              rememberDirectory(entry, { search: event.target.value })
              setTyped(event.target.value)
            }}
            onKeyDown={onKeyDown}
            placeholder={t('parties.search')}
            ref={searchField}
            type="search"
            value={typed}
          />
        </label>
        <PartyTools initiallyOpen={!!batchId}>
          <PartyDownloads initialBatch={batchId} />
          <PartyHealth revision={index.revision} />
          <PartyFaces />
        </PartyTools>
      </div>
      <PartyError
        code={rows.error}
        retry={() => {
          if (restoreRow.current) {
            // This button goes away. Keep the focus in place until the row is back.
            searchField.current?.focus()
            guard.retry()
          }
          rows.retry()
        }}
      />
      {rows.data?.rows.length === 0 && (
        <EmptyPartyView
          action={
            !search.trim() && (
              <Button onClick={create} size="sm" variant="outline">
                {t('parties.create')}
              </Button>
            )
          }
        >
          {t(search.trim() ? 'parties.noMatches' : 'parties.noParties')}
        </EmptyPartyView>
      )}
      {!!rows.data?.rows.length && (
        <div aria-hidden="true" className="party-columns">
          <span>{t('parties.name')}</span>
          <span>{t('parties.partyKind')}</span>
          <span>{t('parties.accounts')}</span>
          <span>{t('parties.files')}</span>
        </div>
      )}
      <ul
        aria-busy={(waiting || rows.stale) && !rows.error}
        className={waiting || rows.error ? 'party-directory' : 'party-directory party-kept'}
        inert={waiting || rows.stale}
        ref={directory}
      >
        {rows.data?.rows.map((party) => (
          <li data-party={party.id} key={party.id}>
            <Link
              className="party-entry"
              onClick={() => remember(party.id)}
              params={{ partyId: party.id }}
              search={link ? { link } : {}}
              state={(previous) => ({ ...previous, partyDirectory: entry, partyFiles: 'library' })}
              to="/parties/$partyId"
            >
              <PartyCover cover={party.cover} name={party.name} portrait={party.portrait} />
              <strong>
                <bdi>{party.name}</bdi>
                {party.matchedAccounts?.map(({ site, account, standing }) => (
                  <small className="party-entry-match" key={JSON.stringify([site, account])}>
                    {partySite(site)} <bdi>@{account}</bdi>
                    {standing === 'historical' && ` · ${t('partyAccounts.former')}`}
                  </small>
                ))}
              </strong>
              <span className="party-entry-meta">
                <span>{t(`parties.kind_${party.kind}`)}</span>
                <span className="party-entry-count">
                  <span aria-hidden="true">{party.accounts}</span>
                  <span>{t('parties.accountCount', { count: party.accounts })}</span>
                </span>
              </span>
              <ChevronRight aria-hidden="true" size={16} />
            </Link>
            <PartyParts
              counts={party}
              directoryEntry={entry}
              link={link}
              onFollow={() => remember(party.id)}
              partyId={party.id}
            />
          </li>
        ))}
      </ul>
      <PartyPageFooter
        loading={rows.loading}
        more={rows.more}
        page={waiting ? undefined : rows.data}
      />
      <IndexControls index={index} onMaintenance={onMaintenance} reportedError={rows.error} />
      {creating && (
        <CreateParty
          close={() => setCreating(false)}
          created={(party) => {
            setCreating(false)
            // A previous search or a full first page may hide the new party.
            rememberDirectory(entry, {
              search: search || (rows.data?.total ?? 48) >= 48 ? party.name : '',
              partyId: party.id
            })
            void navigate({
              to: '/parties/$partyId',
              params: { partyId: party.id },
              state: (previous) => ({ ...previous, partyDirectory: entry }),
              search: link ? { link } : {}
            })
          }}
          link={link}
        />
      )}
    </>
  )
}

interface ViewFilters {
  view: View
  search: string
  accountId: string
  kind?: Tile['kind']
  confirmed: boolean
  hideAbsent: boolean
  references: boolean
  /** Hide fully saved posts in Posts. */
  missing: boolean
  /** Show only the posts with this save status in Posts. */
  status?: PostStatus
  verdict?: Verdict
}

/** Where a link between Library and Posts came from. */
interface TrailStep {
  filters: ViewFilters
  target?: PostTarget
  gallery?: LibraryPoint
}

interface LibraryPoint {
  point?: GalleryPoint
  filters: ViewFilters
  rows: number
}

interface ViewerSelection {
  session: number
  item?: Tile
  originalId?: string
}

type ViewerFocus = 'previous' | 'next' | 'heading' | 'question' | 'gallery'

const defaultFilters: ViewFilters = {
  view: 'library',
  search: '',
  accountId: '',
  confirmed: false,
  hideAbsent: false,
  references: false,
  missing: false
}
const recentFilters = MutableHashMap.empty<string, ViewFilters>()

// Keep the return point in this window only. Always resolve the selected file
// again after Back, since another window can remove it during playback.
interface PartyReturn {
  entry: string
  partyId: string
  itemId: string
  rows: number
  scroll: number
  filters: ViewFilters
  target?: Summary
}
let transcriptReturn: PartyReturn | undefined

function PartyDetail({
  partyId,
  link,
  index,
  onMaintenance
}: {
  partyId: string
  link?: string
  index: IndexState
  onMaintenance: () => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const entry = useLocation({ select: ({ state }) => state.__TSR_key ?? state.key ?? '' })
  // A directory count asks for its files once. Back and Forward must not open them again.
  const [requested] = useState(useLocation({ select: ({ state }) => requestedFiles(state) }))
  const [returning] = useState(() =>
    transcriptReturn?.partyId === partyId && transcriptReturn.entry === entry
      ? transcriptReturn
      : undefined
  )
  const restore = useRef(returning)
  const [filters, setFilters] = useState(
    () =>
      returning?.filters ??
      (requested === 'library' ? defaultFilters : undefined) ??
      Option.getOrUndefined(MutableHashMap.get(recentFilters, partyId)) ??
      defaultFilters
  )
  const [viewer, setViewer] = useState<ViewerSelection>({ session: 0 })
  const [trail, setTrail] = useState<readonly TrailStep[]>([])
  const [postTarget, setPostTarget] = useState<PostTarget>()
  const trailButton = useRef<HTMLButtonElement>(null)
  const selected = viewer.item
  const activeSession = useRef(0)
  const [skipAutoSelect, setSkipAutoSelect] = useState(false)
  const [target, setTarget] = useState<Summary | undefined>(returning?.target)
  const [masonry, setMasonry] = useState(true)
  const tilePoint = useRef<GalleryPoint | undefined>(undefined)
  const tileReturn = useRef<'loading' | 'extended' | undefined>(undefined)
  const libraryPoint = useRef<LibraryPoint | undefined>(undefined)
  const backToLibrary = useRef(false)
  const guard = useReturnGuard()
  const [filtersOpen, setFiltersOpen] = useState(false)
  const filtersId = useId()
  const moveScopeId = useId()
  const accountSelect = useRef<HTMLSelectElement>(null)
  const librarySearch = useRef<HTMLInputElement>(null)
  const [accountsOpen, setAccountsOpen] = useState(!!link || requested === 'waiting')
  const [accountsSection, setAccountsSection] = useState<'review' | undefined>(
    requested === 'waiting' ? 'review' : undefined
  )
  const [exclusionsOpen, setExclusionsOpen] = useState(false)
  const [unavailableOpen, setUnavailableOpen] = useState(requested === 'unavailable')
  const [plan, setPlan] = useState<DownloadPlan>()
  // An item opened from Unavailable files goes back to its row there.
  const [forget, setForget] = useState<{ item: Tile; originalId: string; listed?: boolean }>()
  const [unavailableItem, setUnavailableItem] = useState<string>()
  const [notice, setNotice] = useState<{ text: string }>()
  const removalFeedback = useRef<HTMLParagraphElement>(null)
  const stageHeading = useRef<HTMLButtonElement>(null)
  const tileTrigger = useRef<HTMLElement | null>(null)
  const galleryTitle = useRef<HTMLHeadingElement>(null)
  const advance = useRef<
    { from: string; rows: readonly Tile[]; focus: Element | null } | undefined
  >(undefined)
  const step = useRef<ViewerFocus | undefined>(undefined)
  const {
    view,
    search: typed,
    accountId,
    kind,
    confirmed,
    hideAbsent,
    references,
    verdict
  } = filters
  const search = usePartySearch(typed)

  // Each explicit navigation ends the old session. Verification may replace
  // a file's ID within that session, even while a write is still pending.
  const selectViewer = useCallback((item?: Tile, focus?: ViewerFocus) => {
    advance.current = undefined
    tileReturn.current = undefined
    if (!(item || focus)) {
      // Nothing leads back to the tile of this file, for example after it was moved or hidden.
      tilePoint.current = undefined
      tileTrigger.current = null
    }
    step.current = focus
    activeSession.current += 1
    setViewer({ session: activeSession.current, item, originalId: item?.id })
  }, [])

  /** Whoever goes on before a return has finished stays there, also on a later visit. */
  const endReturn = useCallback(() => {
    if (restore.current) {
      restore.current = undefined
      transcriptReturn = undefined
    }
    if (backToLibrary.current) {
      backToLibrary.current = false
      libraryPoint.current = undefined
    }
  }, [])

  useEffect(() => {
    MutableHashMap.remove(recentFilters, partyId)
    MutableHashMap.set(recentFilters, partyId, filters)
    if (MutableHashMap.size(recentFilters) > 20) {
      const first = Array.from(MutableHashMap.keys(recentFilters))[0]
      if (first !== undefined) {
        MutableHashMap.remove(recentFilters, first)
      }
    }
  }, [partyId, filters])
  useEffect(() => {
    if (link) {
      setAccountsOpen(true)
    }
  }, [link])
  useEffect(() => {
    if (requested) {
      void navigate({
        to: '/parties/$partyId',
        params: { partyId },
        search: link ? { link } : {},
        state: (previous) => ({ ...previous, partyFiles: undefined }),
        replace: true
      })
    }
  }, [requested, navigate, partyId, link])

  const party = usePartyQuery(
    partyId,
    index.revision,
    async () => (await partyClient())['Parties.Get']({ partyId }),
    true,
    keptParties
  )
  const profiles = usePartyPages(partyId, index.revision, async (cursor) =>
    (await partyClient())['Parties.Profiles']({ partyId, ...(cursor ? { cursor } : {}), limit: 48 })
  )
  const accounts =
    profiles.data?.rows.filter((profile) => profile.owner?.id === partyId && profile.accountId) ??
    []
  const listedAccount = accounts.find((profile) => profile.accountId === accountId)
  // The chosen account can be past the pages that this list has loaded.
  const lookup = usePartyQuery(
    JSON.stringify([partyId, accountId]),
    index.revision,
    async (active) => {
      const api = await partyClient()
      let cursor: string | null = null
      do {
        const page: Awaited<ReturnType<(typeof api)['Parties.Profiles']>> = await api[
          'Parties.Profiles'
        ]({ partyId, ...(cursor ? { cursor } : {}), limit: 100 })
        const match = page.rows.find(
          (profile) => profile.accountId === accountId && profile.owner?.id === partyId
        )
        if (match) {
          return match
        }
        cursor = page.next
      } while (cursor && active())
      return null
    },
    accountId !== '' && !listedAccount && !!profiles.data?.next
  )
  const selectedAccount = listedAccount ?? lookup.data ?? undefined
  const accountGone = profiles.data?.next === null || lookup.data === null
  const accountLabel = selectedAccount
    ? partyProfile(t, selectedAccount)
    : t(
        accountGone
          ? 'parties.accountUnavailable'
          : profiles.error || lookup.error
            ? 'parties.accountFilter'
            : 'parties.loading'
      )
  const mediaKind = view === 'appearances' && kind === 'audio' ? undefined : kind
  const query: LibraryQuery = {
    partyId,
    ...(view === 'library' && search.trim() ? { search: search.trim() } : {}),
    ...(accountId ? { accountId } : {}),
    ...(mediaKind ? { kind: mediaKind } : {}),
    ...(view === 'library' && confirmed ? { confirmed } : {}),
    ...(view === 'library' && hideAbsent ? { hideAbsent } : {}),
    ...(view === 'library' && references ? { references } : {}),
    ...(view === 'appearances' && verdict ? { verdict } : {})
  }
  const library = usePartyPages(
    JSON.stringify([view, query]),
    index.revision,
    async (cursor) => {
      const api = await partyClient()
      return api[view === 'appearances' ? 'Parties.Appearances' : 'Parties.Library']({
        ...query,
        ...(cursor ? { cursor } : {}),
        limit: 48
      })
    },
    view !== 'mapped',
    keptMedia
  )
  const media = usePartyRetained(library, JSON.stringify([partyId, view]))
  const waiting = media.held || (view === 'library' && typed !== search)
  const counts = usePartyQuery(
    JSON.stringify([partyId, accountId, mediaKind]),
    index.revision,
    async () => {
      const api = await partyClient()
      const pages = await Promise.all(
        verdicts.map((value) =>
          api['Parties.Appearances']({
            partyId,
            ...(accountId ? { accountId } : {}),
            ...(mediaKind ? { kind: mediaKind } : {}),
            verdict: value,
            limit: 1
          })
        )
      )
      if (pages.some((page) => page.revision !== pages[0]?.revision)) {
        throw PartyFailure.make({ code: 'staleCursor' })
      }
      return {
        unjudged: pages[0]?.total,
        appears: pages[1]?.total,
        absent: pages[2]?.total
      }
    },
    view === 'appearances'
  )
  // Rows of the previous filter stay visible. Only the answer to this filter can be acted on.
  const tiles = waiting || media.stale ? undefined : media.data?.rows
  const current =
    selected &&
    (tiles?.find((item) => item.id === selected.id && item.version >= selected.version) ?? selected)
  const first = tiles?.[0]
  const fallback = view === 'appearances' && !skipAutoSelect && !restore.current ? first : undefined
  const shown = view === 'mapped' ? undefined : (current ?? fallback)
  const position = shown ? (tiles?.findIndex((item) => item.id === shown.id) ?? -1) : -1
  const before = position > 0 ? tiles?.[position - 1] : undefined
  const after = position >= 0 ? tiles?.[position + 1] : first

  useLayoutEffect(() => {
    const point = restore.current
    if (!point) {
      return
    }
    if (!guard.mayContinue(media.error)) {
      endReturn()
      // A review must not open its first file under someone who went on.
      setSkipAutoSelect(true)
      return
    }
    // After a failure the user decides when to read on.
    if (media.loading || media.error || !media.data || !galleryTitle.current) {
      return
    }
    // The scroll position only fits when as many files are on the page as before.
    if (media.data.next && media.data.rows.length < point.rows) {
      media.more()
      return
    }
    const item = media.data.rows.find((row) => row.id === point.itemId)
    // The party header, gallery and selected viewer can commit separately.
    // Keep the return point until the target control is actually mounted.
    if (item && shown?.id !== item.id) {
      selectViewer(item)
      return
    }
    const control = item ? stageHeading.current : galleryTitle.current
    if (!control) {
      return
    }
    restore.current = undefined
    transcriptReturn = undefined
    if (!item) {
      selectViewer()
      setSkipAutoSelect(true)
    }
    const root = galleryTitle.current.closest('.party-page')
    const scroll = root?.parentElement
    if (scroll) {
      scroll.scrollTop = point.scroll
    }
    tileTrigger.current =
      root?.querySelector<HTMLElement>('.party-tile[aria-pressed="true"]') ?? null
    control.focus({ preventScroll: true })
  }, [
    endReturn,
    guard,
    media.data,
    media.error,
    media.loading,
    media.more,
    shown?.id,
    selectViewer
  ])

  const openTranscript = (taskId: string) => {
    if (!shown) {
      return
    }
    transcriptReturn = {
      entry,
      partyId,
      itemId: shown.id,
      rows: tiles?.length ?? 0,
      filters,
      target,
      scroll: galleryTitle.current?.closest('.party-page')?.parentElement?.scrollTop ?? 0
    }
    void navigate({
      to: '/downloads/$downloadId/transcript',
      params: { downloadId: taskId },
      search: {},
      state: (previous) => ({ ...previous, fromParty: true })
    })
  }

  // Wait until the new controls mount. At a list boundary the same action
  // might no longer be available, so keep the viewer heading within reach.
  useLayoutEffect(() => {
    const intent = step.current
    if (!intent || viewer.session !== activeSession.current) {
      return
    }
    if (intent === 'gallery') {
      const trigger = tileTrigger.current
      const point = tilePoint.current
      const pending = tileReturn.current
      const moved = pending && !guard.mayContinue()
      // An update can move the last picture to the next page. Read that page once
      // before falling back to a neighbour. A newer focus choice takes priority.
      if (point && view === 'library' && !moved && !media.error) {
        const extend =
          pending !== 'extended' && media.data?.next && !tiles?.some((tile) => tile.id === point.id)
        if (media.loading || extend) {
          if (!pending) {
            // The viewer just unmounted. Give focus a stable home during the read.
            galleryTitle.current?.focus({ preventScroll: true })
            guard.begin()
            tileReturn.current = 'loading'
          }
          if (!media.loading && extend) {
            tileReturn.current = 'extended'
            media.more()
          }
          return
        }
      }
      step.current = undefined
      tilePoint.current = undefined
      tileReturn.current = undefined
      if (
        moved ||
        (point && galleryTitle.current && restoreGallery(galleryTitle.current, point, true))
      ) {
        return
      }
      const control = trigger?.isConnected ? trigger : galleryTitle.current
      control?.focus()
      return
    }
    step.current = undefined
    const heading = stageHeading.current
    const panel = heading?.closest('.party-selected')
    const action = panel?.querySelector<HTMLButtonElement>(`[data-step="${intent}"]`)
    const question =
      intent === 'question' ? panel?.querySelector<HTMLElement>('.party-question') : null
    const control = action && !action.disabled ? action : (question ?? heading)
    control?.focus()
    // Opening a file clears any move error and can change the height of the bar.
    // Align the entire heading, including a file count wrapped above Close.
    if (intent !== 'heading' || !panel) {
      return
    }
    const pane = panel.closest('.party-page')?.parentElement?.getBoundingClientRect()
    const controls = panel.querySelector('.party-viewer-controls')
    if (!(pane && controls)) {
      return
    }
    const bar = panel.parentElement?.querySelector('.party-move-bar')
    const bottom = bar?.getBoundingClientRect().top ?? pane.bottom
    if (
      panel.getBoundingClientRect().top < pane.top ||
      controls.getBoundingClientRect().bottom > bottom
    ) {
      panel.scrollIntoView({ block: 'start' })
    }
  }, [guard, viewer.session, view, tiles, media.loading, media.error, media.data?.next, media.more])

  useEffect(() => {
    const pending = advance.current
    if (pending && media.error && !media.loading) {
      // The page did not arrive. A later page must not move the viewer on its own.
      advance.current = undefined
      return
    }
    // A render can still expose the original page before loading starts.
    if (!pending || media.loading || pending.rows === tiles) {
      return
    }
    advance.current = undefined
    if (shown?.id !== pending.from) {
      return
    }
    const nextIndex = tiles?.findIndex((item) => item.id === pending.from) ?? -1
    const nextItem = nextIndex >= 0 ? tiles?.[nextIndex + 1] : undefined
    if (nextItem) {
      selectViewer(nextItem, document.activeElement === pending.focus ? 'next' : undefined)
    }
  }, [media.error, media.loading, tiles, shown?.id, selectViewer])

  // Pin the original reviewed tile across a refreshed verdict filter.
  useEffect(() => {
    if (fallback && !selected) {
      setViewer((previous) =>
        previous.item || previous.session !== viewer.session
          ? previous
          : { ...previous, item: fallback, originalId: fallback.id }
      )
    }
  }, [fallback, selected, viewer.session])

  const [toMove, setToMove] = useState<Pick<Tile, 'id' | 'version' | 'path'>[]>([])
  const [moving, setMoving] = useState(false)
  const [moveResult, setMoveResult] = useState<
    | { error: FailureCode; account: boolean; names?: string[] }
    | { moved: number; incomplete?: number; left?: readonly string[]; account: boolean }
  >()
  // Verification can rename a selected file or join two of them. The main process follows only
  // that change, so ask it for the new identity and keep the selection and its count right.
  useEffect(() => {
    const renamed = toMove.filter(
      (row) => !tiles?.some(({ id, version }) => id === row.id && version === row.version)
    )
    if (moving || !tiles || renamed.length === 0) {
      return
    }
    let active = true
    const follow = async () => {
      const api = await partyClient()
      const next = MutableHashMap.empty<string, Tile>()
      for (const { id, version } of renamed) {
        // An item that cannot be followed stays selected, and the move names it.
        const tile = await api['Parties.OpenMedia']({ partyId, itemId: id, version }).catch(
          () => undefined
        )
        if (!active) {
          return
        }
        if (tile && (tile.id !== id || tile.version !== version)) {
          MutableHashMap.set(next, id, tile)
        }
      }
      if (MutableHashMap.size(next) > 0) {
        setToMove((rows) =>
          rows
            .map((row) => Option.getOrElse(MutableHashMap.get(next, row.id), () => row))
            .map(({ id, version, path }) => ({ id, version, path }))
            .filter((row, at, all) => all.findIndex(({ id }) => id === row.id) === at)
        )
      }
    }
    follow().catch(() => undefined)
    return () => {
      active = false
    }
  }, [moving, partyId, tiles, toMove])
  const moveFeedback = useRef<HTMLParagraphElement>(null)
  const cancelledMove = useRef<HTMLButtonElement | null>(null)
  useLayoutEffect(() => {
    // The folder picker can close before React has enabled its button again.
    if (moving) {
      return
    }
    const trigger = cancelledMove.current
    if (trigger) {
      cancelledMove.current = null
      if (trigger.isConnected && !trigger.disabled) {
        trigger.focus()
      } else {
        galleryTitle.current?.focus()
      }
    } else if (moveResult && moveFeedback.current) {
      moveFeedback.current.focus({ preventScroll: true })
      moveFeedback.current.scrollIntoView({ block: 'nearest' })
    }
  }, [moving, moveResult])
  const changeFilters = (delta: Partial<ViewFilters>, reviewItem?: Tile) => {
    setToMove([])
    setMoveResult(undefined)
    endReturn()
    tilePoint.current = undefined
    selectViewer(reviewItem, reviewItem ? 'question' : undefined)
    setSkipAutoSelect(false)
    setNotice(undefined)
    setFilters((previous) => ({ ...previous, ...delta }))
  }
  const rememberLibrary = (): LibraryPoint | undefined => {
    if (view !== 'library') {
      return
    }
    const root = galleryTitle.current
    const point = tilePoint.current ?? (root ? rememberGallery(root) : undefined)
    tilePoint.current = undefined
    return { point, rows: media.data?.rows.length ?? 0, filters }
  }
  /** Call this after `changeFilters`, which ends every earlier return. */
  const returnToLibrary = (point: LibraryPoint) => {
    libraryPoint.current = point
    backToLibrary.current = true
    guard.begin()
  }
  const changeView = (next: View) => {
    if (next === view) {
      return
    }
    setTrail([])
    setPostTarget(undefined)
    const point = rememberLibrary() ?? libraryPoint.current
    if (next === 'library' && point) {
      changeFilters({
        ...point.filters,
        kind: point.filters.kind,
        missing: filters.missing,
        status: filters.status
      })
      returnToLibrary(point)
      return
    }
    changeFilters({ view: next })
    libraryPoint.current = point
  }
  useLayoutEffect(() => {
    const prior = libraryPoint.current
    const title = galleryTitle.current
    if (!(backToLibrary.current && prior && title) || view !== 'library') {
      return
    }
    if (!guard.mayContinue(media.error)) {
      endReturn()
      return
    }
    if (media.error) {
      return
    }
    if (!tiles || media.loading) {
      if (prior.point && document.activeElement === document.body) {
        // The button that led here is gone. Give focus a stable home during the read.
        title.focus({ preventScroll: true })
        guard.begin()
      }
      return
    }
    const found = prior.point && tiles.some((item) => item.id === prior.point?.id)
    if (
      media.data?.next &&
      (tiles.length < prior.rows || (prior.point && !found && tiles.length < prior.rows + 48))
    ) {
      media.more()
      return
    }
    endReturn()
    if (prior.point && !restoreGallery(title, prior.point, true)) {
      title.focus({ preventScroll: true })
    }
  }, [endReturn, guard, view, tiles, media.data?.next, media.error, media.loading, media.more])

  const unfiltered = { ...defaultFilters, kind: undefined, status: undefined, verdict: undefined }
  /** Follow a link between Library and Posts. Back restores the filters and, in Posts, the post. */
  const followLink = (next: Partial<ViewFilters>, target?: PostTarget) => {
    const gallery = rememberLibrary()
    setTrail((steps) => [...steps, { filters, target, gallery }])
    setPostTarget(undefined)
    changeFilters({ ...unfiltered, ...next })
    if (gallery) {
      libraryPoint.current = gallery
    }
    requestAnimationFrame(() => trailButton.current?.focus())
  }
  const showPostResult = (destination: PostTarget) => {
    followLink({ view: 'mapped' }, postTarget)
    setPostTarget(destination)
  }
  const origin = trail.at(-1)
  const goBack = () => {
    if (!origin) {
      return
    }
    setTrail(trail.slice(0, -1))
    setPostTarget(origin.target)
    changeFilters({ ...unfiltered, ...origin.filters })
    if (origin.gallery?.point) {
      returnToLibrary(origin.gallery)
    } else if (origin.filters.view !== 'mapped') {
      tileTrigger.current = null
      selectViewer(undefined, 'gallery')
    } else if (!origin.target?.mappedId) {
      requestAnimationFrame(() => accountSelect.current?.focus())
    }
  }
  const closeViewer = useCallback(() => {
    selectViewer(undefined, 'gallery')
    setSkipAutoSelect(true)
  }, [selectViewer])
  const viewerOpen = shown !== undefined
  useLayoutEffect(() => {
    if (!viewerOpen) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        document.fullscreenElement
      ) {
        return
      }
      if (event.key === 'Escape' && isPageEscape(event)) {
        event.preventDefault()
        closeViewer()
        return
      }
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
        return
      }
      const panel = stageHeading.current?.closest('.party-selected')
      const target = event.target
      if (!panel) {
        return
      }
      if (!(target instanceof Element)) {
        return
      }
      if (
        (target !== document.body && !panel.contains(target)) ||
        target.closest(arrowControls) ||
        document.querySelector(openOverlay)
      ) {
        return
      }
      // Use the mounted control so busy states, paging and focus match a click.
      const direction = event.key === 'ArrowLeft' ? 'previous' : 'next'
      const control = panel.querySelector<HTMLButtonElement>(`[data-step="${direction}"]`)
      if (control && !control.disabled) {
        event.preventDefault()
        control.click()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [viewerOpen, closeViewer])
  useLayoutEffect(() => {
    // Two consecutive removals can have the same message and no open viewer.
    if (notice && removalFeedback.current) {
      removalFeedback.current.focus({ preventScroll: true })
      removalFeedback.current.scrollIntoView({ block: 'nearest' })
    }
  }, [notice])
  const removeFromSelection = (originalId: string, itemId: string) => {
    setToMove((rows) => rows.filter((row) => row.id !== originalId && row.id !== itemId))
  }
  const checkFile = (item: Tile, checked: boolean) => {
    setMoveResult(undefined)
    setToMove((rows) =>
      checked
        ? [...rows, { id: item.id, version: item.version, path: item.path }]
        : rows.filter((row) => row.id !== item.id)
    )
  }
  const clearSelection = (trigger: HTMLInputElement | null) => {
    setToMove([])
    setMoveResult(undefined)
    const target = trigger?.isConnected ? trigger : galleryTitle.current
    target?.focus()
  }
  const openTile = (item: Tile, trigger: HTMLElement) => {
    setMoveResult(undefined)
    endReturn()
    tileTrigger.current = trigger
    tilePoint.current = rememberGallery(trigger, trigger)
    selectViewer(item, 'heading')
    setSkipAutoSelect(false)
    setNotice(undefined)
  }
  const nextFile = () => {
    if (after) {
      selectViewer(after, 'next')
    } else if (shown && tiles && media.data?.next && !media.loading) {
      // Next becomes disabled while the page loads, including on failure.
      if (document.activeElement?.matches('[data-step="next"]')) {
        stageHeading.current?.focus()
      }
      advance.current = { from: shown.id, rows: tiles, focus: document.activeElement }
      media.more()
    }
  }
  const confirmRemoval = (text: string, close: boolean) => {
    if (close) {
      selectViewer()
      setSkipAutoSelect(true)
    }
    setNotice({ text })
  }
  const openAccounts = (section?: 'review') => {
    setAccountsSection(section)
    setAccountsOpen(true)
  }
  const openFiles = (files: PartyFiles) => {
    if (files === 'waiting') {
      openAccounts('review')
    } else if (files === 'unavailable') {
      setUnavailableOpen(true)
    } else {
      // Only the unfiltered library shows exactly the counted files.
      setTrail([])
      setPostTarget(undefined)
      changeFilters({ ...defaultFilters, missing: filters.missing, kind: undefined })
      libraryPoint.current = undefined
      tileTrigger.current = null
      selectViewer(undefined, 'gallery')
    }
  }
  /** After a face in another account's file was confirmed, `all` also drops the shared filters. */
  const showConfirmed = (all: boolean) => {
    const point = rememberLibrary() ?? libraryPoint.current
    setTrail([])
    setPostTarget(undefined)
    changeFilters({
      view: 'appearances',
      verdict: 'appears',
      ...(all ? { accountId: '', kind: undefined } : {})
    })
    libraryPoint.current = point
    tileTrigger.current = null
    selectViewer(undefined, 'gallery')
    setSkipAutoSelect(true)
  }
  const handleAccountsOpen = (open: boolean) => {
    setAccountsOpen(open)
    if (!open && link) {
      void navigate({
        to: '/parties/$partyId',
        params: { partyId },
        search: {},
        state: (previous) => ({ ...previous, partyDirectory: directoryOrigin(previous) }),
        replace: true,
        resetScroll: false
      })
    }
  }
  const folders = usePartyFolders(partyId, index.revision, index.status?.folders ?? 0)
  const websites = usePartyQuery(`websites:${partyId}`, index.revision, async () => {
    const client = await partyClient()
    return client['Parties.Websites']({ partyId, limit: 3 })
  })
  const refreshParty = (committedRevision?: number) => {
    // Read our own write at its new revision. The next status poll can then
    // report that same revision without disabling the review controls again.
    if (committedRevision !== undefined) {
      index.acceptRevision(committedRevision)
    }
    party.retry()
    websites.retry()
    profiles.retry()
    media.retry()
    counts.retry()
    folders.retry()
  }
  const changedFolder = (moved: boolean) => {
    if (moved) {
      refreshParty()
    } else {
      folders.retry()
    }
  }
  const moveFiles = async (account: boolean, trigger: HTMLButtonElement) => {
    if (moving) {
      return
    }
    setMoving(true)
    setMoveResult(undefined)
    setNotice(undefined)
    try {
      const result = await (await partyClient())['Parties.MoveMedia']({
        partyId,
        scope: account
          ? { accountId }
          : { items: toMove.map(({ id, version }) => ({ id, version })) }
      })
      const changed = toMove.filter((row) => result.changed?.includes(row.id))
      if (result.cancelled) {
        cancelledMove.current = trigger
      } else if (changed.length > 0) {
        setToMove(toMove.filter((row) => !changed.includes(row)))
        setMoveResult({
          error: 'changed',
          account,
          names: changed.map((row) => fileName(row.path))
        })
      } else {
        selectViewer()
        setToMove([])
        setMoveResult({ ...result, account })
      }
    } catch (error) {
      setMoveResult({ error: failureCode(error), account })
    } finally {
      refreshParty()
      setMoving(false)
    }
  }
  const selectionError =
    toMove.length > 0 && moveResult && 'error' in moveResult && !moveResult.account
  const moveMessage = moveResult && (
    <p
      className="party-notice party-move-feedback"
      ref={moveFeedback}
      role={'error' in moveResult || moveResult.incomplete ? 'alert' : 'status'}
      tabIndex={-1}
    >
      {'error' in moveResult
        ? moveResult.names
          ? t('parties.moveChanged', { names: moveResult.names.join(', ') })
          : t(`parties.error_${moveResult.error}`)
        : [
            t(moveResult.account ? 'parties.moveDone' : 'parties.filesMoved', {
              count: moveResult.moved
            }),
            ...unmovedFiles(t, moveResult)
          ].join(' ')}
    </p>
  )
  const data = party.data
  const viewCounts = { library: data?.items, mapped: data?.mapped, appearances: undefined }
  const update = usePartyUpdate(partyId, index.revision, index.acceptRevision)
  // An account has one gap for each cause. Missing files belong to Check files.
  const uncheckedAccounts = data?.gaps.filter(({ cause }) => cause === 'map').length ?? 0
  usePartyPaste(data)
  const hasOtherFiles = !!data && data.waiting + data.unavailable + data.withheld > 0
  const filterCount = [
    accountId,
    mediaKind,
    ...(view === 'library' ? [confirmed, hideAbsent, references] : [verdict])
  ].filter(Boolean).length
  const knownPosts = accountId ? selectedAccount?.posts : data?.mapped
  // Files and posts are different numbers, so the count says which one it is.
  const postsLink = view === 'library' && !!knownPosts && (
    <Button onClick={() => followLink({ view: 'mapped', accountId })} size="sm" variant="outline">
      {t('partyPostDetail.knownPosts', { count: knownPosts })}
    </Button>
  )
  const hasFilters = filterCount > 0 || (view === 'library' && !!typed.trim())
  const onlyAccount = view === 'library' && accountId && filterCount === 1 && !typed.trim()
  const clearFilters = () => {
    changeFilters(
      view === 'library'
        ? { ...defaultFilters, missing: filters.missing, kind: undefined }
        : { accountId: '', kind: undefined, verdict: undefined }
    )
    const control = view === 'library' ? librarySearch.current : accountSelect.current
    control?.focus()
  }
  const accountFilter = (
    <>
      <label>
        <span className="sr-only">{t('parties.accountFilter')}</span>
        <select
          className="party-account-filter"
          onChange={(event) => {
            changeFilters({
              accountId: event.target.value,
              ...(view === 'mapped' ? { missing: false } : {})
            })
            if (view === 'mapped') {
              // The post scope remounts to discard any prior recovery result.
              requestAnimationFrame(() => accountSelect.current?.focus({ preventScroll: true }))
            }
          }}
          ref={accountSelect}
          value={accountId}
        >
          <option value="">{t('parties.allAccounts')}</option>
          {accountId && !listedAccount && <option value={accountId}>{accountLabel}</option>}
          {accounts.map((profile) => (
            <option key={profile.accountId} value={profile.accountId ?? ''}>
              {partyProfile(t, profile)}
            </option>
          ))}
        </select>
      </label>
      {profiles.data?.next && (
        <Button disabled={profiles.loading} onClick={profiles.more} size="sm" variant="outline">
          {t('parties.moreAccounts')}
        </Button>
      )}
    </>
  )

  return (
    <>
      <div className="party-row party-breadcrumb">
        <Link
          search={link ? { link } : {}}
          state={(previous) => ({ ...previous, partyDirectory: directoryOrigin(previous) })}
          to="/parties"
        >
          <ChevronLeft aria-hidden="true" size={16} />
          {t('parties.title')}
        </Link>
      </div>
      <PartyError code={party.error} retry={party.retry} />
      {!(data || party.error) && <p role="status">{t('parties.loading')}</p>}
      {data && (
        <>
          <header className="party-heading">
            <PartyPortrait
              onRevision={index.acceptRevision}
              party={data}
              revision={index.revision}
            />
            <div className="party-grow">
              <div className="party-row party-title">
                <h1 className="party-break">
                  <bdi>{data.name}</bdi>
                </h1>
                <RenameParty onRenamed={refreshParty} party={data} />
              </div>
              <p className="party-muted">
                {t(`parties.kind_${data.kind}`)} ·{' '}
                {t('parties.accountCount', { count: data.accounts })}
              </p>
              <PartyParts counts={data} onOpen={openFiles} />
              {!!data.partialPosts && (
                <button
                  className="party-partial-posts"
                  onClick={() => followLink({ view: 'mapped', status: 'partial' }, postTarget)}
                  type="button"
                >
                  <CircleDashed aria-hidden="true" size={14} />
                  {t('partyUpdate.partial', { count: data.partialPosts })}
                  <ChevronRight aria-hidden="true" size={13} />
                </button>
              )}
              <PartyActivity
                downloads={index.error ? undefined : index.status?.downloads}
                partyId={partyId}
              />
              <PartyWebsiteLinks onMore={() => openAccounts()} websites={websites.data} />
            </div>
            {data.accounts > 0 && <PartyUpdateAction update={update} />}
            <PartyTools compact>
              {view === 'library' && (
                <PartySocial
                  moreProfiles={profiles.data?.next ? profiles.more : undefined}
                  name={data.name}
                  onRevision={index.acceptRevision}
                  partyId={partyId}
                  profiles={accounts}
                  profilesError={profiles.error}
                  profilesLoading={profiles.loading}
                  retryProfiles={profiles.retry}
                  revision={index.revision}
                />
              )}
              <PartyDownloads
                name={data.name}
                onPlanClose={() => setPlan(undefined)}
                onShared={(id) =>
                  void navigate({
                    to: '/parties',
                    search: {},
                    // The dialog takes the focus there, so no row may ask for it as well.
                    state: (previous) => ({
                      ...previous,
                      partyDirectory: undefined,
                      downloadBatch: id
                    })
                  })
                }
                partyId={partyId}
                plan={plan}
              />
              <PartyHealth
                gaps={data.gaps}
                name={data.name}
                onMissing={(trigger) => setPlan({ policy: 'missing', trigger })}
                partyId={partyId}
                revision={index.revision}
              />
              {data.kind === 'person' && (
                <>
                  <PartyFaces
                    name={data.name}
                    onShowConfirmed={() => showConfirmed(true)}
                    partyId={partyId}
                  />
                  <PartyCuration name={data.name} partyId={partyId} revision={index.revision} />
                </>
              )}
              {folders.data && view !== 'appearances' && (
                <PartyFolder folders={folders.data} onChanged={changedFolder} partyId={partyId} />
              )}
            </PartyTools>
          </header>
          <PartyUpdateSummary
            onAccounts={() => openAccounts()}
            openPosts={showPostResult}
            update={update}
          />
          <PartyError code={folders.error} retry={folders.retry} />
          <PartyError code={websites.error} retry={websites.retry} />
          <div className="party-controls">
            <nav aria-label={t('parties.views')} className="party-tabs">
              {views.map((value) => (
                <Fragment key={value}>
                  {value === 'appearances' && (
                    <button
                      className="party-accounts-trigger"
                      onClick={() => openAccounts()}
                      type="button"
                    >
                      {t('parties.accounts')}{' '}
                      {data.waiting > 0 && (
                        <span className="party-count">
                          {t('parties.toReview', { count: data.waiting })}
                        </span>
                      )}
                      {data.waiting > 0 && uncheckedAccounts > 0 && ' '}
                      {uncheckedAccounts > 0 && (
                        <span className="party-count">
                          {t('partyAccounts.unfinished', { count: uncheckedAccounts })}
                        </span>
                      )}
                    </button>
                  )}
                  <button
                    aria-current={view === value ? 'page' : undefined}
                    aria-label={
                      viewCounts[value] === undefined
                        ? undefined
                        : `${t(`parties.${value}`)} ${viewCounts[value]}`
                    }
                    onClick={() => changeView(value)}
                    type="button"
                  >
                    {t(`parties.${value}`)}
                    {viewCounts[value] !== undefined && (
                      <span
                        aria-hidden="true"
                        className="party-tab-count"
                        data-count={viewCounts[value]}
                      />
                    )}
                  </button>
                </Fragment>
              ))}
            </nav>
            {view !== 'mapped' && (
              <div className="party-row party-toolbar">
                {view === 'library' && (
                  <>
                    <label className="party-search party-library-search">
                      <Search aria-hidden="true" size={16} />
                      <Input
                        aria-label={t('partySocial.librarySearchHelp')}
                        maxLength={256}
                        onChange={(event) => changeFilters({ search: event.target.value })}
                        placeholder={t('partySocial.librarySearch')}
                        ref={librarySearch}
                        title={t('partySocial.librarySearchHelp')}
                        type="search"
                        value={typed}
                      />
                    </label>
                    <Button
                      aria-controls={filtersId}
                      aria-expanded={filtersOpen}
                      className="party-filter-toggle"
                      onBlur={focusRevealedControl}
                      onClick={() => setFiltersOpen(!filtersOpen)}
                      size="sm"
                      variant="outline"
                    >
                      <SlidersHorizontal aria-hidden="true" />
                      {t('parties.filters')}
                      {filterCount > 0 && <span>{filterCount}</span>}
                    </Button>
                    <fieldset aria-label={t('partyGallery.layout')} className="party-layout">
                      {([false, true] as const).map((packed) => {
                        const label = t(packed ? 'partyGallery.masonry' : 'partyGallery.grid')
                        const Icon = packed ? LayoutDashboard : LayoutGrid
                        return (
                          <button
                            aria-label={label}
                            aria-pressed={masonry === packed}
                            key={label}
                            onClick={() => setMasonry(packed)}
                            title={label}
                            type="button"
                          >
                            <Icon aria-hidden="true" size={16} />
                          </button>
                        )
                      })}
                    </fieldset>
                  </>
                )}
                <div
                  className="party-row party-filters"
                  id={filtersId}
                  onFocusCapture={() => {
                    if (view === 'library') {
                      setFiltersOpen(true)
                    }
                  }}
                >
                  {accountFilter}
                  <label>
                    <span className="sr-only">{t('parties.mediaFilter')}</span>
                    <select
                      onChange={(event) =>
                        changeFilters({
                          kind: mediaKinds.find((value) => value === event.target.value)
                        })
                      }
                      value={mediaKind ?? ''}
                    >
                      <option value="">{t('parties.allMedia')}</option>
                      {mediaKinds
                        .filter((value) => view === 'library' || value !== 'audio')
                        .map((value) => (
                          <option key={value} value={value}>
                            {t(`parties.kind_${value}`)}
                          </option>
                        ))}
                    </select>
                  </label>
                  {view === 'library' ? (
                    <div className="party-row party-library-checks">
                      {(['confirmed', 'hideAbsent', 'references'] as const).map((key) => (
                        <label className="party-check" key={key}>
                          <input
                            checked={filters[key]}
                            onChange={(event) => changeFilters({ [key]: event.target.checked })}
                            type="checkbox"
                          />
                          {t(`parties.${key}`)}
                        </label>
                      ))}
                    </div>
                  ) : (
                    <fieldset aria-label={t('parties.verdictFilter')} className="party-segments">
                      <button
                        aria-pressed={verdict === undefined}
                        onClick={() => changeFilters({ verdict: undefined })}
                        type="button"
                      >
                        {t('parties.allVerdicts')}
                      </button>
                      {verdicts.map((value) => (
                        <button
                          aria-pressed={verdict === value}
                          key={value}
                          onClick={() => changeFilters({ verdict: value })}
                          type="button"
                        >
                          {t(`parties.verdict_${value}`)}{' '}
                          {counts.data?.[value] !== undefined && (
                            <span className="party-count">{counts.data[value]}</span>
                          )}
                        </button>
                      ))}
                    </fieldset>
                  )}
                </div>
                {hasFilters && (
                  <Button className="party-reset" onClick={clearFilters} size="sm" variant="ghost">
                    <X aria-hidden="true" />
                    {t('parties.clearFilters')}
                  </Button>
                )}
              </div>
            )}
          </div>
          <PartyStartFailures partyId={partyId} revision={index.revision} />
          {origin && (
            <div className="party-row party-trail">
              <Button onClick={goBack} ref={trailButton} size="sm" variant="outline">
                <ChevronLeft aria-hidden="true" />
                {t(
                  origin.filters.view === 'mapped'
                    ? 'partyPostDetail.backToPosts'
                    : 'partyPostDetail.backToFiles'
                )}
              </Button>
            </div>
          )}
          <PartyError
            code={profiles.error ?? lookup.error}
            retry={profiles.error ? profiles.retry : lookup.retry}
          />
          {notice && (
            <p
              className="party-notice party-removal-feedback"
              ref={removalFeedback}
              role="status"
              tabIndex={-1}
            >
              {notice.text}
            </p>
          )}
          {view === 'mapped' ? (
            <PartyMapped
              accountFilter={accountFilter}
              accountId={accountId}
              key={JSON.stringify([partyId, accountId])}
              missing={filters.missing}
              onLibrary={(from) =>
                followLink(
                  { view: 'library', accountId: from.accountId ?? '' },
                  { ...postTarget, mappedId: from.mappedId }
                )
              }
              onMissing={(missing) =>
                setFilters((previous) => ({
                  ...previous,
                  missing,
                  ...(missing ? { status: undefined } : {})
                }))
              }
              onPlan={setPlan}
              onStatus={(status) =>
                setFilters((previous) => ({
                  ...previous,
                  status,
                  ...(status ? { missing: false } : {})
                }))
              }
              onTarget={setPostTarget}
              partyId={partyId}
              profiles={(selectedAccount && !listedAccount
                ? [...accounts, selectedAccount]
                : accounts
              ).filter((profile) => profile.standing === 'live')}
              revision={index.revision}
              savedFiles={accountId ? selectedAccount?.files : data.items}
              status={filters.status}
              target={postTarget}
            />
          ) : (
            <section aria-label={t(`parties.${view}`)} className="party-view-content">
              {view === 'appearances' && data.kind === 'person' && (
                <div className="party-row party-people-tools">
                  <PartyTraining name={data.name} partyId={partyId} revision={index.revision} />
                  <PartyFaces
                    name={data.name}
                    onShowConfirmed={() => showConfirmed(true)}
                    partyId={partyId}
                    suggestions
                  />
                </div>
              )}
              <PartyError
                code={counts.error && view === 'appearances' ? counts.error : undefined}
                retry={counts.retry}
              />
              <PartyError
                code={media.error}
                retry={() => {
                  const control = stageHeading.current ?? galleryTitle.current
                  control?.focus()
                  guard.retry()
                  media.retry()
                }}
              />
              {shown && (
                <div className="party-selected">
                  <div className="party-row party-between party-selected-heading">
                    <span className="party-muted">
                      {t(`parties.kind_${shown.kind}`)}
                      {position >= 0 && media.data && (
                        <span>
                          {' · '}
                          {t('parties.memberPosition', {
                            current: position + 1,
                            total: media.data.total
                          })}
                        </span>
                      )}
                    </span>
                    <Button onClick={closeViewer} ref={stageHeading} size="sm" variant="ghost">
                      <X aria-hidden="true" />
                      {t('parties.closeViewer')}
                    </Button>
                  </div>
                  <PartyViewer
                    closeButton={stageHeading}
                    filter={
                      view === 'appearances' && position < 0 && media.data && !media.loading
                        ? verdict
                        : undefined
                    }
                    item={shown}
                    key={viewer.session}
                    next={after || (media.data?.next && !media.loading) ? nextFile : undefined}
                    onConfirmed={() => showConfirmed(false)}
                    onExclude={(itemId) => {
                      removeFromSelection(viewer.originalId ?? shown.id, itemId)
                      if (viewer.session === activeSession.current) {
                        confirmRemoval(t('parties.excludedNotice', { name: data.name }), true)
                      }
                    }}
                    onForget={
                      index.status && !index.status.cleanup
                        ? (item) => {
                            if (viewer.session === activeSession.current) {
                              setForget({ item, originalId: viewer.originalId ?? shown.id })
                            }
                          }
                        : undefined
                    }
                    onItem={(item) => {
                      setViewer((previous) =>
                        previous.session === viewer.session
                          ? { ...previous, item, originalId: previous.originalId ?? shown.id }
                          : previous
                      )
                    }}
                    onReview={() =>
                      changeFilters({ view: 'appearances', verdict: undefined }, shown)
                    }
                    onRevision={index.acceptRevision}
                    onTarget={setTarget}
                    onTranscript={openTranscript}
                    onUnlink={(itemId) => {
                      removeFromSelection(viewer.originalId ?? shown.id, itemId)
                      if (viewer.session === activeSession.current) {
                        confirmRemoval(t('partyMedia.unlinked'), true)
                      }
                    }}
                    party={data}
                    previous={before ? () => selectViewer(before, 'previous') : undefined}
                    review={view === 'appearances'}
                    revision={index.revision}
                    target={target && target.id !== data.id ? target : data}
                  />
                </div>
              )}
              <div className="party-row party-between party-gallery-heading">
                <h2
                  className={shown || hasFilters || accountId ? undefined : 'party-gallery-anchor'}
                  ref={galleryTitle}
                  tabIndex={-1}
                >
                  {t(view === 'appearances' ? 'parties.reviewQueue' : 'parties.localMedia')}
                  <HeadingTotal
                    key={view}
                    loading={media.loading || (view === 'library' && typed !== search)}
                    total={media.data?.total}
                    waiting={waiting}
                  />
                </h2>
                {accountId && !!media.data?.rows.length && postsLink}
                {view === 'library' && accountId && (
                  <div className="party-account-move">
                    <Button
                      aria-describedby={moveScopeId}
                      disabled={moving || !selectedAccount}
                      onClick={(event) => void moveFiles(true, event.currentTarget)}
                      size="sm"
                      variant="outline"
                    >
                      <FolderInput aria-hidden="true" />
                      {t('parties.moveAccount')}
                    </Button>
                    <span className="party-muted" id={moveScopeId}>
                      <strong>
                        <bdi>{accountLabel}</bdi>
                      </strong>
                      {t('parties.moveAccountHint')}
                    </span>
                  </div>
                )}
              </div>
              {!selectionError && moveMessage}
              {media.data?.rows.length === 0 && !shown && (
                <EmptyPartyView
                  action={
                    !hasFilters && view === 'library' && data.accounts === 0 ? (
                      <Button onClick={() => openAccounts()} size="sm" variant="outline">
                        {t('parties.linkAccounts')}
                      </Button>
                    ) : (
                      postsLink
                    )
                  }
                >
                  {t(
                    hasFilters
                      ? onlyAccount
                        ? 'partyPostDetail.emptyAccount'
                        : 'partySocial.noMediaMatches'
                      : view === 'appearances'
                        ? 'parties.noAppearances'
                        : hasOtherFiles
                          ? 'parties.libraryEmpty'
                          : 'parties.noMedia'
                  )}
                  {!hasFilters && view === 'library' && hasOtherFiles && (
                    <>
                      {' '}
                      <PartyParts counts={data} library={false} onOpen={openFiles} />
                    </>
                  )}
                  {!hasFilters && view === 'library' && <> {t('partyMedia.pasteHint')}</>}
                </EmptyPartyView>
              )}
              <PartyGallery
                busy={(waiting || media.stale) && !media.error}
                items={media.data?.rows}
                kept={!(waiting || media.error)}
                masonry={view === 'library' && masonry}
                onOpen={openTile}
                onPost={
                  view === 'library'
                    ? (mappedId, trigger) => {
                        const tile =
                          trigger.parentElement?.querySelector<HTMLButtonElement>('.party-tile')
                        if (tile) {
                          tilePoint.current = rememberGallery(tile, tile)
                        }
                        showPostResult({ mappedId })
                      }
                    : undefined
                }
                selection={
                  view === 'library'
                    ? {
                        items: toMove,
                        busy: moving,
                        error: selectionError && moveMessage,
                        onCheck: checkFile,
                        onClear: clearSelection,
                        onMove: (trigger) => void moveFiles(false, trigger)
                      }
                    : undefined
                }
                shown={shown?.id}
                stale={waiting || media.stale}
              >
                <PartyPageFooter
                  loading={media.loading}
                  more={media.more}
                  page={waiting ? undefined : media.data}
                />
                {view === 'library' && !hasFilters && !!tiles?.length && (
                  <p className="party-muted">{t('partyMedia.pasteHint')}</p>
                )}
              </PartyGallery>
            </section>
          )}
          <div className="party-row party-end party-secondary-files">
            {data.unavailable > 0 && (
              <Button onClick={() => setUnavailableOpen(true)} size="sm" variant="ghost">
                {t('parties.unavailableFiles')}{' '}
                <span className="party-count">{data.unavailable}</span>
              </Button>
            )}
            <Button onClick={() => setExclusionsOpen(true)} size="sm" variant="ghost">
              {t('parties.exclusions')} <span className="party-count">{data.excluded}</span>
            </Button>
          </div>
          <PartyAccounts
            folders={folders.data}
            initialSection={accountsSection}
            initialUrl={link}
            name={data.name}
            onChanged={refreshParty}
            onFolderChanged={changedFolder}
            onOpenChange={handleAccountsOpen}
            open={accountsOpen}
            partyId={partyId}
            revision={index.revision}
          />
        </>
      )}
      <IndexControls
        index={index}
        onMaintenance={onMaintenance}
        partyId={partyId}
        reportedError={party.error ?? media.error ?? profiles.error}
      />
      {unavailableOpen && (
        <PartyUnavailable
          close={() => {
            setUnavailableOpen(false)
            setUnavailableItem(undefined)
          }}
          focusItem={unavailableItem}
          onForget={
            index.status && !index.status.cleanup
              ? (tile) => {
                  setUnavailableOpen(false)
                  setForget({ item: tile, originalId: tile.id, listed: true })
                }
              : undefined
          }
          partyId={partyId}
          revision={index.revision}
        />
      )}
      {exclusionsOpen && (
        <PartyExclusions
          close={() => setExclusionsOpen(false)}
          onRevision={index.acceptRevision}
          partyId={partyId}
          revision={index.revision}
        />
      )}
      {forget && (
        <ForgetPartyItem
          close={() => {
            setForget(undefined)
            if (forget.listed) {
              setUnavailableItem(forget.item.id)
              setUnavailableOpen(true)
            }
          }}
          item={forget.item}
          onForgot={(revision) => {
            setForget(undefined)
            removeFromSelection(forget.originalId, forget.item.id)
            confirmRemoval(
              t('parties.forgot'),
              shown?.id === forget.item.id || shown?.id === forget.originalId
            )
            index.acceptRevision(revision)
          }}
          partyId={partyId}
          revision={index.revision}
        />
      )}
    </>
  )
}

function PartyActivity({
  partyId,
  downloads
}: {
  partyId: string
  downloads: Status['downloads']
}) {
  const { t } = useTranslation()
  const queue = useProfileMapQueue()
  const check =
    queue?.partyId === partyId &&
    (queue.phase === 'loading' || queue.phase === 'mapping' || queue.phase === 'downloading')
      ? queue
      : null
  const own = downloads?.partyId === partyId ? downloads : undefined
  if (!(check || own?.active || own?.waiting)) {
    return null
  }
  return (
    <div
      className="party-row font-medium text-sm tabular-nums"
      data-testid="party-activity"
      role="status"
    >
      {check && (
        <span className="party-break">
          <RefreshCw
            aria-hidden="true"
            className="mr-1 inline motion-safe:animate-spin"
            size={14}
          />
          {t(`profileMapBatch.${check.stopping ? 'stopping' : check.phase}`, {
            processed: check.processed,
            total: check.total
          })}
          {check.current && (
            <>
              {' '}
              · <bdi>{labelText(t, check.current)}</bdi>
            </>
          )}
        </span>
      )}
      {own && own.active > 0 && (
        <span>
          <Download aria-hidden="true" className="mr-1 inline" size={14} />
          {t('subscriptions.items.status.downloading')} · {own.active}
        </span>
      )}
      {own && own.waiting > 0 && (
        <span>
          {t('partySocial.status.queued')} · {own.waiting}
        </span>
      )}
    </div>
  )
}

export function Parties() {
  const { partyId } = useParams({ strict: false })
  const search = useSearch({ strict: false })
  const link = partyProfileLinks(search.link).join('\n') || undefined
  const index = usePartyStatus(partyId)
  const [maintenance, setMaintenance] = useState(false)
  const openMaintenance = () => setMaintenance(true)
  const handleStatus = (status: Status) => index.acceptStatus(status)
  return (
    <div className={partyId ? 'party-page party-detail' : 'party-page'} ref={guardFocus}>
      <ProfileChecks />
      {partyId && <DownloadDialog key={`downloads:${partyId}`} partyId={partyId} profilesOnly />}
      {partyId ? (
        <PartyDetail
          index={index}
          key={partyId}
          link={link}
          onMaintenance={openMaintenance}
          partyId={partyId}
        />
      ) : (
        <Directory index={index} link={link} onMaintenance={openMaintenance} />
      )}
      {maintenance && (
        <PartyMaintenance
          close={() => setMaintenance(false)}
          onRevision={index.acceptRevision}
          onStatus={handleStatus}
          revision={index.revision}
          status={index.status}
          statusError={index.error}
        />
      )}
    </div>
  )
}
