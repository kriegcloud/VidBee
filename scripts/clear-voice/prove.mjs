// Plays a video with Clear voice and one with Close-up in the real app, breaks what can break, and prints what came out
// of the player.
//
//   bun run build && node scripts/clear-voice/prove.mjs [--minutes 1] [--app <linux-unpacked>]
//
// The app gets a new profile in the temporary folder, runs without a screen and stays silent. It fetches the model once,
// 10 MB. Needs ffmpeg and espeak-ng for the video. `--app` takes a packaged app in place of the last build.
//
// Where agents run tests, put `systemd-run --user --scope --slice=app.slice` in front of `node`. The app then has its own
// share of the processors, like an installed one. Without it Clear voice may stop, because its process waits too long.
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { availableParallelism, loadavg, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { setTimeout as wait } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"

const { values: options } = parseArgs({
  options: { app: { type: "string" }, minutes: { default: "1", type: "string" } }
})
const root = fileURLToPath(new URL("../../", import.meta.url))
const desktop = join(root, "apps/desktop")
const require = createRequire(join(desktop, "package.json"))
const { _electron } = require("playwright-core")

const RATE = 48_000
/** The numbers of a frame are for 10 ms. */
const FRAME = RATE / 100
/** The sound of the cleaning comes 95 ms later than the video, which is 9.5 frames. */
const LATE = 9
/** Close-up looks this many samples ahead, which is 7 ms. */
const AHEAD = 336
const HOLD = "Hold to hear the original"
const BUTTON = 'button[title="Clear voice and Close-up"]'
/** The numbers that the probe sends for each frame. */
const NUMBERS = 4

const run = mkdtempSync(join(tmpdir(), "clear-voice-"))
process.on("exit", () => rmSync(run, { force: true, recursive: true }))
const models = join(run, "models")
const clip = join(run, "clip.mp4")
/** The player goes on to it, because its name comes later. */
const quiet = join(run, "quiet.mp4")
/** The voice of the clip alone, for the tests with the real model. */
const speech = join(run, "speech.f32")

/**
 * 45 seconds: a voice, a pause, the voice again and a long pause, over steady wind-like noise. Then 18 seconds in a quiet
 * room: a voice, three breaths and three sips. These have no high tones, because Close-up raises those a little anyway.
 */
const makeClips = () => {
  const voice = join(run, "voice.wav")
  const text = "The weather is lovely today. We walked along the river, and then we had lunch near the old bridge."
  execFileSync("espeak-ng", ["-v", "en-us", "-s", "150", "-w", voice, text])
  execFileSync("ffmpeg", ["-v", "error", "-i", voice, "-ar", String(RATE), "-ac", "1", "-f", "f32le", speech])
  execFileSync("ffmpeg", [
    ...["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25:duration=45", "-i", voice],
    ...["-f", "lavfi", "-i", "anoisesrc=color=pink:sample_rate=48000:duration=45:amplitude=0.06:seed=1"],
    "-filter_complex",
    "[1]aresample=48000,volume=0.7,apad=whole_dur=12,asplit[a][b];[b]apad=whole_dur=33[c];[a][c]concat=n=2:v=0:a=1[v];" +
      "[v][2]amix=inputs=2:normalize=0,aformat=channel_layouts=stereo[s]",
    ...["-map", "0", "-map", "[s]", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"],
    ...["-c:a", "aac", "-b:a", "192k", clip]
  ])
  const swell = ([from, length]) => `between(t,${from},${from + length})*sin(PI*(t-${from})/${length})`
  const small = [[9, 1.2], [11.5, 1.2], [14, 1.2], [16, 0.12], [16.4, 0.12], [16.8, 0.12]].map(swell).join("+")
  const hiss = (seed) => `anoisesrc=color=pink:sample_rate=48000:duration=18:amplitude=0.5:seed=${seed}`
  execFileSync("ffmpeg", [
    ...["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=25:duration=18", "-i", voice],
    ...["-f", "lavfi", "-i", hiss(2), "-f", "lavfi", "-i", hiss(3)],
    "-filter_complex",
    "[1]aresample=48000,volume=0.7,atrim=end=7,apad=whole_dur=18[v];" +
      "[2]highpass=300,lowpass=1500,volume=-43dB[room];" +
      `[3]highpass=300,lowpass=1500,asetnsamples=48,volume='0.12*(${small})':eval=frame[small];` +
      "[v][room][small]amix=inputs=3:normalize=0,pan=stereo|c0=c0|c1=c0[s]",
    ...["-map", "0", "-map", "[s]", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"],
    ...["-c:a", "aac", "-b:a", "192k", quiet]
  ])
}

/** Runs in the page before the app. It listens to the sound of the video and to the sound for the speakers. */
const listen = (frame) => {
  const code = `registerProcessor("probe", class extends AudioWorkletProcessor {
    constructor() { super(); this.runs = [0, 0]; this.reset(); this.frames = []
      this.port.onmessage = ({ data }) => { this.raw = [new Float32Array(data), new Float32Array(data)]; this.at = 0 } }
    reset() { this.count = 0; this.in = 0; this.out = 0; this.holes = [0, 0] }
    process([a, b]) {
      const length = 128
      for (let i = 0; i < length; i++) {
        const x = a[0] ? (a[0][i] + (a[1] ?? a[0])[i]) / 2 : 0
        const y = b[0] ? (b[0][i] + (b[1] ?? b[0])[i]) / 2 : 0
        if (this.raw) {
          this.raw[0][this.at] = x; this.raw[1][this.at++] = y
          if (this.at === this.raw[0].length) { this.port.postMessage({ raw: this.raw }); this.raw = null }
        }
        this.in += x * x; this.out += y * y
        for (const [side, value] of [x, y].entries()) {
          this.runs[side] = value === 0 ? this.runs[side] + 1 : 0
          this.holes[side] = Math.max(this.holes[side], this.runs[side])
        }
        if (++this.count === ${frame}) { this.frames.push(this.in / ${frame}, this.out / ${frame}, ...this.holes); this.reset() }
      }
      if (this.frames.length >= 20) { this.port.postMessage({ frames: this.frames }); this.frames = [] }
      return true
    }
  })`
  const probe = { contexts: 0, frames: [], node: null, raw: null }
  window.clearVoiceProbe = probe
  const { connect, disconnect } = AudioNode.prototype
  const speakers = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, "destination").get
  const taps = new WeakMap()
  const sources = []
  const listenTo = () => {
    for (const source of sources) if (probe.node) connect.call(source, probe.node, 0, 0)
  }
  Object.defineProperty(BaseAudioContext.prototype, "destination", {
    get() {
      const known = taps.get(this)
      if (known) return known
      const tap = new GainNode(this)
      taps.set(this, tap)
      probe.contexts += 1
      connect.call(tap, speakers.call(this))
      this.audioWorklet.addModule(`data:text/javascript,${encodeURIComponent(code)}`).then(() => {
        probe.node = new AudioWorkletNode(this, "probe", { numberOfInputs: 2 })
        probe.node.port.onmessage = ({ data }) => {
          if (data.raw) probe.raw = data.raw
          else probe.frames.push(...data.frames)
        }
        connect.call(tap, probe.node, 0, 1)
        connect.call(probe.node, speakers.call(this))
        listenTo()
      })
      return tap
    }
  })
  const take = AudioContext.prototype.createMediaElementSource
  AudioContext.prototype.createMediaElementSource = function (media) {
    const source = take.call(this, media)
    source.disconnect = () => {
      disconnect.call(source)
      if (probe.node) connect.call(source, probe.node, 0, 0)
    }
    sources.push(source)
    listenTo()
    return source
  }
}

const decibels = (power) => 10 * Math.log10(Math.max(power, 1e-12))
const mean = (numbers) => numbers.reduce((sum, number) => sum + number, 0) / numbers.length

/** Frames of the video and what was heard of them, for a sound that comes `late` frames later. */
const pairs = (flat, late) => {
  const frames = []
  for (let at = 0; at + NUMBERS <= flat.length; at += NUMBERS)
    frames.push({ in: flat[at], out: flat[at + 1], own: flat[at + 2], zeros: flat[at + 3] })
  return frames.map(({ out, zeros }, index) => {
    const before = (from, to) => frames.slice(Math.max(0, index - from), Math.max(0, index - to + 1))
    /** The longest hole that the video had there itself. Every jump makes one of 10 to 45 ms. */
    const own = Math.max(0, ...before(late + 2, late - 1).map((frame) => frame.own))
    return {
      /** The quietest moment of the video since then. A level next to a hole says nothing. */
      floor: Math.min(...before(late + 3, 0).map((frame) => frame.in)),
      gap: index <= late || zeros <= own ? 0 : zeros,
      heard: out,
      own,
      sound: late === 0 ? frames[index].in : index <= late ? 0 : (frames[index - late].in + frames[index - late - 1].in) / 2
    }
  })
}

const SOUND = 1e-6
/** The noise of the clip is about -39 dB and its voice is far above that. */
const VOICE = 1e-3

const measure = (frames) => {
  const whole = frames.filter(({ floor }) => floor > SOUND)
  // Half a second without a voice before and after, so its end does not count as noise.
  const noise = whole.filter(
    ({ sound }, index) =>
      whole.slice(Math.max(0, index - 50), index + 50).every((frame) => frame.sound < VOICE) && sound > SOUND
  )
  const voice = whole.filter(({ sound }) => sound > VOICE * 3)
  const change = (part) => decibels(mean(part.map(({ heard }) => heard)) / mean(part.map(({ sound }) => sound)))
  const longest = (name) => Math.max(...frames.map((frame) => frame[name])) / (RATE / 1000)
  return {
    gapMs: longest("gap"),
    noiseDb: change(noise),
    ownGapMs: longest("own"),
    seconds: whole.length / 100,
    voiceDb: change(voice)
  }
}

/** The shift in milliseconds with which the output is most like the video, and how much alike they are, up to 1. */
const delayOf = ([sound, heard]) => {
  let best = { at: 0, likeness: 0 }
  for (let shift = 0; shift < RATE; shift += 1) {
    let [both, first, second] = [0, 0, 0]
    for (let at = RATE; at < RATE * 2; at += 4) {
      const [x, y] = [sound[at], heard[at + shift]]
      both += x * y
      first += x * x
      second += y * y
    }
    const likeness = both / Math.sqrt(first * second)
    if (likeness > best.likeness) best = { at: shift, likeness }
  }
  return { likeness: best.likeness, ms: best.at / (RATE / 1000) }
}

/** What Close-up did to the voice, to the breaths and sips and to the room around them all, in decibels. */
const closeUpLevels = ([sound, heard], volume = 1) => {
  const powers = (samples, start) =>
    Array.from({ length: Math.floor((samples.length - AHEAD) / FRAME) }, (_, index) =>
      mean(samples.slice(start + index * FRAME, start + (index + 1) * FRAME).map((sample) => sample * sample))
    )
  const after = powers(heard, AHEAD)
  const frames = powers(sound, 0).map((power, index) => ({ after: after[index], level: decibels(power / volume ** 2), power }))
  const isVoice = ({ level }) => level > -20
  const rest = frames.slice(frames.findLastIndex(isVoice) + 50)
  // A breath and a word begin and end as quietly as the room, so what is next to one does not count.
  const isRoom = (_, at) => frames.slice(Math.max(0, at - 10), at + 5).every(({ level }) => level < -62)
  const levels = {
    room: frames.filter(isRoom),
    small: rest.filter(({ level }) => level > -52),
    voice: frames.filter(isVoice)
  }
  return Object.fromEntries(
    Object.entries(levels).map(([kind, part]) => {
      const [before, now] = [mean(part.map(({ power }) => power)), mean(part.map((frame) => frame.after))]
      return [kind, { change: decibels(now / before), seconds: part.length / 100 }]
    })
  )
}

const failures = []
const check = (what, passed, value = "") => {
  console.log(`${passed ? "ok    " : "FAILED"} ${what}${value === "" ? "" : `: ${value}`}`)
  if (!passed) failures.push(what)
}

const prove = async (app, page) => {
  const probe = (expression, value) => page.evaluate(expression, value)
  const isPlaying = async () => {
    const at = () => probe(() => document.querySelector("video").currentTime)
    const before = await at()
    await wait(250)
    return (await at()) !== before && !(await probe(() => document.querySelector("video").paused))
  }
  const processes = () =>
    app.evaluate(({ app: electron }) => electron.getAppMetrics().filter(({ name }) => name === "VidBeep Clear voice"))
  const panel = page.locator('[data-slot="popover-content"]')
  const status = panel.locator('[role="status"]')
  const flip = (name = "Clear voice") => page.getByRole("switch", { name }).click()
  const isReady = () => page.getByRole("button", { name: HOLD }).isEnabled()
  /** Wait for something that takes a moment, and tell how long it took. */
  const until = async (test, limit = 5000) => {
    const start = Date.now()
    while (!(await test())) {
      if (Date.now() - start > limit) return null
      await wait(20)
    }
    return Date.now() - start
  }
  const frames = () => probe(() => window.clearVoiceProbe.frames.splice(0))
  const goTo = (second) =>
    probe((to) => {
      document.querySelector("video").currentTime = to
    }, second)
  /** How much of the noise is left in the long pause, in decibels. The next second shows it. */
  const pauseLevel = async () => {
    await wait(400)
    await frames()
    await wait(1000)
    return measure(pairs(await frames(), LATE)).noiseDb
  }
  const about = (value, goal) => Math.abs(value - goal) < 1
  /** The sound thread counts for itself, and tells it when Clear voice goes off. A short hole is covered up and hard to hear. */
  const told = []
  page.on("console", (message) => {
    const [, late, most] = message.text().match(/Clear voice was late for (\d+) ms, at most (\d+) ms/) ?? []
    if (late) told.push({ late: Number(late), most: Number(most) })
  })
  const strongest = async (key) => {
    await panel.locator('[role="slider"], input[type="range"]').focus()
    await page.keyboard.press(key)
  }

  await wait(2000)
  check("the video plays", await isPlaying())
  check("nothing runs before the first use", (await processes()).length === 0 && !existsSync(models))
  check("no sound of its own before the first use", (await probe(() => window.clearVoiceProbe.contexts)) === 0)

  await page.mouse.move(300, 200)
  await page.locator(BUTTON).click()
  const download = "Clear voice could not be downloaded."
  await app.evaluate(() => {
    globalThis.realFetch = globalThis.fetch
    globalThis.fetch = () => Promise.reject(new TypeError("fetch failed"))
  })
  await flip()
  check("without a network it says so", (await until(async () => (await status.innerText()).includes(download))) !== null)
  await app.evaluate(() => {
    globalThis.fetch = async () => new Response(new Uint8Array(10_596_848))
  })
  await flip()
  await wait(100)
  check("a wrong file is refused", (await until(async () => (await status.innerText()).includes(download))) !== null)
  check("the video plays on without it", await isPlaying())
  // The real file, but slow enough to see it come and to change one's mind.
  await app.evaluate(() => {
    globalThis.fetch = async (...request) => {
      const response = await globalThis.realFetch(...request)
      const slow = new TransformStream({
        async transform(chunk, controller) {
          await new Promise((done) => setTimeout(done, (chunk.length / 5_000_000) * 1000))
          controller.enqueue(chunk)
        }
      })
      return new Response(response.body.pipeThrough(slow), response)
    }
  })
  await flip()
  await wait(100)
  await flip()
  await wait(300)
  check("a cancel leaves no message", (await status.innerText()) === "" && (await processes()).length === 0)

  const texts = new Set()
  await flip()
  const first = await until(async () => {
    texts.add((await panel.innerText()).match(/Getting ready…|\d+%/)?.[0])
    return isReady()
  }, 60_000)
  check("the next try works", first !== null, `ready after ${first} ms`)
  check("the download shows how far it is", [...texts].some((text) => /\d+%/.test(text)), [...texts].join(" | "))
  if (first === null) return
  const files = readdirSync(models, { recursive: true }).filter((name) => name.endsWith(".onnx"))
  check("the model is in its folder", files.length === 1, files.join(", "))

  /** Every sample of the next seconds, of the video and of what is heard. */
  const record = async (seconds) => {
    await probe((samples) => {
      window.clearVoiceProbe.raw = null
      window.clearVoiceProbe.node.port.postMessage(samples)
    }, RATE * seconds)
    await until(() => probe(() => window.clearVoiceProbe.raw !== null), seconds * 1000 + 5000)
    return probe(() => window.clearVoiceProbe.raw.map((part) => Array.from(part)))
  }
  await wait(500)
  await goTo(0)
  const delay = delayOf(await record(3))
  check("the sound comes 95 ms later", delay.likeness > 0.8 && Math.abs(delay.ms - 95) < 1, `${delay.ms.toFixed(1)} ms`)

  await frames()
  const usage = []
  const start = Date.now()
  const end = start + Number(options.minutes) * 60_000
  let load = 0
  let step = 0
  const all = []
  while (Date.now() < end && told.length === 0) {
    // A jump, double speed, a jump at double speed, and a long stretch that runs over the end of the video.
    await probe((turn) => {
      const video = document.querySelector("video")
      if (turn % 4 !== 1) video.currentTime = [3, 0, 26, 38][turn % 4]
      video.playbackRate = turn % 4 === 1 || turn % 4 === 2 ? 2 : 1
    }, step++)
    await wait(Math.min(9000, Math.max(0, end - Date.now())))
    const [metric] = await processes()
    if (metric) usage.push(metric)
    load = Math.max(load, loadavg()[0])
    all.push(...(await frames()))
  }
  await probe(() => {
    document.querySelector("video").playbackRate = 1
  })
  console.log(`       up to ${load.toFixed(0)} programs wanted one of the ${availableParallelism()} processors`)
  if (told.length > 0) {
    const [{ late, most }] = told
    const seconds = Math.round((Date.now() - start) / 1000)
    check("it plays on to the end", false, `it stopped in the first ${seconds} s, late for ${late} ms, at most ${most} ms at once`)
    return
  }
  const played = measure(pairs(all, LATE))
  check("it plays on to the end", (await isPlaying()) && (await isReady()), `${played.seconds.toFixed(0)} s measured`)
  check("no gap", played.gapMs === 0, `longest ${played.gapMs.toFixed(2)} ms, and ${played.ownGapMs.toFixed(1)} ms in the video itself`)
  check("the noise is lowered", played.noiseDb < -10, `${played.noiseDb.toFixed(1)} dB`)
  check("the voice stays", Math.abs(played.voiceDb) < 3, `${played.voiceDb.toFixed(1)} dB`)
  const cpu = mean(usage.map((metric) => metric.cpu.percentCPUUsage))
  const memory = Math.max(...usage.map((metric) => metric.memory.workingSetSize)) / 1024
  console.log(`       the process used ${cpu.toFixed(1)}% of the processors that Electron counts and ${memory.toFixed(0)} MB`)

  await flip()
  await until(() => told.length > 0)
  const [{ late, most }] = told
  const part = late / (Number(options.minutes) * 600)
  check("cleaned sound comes in time", part < 1, `late for ${late} ms, ${part.toFixed(2)}% of the time, at most ${most} ms at once`)

  // The long pause has only noise, so the original is easy to tell from the cleaned sound.
  await flip()
  await until(isReady)
  await goTo(20)
  await wait(3600)
  const lowered = await pauseLevel()
  await page.getByRole("button", { name: HOLD }).hover()
  await page.mouse.down()
  const held = await pauseLevel()
  await page.mouse.up()
  const again = await pauseLevel()
  check(
    "holding the button plays the original",
    lowered < -10 && Math.abs(held) < 0.1 && again < -10,
    [lowered, held, again].map((level) => `${level.toFixed(1)} dB`).join(", ")
  )
  await strongest("Home")
  const weak = await pauseLevel()
  check("the slider changes the strength", about(weak, -6), `${weak.toFixed(1)} dB at 6 dB`)
  await page.reload()
  await page.locator("video").waitFor({ state: "attached" })
  await wait(1000)
  check("a new page starts without it, and the process ends", (await until(async () => (await processes()).length === 0)) !== null)
  await page.mouse.move(300, 200)
  await page.locator(BUTTON).click()
  await flip()
  await until(isReady)
  await goTo(20)
  await wait(3600)
  const remembered = await pauseLevel()
  check("and remembers the strength", about(remembered, -6), `${remembered.toFixed(1)} dB`)
  await strongest("End")

  await goTo(30)
  await wait(4000)
  await frames()
  const [{ pid }] = await processes()
  await wait(1000)
  const before = (await probe(() => window.clearVoiceProbe.frames.length)) / NUMBERS
  process.kill(pid, "SIGKILL")
  await wait(2500)
  const heard = pairs(await frames(), 0)
  const back = heard.findIndex(
    (_, index) => index >= before && heard.slice(index, index + 50).every((frame) => frame.heard > frame.floor / 4)
  )
  check("a killed process brings the original back within a second", back >= 0 && back - before < 100, `${((back - before) * 10).toFixed(0)} ms`)
  check("without a gap", measure(heard).gapMs === 0)
  check("and the video plays on", await isPlaying())
  check("and the panel says so", (await status.innerText()).includes("Clear voice stopped."))

  await flip()
  check("it starts again", (await until(isReady)) !== null)
  await goTo(20)
  await wait(3000)
  const [stuck] = await processes()
  process.kill(stuck.pid, "SIGSTOP")
  const noticed = await until(async () => (await status.innerText()).includes("Clear voice stopped."))
  const silent = await pauseLevel()
  check("a process that hangs is noticed after three seconds", noticed > 2500 && noticed < 4000, `${noticed} ms`)
  check("and the original plays", Math.abs(silent) < 0.1 && (await isPlaying()), `${silent.toFixed(1)} dB`)
  process.kill(stuck.pid, "SIGCONT")
  await flip()
  await until(isReady)
  await wait(1000)
  await flip()
  const model = join(models, files[0])
  check("switched off, the process ends", (await until(async () => (await processes()).length === 0, 3000)) !== null)
  const checkDirect = async () => {
    await wait(500)
    await frames()
    await wait(1000)
    const direct = pairs(await frames(), 0).filter(({ sound }) => sound > SOUND)
    const difference = Math.max(...direct.map(({ heard: out, sound }) => Math.abs(decibels(out) - decibels(sound))))
    check(
      "and the video goes straight to the speakers",
      direct.length > 80 && difference < 0.01,
      `${difference.toFixed(3)} dB apart in ${direct.length * 10} ms`
    )
  }
  await checkDirect()
  await goTo(20)
  await wait(500)
  await frames()
  await flip()
  await probe(
    (name) =>
      new Promise((done) => {
        const look = () => {
          const { disabled } = [...document.querySelectorAll("button")].find((button) => button.textContent === name)
          if (disabled) return requestAnimationFrame(look)
          document.querySelector('[role="switch"]').click()
          done()
        }
        look()
      }),
    HOLD
  )
  await wait(700)
  const kept = pairs(await frames(), 0).filter(({ floor }) => floor > SOUND)
  const least = Math.min(...kept.map(({ heard: out, sound }) => decibels(out / sound)))
  check("switched off before it begins, nothing is missing", least > -1, `at worst ${least.toFixed(1)} dB for 10 ms`)

  writeFileSync(model, "damaged")
  await flip()
  check("a damaged model is fetched again", (await until(isReady, 60_000)) !== null)
  // The tests with the real model are skipped where nobody has the files.
  const test = ["--bun", "vitest", "run", "apps/desktop/test/clear-voice.spec.ts", "-t", "the real model"]
  const tests = spawnSync("bunx", test, { cwd: root, encoding: "utf8", env: { ...process.env, VIDBEE_CLEAR_VOICE_MODEL: model, VIDBEE_CLEAR_VOICE_SPEECH: speech } })
  check("the tests with the real model pass", tests.status === 0 && tests.stdout.includes("2 passed"))

  await flip("Close-up")
  check("Close-up takes the place of Clear voice", (await until(async () => (await processes()).length === 0)) !== null)
  check("and plays at once", (await until(isReady)) !== null && !(await page.getByRole("switch", { name: "Clear voice" }).isChecked()))
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "Next video" }).click()
  await until(() => probe(() => decodeURIComponent(document.querySelector("video").src).includes("quiet") && document.querySelector("video").currentTime > 0))
  check("the next video plays with it", (await isPlaying()) && (await page.locator('button[title="Close-up is on"]').count()) === 1)
  await wait(500)
  for (const volume of [0.2, 1]) {
    await probe((value) => {
      document.querySelector("video").volume = value
    }, volume)
    await goTo(0)
    const scene = await record(17)
    const shift = delayOf(scene)
    console.log(`       the player is at ${volume * 100}% of its volume`)
    check("its sound comes 7 ms later", shift.likeness > 0.8 && Math.abs(shift.ms - 7) < 1, `${shift.ms.toFixed(1)} ms`)
    const { room, small, voice } = closeUpLevels(scene, volume)
    const tell = ({ change, seconds }) => `${change.toFixed(1)} dB in ${seconds.toFixed(1)} s`
    check("breaths and sips get louder", small.seconds > 2 && small.change > 6, tell(small))
    check("a voice does not", voice.seconds > 0.5 && Math.abs(voice.change) < 1, tell(voice))
    check("and the room does not", room.seconds > 2 && Math.abs(room.change) < 1, tell(room))
    const loudest = scene[1].reduce((most, sample) => Math.max(most, Math.abs(sample)), 0)
    check("nothing is above the limit", loudest <= 10 ** (-1 / 20), `${(20 * Math.log10(loudest)).toFixed(1)} dB`)
  }
  check("and no process runs for it", (await processes()).length === 0)
  await page.mouse.move(310, 210)
  await page.locator('button[title="Close-up is on"]').click()
  await goTo(0)
  await page.getByRole("button", { name: HOLD }).hover()
  await page.mouse.down()
  await wait(200)
  const original = delayOf(await record(3))
  await page.mouse.up()
  check("holding the button plays the original of it too", original.likeness > 0.999 && original.ms === 0, `${original.ms.toFixed(1)} ms`)
  await flip("Close-up")
  await goTo(0)
  await checkDirect()
}

