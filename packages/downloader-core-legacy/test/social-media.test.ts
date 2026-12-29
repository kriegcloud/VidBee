import { resolveMappedProfileSource, isMappedProfilePostUrl } from '../src/mapped-profile-source'
import { walkCreator } from '../src/pimpbunny.driver'
import { describe, expect, it } from 'vitest'
import { resolveDownloadTaskKind, shouldUseGalleryDl } from '../src/gallery-dl-executor'
import {
  readSocialAsset,
  resolveSocialSource,
  SocialMediaOptionsSchema,
  selectPrimarySocialFile,
  socialCollectionUrl,
  socialManifestPostKeyPrefix
} from '../src/social-media'

describe('social collection routing', () => {
  it.each([
    [
      'https://twitter.com/fixture/status/123/photo/2?s=20',
      'x',
      'post',
      'https://x.com/i/web/status/123'
    ],
    [
      'https://old.reddit.com/r/pics/comments/abc123/title/?utm_source=share',
      'reddit',
      'post',
      'https://www.reddit.com/comments/abc123'
    ],
    ['https://redd.it/abc123', 'reddit', 'post', 'https://www.reddit.com/comments/abc123'],
    [
      'https://preview.redd.it/photo.jpg?width=640',
      'reddit',
      'image',
      'https://i.redd.it/photo.jpg'
    ],
    [
      'https://www.tiktok.com/@fixture/photo/123?lang=en',
      'tiktok',
      'post',
      'https://www.tiktok.com/@fixture/photo/123'
    ],
    [
      'https://tiktok.com/@fixture/liked',
      'tiktok',
      'feed',
      'https://www.tiktok.com/@fixture/likes'
    ],
    [
      'https://www.instagram.com/fixture/p/DYlQVsCDFmP/?img_index=18',
      'instagram',
      'post',
      'https://www.instagram.com/p/DYlQVsCDFmP/'
    ],
    [
      'https://instagram.com/p/DYlQVsCDFmP',
      'instagram',
      'post',
      'https://www.instagram.com/p/DYlQVsCDFmP/'
    ]
  ])('normalizes %s', (url, platform, kind, canonical) => {
    expect(resolveSocialSource(url)).toMatchObject({ platform, kind, url: canonical })
    expect(resolveDownloadTaskKind(url, 'video')).toBe('social-media')
    expect(shouldUseGalleryDl(url)).toBe(true)
  })
  it.each([
    'https://x.com/fixture/media',
    'https://x.com/fixture/timeline',
    'https://x.com/home/following',
    'https://x.com/search?q=photos&f=live',
    'https://x.com/i/bookmarks',
    'https://x.com/i/lists/123/members',
    'https://x.com/i/communities/123',
    'https://www.reddit.com/r/pics/top?t=all',
    'https://www.reddit.com/user/fixture/saved',
    'https://www.tiktok.com/@fixture/posts',
    'https://www.tiktok.com/@fixture/reposts',
    'https://www.tiktok.com/following'
  ])('accepts explicit collection %s', (url) => {
    expect(resolveSocialSource(url)?.kind).toBe('feed')
  })
  it.each([
    ['https://x.com/fixture', 'https://x.com/fixture/tweets'],
    ['https://reddit.com/u/fixture', 'https://www.reddit.com/user/fixture/submitted'],
    ['https://tiktok.com/@fixture', 'https://www.tiktok.com/@fixture/posts']
  ])('defaults %s to posts', (url, canonical) => {
    const source = resolveSocialSource(url)
    expect(source?.kind).toBe('profile')
    expect(source && socialCollectionUrl(source)).toBe(canonical)
  })
  it.each([
    'https://x.com/i/web/foo/123',
    'https://x.com/i/bookmarks/123',
    'https://tiktok.com/foryou',
    'https://tiktok.com/@fixture/photo/nope'
  ])('rejects unsupported surface %s without video fallback', (url) => {
    expect(resolveSocialSource(url)?.kind).toBe('unsupported')
    expect(resolveDownloadTaskKind(url, 'video')).toBe('social-media')
  })
  it.each([
    'https://www.instagram.com/reel/DYlQVsCDFmP/',
    'https://www.instagram.com/fixture/',
    'https://www.instagram.com/fixture/tagged/',
    'https://www.instagram.com/p/DYlQVsCDFmP/c/123/'
  ])('leaves Instagram reel and profile URL %s to their own flows', (url) => {
    expect(resolveSocialSource(url)).toBeNull()
  })
  it.each([
    'https://x.com.evil.test/u/status/123',
    'https://user:pass@x.com/u/status/123',
    'https://reddit.com:8443/r/pics',
    'file:///x.com/u/status/123'
  ])('rejects unrelated or credential-bearing URL %s', (url) => {
    expect(resolveSocialSource(url)).toBeNull()
  })
  it('requests the original X CDN rendition', () => {
    expect(resolveSocialSource('https://pbs.twimg.com/media/ABC?format=jpg&name=small')?.url).toBe(
      'https://pbs.twimg.com/media/ABC?format=jpg&name=orig'
    )
  })
  it('validates limits and keeps full collections as the default', () => {
    expect(SocialMediaOptionsSchema.parse({})).toMatchObject({ media: 'all', linkedMedia: true })
    expect(SocialMediaOptionsSchema.parse({}).maxPosts).toBeUndefined()
    expect(SocialMediaOptionsSchema.safeParse({ maxPosts: 0 }).success).toBe(false)
    expect(
      SocialMediaOptionsSchema.safeParse({ since: '2026-09-16', until: '2026-09-15' }).success
    ).toBe(false)
  })
})

