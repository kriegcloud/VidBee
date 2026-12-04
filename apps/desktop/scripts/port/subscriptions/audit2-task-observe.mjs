import { main, retained, rule, sourceLoader, transformer } from './harness.mjs'
import { nativeError } from './native-error.mjs'
export async function observe(mutation) {
  const rows = []
  const fixture = (patch = {}) => ({
    settings: {
      downloadPath: '/default',
      subtitleLanguages: ['fr'],
      language: 'en',
      oneClickDownloadType: 'audio',
      oneClickQuality: '720p',
      oneClickContainer: 'mkv'
    },
    subscription: rule({ downloadDirectory: ' ', namingTemplate: 'name', ...patch }),
    item: { id: 'item', url: 'url', title: 'Title' },
    trigger: 'manual',
    creation: { origin: 'agent' }
  })
  const load = (trace) =>
    sourceLoader({
      $transform: transformer(mutation),
      '../download-engine/args-builder': {
        sanitizeFilenameTemplate: (value) => {
          trace.push(['sanitize', value])
          return `safe:${value}`
        },
        toSharedSettings: (value) => {
          trace.push(['shared-settings'])
          return { ...value, shared: true }
        }
      }
    })(`${main}lib/subscription-enqueue.ts`)
  for (const mode of [
    'normal',
    'throw-item',
    'throw-subscription',
    'throw-settings',
    'reenter-item',
    'reenter-subscription',
    'reenter-settings'
  ]) {
    const trace = [],
      sentinel = new RangeError('builder getter', { cause: 'fixture' }),
      m = load(trace)
    let entered = false
    const watch = (label, value) =>
      new Proxy(value, {
        get(target, key, receiver) {
          trace.push(['read', label, String(key)])
          const selected =
            (label === 'item' && key === 'title') ||
            (label === 'subscription' && key === 'downloadDirectory') ||
            (label === 'settings' && key === 'downloadPath')
          if (selected && mode === `throw-${label}`) {
            throw sentinel
          }
          if (selected && mode === `reenter-${label}` && !entered) {
            entered = true
            trace.push(['reenter', label])
            const nested = m.buildDesktopSubscriptionTaskInput(fixture())
            trace.push(['nested', nested])
          }
          return Reflect.get(target, key, receiver)
        }
      })
    const raw = fixture()
    for (const key of ['settings', 'subscription', 'item', 'creation']) {
      raw[key] = watch(key, raw[key])
    }
    let value, error
    try {
      value = m.buildDesktopSubscriptionTaskInput(watch('input', raw))
    } catch (e) {
      error = e
    }
    rows.push({
      case: 'getter',
      mode,
      trace,
      value,
      error: error instanceof Error ? nativeError(error, sentinel) : retained(error)
    })
  }
  for (const downloadType of [
    undefined,
    null,
    '',
    false,
    0,
    -0,
    'video',
    'audio',
    'subtitles',
    'unexpected'
  ]) {
    for (const defaultType of [undefined, null, '', false, 0, 'audio', 'video']) {
      const trace = [],
        input = fixture({ downloadType })
      input.settings.oneClickDownloadType = defaultType
      let value, error
      try {
        value = load(trace).buildDesktopSubscriptionTaskInput(input)
      } catch (e) {
        error = e
      }
      rows.push({
        case: 'raw-type',
        downloadType,
        defaultType,
        value,
        error: error instanceof Error ? nativeError(error) : retained(error),
        trace
      })
    }
  }
  for (const thumbnail of ['absent', undefined, null, '', 'thumb']) {
    const trace = [],
      input = fixture()
    if (thumbnail !== 'absent') {
      input.item.thumbnail = thumbnail
    }
    const value = load(trace).buildDesktopSubscriptionTaskInput(input)
    rows.push({
      case: 'thumbnail',
      thumbnail,
      value,
      keys: Reflect.ownKeys(value.task),
      own: Object.hasOwn(value.task, 'thumbnail')
    })
  }
  return retained(rows)
}
