// Lists the linked worktrees of this clone and removes finished ones by name.
//
//   bun run worktrees                     every linked worktree, and why it stays or that it can go
//   bun run worktrees remove <path>...    removes the named worktrees that can go, and refuses the others
//       --mine    your own task made them, so Git may have written to them a moment ago
//
// Nothing is forced and no branch is deleted. The policy is in docs/branches-and-worktrees.md.
import { existsSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { capture, mainRef } from "./repository.mjs"

const within = (path, folder) => path === folder || path.startsWith(`${folder}/`)
const quietly = (read) => {
  try {
    return read()
  } catch {
    return undefined
  }
}

/** T3 creates and removes the worktrees in this folder itself. Git names a worktree by its real path. */
const T3_FOLDER = join(homedir(), ".t3/worktrees")
const T3_WORKTREES = quietly(() => realpathSync(T3_FOLDER)) ?? T3_FOLDER
/** Git writes on every commit, checkout and fetch. A worktree it wrote to lately may be the start of a task. */
const QUIET_HOURS = 2
/**
 * Ignored files that an install, a build or a download makes again. Git deletes ignored files without
 * asking, so any other one keeps its worktree. `.cache/` is such a case: it holds receipts and evidence.
 */
const REPRODUCIBLE = [
  /(^|\/)(node_modules|dist|dist-test|out|\.turbo|\.wxt|\.output|\.husky|__pycache__)\//,
  /(^|\/)(\.eslintcache|[^/]+\.tsbuildinfo)$/,
  /^apps\/desktop\/resources\//,
  /^scripts\/face-recognition\/(models|runtime)\//,
  /^vendor\/yt-dlp\/(build\/|\.venv\/|[^/]+\.spec$|yt_dlp\/extractor\/lazy_extractors\.py$)/
]

const count = (number, singular, plural = `${singular}s`) => `${number} ${number === 1 ? singular : plural}`

/** The linked worktrees. Git lists the main checkout first, and it is none of them. */
const linkedWorktrees = () =>
  capture("git", ["worktree", "list", "--porcelain", "-z"])
    .split("\0\0")
    .slice(1)
    .filter(Boolean)
    .map((record) => {
      const fields = Object.fromEntries(
        record
          .split("\0")
          .filter(Boolean)
          .map((line) => [line.split(" ", 1)[0], line.slice(line.indexOf(" ") + 1)])
      )
      const { worktree: path, HEAD: head, branch, locked, prunable } = fields
      return { path, head, branch: branch?.replace("refs/heads/", ""), locked, prunable }
    })

/** This process and those that started it. They name the worktree because they carry this command. */
const ownProcesses = () => {
  const own = []
  for (let pid = `${process.pid}`; pid && pid !== "0"; ) {
    own.push(pid)
    const parent = pid
    pid = quietly(() => /^PPid:\s*(\d+)/m.exec(readFileSync(`/proc/${parent}/status`, "utf8"))?.[1])
  }
  return own
}

/** The folders, open files and arguments of the processes that this user may look at. Undefined without /proc. */
const runningProcesses = () => {
  const pids = quietly(() => readdirSync("/proc").filter((name) => /^\d+$/.test(name)))
  if (!pids?.length) return undefined
  const own = ownProcesses()
  return pids.map((pid) => {
    const open = quietly(() => readdirSync(`/proc/${pid}/fd`)) ?? []
    const links = [`/proc/${pid}/cwd`, ...open.map((fd) => `/proc/${pid}/fd/${fd}`)]
    const args = own.includes(pid) ? "" : (quietly(() => readFileSync(`/proc/${pid}/cmdline`, "utf8")) ?? "")
    return {
      pid,
      name: quietly(() => readFileSync(`/proc/${pid}/comm`, "utf8").trim()) ?? "unknown",
      paths: links.map((link) => quietly(() => readlinkSync(link))).filter(Boolean),
      args: args.split("\0")
    }
  })
}

const usesOf = (path, processes) =>
  processes.filter(
    ({ paths, args }) =>
      paths.some((used) => within(used, path)) ||
      // An argument can carry a path behind an option, as in --cwd=<path>.
      args.some((arg) => [arg, ...arg.split(/[=:,\s]/)].some((word) => within(word, path)))
  )

/** Hours since Git last wrote for a worktree. A read-only status does not count, see --no-optional-locks. */
const quietHours = (directory) => {
  const logs = quietly(() => readdirSync(join(directory, "logs"))) ?? []
  const names = [...readdirSync(directory), ...logs.map((name) => join("logs", name))]
  const written = names.map((name) => statSync(join(directory, name))).filter((stats) => stats.isFile())
  return (Date.now() - Math.max(...written.map((stats) => stats.mtimeMs))) / 3_600_000
}

const files = (path) => {
  // Spelled out, because a setting of the user can hide untracked files.
  const options = ["--porcelain", "-z", "--no-renames", "--untracked-files=normal", "--ignored"]
  const status = capture("git", ["--no-optional-locks", "status", ...options], path)
  const entries = status.split("\0").filter(Boolean)
  const ignored = entries.filter((entry) => entry.startsWith("!! ")).map((entry) => entry.slice(3))
  return {
    changed: entries.length - ignored.length,
    kept: ignored.filter((file) => !REPRODUCIBLE.some((pattern) => pattern.test(file)))
  }
}

/** The record of a missing folder is the last thing that refers to the commits of a detached worktree. */
const goneFolder = (path, head, saved) => {
  const clear = `git worktree remove ${path}`
  return saved
    ? `its folder is gone. Clear its record with ${clear}`
    : `its folder is gone, and only its record may refer to its commits. Run git branch <name> ${head}, then ${clear}`
}

/** Git keeps the changes that a rebase or a merge set aside (autostash) only in the folder of the worktree. */
const UNFINISHED = ["rebase-merge", "rebase-apply", "MERGE_AUTOSTASH"]

/** Why a worktree stays. Empty when nothing would be lost. What cannot be read keeps it as well. */
const reasonsToKeep = ({ path, head, branch, locked, prunable }, { worktrees, main, processes, mine }) => {
  if (within(path, T3_WORKTREES)) return ["T3 manages it and removes it"]
  try {
    const missing = main ? Number(capture("git", ["rev-list", "--count", head, "--not", main])) : undefined
    if (prunable !== undefined) return [goneFolder(path, head, branch !== undefined || missing === 0)]
    const { changed, kept } = files(path)
    const inner = worktrees.filter((other) => other.path !== path && within(other.path, path))
    const uses = processes ? usesOf(realpathSync(path), processes) : []
    const directory = capture("git", ["rev-parse", "--absolute-git-dir"], path)
    const unfinished = UNFINISHED.some((name) => existsSync(join(directory, name)))
    const quiet = quietHours(directory)
    return [
      !main && "no main branch was found to compare with",
      missing > 0 && `${count(missing, "commit is", "commits are")} not on ${main}`,
      unfinished && "a rebase or merge is in progress",
      inner.length > 0 && `it contains ${inner.map((other) => other.path).join(", ")}`,
      changed > 0 && count(changed, "changed or untracked file"),
      kept.length > 0 && `ignored files that no build makes again: ${kept.join(", ")}`,
      locked !== undefined && "it is locked",
      !processes && "this system does not show which processes use it",
      uses.length > 0 && `in use by ${uses.map(({ pid, name }) => `${name} (${pid})`).join(", ")}`,
      !mine && quiet < QUIET_HOURS && `Git wrote for it less than ${QUIET_HOURS} hours ago`
    ].filter(Boolean)
  } catch (error) {
    return [`its state cannot be read: ${error.message}`]
  }
}

const title = ({ path, head, branch }) => `${path} (${branch ?? `detached at ${head.slice(0, 8)}`})`

const list = (worktrees, context) =>
  worktrees.map((worktree) => {
    const reasons = reasonsToKeep(worktree, context)
    const verdict = reasons.length ? `stays: ${reasons.join("; ")}` : `can go, its commits are on ${context.main}`
    return `${title(worktree)}: ${verdict}`
  })

const remove = (worktrees, context, names) => {
  if (!names.length) throw new Error("Name the worktrees to remove")
  const named = names.map((name) => {
    const found = worktrees.find(({ path }) => path === resolve(name))
    if (!found) throw new Error(`${name} is not a linked worktree of this clone`)
    return found
  })
  return named.map((worktree) => {
    const reasons = reasonsToKeep(worktree, context)
    if (reasons.length) {
      process.exitCode = 1
      return `${title(worktree)}: not removed: ${reasons.join("; ")}`
    }
    try {
      capture("git", ["worktree", "remove", worktree.path])
    } catch (error) {
      process.exitCode = 1
      // Git drops the record even when it could not delete every file.
      const stays = linkedWorktrees().some(({ path }) => path === worktree.path)
      const result = stays ? "not removed" : "removed in part, delete the rest of the folder yourself"
      return `${title(worktree)}: ${result}: ${error.message}`
    }
    const next = worktree.branch ? `. Now delete its branch: git branch -d ${worktree.branch}` : ""
    return `${title(worktree)}: removed${next}`
  })
}

try {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { mine: { type: "boolean" } } })
  const [command, ...names] = positionals
  if (command !== undefined && command !== "remove") throw new Error(`Unknown command ${command}`)
  if (values.mine && !command) throw new Error("--mine belongs to remove")
  const worktrees = linkedWorktrees()
  const context = { worktrees, main: mainRef(), processes: runningProcesses(), mine: values.mine }
  const lines = command ? remove(worktrees, context, names) : list(worktrees, context)
  console.log(lines.length ? lines.join("\n") : "This clone has no linked worktrees")
} catch (error) {
  console.error(`worktrees: ${error.message}`)
  process.exitCode = 1
}
