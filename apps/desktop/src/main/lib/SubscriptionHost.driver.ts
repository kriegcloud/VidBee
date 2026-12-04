import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { HostFailure } from "@vidbee/subscriptions-core/Subscriptions.errors";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import { SubscriptionDirectories, SubscriptionHostLog } from "./SubscriptionHosts.service.js";

/** Create a subscription directory. A failure is logged and admission continues.
 *
 * **Example** (Ignore an empty directory)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { ensureSubscriptionDirectory } from "./SubscriptionHost.driver.js"
 * export const skipped = ensureSubscriptionDirectory(undefined, {
 *   write: () => Effect.void,
 * })
 * ```
 *
 * @category utilities
 * @since 0.0.0
 */
export const ensureSubscriptionDirectory = Effect.fn("SubscriptionDirectories.ensure")(function* (
  directory: string | undefined,
  log: SubscriptionHostLog["Service"],
  fs: FileSystem.FileSystem
) {
  if (directory === undefined || directory.length === 0) return;
  const created = yield* fs.makeDirectory(directory, { recursive: true }).pipe(Effect.result);
  if (Result.isFailure(created)) {
    yield* log.write("warn", "subscriptions: failed to ensure subscription download directory", created.failure);
  }
});

/** Directory port that warns and continues when mkdir fails.
 *
 * **Example** (Build the directory layer)
 *
 * ```ts
 * import { subscriptionDirectoriesLayer } from "./SubscriptionHost.driver.js"
 * export const directories = subscriptionDirectoriesLayer
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const subscriptionDirectoriesLayer = Layer.effect(
  SubscriptionDirectories,
  Effect.gen(function* () {
    const log = yield* SubscriptionHostLog;
    const fs = yield* FileSystem.FileSystem;
    return SubscriptionDirectories.of({
      ensure: Effect.fn("SubscriptionDirectories.ensure")((directory: string | undefined) =>
        ensureSubscriptionDirectory(directory, log, fs).pipe(
          Effect.mapError((original) =>
            HostFailure.make({
              original,
              legacyMessage: original instanceof Error ? original.message : String(original),
            })
          )
        )
      ),
    });
  })
).pipe(Layer.provide(NodeFileSystem.layer));
