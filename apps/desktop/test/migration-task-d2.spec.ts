import vm from "node:vm";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as QueueTypes from "@vidbee/task-queue/types";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import { Path } from "effect/Path";
import * as P from "effect/Predicate";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import { transformSync } from "esbuild";
import { carry } from "../src/main/lib/MediaFiles.driver.js";
import {
  bindMigrationTask,
  historyRowToTask,
  MigrationHistoryRow,
  MigrationSession,
  MigrationSessionStatus,
  sessionItemToTask,
} from "../src/main/lib/MigrationTask.model.js";
import type { Task } from "@vidbee/task-queue/Task.model";

const ordered = (value: unknown): unknown => {
  if (A.isArray(value)) return ["array", A.map(value, ordered)];
  if (P.isObject(value)) return ["object", A.map(R.toEntries(value), ([key, entry]) => [key, ordered(entry)])];
  return ["value", value];
};
const unavailable = (): never => {
  throw new Error("Immutable module was not initialized");
};

it.layer(NodeServices.layer)((it) => {
  it.effect(
    "migration conversions and SQL binding execute the immutable base with ordered fields and host calls",
    Effect.fnUntraced(function* () {
      const spawner = yield* ChildProcessSpawner;
      const path = yield* Path;
      const source = yield* spawner.string(
        ChildProcess.make("git", ["show", "1427e7aa:apps/desktop/src/main/lib/task-queue-migrate.ts"])
      );
      const policySource = yield* spawner.string(
        ChildProcess.make("git", ["show", "1427e7aa:apps/desktop/src/main/lib/task-queue-migrate-policy.ts"])
      );
      const policy = { exports: {} };
      vm.runInNewContext(transformSync(policySource, { loader: "ts", format: "cjs" }).code, {
        module: policy,
        exports: policy.exports,
      });
      const base: {
        exports: {
          sessionItemToTask: (input: MigrationSession, now: number) => Task;
          historyRowToTask: (input: MigrationHistoryRow) => Task | null;
          bindTask: (task: Task) => ReadonlyArray<unknown>;
          stringify: (value: unknown) => string | undefined;
        };
      } = {
        exports: {
          sessionItemToTask: unavailable,
          historyRowToTask: unavailable,
          bindTask: unavailable,
          stringify: unavailable,
        },
      };
      const trace: unknown[] = [];
      const original = Object.assign(new Error("migration host failure"), { code: "EIO" });
      let failJoin = false;
      const join = (...parts: ReadonlyArray<string>) => {
        trace.push(["join", ...parts]);
        if (failJoin) throw original;
        return path.join(...parts);
      };
      const paths = {
        join,
        host: (url: string) => {
          if (!URL.canParse(url)) return "unknown";
          return new URL(url).host || "unknown";
        },
      };
      const requireBase = (id: string): unknown => {
        if (id === "node:path") return { ...path, join };
        if (id === "node:fs") return {};
        if (id === "@vidbee/task-queue-legacy") return QueueTypes;
        if (id === "electron") return { app: {} };
        if (id === "../utils/logger") return { scopedLoggers: { engine: {} } };
        if (id === "./database-path") return {};
        if (id === "./task-queue-migrate-policy") return policy.exports;
        if (id === "@vidbee/db/legacy/task-queue") return {};
        if (id === "@vidbee/db/legacy/transcripts") return {};
        throw new Error(`Unexpected immutable dependency: ${id}`);
      };
      vm.runInNewContext(
        transformSync(
          `${source}\nexport { sessionItemToTask, historyRowToTask, bindTask };\nexport const stringify = (value: unknown) => JSON.stringify(value);`,
          {
            loader: "ts",
            format: "cjs",
          }
        ).code,
        { module: base, exports: base.exports, require: requireBase, URL }
      );
      const observe = (run: () => unknown) => {
        trace.length = 0;
        const result = run();
        return { result: ordered(result), trace: [...trace] };
      };
      let comparisons = 0;
      for (const status of MigrationSessionStatus.literals) {
        for (const type of ["video", "audio"]) {
          for (const variant of [
            "minimal",
            "full",
            "empty",
            "zero",
            "started",
            "invalid-url",
            "hostless",
            "subscription",
          ]) {
            const full = variant === "full" || variant === "subscription";
            const input = MigrationSession.make({
              id: "session-id",
              options: {
                url:
                  variant === "invalid-url"
                    ? "invalid"
                    : variant === "hostless"
                      ? "file:///clip"
                      : "https://fixture.invalid:8443/clip",
                type: type === "audio" ? "audio" : "video",
                ...(full
                  ? {
                      customDownloadPath: "/media/../clips",
                      customFilenameTemplate: "%(title)s",
                      format: "best",
                      audioFormat: "flac",
                      audioFormatIds: ["1", "2"],
                      startTime: "00:01",
                      endTime: "00:03",
                      containerFormat: "mkv",
                    }
                  : {}),
              },
              item: {
                id: "different-item-id",
                url: "different-url",
                type: type === "audio" ? "video" : "audio",
                status,
                createdAt: variant === "zero" ? 0 : 11,
                ...(full
                  ? {
                      title: "title",
                      thumbnail: "thumbnail",
                      duration: 1.25,
                      fileSize: 123,
                      savedFileName: "clip.mkv",
                      startedAt: 22,
                      completedAt: 33,
                      error: "original failure",
                      description: "description",
                      channel: "channel",
                      uploader: "uploader",
                      viewCount: 4,
                      tags: ["one", "two"],
                      origin: "subscription",
                      subscriptionId: variant === "subscription" ? "subscription" : "",
                      playlistId: "playlist",
                      playlistTitle: "collection",
                      playlistIndex: 0,
                      playlistSize: 5,
                    }
                  : variant === "empty"
                    ? { savedFileName: "", title: "", error: "", subscriptionId: "" }
                    : variant === "zero"
                      ? { savedFileName: "clip.mp4", duration: 0, fileSize: 0, startedAt: 0, completedAt: 0 }
                      : variant === "started"
                        ? { startedAt: 22, savedFileName: "clip.mp4" }
                        : {}),
              },
            });
            expect(S.is(MigrationSession)(input)).toBe(true);
            const expected = observe(() => {
              const task = base.exports.sessionItemToTask(input, 999);
              return [task, base.exports.bindTask(task)];
            });
            trace.length = 0;
            const task = sessionItemToTask(input, 999, paths);
            expect({
              result: ordered([task, bindMigrationTask(task, base.exports.stringify)]),
              trace: [...trace],
            }).toEqual(expected);
            expect(ordered(sessionItemToTask(999, paths)(input))).toEqual(ordered(task));
            comparisons += 1;
          }
        }
      }
      for (const status of ["completed", "error", "cancelled", "pending", "downloading", "processing", "", "unknown"]) {
        for (const type of ["video", "audio", "other"]) {
          for (const variant of [
            "null",
            "full",
            "empty",
            "zero",
            "path-only",
            "name-only",
            "invalid-url",
            "hostless",
          ]) {
            const full = variant === "full";
            const input = MigrationHistoryRow.make({
              id: "history-id",
              url:
                variant === "invalid-url"
                  ? "invalid"
                  : variant === "hostless"
                    ? "file:///clip"
                    : "https://fixture.invalid:8443/clip",
              title: "title",
              type,
              status,
              thumbnail: full ? "thumbnail" : null,
              download_path: full || variant === "path-only" ? "/clips" : variant === "empty" ? "" : null,
              saved_file_name: full || variant === "name-only" ? "clip.mkv" : variant === "empty" ? "" : null,
              file_size: full ? 123 : variant === "zero" ? 0 : null,
              duration: full ? 1.25 : variant === "zero" ? 0 : null,
              downloaded_at: 11,
              completed_at: full ? 33 : variant === "zero" ? 0 : null,
              sort_key: 4,
              error: full ? "original failure" : variant === "empty" ? "" : null,
              yt_dlp_command: null,
              yt_dlp_log: null,
              description: full ? "description" : null,
              channel: full ? "channel" : null,
              uploader: full ? "uploader" : null,
              view_count: full ? 4 : variant === "zero" ? 0 : null,
              tags: full ? " one \n\n two\t\n" : variant === "empty" ? " \n\t" : null,
              origin: "subscription",
              subscription_id: full ? "subscription" : variant === "empty" ? "" : null,
              selected_format: null,
              playlist_id: full ? "playlist" : null,
              playlist_title: full ? "collection" : null,
              playlist_index: full ? 2 : variant === "zero" ? 0 : null,
              playlist_size: full ? 5 : null,
            });
            expect(S.is(MigrationHistoryRow)(input)).toBe(true);
            const expected = observe(() => {
              const task = base.exports.historyRowToTask(input);
              return task === null ? null : [task, base.exports.bindTask(task)];
            });
            trace.length = 0;
            const task = historyRowToTask(input, paths);
            expect({
              result: ordered(task === null ? null : [task, bindMigrationTask(task, base.exports.stringify)]),
              trace: [...trace],
            }).toEqual(expected);
            expect(ordered(historyRowToTask(paths)(input))).toEqual(ordered(task));
            comparisons += 1;
          }
        }
      }
      expect(comparisons).toBe(288);
      const completed = MigrationSession.make({
        id: "failure",
        options: { url: "https://fixture.invalid", type: "video", customDownloadPath: "/clips" },
        item: {
          id: "failure",
          url: "unused",
          type: "video",
          status: "completed",
          createdAt: 1,
          savedFileName: "clip.mp4",
        },
      });
      failJoin = true;
      const basePathFailure = yield* Effect.try({
        try: () => base.exports.sessionItemToTask(completed, 999),
        catch: (error) => carry("migration.path", error),
      }).pipe(Effect.flip);
      const candidatePathFailure = yield* Effect.try({
        try: () => sessionItemToTask(completed, 999, paths),
        catch: (error) => carry("migration.path", error),
      }).pipe(Effect.flip);
      expect(basePathFailure.original).toBe(original);
      expect(candidatePathFailure.original).toBe(basePathFailure.original);
      failJoin = false;
      const task = sessionItemToTask(completed, 999, paths);
      expect(bindMigrationTask(task, base.exports.stringify)).toEqual(base.exports.bindTask(task));
      expect(bindMigrationTask(base.exports.stringify)(task)).toEqual(base.exports.bindTask(task));
      task.input.options = {
        toJSON: () => {
          throw original;
        },
      };
      const baseFailure = yield* Effect.try({
        try: () => base.exports.bindTask(task),
        catch: (error) => carry("migration.stringify", error),
      }).pipe(Effect.flip);
      const candidateFailure = yield* Effect.try({
        try: () => bindMigrationTask(task, base.exports.stringify),
        catch: (error) => carry("migration.stringify", error),
      }).pipe(Effect.flip);
      expect(baseFailure.original).toBe(original);
      expect(candidateFailure.original).toBe(baseFailure.original);
    })
  );
});
