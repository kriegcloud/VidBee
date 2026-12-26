import { createHash } from 'node:crypto'
import { crc32, inflateRawSync } from 'node:zlib'
import * as MutableHashMap from 'effect/MutableHashMap'
import * as MutableHashSet from 'effect/MutableHashSet'
import * as Option from 'effect/Option'
import ICAL from 'ical.js'
import { parsePhoneNumberFromString } from 'libphonenumber-js'
import type { ParticipantData } from '../../../shared/PartyDiscovery.model'
import { parsePartyProfile, partyProviderNamespace } from '../../../shared/PartySourceUrls.model'

export interface ParticipantRecord {
  category: 'contact' | 'profile' | 'connections' | 'media'
  group: string
  member?: string
  kind: 'account' | 'fact' | 'follows' | 'followedBy' | 'media' | 'declared' | 'mention'
  origin: string
  original: string
  label: string
  value: string
  url: string
  observed: number | null
  namespace: string | null
  native: string | null
}

export interface ParticipantResult extends Omit<ParticipantData, 'rows'> {
  rows: ParticipantRecord[]
}

const MIB = 1024 * 1024
const MAX_INPUT_BYTES = 24 * MIB
const MAX_ROWS = 5000
const MAX_TEXT = 2048
const MAX_ID = 512
const MAX_GROUP = 160
const MAX_ENTRIES = 10_000
const MAX_EXPANDED_BYTES = 128 * MIB
const MAX_MEMBER_BYTES = 32 * MIB
const MAX_PARSED_BYTES = 64 * MIB
const MAX_RATIO = 100
const RATIO_FLOOR_BYTES = 64 * 1024

type Json = Record<string, unknown>
type Draft = Pick<ParticipantRecord, 'category' | 'group' | 'kind' | 'original' | 'label'> &
  Partial<ParticipantRecord> & { origin: string; value: string }

/** Every failure leaves the module as one generic message, without paths or file contents. */
const invalid = (): Error => new Error('Invalid participant input')

const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const field = (value: unknown, key: string): unknown =>
  isRecord(value) && Object.hasOwn(value, key) ? value[key] : undefined

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

const list = (value: unknown): unknown[] => {
  if (!Array.isArray(value)) {
    throw invalid()
  }
  return value
}

const digest = (...parts: string[]): string =>
  createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)

const clip = (value: string, max: number): string => {
  if (value.length <= max) {
    return value
  }
  // Never leave half of a surrogate pair at the cut.
  const last = value.charCodeAt(max - 1)
  return value.slice(0, last >= 0xd8_00 && last <= 0xdb_ff ? max - 1 : max)
}

const webUrl = (value: string): string => {
  if (!/^https?:\/\//i.test(value) || value.length > MAX_TEXT || !URL.canParse(value)) {
    return ''
  }
  const url = new URL(value)
  return url.username || url.password || url.href.length > MAX_TEXT ? '' : url.href
}

/** Accept a number only when it states its own country. Addresses do not establish one. */
const phone = (raw: string): string => {
  const context = /;phone-context=(\+\d{1,3})(?:;|$)/i.exec(raw)?.[1]
  const number = raw
    .replace(/^tel:/i, '')
    .replace(/;phone-context=[^;]*/i, '')
    .trim()
  const international = number.startsWith('+') ? number : context && `${context}${number}`
  const parsed = international ? parsePhoneNumberFromString(international) : undefined
  if (!parsed?.isValid()) {
    return number
  }
  return parsed.ext ? `${parsed.number} ext. ${parsed.ext}` : parsed.number
}

const collect = () => {
  const rows: ParticipantRecord[] = []
  const origins = MutableHashSet.empty<string>()
  const sections: { category: ParticipantRecord['category']; partial: boolean }[] = []
  // Presence is independent of the number of usable fields in an export.
  const mark = (category: ParticipantRecord['category'], partial = false): void => {
    const existing = sections.find((entry) => entry.category === category)
    if (existing) {
      existing.partial ||= partial
    } else {
      sections.push({ category, partial })
    }
  }
  const add = (draft: Draft): void => {
    if (MutableHashSet.has(origins, draft.origin)) {
      return
    }
    if (rows.length === MAX_ROWS) {
      mark(draft.category, true)
      return
    }
    MutableHashSet.add(origins, draft.origin)
    // A shortened identifier would name something else, so an oversized one is dropped whole.
    const identified =
      draft.native && draft.namespace
        ? draft.native.length <= MAX_ID && draft.namespace.length <= MAX_ID
        : false
    mark(
      draft.category,
      Boolean(draft.native && !identified) ||
        [draft.original, draft.label, draft.value].some((value) => value.length > MAX_TEXT)
    )
    rows.push({
      category: draft.category,
      group: clip(draft.group, MAX_GROUP),
      ...(draft.member ? { member: draft.member } : {}),
      kind: draft.kind,
      origin: draft.origin,
      original: clip(draft.original, MAX_TEXT),
      label: clip(draft.label, MAX_TEXT),
      value: clip(draft.value, MAX_TEXT),
      url: draft.url ?? '',
      observed: draft.observed ?? null,
      namespace: identified ? (draft.namespace ?? null) : null,
      native: identified ? (draft.native ?? null) : null
    })
  }
  return { rows, sections, mark, add }
}
type Collector = ReturnType<typeof collect>

