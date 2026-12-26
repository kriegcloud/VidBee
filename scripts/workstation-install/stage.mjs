// Step 1: build the fork's main branch from a clean clone and place it beside the installed app.
import { createHash } from "node:crypto"
import {
  constants,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  writeFileSync
} from "node:fs"
import { basename, dirname, join } from "node:path"
import { parse } from "yaml"
import { listen } from "../test-slot.mjs"
import {
  buildFiles,
  changedHashes,
  hashBuild,
  liveSchemas,
  REPOSITORY,
  ROOT,
  run,
  same,
  sha256
} from "./files.mjs"
import { launchTest } from "./launch-test.mjs"

/** On the owner's workstation `origin` is the upstream project, so the fork is found by its address. */
const forkRemote = async () => {
  for (const name of (await run("git", ["remote"], { cwd: ROOT })).split("\n")) {
    const url = await run("git", ["remote", "get-url", name], { cwd: ROOT })
    if (
      url
        .replace(/\.git$/, "")
        .toLowerCase()
        .endsWith(REPOSITORY.toLowerCase())
    )
      return name
  }
  throw new Error(`No git remote points at ${REPOSITORY}`)
}

const step = (text) => console.log(`[stage] ${text}`)

const launcher = (paths, files) => `#!/bin/sh
# Use the isolated collection environment for this VidBeep build. Keep an explicit override.
executable="${paths.current}/vidbee"
if [ "$executable" -ef "${files.AppDir}/vidbee" ] && [ -x "${files.collection}/bin/python" ]; then
    export VIDBEE_COLLECTION_PYTHON="\${VIDBEE_COLLECTION_PYTHON:-${files.collection}/bin/python}"
fi
exec "$executable" "$@"
`

/** Build in a clone of its own, so no checkout or worktree of another task is touched. */
const build = async (source, commit, log) => {
  await run("git", ["clone", "--quiet", "--shared", "--no-checkout", ROOT, source], { log })
  await run("git", ["checkout", "--quiet", "--detach", commit], { cwd: source, log })
  const options = { cwd: source, log, env: { ...process.env, MISE_TRUSTED_CONFIG_PATHS: source } }
  step("install dependencies")
  await run("bun", ["install", "--frozen-lockfile"], options)
  step("build the Linux packages")
  await run("node", ["scripts/test-slot.mjs", "bun", "run", "build:linux"], options)
  await run("node", ["apps/desktop/scripts/check-packaged-sherpa.cjs", "linux"], options)
  const changed = await run("git", ["status", "--porcelain"], { cwd: source })
  if (changed !== "") throw new Error(`The build changed tracked files:\n${changed}`)
  const dist = join(source, "apps/desktop/dist")
  const images = readdirSync(dist).filter((name) => name.endsWith(".AppImage"))
  if (images.length !== 1) throw new Error(`Expected one AppImage in ${dist}, found ${images.length}`)
  // The interface scripts are minified, so an error report needs the maps of the same build.
  cpSync(join(dist, "renderer-maps"), join(dirname(log), "renderer-maps"), { recursive: true })
  return join(dist, images[0])
}

/** Every file goes through `claim` first, which refuses one that is already there. */
const place = async (paths, files, image, log, claim) => {
  claim(files.AppImage)
  copyFileSync(image, files.AppImage, constants.COPYFILE_EXCL)
  if ((await sha256(image)) !== (await sha256(files.AppImage)))
    throw new Error("The AppImage copy differs from the build")
  await run("chmod", ["755", files.AppImage])
  const unpacked = mkdtempSync(join(paths.opt, ".stage-"))
  try {
    await run(files.AppImage, ["--appimage-extract"], { cwd: unpacked, log })
    claim(files.AppDir)
    renameSync(join(unpacked, "squashfs-root"), files.AppDir)
  } finally {
    rmSync(unpacked, { recursive: true, force: true })
  }
  // The collection tools keep the versions of the installed build.
  const previous = buildFiles(paths.opt, basename(readlinkSync(paths.current), ".AppDir"))
  const freeze = (environment) =>
    run("uv", ["pip", "freeze", "--quiet", "--python", join(environment, "bin/python")])
  const packages = await freeze(previous.collection)
  if (packages === "") throw new Error(`No collection packages in ${previous.collection}`)
  claim(files.collection)
  await run("uv", ["venv", "--quiet", "--python", "3.13", files.collection], { log })
  await run(
    "uv",
    ["pip", "install", "--quiet", "--python", join(files.collection, "bin/python"), ...packages.split("\n")],
    { log }
  )
  if ((await freeze(files.collection)) !== packages)
    throw new Error("The collection packages differ from the installed build")
  claim(files.launch)
  writeFileSync(files.launch, launcher(paths, files), { mode: 0o755, flag: "wx" })
  return packages.split("\n")
}

