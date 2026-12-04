import { Readable } from 'node:stream'
import { main, retained, sourceLoader, transformer } from './harness.mjs'
// Load the entire actual module; append access to its private handler as a test
// adapter. All request parsing, switch dispatch and envelopes stay original.
export async function observe(mutation) {
  const trace = [],
    rows = []
  let failure
  const api = new Proxy(
    {},
    {
      get: (_target, method) => (input) => {
        trace.push([method, input])
        if (failure !== undefined) {
          return Promise.reject(failure)
        }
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
        if (failure !== undefined) {
          throw failure
        }
      }
    },
    './lib/extension-token': { createExtensionTokenStore: () => ({}) },
    $require: (id, file) =>
      file.endsWith('/main/local-api.ts') && id.startsWith('./') ? auto : undefined
  })
  const handle = load(`${main}local-api.ts`).characterizeSubscriptions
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
    for (const body of [
      {},
      null,
      false,
      0,
      'text',
      { id: 0, rawUrl: false, subscriptionId: null, itemId: true }
    ]) {
      const res = {
        writeHead: (status, headers) => {
          res.status = status
          res.headers = headers
        },
        end: (body) => {
          res.body = body
        }
      }
      const req = Readable.from([Buffer.from(JSON.stringify(body))])
      const start = trace.length
      try {
        await handle(op, req, res)
        rows.push({
          op,
          body,
          status: res.status,
          headers: res.headers,
          result: res.body,
          trace: retained(trace.slice(start))
        })
      } catch (error) {
        rows.push({ op, body, escaped: retained(error), trace: retained(trace.slice(start)) })
      }
    }
  }
  for (const value of [new Error('delegated'), false, 'failure']) {
    failure = value
    const res = {
      writeHead: (status) => {
        res.status = status
      },
      end: (body) => {
        res.body = body
      }
    }
    await handle('get', Readable.from([Buffer.from('{}')]), res)
    rows.push({ failure: retained(value), status: res.status, result: res.body })
  }
  return rows
}
