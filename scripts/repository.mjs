// What the repository scripts share about git and the project on GitHub.
import { spawnSync } from "node:child_process"

/** The project that receives pull requests. On some clones `origin` is the upstream project instead. */
export const REPOSITORY = "kriegcloud/VidBee"
export const REPOSITORY_URL = `https://github.com/${REPOSITORY}.git`

/** Runs a command to its end and returns its output, or throws with what it wrote to stderr. */
export const capture = (command, args, cwd = process.cwd()) => {
  const { status, stdout, stderr, error } = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024
  })
  if (status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed: ${(error?.message ?? stderr).trim()}`)
  }
  return stdout.replace(/\n$/, "")
}

/** The same, for a question whose "no" is a failing command: undefined instead of an error. */
export const attempt = (command, args, cwd) => {
  try {
    return capture(command, args, cwd)
  } catch {
    return undefined
  }
}

const isRepository = (url) => new RegExp(`[:/]${REPOSITORY}(?:\\.git)?/?$`, "i").test(url)

/** The name of the remote that fetches from the project, or undefined. */
export const projectRemote = (cwd) =>
  (attempt("git", ["remote"], cwd) ?? "")
    .split("\n")
    .filter(Boolean)
    .find((name) => isRepository(attempt("git", ["config", `remote.${name}.url`], cwd) ?? ""))

/**
 * The last fetched `main` of the project. A clone with a remote for the project has none before its first
 * fetch. Without such a remote, the main of `origin` or the local one counts.
 */
export const mainRef = (cwd) => {
  const project = projectRemote(cwd)
  const candidates = project ? [`${project}/main`] : ["origin/main", "main"]
  return candidates.find((ref) => attempt("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], cwd))
}

/** Fetches `main` from GitHub by address and returns its commit. Throws when GitHub cannot be reached. */
export const fetchMain = (cwd, url = REPOSITORY_URL) => {
  capture("git", ["fetch", "--quiet", url, "main"], cwd)
  return capture("git", ["rev-parse", "FETCH_HEAD"], cwd)
}
