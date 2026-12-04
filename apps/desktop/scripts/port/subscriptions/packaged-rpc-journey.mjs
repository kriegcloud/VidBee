import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import {
  installBindingTrace,
  readBindingTrace,
  removeBindingTrace
} from '../../../../../scripts/desktop-foundation/binding-observe.mjs'
import { connectMainInspector } from '../../../../../scripts/desktop-foundation/inspector.mjs'
import { browserCaptureCdp } from '../golden/browser-capture-cdp.mjs'
import { assertPackagedContainment } from './packaged-observe.mjs'
import { assessSubscriptionJourney } from './packaged-rpc-assess.mjs'

const feedTitle = 'Packaged RPC feed'
const firstItem = 'Packaged RPC original'
const nextItem = 'Packaged RPC revision'
const profileUrl = 'https://www.tiktok.com/@fixture'

async function admitMain(runDir, build) {
  assertPackagedContainment()
  const pid = (await fs.readFile(path.join(runDir, 'app.pid'), 'utf8')).trim()
  assert(/^[1-9][0-9]*$/.test(pid))
  for (const name of ['pid', 'net', 'user']) {
    assert.equal(
      await fs.readlink(`/proc/${pid}/ns/${name}`),
      await fs.readlink(`/proc/self/ns/${name}`)
    )
  }
  const launcherPid = (await fs.readFile(path.join(runDir, 'namespace.pid'), 'utf8')).trim()
  assert(/^[1-9][0-9]*$/.test(launcherPid))
  assert.equal(
    await fs.readlink(`/proc/${pid}/ns/mnt`),
    await fs.readlink(`/proc/${launcherPid}/ns/mnt`)
  )
  assert.equal(await fs.readlink(`/proc/${pid}/exe`), path.join(build, 'vidbee'))
  const profile = path.join(runDir, 'userdata')
  assert.equal(await fs.realpath(profile), profile)
  const argv = (await fs.readFile(`/proc/${pid}/cmdline`, 'utf8')).split('\0')
  assert(argv.includes(`--user-data-dir=${profile}`))
  assert(argv.includes('--inspect=127.0.0.1:9231') && argv.includes('--remote-debugging-port=9230'))
  return connectMainInspector(pid)
}

async function startFeed() {
  const media = await fs.readFile(
    new URL('../golden/fixtures/downloads-artifact.mp4', import.meta.url)
  )
  const requests = []
  let revision = 1
  let origin
  const server = http.createServer((request, response) => {
    const item = revision
    const entry = { method: request.method, path: request.url, revision: item, completed: false }
    requests.push(entry)
    response.once('finish', () => {
      entry.completed = response.statusCode === 200 || response.statusCode === 206
      entry.at = Date.now()
    })
    if (request.url === '/rpc-feed.xml') {
      const body = `<rss version="2.0"><channel><title>${feedTitle}</title><link>${origin}</link><description>Synthetic fixture</description><item><guid isPermaLink="false">rpc-${item}</guid><title>${item === 1 ? firstItem : nextItem}</title><link>${origin}/rpc-${item}.mp4</link><pubDate>0${item} Jan 2025 12:00:00 GMT</pubDate></item></channel></rss>`
      response.writeHead(200, { 'Content-Type': 'application/rss+xml' }).end(body)
      return
    }
    if (/^\/rpc-[12]\.mp4$/.test(request.url)) {
      const start = Number(/^bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0)
      if (start >= media.length) {
        response.writeHead(416, { 'Content-Range': `bytes */${media.length}` }).end()
        return
      }
      const headers = {
        'Content-Type': 'video/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Length': media.length - start
      }
      if (request.headers.range) {
        headers['Content-Range'] = `bytes ${start}-${media.length - 1}/${media.length}`
      }
      response.writeHead(request.headers.range ? 206 : 200, headers)
      response.end(request.method === 'HEAD' ? undefined : media.subarray(start))
      return
    }
    response.writeHead(404).end()
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  origin = `http://127.0.0.1:${server.address().port}`
  return {
    url: `${origin}/rpc-feed.xml`,
    requests,
    revise: () => {
      revision = 2
    },
    close: () =>
      new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections()
      })
  }
}

