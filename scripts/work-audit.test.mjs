import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { isDeepStrictEqual } from "node:util"
import { afterEach, assert, beforeEach, describe, it } from "@effect/vitest"
import { makeRepository } from "./test-repository.mjs"

const command = fileURLToPath(new URL("./work-audit.mjs", import.meta.url))
const NOT_FETCHED = "no fetched fork/lane"

let repository
beforeEach(() => {
  repository = makeRepository()
  repository.commit("start", { ".gitignore": "node_modules/\n.cache/\n", "a.txt": "a\n", "b.txt": "b\n" })
  repository.git("remote", "add", "origin", "https://github.com/nexmoe/VidBee.git")
  repository.git("remote", "add", "fork", "git@github.com:kriegcloud/VidBee.git")
  fetched("main")
})
afterEach(() => repository.remove())

/** Records a branch as a fetch from the project would. */
const fetched = (branch, commit = "main") => repository.git("update-ref", `refs/remotes/fork/${branch}`, commit)

const audit = (env = {}) => {
  const { status, stdout, stderr } = repository.run("bun", [command], {
    env: { ...repository.env, HOME: repository.base, ...env }
  })
  return { status, stdout, stderr, lines: stdout.split("\n") }
}

/** The files and commits lines below the line that starts with the title. */
const entry = ({ lines }, title) => {
  const start = lines.findIndex((line) => line.startsWith(`  ${title} (`))
  assert.isAtLeast(start, 0, `${title} is not in the report`)
  const details = lines.slice(start + 1, start + 3).filter((line) => line.startsWith("    "))
  const detail = (name) => details.find((line) => line.startsWith(`    ${name}: `))?.replace(`    ${name}: `, "")
  return { title: lines[start].trim(), files: detail("files"), commits: detail("commits") }
}

const add = (name, ...options) => {
  const path = join(repository.base, name)
  repository.git("worktree", "add", "--quiet", ...(options.length ? options : ["-b", "lane"]), path)
  return path
}
const work = (path, message = "work") => {
  repository.git("-C", path, "commit", "--quiet", "--allow-empty", "--message", message)
  return repository.git("-C", path, "rev-parse", "HEAD")
}

/** Every file of the repository with its content and time of change. */
const snapshot = (folder) =>
  readdirSync(folder, { recursive: true })
    .map((name) => join(folder, name))
    .sort()
    .map((path) => {
      const stats = statSync(path)
      return [path, stats.mtimeMs, stats.isFile() ? readFileSync(path, "base64") : ""]
    })

