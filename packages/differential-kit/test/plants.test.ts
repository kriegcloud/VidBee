import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { DifferentialKit, differentialKitLayer } from "../src/index.js";
import { PlantEvidence, plantEvidencePrefix } from "../src/PlantEvidence.model.js";
import { processOutput } from "../src/Workspace.js";

// Each case runs the plant runner, which starts real Vitest or Node subprocesses; the 2-core CI replay runs every package suite on the same two cores.
const SUBPROCESS_TEST_TIMEOUT_MS = 60_000;

const fixture = `const assert = require("node:assert/strict");
const { readFileSync, writeSync } = require("node:fs");
const signal = readFileSync("signal.txt", "utf8") === "yes";
const value = "original";
const cases = [];
function test(name, run) {
  try {
    run();
    cases.push({ file: "suite.cjs", name, state: "passed", bodyRan: true, assertion: false, project: "" });
  } catch (error) {
    const assertion = error.code === "ERR_ASSERTION";
    cases.push({ file: "suite.cjs", name, state: "failed", bodyRan: true, assertion, project: "" });
    console.error(error);
  }
}
test("diffkit-plant-guard", () => {
  assert.equal(signal ? "signaled" : value, "original");
});
test("unrelated", () => {
  assert.equal(true, true);
});
writeSync(1, "VIDBEE_PLANT_EVIDENCE " + JSON.stringify({ cleanRun: true, cases }) + "\\n");
if (signal) process.kill(process.pid, "SIGTERM");
process.exitCode = cases.some((test) => test.state === "failed") ? 1 : 0;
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
    before: 'assert.equal(signal ? "signaled" : value, "original");',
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
          plants: [{ ...plant, failureFile: file }],
        });
        expect(rows).toEqual([{ id: plant.id, status: expectedStatus, exit: expectedExit }]);
        const original = yield* fs.readFileString(path.join(root, file));
        expect(original).toBe(fixture);
        const remaining = yield* fs.readDirectory(scratch);
        expect(remaining).toEqual([]);
        const receipt = yield* fs.readFileString(log);
        expect(receipt).toContain(`unplanted_exit: 0\nplanted_exit: ${expectedExit}\nkilled_by:`);
        expect(receipt).toContain(`restored_exit: 0\nresult: ${expectedStatus}`);
        if (plant.id === "signal-exit") {
          expect(receipt).toContain('"name":"diffkit-plant-guard","state":"failed","bodyRan":true,"assertion":true');
        }
      }),
      { timeout: SUBPROCESS_TEST_TIMEOUT_MS }
    );
  }
});

const vitestCli = new URL("./vitest.mjs", import.meta.resolve("vitest/package.json"));
const markerFile = "marker.test.ts";
const otherFile = "other.test.ts";
const markerName = "preserve-parser-error-reference";
const vitestFixture = `import { expect, it } from "vitest";
it("${markerName}", () => {
  expect(1).toBe(1);
});
it("keeps the suite running", () => {});
`;

const reporterCases = [
  {
    id: "named-assertion",
    target: markerFile,
    changed: markerFile,
    before: "expect(1).toBe(1);",
    after: "expect(1).toBe(2);",
    expected: ["killed", 1],
  },
  {
    id: "wrong-file",
    target: markerFile,
    changed: otherFile,
    before: "expect(1).toBe(1);",
    after: "expect(1).toBe(2);",
    expected: ["inconclusive", 1],
  },
  {
    id: "skip-target",
    target: markerFile,
    changed: markerFile,
    before: `it("${markerName}"`,
    after: `it.skip("${markerName}"`,
    expected: ["inconclusive", 0],
  },
  {
    id: "missing-target",
    target: markerFile,
    changed: markerFile,
    before: `it("${markerName}"`,
    after: 'it("renamed case"',
    expected: ["inconclusive", 0],
  },
  {
    id: "ambiguous-target",
    target: markerFile,
    changed: markerFile,
    before: 'it("keeps the suite running"',
    after: `it("${markerName}"`,
    expected: ["inconclusive", 0],
  },
  {
    id: "no-collected-target",
    target: markerFile,
    changed: markerFile,
    before: "expect(1).toBe(1);",
    after: "expect(1).toBe(2);",
    expected: ["inconclusive", 1],
  },
  {
    id: "missing-control",
    target: "missing.test.ts",
    changed: markerFile,
    before: "expect(1).toBe(1);",
    after: "expect(1).toBe(2);",
    expected: ["inconclusive", 1],
  },
] as const;

it.layer(Layer.merge(differentialKitLayer, NodeServices.layer))((it) => {
  it.effect(
    "classifies real Vitest evidence for ordinary-exception",
    Effect.fnUntraced(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const project = yield* path.fromFileUrl(new URL("../../../.cache/differential-kit-tests/", import.meta.url));
      yield* fs.makeDirectory(project, { recursive: true });
      const root = yield* fs.makeTempDirectoryScoped({ directory: project, prefix: "reporter-exception-" });
      const cli = yield* path.fromFileUrl(vitestCli);
      const reporter = yield* path.fromFileUrl(new URL("../src/PlantReporter.entry.ts", import.meta.url));
      yield* fs.writeFileString(
        path.join(root, markerFile),
        Str.replace("expect(1).toBe(1);", 'throw new Error("ordinary exception");')(vitestFixture)
      );
      const result = yield* processOutput(root, [
        process.execPath,
        cli,
        "run",
        "--maxWorkers=1",
        `--reporter=${reporter}`,
        markerFile,
      ]);
      expect(result.exit).toBe(1);
      const lines = Str.split(result.stdout.toString(), "\n");
      const evidence = A.findFirst(lines, Str.startsWith(plantEvidencePrefix));
      const line = Option.getOrThrow(evidence);
      const report = yield* S.decodeEffect(PlantEvidence)(Str.slice(plantEvidencePrefix.length)(line));
      const witness = Option.getOrThrow(A.findFirst(report.cases, (test) => test.name === markerName));
      expect(report.cleanRun).toBe(true);
      expect(witness).toEqual({
        file: markerFile,
        name: markerName,
        state: "failed",
        bodyRan: true,
        assertion: false,
        project: "",
      });
    }),
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS }
  );

  for (const {
    id,
    target,
    changed,
    before,
    after,
    expected: [status, exit],
  } of reporterCases) {
    it.effect(
      `classifies real Vitest evidence for ${id}`,
      Effect.fnUntraced(function* () {
        const kit = yield* DifferentialKit;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const project = yield* path.fromFileUrl(new URL("../../../.cache/differential-kit-tests/", import.meta.url));
        yield* fs.makeDirectory(project, { recursive: true });
        const directory = yield* fs.makeTempDirectoryScoped({ directory: project, prefix: "reporter-test-" });
        const root = path.join(directory, "root");
        const scratch = path.join(directory, "scratch");
        const log = path.join(directory, "plants.log");
        yield* fs.makeDirectory(root);
        const files = changed === otherFile ? ([markerFile, otherFile] as const) : ([markerFile] as const);
        for (const file of files) {
          yield* fs.writeFileString(path.join(root, file), vitestFixture);
        }
        const cli = yield* path.fromFileUrl(vitestCli);
        const selected = id === "no-collected-target" ? ["uncollected.test.ts"] : files;
        const rows = yield* kit.plants({
          root,
          scratch,
          paths: files,
          log,
          command: [process.execPath, cli, "run", "--maxWorkers=1", "--no-isolate", ...selected],
          plants: [{ id, file: changed, before, after, failure: markerName, failureFile: target }],
        });
        const receipt = yield* fs.readFileString(log);
        expect(rows).toEqual([{ id, status, exit }]);
        const controlExit = id === "no-collected-target" ? 1 : 0;
        expect(receipt).toContain(`restored_exit: ${controlExit}\nresult: ${status}`);
      }),
      { timeout: SUBPROCESS_TEST_TIMEOUT_MS }
    );
  }
});

const lifecycleCases = [
  {
    id: "hook-failure",
    source: `beforeEach(() => { expect(actual).toBe(1); });
it("${markerName}", () => { console.log("TARGET_BODY_RAN"); expect(1).toBe(1); });`,
    failure: markerName,
  },
  {
    id: "teardown-failure",
    source: `afterEach(() => { expect(actual).toBe(1); });
it("${markerName}", () => { console.log("TARGET_BODY_RAN"); expect(1).toBe(1); });`,
    failure: markerName,
  },
  {
    id: "nested-suite-failure",
    source: `describe("outer", () => {
  describe("inner", () => {
    afterAll(() => { expect(actual).toBe(1); });
    it("${markerName}", () => { expect(actual).toBe(1); });
  });
});`,
    failure: `outer > inner > ${markerName}`,
  },
  {
    id: "other-case-failure",
    source: `it("${markerName}", () => { expect(actual).toBe(1); });
it("other witness", () => { expect(actual).toBe(1); });`,
    failure: markerName,
  },
  {
    id: "missing-restored-witness",
    source: `const count = Number(readFileSync(counter, "utf8")) + 1;
writeFileSync(counter, String(count));
it.skipIf(count === 3)("${markerName}", () => { expect(actual).toBe(1); });
it("keeps the restored control passing", () => {});`,
    failure: markerName,
  },
  {
    id: "body-assertion-with-hooks",
    source: `beforeEach(() => { expect(1).toBe(1); });
afterEach(() => { expect(1).toBe(1); });
it("${markerName}", async () => { await Promise.resolve(); expect(actual).toBe(1); });`,
    failure: markerName,
  },
  {
    id: "cleanup-failure",
    source: `beforeEach(() => () => { expect(actual).toBe(1); });
it("${markerName}", () => { expect(1).toBe(1); });`,
    failure: markerName,
  },
  {
    id: "body-and-teardown-failure",
    source: `afterEach(() => { expect(actual).toBe(1); });
it("${markerName}", () => { expect(actual).toBe(1); });`,
    failure: markerName,
  },
] as const;

it.layer(Layer.merge(differentialKitLayer, NodeServices.layer))((it) => {
  for (const { id, source, failure } of lifecycleCases) {
    it.effect(
      `classifies real Vitest lifecycle evidence for ${id}`,
      Effect.fnUntraced(function* () {
        const kit = yield* DifferentialKit;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const project = yield* path.fromFileUrl(new URL("../../../.cache/differential-kit-tests/", import.meta.url));
        yield* fs.makeDirectory(project, { recursive: true });
        const directory = yield* fs.makeTempDirectoryScoped({ directory: project, prefix: "reporter-lifecycle-" });
        const root = path.join(directory, "root");
        const counter = path.join(directory, "invocations.txt");
        const counterLiteral = yield* S.encodeEffect(S.String.pipe(S.fromJsonString))(counter);
        const log = path.join(directory, "plants.log");
        const valueFile = "value.ts";
        yield* fs.makeDirectory(root);
        yield* fs.writeFileString(counter, "0");
        yield* fs.writeFileString(path.join(root, valueFile), "export const actual = 1;");
        yield* fs.writeFileString(
          path.join(root, markerFile),
          `import { readFileSync, writeFileSync } from "node:fs";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { actual } from "./value";
const counter = ${counterLiteral};
${source}`
        );
        const cli = yield* path.fromFileUrl(vitestCli);
        const rows = yield* kit.plants({
          root,
          scratch: path.join(directory, "scratch"),
          paths: [markerFile, valueFile],
          log,
          command: [process.execPath, cli, "run", "--maxWorkers=1", markerFile],
          plants: [
            { id, file: valueFile, before: "actual = 1", after: "actual = 2", failure, failureFile: markerFile },
          ],
        });
        const expected = id === "body-assertion-with-hooks" ? "killed" : "inconclusive";
        expect(rows).toEqual([{ id, status: expected, exit: 1 }]);
        const receipt = yield* fs.readFileString(log);
        const planted = Str.split(receipt, `## ${id}\n`)[1] ?? "";
        expect(planted).toContain(`restored_exit: 0\nresult: ${expected}`);
        if (id === "hook-failure") {
          const [baseline, restored] = Str.split(Str.split(receipt, `## ${id}\n`)[0] ?? "", "## Restored control");
          expect(baseline).toContain("TARGET_BODY_RAN");
          expect(restored).toContain("TARGET_BODY_RAN");
          expect(planted).toContain('"state":"failed","bodyRan":false,"assertion":false');
          expect(planted).not.toContain("TARGET_BODY_RAN");
        }
      }),
      { timeout: SUBPROCESS_TEST_TIMEOUT_MS }
    );
  }
});

