import { deepStrictEqual, strictEqual } from "node:assert";
import { it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as Str from "effect/String";
import { makeSubscriptionHistory, preferLiveStatus } from "../../src/renderer/src/runtime/SubscriptionHistory.model.js";
import { failure } from "../../src/renderer/src/transport/DocumentDelivery.errors.js";

const logged = (message: unknown): string => {
  if (A.isArray(message) === false) return String(message);
  const parts: Array<string> = [];
  for (const part of message) parts.push(String(part));
  return A.join(parts, " ");
};

it.effect("history keeps success, null and failure for the mount", () =>
  Effect.gen(function* () {
    const cache = makeSubscriptionHistory();
    let reads = 0;
    const success = yield* cache.lookup({
      id: "done",
      read: Effect.sync(() => {
        reads += 1;
        return "finished";
      }),
    });
    const missing = yield* cache.lookup({
      id: "missing",
      read: Effect.sync(() => {
        reads += 1;
        return null;
      }),
    });
    const failed = yield* cache.lookup({ id: "failed", read: Effect.fail(failure("Protocol")) });
    deepStrictEqual(success, { value: "finished", publish: true });
    strictEqual(missing.value, null);
    strictEqual(failed.value, null);
    yield* cache.lookup({ id: "done", read: Effect.die("read a cached success") });
    yield* cache.lookup({ id: "failed", read: Effect.die("read a cached failure") });
    strictEqual(reads, 2);
    strictEqual(cache.size(), 3);
  })
);

it.effect("cleanup suppresses late publication and a new cache reads again", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const cache = makeSubscriptionHistory();
      const pending = Deferred.makeUnsafe<string | null>();
      let reads = 0;
      const fiber = yield* Effect.forkScoped(
        cache.lookup({
          id: "pending",
          read: Deferred.await(pending).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                reads += 1;
              })
            )
          ),
        })
      );
      yield* Effect.yieldNow;
      cache.cleanup();
      yield* Deferred.succeed(pending, "late");
      const late = yield* Fiber.join(fiber);
      strictEqual(late.value, "late");
      strictEqual(late.publish, false);
      strictEqual(reads, 1);
      strictEqual(cache.size(), 1);
      const cached = yield* cache.lookup({ id: "pending", read: Effect.die("evicted a completed request") });
      strictEqual(cached.value, "late");
      const remounted = makeSubscriptionHistory();
      const again = yield* remounted.lookup({ id: "pending", read: Effect.succeed("fresh") });
      deepStrictEqual(again, { value: "fresh", publish: true });
      strictEqual(preferLiveStatus({ live: "active", cached: "late" }), "active");
      strictEqual(preferLiveStatus({ live: undefined, cached: "late" }), "late");
      strictEqual(preferLiveStatus({ live: undefined, cached: null }), undefined);
      strictEqual(preferLiveStatus({ live: "", cached: "late" }), undefined);
      strictEqual(preferLiveStatus({ live: " ", cached: "late" }), " ");
      strictEqual(preferLiveStatus({ live: undefined, cached: "" }), undefined);
    })
  )
);

it.effect("a history read logs the page failure and an interrupt stays quiet", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const messages: Array<string> = [];
      const logging = Logger.make((entry) => {
        messages.push(logged(entry.message));
      });
      const cache = makeSubscriptionHistory();
      const failed = yield* cache
        .lookup({ id: "failed", read: Effect.fail(failure("Protocol")) })
        .pipe(Effect.withLogger(logging));
      strictEqual(failed.value, null);
      strictEqual(
        A.some(messages, (message) => Str.includes("Failed to fetch download history entry:")(message)),
        true
      );
      const quiet: Array<string> = [];
      const interruptLog = Logger.make((entry) => {
        quiet.push(logged(entry.message));
      });
      let reads = 0;
      const fiber = yield* Effect.forkScoped(
        cache
          .lookup({
            id: "wait",
            read: Effect.never.pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  reads += 1;
                })
              )
            ),
          })
          .pipe(Effect.withLogger(interruptLog))
      );
      yield* Effect.yieldNow;
      yield* Fiber.interrupt(fiber);
      strictEqual(quiet.length, 0);
      const again = yield* cache.lookup({
        id: "wait",
        read: Effect.sync(() => {
          reads += 1;
          return "again";
        }),
      });
      strictEqual(again.value, "again");
      strictEqual(again.publish, true);
      strictEqual(reads, 1);
      let cutReads = 0;
      const cut = yield* cache
        .lookup({ id: "cut", read: Effect.interrupt })
        .pipe(Effect.withLogger(interruptLog), Effect.exit);
      strictEqual(Exit.isFailure(cut), true);
      const reread = yield* cache.lookup({
        id: "cut",
        read: Effect.sync(() => {
          cutReads += 1;
          return "reread";
        }),
      });
      strictEqual(reread.value, "reread");
      strictEqual(reread.publish, true);
      strictEqual(cutReads, 1);
      strictEqual(quiet.length, 0);
    })
  )
);
