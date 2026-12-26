import { spawn, spawnSync } from "node:child_process"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { fileURLToPath } from "node:url"
import { assert, it, onTestFinished } from "@effect/vitest"
import { buildFiles, hashBuild, layout, readSchema } from "./files.mjs"
import { stage } from "./stage.mjs"

const command = fileURLToPath(new URL("./index.mjs", import.meta.url))
// Bun puts its own node alias first in PATH, and the command runs on the pinned Node.
const version = `v${readFileSync(new URL("../../.node-version", import.meta.url), "utf8").trim()}`
const node = (process.env.PATH ?? "")
  .split(delimiter)
  .map((folder) => join(folder, "node"))
  .find((path) => spawnSync(path, ["--version"], { encoding: "utf8" }).stdout?.trim() === version)
if (node === undefined) throw new Error(`These tests need Node ${version} on PATH`)
const COMMIT = "1111111122222222333333334444444455555555"

const createDatabase = (path, version, table) => {
  const database = new DatabaseSync(path)
  database.exec(
    `PRAGMA journal_mode=WAL; CREATE TABLE ${table} (id TEXT); INSERT INTO ${table} VALUES ('kept'); PRAGMA user_version=${version}`
  )
  database.close()
}

const setPartySchema = (paths, value) => {
  const database = new DatabaseSync(join(paths.profile, "parties.db"))
  database.exec(`PRAGMA user_version=${value}`)
  database.close()
}

const placeBuild = (opt, name) => {
  const files = buildFiles(opt, name)
  mkdirSync(join(files.AppDir, "resources"), { recursive: true })
  mkdirSync(files.collection)
  writeFileSync(join(files.AppDir, "vidbee"), name)
  writeFileSync(join(files.AppDir, "resources/app.asar"), name)
  writeFileSync(files.AppImage, name)
  writeFileSync(files.launch, name)
  return files
}

/** A home folder with an installed build, a profile and a newer staged build. */
const createHome = async ({ upgrade = false, staged = true } = {}) => {
  const home = mkdtempSync(join(tmpdir(), "vidbee-install-"))
  onTestFinished(() => rmSync(home, { recursive: true, force: true }))
  const paths = layout(home)
  for (const folder of [
    paths.opt,
    paths.profile,
    join(home, ".local/bin"),
    join(home, ".local/share/applications")
  ]) {
    mkdirSync(folder, { recursive: true })
  }
  const old = placeBuild(paths.opt, "vidbee-1.0.0-main-00000000")
  for (const { path, kind } of paths.links) symlinkSync(old[kind], path)
  writeFileSync(
    paths.desktopFile,
    "[Desktop Entry]\nName=VidBeep\nMimeType=video/old;x-scheme-handler/vidbee;\nX-AppImage-Version=1.0.0-main.00000000\n"
  )
  createDatabase(join(paths.profile, "vidbee.db"), 0, "tasks")
  createDatabase(join(paths.profile, "parties.db"), 14, "party")
  mkdirSync(join(paths.profile, "party-recovery"))
  writeFileSync(join(paths.profile, "party-recovery/generation"), "3")

  const name = "vidbee-1.1.0-main-11111111"
  if (!staged) return { home, paths, old, files: buildFiles(paths.opt, name) }
  const files = placeBuild(paths.opt, name)
  const schemas = Object.fromEntries(
    ["vidbee.db", "parties.db"].map((database) => {
      const before = readSchema(join(paths.profile, database))
      const after = upgrade && database === "parties.db" ? { ...before, version: 19 } : before
      return [database, { before, after }]
    })
  )
  const folder = join(paths.builds, "main-11111111")
  mkdirSync(folder, { recursive: true })
  writeFileSync(
    join(folder, "staged.json"),
    JSON.stringify({
      name,
      label: "main-11111111",
      version: "1.1.0",
      commit: COMMIT,
      tree: COMMIT,
      mimeTypes: ["video/mp4", "inode/directory"],
      collectionPackages: ["tool==1"],
      schemas,
      ...(await hashBuild(files)),
      launchTest: { integrity: "ok" },
      stagedAt: "2026-12-25T00:00:00.000Z"
    })
  )
  return { home, paths, old, files }
}

/** Puts a program in the place of `update-desktop-database`. It writes down the folder it is asked to read. */
const replaceRefresh = (home, end) => {
  const tools = join(home, "tools")
  mkdirSync(tools)
  writeFileSync(
    join(tools, "update-desktop-database"),
    `#!/bin/sh\nprintf '%s\\n' "$@" >> '${home}/refreshed'\nexit ${end}\n`,
    { mode: 0o755 }
  )
}

