import { virtualError } from "@vidbee/task-queue/classifier";
import { LegacyTiming } from "@vidbee/task-queue/LegacyTiming.service";
import { TaskExecutor } from "@vidbee/task-queue/TaskExecutor.service";
import { HostFailure as QueueHostFailure } from "@vidbee/task-queue/TaskQueue.errors";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as S from "effect/Schema";
import {
  HostFailure,
  MediaUnavailable,
  MediaWithheld,
  notMappedMessage,
  ProfileUnavailable,
  SiteRateLimited,
} from "./Capture.errors.js";
import { CaptureFiles } from "./CaptureFiles.service.js";
import { CaptureHost } from "./CaptureHost.service.js";
import { CaptureTimers } from "./CaptureTimers.service.js";
import { ProfileExecutorDependencies } from "./ProfileExecutor.service.js";
import type { ClassifiedError, SocialCollectionSummary, TaskOutput } from "@vidbee/task-queue/Task.model";
import type { CaptureError } from "./Capture.errors.js";

const Json = S.fromJsonString(S.Unknown);
/** The network delivers many chunks a second; each forwarded value costs a queue update. */
const PROGRESS_INTERVAL_MS = 250;
interface Progress {
  readonly at: number;
  readonly bytes: number;
  readonly total: number;
}
const queueFailure = (cause: CaptureError) =>
  QueueHostFailure.make({ original: cause, legacyMessage: cause.legacyMessage });
const originalFailure = (cause: Cause.Cause<CaptureError>): unknown => {
  const found = Cause.findErrorOption(cause);
  if (Option.isNone(found)) return Cause.squash(cause);
  const error = found.value;
  if (S.is(HostFailure)(error) && "cause" in error) return error.cause;
  return new Error(error.legacyMessage);
};
/**
 * Task error category for a failed browser-profile download. Rate limits and withheld
 * media are retryable; media missing from the map is not an authentication problem.
 */
