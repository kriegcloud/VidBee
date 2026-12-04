import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { mainInspector } from '../../../../scripts/desktop-foundation/inspector.mjs'
import { installSeams, removeSeams } from './packaged-seams.mjs'

async function harness(owned, cdp) {
  const main = await mainInspector(owned),
    labels = JSON.parse(
      await fs.readFile(
        new URL('../../../../packages/i18n/src/locales/en.json', import.meta.url),
        'utf8'
      )
    )
  const mainRun = async (expression) => {
    const r = await main.evaluate(expression)
    assert(!r.exceptionDetails, JSON.stringify(r.exceptionDetails))
    return r.result.value
  }
  const view = async (expression) => {
    const r = await cdp.evaluate(expression)
    assert(!r.exceptionDetails, JSON.stringify(r.exceptionDetails))
    return r.result.value
  }
  const until = async (label, read) => {
    const deadline = Date.now() + 8000
    while (Date.now() < deadline) {
      const value = await read()
      if (value) {
        return value
      }
      await delay(25)
    }
    assert.fail(
      `Bounded condition not reached: ${label} ${JSON.stringify(await view(`({text:document.body.innerText,radios:[...document.querySelectorAll('[role="radio"]')].map(n=>({id:n.id,checked:n.getAttribute('aria-checked')}))})`))}`
    )
  }
  const clickElement = async (label, expression) => {
    let previous
    const target = await until(label, async () => {
      const next = await view(
        `(()=>{const b=${expression};if(!b||b.disabled)return null;b.scrollIntoView({block:'nearest'});const r=b.getBoundingClientRect();return r.width&&r.height?{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2),url:location.href}:null})()`
      )
      const stable = next && previous && next.x === previous.x && next.y === previous.y
      previous = next
      return stable ? next : null
    })
    await mainRun(
      `(()=>{const w=process.mainModule.require('electron').BrowserWindow.getAllWindows().find(w=>w.webContents.getURL()===${JSON.stringify(target.url)});if(!w)throw Error('Owned input window missing');w.focus();w.webContents.focus();for(const type of ['mouseMove','mouseDown','mouseUp'])w.webContents.sendInputEvent({type,x:${target.x},y:${target.y},button:'left',clickCount:1});return true})()`
    )
  }
  const click = async (label, scope = 'document') =>
    clickElement(
      `button ${label}`,
      `[...${scope}.querySelectorAll('button')].find(n=>(n.textContent.trim()===${JSON.stringify(label)}||n.textContent.trim()===${JSON.stringify(label + label)})||n.getAttribute('aria-label')===${JSON.stringify(label)})`
    )

  return { main, mainRun, view, until, click, clickElement, labels }
}
// The native executor fake replaces `run` on the legacy ExecutorRouter, the executor both
// builds hand to the queue's TaskExecutor adapter (base: the legacy queue constructor;
// candidate: the router acquired by the desktop queue host). Events enter through the
// legacy callbacks that adapter supplies, so no queue Effect context is needed.
export async function packagedNativeControls(owned, cdp) {
  const h = await harness(owned, cdp),
    { mainRun: run, view, until } = h
  try {
    await run(
      `(()=>{const req=process.mainModule.require,fs=req('node:fs'),dir=process.resourcesPath+'/app.asar/out/main/',names=fs.readdirSync(dir),take=prefix=>req(dir+names.find(name=>name.startsWith(prefix)&&name.endsWith('.js'))),Router=take('transcription-worker-path-').ExecutorRouter,queue=take('task-queue-host-').getDesktopTaskQueue();globalThis.__fixNative={Router,queue,original:Router.prototype.run,runs:[],calls:[],events:[]};__fixNative.release=queue.subscribe(event=>__fixNative.events.push({type:event.type,id:event.taskId,from:event.from,to:event.to}));const finish=(ctx,events)=>queueMicrotask(()=>events.onFinish({...ctx,closedAt:Date.now(),stdoutTail:'',stderrTail:'',result:{type:'cancelled'}}));Router.prototype.run=function(ctx,events){__fixNative.runs.push({ctx,events});__fixNative.calls.push(['run',ctx.taskId,ctx.attemptNumber]);return {pause:()=>{__fixNative.calls.push(['pause',ctx.taskId]);finish(ctx,events);return Promise.resolve()},cancel:()=>{__fixNative.calls.push(['cancel',ctx.taskId]);finish(ctx,events);return Promise.resolve()}}};return true})()`
    )
    await view(
      `(()=>{globalThis.__fixProgress=[];globalThis.__fixProgressListener=window.api.on('download:progress',value=>__fixProgress.push(value));return true})()`
    )
    await run(
      `__fixNative.queue.add({id:'fix1-native',input:{kind:'video',url:'https://fixture.invalid/native',title:'Fix1 native task',options:{type:'video',origin:'manual',downloadPath:${JSON.stringify(owned.run)}}}})`
    )
    await until('native executor acquired', () => run('__fixNative.runs.length===1'))
    await run(
      '(()=>{const r=__fixNative.runs[0];r.events.onProgress({...r.ctx,progress:{percent:0.25,bytesDownloaded:25,bytesTotal:100,speedBps:10,etaMs:7500,ticks:1},enteredProcessing:false});return true})()'
    )
    await until('real queue progress reaches renderer', () => view('__fixProgress.length===1'))
    const progress = await view('__fixProgress.slice()'),
      query = await view(
        `window.electron.ipcRenderer.invoke('download.getActiveDownloads').then(rows=>rows.find(row=>row.id==='fix1-native'))`
      ),
      out = []
    for (const [method, status, attempts] of [
      ['pauseDownload', 'paused', 1],
      ['resumeDownload', 'running', 2],
      ['cancelDownload', 'cancelled', 2]
    ]) {
      const result = await view(
        `window.electron.ipcRenderer.invoke('download.${method}','fix1-native')`
      )
      assert.equal(result, true, 'Existing native task control must be acknowledged')
      await until(`${method} actual native status`, () =>
        run(
          `__fixNative.queue.get('fix1-native')?.status===${JSON.stringify(status)} && __fixNative.runs.length===${attempts}`
        )
      )
      out.push({ method, result, status: await run(`__fixNative.queue.get('fix1-native').status`) })
    }
    return {
      progress,
      query: { id: query.id, status: query.status, progress: query.progress, speed: query.speed },
      controls: out,
      calls: await run('__fixNative.calls'),
      events: await run('__fixNative.events')
    }
  } finally {
    await view(
      `(()=>{if(globalThis.__fixProgressListener)window.api.removeListener('download:progress',__fixProgressListener);delete globalThis.__fixProgressListener;delete globalThis.__fixProgress;return true})()`
    )
    await run(
      '(()=>{if(globalThis.__fixNative){__fixNative.Router.prototype.run=__fixNative.original;__fixNative.release();delete globalThis.__fixNative}return true})()'
    )
    h.main.close()
  }
}
export async function packagedRealControls(owned, cdp) {
  const h = await harness(owned, cdp),
    { mainRun: run, view, until, click, labels } = h
  const url = 'https://www.youtube.com/watch?v=fix1',
    formats = [
      {
        format_id: '137',
        ext: 'mp4',
        vcodec: 'avc1',
        acodec: 'none',
        height: 1080,
        fps: 30,
        filesize: 8000
      },
      {
        format_id: '22',
        ext: 'mp4',
        vcodec: 'avc1',
        acodec: 'mp4a.40.2',
        height: 720,
        fps: 30,
        filesize: 4000
      },
      {
        format_id: '140',
        ext: 'm4a',
        vcodec: 'none',
        acodec: 'mp4a.40.2',
        abr: 128,
        asr: 44_100,
        filesize: 2000
      }
    ]
  try {
    await run(
      installSeams('__fixControls', {
        observe: ['download.startDownload'],
        procedures: ['Downloads.StartDownload'],
        existingTasks: ['download_1000_82mvyq']
      })
    )
    // Metadata reads stay on the legacy channel for both routes.
    await run(
      `(()=>{const seams=globalThis.__fixControls,ipc=seams.ipc,name='download.getVideoInfoWithCommand';seams.metadataHandler=ipc._invokeHandlers.get(name);ipc.removeHandler(name);ipc.handle(name,(_event,...args)=>{seams.requests.push([name,args]);return {info:{id:'fix1',title:'Fix1 formats',duration:120,webpage_url:${JSON.stringify(url)},formats:${JSON.stringify(formats)}},ytDlpCommand:'fixture metadata'}});return true})()`
    )
    await view(
      `(()=>{globalThis.__fixInputClock={now:Date.now,random:Math.random};Date.now=()=>1000;Math.random=()=>0.123456;globalThis.__fixClipboardRead=navigator.clipboard.readText;navigator.clipboard.readText=async()=>${JSON.stringify(url)};return true})()`
    )
    await click(labels.download.pasteUrlButton)
    await until('clipboard URL committed to enabled form', () =>
      view(
        `Boolean(document.querySelector('textarea')?.value===${JSON.stringify(url)} && [...document.querySelectorAll('button')].some(b=>b.textContent.trim()===${JSON.stringify(labels.download.fetch)}&&!b.disabled))`
      )
    )
    await click(labels.download.fetch)
    await until('metadata form', () => view(`document.body.innerText.includes('Fix1 formats')`))
    await until('720p radio mounted', () =>
      view(
        `(()=>{const n=document.getElementById('video-22');if(!n)return false;n.click();return true})()`
      )
    )
    await until('720p selected', () =>
      view(`document.getElementById('video-22')?.getAttribute('aria-checked')==='true'`)
    )
    await click(labels.advancedOptions.title)
    const change = async (placeholder, value) => {
      await until(`input ${placeholder}`, () =>
        view(
          `(()=>{const n=[...document.querySelectorAll('input')].find(n=>n.placeholder===${JSON.stringify(placeholder)});if(!n)return false;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(n,${JSON.stringify(value)});n.dispatchEvent(new Event('input',{bubbles:true}));return n.value===${JSON.stringify(value)}})()`
        )
      )
    }
    await change(labels.advancedOptions.startPlaceholder, '00:00:01')
    await change(labels.advancedOptions.endPlaceholder, '00:00:02')
    await click(labels.download.downloadVideo)
    await until('video request', () =>
      run(`__fixControls.requests.filter(row=>row[0]==='download.startDownload').length===1`)
    )
    await click(labels.download.audio)
    await until('audio tab active', () =>
      view(`document.body.innerText.includes(${JSON.stringify(labels.download.downloadAudio)})`)
    )
    await h.clickElement(
      'audio container control',
      `document.getElementById('download-filter-container')`
    )
    await h.clickElement(
      'M4A container',
      `[...document.querySelectorAll('[role="option"]')].find(n=>n.textContent.trim()==='M4A')`
    )
    await until('M4A applied and popup retired', () =>
      view(
        `document.getElementById('download-filter-container')?.textContent.includes('M4A')&&!document.querySelector('[role="listbox"]')`
      )
    )
    await until('audio radio mounted', () =>
      view(
        `(()=>{const n=document.getElementById('audio-140');if(!n)return false;n.click();return true})()`
      )
    )
    await until('audio selected', () =>
      view(`document.getElementById('audio-140')?.getAttribute('aria-checked')==='true'`)
    )
    await click(labels.download.downloadAudio)
    await until('audio request', () =>
      run(`__fixControls.requests.filter(row=>row[0]==='download.startDownload').length===2`)
    )
    const raw = await run('__fixControls.requests')
    const starts = raw.filter((row) => row[0] === 'download.startDownload').map((row) => row[1][1])
    assert.equal(starts[0].selectedFormat.format_id, '22')
    assert.equal(starts[0].startTime, '00:00:01')
    assert.equal(starts[0].endTime, '00:00:02')
    assert.equal(starts[1].type, 'audio')
    assert.equal(starts[1].selectedFormat.format_id, '140')
    return {
      requests: await run(
        `(()=>{const tag=value=>value===undefined?['undefined']:value===null?['null']:Array.isArray(value)?['array',...value.map(tag)]:typeof value==='object'?['object',...Object.keys(value).map(key=>[key,tag(value[key])])]:[typeof value,value];return tag(__fixControls.requests)})()`
      ),
      inputs: await view(
        `[...document.querySelectorAll('input')].map(n=>({placeholder:n.placeholder,value:n.value}))`
      )
    }
  } finally {
    await run(
      "(()=>{const seams=globalThis.__fixControls;if(seams?.metadataHandler){seams.ipc.removeHandler('download.getVideoInfoWithCommand');seams.ipc.handle('download.getVideoInfoWithCommand',seams.metadataHandler)}return true})()"
    )
    await run(removeSeams('__fixControls'))
    await view(
      `(()=>{if(globalThis.__fixInputClock){Date.now=__fixInputClock.now;Math.random=__fixInputClock.random;delete globalThis.__fixInputClock}if(globalThis.__fixClipboardRead){navigator.clipboard.readText=__fixClipboardRead;delete globalThis.__fixClipboardRead}[...document.querySelectorAll('[role="dialog"] button')].find(n=>n.textContent.trim()==='Close')?.click();return true})()`
    )
    h.main.close()
  }
}
export async function packagedReturnedConsumers(owned, cdp) {
  const h = await harness(owned, cdp),
    { mainRun: run, view, until, click, labels } = h
  try {
    const native = JSON.parse(await fs.readFile(`${owned.run}/downloads-media-native.json`, 'utf8'))
    const poster = await view(
      `(async()=>{const image=new Image();const done=new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(Error('Returned poster URL failed to load'))});image.src=${JSON.stringify(native.poster)};document.body.appendChild(image);try{await done;return {width:image.naturalWidth,height:image.naturalHeight,complete:image.complete,returnedURLConsumed:image.currentSrc===${JSON.stringify(native.poster)}}}finally{image.remove()}})()`
    )
    await run(
      `(async()=>{const req=process.mainModule.require,fs=req('node:fs'),dir=process.resourcesPath+'/app.asar/out/main/',files=fs.readdirSync(dir),host=req(dir+files.find(n=>n.startsWith('task-queue-host-'))),file=${JSON.stringify(`${owned.run}/fix1-application.mkv`)};const result=req('node:child_process').spawnSync(process.resourcesPath+'/resources/ffmpeg/ffmpeg',['-v','error','-i',${JSON.stringify(`${owned.run}/synthetic.mp4`)},'-c','copy','-y',file]);if(result.status!==0)throw Error(result.stderr.toString());await host.getDesktopTaskQueue().importCompleted({id:'fix1-playback',input:{kind:'video',url:'file://'+file,title:'Fix1 application playback',options:{source:'local-import',type:'video',downloadPath:${JSON.stringify(owned.run)},savedFileName:'fix1-application.mkv'}},output:{filePath:file,size:fs.statSync(file).size,durationMs:2000,sha256:null}});return true})()`
    )
    // Record attach results from the legacy handler and the selected Player.Attach Exit frame.
    await run(
      installSeams('__fixPlayer', {
        observe: ['player.attach'],
        procedures: ['Player.Attach'],
        results: true
      })
    )
    const playerResults = `__fixPlayer.requests.flatMap((row,index,rows)=>row[0]==='player.attach'&&rows[index+1]?.[0]==='result'?[{input:row[1][0],result:rows[index+1][1]}]:[])`
    await view('location.reload();true')
    await until('real imported history row', () =>
      view(`Boolean(document.querySelector('[data-download-id="fix1-playback"]'))`)
    )
    await click(
      labels.transcript.player.play,
      `document.querySelector('[data-download-id="fix1-playback"]')`
    )
    await until('application player prepared response', () => run(`${playerResults}.length>0`))
    await until('application Video.js media metadata', () =>
      view(`Boolean(document.querySelector('.transcript-player-host video')?.videoWidth)`)
    )
    const prepared = await run(`${playerResults}.at(-1)`),
      consumer = await view(
        `(()=>{const video=document.querySelector('.transcript-player-host video');video.pause();return {src:video.currentSrc,duration:video.duration,width:video.videoWidth,height:video.videoHeight,inApplicationPlayer:Boolean(video.closest('.transcript-player-host'))}})()`
      )
    assert.notEqual(
      prepared.result.playablePath,
      prepared.input.filePath,
      'MKV must exercise returned preparation path'
    )
    assert.equal(
      decodeURIComponent(new URL(consumer.src).pathname),
      prepared.result.playablePath,
      'Application player must consume returned playable path'
    )
    const applicationPlayback = await view(
      `(async()=>{const video=document.querySelector('.transcript-player-host video');const event=name=>new Promise(resolve=>video.addEventListener(name,resolve,{once:true}));await video.play();const played=!video.paused;const seeked=event('seeked');video.currentTime=0.5;await seeked;const seekPosition=video.currentTime;video.pause();return {played,seekPosition,paused:video.paused,inApplicationPlayer:Boolean(video.closest('.transcript-player-host'))}})()`
    )
    assert.equal(applicationPlayback.played, true)
    assert.equal(applicationPlayback.paused, true)
    assert(
      applicationPlayback.seekPosition >= 0.5 && applicationPlayback.seekPosition < 0.75,
      'Application player sought to requested media position'
    )
    await fs.writeFile(
      `${owned.run}/fix1-application-playback.json`,
      `${JSON.stringify(applicationPlayback, null, 2)}\n`
    )
    await fs.writeFile(
      `${owned.run}/fix1-returned-consumers.json`,
      `${JSON.stringify({ native, prepared, consumer }, null, 2)}\n`
    )
    return {
      poster,
      player: {
        duration: consumer.duration,
        width: consumer.width,
        height: consumer.height,
        inApplicationPlayer: consumer.inApplicationPlayer,
        returnedPathConsumed: true,
        convertedFromMkv: true
      }
    }
  } finally {
    await run(removeSeams('__fixPlayer'))
    h.main.close()
  }
}
export async function packagedErrorConsumers(_owned, cdp) {
  const result = await cdp.evaluate(
    `(async()=>{const rows=[];const shape=error=>{const chain=[];let p=Object.getPrototypeOf(error);while(p){chain.push(Object.getOwnPropertyDescriptor(p,'constructor')?.value?.name??'<anonymous>');p=Object.getPrototypeOf(p)}return {constructor:error.constructor?.name,prototypeChain:chain,name:error.name,message:error.message,ownKeys:Reflect.ownKeys(error).map(String),cause:error.cause?shape(error.cause):undefined}};for(const[channel,args]of [['player.attach',[{filePath:'/fixture/missing-media.mp4'}]],['download.fanslyProfileCommand',[{url:'invalid',action:'invalid'}]],['window.writeShareImage',[new Uint8Array([1,2]).buffer]]]){try{const value=await window.electron.ipcRenderer.invoke(channel,...args);rows.push({channel,value})}catch(error){rows.push({channel,error:shape(error)})}}return rows})()`
  )
  assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
  return result.result.value
}

const keySetStart = (row) => {
  const args = Array.isArray(row) && row[0] === 'array' ? row[2] : undefined
  if (
    !(
      row[1]?.[1] === 'download.startDownload' &&
      args?.[0] === 'array' &&
      args[2]?.[0] === 'object'
    )
  ) {
    return row
  }
  const pairs = args[2].slice(1).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return [row[0], row[1], [args[0], args[1], ['object', ...pairs], ...args.slice(3)]]
}

/**
 * Harness comparison for `fix1-real-format-audio-clip` only. The selected Start's options
 * are decoded from its RPC frame in `DownloadOptions` schema key order; the legacy route
 * kept the renderer's object order. Key order reaches no consumer of the options, so that
 * one options object is compared as an unordered key set. Every value, nested objects
 * included, is still compared exactly, and nothing else is reordered.
 */
export const startOptionsAsKeySet = (observations) =>
  observations.map((entry) =>
    entry?.channel === 'fix1-real-format-audio-clip' && entry.value?.requests?.[0] === 'array'
      ? {
          ...entry,
          value: {
            ...entry.value,
            requests: ['array', ...entry.value.requests.slice(1).map(keySetStart)]
          }
        }
      : entry
  )
