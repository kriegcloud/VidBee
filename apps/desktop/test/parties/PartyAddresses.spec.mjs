import { expect, it } from '@effect/vitest'
import { classifyPartyAddress, websiteHost } from '../../src/shared/PartyAddresses.model.ts'

const account = (site, url) => ({ kind: 'account', profile: { site, account: 'atlas', url } })
const problem = (reason) => ({ kind: 'problem', reason })

it('keeps each supported profile an account under its other addresses', () => {
  for (const [input, site, url] of [
    ['https://www.instagram.com/atlas/', 'instagram', 'https://www.instagram.com/atlas/'],
    ['instagram.com/@atlas', 'instagram', 'https://www.instagram.com/atlas/'],
    ['https://x.com/@atlas', 'x', 'https://x.com/atlas'],
    ['m.twitter.com/atlas/articles', 'x', 'https://x.com/atlas'],
    ['https://de.tiktok.com/@atlas?lang=de', 'tiktok', 'https://www.tiktok.com/@atlas'],
    ['https://www.threads.net/@atlas/replies', 'threads', 'https://www.threads.com/@atlas/media'],
    ['snapchat.com/add/atlas', 'snapchat', 'https://www.snapchat.com/@atlas'],
    ['https://m.linkedin.com/in/atlas/en', 'linkedin', 'https://www.linkedin.com/in/atlas/'],
    [
      'https://uk.linkedin.com/in/atlas/details/skills/',
      'linkedin',
      'https://www.linkedin.com/in/atlas/'
    ],
    ['https://vsco.co/atlas', 'vsco', 'https://vsco.co/atlas/gallery'],
    [
      'https://www.pinterest.de/atlas/_saved/',
      'pinterest',
      'https://www.pinterest.com/atlas/_created/'
    ],
    ['https://pinterest.co.uk/atlas/', 'pinterest', 'https://www.pinterest.com/atlas/_created/'],
    ['https://de-de.facebook.com/atlas/about', 'facebook', 'https://www.facebook.com/atlas'],
    ['fb.com/atlas', 'facebook', 'https://www.facebook.com/atlas'],
    ['https://www.redgifs.com/users/atlas', 'redgifs', 'https://www.redgifs.com/users/atlas'],
    ['https://music.youtube.com/@atlas', 'youtube', 'https://www.youtube.com/@atlas'],
    ['https://www.youtube.com/@atlas/about', 'youtube', 'https://www.youtube.com/@atlas'],
    ['vk.me/atlas', 'vk', 'https://vk.com/atlas'],
    ['https://onlyfans.com/atlas', 'onlyfans', 'https://onlyfans.com/atlas'],
    ['  https://fansly.com/atlas/posts  ', 'fansly', 'https://fansly.com/atlas']
  ]) {
    expect([input, classifyPartyAddress(input)]).toEqual([input, account(site, url)])
  }
})

it('takes every other web page as a website and gives one page one key', () => {
  for (const [key, ...inputs] of [
    [
      'imdb.com/name/nm0000000',
      'https://www.imdb.com/name/nm0000000/?ref_=nv_sr_1',
      'https://www.imdb.com/name/nm0000000/?utm_source=share&utm_medium=web',
      'www.imdb.com/name/nm0000000/'
    ],
    ['example.org', 'example.org', 'https://EXAMPLE.org', 'https://example.org/#about'],
    ['example.org/Work', 'http://example.org/Work'],
    ['example.org?a=1&b=2', 'https://example.org/?b=2&a=1&fbclid=x'],
    ['example.org#/work', 'https://example.org/#/work'],
    ['example.org:8443/me', 'example.org:8443/me/'],
    ['xn--mnchen-3ya.de', 'münchen.de', 'https://www.xn--mnchen-3ya.de./'],
    ['x.com.example.org/atlas', 'https://x.com.example.org/atlas'],
    ['about.linkedin.com', 'https://about.linkedin.com/'],
    [
      'web.archive.org/web/2020/https://x.com/atlas',
      'https://web.archive.org/web/2020/https://x.com/atlas'
    ],
    ['linkedin.com/company/atlas', 'linkedin.com/company/atlas/'],
    ['youtube.com/c/atlas', 'https://www.youtube.com/c/atlas'],
    ['facebook.com/groups/123', 'https://www.facebook.com/groups/123/'],
    ['twitch.tv/atlas', 'https://www.twitch.tv/atlas'],
    ['bsky.app/profile/atlas.example.org', 'bsky.app/profile/atlas.example.org'],
    ['reddit.com/user/atlas', 'https://www.reddit.com/user/atlas/']
  ]) {
    for (const input of inputs) {
      expect([input, classifyPartyAddress(input)]).toMatchObject([input, { kind: 'website', key }])
    }
  }
  // The saved address keeps what the reader pasted, apart from trackers and a missing scheme.
  for (const [input, url] of [
    ['https://www.imdb.com/name/nm0000000/?ref_=nv_sr_1', 'https://www.imdb.com/name/nm0000000/'],
    ['example.org/a%20b?q=a%20b#part', 'https://example.org/a%20b?q=a%20b#part'],
    ['http://example.org/?b=2&igsh=x&a=1', 'http://example.org/?b=2&a=1']
  ]) {
    expect(classifyPartyAddress(input).url).toBe(url)
  }
  expect(
    ['https://www.imdb.com/name/nm0000000/', 'https://atlas.example.org/'].map(websiteHost)
  ).toEqual(['imdb.com', 'atlas.example.org'])
})

it('says why an address cannot be saved', () => {
  for (const [reason, ...inputs] of [
    [
      'post',
      'https://x.com/atlas/status/17',
      'https://www.instagram.com/p/Demo123/',
      'https://youtu.be/Demo_123-45',
      'https://music.youtube.com/watch?v=Demo_123-45',
      'https://www.pinterest.de/pin/123/',
      'https://www.linkedin.com/in/atlas/overlay/photo/'
    ],
    [
      'short',
      'https://t.co/abc',
      'pin.it/abc',
      'https://vm.tiktok.com/ZMabc/',
      'https://www.tiktok.com/t/ZTabc/',
      'https://www.facebook.com/share/abc/',
      'https://www.instagram.com/share/abc'
    ],
    [
      'profile',
      'https://x.com',
      'https://x.com/home',
      'https://x.com:8123/atlas',
      'https://x.com//atlas',
      'https://www.instagram.com/explore/',
      'https://www.youtube.com/playlist?list=PL1',
      'https://onlyfans.com/my/chats'
    ],
    [
      'invalid',
      '',
      '@atlas',
      'atlas',
      'atlas@example.org',
      'mailto:atlas@example.org',
      'javascript:alert(1)',
      'file:///atlas',
      'localhost:3000',
      'http://192.168.1.4/',
      'https://203.0.113.7/',
      'https://nas.local/',
      'http://atlas.localhost/',
      'https://name:secret@x.com/atlas',
      `https://example.org/${'ü'.repeat(500)}`
    ]
  ]) {
    for (const input of inputs) {
      expect([input, classifyPartyAddress(input)]).toEqual([input, problem(reason)])
    }
  }
})
