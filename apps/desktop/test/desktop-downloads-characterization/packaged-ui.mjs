import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { mainInspector } from '../../../../scripts/desktop-foundation/inspector.mjs'
export async function packagedUi(owned, cdp) {
  const main = await mainInspector(owned),
    labels = JSON.parse(
      await fs.readFile(
        new URL('../../../../packages/i18n/src/locales/en.json', import.meta.url),
        'utf8'
      )
    ),
    trace = []
  const view = async (expression) => {
    const result = await cdp.evaluate(expression)
    assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const run = async (expression) => {
    const result = await main.evaluate(expression)
    assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const click = async (label) => {
    assert(
      await view(
        `(()=>{const button=[...document.querySelectorAll('button')].find(n=>n.textContent.trim()===${JSON.stringify(label)});if(!button)return false;button.click();return true})()`
      ),
      `Missing real UI control ${label}`
    )
    await delay(250)
  }
  const snapshot = () =>
    view(
      `({text:document.body.innerText,dialogs:[...document.querySelectorAll('[role="dialog"]')].map(n=>n.innerText),inputs:[...document.querySelectorAll('input,textarea')].map(n=>({tag:n.tagName,placeholder:n.placeholder,value:n.value})),buttons:[...document.querySelectorAll('button')].map(n=>({text:n.textContent.trim(),disabled:n.disabled}))})`
    )
  try {
    await run(
      `(()=>{const ipc=process.mainModule.require('electron').ipcMain;globalThis.__downloadsUi={ipc,original:new Map(),requests:[]};for(const name of ['download.getVideoInfoWithCommand','download.startDownload','download.getPlaylistInfo','download.startPlaylistDownload']){__downloadsUi.original.set(name,ipc._invokeHandlers.get(name));ipc.removeHandler(name);ipc.handle(name,(_event,...args)=>{__downloadsUi.requests.push([name,args]);if(name==='download.startDownload')return false;if(name==='download.getPlaylistInfo')return {id:'playlist',title:'Synthetic playlist',url:'https://www.youtube.com/playlist?list=synthetic',entryCount:2,entries:[{id:'one',title:'First entry',url:'https://www.youtube.com/watch?v=one',index:1},{id:'two',title:'Second entry',url:'https://www.youtube.com/watch?v=two',index:2}]};if(name==='download.startPlaylistDownload')return {totalCount:0,entries:[]};return {info:{id:'fixture',title:'Synthetic video',webpage_url:'https://www.youtube.com/watch?v=synthetic',formats:[{format_id:'137',ext:'mp4',vcodec:'avc1',acodec:'none',height:1080}]},ytDlpCommand:'synthetic metadata'}})}return true})()`
    )
    await view(
      `(()=>{globalThis.__downloadsClock={now:Date.now,random:Math.random,setTimeout:window.setTimeout,clearTimeout:window.clearTimeout,timers:new Map(),serial:0};window.setTimeout=(callback,ms,...args)=>{if(typeof callback==='function'&&callback.toString().includes('onAutoClose')){const id=--__downloadsClock.serial;__downloadsClock.timers.set(id,()=>callback(...args));return id}return __downloadsClock.setTimeout.call(window,callback,ms,...args)};window.clearTimeout=id=>{if(id<0){__downloadsClock.timers.delete(id);return}__downloadsClock.clearTimeout.call(window,id)};Date.now=()=>1000;Math.random=()=>0.123456;location.hash='/';return true})()`
    )
    await delay(300)
    trace.push(['home', await snapshot()])
    await click(labels.download.pasteUrlButton)
    assert(
      await view(
        `(()=>{const n=document.querySelector('textarea');if(!n)return false;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(n,'https://www.youtube.com/watch?v=synthetic');n.dispatchEvent(new Event('input',{bubbles:true}));return true})()`
      )
    )
    await delay(200)
    trace.push(['input', await snapshot()])
    await click(labels.download.fetch)
    await delay(500)
    trace.push(['metadata', await snapshot()])

    await click(labels.download.pasteUrlButton)
    assert(
      await view(
        `(()=>{const toggle=document.querySelector('[data-testid="add-url-one-click"]');if(!toggle)return false;toggle.click();return true})()`
      )
    )
    await delay(400)
    assert(
      await view(
        `(()=>{const n=document.querySelector('textarea');if(!n)return false;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(n,'https://www.youtube.com/watch?v=synthetic');n.dispatchEvent(new Event('input',{bubbles:true}));return true})()`
      )
    )
    await delay(200)
    await click(labels.download.fetch)
    await delay(500)
    trace.push(['metadata-dialog', await snapshot()])
    assert(
      (await snapshot()).text.includes('Synthetic video'),
      'Real metadata dialog must show the response title'
    )
    await click(labels.download.downloadVideo)
    await delay(300)
    trace.push(['false-single-start', await snapshot()])

    assert(
      await view(
        '(()=>{const first=__downloadsClock.timers.entries().next().value;if(!first)return false;__downloadsClock.timers.delete(first[0]);first[1]();return true})()'
      ),
      'Real toast expiration callback must be acquired'
    )
    await delay(350)
    await click('Close')
    await click(labels.download.pasteUrlButton)
    assert(
      await view(
        `(()=>{const n=document.querySelector('textarea');if(!n)return false;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(n,'https://www.youtube.com/playlist?list=synthetic');n.dispatchEvent(new Event('input',{bubbles:true}));return true})()`
      )
    )
    await delay(200)
    await click(labels.download.fetch)
    await delay(500)
    trace.push(['playlist-preview', await snapshot()])
    assert(
      (await snapshot()).text.includes('Synthetic playlist'),
      'Real playlist controls must show title'
    )
    await click(labels.playlist.downloadCurrentRange)
    await delay(300)
    trace.push(['playlist-zero-result', await snapshot()])
    return { trace, requests: await run('__downloadsUi.requests') }
  } finally {
    await run(
      '(()=>{if(!globalThis.__downloadsUi)return;for(const [name,handler]of __downloadsUi.original){__downloadsUi.ipc.removeHandler(name);if(handler)__downloadsUi.ipc.handle(name,handler)}delete globalThis.__downloadsUi;return true})()'
    )
    await view(
      '(()=>{if(globalThis.__downloadsClock){window.setTimeout=__downloadsClock.setTimeout;window.clearTimeout=__downloadsClock.clearTimeout;for(const expire of __downloadsClock.timers.values())expire();Date.now=__downloadsClock.now;Math.random=__downloadsClock.random;delete globalThis.__downloadsClock}return true})()'
    )
    main.close()
  }
}
