// Bounds the memory of test runs on one machine, across worktrees and agents.
//
//   node scripts/test-slot.mjs <command> [args...]   run a command in a slot
//   vitest.config.cjs `globalSetup`                  hold a slot for a Vitest run
//
// A slot is a Linux abstract socket. The kernel frees it when its process ends,
// however it ends, so there is no lock file to go stale. Only one stage holds a
// slot at a time, so free memory is checked again before each one.
import { spawn } from "node:child_process"
import { readFileSync, realpathSync } from "node:fs"
import { createServer } from "node:net"
import { constants } from "node:os"
import { fileURLToPath } from "node:url"

const SLOTS = 3
/** The most one stage should use. See the test rule in AGENTS.md. */
const STAGE_KIB = 4 * 1024 * 1024
/**
 * Left free for everything else on the machine. It is above the level where earlyoom
 * starts to end processes, which was 4.8 GiB on a 128 GiB workstation and took Node first.
 */
const RESERVE_KIB = 6 * 1024 * 1024
const REPORT_MS = 30_000

/** Set while a slot is held, so nested test commands do not wait for their parent. */
const HELD = "VIDBEE_TEST_SLOT"

/**
 * Rolldown starts one thread per processor, and each keeps its own memory. On 48
 * processors a renderer build took 1 GiB more than with four threads, in no less time.
 */
export const limitThreads = (env) => {
  env.RAYON_NUM_THREADS ??= "4"
  env.TOKIO_WORKER_THREADS ??= "4"
  return env
}

const readMemory = () => {
  const text = readFileSync("/proc/meminfo", "utf8")
  const field = (name) => Number(new RegExp(`^${name}:\\s+(\\d+)`, "m").exec(text)?.[1])
  return { available: field("MemAvailable"), total: field("MemTotal") }
}

/** Hold an abstract socket name, or resolve with undefined while another process holds it. */
export const listen = (name) =>
  new Promise((resolve, reject) => {
    const server = createServer((socket) => socket.destroy())
    server.once("error", (error) => (error.code === "EADDRINUSE" ? resolve(undefined) : reject(error)))
    // `exclusive` keeps a cluster worker from sharing its parent's socket.
    server.listen({ path: `\0${name}`, exclusive: true }, () => {
      server.unref()
      resolve(server)
    })
  })

const close = (server) => new Promise((resolve) => server.close(resolve))

const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))

const gib = (kib) => `${(kib / 1024 / 1024).toFixed(1)} GiB`

/** Take a slot now, or return why there is none. */
const tryAcquire = async (prefix, memory) => {
  // Try every slot, not only the first free one, to count the other runs.
  const servers = []
  for (let index = 0; index < SLOTS; index += 1) servers.push(await listen(`${prefix}-${index}`))
  const [mine, ...spare] = servers.filter(Boolean)
  const others = SLOTS - servers.filter(Boolean).length
  await Promise.all(spare.map(close))
  if (mine === undefined) return { reason: `${SLOTS} other test runs are active` }
  const { available, total } = memory()
  // The other runs may not have reached their peak yet, so keep room for them too.
  const needed = RESERVE_KIB + STAGE_KIB * (others + 1)
  // A machine that is too small for the rule still runs one stage at a time.
  if (available >= needed || (others === 0 && total < needed)) return { release: () => close(mine) }
  await close(mine)
  return { reason: `${gib(available)} of memory is free and ${gib(needed)} is needed` }
}

/** Wait for a slot. Returns the function that gives it back. */
export const acquireSlot = async ({
  prefix = "vidbee-test-slot",
  memory = readMemory,
  report = (line) => process.stderr.write(`${line}\n`),
  retryMs = 1000
} = {}) => {
  const started = Date.now()
  let reported = Number.NEGATIVE_INFINITY
  for (;;) {
    const attempt = await tryAcquire(prefix, memory)
    if (attempt.release !== undefined) {
      if (Number.isFinite(reported)) {
        report(`[test-slot] started after ${Math.round((Date.now() - started) / 1000)} s`)
      }
      return attempt.release
    }
    if (Date.now() - reported >= REPORT_MS) {
      reported = Date.now()
      report(`[test-slot] waiting: ${attempt.reason}`)
    }
    // Uneven delays keep two waiting runs from checking at the same moment forever.
    await wait(retryMs * (1 + Math.random()))
  }
}

const needsSlot = () => process.platform === "linux" && process.env[HELD] === undefined

/** Vitest global setup. The returned function is the teardown. */
export default async function setup(project) {
  limitThreads(process.env)
  if (!needsSlot() || project.config.watch) return undefined
  const release = await acquireSlot()
  process.env[HELD] = "held"
  return async () => {
    delete process.env[HELD]
    await release()
  }
}

const run = async ([command, ...args]) => {
  if (command === undefined) {
    process.stderr.write("Usage: node scripts/test-slot.mjs <command> [args...]\n")
    return 2
  }
  // The slot stays with this process until it exits, after the command has.
  if (needsSlot()) await acquireSlot()
  const child = spawn(command, args, { stdio: "inherit", env: limitThreads({ ...process.env, [HELD]: "held" }) })
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal))
  return new Promise((resolve) => {
    child.once("error", (error) => {
      process.stderr.write(`[test-slot] ${error.message}\n`)
      resolve(127)
    })
    child.once("exit", (code, signal) => resolve(code ?? 128 + constants.signals[signal]))
  })
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(await run(process.argv.slice(2)))
}
