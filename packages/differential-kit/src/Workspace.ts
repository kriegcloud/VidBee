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
  input?: Uint8Array
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const [executable, ...args] = command;
  if (executable === undefined) {
    return yield* DifferentialError.make({ operation: "workspace", detail: "Missing executable" });
  }
  const handle = yield* spawner.spawn(
    ChildProcess.make(executable, args, {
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

export const git = Effect.fnUntraced(function* (cwd: string, args: ReadonlyArray<string>, input?: string) {
  const { stdout, stderr, exit } = yield* processOutput(
    cwd,
    ["git", ...args],
    input === undefined ? undefined : new TextEncoder().encode(input)
  );
  if (exit !== 0) {
    return yield* DifferentialError.make({ operation: "git", detail: `git ${args[0]} exited ${exit}: ${stderr}` });
  }
  return stdout;
});
