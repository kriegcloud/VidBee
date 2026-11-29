import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as S from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { HostFailure } from "./Transcription.errors.js";
import { WorkerOutput } from "./WorkerHandler.service.js";

const encode = S.encodeUnknownEffect(S.fromJsonString(S.Unknown));

const failure = (cause: unknown) =>
  HostFailure.make({
    operation: "stdout",
    cause,
    legacyMessage: cause instanceof Error ? cause.message : String(cause),
  });
export const WorkerOutputLive = Layer.effect(
  WorkerOutput,
  Effect.gen(function* () {
    const stdio = yield* Stdio.Stdio;
    const write = (text: string) =>
      Stream.make(text).pipe(Stream.run(stdio.stdout({ endOnDone: false })), Effect.mapError(failure));
    return WorkerOutput.of({
      send: Effect.fn("WorkerOutput.send")(function* (message) {
        const encoded = yield* encode(message).pipe(Effect.mapError(failure));
        yield* write(`${encoded}\n`);
      }),
      flush: write(""),
    });
  })
);

// Worker stdout must finish a message before recognition can resume.
export const makeBlockingWorkerOutputLayer = (host: {
  readonly write: (text: string) => Effect.Effect<void, HostFailure>;
  readonly flush: Effect.Effect<void, HostFailure>;
}) =>
  Layer.succeed(WorkerOutput, {
    send: Effect.fnUntraced(function* (message) {
      const encoded = yield* encode(message).pipe(Effect.mapError(failure));
      yield* host.write(`${encoded}\n`);
    }),
    flush: host.flush,
  });
