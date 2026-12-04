import * as Effect from "effect/Effect";
import * as P from "effect/Predicate";
import * as Str from "effect/String";
import { BinaryRuntime } from "./DesktopBinaries.service.js";
import { KernelFailure } from "./Kernel.errors.js";
import type { YtDlpBinary } from "./DesktopBinaries.service.js";
/** Owns the activated wrapper and runtime arguments; commit follows both successful constructions.
 * **Example** (Describe activation ownership)
 * ```ts
 * import { makeYtDlpManager } from "./YtDlp.service.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(makeYtDlpManager()) // => true
 * ```
 * @category constructors
 * @since 0.0.0
 */
export const makeYtDlpManager = Effect.fnUntraced(function* () {
  const host = yield* BinaryRuntime;
  let instance: ReturnType<typeof host.newWrapper> | null = null;
  let file: string | null = null;
  let args: string[] = [];
  const runtimeArgs = (managed: string): string[] => {
    const raw = host.env("YTDLP_JS_RUNTIME");
    const runtime = Str.trim(P.isTruthy(raw) && raw !== undefined ? raw : "node");
    if (!P.isTruthy(runtime) || runtime === "none") return [];
    const supplied = host.env("YTDLP_JS_RUNTIME_PATH");
    const override = supplied == null ? undefined : Str.trim(supplied);
    if (P.isTruthy(override) && override !== undefined && host.exists(override))
      return ["--js-runtimes", `${runtime}:${override}`];
    if (P.isTruthy(override)) host.warn(`YTDLP_JS_RUNTIME_PATH does not exist; using the managed runtime: ${override}`);
    return ["--js-runtimes", runtime === "node" || runtime === "deno" ? `${runtime}:${managed}` : runtime];
  };
  return {
    activate: Effect.fnUntraced(function* (paths) {
      const wrapper = host.newWrapper(paths.ytDlpPath);
      const nextArgs = runtimeArgs(paths.jsRuntimePath);
      file = paths.ytDlpPath;
      instance = wrapper;
      args = nextArgs;
      host.info(`yt-dlp kernel activated: yt-dlp=${paths.ytDlpPath} node=${paths.jsRuntimePath}`);
    }),
    getInstance: Effect.suspend(() =>
      instance === null
        ? Effect.fail(KernelFailure.make({ legacyMessage: "yt-dlp kernel is not activated" }))
        : Effect.succeed(instance)
    ),
    getPath: Effect.suspend(() =>
      !P.isTruthy(file) || file === null
        ? Effect.fail(KernelFailure.make({ legacyMessage: "yt-dlp kernel is not activated" }))
        : Effect.succeed(file)
    ),
    isReady: Effect.sync(() => P.isTruthy(file) && instance !== null),
    getJsRuntimeArgs: Effect.sync(() => [...args]),
  } satisfies YtDlpBinary;
});
