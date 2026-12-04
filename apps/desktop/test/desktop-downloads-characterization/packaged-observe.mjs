import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { packagedAdditions } from './packaged-additions.mjs'
import {
  packagedErrorConsumers,
  packagedNativeControls,
  packagedRealControls,
  packagedReturnedConsumers,
  startOptionsAsKeySet
} from './packaged-fix1.mjs'
import { packagedMedia, packagedPlayback } from './packaged-media.mjs'
import { packagedRows } from './packaged-rows.mjs'
import { packagedUi } from './packaged-ui.mjs'

// Called only after the foundation worker admits its namespace, archive, PID and renderer URL.
export async function packagedDownloads(owned, cdp, recording, mutation) {
  assert(
    mutation === undefined || ['binary-write', 'playback-corrupt'].includes(mutation),
    'Unknown downloads mutation'
  )
  assert(!(recording && mutation), 'Cannot record a mutation as baseline')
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
  const additions = await packagedAdditions(owned, cdp, mutation)
  response.result.value.push({ channel: 'owned-files-and-capture', value: additions })
  response.result.value.push({ channel: 'owned-media', value: await packagedMedia(owned, cdp) })
  response.result.value.push({ channel: 'owned-ui-controls', value: await packagedUi(owned, cdp) })
  response.result.value.push({
    channel: 'owned-row-controls',
    value: await packagedRows(owned, cdp)
  })
  response.result.value.push({
    channel: 'owned-playback',
    value: await packagedPlayback(owned, cdp, mutation)
  })
  response.result.value.push({
    channel: 'fix1-native-controls',
    value: await packagedNativeControls(owned, cdp)
  })
  response.result.value.push({
    channel: 'fix1-real-format-audio-clip',
    value: await packagedRealControls(owned, cdp)
  })
  response.result.value.push({
    channel: 'fix1-returned-consumers',
    value: await packagedReturnedConsumers(owned, cdp)
  })
  response.result.value.push({
    channel: 'fix1-error-consumers',
    value: await packagedErrorConsumers(owned, cdp)
  })
  const playback = JSON.parse(
    await fs.readFile(`${owned.run}/fix1-application-playback.json`, 'utf8')
  )
  response.result.value.push({
    channel: 'fix1-returned-application-playback',
    value: {
      played: playback.played,
      soughtToRequestedPosition: playback.seekPosition >= 0.5 && playback.seekPosition < 0.75,
      paused: playback.paused,
      inApplicationPlayer: playback.inApplicationPlayer
    }
  })
  const value = JSON.parse(JSON.stringify(response.result.value).split(owned.run).join('<run>'))
  await fs.writeFile(
    `${owned.run}/downloads-observations.json`,
    `${JSON.stringify(value, null, 2)}\n`
  )
  const expected = fileURLToPath(new URL('./packaged.expected.json', import.meta.url))
  const provenance = JSON.parse(
    await fs.readFile(new URL('./provenance.json', import.meta.url), 'utf8')
  )
  if (recording) {
    const manifestHash = createHash('sha256')
      .update(JSON.stringify(owned.manifest, null, 2))
      .digest('hex')
    assert(
      [provenance.recordedBuild, provenance.continuationRecordedBuild]
        .filter(Boolean)
        .some(
          (build) =>
            owned.asar === build.asarSha256 &&
            owned.executable === build.executableSha256 &&
            manifestHash === build.manifestSha256
        ),
      'Recording denied for an unpinned build'
    )
    for (const [file, digest] of Object.entries({
      ...provenance.files,
      ...provenance.observerInputs
    })) {
      assert.equal(
        createHash('sha256')
          .update(await fs.readFile(new URL(`../../../../${file}`, import.meta.url)))
          .digest('hex'),
        digest,
        `Recording denied: baseline source changed ${file}`
      )
    }
    assert.equal(
      createHash('sha256')
        .update(await fs.readFile(expected))
        .digest('hex'),
      provenance.packagedFixtureSha256,
      'Immutable packaged fixture changed'
    )
    const prior = JSON.parse(await fs.readFile(expected, 'utf8'))
    assert.deepEqual(
      value.slice(0, prior.length),
      prior,
      'Recording may append only after every original packaged case matches'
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
      startOptionsAsKeySet(value),
      startOptionsAsKeySet(JSON.parse(await fs.readFile(expected, 'utf8'))),
      'Current packaged download observations'
    )
  }
  return value
}
