import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { DifferentialKit, differentialKitLayer } from "../src/index.js";

const fixture = `const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
if (readFileSync("signal.txt", "utf8") === "yes") process.kill(process.pid, "SIGTERM");
const value = "original";
const failures = [];
function test(name, run) {
  try {
    run();
  } catch (error) {
    failures.push({ name, assertion: error.code === "ERR_ASSERTION" });
    console.error(error);
  }
}
test("diffkit-plant-guard", () => {
  assert.equal(value, "original");
});
test("unrelated", () => {
  assert.equal(true, true);
});
console.log("VIDBEE_PLANT_EVIDENCE " + JSON.stringify({ cleanRun: true, failures }));
process.exitCode = failures.length > 0 ? 1 : 0;
`;

const cases = [
  {
    id: "changes-value",
    expected: ["killed", 1],
    file: "suite.cjs",
    before: 'const value = "original";',
    after: 'const value = "planted";',
    failure: "diffkit-plant-guard",
  },
  {
    id: "changes-comment",
    expected: ["survived", 0],
    file: "suite.cjs",
    before: 'const value = "original";',
    after: 'const value = "original"; // harmless',
    failure: "diffkit-plant-guard",
  },
  {
    id: "syntax-error",
    expected: ["inconclusive", 1],
    file: "suite.cjs",
    before: 'const value = "original";',
    after: "const value = ;",
    failure: "diffkit-plant-guard",
  },
  {
    id: "syntax-with-marker",
    expected: ["inconclusive", 1],
    file: "suite.cjs",
    before: 'test("diffkit-plant-guard", () => {',
    after: 'test(, "diffkit-plant-guard", () => {',
    failure: "diffkit-plant-guard",
  },
  {
    id: "unrelated-assertion",
    expected: ["inconclusive", 1],
    file: "suite.cjs",
    before: "assert.equal(true, true);",
    after: 'assert.equal(true, false, "diffkit-plant-guard");',
    failure: "diffkit-plant-guard",
  },
  {
    id: "unexpected-error-in-expected-test",
    expected: ["inconclusive", 1],
    file: "suite.cjs",
    before: 'assert.equal(value, "original");',
    after: 'throw new Error("diffkit-plant-guard");',
    failure: "diffkit-plant-guard",
  },
  {
    id: "signal-exit",
    expected: ["inconclusive", null],
    file: "signal.txt",
    before: "no",
    after: "yes",
    failure: "diffkit-plant-guard",
  },
] as const;

it.layer(Layer.merge(differentialKitLayer, NodeServices.layer))((it) => {
  for (const {
    expected: [expectedStatus, expectedExit],
    ...plant
  } of cases) {
    it.effect(
      `classifies ${plant.id} as ${expectedStatus}`,
      Effect.fnUntraced(function* () {
        const kit = yield* DifferentialKit;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const project = yield* path.fromFileUrl(new URL("../../../.cache/differential-kit-tests/", import.meta.url));
        yield* fs.makeDirectory(project, { recursive: true });
        const directory = yield* fs.makeTempDirectoryScoped({ directory: project, prefix: "runner-test-" });
        const root = path.join(directory, "root");
        const scratch = path.join(directory, "scratch");
        yield* fs.makeDirectory(root);
        const log = path.join(directory, "plants.log");
        const file = "suite.cjs";
        yield* fs.writeFileString(path.join(root, "signal.txt"), "no");
        yield* fs.writeFileString(path.join(root, file), fixture);

        const rows = yield* kit.plants({
          root,
          scratch,
          paths: [file, "signal.txt"],
          log,
          command: ["node", file],
          plants: [plant],
        });
        expect(rows).toEqual([{ id: plant.id, status: expectedStatus, exit: expectedExit }]);
        const original = yield* fs.readFileString(path.join(root, file));
        expect(original).toBe(fixture);
        const remaining = yield* fs.readDirectory(scratch);
        expect(remaining).toEqual([]);
        const receipt = yield* fs.readFileString(log);
        expect(receipt).toContain(`unplanted_exit: 0\nplanted_exit: ${expectedExit}\nkilled_by:`);
        expect(receipt).toContain(`restored_exit: 0\nresult: ${expectedStatus}`);
      })
    );
  }
});