/** Quote long integers before parsing, because numeric platform ids exceed double precision. */
const parseJson = (source: string): unknown =>
  JSON.parse(
    source.replace(/"[^"\\]*(?:\\.[^"\\]*)*"|(?<![\w.+-])-?\d{16,}(?![\d.eE])/g, (token) =>
      token.startsWith('"') ? token : `"${token}"`
    )
  )

const decodeUtf8 = (bytes: Uint8Array): string =>
  new TextDecoder('utf-8', { fatal: true }).decode(bytes)

// Contacts

interface ContactProperty {
  name: string
  params: Json
  values: string[]
  original: string
}

const contactLabels: Json = {
  fn: 'Name',
  n: 'Full name',
  nickname: 'Nickname',
  tel: 'Phone',
  email: 'Email',
  adr: 'Address',
  org: 'Organization',
  title: 'Title',
  role: 'Role',
  bday: 'Birthday',
  anniversary: 'Anniversary',
  gender: 'Gender',
  note: 'Note',
  url: 'Website',
  impp: 'Messaging',
  uid: 'UID',
  categories: 'Category',
  related: 'Related',
  socialprofile: 'Social profile',
  'x-socialprofile': 'Social profile'
}
/** Structure and binary properties that carry no selectable statement about the person. */
const skippedProperties =
  /^(?:version|prodid|rev|photo|logo|sound|key|xml|clientpidmap|source|x-ablabel|x-abadr|x-abuid|x-imagetype|x-imagehash)$/
const declaredProperties =
  /^(?:url|impp|socialprofile|x-socialprofile|x-(?:aim|icq|jabber|msn|yahoo|skype|skype-username|google-talk|qq|twitter|facebook|instagram|linkedin|telegram))$/

const flatten = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value.flatMap(flatten)
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return [String(value)]
  }
  if (value === null || value === undefined) {
    return []
  }
  throw invalid()
}

const parameter = (property: ContactProperty, key: string): string =>
  flatten(field(property.params, key))[0] ?? ''

const jcardProperties = (card: unknown): ContactProperty[] => {
  const parts = list(card)
  if (parts.length < 2 || text(parts[0]).toLowerCase() !== 'vcard') {
    throw invalid()
  }
  return list(parts[1]).map((entry) => {
    const property = list(entry)
    const [name, params, type, ...values] = property
    if (typeof name !== 'string' || !isRecord(params) || typeof type !== 'string') {
      throw invalid()
    }
    if (!(name && values.length)) {
      throw invalid()
    }
    const [only] = values
    return {
      name: name.toLowerCase(),
      params,
      values: flatten(values),
      original: values.length === 1 && typeof only === 'string' ? only : JSON.stringify(values)
    }
  })
}

const decodeQuotedPrintable = (value: string, charset: string): string => {
  // An encoded semicolon is content, while a plain one still separates components.
  const bytes = Buffer.from(
    value
      .replace(/[=]3B/gi, '\\;')
      .replace(/[=]([0-9a-f]{2})/gi, (_match, code: string) =>
        String.fromCharCode(Number.parseInt(code, 16))
      ),
    'latin1'
  )
  return new TextDecoder(charset || 'utf-8', { fatal: true }).decode(bytes).replace(/\r?\n/g, '\\n')
}

/** Position of the value separator, ignoring colons inside quoted parameters. */
const valueStart = (line: string): number => {
  let quoted = false
  for (let index = 0; index < line.length; index += 1) {
    if (line[index] === '"') {
      quoted = !quoted
    } else if (line[index] === ':' && !quoted) {
      return index
    }
  }
  throw invalid()
}

