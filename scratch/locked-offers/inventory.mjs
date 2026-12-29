// Keep IDs as decimal strings. Two different messages can have identical offers.
export function rank(offers) {
  const unique = new Map()
  for (const offer of offers) {
    const { id, cents, photos } = offer
    if (typeof id !== 'string' || !/^[1-9]\d*$/.test(id) ||
        !Number.isSafeInteger(cents) || cents <= 0 ||
        !Number.isSafeInteger(photos) || photos < 0) throw Error('Invalid offer')
    const previous = unique.get(id)
    if (previous && (previous.cents !== cents || previous.photos !== photos || previous.videos !== offer.videos)) {
      throw Error('Offer changed during collection. Rescan before comparing prices.')
    }
    unique.set(id, offer)
  }
  return Array.from(unique.values()).filter(row => row.photos > 0).sort((a, b) =>
    a.cents / a.photos - b.cents / b.photos || a.cents - b.cents || a.id.localeCompare(b.id))
}

export function compare(chat, gallery) {
  const differences = []
  for (const [id, row] of chat) {
    const other = gallery.get(id)
    if (!other) differences.push({ id, issue: 'chat only' })
    else if (row.photos !== other.photos || row.videos !== other.videos || row.cents !== other.cents) {
      differences.push({ id, issue: 'different count or price' })
    }
  }
  for (const id of gallery.keys()) {
    if (!chat.has(id)) differences.push({ id, issue: 'gallery only' })
  }
  return differences
}

export function summarize(rows) {
  const offers = new Map()
  const unclear = []
  for (const row of rows) {
    if (!row.cents || row.opened === true || row.view === true || row.purchase === false) continue
    if (row.count === 0 && !row.media?.length && row.purchase && row.opened === false) {
      offers.set(row.id, { id: row.id, date: row.date, cents: row.cents, photos: 0, videos: 0 })
      continue
    }
    if (!row.media?.length || row.count !== row.media.length ||
        !(row.view === false || row.opened === false || row.media.some(m => m.view === false))) {
      unclear.push(row.id)
      continue
    }
    const locked = row.media.filter(m => !m.view && !row.previews?.includes(m.id))
    const photos = locked.filter(m => m.type === 'photo').length
    const videos = locked.filter(m => m.type === 'video').length
    offers.set(row.id, { id: row.id, date: row.date, cents: row.cents, photos, videos })
  }
  return { offers, unclear }
}

export function report(chat, gallery, base) {
  const a = summarize(chat.rows)
  const b = summarize(gallery.rows)
  const rows = rank(a.offers.values())
  const complete = chat.ended && gallery.ended && !chat.failure && !gallery.failure
  const mediaOffers = (source, result) => new Map(source.rows
    .filter(row => row.count > 0 && result.offers.has(row.id))
    .map(row => [row.id, result.offers.get(row.id)]))
  const differences = complete ? compare(mediaOffers(chat, a), mediaOffers(gallery, b)) : []
  const mediaCounts = source => new Map(source.rows.filter(row => row.count > 0)
    .map(row => [row.id, { photos: row.count }]))
  const chatMedia = mediaCounts(chat)
  const galleryMedia = mediaCounts(gallery)
  const media = complete ? compare(chatMedia, galleryMedia) : []
  const unranked = Array.from(a.offers.values()).filter(row => row.photos === 0)
  const lines = [
    '# Locked photo offers',
    '',
    'Prices in US dollars before tax. Only locked photos count toward the unit price.',
    '',
    ...[['Chat', chat, a], ['Gallery', gallery, b]].map(([name, source, result]) =>
      name + ' — ' + (source.ended && !source.failure ? 'end reached' : 'PARTIAL') +
      ', ' + source.pages + ' pages, ' + source.rows.length + ' entries, ' + result.offers.size +
      ' locked offers, ' + result.unclear.length + ' unresolved.'),
    '',
    'Media messages in chat ' + chatMedia.size + ', in gallery ' + galleryMedia.size + '.',
    '',
    rows.length + ' ranked messages. ' + (complete
      ? differences.length + ' locked media offer differences. ' + media.length + ' media message differences.'
      : 'Gallery parity is unverified until both scans finish.'),
    '',
    '| Rank | Sent (UTC) | Price | Photos | Videos | $/photo | Message |',
    '| ---: | --- | ---: | ---: | ---: | ---: | --- |',
    ...rows.map(({id, date, cents, photos, videos}, index) =>
      '| ' + [index + 1, new Date(date).toISOString().slice(0,16).replace('T',' '),
        '$' + (cents / 100).toFixed(2), photos, videos, '$' + (cents / photos / 100).toFixed(4),
        '[' + id + '](' + base + '/?firstId=' + id + ')'].join(' | ') + ' |'),
    '',
    '## Locked offers with no photos',
    '',
    ...unranked.map(({ id, cents, videos }) =>
      '- [' + id + '](' + base + '/?firstId=' + id + ') — $' + (cents / 100).toFixed(2) + ', videos ' + videos),
    '',
    '## Coverage notes',
    '',
    'Zero-attachment messages are excluded from the media comparison. Times are UTC.',
    '',
    ...media.map(({ id, issue }) => '- Media message ' + id + ' — ' + issue),
    '',
    ...differences.map(({ id, issue }) => '- ' + id + ' — ' + issue),
    ...a.unclear.map(id => '- Unresolved chat offer ' + id),
    ...b.unclear.map(id => '- Unresolved gallery offer ' + id),
    ''
  ]
  return lines.join('\n')
}

export function csv(chat, base) {
  const { offers } = summarize(chat.rows)
  const rows = rank(offers.values())
  const status = chat.ended && !chat.failure ? 'complete' : 'partial'
  return ['chat_status,rank,sent_utc,usd,locked_photos,locked_videos,usd_per_photo,message_url',
    ...rows.map(({id, date, cents, photos, videos}, index) =>
      [status, index + 1, new Date(date).toISOString(), (cents / 100).toFixed(2), photos, videos,
        (cents / photos / 100).toFixed(6), base + '/?firstId=' + id].join(',')), ''].join('\r\n')
}

export function observeRow(rows, row) {
  const previous = rows.get(row.id)
  if (previous) {
    // Normalize undefined properties lost in a JSON checkpoint.
    const snapshot = item => JSON.stringify([item.cents, item.count, item.opened, item.view,
      item.purchase, item.previews, item.media?.map(m => [m.id, m.type, m.view])])
    if (snapshot(previous) !== snapshot(row)) throw Error('Offer changed. Restart without --resume.')
  }
  rows.set(row.id, row)
}

export function sampleLinks(rows, inGallery) {
  if (!rows.length) throw Error('No links checked. No ranked photo offers.')
  return new Set([...rows.slice(0, 3), rows.at(-1), rows.find(row => !inGallery.has(row.id))].filter(Boolean))
}

export function anchorPosition(id, older, newer) {
  if (String(older[0]?.id) !== id || String(newer[0]?.id) !== id) throw Error('Wrong anchor')
  const ids = [...older].reverse().concat(newer.slice(1)).map(row => String(row.id))
  if (new Set(ids).size !== ids.length) throw Error('Ambiguous message order')
  return { index: ids.indexOf(id), total: ids.length }
}
