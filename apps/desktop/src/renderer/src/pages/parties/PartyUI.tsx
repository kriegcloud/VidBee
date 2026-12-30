import * as HashSet from 'effect/HashSet'
import * as MutableHashSet from 'effect/MutableHashSet'
import type { TFunction } from 'i18next'
import { FolderInput, Image, Layers, Music2, Play, Video, X } from 'lucide-react'
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'
import type {
  AccountGap,
  FailureCode,
  Origin,
  Page,
  Profile,
  Tile
} from '../../../../shared/Parties.model'
import { Button } from '../../components/ui/button'
import { DialogClose, DialogContent } from '../../components/ui/dialog'
import { useLocalPoster } from '../../hooks/use-local-poster'
import { toLocalFileSrc } from '../../lib/local-file-src'
import { knownListing, partyListing, partySite } from '../../lib/party-site'
import { cn } from '../../lib/utils'
import { followFocus, type GalleryPoint, moveInGallery, packGallery } from './PartyGalleryLayout'
import { PartyPicture } from './PartyPicture'
import { fileName } from './PartyQueries'

// A handle keeps its own direction inside a sentence in any language.
const isolate = (text: string) => `\u2068${text}\u2069`

/** What is incomplete, as a sentence that names the account. */
export const gapText = (t: TFunction, language: string, gap: AccountGap): string => {
  const names = { account: isolate(`@${gap.account}`), site: partySite(gap.site) }
  if (gap.cause === 'files') {
    return t('parties.gapFiles', { ...names, count: gap.count })
  }
  return gap.listings.length === 0
    ? t('parties.gapMap', names)
    : t('parties.gapMapLists', {
        ...names,
        lists: new Intl.ListFormat(language, { style: 'short', type: 'unit' }).format(
          gap.listings.map((listing) => partyListing(t, listing))
        )
      })
}

// Reflow can move the active control past the edge without changing focus.
function keepDialogFocusVisible(dialog: HTMLDivElement | null) {
  if (!dialog) {
    return
  }
  const observer = new ResizeObserver(() => {
    const control = dialog.ownerDocument.activeElement
    if (control instanceof HTMLElement && control !== dialog && dialog.contains(control)) {
      control.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  })
  observer.observe(dialog)
  return () => observer.disconnect()
}

const focusable =
  'a[href], button, input:not([type="hidden"]), select, textarea, summary, audio[controls], video[controls], [tabindex]:not([tabindex="-1"])'
const group =
  'ul, ol, tbody, fieldset, section, nav, details, form, [role="group"], [role="list"], [role="toolbar"], [role="radiogroup"]'
const overlay =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], dialog[open]'

/** The transcript player keeps its menu mounted inside a hidden popup while returning to Parties. */
export const openOverlays = (page: Document) =>
  Array.from(page.querySelectorAll(overlay)).filter(
    (layer) =>
      !(
        layer.matches('[data-closed], [data-state="closed"]') ||
        layer.closest('[hidden], [inert], [aria-hidden="true"]')
      )
  )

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
        openOverlays(document).length === 0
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

export function useReturnGuard() {
  const [guard] = useState(createReturnGuard)
  useLayoutEffect(() => guard.watch(), [guard])
  return guard
}

/** How long a disabled control in the same group may take to become usable before the heading gets the focus. */
const replacementWait = 1000

interface FocusPlace {
  readonly control: HTMLElement
  readonly before: readonly HTMLElement[]
  readonly after: readonly HTMLElement[]
  readonly group: Element
}

const isUsable = (node: HTMLElement) =>
  node.isConnected && !node.matches(':disabled') && !node.closest('[inert]')

/**
 * Keep the keyboard focus inside a region when the control that has it is disabled or removed.
 *
 * A control that is enabled again gets the focus back. A removed control passes it to the one that took its place in
 * the same group, else to the one before it, else to the nearest heading or the region. For a removed control the
 * guard waits until the screen had its turn. It acts only when no control has the focus, so a person's own choice
 * always stays.
 *
 * Use it as the `ref` of the region. `PartyDialogContent` and the Parties page already do.
 *
 * @example
 * ```tsx
 * <div ref={guardFocus}>{children}</div>
 * ```
 */
