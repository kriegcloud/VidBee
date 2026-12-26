import { describe, expect, it } from '@effect/vitest'
import * as HashMap from 'effect/HashMap'
import {
  accountDraftUrls,
  accountPreviewToken,
  canPreviewAccountUrls,
  isRefusedProfile,
  savedWebsiteKey,
  sortPastedAddresses,
  websiteNames
} from '../src/renderer/src/pages/parties/PartyAccounts.model.js'
import {
  historyPartyProfile,
  isPartyShortcut,
  subscriptionPartyProfile,
  validatePartyLinkSearch
} from '../src/renderer/src/pages/parties/PartyShortcuts.model.js'
import type { Profile } from '../src/shared/Parties.model.js'

const instagram = 'https://www.instagram.com/northline/'
const holder = { id: 'other', name: 'Northline', kind: 'collective' } as const
const profile: Profile = {
  standing: 'live',
  account: 'northline',
  accountId: 'instagram:northline',
  site: 'instagram',
  url: instagram,
  state: 'unclaimed',
  owner: null,
  files: 2,
  posts: 1
}

describe('Parties account controls', () => {
  it('keeps invalid URLs editable and respects the batch request bounds', () => {
    expect(accountDraftUrls(` \n${instagram}\tbad-address  ${instagram}\r\n`)).toEqual([
      instagram,
      'bad-address'
    ])
    expect(canPreviewAccountUrls([])).toBe(false)
    expect(canPreviewAccountUrls([instagram, 'bad-address'])).toBe(true)
    expect(canPreviewAccountUrls(Array.from({ length: 101 }, (_, index) => String(index)))).toBe(
      false
    )
  })

  it('takes addresses out of a sentence without cutting a bracket of their own', () => {
    expect(
      accountDraftUrls(
        '(https://example.org/about), "https://example.org/a_(film)". <https://example.org/>;'
      )
    ).toEqual(['https://example.org/about', 'https://example.org/a_(film)', 'https://example.org/'])
    expect(accountDraftUrls('(see https://example.org/a_(film)). https://example.org/a),')).toEqual(
      ['see', 'https://example.org/a_(film)', 'https://example.org/a']
    )
    expect(accountDraftUrls('()) ")" ;')).toEqual([])
    // Notices in Arabic isolate an address with these marks, and a copy takes them along.
    expect(accountDraftUrls('\u200f\u2068https://example.org/\u2069')).toEqual([
      'https://example.org/'
    ])
    // Text may follow the closing mark directly.
    expect(accountDraftUrls('\u2068https://example.org/a\u2069。')).toEqual([
      'https://example.org/a',
      '。'
    ])
    expect(
      accountDraftUrls('\u2068https://example.org/a\u2069、\u2068https://example.org/b\u2069')
    ).toEqual(['https://example.org/a', 'https://example.org/b'])
    // Chats end a line with a space of no width, and web pages break a long address with it.
    expect(accountDraftUrls('https://example.org/\u200b')).toEqual(['https://example.org/'])
    expect(accountDraftUrls('https://exam\u200bple.org/\u200babout')).toEqual([
      'https://example.org/about'
    ])
    expect(accountDraftUrls(`https://example.org/a\u200b${instagram}`)).toEqual([
      'https://example.org/a',
      instagram
    ])
    expect(accountDraftUrls('(https://example.org/a_(film))')).toEqual([
      'https://example.org/a_(film)'
    ])
  })

  it('splits addresses that only a comma, a semicolon or a bar joins', () => {
    for (const mark of [',', ';', '|', '、']) {
      expect(accountDraftUrls(`https://example.org/a${mark}${instagram}`)).toEqual([
        'https://example.org/a',
        instagram
      ])
    }
    // Empty cells of a table. Reading such a run once for each of its marks would block the window.
    const cells = ','.repeat(200_000)
    expect(accountDraftUrls(`https://example.org/a${cells}${instagram}${cells}`)).toEqual([
      'https://example.org/a',
      instagram
    ])
    for (const address of [
      'https://example.org/a,b;c|d',
      'https://web.archive.org/web/2020/https://example.org/'
    ]) {
      expect(accountDraftUrls(address)).toEqual([address])
    }
  })

  it('sorts a mixed paste into accounts, websites and problems', () => {
    const pasted = sortPastedAddresses([
      'instagram.com/northline',
      'www.imdb.com/name/nm0000001/?ref_=nv_sr_1',
      'http://imdb.com/name/nm0000001',
      'https://www.instagram.com/p/C123/',
      'https://t.co/abc',
      'not-an-address'
    ])
    expect(pasted.accounts).toEqual([{ input: 'instagram.com/northline', url: instagram }])
    // Two spellings of one page are one website.
    expect(pasted.websites).toHaveLength(1)
    expect(pasted.websites[0].input).toBe('www.imdb.com/name/nm0000001/?ref_=nv_sr_1')
    expect(savedWebsiteKey('https://imdb.com/name/nm0000001/')).toBe(pasted.websites[0].key)
    expect(pasted.problems).toEqual([
      { input: 'https://www.instagram.com/p/C123/', reason: 'post' },
      { input: 'https://t.co/abc', reason: 'short' },
      { input: 'not-an-address', reason: 'invalid' }
    ])
  })

  it('tells apart the websites that would get the same name', () => {
    const named = (websites: readonly [url: string, label: string | null][]) =>
      Array.from(
        HashMap.values(
          websiteNames(websites.map(([url, label], index) => ({ id: `${index}`, label, url })))
        )
      ).toSorted()
    expect(
      named([
        ['https://www.example.org/', null],
        ['https://studio.example.org/', 'Studio']
      ])
    ).toEqual(['Studio', 'example.org'])
    expect(
      named([
        ['https://www.example.org/about', null],
        ['https://example.org/press', null],
        ['https://one.example.org/', 'Shop'],
        ['https://two.example.org/cart', 'Shop'],
        ['https://other.example.org/kit', null]
      ])
    ).toEqual([
      'Shop · one.example.org',
      'Shop · two.example.org/cart',
      'example.org/about',
      'example.org/press',
      'other.example.org'
    ])
    // The page of one website is the label that someone gave to another.
    expect(
      named([
        ['https://example.org/about', null],
        ['https://example.org/press', null],
        ['https://other.example.org/', 'example.org/about'],
        ['https://last.example.org/', 'example.org/press'],
        ['https://last.example.org/cart', 'example.org/press · last.example.org']
      ])
    ).toEqual([
      'example.org/about',
      'example.org/about · other.example.org',
      'example.org/press',
      'example.org/press · last.example.org',
      'example.org/press · last.example.org · last.example.org/cart'
    ])
  })

  it('lets one address that is too long block nothing', () => {
    const long = `https://example.org/${'a'.repeat(2048)}`
    const drafts = accountDraftUrls(`${instagram} ${long}`)
    expect(canPreviewAccountUrls(drafts)).toBe(true)
    expect(sortPastedAddresses(drafts)).toEqual({
      accounts: [{ input: instagram, url: instagram }],
      websites: [],
      problems: [{ input: long, reason: 'long' }]
    })
  })

  it('uses the token of a preview until the library is newer', () => {
    const preview = { token: 'preview', revision: 3 }
    expect(accountPreviewToken(preview, 2)).toBe('preview')
    expect(accountPreviewToken(preview, 3)).toBe('preview')
    expect(accountPreviewToken(preview, 4)).toBeNull()
    expect(accountPreviewToken({ ...preview, token: null }, 3)).toBeNull()
    expect(accountPreviewToken(undefined, 3)).toBeNull()
  })

  it('refuses only the rows that a link never takes', () => {
    const own = { ...holder, id: 'rei' }
    expect(isRefusedProfile(profile, 'rei')).toBe(false)
    expect(isRefusedProfile({ state: 'claimed', owner: own }, 'rei')).toBe(false)
    expect(isRefusedProfile({ state: 'duplicate', owner: null }, 'rei')).toBe(false)
    expect(isRefusedProfile({ state: 'claimed', owner: holder }, 'rei')).toBe(true)
    expect(isRefusedProfile({ state: 'duplicate', owner: holder }, 'rei')).toBe(true)
    expect(isRefusedProfile({ state: 'ambiguous', owner: null }, 'rei')).toBe(true)
    expect(isRefusedProfile({ state: 'invalid', owner: null }, 'rei')).toBe(true)
  })
})

