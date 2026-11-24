import { BetterSqliteClient } from "@vidbee/db";
import { layerSql } from "@vidbee/task-queue/TaskPersistence.layer";
import * as Layer from "effect/Layer";
import type { TaskPersistence } from "@vidbee/task-queue/TaskPersistence.service";
import type * as Client from "effect/sql/SqlClient";

type BorrowedHandle = Parameters<typeof BetterSqliteClient.layerFromHandle>[0];

/**
 * SqlClient over an existing better-sqlite3 handle. The layer clears its statement cache and does not close the handle.
 *
 * **Example** (Confirm the borrow helper is a function)
 *
 * ```ts
 * import { borrowedSqlLayer } from "./DesktopQueueHost.driver.js"
 * borrowedSqlLayer.name === "borrowedSqlLayer"
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const borrowedSqlLayer = (handle: BorrowedHandle): Layer.Layer<Client.SqlClient> =>
  BetterSqliteClient.layerFromHandle(handle);

/**
 * One persistence adapter over a borrowed handle. Queue writes keep `BEGIN IMMEDIATE` from `TaskPersistence.layerSql`.
 *
 * **Example** (Confirm the persistence helper is a function)
 *
 * ```ts
 * import { borrowedPersistence } from "./DesktopQueueHost.driver.js"
 * borrowedPersistence.name === "borrowedPersistence"
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const borrowedPersistence = (handle: BorrowedHandle): Layer.Layer<TaskPersistence> =>
  layerSql.pipe(Layer.provide(borrowedSqlLayer(handle)));
