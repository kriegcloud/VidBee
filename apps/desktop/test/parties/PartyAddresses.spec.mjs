import { expect, it } from '@effect/vitest'
import { classifyPartyAddress, websiteHost } from '../../src/shared/PartyAddresses.model.ts'
import { parsePartyPost } from '../../src/shared/PartySourceUrls.model.ts'

const account = (site, url) => ({ kind: 'account', profile: { site, account: 'atlas', url } })
const problem = (reason) => ({ kind: 'problem', reason })

it('keeps each supported profile an account under its other addresses', () => {
  for (const [input, site, url] of [
    ['github.com/Atlas', 'github', 'https://github.com/atlas'],
    ['https://www.instagram.com/atlas/', 'instagram', 'https://www.instagram.com/atlas/'],
    ['instagram.com/@atlas', 'instagram', 'https://www.instagram.com/atlas/'],
    ['https://x.com/@atlas', 'x', 'https://x.com/atlas'],
    ['m.twitter.com/atlas/articles', 'x', 'https://x.com/atlas'],
    ['https://x.com/atlas/verified_followers', 'x', 'https://x.com/atlas'],
    [
      'https://l.instagram.com/?u=https%3A%2F%2Fx.com%2Fatlas%3Futm_source%3Dig&e=AT0',
      'x',
      'https://x.com/atlas'
    ],
    ['https://de.tiktok.com/@atlas?lang=de', 'tiktok', 'https://www.tiktok.com/@atlas'],
    ['https://www.threads.net/@atlas/replies', 'threads', 'https://www.threads.com/@atlas/media'],
    ['snapchat.com/add/atlas', 'snapchat', 'https://www.snapchat.com/@atlas'],
    ['https://m.linkedin.com/in/atlas/en', 'linkedin', 'https://www.linkedin.com/in/atlas/'],
    [
      'https://uk.linkedin.com/in/atlas/details/skills/',
      'linkedin',
      'https://www.linkedin.com/in/atlas/'
    ],
    [
      'https://www.linkedin.com/in/atlas/overlay/contact-info/',
      'linkedin',
      'https://www.linkedin.com/in/atlas/'
    ],
    ['https://www.linkedin.com/in/atlas/en-us', 'linkedin', 'https://www.linkedin.com/in/atlas/'],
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
    ['https://www.youtube.com/@atlas/live', 'youtube', 'https://www.youtube.com/@atlas'],
    ['vk.me/atlas', 'vk', 'https://vk.com/atlas'],
    ['https://onlyfans.com/atlas', 'onlyfans', 'https://onlyfans.com/atlas'],
    ['  https://fansly.com/atlas/posts  ', 'fansly', 'https://fansly.com/atlas']
  ]) {
    expect([input, classifyPartyAddress(input)]).toEqual([input, account(site, url)])
  }
  // A Facebook page without a user name has one account under both of its addresses.
  for (const input of [
    'https://www.facebook.com/p/Quartz-Demo-61550000000000/',
    'https://www.facebook.com/people/Quartz-Demo/61550000000000/'
  ]) {
    expect(classifyPartyAddress(input)).toMatchObject({
      kind: 'account',
      profile: { site: 'facebook', account: '61550000000000' }
    })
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
    ['github.com/atlas/demo', 'https://github.com/atlas/demo'],
    ['discord.com/invite/demo', 'https://discord.com/invite/demo'],
    ['example.org/Work', 'http://example.org/Work'],
    ['example.org?a=1&b=2', 'https://example.org/?b=2&a=1&fbclid=x'],
    ['example.org?id=5', 'https://example.org/?id=5', 'https://example.org/?id=5&utm_source=x&'],
    [
      'example.org?q=quartz+demo',
      'https://example.org/?q=quartz+demo',
      'https://example.org/?q=quartz%20demo'
    ],
    ['example.org?q=%C3%BC', 'https://example.org/?q=ü', 'https://example.org/?q=%c3%bc'],
    [
      'open.spotify.com/artist/atlas',
      'https://open.spotify.com/artist/atlas?si=a1',
      'https://open.spotify.com/artist/atlas?si=b2'
    ],
    // Only the sites that share with this mark lose it. Elsewhere it can name a page.
    ['example.org?si=5', 'https://example.org/?si=5&_ga=2.1&srsltid=x&mibextid=y'],
    ['example.org?t=b&t=a', 'https://example.org/?t=b&t=a'],
    ['example.org#/work', 'https://example.org/#/work'],
    ['example.org#F!abc', 'https://example.org/#F!abc'],
    ['example.org?q=%fe', 'https://example.org/?q=%fe'],
    ['example.org?q=%ff', 'https://example.org/?q=%ff&utm_source=share'],
    // A repeated parameter keeps the order of its values, also beside a value that is not UTF-8.
    [
      'example.org?a=1&q=%ff&t=b&t=a',
      'https://example.org/?q=%ff&t=b&t=a&a=1',
      'https://example.org/?t=b&a=1&t=a&q=%ff'
    ],
    ['example.org?q=%ff&t=a&t=b', 'https://example.org/?q=%ff&t=a&t=b'],
    [
      'example.org/links',
      'https://l.facebook.com/l.php?u=https%3A%2F%2Fexample.org%2Flinks%3Ffbclid%3Dabc&h=AT1'
    ],
    ['example.org:8443/me', 'example.org:8443/me/'],
    ['xn--mnchen-3ya.de', 'münchen.de', 'https://www.xn--mnchen-3ya.de./'],
    ['xn--j2bd4cyah0f.xn--h2brj9c', 'हिन्दी.भारत', 'https://हिन्दी.भारत'],
    ['x.com.example.org/atlas', 'https://x.com.example.org/atlas'],
    ['about.linkedin.com', 'https://about.linkedin.com/'],
    [
      'web.archive.org/web/2020/https://x.com/atlas',
      'https://web.archive.org/web/2020/https://x.com/atlas'
    ],
    ['linkedin.com/company/atlas', 'linkedin.com/company/atlas/'],
    ['linkedin.com/in/atl%C3%A1s', 'https://www.linkedin.com/in/atlás/'],
    ['linkedin.com/in/atl%C3%A1s/en', 'https://www.linkedin.com/in/atlás/en/'],
    ['youtube.com/c/atlas', 'https://www.youtube.com/c/atlas'],
    ['facebook.com/groups/123', 'https://www.facebook.com/groups/123/'],
    ['twitch.tv/atlas', 'https://www.twitch.tv/atlas'],
    ['bsky.app/profile/atlas.example.org', 'bsky.app/profile/atlas.example.org'],
    ['example.org/user/atlas', 'https://example.org/user/atlas/']
  ]) {
    for (const input of inputs) {
      expect([input, classifyPartyAddress(input)]).toMatchObject([input, { kind: 'website', key }])
    }
  }
  // The saved address keeps what the reader pasted, apart from trackers and a missing scheme.
  for (const [input, url] of [
    ['https://www.imdb.com/name/nm0000000/?ref_=nv_sr_1', 'https://www.imdb.com/name/nm0000000/'],
    ['example.org/a%20b?q=a%20b#part', 'https://example.org/a%20b?q=a%20b#part'],
    ['http://example.org/?b=2&igsh=x&a=1', 'http://example.org/?b=2&a=1'],
    // A value in an old encoding stays as it is.
    ['https://example.org/?word=%82%a0&utm_source=x', 'https://example.org/?word=%82%a0'],
    // The graph export needs these characters encoded.
    ['https://example.org/a|b?q={c}^`d', 'https://example.org/a%7Cb?q=%7Bc%7D%5E%60d']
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
      'https://l.instagram.com/',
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
      'https://www.linkedin.com/in/me/',
      'https://www.linkedin.com/in/me/overlay/contact-info/',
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
      'http://nas.lan/',
      'https://printer.home.arpa/',
      'https://l.instagram.com/?u=http%3A%2F%2F192.168.1.4%2F',
      'http://atlas.localhost/',
      'https://name:secret@x.com/atlas'
    ],
    [
      'long',
      `https://example.org/${'a'.repeat(2048)}`,
      // This one grows past the limit when its letters are encoded.
      `https://example.org/${'ü'.repeat(500)}`
    ]
  ]) {
    for (const input of inputs) {
      expect([input, classifyPartyAddress(input)]).toEqual([input, problem(reason)])
    }
  }
})

it('keeps Reddit users, communities and PimpBunny creators distinct', () => {
  for (const key of ['user/atlas', 'r/atlas']) {
    expect(classifyPartyAddress(`reddit.com/${key}/`)).toEqual({
      kind: 'account',
      profile: { site: 'reddit', account: key, url: `https://www.reddit.com/${key}` }
    })
  }
  expect(classifyPartyAddress('pimpbunny.com/onlyfans-creators/atlas/')).toEqual(
    account('pimpbunny', 'https://pimpbunny.com/onlyfans-creators/atlas/')
  )
})

it('keeps Reddit comments distinct from their thread and submissions with the same ID', () => {
  const url = 'https://www.reddit.com/comments/abc123/comment/def456'
  expect(parsePartyPost(url)).toEqual({ site: 'reddit', post: 'comment:def456', url })
  expect(parsePartyPost('https://www.reddit.com/comments/def456')?.post).toBe('def456')
  expect(parsePartyPost('https://www.reddit.com/comments/abc123')?.post).toBe('abc123')
  expect(parsePartyPost('https://www.reddit.com/user/atlas/comments/')).toBeNull()
})
