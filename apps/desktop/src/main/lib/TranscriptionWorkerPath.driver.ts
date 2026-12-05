import { dual } from "effect/Function";

/** Synchronous host operations shared by the legacy and native bundle lookups.
 * @category services
 * @since 0.0.0
 */
export interface WorkerBundleHost {
  readonly exists: (path: string) => boolean;
  readonly join: (...parts: ReadonlyArray<string>) => string;
}

interface BundleLocation {
  readonly moduleDir: string;
  readonly name: string;
}

const candidates = ({ moduleDir, name }: BundleLocation, join: WorkerBundleHost["join"]) => {
  const file = `${name}.js`;
  return [join(moduleDir, file), join(moduleDir, `../${file}`)] as const;
};

/** Looks beside the calling bundle first, then one directory above it.
 * **Example** (Bind a synchronous host)
 * ```ts
 * import { resolveWorkerBundle } from "./TranscriptionWorkerPath.driver.js"
 * const lookup = resolveWorkerBundle({ join: (...parts) => parts.join("/"), exists: () => true })
 * ```
 * @category utilities
 * @since 0.0.0
 */
export const resolveWorkerBundle: {
  (location: BundleLocation, host: WorkerBundleHost): string;
  (host: WorkerBundleHost): (location: BundleLocation) => string;
} = dual(2, (location: BundleLocation, host: WorkerBundleHost): string => {
  const [local, parent] = candidates(location, host.join);
  if (host.exists(local)) return local;
  if (host.exists(parent)) return parent;
  throw new Error(`${location.name} bundle not found in ${location.moduleDir}; rebuild the desktop app`);
});
