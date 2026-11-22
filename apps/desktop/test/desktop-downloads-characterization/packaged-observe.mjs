import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

// Called only after the foundation worker admits its namespace, archive, PID and renderer URL.
export async function packagedDownloads(owned, cdp, recording = false) {
  const response = await cdp.evaluate(`(async()=>{
  const invoke=(name,...args)=>window.electron.ipcRenderer.invoke(name,...args)
  const tag=value=>{
   if(value===undefined)return ['undefined']
   if(value===null)return ['null']
   if(typeof value==='number')return ['number',Object.is(value,-0)?'-0':String(value)]
   if(Array.isArray(value))return ['array',...value.map(tag)]
   if(typeof value==='object')return ['object',...Object.keys(value).map(key=>[key,tag(value[key])])]
   return [typeof value,value]
  }
  const out=[]
  for(const [channel,args] of [
   ['download.getQueueStatus',[]],['download.getActiveDownloads',[]],['history.getHistory',[]],['history.getHistoryById',['missing']],['history.getHistoryCount',[]],
   ['download.pauseDownload',['missing']],['download.resumeDownload',['missing']],['download.cancelDownload',['missing']],['download.retryDownload',['missing']],['download.updateDownloadInfo',['missing',{title:'ignored'}]],
   ['thumbnail.getThumbnailPath',[null]],['thumbnail.getThumbnailPath',['']],['thumbnail.getLocalPoster',[null]],['thumbnail.getLocalPoster',[{}]],
   ['player.detach',[]],['fs.fileExists',['']],['fs.deleteFile',['']],['fs.deleteFile',['${owned.run}/missing',true]],['fs.openExternal',['file:///fixture']],
   ['browserCookies.getExtensionConnection',[]],['browserCookies.getBrowserProfilePath',['none']],['browserCookies.validateBrowserProfilePath',['none','']],['browserCookies.inspectCookieHealth',[{browser:'none',profile:'',cookiesPath:''}]],
   ['download.fanslyProfileCommand',[{url:'invalid',action:'invalid'}]],['download.onlyFansProfileCommand',[{url:'invalid',action:'invalid'}]]
  ]) {
   try {const value=await invoke(channel,...args);out.push({channel,args,value:tag(value)})}
   catch(error){out.push({channel,args,error:{name:error.name,message:error.message}})}
  }
  return out
 })()`)
  assert(!response.exceptionDetails, JSON.stringify(response.exceptionDetails))
  const value = JSON.parse(JSON.stringify(response.result.value).split(owned.run).join('<run>'))
  const expected = fileURLToPath(new URL('./packaged.expected.json', import.meta.url))
  const provenance = JSON.parse(
    await fs.readFile(new URL('./provenance.json', import.meta.url), 'utf8')
  )
  if (recording) {
    assert.equal(
      owned.asar,
      provenance.recordedBuild.asarSha256,
      'Recording denied for another build'
    )
    assert.equal(
      owned.executable,
      provenance.recordedBuild.executableSha256,
      'Recording denied for another executable'
    )
    assert.equal(
      createHash('sha256')
        .update(JSON.stringify(owned.manifest, null, 2))
        .digest('hex'),
      provenance.recordedBuild.manifestSha256,
      'Recording denied for different build resources'
    )
  }
  if (!recording) {
    assert.equal(
      createHash('sha256')
        .update(await fs.readFile(expected))
        .digest('hex'),
      provenance.packagedFixtureSha256,
      'Immutable packaged fixture changed'
    )
    assert.deepEqual(
      value,
      JSON.parse(await fs.readFile(expected, 'utf8')),
      'Current packaged download observations'
    )
  }
  return value
}
