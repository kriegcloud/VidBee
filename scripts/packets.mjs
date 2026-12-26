// Reads the packets in explorations/ and goals/.
//
//   bun run packets                          where every exploration and goal stands
//   bun run packets show <packet>            one packet: its files, its goals, the decisions that name it
//   bun run packets decisions [<packet>]     the decisions, one line each
//       --open          still waiting for an answer
//       --against       answered differently from the recommendation
//       --unconfirmed   chosen by an orchestrator, not confirmed by Benjamin yet
//   bun run packets supersede <decision>     marks the decisions that a new decision replaces
//   bun run packets done <goal>              whether a goal is complete on GitHub's main
//
// A packet is explorations/<slug> or goals/<slug>. `packets:check` checks their layout.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { basename } from "node:path"
import { parseArgs } from "node:util"
import { acceptanceBoxes, isClosed, openWork, parseDocument, planRows, readDocument } from "./packets-format.mjs"
import { attempt, capture, fetchMain, REPOSITORY } from "./repository.mjs"

const folders = (root) =>
  readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `${root}/${entry.name}`)
    .sort()

const files = (directory) =>
  existsSync(directory)
    ? readdirSync(directory, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => `${entry.parentPath}/${entry.name}`)
        .sort()
    : []

const list = (value) => (Array.isArray(value) ? value : value === undefined ? [] : [value])
/** `goals/<slug>#7` and `explorations/<slug>/decisions/<date>#part` name a place inside a target. */
const target = (reference) => String(reference).split("#")[0]

const read = (file) => {
  const document = readDocument(file)
  if (document.error || !document.data) {
    throw new Error(`${file}: ${document.error ?? "empty frontmatter"}. Run bun run packets:check`)
  }
  return document
}

const readDecisions = () =>
  folders("explorations").flatMap((packet) =>
    files(`${packet}/decisions`).map((file) => ({ id: file.slice(0, -3), packet, data: read(file).data }))
  )

