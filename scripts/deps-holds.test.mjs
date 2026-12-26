import { fileURLToPath } from "node:url"
import { assert, describe, it } from "@effect/vitest"
import { describeHolds, findProblems, readProject } from "./deps-holds.mjs"

const project = {
  catalog: { react: "^19.3.1", effect: "4.1.4", "@effect/vitest": "4.1.4", streamdown: "^2.7.1" },
  overrides: { react: "catalog:", tar: ">=7.5.22 <8", ws: "8.21.0" },
  patches: { "streamdown@2.7.1": "patches/streamdown.patch" },
  holds: [{ label: "The toolchain.", dependencies: ["effect", "@effect/**"], isIgnored: true }],
  installed: ["react@19.3.1", "effect@4.1.4", "@effect/vitest@4.1.4", "streamdown@2.7.1"],
  python: []
}

describe("findProblems", () => {
  it("accepts a project whose holds, patches and overrides take effect", () => {
    assert.deepStrictEqual(findProblems(project), [])
  })

  it("names a hold without a dependency in the catalog", () => {
    const holds = [{ label: "Gone.", dependencies: ["effect", "left-pad", "@gone/**"], isIgnored: true }]
    assert.deepStrictEqual(findProblems({ ...project, holds }), [
      "syncpack.config.ts holds left-pad, but the catalog has no such dependency. Remove the hold.",
      "syncpack.config.ts holds @gone/**, but the catalog has no such dependency. Remove the hold."
    ])
  })

  it("names a patch for a version that is not installed", () => {
    assert.deepStrictEqual(findProblems({ ...project, installed: ["streamdown@2.8.4"] }), [
      "patches/streamdown.patch is for streamdown@2.7.1, but bun.lock has streamdown@2.8.4."
    ])
    assert.deepStrictEqual(findProblems({ ...project, installed: [] }), [
      "patches/streamdown.patch is for streamdown@2.7.1, but bun.lock has no such package."
    ])
  })

  it("names a second, unpatched version that another package brought in", () => {
    const installed = [...project.installed, "streamdown@2.6.0"]
    assert.deepStrictEqual(findProblems({ ...project, installed }), [
      "patches/streamdown.patch is for streamdown@2.7.1, but bun.lock has streamdown@2.6.0."
    ])
  })

  it("reads the version after the name of a scoped package", () => {
    const patches = { "@scope/tool@1.0.0": "patches/tool.patch" }
    assert.deepStrictEqual(findProblems({ ...project, patches, installed: ["@scope/tool@1.0.0"] }), [])
    assert.deepStrictEqual(findProblems({ ...project, patches, installed: ["@scope/tool@1.1.0"] }), [
      "patches/tool.patch is for @scope/tool@1.0.0, but bun.lock has @scope/tool@1.1.0."
    ])
  })

  it("names an override that replaces the version of the catalog", () => {
    const overrides = { ...project.overrides, react: "19.3.1", effect: ">=4.0.0" }
    assert.deepStrictEqual(findProblems({ ...project, overrides }), [
      'overrides has react 19.3.1. The catalog has react too, so write "catalog:".',
      'overrides has effect >=4.0.0. The catalog has effect too, so write "catalog:".'
    ])
  })
})

describe("describeHolds", () => {
  const answers = {
    "https://raw.githubusercontent.com/beep-effect/beep-effect/main/package.json": { catalog: { effect: "4.2.2" } },
    "https://registry.npmjs.org/-/package/effect/dist-tags": { latest: "4.3.0", beta: "4.0.0-beta.9" },
    "https://registry.npmjs.org/-/package/drizzle-orm/dist-tags": { latest: "0.45.4", rc: "1.0.0-rc.6" },
    "https://registry.npmjs.org/-/package/%40scope%2Ftool/dist-tags": { latest: "7.1.0", beta: "7.1.0-beta.3" },
    "https://pypi.org/pypi/certifi/json": { info: { version: "2027.1.1" } }
  }
  const fetchJson = async (url) => {
    if (!(url in answers)) throw new Error(`Unexpected request ${url}`)
    return answers[url]
  }

  it("gives each held dependency its newest version under the reason of its hold", async () => {
    const held = {
      ...project,
      catalog: {
        effect: "4.1.4",
        "drizzle-orm": "1.0.0-rc.5",
        "old-drizzle": "npm:drizzle-orm@0.45.4",
        "@scope/tool": "7.1.0-beta.1",
        certifi: "2026.11.20",
        react: "^19.3.1"
      },
      python: ["certifi"],
      holds: [
        { label: "The toolchain.", dependencies: ["effect", "@scope/**"], isIgnored: true },
        { label: "The rest.", dependencies: ["drizzle-orm", "old-drizzle", "certifi"], isIgnored: true }
      ]
    }
    assert.strictEqual(
      await describeHolds(held, fetchJson),
      [
        "The toolchain.",
        "  effect 4.1.4, newest is 4.3.0, beep-effect has 4.2.2",
        "  @scope/tool 7.1.0-beta.1, newest is 7.1.0",
        "",
        "The rest.",
        "  drizzle-orm 1.0.0-rc.5, newest is 1.0.0-rc.6",
        "  old-drizzle 0.45.4, newest is 0.45.4",
        "  certifi 2026.11.20, newest is 2027.1.1"
      ].join("\n")
    )
  })
})

describe("this repository", () => {
  it("has holds with a reason and the way to end them", async () => {
    const { holds, python, catalog } = await readProject(fileURLToPath(new URL("..", import.meta.url)))
    assert.isNotEmpty(holds)
    for (const { label } of holds) assert.match(label, /\. To move: .+\.$/)
    for (const name of python) assert.property(catalog, name)
  })
})
