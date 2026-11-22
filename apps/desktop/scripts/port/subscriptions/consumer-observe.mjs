import fs from 'node:fs'
import path from 'node:path'
import * as Effect from 'effect/Effect'
import { retained, sourceLoader, transformer } from './harness.mjs'
export async function observe(mutation) {
  const { dispatchSubcommand } = sourceLoader({ $transform: transformer(mutation) })(
    'apps/cli/src/subcommands/index.ts'
  )
  const calls = []
  const client = new Proxy(
    {},
    {
      get: (_target, key) => {
        calls.push(String(key))
        throw new Error('RSS must not access a client')
      }
    }
  )
  const cli = []
  for (const command of ['rss', 'rss/list', 'rss/refresh']) {
    cli.push({
      command,
      result: await Effect.runPromise(dispatchSubcommand(command, [], { client }))
    })
  }
  const hits = []
  function visit(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        visit(file)
      } else if (/\.[cm]?[jt]sx?$/.test(entry.name)) {
        const text = fs.readFileSync(file, 'utf8')
        for (const [i, line] of text.split('\n').entries()) {
          if (/subscriptions\.|subscriptions:|\/automation\/v1\/subscriptions/.test(line)) {
            hits.push([file, i + 1, line.trim()])
          }
        }
      }
    }
  }
  visit('apps/extension/src')
  return retained({ cli, calls, extensionSubscriptionConsumers: hits })
}