const start = (home, ...options) =>
  spawnSync(node, [command, "--switch", "--home", home, ...options], {
    encoding: "utf8",
    env: { ...process.env, PATH: [join(home, "tools"), process.env.PATH].join(delimiter) }
  })

const assertUnchanged = ({ paths, old }) => {
  for (const { path, kind } of paths.links) assert.strictEqual(readlinkSync(path), old[kind])
  assert.match(readFileSync(paths.desktopFile, "utf8"), /1\.0\.0-main\.00000000/)
  assert.strictEqual(existsSync(join(paths.opt, "backups")), false)
}

it("a dry run checks everything and changes nothing", async () => {
  const fixture = await createHome()
  const result = start(fixture.home, "--dry-run")
  assert.strictEqual(result.status, 0, result.stderr)
  assert.match(result.stdout, /Dry run: every check passed/)
  assertUnchanged(fixture)
})

it("the switch backs up the databases, moves the links and writes a receipt", async () => {
  const { home, paths, old, files } = await createHome()
  const before = readFileSync(paths.desktopFile, "utf8")
  replaceRefresh(home, 0)
  const result = start(home)
  assert.strictEqual(result.status, 0, result.stderr)
  assert.strictEqual(readFileSync(join(home, "refreshed"), "utf8"), `${dirname(paths.desktopFile)}\n`)
  for (const { path, kind } of paths.links) assert.strictEqual(readlinkSync(path), files[kind])
  assert.strictEqual(
    readFileSync(paths.desktopFile, "utf8"),
    "[Desktop Entry]\nName=VidBeep\nMimeType=video/mp4;inode/directory;x-scheme-handler/vidbee;\nX-AppImage-Version=1.1.0-main.11111111\n"
  )
  const receipt = JSON.parse(readFileSync(join(paths.opt, "workstation-install-main-11111111.json"), "utf8"))
  assert.strictEqual(receipt.sourceCommit, COMMIT)
  assert.strictEqual(receipt.links.at(-1).previous, old.AppDir)
  assert.match(receipt.note, /No database schema changes/)
  assert.isTrue(receipt.note.includes(`copy ${receipt.desktopFileBackup} to ${paths.desktopFile}`))
  assert.strictEqual(readFileSync(receipt.desktopFileBackup, "utf8"), before)
  assert.strictEqual(readFileSync(receipt.partyRecoveryGenerationBackup, "utf8"), "3")
  const backup = new DatabaseSync(receipt.partiesDatabaseBackup, { readOnly: true })
  onTestFinished(() => backup.close())
  assert.strictEqual(backup.prepare("SELECT id FROM party").get().id, "kept")
  assert.match(start(home).stdout, /already the installed build/)
})

it("a build stays installed when the file managers cannot be told", async () => {
  const { home, paths, files } = await createHome()
  replaceRefresh(home, 3)
  const result = start(home)
  assert.strictEqual(result.status, 0, result.stderr)
  assert.match(result.stdout, /was not refreshed: update-desktop-database .* ended with 3/)
  for (const { path, kind } of paths.links) assert.strictEqual(readlinkSync(path), files[kind])
  assert.match(readFileSync(paths.desktopFile, "utf8"), /1\.1\.0-main\.11111111/)
})

it("a database upgrade needs --allow-upgrade and the receipt says how to go back", async () => {
  const fixture = await createHome({ upgrade: true })
  const refused = start(fixture.home)
  assert.strictEqual(refused.status, 1)
  assert.match(refused.stdout, /upgrades parties\.db: schema 14, 0 migrations -> schema 19/)
  assertUnchanged(fixture)
  const result = start(fixture.home, "--allow-upgrade")
  assert.strictEqual(result.status, 0, result.stderr)
  const receipt = JSON.parse(
    readFileSync(join(fixture.paths.opt, "workstation-install-main-11111111.json"), "utf8")
  )
  assert.isTrue(receipt.note.includes(receipt.partiesDatabaseBackup))
  assert.isTrue(receipt.note.includes(receipt.partyRecoveryGenerationBackup))
  assert.isTrue(receipt.note.includes(receipt.desktopFileBackup))
})

it("the switch refuses while a process holds a live database", async () => {
  const fixture = await createHome()
  const holder = spawn("tail", ["-f", join(fixture.paths.profile, "parties.db")], {
    stdio: ["ignore", "pipe", "ignore"]
  })
  onTestFinished(() => holder.kill())
  await new Promise((resolve) => holder.stdout.once("data", resolve))
  for (const options of [["--dry-run"], []]) {
    const result = start(fixture.home, ...options)
    assert.strictEqual(result.status, 1)
    assert.match(result.stderr, /VidBeep is running/)
  }
  assertUnchanged(fixture)
})

