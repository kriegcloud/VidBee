import { walkCreator } from '../src/pimpbunny.driver'
import { NODE } from './fixtures/node-runtime'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { TaskQueueAPI } from '@vidbee/task-queue-legacy'
import {
  downloadSocialMedia,
  mapSocialMediaProfile,
  type SocialMappedItem
} from '../src/social-media-service'
import { SocialProfileManager } from '../src/social-profile-manager'

test('social mapping retains post references without accepting media URLs', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'vidbee-social-map-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const bin = path.join(root, 'fake-gallery')
  await writeFile(
    bin,
    `#!${NODE}
const fs = require('node:fs');
const path = require('node:path');
const raw = process.argv.find((arg) => arg.startsWith('extractor.vidbee-social.destination='));
const destination = JSON.parse(raw.slice(raw.indexOf('=') + 1));
const manifest = path.join(destination, '.vidbee', 'social-media.sqlite');
fs.mkdirSync(path.dirname(manifest), { recursive: true });
fs.writeFileSync(manifest, 'manifest');
const emit = (value) => process.stdout.write('__VIDBEE_SOCIAL__\\t' + JSON.stringify(value) + '\\n');
emit({ type: 'item', item: { id: '123456789', url: 'https://x.com/i/web/status/123456789', author: 'fixture', kind: 'image' } });
emit({ type: 'item', item: { id: '123456789', url: 'https://cdn.example/secret.jpg', author: 'fixture', kind: 'image' } });
emit({ type: 'complete', summary: { posts: 1, images: 1, videos: 0, downloaded: 0, existing: 0, failed: 0, totalSize: 0, reason: 'exhausted', manifestPath: manifest, startedAt: 1, finishedAt: 2 } });
`,
    { mode: 0o755 }
  )
  const items: SocialMappedItem[] = []
  const result = await mapSocialMediaProfile(
    'https://x.com/fixture/tweets',
    { resolveBinaryPath: () => bin },
    undefined,
    new AbortController().signal,
    (item) => items.push(item)
  )
  assert.deepEqual(result, { complete: true })
  assert.equal(items.length, 1)
  assert.equal(items[0]?.url, 'https://x.com/i/web/status/123456789')

  const manager = new SocialProfileManager({
    storageDir: path.join(root, 'profiles'),
    resolveYtDlpPath: () => bin,
    runtime: { resolveBinaryPath: () => bin }
  })
  assert.ok(
    ['mapping', 'complete'].includes(
      manager.map('https://x.com/fixture', 'tweets').categories.tweets?.state ?? ''
    )
  )
  let saved = manager.get('https://x.com/fixture')
  for (let attempt = 0; attempt < 40 && saved.categories.tweets?.state === 'mapping'; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 25))
    saved = manager.get('https://x.com/fixture')
  }
  assert.equal(saved.categories.tweets?.state, 'complete')
  assert.equal(saved.categories.tweets?.items.length, 1)
  assert.equal(saved.categories.tweets?.items[0]?.images, 1)
  manager.map('https://x.com/fixture', 'tweets')
  for (let attempt = 0; attempt < 40; attempt++) {
    saved = manager.get('https://x.com/fixture')
    if (saved.categories.tweets?.state !== 'mapping') {
      break
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  assert.equal(saved.categories.tweets?.items[0]?.images, 1)
  assert.equal(manager.list()[0]?.owner, 'fixture')
})