makeClips()
const home = join(run, "home")
for (const folder of ["home/.config", "home/.cache", "home/.local/share", "userdata", "tmp"])
  mkdirSync(join(run, folder), { recursive: true })
const app = await _electron.launch({
  args: [
    ...["--no-sandbox", "--ozone-platform=headless", "--disable-gpu", "--mute-audio", `--user-data-dir=${join(run, "userdata")}`],
    ...(options.app ? [] : [desktop]),
    clip
  ],
  bypassCSP: true,
  // The last build finds its own programs there. A packaged app must do without.
  cwd: options.app ? run : desktop,
  env: {
    HOME: home,
    LANG: "en_US.UTF-8",
    PATH: "/usr/bin:/bin",
    PULSE_SERVER: process.env.PULSE_SERVER ?? `unix:${process.env.XDG_RUNTIME_DIR}/pulse/native`,
    TMPDIR: join(run, "tmp"),
    VIDBEE_ALLOW_MULTIPLE_INSTANCES: "1",
    VIDBEE_AUTOMATION_DESCRIPTOR: join(run, "automation.json"),
    // Without it, an app that is not packaged takes port 9229 for its debugger, and a second one does not start.
    VIDBEE_E2E: "1",
    VIDBEE_LOCALIZATION_MODELS_DIR: models,
    VIDBEE_MCP_CONFIG: join(run, "mcp.json"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_DATA_HOME: join(home, ".local/share"),
    XDG_RUNTIME_DIR: join(home, ".cache")
  },
  executablePath: options.app ? resolve(options.app, "vidbee") : require("electron"),
  timeout: 30_000
})
const main = app.process()
// The app tells there what went wrong.
for (const stream of [main.stdout, main.stderr])
  stream.on("data", (chunk) => {
    for (const line of String(chunk).split("\n")) if (/clear voice/i.test(line)) console.log(`       app: ${line.slice(0, 600)}`)
  })
try {
  // The main window opens too, sometimes as the first one.
  const find = () => app.windows().find((window) => window.url().includes("#/videos"))
  for (let tries = 0; !find() && tries < 150; tries++) await wait(100)
  const page = find()
  page.setDefaultTimeout(5000)
  page.on("console", (message) => {
    if (message.type() === "error") console.log(`       page: ${message.text().slice(0, 300)}`)
  })
  await page.locator("video").waitFor({ state: "attached" })
  await app.context().addInitScript(listen, FRAME)
  // Without a screen the window is as small as it may be, and the button hides then.
  await app.evaluate(({ BrowserWindow }) => {
    for (const window of BrowserWindow.getAllWindows()) window.setSize(1000, 640)
  })
  await page.reload()
  await page.locator("video").waitFor({ state: "attached" })
  await prove(app, page)
} catch (error) {
  for (const window of app.windows()) console.log(`${window.url()}\n${(await window.locator("body").innerText()).slice(0, 500)}`)
  throw error
} finally {
  // An app that does not close must not keep this script open.
  await Promise.race([app.close(), wait(5000)])
  main.kill("SIGKILL")
}
console.log(failures.length === 0 ? "\nEverything holds." : `\n${failures.length} failed: ${failures.join(", ")}`)
process.exitCode = failures.length === 0 ? 0 : 1
