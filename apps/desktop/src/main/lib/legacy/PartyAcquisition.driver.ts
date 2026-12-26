import * as Effect from 'effect/Effect'
import * as S from 'effect/Schema'
import { PartyFailure, type Request } from '../../../shared/Parties.model'
import {
  DiscoveryPage,
  discordClientIdPattern,
  maigretSites,
  discoveryResponseByteLimit as maxBytes,
  type Observation
} from '../../../shared/PartyDiscovery.model'
import {
  parsePartyProfile,
  partyProviderNamespace,
  profileForAccount
} from '../../../shared/PartySourceUrls.model'
import { isPhysicalPath, readStablePhysicalFile } from '../parties/PartyFilesNode'
import type { PartyDesktop } from '../parties/PartyHost.entry'
import { observation, safeUrl } from './PartyDeclarations.driver'
import { readDeclarations } from './PartyParticipantFile.driver'
import type { makePartySidecar } from './PartySidecar.driver'

type Input = Request<'StartDiscoveryJob'>
type Status = DiscoveryPage['status']
type Account = NonNullable<ReturnType<typeof parsePartyProfile>>
interface Options {
  clientId?: string
  choose: () => Promise<string | undefined>
  code: (clientId: string, signal: AbortSignal) => Promise<URLSearchParams | null>
  sidecar: ReturnType<typeof makePartySidecar>
  fetch?: (url: string, init: RequestInit) => Promise<Response>
  declarations?: typeof readDeclarations
}

// Match the saved-response schemes in party-sidecars/worker.py before asking for a file.
const socidSites: readonly string[] = ['github', 'pinterest', 'tiktok', 'instagram']
const versions = {
  github: 'github-rest/1',
  discord: 'discord-v10/1',
  maigret: 'maigret-rules/1',
  socid: 'socid-fields/1',
  profile: 'mf2/1'
}
class Unavailable extends Error {
  readonly status: Status
  constructor(status: Status) {
    super('Unavailable source')
    this.status = status
  }
}
const text = (value: unknown): string =>
  typeof value === 'string' && value.length <= 2048 ? value : ''
const value = (item: unknown, key: string): unknown =>
  item !== null && typeof item === 'object' && key in item ? Reflect.get(item, key) : undefined
