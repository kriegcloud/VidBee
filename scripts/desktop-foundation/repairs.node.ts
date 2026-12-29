import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sourcePolicy } from './source-policy.mjs'
import { behavior } from './behavior.mjs'
import { locateLifecycleState } from './lifecycle-locators.mjs'
import { lifecycleObservations } from './renderer-lifecycle.mjs'
import { captureOwned } from './owned-process.mjs'

test('outer source policy covers every availability/host/explicit/require combination without observations', () => {
  for (const available of [false,true]) for (const hosted of [false,true]) for (const explicit of [false,true]) for (const required of [false,true]) {
    const env = {GITHUB_ACTIONS: hosted ? 'true' : 'false', VIDBEE_FOUNDATION_UNCONTAINED: explicit ? '1' : '0', VIDBEE_REQUIRE_CONTAINMENT: required ? '1' : '0'}
    if (!available && (required || (!hosted && !explicit))) assert.throws(() => sourcePolicy(available,env), /outer probe/)
    else assert.equal(sourcePolicy(available,env), available ? 'contained' : 'uncontained')
  }
})

test('semantic hook projection retains values, identity, multiplicity and order', () => {
  const original = JSON.parse(fs.readFileSync(new URL('./audit.expected.json',import.meta.url),'utf8'))
  const expected = behavior(original)
  for (const field of ['title','appInfo','share']) {
    const groups = field === 'title' ? [original.lifecycle.title] : original.lifecycle[field]
    for (let index=0;index<groups.length;index++) {
      if (!groups[index].updates.length) continue
      const locate = o => field === 'title' ? o.lifecycle.title.updates : o.lifecycle[field][index].updates
      const refactor=structuredClone(original)
      for (const row of locate(refactor)) row[0] += 7
      assert.deepEqual(behavior(refactor),expected)
      for (const mutation of ['drop','duplicate','wrong-value','wrong-state','reorder']) {
        const changed=structuredClone(original), rows=locate(changed)
        if (mutation==='drop') rows.pop()
        if (mutation==='duplicate') rows.push(rows[0])
        if (mutation==='wrong-value') rows[0][1]='wrong'
        if (mutation==='wrong-state') rows[0][0]='wrong-state'
        if (mutation==='reorder') { if(rows.length<2 || JSON.stringify(rows[0])===JSON.stringify(rows.at(-1))) continue; rows.reverse() }
        assert.notDeepEqual(behavior(changed),expected,`${field}/${index}/${mutation}`)
      }
    }
  }
})

test('capture deadline handles an exited leader with retained output without group signalling', async () => {
  let stopped=0
  const result=await captureOwned(process.execPath,['-e',`const{spawn}=require('node:child_process');spawn(process.execPath,['-e','setTimeout(()=>{},1000)'],{stdio:['ignore',process.stdout,process.stderr]});process.exit(0)`],{timeoutMs:100,stop:async()=>{stopped++}})
  assert.equal(stopped,1)
  assert.equal(result.timedOut,true)
})


test('capture timeout remains failure when asynchronous stop releases retained output after zero exit', async () => {
  const work=fs.mkdtempSync(path.join(os.tmpdir(),'foundation-timeout-')),release=path.join(work,'release')
  let stopped=0
  try {
    const result=await captureOwned(process.execPath,['-e',`const{spawn}=require('node:child_process');spawn(process.execPath,['-e',${JSON.stringify(`const fs=require('node:fs');const poll=setInterval(()=>{if(fs.existsSync(${JSON.stringify(release)})){clearInterval(poll)}},10);setTimeout(()=>process.exit(2),5000).unref()`)}],{stdio:['ignore',process.stdout,process.stderr]});process.exit(0)`],{
      timeoutMs:200,stop:async()=>{stopped++;await new Promise(resolve=>setTimeout(resolve,100));fs.writeFileSync(release,'release');await new Promise(resolve=>setTimeout(resolve,200))}
    })
    assert.equal(stopped,1)
    assert.equal(result.timedOut,true)
    assert.equal(result.code,null)
  } finally {fs.rmSync(work,{recursive:true,force:true})}
})

test('Show Home survives earlier unrelated effects and requires a unique subscription with cleanup', async () => {
  const expected = JSON.parse(fs.readFileSync(new URL('./audit.expected.json',import.meta.url),'utf8'))
  const observe = (change: (source: string) => string) => lifecycleObservations((source,file) =>
    file.endsWith('/app-layout.tsx') ? change(source) : source)
  const registration = 'foundationEvents.on(APP_ICON_SHOW_HOME_CHANNEL,'
  const hook = '  useEffect(() => {'
  const earlier = await observe(source => source.replaceAll(hook,
    `  useEffect(() => { throw Error("unrelated effect") }, [])\n${hook}`))
  assert.deepEqual(structuredClone(earlier.home), expected.lifecycle.home)
  await assert.rejects(observe(source => source.replace(registration, "foundationEvents.on('unused',")),
    /expected one Show Home effect/)
  await assert.rejects(observe(source => source.replace(hook,
    `  useEffect(() => { ${registration} () => {}) }, [])\n${hook}`)),
    /expected one Show Home effect/)
  await assert.rejects(observe(source => source.replace(
    'foundationEvents.removeListener(APP_ICON_SHOW_HOME_CHANNEL, unsubscribe)', 'void unsubscribe')),
    /Show Home listener after cleanup/)
})

test('actual lifecycle observer rejects the same value sequence redirected to unused state', async () => {
  const expected=behavior(JSON.parse(fs.readFileSync(new URL('./audit.expected.json',import.meta.url),'utf8')))
  const changed=await lifecycleObservations((source,file)=>file.endsWith('/TranscriptShareImageDialog.tsx') ? source.replace('  useEffect(() => {','  const [unused, setUnused] = useState(null)\n  useEffect(() => {').replace('setPlatform(value)','setUnused(value)') : source)
  const actual=behavior({...expected,lifecycle:changed})
  assert.notDeepEqual(actual.lifecycle.share,expected.lifecycle.share)
  assert.equal(changed.share.find(item=>item.mode==='success').updates[0][1],'linux')
})

test('lifecycle adapter admits a useRef insertion and rejects missing or ambiguous state bindings', async () => {
  const expected=behavior(JSON.parse(fs.readFileSync(new URL('./audit.expected.json',import.meta.url),'utf8')))
  const changed=await lifecycleObservations((source,file)=>file.endsWith('/title-bar.tsx') ? source.replace('useEffect, useState','useEffect, useState, useRef').replace('  const [isMaximized','  useRef(null)\n  const [isMaximized') : source)
  assert.deepEqual(behavior({...expected,lifecycle:changed}).lifecycle,expected.lifecycle)
  const file='apps/desktop/src/renderer/src/components/ui/title-bar.tsx'
  const source=fs.readFileSync(file,'utf8')
  assert.throws(()=>locateLifecycleState(source.replace('[isMaximized, setIsMaximized]','[renamed, setRenamed]'),file),/adapter needs updating/)
  assert.throws(()=>locateLifecycleState(source+'\nfunction duplicate() { const [isMaximized, setIsMaximized] = useState(false) }',file),/adapter needs updating/)
})
