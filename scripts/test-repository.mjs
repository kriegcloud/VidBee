// A small Git repository in a temporary folder, for the tests of the repository scripts.
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"

/** The machine's own Git settings and an enclosing hook must not reach the test repository. */
export const cleanEnvironment = () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")))
  delete env.CI
  return {
    ...env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.invalid",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.invalid"
  }
}

export const makeRepository = () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "vidbee-scripts-")))
  const root = join(base, "repository")
  mkdirSync(root)
  const env = cleanEnvironment()
  const run = (command, args, options = {}) => {
    const { status, stdout, stderr } = spawnSync(command, args, { cwd: root, env, encoding: "utf8", ...options })
    return { status, stdout, stderr }
  }
  const git = (...args) => {
    const { status, stdout, stderr } = run("git", args)
    if (status !== 0) throw new Error(`git ${args.join(" ")}: ${stderr}`)
    return stdout.trim()
  }
  const write = (files) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true })
      writeFileSync(join(root, name), text)
    }
  }
  const commit = (message, files = {}) => {
    write(files)
    git("add", "--all")
    git("commit", "--quiet", "--allow-empty", "--message", message)
    return git("rev-parse", "HEAD")
  }
  git("init", "--quiet", "--initial-branch", "main")
  return { base, root, env, run, git, write, commit, remove: () => rmSync(base, { recursive: true, force: true }) }
}
