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
