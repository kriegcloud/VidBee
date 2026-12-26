// Paths, databases and commands that both steps of the workstation install share.
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, closeSync, createReadStream, openSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { backup, DatabaseSync } from "node:sqlite"
import { fileURLToPath } from "node:url"

export const REPOSITORY = "kriegcloud/VidBee"
export const ROOT = fileURLToPath(new URL("../../", import.meta.url))
export const DATABASES = ["vidbee.db", "parties.db"]

export const layout = (home) => {
  const opt = join(home, ".local/opt/VidBee")
  return {
    home,
    opt,
    current: join(opt, "current"),
    /** What the owner starts, and the kind of file each link points at. `current` changes last. */
    links: [
      { path: join(opt, "current.AppImage"), kind: "AppImage" },
      { path: join(home, ".local/bin/vidbee"), kind: "launch" },
      { path: join(opt, "current"), kind: "AppDir" }
    ],
    desktopFile: join(home, ".local/share/applications/vidbee.desktop"),
    profile: join(home, ".config/vidbee"),
    builds: join(home, ".local/state/vidbee-builds")
  }
}

/** The files of one build. */
export const buildFiles = (opt, name) => {
  const base = join(opt, name)
  return {
    AppImage: `${base}.AppImage`,
    AppDir: `${base}.AppDir`,
    collection: `${base}.collection`,
    launch: `${base}.launch`
  }
}

export const sha256 = async (path) => {
  const hash = createHash("sha256")
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest("hex")
}

export const hashBuild = async (files) => ({
  appImageSha256: await sha256(files.AppImage),
  asarSha256: await sha256(join(files.AppDir, "resources/app.asar")),
  executableSha256: await sha256(join(files.AppDir, "vidbee")),
  launcherSha256: await sha256(files.launch)
})

/** The names of the hashes that differ from the staged record. */
export const changedHashes = (hashes, staged) =>
  Object.keys(hashes).filter((key) => staged[key] !== hashes[key])

/**
 * What a build can change in a database: the version, the applied migrations and the schema itself.
 * `vidbee.db` keeps version 0 and counts its migrations in a table, so the version alone is not enough.
 */
export const readSchema = (path) => {
  const database = new DatabaseSync(path, { readOnly: true })
  try {
    const objects = database
      .prepare("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name")
      .all()
    const migrated = objects.some(({ name }) => name === "__drizzle_migrations")
    return {
      version: database.prepare("PRAGMA user_version").get().user_version,
      migrations: migrated ? database.prepare("SELECT count(*) AS n FROM __drizzle_migrations").get().n : 0,
      fingerprint: createHash("sha256").update(JSON.stringify(objects)).digest("hex")
    }
  } finally {
    database.close()
  }
}

export const liveSchemas = (paths) =>
  Object.fromEntries(DATABASES.map((name) => [name, readSchema(join(paths.profile, name))]))

export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** Copy a database that may be in use. The source is opened read-only. The copy is private and checked. */
export const copyDatabase = async (source, target) => {
  closeSync(openSync(target, "wx", 0o600))
  const from = new DatabaseSync(source, { readOnly: true })
  try {
    await backup(from, target)
  } finally {
    from.close()
  }
  const copy = new DatabaseSync(target)
  try {
    // One file, without -wal and -shm beside it.
    copy.exec("PRAGMA journal_mode=DELETE")
    const result = copy.prepare("PRAGMA integrity_check").get().integrity_check
    if (result !== "ok") throw new Error(`The copy of ${source} is damaged: ${result}`)
  } finally {
    copy.close()
  }
  chmodSync(target, 0o600)
}

let active
let stopped = false
let listening = false
const listenForSignals = () => {
  if (listening) return
  listening = true
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    // The step that runs fails, and its cleanup then runs as after any other failure.
    process.on(signal, () => {
      stopped = true
      active?.kill(signal)
    })
  }
}

/** Run a command. Its output goes to `log` when that is given, and is returned otherwise. */
export const run = async (command, args, { log, ...options } = {}) => {
  listenForSignals()
  if (stopped) throw new Error("Stopped")
  const file = log === undefined ? undefined : openSync(log, "a", 0o600)
  const child = spawn(command, args, { ...options, stdio: ["ignore", file ?? "pipe", file ?? "inherit"] })
  active = child
  let output = ""
  child.stdout?.setEncoding("utf8").on("data", (text) => {
    output += text
  })
  try {
    const end = await new Promise((resolve, reject) => {
      child.once("error", reject)
      child.once("close", (code, signal) => resolve(code ?? signal))
    })
    if (stopped) throw new Error("Stopped")
    if (end !== 0) {
      const tail =
        log === undefined
          ? ""
          : `. The end of ${log}:\n${readFileSync(log, "utf8").split("\n").slice(-30).join("\n")}`
      throw new Error(`${command} ${args.slice(0, 3).join(" ")} ended with ${end}${tail}`)
    }
    return output.trim()
  } finally {
    active = undefined
    if (file !== undefined) closeSync(file)
  }
}