/** Rewrite vCard 2.1 bare parameters and quoted-printable values into the form ical.js reads. */
const modernLine = (line: string): string => {
  const split = valueStart(line)
  const header = line.slice(0, split)
  if (header.includes('"')) {
    return line
  }
  const [name, ...params] = header.split(';')
  let charset = ''
  let printable = false
  const kept = params.flatMap((param) => {
    if (/^(?:ENCODING=)?QUOTED-PRINTABLE$/i.test(param)) {
      printable = true
      return []
    }
    if (/^CHARSET=/i.test(param)) {
      charset = param.slice(8)
      return []
    }
    if (/^BASE64$/i.test(param)) {
      return ['ENCODING=BASE64']
    }
    return param.includes('=') ? [param] : [`TYPE=${param}`]
  })
  const value = line.slice(split + 1)
  return `${[name, ...kept].join(';')}:${printable ? decodeQuotedPrintable(value, charset) : value}`
}

const unfold = (source: string): string[] => {
  const lines: string[] = []
  let parts: string[] = []
  let printable = false
  const flush = () => {
    const line = parts.join('')
    if (line.trim()) {
      lines.push(line)
    }
  }
  for (const line of source.split(/\r\n|\n|\r/)) {
    const last = parts.at(-1)
    if (last !== undefined && /^[ \t]/.test(line)) {
      parts.push(line.slice(1))
    } else if (printable && last?.endsWith('=')) {
      parts[parts.length - 1] = last.slice(0, -1)
      parts.push(line)
    } else {
      flush()
      parts = [line]
      printable = /^[^:]*;(?:ENCODING=)?QUOTED-PRINTABLE[;:]/i.test(line)
    }
  }
  flush()
  return lines
}

/** ical.js leaves escaped semicolons in plain text, and leaves extension properties untouched. */
const unescapeText = (name: string, value: string): string => {
  if (/^(?:n|adr|org|gender)$/.test(name)) {
    return value
  }
  return name.startsWith('x-') || declaredProperties.test(name)
    ? value.replace(/\\([\\,;:n])/gi, (_match, code: string) => (/n/i.test(code) ? '\n' : code))
    : value.replaceAll('\\;', ';')
}

const vcards = (source: string): ContactProperty[][] => {
  const cards: ContactProperty[][] = []
  let lines: string[] | undefined
  for (const line of unfold(source)) {
    const marker = line.trim().toUpperCase()
    if (marker === 'BEGIN:VCARD' && !lines) {
      lines = []
    } else if (marker === 'END:VCARD' && lines) {
      const parsed: unknown = ICAL.parse(
        ['BEGIN:VCARD', ...lines.map(modernLine), 'END:VCARD'].join('\r\n')
      )
      const properties = jcardProperties(parsed)
      if (properties.length !== lines.length) {
        throw invalid()
      }
      // ical.js reformats dates and escapes, so the original comes from the source line.
      cards.push(
        properties.map((property, index) => {
          const raw = lines?.[index] ?? ''
          return {
            ...property,
            values: property.values.map((value) => unescapeText(property.name, value)),
            original: raw.slice(valueStart(raw) + 1)
          }
        })
      )
      lines = undefined
    } else if (lines && !/^(?:BEGIN|END):/.test(marker)) {
      lines.push(line)
    } else {
      throw invalid()
    }
  }
  if (lines || !cards.length) {
    throw invalid()
  }
  return cards
}

const contactName = (card: ContactProperty[]): string => {
  for (const name of ['fn', 'n', 'org', 'nickname', 'email']) {
    const property = card.find((entry) => entry.name === name)
    const value = property && contactValues(property)[0]?.trim()
    if (value) {
      return value
    }
  }
  return ''
}

const contactValues = (property: ContactProperty): string[] => {
  const { name, values } = property
  if (name === 'nickname' || name === 'categories') {
    return values
  }
  if (name === 'n') {
    const [family = '', given = '', middle = '', prefix = '', suffix = ''] = values
    return [[prefix, given, middle, family, suffix].filter(Boolean).join(' ')]
  }
  if (name === 'tel') {
    return [phone(values.join(''))]
  }
  if (name === 'note') {
    return [values.join(',')]
  }
  const joined = values.filter(Boolean).join(', ')
  return [declaredProperties.test(name) ? joined.replace(/^x-apple:/i, '') : joined]
}

