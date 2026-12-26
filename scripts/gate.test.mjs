import { readFileSync } from "node:fs"
import { assert, it } from "@effect/vitest"
import { renderReceipt, STEPS } from "./gate.mjs"

const input = { head: "a".repeat(40), base: "b".repeat(40), machine: "machine" }

it("the gate runs the ci.yml steps in the same order, then the packet checker", () => {
  const workflow = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8")
  const steps = [...workflow.matchAll(/run: bun run (\S+)/g)].map(([, step]) => step)
  assert.deepStrictEqual(STEPS, [...steps, "packets:check"])
})

it("a receipt names both commits, each result and what was not run", () => {
  const receipt = renderReceipt({
    ...input,
    results: [
      { step: "check", status: 0, seconds: 125 },
      { step: "test", status: 1, seconds: 4 }
    ]
  })
  assert.isTrue(receipt.startsWith(`Gate receipts for \`${input.head}\` on \`main\` \`${input.base}\`\n`))
  assert.match(receipt, /\| `bun run check` \| pass \| 2 min 5 s \|/)
  assert.match(receipt, /\| `bun run test` \| \*\*failed\*\*, exit 1 \| 0 min 4 s \|/)
  assert.match(receipt, /1 of 2 steps failed/)
  assert.match(receipt, /Not run:.*build\.yml.*extension-build\.yml/)
})
