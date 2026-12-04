import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { assertPackagedContainment } from './packaged-observe.mjs'
// This socket is reachable only inside the admitted owned application's network
// namespace. Verify its PID against the launcher's receipt before changing a host primitive.
export async function nativeExternalHost(runDir) {
  assertPackagedContainment()
  const targets = await (
    await fetch('http://127.0.0.1:9231/json/list', { signal: AbortSignal.timeout(5000) })
  ).json()
  assert.equal(targets.length, 1)
  const socket = new WebSocket(targets[0].webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  let serial = 0
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data),
      wait = pending.get(message.id)
    if (!wait) {
      return
    }
    pending.delete(message.id)
    clearTimeout(wait.timer)
    if (message.error) {
      wait.reject(new Error(JSON.stringify(message.error)))
    } else {
      wait.resolve(message.result)
    }
  })
  const evaluate = (expression) =>
    new Promise((resolve, reject) => {
      const id = ++serial
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new Error('Owned main inspector deadline'))
      }, 5000)
      pending.set(id, {
        resolve: (result) => {
          if (result.exceptionDetails) {
            reject(new Error(JSON.stringify(result.exceptionDetails)))
          } else {
            resolve(result.result.value)
          }
        },
        reject,
        timer
      })
      socket.send(
        JSON.stringify({
          id,
          method: 'Runtime.evaluate',
          params: { expression, returnByValue: true }
        })
      )
    })
  assert.equal(
    await evaluate('process.pid'),
    Number(fs.readFileSync(path.join(runDir, 'app.pid'), 'utf8')),
    'Refuse a different main process'
  )
  await evaluate(
    `(()=>{const e=process.getBuiltinModule('module').createRequire(process.resourcesPath+'/app.asar/package.json')('electron');globalThis.__subscriptionsOriginalOpen=e.shell.openExternal;globalThis.__subscriptionsExternalCalls=[];e.shell.openExternal=async(...args)=>{globalThis.__subscriptionsExternalCalls.push(args)};return true})()`
  )
  return {
    calls: () => evaluate('globalThis.__subscriptionsExternalCalls'),
    close: async () => {
      try {
        await evaluate(
          `(()=>{const e=process.getBuiltinModule('module').createRequire(process.resourcesPath+'/app.asar/package.json')('electron');e.shell.openExternal=globalThis.__subscriptionsOriginalOpen;delete globalThis.__subscriptionsOriginalOpen;delete globalThis.__subscriptionsExternalCalls;return true})()`
        )
      } finally {
        socket.close()
      }
    }
  }
}
