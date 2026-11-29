import { Buffer } from "node:buffer";
import * as Effect from "effect/Effect";
import { dual } from "effect/Function";
import * as Layer from "effect/Layer";
import { createBoundedTextBuffer } from "./bounded-output-buffer.js";
import { LegacyOwnerRejection } from "./LegacyOwnerRejection.model.js";
import { carry } from "./MediaFiles.driver.js";
import { MetadataProcess } from "./MetadataProcess.service.js";
import { MetadataProcessHost } from "./MetadataProcessHost.service.js";
import type { MainFailure } from "./MainFailure.errors.js";

/**
 * Capture metadata on the invoking stack and return native interruption cleanup.
 * Promise compatibility and the native service share this single listener owner.
 *
 * **Example** (Read the process capture owner)
 *
 * ```ts
 * import { captureMetadata } from "./MetadataProcess.driver.js";
 * void captureMetadata;
 * ```
 *
 * @category drivers
 * @since 0.0.0
 */
export const captureMetadata: {
  (
    executable: string,
    args: readonly string[],
    signal: AbortSignal | undefined,
    resolve: (stdout: string) => void,
    reject: (error: Error) => void
  ): (host: Parameters<typeof MetadataProcessHost.of>[0]) => () => void;
  (
    host: Parameters<typeof MetadataProcessHost.of>[0],
    executable: string,
    args: readonly string[],
    signal: AbortSignal | undefined,
    resolve: (stdout: string) => void,
    reject: (error: Error) => void
  ): () => void;
} = dual(
  6,
  (
    host: Parameters<typeof MetadataProcessHost.of>[0],
    executable: string,
    args: readonly string[],
    signal: AbortSignal | undefined,
    resolve: (stdout: string) => void,
    reject: (error: Error) => void
  ): (() => void) => {
    signal?.throwIfAborted();
    const child = host.spawn(executable, args);
    host.lowerPriority(child.pid);
    let chunks: Array<Buffer> = [];
    let bytes = 0;
    let stderr = createBoundedTextBuffer();
    let settled = false;
    const cleanup = (): void => {
      signal?.removeEventListener("abort", abort);
      chunks = [];
      stderr = createBoundedTextBuffer();
    };
    const kill = (): void => {
      if (child.exitCode === null && child.signalCode === null) {
        host.kill(child.pid);
      }
    };
    const fail = (error: Error): void => {
      if (settled) return;
      settled = true;
      cleanup();
      kill();
      reject(error);
    };
    const abort = (): void => {
      const error = new Error("Metadata request aborted");
      error.name = "AbortError";
      fail(error);
    };
    child.stdout?.on("data", (chunk: Buffer) => {
      if (settled) return;
      bytes += chunk.byteLength;
      if (bytes > 64 * 1024 * 1024) {
        fail(new Error("yt-dlp metadata exceeds the 64 MiB safety limit"));
        return;
      }
      chunks.push(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      if (!settled) stderr.append(chunk);
    });
    child.stdout?.once("error", fail);
    child.stderr?.once("error", fail);
    child.once("error", fail);
    child.once("close", (code) => {
      if (settled) return;
      if (code !== 0 || bytes === 0) {
        fail(new Error(stderr.get() || `yt-dlp metadata exited with code ${String(code)}`));
        return;
      }
      try {
        const stdout = Buffer.concat(chunks, bytes).toString("utf8");
        settled = true;
        cleanup();
        resolve(stdout);
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    });
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted === true) abort();
    return () => {
      if (settled) return;
      settled = true;
      cleanup();
      kill();
    };
  }
);

const compose = Effect.fn("MetadataProcess.compose")(function* () {
  const host = yield* MetadataProcessHost;
  return MetadataProcess.of({
    run: Effect.fn("MetadataProcess.run")(function* (
      executable: string,
      args: readonly string[],
      signal?: AbortSignal
    ): Effect.fn.Return<string, MainFailure> {
      return yield* Effect.callback<string, MainFailure>((resume) => {
        // Acquisition and listener installation share the original synchronous prefix.
        try {
          const cleanup = captureMetadata(
            host,
            executable,
            args,
            signal,
            (stdout) => resume(Effect.succeed(stdout)),
            (error) => resume(Effect.fail(carry("MetadataProcess.run", error)))
          );
          return Effect.sync(cleanup);
        } catch (error) {
          resume(Effect.fail(carry("MetadataProcess.run", error)));
          return;
        }
      });
    }),
    runRaw: Effect.fn("MetadataProcess.runRaw")(function* (
      executable: string,
      args: readonly string[],
      signal?: AbortSignal
    ): Effect.fn.Return<string, LegacyOwnerRejection> {
      return yield* Effect.callback<string, LegacyOwnerRejection>((resume) => {
        // Acquisition and listener installation share the original synchronous prefix.
        try {
          const cleanup = captureMetadata(
            host,
            executable,
            args,
            signal,
            (stdout) => resume(Effect.succeed(stdout)),
            (error) =>
              resume(Effect.fail(LegacyOwnerRejection.make({ operation: "MetadataProcess.run", original: error })))
          );
          return Effect.sync(cleanup);
        } catch (error) {
          resume(Effect.fail(LegacyOwnerRejection.make({ operation: "MetadataProcess.run", original: error })));
          return;
        }
      });
    }),
  });
});

/**
 * Metadata process capture over primitive child acquisition, priority and tree signals.
 *
 * **Example** (Compose the metadata process service)
 *
 * ```ts
 * import { layer } from "./MetadataProcess.driver.js";
 * import * as Layer from "effect/Layer";
 * Layer.isLayer(layer) === true;
 * ```
 *
 * @category layers
 * @since 0.0.0
 */
export const layer = Layer.effect(MetadataProcess, compose().pipe(Effect.withSpan("MetadataProcess.compose")));
