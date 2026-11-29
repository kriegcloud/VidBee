import { TaskQueue } from "@vidbee/task-queue/TaskQueue.service";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { TaskQueueAPI } from "./api/index.js";
import { QueueAttachment } from "./QueueAttachment.service.js";
import type { LegacyQueueRunners } from "./bridge/runtime.js";

/**
 * Owner configuration whose synchronous acquisition prefix matches the legacy constructor.
 *
 * **Example** (Force the legacy acquisition flag)
 *
 * ```ts
 * import { desktopAttachmentPolicy } from "@vidbee/task-queue-legacy/QueueAttachment.layer"
 *
 * desktopAttachmentPolicy.legacyAcquisitionControls // => true
 * ```
 *
 * @category models
 * @since 0.0.0
 */
export const desktopAttachmentPolicy = { legacyAcquisitionControls: true } as const;
/**
 * Merges caller options with the desktop acquisition policy.
 * The flag is fixed when the queue is built, including when the caller omits it.
 *
 * **Example** (Keep a caller option and force the flag)
 *
 * ```ts
 * import { queueOptionsForAttachment } from "@vidbee/task-queue-legacy/QueueAttachment.layer"
 *
 * queueOptionsForAttachment({ idleQueueKickMs: 0 }).legacyAcquisitionControls // => true
 * ```
 *
 * @category constructors
 * @since 0.0.0
 */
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
