import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { KernelFiles, KernelRuntime } from "./DesktopKernel.service.js";
import { OriginalFailure } from "./OriginalFailure.errors.js";
import type { KernelStat } from "./DesktopKernel.service.js";
/** Native filesystem and parser primitives only; policy lives in the kernel owner.
 * @category services
 * @since 0.0.0
 */
export interface KernelFilePrimitives {
  readonly chmod: (path: string) => Promise<void>;
  readonly copy: (from: string, to: string) => Promise<void>;
  readonly copyProgress: (from: string, to: string, bytes: (count: number) => void) => Promise<void>;
  readonly hash: (path: string) => Promise<string>;
  readonly list: (path: string) => Promise<ReadonlyArray<{ readonly name: string }>>;
  readonly mkdir: (path: string, recursive: boolean) => Promise<unknown>;
  readonly parse: (text: string) => unknown;
  readonly read: (path: string) => Promise<string>;
  readonly remove: (path: string) => Promise<void>;
  readonly removeFile: (path: string) => Promise<void>;
  readonly rename: (from: string, to: string) => Promise<void>;
  readonly stat: (path: string) => Promise<KernelStat>;
  readonly stringify: (value: unknown) => string;
  readonly write: (path: string, value: string) => Promise<void>;
}
/** Adapts primitive IO without cloning original failures or changing publication policy.
 * **Example** (Describe a file driver factory)
 * ```ts
 * import { kernelFilesLayer } from "./KernelFiles.driver.js"
 * kernelFilesLayer.name // => "kernelFilesLayer"
 * ```
 * @category layers
 * @since 0.0.0
 */
export const kernelFilesLayer = (native: KernelFilePrimitives) =>
  Layer.effect(
    KernelFiles,
    Effect.map(KernelRuntime, (runtime) => {
      const fail = (operation: string) => (original: unknown) =>
        OriginalFailure.make({ original, operation, legacyMessage: runtime.format(original, false) });
      return KernelFiles.of({
        stat: Effect.fn("KernelFiles.primitive")((path: string) =>
          Effect.tryPromise({ try: () => native.stat(path), catch: fail("stat") }).pipe(Effect.uninterruptible)
        ),
        list: Effect.fn("KernelFiles.primitive")((path: string) =>
          Effect.tryPromise({ try: () => native.list(path), catch: fail("list") }).pipe(Effect.uninterruptible)
        ),
        read: Effect.fn("KernelFiles.primitive")((path: string) =>
          Effect.tryPromise({ try: () => native.read(path), catch: fail("read") }).pipe(Effect.uninterruptible)
        ),
        write: Effect.fn("KernelFiles.primitive")((path: string, value: string) =>
          Effect.tryPromise({ try: () => native.write(path, value), catch: fail("write") }).pipe(Effect.uninterruptible)
        ),
        mkdir: Effect.fn("KernelFiles.primitive")((path: string, recursive: boolean) =>
          Effect.tryPromise({ try: () => native.mkdir(path, recursive), catch: fail("mkdir") }).pipe(
            Effect.uninterruptible,
            Effect.asVoid
          )
        ),
        copy: Effect.fn("KernelFiles.primitive")((from: string, to: string) =>
          Effect.tryPromise({ try: () => native.copy(from, to), catch: fail("copy") }).pipe(Effect.uninterruptible)
        ),
        copyProgress: Effect.fn("KernelFiles.primitive")(
          (from: string, to: string, bytes: (count: number) => Effect.Effect<void>) =>
            Effect.tryPromise({
              try: () => native.copyProgress(from, to, (count) => runtime.deliver(bytes(count))),
              catch: fail("copy"),
            }).pipe(Effect.uninterruptible)
        ),
        rename: Effect.fn("KernelFiles.primitive")((from: string, to: string) =>
          Effect.tryPromise({ try: () => native.rename(from, to), catch: fail("rename") }).pipe(Effect.uninterruptible)
        ),
        remove: Effect.fn("KernelFiles.primitive")((path: string) =>
          Effect.tryPromise({ try: () => native.remove(path), catch: fail("remove") }).pipe(Effect.uninterruptible)
        ),
        removeFile: Effect.fn("KernelFiles.primitive")((path: string) =>
          Effect.tryPromise({ try: () => native.removeFile(path), catch: fail("remove") }).pipe(Effect.uninterruptible)
        ),
        chmod: Effect.fn("KernelFiles.primitive")((path: string) =>
          Effect.tryPromise({ try: () => native.chmod(path), catch: fail("chmod") }).pipe(Effect.uninterruptible)
        ),
        hash: Effect.fn("KernelFiles.primitive")((path: string) =>
          Effect.tryPromise({ try: () => native.hash(path), catch: fail("hash") }).pipe(Effect.uninterruptible)
        ),
        parse: Effect.fn("KernelFiles.primitive")((text: string) =>
          Effect.try({ try: () => native.parse(text), catch: fail("parse") })
        ),
        stringify: Effect.fn("KernelFiles.primitive")((value: unknown) =>
          Effect.try({ try: () => native.stringify(value), catch: fail("stringify") })
        ),
      });
    })
  );