const revision = (card: ContactProperty[]): number | null => {
  const raw = card.find((entry) => entry.name === 'rev')?.values[0] ?? ''
  // A date without a zone does not identify one instant.
  const time = /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:?\d\d)$/.test(raw) ? Date.parse(raw) : Number.NaN
  return Number.isNaN(time) || time < 0 ? null : time
}

const addContacts = (
  cards: ContactProperty[][],
  { add, rows, sections, mark }: Collector
): void => {
  mark('contact')
  const seen = MutableHashSet.empty<string>()
  const identities = MutableHashMap.empty<string, number>()
  const groups = MutableHashMap.empty<string, number>()
  const occurrence = (
    counts: MutableHashMap.MutableHashMap<string, number>,
    key: string
  ): number => {
    const count = (Option.getOrUndefined(MutableHashMap.get(counts, key)) ?? 0) + 1
    MutableHashMap.set(counts, key, count)
    return count
  }
  for (const card of cards) {
    if (rows.length === MAX_ROWS && sections.some((item) => item.partial)) {
      return
    }
    const content = digest(JSON.stringify(card))
    if (MutableHashSet.has(seen, content)) {
      continue
    }
    MutableHashSet.add(seen, content)
    const name = contactName(card) || 'Contact'
    const uid = card.find((entry) => entry.name === 'uid')?.values.join('') ?? ''
    const identity = uid ? digest('uid', uid) : digest('name', name)
    const repeated = occurrence(identities, identity)
    const contact = `contact:${identity}${repeated > 1 ? `:${repeated}` : ''}`
    const base = clip(name, MAX_GROUP - 8)
    const sameName = occurrence(groups, base)
    const group = sameName > 1 ? `${base} (${sameName})` : base
    const observed = revision(card)
    const customLabels = MutableHashMap.fromIterable<string, string>(
      card
        .filter((entry) => entry.name === 'x-ablabel' && parameter(entry, 'group'))
        .map((entry) => [
          parameter(entry, 'group').toLowerCase(),
          entry.values.join('').replace(/^_\$!<(.*)>!\$_$/, '$1')
        ])
    )
    for (const property of card) {
      const binary = /^(?:b|base64)$/i.test(parameter(property, 'encoding'))
      if (binary || skippedProperties.test(property.name)) {
        continue
      }
      const declared = declaredProperties.test(property.name)
      const types = flatten(field(property.params, 'type')).filter(
        (type) => !/^(?:pref|internet)$/i.test(type)
      )
      const custom = Option.getOrUndefined(
        MutableHashMap.get(customLabels, parameter(property, 'group').toLowerCase())
      )
      const declaredService = parameter(property, 'service-type')
      const details = custom
        ? [custom]
        : types.length
          ? types
          : declaredService
            ? [declaredService]
            : []
      const label = text(field(contactLabels, property.name)) || property.name
      const account = declared ? parameter(property, 'x-userid') : ''
      const service = declaredService || types[0]
      const values = contactValues(property)
      for (const value of values) {
        if (!value.trim()) {
          continue
        }
        const namespace = account
          ? (service && partyProviderNamespace(service)) || parsePartyProfile(value)?.site
          : undefined
        const fieldId = namespace
          ? digest(property.name, value, namespace, account)
          : digest(property.name, value)
        add({
          category: 'contact',
          group,
          kind: declared ? 'declared' : 'fact',
          origin: `${contact}:${fieldId}`,
          // Nicknames and categories are individually selectable. Do not copy their siblings.
          original: values.length === 1 ? property.original : value,
          label: details.length ? `${label} (${details.join(', ')})` : label,
          value,
          url: declared ? webUrl(value) : '',
          observed,
          ...(property.name === 'uid' ? { namespace: 'vcard:uid', native: uid } : {}),
          ...(namespace ? { namespace, native: account } : {})
        })
      }
    }
  }
}

// Instagram

type Section = 'profile' | 'followedBy' | 'follows' | { media: string }

const categoryFor = (section: Section): ParticipantRecord['category'] =>
  section === 'profile' ? 'profile' : typeof section === 'string' ? 'connections' : 'media'

