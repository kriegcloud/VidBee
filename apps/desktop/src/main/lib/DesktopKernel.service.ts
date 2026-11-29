import { $DesktopId } from "@vidbee/identity/packages";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { KernelFailure } from "./Kernel.errors.js";
import type { KernelActivationInput, KernelCommandResultInput } from "./Kernel.model.js";
import type { KernelPathHost } from "./KernelRelease.model.js";
import type { OriginalFailure } from "./OriginalFailure.errors.js";

const $I = $DesktopId.create("main/lib/DesktopKernel.service");
/** Qualified stat handle retains native getters and their observation positions.
 * @category services
 * @since 0.0.0
 */
export interface KernelStat {
  readonly isFile: () => boolean;
  readonly mode: number;
  readonly size: number;
}
/** Native command options remain explicit, with no new pre-spawn abort check.
 * @category services
 * @since 0.0.0
 */
export interface KernelCommandOptions {
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs: number;
}
/** Kernel host primitives only: no preparation, update, fallback, retry or publication orchestration.
 * **Example** (Request the primitive owner)
 * ```ts
 * import { KernelRuntime } from "./DesktopKernel.service.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(KernelRuntime) // => true
 * ```
 * @category services
 * @since 0.0.0
 */
export class KernelRuntime extends Context.Service<
  KernelRuntime,
  {
    readonly path: KernelPathHost & {
      readonly join: (...parts: ReadonlyArray<string>) => string;
      readonly basename: (path: string) => string;
    };
    readonly platform: string;
    readonly bundledOnly: boolean;
    readonly bundledNodePath: string;
    readonly bundledYtDlpPath: string;
    readonly root: string;
    readonly now: Effect.Effect<number>;
    readonly random: Effect.Effect<number>;
    readonly uuid: Effect.Effect<string>;
    readonly activate: (paths: KernelActivationInput) => Effect.Effect<void>;
    readonly publish: (status: import("../../shared/types/ytdlp-kernel.js").YtDlpKernelStatus) => Effect.Effect<void>;
    readonly info: (message: string) => Effect.Effect<void>;
    readonly warn: (message: string) => Effect.Effect<void>;
    readonly error: (message: string) => Effect.Effect<void>;
    readonly stateDiagnostic?: (input: unknown) => unknown;
    readonly format: (error: unknown, stack: boolean) => string;
    readonly newAbortController: () => AbortController;
    readonly abortTimeout: (controller: AbortController) => void;
    readonly after: (
      ms: number,
      run: Effect.Effect<void, OriginalFailure | import("./Kernel.errors.js").KernelFailure>,
      keepAlive: boolean
    ) => Effect.Effect<Effect.Effect<void>>;
    readonly turn: Effect.Effect<void>;
    readonly deliver: (effect: Effect.Effect<void>) => void;
    /** Present only on the legacy facade. Internal prepare/update re-enter these methods. */
    readonly facadePrepare?: Effect.Effect<boolean, OriginalFailure | KernelFailure>;
    readonly facadeCheck?: Effect.Effect<void, OriginalFailure | KernelFailure>;
  }
>()($I`KernelRuntime`) {}
/** Filesystem primitive contract preserves direct versus temporary publication and native failure identity.
 * **Example** (Request file operations)
 * ```ts
 * import { KernelFiles } from "./DesktopKernel.service.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(KernelFiles) // => true
 * ```
 * @category services
 * @since 0.0.0
 */
export class KernelFiles extends Context.Service<
  KernelFiles,
  {
    readonly stat: (path: string) => Effect.Effect<KernelStat, OriginalFailure>;
    readonly list: (path: string) => Effect.Effect<ReadonlyArray<{ readonly name: string }>, OriginalFailure>;
    readonly read: (path: string) => Effect.Effect<string, OriginalFailure>;
    readonly write: (path: string, value: string) => Effect.Effect<void, OriginalFailure>;
    readonly mkdir: (path: string, recursive: boolean) => Effect.Effect<void, OriginalFailure>;
    readonly copy: (from: string, to: string) => Effect.Effect<void, OriginalFailure>;
    readonly copyProgress: (
      from: string,
      to: string,
      bytes: (count: number) => Effect.Effect<void>
    ) => Effect.Effect<void, OriginalFailure>;
    readonly rename: (from: string, to: string) => Effect.Effect<void, OriginalFailure>;
    readonly remove: (path: string) => Effect.Effect<void, OriginalFailure>;
    /** Non-recursive file removal. Staging directories stay on `remove`. */
    readonly removeFile: (path: string) => Effect.Effect<void, OriginalFailure>;
    readonly chmod: (path: string) => Effect.Effect<void, OriginalFailure>;
    readonly hash: (path: string) => Effect.Effect<string, OriginalFailure>;
    readonly parse: (text: string) => Effect.Effect<unknown, OriginalFailure>;
    readonly stringify: (value: unknown) => Effect.Effect<string, OriginalFailure>;
  }
