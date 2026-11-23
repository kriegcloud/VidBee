import { profileFixture } from './audit-profile-harness.mjs'
import { clock, desktopHost, retained, rule } from './harness.mjs'
import { kernelLoader } from './kernel-harness.mjs'
export async function observe(mutation) {
  const rows = []
  for (const linked of [
    ['a', 'b', 'a', 'c', 'b'],
    ['a', 'b'],
    ['', undefined, null, 'b', 'a']
  ]) {
    const h = desktopHost(mutation, {
      api: {
        get: async () => rule({ items: linked.map((taskId) => ({ taskId })) }),
        remove: async () => h.trace.push(['remove'])
      },
      queue: {
        get: (id) => ({ id, status: 'queued' }),
        list: (input) => {
          h.trace.push(['page', input])
          return input.cursor
            ? { tasks: [{ id: 'b', subscriptionId: 'sub', status: 'queued' }], nextCursor: null }
            : {
                tasks: ['c', 'a', 'c'].map((id) => ({
                  id,
                  subscriptionId: 'sub',
                  status: 'queued'
                })),
                nextCursor: 'second'
              }
        }
      }
    })
    await h.host.removeDesktopSubscription('sub')
    rows.push({ linked, trace: h.trace })
  }
  const feed = kernelLoader(mutation)('packages/subscriptions-core/src/feed-items.ts')
  const entries = [
    {
      id: 'one',
      items: [
        { id: 'a', publishedAt: 5 },
        { id: 'z', publishedAt: 5 },
        { id: 'a', publishedAt: 5 }
      ]
    },
    {
      id: 'two',
      items: [
        { id: 'm', publishedAt: 5 },
        { id: 'new', publishedAt: 6 }
      ]
    }
  ]
  rows.push({ case: 'equal-time-encounters', value: feed.getSubscriptionFeedEntries(entries) })
  const normalized = feed.normalizeFeedItems(
    ['a', 'z', 'a'].map((guid) => ({ guid, title: guid, link: guid })),
    { now: () => 5, parseDate: () => 5 }
  )
  rows.push({
    case: 'normalize-and-first-duplicate',
    normalized,
    deduped: feed.dedupeFeedItems([
      { id: 'a', value: 'first' },
      { id: 'z', value: 'middle' },
      { id: 'a', value: 'last' }
    ])
  })
  for (const field of ['mediaThumbnail', 'enclosure', 'mediaContent']) {
    for (const prefix of [
      [],
      [undefined],
      [null],
      [{ url: '' }],
      [undefined, null, { url: '' }, { url: '', type: 'image/png' }]
    ]) {
      const input = {
        [field]: [
          ...prefix,
          { url: 'valid', type: 'image/png' },
          { url: 'later', type: 'image/jpeg' }
        ]
      }
      rows.push({
        field,
        prefix,
        raw: feed.interpretThumbnail(input),
        typed: feed.resolveThumbnail(input)
      })
    }
  }
  for (const href of ['', ' ', undefined, null]) {
    const input = { itunes: { image: { href, url: ' https://fixture.invalid/valid.jpg ' } } }
    rows.push({
      href,
      raw: feed.interpretThumbnail(input),
      typed: feed.resolveThumbnail(input),
      cover: feed.interpretFeedCover(input, [], []),
      typedCover: feed.resolveFeedCover(input, [], [])
    })
  }
  for (const platform of ['x', 'tiktok', 'instagram']) {
    for (const first of ['', undefined, null, 0, false, 'first']) {
      const h = profileFixture(mutation, { platform, first })
      const result = await clock(() => h.module.enqueueProfileSubscriptionItem(h.deps, h.context))
      rows.push({ platform, first, result: result.trace, reads: h.trace })
    }
  }
  return retained(rows)
}
