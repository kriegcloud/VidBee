import { PartyFailure } from '@shared/Parties.model'
import { directory } from './samples.mjs'

// Each example links to entries in the very same sample download history.
const examples = [
  ['northloop', 'North Loop Studio', 'organization', [0, 4]],
  ['listeningroom', 'The Listening Room', 'collective', [1, 5]],
  ['mararivera', 'Mara Rivera', 'person', [2, 3]]
]

function party(id, name, kind, files) {
  return {
    id,
    name,
    kind,
    accounts: files.length ? 1 : 0,
    items: files.length,
    waiting: 0,
    unavailable: 0,
    cover: files[0]?.filePath ?? null,
    confirmed: 0,
    mapped: 0,
    uncertain: 0,
    withheld: 0,
    excluded: 0,
    references: 0,
    undoId: null,
    undoes: null,
    gaps: []
  }
}

export function sampleParties(downloads) {
  const parties = []
  const profiles = []
  const tiles = []
  let revision = 1
  if (downloads.length) {
    for (const [id, name, kind, indices] of examples) {
      const files = indices.map((i) => downloads[i])
      const account = '@' + id
      parties.push(party(id, name, kind, files))
      profiles.push({
        standing: 'live',
        site: 'youtube',
        account,
        url: 'https://example.invalid/' + id,
        accountId: id,
        owner: { id, name, kind },
        state: 'claimed',
        files: files.length,
        posts: 0
      })
      for (const file of files) {
        tiles.push({
          id: file.id,
          version: 1,
          kind: file.type,
          path: file.filePath,
          savedAt: file.downloadedAt,
          verified: true,
          verdict: 'unjudged',
          excluded: false,
          reference: false,
          cover: file === files[0],
          direct: true,
          sources: [{ site: 'youtube', account, listing: 'videos' }],
          sourceCount: 1,
          copies: 1
        })
      }
    }
  }

  return (tag, query, unsupported) => {
    const { partyId, kind, accountId, limit, search = '' } = query
    const matches = (name) => name.toLowerCase().includes(search.trim().toLowerCase())
    const page = (rows) => {
      const start = Number(query.cursor ?? 0)
      const end = start + (limit ?? rows.length)
      return {
        rows: rows.slice(start, end),
        total: rows.length,
        next: end < rows.length ? String(end) : null,
        revision,
        partial: false
      }
    }
    switch (tag) {
      case 'Parties.MapQueue':
        return { autoDownload: false, queue: null, downloads: [] }
      case 'Parties.DownloadBatches':
        return []
      case 'Parties.Status':
      case 'Parties.Refresh':
        return {
          revision,
          folders: 0,
          scanning: false,
          partial: false,
          unattributed: 0,
          pending: 0,
          verified: tiles.length,
          withheld: false,
          cleanup: false,
          lastRefresh: null,
          backup: false
        }
      case 'Parties.Find':
        return page(
          parties.filter(
            (row) =>
              (!kind || kind === row.kind) &&
              (matches(row.name) || profiles.some((p) => p.owner.id === row.id && matches(p.account)))
          )
        )
      case 'Parties.Get': {
        const row = parties.find((entry) => entry.id === partyId)
        if (!row) throw PartyFailure.make({ code: 'missing' })
        return row
      }
      case 'Parties.Create': {
        const row = party('new-' + revision, query.name, kind, [])
        parties.push(row)
        revision++
        return row
      }
      case 'Parties.Profiles':
        return page(profiles.filter((row) => (!partyId || row.owner.id === partyId) && matches(row.account)))
      case 'Parties.Folders':
        return { partyId, general: directory, directory: null, accounts: [] }
      case 'Parties.Library':
      case 'Parties.Appearances':
        return page(
          tiles.filter(
            (tile) =>
              tile.sources[0].account === '@' + partyId &&
              (!accountId || accountId === partyId) &&
              (tag === 'Parties.Library' || tile.kind !== 'audio') &&
              (!kind || tile.kind === kind) &&
              !query.confirmed &&
              !query.references &&
              (!query.verdict || query.verdict === tile.verdict) &&
              matches(tile.path)
          )
        )
      case 'Parties.TilePicture': {
        const url = downloads.find((file) => file.filePath === query.path)?.thumbnail ?? null
        return { url, missing: url === null }
      }
      case 'Parties.OpenMedia': {
        const tile = tiles.find((entry) => entry.id === query.itemId)
        if (!tile) throw PartyFailure.make({ code: 'missing' })
        return { ...tile, taskId: tile.id }
      }
      case 'Parties.Details':
      case 'Parties.Mapped':
      case 'Parties.Websites':
      case 'Parties.Connections':
      case 'Parties.Exclusions':
      case 'Parties.Unavailable':
      case 'Parties.DiscoveryRuns':
      case 'Parties.Collections':
      case 'Parties.ListIgnores':
        return page([])
      default:
        return unsupported(tag)
    }
  }
}
