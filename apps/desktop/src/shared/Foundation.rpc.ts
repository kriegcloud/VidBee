import { AppRpcs } from "./App.rpc.js";
import { SettingsRpcs } from "./Settings.rpc.js";
import { WindowRpcs } from "./Window.rpc.js";

/** Foundation procedures served without capability suppliers.
 * **Example** (Inspect foundation membership)
 * ```ts
 * import { FoundationRpcs } from "./Foundation.rpc.js";
 * FoundationRpcs.requests.has("Settings.GetAll");
 * ```
 * @category rpc
 * @since 0.0.0
 */
export const FoundationRpcs = SettingsRpcs.merge(AppRpcs, WindowRpcs);