test('X mapping reports an empty traversal and rejected browser cookies instead of ready', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'vidbee-x-map-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const bin = path.join(root, 'fake-gallery')
  await writeFile(
    bin,
    `#!${NODE}
const fs = require('node:fs');
const path = require('node:path');
const raw = process.argv.find((arg) => arg.startsWith('extractor.vidbee-social.destination='));
const destination = JSON.parse(raw.slice(raw.indexOf('=') + 1));
const manifest = path.join(destination, '.vidbee', 'social-media.sqlite');
fs.mkdirSync(path.dirname(manifest), { recursive: true });
fs.writeFileSync(manifest, 'manifest');
console.log('__VIDBEE_SOCIAL__\\t' + JSON.stringify({ type: 'complete', summary: { posts: 0, images: 0, videos: 0, downloaded: 0, existing: 0, failed: 0, totalSize: 0, reason: 'exhausted', manifestPath: manifest, startedAt: 1, finishedAt: 2 } }));
`,
    { mode: 0o755 }
  )
  const options = { resolveBinaryPath: () => bin }
  const signal = new AbortController().signal
  const empty = await mapSocialMediaProfile(
    'https://x.com/fixture/tweets',
    options,
    undefined,
    signal,
    () => {}
  )
  assert.equal(empty.complete, false)
  assert.match(empty.error ?? '', /no downloadable posts/i)

  await writeFile(
    bin,
    `#!${NODE}
process.stderr.write("[twitter][error] 'Could not authenticate you'\\n");
process.exit(4);
`,
    { mode: 0o755 }
  )
  const rejected = await mapSocialMediaProfile(
    'https://x.com/fixture/tweets',
    options,
    undefined,
    signal,
    () => {}
  )
  assert.equal(rejected.complete, false)
  assert.match(rejected.error ?? '', /AuthRequired/)
})

test('TikTok login errors reflect the chosen source and keep saved posts across retries', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'vidbee-tiktok-map-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const bin = path.join(root, 'fake-gallery')
  const profile = 'https://www.tiktok.com/@fixture'
  const item = { id: '123456789', url: `${profile}/video/123456789`, author: 'fixture', kind: 'video' }
  const fail = async (emit: boolean) =>
    writeFile(
      bin,
      `#!${NODE}
${emit ? `console.log('__VIDBEE_SOCIAL__\\t' + JSON.stringify(${JSON.stringify({ type: 'item', item })}));` : ''}
console.error('[tiktok][error] Login required');
process.exitCode = 4;
`,
      { mode: 0o755 }
    )
  const modes: Array<string | undefined> = []
  let missing = false
  const manager = new SocialProfileManager({
    storageDir: path.join(root, 'profiles'),
    resolveYtDlpPath: () => bin,
    runtime: {
      resolveBinaryPath: () => bin,
      resolveExtraArgs: (settings) => {
        modes.push(settings?.tiktokSignIn)
        if (missing) throw new Error('AuthRequired: missing dedicated browser')
        return []
      }
    }
  })
  await fail(true)
  const first = await manager.mapAndWait(profile, 'posts', { tiktokSignIn: 'settings' })
  assert.equal(first.categories.posts?.state, 'auth-required')
  assert.match(first.categories.posts?.error ?? '', /AuthRequired:.*Settings/)
  assert.doesNotMatch(first.categories.posts?.error ?? '', /dedicated/i)
  assert.equal(first.categories.posts?.items.length, 1)
  await fail(false)
  for (const tiktokSignIn of ['dedicated', 'auto'] as const) {
    const retry = await manager.mapAndWait(profile, 'posts', { tiktokSignIn })
    assert.equal(retry.categories.posts?.state, 'auth-required')
    assert.match(retry.categories.posts?.error ?? '', tiktokSignIn === 'auto' ? /Automatic/ : /dedicated/)
    assert.deepEqual(retry.categories.posts?.items, first.categories.posts?.items)
  }
  missing = true
  const stopped = await manager.mapAndWait(profile, 'posts', { tiktokSignIn: 'dedicated' })
  assert.equal(stopped.categories.posts?.state, 'auth-required')
  assert.match(stopped.categories.posts?.error ?? '', /missing dedicated browser/)
  assert.deepEqual(stopped.categories.posts?.items, first.categories.posts?.items)
  assert.deepEqual(modes, ['settings', 'dedicated', 'auto', 'dedicated'])
})

