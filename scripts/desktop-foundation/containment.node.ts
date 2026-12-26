import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import os from 'node:os'
import net from 'node:net'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { containedLaunch, systemMounts } from './containment.mjs'

const parent=fs.mkdtempSync(path.join(os.tmpdir(),'foundation-boundary-'))
const work=path.join(parent,'foundation-owned');fs.mkdirSync(work)
const probe=spawnSync('bwrap',containedLaunch(work,['/usr/bin/true']),{encoding:'utf8',timeout:10_000})
const unavailable=probe.error?`Bubblewrap cannot start: ${probe.error.message}`:probe.status===0?false:`Bubblewrap cannot contain: ${probe.stderr.trim()}`
if(process.env.VIDBEE_REQUIRE_CONTAINMENT==='1'&&unavailable!==false)throw new Error(unavailable)

test('system directories follow the layout of the host and never leave /usr', () => {
  const host=path.join(parent,'layout')
  const layout=links=>{
    fs.rmSync(host,{recursive:true,force:true});fs.mkdirSync(host)
    for(const [name,target] of Object.entries(links)) target?fs.symlinkSync(target,path.join(host,name)):fs.mkdirSync(path.join(host,name))
    return systemMounts(host)
  }
  const links=lib64=>['--symlink','usr/bin','/bin','--symlink','usr/lib','/lib','--symlink',lib64,'/lib64']
  assert.deepEqual(layout({bin:'usr/bin',lib:'usr/lib',lib64:'usr/lib'}),links('usr/lib'),'Arch')
  assert.deepEqual(layout({bin:'usr/bin',lib:'usr/lib',lib64:'usr/lib64'}),links('usr/lib64'),'Ubuntu')
  assert.deepEqual(layout({bin:'usr/bin',lib:'usr/lib'}).slice(3),['--symlink','usr/lib','/lib'],'A missing directory stays missing')
  assert.deepEqual(layout({bin:null,lib:null}),['--ro-bind',path.join(host,'bin'),'/bin','--ro-bind',path.join(host,'lib'),'/lib'],'Without merged /usr')
  for(const target of ['home/lib','../outside','usr/../home/lib']) assert.throws(()=>layout({lib64:target}),/must link into \/usr/)
})

test('containment denies host reads, pathname sockets, processes, writes and symlink escapes', {skip:unavailable}, async () => {
  const outside=path.join(parent,'outside');fs.writeFileSync(outside,'unchanged')
  fs.symlinkSync(outside,path.join(work,'escape'))
  const server=net.createServer(socket=>socket.destroy()),socketPath=path.join(parent,'host.sock')
  await new Promise(resolve=>server.listen(socketPath,resolve))
  const host=spawn('/usr/bin/sleep',['60'])
  try {
    const result=spawnSync('bwrap',containedLaunch(work,[process.execPath,'--input-type=module','-e',`
      import fs from 'node:fs';import net from 'node:net';import assert from 'node:assert/strict';
      fs.writeFileSync(${JSON.stringify(path.join(work,'inside'))},'owned');
      for(const target of ${JSON.stringify([outside,path.join(work,'escape')])}) {
        assert.throws(()=>fs.writeFileSync(target,'escaped'),e=>['ENOENT','EROFS','EACCES'].includes(e.code));
        assert.throws(()=>fs.readFileSync(target),e=>['ENOENT','EACCES'].includes(e.code));
      }
      assert.throws(()=>fs.readFileSync('/proc/${host.pid}/cmdline'));
      assert.throws(()=>process.kill(${host.pid},0),e=>e.code==='ESRCH');
      assert.throws(()=>process.kill(${host.pid},'SIGTERM'),e=>e.code==='ESRCH');
      await new Promise((resolve,reject)=>{const s=net.connect(${JSON.stringify(socketPath)});s.on('connect',()=>{s.destroy();reject(Error('host socket reachable'))});s.on('error',resolve)});
      for(const target of ['/run/user','/var/run','/tmp/host.sock'])assert(!fs.existsSync(target));
    `]),{encoding:'utf8'})
    assert.equal(result.status,0,result.stderr)
    assert.equal(host.exitCode,null,'Host sentinel was signalled')
    assert.equal(fs.readFileSync(outside,'utf8'),'unchanged')
    assert.equal(fs.readFileSync(path.join(work,'inside'),'utf8'),'owned')
  } finally {host.kill();await new Promise(resolve=>host.once('close',resolve));await new Promise(resolve=>server.close(resolve))}
})
test('packaged runtime has its own disposable temporary directory', {skip:unavailable}, () => {
  const name = path.join(parent, 'outside-runtime')
  fs.writeFileSync(name, 'host')
  const result = spawnSync('bwrap', containedLaunch(work, [process.execPath, '--input-type=module', '-e', `
    import assert from 'node:assert/strict'
    import fs from 'node:fs'
    assert.equal(fs.existsSync(${JSON.stringify(name)}), false)
    const temp = fs.mkdtempSync('/tmp/runtime-')
    fs.writeFileSync(temp + '/inside', 'private')
    process.stdout.write(temp)
  `], [], { privateTmp: true }), {encoding:'utf8'})
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /^\/tmp\/runtime-\w+$/)
  assert.equal(fs.existsSync(result.stdout), false)
})
test.after(()=>fs.rmSync(parent,{recursive:true,force:true}))
