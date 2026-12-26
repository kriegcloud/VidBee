// Runs inside the launch test's sandbox: node launch-driver.mjs <result file>
// Opens the main pages over the DevTools protocol. Ends with 1 when a page is empty, shows an alert or throws.
import { writeFileSync } from "node:fs"
import { setTimeout as delay } from "node:timers/promises"

const until = async (attempt, seconds, what) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await delay(250)) {
    const value = await attempt()
    if (value) return value
  }
  throw new Error(`Timed out: ${what}`)
}

const page = await until(
  async () => {
    try {
      const targets = await (await fetch("http://127.0.0.1:9230/json")).json()
      return targets.find((target) => target.type === "page" && !target.url.startsWith("devtools"))
    } catch {
      return undefined // The app does not listen yet.
    }
  },
  60,
  "the app window"
)

const socket = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((resolve, reject) => {
  socket.onopen = resolve
  socket.onerror = () => reject(new Error("The DevTools connection failed"))
})
const waiting = {}
const problems = []
let id = 0
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data)
  if (message.method === "Runtime.exceptionThrown") {
    const details = message.params.exceptionDetails
    problems.push(`exception: ${(details.exception?.description ?? details.text).slice(0, 300)}`)
  }
  waiting[message.id]?.(message.result)
  delete waiting[message.id]
}
const send = (method, params = {}) =>
  new Promise((resolve) => {
    id += 1
    waiting[id] = resolve
    socket.send(JSON.stringify({ id, method, params }))
  })
const evaluate = async (expression) =>
  (await send("Runtime.evaluate", { expression, returnByValue: true }))?.result?.value

await send("Runtime.enable")
await until(() => evaluate("document.querySelector('#root')?.innerText.length > 40"), 60, "the first page")

const pages = {}
for (const route of ["/", "/parties", "/subscriptions", "/transcripts", "/chat", "/settings"]) {
  await evaluate(`location.hash = '#${route}'`)
  await delay(4000)
  const seen = await evaluate(`({
    characters: document.querySelector('#root').innerText.trim().length,
    alerts: [...document.querySelectorAll('[role=alert]')].map((alert) => alert.innerText.trim()).filter(Boolean),
    parties: new Set([...document.querySelectorAll('.party-page a[href*="parties/"]')].map((link) => link.href)).size
  })`)
  pages[route] = seen
  if (seen === undefined || seen.characters < 40) problems.push(`${route} is empty`)
  for (const alert of seen?.alerts ?? []) problems.push(`${route}: ${alert.slice(0, 200)}`)
}
writeFileSync(
  process.argv[2],
  JSON.stringify({ partiesListed: pages["/parties"]?.parties, pages, problems }, null, 2)
)
process.exit(problems.length > 0 ? 1 : 0)
