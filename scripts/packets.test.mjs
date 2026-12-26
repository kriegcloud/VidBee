import { readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, assert, beforeEach, describe, it } from "@effect/vitest"
import { belongsTo, goalLeftovers, setField } from "./packets.mjs"
import { acceptanceBoxes, frozenChange, parseDocument, planRows } from "./packets-format.mjs"
import { makeRepository } from "./test-repository.mjs"

const checker = fileURLToPath(new URL("./packets-check.mjs", import.meta.url))
const commands = fileURLToPath(new URL("./packets.mjs", import.meta.url))
const DECISIONS = "explorations/colors/decisions"

const page = (fields, body) => `---\n${Object.entries(fields).map(([key, value]) => `${key}: ${value}\n`).join("")}---\n\n${body}\n`
const index = page({ type: "Index", title: "Index", description: "Test." }, "# Index")

const decision = (fields = {}, body = "See the [guide](../README.md).") =>
  page(
    {
      type: "Decision",
      title: "Use green",
      date: "2026-01-02",
      state: "answered",
      options: '["Green", "Blue"]',
      recommended: '"Green"',
      chose: "benjamin",
      asked: "dialog",
      answer: '"Green"',
      ...fields
    },
    `## Question\n\nWhich color?\n\n## Answer\n\nGreen.\n\n## Rationale\n\n${body}\n\n## Reverse\n\nAsk again.`
  )

const spec = (status, box = " ") =>
  page(
    { type: "Goal", title: "Paint", description: "Test.", status, from: "explorations/colors" },
    `## Acceptance\n\n- [x] The wall is primed.\n- [${box}] The wall is green.\n\n## Decisions\n\n- [ ] Not acceptance.`
  )

const plan = (...statuses) =>
  page(
    { type: "Plan", title: "Paint", description: "Test." },
    `| # | Step | Status |\n| --- | --- | --- |\n${statuses.map((status, row) => `| ${row + 1} | Paint | ${status} |`).join("\n")}`
  )

const packets = {
  "explorations/README.md": index,
  "goals/README.md": index,
  "explorations/colors/README.md": page(
    { type: "Exploration", title: "Colors", description: "Test.", status: "active", stage: "shape", next: "Nothing." },
    "# Colors"
  ),
  [`${DECISIONS}/2026-01-02-green.md`]: decision(),
  "goals/paint/SPEC.md": spec("active"),
  "goals/paint/PLAN.md": plan("done", "todo")
}

let repository
beforeEach(() => {
  repository = makeRepository()
  repository.commit("packets", packets)
  repository.git("switch", "--quiet", "--create", "work")
})
afterEach(() => repository.remove())

const check = (env = {}) => {
  const { status, stdout, stderr } = repository.run("bun", [checker], { env: { ...repository.env, ...env } })
  return { status, stdout, errors: stderr.trim() }
}
const packet = (...args) => repository.run("bun", [commands, ...args])

