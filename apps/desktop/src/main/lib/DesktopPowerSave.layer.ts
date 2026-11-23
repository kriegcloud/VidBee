import { LiteralKit } from "@vidbee/schema/LiteralKit";
import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as MutableHashSet from "effect/MutableHashSet";
import * as S from "effect/Schema";
import { runPowerSaveStep } from "./DesktopPowerSave.entry.js";
import { DesktopPowerSave } from "./DesktopPowerSave.service.js";
import type { TaskQueueShape } from "@vidbee/task-queue/TaskQueue.service";
import type { ActiveDownloadIds } from "./DesktopPowerSave.service.js";
import type { MainFailure } from "./MainFailure.errors.js";

const ActiveDownloadStatus = LiteralKit(["running", "processing"]);
const isActiveDownloadStatus = S.is(ActiveDownloadStatus);
const pageLimit = 200;

const readActive = Effect.fn("DesktopPowerSave.readActive")(function* (
  queue: TaskQueueShape
): Effect.fn.Return<ActiveDownloadIds, MainFailure> {
  let active = HashSet.empty<string>();
  let cursor: string | null = null;
  do {
    const page: {
      readonly tasks: ReadonlyArray<{ readonly id: string; readonly status: string }>;
      readonly nextCursor: string | null;
    } = yield* queue.list({ cursor, limit: pageLimit });
    for (const task of page.tasks) {
      if (isActiveDownloadStatus(task.status)) active = HashSet.add(active, task.id);
    }
    cursor = page.nextCursor;
  } while (cursor);
  return active;
});

const startGuard = Effect.fn("DesktopPowerSave.startGuard")(function* (
  queue: TaskQueueShape,
  blocker: {
    readonly start: Effect.Effect<void, MainFailure>;
    readonly stop: Effect.Effect<void, MainFailure>;
  }
): Effect.fn.Return<() => void, MainFailure> {
  const active = yield* readActive(queue);
  const ids = MutableHashSet.fromIterable(active);
  let engaged = false;
  const syncBlocker = Effect.fn("DesktopPowerSave.syncBlocker")(function* (): Effect.fn.Return<void, MainFailure> {
    if (MutableHashSet.size(ids) > 0 && !engaged) {
      yield* blocker.start;
      engaged = true;
      return;
    }
    if (MutableHashSet.size(ids) === 0 && engaged) {
      yield* blocker.stop;
      engaged = false;
    }
  });
  const unsubscribe = yield* queue.on("transition", (event) => {
    if (isActiveDownloadStatus(event.to)) MutableHashSet.add(ids, event.taskId);
    else MutableHashSet.remove(ids, event.taskId);
    runPowerSaveStep(syncBlocker());
  });
  yield* syncBlocker();
  return () => {
    unsubscribe();
    MutableHashSet.clear(ids);
    runPowerSaveStep(syncBlocker());
  };
});

/**
 * Power-save guard over an injected queue and blocker. Construction does not scan or subscribe.
 *
 * **Example** (Confirm the layer is a layer)
 *
 * ```ts
 * import { layer } from "./DesktopPowerSave.layer.js"
 * import * as Layer from "effect/Layer"
 * Layer.isLayer(layer) === true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = Layer.sync(DesktopPowerSave, () =>
  DesktopPowerSave.of({
    readActive,
    startGuard,
  })
);
