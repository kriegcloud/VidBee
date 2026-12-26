// Starts a placed build once, with a copy of the owner's profile, and looks at its main pages.
// The app has no network, a read-only disk and no way to the live profile, desktop or session bus.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { fileURLToPath } from "node:url"
import { copyDatabase, DATABASES, readSchema, run } from "./files.mjs"

const driver = fileURLToPath(new URL("./launch-driver.mjs", import.meta.url))

const inside = `
"$1" --no-sandbox --ozone-platform=headless --disable-gpu --remote-debugging-port=9230 >"$2/app.log" 2>&1 &
timeout 240 "$3" "$4" "$2/result.json"
`

const change = (path, sql) => {
  const database = new DatabaseSync(path)
  try {
    return database.exec(sql)
  } finally {
    database.close()
  }
}

const hasParties = (path) => {
  const database = new DatabaseSync(path, { readOnly: true })
  try {
    return database.prepare("SELECT 1 FROM party LIMIT 1").get() !== undefined
  } finally {
    database.close()
  }
}

const integrity = (path) => {
  // The app was ended without a clean quit, so this also replays what is left of its journal.
  const database = new DatabaseSync(path)
  try {
    return database.prepare("PRAGMA integrity_check").get().integrity_check
  } finally {
    database.close()
  }
}

export const launchTest = async (paths, files, folder, log) => {
  const profile = join(folder, "home/.config/vidbee")
  mkdirSync(profile, { recursive: true, mode: 0o700 })
  for (const name of DATABASES) await copyDatabase(join(paths.profile, name), join(profile, name))
  copyFileSync(join(paths.profile, "config.json"), join(profile, "config.json"))
  cpSync(join(paths.profile, "party-recovery"), join(profile, "party-recovery"), { recursive: true })
  const databases = DATABASES.map((name) => ({ name, path: join(profile, name) }))
  const before = databases.map(({ path }) => readSchema(path))
  // Nothing of the owner's queue may start in the copy.
  change(
    join(profile, "vidbee.db"),
    "UPDATE tasks SET status='cancelled' WHERE status NOT IN ('completed','failed','cancelled'); UPDATE subscriptions SET enabled=0"
  )

  const hidden = [paths.profile, join(homedir(), ".config/VidBee"), "/run/user", "/run/media"].filter(
    (path) => existsSync(path)
  )
  const environment = {
    HOME: join(folder, "home"),
    PATH: "/usr/bin:/bin",
    LANG: "en_US.UTF-8",
    XDG_RUNTIME_DIR: "/tmp",
    VIDBEE_ALLOW_MULTIPLE_INSTANCES: "1",
    VIDBEE_AUTOMATION_DESCRIPTOR: join(folder, "automation.json"),
    VIDBEE_MCP_CONFIG: join(folder, "mcp.json"),
    VIDBEE_COLLECTION_PYTHON: join(files.collection, "bin/python")
  }
  try {
    await run("bwrap", [
      "--ro-bind",
      "/",
      "/",
      "--dev",
      "/dev",
      "--proc",
      "/proc",
      "--tmpfs",
      "/tmp",
      ...hidden.flatMap((path) => ["--tmpfs", path]),
      "--bind",
      folder,
      folder,
      "--chdir",
      folder,
      "--unshare-net",
      "--unshare-pid",
      "--unshare-ipc",
      "--new-session",
      "--die-with-parent",
      "--clearenv",
      ...Object.entries(environment).flatMap(([name, value]) => ["--setenv", name, value]),
      "bash",
      "-c",
      inside,
      "bash",
      join(files.AppDir, "vidbee"),
      folder,
      process.execPath,
      driver
    ])
  } catch (error) {
    const result = join(folder, "result.json")
    throw new Error(
      `The launch test failed, see ${log}: ${error.message}\n${existsSync(result) ? readFileSync(result, "utf8") : ""}`
    )
  } finally {
    if (existsSync(join(folder, "app.log"))) copyFileSync(join(folder, "app.log"), log)
  }

  for (const { name, path } of databases) {
    const result = integrity(path)
    if (result !== "ok") throw new Error(`The launch test damaged its copy of ${name}: ${result}`)
  }
  const result = JSON.parse(readFileSync(join(folder, "result.json"), "utf8"))
  if (hasParties(join(profile, "parties.db")) && result.partiesListed === 0) {
    throw new Error("The database has parties, but the Parties page lists none")
  }
  return {
    ...result,
    integrity: "ok",
    schemas: Object.fromEntries(
      databases.map(({ name, path }, index) => [name, { before: before[index], after: readSchema(path) }])
    )
  }
}
