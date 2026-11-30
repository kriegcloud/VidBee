import { Buffer } from "node:buffer";
import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { DifferentialError } from "./Differential.errors.js";
import { PlantRequest, PlantResult } from "./Differential.model.js";
import { PlantEvidence, plantEvidencePrefix } from "./PlantEvidence.model.js";
import { processOutput, workspacePaths } from "./Workspace.js";
import type { PlatformError } from "effect/PlatformError";
import type { Plant } from "./Differential.model.js";

const decodeEvidence = S.decodeUnknownOption(PlantEvidence);
const reporter = new URL("./PlantReporter.entry.ts", import.meta.url);

const evidenceFrom = (stdout: string) => {
  const lines = A.filter(Str.split(stdout, "\n"), Str.startsWith(plantEvidencePrefix));
  if (lines.length !== 1) {
    return Option.none();
  }
  return Option.flatMap(A.head(lines), (line) => decodeEvidence(Str.slice(plantEvidencePrefix.length)(line)));
};

type Evidence = typeof PlantEvidence.Type;

const failedCases = (evidence: Evidence) => A.filter(evidence.cases, (test) => test.state === "failed");

const targetCase = (evidence: Evidence | undefined, file: string, name: string) => {
  if (evidence?.cleanRun !== true) return undefined;
  const matches = A.filter(evidence.cases, (test) => test.file === file && test.name === name);
  const target = matches.length === 1 ? matches[0] : undefined;
  return target?.bodyRan === true ? target : undefined;
};

const decodeRequest = S.decodeEffect(PlantRequest);
const quote = S.encodeEffect(S.String.pipe(S.fromJsonString));
const quoteCommand = S.encodeEffect(S.NonEmptyArray(S.String).pipe(S.fromJsonString));

const defaultTimeoutMs = 60_000;
const processClock = Clock.Clock.defaultValue();

const runSuite = (cwd: string, command: ReadonlyArray<string>, timeoutMs: number) =>
  processOutput(cwd, command, undefined, { forceKillAfter: 250 }).pipe(
    Effect.timeoutOrElse({
      duration: timeoutMs,
      orElse: () =>
        Effect.succeed({
          stdout: Buffer.alloc(0),
          stderr: `Suite command timed out after ${timeoutMs} ms`,
          exit: null,
        }),
    }),
    Effect.provideService(Clock.Clock, processClock)
  );

const statIfPresent = (fs: FileSystem.FileSystem, file: string) =>
  fs.lstat(file).pipe(
    Effect.asSome,
    Effect.catchIf(
      (error) => error.reason._tag === "NotFound",
      () => Effect.succeedNone
    )
  );

const resolveLog = Effect.fnUntraced(function* (
  file: string
): Effect.fn.Return<string, PlatformError, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const existing = yield* statIfPresent(fs, file);
  // lstat also finds a dangling symlink. A failed realPath keeps writes away from its unresolved target.
  if (Option.isSome(existing)) return yield* fs.realPath(file);
  const parent = yield* resolveLog(path.dirname(file));
  return path.join(parent, path.basename(file));
});

interface LogDestination {
  readonly file: string;
  readonly hardLink: FileSystem.File.Info | undefined;
}

const overlappingLog = (file: string) =>
  DifferentialError.make({ operation: "plant", detail: `Plant log overlaps a copy input: ${file}` });

const checkLogAlias = Effect.fnUntraced(function* (file: string, log: FileSystem.File.Info) {
  const fs = yield* FileSystem.FileSystem;
  const source = yield* fs.stat(file);
  if (source.dev === log.dev && Option.isSome(source.ino) && source.ino.value === Option.getOrUndefined(log.ino)) {
    return yield* overlappingLog(file);
  }
});

const checkCopy = Effect.fnUntraced(function* (file: string, log: LogDestination) {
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
      } else if (log.hardLink !== undefined) {
        yield* checkLogAlias(path.join(directory, entry.name), log.hardLink);
      }
    }
  }
});

const makeCopy = Effect.fnUntraced(function* (request: PlantRequest, log: LogDestination) {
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
    if (scope.contains(canonical, log.file)) return yield* overlappingLog(log.file);
    const stat = yield* fs.stat(original);
    if (stat.type === "Directory") {
      yield* checkCopy(original, log);
    } else if (stat.type !== "File") {
      return yield* DifferentialError.make({ operation: "plant", detail: `Expected a regular copy input: ${source}` });
    }
    if (stat.type === "File" && log.hardLink !== undefined) {
      yield* checkLogAlias(original, log.hardLink);
    }
    const target = yield* scope.member(directory, source);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.copy(original, target, { overwrite: true });
  }
  return directory;
});

