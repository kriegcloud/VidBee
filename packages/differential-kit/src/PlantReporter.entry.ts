import * as NodePath from "@effect/platform-node/NodePath";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import { PlantEvidence, plantEvidencePrefix } from "./PlantEvidence.model.js";
import type { Reporter } from "vitest/node";

const path = Effect.runSync(Effect.provide(Path.Path, NodePath.layer));
const encode = S.encodeUnknownResult(PlantEvidence);

/** Reports completed Vitest assertions and separates them from suite and runner failures. */
export default class PlantReporter implements Reporter {
  readonly onTestRunEnd: NonNullable<Reporter["onTestRunEnd"]> = (modules, unhandled, reason) => {
    const cleanRun =
      reason !== "interrupted" &&
      unhandled.length === 0 &&
      A.isReadonlyArrayNonEmpty(modules) &&
      A.every(
        modules,
        (module) =>
          module.errors().length === 0 &&
          A.every(A.fromIterable(module.children.allSuites()), (suite) => suite.errors().length === 0)
      );
    const cases = A.flatMap(modules, (module) => {
      const file = path.relative(process.cwd(), module.moduleId);
      return A.map(A.fromIterable(module.children.allTests()), (test) => {
        const result = test.result();
        return {
          file,
          name: test.fullName,
          state: result.state,
          assertion:
            result.state === "failed" &&
            A.isReadonlyArrayNonEmpty(result.errors) &&
            A.every(result.errors, (error) => error.name === "AssertionError"),
        };
      });
    });
    const report = encode({ cleanRun, cases });
    if (Result.isSuccess(report)) {
      process.stdout.write(`${plantEvidencePrefix}${report.success}\n`);
    }
  };
}
