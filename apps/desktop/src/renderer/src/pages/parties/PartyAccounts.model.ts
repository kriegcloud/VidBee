import * as A from 'effect/Array'
import * as HashMap from 'effect/HashMap'
import type { AccountPreview, PartyWebsite, Profile } from '../../../../shared/Parties.model'
import {
  type AddressProblem,
  classifyPartyAddress,
  websiteHost
} from '../../../../shared/PartyAddresses.model'

export const isLiveProfile = (profile: Pick<Profile, 'standing'>) => profile.standing === 'live'

export const partyAccountBatchLimit = 100

/** Take an address out of the sentence around it. A bracket that the address itself opened stays. */
const withoutPunctuation = (word: string) => {
  const address = word.replace(/^[<("']+/u, '')
  let unopened = address.split(')').length - address.split('(').length
  let end = address.length
  for (; end > 0; end -= 1) {
    const last = address.charAt(end - 1)
    if (last === ')' && unopened > 0) {
      unopened -= 1
    } else if (!`>"',;.`.includes(last)) {
      break
    }
  }
  return address.slice(0, end)
}

/** The marks without a width that chats and web pages put around or into an address. */
const invisible = /[\u200b\u200e\u200f\u2060]/gu

/**
 * The marks that join two addresses, spaces, and the marks that isolate an address in right-to-left text.
 * A joining mark inside one address does not split it.
 * A run of joining marks is read from its start only, so a long one takes no time.
 */
const separators =
  /(?<![,;|、\u200b\u200e\u200f\u2060\u2066-\u2069])[,;|、\u200b\u200e\u200f\u2060\u2066-\u2069]+(?=https?:\/\/)|[\s\u2066-\u2069]+/iu

export const accountDraftUrls = (input: string): string[] =>
  A.dedupe(
    input
      .split(separators)
      .map((word) => withoutPunctuation(word.replace(invisible, '')))
      .filter(Boolean)
  )

export const canPreviewAccountUrls = (urls: readonly string[]): boolean =>
  urls.length > 0 && urls.length <= partyAccountBatchLimit

/** Pasted addresses by what they are. Each one keeps its input, so what is not saved can stay in the box. */
export interface PastedAddresses {
  accounts: { input: string; url: string }[]
  websites: { input: string; url: string; key: string }[]
  problems: { input: string; reason: AddressProblem }[]
}

export const sortPastedAddresses = (inputs: readonly string[]): PastedAddresses => {
  const sorted: PastedAddresses = { accounts: [], websites: [], problems: [] }
  // A longer batch cannot be sent, so nothing needs the rest.
  for (const input of inputs.slice(0, partyAccountBatchLimit)) {
    const address = classifyPartyAddress(input)
    if (address.kind === 'account') {
      sorted.accounts.push({ input, url: address.profile.url })
    } else if (address.kind === 'problem') {
      sorted.problems.push({ input, reason: address.reason })
    } else if (!sorted.websites.some(({ key }) => key === address.key)) {
      sorted.websites.push({ input, url: address.url, key: address.key })
    }
  }
  return sorted
}

/** The key that a saved website shares with every other spelling of its address. */
export const savedWebsiteKey = (url: string): string => {
  const address = classifyPartyAddress(url)
  return address.kind === 'website' ? address.key : url
}

type NamedWebsite = Pick<PartyWebsite, 'id' | 'label' | 'url'>
const websiteName = ({ label, url }: NamedWebsite) => label ?? websiteHost(url)
const fullWebsiteName = ({ label, url }: NamedWebsite) => {
  const page = savedWebsiteKey(url)
  return label ? `${label} · ${page}` : page
}

/** One name per website. Websites that would get the same name also show the page they open. */
export const websiteNames = (
  websites: readonly NamedWebsite[]
): HashMap.HashMap<string, string> => {
  let named = websites.map((website) => ({ website, name: websiteName(website) }))
  // The page of one website can be the label of another, which then needs its full name too. A party has
  // each page only once, so full names differ and this ends.
  while (true) {
    const same = A.groupBy(named, ({ name }) => name)
    const next = named.map(({ name, website }) => ({
      website,
      name: (same[name]?.length ?? 0) > 1 ? fullWebsiteName(website) : name
    }))
    if (next.every(({ name }, index) => name === named[index]?.name)) {
      return HashMap.fromIterable(next.map(({ name, website }) => [website.id, name] as const))
    }
    named = next
  }
}

/** A profile that a link never takes: it stands for no account, or another party holds it. */
export const isRefusedProfile = (row: Pick<Profile, 'owner' | 'state'>, partyId: string): boolean =>
  row.state === 'invalid' ||
  row.state === 'ambiguous' ||
  (row.owner !== null && row.owner.id !== partyId)

/** A preview can be newer than the last status poll in this window. Without a token it changes nothing. */
export const accountPreviewToken = (
  preview: Pick<AccountPreview, 'revision' | 'token'> | undefined,
  revision: number
): string | null => (preview && preview.revision >= revision ? preview.token : null)