test('selected social profile posts share one batch with their original order', async () => {
  const options: Record<string, unknown>[] = []
  const queue = {
    setMaxPerGroup: async () => {},
    add: async ({ input }: { input: { options?: Record<string, unknown> } }) => {
      options.push(input.options ?? {})
      return { id: `task-${options.length}` }
    }
  } as unknown as TaskQueueAPI
  const batch = { id: 'profile-batch', title: '@fixture', order: 0 }

  await downloadSocialMedia(
    queue,
    { url: 'https://www.tiktok.com/@fixture/video/123456789' },
    batch
  )
  await downloadSocialMedia(
    queue,
    { url: 'https://www.tiktok.com/@fixture/video/987654321' },
    { ...batch, order: 1 }
  )

  assert.deepEqual(
    options.map((entry) => entry.batchId),
    ['profile-batch', 'profile-batch']
  )
  assert.deepEqual(
    options.map((entry) => entry.batchOrder),
    [0, 1]
  )
  assert.deepEqual(
    options.map((entry) => entry.batchTitle),
    ['@fixture', '@fixture']
  )
})

test('an X post is not queued twice while an earlier copy is active', async () => {
  const url = 'https://x.com/i/web/status/123456789'
  const tasks = new Map<
    string,
    { id: string; kind: 'social-media'; status: string; input: { url: string } }
  >()
  let additions = 0
  const queue = {
    setMaxPerGroup: async () => {},
    list: () => ({ tasks: [...tasks.values()], nextCursor: null }),
    get: (id: string) => tasks.get(id),
    add: async ({ input }: { input: { url: string } }) => {
      additions += 1
      const task = {
        id: `task-${additions}`,
        kind: 'social-media' as const,
        status: 'queued',
        input
      }
      tasks.set(task.id, task)
      return task
    }
  } as unknown as TaskQueueAPI

  const first = await downloadSocialMedia(queue, { url })
  const repeated = await downloadSocialMedia(queue, { url })
  assert.equal(first.ids.length, 1)
  assert.deepEqual(repeated.ids, [])
  assert.equal(additions, 1)
  tasks.get(first.ids[0]!)!.status = 'cancelled'
  const retried = await downloadSocialMedia(queue, { url })
  assert.equal(retried.ids.length, 1)
})

test('an X post already restored from disk is not queued again', async () => {
  const url = 'https://x.com/i/web/status/123456789'
  let additions = 0
  const queue = {
    setMaxPerGroup: async () => {},
    list: () => ({
      tasks: [{ id: 'restored', kind: 'social-media', status: 'queued', input: { url } }],
      nextCursor: null
    }),
    get: () => ({ status: 'queued' }),
    add: async () => {
      additions += 1
      return { id: 'new' }
    }
  } as unknown as TaskQueueAPI
  const result = await downloadSocialMedia(queue, { url })
  assert.deepEqual(result.ids, [])
  assert.equal(additions, 0)
})

test('saved Reddit maps aggregate assets by base36 submission and reject mismatched IDs', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'reddit-map-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const bin = path.join(root, 'fixture')
  await writeFile(
    bin,
    `#!${NODE}
const fs = require('node:fs');
const path = require('node:path');
const raw = process.argv.find((arg) => arg.startsWith('extractor.vidbee-social.destination='));
const destination = JSON.parse(raw.slice(raw.indexOf('=') + 1));
const manifest = path.join(destination, '.vidbee', 'social-media.sqlite');
fs.mkdirSync(path.dirname(manifest), { recursive: true });
fs.writeFileSync(manifest, 'manifest');
const emit = (value) => process.stdout.write('__VIDBEE_SOCIAL__\\t' + JSON.stringify(value) + '\\n');
for (const [id, kind] of [['1abc', 'image'], ['1abc', 'video'], ['bad', 'image']]) {
  emit({ type: 'item', item: { id, kind, author: 'fixture', url: 'https://www.reddit.com/r/demo/comments/1abc/title/' } });
}
emit({ type: 'complete', summary: { posts: 1, images: 1, videos: 1, downloaded: 0, existing: 0, failed: 0, totalSize: 0, reason: 'exhausted', manifestPath: manifest, startedAt: 1, finishedAt: 2 } });
`,
    { mode: 0o755 }
  )
  const manager = new SocialProfileManager({
    storageDir: path.join(root, 'profiles'),
    resolveYtDlpPath: () => bin,
    runtime: { resolveBinaryPath: () => bin },
    mapPimpBunny: (url, owner, signal, onItem) => walkCreator(url, owner, signal,
      async address => address === url
        ? { links: ['/videos/one/'], next: 'page/2/' }
        : { links: ['/videos/one/', '/videos/two/'] }, onItem)
  })
  const user = 'https://www.reddit.com/user/fixture'
  const saved = await manager.mapAndWait(user, 'submitted')
  assert.equal(saved.categories.submitted?.state, 'complete', saved.categories.submitted?.error)
  assert.deepEqual(manager.get(user + '/submitted/').categories.submitted?.items, [
    { id: '1abc', author: 'fixture', url: 'https://www.reddit.com/comments/1abc', images: 1, videos: 1 }
  ])
  assert.deepEqual(manager.get('https://www.reddit.com/r/fixture/').categories.posts?.items, [])
  const creator = 'https://pimpbunny.com/onlyfans-creators/fixture/'
  const videos = await manager.mapAndWait(creator, 'videos')
  assert.equal(videos.categories.videos?.state, 'complete', videos.categories.videos?.error)
  assert.deepEqual(manager.get(creator).categories.videos?.items.map(item => item.id), ['one', 'two'])
})

