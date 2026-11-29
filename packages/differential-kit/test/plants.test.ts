import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { DifferentialKit, differentialKitLayer } from "../src/index.js";

const fixture = `const assert = require("node:assert/strict");
const value = "original";
assert.equal(value, "original", "diffkit-plant-guard");
`;

it.layer(Layer.merge(differentialKitLayer, NodeServices.layer))((it) => {
  it.effect(
    "kills a behavioral source plant, reports a survivor and rejects a syntax failure as a kill",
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
      yield* fs.writeFileString(path.join(root, file), fixture);

      const rows = yield* kit.plants({
        root,
        scratch,
        paths: [file],
        log,
        command: ["node", file],
        plants: [
          {
            id: "changes-value",
            file,
            before: 'const value = "original";',
            after: 'const value = "planted";',
            failure: "diffkit-plant-guard",
          },
          {
            id: "changes-comment",
            file,
            before: 'const value = "original";',
            after: 'const value = "original"; // harmless',
            failure: "diffkit-plant-guard",
          },
          {
            id: "syntax-error",
            file,
            before: 'const value = "original";',
            after: "const value = ;",
            failure: "diffkit-plant-guard",
          },
          {
            id: "signal-exit",
            file,
            before: 'const value = "original";',
            after: 'process.kill(process.pid, "SIGTERM"); const value = "original";',
            failure: "diffkit-plant-guard",
          },
        ],
      });
      expect(rows).toEqual([
        { id: "changes-value", status: "killed", exit: 1 },
        { id: "changes-comment", status: "survived", exit: 0 },
        { id: "syntax-error", status: "inconclusive", exit: 1 },
        { id: "signal-exit", status: "inconclusive", exit: null },
      ]);
      const original = yield* fs.readFileString(path.join(root, file));
      expect(original).toBe(fixture);
      const remaining = yield* fs.readDirectory(scratch);
      expect(remaining).toEqual([]);
      const receipt = yield* fs.readFileString(log);
      expect(receipt).toContain("unplanted_exit: 0\nplanted_exit: 1\nkilled_by:");
      expect(receipt).toContain("restored_exit: 0\nresult: killed");
      expect(receipt).toContain("restored_exit: 0\nresult: survived");
      expect(receipt).toContain("result: inconclusive");
    })
  );
});