const sectionsByKey: Record<string, Section> = {
  profile_user: 'profile',
  relationships_followers: 'followedBy',
  relationships_following: 'follows',
  ig_posts: { media: 'Post' },
  ig_reels_media: { media: 'Reel' },
  ig_stories: { media: 'Story' },
  ig_profile_picture: { media: 'Profile photo' },
  ig_igtv_media: { media: 'IGTV video' },
  ig_archived_post_media: { media: 'Archived post' },
  ig_other_media: { media: 'Other media' }
}
const sectionsByName: Record<string, Section> = {
  personal_information: 'profile',
  followers: 'followedBy',
  following: 'follows',
  posts: { media: 'Post' },
  reels: { media: 'Reel' },
  stories: { media: 'Story' },
  profile_photos: { media: 'Profile photo' },
  igtv_videos: { media: 'IGTV video' },
  archived_posts: { media: 'Archived post' },
  other_content: { media: 'Other media' }
}
const sectionNamed = (name: string): Section | undefined => {
  const base = (name.split(/[/\\]/).at(-1) ?? '').toLowerCase()
  if (!base.endsWith('.json')) {
    return
  }
  const key = base
    .slice(0, -5)
    .replace(/ ?\(\d+\)$/, '')
    .replace(/_\d+$/, '')
  return Object.hasOwn(sectionsByName, key) ? sectionsByName[key] : undefined
}

/** Instagram writes UTF-8 bytes as separate escaped characters. Undo that only when it is exact. */
const readable = (value: string): string => {
  if (!/[\u0080-\u00ff]/.test(value) || /[\u0100-\uffff]/.test(value)) {
    return value
  }
  try {
    return decodeUtf8(Buffer.from(value, 'latin1'))
  } catch {
    return value
  }
}

const epoch = (value: unknown): number | null => {
  const time = Number(value)
  if (typeof value === 'boolean' || !Number.isFinite(time) || time <= 0) {
    return null
  }
  const milliseconds = Math.trunc(time < 100_000_000_000 ? time * 1000 : time)
  return milliseconds <= 8_640_000_000_000_000 ? milliseconds : null
}

const handleOf = (value: string): string => {
  const handle = value.trim().replace(/^@/, '').toLowerCase()
  return /^[a-z0-9._]{1,30}$/.test(handle) ? handle : ''
}

const handleFromUrl = (value: string): string => {
  const safe = webUrl(value)
  if (!safe) {
    return ''
  }
  const url = new URL(safe)
  const parts = url.pathname.split('/').filter((part) => part && part !== '_u')
  return /^(?:www\.|m\.)?instagram\.com$/.test(url.hostname) && parts.length === 1
    ? handleOf(parts[0] ?? '')
    : ''
}

const accountUrl = (handle: string): string => `https://www.instagram.com/${handle}/`

const nativeId = (value: unknown, scope: string): { namespace?: string; native?: string } => {
  for (const key of ['fbid', 'pk', 'id']) {
    const id = field(value, key)
    const exact = Number.isSafeInteger(id) ? String(id) : text(id)
    if (exact) {
      return { namespace: `instagram:${scope}:${key}`, native: exact }
    }
  }
  return {}
}

interface Labelled {
  label: string
  original: string
  href: string
  observed: number | null
}
const labelled = (record: unknown): Labelled[] => {
  const map = field(record, 'string_map_data')
  const values = field(record, 'label_values')
  if (map !== undefined && !isRecord(map)) {
    throw invalid()
  }
  const entries = [
    ...Object.entries(map ?? {}),
    ...(values === undefined ? [] : list(values)).map((entry): [string, unknown] => [
      text(field(entry, 'label')),
      entry
    ])
  ]
  return entries.map(([label, entry]) => {
    if (!isRecord(entry)) {
      throw invalid()
    }
    return {
      label: readable(label),
      original: text(field(entry, 'value')),
      href: text(field(entry, 'href')),
      observed: epoch(field(entry, 'timestamp') ?? field(entry, 'timestamp_value'))
    }
  })
}

