import { describe, expect, it } from '@effect/vitest'
import * as schema from '../../apps/desktop/src/main/lib/parties/PartySchema.js'
import { checkCurationReceipt } from './packaged-parties-curation.mjs'
import { migrate, migrations } from './packaged-parties-schema.mjs'

function evidence() {
  const samples = ['A', 'C'].map(id => ({
    id, sha256: id.repeat(64), h3: 'vbx7 observes the café tile ' + id + '.', krea: 'vbx7, daylight, tile ' + id
  }))
  const manifest = { trigger: 'vbx7', warning: null, samples }
  const reviews = samples.map(({ id, h3, krea, sha256 }) => ({
    edit: { itemId: id, decision: 'train', h3, krea, crop: { left: 0, top: 0, right: id === 'C' ? 50 : 100, bottom: 100 } },
    rendered: { sha256 }
  }))
  const confirmation = { use: 'Synthetic reader validation', operator: 'local', digest: 'selection' }
  const receipt = structuredClone({
    location: '/pair', partyId: 'P', confirmation, manifest, selected: reviews, reserved: ['F'],
    sources: [{ itemId: 'A', origins: [{}, {}], reference: true }, { itemId: 'C', groupShot: true }, { itemId: 'F' }],
    recipes: ['h3-image/process-fragment.yaml', 'krea-raw/dataset.toml', 'krea-raw/profile.json', 'krea-raw/prompts.txt']
      .map(path => ({ path }))
  })
  const draft = { confirmation, reviews, receipts: [receipt] }
  return { receipt, manifest, draft, validate: () => checkCurationReceipt('/pair', draft, manifest) }
}

describe('packaged curation evidence', () => {
  it('ties the export to the reviewed crop, captions and held-out group', () => {
    const { receipt, validate } = evidence()
    expect(validate()).toBe(receipt)
  })

  it.each([
    ['missing confirmation', ({ draft }) => { draft.confirmation = null }],
    ['missing recipe', ({ receipt }) => { receipt.recipes.pop() }],
    ['leaked evaluation item', ({ receipt }) => { receipt.reserved.push('C') }],
    ['changed approval', ({ draft }) => { draft.reviews[0].rendered.sha256 = 'different' }],
    ['uncropped group', ({ receipt, draft }) => {
      receipt.selected[1].edit.crop.right = 100
      draft.reviews[1].edit.crop.right = 100
    }],
    ['wrong caption even when copied into the receipt', ({ receipt, manifest }) => {
      receipt.manifest.samples[0].h3 = manifest.samples[0].h3 = 'unexpected'
    }]
  ])('rejects %s', (_, mutate) => {
    const fixture = evidence()
    mutate(fixture)
    expect(fixture.validate).toThrow()
  })
})

describe('packaged fixture schema', () => {
  it('finds every migration of the app up to the version it opens', () => {
    const found = migrations(schema)
    expect(found[0].statements).toBe(schema.initialSchema)
    expect(found.at(-1).version).toBe(schema.schemaVersion)
    expect(found).toHaveLength(schema.schemaVersion)
  })

  it('rejects a version without a migration and a migration listed twice', () => {
    expect(() => migrations({ ...schema, schemaVersion: schema.schemaVersion + 1 })).toThrow('exactly one migration')
    expect(() => migrations({ ...schema, thirdSchema: undefined })).toThrow('exactly one migration')
    expect(() => migrations({ ...schema, copy: schema.thirdSchema })).toThrow('exactly one migration')
  })

  it('applies only the versions between the two it is given', () => {
    const run = []
    const db = { exec: ddl => run.push(ddl), prepare: () => ({ get: () => ({ user_version: 5 }) }) }
    migrate(db, schema, 3, 5)
    expect(run).toEqual([...schema.fourthSchema, ...schema.fifthSchema])
    expect(() => migrate(db, schema, 3, 4)).toThrow()
  })
})
