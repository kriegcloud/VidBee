import * as A from "effect/Array";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import { PlantEvidence, plantEvidencePrefix } from "./PlantEvidence.model.js";
import type { Reporter } from "vitest/node";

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
    const failures = A.flatMap(modules, (module) =>
      A.map(A.fromIterable(module.children.allTests("failed")), (test) => {
        const result = test.result();
        return {
          name: test.fullName,
          assertion:
            result.state === "failed" &&
            A.isReadonlyArrayNonEmpty(result.errors) &&
            A.every(result.errors, (error) => error.name === "AssertionError"),
        };
      })
    );
    const report = encode({ cleanRun, failures });
    if (Result.isSuccess(report)) {
      process.stdout.write(`${plantEvidencePrefix}${report.success}\n`);
    }
  };
}
