import * as A from "effect/Array";
import { TestRunner } from "vitest";
import type { RunnerTestCase } from "vitest";
import type { PlantBodyEvidence } from "./PlantEvidence.model.js";

export const bodyEvidenceKey = "vidbeePlantBody";

const errorCount = (test: RunnerTestCase) => test.result?.errors?.length ?? 0;

// Match Vitest's failure flattening when the callback throws multiple errors.
const thrownCount = (cause: unknown) => {
  const errors: ReadonlyArray<unknown> = A.isArray(cause) ? cause : [cause];
  let count = 0;
  for (const error of errors) {
    count += error instanceof AggregateError ? error.errors.length : 1;
  }
  return count;
};

/** Records what happened inside the worker's test callback, between setup and teardown. */
export default class PlantRunner extends TestRunner {
  runTask(test: RunnerTestCase): Promise<void> {
    const run = TestRunner.getTestFn(test);
    const previousErrors = errorCount(test);
    const record = (thrown: number) => {
      const body: typeof PlantBodyEvidence.Type = {
        failureCount: previousErrors === 0 ? errorCount(test) + thrown : 0,
      };
      Object.assign(test.meta, { [bodyEvidenceKey]: body });
    };

    try {
      return Promise.resolve(run()).then(
        () => record(0),
        (cause: unknown) => {
          record(thrownCount(cause));
          throw cause;
        }
      );
    } catch (cause) {
      record(thrownCount(cause));
      return Promise.reject(cause);
    }
  }
}