export function guardFocus(region: HTMLElement | null) {
  if (!region) {
    return
  }
  const page = region.ownerDocument
  let place: FocusPlace | undefined
  /** The control of an open dialog or menu that had the focus last. */
  let above: HTMLElement | undefined
  let frame = 0
  let missingSince: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  const controls = () => Array.from(region.querySelectorAll<HTMLElement>(focusable))
  const forget = () => {
    place = undefined
    above = undefined
    missingSince = undefined
    clearTimeout(timer)
  }
  const remember = (control: HTMLElement) => {
    forget()
    const all = controls()
    const index = all.indexOf(control)
    const around = control.closest(group)
    place = {
      control,
      before: all.slice(0, Math.max(index, 0)),
      after: all.slice(index + 1),
      group: around && region.contains(around) ? around : region
    }
  }
  // An open dialog or menu has the focus. This region only keeps its place until that closes.
  const isCovered = () => {
    const layers = openOverlays(page)
    return layers
      .slice(layers.indexOf(region) + 1)
      .some((layer) => !(layer.contains(region) || region.contains(layer)))
  }
  const isLost = () => {
    const active = page.activeElement
    return (
      !active ||
      active === page.body ||
      active === region ||
      (active === place?.control && !isUsable(place.control))
    )
  }
  const move = (target: HTMLElement) => {
    forget()
    target.focus({ preventScroll: true })
    // Someone who uses the pointer may have scrolled on.
    if (target.matches(':focus-visible')) {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }
  const heading = (around: Element) => {
    let parent: Element | null = around.isConnected ? around : region
    while (parent && region.contains(parent)) {
      const found = parent.querySelector<HTMLElement>('h1, h2, h3, h4, h5, h6')
      if (found) {
        return found
      }
      parent = parent.parentElement
    }
    return region
  }
  const replace = ({ before, after, group: around }: FocusPlace) => {
    const all = controls()
    const previous = before.findLast((node) => region.contains(node))
    const next = after.find((node) => region.contains(node))
    if (!(previous || next || (around !== region && around.isConnected))) {
      // The whole view was replaced. Its own screen decides where to start.
      forget()
      return
    }
    const start = previous ? all.indexOf(previous) + 1 : 0
    const end = next ? all.indexOf(next) : all.length
    const fresh = all.slice(start, end)
    const neighbors = [...all.slice(end), ...all.slice(0, start).reverse()].filter(
      (node) => around.isConnected && around.contains(node)
    )
    const candidates = [...fresh, ...neighbors].filter((node) => node.checkVisibility())
    const target = candidates.find(isUsable)
    if (target) {
      move(target)
      return
    }
    missingSince ??= performance.now()
    const left = replacementWait - (performance.now() - missingSince)
    if (candidates.length > 0 && left > 0) {
      clearTimeout(timer)
      timer = setTimeout(schedule, left)
      return
    }
    const fallback = heading(around)
    if (!fallback.hasAttribute('tabindex')) {
      fallback.tabIndex = -1
    }
    move(fallback)
  }
  const check = () => {
    frame = 0
    if (!(place && isLost()) || isCovered()) {
      return
    }
    if (!region.contains(place.control)) {
      replace(place)
    } else if (isUsable(place.control)) {
      move(place.control)
    }
  }
  // Dialogs return the focus after a frame. The second frame lets them and the screen go first.
  function schedule() {
    frame ||= requestAnimationFrame(() => {
      frame = requestAnimationFrame(check)
    })
  }

  const onFocusIn = ({ target }: FocusEvent) => {
    if (!(target instanceof HTMLElement) || target === region) {
      return
    }
    if (region.contains(target)) {
      remember(target)
    } else if (isCovered()) {
      above = target
    } else {
      forget()
    }
  }
  const onFocusOut = ({ target, relatedTarget }: FocusEvent) => {
    if (target !== place?.control || (relatedTarget && relatedTarget !== region)) {
      return
    }
    queueMicrotask(() => {
      const lost = place?.control
      // A control that could keep the focus lost it because the person let go of it.
      if (lost && lost === target && isUsable(lost) && page.hasFocus() && isLost()) {
        forget()
      }
    })
  }
  const onPointerDown = () => {
    if (place && isLost() && !isCovered()) {
      forget()
    }
  }
  // What stands around the control when it is used decides what takes its place.
  const onClick = () => {
    if (place && region.contains(place.control) && page.activeElement === place.control) {
      remember(place.control)
    }
  }
  const observer = new MutationObserver(() => {
    if (!(place && isLost()) || (place.control.isConnected && !isUsable(place.control))) {
      return
    }
    // A removed dialog leaves the focus nowhere, and the next Tab must not start at the top of the window. In all other
    // cases the focus can be on its way to another control, because the page may change while a control loses it.
    if (above && !above.isConnected && region.contains(place.control) && !isCovered()) {
      move(place.control)
    } else {
      schedule()
    }
  })
  observer.observe(page.body, {
    attributeFilter: ['disabled', 'inert'],
    attributes: true,
    childList: true,
    subtree: true
  })
  page.addEventListener('focusin', onFocusIn)
  page.addEventListener('focusout', onFocusOut)
  page.addEventListener('pointerdown', onPointerDown, true)
  page.addEventListener('click', onClick, true)
  return () => {
    forget()
    cancelAnimationFrame(frame)
    observer.disconnect()
    page.removeEventListener('focusin', onFocusIn)
    page.removeEventListener('focusout', onFocusOut)
    page.removeEventListener('pointerdown', onPointerDown, true)
    page.removeEventListener('click', onClick, true)
  }
}

const dialogFocus = (dialog: HTMLDivElement | null) => {
  const stopReveal = keepDialogFocusVisible(dialog)
  const stopGuard = guardFocus(dialog)
  return () => {
    stopReveal?.()
    stopGuard?.()
  }
}

export function PartyDialogContent({
  children,
  className = '',
  closeLabel,
  ...props
}: Omit<ComponentProps<typeof DialogContent>, 'ref'> & { closeLabel?: string }) {
  const { t } = useTranslation()
  return (
    <DialogContent
      {...props}
      className={`party-dialog shadow-none ${className}`}
      ref={dialogFocus}
      showCloseButton={false}
    >
      {children}
      <DialogClose aria-label={closeLabel ?? t('parties.close')}>
        <X aria-hidden="true" size={16} />
      </DialogClose>
    </DialogContent>
  )
}

export function partySize(bytes: number, language: string) {
  const units = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte']
  const index = Math.min(4, Math.floor(Math.log10(Math.max(bytes, 1)) / 3))
  return (bytes / 1000 ** index).toLocaleString(language, {
    style: 'unit',
    unit: units[index],
    maximumFractionDigits: 2
  })
}

export function PartyError({
  code,
  message,
  retry
}: {
  code?: FailureCode
  message?: string
  retry?: () => void
}) {
  const { t } = useTranslation()
  if (!code) {
    return null
  }
  return (
    <div className="party-notice" role="alert">
      <span>{message ?? t(`parties.error_${code}`)}</span>
      {retry && (
        <Button onClick={retry} size="sm" variant="outline">
          {t('parties.retry')}
        </Button>
      )}
    </div>
  )
}

/** Say why a text cannot be saved. The field keeps it, so nothing is lost. */
export function TooLong({ id, limit, value }: { id: string; limit: number; value: string }) {
  const { t } = useTranslation()
  return value.length > limit ? (
    <span className="party-field-error" id={id} role="alert">
      {t('parties.tooLong', { limit, length: value.length })}
    </span>
  ) : null
}

export function PartyPageFooter<A>({
  page,
  loading,
  more
}: {
  page?: Page<A>
  loading: boolean
  more: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className="party-page-footer">
      {loading && <span role="status">{t('parties.loading')}</span>}
      {page?.next && (
        <Button disabled={loading} onClick={more} size="sm" variant="outline">
          {t('parties.loadMore')}
        </Button>
      )}
    </div>
  )
}

export function EmptyPartyView({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="party-empty">
      <p>{children}</p>
      {action}
    </div>
  )
}

export { knownListing, partyListing, partySite }

/** A former account says so, because another account can have its name now. */
export const partyProfile = (
  t: TFunction,
  {
    site,
    account,
    standing
  }: Pick<Profile, 'site' | 'account'> & Partial<Pick<Profile, 'standing'>>
) =>
  [partySite(site), account, standing === 'historical' && t('partyAccounts.former')]
    .filter(Boolean)
    .join(' · ')

/** The same record names its download where a post belongs. */
export const knownPost = (post: string) => (post.startsWith('task:') ? '' : post)

export function OriginLabel({
  origin,
  compact = false
}: {
  origin: Origin & Partial<Pick<Profile, 'standing'>>
  compact?: boolean
}) {
  const { t } = useTranslation()
  const text = [partyProfile(t, origin), !compact && knownListing(t, origin.listing)]
    .filter(Boolean)
    .join(' · ')
  return <bdi title={text}>{text}</bdi>
}

const sourceReasons: Record<string, string> = {
  collection: 'collection',
  publisher: 'publisher',
  'collection-publisher': 'publisher',
  'source-context': 'sourceContext',
  subscription: 'subscription',
  'listing-discovery': 'listing',
  'linked-media': 'linkedMedia',
  'ambiguous-native-id': 'ambiguous',
  'author-url': 'author',
  'browser-media-id': 'browserId',
  'instagram-media-id': 'instagramId',
  'task-output': 'output',
  'reported-member': 'member',
  'post-manifest': 'postManifest',
  'browser-manifest': 'browserManifest'
}

export function SourceReason({ reason }: { reason: string }) {
  const { t } = useTranslation()
  const labels = reason.split(':').flatMap((code) => {
    if (code === 'structured-tag-file') {
      return [t('partySocial.kind.file')]
    }
    if (code === 'structured-tag-post') {
      return [t('partySocial.kind.post')]
    }
    return Object.hasOwn(sourceReasons, code)
      ? [t(`partyAccounts.evidence.${sourceReasons[code]}`)]
      : []
  })
  return <>{labels.join(' · ') || t('parties.section_sources')}</>
}

export function PartyCover({
  name,
  cover,
  portrait
}: {
  name: string
  cover: string | null
  portrait?: string | null | undefined
}) {
  const [failedPortrait, setFailedPortrait] = useState<string>()
  const [failedCover, setFailedCover] = useState<string>()
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => Array.from(word)[0])
    .join('')
    .toLocaleUpperCase()
  return (
    <span aria-hidden="true" className="party-cover">
      {portrait && failedPortrait !== portrait ? (
        <img alt="" decoding="async" onError={() => setFailedPortrait(portrait)} src={portrait} />
      ) : cover && failedCover !== cover ? (
        <PartyPicture key={cover} onError={() => setFailedCover(cover)} path={cover} />
      ) : (
        initials
      )}
    </span>
  )
}