const field = (item: unknown, key: string) => text(value(item, key))
const flag = (item: unknown, key: string) => {
  const result = value(item, key)
  return typeof result === 'boolean' ? result : null
}
// The REST APIs mix JSON numbers and strings for IDs. Keep every digit, including values above 2^53.
const json = (body: string): unknown =>
  JSON.parse(
    body.replace(/"[^"\\]*(?:\\.[^"\\]*)*"|(?<![\w.+-])-?\d{16,}(?![\d.eE])/g, (part) =>
      part.startsWith('"') ? part : `"${part}"`
    )
  )
const providerId = (item: unknown) => {
  const id = value(item, 'id')
  const raw = Number.isSafeInteger(id) ? String(id) : text(id)
  return /^[A-Za-z0-9._:-]{1,160}$/.test(raw) ? raw : null
}
const loadFile = async (path: string, signal: AbortSignal) => {
  if (!(isPhysicalPath(path) && /\.(?:html?|json|txt)$/i.test(path))) {
    throw new Unavailable('unsupported')
  }
  const data = await readStablePhysicalFile(path, { maxBytes, signal })
  if (!data) {
    throw new Unavailable('unsupported')
  }
  return data
}

const discordBase = 'https://discord.com/api/v10'
const statusOf = (response: Response): Status => {
  if (
    response.status === 429 ||
    (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')
  ) {
    return 'rateLimited'
  }
  if (response.status === 401) {
    return 'private'
  }
  if (response.status === 403 || response.status === 451) {
    return 'blocked'
  }
  if (response.status === 404) {
    return 'empty'
  }
  return 'failed'
}
type Read = (url: string, init?: RequestInit) => Promise<string>

// Both readers use Octokit's typed routes through the same bounded transport.
async function githubRoutes(username: string) {
  const { Octokit } = await import('@octokit/rest')
  const { users } = new Octokit().rest
  return {
    profile: users.getByUsername.endpoint({ username }).url,
    social: users.listSocialAccountsForUser.endpoint({ username }).url
  }
}

async function github(read: Read, handle: string, records: Observation[]) {
  const account = profileForAccount({ site: 'github', account: handle })
  if (!account) {
    throw new Unavailable('unsupported')
  }
  const { profile, social } = await githubRoutes(account.account)
  const username = account.account
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }
  const user = json(await read(profile, { headers }))
  const native = providerId(user)
  if (!native || field(user, 'login').toLowerCase() !== username) {
    throw new Unavailable('failed')
  }
  // One declaration copied through GitHub, a saved h-card or a sidecar is one source.
  // The native ID remains separate evidence for detecting a recycled handle.
  const origin = `page/${account.url}`
  records.push(
    observation('github', origin, 'GitHub', field(user, 'login'), account, {
      kind: 'account',
      namespace: 'github',
      native,
      visible: true
    })
  )
  const add = (label: string, raw: string) => {
    const url = safeUrl(raw)
    if (!url || records.some((record) => record.original === url)) {
      return
    }
    records.push(
      observation('github', origin, label, url, parsePartyProfile(url), { visible: true })
    )
  }
  add('blog', field(user, 'blog'))
  const links = json(await read(social, { headers }))
  if (!Array.isArray(links)) {
    throw new Unavailable('partial')
  }
  for (const entry of links) {
    add(field(entry, 'provider') || 'social_accounts', field(entry, 'url'))
  }
}

async function discord(
  options: Options,
  read: Read,
  clientId: string,
  signal: AbortSignal,
  records: Observation[]
) {
  if (!discordClientIdPattern.test(clientId)) {
    throw new Unavailable('unsupported')
  }
  const body = await options.code(clientId, signal)
  if (!body) {
    throw new Unavailable('cancelled')
  }
  const tokens = json(
    await read('https://discord.com/api/oauth2/token', {
      method: 'POST',
      body,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    })
  )
  const token = field(tokens, 'access_token')
  if (!token || field(tokens, 'token_type').toLowerCase() !== 'bearer') {
    throw new Unavailable('failed')
  }
  const headers = { Authorization: `Bearer ${token}` }
  const user = json(await read(`${discordBase}/users/@me`, { headers }))
  const native = providerId(user)
  const profile = native ? profileForAccount({ site: 'discord', account: native }) : null
  if (!profile) {
    throw new Unavailable('failed')
  }
  const origin = `page/${profile.url}`
  records.push(
    observation('discord', origin, 'Discord', field(user, 'username'), profile, {
      kind: 'account',
      namespace: 'discord',
      native,
      verified: true
    })
  )
  const connections = json(await read(`${discordBase}/users/@me/connections`, { headers }))
  if (!Array.isArray(connections)) {
    throw new Unavailable('partial')
  }
  for (const entry of connections) {
    const name = field(entry, 'name')
    const type = field(entry, 'type')
    const id = providerId(entry)
    if (!(/^[a-z0-9_-]{1,50}$/.test(type) && name)) {
      throw new Unavailable('partial')
    }
    // YouTube, Steam and several other services return display names, not routable handles.
    const site = partyProviderNamespace(type)
    const target = ['github', 'x', 'instagram', 'tiktok'].includes(site)
      ? profileForAccount({ site, account: name.replace(/^@/, '') })
      : null
    const visible = value(entry, 'visibility')
    const twoWay = flag(entry, 'two_way_link')
    records.push(
      observation('discord', origin, type, name, target, {
        namespace: id ? site : null,
        native: id,
        revoked: flag(entry, 'revoked'),
        visible: visible === 1 || visible === 0 ? visible === 1 : null,
        verified: flag(entry, 'verified'),
        ...(twoWay === null ? {} : { twoWay })
      })
    )
  }
}

const lookupUrl = async (account: Account) => {
  switch (account.site) {
    case 'github':
      return (await githubRoutes(account.account)).profile
    case 'pinterest':
    case 'tiktok':
      return account.url
    case 'vsco':
      return `https://vsco.co/${account.account}`
    default:
      throw new Unavailable('unsupported')
  }
}

async function acquire(
  options: Options,
  input: Input,
  site: string,
  signal: AbortSignal
): Promise<DiscoveryPage> {
  let requests = 0
  let bytes = 0
  let partial = false
  const records: Observation[] = []
  const read: Read = async (url, init = {}) => {
    if (requests >= 3) {
      throw new Unavailable('partial')
    }
    signal.throwIfAborted()
    requests += 1
    const response = await (options.fetch ?? fetch)(url, {
      ...init,
      redirect: 'manual',
      credentials: 'omit',
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])
    })
    if (response.status !== 200 || !response.body) {
      await response.body?.cancel()
      throw new Unavailable(statusOf(response))
    }
    if (response.headers.get('link')?.includes('rel="next"')) {
      partial = true
    }
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      for (;;) {
        const chunk = await reader.read()
        if (chunk.done) {
          break
        }
        size += chunk.value.byteLength
        if (size > maxBytes) {
          bytes += maxBytes
          throw new Unavailable('partial')
        }
        chunks.push(chunk.value)
      }
    } finally {
      await reader.cancel()
    }
    bytes += size
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  }
  const result = (status: Status): DiscoveryPage => ({
    requests,
    bytes,
    status,
    observations: records.slice(0, 100)
  })
  try {
    const source = input.source
    if (source === 'discord') {
      await discord(options, read, input.clientId ?? options.clientId ?? '', signal, records)
    } else if (source === 'github') {
      await github(read, input.handle ?? '', records)
    } else {
      const remote = source === 'maigret'
      if (source !== 'profile' && !options.sidecar.ready()) {
        return result('unsupported')
      }
      const account = remote
        ? profileForAccount({ site, account: input.handle ?? '' })
        : parsePartyProfile(input.url ?? '')
      const supported: readonly string[] = remote ? maigretSites : socidSites
      if (source !== 'profile' && !(account && supported.includes(account.site))) {
        return result('unsupported')
      }
      let body = ''
      if (!remote) {
        const file = input.file
        if (!file) {
          return result('cancelled')
        }
        signal.throwIfAborted()
        const data = await loadFile(file, signal)
        bytes = data.length
        body = new TextDecoder('utf-8', { fatal: true }).decode(data)
      }
      if (source === 'profile') {
        const links = await (options.declarations ?? readDeclarations)(
          body,
          input.url ?? '',
          signal
        )
        if (links === null) {
          return result('unsupported')
        }
        records.push(...links)
      } else if (account) {
        const url = remote || account.site === 'github' ? await lookupUrl(account) : account.url
        if (remote) {
          body = await read(url)
        }
        const parsed = await options.sidecar.parse(
          {
            tool: source,
            site: account.site,
            handle: account.account,
            url,
            status: 200,
            body
          },
          signal
        )
        if (parsed.status !== 'complete') {
          return result(parsed.status)
        }
        if (parsed.handle?.toLowerCase() !== account.account) {
          return result('blocked')
        }
        records.push(
          observation(source, `page/${account.url}`, account.site, parsed.handle, account, {
            kind: 'account',
            namespace: parsed.native ? account.site : null,
            native: parsed.native
          })
        )
      }
    }
    return result(
      partial || records.length > 100 ? 'partial' : records.length ? 'complete' : 'empty'
    )
  } catch (error) {
    if (signal.aborted) {
      return { requests, bytes, status: 'cancelled', observations: [] }
    }
    return result(
      records.length ? 'partial' : error instanceof Unavailable ? error.status : 'failed'
    )
  }
}

/** No reader runs on refresh. Only a reserved, owner-initiated job can call read. */
export function makeAcquisition(options: Options): NonNullable<PartyDesktop['discovery']> {
  return {
    tools: Effect.sync(() => ({
      discord: discordClientIdPattern.test(options.clientId ?? ''),
      sidecars: options.sidecar.ready(),
      sites: maigretSites
    })),
    version: (source) => versions[source],
    choose: (input) =>
      Effect.tryPromise({
        try: async () => {
          if (input.source === 'socid') {
            const account = parsePartyProfile(input.url ?? '')
            if (!(account && socidSites.includes(account.site) && options.sidecar.ready())) {
              return { status: 'unsupported' as const }
            }
          }
          const file = await options.choose()
          return file ? { file } : { status: 'cancelled' as const }
        },
        catch: () => PartyFailure.make({ code: 'unavailable' })
      }),
    read: (input, site) =>
      Effect.tryPromise({
        try: async (signal) => {
          const result = await acquire(options, input, site, signal)
          if (!S.is(DiscoveryPage)(result)) {
            throw new Unavailable('failed')
          }
          return result
        },
        catch: () => PartyFailure.make({ code: 'unavailable' })
      })
  }
}