describe("packets:check", () => {
  it("accepts a small set of packets", () => {
    assert.deepStrictEqual(check(), { status: 0, stdout: "Packets OK (6 documents)\n", errors: "" })
  })

  it("names the file and the reason of a structural mistake", () => {
    repository.write({
      "goals/paint/PLAN.md": plan("almost", "todo"),
      "explorations/colors/notes.md": "Loose notes",
      "explorations/colors/README.md": page(
        { type: "Exploration", title: "Colors", description: "Test.", status: "active", stage: "shape", next: "Go." },
        "[gone](missing.md)"
      )
    })
    const { status, errors } = check()
    assert.strictEqual(status, 1)
    assert.match(errors, /^goals\/paint\/PLAN\.md:9: invalid Status 'almost'/m)
    assert.match(errors, /^explorations\/colors\/notes\.md: unexpected packet entry$/m)
    assert.match(errors, /^explorations\/colors\/README\.md: broken link missing\.md$/m)
  })

  it("refuses to change a decision that is settled on main, also after a commit", () => {
    repository.commit("rewrite", { [`${DECISIONS}/2026-01-02-green.md`]: decision({ answer: '"Blue"' }) })
    const { status, errors } = check()
    assert.strictEqual(status, 1)
    assert.match(errors, /2026-01-02-green\.md: changes answer, but it is settled on main/)
  })

  it("refuses to remove a decision that is settled on main", () => {
    rmSync(join(repository.root, `${DECISIONS}/2026-01-02-green.md`))
    assert.match(check().errors, /was removed or cannot be read, but it is settled on main/)
  })

  it("lets a decision change until it is on main", () => {
    repository.commit("ask", { [`${DECISIONS}/2026-01-03-blue.md`]: decision({ date: "2026-01-03" }) })
    repository.write({ [`${DECISIONS}/2026-01-03-blue.md`]: decision({ date: "2026-01-03", answer: '"Blue"' }) })
    assert.strictEqual(check().status, 0)
  })

  it("keeps the step numbers of a plan that is on main", () => {
    repository.write({ "goals/paint/PLAN.md": plan("done") })
    assert.match(check().errors, /PLAN\.md: step 2 is on main and must keep its number/)
    repository.write({ "goals/paint/PLAN.md": plan("done", "dropped", "todo") })
    assert.strictEqual(check().status, 0)
  })

  it("refuses a goal that is called done with work left", () => {
    repository.write({ "goals/paint/SPEC.md": spec("done") })
    const { errors } = check()
    assert.match(errors, /^goals\/paint: status is done, but unchecked, SPEC\.md:12: The wall is green\.$/m)
    assert.match(errors, /^goals\/paint: status is done, but step 2 is todo, PLAN\.md:10$/m)
    repository.write({ "goals/paint/SPEC.md": spec("done", "x"), "goals/paint/PLAN.md": plan("done", "done") })
    assert.strictEqual(check().status, 0)
  })

  it("counts open steps without a whole number and those of a second table", () => {
    const later = "\n| Step | Status |\n| --- | --- |\n| Clean up | doing |\n"
    const rows = "| 2a | Sand | todo |\n| **3** | Prime | todo |\n"
    repository.write({ "goals/paint/SPEC.md": spec("done", "x"), "goals/paint/PLAN.md": `${plan("done", "done")}${rows}${later}` })
    const { errors } = check()
    assert.match(errors, /step 2a is todo, PLAN\.md:11$/m)
    assert.match(errors, /step \*\*3\*\* is todo, PLAN\.md:12$/m)
    assert.match(errors, /step Clean up is doing, PLAN\.md:16$/m)
    assert.match(packet().stdout, /^goals\/paint: done, steps 2\/5, acceptance 2\/2$/m)
  })

  it("refuses a decision section that has only the next heading after it", () => {
    const file = `${DECISIONS}/2026-01-03-blue.md`
    const text = decision({ date: "2026-01-03" }, "### Short\n\nIt is calm.")
    repository.write({ [file]: text })
    assert.strictEqual(check().status, 0)
    repository.write({ [file]: text.replace("Green.\n\n", "") })
    assert.strictEqual(check().errors, `${file}: missing decision section Answer`)
  })

  it("says so when there is no main to compare with, and fails on a hosted run", () => {
    repository.git("branch", "--quiet", "--delete", "--force", "main")
    const local = check()
    assert.strictEqual(local.status, 0)
    assert.match(local.stdout, /were not compared with main: no main branch was found/)
    assert.match(check({ CI: "true" }).errors, /^main: no main branch was found, or /m)
  })

  it("compares with the project's main when origin is the upstream project", () => {
    const { git } = repository
    git("remote", "add", "origin", "https://github.com/nexmoe/VidBee.git")
    git("remote", "add", "fork", "git@github.com:kriegcloud/VidBee.git")
    git("update-ref", "refs/remotes/fork/main", "main")
    git("branch", "--quiet", "--delete", "--force", "main")
    repository.write({ [`${DECISIONS}/2026-01-02-green.md`]: decision({ title: "Use blue" }) })
    assert.match(check().errors, /changes title/)
  })
})

describe("packets supersede", () => {
  const next = (supersedes) =>
    decision({ title: "Use blue", date: "2026-01-03", answer: '"Blue"', supersedes: JSON.stringify([supersedes]) })
  const old = `${DECISIONS}/2026-01-02-green`
  const read = () => readFileSync(join(repository.root, `${old}.md`), "utf8")

  it("marks a decision that is replaced in full, once", () => {
    repository.write({ [`${DECISIONS}/2026-01-03-blue.md`]: next(old) })
    const { errors } = check()
    assert.match(errors, /does not name this decision under superseded_by/)
    assert.match(errors, /is replaced in full, so its state must be superseded/)
    assert.strictEqual(packet("supersede", `${DECISIONS}/2026-01-03-blue.md`).stdout, `${old}.md: superseded\n`)
    const marked = read()
    assert.include(marked, `superseded_by: ["${DECISIONS}/2026-01-03-blue"]\n---\n`)
    assert.include(marked, "state: superseded\n")
    assert.strictEqual(check().status, 0)
    packet("supersede", `${DECISIONS}/2026-01-03-blue`)
    assert.strictEqual(read(), marked)
  })

  it("leaves a decision answered when only a part of it is replaced", () => {
    repository.write({ [`${DECISIONS}/2026-01-03-blue.md`]: next(`${old}#trim`) })
    assert.strictEqual(packet("supersede", `${DECISIONS}/2026-01-03-blue`).stdout, `${old}.md: superseded in part\n`)
    assert.include(read(), "state: answered\n")
    assert.strictEqual(check().status, 0)
  })

  it("changes nothing when one of the replaced files is not another answered decision", () => {
    const open = page({ type: "Decision", title: "Which trim?", state: "open" }, "Question: Which trim?")
    repository.write({ [`${DECISIONS}/2026-01-04-trim.md`]: open, [`${DECISIONS}/2026-01-05-loose.md`]: "Loose notes" })
    const refusals = {
      [`${DECISIONS}/2026-01-01-red`]: /is not another decision: .*2026-01-01-red$/m,
      [`${DECISIONS}/2026-01-03-blue`]: /is not another decision: .*2026-01-03-blue$/m,
      "goals/paint/SPEC": /is not another decision: goals\/paint\/SPEC$/m,
      "explorations/colors/README": /is not another decision: explorations\/colors\/README$/m,
      [`${DECISIONS}/2026-01-04-trim`]: /2026-01-04-trim is open\./,
      [`${DECISIONS}/2026-01-05-loose`]: /2026-01-05-loose\.md: missing YAML frontmatter/
    }
    for (const [reference, message] of Object.entries(refusals)) {
      const both = decision({ date: "2026-01-03", supersedes: JSON.stringify([old, reference]) })
      repository.write({ [`${DECISIONS}/2026-01-03-blue.md`]: both })
      const { status, stderr } = packet("supersede", `${DECISIONS}/2026-01-03-blue`)
      assert.strictEqual(status, 1)
      assert.match(stderr, message)
      assert.strictEqual(read(), decision())
    }
  })
})