const classifyFailure = (cause: Cause.Cause<CaptureError>, message: string): ClassifiedError => {
  const error = Cause.findErrorOption(cause).pipe(Option.getOrUndefined);
  const rateLimited = (retryAfterMs: number | undefined): ClassifiedError => {
    const base = virtualError("http-429", message);
    return { ...base, suggestedRetryAfterMs: retryAfterMs ?? base.suggestedRetryAfterMs };
  };
  if (S.is(HostFailure)(error) && error.operation === "publish media") return virtualError("unknown", message);
  if (S.is(SiteRateLimited)(error)) return rateLimited(error.retryAfterMs);
  if (S.is(MediaWithheld)(error))
    return error.throttled ? rateLimited(error.retryAfterMs) : virtualError("network-transient", message);
  if (S.is(MediaUnavailable)(error) && error.legacyMessage === notMappedMessage)
    return virtualError("not-found", message);
  return virtualError("auth-required", message);
};
const makeProfileExecutor = Effect.fn("makeProfileExecutor")(function* () {
  const dependencies = yield* ProfileExecutorDependencies;
  const host = yield* CaptureHost;
  const timers = yield* CaptureTimers;
  const files = yield* CaptureFiles;
  const path = yield* Path.Path;
  const timing = yield* LegacyTiming;
  return TaskExecutor.of({
    run: Effect.fn("OnlyFansBrowserExecutor.run")(function* (ctx, sink) {
      if (!(yield* dependencies.matches(ctx.input.url).pipe(Effect.mapError(queueFailure))))
        return yield* dependencies.fallback.run(ctx, sink);
      const controller = host.makeAbortController();
      const identity = { taskId: ctx.taskId, attemptId: ctx.attemptId };
      const body = Effect.fn("OnlyFansBrowserExecutor.body")(function* () {
        const options = ctx.input.options;
        if (typeof options?.onlyFansProfile !== "string" || typeof options.onlyFansMediaId !== "string")
          return yield* ProfileUnavailable.make({
            operation: "profile executor",
            legacyMessage: `Open this ${dependencies.name()} profile in VidBeep and map it using the dedicated browser session.`,
          });
        const destination =
          typeof options.customDownloadPath === "string"
            ? options.customDownloadPath
            : yield* dependencies.defaultDirectory;
        let forwardedAt: number | undefined;
        let held: Progress | undefined;
        const forward = Effect.fn("OnlyFansBrowserExecutor.progress")(function* ({ at, bytes, total }: Progress) {
          forwardedAt = at;
          held = undefined;
          const hasTotal = Boolean(total);
          yield* sink.emit({
            type: "progress",
            ...identity,
            enteredProcessing: false,
            progress: {
              percent: hasTotal ? bytes / total : null,
              bytesDownloaded: bytes,
              bytesTotal: hasTotal ? total : null,
              speedBps: null,
              etaMs: null,
              ticks: at,
            },
          });
        });
        const forwardHeld = Effect.suspend(() => (held === undefined ? Effect.void : forward(held)));
        const transfer = yield* Effect.exit(
          dependencies.download(options.onlyFansProfile, options.onlyFansMediaId, destination, controller.signal, {
            emit: Effect.fn("OnlyFansBrowserExecutor.received")(function* (bytes, total) {
              const at = yield* timers.now;
              const progress = { at, bytes, total };
              if (
                forwardedAt === undefined ||
                bytes === total ||
                at < forwardedAt ||
                at - forwardedAt >= PROGRESS_INTERVAL_MS
              )
                yield* forward(progress);
              else held = progress;
            }),
            waiting: (ms, line) =>
              forwardHeld.pipe(
                Effect.andThen(sink.emit({ type: "std", ...identity, stream: "stderr", line, expectedSilenceMs: ms }))
              ),
          })
        );
        yield* forwardHeld;
        const output = yield* transfer;
        const completed: TaskOutput = { filePath: output.filePath, size: output.size, durationMs: null, sha256: null };
        // A reused original may already have a manifest belonging to another source.
        if (output.reused === true) {
          completed.memberPaths = [output.filePath];
          completed.fileCount = 1;
          completed.skippedCount = 1;
        } else if (ctx.input.kind === "social-media") {
          const manifestPath = `${output.filePath}.manifest.json`;
          const startedAt = yield* timers.now;
          const finishedAt = yield* timers.now;
          const summary: SocialCollectionSummary = {
            posts: 1,
            images: 1,
            videos: 0,
            downloaded: 1,
            existing: 0,
            failed: 0,
            totalSize: output.size,
            reason: "exhausted",
            manifestPath,
            startedAt,
            finishedAt,
          };
          const text = yield* S.encodeUnknownEffect(Json)({ files: [output.filePath], ...summary }).pipe(
            Effect.mapError((cause) =>
              HostFailure.make({ operation: "profile manifest", cause, legacyMessage: String(cause) })
            )
          );
          yield* files.write(manifestPath, text, { mode: 0o600, sync: true });
          completed.outputDirectory = path.dirname(output.filePath);
          completed.fileCount = 1;
          completed.collectionSummary = summary;
        }
        const closedAt = yield* timers.now;
        yield* sink.emit({
          type: "finish",
          ...identity,
          closedAt,
          stdoutTail: "",
          stderrTail: "",
          result: { type: "success", output: completed },
        });
      });
      const execute = Effect.fn("OnlyFansBrowserExecutor.execute")(function* () {
        yield* timing.turn("profileExecutor.initial");
        const snapshot = yield* host.snapshot;
        const pidStartedAt = yield* timers.now;
        const spawnedAt = yield* timers.now;
        // Spawn stays outside the legacy catch, including callback defects.
        yield* sink.emit({ type: "spawn", ...identity, pid: snapshot.pid, pidStartedAt, kind: "ai-worker", spawnedAt });
        yield* body().pipe(
          Effect.catchCause(
            Effect.fnUntraced(function* (cause) {
              const error = originalFailure(cause);
              const message = error instanceof Error ? error.message : `${dependencies.name()} download failed.`;
              const closedAt = yield* timers.now;
              yield* sink.emit({
                type: "finish",
                ...identity,
                closedAt,
                stdoutTail: "",
                stderrTail: "",
                result: controller.signal.aborted
                  ? { type: "cancelled" }
                  : { type: "error", error: classifyFailure(cause, message), exitCode: null },
              });
            })
          )
        );
      });
      const done = yield* dependencies.attempt(execute());
      const cancel = Effect.fn("OnlyFansBrowserExecutor.cancel")(function* () {
        controller.abort();
        yield* done.wait.pipe(Effect.mapError(queueFailure));
      });
      return { cancel, pause: cancel() };
    }),
  });
});
export const ProfileExecutorLive = Layer.effect(TaskExecutor)(makeProfileExecutor());
