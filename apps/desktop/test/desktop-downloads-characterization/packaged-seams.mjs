// Fakes for the packaged UI cases that sit below the renderer's IPC/RPC boundary,
// so the legacy route (admitted base) and the selected RPC route (I4b) reach the
// same fake. Requests are still recorded in the legacy `[channel, args]` shape:
// from the legacy invoke handlers, and from the selected route's RPC request frames
// (observation only; every frame is forwarded unchanged).
//
// Seams, all in the owned main process:
// - `node:child_process.spawn` of yt-dlp for a listed URL runs a fixture process
//   that prints the listed metadata JSON (one entry per call, the last repeats);
// - `getDesktopTaskQueue().get` reports listed task ids as existing, which is the
//   first admission check of both the legacy Start and the selected Start;
// - the main download event emitter (the facade both the legacy renderer relay and
//   the selected Downloads.Watch listen to) receives fixture download events.

/** Selected-route procedures and how their payload maps to the legacy arguments. */
export const rpcLegacyArgs = {
  'Downloads.StartDownload': ['download.startDownload', 'payload=>[payload.id,payload.options]'],
  'Downloads.GetPlaylistInfo': ['download.getPlaylistInfo', 'payload=>[payload.url]'],
  'Downloads.StartPlaylistDownload': [
    'download.startPlaylistDownload',
    'payload=>[payload.options]'
  ],
  'Downloads.CancelDownload': ['download.cancelDownload', 'payload=>[payload.id]'],
  'Downloads.PauseDownload': ['download.pauseDownload', 'payload=>[payload.id]'],
  'Downloads.ResumeDownload': ['download.resumeDownload', 'payload=>[payload.id]'],
  'Player.Attach': ['player.attach', 'payload=>[payload.input]']
}

/** Legacy renderer event channels and the facade event plus arguments that produce them. */
const engineEvents = {
  'download:queued': ['download-queued', (item) => [item]],
  'download:updated': ['download-updated', (data) => [data.id, data.updates]],
  'download:cancelled': ['download-cancelled', (id) => [id]],
  'download:removed': ['download-removed', (id) => [id]]
}

/**
 * Main-process expression installing the seams under `globalThis[key]`.
 * `observe` lists legacy channels whose invokes are recorded and passed through.
 * `procedures` lists the selected procedures recorded from RPC request frames.
 * `results` also records `['result', value]` after each observed request, from the
 * legacy handler's return value or the selected route's Exit frame.
 * `metadata` maps a URL to the JSON texts the fixture process prints per call.
 * `existingTasks` lists task ids the desktop queue reports as present.
 * `engine` locates the main download event emitter for {@link emitEngine}. The
 * bundle does not export it, so it is found by heap query through an in-process
 * inspector session (read only).
 */
