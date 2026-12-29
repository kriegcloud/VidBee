import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { parsePartyProfile } from '../../../shared/PartySourceUrls.model'
import { getDatabaseConnection } from '../database'
import type { Store } from '../parties/PartyStore'
import type { RouteHost } from './PartyDestinations.driver'

const urls = S.decodeUnknownSync(S.Array(S.Struct({ url: S.String })))
const Author = S.Struct({ site: S.String, account: S.String })
type Author = typeof Author.Type

/** Find the profile that a subscription download came from. Several profiles for one task decide nothing. */
export const subscriptionProfile = (taskId: string, subscriptionId?: string) => {
  const db = getDatabaseConnection().sqlite
  const selected = subscriptionId
    ? db
        .prepare("SELECT source_url url FROM subscriptions WHERE source_kind='profile' AND id=?")
        .all(subscriptionId)
    : db
        .prepare(`SELECT DISTINCT s.source_url url FROM subscription_items i
              JOIN subscriptions s ON i.subscription_id=s.id
              WHERE i.task_id=? AND s.source_kind='profile' LIMIT 2`)
        .all(taskId)
  const rows = urls(selected)
  return rows.length === 1 ? parsePartyProfile(rows[0].url) : null
}

const library: { open?: Store } = {}
/** Remember the open library. A dispatch borrows its connection and never opens one of its own. */
export const lendLibrary = (db: Store): void => {
  library.open = db
}

/** The account that a mapped post belongs to. Tagged posts show an account but come from another one. */
const mappedAuthor = (site: string, post: string): Author | null => {
  if (!library.open) {
    return null
  }
  const rows = Effect.runSync(
    library.open.rows(
      Author,
      `SELECT DISTINCT a.site,a.handle account FROM mapped_post m JOIN account a ON a.id=m.observed_id
        WHERE m.post=? AND a.standing='live' AND a.site=? AND m.listing<>'tagged' LIMIT 2`,
      post,
      site
    )
  )
  return rows.length === 1 ? rows[0] : null
}

/** A lookup that fails must not stop a download. It then goes to the folder that applies without it. */
const orNull = <A>(find: () => A | null): A | null => {
  try {
    return find()
  } catch {
    return null
  }
}

/** Answer what a dispatch asks about the owner of a download. */
export const partyRouteHost = (general: () => string): RouteHost => ({
  general,
  subscription: (taskId, subscriptionId) =>
    orNull(() => subscriptionProfile(taskId, subscriptionId)),
  linked: ({ site, account }) =>
    orNull(() => {
      if (!library.open) {
        return false
      }
      const owners = Effect.runSync(
        library.open.rows(
          S.Struct({ party: S.String }),
          `SELECT DISTINCT c.party_id party FROM account a JOIN claim c ON c.account_id=coalesce(a.canonical,a.id)
            WHERE a.site=? AND a.handle=? AND a.standing='live' AND (a.canonical IS NULL OR NOT EXISTS(
              SELECT 1 FROM account b WHERE b.site=a.site AND b.handle=a.handle AND b.standing='live'
                AND b.canonical IS NULL)) LIMIT 2`,
          site,
          account
        )
      )
      return owners.length === 1
    }) === true,
  author: (site, post) => orNull(() => mappedAuthor(site, post))
})

const SavedImage = S.Struct({
  path: S.String,
  sha: S.String,
  member: S.String,
  post: S.String
})

/** A remap may add provenance only to files the library already verified for this account. */
export const verifiedPartyImages = (site: string, account: string) => {
  if (!library.open) {
    return []
  }
  return Effect.runSync(
    library.open.rows(
      SavedImage,
      `SELECT DISTINCT o.path,c.sha,b.member,b.post
       FROM account a JOIN observation b ON b.observed_id=a.id
       JOIN occurrence o ON o.id=b.occurrence_id JOIN content c ON c.id=o.item_id
       WHERE a.site=? AND a.handle=? AND a.standing='live' AND b.state='supported'
       AND o.available=1 AND o.current=1 AND c.kind='image' AND c.sha IS NOT NULL`,
      site,
      account
    )
  )
}
