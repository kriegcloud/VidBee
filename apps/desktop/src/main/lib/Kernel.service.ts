import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as P from "effect/Predicate";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { KernelFiles, KernelHttp, KernelProcess, KernelRuntime } from "./DesktopKernel.service.js";
import { KernelFailure } from "./Kernel.errors.js";
import { KernelPersistentState } from "./Kernel.model.js";
import {
  compareYtDlpVersions,
  getRetryDelayMs,
  getYtDlpReleaseAssetName,
  resolveKernelRelativePath,
} from "./KernelRelease.model.js";
import { OriginalFailure, unwrapOriginal } from "./OriginalFailure.errors.js";
import type { YtDlpKernelStatus } from "../../shared/types/ytdlp-kernel.js";
import type { KernelStat } from "./DesktopKernel.service.js";
import type {
  KernelActivationInput,
  KernelBundleInput,
  KernelComponentInput,
  KernelPersistentStateInput,
} from "./Kernel.model.js";
/** All expected kernel failures retain either original host identity or deliberate policy text.
 * @category errors
 * @since 0.0.0
 */
export type KernelError = OriginalFailure | KernelFailure;
const initial = (): YtDlpKernelStatus => ({
  error: null,
  nodeVersion: null,
  preparationStep: "copying",
  progress: 0,
  ready: false,
  source: null,
  state: "preparing",
  ytDlpVersion: null,
});
/** Acquires one kernel owner. IO, clocks, native timing and publication are injected primitives.
 * **Example** (Describe kernel acquisition)
 * ```ts
 * import { makeKernel } from "./Kernel.service.js"
 * import * as Effect from "effect/Effect"
 * Effect.isEffect(makeKernel()) // => true
 * ```
 * @category constructors
 * @since 0.0.0
 */
