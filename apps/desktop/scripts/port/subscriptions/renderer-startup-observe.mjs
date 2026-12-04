import assert from 'node:assert/strict'
import { renderer, retained, sourceLoader, transformer } from './harness.mjs'

// Isolate the current layout and page subscription effects from unrelated chrome.
// The real React observer separately drives registration, publication and teardown.
function startup(mutation, replayEffects) {
  const trace = []
  const effects = []
  let tick
  for (const [file, startText, endText] of [
    [
      'app-layout.tsx',
      '  useEffect(() => {\n    void binding.loadSubscriptions()',
      '  }, [binding])'
    ],
    [
      'pages/Subscriptions.tsx',
      '  const initialSubscriptionLoad = useRef(false)',
      '  }, [loadSubscriptions])'
    ]
  ]) {
    const loadSubscriptions = () => {
      trace.push(['load', file])
      return Promise.resolve()
    }
    const load = sourceLoader({
      $window: {
        setInterval: (fn, ms) => {
          tick = fn
          trace.push(['timer', ms])
          return 1
        },
        clearInterval: (id) => trace.push(['clear', id])
      },
      $transform: (rawSource, name) => {
        const source = transformer(mutation)(rawSource, name)
        if (name !== renderer + file) {
          return source
        }
        const start = source.indexOf(startText)
        const end = source.indexOf(endText, start)
        assert(start >= 0 && end >= start, `Startup effect adapter needs updating: ${file}`)
        return `import {useEffect,useRef,loadSubscriptions,binding} from 'fixture';${source.match(/const POLL_INTERVAL_MS = \d+/)?.[0] ?? ''};export function mount(){${source.slice(start, end + endText.length)}}`
      },
      fixture: {
        useEffect: (fn) => effects.push(fn),
        useRef: (current) => ({ current }),
        loadSubscriptions,
        binding: { loadSubscriptions }
      }
    })
    load(renderer + file).mount()
  }
  const [mountLayout, mountPage] = effects
  let releaseLayout = mountLayout()
  let releasePage = mountPage()
  if (replayEffects) {
    releaseLayout?.()
    releasePage()
    releaseLayout = mountLayout()
    releasePage = mountPage()
  }
  tick()
  tick()
  releaseLayout?.()
  releasePage()
  return retained(trace)
}

export async function observe(mutation) {
  return {
    ordinary: startup(mutation, false),
    developmentReplay: startup(mutation, true)
  }
}
