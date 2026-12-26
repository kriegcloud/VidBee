import { NODE } from './fixtures/node-runtime'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import type { ExecutorFinishEvent } from '@vidbee/task-queue-legacy'
import { GalleryDlExecutor } from '../src/gallery-dl-executor'

for (const scenario of [
  'exhausted',
  'empty',
  'symlink-destination',
  'limit',
  'incomplete',
  'missing-final',
  'missing-manifest',
  'wrong-manifest',
  'malformed',
  'failed-asset'
] as const) {
  test(`social completion requires verified traversal: ${scenario}`, async (t) => {
    const root = await mkdtemp(path.join(tmpdir(), 'vidbee-social-completion-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const manifest = path.join(root, '.vidbee', 'social-media.sqlite')
    await mkdir(path.dirname(manifest))
    if (scenario !== 'missing-manifest') {
      await writeFile(manifest, 'manifest')
    }
    const summary = {
      posts: 0,
      images: 0,
      videos: 0,
      downloaded: scenario === 'empty' ? 0 : 1,
      existing: 0,
      failed: scenario === 'failed-asset' ? 1 : 0,
      totalSize: scenario === 'empty' ? 0 : 123,
      reason:
        scenario === 'limit' ? 'limit' : scenario === 'incomplete' ? 'incomplete' : 'exhausted',
      manifestPath: scenario === 'wrong-manifest' ? '/unrelated/manifest' : manifest,
      startedAt: 1,
      finishedAt: 2
    }
    const line =
      scenario === 'malformed'
        ? '__VIDBEE_SOCIAL__\t{bad json}\n'
        : `__VIDBEE_SOCIAL__\t${JSON.stringify({ type: scenario === 'missing-final' ? 'progress' : 'complete', summary })}\n`
    const bin = path.join(root, 'fake-gallery')
    await writeFile(bin, `#!${NODE}\nprocess.stdout.write(${JSON.stringify(line)})\n`, {
      mode: 0o755
    })
    const destination = scenario === 'symlink-destination' ? path.join(root, 'chosen') : root
    if (scenario === 'symlink-destination') {
      await symlink(root, destination, 'junction')
    }
    const executor = new GalleryDlExecutor({
      resolveBinaryPath: () => bin,
      defaultDownloadDir: destination
    })
    const result = await new Promise<ExecutorFinishEvent>((resolve) => {
      executor.run(
        {
          taskId: 'social',
          attemptId: 'one',
          attemptNumber: 1,
          input: { kind: 'social-media', url: 'https://x.com/fixture/tweets' }
        },
        { onSpawn() {}, onProgress() {}, onStd() {}, onFinish: resolve }
      )
    })
    assert.equal(
      result.result.type,
      ['exhausted', 'limit', 'symlink-destination'].includes(scenario) ? 'success' : 'error'
    )
    if (result.result.type === 'success') {
      assert.equal(result.result.output.fileCount, 1)
      assert.equal(
        result.result.output.collectionSummary?.reason,
        scenario === 'limit' ? 'limit' : 'exhausted'
      )
    }
  })
}

for (const scenario of ['video-after-image', 'images-only', 'no-assets'] as const) {
  test(`social run output points at its own media: ${scenario}`, async (t) => {
    const root = await mkdtemp(path.join(tmpdir(), 'vidbee-social-asset-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const manifest = path.join(root, '.vidbee', 'social-media.sqlite')
    await mkdir(path.dirname(manifest))
    await writeFile(manifest, 'manifest')
    const image = path.join(root, 'X', 'fixture', '1_1.jpg')
    const video = path.join(root, 'X', 'fixture', '1_2.mp4')
    const assets =
      scenario === 'no-assets'
        ? []
        : scenario === 'images-only'
          ? [{ type: 'asset', path: image, kind: 'image' }]
          : [
              { type: 'asset', path: image, kind: 'image' },
              { type: 'asset', path: video, kind: 'video' },
              { type: 'asset', path: video, kind: 'video' }
            ]
    const summary = {
      posts: 1,
      images: 1,
      videos: 1,
      downloaded: 2,
      existing: 0,
      failed: 0,
      totalSize: 123,
      reason: 'exhausted',
      manifestPath: manifest,
      startedAt: 1,
      finishedAt: 2
    }
    const lines = [...assets, { type: 'complete', summary }]
      .map((event) => `__VIDBEE_SOCIAL__\t${JSON.stringify(event)}\n`)
      .join('')
    const bin = path.join(root, 'fake-gallery')
    await writeFile(
      bin,
      `#!${NODE}\nprocess.stdout.write(${JSON.stringify(lines)})\n`,
      {
        mode: 0o755
      }
    )
    const offered: (readonly string[])[] = []
    const executor = new GalleryDlExecutor({
      resolveBinaryPath: () => bin,
      defaultDownloadDir: root,
      offerMembers: (offer) => offered.push(offer.paths)
    })
    const result = await new Promise<ExecutorFinishEvent>((resolve) => {
      executor.run(
        {
          taskId: 'social',
          attemptId: 'one',
          attemptNumber: 1,
          input: { kind: 'social-media', url: 'https://x.com/i/web/status/1' }
        },
        { onSpawn() {}, onProgress() {}, onStd() {}, onFinish: resolve }
      )
    })
    assert.equal(result.result.type, 'success')
    if (result.result.type === 'success') {
      const expected =
        scenario === 'video-after-image' ? video : scenario === 'images-only' ? image : manifest
      assert.equal(result.result.output.filePath, expected)
      assert.deepEqual(offered.flat(), [...new Set(assets.map((asset) => asset.path))])
      assert.equal(result.result.output.collectionSummary?.manifestPath, manifest)
    }
  })
}
