import { describe, it } from 'vitest'
import { compareCase, readExpected } from '../../scripts/port/transcription/compare-candidate.mjs'
import { runMutations } from '../../scripts/port/transcription/mutations.mjs'
import { sourceCases } from '../../scripts/port/transcription/source-oracle.mjs'

const expected = readExpected()
const subtitle = (name) => name.startsWith('subtitle-publication/')
const sharedRemote = new Set([
  'remote-captions/admission-lifetime',
  'remote-captions/error-after-timeout'
])

describe('desktop subtitle publication', () => {
  for (const [name, run] of Object.entries(sourceCases)) {
    if (subtitle(name) || sharedRemote.has(name)) {
      it(name, async () => compareCase(name, await run(), expected[name]))
    }
  }

  it('rejects the subtitle behavior mutations', () => runMutations(sourceCases, expected, subtitle))
})
