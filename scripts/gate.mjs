// Runs the source checks of .github/workflows/ci.yml on this machine and prints a receipt for a pull request.
//
//   bun run gate               run every step on the committed head, print and save the receipt
//   bun run gate --post <pr>   post the saved receipt of this head on a pull request, without a new run
//
// The packaged Linux build and the extension build are not run here. The receipt says so.
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs"
import { hostname } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"

const REPOSITORY = "kriegcloud/VidBee"
const ROOT = fileURLToPath(new URL("../", import.meta.url))
/** The steps of ci.yml in its order, then the packet checker, which ci.yml does not run. */
export const STEPS = ["check", "test", "port:check", "deps:check", "packets:check"]

const capture = (command, args) => {
  const { status, stdout, stderr, error } = spawnSync(command, args, { cwd: ROOT, encoding: "utf8" })
  if (status !== 0)
    throw new Error(`${command} ${args.join(" ")} failed: ${(error?.message ?? stderr).trim()}`)
  return stdout.trim()
}

const git = (...args) => capture("git", args)

/** Refuses when the tree or the head is not what the receipt would name. */
const requireHead = (head) => {
  const changes = git("status", "--porcelain")
  if (changes !== "")
    throw new Error(`The working tree is not clean, so a receipt would not match the head:\n${changes}`)
  if (git("rev-parse", "HEAD") !== head) throw new Error("The head moved while the gate ran. Run it again")
}

const duration = (seconds) => `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`

export const renderReceipt = ({ head, base, machine, results }) => {
  const failed = results.filter(({ status }) => status !== 0)
  return `Gate receipts for \`${head}\` on \`main\` \`${base}\`

Source checks, run one after the other on ${machine} from a clean tree that contains that \`main\`.

| Step | Result | Time |
| --- | --- | --- |
${results.map(({ step, status, seconds }) => `| \`bun run ${step}\` | ${status === 0 ? "pass" : `**failed**, exit ${status}`} | ${duration(seconds)} |`).join("\n")}

${failed.length === 0 ? "All steps passed." : `${failed.length} of ${results.length} steps failed. This receipt does not say whether they also fail on that \`main\`.`}

**Not run:** the packaged Linux build with its goldens (\`build.yml\`) and the extension build (\`extension-build.yml\`).
`
}

const receiptPath = (head) => join(ROOT, ".cache/gate", `${head}.md`)

const runGate = () => {
  const head = git("rev-parse", "HEAD")
  requireHead(head)
  // The remote is addressed by URL: on some clones `origin` is the upstream project.
  git("fetch", "--quiet", `https://github.com/${REPOSITORY}.git`, "main")
  const base = git("rev-parse", "FETCH_HEAD")
  if (spawnSync("git", ["merge-base", "--is-ancestor", base, head], { cwd: ROOT }).status !== 0) {
    throw new Error(
      `This branch does not contain the current main ${base}. Merge it first, CI tests the merged result`
    )
  }
  const results = STEPS.map((step) => {
    console.error(`[gate] bun run ${step}`)
    const started = performance.now()
    const { status, signal } = spawnSync("bun", ["run", step], {
      cwd: ROOT,
      stdio: ["ignore", "inherit", "inherit"]
    })
    if (signal !== null) throw new Error(`bun run ${step} was stopped by ${signal}`)
    return { step, status, seconds: (performance.now() - started) / 1000 }
  })
  requireHead(head)
  const machine = `${hostname()} (Node ${process.versions.node}, Bun ${capture("bun", ["--version"])})`
  const receipt = renderReceipt({ head, base, machine, results })
  mkdirSync(dirname(receiptPath(head)), { recursive: true })
  writeFileSync(receiptPath(head), receipt)
  console.log(receipt)
  console.error(`[gate] Saved in ${receiptPath(head)}. Post it with: bun run gate --post <pr>`)
  if (results.some(({ status }) => status !== 0)) process.exitCode = 1
}

const post = (pr) => {
  if (!/^\d+$/.test(pr)) throw new Error("--post needs the number of a pull request")
  const head = capture("gh", [
    "pr",
    "view",
    pr,
    "-R",
    REPOSITORY,
    "--json",
    "headRefOid",
    "--jq",
    ".headRefOid"
  ])
  if (!existsSync(receiptPath(head))) {
    throw new Error(
      `No receipt for ${head}, the head of pull request ${pr}. Run bun run gate on that commit first`
    )
  }
  console.log(capture("gh", ["pr", "comment", pr, "-R", REPOSITORY, "--body-file", receiptPath(head)]))
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { post: { type: "string" } } })
    if (values.post === undefined) runGate()
    else post(values.post)
  } catch (error) {
    console.error(`gate: ${error.message}`)
    process.exitCode = 1
  }
}