const runPlant = Effect.fnUntraced(function* (
  request: PlantRequest,
  plant: Plant,
  command: ReadonlyArray<string>,
  log: LogDestination
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const cwd = yield* makeCopy(request, log);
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
  return yield* runSuite(cwd, command, request.timeoutMs ?? defaultTimeoutMs);
}, Effect.scoped);

export const plants = Effect.fnUntraced(
  function* (input: typeof PlantRequest.Encoded) {
    const request = yield* decodeRequest(input);
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.makeDirectory(request.scratch, { recursive: true });
    const file = yield* resolveLog(path.resolve(request.log));
    const existing = yield* statIfPresent(fs, file);
    const log: LogDestination = {
      file,
      hardLink: Option.getOrUndefined(Option.filter(existing, ({ nlink }) => Option.getOrElse(nlink, () => 0n) > 1n)),
    };
    const record = Effect.fnUntraced(function* (lines: ReadonlyArray<string>) {
      yield* fs.makeDirectory(path.dirname(log.file), { recursive: true });
      yield* fs.writeFileString(log.file, `${A.join(lines, "\n")}\n\n`, { flag: "a" });
    });
    const reporterPath = yield* path.fromFileUrl(reporter);
    const suiteCommand = A.appendAll(request.command, ["--reporter=default", `--reporter=${reporterPath}`]);
    const command = yield* quoteCommand(suiteCommand);
    const control = Effect.fnUntraced(function* (name: string) {
      const cwd = yield* makeCopy(request, log);
      const result = yield* runSuite(cwd, suiteCommand, request.timeoutMs ?? defaultTimeoutMs);
      yield* record([
        `## ${name}`,
        `command: ${command}`,
        `exit: ${result.exit}`,
        result.stdout.toString(),
        result.stderr,
      ]);
      const evidence = Option.getOrUndefined(evidenceFrom(result.stdout.toString()));
      const valid = result.exit === 0 && evidence?.cleanRun === true && failedCases(evidence).length === 0;
      return { exit: result.exit, evidence: valid ? evidence : undefined };
    }, Effect.scoped);

    const baseline = yield* control("Unplanted control");
    const results: Array<PlantResult> = [];
    for (const plant of request.plants) {
      const targetPath = yield* workspacePaths(path).member(path.resolve(request.root), plant.failureFile);
      const targetFile = path.relative(path.resolve(request.root), targetPath);
      const before = yield* quote(plant.before);
      const after = yield* quote(plant.after);
      const edit = `edit: ${plant.file}: ${before} → ${after}`;
      const attempt = yield* Effect.result(runPlant(request, plant, suiteCommand, log));
      const restored = yield* control(`Restored control for ${plant.id}`);
      if (Result.isFailure(attempt)) {
        results.push(PlantResult.make({ id: plant.id, status: "inconclusive", exit: null }));
        yield* record([
          `## ${plant.id}`,
          edit,
          `command: ${command}`,
          `unplanted_exit: ${baseline.exit}`,
          "planted_exit: null",
          "killed_by: —",
          `restored_exit: ${restored.exit}`,
          "result: inconclusive",
          attempt.failure.message,
        ]);
        continue;
      }
      const result = attempt.success;
      const evidence = Option.getOrUndefined(evidenceFrom(result.stdout.toString()));
      const target = targetCase(evidence, targetFile, plant.failure);
      const baselineTarget = targetCase(baseline.evidence, targetFile, plant.failure);
      const restoredTarget = targetCase(restored.evidence, targetFile, plant.failure);
      const witnessed =
        baselineTarget?.state === "passed" &&
        restoredTarget?.state === "passed" &&
        baselineTarget.project === target?.project &&
        restoredTarget.project === target.project;
      const failures = evidence === undefined ? [] : failedCases(evidence);
      const killed =
        result.exit === 1 && witnessed && failures.length === 1 && target?.state === "failed" && target.assertion;
      const survived = result.exit === 0 && witnessed && failures.length === 0 && target?.state === "passed";
      const status = killed ? "killed" : survived ? "survived" : "inconclusive";
      results.push(PlantResult.make({ id: plant.id, status, exit: result.exit }));
      yield* record([
        `## ${plant.id}`,
        edit,
        `command: ${command}`,
        `unplanted_exit: ${baseline.exit}`,
        `planted_exit: ${result.exit}`,
        `killed_by: ${killed ? `${targetFile} > ${plant.failure}` : "—"}`,
        `restored_exit: ${restored.exit}`,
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
