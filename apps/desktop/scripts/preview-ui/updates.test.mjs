import { assert, it } from '@effect/vitest'
import { liveUpdates } from './updates.mjs'

it('retries a failed snapshot without acknowledging changes and coalesces overlapping refreshes', async () => {
  const cursors = []
  const pulls = []
  const applied = []
  const update = liveUpdates(
    async (tag, { after }) => {
      assert.equal(tag, 'changes')
      cursors.push(after)
      return { next: String(cursors.length), kinds: cursors.length === 2 ? ['taskChanged'] : [] }
    },
    async (tags, initial) => {
      pulls.push([tags, initial])
      if (pulls.length === 2) {
        throw new Error('Offline')
      }
      return []
    },
    (changes) => applied.push(changes)
  )
  const first = update()
  assert.equal(first, update())
  await first
  await update().then(
    () => assert.fail('expected offline'),
    (error) => assert.equal(error.message, 'Offline')
  )
  await update()
  await update()
  await update(true)
  assert.deepEqual(cursors, [undefined, '1', '1', '3', '4'])
  const all = ['active', 'history', 'subscriptions', 'entries']
  assert.deepEqual(pulls, [
    [all, true],
    [['active', 'history'], false],
    [all, false],
    [['active'], false],
    [all, false]
  ])
  assert.lengthOf(applied, 3)
})

it('updates progress and feed changes without reloading history unless events were lost', async () => {
  const tags = []
  const changes = [{}, { kinds: ['subscriptionsChanged'] }, {}, { gap: true }]
  const update = liveUpdates(
    () => ({ kinds: [], ...changes.shift() }),
    (batch) => {
      tags.push(batch)
      return [{ progress: tags.length }]
    },
    ({ active }) => assert.isTrue(active)
  )
  for (let i = 0; i < 4; i++) {
    await update()
  }
  assert.deepEqual(tags[1], ['active', 'subscriptions', 'entries'])
  assert.deepEqual(tags[2], ['active'])
  assert.include(tags[3], 'history')
})
