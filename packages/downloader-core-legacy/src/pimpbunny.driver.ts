import * as MutableHashSet from 'effect/MutableHashSet'
import { isMappedProfilePostUrl } from './mapped-profile-source'
import type { SocialMappedItem } from './social-media-service'

export interface CreatorPage {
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
  onItem: (item: SocialMappedItem) => void
) {
  const pages = MutableHashSet.empty<string>()
  const posts = MutableHashSet.empty<string>()
  let url = root
  while (!signal.aborted) {
    if (MutableHashSet.has(pages, url) || MutableHashSet.size(pages) >= 200) {
      return { complete: false, error: 'PimpBunny pagination repeated or exceeded 200 pages.' }
    }
    MutableHashSet.add(pages, url)
    const page = await read(url)
    if (signal.aborted) break
    if (page.blocked) return { complete: false, error: 'PimpBunny returned a browser verification page. Retry later.' }
    let found = false
    for (const link of page.links) {
      let target: URL
      try { target = new URL(link, url) } catch { continue }
      if (target.origin === 'https://www.pimpbunny.com') target.hostname = 'pimpbunny.com'
      target.search = ''
      target.hash = ''
      if (!isMappedProfilePostUrl('pimpbunny', target.href)) continue
      const id = target.pathname.split('/')[2]
      if (!id) continue
      found = true
      if (MutableHashSet.has(posts, id)) continue
      MutableHashSet.add(posts, id)
      onItem({ id, url: target.href, author: owner, images: 0, videos: 1 })
    }
    if (!found) return { complete: false, error: 'No recognizable PimpBunny videos on this creator page.' }
    if (!page.next) return { complete: true }
    const next = new URL(page.next, url)
    next.hash = ''
    if (!next.href.startsWith(root) || !/^(?:(?:page\/)?\d+\/?|\?page=\d+)$/.test(next.href.slice(root.length))) {
      return { complete: false, error: 'Unrecognized PimpBunny pagination link.' }
    }
    url = next.href
  }
  return { complete: false }
}
