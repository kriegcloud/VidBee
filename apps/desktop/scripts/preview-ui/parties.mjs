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
  const updates = new Map()
  const profiles = []
  const tiles = []
  let revision = 1
  if (downloads.length) {
    for (const [id, name, kind, indices] of examples) {
      const files = indices.map((i) => downloads[i])
      const account = `@${id}`
      parties.push(party(id, name, kind, files))
      profiles.push({
        standing: 'live',
        site: 'youtube',
        account,
        url: `https://example.invalid/${id}`,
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
      case 'Parties.UpdateParty': {
        if (query.action === 'status') {
          return updates.get(partyId) ?? null
        }
        if (query.action !== 'start') {
          return unsupported(tag)
        }
        // The sample is offline. Only describe its local files.
        const total = profiles.filter(
          (row) => row.owner.id === partyId && !row.updatesStopped
        ).length
        const now = Date.now()
        const result = {
          partyId,
          updateId: query.requestId,
          phase: 'finished',
          reason: total === 0 ? 'empty' : null,
          startedAt: now,
          finishedAt: now,
          total,
          checked: total,
          added: 0,
          restored: 0,
          partial: 0,
          missing: 0,
          unverified: 0,
          pending: 0,
          issues: [],
          noticeId: null,
          revision
        }
        updates.set(partyId, result)
        return result
      }
      case 'Parties.MapQueue':
        return { autoDownload: false, queue: null, downloads: [] }
      case 'Parties.DownloadBatches':
        return []
      case 'Parties.Faces':
        // Opening a video checks recognition status even when recognition is off.
        if (query.action !== 'status') {
          return unsupported(tag)
        }
        return {
          enabled: false,
          paused: false,
          stopped: false,
          pending: 0,
          waiting: 0,
          completed: 0,
          failed: 0,
          failures: [],
          total: 0,
          totalFiles: 0,
          rows: [],
          revision
        }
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
      case 'Parties.Find': {
        // Each sample has at most one profile. Only the profile display includes the @.
        const nameKey = (text) => text.toLowerCase().replaceAll('ς', 'σ')
        const nameQuery = nameKey(search.trim())
        const handle = search.trim().toLowerCase().replace(/^@/, '')
        const found = parties.map((row) => ({
          ...row,
          matchedAccounts: profiles
            .filter((profile) => profile.owner.id === row.id)
            .map(({ site, account }) => ({ site, account: account.replace(/^@/, '') }))
            .filter(({ account }) => handle && account.toLowerCase().includes(handle))
        }))
        return page(
          found.filter(
            (row) =>
              (!kind || kind === row.kind) &&
              (nameKey(row.name).includes(nameQuery) || row.matchedAccounts.length)
          )
        )
      }
      case 'Parties.Get': {
        const row = parties.find((entry) => entry.id === partyId)
        if (!row) {
          throw PartyFailure.make({ code: 'missing' })
        }
        return row
      }
      case 'Parties.Create': {
        const row = party(`new-${revision}`, query.name, kind, [])
        parties.push(row)
        revision++
        return row
      }
      case 'Parties.Profiles':
        return page(
          profiles.filter(
            (row) =>
              (!partyId || row.owner.id === partyId) &&
              (!accountId || row.accountId === accountId) &&
              // No sample party has a second account on the same site.
              !query.renamedFrom &&
              matches(row.account)
          )
        )
      case 'Parties.SetAccountUpdates': {
        const index = profiles.findIndex((row) => row.accountId === accountId)
        if (index < 0 || profiles[index].owner.id !== partyId) {
          throw PartyFailure.make({ code: 'changed' })
        }
        const { updatesStopped: _stopped, ...row } = profiles[index]
        profiles[index] = query.stopped ? { ...row, updatesStopped: true } : row
        revision++
        return { revision }
      }
      case 'Parties.Folders':
        return { partyId, general: directory, directory: null, accounts: [] }
      case 'Parties.Library':
      case 'Parties.Appearances':
        return page(
          tiles.filter(
            (tile) =>
              tile.sources[0].account === `@${partyId}` &&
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
      case 'Parties.OpenMedia':
      case 'Parties.Details': {
        const tile = tiles.find(
          (entry) => entry.id === query.itemId && entry.sources[0].account === `@${partyId}`
        )
        if (!tile) {
          throw PartyFailure.make({ code: 'missing' })
        }
        if (tag === 'Parties.OpenMedia') {
          return { ...tile, taskId: tile.id }
        }
        const { id, version, verdict, cover } = tile
        const path = `${directory}/${downloads.find((file) => file.id === id).savedFileName}`
        const { section } = query
        if (section === 'copies') {
          return page([{ id, section, path, available: true }])
        }
        if (section === 'parties') {
          const party = profiles.find((profile) => profile.owner.id === partyId).owner
          return page([{ id, section, party, verdict, version, cover }])
        }
        const source = {
          ...tile.sources[0],
          id,
          path,
          version,
          post: `task:${id}`,
          reason: 'task-output',
          state: 'supported',
          accountId: partyId
        }
        return page([{ id, section, source }])
      }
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
