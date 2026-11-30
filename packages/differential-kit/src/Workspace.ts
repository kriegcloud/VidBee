import { Buffer } from "node:buffer";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import { DifferentialError } from "./Differential.errors.js";
import type * as Path from "effect/Path";

export const workspacePaths = (path: Path.Path) => ({
  contains: (root: string, file: string) => Option.isSome(path.resolveWithin(root, path.relative(root, file))),
  member: (root: string, file: string): Effect.Effect<string, DifferentialError> => {
    const full = path.resolveWithin(root, file);
    if (Option.isNone(full) || path.isAbsolute(file) || full.value === root) {
      return Effect.fail(
        DifferentialError.make({ operation: "workspace", detail: `Expected a relative workspace path: ${file}` })
      );
    }
    return Effect.succeed(full.value);
  },
});

export const processOutput = Effect.fnUntraced(function* (
  cwd: string,
  command: ReadonlyArray<string>,
  input?: Uint8Array,
  options?: Pick<ChildProcess.CommandOptions, "env" | "forceKillAfter">
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const [executable, ...args] = command;
  if (executable === undefined) {
    return yield* DifferentialError.make({ operation: "workspace", detail: "Missing executable" });
  }
  const handle = yield* spawner.spawn(
    ChildProcess.make(executable, args, {
      ...options,
      cwd,
      extendEnv: true,
      stdin: input === undefined ? "ignore" : Stream.make(input),
    })
  );
  const outputs = yield* Effect.all(
    {
      stdout: Stream.runCollect(handle.stdout),
      stderr: Stream.runCollect(handle.stderr),
      // Preserve a completed child receipt on signal, while still failing fast on input stream errors.
      exit: input === undefined ? Effect.result(handle.exitCode) : Effect.map(handle.exitCode, Result.succeed),
    },
    { concurrency: "unbounded" }
  );
  return {
    stdout: Buffer.concat(outputs.stdout),
    stderr:
      Buffer.concat(outputs.stderr).toString() +
      (Result.isFailure(outputs.exit) ? `\n${outputs.exit.failure.message}` : ""),
    exit: Result.isSuccess(outputs.exit) ? outputs.exit.success : null,
  };
}, Effect.scoped);

// The repository-local overrides listed by Git's rev-parse --local-env-vars.
const gitEnvironment = {
  GIT_ALTERNATE_OBJECT_DIRECTORIES: undefined,
  GIT_CONFIG: undefined,
  GIT_CONFIG_PARAMETERS: undefined,
  GIT_CONFIG_COUNT: undefined,
  GIT_OBJECT_DIRECTORY: undefined,
  GIT_DIR: undefined,
  GIT_WORK_TREE: undefined,
  GIT_IMPLICIT_WORK_TREE: undefined,
  GIT_GRAFT_FILE: undefined,
  GIT_INDEX_FILE: undefined,
  GIT_NO_REPLACE_OBJECTS: undefined,
  GIT_REPLACE_REF_BASE: undefined,
  GIT_PREFIX: undefined,
  GIT_SHALLOW_FILE: undefined,
  GIT_COMMON_DIR: undefined,
};

export const git = Effect.fnUntraced(function* (cwd: string, args: ReadonlyArray<string>, input?: string) {
  const { stdout, stderr, exit } = yield* processOutput(
    cwd,
    ["git", ...args],
    input === undefined ? undefined : new TextEncoder().encode(input),
    { env: gitEnvironment }
  );
  if (exit !== 0) {
    return yield* DifferentialError.make({ operation: "git", detail: `git ${args[0]} exited ${exit}: ${stderr}` });
  }
  return stdout;
});