export const installSeams = (
  key,
  {
    observe = [],
    procedures = [],
    results = false,
    metadata = {},
    existingTasks = [],
    engine = false
  }
) => `(async()=>{
  const req=process.mainModule.require,electron=req('electron'),ipc=electron.ipcMain,child=req('node:child_process'),fs=req('node:fs')
  const dir=process.resourcesPath+'/app.asar/out/main/'
  const queue=req(dir+fs.readdirSync(dir).find(n=>n.startsWith('task-queue-host-'))).getDesktopTaskQueue()
  const map={${procedures.map((name) => `${JSON.stringify(name)}:[${JSON.stringify(rpcLegacyArgs[name][0])},${rpcLegacyArgs[name][1]}]`).join(',')}}
  const metadata=${JSON.stringify(metadata)},existing=new Set(${JSON.stringify(existingTasks)}),results=${results === true}
  const contents=electron.webContents.getAllWebContents()[0]
  const contentsProto=contents?Object.getPrototypeOf(contents):undefined,frameProto=contents?Object.getPrototypeOf(contents.mainFrame):undefined
  const seams=globalThis[${JSON.stringify(key)}]={ipc,child,queue,requests:[],handlers:new Map(),reads:new Map(),pending:new Set(),spawn:child.spawn,emit:ipc.emit,queueGet:Object.getOwnPropertyDescriptor(queue,'get'),contentsProto,frameProto,contentsSend:contentsProto?.send,frameSend:frameProto?.send}
  // Selected results travel in a Completion whose success is a packed RpcObservation WireValue.
  const unpack=node=>node.t==='u'?undefined:node.t==='null'?null:node.t==='s'||node.t==='b'?node.v:node.t==='n'?Number(node.v):node.t==='i'?BigInt(node.v):node.t==='a'?node.v.map(unpack):Object.fromEntries(node.v.map(([key,child])=>[key,unpack(child)]))
  // Selected payload fields travel as RpcValue / RpcUndefined (RpcField.model); observed
  // fields inside RpcValue are packed WireValues. Decoding restores the sent object,
  // explicit undefined keys and key order included.
  const wire=node=>node!==null&&typeof node==='object'&&!Array.isArray(node)&&['u','null','s','b','n','i','a','o'].includes(node.t)&&Object.keys(node).every(key=>key==='t'||key==='v')
  const field=node=>Array.isArray(node)?node.map(field):node===null||typeof node!=='object'?node:node._tag==='RpcUndefined'&&Object.keys(node).length===1?undefined:node._tag==='RpcValue'&&Object.keys(node).length===2&&'value' in node?(wire(node.value)?unpack(node.value):field(node.value)):Object.fromEntries(Object.entries(node).map(([key,value])=>[key,field(value)]))
  for(const name of ${JSON.stringify(observe)}){
    const original=ipc._invokeHandlers.get(name)
    if(!original)throw Error('Missing legacy handler '+name)
    seams.handlers.set(name,original)
    ipc.removeHandler(name)
    ipc.handle(name,async(event,...args)=>{seams.requests.push([name,args]);if(!results)return original(event,...args);const value=await original(event,...args);seams.requests.push(['result',value]);return value})
  }
  ipc.emit=function(channel,event,...args){
    if(channel==='vidbee:rpc:message:v1'&&typeof args[0]==='string'){
      try{const frame=JSON.parse(args[0]),message=frame&&frame.message;if(message&&message._tag==='Request'&&Object.hasOwn(map,message.tag)){const [legacy,toArgs]=map[message.tag];seams.requests.push([legacy,toArgs(field(message.payload))]);if(results)seams.pending.add(String(message.id))}}catch{}
    }
    return Reflect.apply(seams.emit,this,[channel,event,...args])
  }
  const deliver=original=>function(channel,...args){
    if(results&&channel==='vidbee:rpc:message:v1'&&typeof args[0]==='string'&&seams.pending.size>0){
      try{const frame=JSON.parse(args[0]),message=frame&&frame.message,exit=message&&(message._tag==='Exit'?message:message._tag==='Terminal'?message.response:undefined);if(exit&&seams.pending.delete(String(exit.requestId))){const outer=exit.exit,inner=outer&&outer._tag==='Success'?outer.value&&outer.value.exit:undefined;seams.requests.push(['result',inner&&inner._tag==='Success'?unpack(inner.value):{failure:inner??outer}])}}catch{}
    }
    return Reflect.apply(original,this,[channel,...args])
  }
  if(results&&contentsProto){contentsProto.send=deliver(seams.contentsSend);frameProto.send=deliver(seams.frameSend)}
  child.spawn=function(executable,args,options){
    const url=Array.isArray(args)?args.find(arg=>Object.hasOwn(metadata,arg)):undefined
    if(url!==undefined&&/yt-dlp/.test(String(executable))){
      const count=seams.reads.get(url)??0
      seams.reads.set(url,count+1)
      const texts=metadata[url],text=texts[Math.min(count,texts.length-1)]
      return Reflect.apply(seams.spawn,this,['/bin/sh',['-c','printf "%s" "$1"','sh',text],options])
    }
    return Reflect.apply(seams.spawn,this,[executable,args,options])
  }
  const get=queue.get
  queue.get=function(id,...rest){return existing.has(id)?{id,status:'completed'}:Reflect.apply(get,this,[id,...rest])}
  if(${engine === true}){
    const inspector=req('node:inspector/promises'),session=new inspector.Session()
    session.connect()
    try{
      const proto=await session.post('Runtime.evaluate',{expression:"process.mainModule.require('node:events').EventEmitter.prototype"})
      const found=await session.post('Runtime.queryObjects',{prototypeObjectId:proto.result.objectId})
      await session.post('Runtime.callFunctionOn',{objectId:found.objects.objectId,functionDeclaration:'function(key){globalThis[key].engines=this.filter(o=>typeof o.listenerCount==="function"&&o.listenerCount("download-queued")>0&&typeof o.pauseDownload==="function"&&typeof o.cancelDownload==="function")}',arguments:[{value:${JSON.stringify(key)}}]})
    }finally{session.disconnect()}
    if(seams.engines.length!==1)throw Error('Expected one download event emitter, found '+seams.engines.length)
    seams.engine=seams.engines[0]
    delete seams.engines
  }
  return true
})()`

/** Main-process expression emitting a legacy renderer download event at its facade source. */
export const emitEngine = (key, channel, data) => {
  const event = engineEvents[channel]
  if (!event) {
    throw new Error(`No facade event for ${channel}`)
  }
  return `(()=>{const engine=globalThis[${JSON.stringify(key)}].engine;engine.emit(${[event[0], ...event[1](data)].map((value) => JSON.stringify(value)).join(',')});return true})()`
}

/** Main-process expression restoring every seam and returning nothing. */
export const removeSeams = (key) => `(()=>{
  const seams=globalThis[${JSON.stringify(key)}]
  if(!seams)return true
  for(const [name,handler] of seams.handlers){seams.ipc.removeHandler(name);seams.ipc.handle(name,handler)}
  seams.ipc.emit=seams.emit
  seams.child.spawn=seams.spawn
  if(seams.contentsProto)seams.contentsProto.send=seams.contentsSend
  if(seams.frameProto)seams.frameProto.send=seams.frameSend
  if(seams.queueGet)Object.defineProperty(seams.queue,'get',seams.queueGet);else delete seams.queue.get
  delete globalThis[${JSON.stringify(key)}]
  return true
})()`
