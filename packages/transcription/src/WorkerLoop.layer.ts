import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { HostFailure } from "./Transcription.errors.js";
import { WorkerHandler, WorkerOutput } from "./WorkerHandler.service.js";
import { WorkerLoop } from "./WorkerLoop.service.js";
import { WorkerProtocol } from "./WorkerProtocol.service.js";
import type * as Cause from "effect/Cause";
import type { BoundaryDecodeError } from "./Transcription.errors.js";

type Consumer = (chunk: string) => Effect.Effect<void, BoundaryDecodeError>;
const make = <E, R>(read: (consume: Consumer) => Effect.Effect<void, E, R>) =>
  Layer.effect(
    WorkerLoop,
    Effect.gen(function* () {
      const owner = yield* Effect.scope;
      const inputContext = yield* Effect.context<R>();
      const protocol = yield* WorkerProtocol;
      const handler = yield* WorkerHandler;
      const output = yield* WorkerOutput;
      return WorkerLoop.of({
        run: Effect.fn("WorkerLoop.run")(function* (signal, cancel) {
          const done = yield* Deferred.make<void, HostFailure>();
          let carry = "";
          const consume = Effect.fn("WorkerLoop.consume")(function* (chunk: string) {
            carry += chunk;
            let index = Str.indexOf("\n")(carry);
            while (index._tag === "Some") {
              const line = Str.slice(0, index.value)(carry);
              carry = Str.slice(index.value + 1)(carry);
              const message = yield* protocol.parseInbound(line);
              if (message?.type === "cancel") cancel();
              else if (message !== null) {
                const action = message.type === "probe" ? handler.probe(message) : handler.start(message, signal);
                yield* action.pipe(
                  Effect.andThen(output.flush),
                  Effect.exit,
                  Effect.andThen((exit) => Deferred.done(done, exit)),
                  Effect.forkIn(owner, { startImmediately: true })
                );
              }
              index = Str.indexOf("\n")(carry);
            }
          });
          yield* read(consume).pipe(
            Effect.provide(inputContext),
            Effect.catchCause((cause) =>
              Deferred.fail(done, HostFailure.make({ operation: "stdin", cause, legacyMessage: "worker input failed" }))
            ),
            Effect.forkIn(owner, { startImmediately: true })
          );
          yield* Deferred.await(done);
        }),
      });
    })
  );

export const WorkerLoopLive = make((consume) =>
  Stdio.Stdio.use((stdio) => stdio.stdin.pipe(Stream.decodeText(), Stream.runForEach(consume)))
);

/**
 * Dispatches decoded input in the Node data callback's original turn.
 *
 * **Example** (Reference the subscribed worker constructor)
 * ```ts
 * import { makeSubscribedWorkerLoop } from "./WorkerLoop.layer.js"
 * void makeSubscribedWorkerLoop
 * ```
 * @category layers
 * @since 0.0.0
 */
export const makeSubscribedWorkerLoop = ({
  subscribe,
  dispatch,
}: {
  subscribe: (consume: (chunk: string) => void) => () => void;
  dispatch: (action: ReturnType<Consumer>, reject: (cause: Cause.Cause<BoundaryDecodeError>) => void) => void;
}) =>
  make((consume) =>
    Effect.callback<void, BoundaryDecodeError>((resume) => {
      const detach = subscribe((chunk) => dispatch(consume(chunk), (cause) => resume(Effect.failCause(cause))));
      return Effect.sync(detach);
    })
  );