const instagram = (collector: Collector) => {
  const { mark } = collector
  let group = 'Instagram export'
  let hasProfile = false
  let member = 'profile.json'
  const add = (draft: Draft) => collector.add({ ...draft, member })

  const mentions = (
    category: 'profile' | 'media',
    source: string,
    caption: string,
    observed: number | null
  ) => {
    for (const match of caption.matchAll(/(?<![\w.@/])@([a-z0-9._]{1,30})(?![a-z0-9_])/gi)) {
      const handle = handleOf((match[1] ?? '').replace(/\.+$/, ''))
      if (handle) {
        add({
          category,
          group,
          kind: 'mention',
          origin: `instagram:mention:${handle}:${digest(source)}`,
          original: match[0],
          label: category === 'profile' ? 'Mentioned in bio' : 'Mentioned in caption',
          value: handle,
          url: accountUrl(handle),
          observed
        })
      }
    }
  }

  const addMedia = (record: unknown, name: string): void => {
    if (!isRecord(record)) {
      throw invalid()
    }
    const nested = field(record, 'media')
    const items = nested === undefined ? [record] : list(nested)
    if (!items.length) {
      mark('media', true)
    }
    const details = labelled(record)
    const named = (label: string) => details.find((entry) => entry.label === label)
    const permalink = named('URL')
    for (const item of items) {
      const uri = field(item, 'uri')
      if (typeof uri !== 'string' || !uri) {
        throw invalid()
      }
      const caption = readable(
        text(field(item, 'title')) ||
          text(field(record, 'title')) ||
          named('Caption')?.original ||
          ''
      )
      const observed =
        epoch(field(item, 'creation_timestamp')) ??
        epoch(field(record, 'creation_timestamp')) ??
        epoch(field(record, 'timestamp'))
      const own = nativeId(item, 'media')
      add({
        category: 'media',
        group,
        kind: 'media',
        origin: `instagram:media:${digest(uri)}`,
        original: uri,
        label: caption || name,
        value: uri,
        url: webUrl(uri) || webUrl(permalink?.href || permalink?.original || ''),
        observed,
        ...(own.native ? own : nativeId(record, 'post'))
      })
      mentions('media', uri, caption, observed)
    }
  }

  const addConnection = (record: unknown, kind: 'follows' | 'followedBy'): void => {
    if (!isRecord(record)) {
      throw invalid()
    }
    const title = text(field(record, 'title'))
    const data = field(record, 'string_list_data')
    const entries = data === undefined ? [] : list(data)
    for (const entry of entries.length ? entries : [{}]) {
      if (!isRecord(entry)) {
        throw invalid()
      }
      const href = text(field(entry, 'href'))
      const original = text(field(entry, 'value')) || title || href
      const handle = handleOf(original) || handleFromUrl(href)
      if (!handle) {
        // Keep the usable neighbors, and report that this one was left out.
        mark('connections', true)
        continue
      }
      const own = nativeId(entry, 'user')
      add({
        category: 'connections',
        group,
        kind,
        origin: `instagram:${kind}:${handle}`,
        original,
        label: kind === 'follows' ? 'Following' : 'Follower',
        value: handle,
        url: accountUrl(handle),
        observed: epoch(field(entry, 'timestamp')),
        ...(own.native ? own : nativeId(record, 'user'))
      })
    }
  }

  const addProfile = (record: unknown): void => {
    // An export describes one participant. Never apply a later profile to
    // another participant's connections or media, regardless of member order.
    if (hasProfile || !isRecord(record)) {
      throw invalid()
    }
    hasProfile = true
    const details = labelled(record)
    const usernames = details.filter((entry) => entry.label === 'Username')
    const owner = handleOf(usernames[0]?.original ?? '')
    if (usernames.some((entry) => handleOf(entry.original) !== owner)) {
      throw invalid()
    }
    mark('profile', !details.length || (usernames.length > 0 && !owner))
    if (owner) {
      group = `@${owner}`
    }
    for (const { label, original, href, observed } of details) {
      const value = readable(original)
      const shown = value || (observed === null ? '' : new Date(observed).toISOString())
      if (!shown) {
        continue
      }
      const account = label === 'Username' && owner !== ''
      const declared = label === 'Website'
      add({
        category: 'profile',
        group,
        kind: account ? 'account' : declared ? 'declared' : 'fact',
        origin: account
          ? `instagram:account:${owner}`
          : `instagram:profile:${digest(label, shown)}`,
        original: original || String(observed),
        label,
        value: account ? owner : label === 'Phone Number' ? phone(value) : shown,
        url: account ? accountUrl(owner) : webUrl(href) || (declared ? webUrl(value) : ''),
        observed
      })
      if (label === 'Bio') {
        mentions('profile', value, value, observed)
      }
    }
    const photos = field(record, 'media_map_data')
    if (photos !== undefined && !isRecord(photos)) {
      throw invalid()
    }
    for (const [label, photo] of Object.entries(photos ?? {})) {
      // Accounts without a photo still list an empty entry.
      if (text(field(photo, 'uri'))) {
        addMedia(photo, readable(label))
      }
    }
  }

  const addSection = (section: Section, records: unknown): void => {
    mark(categoryFor(section))
    for (const record of list(records)) {
      if (section === 'profile') {
        addProfile(record)
      } else if (typeof section === 'string') {
        addConnection(record, section)
      } else {
        addMedia(record, section.media)
      }
    }
  }

  /** Returns whether the document holds a supported export section. */
  return (name: string, document: unknown): boolean => {
    const section = sectionNamed(name)
    // Keep only a known export member basename. A user-chosen input path or
    // an archive's enclosing folder can include the unselected owner's name.
    member = section ? (name.split(/[/\\]/).at(-1) ?? '').toLowerCase() : 'instagram.json'
    if (!member || member.length > MAX_ID) {
      throw invalid()
    }
    if (Array.isArray(document)) {
      if (section) {
        addSection(section, document)
      }
      return section !== undefined
    }
    if (section === 'profile' && field(document, 'label_values') !== undefined) {
      if (field(document, 'profile_user') !== undefined) {
        throw invalid()
      }
      addProfile(document)
      return true
    }
    const keys = Object.keys(sectionsByKey).filter((key) => field(document, key) !== undefined)
    for (const key of keys) {
      const keyed = sectionsByKey[key]
      if (keyed) {
        addSection(keyed, field(document, key))
      }
    }
    if (section && !keys.length) {
      mark(categoryFor(section), true)
    }
    return keys.length > 0
  }
}

