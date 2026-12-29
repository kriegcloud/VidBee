import * as MutableHashMap from 'effect/MutableHashMap'
import * as Option from 'effect/Option'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { HealthPreview, Post, Profile } from '../../../../shared/Parties.model'
import { Button } from '../../components/ui/button'
import { useMapAutoDownload } from '../../lib/map-queue-client'
import { partyClient } from '../../runtime/PartyClient.entry'
import type { DownloadPlan } from './PartyDownloads'
import { openPartyProfile } from './PartyLauncher'
import { failureCode, usePartyPages } from './PartyQueries'
import { EmptyPartyView, OriginLabel, PartyError, PartyPageFooter } from './PartyUI'

interface Repeated {
  readonly id: string
  readonly count: number
  /** Why nothing was started. */
  readonly reason: 'repairQueued' | 'repairGone' | 'repairDone' | null
}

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
  onPlan,
  revision,
  profiles
}: {
  accountFilter: ReactNode
  partyId: string
  accountId: string
  /** Hide the posts whose files are all saved. */
  missing: boolean
  onMissing: (missing: boolean) => void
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
  const posts = usePartyPages(
    JSON.stringify([partyId, accountId, missing]),
    revision,
    async (cursor) =>
      (await partyClient())['Parties.Mapped']({
        partyId,
        ...(accountId ? { accountId } : {}),
        ...(missing ? { missing } : {}),
        ...(cursor ? { cursor } : {}),
        limit: 48
      })
  )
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
  return (
    <section aria-label={t('parties.mapped')} className="party-view-content">
      <div className="party-row party-filters party-post-filters">
        {posts.data && (
          <strong>
            {t('parties.mapped')} <span className="party-count">{posts.data.total}</span>
          </strong>
        )}
        {accountFilter}
        <label className="party-check">
          <input
            checked={missing}
            onChange={(event) => onMissing(event.target.checked)}
            type="checkbox"
          />
          {t('parties.missingOnly')}
        </label>
        <p className="party-muted">
          {t(autoDownload ? 'parties.mapAutoOn' : 'parties.mapAutoOff')}
        </p>
      </div>
      <PartyError code={error} />
      <PartyError code={posts.error} retry={posts.retry} />
      {posts.data?.rows.length === 0 && (
        <EmptyPartyView
          action={
            missing ? (
              <Button onClick={() => onMissing(false)} size="sm" variant="outline">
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
          {t(missing ? 'parties.noMissingPosts' : 'parties.noMap')}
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
            <ul>
              {group.map((post) => (
                <li className="party-post" key={post.id}>
                  <div className="party-break">
                    <strong>{post.post || t('parties.untitledPost')}</strong>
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
                  <span className={post.coverage === 'saved' ? 'party-confirmed' : 'party-muted'}>
                    {post.coverage === 'unavailable'
                      ? t('parties.unavailableCopy')
                      : t(`parties.coverage_${post.coverage}`)}
                  </span>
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
                    {post.expected === null || post.saved > post.expected
                      ? t('parties.savedFiles', { count: post.saved })
                      : t('parties.postFiles', { saved: post.saved, expected: post.expected })}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
      <PartyPageFooter loading={posts.loading} more={posts.more} page={posts.data} />
    </section>
  )
}
