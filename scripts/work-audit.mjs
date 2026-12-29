// Lists the work that this clone holds: worktrees, local branches without one, and stashes.
//
//   bun run work:audit
//
// It only reads. It does not fetch, and it never says that something can be deleted. Exit code 0: everything
// was read, whether or not work was found. Exit code 1: something is unknown. See docs/branches-and-worktrees.md.
import { existsSync, realpathSync } from "node:fs"
import { join } from "node:path"
import { attempt, capture, projectRemote } from "./repository.mjs"
import { allWorktrees, REPRODUCIBLE, T3_WORKTREES, UNFINISHED, within } from "./worktree-records.mjs"

// A Git hook names its own checkout in these. They would redirect the questions about the other ones.
for (const name of ["DIR", "WORK_TREE", "INDEX_FILE", "COMMON_DIR", "PREFIX", "NAMESPACE"]) {
  delete process.env[`GIT_${name}`]
}
// A question must not refresh an index, start a file system monitor or fetch a missing object.
process.env.GIT_OPTIONAL_LOCKS = "0"
process.env.GIT_NO_LAZY_FETCH = "1"
const git = (args, cwd) => capture("git", ["-c", "core.fsmonitor=false", ...args], cwd)

const count = (number, singular, plural = `${singular}s`) => `${number} ${number === 1 ? singular : plural}`
const lines = (text) => text.split("\n").filter(Boolean)
const some = (names) => names.slice(0, 8).join(", ") + (names.length > 8 ? ` and ${names.length - 8} more` : "")
const short = (commit) => commit.slice(0, 9)

const unknown = []
/** The answer, or the word unknown and a reason at the end of the report. */
const known = (subject, read) => {
  try {
    return read()
  } catch (error) {
    unknown.push(`${subject}: ${error.message}`)
    return "unknown, see the end"
  }
}

const CONFLICTS = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"])
const OPERATIONS = [...UNFINISHED, "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG"]

const filesOf = (path) => {
  // A folder without its own .git answers for the checkout around it.
  if (realpathSync(git(["rev-parse", "--show-toplevel"], path)) !== realpathSync(path)) {
    throw new Error("the folder is no longer a checkout of its own")
  }
  // Spelled out, because a setting of the user can hide files. Matching names an ignored folder once.
  const options = ["--porcelain", "-z", "--no-renames", "--untracked-files=all", "--ignored=matching"]
  const entries = git(["status", ...options, "--ignore-submodules=none"], path).split("\0").filter(Boolean)
  const states = entries.map((entry) => entry.slice(0, 2))
  const number = (test) => states.filter(test).length
  const tracked = (state) => state !== "??" && state !== "!!" && !CONFLICTS.has(state)
  const found = [
    [number((state) => CONFLICTS.has(state)), "in conflict"],
    [number((state) => tracked(state) && state[0] !== " "), "staged"],
    [number((state) => tracked(state) && state[1] !== " "), "unstaged"],
    [number((state) => state === "??"), "untracked"]
  ].filter(([files]) => files > 0)
  const ignored = entries.filter((entry) => entry.startsWith("!! ")).map((entry) => entry.slice(3))
  const kept = ignored.filter((file) => !REPRODUCIBLE.some((pattern) => pattern.test(file)))
  const directory = git(["rev-parse", "--absolute-git-dir"], path)
  const operations = OPERATIONS.filter((name) => existsSync(join(directory, name)))
  // Git reports no change in these files: a lower-case letter is assume-unchanged, S is skip-worktree.
  const hidden = lines(git(["ls-files", "-v"], path)).filter((line) => /^[a-zS] /.test(line)).length
  if (hidden) unknown.push(`${path}: Git was told to hide changes in ${count(hidden, "tracked file")}`)
  return [
    found.length ? found.map(([files, state]) => `${files} ${state}`).join(", ") : "no changes",
    operations.length && `operation in progress (${operations.join(", ")})`,
    kept.length && `ignored files that no build makes again: ${some(kept)}`,
    hidden && `${count(hidden, "file")} hidden from Git's status`
  ]
    .filter(Boolean)
    .join("; ")
}

/** The fetched branches of the project. A partial record cannot show that a commit is absent. */
const projectBranches = () => {
  const remote = projectRemote()
  if (!remote) {
    unknown.push("commits: no remote of this clone fetches from the project")
    return undefined
  }
  const prefix = `refs/remotes/${remote}/`
  const refs = lines(git(["for-each-ref", "--format=%(refname)", prefix])).filter((ref) => ref !== `${prefix}HEAD`)
  if (!refs.length) {
    unknown.push(`commits: nothing was fetched from ${remote} yet`)
    return undefined
  }
  const refspecs = lines(attempt("git", ["config", "--get-all", `remote.${remote}.fetch`]) ?? "")
  const all = refspecs.some((spec) => spec.replace(/^\+/, "") === `refs/heads/*:${prefix}*`)
  if (!all || refspecs.some((spec) => spec.startsWith("^"))) {
    unknown.push(`commits: ${remote} is not set up to fetch every branch, so a commit can be there unseen`)
  }
  if (git(["rev-parse", "--is-shallow-repository"]) === "true") {
    unknown.push("commits: this clone is shallow, so the history that it compares is cut off")
  }
  const main = refs.includes(`${prefix}main`) ? `${prefix}main` : undefined
  if (!main) unknown.push(`commits: ${remote}/main was not fetched`)
  return { remote, prefix, refs, main }
}

const name = (ref) => ref.replace("refs/remotes/", "")

