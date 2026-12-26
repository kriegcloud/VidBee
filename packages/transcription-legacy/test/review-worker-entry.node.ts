import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {setTimeout as delay} from 'node:timers/promises'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {test} from 'node:test'
const entry=fileURLToPath(new URL('../src/worker/native-entry.ts',import.meta.url))
const legacyEntry=fileURLToPath(new URL('../src/worker/entry.ts',import.meta.url))
const root=resolve(fileURLToPath(new URL('../../../',import.meta.url)))
const launch=(message:unknown,env:NodeJS.ProcessEnv={},options:{entry?:string;backpressure?:boolean}={})=>new Promise<{code:number|null;stdout:string;stderr:string}>((resolve,reject)=>{
 const child=spawn(process.execPath,['--import','tsx',options.entry??entry],{cwd:root,env:{...process.env,...env},stdio:['pipe','pipe','pipe']})
 const stdout:Buffer[]=[];let stderr='';let pending=options.backpressure===true
 child.stdout.on('data',chunk=>{
  stdout.push(chunk);
  if(pending){pending=false;child.stdout.pause();setTimeout(()=>child.stdout.resume(),75)}
 });child.stderr.on('data',chunk=>stderr+=chunk);child.once('error',reject);child.once('close',code=>resolve({code,stdout:Buffer.concat(stdout).toString('utf8'),stderr}));child.stdin.end(JSON.stringify(message)+'\n')
})
test('native worker entry composes fake probe with blocking frame output and clean scope close',{timeout:30000},async()=>{
 const result=await launch({type:'probe'},{VIDBEE_TRANSCRIPTION_BACKEND:'fake'})
 assert.equal(result.code,0);assert.equal(result.stderr,'');assert.deepEqual(JSON.parse(result.stdout),{type:'probe-ok'})
})
test('native worker entry shares seed, checkpoint, fake pipeline and atomic result services',{timeout:30000},async t=>{
 const dir=mkdtempSync(join(tmpdir(),'vidbee-native-worker-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));const seedPath=join(dir,'seed.json');const seed={language:'en',modelVersion:'fixture',asrTier:'minimal',speakers:[],segments:[{speakerKey:null,startMs:0,endMs:1000,text:'fixture speech',confidence:null}]};const raw=JSON.stringify(seed);writeFileSync(seedPath,raw)
 const result=await launch({type:'start',taskId:'fixture',attemptId:'attempt',sourceFilePath:join(dir,'unused-source'),ffmpegPath:'/unused',workDir:dir,modelsDir:join(dir,'models'),skipVad:true,autoSkipAllowed:false,backend:'fake',fingerprint:'fixture',modelVersion:'fixture',asrTier:'minimal',provider:'cpu',speakerCount:1,existingTranscriptPath:seedPath})
 assert.equal(result.code,0,result.stderr);assert.equal(result.stderr,'');const messages=result.stdout.trim().split('\n').map(line=>JSON.parse(line));assert.equal(messages[0].line,'compute.provider=cpu');assert(messages.some(message=>message.type==='partial'));assert.deepEqual(messages.at(-1),{type:'result',resultPath:'pipeline-result.json',durationMs:1000});const payload=JSON.parse(readFileSync(join(dir,'pipeline-result.json'),'utf8'));assert.equal(payload.resultKind,'transcript');assert.equal(payload.segments[0].text,'fixture speech');assert.equal(readFileSync(seedPath,'utf8'),raw)
})

test('packaged worker entry preserves legacy payloads when a Unicode partial fills the pipe', { timeout: 30000 }, async (context) => {
 const directory = mkdtempSync(join(tmpdir(), 'vidbee-worker-pressure-'))
 context.after(() => rmSync(directory, { recursive: true, force: true }))
 const text = 'Élément 差 '.repeat(12).trim()
 const segmentCount = 3_000
 const seedPath = join(directory, 'seed.json')
 writeFileSync(seedPath, JSON.stringify({
  language: 'en',
  modelVersion: 'fixture',
  asrTier: 'minimal',
  speakers: [],
  segments: Array.from({ length: segmentCount }, (_, index) => ({
   speakerKey: null,
   startMs: index * 10_000,
   endMs: index * 10_000 + 1_000,
   text,
   confidence: null
  }))
 }))
 const run = async (entry: string, target: string) => {
  const workDir = join(directory, target)
  mkdirSync(workDir)
  const result = await launch({
   type: 'start',
   taskId: 'pressure',
   attemptId: 'attempt',
   sourceFilePath: join(directory, 'unused'),
   ffmpegPath: '/unused',
   workDir,
   modelsDir: join(workDir, 'models'),
   skipVad: true,
   autoSkipAllowed: false,
   backend: 'fake',
   fingerprint: 'fixture',
   modelVersion: 'fixture',
   asrTier: 'minimal',
   provider: 'cpu',
   speakerCount: 1,
   existingTranscriptPath: seedPath
  }, {}, { entry, backpressure: true })
  assert.equal(result.code, 0, result.stderr)
  assert.equal(result.stderr, '')
  const output = result.stdout.trim().split('\n').map((line) => JSON.parse(line))
  const partials = output.filter((frame) => frame.type === 'partial')
  assert.equal(partials.length, segmentCount, JSON.stringify(output.at(-1)))
  assert.ok(partials.every((frame) => frame.text === text))
  assert.ok(Buffer.byteLength(result.stdout) > 256 * 1024)
  const file = readFileSync(join(workDir, 'pipeline-result.json'))
  return {
   stdout: createHash('sha256').update(result.stdout).digest('hex'),
   file: createHash('sha256').update(file).digest('hex')
  }
 }
 assert.deepEqual(await run(entry, 'candidate'), await run(legacyEntry, 'base'))
})

test('selected worker retains unread ffprobe pressure and waits for descendant pipe closure', {
 timeout: 30000,
 skip: process.platform !== 'linux'
}, async (context) => {
 const directory = mkdtempSync(join(tmpdir(), 'vidbee-worker-process-'))
 context.after(() => rmSync(directory, { recursive: true, force: true }))
 const source = join(directory, 'source.wav')
 const wav = Buffer.alloc(44 + 32_000)
 wav.write('RIFF', 0)
 wav.writeUInt32LE(wav.length - 8, 4)
 wav.write('WAVEfmt ', 8)
 wav.writeUInt32LE(16, 16)
 wav.writeUInt16LE(1, 20)
 wav.writeUInt16LE(1, 22)
 wav.writeUInt32LE(16_000, 24)
 wav.writeUInt32LE(32_000, 28)
 wav.writeUInt16LE(2, 32)
 wav.writeUInt16LE(16, 34)
 wav.write('data', 36)
 wav.writeUInt32LE(32_000, 40)
 writeFileSync(source, wav)

 for (const mode of ['pressure', 'close']) {
  const run = async (selected: string, target: string) => {
   const workDir = join(directory, mode, target)
   mkdirSync(workDir, { recursive: true })
   const probe = join(workDir, 'probe')
   const conversion = join(workDir, 'conversion')
   const release = join(workDir, 'release')
   const ffmpeg = join(workDir, 'ffmpeg')
   writeFileSync(ffmpeg, `#!/bin/sh
: > '${conversion}'
exec ffmpeg "$@"
`, { mode: 0o755 })
   const behavior = mode === 'pressure'
    // The file appears with its text in it, because the loop below reads it as soon as it exists.
    ? `if timeout 0.4 dd if=/dev/zero bs=16384 count=128 status=none 1>&2; then echo drained > '${probe}.new'; else echo unread > '${probe}.new'; fi
mv '${probe}.new' '${probe}'`
    : `(while [ ! -f '${release}' ]; do sleep 0.01; done) </dev/null &
: > '${probe}'`
   writeFileSync(join(workDir, 'ffprobe'), `#!/bin/sh
case "$*" in *stream=codec_type*)
${behavior}
printf 'audio\n'; exit 0;; esac
exec ffprobe "$@"
`, { mode: 0o755 })
   const result = launch({
    type: 'start',
    taskId: 'process-fixture',
    attemptId: 'attempt',
    sourceFilePath: source,
    ffmpegPath: ffmpeg,
    workDir,
    modelsDir: join(workDir, 'models'),
    skipVad: true,
    autoSkipAllowed: false,
    backend: 'fake',
    fingerprint: 'fixture',
    modelVersion: 'fixture',
    asrTier: 'minimal',
    provider: 'cpu',
    speakerCount: 1
   }, {}, { entry: selected })
   try {
    const deadline = Date.now() + 5_000
    while (!existsSync(probe) && Date.now() < deadline) await delay(10)
    assert.ok(existsSync(probe), `${target} started the ffprobe fixture`)
    if (mode === 'pressure') assert.equal(readFileSync(probe, 'utf8').trim(), 'unread')
    else {
     await delay(100)
     assert.equal(existsSync(conversion), false, `${target} waited for close after raw exit`)
    }
   } finally {
    writeFileSync(release, '')
   }
   const value = await result
   assert.equal(value.code, 0, value.stderr)
   assert.equal(JSON.parse(value.stdout.trim().split('\n').at(-1) ?? '{}').type, 'result', value.stdout)
   return value
  }
  assert.deepEqual(await run(entry, 'candidate'), await run(legacyEntry, 'base'), mode)
 }
})
