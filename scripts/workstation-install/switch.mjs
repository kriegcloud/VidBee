// Step 2: make the staged build the installed one. Everything is checked and backed up before the first link moves.
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  statSync,
  symlinkSync,
  writeFileSync
} from "node:fs"
import { dirname, join } from "node:path"
import {
  buildFiles,
  changedHashes,
  copyDatabase,
  DATABASES,
  hashBuild,
  REPOSITORY,
  ROOT,
  readSchema,
  run,
  same,
  sha256
} from "./files.mjs"
import { readStaged } from "./stage.mjs"

const DATABASE_KEYS = { "vidbee.db": "databaseBackup", "parties.db": "partiesDatabaseBackup" }

/** Processes that run from an installed build or hold one of the live databases open. */
export const usingVidBee = (paths) => {
  const databases = DATABASES.map((name) => join(paths.profile, name))
    .filter((path) => existsSync(path))
    .map((path) => statSync(path))
  const found = []
  for (const pid of readdirSync("/proc").filter(
    (name) => /^\d+$/.test(name) && Number(name) !== process.pid
  )) {
    try {
      const executable = readlinkSync(`/proc/${pid}/exe`)
      const holds = () =>
        readdirSync(`/proc/${pid}/fd`).some((fd) => {
          try {
            const open = statSync(`/proc/${pid}/fd/${fd}`)
            return databases.some(({ dev, ino }) => dev === open.dev && ino === open.ino)
          } catch {
            return false // Closed since the listing.
          }
        })
      if (executable.startsWith(`${paths.opt}/`) || holds()) found.push(`${pid} ${executable}`)
    } catch {
      // Ended since the listing, or a process of another user.
    }
  }
  return found
}

const refuseWhileRunning = (paths) => {
  const found = usingVidBee(paths)
  if (found.length > 0) {
    throw new Error(
      `VidBeep is running. Quit it first, nothing was changed:\n${found.slice(0, 5).join("\n")}`
    )
  }
}

const describe = ({ version, migrations }) => `schema ${version}, ${migrations} migrations`

/** The databases the first start of the new build changes, compared with what the launch test saw. */
const upgrades = (paths, staged) =>
  DATABASES.flatMap((name) => {
    const live = readSchema(join(paths.profile, name))
    const { before, after } = staged.schemas[name]
    if (same(live, after)) return []
    if (same(live, before)) return [{ name, before, after }]
    throw new Error(
      `${name} (${describe(live)}) is not in the state the launch test started from (${describe(before)}). ` +
        "Its schema changed since. Stage the build again, nothing was changed"
    )
  })

