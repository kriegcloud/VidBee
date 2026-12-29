import { expect, it } from '@effect/vitest'
import { agentUiSpecSchema, updateAgentProgressSpec } from '../src/lib/agent-ui'

const stack = (...children: string[]) => ({ type: 'Stack', props: {}, children })

it('migrates legacy choice IDs before checking for duplicate values', () => {
  const choice = (second: string) => ({
    root: 'pick',
    elements: {
      pick: {
        type: 'ChoiceCard',
        props: {
          title: 'Pick',
          options: [{ label: 'A', id: 'a' }, { label: 'B', value: second }]
        },
        children: []
      }
    }
  })
  expect(agentUiSpecSchema.parse(choice('b')).elements.pick.props.options).toEqual([
    { label: 'A', value: 'a' },
    { label: 'B', value: 'b' }
  ])
  expect(() => agentUiSpecSchema.parse(choice('a'))).toThrow('Choice values must be unique')
})

it('accepts a four-level tree but rejects deeper, repeated, cyclic and detached cards', () => {
  const elements = { a: stack('b'), b: stack('c'), c: stack('d'), d: stack() }
  const accepts = (changes: Record<string, ReturnType<typeof stack>>) =>
    agentUiSpecSchema.safeParse({ root: 'a', elements: { ...elements, ...changes } }).success
  expect(accepts({})).toBe(true)
  expect(accepts({ d: stack('e'), e: stack() })).toBe(false)
  expect(accepts({ a: stack('b', 'b') })).toBe(false)
  expect(accepts({ b: stack('c', 'a') })).toBe(false)
  expect(accepts({ e: stack() })).toBe(false)
  expect(accepts({ d: stack('missing') })).toBe(false)
})

it('merges a standalone progress update into its original card without losing steps or siblings', () => {
  const steps = [{ id: 's', label: 'Find sources', status: 'running' }]
  const current = agentUiSpecSchema.parse({
    root: 'root',
    elements: {
      root: stack('plan', 'task'),
      plan: { type: 'AgentProgress', props: { title: 'Plan', steps }, children: [] },
      task: { type: 'TaskCard', props: { taskId: 'download' }, children: [] }
    }
  })
  const next = agentUiSpecSchema.parse({
    root: 'update',
    elements: { update: { type: 'AgentProgress', props: { title: 'New' }, children: [] } }
  })
  expect(updateAgentProgressSpec(current, next)).toEqual({
    root: 'root',
    elements: {
      ...current.elements,
      plan: { type: 'AgentProgress', props: { title: 'New', steps }, children: [] }
    }
  })
  expect(current.elements.plan.props.title).toBe('Plan')
  expect(() => updateAgentProgressSpec(current, current)).toThrow(
    'Update the existing progress card with AgentProgress alone'
  )
})

it('limits the whole presentation to 32 KiB of UTF-8 even when each fact fits', () => {
  const ids = ['a', 'b', 'c', 'd']
  const cards = ids.map((id) => ({
    type: 'InfoCard',
    props: {
      title: id,
      items: Array.from({ length: 8 }, (_, index) => ({
        label: `Fact ${index}`,
        value: 'x'.repeat(1000)
      }))
    },
    children: []
  }))
  const spec = {
    root: 'root',
    elements: { root: stack(...ids), ...Object.fromEntries(ids.map((id, i) => [id, cards[i]])) }
  }
  const last = cards[3].props.items[7]
  last.value = ''
  const remaining = 32_768 - new TextEncoder().encode(JSON.stringify(spec)).length
  last.value = 'é' + 'x'.repeat(remaining - 2)
  expect(agentUiSpecSchema.safeParse(spec).success).toBe(true)
  last.value += 'x'
  expect(() => agentUiSpecSchema.parse(spec)).toThrow('at most 32 KB')
})