// ZIP

interface Member {
  name: string
  method: number
  crc: number
  compressed: number
  expanded: number
  start: number
}

const bit = (flags: number, index: number): boolean => Math.floor(flags / 2 ** index) % 2 === 1

/** Encrypted, strongly encrypted and masked entries. */
const concealed = (flags: number): boolean => [0, 6, 13].some((index) => bit(flags, index))

const validateMemberName = (name: string): void => {
  const parts = name.replace(/\/$/, '').split('/')
  if (
    name.length > MAX_ID ||
    parts.length > 32 ||
    parts.some((part) => !part || part === '.' || part === '..') ||
    /[\\:]/.test(name) ||
    [...name].some((character) => character.charCodeAt(0) < 32)
  ) {
    throw invalid()
  }
}

/** Validate the complete archive directory before reading any member. */
const zipMembers = (zip: Buffer): Member[] => {
  let end = zip.length - 22
  const lowest = Math.max(0, end - 0xff_ff)
  while (
    end >= lowest &&
    !(
      zip.readUInt32LE(end) === 0x06_05_4b_50 &&
      zip.readUInt16LE(end + 20) === zip.length - end - 22
    )
  ) {
    end -= 1
  }
  if (end < lowest) {
    throw invalid()
  }
  const count = zip.readUInt16LE(end + 10)
  const directory = zip.readUInt32LE(end + 16)
  if (
    zip.readUInt32LE(end + 4) !== 0 ||
    zip.readUInt16LE(end + 8) !== count ||
    count === 0 ||
    count > MAX_ENTRIES ||
    directory + zip.readUInt32LE(end + 12) !== end
  ) {
    throw invalid()
  }
  const names = MutableHashSet.empty<string>()
  const members: Member[] = []
  const extents: { from: number; to: number }[] = []
  let total = 0
  let at = directory
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > end || zip.readUInt32LE(at) !== 0x02_01_4b_50) {
      throw invalid()
    }
    const flags = zip.readUInt16LE(at + 8)
    const method = zip.readUInt16LE(at + 10)
    const compressed = zip.readUInt32LE(at + 20)
    const expanded = zip.readUInt32LE(at + 24)
    const nameLength = zip.readUInt16LE(at + 28)
    const next = at + 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
    const local = zip.readUInt32LE(at + 42)
    if (next > end || local + 30 > directory || zip.readUInt32LE(local) !== 0x04_03_4b_50) {
      throw invalid()
    }
    const rawName = zip.subarray(at + 46, at + 46 + nameLength)
    const name = bit(flags, 11) ? decodeUtf8(rawName) : rawName.toString('latin1')
    validateMemberName(name)
    const folder = name.endsWith('/')
    const type = Math.floor(zip.readUInt16LE(at + 40) / 0o1_0000)
    const start = local + 30 + nameLength + zip.readUInt16LE(local + 28)
    total += expanded
    if (
      MutableHashSet.has(names, name) ||
      concealed(flags) ||
      !(method === 0 || method === 8) ||
      zip.readUInt16LE(at + 34) !== 0 ||
      // Only regular files and folders; this excludes symbolic links and devices.
      !(type === 0 || type === (folder ? 0o4 : 0o10)) ||
      (folder && expanded !== 0) ||
      (method === 0 && compressed !== expanded) ||
      total > MAX_EXPANDED_BYTES ||
      (expanded > RATIO_FLOOR_BYTES && expanded > compressed * MAX_RATIO) ||
      concealed(zip.readUInt16LE(local + 6)) ||
      zip.readUInt16LE(local + 8) !== method ||
      zip.readUInt16LE(local + 26) !== nameLength ||
      !zip.subarray(local + 30, local + 30 + nameLength).equals(rawName) ||
      start + compressed > directory
    ) {
      throw invalid()
    }
    MutableHashSet.add(names, name)
    extents.push({ from: local, to: start + compressed })
    if (!folder) {
      members.push({ name, method, crc: zip.readUInt32LE(at + 16), compressed, expanded, start })
    }
    at = next
  }
  // Overlapping members can expand the same bytes many times.
  extents.sort((left, right) => left.from - right.from)
  if (at !== end || extents.some((extent, index) => extent.from < (extents[index - 1]?.to ?? 0))) {
    throw invalid()
  }
  return members
}