describe('social post media', () => {
  it('prefers video, then audio, then images', () => {
    expect(
      selectPrimarySocialFile([
        { path: '/a.jpg', kind: 'image' },
        { path: '/b.m4a', kind: 'audio' },
        { path: '/c.mp4', kind: 'video' }
      ])
    ).toBe('/c.mp4')
    expect(
      selectPrimarySocialFile([
        { path: '/a.jpg', kind: 'image' },
        { path: '/b.m4a', kind: 'audio' }
      ])
    ).toBe('/b.m4a')
    expect(selectPrimarySocialFile([{ path: '/a.jpg', kind: 'image' }])).toBe('/a.jpg')
    expect(selectPrimarySocialFile([])).toBeNull()
  })

  it('accepts only well-formed asset events', () => {
    expect(readSocialAsset({ type: 'asset', path: '/a.mp4', kind: 'video' })).toEqual({
      path: '/a.mp4',
      kind: 'video'
    })
    expect(readSocialAsset({ type: 'asset', path: '', kind: 'video' })).toBeNull()
    expect(readSocialAsset({ type: 'asset', path: '/a', kind: 'unknown' })).toBeNull()
    expect(readSocialAsset(null)).toBeNull()
  })

  it.each([
    ['https://x.com/i/web/status/2118661127462850821', 'twitter:2118661127462850821:'],
    ['https://twitter.com/fixture/status/123/photo/2', 'twitter:123:'],
    ['https://www.reddit.com/r/pics/comments/abc123/title/', 'reddit:abc123:'],
    ['https://www.tiktok.com/@fixture/video/7300000000000000000', 'tiktok:7300000000000000000:'],
    ['https://x.com/fixture/tweets', null],
    ['https://www.youtube.com/watch?v=x', null]
  ])('derives the manifest post key for %s', (url, expected) => {
    expect(socialManifestPostKeyPrefix(url)).toBe(expected)
  })
})

