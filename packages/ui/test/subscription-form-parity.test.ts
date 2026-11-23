import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import { isProfilePlatform } from '@vidbee/subscriptions-core/types'
import {
  CHECK_INTERVAL_DEFAULT,
  checkIntervalChoice,
  checkIntervalDisplay,
  checkIntervalIsCustom,
  detectProfile,
  hasDetectTimer
} from '../src/components/subscription/SubscriptionForm.model.ts'
import { subscriptionGridRowKey } from '../src/components/ui/subscription-virtual-grid.tsx'

const FROZEN = '9adc3e5e335de1d09eab6575ba84b65f5a08b4e9'

const show = (path: string): string => {
  const result = spawnSync('git', ['show', `${FROZEN}:${path}`], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout
}

const dialog = show('packages/ui/src/components/subscription/subscription-form-dialog.tsx')
const displaySnippet =
  "mode === 'edit' && subscription?.checkIntervalMs\n        ? String(subscription.checkIntervalMs)\n        : DEFAULT_INTERVAL"
const saveSnippet = 'mode === \'edit\' && subscription?.checkIntervalMs'
assert.equal(dialog.includes(displaySnippet), true)
assert.equal(dialog.includes(`} else if (${saveSnippet})`), true)
assert.equal(dialog.includes("const DEFAULT_INTERVAL = 'default'"), true)

const worktreeDialog = readFileSync(
  new URL('../src/components/subscription/subscription-form-dialog.tsx', import.meta.url),
  'utf8'
)
const countOf = (source: string, needle: string): number => source.split(needle).length - 1

test('worktree dialog keeps the frozen interval reads and timer truthiness', () => {
  assert.equal(countOf(worktreeDialog, 'checkIntervalDisplay(mode, subscription)'), 1)
  assert.equal(countOf(worktreeDialog, 'checkIntervalChoice(subscription?.checkIntervalMs)'), 0)
  assert.equal(countOf(worktreeDialog, 'checkIntervalIsCustom(subscription?.checkIntervalMs)'), 1)
  assert.equal(countOf(worktreeDialog, 'if (detectTimeout.current)'), 2)
  assert.equal(countOf(worktreeDialog, 'detectTimeout.current !== null'), 0)
  assert.equal(countOf(worktreeDialog, 'detectTimeout.current != null'), 0)
  assert.equal(countOf(worktreeDialog, 'checkIntervalMs !== null'), 0)
  assert.equal(countOf(worktreeDialog, 'checkIntervalMs != null'), 0)
})

const frozenDisplay = (mode: string, subscription: { checkIntervalMs?: unknown } | undefined): string =>
  mode === 'edit' && subscription?.checkIntervalMs ? String(subscription.checkIntervalMs) : 'default'

const frozenSave = (
  mode: string,
  subscription: { checkIntervalMs?: unknown } | undefined,
  checkInterval: string
): { checkIntervalMs?: unknown } => {
  const formData: { checkIntervalMs?: unknown } = {}
  if (checkInterval !== 'default') {
    formData.checkIntervalMs = Number(checkInterval)
  } else if (mode === 'edit' && subscription?.checkIntervalMs) {
    formData.checkIntervalMs = null
  }
  return formData
}

test('check interval truthiness matches the frozen dialog', () => {
  const samples = [false, '', null, 0, -0, Number.NaN, 3_600_000, 'true', true]
  for (const checkIntervalMs of samples) {
    const subscription = { checkIntervalMs }
    const displayed = frozenDisplay('edit', subscription)
    assert.equal(checkIntervalChoice(checkIntervalMs), displayed, String(checkIntervalMs))
    assert.equal(checkIntervalDisplay('edit', subscription), displayed, String(checkIntervalMs))
    assert.equal(checkIntervalDisplay(subscription)('edit'), displayed, String(checkIntervalMs))
    assert.equal(checkIntervalIsCustom(checkIntervalMs), displayed !== 'default', String(checkIntervalMs))
    const saved = frozenSave('edit', subscription, CHECK_INTERVAL_DEFAULT)
    if (displayed === 'default') {
      assert.equal(Object.hasOwn(saved, 'checkIntervalMs'), false, String(checkIntervalMs))
    } else {
      assert.equal(saved.checkIntervalMs, null, String(checkIntervalMs))
    }
  }
  assert.equal(frozenDisplay('add', { checkIntervalMs: 5 }), 'default')
  assert.equal(checkIntervalChoice(undefined), 'default')
  assert.equal(checkIntervalChoice(' '), ' ')
  assert.equal(checkIntervalDisplay('edit', { checkIntervalMs: ' ' }), ' ')
  assert.equal(checkIntervalDisplay('add', { checkIntervalMs: 3_600_000 }), 'default')

  let displayReads = 0
  const changing = {
    get checkIntervalMs() {
      displayReads += 1
      return displayReads === 1 ? 3_600_000 : 1000
    }
  }
  assert.equal(checkIntervalDisplay('edit', changing), '1000')
  assert.equal(displayReads, 2)

  let saveReads = 0
  const saved = {
    get checkIntervalMs() {
      saveReads += 1
      return 3_600_000
    }
  }
  assert.equal(checkIntervalIsCustom(saved.checkIntervalMs), true)
  assert.equal(saveReads, 1)
})

const frozenDetectSource = (() => {
  const start = dialog.indexOf('const detectProfile = ')
  const end = dialog.indexOf('\ninterface SubscriptionFormDialogProps')
  assert.equal(start >= 0 && end > start, true)
  return dialog
    .slice(start, end)
    .replace(
      'const detectProfile = (resolved: unknown): DetectedProfile | null =>',
      'const detectProfile = (resolved) =>'
    )
    .replace('const value = resolved as Record<string, unknown>', 'const value = resolved')
    .replace('(entry): entry is string =>', '(entry) =>')
})()

const detectContext = vm.createContext({ isProfilePlatform })
vm.runInContext(`${frozenDetectSource}\nglobalThis.frozenDetect = detectProfile`, detectContext)
const frozenDetect = Reflect.get(detectContext, 'frozenDetect')
assert.equal(typeof frozenDetect, 'function')

const readsOf = (value: object): { readonly reads: string[]; readonly record: object } => {
  const reads: string[] = []
  const record = new Proxy(value, {
    get(target, property, receiver) {
      if (typeof property === 'string') reads.push(property)
      return Reflect.get(target, property, receiver)
    }
  })
  return { reads, record }
}

test('detectProfile keeps the frozen property order', () => {
  const profile = {
    sourceKind: 'profile',
    platform: 'instagram',
    profileOwner: 'ada',
    availableCategories: ['stories', 1, 'posts']
  }
  const frozenReads = readsOf(profile)
  const portedReads = readsOf(profile)
  const frozenProfile = frozenDetect(frozenReads.record)
  const portedProfile = detectProfile(portedReads.record)
  assert.deepEqual(frozenReads.reads, [
    'sourceKind',
    'platform',
    'platform',
    'availableCategories',
    'platform',
    'profileOwner',
    'profileOwner',
    'availableCategories'
  ])
  assert.deepEqual(portedReads.reads, frozenReads.reads)
  assert.deepEqual(portedProfile, {
    platform: frozenProfile.platform,
    owner: frozenProfile.owner,
    availableCategories: [...frozenProfile.availableCategories]
  })

  const feed = { sourceKind: 'feed', platform: 'instagram', availableCategories: ['stories'] }
  const frozenFeed = readsOf(feed)
  const portedFeed = readsOf(feed)
  assert.equal(frozenDetect(frozenFeed.record), null)
  assert.equal(detectProfile(portedFeed.record), null)
  assert.deepEqual(frozenFeed.reads, ['sourceKind'])
  assert.deepEqual(portedFeed.reads, frozenFeed.reads)

  const categories = {
    sourceKind: 'profile',
    platform: 'instagram',
    profileOwner: 'ada',
    availableCategories: ['stories', '', 'posts']
  }
  const frozenCategories = frozenDetect(categories)
  const portedCategories = detectProfile(categories)
  assert.deepEqual(portedCategories?.availableCategories, ['stories', '', 'posts'])
  assert.deepEqual(portedCategories?.availableCategories, frozenCategories.availableCategories)

  const arrayReads = readsOf(['not-a-record'])
  const portedArrayReads = readsOf(['not-a-record'])
  assert.equal(frozenDetect(arrayReads.record), null)
  assert.equal(detectProfile(portedArrayReads.record), null)
  assert.deepEqual(arrayReads.reads, ['sourceKind'])
  assert.deepEqual(portedArrayReads.reads, ['sourceKind'])

  assert.equal(frozenDetect(null), null)
  assert.equal(detectProfile(null), null)
  assert.equal(frozenDetect(undefined), null)
  assert.equal(detectProfile(undefined), null)

  const numericOwner = {
    sourceKind: 'profile',
    platform: 'instagram',
    profileOwner: 1,
    availableCategories: ['stories']
  }
  assert.equal(detectProfile(numericOwner)?.owner, '')
  assert.equal(frozenDetect(numericOwner)?.owner, '')
})

const eightReads = [
  'sourceKind',
  'platform',
  'platform',
  'availableCategories',
  'platform',
  'profileOwner',
  'profileOwner',
  'availableCategories'
]

const changingPlatform = (third: string): object => {
  const values = ['instagram', 'instagram', third]
  let index = 0
  return {
    sourceKind: 'profile',
    get platform() {
      const next = values[index]
      index += 1
      return next
    },
    profileOwner: 'ada',
    availableCategories: ['stories']
  }
}

test('detectProfile returns the third platform read', () => {
  for (const third of ['not-a-platform', 'threads']) {
    const frozenReads = readsOf(changingPlatform(third))
    const portedReads = readsOf(changingPlatform(third))
    const frozenProfile = frozenDetect(frozenReads.record)
    const portedProfile = detectProfile(portedReads.record)
    assert.deepEqual(frozenReads.reads, eightReads, third)
    assert.deepEqual(portedReads.reads, eightReads, third)
    assert.equal(portedProfile?.platform, third)
    assert.deepEqual(portedProfile, {
      platform: frozenProfile.platform,
      owner: frozenProfile.owner,
      availableCategories: [...frozenProfile.availableCategories]
    })
  }
})

test('row keys match JSON.stringify for unpaired surrogates and controls', () => {
  const samples: Array<readonly [number, string | undefined, string | undefined]> = [
    [2, '\ud800', '\udfff'],
    [1, 'a\ud800b', 'x'],
    [2, '\udfff\ud800', ''],
    [3, '"quote"', 'back\\slash'],
    [1, '\u0000\u0001\b\f\n\r\t', 'plain'],
    [4, undefined, undefined],
    [2, 'line\u2028', 'para\u2029'],
    [2, '\uD800\uDC00', 'ok'],
    [2, '\u0002', 'ok']
  ]
  for (const [columns, subscriptionId, itemId] of samples) {
    assert.equal(
      subscriptionGridRowKey(columns, subscriptionId, itemId),
      JSON.stringify([columns, subscriptionId, itemId])
    )
  }
  assert.equal(subscriptionGridRowKey('left', 'right')(2), subscriptionGridRowKey(2, 'left', 'right'))
  assert.equal(subscriptionGridRowKey(Number.NaN, 'a', 'b'), JSON.stringify([Number.NaN, 'a', 'b']))
  assert.equal(
    subscriptionGridRowKey(Number.POSITIVE_INFINITY, 'a', 'b'),
    JSON.stringify([Number.POSITIVE_INFINITY, 'a', 'b'])
  )
})

test('detect timer guard follows truthiness', () => {
  for (const timer of [0, -0, Number.NaN, null, false, '', undefined]) {
    assert.equal(hasDetectTimer(timer), false, String(timer))
  }
  assert.equal(hasDetectTimer(1), true)
  assert.equal(hasDetectTimer({}), true)
  assert.equal(hasDetectTimer(() => undefined), true)
})
