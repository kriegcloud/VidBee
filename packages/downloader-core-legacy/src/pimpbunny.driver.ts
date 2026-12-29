import * as MutableHashSet from 'effect/MutableHashSet'
import { isMappedProfilePostUrl } from './mapped-profile-source'
import type { Page, Response } from 'playwright-core'
import type { ProfileMapOptions, SocialMappedItem } from './social-media-service'

interface Card {
  href: string
  title?: string
  thumbnail?: string
  duration?: number
  publishedAt?: number
}
export interface CreatorPage {
  cards?: readonly Card[]
  incomplete?: string
  links: readonly string[]
  next?: string
  blocked?: boolean
}

/** Only traverse numbered pages of this creator. Never follow recommendations off-site. */
export async function walkCreator(
  root: string,
  owner: string,
  signal: AbortSignal,
  read: (url: string) => Promise<CreatorPage>,
  onItem: (item: SocialMappedItem) => void,
  knownIds: readonly string[] = [],
  options: ProfileMapOptions = {}
) {
  const pages = MutableHashSet.empty<string>()
  const posts = MutableHashSet.empty<string>()
  const known = MutableHashSet.fromIterable(knownIds)
  let consecutive = 0
  const allowed = (address: string) =>
    address.startsWith(root) &&
    /^(?:(?:page\/)?\d+\/?|\?page=\d+)$/.test(address.slice(root.length))
  let url = options.resumeUrl && allowed(options.resumeUrl) ? options.resumeUrl : root
  while (!signal.aborted) {
    if (MutableHashSet.has(pages, url) || MutableHashSet.size(pages) >= 200) {
      return { complete: false, error: 'PimpBunny pagination repeated or exceeded 200 pages.' }
    }
    MutableHashSet.add(pages, url)
    const page = await read(url)
    if (signal.aborted) break
    if (page.blocked)
      return {
        complete: false,
        error: 'PimpBunny returned a browser verification page. Retry later.'
      }
    let found = false
    for (const link of page.links) {
      let target: URL
      try {
        target = new URL(link, url)
      } catch {
        continue
      }
      if (target.origin === 'https://www.pimpbunny.com') target.hostname = 'pimpbunny.com'
      target.search = ''
      target.hash = ''
      if (!isMappedProfilePostUrl('pimpbunny', target.href)) continue
      const id = target.pathname.split('/')[2]
      if (!id) continue
      found = true
      if (MutableHashSet.has(posts, id)) continue
      MutableHashSet.add(posts, id)
      const card = page.cards?.find((entry) => entry.href === link)
      const { title, thumbnail, duration, publishedAt } = card ?? {}
      const item = {
        id,
        url: target.href,
        author: owner,
        images: 0,
        videos: 1,
        title,
        thumbnail,
        duration,
        publishedAt
      }
      if (!MutableHashSet.has(known, id)) onItem(item)
      consecutive = MutableHashSet.has(known, id) ? consecutive + 1 : 0
      if (consecutive >= 12 && !page.incomplete) return { complete: true }
    }
    if (page.incomplete) return { complete: false, error: page.incomplete }
    if (!found)
      return { complete: false, error: 'No recognizable PimpBunny videos on this creator page.' }
    if (!page.next) return { complete: true }
    const next = new URL(page.next, url)
    next.hash = ''
    if (!allowed(next.href)) {
      return { complete: false, error: 'Unrecognized PimpBunny pagination link.' }
    }
    url = next.href
    options.checkpoint?.(url)
  }
  return { complete: false }
}