describe('Reddit and PimpBunny maps', () => {
  it('shares the user submission map and keeps subreddit identities distinct', () => {
    const user = resolveMappedProfileSource('https://www.reddit.com/user/SecretKumchie/')
    expect(user).toEqual(resolveMappedProfileSource('https://www.reddit.com/user/SecretKumchie/submitted/'))
    expect(user?.categories[0]?.url).toBe('https://www.reddit.com/user/SecretKumchie/submitted')
    expect(resolveMappedProfileSource('https://www.reddit.com/r/kimchiee/')?.categories[0]?.url)
      .toBe('https://www.reddit.com/r/kimchiee/new')
    expect(resolveMappedProfileSource('https://reddit.com/r/SecretKumchie')?.owner).not.toBe(user?.owner)
    for (const path of ['user/test/upvoted', 'r/test/rising', 'r/test/search', 'r/a+b', 'r/test/comments/abc123/title', '']) {
      expect(resolveMappedProfileSource('https://reddit.com/' + path)).toBeNull()
    }
    expect(isMappedProfilePostUrl('reddit', 'https://www.reddit.com/comments/1abc')).toBe(true)
  })

  it.each([
    ['r/test', 'posts', 'r/test/new'],
    ['r/test/new', 'posts', 'r/test/new'],
    ['r/test/hot', 'hot', 'r/test/hot'],
    ['r/test/top', 'top-day', 'r/test/top?t=day'],
    ['r/test/top/?t=year&utm_source=share', 'top-year', 'r/test/top?t=year'],
    ['r/test/top?t=decade', 'top-day', 'r/test/top?t=day'],
    ['u/test', 'submitted', 'user/test/submitted'],
    ['user/test/submitted?sort=new', 'submitted', 'user/test/submitted'],
    ['user/test/submitted?sort=hot', 'submitted-hot', 'user/test/submitted?sort=hot'],
    ['user/test/submitted/?sort=top&t=month', 'submitted-top-month', 'user/test/submitted?sort=top&t=month'],
    ['user/test/submitted?sort=top', 'submitted-top-all', 'user/test/submitted?sort=top&t=all'],
    ['user/test/comments', 'comments', 'user/test/comments'],
    ['user/test/saved', 'saved', 'user/test/saved']
  ])('opens the Reddit listing of %s', (path, category, listing) => {
    const source = resolveMappedProfileSource(`https://old.reddit.com/${path}`)
    const url = `https://www.reddit.com/${listing}`
    expect(source?.category).toBe(category)
    expect(source?.categories.find((entry) => entry.key === category)?.url).toBe(url)
    // Work that covers a whole profile sees only the default and what the address asked for.
    const main = path.startsWith('r/') ? 'posts' : 'submitted'
    expect(source?.categories.map((entry) => entry.key)).toEqual([...new Set([main, category])])
    // The listing address leads back to the same listing.
    expect(resolveMappedProfileSource(url)?.category).toBe(category)
  })

  it('offers sorts, comments and saved posts as listings on request', () => {
    const windows = ['hour', 'day', 'week', 'month', 'year', 'all']
    const views = (url: string) => resolveMappedProfileSource(url)?.views ?? []
    expect(views('https://reddit.com/r/test').map((view) => view.key)).toEqual(['hot', ...windows.map((window) => `top-${window}`)])
    const user = views('https://reddit.com/user/test')
    expect(user.map((view) => view.key)).toEqual([
      'submitted-hot', ...windows.map((window) => `submitted-top-${window}`), 'comments', 'saved'
    ])
    expect(user.filter((view) => view.requiresAuth).map((view) => view.key)).toEqual(['saved'])
    expect(user.filter((view) => view.newestFirst).map((view) => view.key)).toEqual(['comments', 'saved'])
  })

  it('keeps a mapped comment apart from its submission', () => {
    const url = 'https://www.reddit.com/comments/1abc/comment/9xyz'
    expect(resolveSocialSource(url)).toMatchObject({ url, kind: 'post', category: 'comment' })
    expect(isMappedProfilePostUrl('reddit', url)).toBe(true)
    expect(socialManifestPostKeyPrefix(url)).toBe('reddit:9xyz:')
    expect(resolveSocialSource('https://www.reddit.com/r/test/comments/1abc/title/9xyz')?.url)
      .toBe('https://www.reddit.com/comments/1abc')
  })

  it('walks only creator pages, deduplicates posts and preserves partial results on verification', async () => {
    const root = 'https://pimpbunny.com/onlyfans-creators/kimchie/'
    expect(resolveMappedProfileSource(root)).toMatchObject({ platform: 'pimpbunny', owner: 'kimchie', category: 'videos' })
    expect(resolveMappedProfileSource(root.replace('.com', '.com.example'))).toBeNull()
    const ids: string[] = []
    const result = await walkCreator(root, 'kimchie', new AbortController().signal,
      async url => url === root
        ? { links: ['/videos/a/', '/videos/a/?ref=test', 'https://example.org/videos/b/'], next: '?page=2' }
        : { links: [], blocked: true }, item => ids.push(item.id))
    expect(ids).toEqual(['a'])
    expect(result.complete).toBe(false)
    expect(result.error).toMatch(/verification/)
  })
})

describe('creator map recovery', () => {
  const url = 'https://pimpbunny.com/onlyfans-creators/demo/'
  it('resumes a checked page after interruption and rejects a foreign resume address', async () => {
    const visited: string[] = []
    let checkpoint = ''
    const read = async (address: string) => {
      visited.push(address)
      return address === url ? { links: ['/videos/one/'], next: 'page/2/' } : { links: [], blocked: true }
    }
    const signal = new AbortController().signal
    await walkCreator(url, 'demo', signal, read, () => {}, [], {
      resumeUrl: 'https://example.org/page/2/',
      checkpoint: address => { checkpoint = address }
    })
    expect(visited).toEqual([url, url + 'page/2/'])
    expect(checkpoint).toBe(url + 'page/2/')
    const result = await walkCreator(url, 'demo', signal, async address => {
      expect(address).toBe(checkpoint)
      return { links: ['/videos/two/'] }
    }, () => {}, [], { resumeUrl: checkpoint })
    expect(result.complete).toBe(true)
  })
  it('halts incremental refresh after twelve distinct known videos without replacing their metadata', async () => {
    const known = Array.from({length: 12}, (_, index) => String(index))
    const added: string[] = []
    const result = await walkCreator(url, 'demo', new AbortController().signal,
      async () => ({links: ['new', ...known].map(id => '/videos/' + id + '/'), next: '?page=2'}),
      item => added.push(item.id), known)
    expect(added).toEqual(['new'])
    expect(result.complete).toBe(true)
  })
})
