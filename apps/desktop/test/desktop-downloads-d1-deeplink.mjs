import { strict as assert } from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { transform } from 'esbuild'
import { fanoutDownloadDeeplink } from '../src/main/lib/DesktopDeepLinkFanout.ts'

const path = 'apps/desktop/src/main/index.ts'
const run = async (base) => {
  const source = base
    ? execFileSync('git', ['show', `f28d553c:${path}`], { encoding: 'utf8' })
    : readFileSync(path, 'utf8')
  const begin = source.indexOf('const deliverDeepLink =')
  const end = source.indexOf('const handleDeepLinkUrl =', begin)
  const { code } = await transform(source.slice(begin, end), { loader: 'ts' })
  const trace = []
  const publications = []
  const order = []
  const publish = (data) => {
    publications.push(data)
    order.push(['publish', data])
  }
  const window = {
    isMinimized: () => true,
    restore: () => trace.push(['restore']),
    isVisible: () => false,
    show: () => trace.push(['show']),
    focus: () => trace.push(['focus'])
  }
  const factory = new Function(
    'window',
    'trace',
    'publishDownloadDeeplink',
    'fanoutDownloadDeeplink',
    'order',
    `let isRendererReady=false; let isYtdlpReady=false; const pendingDeepLinkUrls=[]; const getActiveMainWindow=()=>window; const sendToRenderer=(channel,data)=>{trace.push([channel,data]);order.push(['send', data])};${code};return {deliverDeepLink,flushPendingDeepLinks,ready:()=>{isRendererReady=true;isYtdlpReady=true}}`
  )
  const host = factory(window, trace, publish, fanoutDownloadDeeplink, order)
  host.deliverDeepLink({ url: 'https://one.test', type: 'single' })
  host.flushPendingDeepLinks()
  assert.deepEqual(trace, [], 'not-ready queues without publishing')
  host.ready()
  host.flushPendingDeepLinks()
  host.flushPendingDeepLinks()
  host.deliverDeepLink({ url: 'https://two.test', type: 'playlist' })
  return { trace, publications, order }
}

test('real index ready and pending deeplink paths preserve sends and additive publication order', async () => {
  const current = await run(false)
  const base = await run(true)
  assert.deepEqual(current.trace, base.trace, 'unmodified legacy sends and window controls')
  assert.deepEqual(base.publications, [], 'base has no additive publisher')
  const messages = [
    { url: 'https://one.test', type: 'single' },
    { url: 'https://two.test', type: 'playlist' }
  ]
  assert.deepEqual(current.publications, messages, 'exactly one publication per delivered message')
  assert.deepEqual(
    base.order,
    messages.map((data) => ['send', data])
  )
  assert.deepEqual(
    current.order,
    messages.flatMap((data) => [
      ['send', data],
      ['publish', data]
    ])
  )
})
