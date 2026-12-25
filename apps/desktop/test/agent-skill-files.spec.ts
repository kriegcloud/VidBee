import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from '@effect/vitest'
import { AgentSkillFiles } from '../src/main/lib/agent-skill-files'

it('discovers personal skills in one order, whatever the file system returns', () => {
  const root = mkdtempSync(join(tmpdir(), 'vidbee-skill-files-'))
  try {
    // A locale would sort these differently. Neither creation order may show through.
    const sorted = ['skill-10', 'skill-2', 'skill-a', 'skill-a-b', 'skill-ab', 'skill-z']
    for (const [name, order] of [
      ['ascending', sorted],
      ['descending', sorted.toReversed()]
    ] as const) {
      const library = join(root, name)
      for (const skill of order) {
        mkdirSync(join(library, skill), { recursive: true })
        writeFileSync(
          join(library, skill, 'SKILL.md'),
          `---\nname: ${skill}\ndescription: Example\n---\nExample.`
        )
      }
      const discovered = new AgentSkillFiles(library).discover([])
      expect(discovered.map((skill) => skill.name)).toEqual(sorted)
      expect(discovered.map((skill) => skill.sortOrder)).toEqual([0, 1, 2, 3, 4, 5])
    }
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
})
