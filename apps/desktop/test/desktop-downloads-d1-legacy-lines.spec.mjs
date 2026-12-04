import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// These implementations are frozen because the characterization oracle mutates
// their exact algorithm text. Native implementations live beside them.
for (const name of [
  'download-facade',
  'yt-dlp-metadata-command',
  'download-metadata',
  'yt-dlp-info'
]) {
  test(`D1 preserves every historical algorithm line in ${name}`, () => {
    const file = `apps/desktop/src/main/lib/${name}.ts`
    const expected = execFileSync('git', ['show', `91d2ccd8:${file}`], { encoding: 'utf8' }).split(
      '\n'
    )
    const actual = readFileSync(file, 'utf8').split('\n')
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