/** A creator attribution in the card is required. Sidebars can contain unrelated videos. */
export async function readCreatorPage(
  page: Page,
  root: string,
  address: string,
  options: ProfileMapOptions
): Promise<CreatorPage> {
  const response = await page.goto(address, { waitUntil: 'domcontentloaded' })
  if (response?.status() === 429)
    return { links: [], incomplete: 'RateLimited: PimpBunny is limiting requests. Retry later.' }
  if (response?.status() === 404 || response?.status() === 410)
    return { links: [], incomplete: 'PimpBunny creator is unavailable.' }
  const selector = 'main a.b6m-video[href^="/videos/"]'
  const cards = page.locator(selector)
  await cards
    .first()
    .waitFor({ state: 'attached', timeout: 15000 })
    .catch(() => {})
  if (!page.url().startsWith(root))
    return { links: [], incomplete: 'PimpBunny redirected away from the creator.' }
  if (!(await cards.count())) {
    const blocked = response?.status() === 403 || (await page.locator('body[data-pow]').count()) > 0
    return { links: [], blocked }
  }
  let incomplete: string | undefined
  for (let step = 0; step < 50; step++) {
    const count = await cards.count()
    const more = page
      .locator('main button')
      .filter({ hasText: /^(load|show) more( videos)?$/i })
      .first()
    const clicked = await more.isVisible()
    if (clicked) await more.click({ timeout: 5000 })
    else await cards.last().scrollIntoViewIfNeeded()
    const grew = await cards
      .nth(count)
      .waitFor({ state: 'attached', timeout: clicked ? 8000 : 1600 })
      .then(
        () => true,
        () => false
      )
    if (!grew) {
      if (clicked) incomplete = 'PimpBunny load more did not advance.'
      break
    }
    if (step === 49) incomplete = 'PimpBunny still has more videos. Retry this listing.'
  }
  const result = await page.evaluate(
    ({ selector, root }) => {
      const creator = new URL(root).pathname
      const cards: Card[] = []
      for (const a of document.querySelectorAll<HTMLAnchorElement>(selector)) {
        const owners = a.parentElement?.querySelectorAll<HTMLAnchorElement>(
          'a[href^="/onlyfans-creators/"]'
        )
        if (
          !owners ||
          !Array.from(owners).some(
            (link) => link.origin === location.origin && link.pathname === creator
          )
        )
          continue
        const image = a.querySelector('img')
        const time = a.querySelector('[class*="_duration_"]')?.textContent?.trim()
        const duration =
          time && /^\d+(?::\d\d){1,2}$/.test(time)
            ? time.split(':').reduce((total, n) => total * 60 + Number(n), 0)
            : undefined
        cards.push({ href: a.href, title: image?.alt, thumbnail: image?.src, duration })
      }
      const avatar = document.querySelector<HTMLImageElement>(
        'main img[width="280"][height="354"]'
      )?.src
      const next = document.querySelector<HTMLAnchorElement>(
        'a[rel="next"], main .pagination a.next, main .pagination .next a'
      )?.href
      return { cards, avatar, next }
    },
    { selector, root }
  )
  if (result.avatar?.startsWith('https://pimpbunny.com/')) options.profilePicture?.(result.avatar)
  const valid: Card[] = []
  for (const card of result.cards) {
    if (!isMappedProfilePostUrl('pimpbunny', card.href)) continue
    if (!card.thumbnail?.startsWith('https://pimpbunny.com/')) card.thumbnail = undefined
    valid.push(card)
  }
  return { links: valid.map((card) => card.href), cards: valid, next: result.next, incomplete }
}

/** Only accept the site's own full-length player. Ad players also mount inside the player container. */
export async function resolvePlayer(page: Page, url: string) {
  if (!isMappedProfilePostUrl('pimpbunny', url)) throw new Error('Invalid PimpBunny post.')
  const responses: Response[] = []
  const observe = (response: Response) => {
    if (
      response.ok() &&
      response.headers()['content-type']?.startsWith('video/mp4') &&
      /^https:\/\/st\d+\.pimpbunny\.com\//.test(response.url())
    )
      responses.push(response)
  }
  page.on('response', observe)
  try {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded' })
    if (response?.status() === 404 || response?.status() === 410)
      throw new Error('PimpBunny video removed.')
    if (response?.status() === 429) throw new Error('RateLimited: PimpBunny is limiting requests.')
    const match = await page
      .waitForFunction(
        () => {
          const duration = Number(
            document.querySelector<HTMLMetaElement>('meta[property="video:duration"]')?.content
          )
          if (!(duration > 0)) return null
          const videos = Array.from(document.querySelectorAll<HTMLVideoElement>('main video'))
          return (
            videos
              .filter(
                (v) =>
                  /^https:\/\/(?:st\d+\.)?pimpbunny\.com\//.test(v.currentSrc) &&
                  Number.isFinite(v.duration) &&
                  Math.abs(v.duration - duration) <= 1 &&
                  v.videoHeight > 0
              )
              .sort((a, b) => b.videoHeight - a.videoHeight)[0]?.currentSrc ?? null
          )
        },
        undefined,
        { timeout: 25000 }
      )
      .catch(() => null)
    const media = await match?.jsonValue()
    if (
      !media ||
      page.url().split('?')[0] !== url.split('?')[0] ||
      !/^https:\/\/(?:st\d+\.)?pimpbunny\.com\//.test(media)
    ) {
      throw new Error('PimpBunny video unavailable. Check access in the dedicated browser.')
    }
    const selected = responses.find((response) => {
      let first = response.request()
      let previous = first.redirectedFrom()
      while (previous) {
        first = previous
        previous = first.redirectedFrom()
      }
      return first.url() === media
    })
    if (!selected) throw new Error('No verified PimpBunny MP4 response.')
    return selected.url()
  } finally {
    page.off('response', observe)
  }
}

/** Read only the publication fields supplied by the creator's video page. */
export async function enrichCards(
  page: Page,
  listing: CreatorPage,
  known: readonly string[],
  signal: AbortSignal
) {
  for (const card of listing.cards ?? []) {
    if (signal.aborted) break
    if (known.includes(new URL(card.href).pathname.split('/')[2])) continue
    const response = await page.goto(card.href, { waitUntil: 'domcontentloaded' })
    if (!response?.ok() || page.url() !== card.href) {
      listing.incomplete =
        response?.status() === 429
          ? 'RateLimited: Retry later.'
          : 'Some PimpBunny videos are unavailable.'
      break
    }
    const date = await page
      .locator('meta[property="video:release_date"]')
      .first()
      .getAttribute('content', { timeout: 1000 })
      .catch(() => null)
    if (date && Number.isFinite(Date.parse(date))) card.publishedAt = Date.parse(date)
  }
  return listing
}
