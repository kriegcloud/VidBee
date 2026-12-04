import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { auditMutations } from './audit-mutations.mjs'
import { mutationChanges } from './mutation-changes.mjs'
import { mutations as completeMutations } from './mutations.mjs'
import { cutoverExpectation } from './selected-renderer-host.mjs'

const auditMode = process.argv.includes('--audit-mutations')
const mutations = auditMode ? auditMutations : completeMutations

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
  'edge-process',
  'scheduler',
  'persistence',
  'kernel-lifecycle',
  'errors',
  'contract-input',
  'download-publication',
  'mcp-boundary',
  'shared-form',
  'edge-expanded',
  'contract-codec',
  'renderer-react-cache',
  'renderer-react',
  'dialog-parents',
  'profile-expanded',
  'grid',
  'availability',
  'kernel-input',
  'form-races',
  'surface-body',
  'access-prefix',
  'native-errors',
  'selection-order',
  'diagnostics',
  'package-integrity',
  'access-completion',
  'audit2-mcp',
  'audit2-task',
  'audit2-renderer',
  'audit2-edges'
]
const selected = process.argv.includes('--probe')
  ? process.argv[process.argv.indexOf('--probe') + 1]
  : undefined
assert(!selected || probes.includes(selected), `Unknown characterization probe: ${selected}`)
const recording = process.argv.includes('--record')
assert(!(recording && auditMode), 'Recording an audit mutation is forbidden')
const activeProbes = probes.filter(
  (name) =>
    (!selected || name === selected) && (!auditMode || mutations.some((m) => m.probe === name))
)
const provenance = JSON.parse(
  fs.readFileSync(new URL('./provenance.json', import.meta.url), 'utf8')
)
const inventory = JSON.parse(fs.readFileSync(new URL('./coverage.json', import.meta.url), 'utf8'))
assert.equal(new Set(mutations.map((m) => m.id)).size, mutations.length, 'Duplicate mutation ID')
for (const row of inventory.section12) {
  assert(
    row.probes.every((name) => probes.includes(name)),
    'Unknown coverage probe'
  )
  assert(row.mutations.length > 0, 'Coverage row lacks a mutation')
  assert(
    row.mutations.every((id) =>
      completeMutations.some((m) => m.id === id && row.probes.includes(m.probe))
    ),
    'Stale coverage mutation'
  )
}
const readExpected = (file) => {
  const bytes = fs.readFileSync(new URL(`./expected/${file}`, import.meta.url))
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    provenance.observationDigests[`expected/${file}`],
    `Immutable baseline digest differs: ${file}`
  )
  const value = JSON.parse(bytes)
  if (value.$retainedArrayParts) {
    return ['array', value.$retainedArrayParts.flatMap(readExpected)]
  }
  if (value.$documents) {
    return value.$documents.map(readExpected)
  }
  if (value.$retainedObjectParts) {
    return { name: value.name, value: ['object', value.$retainedObjectParts.flatMap(readExpected)] }
  }
  return value
}
const frozen = recording
  ? {}
  : Object.fromEntries(activeProbes.map((name) => [name, readExpected(`${name}.json`)]))
const expected = Object.fromEntries(
  Object.entries(frozen).map(([name, observation]) => [name, cutoverExpectation(name, observation)])
)
// Existence/export/mount inventories explain the baseline's unavailable work.
// Candidate additions are expected; they are not old consumer behavior to retain.
const informativeCases = new Set(['current-mount-inventory', 'selected-model-exports'])
const comparable = (name, value) =>
  name === 'availability'
    ? undefined
    : name === 'contract-codec'
      ? value.filter((row) => !informativeCases.has(row.case))
      : value
const actual = {}
const receipts = []
for (const name of activeProbes) {
  const { observe } = await import(`./${name}-observe.mjs`)
  console.error('Observe:', name)
  actual[name] = await observe()
  if (!recording) {
    if (
      JSON.stringify(comparable(name, actual[name])) !==
      JSON.stringify(comparable(name, expected[name]))
    ) {
      console.error(
        'Observation changes:',
        JSON.stringify(mutationChanges(expected[name], actual[name]))
      )
      if (selected) {
        console.error('Diagnostic actual:', JSON.stringify(actual[name]))
      }
    }
    assert(
      JSON.stringify(comparable(name, actual[name])) ===
        JSON.stringify(comparable(name, expected[name])),
      `Frozen observation differs: ${name}`
    )
  }
  receipts.push(
    name === 'availability'
      ? { probe: name, baseline: 'inventory', runtimeInventory: actual[name] }
      : {
          probe: name,
          baseline: 'pass',
          ...(expected[name] === frozen[name] ? {} : { comparison: 'selected-cutover' }),
          ...(name === 'contract-codec'
            ? { declarationInventory: actual[name].filter((row) => informativeCases.has(row.case)) }
            : {})
        }
  )
  if (process.argv.includes('--mutations') || auditMode) {
    for (const definition of mutations.filter((m) => m.probe === name)) {
      console.error('Mutation:', definition.id)
      const mutation = { ...definition }
      let rejected = false,
        reason,
        changes
      try {
        const changed = await observe(mutation)
        changes = mutationChanges(comparable(name, expected[name]), comparable(name, changed))
        assert(
          JSON.stringify(comparable(name, changed)) ===
            JSON.stringify(comparable(name, expected[name])),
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
        JSON.stringify(comparable(name, await observe())) ===
          JSON.stringify(comparable(name, expected[name])),
        `Positive control failed: ${mutation.id}`
      )
      receipts.push({
        mutation: mutation.id,
        probe: name,
        ...(mutation.auditRound
          ? { auditRound: mutation.auditRound, auditId: mutation.auditId }
          : {}),
        killed: true,
        ...changes,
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
          mode: auditMode ? 'audit-rounds-1-and-2' : 'complete',
          receipts,
          probes: receipts.filter((r) => r.probe && r.baseline).length,
          behaviorProbes: receipts.filter((r) => r.baseline === 'pass').length,
          inventories: receipts.filter((r) => r.baseline === 'inventory').length,
          killed: receipts.filter((r) => r.killed).length
        }
  )
)
