import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { DifferentialError } from "./Differential.errors.js";
import { PlantRequest } from "./Differential.model.js";
import { processOutput, workspacePaths } from "./Workspace.js";
import type { Plant, PlantResult } from "./Differential.model.js";

const decodeRequest = S.decodeEffect(PlantRequest);
const quote = S.encodeEffect(S.String.pipe(S.fromJsonString));
const quoteCommand = S.encodeEffect(S.NonEmptyArray(S.String).pipe(S.fromJsonString));

const checkCopy = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directories = [file];
  for (const directory of directories) {
    for (const entry of yield* fs.readDirectoryEntries(directory)) {
      if (entry.type === "Directory") {
        directories.push(path.join(directory, entry.name));
      } else if (entry.type !== "File") {
        return yield* DifferentialError.make({
          operation: "plant",
          detail: `Expected regular copy input: ${entry.name}`,
        });
      }
    }
  }
});

const makeCopy = Effect.fnUntraced(function* (request: PlantRequest) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const scope = workspacePaths(path);
  const root = yield* fs.realPath(request.root);
  const scratch = yield* fs.realPath(request.scratch);
  const directory = yield* fs.makeTempDirectoryScoped({ directory: scratch, prefix: "plant-" });
  for (const source of request.paths) {
    const original = yield* scope.member(root, source);
    const canonical = yield* fs.realPath(original);
    if (original !== canonical || scope.contains(canonical, directory)) {
      return yield* DifferentialError.make({ operation: "plant", detail: `Unsafe copy input: ${source}` });
    }
    const stat = yield* fs.stat(original);
    if (stat.type === "Directory") {
      yield* checkCopy(original);
    } else if (stat.type !== "File") {
      return yield* DifferentialError.make({ operation: "plant", detail: `Expected a regular copy input: ${source}` });
    }
    const target = yield* scope.member(directory, source);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.copy(original, target, { overwrite: true });
  }
  return directory;
});

const runPlant = Effect.fnUntraced(function* (request: PlantRequest, plant: Plant) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cwd = yield* makeCopy(request);
  const file = yield* workspacePaths(path).member(cwd, plant.file);
  const original = yield* fs.readFileString(file);
  const offset = Str.indexOf(plant.before)(original);
  if (Option.isNone(offset) || Str.includes(plant.before, offset.value + 1)(original)) {
    return yield* DifferentialError.make({ operation: "plant", detail: `Plant ${plant.id} must match exactly once` });
  }
  if (plant.before === plant.after) {
    return yield* DifferentialError.make({ operation: "plant", detail: `Plant ${plant.id} makes no change` });
  }
  const next =
    Str.slice(0, offset.value)(original) + plant.after + Str.slice(offset.value + plant.before.length)(original);
  yield* fs.writeFileString(file, next);
  // Closing this scope discards the entire copy, including files changed by the suite.
  return yield* processOutput(cwd, request.command);
}, Effect.scoped);

export const plants = Effect.fnUntraced(
  function* (input: PlantRequest) {
    const request = yield* decodeRequest(input);
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(request.scratch, { recursive: true });
    yield* fs.makeDirectory(path.dirname(path.resolve(request.log)), { recursive: true });

    const record = (lines: ReadonlyArray<string>) =>
      fs.writeFileString(request.log, `${A.join(lines, "\n")}\n\n`, { flag: "a" });
    const command = yield* quoteCommand(request.command);
    const control = Effect.fnUntraced(function* (name: string) {
      const cwd = yield* makeCopy(request);
      const result = yield* processOutput(cwd, request.command);
      yield* record([
        `## ${name}`,
        `command: ${command}`,
        `exit: ${result.exit}`,
        result.stdout.toString(),
        result.stderr,
      ]);
      if (result.exit !== 0) {
        return yield* DifferentialError.make({ operation: "plant", detail: `${name} exited ${result.exit}` });
      }
      return result.exit;
    }, Effect.scoped);

    const baseline = yield* control("Unplanted control");
    const results: Array<PlantResult> = [];
    for (const plant of request.plants) {
      const before = yield* quote(plant.before);
      const after = yield* quote(plant.after);
      const edit = `edit: ${plant.file}: ${before} → ${after}`;
      const attempt = yield* Effect.result(runPlant(request, plant));
      const restored = yield* control(`Restored control for ${plant.id}`);
      if (Result.isFailure(attempt)) {
        results.push({ id: plant.id, status: "inconclusive", exit: null });
        yield* record([
          `## ${plant.id}`,
          edit,
          `command: ${command}`,
          `unplanted_exit: ${baseline}`,
          "planted_exit: null",
          "killed_by: —",
          `restored_exit: ${restored}`,
          "result: inconclusive",
          attempt.failure.message,
        ]);
        continue;
      }
      const result = attempt.success;
      const match = A.findFirst(
        Str.split(`${result.stdout.toString()}\n${result.stderr}`, "\n"),
        Str.includes(plant.failure)
      );
      const status =
        result.exit === 0 ? "survived" : result.exit === 1 && Option.isSome(match) ? "killed" : "inconclusive";
      results.push({ id: plant.id, status, exit: result.exit });
      yield* record([
        `## ${plant.id}`,
        edit,
        `command: ${command}`,
        `unplanted_exit: ${baseline}`,
        `planted_exit: ${result.exit}`,
        `killed_by: ${status === "killed" ? Option.getOrUndefined(match) : "—"}`,
        `restored_exit: ${restored}`,
        `result: ${status}`,
        result.stdout.toString(),
        result.stderr,
      ]);
    }
    return results;
  },
  Effect.mapError((cause) =>
    DifferentialError.make({ operation: "plant", detail: "Could not complete plant run", cause })
  )
);
