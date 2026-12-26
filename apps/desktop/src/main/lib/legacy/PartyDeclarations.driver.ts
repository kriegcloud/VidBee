import type { Observation } from '../../../shared/PartyDiscovery.model'
import { parsePartyProfile } from '../../../shared/PartySourceUrls.model'

type Account = NonNullable<ReturnType<typeof parsePartyProfile>>

export const safeUrl = (raw: string) => {
  if (!(/^https?:\/\//i.test(raw) && URL.canParse(raw))) {
    return ''
  }
  const url = new URL(raw)
  if (url.username || url.password || url.port || url.hostname === 'localhost') {
    return ''
  }
  // Some profile routes carry the identity in the query. The profile parser
  // returns the canonical address without tracking or unrelated parameters.
  const profile = parsePartyProfile(url.href)
  if (profile) {
    return profile.url.length <= 2048 ? profile.url : ''
  }
  url.hash = ''
  url.search = ''
  return url.href.length <= 2048 ? url.href : ''
}

export const observation = (
  source: Observation['source'],
  origin: string,
  label: string,
  raw: string,
  profile: Account | null,
  attributes: Partial<Observation> = {}
): Observation => ({
  kind: profile ? 'declared' : 'fact',
  source,
  origin,
  label,
  original: raw,
  value: profile?.account ?? raw,
  url: profile?.url ?? '',
  native: null,
  namespace: null,
  savedId: null,
  observed: null,
  visible: null,
  verified: null,
  revoked: null,
  ...attributes
})

// Read declarations only. Do not follow links, run scripts, load images or treat a normal link as rel=me.
export async function declaredProfiles(body: string, url: string): Promise<Observation[] | null> {
  const [{ load }, { mf2 }, { getDomain }] = await Promise.all([
    import('cheerio/slim'),
    import('microformats-parser'),
    import('tldts')
  ])
  const baseUrl = safeUrl(url)
  if (!(baseUrl && getDomain(baseUrl, { allowPrivateDomains: true }))) {
    return null
  }
  const page = load(body)
  page('script,style,iframe,base,template,noscript').remove()
  const declarations = mf2(page.html(), { baseUrl })
  const origin = `page/${parsePartyProfile(baseUrl)?.url ?? baseUrl}`
  const records: Observation[] = []
  const own = parsePartyProfile(baseUrl)?.url
  const add = (label: string, raw: string) => {
    if (records.length > 100) {
      return
    }
    const address = safeUrl(raw)
    const profile = parsePartyProfile(address)
    if (profile && profile.url !== own && !records.some((row) => row.url === profile.url)) {
      records.push(observation('profile', origin, label, address, profile))
    }
  }
  for (const raw of declarations.rels.me ?? []) {
    add('rel=me', raw)
  }
  for (const card of declarations.items) {
    if (!card.type?.includes('h-card')) {
      continue
    }
    for (const raw of card.properties.url ?? []) {
      if (typeof raw === 'string') {
        add('h-card', raw)
      }
    }
  }
  return records
}
