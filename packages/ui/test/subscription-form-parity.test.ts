import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import vm from 'node:vm'
import { isProfilePlatform } from '@vidbee/subscriptions-core/types'
import {
  CHECK_INTERVAL_DEFAULT,
  checkIntervalChoice,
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
})

test('row keys match JSON.stringify for unpaired surrogates and controls', () => {
  const samples: Array<readonly [number, string | undefined, string | undefined]> = [
    [2, '\ud800', '\udfff'],
    [1, 'a\ud800b', 'x'],
    [2, '\udfff\ud800', ''],
    [3, '"quote"', 'back\\slash'],
    [1, '\u0000\u0001\b\f\n\r\t', 'plain'],
    [4, undefined, undefined],
    [2, 'line\u2028', 'para\u2029']
  ]
  for (const [columns, subscriptionId, itemId] of samples) {
    assert.equal(
      subscriptionGridRowKey(columns, subscriptionId, itemId),
      JSON.stringify([columns, subscriptionId, itemId])
    )
  }
})

test('detect timer guard follows truthiness', () => {
  for (const timer of [0, -0, Number.NaN, null, false, '', undefined]) {
    assert.equal(hasDetectTimer(timer), false, String(timer))
  }
  assert.equal(hasDetectTimer(1), true)
  assert.equal(hasDetectTimer({}), true)
})
