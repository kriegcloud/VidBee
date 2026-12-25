import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { scratchIO, readinessAbsent } from './scratch-io.mjs'
import { containedLaunch } from './containment.mjs'

test('parent scratch helper refuses planted file/directory symlinks, hardlinks, FIFOs and replaced outputs', async t => {
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),'foundation-parent-')),work=path.join(parent,'foundation-io')
  fs.mkdirSync(work)
  const probe=spawnSync('bwrap',containedLaunch(work,['/usr/bin/true']),{encoding:'utf8'})
  if(probe.status!==0){fs.rmSync(parent,{recursive:true,force:true});t.skip(`Bubblewrap unavailable: ${probe.stderr}`);return}
  try {
    const outside=path.join(parent,'outside');fs.writeFileSync(outside,'unchanged')
    const plant=spawnSync('bwrap',containedLaunch(work,[process.execPath,'--input-type=module','-e',`
      import fs from 'node:fs';import {spawnSync}from'node:child_process';
      fs.symlinkSync(${JSON.stringify(outside)},${JSON.stringify(path.join(work,'link'))});
      fs.symlinkSync(${JSON.stringify(parent)},${JSON.stringify(path.join(work,'directory'))});
      fs.writeFileSync(${JSON.stringify(path.join(work,'regular'))},'replacement');
      fs.linkSync(${JSON.stringify(path.join(work,'regular'))},${JSON.stringify(path.join(work,'hardlink'))});
      if(spawnSync('mkfifo',[${JSON.stringify(path.join(work,'fifo'))}]).status!==0)throw Error('mkfifo');
    `]),{encoding:'utf8'})
    assert.equal(plant.status,0,plant.stderr)
    const io=scratchIO(work)
    for(const name of ['link','directory/outside','hardlink','fifo','regular']) {
      await assert.rejects(io.writeFile(path.join(work,name),'escaped'))
      if(name!=='regular')await assert.rejects(io.readFile(path.join(work,name)))
    }
    await io.writeFile(path.join(work,'owned'),'safe')
    assert.equal(await io.readFile(path.join(work,'owned'),'utf8'),'safe')
    assert.equal(fs.readFileSync(outside,'utf8'),'unchanged')
  } finally {fs.rmSync(parent,{recursive:true,force:true})}
})

test('readiness absence distinguishes planted present entries from missing entries and inspection refusal', async t => {
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),'foundation-readiness-')),work=path.join(parent,'foundation-io')
  fs.mkdirSync(work)
  // The helper always runs inside Bubblewrap. Without it only the authorized diagnostic mode may continue;
  // required containment fails. The mocked refusal case below has its own unconditional test.
  const probe=spawnSync('bwrap',containedLaunch(work,['/usr/bin/true']),{encoding:'utf8',timeout:10_000})
  if(probe.status!==0){
    fs.rmSync(parent,{recursive:true,force:true})
    const reason=`Bubblewrap unavailable: ${probe.error?.message ?? probe.stderr.trim()}`
    if(process.env.VIDBEE_REQUIRE_CONTAINMENT==='1')throw new Error(reason)
    t.skip(reason);return
  }
  try {
    const io=scratchIO(work), file=path.join(work,'mcp.json')
    fs.writeFileSync(file,'{}');fs.linkSync(file,path.join(work,'second-link'))
    assert.equal(await readinessAbsent(io,file),false,'An existing hardlinked readiness entry is present')
    fs.unlinkSync(file);fs.symlinkSync('/outside/not-mounted',file)
    assert.equal(await readinessAbsent(io,file),false,'A symlink entry is present without following it')
    fs.unlinkSync(file)
    assert.equal(await readinessAbsent(io,file),true)
    const refused=Error('inspection refused')
    await assert.rejects(readinessAbsent({access:async()=>{throw refused},exists:async()=>{throw refused}},file),error=>error===refused)
    fs.symlinkSync('/outside',path.join(work,'directory'))
    await assert.rejects(readinessAbsent(io,path.join(work,'directory/mcp.json')))
  } finally {fs.rmSync(parent,{recursive:true,force:true})}
})

test('readiness inspection refusal propagates', async () => {
  const refused=Error('inspection refused')
  await assert.rejects(readinessAbsent({access:async()=>{throw refused},exists:async()=>{throw refused}},'mcp.json'),error=>error===refused)
})
