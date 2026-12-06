import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { SocialProfileManager } from '@vidbee/downloader-core-legacy/social-profile-manager'
import { NODE } from './fixtures/node-runtime'

async function until<T>(read: () => T, done: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 500; i++) {
    const value = read()
    if (done(value)) return value
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('fixture did not reach expected state')
}

const facebook = 'https://www.facebook.com/fixture'
const other = 'https://www.facebook.com/second'

test('profile mapping queues categories per profile instead of refusing them', { timeout: 10000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-social-queue-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bin = join(root, 'fake.cjs')
  const release = join(root, 'release')
  // A traversal that stays open until the test releases it or the manager stops it.
  writeFileSync(
    bin,
    `#!${NODE}\nconst fs=require('node:fs');process.on('SIGTERM',()=>process.exit(0));setInterval(()=>{if(fs.existsSync(${JSON.stringify(release)}))process.exit(0)},5)\n`,
    { mode: 0o755 }
  )
  const api = new SocialProfileManager({
    storageDir: join(root, 'profiles'),
    resolveYtDlpPath: () => bin,
    runtime: { resolveBinaryPath: () => bin }
  })
  t.after(async () => {
    await api.stop(facebook)
    await api.stop(other)
  })
  const summary = () => api.jobs().map((job) => `${job.owner}:${job.category}:${job.state}`)

  assert.equal(api.map(facebook, 'photos').categories.photos?.state, 'mapping')
  // Queued categories keep their saved state until their turn.
  assert.equal(api.map(facebook, 'albums').categories.albums?.state, 'unscanned')
  api.map(facebook, 'reels')
  api.map(facebook, 'albums')
  // Another account maps alongside; source admission still governs the network.
  api.map(other, 'photos')
  assert.deepEqual(summary(), [
    'fixture:photos:running',
    'fixture:albums:queued',
    'fixture:reels:queued',
    'second:photos:running'
  ])

  await api.stop(facebook, 'reels')
  assert.deepEqual(summary(), ['fixture:photos:running', 'fixture:albums:queued', 'second:photos:running'])

  // Stopping the running category hands the profile to the next queued one.
  const stopped = await api.stop(facebook, 'photos')
  assert.equal(stopped.categories.photos?.state, 'partial')
  await until(summary, (jobs) => jobs.includes('fixture:albums:running'))
  assert.equal(api.get(facebook).categories.albums?.state, 'mapping')

  writeFileSync(release, 'go')
  await until(summary, (jobs) => jobs.length === 0)
  assert.ok(existsSync(release))
})

test('mapAndWait joins an in-flight job for the same category', { timeout: 10000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-social-queue-wait-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bin = join(root, 'fake.cjs')
  const release = join(root, 'release')
  writeFileSync(
    bin,
    `#!${NODE}\nconst fs=require('node:fs');setInterval(()=>{if(fs.existsSync(${JSON.stringify(release)}))process.exit(0)},5)\n`,
    { mode: 0o755 }
  )
  const api = new SocialProfileManager({
    storageDir: join(root, 'profiles'),
    resolveYtDlpPath: () => bin,
    runtime: { resolveBinaryPath: () => bin }
  })
  api.map(facebook, 'photos')
  const waiting = api.mapAndWait(facebook, 'photos')
  assert.equal(api.jobs().length, 1)
  writeFileSync(release, 'go')
  const done = await waiting
  assert.notEqual(done.categories.photos?.state, 'mapping')
  assert.deepEqual(api.jobs(), [])
})

const fixtureManager = (root: string, release: string): SocialProfileManager => {
  const bin = join(root, 'fake.cjs')
  writeFileSync(
    bin,
    `#!${NODE}\nconst fs=require('node:fs');process.on('SIGTERM',()=>process.exit(0));setInterval(()=>{if(fs.existsSync(${JSON.stringify(release)}))process.exit(0)},5)\n`,
    { mode: 0o755 }
  )
  return new SocialProfileManager({
    storageDir: join(root, 'profiles'),
    resolveYtDlpPath: () => bin,
    runtime: { resolveBinaryPath: () => bin }
  })
}

test('an aborted queued job leaves the queue at once, and a new request maps afresh', { timeout: 10000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-social-queue-abort-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const release = join(root, 'release')
  const api = fixtureManager(root, release)
  t.after(() => api.stop(facebook))
  const summary = () => api.jobs().map((job) => `${job.category}:${job.state}`)
  api.map(facebook, 'photos')
  const controller = new AbortController()
  const cancelled = api.mapAndWait(facebook, 'albums', undefined, { signal: controller.signal })
  await until(summary, (jobs) => jobs.includes('albums:queued'))
  controller.abort()
  // The waiter returns without waiting for photos, and the cancelled job is gone.
  assert.equal((await cancelled).categories.albums?.state, 'unscanned')
  assert.deepEqual(summary(), ['photos:running'])
  const albums = api.mapAndWait(facebook, 'albums')
  assert.deepEqual(await until(summary, (jobs) => jobs.length === 2), ['photos:running', 'albums:queued'])
  writeFileSync(release, 'go')
  const mapped = await albums
  assert.ok(!['unscanned', 'mapping'].includes(mapped.categories.albums?.state ?? 'unscanned'))
  assert.deepEqual(api.jobs(), [])
})

test('a queued job that cannot start fails its waiter and frees the queue', { timeout: 10000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-social-queue-fail-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const release = join(root, 'release')
  const api = fixtureManager(root, release)
  t.after(() => api.stop(facebook))
  api.map(facebook, 'photos')
  const waiting = api.mapAndWait(facebook, 'albums')
  await until(() => api.jobs().length, (count) => count === 2)
  const [saved] = readdirSync(join(root, 'profiles')).filter((name) => name.endsWith('.json'))
  assert.ok(saved)
  // A directory where the next save writes its temporary file makes every later save fail.
  mkdirSync(join(root, 'profiles', `${saved}.tmp`))
  writeFileSync(release, 'go')
  await assert.rejects(waiting)
  assert.deepEqual(api.jobs(), [])
})
