import vm from "node:vm";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import { transformSync } from "esbuild";
import { HISTORY_MIGRATED_META_KEY, shouldImportLegacyHistory } from "../src/main/lib/task-queue-migrate-policy.js";

it.layer(NodeServices.layer)((it) => {
  it.effect(
    "executes the pre-port policy for every marker/count combination",
    Effect.fnUntraced(function* () {
      const spawner = yield* ChildProcessSpawner;
      const source = yield* spawner.string(
        ChildProcess.make("git", ["show", "1427e7aa:apps/desktop/src/main/lib/task-queue-migrate-policy.ts"])
      );
      const base: {
        exports: {
          HISTORY_MIGRATED_META_KEY: string;
          shouldImportLegacyHistory: (input: { historyMigrated: boolean; tasksCount: number }) => boolean;
        };
      } = { exports: { HISTORY_MIGRATED_META_KEY: "", shouldImportLegacyHistory: () => false } };
      vm.runInNewContext(transformSync(source, { loader: "ts", format: "cjs" }).code, {
        module: base,
        exports: base.exports,
      });

      expect(HISTORY_MIGRATED_META_KEY).toBe(base.exports.HISTORY_MIGRATED_META_KEY);
      for (const historyMigrated of [false, true]) {
        for (const tasksCount of [-1, -0, 0, 1, 200, Number.NaN, Number.POSITIVE_INFINITY]) {
          const input = { historyMigrated, tasksCount };
          expect(shouldImportLegacyHistory(input)).toBe(base.exports.shouldImportLegacyHistory(input));
        }
      }
    })
  );
});
