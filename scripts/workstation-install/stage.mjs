// Step 1: build the fork's main branch from a clean clone and place it beside the installed app.
import {
  constants,
  copyFileSync,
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
import { basename, join } from "node:path"
import { buildFiles, hashBuild, REPOSITORY, ROOT, run, sha256 } from "./files.mjs"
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
  return join(dist, images[0])
}

const place = async (paths, files, image, log) => {
  copyFileSync(image, files.AppImage, constants.COPYFILE_EXCL)
  if ((await sha256(image)) !== (await sha256(files.AppImage)))
    throw new Error("The AppImage copy differs from the build")
  await run("chmod", ["755", files.AppImage])
  const unpacked = mkdtempSync(join(paths.opt, ".stage-"))
  try {
    await run(files.AppImage, ["--appimage-extract"], { cwd: unpacked, log })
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
  await run("uv", ["venv", "--quiet", "--python", "3.13", files.collection], { log })
  await run(
    "uv",
    ["pip", "install", "--quiet", "--python", join(files.collection, "bin/python"), ...packages.split("\n")],
    { log }
  )
  if ((await freeze(files.collection)) !== packages)
    throw new Error("The collection packages differ from the installed build")
  writeFileSync(files.launch, launcher(paths, files), { mode: 0o755, flag: "wx" })
  return packages.split("\n")
}

export const stage = async (paths) => {
  const remote = await forkRemote()
  await run("git", ["fetch", "--quiet", remote, `+refs/heads/main:refs/remotes/${remote}/main`], {
    cwd: ROOT
  })
  const commit = await run("git", ["rev-parse", `refs/remotes/${remote}/main`], { cwd: ROOT })
  const tree = await run("git", ["rev-parse", `${commit}^{tree}`], { cwd: ROOT })
  const label = `main-${commit.slice(0, 8)}`
  const { version } = JSON.parse(
    await run("git", ["show", `${commit}:apps/desktop/package.json`], { cwd: ROOT })
  )
  const name = `vidbee-${version}-${label}`
  const files = buildFiles(paths.opt, name)
  const folder = join(paths.builds, label)
  const record = join(folder, "staged.json")
  const present = Object.values(files).filter((path) => existsSync(path))
  if (existsSync(record) && present.length === Object.values(files).length) {
    step(`${name} is already staged. Next: bun run workstation:install --switch`)
    return
  }
  if (present.length > 0)
    throw new Error(`An incomplete ${name} is in the way. Remove these files first:\n${present.join("\n")}`)

  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const log = join(folder, "build.log")
  writeFileSync(log, `commit ${commit}\n`, { mode: 0o600 })
  step(`${name}, log ${log}`)
  const work = mkdtempSync(join(folder, "work-"))
  try {
    const image = await build(join(work, "source"), commit, log)
    step("unpack beside the installed build")
    const collectionPackages = await place(paths, files, image, log)
    step("start it offline with a copy of the profile")
    const { schemas, ...result } = await launchTest(
      paths,
      files,
      join(work, "launch"),
      join(folder, "app.log")
    )
    const staged = {
      name,
      label,
      version,
      commit,
      tree,
      collectionPackages,
      schemas,
      ...(await hashBuild(files)),
      launchTest: result,
      stagedAt: new Date().toISOString()
    }
    // Written last: --switch takes only builds that passed everything above.
    writeFileSync(`${record}.new`, `${JSON.stringify(staged, null, 2)}\n`, { mode: 0o600 })
    renameSync(`${record}.new`, record)
    console.log(JSON.stringify(result, null, 2))
  } catch (error) {
    for (const path of Object.values(files)) rmSync(path, { recursive: true, force: true })
    throw error
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
  step(
    `${name} is ready. The installed app is unchanged. Next: quit VidBeep, then bun run workstation:install --switch`
  )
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