const readMember = (zip: Buffer, member: Member): Buffer => {
  const data = zip.subarray(member.start, member.start + member.compressed)
  const expanded =
    member.method === 0
      ? data
      : inflateRawSync(data, { maxOutputLength: Math.max(1, member.expanded) })
  if (expanded.length !== member.expanded || crc32(expanded) !== member.crc) {
    throw invalid()
  }
  return expanded
}

const sectionOrder = (member: Member): number => {
  const section = sectionNamed(member.name)
  return section === 'profile' ? 0 : typeof section === 'string' ? 1 : 2
}

const readInstagramZip = (zip: Buffer, collector: Collector): void => {
  // Messages, ads and other unrelated files are never expanded.
  const members = zipMembers(zip)
    .filter((member) => !member.name.startsWith('__MACOSX/') && sectionNamed(member.name))
    .sort(
      (left, right) =>
        sectionOrder(left) - sectionOrder(right) ||
        left.name.localeCompare(right.name, 'en', { numeric: true })
    )
  if (
    members.filter((member) => sectionNamed(member.name) === 'profile').length > 1 ||
    members.some((member) => member.expanded > MAX_MEMBER_BYTES) ||
    members.reduce((sum, member) => sum + member.expanded, 0) > MAX_PARSED_BYTES
  ) {
    throw invalid()
  }
  const read = instagram(collector)
  let recognized = false
  for (const member of members) {
    if (read(member.name, parseJson(decodeUtf8(readMember(zip, member))))) {
      recognized = true
    }
  }
  if (!recognized) {
    throw invalid()
  }
}

const isJcard = (value: unknown): boolean =>
  Array.isArray(value) && text(value[0]).toLowerCase() === 'vcard'

const parse = (name: string, bytes: Uint8Array): ParticipantResult => {
  if (!bytes.length || bytes.length > MAX_INPUT_BYTES) {
    throw invalid()
  }
  const collector = collect()
  const finish = (source: ParticipantResult['source'], parser: string): ParticipantResult => ({
    source,
    parser,
    partial: collector.sections.some((item) => item.partial),
    sections: collector.sections,
    rows: collector.rows
  })
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (buffer.length >= 22 && buffer.readUInt32LE(0) === 0x04_03_4b_50) {
    readInstagramZip(buffer, collector)
    return finish('instagram', 'instagram-zip/1')
  }
  // TextDecoder removes a leading byte order mark.
  const source = decodeUtf8(bytes)
  if (/^\s*BEGIN:VCARD/i.test(source)) {
    addContacts(vcards(source), collector)
    return finish('contact', 'vcard/1')
  }
  const document = parseJson(source)
  const cards = isJcard(document) ? [document] : document
  if (Array.isArray(cards) && isJcard(cards[0])) {
    addContacts(cards.map(jcardProperties), collector)
    return finish('contact', 'jcard/1')
  }
  if (!instagram(collector)(name, document)) {
    throw invalid()
  }
  return finish('instagram', 'instagram-json/1')
}

/**
 * Read one participant-supplied vCard, jCard or Instagram JSON export without extracting files.
 * Rows are supplied observations. Follows, media and mentions never establish account ownership.
 */
export function parseParticipant(name: string, bytes: Uint8Array): ParticipantResult {
  try {
    return parse(name, bytes)
  } catch {
    throw invalid()
  }
}
