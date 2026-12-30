import * as HashSet from 'effect/HashSet'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import {
  Fragment,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState
} from 'react'
import { useTranslation } from 'react-i18next'
import type {
  HealthPreview,
  Post,
  PostStatus,
  Profile,
  Request
} from '../../../../shared/Parties.model'
import { Button } from '../../components/ui/button'
import { useMapAutoDownload } from '../../lib/map-queue-client'
import { partyClient } from '../../runtime/PartyClient.entry'
import type { DownloadPlan } from './PartyDownloads'
import { openPartyProfile } from './PartyLauncher'
import {
  PartyPost,
  PartyPostCount,
  PartyPostStatus,
  postStatuses,
  usePostStatusText
} from './PartyPost'
import { failureCode, type LoadedPages, type PartyAnswers, usePartyPages } from './PartyQueries'
import { EmptyPartyView, OriginLabel, PartyError, PartyPageFooter, useReturnGuard } from './PartyUI'

/** The place of a row when its post was opened. */
interface PostPlace {
  readonly title: string
  /** The loaded posts in the order on screen. */
  readonly order: readonly string[]
  readonly total: number
  readonly scroll: number
  /** The distance from the top of the pane to the row. */
  readonly offset: number
}

/**
 * Posts that another part of the app asks for, such as the result of an update.
 *
 * - `mappedId` opens the record of that post. Going back shows the list with the focus on its row.
 * - `place` is where that row was, when the post was opened from its list.
 * - `ids` lists exactly these posts, whatever the filters say. An empty list shows none. Up to 1,000.
 */
export interface PostTarget {
  readonly mappedId?: string
  readonly place?: PostPlace
  readonly ids?: readonly string[]
  readonly update?: Request<'Mapped'>['update']
}

// The posts that were loaded, so that coming back from the Library finds the same rows.
const keptPosts: PartyAnswers<LoadedPages<Post>> = MutableHashMap.empty()

interface Repeated {
  readonly id: string
  readonly count: number
  /** Why nothing was started. */
  readonly reason: 'repairQueued' | 'repairGone' | 'repairDone' | null
}

const topOf = (element: Element) => element.getBoundingClientRect().top

const repeatRefused = ({ queued, unavailable }: HealthPreview): Repeated['reason'] => {
  if (queued > 0) {
    return 'repairQueued'
  }
  return unavailable > 0 ? 'repairGone' : 'repairDone'
}

/** Offer the one action that can bring back the files of a post, or say why there is none. */
function PostRepair({
  post,
  recovering,
  refused,
  onPlan,
  onRepeat
}: {
  post: Post
  recovering: boolean
  refused: boolean
  onPlan: (policy: DownloadPlan['policy'], trigger: HTMLElement) => void
  onRepeat: () => void
}) {
  const { t } = useTranslation()
  // A post marked "Not saved" has no download to repeat. The planner counts such posts as "Never downloaded".
  const repair = post.coverage === 'missing' ? 'new' : post.repair
  if (repair === undefined || refused) {
    return null
  }
  if (repair === 'copied' || repair === 'unreadable') {
    return (
      <span>{t(repair === 'copied' ? 'parties.repairCopied' : 'parties.repairUnreadable')}</span>
    )
  }
  if (repair === 'repeat') {
    return (
      <Button disabled={recovering} onClick={onRepeat} size="sm" variant="outline">
        {t('download.downloadBtn')}
      </Button>
    )
  }
  return (
    <Button onClick={(event) => onPlan(repair, event.currentTarget)} size="sm" variant="outline">
      {t('parties.planDownload')}
    </Button>
  )
}

/** The site and the author that a post names for its media. */
const linkText = ({ url, author }: NonNullable<Post['link']>) =>
  [url && new URL(url).hostname.replace(/^www\./, ''), author].filter(Boolean).join(' · ')