const redditItem = { id: '1abc', kind: 'image', author: 'fixture', url: 'https://www.reddit.com/comments/1abc' }
const redditFixture = async (t: { after: (run: () => unknown) => void }) => {
  const root = await mkdtemp(path.join(tmpdir(), 'reddit-listing-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const bin = path.join(root, 'fixture')
  /** Prints the events, then ends the traversal or fails with a diagnostic. */
  const answer = (events: unknown[], failure?: string) =>
    writeFile(
      bin,
      `#!${NODE}
const fs = require('node:fs');
const path = require('node:path');
const raw = process.argv.find((arg) => arg.startsWith('extractor.vidbee-social.destination='));
const destination = JSON.parse(raw.slice(raw.indexOf('=') + 1));
const manifest = path.join(destination, '.vidbee', 'social-media.sqlite');
fs.mkdirSync(path.dirname(manifest), { recursive: true });
fs.writeFileSync(manifest, 'manifest');
fs.writeFileSync(${JSON.stringify(path.join(root, 'arguments.json'))}, JSON.stringify(process.argv));
const emit = (value) => process.stdout.write('__VIDBEE_SOCIAL__\\t' + JSON.stringify(value) + '\\n');
for (const event of ${JSON.stringify(events)}) emit(event);
const failure = ${JSON.stringify(failure ?? '')};
if (failure) { console.error(failure); process.exitCode = 4; }
else emit({ type: 'complete', summary: { posts: 1, images: 1, videos: 0, downloaded: 0, existing: 0, failed: 0, totalSize: 0, reason: 'exhausted', manifestPath: manifest, startedAt: 1, finishedAt: 2 } });
`,
      { mode: 0o755 }
    )
  const map = (url: string) =>
    mapSocialMediaProfile(url, { resolveBinaryPath: () => bin }, undefined, new AbortController().signal, () => {})
  return { root, bin, answer, map }
}
const covered = (scanned: number, end = 'exhausted') => ({ type: 'coverage', coverage: { scanned, unavailable: 0, end } })

test('an empty Reddit listing is not a finished map, but posts without media are', async t => {
  const { answer, map } = await redditFixture(t)
  const community = 'https://www.reddit.com/r/fixture'
  await answer([covered(0)])
  const [empty, window] = [await map(`${community}/new`), await map(`${community}/top?t=hour`)]
  assert.equal(empty.complete, false)
  assert.match(empty.error ?? '', /Reddit returned no posts/)
  assert.equal(window.complete, true)
  assert.equal((await map(`${community}/top?t=all`)).complete, false)
  assert.equal((await map('https://www.reddit.com/user/fixture/submitted?sort=top&t=day')).complete, true)
  await answer([])
  assert.equal((await map(`${community}/new`)).complete, false)
  await answer([covered(4)])
  assert.deepEqual(await map(`${community}/new`), { complete: true, coverage: { scanned: 4, unavailable: 0, end: 'exhausted' } })
})

test('Reddit failures say whether access, rate, address or a linked site stopped the map', async t => {
  const { answer, map } = await redditFixture(t)
  for (const [diagnostic, expected] of [
    ['[reddit][error] AuthorizationError: Insufficient privileges to access this resource', /^AuthRequired: Reddit/],
    ["[reddit][error] \"You've been blocked by network security.\"", /^AuthRequired: Reddit/],
    ['[reddit][error] Too Many Requests', /^RateLimited:/],
    ["[reddit][error] HttpError: '429 Too Many Requests' for 'https://www.reddit.com/r/fixture/new/.json'", /^RateLimited:/],
    ['[reddit][error] NotFoundError: Requested user could not be found', /could not find this page/],
    ["[vidbee-social][warning] Linked redgifs media could not be read (HTTP 403): '403 Forbidden' for 'https://api.redgifs.com'", /linked from another site/],
    ["[vidbee-social][warning] Linked imgur media could not be read (HTTP 429): '429 Too Many Requests'", /^RateLimited:/],
    ['[reddit][error] Something else', /stopped before traversal completed/]
  ] as const) {
    await answer([{ type: 'item', item: redditItem }, covered(1, 'interrupted')], diagnostic)
    const result = await map('https://www.reddit.com/r/fixture/new')
    assert.equal(result.complete, false)
    assert.match(result.error ?? '', expected)
    assert.deepEqual(result.coverage, { scanned: 1, unavailable: 0, end: 'interrupted' })
  }
})

test('a Reddit view is mapped on request and its details survive a reload', async t => {
  const { root, bin, answer } = await redditFixture(t)
  const details = {
    title: 'A title', thumbnail: 'https://preview.redd.it/a.jpg?width=640&s=1', duration: 12.5,
    originalAuthor: 'creator', externalUrl: 'https://www.redgifs.com/watch/clip'
  }
  await answer([
    { type: 'item', item: { ...redditItem, ...details } },
    { type: 'item', item: { ...redditItem, id: '2def', url: 'https://www.reddit.com/comments/2def',
      thumbnail: 'https://example.org/a.jpg', duration: 'long', externalUrl: 'javascript:alert(1)' } },
    covered(950, 'site-limit')
  ])
  const options = { storageDir: path.join(root, 'profiles'), resolveYtDlpPath: () => bin, runtime: { resolveBinaryPath: () => bin } }
  const manager = new SocialProfileManager(options)
  const community = 'https://www.reddit.com/r/fixture'
  assert.deepEqual(Object.keys(manager.get(community).categories), ['posts'])
  await manager.mapAndWait(community, 'top-week')
  const saved = new SocialProfileManager(options).get(community)
  assert.equal(saved.categories.posts?.state, 'unscanned')
  assert.deepEqual(saved.categories['top-week'], {
    state: 'complete',
    items: [
      { id: '1abc', url: redditItem.url, author: 'fixture', images: 1, videos: 0, ...details },
      { id: '2def', url: 'https://www.reddit.com/comments/2def', author: 'fixture', images: 1, videos: 0 }
    ],
    coverage: { scanned: 950, unavailable: 0, end: 'site-limit' }
  })
  const argument = async () => (JSON.parse(await readFile(path.join(root, 'arguments.json'), 'utf8')) as string[])
  assert.equal((await argument()).at(-1), `vidbee-social:${community}/top?t=week`)
  // A ranked listing has no newest end, so a refresh cannot stop at saved posts.
  await manager.mapAndWait(community, 'top-week', undefined, { incremental: true })
  assert.equal((await argument()).some((value) => value.includes('known-items-file')), false)
  await manager.mapAndWait(community, 'posts')
  await manager.mapAndWait(community, 'posts', undefined, { incremental: true })
  assert.equal((await argument()).some((value) => value.includes('known-items-file')), true)
})