/**
 * Where the commits are. "Not on the project" is about commit names: a squash or a rebase gives the same work
 * other names, and commits on main do not say that a task is finished.
 */
const commitsOf = (head, branch, project) => {
  if (!project) return "unknown whether the project has them, see the end"
  const { remote, prefix, refs, main } = project
  const missing = lines(git(["rev-list", head, "--not", ...refs]))
  const parts = []
  if (missing.length) {
    parts.push(`${count(missing.length, "commit")} not on any fetched ${remote} branch`)
    const same = main ? lines(git(["cherry", main, head])).filter((line) => line.startsWith("- ")) : []
    const copied = same.filter((line) => missing.includes(line.slice(2))).length
    if (copied) parts.push(`${copied} of them with the same patch on ${name(main)}`)
  } else {
    const holders = lines(git(["for-each-ref", "--format=%(refname)", "--contains", head, prefix]))
    const onMain = holders.includes(main)
    const holder = [main, `${prefix}${branch}`].find((ref) => holders.includes(ref)) ?? holders.find((ref) => refs.includes(ref))
    parts.push(`all on ${name(holder)}`)
    if (main && !onMain) parts.push(`${git(["rev-list", "--count", head, "--not", main])} not on ${name(main)}`)
  }
  if (branch && branch !== "main") {
    const twin = `${prefix}${branch}`
    if (refs.includes(twin)) {
      const [ahead, behind] = git(["rev-list", "--left-right", "--count", `${head}...${twin}`]).split("\t")
      parts.push(`${name(twin)} ${ahead === "0" && behind === "0" ? "is the same" : `lacks ${ahead} and has ${behind} more`}`)
    } else parts.push(`no fetched ${name(twin)}`)
  }
  return parts.join("; ")
}

const worktreeReport = ({ path, head, branch, locked, bare }, project) => {
  if (bare !== undefined) return [`${path} (bare, no files)`]
  const marks = [within(path, T3_WORKTREES) && "T3", locked !== undefined && "locked"].filter(Boolean)
  const born = head && !/^0+$/.test(head)
  return [
    `${path} (${branch ?? "detached"} at ${born ? short(head) : "no commit"})${marks.map((mark) => ` [${mark}]`).join("")}`,
    `  files: ${known(`${path}, files`, () => {
      if (!existsSync(path)) throw new Error("the folder is gone, and with it any change that was not committed")
      return filesOf(path)
    })}`,
    `  commits: ${known(`${path}, commits`, () => {
      if (!born) throw new Error("Git names no commit for it")
      return commitsOf(head, branch, project)
    })}`
  ]
}

const branchReport = (branches, project) =>
  branches.flatMap(([branch, head]) => [
    `${branch} (at ${short(head)})`,
    `  commits: ${known(`branch ${branch}, commits`, () => commitsOf(head, branch, project))}`
  ])

const stashReport = () =>
  git(["stash", "list", "-z", "--format=%H %cs %gs"])
    .split("\0")
    .filter(Boolean)
    .map((entry) => `${short(entry)} ${entry.slice(entry.indexOf(" ") + 1)}`)

const section = (title, found) => [
  "",
  Array.isArray(found) ? title : `${title}: ${found}`,
  ...(Array.isArray(found) ? (found.length ? found.map((line) => `  ${line}`) : ["  none"]) : [])
]

try {
  const worktrees = allWorktrees()
  const project = known("commits", projectBranches)
  const compared = typeof project === "object" ? project : undefined
  const main = compared?.main && `, ${name(compared.main)} at ${short(git(["rev-parse", compared.main]))}`
  const branches = known("local branches", () => {
    const used = new Set(worktrees.map(({ branch }) => branch))
    return lines(git(["for-each-ref", "--format=%(refname) %(objectname)", "refs/heads"]))
      .map((line) => line.replace("refs/heads/", "").split(" "))
      .filter(([branch]) => !used.has(branch))
  })
  const others = known("other references", () => {
    const refs = lines(git(["for-each-ref", "--format=%(refname)"]))
    return refs.filter((ref) => !/^refs\/(heads|remotes|tags)\/|^refs\/stash$/.test(ref)).length
  })
  const report = [
    "Work audit of this clone. Nothing was changed.",
    compared
      ? `Compared with ${compared.remote} as last fetched${main || ""}. For its present state, first run git fetch --prune ${compared.remote}.`
      : "Not compared with the project.",
    "A commit is matched by its name, so one that is not found may still be merged as a squash or a rebase.",
    "Commits on main do not say that a task is finished. Ask the owner.",
    ...section(
      `Worktrees (${worktrees.length})`,
      worktrees.flatMap((worktree) => worktreeReport(worktree, compared))
    ),
    ...section(
      "Local branches without a worktree",
      Array.isArray(branches) ? branchReport(branches, compared) : branches
    ),
    ...section("Stashes, which exist only in this clone and belong to no worktree", known("stashes", stashReport)),
    "",
    `Not covered: other clones and machines, commits without a branch, tags, and other references (${others}, such as T3 checkpoints).`,
    ...(unknown.length
      ? ["", `INCOMPLETE: ${count(unknown.length, "thing is", "things are")} unknown. Do not read unknown as clean.`]
      : ["", "Complete: everything above was read."]),
    ...unknown.map((reason) => `  ${reason}`)
  ]
  // A file or branch name must not write a line of its own.
  console.log(report.map((line) => line.replace(/\p{Cc}+/gu, " ")).join("\n"))
  if (unknown.length) process.exitCode = 1
} catch (error) {
  console.error(`work:audit: INCOMPLETE: ${error.message}`)
  process.exitCode = 1
}