const packetName = (value) => {
  const name = value.replace(/^\.\//, "").replace(/\/+$/, "")
  if (!/^(explorations|goals)\/[^/]+$/.test(name) || !existsSync(name)) {
    throw new Error(`No packet ${value}. Name it as explorations/<slug> or goals/<slug>`)
  }
  return name
}

const standing = (packet) => {
  if (packet.startsWith("explorations/")) {
    const { data } = read(`${packet}/README.md`)
    const open = readDecisions().filter((decision) => decision.packet === packet && decision.data.state === "open")
    const waiting = open.length ? `, ${open.length} open decision${open.length === 1 ? "" : "s"}` : ""
    return `${packet}: ${data.status}, ${data.stage}${waiting}. Next: ${data.next}`
  }
  const { data, prose } = read(`${packet}/SPEC.md`)
  const steps = planRows(read(`${packet}/PLAN.md`).prose)
  const boxes = acceptanceBoxes(prose)
  const closed = steps.filter(isClosed).length
  const checked = boxes.filter((box) => box.checked).length
  return `${packet}: ${data.status}, steps ${closed}/${steps.length}, acceptance ${checked}/${boxes.length}`
}

const decisionLine = ({ id, data }) => {
  const answer = data.state === "open" ? "open" : `${data.state}, ${data.chose}`
  return `${id} (${answer}): ${data.title}`
}

/** One step of a goal counts as the goal. */
const names = (decision, packet) => decision.packet === packet || target(decision.data.decides) === packet

const show = (packet) => {
  const lines = [standing(packet), "", "Files:", ...files(packet).map((file) => `  ${file}`)]
  const goals = folders("goals").map((goal) => ({ goal, data: read(`${goal}/SPEC.md`).data }))
  const related = goals.filter(({ data }) => data.from === packet || data.carriedFrom === packet)
  if (related.length) lines.push("", "Goals:", ...related.map(({ goal }) => `  ${standing(goal)}`))
  const own = goals.find(({ goal }) => goal === packet)?.data
  if (own) lines.push("", `From: ${[own.from, own.carriedFrom].filter(Boolean).join(", ")}`)
  const decisions = readDecisions().filter((decision) => names(decision, packet))
  if (decisions.length) lines.push("", "Decisions:", ...decisions.map((line) => `  ${decisionLine(line)}`))
  return lines
}

const listDecisions = (packet, { open, against, unconfirmed }) => {
  const decisions = readDecisions()
  const confirmed = new Set(decisions.flatMap(({ data }) => list(data.confirms).map(target)))
  return decisions
    .filter((decision) => !packet || names(decision, packet))
    .filter(({ data }) => !open || data.state === "open")
    .filter(({ data }) => !against || (data.state !== "open" && data.answer !== data.recommended))
    .filter(({ data }) => !unconfirmed || (data.state === "answered" && data.chose === "orchestrator"))
    .filter(({ id }) => !unconfirmed || !confirmed.has(id))
    .map(decisionLine)
}

/** Replaces one frontmatter field, in whichever YAML form it was written, or adds it at the end. */
export const setField = (source, key, value) => {
  const [, head, rest] = /^(---\r?\n[\s\S]*?\n)(---(?:\r?\n|$)[\s\S]*)$/.exec(source)
  const line = `${key}: ${value}\n`
  const field = new RegExp(`^${key}:[^\\n]*\\n(?:(?:[ \\t]+|- )[^\\n]*\\n)*`, "m")
  return (field.test(head) ? head.replace(field, () => line) : head + line) + rest
}

const isDecision = (id) => /^explorations\/[^/]+\/decisions\/[^/]+$/.test(id) && existsSync(`${id}.md`)

const supersede = (value) => {
  const id = value.replace(/^\.\//, "").replace(/\.md$/, "")
  if (!isDecision(id)) {
    throw new Error(`No decision ${value}. Name the new file under explorations/<slug>/decisions/`)
  }
  const { data } = read(`${id}.md`)
  const replaced = list(data.supersedes)
  if (data.state !== "answered") throw new Error(`${id} is ${data.state}. Only an answered decision replaces another`)
  if (!replaced.length) throw new Error(`${id} lists nothing under supersedes`)
  const olds = [...new Set(replaced.map(target))]
  const others = olds.filter((old) => old === id || !isDecision(old))
  if (others.length) throw new Error(`${id} supersedes what is not another decision: ${others.join(", ")}`)
  // Every file is read before the first one is written, so a mistake changes nothing.
  const changes = olds.map((old) => {
    const file = `${old}.md`
    const { state, superseded_by } = read(file).data
    if (state === "open") throw new Error(`${old} is open. Answer it, only an answered decision can be replaced`)
    const marks = [...new Set([...list(superseded_by), id])]
    const marked = setField(readFileSync(file, "utf8"), "superseded_by", JSON.stringify(marks))
    // A reference with a #part replaces only that part, so the rest of the old decision still holds.
    const full = replaced.includes(old)
    return { file, full, source: full ? setField(marked, "state", "superseded") : marked }
  })
  for (const { file, source } of changes) writeFileSync(file, source)
  return changes.map(({ file, full }) => `${file}: ${full ? "superseded" : "superseded in part"}`)
}

/** A pull request is a goal's when a part of its branch is the slug, or its title or body names the goal. */
export const belongsTo = (slug, { headRefName, title, body }) =>
  headRefName.split("/").includes(slug) || new RegExp(`goals/${slug}(?![a-z0-9-])`).test(`${title}\n${body}`)

/** What is left of a goal, from main and the open pull requests. Unreadable state is left over too. */
export const goalLeftovers = (slug, { main, pulls, cwd }) => {
  const document = (name) => {
    const source = attempt("git", ["show", `${main}:goals/${slug}/${name}`], cwd)
    return source === undefined ? { error: "is not on main" } : parseDocument(source)
  }
  const spec = document("SPEC.md")
  const plan = document("PLAN.md")
  const broken = Object.entries({ "SPEC.md": spec, "PLAN.md": plan }).filter(([, { error }]) => error)
  if (broken.length) return broken.map(([name, { error }]) => `${name}: ${error}`)
  return [
    ...(spec.data?.status === "done" ? [] : [`SPEC.md has status ${spec.data?.status}, not done`]),
    ...openWork(spec, plan),
    ...pulls
      .filter((pull) => belongsTo(slug, pull))
      .map(({ number, title }) => `pull request #${number} is open: ${title}`)
  ]
}

const openPulls = () => {
  const limit = 1000
  const fields = "number,title,body,headRefName"
  const args = ["pr", "list", "-R", REPOSITORY, "--state", "open", "--limit", `${limit}`, "--json", fields]
  const pulls = JSON.parse(capture("gh", args))
  if (pulls.length === limit) throw new Error(`More than ${limit} open pull requests, so the list is not whole`)
  return pulls
}

const done = (value) => {
  const slug = basename(value)
  if (!/^(?:\.\/)?(?:goals\/)?[a-z0-9-]+\/?$/.test(value)) throw new Error(`Not a goal: ${value}`)
  const left = goalLeftovers(slug, { main: fetchMain(), pulls: openPulls() })
  if (!left.length) return [`goals/${slug}: complete`]
  console.error([...left.map((line) => `- ${line}`), `goals/${slug}: not complete`].join("\n"))
  process.exitCode = 1
  return []
}

const run = () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { open: { type: "boolean" }, against: { type: "boolean" }, unconfirmed: { type: "boolean" } }
  })
  const [command, name, ...extra] = positionals
  const filtered = Object.keys(values).length > 0
  if (extra.length || (filtered && command !== "decisions")) throw new Error("Unexpected arguments")
  if (command === undefined) return [...folders("explorations"), ...folders("goals")].map(standing)
  if (command === "decisions") return listDecisions(name && packetName(name), values)
  const commands = { show: (packet) => show(packetName(packet)), supersede, done }
  if (!Object.hasOwn(commands, command)) throw new Error(`Unknown command ${command}`)
  if (name === undefined) throw new Error(`packets ${command} needs a name`)
  return commands[command](name)
}

if (import.meta.main) {
  try {
    const lines = run()
    if (lines.length) console.log(lines.join("\n"))
  } catch (error) {
    console.error(`packets: ${error.message}`)
    process.exitCode = 1
  }
}
