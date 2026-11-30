import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import { resolveRegistration } from "./Merge.js";
import { MergeConflict, RegistrationFile } from "./Merge.model.js";
import { GitIndex, RegistrationWriter } from "./Merge.service.js";

/**
 * Resolves supported arguments independently and reports every file requiring manual work.
 *
 * **Example** (Resolve the scope file)
 *
 * ```ts
 * import { mergeRegistrations } from "./Merge.program.js";
 * const merge = mergeRegistrations(["standards/scope.json"]);
 * ```
 *
 * @category programs
 * @since 0.0.0
 */
export const mergeRegistrations = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
  if (args.length === 0)
    return [
      MergeConflict.make({ file: "<arguments>", key: "<path>", message: "Specify at least one registration file" }),
    ];

  const git = yield* GitIndex;
  const writer = yield* RegistrationWriter;
  const conflicts: Array<MergeConflict> = [];
  for (const file of HashSet.fromIterable(args)) {
    if (!S.is(RegistrationFile)(file)) {
      conflicts.push(MergeConflict.make({ file, key: "<path>", message: "Unsupported registration path" }));
      continue;
    }
    const read = yield* Effect.result(git.read(file));
    if (Result.isFailure(read)) {
      conflicts.push(read.failure);
      continue;
    }
    const resolution = resolveRegistration(file, read.success);
    if (resolution._tag === "Unresolved") {
      conflicts.push(resolution.conflict);
      continue;
    }
    const write = yield* Effect.result(writer.write(file, resolution.text));
    if (Result.isFailure(write)) conflicts.push(write.failure);
  }
  return conflicts;
});
