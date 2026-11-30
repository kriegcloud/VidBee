import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Runtime from "effect/Runtime";
import * as S from "effect/Schema";
import { registrationIO } from "./Merge.layer.js";
import { mergeRegistrations } from "./Merge.program.js";
import type { MergeConflict } from "./Merge.model.js";

const encode = S.encodeResult(S.fromJsonString(S.Json));
const display = (value: S.Json | undefined): string =>
  value === undefined ? "<deleted>" : Result.getOrElse(encode(value), () => "<invalid JSON>");

const report = ({ file, key, message, ours, theirs }: MergeConflict) => {
  const values =
    ours === undefined && theirs === undefined ? "" : `\n  ours: ${display(ours)}\n  theirs: ${display(theirs)}`;
  return Console.error(`UNRESOLVED ${file} [${key}]: ${message}${values}`);
};

const args = process.argv.slice(2);
const files = args[0] === "--" ? args.slice(1) : args;
const usage = Console.error("Usage: bun run registrations:merge -- <file>...");
const setExitCode = (code: number) =>
  Effect.sync(() => {
    process.exitCode = code;
  });
const command =
  files.length === 0 || files[0] === "--help"
    ? Effect.andThen(usage, setExitCode(files.length === 0 ? 1 : 0))
    : mergeRegistrations(files).pipe(
        Effect.tap((conflicts) => Effect.forEach(conflicts, report, { discard: true, concurrency: 1 })),
        Effect.flatMap((conflicts) => setExitCode(conflicts.length === 0 ? 0 : 1))
      );

NodeRuntime.runMain(
  command.pipe(Effect.provide(registrationIO(process.cwd()).pipe(Layer.provide(NodeServices.layer)))),
  {
    teardown: (exit, onExit) =>
      Runtime.defaultTeardown(exit, (code) => onExit(process.exitCode === undefined ? code : Number(process.exitCode))),
  }
);
