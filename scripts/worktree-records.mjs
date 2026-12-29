// What Git records about the worktrees of a clone. Shared by the cleanup and the audit.
import { realpathSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { capture } from "./repository.mjs"

export const within = (path, folder) => path === folder || path.startsWith(`${folder}/`)
export const quietly = (read) => {
  try {
    return read()
  } catch {
    return undefined
  }
}

/** T3 creates and removes the worktrees in this folder itself. Git names a worktree by its real path. */
const T3_FOLDER = join(homedir(), ".t3/worktrees")
export const T3_WORKTREES = quietly(() => realpathSync(T3_FOLDER)) ?? T3_FOLDER

/**
 * Ignored files that an install, a build or a download makes again. Git deletes ignored files without
 * asking, so any other one keeps its worktree. `.cache/` is such a case: it holds receipts and evidence.
 */
export const REPRODUCIBLE = [
  /(^|\/)(node_modules|dist|dist-test|out|\.turbo|\.wxt|\.output|\.husky|__pycache__)\//,
  /(^|\/)(\.eslintcache|[^/]+\.tsbuildinfo)$/,
  /^apps\/desktop\/resources\//,
  /^scripts\/face-recognition\/(models|runtime)\//,
  /^vendor\/yt-dlp\/(build\/|\.venv\/|[^/]+\.spec$|yt_dlp\/extractor\/lazy_extractors\.py$)/
]

/** Git keeps the changes that a rebase or a merge set aside (autostash) only in the folder of the worktree. */
export const UNFINISHED = ["rebase-merge", "rebase-apply", "MERGE_AUTOSTASH"]

/** Every worktree of the clone, the main checkout first. */
export const allWorktrees = () =>
  capture("git", ["worktree", "list", "--porcelain", "-z"])
    .split("\0\0")
    .filter(Boolean)
    .map((record) => {
      const fields = Object.fromEntries(
        record
          .split("\0")
          .filter(Boolean)
          .map((line) => [line.split(" ", 1)[0], line.slice(line.indexOf(" ") + 1)])
      )
      const { worktree: path, HEAD: head, branch, locked, prunable, bare } = fields
      return { path, head, branch: branch?.replace("refs/heads/", ""), locked, prunable, bare }
    })
