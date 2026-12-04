import { Readable } from 'node:stream'
import { main, retained, sourceLoader, transformer, turns } from './harness.mjs'
// Load the entire actual module; append access to its private handler as a test
// adapter. All request parsing, switch dispatch and envelopes stay original.
export async function observe(mutation) {
  const trace = [],
    rows = []
  const api = new Proxy(
    {},
    {
      get: (_target, method) => (input) => {
        trace.push([method, input])
        return method === 'resolve' ? { resolved: input } : { method, input }
      }
    }
  )
  const auto = new Proxy({}, { get: (_target, key) => (key === '__esModule' ? true : () => ({})) })
  const load = sourceLoader({
    $transform: (source, file) =>
      transformer(mutation)(source, file) +
      (file === `${main}local-api.ts`
        ? '\nexport { handleAutomationSubscriptions as characterizeSubscriptions };'
        : ''),
    electron: { app: {} },
    './lib/subscriptions-host': {
      getDesktopSubscriptions: () => api,
      removeDesktopSubscription: async (id) => {
        trace.push(['remove', id])
      }
    },
    './lib/extension-token': { createExtensionTokenStore: () => ({}) },
    $require: (id, file) =>
      file.endsWith('/main/local-api.ts') && id.startsWith('./') ? auto : undefined
  })
  const handle = load(`${main}local-api.ts`).characterizeSubscriptions
  const rawCases = [
    ['no-chunks', []],
    ['empty', ['']],
    ['whitespace', [' ']],
    ['malformed', ['{']],
    ['wrong-close', ['[}']],
    ['split', ['{"id":', 'true}']],
    ['byte-limit', ['x'.repeat(64 * 1024 + 1)]],
    ['scalar', ['0']],
    ['null', ['null']]
  ]
  for (const op of [
    'list',
    'get',
    'resolve',
    'add',
    'update',
    'remove',
    'refresh',
    'itemsList',
    'itemsQueue',
    'unknown'
  ]) {
    for (const [label, chunks] of rawCases) {
      const res = {
        writeHead: (status, headers) => Object.assign(res, { status, headers }),
        end: (body) => {
          res.body = body
        }
      }
      const req = Readable.from(chunks.map((value) => Buffer.from(value)))
      const start = trace.length
      await handle(op, req, res)
      rows.push({
        op,
        label,
        destroyed: req.destroyed,
        status: res.status,
        body: res.body,
        trace: retained(trace.slice(start))
      })
    }
  }
  for (const error of [new Error('read failure'), false]) {
    const res = {
      writeHead: (status) => {
        res.status = status
      },
      end: (body) => {
        res.body = body
      }
    }
    const req = Readable.from(
      (async function* () {
        yield await Promise.reject(error)
      })()
    )
    let settled = false
    const pending = handle('get', req, res).then(() => {
      settled = true
    })
    await new Promise(setImmediate)
    await turns(30)
    if (settled) {
      await pending
    }
    rows.push({
      case: 'stream-error',
      error: retained(error),
      settled,
      destroyed: req.destroyed,
      status: res.status,
      body: res.body
    })
  }
  {
    const res = {
      writeHead: (status) => {
        res.status = status
      },
      end: (body) => {
        res.body = body
      }
    }
    const req = new Readable({ read() {} })
    const work = handle('get', req, res)
    req.emit('error', false)
    await work
    req.destroy()
    rows.push({ case: 'literal-falsy-error-event', status: res.status, body: res.body })
  }
  return retained(rows)
}
