import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

// Read only children of this harness's verified app in its private PID namespace.
async function worker(owned) {
  const children = await fs.readFile(`/proc/${owned.appPid}/task/${owned.appPid}/children`, 'utf8')
  for (const id of children.trim().split(' ').filter(Boolean)) {
    try {
      const command = await fs.readFile(`/proc/${id}/cmdline`, 'utf8')
      if (!command.includes('/face-recognition/worker.py')) continue
      const stat = (await fs.readFile(`/proc/${id}/stat`, 'utf8')).split(' ')
      const status = await fs.readFile(`/proc/${id}/status`, 'utf8')
      return { id, ticks: Number(stat[13]) + Number(stat[14]), nice: Number(stat[18]),
        stopped: stat[2] === 'T', peakKiB: Number(status.match(/VmHWM:\s+(\d+)/)?.[1] ?? 0) }
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error
    }
  }
}

export async function measureFaceLoad({ u, owned, readDb, until, refresh, selector, click, count }) {
  const bytes = () => readDb(owned, 'parties.db', db =>
    db.prepare('SELECT page_count * page_size n FROM pragma_page_count, pragma_page_size').get().n)
  const initial = bytes()
  await click('enable')
  await until('new video and image completed', () => count("face_job WHERE state='complete'") === 2, 90000)
  assert.equal(count('face_job'), 2, 'historical jobs started without a backfill request')
  const started = performance.now()
  await click('scan')
  await until('all old items queued', () => count('face_job') === 66, 30000)
  await until('all eligible media scanned', () => {
    assert.equal(count("face_job WHERE state='failed'"), 0)
    return count("face_job WHERE state='complete'") === 66
  }, 240000)
  const seconds = (performance.now() - started) / 1000
  const growth = bytes() - initial
  assert.equal(count('face_sample WHERE staging IS NOT NULL'), 0)
  assert.equal(count('face_job'), 66)
  process.stdout.write(`Backfill ${JSON.stringify({ images: 64, seconds, growth })}\n`)
  await refresh('video on screen', () => u.count(null, selector('deep')))
  await click('deep')
  // The process can appear before Python has lowered its priority.
  const first = await until('low priority deep scan worker', async () => {
    const row = await worker(owned)
    return row?.nice > 0 ? row : null
  })
  assert(first.nice > 0)
  const measure = async (phase) => {
    const samples = []
    const delays = []
    for (let index = 0; index < 20; index++) {
      const start = performance.now()
      const row = await worker(owned)
      assert.equal(row?.id, first.id, 'measurement crossed worker runs')
      samples.push(row)
      await u.view('document.visibilityState')
      delays.push(performance.now() - start)
      await delay(100)
    }
    const result = { phase, ticks: samples.at(-1).ticks - samples[0].ticks,
      stopped: samples.filter(row => row.stopped).length, nice: first.nice,
      peakKiB: samples.at(-1).peakKiB, maxRoundTripMs: Math.round(Math.max(...delays)) }
    process.stdout.write(JSON.stringify(result) + '\n')
    return result
  }
  const config = JSON.parse(await fs.readFile(path.join(owned.run, 'userdata/config.json'), 'utf8'))
  const baseline = await measure('before')
  await u.click(null, { selector: selector('tile') + ':has(.party-face-clock)' })
  await u.first(selector('jump'))
  await until('video loaded', () => u.view('document.querySelector(".party-stage video")?.readyState >= 2'))
  await u.view('document.querySelector(".party-stage video").muted = true')
  await u.view('document.querySelector(".party-stage video").play()')
  await until('video playing', () => u.view('document.querySelector(".party-stage video")?.paused === false'))
  const playing = await measure('playback')
  await u.key('Escape', 27)
  await delay(1100)
  const resumed = await measure('after')
  assert(playing.stopped > 0 && playing.ticks < baseline.ticks && playing.ticks < resumed.ticks)
  if (config.transcriptionProvider === 'local') {
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
    const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
    const endpoint = JSON.parse(await fs.readFile(path.join(owned.run, 'mcp.json'), 'utf8'))
    assert(endpoint.enabled && endpoint.pid === Number(owned.appPid))
    assert(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(endpoint.url))
    const client = new Client({ name: 'offline-load-check', version: '1' })
    const running = () => readDb(owned, 'vidbee.db', db =>
      db.prepare("SELECT count(*) n FROM tasks WHERE kind='transcription' AND status='running'").get().n)
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(endpoint.url), {
        requestInit: { headers: { Authorization: 'Bearer ' + endpoint.token }, redirect: 'error' }
      }))
      const call = (name, args) => client.callTool({ name, arguments: args })
      const setting = await call('get_setting', { key: 'transcriptionProvider' })
      assert.equal(setting.structuredContent.result.value, 'local')
      const result = await call('start_transcription', { downloadId: 'party-audio', force: true })
      assert(!result.isError)
      await until('local speech recognition running', () => running() === 1)
      const transcribing = await measure('transcription')
      assert.equal(running(), 1)
      await call('manage_transcription', { action: 'cancel', downloadId: 'party-audio' })
      await until('fixture transcription stopped', () => !running())
      await delay(1100)
      const after = await measure('after transcription')
      assert(transcribing.stopped > 0 && transcribing.ticks < resumed.ticks && transcribing.ticks < after.ticks)
    } finally {
      await client.close()
    }
  }
  await until('deep scan complete', () => count("face_job WHERE deep=1 AND state='complete'") === 1, 90000)
}