describe("packets lists", () => {
  it("prints where each packet stands and what names it", () => {
    const { stdout } = packet()
    assert.match(stdout, /^explorations\/colors: active, shape\. Next: Nothing\.$/m)
    assert.match(stdout, /^goals\/paint: active, steps 1\/2, acceptance 1\/2$/m)
    const shown = packet("show", "explorations/colors/").stdout
    assert.match(shown, /Goals:\n {2}goals\/paint: active/)
    assert.match(shown, /Decisions:\n {2}explorations\/colors\/decisions\/2026-01-02-green \(answered, benjamin\): Use green/)
  })

  it("filters decisions by who chose, against what, and whether they are open", () => {
    const open = page(
      { type: "Decision", title: "Which trim?", date: "2026-01-04", state: "open", options: '["A", "B"]', recommended: '"A"' },
      "Question: Which trim?"
    )
    const delegated = { chose: "orchestrator", asked: "delegated" }
    repository.write({
      [`${DECISIONS}/2026-01-04-trim.md`]: open,
      [`${DECISIONS}/2026-01-05-brush.md`]: decision({ date: "2026-01-05", answer: '"Blue"', ...delegated }),
      [`${DECISIONS}/2026-01-06-tape.md`]: decision({ date: "2026-01-06", ...delegated }),
      [`${DECISIONS}/2026-01-07-yes.md`]: decision({
        date: "2026-01-07",
        confirms: `["${DECISIONS}/2026-01-06-tape"]`
      })
    })
    assert.strictEqual(check().status, 0)
    const ids = (...args) =>
      [...packet("decisions", ...args).stdout.matchAll(/decisions\/(\S+) \(/g)].map(([, id]) => id)
    assert.deepStrictEqual(ids("--open"), ["2026-01-04-trim"])
    assert.deepStrictEqual(ids("--against"), ["2026-01-05-brush"])
    assert.deepStrictEqual(ids("--unconfirmed"), ["2026-01-05-brush"])
    assert.lengthOf(ids("explorations/colors"), 5)
    assert.lengthOf(ids("goals/paint"), 0)
    // A ruling that was replaced needs no confirmation any more.
    const replaced = { ...delegated, date: "2026-01-05", state: "superseded", superseded_by: '["x"]' }
    repository.write({ [`${DECISIONS}/2026-01-05-brush.md`]: decision(replaced) })
    assert.deepStrictEqual(ids("--unconfirmed"), [])
  })

  it("refuses an unknown command, packet or option", () => {
    for (const args of [["finish"], ["show"], ["show", "goals/none"], ["show", "goals/paint", "--open"]]) {
      const { status, stdout, stderr } = packet(...args)
      assert.strictEqual(status, 1)
      assert.strictEqual(stdout, "")
      assert.match(stderr, /^packets: /)
    }
  })
})

describe("packets done", () => {
  const leftovers = (pulls = []) => goalLeftovers("paint", { main: "main", pulls, cwd: repository.root })
  const pull = { number: 7, title: "feat: paint", body: "", headRefName: "feat/other" }

  it("lists what main still leaves open and does not read the branch", () => {
    repository.commit("claim", { "goals/paint/SPEC.md": spec("done", "x"), "goals/paint/PLAN.md": plan("done", "done") })
    assert.deepStrictEqual(leftovers(), [
      "SPEC.md has status active, not done",
      "unchecked, SPEC.md:12: The wall is green.",
      "step 2 is todo, PLAN.md:10"
    ])
    repository.git("branch", "--force", "main", "work")
    assert.deepStrictEqual(leftovers(), [])
    assert.deepStrictEqual(leftovers([{ ...pull, body: "Part of goals/paint." }]), [
      "pull request #7 is open: feat: paint"
    ])
  })

  it("counts a goal that is not on main as unfinished", () => {
    assert.deepStrictEqual(goalLeftovers("nope", { main: "main", pulls: [], cwd: repository.root }), [
      "SPEC.md: is not on main",
      "PLAN.md: is not on main"
    ])
  })

  it("finds the pull requests of a goal by branch, title or text", () => {
    assert.isTrue(belongsTo("paint", { ...pull, headRefName: "feat/paint" }))
    assert.isTrue(belongsTo("paint", { ...pull, title: "Close goals/paint" }))
    assert.isFalse(belongsTo("paint", { ...pull, body: "goals/paint-roof", headRefName: "feat/paint-roof" }))
  })
})

describe("the document reader", () => {
  const boxes = (body) =>
    acceptanceBoxes(parseDocument(`---\ntype: Goal\n---\n## Acceptance\n${body}`).prose).map(
      ({ line, checked, text }) => [line, checked, text]
    )

  it("reads boxes only from the acceptance section", () => {
    const body = "- [ ] a\n<!-- - [ ] hidden -->\n> - [ ] quoted\n### More\n1. [X] b\n## Later\n- [ ] c"
    assert.deepStrictEqual(boxes(body), [
      [5, false, "a"],
      [9, true, "b"]
    ])
  })

  it("counts a box with any mark but an x as open", () => {
    assert.deepStrictEqual(boxes("- [~] a\n- [-] b\n- [] c\n- [ ]\n- [x](link.md)"), [
      [5, false, "a"],
      [6, false, "b"],
      [7, false, "c"],
      [8, false, ""]
    ])
  })

  it("does not take text for an example when a fence is longer or only inline code", () => {
    const fence = "```"
    assert.deepStrictEqual(boxes(`${fence}md\n- [ ] example\n${fence}\`\n- [ ] a\n${fence}\n- [ ] example\n${fence}`), [
      [8, false, "a"]
    ])
    assert.deepStrictEqual(boxes(`${fence}code${fence} is inline\n- [ ] a\n${fence}\n- [ ] example\n${fence}`), [
      [6, false, "a"]
    ])
  })

  it("numbers steps from the first numbered table and ignores examples and comments", () => {
    const table = (step, status) => `| # | Status |\n| - | - |\n| ${step} | ${status} |\n`
    const example = `\`\`\`\n${table(9, "todo")}\`\`\`\n`
    const comment = `<!--\n${table(8, "todo")}-->\n`
    const { prose } = parseDocument(`---\ntype: Plan\n---\n${example}${comment}${table(1, "done")}\n${table(2, "todo")}`)
    assert.deepStrictEqual(
      planRows(prose).map(({ line, step, status }) => [line, step, status]),
      [
        [16, "1", "done"],
        [20, undefined, "todo"]
      ]
    )
  })

  it("allows a settled decision new link targets and marks, and nothing else", () => {
    const before = parseDocument(decision())
    const change = (fields, body) => frozenChange(before, parseDocument(decision(fields, body)))
    assert.isUndefined(change({ governs: '["a.ts"]' }, "See the [guide](../../moved.md#top)."))
    assert.isUndefined(change({ state: "superseded", superseded_by: '["x"]' }))
    assert.match(change({}, "See the [manual](../README.md)."), /changes its text/)
    assert.match(change({ state: "open" }), /changes state/)
    assert.match(change({ decides: "goals/paint" }), /changes decides/)
    const marked = parseDocument(decision({ superseded_by: '["x"]' }))
    assert.match(frozenChange(marked, before), /drops a superseded_by entry/)
    assert.isUndefined(frozenChange(parseDocument(decision({ state: "open" })), undefined))
  })

  it("replaces a frontmatter field in either YAML form", () => {
    const text = "---\na: 1\nsuperseded_by:\n  - x\n  - y\nb: 2\n---\nsuperseded_by: text\n"
    assert.strictEqual(setField(text, "superseded_by", '["z"]'), '---\na: 1\nsuperseded_by: ["z"]\nb: 2\n---\nsuperseded_by: text\n')
    assert.strictEqual(setField("---\na: 1\n---\n", "b", "$&"), "---\na: 1\nb: $&\n---\n")
    assert.strictEqual(setField("---\r\na: 1\r\n---\r\n", "a", "2"), "---\r\na: 2\n---\r\n")
  })
})