const findMain = async () => {
  const remote = await forkRemote()
  await run("git", ["fetch", "--quiet", remote, `+refs/heads/main:refs/remotes/${remote}/main`], {
    cwd: ROOT
  })
  const commit = await run("git", ["rev-parse", `refs/remotes/${remote}/main`], { cwd: ROOT })
  const tree = await run("git", ["rev-parse", `${commit}^{tree}`], { cwd: ROOT })
  const { version } = JSON.parse(
    await run("git", ["show", `${commit}:apps/desktop/package.json`], { cwd: ROOT })
  )
  const { linux } = parse(
    await run("git", ["show", `${commit}:apps/desktop/electron-builder.yml`], { cwd: ROOT })
  )
  // The switch writes these into the launcher, so a file manager offers the app for what this build opens.
  return { commit, tree, version, mimeTypes: linux.mimeTypes ?? [] }
}

/** A finished stage writes this last, so --switch takes only builds that passed everything before it. */
const writeRecord = (record, staged) => {
  writeFileSync(`${record}.new`, `${JSON.stringify(staged, null, 2)}\n`, { mode: 0o600 })
  renameSync(`${record}.new`, record)
}

/** Start the build with a new copy of the profile. The copy is removed in every case. */
const launch = async (paths, files, folder, steps) => {
  step("start it offline with a copy of the profile")
  const work = mkdtempSync(join(folder, "work-"))
  try {
    const { schemas, ...result } = await steps.launchTest(
      paths,
      files,
      join(work, "launch"),
      join(folder, "app.log")
    )
    console.log(JSON.stringify(result, null, 2))
    return { schemas, launchTest: result, stagedAt: new Date().toISOString() }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** Keep a staged build, and test it again when the live databases changed since its launch test. */
const refresh = async (paths, files, folder, record, steps) => {
  const staged = JSON.parse(readFileSync(record, "utf8"))
  const wrong = changedHashes(await hashBuild(files), staged)
  if (wrong.length > 0) {
    const advice =
      readlinkSync(paths.current) === files.AppDir
        ? "It is the installed build, so install another build before you remove it"
        : `To build it again, remove these files first:\n${Object.values(files).join("\n")}`
    throw new Error(`${wrong.join(", ")} of ${staged.name} changed since it was staged. ${advice}`)
  }
  const before = Object.fromEntries(
    Object.entries(staged.schemas).map(([name, schemas]) => [name, schemas.before])
  )
  if (same(before, liveSchemas(paths))) {
    step(`${staged.name} is already staged. Next: bun run workstation:install --switch`)
    return
  }
  step(`${staged.name} is already built, but a database schema changed since its launch test`)
  writeRecord(record, { ...staged, ...(await launch(paths, files, folder, steps)) })
  step(`${staged.name} is ready again. Next: bun run workstation:install --switch`)
}

const create = async (paths, files, folder, record, source, steps) => {
  const log = join(folder, "build.log")
  writeFileSync(log, `commit ${source.commit}\n`, { mode: 0o600 })
  step(`${source.name}, log ${log}`)
  const work = mkdtempSync(join(folder, "work-"))
  const placed = []
  const claim = (path) => {
    if (existsSync(path)) throw new Error(`${path} appeared during the build and was left alone`)
    placed.push(path)
  }
  try {
    const image = await steps.build(join(work, "source"), source.commit, log)
    step("unpack beside the installed build")
    const collectionPackages = await steps.place(paths, files, image, log, claim)
    const tested = await launch(paths, files, folder, steps)
    writeRecord(record, { ...source, collectionPackages, ...(await hashBuild(files)), ...tested })
  } catch (error) {
    for (const path of placed) rmSync(path, { recursive: true, force: true })
    throw error
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
  step(
    `${source.name} is ready. The installed app is unchanged. Next: quit VidBeep, then bun run workstation:install --switch`
  )
}

export const stage = async (paths, steps = { findMain, build, place, launchTest }) => {
  const main = await steps.findMain()
  const label = `main-${main.commit.slice(0, 8)}`
  const source = { name: `vidbee-${main.version}-${label}`, label, ...main }
  const files = buildFiles(paths.opt, source.name)
  const folder = join(paths.builds, label)
  const record = join(folder, "staged.json")
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  // The kernel frees this name when the process ends, however it ends.
  const lock = await listen(`vidbee-stage-${createHash("sha256").update(folder).digest("hex")}`)
  if (lock === undefined) throw new Error(`Another run is staging ${source.name}. Wait for it to end`)
  try {
    const present = Object.values(files).filter((path) => existsSync(path))
    if (existsSync(record) && present.length === Object.values(files).length) {
      await refresh(paths, files, folder, record, steps)
      return
    }
    if (present.length > 0 && readlinkSync(paths.current) === files.AppDir) {
      throw new Error(`${source.name} is the installed build, but it has no complete staging record`)
    }
    if (present.length > 0) {
      throw new Error(
        `An incomplete ${source.name} is in the way. Remove these files first:\n${present.join("\n")}`
      )
    }
    await create(paths, files, folder, record, source, steps)
  } finally {
    lock.close()
  }
}

export const readStaged = (paths) => {
  const records = (existsSync(paths.builds) ? readdirSync(paths.builds) : [])
    .map((label) => join(paths.builds, label, "staged.json"))
    .filter((path) => existsSync(path))
    .map((path) => JSON.parse(readFileSync(path, "utf8")))
    .sort((a, b) => b.stagedAt.localeCompare(a.stagedAt))
  if (records.length === 0) throw new Error("No staged build. Run bun run workstation:install --stage first")
  return records[0]
}
