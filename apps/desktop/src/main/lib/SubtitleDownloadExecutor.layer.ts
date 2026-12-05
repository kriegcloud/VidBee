import { classify, sanitizeOutput } from "@vidbee/task-queue/classifier";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import { originalFailure } from "./OriginalFailure.errors.js";
import { checkSubtitleAbort } from "./SubtitleDownload.layer.js";
import { SubtitleDownload, SubtitleDownloadExecutorService } from "./SubtitleDownload.service.js";
import type { ExecutorFinishEvent } from "@vidbee/task-queue/Executor.model";
import type { TranscriptCommit } from "@vidbee/transcription/Store.model";
import type { MainFailure } from "./DesktopTranscript.errors.js";
import type { SubtitleQueueOptions } from "./SubtitleDownload.model.js";

type Operation<A> = Effect.Effect<A, MainFailure>;
interface Queue {
  readonly rename: (id: string, title: string) => Operation<unknown>;
  readonly title: (id: string) => Operation<string | undefined>;
}
type Commit = (input: TranscriptCommit) => Operation<{ readonly id: string }>;
const attemptFailure = (original: unknown) =>
  originalFailure({
    operation: "SubtitleDownloadExecutor.execute",
    original,
    legacyMessage: "Subtitle download attempt failed",
  });

/** Journal the extractor, publish the subtitle file, commit its caption record and finish the queue attempt.
 * **Example** (Acquire the subtitle executor with queue and filesystem dependencies)
 * ```ts
 * import { subtitleDownloadExecutorLayer } from "./SubtitleDownloadExecutor.layer.js"
 * export const layer = subtitleDownloadExecutorLayer
 * ```
 * @category layers
 * @since 0.0.0
 */
export const subtitleDownloadExecutorLayer = (host: {
  readonly parse: (input: unknown) => Operation<typeof SubtitleQueueOptions.Type>;
  readonly queue: Operation<Queue>;
  readonly loadCommit: Operation<Commit>;
  readonly readPidStartTime: (pid: number) => number | null;
  readonly remove: (file: string) => Operation<void>;
  readonly now: () => number;
}) =>
  Layer.effect(
    SubtitleDownloadExecutorService,
    Effect.gen(function* () {
      const subtitles = yield* SubtitleDownload;
      return {
        execute: Effect.fnUntraced(function* (context, events, signal) {
          const identity = { taskId: context.taskId, attemptId: context.attemptId };
          let file: string | undefined;
          const finish = (outcome: Pick<ExecutorFinishEvent, "result" | "stdoutTail" | "stderrTail">) =>
            Effect.try({
              try: () =>
                events.onFinish({
                  ...identity,
                  result: outcome.result,
                  closedAt: host.now(),
                  stdoutTail: outcome.stdoutTail,
                  stderrTail: outcome.stderrTail,
                }),
              catch: attemptFailure,
            });
          return yield* Effect.gen(function* () {
            const options = yield* host.parse(context.input.options ?? {});
            const result = yield* subtitles.download(
              context.input.url,
              {
                ...options,
                title: context.input.title,
                onProcess: ({ pid }) => {
                  if (pid === undefined || pid === 0 || Number.isNaN(pid)) return;
                  events.onSpawn({
                    ...identity,
                    pid,
                    pidStartedAt: host.readPidStartTime(pid),
                    kind: "yt-dlp",
                    spawnedAt: host.now(),
                  });
                },
              },
              signal
            );
            file = result.path;
            const commit = yield* host.loadCommit;
            const queue = yield* host.queue;
            const currentTitle = yield* queue.title(context.taskId);
            const title = Str.trim(result.title);
            if (Str.isEmpty(currentTitle ?? "") && Str.isNonEmpty(title)) {
              yield* queue.rename(context.taskId, Str.slice(0, 200)(title));
            }
            yield* checkSubtitleAbort(signal);
            const record = yield* commit({
              downloadTaskId: context.taskId,
              transcriptionTaskId: `download-subtitles:${context.taskId}`,
              sourceFilePath: null,
              result: {
                resultKind: "transcript",
                modelVersion: "website-captions",
                asrTier: null,
                sourceKind: "captions",
                language: result.language ?? null,
                speakers: [],
                segments: A.map(result.snapshot.segments, (segment) => ({
                  startMs: Math.round(segment.start * 1000),
                  endMs: Math.round(segment.end * 1000),
                  text: segment.text,
                  speakerKey: null,
                  confidence: null,
                })),
              },
            });
            yield* finish({
              result: {
                type: "success",
                output: {
                  filePath: result.path,
                  size: result.bytes,
                  durationMs: Math.round(result.snapshot.duration * 1000),
                  sha256: null,
                  cookieSources: result.snapshot.cookieSources,
                  subtitleStatus: "downloaded",
                  subtitleLanguages: Str.isNonEmpty(result.language ?? "") ? [result.language ?? ""] : [],
                  transcript: { resultKind: "transcript", transcriptId: record.id },
                },
              },
              stdoutTail: `Downloaded ${result.segmentCount} subtitle segments as ${result.format}`,
              stderrTail: "",
            });
          }).pipe(
            Effect.catch(
              Effect.fnUntraced(function* ({ original }) {
                if (file !== undefined) yield* host.remove(file);
                const message = sanitizeOutput(original instanceof Error ? original.message : String(original));
                const classified = classify({ stderr: message, exitCode: 1 }, host.now());
                const noCaptions = original instanceof Error && "code" in original && original.code === "noCaptions";
                yield* finish({
                  result: signal.aborted
                    ? { type: "cancelled" }
                    : {
                        type: "error",
                        error: { ...classified, retryable: !noCaptions && classified.retryable },
                        exitCode: 1,
                      },
                  stdoutTail: "",
                  stderrTail: signal.aborted ? "" : message,
                });
              })
            )
          );
        }),
      };
    })
  );
