import { lib, loader, mutation } from './continuation-harness.mjs'
export const pCases = {
  'P/power-initial-scan-transitions-cleanup'(mutant) {
    const out = []
    for (const initial of [false, true]) {
      const trace = []
      let listen,
        started = false,
        id = 10
      const queue = {
        list: ({ cursor }) => {
          trace.push(['page', cursor])
          return cursor
            ? {
                tasks: [
                  {
                    id: 'processing',
                    status: initial ? 'processing' : 'queued',
                    kind: 'model-download'
                  }
                ],
                nextCursor: null
              }
            : {
                tasks: [
                  { id: 'running', status: initial ? 'running' : 'paused', kind: 'conversion' }
                ],
                nextCursor: 'next'
              }
        },
        on: (name, fn) => {
          trace.push(['subscribe', name])
          listen = fn
          return () => trace.push(['unsubscribe'])
        }
      }
      const blocker = {
        isStarted: (value) => {
          trace.push(['isStarted', value, started])
          return started
        },
        start: (type) => {
          started = true
          trace.push(['start', type, ++id])
          return id
        },
        stop: (value) => {
          started = false
          trace.push(['stop', value])
          return true
        }
      }
      const stop = loader(
        {},
        mutant
      )(`${lib}download-power-save.ts`).startDownloadPowerSaveGuard(queue, blocker)
      for (const [taskId, to] of [
        ['a', 'running'],
        ['a', 'running'],
        ['running', 'completed'],
        ['processing', 'cancelled'],
        ['a', 'processing'],
        ['a', 'paused'],
        ['b', 'running']
      ]) {
        listen({ taskId, to })
      }
      started = false
      listen({ taskId: 'b', to: 'processing' })
      stop()
      stop()
      out.push({ initial, trace })
    }
    return out
  },
  'P/dialog-media-pure-contract'(mutant) {
    const api = loader(
      { '@vidbee/task-queue-legacy': {}, '@vidbee/transcription-legacy': {}, './projection': {} },
      mutant
    )(`${lib}import-local-media.ts`)
    return {
      filters: api.mediaFileDialogFilters(),
      extensions: ['a.MP4', 'a.mp3', '.mp4', 'a.', 'no', 'a.jpeg', 'a.mkv'].map((path) => [
        path,
        api.localMediaKind(path)
      ])
    }
  }
}
export const pMutations = [
  mutation(
    'P/power-initial-scan-transitions-cleanup',
    `${lib}download-power-save.ts`,
    "new Set(['running', 'processing'])",
    "new Set(['running'])",
    'omit already-processing work'
  ),
  mutation(
    'P/dialog-media-pure-contract',
    `${lib}import-local-media.ts`,
    "{ extensions: ['*'], name: 'All Files' }",
    "{ extensions: ['mp4'], name: 'All Files' }",
    'restrict unchanged native filter'
  )
]
