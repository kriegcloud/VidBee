import { deepStrictEqual, strictEqual } from "node:assert";
import { it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { makeSubscriptionHistory, preferLiveStatus } from "../../src/renderer/src/runtime/SubscriptionHistory.js";
import { failure } from "../../src/renderer/src/transport/DocumentDelivery.errors.js";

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
    })
  )
);