describe("work:audit", () => {
  it("lists the main checkout, T3 and other worktrees, also detached ones", () => {
    const t3 = add(".t3/worktrees/VidBee/one")
    const detached = add("other", "--detach")
    const head = work(detached)
    const report = audit()
    assert.strictEqual(report.status, 0)
    assert.include(report.stdout, "Worktrees (3)")
    assert.include(report.stdout, "Complete: everything above was read.")
    assert.deepEqual(entry(report, repository.root).commits, "all on fork/main")
    assert.match(entry(report, t3).title, /\(lane at [0-9a-f]{9}\) \[T3\]$/)
    assert.include(entry(report, detached).title, `(detached at ${head.slice(0, 9)})`)
    assert.strictEqual(entry(report, detached).commits, "1 commit not on any fetched fork branch")
  })

  it("counts staged, unstaged and untracked files, whatever the settings hide", () => {
    const path = add("lane")
    repository.git("config", "status.showUntrackedFiles", "no")
    repository.write({
      "../lane/a.txt": "staged\n",
      "../lane/new/1.txt": "1",
      "../lane/new/2.txt": "2",
      "../lane/.cache/receipt.md": "pass",
      "../lane/node_modules/x/index.js": "x"
    })
    repository.git("-C", path, "add", "a.txt")
    repository.write({ "../lane/a.txt": "both\n", "../lane/b.txt": "unstaged\n" })
    const { files } = entry(audit(), path)
    const kept = "ignored files that no build makes again: .cache/"
    assert.strictEqual(files, `1 staged, 2 unstaged, 2 untracked; ${kept}`)
  })

  it("reports a conflict and the operation that it stops", () => {
    const path = add("lane")
    repository.write({ "../lane/a.txt": "lane\n" })
    repository.git("-C", path, "commit", "--quiet", "--all", "--message", "lane")
    repository.commit("main", { "a.txt": "main\n" })
    assert.throws(() => repository.git("-C", path, "merge", "--quiet", "main"))
    assert.strictEqual(entry(audit(), path).files, "1 in conflict; operation in progress (MERGE_HEAD)")
  })

  it("says where the commits of a branch without a worktree are", () => {
    repository.git("branch", "lane")
    assert.strictEqual(entry(audit(), "lane").commits, `all on fork/main; ${NOT_FETCHED}`)
    repository.git("switch", "--quiet", "lane")
    const head = work(repository.root)
    repository.git("switch", "--quiet", "main")
    assert.strictEqual(entry(audit(), "lane").commits, `1 commit not on any fetched fork branch; ${NOT_FETCHED}`)
    fetched("renamed", head)
    assert.strictEqual(entry(audit(), "lane").commits, `all on fork/renamed; 1 not on fork/main; ${NOT_FETCHED}`)
    fetched("lane", head)
    assert.strictEqual(entry(audit(), "lane").commits, "all on fork/lane; 1 not on fork/main; fork/lane is the same")
    fetched("lane", "main")
    assert.include(entry(audit(), "lane").commits, "fork/lane lacks 1 and has 0 more")
  })

  it("does not count upstream as the project", () => {
    const head = work(add("lane"))
    repository.git("update-ref", "refs/remotes/origin/lane", head)
    assert.include(audit().stdout, `1 commit not on any fetched fork branch; ${NOT_FETCHED}`)
  })

  it("tells a commit that main has under another name from one that it lacks", () => {
    const path = add("lane")
    repository.write({ "../lane/a.txt": "lane\n" })
    repository.git("-C", path, "commit", "--quiet", "--all", "--message", "lane")
    work(path, "only here")
    repository.commit("main moved", { "b.txt": "main\n" })
    repository.git("cherry-pick", "lane~1")
    fetched("main")
    const commits = "2 commits not on any fetched fork branch; 1 of them with the same patch on fork/main"
    assert.strictEqual(entry(audit(), path).commits, `${commits}; ${NOT_FETCHED}`)
  })

  it("lists stashes", () => {
    assert.match(audit().stdout, /^Stashes.*\n {2}none$/m)
    repository.write({ "a.txt": "stashed\n" })
    repository.git("stash", "push", "--quiet", "--message", "half done")
    assert.match(audit().stdout, /^Stashes.*\n {2}[0-9a-f]{9} \d{4}-\d\d-\d\d On main: half done$/m)
  })

  it("calls a worktree whose folder is gone unknown, not clean", () => {
    const path = add("lane")
    work(path)
    rmSync(path, { recursive: true })
    const report = audit()
    assert.strictEqual(report.status, 1)
    assert.strictEqual(entry(report, path).files, "unknown, see the end")
    assert.include(entry(report, path).commits, "1 commit not on any fetched fork branch")
    assert.include(report.stdout, "INCOMPLETE: 1 thing is unknown.")
    assert.include(report.stdout, `${path}, files: the folder is gone`)
  })

  it("does not take the answer of the checkout around a broken worktree", () => {
    const path = add("repository/node_modules/inner")
    rmSync(join(path, ".git"))
    const report = audit()
    assert.strictEqual(report.status, 1)
    assert.strictEqual(entry(report, path).files, "unknown, see the end")
    assert.include(report.stdout, "the folder is no longer a checkout of its own")
  })

  it("goes on when one branch cannot be read", () => {
    writeFileSync(join(repository.root, ".git/refs/heads/broken"), `${"1".repeat(40)}\n`)
    const path = add("lane")
    const report = audit()
    assert.strictEqual(report.status, 1)
    assert.strictEqual(entry(report, "broken").commits, "unknown, see the end")
    assert.strictEqual(entry(report, path).files, "no changes")
  })

  it("reports files whose changes Git was told to hide", () => {
    repository.git("update-index", "--assume-unchanged", "a.txt")
    repository.git("update-index", "--skip-worktree", "b.txt")
    repository.write({ "a.txt": "hidden\n" })
    const report = audit()
    assert.strictEqual(report.status, 1)
    assert.strictEqual(entry(report, repository.root).files, "no changes; 2 files hidden from Git's status")
  })

  it("knows when the record of the project is missing or partial", () => {
    repository.git("config", "remote.fork.fetch", "+refs/heads/main:refs/remotes/fork/main")
    assert.include(audit().stdout, "fork is not set up to fetch every branch")
    repository.git("update-ref", "-d", "refs/remotes/fork/main")
    const empty = audit()
    assert.strictEqual(empty.status, 1)
    assert.include(empty.stdout, "nothing was fetched from fork yet")
    assert.include(entry(empty, repository.root).commits, "unknown whether the project has them")
    repository.git("remote", "remove", "fork")
    const without = audit()
    assert.strictEqual(without.status, 1)
    assert.include(without.stdout, "no remote of this clone fetches from the project")
    assert.strictEqual(entry(without, repository.root).files, "no changes")
  })

  it("fails outside a repository", () => {
    mkdirSync(join(repository.base, "empty"))
    const { status, stderr } = repository.run("bun", [command], { cwd: join(repository.base, "empty") })
    assert.strictEqual(status, 1)
    assert.match(stderr, /^work:audit: INCOMPLETE: /)
  })

  it("reads each worktree when a Git hook starts it", () => {
    const path = add("lane")
    repository.write({ "../lane/new.txt": "new" })
    const git = join(repository.root, ".git")
    const report = audit({ GIT_DIR: git, GIT_WORK_TREE: repository.root, GIT_INDEX_FILE: join(git, "index") })
    assert.strictEqual(report.status, 0)
    assert.strictEqual(entry(report, path).files, "1 untracked")
    assert.strictEqual(entry(report, repository.root).files, "no changes")
  })

  it("changes nothing, also when an index is out of date", () => {
    const path = add("lane")
    work(path)
    repository.write({ "a.txt": "stashed\n" })
    repository.git("stash", "push", "--quiet")
    const later = new Date(Date.now() + 60_000)
    for (const folder of [repository.root, path]) utimesSync(join(folder, "a.txt"), later, later)
    // Bun keeps its own cache in the home folder of the test, next to these two.
    const state = () => [repository.root, path].flatMap(snapshot)
    const before = state()
    assert.strictEqual(audit().status, 0)
    assert.isTrue(isDeepStrictEqual(state(), before))
  })
})
