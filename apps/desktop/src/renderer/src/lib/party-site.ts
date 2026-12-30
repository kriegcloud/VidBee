import type { TFunction } from 'i18next'

const brands: Record<string, string> = {
  discord: 'Discord',
  github: 'GitHub',
  instagram: 'Instagram',
  x: 'X',
  tiktok: 'TikTok',
  threads: 'Threads',
  snapchat: 'Snapchat',
  linkedin: 'LinkedIn',
  vsco: 'VSCO',
  pinterest: 'Pinterest',
  facebook: 'Facebook',
  reddit: 'Reddit',
  pimpbunny: 'PimpBunny',
  redgifs: 'RedGIFs',
  youtube: 'YouTube',
  vk: 'VK',
  onlyfans: 'OnlyFans',
  fansly: 'Fansly'
}

export const partySite = (site: string) => (Object.hasOwn(brands, site) ? brands[site] : site)

const listingCode = /^[a-z][a-z_]*$/

// A saved listing may be a site-specific title. Translate known categories and
// preserve other titles without treating them as arbitrary translation paths.
export function partyListing(t: TFunction, listing: string) {
  if (!listingCode.test(listing)) {
    return listing
  }
  return t(
    [
      `partySocial.listing.${listing}`,
      `socialMedia.categories.${listing}`,
      `onlyFans.routes.${listing}`
    ],
    { defaultValue: listing }
  )
}

/** An older record can hold an internal word instead of a list. It says nothing to a person. */
export function knownListing(t: TFunction, listing: string) {
  const label = partyListing(t, listing)
  return label === listing && listingCode.test(listing) ? '' : label
}
