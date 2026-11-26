import * as NodePath from "@effect/platform-node/NodePath";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import {
  resolveStartupDownloadPathEffect,
  type ResolveStartupDownloadPathOptions,
} from "./download-path-policy.js";

const pathRuntime = ManagedRuntime.make(NodePath.layer);
pathRuntime.runSync(Effect.void);

/**
 * Synchronous startup download path resolution over Effect `Path`.
 *
 * **Example** (Confirm the runner is a function)
 *
 * ```ts
 * import { resolveStartupDownloadPath } from "./download-path-policy.entry.js";
 * typeof resolveStartupDownloadPath === "function";
 * ```
 *
 * @category runtime
 * @since 0.0.0
 */
export const resolveStartupDownloadPath = (options: ResolveStartupDownloadPathOptions): string =>
  pathRuntime.runSync(resolveStartupDownloadPathEffect(options));