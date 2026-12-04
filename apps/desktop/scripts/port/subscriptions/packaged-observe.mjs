import assert from 'node:assert/strict'
import fs from 'node:fs'
import { writeFile } from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { browserCaptureCdp } from '../golden/browser-capture-cdp.mjs'
import {
  assertPackagedInputsReadOnly,
  comparePackaged,
  verifyPackagedInputs
} from './packaged-fixtures.mjs'
export function assertPackagedContainment() {
  assert(
    process.env.VIDBEE_SUBSCRIPTIONS_HOST_NAMESPACES,
    'Packaged observer requires admitted namespace metadata'
  )
  const hostNamespaces = JSON.parse(process.env.VIDBEE_SUBSCRIPTIONS_HOST_NAMESPACES)
  for (const name of ['pid', 'net', 'mnt']) {
    assert(
      typeof hostNamespaces[name] === 'string' &&
        fs.readlinkSync(`/proc/self/ns/${name}`) !== hostNamespaces[name],
      `Packaged observer refuses host namespace: ${name}`
    )
  }
  assert(
    Object.keys(os.networkInterfaces()).every((name) => name === 'lo'),
    'Package observer requires private loopback'
  )
}
export async function observePackage(runDir) {
  assertPackagedContainment()
  const fixtureDirectory = fileURLToPath(new URL('./', import.meta.url))
  assertPackagedInputsReadOnly(fixtureDirectory)
  verifyPackagedInputs(fixtureDirectory)
  const requests = []
  const server = http.createServer((req, res) => {
    requests.push(req.url)
    res.writeHead(200, { 'Content-Type': 'application/rss+xml' })
    res.end(
      '<rss version="2.0"><channel><title>Characterization</title><link>https://fixture.invalid</link><description>Fixture</description><item><guid>char-item</guid><title>Observed item</title><link>https://fixture.invalid/item</link><pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate></item></channel></rss>'
    )
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const cdp = await browserCaptureCdp()
  const evaluate = async (expression) => {
    const x = await cdp.evaluate(expression)
    assert(!x.exceptionDetails, JSON.stringify(x.exceptionDetails))
    return x.result.value
  }
  try {
    const url = `http://127.0.0.1:${server.address().port}/characterization.xml`
    assert((await evaluate('location.href')).startsWith('vidbee://renderer/index.html'))
    const result = await evaluate(`(async()=>{
      const invoke=(name,...args)=>window.electron.ipcRenderer.invoke('subscriptions.'+name,...args)
      const events=[];const listener=window.api.on('subscriptions:updated',list=>events.push(list.filter(s=>s.feedUrl===${JSON.stringify(url)}).map(s=>({title:s.title,status:s.status,items:s.items.map(i=>({id:i.id,title:i.title,downloadId:i.downloadId}))}))))
      const resolved=await invoke('resolve',${JSON.stringify(url)})
      const created=await invoke('create',{url:${JSON.stringify(url)},enabled:false,autoDownload:false,checkIntervalMs:-0})
      let loaded
      for(let i=0;i<200;i++){loaded=(await invoke('list')).find(s=>s.id===created.id);if(loaded?.items.length)break;await new Promise(r=>setTimeout(r,25))}
      const updated=await invoke('update',created.id,{downloadDirectory:null,downloadQuality:'retained-quality',namingTemplate:''})
      const reread=(await invoke('list')).find(s=>s.id===created.id)
      const missing=await invoke('update','characterization-missing',{})
      const queueMissing=await invoke('queueItem',created.id,'absent')
      const refreshed=await invoke('refresh',created.id)
      const removed=await invoke('remove',created.id)
      const gone=!(await invoke('list')).some(s=>s.id===created.id)
      window.api.removeListener('subscriptions:updated',listener)
      return {resolved:{platform:resolved.platform,sourceKind:resolved.sourceKind},created:{enabled:created.enabled,autoDownload:created.autoDownload,negativeZero:Object.is(created.checkIntervalMs,-0),items:created.items.length},loaded:{title:loaded.title,items:loaded.items.map(i=>({id:i.id,title:i.title,addedToQueue:i.addedToQueue,hasDownloadId:Object.hasOwn(i,'downloadId')}))},updated:{directory:updated.downloadDirectory,quality:updated.downloadQuality,keys:Object.keys(updated),itemKeys:Object.keys(updated.items[0])},reread:{hasDirectory:Object.hasOwn(reread,'downloadDirectory'),quality:reread.downloadQuality},missingUndefined:missing===undefined,queueMissing,refreshUndefined:refreshed===undefined,removed,gone,events}
    })()`)
    assert.equal(result.created.enabled, false)
    assert.equal(result.created.autoDownload, false)
    assert.equal(
      result.loaded.items.length,
      1,
      'Disabled create must still complete an initial fetch'
    )
    assert.equal(
      requests.length,
      1,
      'A completed new feed response is required; later refresh is deduped'
    )
    assert.equal(result.updated.directory, null)
    assert.equal(result.updated.quality, 'retained-quality')
    assert(result.missingUndefined && result.refreshUndefined && result.removed && result.gone)
    assert.equal(result.queueMissing, false)
    const normalized = structuredClone(result)
    for (const event of normalized.events) {
      for (const row of event) {
        if (row.title === url) {
          row.title = '<fixture-feed>'
        }
      }
    }
    comparePackaged(fixtureDirectory, 'packaged.expected.json', { result: normalized, requests })
    await writeFile(
      path.join(runDir, 'packaged-subscriptions-observation.json'),
      `${JSON.stringify({ result, requests }, null, 2)}\n`
    )
    console.log(
      'Additional packaged subscriptions: seven invokes, completed disabled-create feed, populated null-directory update, missing/queue/remove PASS'
    )
  } finally {
    cdp.close()
    await new Promise((resolve) => server.close(resolve))
  }
}
