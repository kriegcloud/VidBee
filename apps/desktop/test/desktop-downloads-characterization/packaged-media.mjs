import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { mainInspector } from '../../../../scripts/desktop-foundation/inspector.mjs'
export async function packagedMedia(owned, cdp) {
  const main = await mainInspector(owned)
  try {
    const file = `${owned.run}/synthetic.mp4`,
      generated = await main.evaluate(
        `(()=>{const child=process.mainModule.require('node:child_process');const result=child.spawnSync(process.resourcesPath+'/resources/ffmpeg/ffmpeg',['-v','error','-f','lavfi','-i','color=c=0x336699:s=64x48:r=1:d=2','-c:v','libx264','-pix_fmt','yuv420p','-threads','1','-y',${JSON.stringify(file)}]);return {status:result.status,error:result.error?.message,stderr:result.stderr?.toString()}})()`
      )
    assert(!generated.exceptionDetails)
    assert.equal(generated.result.value.status, 0, JSON.stringify(generated.result.value))
    const response = await cdp.evaluate(
      `(async()=>{const invoke=(name,...args)=>window.electron.ipcRenderer.invoke(name,...args),file=${JSON.stringify(file)};const first=await invoke('thumbnail.getLocalPoster',{filePath:file}),second=await invoke('thumbnail.getLocalPoster',{filePath:file});const prepared=await invoke('player.attach',{filePath:file});await invoke('player.detach');return {poster:first,repeat:second,prepared}})()`
    )
    assert(!response.exceptionDetails, JSON.stringify(response.exceptionDetails))
    const native = response.result.value
    await fs.writeFile(
      `${owned.run}/downloads-media-native.json`,
      `${JSON.stringify(native, null, 2)}\n`
    )
    assert.equal(native.poster, native.repeat)
    assert.equal(typeof native.poster, 'string')
    const poster = await main.evaluate(
      `(()=>{const fs=process.mainModule.require('node:fs'),path=process.mainModule.require('node:path');const file=${JSON.stringify(native.poster)};const relative=decodeURIComponent(new URL(file).pathname);const dir=process.mainModule.require('electron').app.getPath('userData');const candidates=[path.join(dir,new URL(file).hostname,relative),path.join(dir,relative.replace(/^\\//,''))];const selected=candidates.find(p=>fs.existsSync(p));if(!selected)throw Error('Poster protocol mapping unavailable: '+file);return Array.from(fs.readFileSync(selected))})()`
    )
    assert(!poster.exceptionDetails, JSON.stringify(poster.exceptionDetails))
    return {
      generated: generated.result.value,
      samePoster: native.poster === native.repeat,
      posterProtocol: new URL(native.poster).protocol,
      posterBytes: poster.result.value,
      prepared: native.prepared
    }
  } finally {
    main.close()
  }
}

export async function packagedPlayback(owned, cdp, mutation) {
  if (mutation === 'playback-corrupt') {
    const main = await mainInspector(owned)
    try {
      const altered = await main.evaluate(
        `process.mainModule.require('node:fs').writeFileSync(${JSON.stringify(`${owned.run}/synthetic.mp4`)},'not a playable video');true`
      )
      assert(!altered.exceptionDetails, JSON.stringify(altered.exceptionDetails))
    } finally {
      main.close()
    }
  }
  const result = await cdp.evaluate(
    `(async()=>{const video=document.createElement('video');video.muted=true;video.preload='auto';video.style.cssText='position:fixed;width:64px;height:48px;left:0;top:0';document.body.appendChild(video);const wait=event=>new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Media '+event+' timeout')),5000);video.addEventListener(event,()=>{clearTimeout(timer);resolve()},{once:true});video.addEventListener('error',()=>{clearTimeout(timer);reject(new Error('Media error '+video.error?.code+': '+video.error?.message))},{once:true})});try{const loaded=wait('loadedmetadata');video.src=${JSON.stringify(`file://${owned.run}/synthetic.mp4`)};await loaded;const metadata={duration:video.duration,width:video.videoWidth,height:video.videoHeight};await video.play();const playing={paused:video.paused};video.pause();const sought=wait('seeked');video.currentTime=1;await sought;const seek={currentTime:video.currentTime};video.pause();return {metadata,playing,seek,paused:video.paused}}catch(error){return {error:{name:error.name,message:error.message},mediaError:video.error?{code:video.error.code,message:video.error.message}:null}}finally{video.pause();video.removeAttribute('src');video.load();video.remove()}})()`
  )
  assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails))
  return result.result.value
}
