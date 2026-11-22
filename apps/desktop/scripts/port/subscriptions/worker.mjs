import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mutations } from './mutations.mjs'

const probes = [
  'invoke',
  'create-update',
  'admission',
  'refresh',
  'publication',
  'remove-lifecycle',
  'renderer',
  'renderer-startup',
  'renderer-cache',
  'dialogs',
  'surface',
  'profile',
  'task-input',
  'drizzle',
  'legacy-persistence',
  'mcp',
  'consumer',
  'edge-process'
]
const selected = process.argv.includes('--probe')
  ? process.argv[process.argv.indexOf('--probe') + 1]
  : undefined
const recording = process.argv.includes('--record')
const expected = recording
  ? {}
  : Object.fromEntries(
      probes.map((name) => [
        name,
        JSON.parse(fs.readFileSync(new URL(`./expected/${name}.json`, import.meta.url), 'utf8'))
      ])
    )
const actual = {}
const receipts = []
for (const name of probes.filter((name) => !selected || name === selected)) {
  const { observe } = await import(`./${name}-observe.mjs`)
  console.error('Observe:', name)
  actual[name] = await observe()
  if (!recording) {
    assert(
      JSON.stringify(actual[name]) === JSON.stringify(expected[name]),
      `Frozen observation differs: ${name}`
    )
  }
  receipts.push({ probe: name, baseline: 'pass' })
  if (process.argv.includes('--mutations')) {
    for (const definition of mutations.filter((m) => m.probe === name)) {
      console.error('Mutation:', definition.id)
      const mutation = { ...definition }
      let rejected = false,
        reason
      try {
        const changed = await observe(mutation)
        assert(
          JSON.stringify(changed) === JSON.stringify(expected[name]),
          'Frozen observation differs'
        )
      } catch (error) {
        if (error.code !== 'ERR_ASSERTION' || error.message !== 'Frozen observation differs') {
          throw error
        }
        rejected = true
        reason = error.message
      }
      assert(mutation.applied, `Mutation did not reach application source: ${mutation.id}`)
      assert(rejected, `Mutation survived: ${mutation.id}`)
      // Rerun pristine source after every transform; no mutable source restore step.
      assert(
        JSON.stringify(await observe()) === JSON.stringify(expected[name]),
        `Positive control failed: ${mutation.id}`
      )
      receipts.push({
        mutation: mutation.id,
        probe: name,
        killed: true,
        reason: reason?.slice(0, 200)
      })
    }
  }
}
console.log(
  JSON.stringify(
    recording
      ? actual
      : {
          receipts,
          probes: receipts.filter((r) => r.probe && r.baseline).length,
          killed: receipts.filter((r) => r.killed).length
        }
  )
)
