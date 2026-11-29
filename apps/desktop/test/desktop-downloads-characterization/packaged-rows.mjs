import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { mainInspector } from '../../../../scripts/desktop-foundation/inspector.mjs'
export async function packagedRows(owned, cdp) {
  const main = await mainInspector(owned),
    labels = JSON.parse(
      await fs.readFile(
        new URL('../../../../packages/i18n/src/locales/en.json', import.meta.url),
        'utf8'
      )
    ),
    trace = []
  const view = async (expression) => {
    const r = await cdp.evaluate(expression)
    assert(!r.exceptionDetails, JSON.stringify(r.exceptionDetails))
    return r.result.value
  }
  const run = async (expression) => {
    const r = await main.evaluate(expression)
    assert(!r.exceptionDetails, JSON.stringify(r.exceptionDetails))
    return r.result.value
  }
  const snapshot = () =>
    view(
      `({rows:[...document.querySelectorAll('[data-download-id]')].map(n=>({id:n.getAttribute('data-download-id'),text:n.innerText,selected:n.getAttribute('aria-pressed'),checkboxes:[...n.querySelectorAll('[role="checkbox"]')].map(c=>c.getAttribute('aria-checked')),buttons:[...n.querySelectorAll('button')].map(b=>({label:b.getAttribute('aria-label'),disabled:b.disabled}))}))})`
    )
  const emit = async (channel, data) => {
    await run(
      `(()=>{for(const w of process.mainModule.require('electron').BrowserWindow.getAllWindows())if(!w.isDestroyed())w.webContents.send(${JSON.stringify(channel)},${JSON.stringify(data)});return true})()`
    )
    await delay(300)
  }
  const click = async (label) => {
    assert(
      await view(
        `(()=>{const row=document.querySelector('[data-download-id="fixture-one"]');const button=[...row.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===${JSON.stringify(label)});if(!button)return false;button.click();return true})()`
      ),
      `Missing row control ${label}`
    )
    await delay(200)
  }
  try {
    await view(
      `(()=>{const button=[...document.querySelectorAll('[role="dialog"] button')].find(b=>b.textContent.trim()==='Close');button?.click();globalThis.__rowsDate=Date;globalThis.Date=class extends Date{constructor(...args){super(...(args.length?args:[1000]))}static now(){return 1000}};return true})()`
    )
    await delay(200)
    await run(
      `(()=>{const ipc=process.mainModule.require('electron').ipcMain;globalThis.__downloadsRows={ipc,original:new Map(),requests:[]};for(const name of ['download.cancelDownload','download.pauseDownload','download.resumeDownload','history.getHistoryById']){const original=ipc._invokeHandlers.get(name);if(!original)throw Error('Missing native row handler');__downloadsRows.original.set(name,original);ipc.removeHandler(name);ipc.handle(name,async(event,...args)=>{__downloadsRows.requests.push([name,args]);const value=name==='history.getHistoryById' && args[0]?.startsWith('history-')?{id:args[0],url:'https://fixture.invalid/'+args[0],title:'Fixture '+args[0],type:'video',status:'completed',createdAt:1000,downloadedAt:1000,downloadPath:${JSON.stringify(owned.run)},filePath:${JSON.stringify(`${owned.run}/synthetic.mp4`)},duration:2}:await original(event,...args);__downloadsRows.requests.push(['result',value]);return value})}return true})()`
    )
    await run(
      `(()=>{for(const window of process.mainModule.require('electron').BrowserWindow.getAllWindows()){window.setBounds({x:0,y:0,width:1280,height:900});window.show();window.webContents.setBackgroundThrottling(false)}return true})()`
    )
    await delay(500)
    for (const [id, title] of [
      ['fixture-one', 'Fixture row one'],
      ['fixture-two', 'Fixture row two']
    ]) {
      await emit('download:queued', {
        id,
        title,
        url: `https://fixture.invalid/${id}`,
        type: 'video',
        status: 'downloading',
        createdAt: 1000,
        progress: { percent: 25 }
      })
    }
    trace.push(['rows', await snapshot()])
    assert.equal(
      (await snapshot()).rows.length,
      2,
      JSON.stringify(
        await view('({text:document.body.innerText,html:document.body.innerHTML.slice(-3000)})')
      )
    )

    await click(labels.download.pause)
    trace.push(['false-pause', await snapshot()])
    await emit('download:updated', {
      id: 'fixture-one',
      updates: { status: 'pending', internalStatus: 'paused' }
    })
    await click(labels.download.resume)
    trace.push(['false-resume', await snapshot()])
    await emit('download:updated', {
      id: 'fixture-one',
      updates: { status: 'downloading', internalStatus: 'running' }
    })
    await click(labels.download.cancel)
    trace.push(['false-cancel-retains-row', await snapshot()])
    assert.equal(
      (await snapshot()).rows.length,
      2,
      JSON.stringify(
        await view('({text:document.body.innerText,html:document.body.innerHTML.slice(-3000)})')
      )
    )
    await emit('download:cancelled', 'fixture-one')
    trace.push(['cancel-event-removes-row', await snapshot()])
    await emit('download:updated', { id: 'fixture-two', updates: { status: 'completed' } })
    trace.push(['terminal-row', await snapshot()])
    await emit('download:removed', 'fixture-two')
    for (const id of ['history-one', 'history-two']) {
      await emit('download:queued', {
        id,
        title: `Fixture ${id}`,
        url: `https://fixture.invalid/${id}`,
        type: 'video',
        status: 'downloading',
        createdAt: 1000
      })
      await emit('download:updated', { id, updates: { status: 'completed' } })
    }
    trace.push(['history-rows', await snapshot()])
    assert(
      await view(
        `(()=>{const boxes=[...document.querySelectorAll('[data-download-id] [role="checkbox"]')];if(boxes.length!==2)return false;boxes[0].click();boxes[1].dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:true}));return true})()`
      )
    )
    await delay(200)
    trace.push(['selection', await snapshot()])
    return { trace, requests: await run('__downloadsRows.requests') }
  } finally {
    await run(
      '(()=>{if(globalThis.__downloadsRows){for(const [name,handler]of __downloadsRows.original){__downloadsRows.ipc.removeHandler(name);__downloadsRows.ipc.handle(name,handler)}delete globalThis.__downloadsRows}return true})()'
    )
    await view(
      '(()=>{if(globalThis.__rowsDate){globalThis.Date=__rowsDate;delete globalThis.__rowsDate}return true})()'
    )
    main.close()
  }
}