>()($I`KernelFiles`) {}
/** Shared process vocabulary adapter for bounded kernel commands.
 * **Example** (Request command execution)
 * ```ts
 * import { KernelProcess } from "./DesktopKernel.service.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(KernelProcess) // => true
 * ```
 * @category services
 * @since 0.0.0
 */
export class KernelProcess extends Context.Service<
  KernelProcess,
  {
    readonly run: (
      executable: string,
      args: ReadonlyArray<string>,
      options: KernelCommandOptions
    ) => Effect.Effect<KernelCommandResultInput, OriginalFailure | import("./Kernel.errors.js").KernelFailure>;
  }
>()($I`KernelProcess`) {}
/** One acquired response with an explicitly owned body transfer primitive.
 * @category services
 * @since 0.0.0
 */
export interface KernelResponse {
  readonly copyTo: (
    path: string,
    signal: AbortSignal,
    interrupt: Effect.Effect<void>
  ) => Effect.Effect<void, OriginalFailure>;
  readonly hasBody: boolean;
  readonly ok: boolean;
  readonly status: number;
}
/** Kernel HTTP acquisition retains mirror selection and status/body interpretation in the owner.
 * **Example** (Request an HTTP primitive)
 * ```ts
 * import { KernelHttp } from "./DesktopKernel.service.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(KernelHttp) // => true
 * ```
 * @category services
 * @since 0.0.0
 */
export class KernelHttp extends Context.Service<
  KernelHttp,
  {
    readonly get: (
      url: string,
      signal: AbortSignal,
      interrupt: Effect.Effect<void>
    ) => Effect.Effect<KernelResponse, OriginalFailure>;
  }
>()($I`KernelHttp`) {}
/** One prepared kernel owner, shared by strict and compatibility callers.
 * **Example** (Read the owner)
 * ```ts
 * import { KernelOwner } from "./DesktopKernel.service.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(KernelOwner) // => true
 * ```
 * @category services
 * @since 0.0.0
 */
export class KernelOwner extends Context.Service<
  KernelOwner,
  {
    readonly getStatus: Effect.Effect<import("../../shared/types/ytdlp-kernel.js").YtDlpKernelStatus>;
    readonly prepare: Effect.Effect<boolean, OriginalFailure | import("./Kernel.errors.js").KernelFailure>;
    readonly checkForUpdates: Effect.Effect<void, OriginalFailure | import("./Kernel.errors.js").KernelFailure>;
    readonly startBackgroundUpdates: Effect.Effect<void>;
    readonly stop: Effect.Effect<void>;
  }
>()($I`KernelOwner`) {}
/** One acquired owner plus its legacy listener cleanup, never a second state owner.
 * @category services
 * @since 0.0.0
 */
export interface KernelAttachment {
  readonly owner: typeof KernelOwner.Service;
  readonly releaseListeners: Effect.Effect<void>;
}
/** Lazy kernel attachment; a failed creation is retried, while stop retains the acquired view.
 * **Example** (Request lazy kernel acquisition)
 * ```ts
 * import { KernelHost } from "./DesktopKernel.service.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(KernelHost) // => true
 * ```
 * @category services
 * @since 0.0.0
 */
export class KernelHost extends Context.Service<
  KernelHost,
  {
    readonly initialize: Effect.Effect<typeof KernelOwner.Service>;
    readonly get: Effect.Effect<typeof KernelOwner.Service, KernelFailure>;
    readonly stop: Effect.Effect<void>;
  }
>()($I`KernelHost`) {}
