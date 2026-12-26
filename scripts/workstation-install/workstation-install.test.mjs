import assert from "node:assert/strict"
import { spawn, spawnSync } from "node:child_process"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { buildFiles, hashBuild, layout, readSchema } from "./files.mjs"

const command = fileURLToPath(new URL("./index.mjs", import.meta.url))
const COMMIT = "1111111122222222333333334444444455555555"

const createDatabase = (path, version, table) => {
  const database = new DatabaseSync(path)
  database.exec(
    `PRAGMA journal_mode=WAL; CREATE TABLE ${table} (id TEXT); INSERT INTO ${table} VALUES ('kept'); PRAGMA user_version=${version}`
  )
  database.close()
}

const placeBuild = (opt, name) => {
  const files = buildFiles(opt, name)
  mkdirSync(join(files.AppDir, "resources"), { recursive: true })
  writeFileSync(join(files.AppDir, "vidbee"), name)
  writeFileSync(join(files.AppDir, "resources/app.asar"), name)
  writeFileSync(files.AppImage, name)
  writeFileSync(files.launch, name)
  return files
}

/** A home folder with an installed build, a profile and a newer staged build. */
const createHome = async (t, { upgrade = false } = {}) => {
  const home = mkdtempSync(join(tmpdir(), "vidbee-install-"))
  t.after(() => rmSync(home, { recursive: true, force: true }))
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
  writeFileSync(paths.desktopFile, "[Desktop Entry]\nName=VidBeep\nX-AppImage-Version=1.0.0-main.00000000\n")
  createDatabase(join(paths.profile, "vidbee.db"), 0, "tasks")
  createDatabase(join(paths.profile, "parties.db"), 14, "party")
  mkdirSync(join(paths.profile, "party-recovery"))
  writeFileSync(join(paths.profile, "party-recovery/generation"), "3")

  const name = "vidbee-1.1.0-main-11111111"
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
      collectionPackages: ["tool==1"],
      schemas,
      ...(await hashBuild(files)),
      launchTest: { integrity: "ok" },
      stagedAt: "2026-12-25T00:00:00.000Z"
    })
  )
  return { home, paths, old, files }
}

const start = (home, ...options) =>
  spawnSync(process.execPath, [command, "--switch", "--home", home, ...options], { encoding: "utf8" })

const assertUnchanged = ({ paths, old }) => {
  for (const { path, kind } of paths.links) assert.equal(readlinkSync(path), old[kind])
  assert.match(readFileSync(paths.desktopFile, "utf8"), /1\.0\.0-main\.00000000/)
  assert.equal(existsSync(join(paths.opt, "backups")), false)
}

test("a dry run checks everything and changes nothing", async (t) => {
  const fixture = await createHome(t)
  const result = start(fixture.home, "--dry-run")
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Dry run: every check passed/)
  assertUnchanged(fixture)
})

test("the switch backs up the databases, moves the links and writes a receipt", async (t) => {
  const { home, paths, old, files } = await createHome(t)
  const result = start(home)
  assert.equal(result.status, 0, result.stderr)
  for (const { path, kind } of paths.links) assert.equal(readlinkSync(path), files[kind])
  assert.match(readFileSync(paths.desktopFile, "utf8"), /^X-AppImage-Version=1\.1\.0-main\.11111111$/m)
  const receipt = JSON.parse(readFileSync(join(paths.opt, "workstation-install-main-11111111.json"), "utf8"))
  assert.equal(receipt.sourceCommit, COMMIT)
  assert.equal(receipt.links.at(-1).previous, old.AppDir)
  assert.match(receipt.note, /No database schema changes/)
  assert.equal(readFileSync(receipt.partyRecoveryGenerationBackup, "utf8"), "3")
  const backup = new DatabaseSync(receipt.partiesDatabaseBackup, { readOnly: true })
  t.after(() => backup.close())
  assert.equal(backup.prepare("SELECT id FROM party").get().id, "kept")
  assert.match(start(home).stdout, /already the installed build/)
})

test("a database upgrade needs --allow-upgrade and the receipt says how to go back", async (t) => {
  const fixture = await createHome(t, { upgrade: true })
  const refused = start(fixture.home)
  assert.equal(refused.status, 1)
  assert.match(refused.stdout, /upgrades parties\.db: schema 14, 0 migrations -> schema 19/)
  assertUnchanged(fixture)
  const result = start(fixture.home, "--allow-upgrade")
  assert.equal(result.status, 0, result.stderr)
  const receipt = JSON.parse(
    readFileSync(join(fixture.paths.opt, "workstation-install-main-11111111.json"), "utf8")
  )
  assert.ok(receipt.note.includes(receipt.partiesDatabaseBackup))
  assert.ok(receipt.note.includes(receipt.partyRecoveryGenerationBackup))
})

test("the switch refuses while a process holds a live database", async (t) => {
  const fixture = await createHome(t)
  const holder = spawn("tail", ["-f", join(fixture.paths.profile, "parties.db")], {
    stdio: ["ignore", "pipe", "ignore"]
  })
  t.after(() => holder.kill())
  await new Promise((resolve) => holder.stdout.once("data", resolve))
  for (const options of [["--dry-run"], []]) {
    const result = start(fixture.home, ...options)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /VidBeep is running/)
  }
  assertUnchanged(fixture)
})

test("the switch refuses a changed build and a database the launch test did not see", async (t) => {
  const changed = await createHome(t)
  writeFileSync(changed.files.launch, "changed")
  assert.match(start(changed.home).stderr, /launcherSha256 .* changed since it was staged/)
  assertUnchanged(changed)

  const drifted = await createHome(t)
  const database = new DatabaseSync(join(drifted.paths.profile, "parties.db"))
  database.exec("PRAGMA user_version=15")
  database.close()
  assert.match(start(drifted.home, "--allow-upgrade").stderr, /Stage the build again/)
  assertUnchanged(drifted)
})

test("a failed switch installs the previous build again", async (t) => {
  const { home, paths, old } = await createHome(t)
  // The links move first. The desktop entry in a read-only folder then makes the switch fail.
  const applications = dirname(paths.desktopFile)
  chmodSync(applications, 0o555)
  const result = start(home)
  chmodSync(applications, 0o755)
  assert.match(result.stderr, /the previous build is installed again/)
  for (const { path, kind } of paths.links) assert.equal(readlinkSync(path), old[kind])
  assert.match(readFileSync(paths.desktopFile, "utf8"), /1\.0\.0-main\.00000000/)
  assert.equal(readdirSync(join(paths.opt, "backups")).length, 1)
})

test("the steps cannot be combined", () => {
  for (const options of [[], ["--stage", "--switch"], ["--stage", "--dry-run"]]) {
    const result = spawnSync(process.execPath, [command, ...options], { encoding: "utf8" })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Usage/)
  }
})
