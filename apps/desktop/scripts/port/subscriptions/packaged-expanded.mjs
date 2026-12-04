import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { writeFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { browserCaptureCdp } from '../golden/browser-capture-cdp.mjs'
import { nativeExternalHost } from './native-cdp.mjs'
import {
  assertPackagedInputsReadOnly,
  comparePackaged,
  verifyPackagedInputs
} from './packaged-fixtures.mjs'
import { assertPackagedContainment } from './packaged-observe.mjs'
export async function observeExpandedPackage(runDir) {
  assertPackagedContainment()
  const fixtureDirectory = fileURLToPath(new URL('./', import.meta.url))
  assertPackagedInputsReadOnly(fixtureDirectory)
  verifyPackagedInputs(fixtureDirectory)
  const requests = [],
    held = new Map(),
    rows = []
  let revision = 1
  const server = http.createServer((req, res) => {
    const row = { path: req.url, completed: false }
    requests.push(row)
    if (req.url === '/external/3') {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(
        '<html><head><title>Subscription link fixture</title><link rel="icon" href="data:,"></head><body>subscription-link-success</body></html>'
      )
      row.completed = true
      return
    }
    const finish = () => {
      res.writeHead(200, { 'Content-Type': 'application/rss+xml' })
      res.end(
        `<rss version="2.0"><channel><title>Flow</title><link>https://fixture.invalid</link><description>Flow</description><item><guid>flow-${revision}</guid><title>Flow item ${revision}</title><link>${base}/external/${revision}</link></item></channel></rss>`
      )
      row.completed = true
    }
    if (req.url.startsWith('/held')) {
      held.set(req.url, finish)
    } else {
      finish()
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const native = await nativeExternalHost(runDir)
  let cdp = await browserCaptureCdp()
  const evaluate = async (expression) => {
    const r = await cdp.evaluate(expression)
    assert(!r.exceptionDetails, JSON.stringify(r.exceptionDetails))
    return r.result.value
  }
  const invoke = (name, ...args) =>
    evaluate(
      `window.electron.ipcRenderer.invoke(${JSON.stringify(`subscriptions.${name}`)},...${JSON.stringify(args)})`
    )
  const wait = async (read, predicate, label) => {
    for (let i = 0; i < 400; i++) {
      const value = await read()
      if (predicate(value)) {
        return value
      }
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error(`Packaged deadline: ${label}`)
  }
  const base = `http://127.0.0.1:${server.address().port}`
  try {
    const made = await invoke('create', {
      url: `${base}/flow`,
      autoDownload: false,
      enabled: false
    })
    const get = async (id) => (await invoke('list')).find((x) => x.id === id)
    const initial = await wait(
      () => get(made.id),
      (s) => s?.items.length === 1 && s.status === 'up-to-date',
      'initial completed policy'
    )
    rows.push({
      case: 'initial',
      items: initial.items.map((x) => ({ id: x.id, title: x.title, queued: x.addedToQueue })),
      completed: requests.filter((x) => x.completed).length
    })
    const updated = await invoke('update', made.id, {
      enabled: true,
      downloadQuality: 'future-quality',
      downloadContainer: 'future-container',
      namingTemplate: 'saved'
    })
    rows.push({
      case: 'edit-and-reread',
      quality: updated.downloadQuality,
      container: updated.downloadContainer,
      naming: (await get(made.id)).namingTemplate
    })
    revision = 2
    await invoke('refresh')
    const all = await wait(
      () => get(made.id),
      (s) => s?.items.some((i) => i.id === 'flow-2') && s.status === 'up-to-date',
      'all forced completed response and persistence'
    )
    rows.push({
      case: 'all-refresh',
      items: all.items.map((x) => x.id),
      completed: requests.filter((x) => x.completed).length
    })
    // The old scheduler deliberately drops same-ID manual calls for thirty seconds.
    await new Promise((r) => setTimeout(r, 31_000))
    revision = 3
    await invoke('refresh', made.id)
    const feed = await wait(
      () => get(made.id),
      (s) => s?.items.some((i) => i.id === 'flow-3') && s.status === 'up-to-date',
      'feed completed response and persistence'
    )
    rows.push({
      case: 'feed-refresh',
      items: feed.items.map((x) => x.id),
      completed: requests.filter((x) => x.completed).length
    })
    await invoke('update', made.id, { enabled: false })
    const before = requests.length
    await invoke('refresh')
    await new Promise((r) => setTimeout(r, 200))
    rows.push({
      case: 'disabled-all-skip',
      extraRequests: requests.length - before,
      enabled: (await get(made.id)).enabled
    })
    await evaluate('location.hash="#/subscriptions"')
    await wait(
      () => evaluate('document.body.innerText'),
      (s) => s.includes('Flow'),
      'route'
    )
    const edit = await evaluate(
      `(()=>{const button=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Flow');if(!button)return false;button.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:100,clientY:100}));return true})()`
    )
    assert(edit, 'Packaged subscription selector missing')
    await wait(
      () =>
        evaluate(
          `(()=>{const edit=[...document.querySelectorAll('[role="menuitem"]')].find(x=>/^Edit/.test(x.textContent.trim()));if(!edit)return false;edit.click();return true})()`
        ),
      Boolean,
      'edit menu'
    )
    await wait(
      () => evaluate(`document.querySelector('[role="dialog"]')?.textContent??''`),
      (x) => /Edit/.test(x),
      'edit form'
    )
    rows.push({
      case: 'edit-dialog',
      retained: await evaluate(
        `(()=>{const d=document.querySelector('[role="dialog"]');return {open:!!d,quality:d.textContent.includes('future-quality'),container:d.textContent.includes('future-container'),saved:[...d.querySelectorAll('input')].some(x=>x.value==='saved')}})()`
      )
    })
    await evaluate(
      `(()=>{const d=document.querySelector('[role="dialog"]');[...d.querySelectorAll('button')].find(x=>/^Save/.test(x.textContent.trim()))?.click()})()`
    )
    await wait(
      () => evaluate(`!document.querySelector('[role="dialog"]')`),
      Boolean,
      'edit save closes'
    )
    await evaluate(
      `(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='Flow');b.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:100,clientY:100}))})()`
    )
    await wait(
      () =>
        evaluate(
          `(()=>{const x=[...document.querySelectorAll('[role="menuitem"]')].find(x=>/^Edit/.test(x.textContent.trim()));if(!x)return false;x.click();return true})()`
        ),
      Boolean,
      'reopen edit'
    )
    await wait(() => evaluate(`!!document.querySelector('[role="dialog"]')`), Boolean, 'reopened')
    rows.push({
      case: 'reopened-dialog',
      quality: (await get(made.id)).downloadQuality,
      container: (await get(made.id)).downloadContainer,
      saved: await evaluate(
        `[...document.querySelector('[role="dialog"]').querySelectorAll('input')].some(x=>x.value==='saved')`
      )
    })
    await evaluate(
      `document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true}))`
    )
    await wait(
      () => evaluate(`!document.querySelector('[role="dialog"]')`),
      Boolean,
      'edit dialog retired'
    )
    await wait(
      () =>
        evaluate(
          `!![...document.querySelectorAll('article')].find(x=>x.textContent.includes('Flow item 3'))`
        ),
      Boolean,
      'flow item rendered'
    )
    await evaluate(
      `(()=>{const article=[...document.querySelectorAll('article')].find(x=>x.textContent.includes('Flow item 3'));article.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:100,clientY:100}))})()`
    )
    await wait(
      () =>
        evaluate(
          `(()=>{const item=[...document.querySelectorAll('[role="menuitem"]')].find(x=>/Copy URL/.test(x.textContent));if(!item)return false;item.click();return true})()`
        ),
      Boolean,
      'copy item menu'
    )
    // The private X server belongs to this launcher. Never address a host display.
    const displays = fs.readdirSync('/tmp/.X11-unix').filter((x) => /^X[0-9]+$/.test(x))
    assert.equal(displays.length, 1)
    const xenv = { ...process.env, DISPLAY: `:${displays[0].slice(1)}` }
    const xrun = (...args) =>
      spawnSync('xdotool', args, { env: xenv, encoding: 'utf8', timeout: 5000 })
    const nativeWindows = () => {
      const ids = xrun('search', '--onlyvisible', '--name', '.*')
        .stdout.trim()
        .split(/\s+/)
        .filter(Boolean)
      return ids
        .map((id) => ({ id, title: xrun('getwindowname', id).stdout.trim() }))
        .filter((x) => /Open|Select|Choose/.test(x.title))
    }
    const copied = spawnSync('xclip', ['-selection', 'clipboard', '-o'], {
      env: xenv,
      encoding: 'utf8',
      timeout: 5000
    })
    assert.equal(copied.status, 0, copied.stderr)
    assert.equal(copied.stdout, `${base}/external/3`)
    rows.push({ case: 'real-x11-clipboard', text: copied.stdout.replace(base, '<fixture-origin>') })
    await wait(
      () => evaluate(`!document.querySelector('[role="menu"]')`),
      Boolean,
      'copy menu portal retired'
    )
    await evaluate(
      `(()=>{const article=[...document.querySelectorAll('article')].find(x=>x.textContent.includes('Flow item 3'));article.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:100,clientY:100}))})()`
    )
    await wait(
      () =>
        evaluate(
          `(()=>{const item=[...document.querySelectorAll('[role="menu"][data-state="open"] [role="menuitem"]')].find(x=>/Open in browser/.test(x.textContent));if(!item)return false;item.click();return true})()`
        ),
      Boolean,
      'open item menu'
    )
    await wait(
      () => native.calls(),
      (calls) => calls.length === 1,
      'compiled item external-open call'
    )
    rows.push({
      case: 'external-link-dispatch',
      ownedMain: true,
      calls: (await native.calls()).map((args) =>
        args.map((arg) => (typeof arg === 'string' ? arg.replace(base, '<fixture-origin>') : arg))
      )
    })
    const linked = (await invoke('list')).flatMap((sub) =>
      sub.items.filter((i) => i.downloadId).map((i) => ({ item: i.id, id: i.downloadId }))
    )
    const history = []
    for (const link of linked) {
      const result = await evaluate(
        `window.electron.ipcRenderer.invoke('history.getHistoryById',${JSON.stringify(link.id)})`
      )
      history.push({ item: link.item, status: result?.status ?? null })
    }
    rows.push({ case: 'attached-history-status', history })
    const cancelDirectory = async (label) => {
      const before = await evaluate(
        `(()=>{const d=[...document.querySelectorAll('[role="dialog"]')].at(-1);return [...d.querySelectorAll('input')].find(i=>i.readOnly)?.value})()`
      )
      const clicked = await evaluate(
        `(()=>{const d=[...document.querySelectorAll('[role="dialog"]')].at(-1);const b=[...d.querySelectorAll('button')].find(x=>x.textContent.trim()==='Browse');b?.click();return !!b})()`
      )
      assert(clicked, 'Actual form Browse missing')
      const windows = await wait(
        async () => nativeWindows(),
        (x) => x.length === 1,
        'native directory window'
      )
      xrun('key', '--window', windows[0].id, 'Escape')
      await wait(
        async () => nativeWindows(),
        (x) => x.length === 0,
        'native dialog cancellation'
      )
      const after = await evaluate(
        `(()=>{const d=[...document.querySelectorAll('[role="dialog"]')].at(-1);return [...d.querySelectorAll('input')].find(i=>i.readOnly)?.value})()`
      )
      rows.push({
        case: 'native-directory-cancel',
        parent: label,
        title: windows[0].title,
        unchanged: before === after
      })
    }
    await evaluate(
      `(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='Add subscription');b?.click();return !!b})()`
    )
    await wait(
      () => evaluate(`!!document.querySelector('[role="dialog"]')`),
      Boolean,
      'page add mount'
    )
    rows.push({ case: 'page-add-mount', open: true })
    await evaluate(
      `document.querySelector('[role="dialog"] button[title="Open RSSHub Documentation"]').click()`
    )
    await wait(
      () => native.calls(),
      (calls) => calls.length === 2,
      'compiled wrapper documentation call'
    )
    rows.push({ case: 'documentation-dispatch', calls: (await native.calls()).slice(1) })
    await cancelDirectory('page')
    await evaluate(
      `document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true}))`
    )
    await evaluate('location.hash="#/"')
    await wait(
      () =>
        evaluate(
          `!![...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='Add URL')`
        ),
      Boolean,
      'home download parent'
    )
    await evaluate(
      `(()=>{const data=new DataTransfer();data.setData('text/plain','https://www.tiktok.com/@fixture');window.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}));return true})()`
    )
    await wait(
      () =>
        evaluate(
          `(()=>{const button=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='Subscribe');if(!button)return false;button.click();return true})()`
        ),
      Boolean,
      'profile subscribe parent'
    )
    await wait(
      () =>
        evaluate(
          `!!document.querySelector('[role="dialog"] input[value="https://www.tiktok.com/@fixture"]')`
        ),
      Boolean,
      'download subscription mount'
    )
    rows.push({
      case: 'download-profile-mount',
      url: await evaluate(
        `document.querySelector('[role="dialog"] input[value="https://www.tiktok.com/@fixture"]').value`
      )
    })
    await cancelDirectory('download')
    const profile = await invoke('create', {
      url: 'https://www.tiktok.com/@fixture',
      categories: ['posts'],
      enabled: false,
      autoDownload: false
    })
    const profileAck = await invoke('refresh', profile.id)
    const profileResult = await wait(
      () => get(profile.id),
      (s) => s?.lastCheckedAt && s.status !== 'checking',
      'offline profile terminal policy'
    )
    rows.push({
      case: 'offline-profile-refresh',
      sourceKind: profileResult.sourceKind,
      platform: profileResult.platform,
      status: profileResult.status,
      hasError: !!profileResult.lastError,
      items: profileResult.items.length,
      ackUndefined: profileAck === undefined
    })
    await writeFile(
      path.join(runDir, 'profile-refresh-raw.json'),
      `${JSON.stringify(profileResult, null, 2)}\n`
    )
    await invoke('remove', profile.id)
    await evaluate('location.reload();true')
    cdp.close()
    cdp = await browserCaptureCdp()
    await wait(() => evaluate('!!window.electron?.ipcRenderer'), Boolean, 'close profile dialogs')
    const removed = await invoke('create', {
      url: `${base}/held-remove`,
      enabled: false,
      autoDownload: false
    })
    await wait(async () => held.has('/held-remove'), Boolean, 'held remove response acquired')
    const ack = await invoke('remove', removed.id)
    rows.push({
      case: 'remove-during-held',
      ack,
      completedBeforeRelease: requests.find((x) => x.path === '/held-remove').completed
    })
    held.get('/held-remove')()
    await wait(async () => !(await get(removed.id)), Boolean, 'removed remains absent')
    const reload = await invoke('create', {
      url: `${base}/held-reload`,
      enabled: false,
      autoDownload: false
    })
    await wait(async () => held.has('/held-reload'), Boolean, 'held reload response acquired')
    await evaluate('location.reload();true')
    cdp.close()
    cdp = await browserCaptureCdp()
    await wait(() => evaluate('!!window.electron?.ipcRenderer'), Boolean, 'renderer recreated')
    held.get('/held-reload')()
    const reloaded = await wait(
      () => get(reload.id),
      (s) => s?.items.length === 1 && s.status === 'up-to-date',
      'reload held work completes policy'
    )
    rows.push({
      case: 'reload-during-held',
      items: reloaded.items.map((x) => x.id),
      completed: requests.find((x) => x.path === '/held-reload').completed
    })
    await invoke('remove', made.id)
    await invoke('remove', reload.id)
    const observation = { rows, requests }
    await writeFile(
      path.join(runDir, 'packaged-expanded-observation.json'),
      `${JSON.stringify(observation, null, 2)}\n`
    )
    comparePackaged(fixtureDirectory, 'packaged-expanded.expected.json', observation)
    console.log(
      'Expanded packaged subscriptions: edit/reopen, toggles, new feed/all responses, held removal/reload PASS'
    )
  } catch (error) {
    await writeFile(
      path.join(runDir, 'packaged-expanded-failure.json'),
      JSON.stringify({ rows, requests, body: await evaluate('document.body.innerText') }, null, 2)
    )
    throw error
  } finally {
    await native.close()
    cdp.close()
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
}