// This explicit mode runs on its own seeded profile. The frozen legacy
// observers run only in their existing comparison mode.
export async function observeSubscriptionRpcJourney(runDir, build) {
  const main = await admitMain(runDir, build)
  let feed
  let cdp
  let installed = false
  let removed = false
  let trace = []
  let failure
  let stage
  const ui = {}
  const fixture = { profileUrl, firstItem, nextItem }
  const view = async (expression) => {
    const result = await cdp.evaluate(expression)
    assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const wait = async (read, label, timeout = 15_000) => {
    const deadline = Date.now() + timeout
    for (;;) {
      const value = await read()
      if (value) {
        return value
      }
      assert(Date.now() < deadline, `Packaged RPC deadline: ${label}`)
      await delay(100)
    }
  }
  const until = (expression, label = expression) => wait(() => view(expression), label)
  const mark = async (name) => {
    stage = name
    const result = await main.evaluate(`globalThis.__bindingTrace.mark(${JSON.stringify(name)})`, {
      awaitPromise: false
    })
    assert(Number.isSafeInteger(result.result?.value))
    return result.result.value
  }
  // Observe the renderer timer itself. IPC arrival times can bunch after a stall.
  const startPollClock = () =>
    view(`(() => {
    const original = window.setInterval
    const timers = []
    window.setInterval = function (callback, delay, ...args) {
      if (delay !== 5000 || typeof callback !== 'function') {
        return original.call(this, callback, delay, ...args)
      }
      const timer = { start: Date.now(), delay, ticks: [] }
      timers.push(timer)
      return original.call(this, function (...values) {
        timer.ticks.push(Date.now())
        return callback.apply(this, values)
      }, delay, ...args)
    }
    window.__finishPollClock = () => {
      window.setInterval = original
      delete window.__finishPollClock
      return timers
    }
    return true
  })()`)
  const finishPollClock = () => view('window.__finishPollClock()')
  const dialog = `[...document.querySelectorAll('[role="dialog"]')].filter(n=>n.getClientRects().length).at(-1)`
  const node = (selector, label, root = 'document') =>
    `[...${root}?.querySelectorAll(${JSON.stringify(selector)})??[]].find(n=>n.getClientRects().length&&(n.innerText.trim()===${JSON.stringify(label)}||n.getAttribute('aria-label')===${JSON.stringify(label)}))`
  const click = (selector, label, root) =>
    until(
      `(()=>{const n=${node(selector, label, root)};if(!n||n.disabled||n.getAttribute('aria-disabled')==='true')return false;n.click();return true})()`,
      label
    )
  const noDialog = () => until(`!${dialog}`, 'dialog closed')
  const toast = (message) =>
    until(
      `[...document.querySelectorAll('[data-sonner-toast]')].some(n=>n.innerText.includes(${JSON.stringify(message)}))`,
      message
    )
  const article = (title) =>
    `[...document.querySelectorAll('article')].find(n=>n.querySelector(${JSON.stringify(`[title="${title}"]`)}))`
  const showItem = (title) => until(`Boolean(${article(title)})`, title)
  const context = (element, action) =>
    until(
      `(()=>{const n=${element};if(!n)return false;const r=n.getBoundingClientRect();n.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:r.x+5,clientY:r.y+5}));return true})()`,
      action
    )
  const feedMenu = async (label) => {
    await context(node('button[aria-pressed]', feedTitle), 'feed menu')
    await click('[role=menuitem]', label)
  }
  const reload = async () => {
    await cdp.send('Page.reload', { ignoreCache: true })
    cdp.close()
    cdp = await browserCaptureCdp()
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    })
  }
  const observe = async (after, predicate, label) =>
    wait(
      async () =>
        (await readBindingTrace(main))
          .filter((event) => event.seq > after && event.kind === 'deliver')
          .flatMap((event) => event.frame?.values ?? [])
          .find(
            (value) =>
              value.tag === 'Observation' &&
              value.token?.family === 'subscriptions' &&
              predicate(value.rows)
          ),
      label
    )
  const readCount = async (after, count) =>
    wait(
      async () =>
        (await readBindingTrace(main)).filter(
          (event) =>
            event.seq > after &&
            event.kind === 'send' &&
            event.frame?.procedure === 'Subscriptions.List'
        ).length >= count,
      'selected List from the visible document'
    )
  const directory = async () => {
    const displays = (await fs.readdir('/tmp/.X11-unix')).filter((name) => /^X[0-9]+$/.test(name))
    assert.equal(displays.length, 1, 'Expected the contained Xvfb display')
    const env = { ...process.env, DISPLAY: `:${displays[0].slice(1)}` }
    const x = (...args) => spawnSync('xdotool', args, { env, encoding: 'utf8', timeout: 5000 })
    const windows = () => {
      const result = x('search', '--onlyvisible', '--name', 'Open|Select|Choose')
      assert([0, 1].includes(result.status), result.stderr)
      return result.stdout.trim().split(/\s+/).filter(Boolean)
    }
    assert.deepEqual(windows(), [], 'Unexpected pre-existing native chooser')
    const saved = `[...${dialog}.querySelectorAll('input')].find(i=>i.readOnly)?.value`
    const before = await view(saved)
    await click('button', 'Browse', dialog)
    const [windowId] = await wait(() => {
      const ids = windows()
      return ids.length === 1 && ids
    }, 'contained native directory chooser')
    const cancelled = x('key', '--window', windowId, 'Escape')
    assert.equal(cancelled.status, 0, cancelled.stderr)
    await wait(() => windows().length === 0, 'directory chooser cancellation')
    assert.equal(await view(saved), before, 'Cancellation changed the directory')
    return true
  }

  try {
    feed = await startFeed()
    fixture.feedUrl = feed.url
    cdp = await browserCaptureCdp()
    assert((await view('location.href')).startsWith('vidbee://renderer/index.html'))
    installed = (await installBindingTrace(main)) === 1
    assert(installed, 'Expected a fresh recorder')
    const beforeBoot = await mark('first-boot')
    await reload()
    await readCount(beforeBoot, 1)
    await until(`Boolean(${node('button', 'Add URL')})`, 'Downloads home after reload')
    await startPollClock()
    const firstPage = await mark('first-page')
    await click('button', 'Subscribe')
    await readCount(firstPage, 2)
    const added = await mark('add')
    await click('button', 'Add subscription')
    await until(`${dialog}?.innerText.includes('Add subscription')`, 'Subscriptions page form')
    ui.pageDirectoryCancelled = await directory()
    await view(
      `(()=>{const form=${dialog};const i=form.querySelector('input[placeholder="https://www.instagram.com/username"]');const toggle=form.querySelector('[role=switch]');if(toggle?.getAttribute('aria-checked')==='true')toggle.click();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,${JSON.stringify(feed.url)});i.dispatchEvent(new Event('input',{bubbles:true}));return true})()`
    )
    await until(
      `${dialog}.querySelector('[role=switch]')?.getAttribute('aria-checked')==='false'`,
      'auto-download is off'
    )
    await click('button', 'Add', dialog)
    await noDialog()
    const created = await observe(
      added,
      (rows) => rows?.some((row) => row.items.some((item) => item.title === firstItem)),
      'native created item'
    )
    fixture.id = created.rows[0].id
    fixture.itemId = created.rows[0].items.find((item) => item.title === firstItem).id
    await showItem(firstItem)
    assert(
      feed.requests.some(
        (request) =>
          request.path === '/rpc-feed.xml' && request.method === 'GET' && request.completed
      )
    )
    const disabled = await mark('disable')
    await feedMenu('Disable')
    await context(node('button[aria-pressed]', feedTitle), 'disabled feed menu')
    await until(`Boolean(${node('[role=menuitem]', 'Enable')})`, 'disabled state')
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27
    })
    await wait(
      async () =>
        (await readBindingTrace(main)).some(
          (event) =>
            event.seq > disabled &&
            event.kind === 'send' &&
            event.frame?.procedure === 'Subscriptions.Refresh'
        ),
      'refresh scheduled by update'
    )
    const queued = await mark('queue')
    await context(article(firstItem), 'item queue menu')
    await click('[role=menuitem]', 'Add to download queue')
    await toast('Added to download queue')
    await observe(
      queued,
      (rows) =>
        rows?.some((row) =>
          row.items.some((item) => item.id === fixture.itemId && item.downloadId)
        ),
      'native linked item'
    )
    // The drop surface is the same production entry used by the frozen dialog oracle.
    await click('button', 'Home')
    await until(`Boolean(${node('button', 'Add URL')})`, 'Downloads page')
    await mark('home')
    fixture.firstPoll = await finishPollClock()
    await view(
      `(()=>{const data=new DataTransfer();data.setData('text/plain',${JSON.stringify(profileUrl)});window.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}));return true})()`
    )
    const profile = await mark('profile')
    await click('[role=dialog] button', 'Subscribe')
    await until(
      `[...${dialog}?.querySelectorAll('input')??[]].some(i=>i.value===${JSON.stringify(profileUrl)})`,
      'Downloads profile form'
    )
    ui.profileDirectoryCancelled = await directory()
    await wait(
      async () =>
        (await readBindingTrace(main)).some(
          (event) =>
            event.seq > profile &&
            event.kind === 'send' &&
            event.frame?.procedure === 'Subscriptions.Resolve' &&
            event.frame.subscription?.url === profileUrl
        ),
      'profile form Resolve'
    )
    await click('button', 'Cancel', dialog)
    const beforeReload = await mark('second-boot')
    await reload()
    await readCount(beforeReload, 1)
    await startPollClock()
    const secondPage = await mark('second-page')
    await click('button', 'Subscribe')
    await showItem(firstItem)
    await readCount(secondPage, 2)

    // Manual feed refresh is deduped for 30 seconds after the last good check.
    // Prove an actual new response and the resulting new item on the new owner.
    const last = feed.requests
      .filter((request) => request.path === '/rpc-feed.xml' && request.completed)
      .at(-1)
    await delay(Math.max(0, last.at + 31_000 - Date.now()))
    feed.revise()
    const requestOffset = feed.requests.length
    const refreshing = await mark('refresh')
    await feedMenu('Refresh')
    await wait(
      () =>
        feed.requests
          .slice(requestOffset)
          .some(
            (request) =>
              request.path === '/rpc-feed.xml' &&
              request.method === 'GET' &&
              request.revision === 2 &&
              request.completed
          ),
      'completed revision-two response'
    )
    await observe(
      refreshing,
      (rows) =>
        rows?.some(
          (row) => row.id === fixture.id && row.items.some((item) => item.title === nextItem)
        ),
      'native refreshed item'
    )
    await showItem(nextItem)
    await toast('Refresh started')
    const removing = await mark('remove')
    await feedMenu('Remove')
    await toast('Subscription removed')
    await observe(removing, (rows) => rows?.length === 0, 'native removal')
    await until(`!(${node('button[aria-pressed]', feedTitle)})`, 'feed removed from the page')
    await mark('done')
    fixture.secondPoll = await finishPollClock()
  } catch (error) {
    failure = String(error?.stack ?? error)
    if (cdp) {
      ui.failureView = await view('document.body?.innerText.slice(0,4000)').catch(() => undefined)
    }
  } finally {
    try {
      if (installed) {
        trace = await readBindingTrace(main)
      }
    } finally {
      try {
        if (installed) {
          removed = await removeBindingTrace(main)
        }
      } finally {
        cdp?.close()
        main.close()
        await feed?.close()
      }
    }
  }

  const failures = assessSubscriptionJourney(trace, fixture)
  const evidence = {
    stage,
    failure,
    failures,
    ui,
    fixture,
    requests: feed?.requests,
    observerRemoved: removed,
    trace
  }
  await fs.writeFile(
    path.join(runDir, 'packaged-subscriptions-rpc.json'),
    `${JSON.stringify(evidence, null, 2)}\n`
  )
  assert.equal(failure, undefined, `Visible subscription journey failed at ${stage}\n${failure}`)
  assert(removed, 'Passive recorder did not restore its patches')
  assert.deepEqual(failures, [], 'Packaged subscription RPC assessment failed')
  console.log(
    `Packaged subscription RPC journey passed; evidence ${path.join(runDir, 'packaged-subscriptions-rpc.json')}`
  )
}