const plantTestLayer = Layer.merge(differentialKitLayer, NodeServices.layer);

const plantFixture = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const project = yield* path.fromFileUrl(new URL("../../../.cache/differential-kit-tests/", import.meta.url));
  yield* fs.makeDirectory(project, { recursive: true });
  const directory = yield* fs.makeTempDirectoryScoped({ directory: project, prefix: "plant-input-" });
  const root = path.join(directory, "root");
  const scratch = path.join(directory, "scratch");
  const log = path.join(directory, "plants.log");
  yield* fs.makeDirectory(root);
  return { fs, path, directory, root, scratch, log };
});

it.layer(plantTestLayer)((it) => {
  it.effect(
    "bounds a hung planted process and runs the restored control",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const { fs, path, root, scratch, log } = yield* plantFixture();
      const file = "suite.cjs";
      const text = Str.replace(
        'const signal = readFileSync("signal.txt", "utf8") === "yes";',
        "const signal = false;"
      )(fixture);
      yield* fs.writeFileString(path.join(root, file), text);
      const command = [process.execPath, file] as const;
      const request = {
        root,
        scratch,
        paths: [file] as const,
        command,
        log,
        timeoutMs: 700,
        plants: [
          {
            id: "hung-plant",
            file,
            before: 'const value = "original";',
            after: 'process.on("SIGTERM", () => {}); setTimeout(() => process.exit(17), 2200); return;',
            failure: "diffkit-plant-guard",
            failureFile: file,
          },
        ],
      };
      const rows = yield* kit.plants(request);
      expect(rows).toEqual([{ id: "hung-plant", status: "inconclusive", exit: null }]);
      const receipt = yield* fs.readFileString(log);
      expect(receipt).toContain("Suite command timed out after 700 ms");
      expect(receipt).toContain("restored_exit: 0");
      const remaining = yield* fs.readDirectory(scratch);
      expect(remaining).toEqual([]);
    }),
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS }
  );

  it.effect(
    "refuses plant log destinations overlapping the copied file or directory",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const { fs, path, directory, root, scratch, log } = yield* plantFixture();
      const nested = path.join(root, "input");
      const file = path.join(nested, "value.txt");
      yield* fs.makeDirectory(nested);
      yield* fs.writeFileString(file, "original");
      const parentAlias = path.join(directory, "symlink");
      const fileAlias = path.join(directory, "alias.log");
      const hardLink = path.join(directory, "hard-link.log");
      yield* fs.symlink(nested, parentAlias);
      yield* fs.symlink(file, fileAlias);
      yield* fs.link(file, hardLink);
      const request = { root, scratch, command: [process.execPath, "-e", "void 0", "--"], plants: [] } as const;
      for (const [paths, log] of [
        [["input/value.txt"], file],
        [["input"], path.join(nested, "fresh/log.txt")],
        [["input"], path.join(parentAlias, "other/log.txt")],
        [["input/value.txt"], fileAlias],
        [["input"], hardLink],
      ] as const) {
        const outcome = yield* Effect.result(kit.plants({ ...request, paths, log }));
        expect(outcome._tag).toBe("Failure");
        const original = yield* fs.readFileString(file);
        expect(original).toBe("original");
      }
      const separate = yield* kit.plants({ ...request, paths: ["input"], log });
      expect(separate).toEqual([]);
      const logExists = yield* fs.exists(log);
      expect(logExists).toBe(true);
    })
  );

  it.effect(
    "requires the same Vitest project across both controls and the planted run",
    Effect.fnUntraced(function* () {
      const kit = yield* DifferentialKit;
      const { fs, path, root, scratch, log } = yield* plantFixture();
      const config = "vitest.config.ts";
      yield* fs.writeFileString(
        path.join(root, config),
        `const name = "baseline-project";
export default { test: { name, env: { PLANT_PROJECT: name } } };`
      );
      yield* fs.writeFileString(
        path.join(root, markerFile),
        `import { it, expect } from "vitest";
it("${markerName}", () => expect(process.env.PLANT_PROJECT).toBe("baseline-project"));`
      );
      const cli = yield* path.fromFileUrl(vitestCli);
      const rows = yield* kit.plants({
        root,
        scratch,
        paths: [config, markerFile],
        log,
        command: [process.execPath, cli, "run", "--maxWorkers=1", markerFile],
        plants: [
          {
            id: "renamed-project",
            file: config,
            before: '"baseline-project"',
            after: '"planted-project"',
            failure: markerName,
            failureFile: markerFile,
          },
        ],
      });
      expect(rows).toEqual([{ id: "renamed-project", status: "inconclusive", exit: 1 }]);
      const receipt = yield* fs.readFileString(log);
      expect(receipt).toContain('"project":"baseline-project"');
      expect(receipt).toContain('"project":"planted-project"');
      expect(receipt).toContain("restored_exit: 0");
    }),
    { timeout: SUBPROCESS_TEST_TIMEOUT_MS }
  );
});