/** Videos without a poster in this window. Asking again on every scroll would only repeat it. */
const failedPosters = MutableHashSet.empty<string>()

function VideoPoster({ path }: { path: string }) {
  const place = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(false)
  const [failed, setFailed] = useState(() => MutableHashSet.has(failedPosters, path))
  // A tile that leaves the screen sends no request, and the answer to an earlier one is ignored.
  const poster = useLocalPoster(visible && !failed ? { directory: null, filePath: path } : null)
  const settled = failed || !!poster
  useEffect(() => {
    const target = place.current
    if (settled || !target) {
      return
    }
    const observer = new IntersectionObserver((entries) =>
      setVisible(entries.some((entry) => entry.isIntersecting))
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [settled])
  const fail = () => {
    MutableHashSet.add(failedPosters, path)
    setFailed(true)
  }
  useEffect(() => {
    if (poster === null) {
      MutableHashSet.add(failedPosters, path)
      setFailed(true)
    }
  }, [poster, path])
  return (
    <span className="party-tile-poster" ref={place}>
      {poster && !failed ? (
        <>
          <img alt="" decoding="async" onError={fail} src={poster} />
          <Play className="party-tile-play" size={16} />
        </>
      ) : (
        <Video size={22} />
      )}
    </span>
  )
}

/** `small` shows a smaller copy of a picture. Leave it out where the user judges the picture itself. */
export function TilePreview({ item, small }: { item: Tile; small?: boolean }) {
  const [failed, setFailed] = useState<string>()
  const Icon = item.kind === 'video' ? Video : item.kind === 'audio' ? Music2 : Image
  const fail = () => setFailed(item.path)
  return (
    <span aria-hidden="true" className="party-tile-media">
      {item.kind === 'image' && item.path && failed !== item.path ? (
        small ? (
          <PartyPicture key={item.path} onError={fail} path={item.path} />
        ) : (
          <img
            alt=""
            decoding="async"
            loading="lazy"
            onError={fail}
            src={toLocalFileSrc(item.path)}
          />
        )
      ) : item.kind === 'video' && item.path ? (
        <VideoPoster key={item.path} path={item.path} />
      ) : (
        <Icon size={22} />
      )}
    </span>
  )
}

export function TileLabel({ item, compact = false }: { item: Tile; compact?: boolean }) {
  const { t } = useTranslation()
  // Such a file comes from another account. Say why it is here.
  const appearance = item.direct === false && item.verdict === 'appears'
  return (
    <span className="party-tile-label">
      <strong title={fileName(item.path)}>
        {fileName(item.path) || t(`parties.kind_${item.kind}`)}
      </strong>
      <small
        className={cn(
          'party-tile-origin',
          compact && item.direct !== false && item.sourceCount === 1 && item.sources[0] && 'sr-only'
        )}
      >
        {item.sources[0] ? (
          <>
            <span className="sr-only">{t(`parties.kind_${item.kind}`)} · </span>
            <OriginLabel compact origin={item.sources[0]} />
            {item.sourceCount > 1 && (
              <span>{t('parties.sourceCount', { count: item.sourceCount })}</span>
            )}
          </>
        ) : (
          <>
            {t(`parties.kind_${item.kind}`)} ·{' '}
            {item.linked
              ? t('partyMedia.linkedByYou')
              : t('parties.sourceCount', { count: item.sourceCount })}
          </>
        )}
      </small>
      {(item.verdict !== 'unjudged' || item.reference || !item.verified) && (
        <small className="party-tile-status">
          {item.verdict !== 'unjudged' && (
            <span className={item.verdict === 'appears' ? 'party-confirmed' : ''}>
              {t(`parties.verdict_${item.verdict}`)}
            </span>
          )}
          {item.reference && <span>{t(item.cover ? 'parties.cover' : 'parties.reference')}</span>}
          {!item.verified && <span>{t('parties.pending')}</span>}
          {appearance && <span>{t('parties.appearanceOrigin')}</span>}
        </small>
      )}
    </span>
  )
}

interface FileSelection {
  items: readonly Pick<Tile, 'id' | 'version'>[]
  busy: boolean
  error?: ReactNode
  onCheck: (item: Tile, checked: boolean) => void
  onClear: (trigger: HTMLInputElement | null) => void
  onMove: (trigger: HTMLButtonElement) => void
}

export function PartyGallery({
  items,
  masonry = false,
  shown,
  busy,
  stale,
  kept,
  onOpen,
  onPost,
  selection,
  children
}: {
  items?: readonly Tile[]
  masonry?: boolean
  shown?: string
  busy?: boolean
  /** The items answer an earlier search or filter. Show them, but take no action on them. */
  stale?: boolean
  /** The items answer this very question, only from an earlier visit. They are not dimmed. */
  kept?: boolean
  onOpen: (item: Tile, trigger: HTMLButtonElement) => void
  onPost?: (mappedId: string, trigger: HTMLButtonElement) => void
  selection?: FileSelection
  children: ReactNode
}) {
  const { t } = useTranslation()
  const hintId = useId()
  const gallery = useRef<HTMLUListElement>(null)
  const position = useRef<GalleryPoint | undefined>(undefined)
  const itemKeys = items?.length ? JSON.stringify(items.map((item) => item.id)) : undefined
  useLayoutEffect(() => {
    if (!(gallery.current && masonry && itemKeys)) {
      position.current = undefined
      return
    }
    return packGallery(gallery.current, position)
  }, [masonry, itemKeys])
  useEffect(() => (gallery.current ? followFocus(gallery.current) : undefined), [])
  const moveBar = useRef<HTMLDivElement>(null)
  const lastCheck = useRef<HTMLInputElement | null>(null)
  const pendingCheck = useRef<HTMLInputElement | null>(null)
  const count = selection?.items.length ?? 0
  const selected = HashSet.fromIterable(selection?.items.map((item) => item.id) ?? [])
  const atLimit = count >= 500
  const selecting = count > 0

  // The hint, retry message and translated buttons can all change the height.
  useLayoutEffect(() => {
    const bar = moveBar.current
    const content = bar?.parentElement
    if (!(selecting && bar && content)) {
      return
    }
    const resize = () => {
      content.style.setProperty('--party-move-clearance', `${bar.offsetHeight + 12}px`)
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(bar)
    return () => {
      observer.disconnect()
      content.style.removeProperty('--party-move-clearance')
    }
  }, [selecting])

  // Only a checkbox interaction should scroll the gallery. A background
  // removal can also change the count while the user is working elsewhere.
  useLayoutEffect(() => {
    const box = pendingCheck.current
    pendingCheck.current = null
    const bar = moveBar.current
    if (
      count &&
      box?.isConnected &&
      bar &&
      box.getBoundingClientRect().bottom > bar.getBoundingClientRect().top
    ) {
      box.scrollIntoView({ block: 'nearest' })
    }
  }, [count])

  return (
    <>
      <ul
        aria-busy={busy}
        className={cn(
          'party-gallery',
          masonry && 'party-masonry',
          shown && !masonry && 'party-gallery-compact',
          kept && 'party-kept'
        )}
        inert={stale}
        onKeyDown={moveInGallery}
        ref={gallery}
      >
        {items?.map((item) => {
          const checked = HashSet.has(selected, item.id)
          return (
            <li data-gallery-id={item.id} key={item.id}>
              {selection && (
                <input
                  aria-label={t('parties.selectMove', {
                    name: fileName(item.path) || t(`parties.kind_${item.kind}`)
                  })}
                  checked={checked}
                  className="party-file-select"
                  disabled={selection.busy || (atLimit && !checked)}
                  onChange={(event) => {
                    lastCheck.current = event.currentTarget
                    pendingCheck.current = event.currentTarget
                    selection.onCheck(item, event.currentTarget.checked)
                  }}
                  type="checkbox"
                />
              )}
              <button
                aria-pressed={shown === item.id}
                className="party-tile"
                data-item={item.id}
                onClick={(event) => onOpen(item, event.currentTarget)}
                type="button"
              >
                <TilePreview item={item} small />
                <TileLabel compact={masonry} item={item} />
              </button>
              {item.partialPost && onPost && (
                <button
                  aria-label={t('partyUpdate.openPost', {
                    ...item.partialPost,
                    name: fileName(item.path)
                  })}
                  className="party-post-badge"
                  onClick={(event) =>
                    item.partialPost && onPost(item.partialPost.id, event.currentTarget)
                  }
                  type="button"
                >
                  <Layers aria-hidden="true" size={13} />
                  {t('partyUpdate.saved', item.partialPost)}
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {children}
      {selection && selecting && (
        <div className="party-row party-move-bar" ref={moveBar}>
          <div className="party-grow">
            {selection.error}
            <span className="party-muted" id={hintId} role="status">
              {t(selection.busy ? 'parties.moving' : 'parties.moveHint')}
              {atLimit && !selection.busy && <strong> {t('parties.moveLimit')}</strong>}
            </span>
          </div>
          <Button
            disabled={selection.busy}
            onClick={() => selection.onClear(lastCheck.current)}
            size="sm"
            variant="outline"
          >
            {t('parties.clearSelection')}
          </Button>
          <Button
            aria-describedby={hintId}
            disabled={selection.busy}
            onClick={(event) => selection.onMove(event.currentTarget)}
            size="sm"
          >
            <FolderInput aria-hidden="true" />
            {t('parties.moveSelected', { count })}
          </Button>
        </div>
      )}
    </>
  )
}
