import { $TaskQueueLegacyId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type { TaskQueueAPI } from "./api/index.js";

const $I = $TaskQueueLegacyId.create("QueueAttachment.service");

/**
 * Borrows the old callable queue surface from one acquired strict queue owner.
 * The attachment owns no queue state or runtime and does not dispose its owner.
 *
 * **Example** (Inspect the attachment identity)
 *
 * ```ts
 * import { QueueAttachment } from "@vidbee/task-queue-legacy/QueueAttachment.service"
 * QueueAttachment.key // => "@vidbee/task-queue-legacy/QueueAttachment.service/QueueAttachment"
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export class QueueAttachment extends Context.Service<QueueAttachment, { readonly api: TaskQueueAPI }>()(
  $I`QueueAttachment`
) {}
