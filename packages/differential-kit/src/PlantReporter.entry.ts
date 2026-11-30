import * as NodePath from "@effect/platform-node/NodePath";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import { PlantBodyEvidence, PlantEvidence, plantEvidencePrefix } from "./PlantEvidence.model.js";
import { bodyEvidenceKey } from "./PlantRunner.entry.js";
import type { Reporter } from "vitest/node";

const path = Effect.runSync(Effect.provide(Path.Path, NodePath.layer));
const encode = S.encodeUnknownResult(PlantEvidence);
const decodeBody = S.decodeUnknownOption(PlantBodyEvidence);
const runner = path.fromFileUrl(new URL("./PlantRunner.entry.ts", import.meta.url)).pipe(Effect.runSync);

/** Reports completed Vitest assertions and separates them from suite and runner failures. */
export default class PlantReporter implements Reporter {
  readonly onInit: NonNullable<Reporter["onInit"]> = (vitest) => {
    for (const project of vitest.projects) {
      project.config.runner ??= runner;
    }
  };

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
        const body = decodeBody(Object.getOwnPropertyDescriptor(test.meta(), bodyEvidenceKey)?.value);
        const bodyRan = Option.isSome(body) && test.options.fails !== true;
        return {
          file,
          name: test.fullName,
          state: result.state,
          bodyRan,
          assertion:
            result.state === "failed" &&
            bodyRan &&
            test.attempts().length === 1 &&
            body.value.failureCount === result.errors.length &&
            A.isReadonlyArrayNonEmpty(result.errors) &&
            A.every(result.errors, (error) => error.name === "AssertionError"),
          project: test.project.name,
        };
      });
    });
    const report = encode({ cleanRun, cases });
    if (Result.isSuccess(report)) {
      process.stdout.write(`${plantEvidencePrefix}${report.success}\n`);
    }
  };
}
