import { strict as assert } from "node:assert"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { createServer } from "node:net"
import { test } from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { acquireSlot, temporaryFolder } from "./test-slot.mjs"

const GIB = 1024 * 1024
const script = fileURLToPath(new URL("./test-slot.mjs", import.meta.url))
const linux = { skip: process.platform === "linux" ? false : "slots are Linux only" }
const free = (available, total = 64) => () => ({ available: available * GIB, total: total * GIB })
const options = (name, memory, lines = []) => ({
  prefix: `vidbee-test-${process.pid}-${name}`,
  memory,
  report: (line) => lines.push(line),
  retryMs: 5
})
const pending = Symbol("pending")
const settled = (promise) => Promise.race([promise, delay(150, pending)])

test("a fourth run waits, says why, and starts when a slot is given back", linux, async () => {
  const lines = []
  const config = options("count", free(60), lines)
  const held = [await acquireSlot(config), await acquireSlot(config), await acquireSlot(config)]
  const fourth = acquireSlot(config)
  assert.equal(await settled(fourth), pending)
  assert.deepEqual(lines, ["[test-slot] waiting: 3 other test runs are active"])
  await held[1]()
  const release = await fourth
  assert.match(lines[1], /^\[test-slot\] started after \d+ s$/)
  await Promise.all([held[0](), held[2](), release()])
})

test("a second run needs room for the first run as well", linux, async () => {
  const lines = []
  let available = 12
  const config = options("memory", () => free(available)(), lines)
  const first = await acquireSlot(config)
  const second = acquireSlot(config)
  assert.equal(await settled(second), pending)
  assert.deepEqual(lines, ["[test-slot] waiting: 12.0 GiB of memory is free and 14.0 GiB is needed"])
  available = 14
  await Promise.all([first(), (await second)()])
})

test("a machine smaller than the rule still runs one stage", linux, async () => {
  const release = await acquireSlot(options("small", free(2, 5)))
  await release()
})

test("temporary files go to memory where there is room, else stay where they were", () => {
  const folders = ["/disk", "/full-memory", "/memory"]
  assert.equal(temporaryFolder(folders, (folder) => folder === "/memory"), "/memory")
  assert.equal(temporaryFolder(folders, () => true), "/disk")
  assert.equal(temporaryFolder(folders, () => false), "/disk")
  // A folder that cannot be read is no reason to fail.
  assert.equal(temporaryFolder(["/vidbee-no-such-folder"]), "/vidbee-no-such-folder")
})

const wrapped = (args, env = {}) => {
  const { VIDBEE_TEST_SLOT: _held, ...clean } = process.env
  const child = spawn(process.execPath, [script, ...args], { env: { ...clean, ...env }, stdio: ["ignore", "pipe", "pipe"] })
  child.stdout.setEncoding("utf8")
  return child
}
const held = { VIDBEE_TEST_SLOT: "held" }

test("the wrapper keeps the exit code and marks nested commands as held", async () => {
  const child = wrapped([process.execPath, "-e", "console.log(process.env.VIDBEE_TEST_SLOT); process.exitCode = 7"], held)
  let output = ""
  child.stdout.on("data", (text) => { output += text })
  const [code] = await once(child, "close")
  assert.equal(code, 7)
  assert.equal(output.trim(), "held")
})

test("a nested command keeps the temporary folder of its parent", async () => {
  const child = wrapped([process.execPath, "-e", "console.log(process.env.TMPDIR)"], { ...held, TMPDIR: "/vidbee-sandbox" })
  const [output] = await once(child.stdout, "data")
  assert.equal(output.trim(), "/vidbee-sandbox")
})

test("a missing command fails", async () => {
  const [code] = await once(wrapped(["vidbee-no-such-command"], held), "close")
  assert.equal(code, 127)
})

test("an interrupt stops the command before the wrapper exits", async () => {
  const child = wrapped([process.execPath, "-e", "console.log(process.pid); setInterval(() => {}, 1000)"], held)
  const [pid] = await once(child.stdout, "data")
  child.kill("SIGTERM")
  const [code] = await once(child, "close")
  assert.equal(code, 143)
  assert.throws(() => process.kill(Number(pid), 0), { code: "ESRCH" })
})

test("a slot is free again after its process is killed", linux, async () => {
  const name = `vidbee-test-${process.pid}-killed`
  const child = spawn(process.execPath, [
    "-e",
    `require("node:net").createServer().listen("\\0${name}", () => console.log("ready"))`
  ], { stdio: ["ignore", "pipe", "inherit"] })
  await once(child.stdout, "data")
  child.kill("SIGKILL")
  await once(child, "close")
  const server = createServer().listen(`\0${name}`)
  await once(server, "listening")
  server.close()
})
