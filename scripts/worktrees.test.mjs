import { spawn } from "node:child_process"
import { existsSync, readdirSync, statSync, utimesSync } from "node:fs"
import { basename, join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, assert, beforeEach, describe, it } from "@effect/vitest"
import { makeRepository } from "./test-repository.mjs"

const command = fileURLToPath(new URL("./worktrees.mjs", import.meta.url))
const HOURS_AGO = new Date(Date.now() - 3 * 3_600_000)

let repository
beforeEach(() => {
  repository = makeRepository()
  repository.commit("start", { ".gitignore": "node_modules\n.cache/\n", "a.txt": "a\n" })
})
afterEach(() => repository.remove())

const worktrees = (...args) =>
  repository.run("bun", [command, ...args], { env: { ...repository.env, HOME: repository.base } })

/** Makes every file that Git wrote for the worktree three hours old. */
const rest = (path) => {
  const directory = repository.git("-C", path, "rev-parse", "--absolute-git-dir")
  for (const folder of [directory, join(directory, "logs")]) {
    for (const name of readdirSync(folder)) {
      const file = join(folder, name)
      if (statSync(file).isFile()) utimesSync(file, HOURS_AGO, HOURS_AGO)
    }
  }
}

const add = (name) => {
  const path = join(repository.base, name)
  repository.git("worktree", "add", "--quiet", "-b", basename(name), path)
  rest(path)
  return path
}

const verdict = (path) =>
  worktrees()
    .stdout.split("\n")
    .find((line) => line.startsWith(`${path} (`))
    ?.replace(/^.*?\): /, "")

/** A process that holds the path until its input closes. */
const holding = async (options, body) => {
  const child = spawn("sh", ["-c", "echo ready; read -r line", ...(options.args ?? [])], { cwd: options.cwd ?? "/" })
  const ended = new Promise((resolve) => child.once("exit", resolve))
  await new Promise((resolve) => child.stdout.once("data", resolve))
  try {
    body()
  } finally {
    child.stdin.end()
    await ended
  }
}

describe("worktrees", () => {
  it("removes a finished worktree and leaves its branch", () => {
    const path = add("lane")
    repository.write({ [`../lane/node_modules/x/index.js`]: "installed" })
    assert.strictEqual(verdict(path), "can go, its commits are on main")
    const { status, stdout } = worktrees("remove", path)
    assert.strictEqual(status, 0)
    assert.strictEqual(stdout, `${path} (lane): removed. Now delete its branch: git branch -d lane\n`)
    assert.isFalse(existsSync(path))
    assert.include(repository.git("branch", "--list", "lane"), "lane")
    assert.strictEqual(worktrees().stdout, "This clone has no linked worktrees\n")
  })

  it("keeps commits that are not on main", () => {
    const path = add("lane")
    repository.git("-C", path, "commit", "--quiet", "--allow-empty", "--message", "work")
    rest(path)
    assert.strictEqual(verdict(path), "stays: 1 commit is not on main")
    repository.git("merge", "--quiet", "--no-ff", "--message", "merge", "lane")
    assert.strictEqual(verdict(path), "can go, its commits are on main")
  })

  it("keeps changed, untracked and valuable ignored files, whatever the user's settings hide", () => {
    const path = add("lane")
    repository.git("config", "status.showUntrackedFiles", "no")
    repository.write({ "../lane/a.txt": "changed\n", "../lane/new.txt": "new\n", "../lane/.cache/gate/receipt.md": "pass" })
    rest(path)
    const reasons = "2 changed or untracked files; ignored files that no build makes again: .cache/"
    assert.strictEqual(verdict(path), `stays: ${reasons}`)
    const { status, stdout } = worktrees("remove", path)
    assert.strictEqual(status, 1)
    assert.include(stdout, `not removed: ${reasons}`)
    assert.isTrue(existsSync(join(path, ".cache/gate/receipt.md")))
  })

  it("keeps a locked worktree and one that Git wrote to lately", () => {
    const path = add("lane")
    repository.git("worktree", "lock", path)
    rest(path)
    assert.strictEqual(verdict(path), "stays: it is locked")
    repository.git("worktree", "unlock", path)
    repository.git("-C", path, "commit", "--quiet", "--amend", "--no-edit", "--allow-empty")
    assert.match(verdict(path), /Git wrote for it less than 2 hours ago$/)
  })

  it("lets a task remove its own worktree at once, but not with work in it", () => {
    const path = add("lane")
    repository.git("-C", path, "commit", "--quiet", "--allow-empty", "--message", "work")
    assert.include(worktrees("remove", "--mine", path).stdout, "not removed: 1 commit is not on main\n")
    repository.git("merge", "--quiet", "--no-ff", "--message", "merge", "lane")
    assert.strictEqual(verdict(path), "stays: Git wrote for it less than 2 hours ago")
    assert.strictEqual(worktrees("remove", "--mine", path).status, 0)
    assert.isFalse(existsSync(path))
  })

  it("keeps a worktree that a process works in or names", async () => {
    const path = add("lane")
    const other = add("lane-2")
    await holding({ cwd: path }, () => {
      assert.match(verdict(path), /^stays: in use by sh \(\d+\)$/)
      assert.strictEqual(verdict(other), "can go, its commits are on main")
    })
    await holding({ args: [`--cwd=${path}/apps`] }, () => assert.match(verdict(path), /^stays: in use by sh/))
    assert.strictEqual(verdict(path), "can go, its commits are on main")
  })

  it("leaves the worktrees of T3 alone", () => {
    const path = add(".t3/worktrees/VidBee/lane")
    assert.strictEqual(verdict(path), "stays: T3 manages it and removes it")
    assert.strictEqual(worktrees("remove", path).status, 1)
    assert.isTrue(existsSync(path))
  })

  it("does nothing when a name is unknown or missing", () => {
    const path = add("lane")
    for (const args of [["remove"], ["remove", path, repository.root], ["clean"], ["--mine"]]) {
      const { status, stderr } = worktrees(...args)
      assert.strictEqual(status, 1)
      assert.match(stderr, /^worktrees: /)
    }
    assert.isTrue(existsSync(path))
  })
})