export const makeKernel = Effect.fnUntraced(function* () {
  const host = yield* KernelRuntime;
  const files = yield* KernelFiles;
  const process = yield* KernelProcess;
  const http = yield* KernelHttp;
  const scope = yield* Effect.scope;
  const path = host.path;
  let status = initial();
  let active: KernelActivationInput | null = null;
  let state: KernelPersistentStateInput | null = null;
  let stopped = false;
  let controller: AbortController | null = null;
  let timer: Effect.Effect<void> | null = null;
  let preparing: Deferred.Deferred<boolean, KernelError> | undefined;
  let updating: Deferred.Deferred<void, KernelError> | undefined;
  // Promise.all leaves already-started siblings running after the first rejection.
  // Join waiters can be interrupted; each primitive operation retains its owner scope.
  const parallel = Effect.fnUntraced(function* <A, B, E, F>(left: Effect.Effect<A, E>, right: Effect.Effect<B, F>) {
    const first = yield* Effect.forkIn(left, scope, { startImmediately: true });
    const second = yield* Effect.forkIn(right, scope, { startImmediately: true });
    return yield* Effect.all([Fiber.join(first), Fiber.join(second)], { concurrency: "unbounded" });
  });
  const errorValue = (cause: Cause.Cause<unknown>) => cause.pipe(Cause.squash, unwrapOriginal);
  const text = (cause: Cause.Cause<unknown>, stack = false) => host.format(errorValue(cause), stack);
  const setStatus = (next: YtDlpKernelStatus) =>
    Effect.suspend(() => {
      status = next;
      return host.publish({ ...status });
    });
  const checkAbort = (signal: AbortSignal) => Effect.sync(() => signal.throwIfAborted());
  const makeExecutable = (file: string) => (host.platform === "win32" ? Effect.void : files.chmod(file));
  const assertStat = Effect.fnUntraced(function* (file: string, stat: KernelStat) {
    if (!stat.isFile()) return yield* KernelFailure.make({ legacyMessage: `Kernel path is not a file: ${file}` });
    if (host.platform !== "win32" && (stat.mode & 0o111) === 0)
      return yield* KernelFailure.make({ legacyMessage: `Kernel file is not executable: ${file}` });
  });
  const assertExecutable = (file: string) => files.stat(file).pipe(Effect.flatMap((stat) => assertStat(file, stat)));
  const probe = Effect.fnUntraced(function* (file: string, runtime: "node" | "yt-dlp", signal?: AbortSignal) {
    const output = yield* process.run(file, ["--version"], { signal, timeoutMs: 30_000 });
    const lines = A.filter(A.map(Str.split(output.stdout, /\r?\n/), Str.trim), P.isTruthy);
    const line = lines[0];
    if (line === undefined || !P.isTruthy(line))
      return yield* KernelFailure.make({ legacyMessage: `${runtime} returned an empty version` });
    if (runtime !== "node") return line;
    const version = /^v?(\d+\.\d+\.\d+\S*)/i.exec(line)?.[1];
    if (version === undefined || !P.isTruthy(version))
      return yield* KernelFailure.make({ legacyMessage: `Unexpected Node version output: ${line}` });
    return version;
  });
  const decodeState = (input: unknown) =>
    S.decodeUnknownEffect(KernelPersistentState)(input).pipe(
      Effect.mapError((error) => {
        const original = host.stateDiagnostic?.(input) ?? error;
        return OriginalFailure.make({
          original,
          operation: "kernel state",
          legacyMessage: host.format(original, false),
        });
      })
    );
  const writeState = Effect.fnUntraced(function* (
    next: KernelPersistentStateInput
  ): Effect.fn.Return<void, KernelError> {
    const value = yield* decodeState(next);
    const temporary = path.join(host.root, `.state-${yield* host.uuid}.tmp`);
    yield* files.write(temporary, `${yield* files.stringify(value)}\n`);
    yield* files.rename(temporary, path.join(host.root, "state.json"));
  });
  const readState = files.read(path.join(host.root, "state.json")).pipe(
    Effect.flatMap(files.parse),
    Effect.flatMap((value) => decodeState(value)),
    Effect.catchCause((cause) =>
      host.warn(`Kernel state is unavailable or invalid: ${text(cause)}`).pipe(Effect.as(null))
    )
  );
  const cleanup = Effect.fnUntraced(function* () {
    const current = state;
    if (current === null) return;
    const bundles = path.join(host.root, "bundles");
    yield* parallel(files.list(host.root), files.list(bundles)).pipe(
      Effect.flatMap(([rootEntries, bundleEntries]) =>
        Effect.forEach(
          [
            ...A.map(
              A.filter(
                rootEntries,
                (entry) =>
                  Str.startsWith(".staging-")(entry.name) ||
                  (Str.startsWith(".state-")(entry.name) && Str.endsWith(".tmp")(entry.name))
              ),
              (entry) => path.join(host.root, entry.name)
            ),
            ...A.map(
              A.filter(bundleEntries, (entry) => entry.name !== current.active.id),
              (entry) => path.join(bundles, entry.name)
            ),
          ],
          (file) => Effect.forkIn(files.remove(file), scope, { startImmediately: true }),
          { concurrency: 1 }
        ).pipe(
          Effect.flatMap((fibers) => Effect.forEach(fibers, Fiber.join, { concurrency: "unbounded", discard: true }))
        )
      ),
      Effect.catchCause((cause) => host.warn(`Failed to clean stale kernel artifacts: ${text(cause)}`))
    );
  });
  const activateManaged = Effect.fnUntraced(function* (
    paths: KernelActivationInput,
    bundle: KernelBundleInput,
    nodeVersion: string
  ) {
    yield* host.activate(paths);
    active = paths;
    yield* setStatus({
      error: null,
      nodeVersion,
      preparationStep: null,
      progress: null,
      ready: true,
      source: "managed",
      state: "up-to-date",
      ytDlpVersion: bundle.ytDlp.version,
    });
  });
  const inspect = Effect.fnUntraced(function* (bundle: KernelBundleInput) {
    return yield* Effect.gen(function* () {
      const file = yield* resolveKernelRelativePath(host.root, bundle.ytDlp.relativePath, path);
      const stat = yield* files.stat(file);
      yield* assertStat(file, stat);
      if (bundle.ytDlp.size != null && bundle.ytDlp.size !== stat.size)
        return yield* KernelFailure.make({ legacyMessage: "Kernel bundle size mismatch" });
      yield* assertExecutable(host.bundledNodePath);
      return { jsRuntimePath: host.bundledNodePath, ytDlpPath: file };
    }).pipe(
      Effect.catchCause((cause) =>
        host.warn(`Kernel bundle ${bundle.id} failed validation: ${text(cause)}`).pipe(Effect.as(null))
      )
    );
  });
  const replaceWithBundled = Effect.fnUntraced(function* (version: string) {
    const executable = yield* assertExecutable(host.bundledYtDlpPath).pipe(
      Effect.as(true),
      Effect.catchCause(() => Effect.succeed(false))
    );
    if (!executable) return false;
    return yield* probe(host.bundledYtDlpPath, "yt-dlp").pipe(
      Effect.flatMap((bundled) => {
        if (compareYtDlpVersions(bundled, version) <= 0) return Effect.succeed(false);
        return host
          .info(`Packaged yt-dlp ${bundled} is newer than managed ${version}; copying the bundled kernel`)
          .pipe(Effect.as(true));
      }),
      Effect.catchCause((cause) =>
        host.warn(`Failed to probe bundled yt-dlp version: ${text(cause)}`).pipe(Effect.as(false))
      )
    );
  });
  const activatePersisted = Effect.fnUntraced(function* (): Effect.fn.Return<boolean, KernelError> {
    const saved = yield* readState;
    if (saved === null) return false;
    const paths = yield* inspect(saved.active);
    if (paths !== null) {
      if (yield* replaceWithBundled(saved.active.ytDlp.version)) {
        state = saved;
        return false;
      }
      const normalized = saved.previous !== null ? { ...saved, previous: null } : saved;
      if (normalized.previous !== saved.previous)
        yield* writeState(normalized).pipe(
          Effect.catchCause((cause) => host.warn(`Failed to drop superseded kernel pointer: ${text(cause)}`))
        );
      state = normalized;
      const nodeVersion = yield* probe(host.bundledNodePath, "node");
      yield* activateManaged(paths, normalized.active, nodeVersion);
      yield* cleanup();
      return true;
    }
    if (saved.previous === null) return false;
    const previous = yield* inspect(saved.previous);
    if (previous === null) return false;
    const recovered = { ...saved, active: saved.previous, previous: null };
    if (yield* replaceWithBundled(saved.previous.ytDlp.version)) {
      state = recovered;
      return false;
    }
    yield* writeState(recovered).pipe(
      Effect.catchCause((cause) => host.warn(`Failed to persist previous kernel recovery: ${text(cause)}`))
    );
    state = recovered;
    const nodeVersion = yield* probe(host.bundledNodePath, "node");
    yield* activateManaged(previous, recovered.active, nodeVersion);
    yield* cleanup();
    return true;
  });
  const component = (relativePath: string, sha256: string, version: string, size: number): KernelComponentInput => ({
    relativePath,
    sha256,
    size,
    version,
  });
  const prepareManaged = Effect.fnUntraced(function* (): Effect.fn.Return<boolean, KernelError> {
    const bundles = path.join(host.root, "bundles");
    const id = yield* host.uuid;
    const staging = path.join(host.root, `.staging-${id}`);
    const final = path.join(bundles, id);
    const name = host.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
    const candidate = path.join(staging, name);
    yield* files.mkdir(bundles, true);
    yield* files.mkdir(staging, false);
    return yield* Effect.gen(function* () {
      const stat = yield* files.stat(host.bundledYtDlpPath);
      const total = stat.size;
      let copied = 0;
      const report = Effect.fnUntraced(function* (count: number) {
        copied += count;
        const progress = total === 0 ? 80 : Math.min(80, (copied / total) * 80);
        if (progress < 80 && Math.floor(progress) <= Math.floor(status.progress ?? -1)) return;
        yield* setStatus({ ...status, preparationStep: "copying", progress });
      });
      yield* files.copyProgress(host.bundledYtDlpPath, candidate, report);
      yield* makeExecutable(candidate);
      yield* setStatus({ ...status, preparationStep: "validating", progress: 80 });
      const version = yield* probe(candidate, "yt-dlp");
      yield* setStatus({ ...status, progress: 88 });
      const nodeVersion = yield* probe(host.bundledNodePath, "node");
      yield* setStatus({ ...status, preparationStep: "finalizing", progress: 95 });
      const sha = yield* files.hash(candidate);
      yield* files.rename(staging, final);
      const file = path.join(final, name);
      const next: KernelPersistentStateInput = {
        active: { id, ytDlp: component(path.relative(host.root, file), sha, version, stat.size) },
        failureCount: 0,
        nextCheckAt: 0,
        previous: null,
        schemaVersion: 2,
      };
      yield* writeState(next);
      yield* setStatus({ ...status, preparationStep: "finalizing", progress: 100 });
      state = next;
      yield* cleanup();
      yield* activateManaged({ jsRuntimePath: host.bundledNodePath, ytDlpPath: file }, next.active, nodeVersion);
      return true;
    }).pipe(
      Effect.onInterrupt(() => files.remove(staging).pipe(Effect.orDie)),
      Effect.catchCause((cause) => files.remove(staging).pipe(Effect.andThen(Effect.failCause(cause))))
    );
  });
  const bundledFallback = Effect.fnUntraced(function* (
    managedError: string | null = null
  ): Effect.fn.Return<boolean, KernelError> {
    return yield* Effect.gen(function* () {
      yield* assertExecutable(host.bundledYtDlpPath);
      yield* assertExecutable(host.bundledNodePath);
      const [version, nodeVersion] = yield* parallel(
        probe(host.bundledYtDlpPath, "yt-dlp"),
        probe(host.bundledNodePath, "node")
      );
      const paths = { jsRuntimePath: host.bundledNodePath, ytDlpPath: host.bundledYtDlpPath };
      yield* host.activate(paths);
      active = paths;
      yield* setStatus({
        error: null,
        nodeVersion,
        preparationStep: null,
        progress: null,
        ready: true,
        source: "bundled",
        state: host.bundledOnly ? "up-to-date" : "bundled-fallback",
        ytDlpVersion: version,
      });
      return true;
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.gen(function* () {
          const bundledError = text(cause, true);
          yield* host.error(`Bundled kernel validation failed: ${bundledError}`);
          const lines = [
            `Platform: ${host.platform}`,
            `Kernel root: ${host.root}`,
            `Bundled yt-dlp: ${host.bundledYtDlpPath}`,
            `Bundled Node: ${host.bundledNodePath}`,
            "",
          ];
          if (P.isTruthy(managedError)) lines.push("Managed preparation failed:", managedError ?? "", "");
          lines.push("Bundled engine fallback failed:", bundledError);
          yield* setStatus({
            error: A.join(lines, "\n"),
            nodeVersion: null,
            preparationStep: null,
            progress: null,
            ready: false,
            source: null,
            state: "unavailable",
            ytDlpVersion: null,
          });
          return false;
        })
      )
    );
  });
  const prepareInternal = Effect.suspend(() => {
    if (host.bundledOnly) return bundledFallback();
    const ready = status.ready;
    return Effect.gen(function* () {
      if (ready) yield* setStatus({ ...status, preparationStep: null, progress: null, state: "checking" });
      return yield* Effect.gen(function* () {
        if (yield* activatePersisted()) return true;
        if (!ready) yield* setStatus(initial());
        return yield* prepareManaged();
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => text(cause, true)).pipe(
            Effect.flatMap((detail) =>
              host.warn(`Managed kernel preparation failed: ${detail}`).pipe(Effect.andThen(bundledFallback(detail)))
            )
          )
        )
      );
    });
  });
  const share = Effect.fnUntraced(function* <A>(
    work: Effect.Effect<A, KernelError>,
    get: () => Deferred.Deferred<A, KernelError> | undefined,
    set: (value: Deferred.Deferred<A, KernelError> | undefined) => void
  ): Effect.fn.Return<A, KernelError> {
    const current = get();
    if (current !== undefined) return yield* Deferred.await(current);
    const done = yield* Deferred.make<A, KernelError>();
    let completed = false;
    let prefixEnded = false;
    yield* Effect.forkIn(
      work.pipe(
        Effect.onExit((exit) => {
          const settle = Effect.sync(() => {
            completed = true;
            if (get() === done) set(undefined);
          }).pipe(Effect.andThen(Deferred.done(done, exit)));
          return prefixEnded ? host.turn.pipe(Effect.andThen(settle)) : settle;
        })
      ),
      scope,
      { startImmediately: true }
    );
    prefixEnded = true;
    if (!completed) set(done);
    return yield* Deferred.await(done);
  });
  const prepare = share(
    prepareInternal,
    () => preparing,
    (value) => {
      preparing = value;
    }
  );
  const schedule = Effect.fnUntraced(function* (timestamp: number) {
    if (timer !== null) {
      yield* timer;
      timer = null;
    }
    if (stopped) return;
    const delay = Math.max(0, timestamp - (yield* host.now));
    timer = yield* host.after(
      delay,
      Effect.suspend(() => {
        timer = null;
        return host.facadeCheck ?? checkUpdates;
      }),
      true
    );
  });
  const mirror = Effect.fnUntraced(function* (
    destination: string,
    signal: AbortSignal
  ): Effect.fn.Return<void, KernelError> {
    const asset = yield* getYtDlpReleaseAssetName(host.platform);
    const interrupt = Effect.sync(() => {
      if (controller?.signal === signal) controller.abort();
    });
    const response = yield* http.get(
      `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`,
      signal,
      interrupt
    );
    if (!(response.ok && response.hasBody))
      return yield* KernelFailure.make({ legacyMessage: `yt-dlp mirror download failed with HTTP ${response.status}` });
    const temporary = `${destination}.part`;
    yield* response.copyTo(temporary, signal, interrupt);
    yield* files.rename(temporary, destination);
    yield* makeExecutable(destination);
  });
  const buildCandidate = Effect.fnUntraced(function* (
    signal: AbortSignal
  ): Effect.fn.Return<string | null, KernelError> {
    const saved = state;
    const paths = active;
    if (saved === null || paths === null)
      return yield* KernelFailure.make({ legacyMessage: "Managed kernel is not ready" });
    const staging = path.join(host.root, `.staging-${yield* host.uuid}`);
    const file = path.join(staging, host.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
    yield* files.mkdir(staging, false);
    return yield* Effect.gen(function* () {
      yield* files.copy(paths.ytDlpPath, file);
      yield* makeExecutable(file);
      yield* setStatus({ ...status, state: "installing" });
      yield* process
        .run(file, ["--ignore-config", "--update-to", "stable"], { signal, timeoutMs: 600_000 })
        .pipe(
          Effect.catchCause((cause) =>
            checkAbort(signal).pipe(
              Effect.andThen(host.warn(`yt-dlp --update-to failed, trying mirrored GitHub: ${text(cause)}`)),
              Effect.andThen(mirror(file, signal))
            )
          )
        );
      yield* checkAbort(signal);
      yield* parallel(files.removeFile(`${file}.new`), files.removeFile(`${file}.old`));
      const version = yield* probe(file, "yt-dlp", signal);
      if (version === saved.active.ytDlp.version) {
        yield* files.remove(staging);
        return null;
      }
      return staging;
    }).pipe(
      Effect.onInterrupt(() => files.remove(staging).pipe(Effect.orDie)),
      Effect.catchCause((cause) => files.remove(staging).pipe(Effect.andThen(Effect.failCause(cause))))
    );
  });
  const commitCandidate = Effect.fnUntraced(function* (
    staging: string,
    signal: AbortSignal
  ): Effect.fn.Return<void, KernelError> {
    if (state === null) return yield* KernelFailure.make({ legacyMessage: "Persistent kernel state is unavailable" });
    const id = Str.replace(/^\.staging-/, "")(path.basename(staging));
    const final = path.join(host.root, "bundles", id);
    const name = host.platform === "win32" ? "yt-dlp.exe" : "yt-dlp";
    const file = path.join(staging, name);
    const versionWork = yield* Effect.forkIn(probe(file, "yt-dlp", signal), scope, { startImmediately: true });
    const hashWork = yield* Effect.forkIn(files.hash(file), scope, { startImmediately: true });
    const statWork = yield* Effect.forkIn(files.stat(file), scope, { startImmediately: true });
    const nodeWork = yield* Effect.forkIn(probe(host.bundledNodePath, "node", signal), scope, {
      startImmediately: true,
    });
    const [version, sha, stat, nodeVersion] = yield* Effect.all(
      [Fiber.join(versionWork), Fiber.join(hashWork), Fiber.join(statWork), Fiber.join(nodeWork)],
      { concurrency: "unbounded" }
    );
    yield* checkAbort(signal);
    yield* files.rename(staging, final);
    const published = path.join(final, name);
    const next: KernelPersistentStateInput = {
      active: { id, ytDlp: component(path.relative(host.root, published), sha, version, stat.size) },
      failureCount: 0,
      nextCheckAt: 0,
      previous: null,
      schemaVersion: 2,
    };
    yield* checkAbort(signal);
    yield* writeState(next);
    yield* checkAbort(signal);
    state = next;
    yield* activateManaged({ jsRuntimePath: host.bundledNodePath, ytDlpPath: published }, next.active, nodeVersion);
    yield* cleanup();
  });
  const recordSuccess = Effect.fnUntraced(function* (): Effect.fn.Return<void, KernelError> {
    if (state === null) return;
    const at = (yield* host.now) + 86_400_000 + Math.floor((yield* host.random) * 1_800_000);
    const next = { ...state, failureCount: 0, nextCheckAt: at };
    yield* writeState(next);
    state = next;
    yield* setStatus({ ...status, state: "up-to-date" });
    yield* schedule(at);
  });
  const recordFailure = Effect.fnUntraced(function* (): Effect.fn.Return<void, KernelError> {
    if (state === null) {
      yield* schedule((yield* host.now) + getRetryDelayMs(1));
      return;
    }
    const count = state.failureCount + 1;
    const at = (yield* host.now) + getRetryDelayMs(count);
    const next = { ...state, failureCount: count, nextCheckAt: at };
    yield* writeState(next).pipe(
      Effect.andThen(
        Effect.sync(() => {
          state = next;
        })
      ),
      Effect.catchCause((cause) => host.warn(`Failed to persist kernel retry state: ${text(cause)}`))
    );
    yield* setStatus({ ...status, state: "retry-scheduled" });
    yield* schedule(at);
  });
  const updateInternal: Effect.Effect<void, KernelError> = Effect.suspend(() =>
    Effect.gen(function* () {
      if (stopped || host.bundledOnly) return;
      if (state === null || active === null) {
        const ready = host.facadePrepare === undefined ? yield* prepare : yield* host.facadePrepare;
        if (!(ready && state !== null && active !== null)) {
          yield* schedule((yield* host.now) + getRetryDelayMs(1));
          return;
        }
      }
      yield* setStatus({ ...status, preparationStep: null, progress: null, state: "checking" });
      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const abort = host.newAbortController();
          const cancelTimeout = yield* host.after(
            600_000,
            Effect.sync(() => host.abortTimeout(abort)),
            true
          );
          controller = abort;
          let staging: string | null = null;
          const operation = Effect.gen(function* () {
            staging = yield* buildCandidate(abort.signal);
            if (staging === null) {
              yield* recordSuccess();
              return;
            }
            yield* commitCandidate(staging, abort.signal);
            staging = null;
            yield* recordSuccess();
          }).pipe(
            Effect.onInterrupt(() =>
              Effect.sync(() => {
                stopped = true;
                abort.abort();
              })
            ),
            Effect.catchCause((cause) => {
              if (stopped) return Effect.void;
              return host
                .warn(`Kernel update failed; retry scheduled: ${text(cause)}`)
                .pipe(Effect.andThen(recordFailure()));
            })
          );
          const exit = yield* Effect.exit(restore(operation));
          yield* cancelTimeout;
          if (staging !== null) yield* files.remove(staging);
          if (controller === abort) controller = null;
          if (Exit.isFailure(exit)) return yield* Effect.failCause(exit.cause);
        })
      );
    })
  );
  const checkUpdates: Effect.Effect<void, KernelError> = share(
    updateInternal,
    () => updating,
    (value) => {
      updating = value;
    }
  );
  const stop = Effect.gen(function* () {
    stopped = true;
    if (timer !== null) {
      yield* timer;
      timer = null;
    }
    controller?.abort();
    controller = null;
  });
  yield* Effect.addFinalizer(() => stop);
  return {
    getStatus: Effect.sync(() => ({ ...status })),
    prepare,
    checkForUpdates: checkUpdates,
    startBackgroundUpdates: Effect.suspend(() => {
      if (host.bundledOnly) return Effect.void;
      stopped = false;
      return state === null ? Effect.void : schedule(state.nextCheckAt);
    }),
    stop,
  };
});
