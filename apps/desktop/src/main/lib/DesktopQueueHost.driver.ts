import { layerSql } from "@vidbee/task-queue/TaskPersistence.layer";
import * as Layer from "effect/Layer";
import * as Client from "effect/sql/SqlClient";
import type { TaskPersistence } from "@vidbee/task-queue/TaskPersistence.service";

/**
 * SqlClient borrowed from the database owner. Releasing this layer leaves its cache, permit and handle owned by that owner.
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
export const borrowedSqlLayer = (client: Client.SqlClient): Layer.Layer<Client.SqlClient> =>
  Layer.succeed(Client.SqlClient, client);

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
export const borrowedPersistence = (client: Client.SqlClient): Layer.Layer<TaskPersistence> =>
  layerSql.pipe(Layer.provide(borrowedSqlLayer(client)));
