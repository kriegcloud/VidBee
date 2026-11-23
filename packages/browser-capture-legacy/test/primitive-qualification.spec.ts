import { spawnSync } from 'node:child_process'
import { pinnedNode } from '../../downloader-core/test/fixtures/pinned-node.js'
import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, it } from '@effect/vitest'
import { DownloadProcess } from '@vidbee/downloader-core/DownloadProcess.service'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Cause from 'effect/Cause'
import * as Logger from 'effect/Logger'
import { CaptureFiles } from '../../browser-capture/src/CaptureFiles.service.js'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import { CapturePlatformLive } from '../../browser-capture/src/CapturePlatform.layer.js'
import { CaptureTimers } from '../../browser-capture/src/CaptureTimers.service.js'
import { CaptureHost } from '../../browser-capture/src/CaptureHost.service.js'
import { platformRuntime } from '../src/PlatformHost.adapter.js'
import { makeQualifiedCapturePlatformLayer } from '@vidbee/browser-capture-legacy/platform-primitives'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../../../', import.meta.url))
const node = await Effect.runPromise(pinnedNode.pipe(Effect.provide(NodeServices.layer)))
it('native platform binds qualified process/timer callbacks to the receiving owner context', async () => {
  const trace:string[]=[]
  const logger=Logger.make(entry=>{trace.push(String(entry.message))})
  let runtime:ManagedRuntime.ManagedRuntime<Layer.Success<ReturnType<typeof CapturePlatformLive>>,never>
  const layer=makeQualifiedCapturePlatformLayer(()=>runtime,Cause.squash,{makeAbortController:()=>new AbortController(),snapshot:()=>{throw Error('stock snapshot forbidden')}}).pipe(Layer.provide(NodeServices.layer),Layer.provideMerge(Logger.layer([logger])))
  runtime=ManagedRuntime.make(layer)
  try {
    const files=runtime.runSync(CaptureFiles)
    expect(runtime.runSync(files.readText(fileURLToPath(import.meta.url),{sync:true}))).toContain('makeQualifiedCapturePlatformLayer')
    expect(runtime.runSync(CaptureHost).snapshot).toBe(platformRuntime.runSync(CaptureHost).snapshot)
    const timers=runtime.runSync(CaptureTimers)
    runtime.runSync(timers.defer(Effect.logInfo('deferred receiver')))
    expect(trace).toEqual([])
    await Promise.resolve()
    expect(trace.some(value=>value.includes('deferred receiver'))).toBe(true)
    let finish:()=>void=()=>{}
    const completed=new Promise<void>(resolve=>{finish=resolve})
    const process=runtime.runSync(DownloadProcess)
    runtime.runSync(process.start({command:node,argv:['-e',"process.stdout.write('fixture')"],env:undefined,extendEnv:false,cwd:undefined,detached:false,windowsHide:true,stdin:'ignore',stdout:'pipe',stderr:'pipe'}, {abort:Effect.void,emit:event=>event._tag==='stdout'?Effect.logInfo('process receiver'):event._tag==='complete'?Effect.sync(finish):Effect.void}))
    await completed
    expect(trace.some(value=>value.includes('process receiver'))).toBe(true)
    let fired=false
    const cancel=runtime.runSync(timers.after(0,Effect.sync(()=>{fired=true}),{keepAlive:false}))
    runtime.runSync(cancel)
    await new Promise(resolve=>setTimeout(resolve,10))
    expect(fired).toBe(false)
  } finally {await runtime.dispose()}
})
for(const keepAlive of [false,true])it(`qualified timer retains native event-loop reference policy: ${keepAlive}`,()=>{
  const code=`import * as NodeServices from '@effect/platform-node/NodeServices';import * as Effect from 'effect/Effect';import * as Cause from 'effect/Cause';import * as Layer from 'effect/Layer';import * as ManagedRuntime from 'effect/ManagedRuntime';import {CaptureTimers} from './packages/browser-capture/src/CaptureTimers.service.ts';import {makeQualifiedCapturePlatformLayer} from './packages/browser-capture-legacy/src/PlatformPrimitives.entry.ts';let runtime;const layer=makeQualifiedCapturePlatformLayer(()=>runtime,Cause.squash,{makeAbortController:()=>new AbortController(),snapshot:()=>{throw Error('stock snapshot forbidden')}}).pipe(Layer.provide(NodeServices.layer));runtime=ManagedRuntime.make(layer);runtime.runSync(runtime.runSync(CaptureTimers).after(${keepAlive?1:2000},Effect.sync(()=>process.stdout.write('fired')),{keepAlive:${keepAlive}}));`
  const result=spawnSync(node,['--import','tsx','--input-type=module','-e',code],{cwd:root,encoding:'utf8',timeout:10000})
  expect(result.status).toBe(0)
  expect(result.stdout).toBe(keepAlive?'fired':'')
})
it('deferred callback defects preserve the original unhandled failure policy',()=>{
 const code=`import * as NodeServices from '@effect/platform-node/NodeServices';import * as Effect from 'effect/Effect';import * as Cause from 'effect/Cause';import * as Layer from 'effect/Layer';import * as ManagedRuntime from 'effect/ManagedRuntime';import {CaptureTimers} from './packages/browser-capture/src/CaptureTimers.service.ts';import {makeQualifiedCapturePlatformLayer} from './packages/browser-capture-legacy/src/PlatformPrimitives.entry.ts';let runtime;const layer=makeQualifiedCapturePlatformLayer(()=>runtime,Cause.squash,{makeAbortController:()=>new AbortController(),snapshot:()=>{throw Error('stock snapshot forbidden')}}).pipe(Layer.provide(NodeServices.layer));runtime=ManagedRuntime.make(layer);runtime.runSync(runtime.runSync(CaptureTimers).defer(Effect.sync(()=>{throw new TypeError('qualification sentinel')})));`
 const result=spawnSync(node,['--import','tsx','--input-type=module','-e',code],{cwd:root,encoding:'utf8',timeout:10000})
 expect(result.status).toBe(1)
 expect(result.stderr).toContain('TypeError: qualification sentinel')
})
