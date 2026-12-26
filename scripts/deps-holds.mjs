// Shows the dependencies that an update leaves alone, and finds updates that would not take effect.
//
//   bun run deps:holds                     each hold of syncpack.config.ts: its reason and the newest versions
//   bun scripts/deps-holds.mjs --check     part of `bun run deps:check`, works without the network
//
// Holds are the `updateGroups` of syncpack.config.ts. The /deps-update skill explains how to update.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { parseArgs } from "node:util"

/** VidBee follows the toolchain versions of this catalog: D26 in docs/effect-port/PLAN.md. */
const BEEP_EFFECT = "https://raw.githubusercontent.com/beep-effect/beep-effect/main/package.json"
const SIDECARS = "apps/desktop/party-sidecars/pyproject.toml"

export const readProject = async (root) => {
  const read = (path) => readFileSync(join(root, path), "utf8")
  const { catalog, overrides = {}, patchedDependencies = {} } = JSON.parse(read("package.json"))
  const { default: config } = await import(pathToFileURL(join(root, "syncpack.config.ts")).href)
  const { project, tool } = Bun.TOML.parse(read(SIDECARS))
  return {
    catalog,
    overrides,
    patches: patchedDependencies,
    holds: config.updateGroups ?? [],
    installed: Object.values(Bun.JSONC.parse(read("bun.lock")).packages).map(([name]) => name),
    python: [...project.dependencies, ...(tool?.uv?.["override-dependencies"] ?? [])]
  }
}

const namesOf = (pattern, catalog) => Object.keys(catalog).filter((name) => new Bun.Glob(pattern).match(name))

/** Splits `name@version`. A scoped name starts with an `@` of its own. */
const split = (specifier) => {
  const at = specifier.lastIndexOf("@")
  return at > 0 ? [specifier.slice(0, at), specifier.slice(at + 1)] : [specifier, undefined]
}

/**
 * None of these makes an installation fail. For a patch without a package Bun only prints a warning, and for an
 * override that differs from the catalog it prints nothing.
 */
export const findProblems = ({ catalog, overrides, patches, holds, installed }) => [
  ...holds
    .flatMap(({ dependencies }) => dependencies)
    .filter((pattern) => !namesOf(pattern, catalog).length)
    .map((pattern) => `syncpack.config.ts holds ${pattern}, but the catalog has no such dependency. Remove the hold.`),
  ...Object.entries(patches).flatMap(([specifier, file]) => {
    const [name, version] = split(specifier)
    const others = installed.filter((entry) => split(entry)[0] === name && split(entry)[1] !== version)
    if (version === undefined || (!others.length && installed.includes(specifier))) return []
    return [`${file} is for ${specifier}, but bun.lock has ${others.join(" and ") || "no such package"}.`]
  }),
  ...Object.entries(overrides)
    .filter(([name, version]) => /^\d/.test(version) && name in catalog)
    .filter(([name, version]) => catalog[name].replace(/^[\^~]/, "") !== version)
    .map(
      ([name, version]) =>
        `The catalog asks for ${name} ${catalog[name]}, but overrides installs ${version}. Give both the same version.`
    )
]

/** The highest of npm's `latest` and the tag of the prerelease channel that the current version is on. */
const newestOnNpm = async (name, current, fetchJson) => {
  const tags = await fetchJson(`https://registry.npmjs.org/-/package/${encodeURIComponent(name)}/dist-tags`)
  const channel = /-([a-z]+)/.exec(current)?.[1]
  return [tags.latest, tags[channel]].filter(Boolean).sort(Bun.semver.order).at(-1)
}

const describe = async (name, { catalog, python }, beepEffect, fetchJson) => {
  const [alias, version] = catalog[name].startsWith("npm:") ? split(catalog[name].slice(4)) : [name, catalog[name]]
  const newest = python.includes(name)
    ? (await fetchJson(`https://pypi.org/pypi/${name}/json`)).info.version
    : await newestOnNpm(alias, version, fetchJson)
  const reference = beepEffect[name] ? `, beep-effect has ${beepEffect[name]}` : ""
  return `  ${name} ${version}, newest is ${newest}${reference}`
}

export const describeHolds = async (project, fetchJson) => {
  const { catalog: beepEffect } = await fetchJson(BEEP_EFFECT)
  const groups = await Promise.all(
    project.holds.map(async ({ label, dependencies }) => {
      const names = dependencies.flatMap((pattern) => namesOf(pattern, project.catalog))
      return [label, ...(await Promise.all(names.map((name) => describe(name, project, beepEffect, fetchJson))))]
    })
  )
  return groups.map((lines) => lines.join("\n")).join("\n\n")
}

const fetchJson = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return response.json()
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: { check: { type: "boolean" } } })
    const project = await readProject(process.cwd())
    if (!values.check) console.log(await describeHolds(project, fetchJson))
    const problems = findProblems(project)
    if (problems.length) throw new Error(problems.join("\ndeps-holds: "))
  } catch (error) {
    console.error(`deps-holds: ${error.message}`)
    process.exitCode = 1
  }
}
