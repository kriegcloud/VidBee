import * as Arr from 'effect/Array'
import type { Profile } from '../../../../shared/Parties.model'
import {
  parsePartyPost,
  parsePartyProfile,
  profileForAccount
} from '../../../../shared/PartySourceUrls.model'
import { partyAccountBatchLimit } from './PartyAccounts.model'

/** Strip incidental URL data before putting a profile in the route or an RPC payload. */
export const partyProfileLink = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length <= 2048
    ? parsePartyProfile(value.trim())?.url
    : undefined

/** Read the profile addresses of one route value. A batch holds as many as one account draft. */
export const partyProfileLinks = (value: unknown): string[] =>
  typeof value === 'string'
    ? Arr.dedupe(value.split(/\s+/).flatMap((part) => partyProfileLink(part) ?? [])).slice(
        0,
        partyAccountBatchLimit
      )
    : []

export const validatePartyLinkSearch = (search: Record<string, unknown>): { link?: string } => {
  const links = partyProfileLinks(search.link)
  return links.length === 0 ? {} : { link: links.join('\n') }
}

/** Use the actual source URL, including an explicit author on a post when available. */
export const historyPartyProfile = (
  value: string | null | undefined,
  origin?: string
): string | undefined => {
  if (origin === 'subscription' || !value || value.length > 2048) {
    return undefined
  }
  const direct = partyProfileLink(value)
  if (direct) {
    return direct
  }
  const post = parsePartyPost(value)
  return post?.author
    ? profileForAccount({ site: post.site, account: post.author })?.url
    : undefined
}

const groupProfiles = new WeakMap<object, string | undefined>()

/**
 * A presentation group is not evidence. Require every actual source to agree. The list builds new
 * record arrays when a download changes, so the answer is kept with the array.
 */
export const groupPartyProfile = (
  records: readonly { readonly url: string; readonly origin?: string }[]
): string | undefined => {
  if (groupProfiles.has(records)) {
    return groupProfiles.get(records)
  }
  const first = historyPartyProfile(records[0]?.url, records[0]?.origin)
  const profile =
    first && records.every((record) => historyPartyProfile(record.url, record.origin) === first)
      ? first
      : undefined
  groupProfiles.set(records, profile)
  return profile
}

export const subscriptionPartyProfile = (sourceKind: string, sourceUrl: unknown) =>
  sourceKind === 'profile' ? partyProfileLink(sourceUrl) : undefined

export const isPartyShortcut = (profile: Profile) =>
  (profile.state === 'unclaimed' && profile.owner === null) ||
  (profile.state === 'claimed' && profile.owner !== null)

/** A failed or cancelled download has no file to link. Retrying it makes it linkable again. */
export const canLinkToParty = ({ status }: { status: string }): boolean =>
  status !== 'error' && status !== 'cancelled'
