import { TaskQueue } from "@vidbee/task-queue/TaskQueue.service";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { TaskQueueAPI } from "./api/index.js";
import { QueueAttachment } from "./QueueAttachment.service.js";
import type { LegacyQueueRunners } from "./bridge/runtime.js";

/** Owner configuration whose synchronous acquisition prefix matches the legacy constructor. */
export const desktopAttachmentPolicy = { legacyAcquisitionControls: true } as const;
/** Queue options for the composition lane H attaches. The flag is fixed when the queue is built. */
export const queueOptionsForAttachment = <Options extends Record<string, unknown>>(options: Options) => ({
  ...options,
  legacyAcquisitionControls: true as const,
});

/**
 * Attaches compatibility methods to the supplied strict queue using captured runners.
 * Supply the queue graph once outside this layer; releasing the attachment leaves
 * its borrowed owner alive, including after queue stop.
 *
 * **Example** (Describe the attachment dependency)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { QueueAttachment } from "@vidbee/task-queue-legacy/QueueAttachment.service"
 * const readAttachedQueue = Effect.map(QueueAttachment, ({ api }) => api)
 * Effect.isEffect(readAttachedQueue) // => true
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = (runners: LegacyQueueRunners) =>
  Layer.effect(
    QueueAttachment,
    Effect.map(TaskQueue, (queue) => QueueAttachment.of({ api: TaskQueueAPI.attach(queue, runners) }))
  );