/** The pull requests between two installed commits, newest first. */
const pullRequests = async (from, to) => {
  if (from === undefined) return []
  const log = await run("git", ["log", "--first-parent", "--format=%s", `${from}..${to}`], { cwd: ROOT })
  return log.split("\n").flatMap((subject) => {
    const number = subject.match(/^Merge pull request #(\d+)/)?.[1] ?? subject.match(/\(#(\d+)\)$/)?.[1]
    return number === undefined ? [] : [`https://github.com/${REPOSITORY}/pull/${number}`]
  })
}

const previousCommit = (paths) => {
  const name = readlinkSync(paths.current)
  const receipts = readdirSync(paths.opt)
    .filter((file) => /^workstation-install-.*\.json$/.test(file))
    .map((file) => JSON.parse(readFileSync(join(paths.opt, file), "utf8")))
  return receipts.find(({ appDir }) => appDir === name)?.sourceCommit
}

const replaceLink = (path, target) => {
  const next = `${path}.new-${process.pid}`
  symlinkSync(target, next)
  renameSync(next, path)
}

const writeDurably = (path, text, mode) => {
  const next = `${path}.new-${process.pid}`
  writeFileSync(next, text, { mode, flag: "wx" })
  const file = openSync(next, "r")
  fsyncSync(file)
  closeSync(file)
  renameSync(next, path)
}

const rollback = (paths, changed, receipt) => {
  const links =
    `quit VidBeep, point every path in links at its previous target, copy ${receipt.desktopFileBackup} to ` +
    `${paths.desktopFile} and run update-desktop-database ${dirname(paths.desktopFile)}`
  if (changed.length === 0) return `No database schema changes. To go back: ${links}.`
  const list = changed
    .map(({ name, before, after }) => `${name} (${describe(before)} to ${describe(after)})`)
    .join(" and ")
  const restore = changed.map(({ name }) => {
    const live = join(paths.profile, name)
    return `remove ${live}, ${live}-wal and ${live}-shm and copy ${receipt[DATABASE_KEYS[name]]} to ${live}`
  })
  if (changed.some(({ name }) => name === "parties.db")) {
    restore.push(
      `copy ${receipt.partyRecoveryGenerationBackup} to ${join(paths.profile, "party-recovery/generation")}`
    )
  }
  return (
    `The first start upgrades ${list}. The previous build may refuse the upgraded data. To go back: ${links}, then ` +
    `${restore.join(", then ")}. Changes made after ${receipt.databaseBackupsTakenAt} are not in the backups.`
  )
}

/**
 * The owner's launcher for a build: its version and the file types it opens. The link schemes stay as they are.
 * Which app opens a type by default is set in `mimeapps.list`, and the switch never touches that file.
 */
const renderDesktopFile = (desktop, versionLine, { version, commit, mimeTypes = [] }) => {
  const line = `X-AppImage-Version=${version}-main.${commit.slice(0, 8)}`
  if (mimeTypes.length === 0) return desktop.replace(versionLine, line)
  const typeLine = /^MimeType=(.*)\n/m
  const present = desktop.match(typeLine)?.[1].split(";") ?? []
  const types = [...mimeTypes, ...present.filter((type) => type.startsWith("x-scheme-handler/"))]
  return desktop.replace(typeLine, "").replace(versionLine, `MimeType=${types.join(";")};\n${line}`)
}

export const switchBuild = async (paths, { dryRun = false, allowUpgrade = false } = {}) => {
  refuseWhileRunning(paths)
  const staged = readStaged(paths)
  const files = buildFiles(paths.opt, staged.name)
  const links = paths.links.map(({ path, kind }) => {
    if (!lstatSync(path).isSymbolicLink()) throw new Error(`${path} is not a link, nothing was changed`)
    return { path, previous: readlinkSync(path), current: files[kind] }
  })
  if (links.every(({ previous, current }) => previous === current)) {
    console.log(`[switch] ${staged.name} is already the installed build`)
    return
  }
  const hashes = await hashBuild(files)
  const wrong = changedHashes(hashes, staged)
  if (wrong.length > 0) {
    throw new Error(`${wrong.join(", ")} of ${staged.name} changed since it was staged, nothing was changed`)
  }
  const desktop = readFileSync(paths.desktopFile, "utf8")
  const versionLine = /^X-AppImage-Version=.*$/m
  if (!versionLine.test(desktop))
    throw new Error(`${paths.desktopFile} has no X-AppImage-Version line, nothing was changed`)
  const changed = upgrades(paths, staged)
  const pulls = await pullRequests(previousCommit(paths), staged.commit).catch((error) => {
    console.log(`[switch] The pull request list is unknown: ${error.message}`)
    return []
  })

  console.log(`[switch] ${links.at(-1).previous}\n      -> ${links.at(-1).current}`)
  console.log(`[switch] ${pulls.length} pull requests since the installed build`)
  for (const { name, before, after } of changed) {
    console.log(`[switch] The first start upgrades ${name}: ${describe(before)} -> ${describe(after)}`)
  }
  if (changed.length > 0 && !allowUpgrade) {
    throw new Error(
      "This build upgrades a database, and the previous build may then refuse it. Nothing was changed. To go on, add --allow-upgrade"
    )
  }
  if (dryRun) {
    console.log("[switch] Dry run: every check passed, nothing was changed")
    return
  }

  const takenAt = new Date().toISOString()
  const folder = join(paths.opt, "backups", `${takenAt.replace(/[:.]/g, "-")}-pre-${staged.label}`)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  for (const name of DATABASES) await copyDatabase(join(paths.profile, name), join(folder, name))
  copyFileSync(join(paths.profile, "party-recovery/generation"), join(folder, "party-recovery-generation"))
  copyFileSync(paths.desktopFile, join(folder, "vidbee.desktop"))
  writeDurably(join(folder, "launch-links.json"), `${JSON.stringify(links, null, 1)}\n`, 0o600)
  console.log(`[switch] Backups in ${folder}`)

  const receiptPath = join(paths.opt, `workstation-install-${staged.label}.json`)
  const receipt = {
    application: "VidBeep",
    version: staged.version,
    architecture: "linux-x64",
    sourceCommit: staged.commit,
    sourceTree: staged.tree,
    branch: "main",
    remote: `https://github.com/${REPOSITORY}`,
    appDir: files.AppDir,
    appImage: files.AppImage,
    launcher: files.launch,
    desktopFile: paths.desktopFile,
    desktopFileBackup: join(folder, "vidbee.desktop"),
    ...hashes,
    previousLaunchers: join(folder, "launch-links.json"),
    databaseBackup: join(folder, "vidbee.db"),
    partiesDatabaseBackup: join(folder, "parties.db"),
    databaseBackupsTakenAt: takenAt,
    partyRecoveryGenerationBackup: join(folder, "party-recovery-generation"),
    collectionPython: join(files.collection, "bin/python"),
    collectionPackages: staged.collectionPackages,
    buildLogs: join(paths.builds, staged.label),
    links,
    pullRequests: pulls,
    schemas: staged.schemas,
    packagedLaunchTest: staged.launchTest
  }
  // The backups take a while, and the app may have been started meanwhile.
  refuseWhileRunning(paths)
  const undo = []
  try {
    for (const { path, previous, current } of links) {
      replaceLink(path, current)
      undo.unshift(() => replaceLink(path, previous))
    }
    writeDurably(paths.desktopFile, renderDesktopFile(desktop, versionLine, staged), 0o644)
    undo.unshift(() => writeDurably(paths.desktopFile, desktop, 0o644))
    receipt.desktopSha256 = await sha256(paths.desktopFile)
    receipt.installedAt = new Date().toISOString()
    receipt.note = rollback(paths, changed, receipt)
    writeDurably(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, 0o600)
  } catch (error) {
    for (const step of undo) step()
    throw new Error(`The switch failed and the previous build is installed again: ${error.message}`)
  }
  // GTK file managers read the file types from a cache in this folder. The new build is good without it.
  await run("update-desktop-database", [dirname(paths.desktopFile)]).catch((error) =>
    console.log(`[switch] The file managers' list of apps was not refreshed: ${error.message}`)
  )
  console.log(`[switch] ${staged.name} is installed. Receipt: ${receiptPath}\n[switch] ${receipt.note}`)
}