export function PartyMapped({
  accountFilter,
  partyId,
  accountId,
  missing,
  onMissing,
  status,
  onStatus,
  onPlan,
  onLibrary,
  onTarget,
  savedFiles,
  target,
  revision,
  profiles
}: {
  accountFilter: ReactNode
  partyId: string
  accountId: string
  /** Hide the posts whose files are all saved. */
  missing: boolean
  onMissing: (missing: boolean) => void
  /** Show only the posts with this save status. */
  status?: PostStatus
  onStatus: (status?: PostStatus) => void
  /** Open the Library of one account, or of the present scope. `mappedId` is the post to come back to. */
  onLibrary?: (from: { accountId?: string; mappedId?: string }) => void
  /** The open post, or posts to show instead of the filtered list. */
  target?: PostTarget
  /** Called when the person opens a post, or leaves the post or the list of `target`, with what is left of it. */
  onTarget: (target?: PostTarget) => void
  /** The saved files of the present scope. This is not the number of posts. */
  savedFiles?: number
  /** Open Download posts with choices made for one post. */
  onPlan: (plan: DownloadPlan) => void
  revision: number
  profiles: readonly Profile[]
}) {
  const { t } = useTranslation()
  const [recovering, setRecovering] = useState<string>()
  const [repeated, setRepeated] = useState<Repeated>()
  const outcome = useRef<HTMLSpanElement>(null)
  // The reason takes the place of the button, so it takes the focus of the button as well.
  useEffect(() => {
    if (repeated?.reason && document.activeElement === document.body) {
      outcome.current?.focus()
    }
  }, [repeated])
  const [error, setError] = useState<ReturnType<typeof failureCode>>()
  const recover = async (mappedId: string) => {
    setRecovering(mappedId)
    setRepeated(undefined)
    setError(undefined)
    try {
      const client = await partyClient()
      const post = { partyId, mappedId, ...(accountId ? { accountId } : {}) }
      const count = await client['Parties.RecoverPost'](post)
      // Only the review says why a download cannot be repeated.
      const reason =
        count === 0 ? repeatRefused(await client['Parties.PreviewRecovery'](post)) : null
      setRepeated({ id: mappedId, count, reason })
    } catch (reason) {
      setError(failureCode(reason))
    } finally {
      setRecovering(undefined)
    }
  }
  const plan = async (post: Post, policy: DownloadPlan['policy'], trigger: HTMLElement) => {
    setError(undefined)
    try {
      // The account list can still have pages that are not loaded.
      const account =
        accountId ||
        // A former account can still have the address that the present one uses.
        profiles.find((profile) => profile.standing === 'live' && profile.url === post.profileUrl)
          ?.accountId ||
        (await (await partyClient())['Parties.ResolveAccounts']({ urls: [post.profileUrl] }))[0]
          ?.accountId
      onPlan({ ...(account ? { accountId: account } : {}), policy, trigger })
    } catch (reason) {
      setError(failureCode(reason))
    }
  }
  const autoDownload = useMapAutoDownload()
  const statusText = usePostStatusText()
  const ids = target?.ids
  const update = target?.update
  const frozen = ids !== undefined || update !== undefined
  const filtered = missing || status !== undefined
  const query = {
    partyId,
    ...(frozen
      ? { ...(ids ? { ids } : {}), ...(update ? { update } : {}) }
      : {
          ...(accountId ? { accountId } : {}),
          ...(missing ? { missing } : {}),
          ...(status ? { status } : {})
        })
  }
  const listKey = JSON.stringify(query)
  const posts = usePartyPages(
    listKey,
    revision,
    async (cursor) =>
      (await partyClient())['Parties.Mapped']({
        ...query,
        ...(cursor ? { cursor } : {}),
        limit: 48
      }),
    true,
    keptPosts
  )
  const open = target?.mappedId
  const list = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLElement>(null)
  const guard = useReturnGuard()
  const returnTo = useRef<{ id: string; place?: PostPlace } | undefined>(undefined)
  // The open post left this list in the meantime. `next` is the row that has the focus instead.
  const [lost, setLost] = useState<{ listKey: string; title: string; next?: string }>()
  const lostId = useId()
  const lostNote = useRef<HTMLSpanElement>(null)
  const scroller = () => list.current?.closest('.party-page')?.parentElement
  const postRows = () => [...(list.current?.querySelectorAll<HTMLElement>('[data-post]') ?? [])]
  const openPost = (post: Post, row: HTMLElement) => {
    const root = scroller()
    returnTo.current = undefined
    onTarget({
      ...target,
      mappedId: post.id,
      place: {
        title: post.post || t('parties.untitledPost'),
        order: postRows().flatMap(({ dataset }) => dataset.post ?? []),
        total: posts.data?.total ?? 0,
        scroll: root?.scrollTop ?? 0,
        offset: root ? topOf(row) - topOf(root) : 0
      }
    })
  }
  const closePost = () => {
    returnTo.current = open === undefined ? undefined : { id: open, place: target?.place }
    setLost(undefined)
    guard.begin()
    onTarget(update ? { update } : ids ? { ids } : undefined)
  }
  // The list stays loaded behind a post, but it can change there or be read again. Its row gets the
  // focus once the rows are current, unless someone has gone on in the meantime.
  useLayoutEffect(() => {
    const point = returnTo.current
    if (!point || open !== undefined) {
      return
    }
    if (!guard.mayContinue(posts.error)) {
      returnTo.current = undefined
      return
    }
    const { id: openId, place } = point
    const order = place?.order ?? []
    const rows = postRows()
    const rowOf = (id?: string) => rows.find(({ dataset }) => dataset.post === id)
    const row = rowOf(openId)
    const current = !!posts.data && !(posts.loading || posts.stale)
    // New posts can have pushed the row to a later page. Look one page past the old depth, or as far
    // as the list grew, before it counts as gone.
    const growth = row ? 0 : Math.max(1, (posts.data?.total ?? 0) - (place?.total ?? 0))
    const unread = !!place && !!posts.data?.next && rows.length < order.length + growth
    if (!current || (posts.error ? !row : unread)) {
      if (document.activeElement === document.body) {
        // The post is gone from the screen. Give the focus a visible home during the read.
        heading.current?.focus({ preventScroll: true })
        heading.current?.scrollIntoView({ block: 'nearest' })
        if (!posts.error) {
          guard.begin()
        }
      }
      // After a failure the user decides when to read on.
      if (current && !posts.error) {
        posts.more()
      }
      return
    }
    const at = order.indexOf(openId)
    // The one that took its place, else the one before it.
    const near =
      row ??
      rowOf([...order.slice(at + 1), ...order.slice(0, at).reverse()].find((id) => rowOf(id)))
    if (!row && place && !lost) {
      // Show the explanation first, because it moves the rows below it.
      setLost({ listKey, title: place.title, next: near?.dataset.post })
      return
    }
    returnTo.current = undefined
    const control = near ?? heading.current
    const root = scroller()
    control?.focus({ preventScroll: true })
    if (!(near && place && root)) {
      control?.scrollIntoView({ block: near ? 'center' : 'nearest' })
      return
    }
    root.scrollTop = place.scroll
    // The explanation takes the place of a lost row.
    root.scrollTop += topOf((!row && lostNote.current) || near) - topOf(root) - place.offset
    const box = near.getBoundingClientRect()
    const pane = root.getBoundingClientRect()
    if (!row || box.bottom <= pane.top || box.top >= pane.bottom) {
      near.scrollIntoView({ block: 'nearest' })
    }
  })
  const gone = ids && posts.data ? HashSet.size(HashSet.fromIterable(ids)) - posts.data.total : 0
  const groups = MutableHashMap.empty<string, Post[]>()
  for (const post of posts.data?.rows ?? []) {
    const key = JSON.stringify([post.profileUrl, post.listing, post.standing])
    const group = Option.getOrUndefined(MutableHashMap.get(groups, key))
    if (group) {
      group.push(post)
    } else {
      MutableHashMap.set(groups, key, [post])
    }
  }
  const lostHere = lost?.listKey === listKey ? lost : undefined
  const explanation = lostHere && (
    <span id={lostId} ref={lostNote} role="status">
      <bdi>{lostHere.title}</bdi> · {t('partyPostDetail.gone', { count: 1 })}
    </span>
  )
  return (
    <section aria-label={t('parties.mapped')} className="party-view-content">
      {open !== undefined && (
        <PartyPost
          accountId={frozen ? '' : accountId}
          key={`${listKey} ${open}`}
          mappedId={open}
          onBack={closePost}
          onLibrary={onLibrary && ((account) => onLibrary({ accountId: account, mappedId: open }))}
          partyId={partyId}
          revision={revision}
        />
      )}
      <div hidden={open !== undefined} ref={list}>
        <div className="party-row party-filters party-post-filters">
          <strong ref={heading} tabIndex={-1}>
            {t('parties.mapped')}{' '}
            {posts.data && <span className="party-count">{posts.data.total}</span>}
          </strong>
          {!lostHere?.next && explanation}
          {frozen ? (
            <>
              <span>{t('partyPostDetail.results')}</span>
              {gone > 0 && (
                <span className="party-muted">{t('partyPostDetail.gone', { count: gone })}</span>
              )}
              <Button onClick={() => onTarget(undefined)} size="sm" variant="outline">
                {t('parties.showAllPosts')}
              </Button>
            </>
          ) : (
            <>
              {accountFilter}
              <label>
                <span className="sr-only">{t('partyPostDetail.statusFilter')}</span>
                <select
                  className="party-post-status"
                  onChange={(event) =>
                    onStatus(postStatuses.find((value) => value === event.target.value))
                  }
                  value={status ?? ''}
                >
                  <option value="">{t('partyPostDetail.anyStatus')}</option>
                  {postStatuses.map((value) => (
                    <option key={value} value={value}>
                      {statusText(value)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="party-check">
                <input
                  checked={missing}
                  onChange={(event) => onMissing(event.target.checked)}
                  type="checkbox"
                />
                {t('parties.missingOnly')}
              </label>
              {savedFiles !== undefined && onLibrary && (
                <Button
                  onClick={() => onLibrary(accountId ? { accountId } : {})}
                  size="sm"
                  variant="link"
                >
                  {t('parties.savedFiles', { count: savedFiles })}
                </Button>
              )}
            </>
          )}
          <p className="party-muted">
            {t(autoDownload ? 'parties.mapAutoOn' : 'parties.mapAutoOff')}
          </p>
        </div>
        <PartyError code={error} />
        <PartyError
          code={posts.error}
          retry={() => {
            if (returnTo.current) {
              // This button goes away. Keep the focus in place until the row is back.
              heading.current?.focus()
              guard.retry()
            }
            posts.retry()
          }}
        />
        {posts.data?.rows.length === 0 && (
          <EmptyPartyView
            action={
              frozen ? null : filtered ? (
                <Button
                  onClick={() => {
                    onMissing(false)
                    onStatus(undefined)
                  }}
                  size="sm"
                  variant="outline"
                >
                  {t('parties.showAllPosts')}
                </Button>
              ) : (
                profiles
                  .filter(
                    (profile) =>
                      profile.standing === 'live' && (!accountId || profile.accountId === accountId)
                  )
                  .map((profile) => (
                    <Button
                      key={profile.url}
                      onClick={() => openPartyProfile(profile.url)}
                      size="sm"
                      variant="outline"
                    >
                      {t('parties.openAccountControls', { account: profile.account })}
                    </Button>
                  ))
              )
            }
          >
            {t(filtered || frozen ? 'parties.noMissingPosts' : 'parties.noMap')}
          </EmptyPartyView>
        )}
        {[...groups].map(([key, group]) => {
          const origin = group[0]
          if (!origin) {
            return null
          }
          return (
            <section className="party-map-group" key={key}>
              <header className="party-row party-between">
                <h2 className="party-break">
                  <OriginLabel origin={origin} />
                </h2>
                {origin.standing === 'live' && origin.profileUrl && (
                  <Button
                    onClick={() => openPartyProfile(origin.profileUrl)}
                    size="sm"
                    variant="outline"
                  >
                    {t('parties.openProfileControls')}
                  </Button>
                )}
              </header>
              <ul inert={posts.stale}>
                {group.map((post) => (
                  <Fragment key={post.id}>
                    {lostHere?.next === post.id && <li className="party-notice">{explanation}</li>}
                    <li className="party-post">
                      <div className="party-break">
                        <Button
                          aria-describedby={lostHere?.next === post.id ? lostId : undefined}
                          className="party-post-open"
                          data-post={post.id}
                          onClick={(event) => openPost(post, event.currentTarget)}
                          variant="link"
                        >
                          {post.post || t('parties.untitledPost')}
                        </Button>
                        {post.author && (
                          <small>
                            <bdi>{post.author}</bdi>
                          </small>
                        )}
                        {post.link && (
                          <small title={post.link.url ?? undefined}>
                            {t('parties.originalSource', { source: linkText(post.link) })}
                          </small>
                        )}
                      </div>
                      <PartyPostStatus post={post} />
                      <span className="party-muted">
                        {repeated?.id === post.id && (
                          <span ref={outcome} role="status" tabIndex={-1}>
                            {repeated.reason
                              ? t(`parties.${repeated.reason}`)
                              : t('parties.filesQueued', { count: repeated.count })}
                          </span>
                        )}
                        {post.standing === 'live' && (
                          <PostRepair
                            onPlan={(policy, trigger) => void plan(post, policy, trigger)}
                            onRepeat={() => void recover(post.id)}
                            post={post}
                            recovering={recovering !== undefined}
                            refused={repeated?.id === post.id && repeated.reason !== null}
                          />
                        )}
                        <PartyPostCount post={post} />
                      </span>
                    </li>
                  </Fragment>
                ))}
              </ul>
            </section>
          )
        })}
        <PartyPageFooter loading={posts.loading} more={posts.more} page={posts.data} />
      </div>
    </section>
  )
}
