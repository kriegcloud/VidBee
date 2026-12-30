import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #155 added Reddit to the saved-post social route. Pin that replacement as
// one contiguous block and keep comparing every other line against 91d2ccd8.
const originalRoute = [
  "    // Only X and TikTok posts are `social-media` tasks; every other platform's",
  '    // post URL routes itself through the host executor.',
  "    if (profile.platform !== 'x' && profile.platform !== 'tiktok') {"
].join('\n')
const redditRoute = [
  "    // X, Reddit and TikTok posts are `social-media` tasks; every other platform's",
  '    // post URL routes itself through the host executor.',
  '    if (',
  "      profile.platform !== 'reddit' &&",
  "      profile.platform !== 'x' &&",
  "      profile.platform !== 'tiktok'",
  '    ) {'
].join('\n')

// These implementations are frozen because the characterization oracle mutates
// their exact algorithm text. Native implementations live beside them.
for (const name of [
  'download-facade',
  'yt-dlp-metadata-command',
  'download-metadata',
  'yt-dlp-info'
]) {
  test(`D1 preserves the pinned algorithm lines in ${name}`, () => {
    const file = `apps/desktop/src/main/lib/${name}.ts`
    let baseline = execFileSync('git', ['show', `91d2ccd8:${file}`], { encoding: 'utf8' })
    const current = readFileSync(file, 'utf8')
    if (name === 'download-facade') {
      assert.equal(
        baseline.split(originalRoute).length,
        2,
        'expected one original saved-post route'
      )
      assert.equal(current.split(redditRoute).length, 2, 'expected one Reddit saved-post route')
      baseline = baseline.replace(originalRoute, redditRoute)
    }
    const expected = baseline.split('\n')
    const actual = current.split('\n')
    let cursor = 0
    for (const [index, line] of expected.entries()) {
      while (cursor < actual.length && actual[cursor] !== line) {
        cursor += 1
      }
      assert.ok(cursor < actual.length, `${file}: missing historical line ${index + 1}: ${line}`)
      cursor += 1
    }
  })
}
