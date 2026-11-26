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
  const publish = (data) => trace.push(['publish', data])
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
    `let isRendererReady=false; let isYtdlpReady=false; const pendingDeepLinkUrls=[]; const getActiveMainWindow=()=>window; const sendToRenderer=(channel,data)=>{trace.push([channel,data]);${base ? 'publishDownloadDeeplink(data)' : ''}};${code};return {deliverDeepLink,flushPendingDeepLinks,ready:()=>{isRendererReady=true;isYtdlpReady=true}}`
  )
  const host = factory(window, trace, publish, fanoutDownloadDeeplink)
  host.deliverDeepLink({ url: 'https://one.test', type: 'single' })
  host.flushPendingDeepLinks()
  assert.deepEqual(trace, [], 'not-ready queues without publishing')
  host.ready()
  host.flushPendingDeepLinks()
  host.flushPendingDeepLinks()
  host.deliverDeepLink({ url: 'https://two.test', type: 'playlist' })
  return trace
}

test('real index ready and pending deeplink paths preserve sends and additive publication order', async () => {
  assert.deepEqual(
    await run(false),
    await run(true),
    'legacy sends, focus/restore/show and exactly one additive publication per send'
  )
})