describe('Parties profile shortcuts', () => {
  it('sanitizes route search to a supported profile URL', () => {
    expect(
      validatePartyLinkSearch({
        link: 'https://instagram.com/Northline/?utm_source=ignored#fragment',
        extra: true
      })
    ).toEqual({ link: instagram })
    for (const link of [
      'https://instagram.com/p/C123/',
      'https://name:secret@instagram.com/northline/',
      'https://x.com/i',
      'https://redgifs.com/watch/sample',
      'https://onlyfans.com/my/chats/chat/10',
      'javascript:alert(1)',
      [instagram]
    ]) {
      expect(validatePartyLinkSearch({ link })).toEqual({})
    }
  })

  it('keeps several profile addresses in one bounded route value', () => {
    const other = 'https://www.instagram.com/southline/'
    expect(
      validatePartyLinkSearch({ link: `${instagram}\n${other} ${instagram} not-an-address` })
    ).toEqual({ link: `${instagram}\n${other}` })
    const many = Array.from({ length: 120 }, (_, at) => `https://www.instagram.com/line${at}/`)
    expect(validatePartyLinkSearch({ link: many.join('\n') }).link?.split('\n')).toHaveLength(100)
  })

  it('uses identifiable Home sources and excludes feed or ambiguous inputs', () => {
    expect(historyPartyProfile(instagram)).toBe(instagram)
    expect(historyPartyProfile('https://instagram.com/northline/reel/C123/')).toBe(instagram)
    expect(historyPartyProfile('https://instagram.com/reel/C123/')).toBeUndefined()
    expect(historyPartyProfile('https://x.com/i/web/status/123')).toBeUndefined()
    expect(historyPartyProfile(instagram, 'subscription')).toBeUndefined()
    expect(subscriptionPartyProfile('feed', instagram)).toBeUndefined()
    expect(subscriptionPartyProfile('profile', instagram)).toBe(instagram)
    expect(subscriptionPartyProfile('profile', 'https://instagram.com/p/C123/')).toBeUndefined()
  })

  it('offers actions only for a resolved owner or an unclaimed account', () => {
    expect(isPartyShortcut(profile)).toBe(true)
    expect(isPartyShortcut({ ...profile, state: 'claimed', owner: holder })).toBe(true)
    expect(isPartyShortcut({ ...profile, state: 'claimed' })).toBe(false)
    expect(isPartyShortcut({ ...profile, state: 'ambiguous', owner: holder })).toBe(false)
    expect(isPartyShortcut({ ...profile, state: 'invalid' })).toBe(false)
  })
})