it("the switch refuses a changed build and a database the launch test did not see", async () => {
  const changed = await createHome()
  writeFileSync(changed.files.launch, "changed")
  assert.match(start(changed.home).stderr, /launcherSha256 .* changed since it was staged/)
  assertUnchanged(changed)

  const drifted = await createHome()
  setPartySchema(drifted.paths, 15)
  assert.match(start(drifted.home, "--allow-upgrade").stderr, /Stage the build again/)
  assertUnchanged(drifted)
})

it("a failed switch installs the previous build again", async () => {
  const { home, paths, old } = await createHome()
  // The links move first. The desktop entry in a read-only folder then makes the switch fail.
  const applications = dirname(paths.desktopFile)
  chmodSync(applications, 0o555)
  const result = start(home)
  chmodSync(applications, 0o755)
  assert.match(result.stderr, /the previous build is installed again/)
  for (const { path, kind } of paths.links) assert.strictEqual(readlinkSync(path), old[kind])
  assert.match(readFileSync(paths.desktopFile, "utf8"), /1\.0\.0-main\.00000000/)
  assert.strictEqual(readdirSync(join(paths.opt, "backups")).length, 1)
})

it("the steps cannot be combined", () => {
  for (const options of [[], ["--stage", "--switch"], ["--stage", "--dry-run"]]) {
    const result = spawnSync(node, [command, ...options], { encoding: "utf8" })
    assert.strictEqual(result.status, 1)
    assert.match(result.stderr, /Usage/)
  }
})

/** The slow steps of --stage, replaced. `overrides` changes one of them. */
const stageSteps = (overrides = {}) => ({
  findMain: async () => ({ commit: COMMIT, tree: COMMIT, version: "1.1.0" }),
  build: async () => "image",
  place: async (paths, files, _image, _log, claim) => {
    for (const path of Object.values(files)) claim(path)
    placeBuild(paths.opt, "vidbee-1.1.0-main-11111111")
    return ["tool==1"]
  },
  launchTest: async (paths) => ({
    integrity: "ok",
    schemas: Object.fromEntries(
      ["vidbee.db", "parties.db"].map((name) => {
        const schema = readSchema(join(paths.profile, name))
        return [name, { before: schema, after: schema }]
      })
    )
  }),
  ...overrides
})

const rejection = async (promise) => {
  try {
    await promise
  } catch (error) {
    return error.message
  }
  throw new Error("Expected a rejection")
}

it("a second stage of the same build stops and leaves the first one alone", async () => {
  const { home, paths, files } = await createHome({ staged: false })
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  const build = async () => {
    started.resolve()
    await release.promise
    return "image"
  }
  const first = stage(paths, stageSteps({ build }))
  await started.promise
  assert.match(await rejection(stage(paths, stageSteps())), /Another run is staging/)
  release.resolve()
  await first
  for (const path of Object.values(files)) assert.isTrue(existsSync(path))
  assert.match(start(home, "--dry-run").stdout, /every check passed/)
})

it("a failed stage removes only the files it placed", async () => {
  const { paths, files } = await createHome({ staged: false })
  const build = async () => {
    writeFileSync(files.launch, "of another run")
    return "image"
  }
  const place = async (_paths, _files, _image, _log, claim) => {
    claim(files.AppImage)
    writeFileSync(files.AppImage, "placed")
    claim(files.launch)
  }
  assert.match(await rejection(stage(paths, stageSteps({ build, place }))), /was left alone/)
  assert.strictEqual(readFileSync(files.launch, "utf8"), "of another run")
  assert.isFalse(existsSync(files.AppImage))
  assert.deepStrictEqual(readdirSync(join(paths.builds, "main-11111111")), ["build.log"])
})

it("a new stage repeats only the launch test after a live schema changed", async () => {
  const { home, paths } = await createHome()
  const build = () => Promise.reject(new Error("built again"))
  const launchTest = () => Promise.reject(new Error("tested again"))
  await stage(paths, stageSteps({ build, launchTest }))
  setPartySchema(paths, 15)
  assert.match(start(home, "--dry-run").stderr, /Stage the build again/)
  await stage(paths, stageSteps({ build }))
  assert.match(start(home, "--dry-run").stdout, /every check passed/)
})

it("a new stage names the files of a changed build and removes none", async () => {
  const { files, paths } = await createHome()
  writeFileSync(files.launch, "changed")
  const message = await rejection(stage(paths, stageSteps()))
  assert.match(message, /launcherSha256 .* changed since it was staged/)
  assert.isTrue(message.includes(files.AppDir))
  renameSync(paths.current, `${paths.current}-before`)
  symlinkSync(files.AppDir, paths.current)
  assert.match(await rejection(stage(paths, stageSteps())), /It is the installed build/)
  for (const path of Object.values(files)) assert.isTrue(existsSync(path))
})
