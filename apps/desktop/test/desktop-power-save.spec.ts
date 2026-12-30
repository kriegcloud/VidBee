import { strict as assert } from "node:assert";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { expect, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as HashSet from "effect/HashSet";
import * as Layer from "effect/Layer";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import * as Tracer from "effect/Tracer";
import { layer } from "../src/main/lib/DesktopPowerSave.layer.js";
import { DesktopPowerSave } from "../src/main/lib/DesktopPowerSave.service.js";
import {
  LOCAL_AUDIO_EXTENSIONS,
  LOCAL_VIDEO_EXTENSIONS,
  localMediaKind,
  MediaFileDialogFilter,
  mediaFileDialogFilters,
} from "../src/main/lib/LocalMediaDialog.model.js";
import { MainFailure } from "../src/main/lib/MainFailure.errors.js";
import type { TransitionEvent } from "@vidbee/task-queue/Events.model";
import type { Task, TaskKind, TaskStatus } from "@vidbee/task-queue/Task.model";
import type { TaskQueueShape } from "@vidbee/task-queue/TaskQueue.service";

const repoRoot = new URL("../../..", import.meta.url).pathname;

const task = (id: string, status: TaskStatus, kind: TaskKind = "video"): Task => ({
  id,
  kind,
  parentId: null,
  input: { url: "file:///fixture", kind },
  priority: 10,
  groupKey: "fixture",
  status,
  prevStatus: null,
  statusReason: null,
  enteredStatusAt: 0,
  attempt: 0,
  maxAttempts: 1,
  nextRetryAt: null,
  progress: {
    percent: null,
    bytesDownloaded: null,
    bytesTotal: null,
    speedBps: null,
    etaMs: null,
    ticks: 0,
  },
  output: null,
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 0,
  updatedAt: 0,
});

interface Page {
  readonly cursor: string | null;
  readonly nextCursor: string | null;
  readonly tasks: ReadonlyArray<Task>;
}

const harness = (pages: ReadonlyArray<Page>) => {
  const trace: Array<string> = [];
  const methods: Array<string> = [];
  let listener: ((event: TransitionEvent) => void) | undefined;
  let unsubscribes = 0;
  const die = (name: string): Effect.Effect<never> =>
    Effect.suspend(() => {
      methods.push(name);
      return Effect.die(name);
    });
  const isTransitionListener = (value: unknown): value is (event: TransitionEvent) => void =>
    typeof value === "function";
  const keepTransition = (type: string, registered: unknown): void => {
    if (type === "transition" && isTransitionListener(registered)) listener = registered;
  };
  const subscribe: TaskQueueShape["on"] = (type, registered) => {
    trace.push(`on:${type}`);
    keepTransition(type, registered);
    return Effect.sync(() => () => {
      unsubscribes += 1;
      trace.push("unsubscribe");
    });
  };
  const queue: TaskQueueShape = {
    add: () => die("add"),
    cancel: () => die("cancel"),
    findDuplicateDownload: () => die("findDuplicateDownload"),
    get: () => die("get"),
    getRecentAttempts: () => die("getRecentAttempts"),
    getTaskLog: () => die("getTaskLog"),
    hasTask: () => die("hasTask"),
    importCompleted: () => die("importCompleted"),
    on: subscribe,
    list: (options) => {
      trace.push(`list:${options?.cursor ?? "null"}:${options?.limit}`);
      const found = A.findFirst(pages, (item) => item.cursor === (options?.cursor ?? null));
      return Effect.sync(() => ({
        tasks: Option.isNone(found) ? [] : [...found.value.tasks],
        nextCursor: Option.isNone(found) ? null : (found.value.nextCursor ?? null),
      }));
    },
    pause: () => die("pause"),
    reconcileQueue: die("reconcileQueue"),
    relocateFileReferences: () => die("relocateFileReferences"),
    removeFromHistory: () => die("removeFromHistory"),
    rename: () => die("rename"),
    resume: () => die("resume"),
    retryManual: () => die("retryManual"),
    setMaxConcurrency: () => die("setMaxConcurrency"),
    setMaxConcurrentDownloads: () => die("setMaxConcurrentDownloads"),
    setMaxPerGroup: () => die("setMaxPerGroup"),
    start: die("start"),
    stats: die("stats"),
    stop: die("stop"),
    subscribe: () => die("subscribe"),
  };
  let current: number | null = null;
  const blocker = {
    isStarted: (id: number) => Effect.sync(() => id === current),
    start: (type: "prevent-app-suspension") =>
      Effect.sync(() => {
        if (type.length === 0) return 0;
        trace.push("start");
        current = (current ?? 10) + 1;
        return current;
      }),
    stop: (id: number) =>
      Effect.sync(() => {
        trace.push("stop");
        if (id === current) current = null;
        return true;
      }),
  };
  return {
    queue,
    blocker,
    trace,
    methods,
    emit: (taskId: string, to: TaskStatus) => {
      assert.ok(listener);
      listener({ type: "transition", taskId, from: null, to, reason: null, attempt: 0, at: 0 });
    },
    unsubscribes: () => unsubscribes,
  };
};

const withGuard = <A, E>(body: (guard: DesktopPowerSave["Service"]) => Effect.Effect<A, E>) =>
  Effect.flatMap(DesktopPowerSave, body);

it.layer(layer)((test) => {
  test.effect("readActive scans every page and ignores inactive statuses and kinds", () =>
    withGuard((guard) =>
      Effect.gen(function* () {
        const host = harness([
          { cursor: null, tasks: [task("paused", "paused", "conversion")], nextCursor: "next" },
          {
            cursor: "next",
            tasks: [task("running", "running", "transcription"), task("running", "queued", "model-download")],
            nextCursor: "last",
          },
          { cursor: "last", tasks: [task("processing", "processing", "model-download")], nextCursor: null },
        ]);
        const active = yield* guard.readActive(host.queue);
        expect(host.trace).toEqual(["list:null:200", "list:next:200", "list:last:200"]);
        expect(host.methods).toEqual([]);
        expect(HashSet.size(active)).toBe(2);
        expect(HashSet.has(active, "running")).toBe(true);
        expect(HashSet.has(active, "processing")).toBe(true);
        expect(HashSet.has(active, "paused")).toBe(false);
      })
    )
  );

  test.effect("startGuard subscribes after the scan and matches blocker counts", () =>
    withGuard((guard) =>
      Effect.gen(function* () {
        const host = harness([
          { cursor: null, tasks: [task("running", "paused", "conversion")], nextCursor: "next" },
          { cursor: "next", tasks: [task("processing", "queued", "model-download")], nextCursor: null },
        ]);
        const stop = yield* guard.startGuard(host.queue, host.blocker);
        expect(host.trace).toEqual(["list:null:200", "list:next:200", "on:transition"]);
        host.emit("a", "running");
        host.emit("a", "running");
        host.emit("running", "completed");
        host.emit("processing", "cancelled");
        host.emit("a", "processing");
        host.emit("a", "paused");
        host.emit("b", "running");
        stop();
        stop();
        expect(host.trace).toEqual([
          "list:null:200",
          "list:next:200",
          "on:transition",
          "start",
          "stop",
          "start",
          "unsubscribe",
          "stop",
          "unsubscribe",
        ]);
        expect(host.methods).toEqual([]);
        expect(host.unsubscribes()).toBe(2);
      })
    )
  );

  test.effect("an already active scan starts once, and cleanup unsubscribes after the last stop", () =>
    withGuard((guard) =>
      Effect.gen(function* () {
        const host = harness([
          { cursor: null, tasks: [task("running", "running", "video")], nextCursor: "next" },
          { cursor: "next", tasks: [task("processing", "processing", "audio")], nextCursor: null },
        ]);
        const stop = yield* guard.startGuard(host.queue, host.blocker);
        expect(host.trace).toEqual(["list:null:200", "list:next:200", "on:transition", "start"]);
        host.emit("running", "completed");
        expect(host.trace).toEqual(["list:null:200", "list:next:200", "on:transition", "start"]);
        host.emit("processing", "cancelled");
        expect(host.trace).toEqual(["list:null:200", "list:next:200", "on:transition", "start", "stop"]);
        stop();
        expect(host.trace).toEqual(["list:null:200", "list:next:200", "on:transition", "start", "stop", "unsubscribe"]);
      })
    )
  );

  test.effect("a later blocker failure throws and the next active transition starts again", () =>
    withGuard((guard) =>
      Effect.gen(function* () {
        const failure = MainFailure.make({
          operation: "power-save.start",
          legacyMessage: "busy",
          original: Object.assign(new Error("busy"), { code: "EBUSY" }),
        });
        const host = harness([{ cursor: null, tasks: [], nextCursor: null }]);
        let failNext = true;
        let activeId: number | null = null;
        const blocker = {
          isStarted: (id: number) => Effect.sync(() => id === activeId),
          start: (type: "prevent-app-suspension") =>
            Effect.suspend(() =>
              failNext
                ? Effect.fail(failure)
                : Effect.sync(() => {
                    if (type.length === 0) return 0;
                    host.trace.push("start");
                    activeId = 11;
                    return activeId;
                  })
            ),
          stop: (id: number) =>
            Effect.sync(() => {
              host.trace.push("stop");
              if (id === activeId) activeId = null;
              return true;
            }),
        };
        const stop = yield* guard.startGuard(host.queue, blocker);
        expect(() => host.emit("a", "running")).toThrow(failure);
        failNext = false;
        host.emit("a", "running");
        expect(host.trace).toEqual(["list:null:200", "on:transition", "start"]);
        stop();
        expect(host.trace.slice(-2)).toEqual(["unsubscribe", "stop"]);
      })
    )
  );

  test.effect("an initial blocker failure keeps the subscription and returns no cleanup", () =>
    withGuard((guard) =>
      Effect.gen(function* () {
        const failure = MainFailure.make({
          operation: "power-save.start",
          legacyMessage: "busy",
          original: new Error("busy"),
        });
        const host = harness([{ cursor: null, tasks: [task("running", "running")], nextCursor: null }]);
        const exit = yield* Effect.exit(
          guard.startGuard(host.queue, {
            isStarted: () => Effect.succeed(false),
            start: () => Effect.fail(failure),
            stop: () =>
              Effect.sync(() => {
                host.trace.push("stop");
                return true;
              }),
          })
        );
        expect(exit._tag).toBe("Failure");
        expect(host.trace).toEqual(["list:null:200", "on:transition"]);
        expect(host.unsubscribes()).toBe(0);
      })
    )
  );

  test.effect("power-save spans use the guard names", () =>
    Effect.gen(function* () {
      const names: Array<string> = [];
      const tracer = Tracer.make({
        span(options) {
          names.push(options.name);
          return new Tracer.NativeSpan(options);
        },
      });
      const host = harness([{ cursor: null, tasks: [], nextCursor: null }]);
      yield* withGuard((guard) => guard.readActive(host.queue)).pipe(Effect.provideService(Tracer.Tracer, tracer));
      expect(names).toContain("DesktopPowerSave.readActive");
    })
  );

  test.effect("dialog filters and extension classification stay on today's values", () =>
    Effect.sync(() => {
      const filters = mediaFileDialogFilters();
      expect(A.map(filters, (filter) => [filter.name, filter.extensions])).toEqual([
        ["Audio and Video", [...LOCAL_AUDIO_EXTENSIONS, ...LOCAL_VIDEO_EXTENSIONS]],
        ["Audio", [...LOCAL_AUDIO_EXTENSIONS]],
        ["Video", [...LOCAL_VIDEO_EXTENSIONS]],
        ["All Files", ["*"]],
      ]);
      expect(A.every(filters, (filter) => S.is(MediaFileDialogFilter)(filter))).toBe(true);
      const again = mediaFileDialogFilters();
      expect(again[0]).not.toBe(filters[0]);
      const audio = filters[1];
      assert.ok(audio);
      audio.extensions.push("zzz");
      expect(again[1]?.extensions).not.toContain("zzz");
      expect(LOCAL_AUDIO_EXTENSIONS).not.toContain("zzz");
      const sentinels = ["sentinel-combined", "sentinel-audio", "sentinel-video", "sentinel-all"] as const;
      expect(filters[2]?.name).toBe("Video");
      for (const [index, filter] of filters.entries()) {
        const sentinel = sentinels[index];
        assert.ok(filter);
        assert.ok(sentinel);
        filter.extensions.push(sentinel);
        expect(again[index]?.extensions).not.toContain(sentinel);
      }
      expect(LOCAL_AUDIO_EXTENSIONS).not.toContain("sentinel-audio");
      expect(LOCAL_VIDEO_EXTENSIONS).not.toContain("sentinel-video");
      expect(
        A.map(["a.MP4", "a.mp3", ".mp4", "a.", "no", "a.jpeg", "a.mkv", "dir/a.wav"], (path) => [
          path,
          localMediaKind(path),
        ])
      ).toEqual([
        ["a.MP4", "video"],
        ["a.mp3", "audio"],
        [".mp4", null],
        ["a.", null],
        ["no", null],
        ["a.jpeg", null],
        ["a.mkv", "video"],
        ["dir/a.wav", "audio"],
      ]);
    })
  );
});

const forbidden = (file: string): boolean =>
  Str.endsWith("/import-local-media.ts")(file) ||
  Str.endsWith("/task-queue-host.ts")(file) ||
  Str.endsWith("/transcript-host.ts")(file) ||
  Str.endsWith("/download-facade.ts")(file) ||
  Str.endsWith("/download-service.ts")(file) ||
  Str.endsWith("/TaskQueue.layer.ts")(file) ||
  Str.includes("/packages/transcription/")(file) ||
  Str.includes("/packages/transcription-legacy/")(file);

const PackageManifest = S.Struct({
  exports: S.optional(S.Record(S.String, S.Unknown)),
});

const exportTarget = (exported: unknown): string | undefined => {
  if (typeof exported === "string") return exported;
  if (exported === null || typeof exported !== "object") return undefined;
  if ("import" in exported && typeof exported.import === "string") return exported.import;
  if ("default" in exported && typeof exported.default === "string") return exported.default;
  return undefined;
};

const resolveSpecifier = Effect.fnUntraced(function* (from: string, specifier: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (
    Str.startsWith("effect/")(specifier) ||
    Str.startsWith("@effect/")(specifier) ||
    Str.startsWith("node:")(specifier)
  ) {
    return Option.none();
  }
  if (Str.startsWith(".")(specifier)) {
    const target = path.resolve(path.dirname(from), specifier);
    for (const candidate of [target, Str.replace(/\.js$/, ".ts")(target), Str.replace(/\.js$/, ".tsx")(target)]) {
      if (yield* fs.exists(candidate)) return Option.some(candidate);
    }
    return yield* Effect.die(`unresolved relative specifier ${specifier} from ${from}`);
  }
  if (!Str.startsWith("@vidbee/")(specifier)) return Option.none();
  const body = Str.slice("@vidbee/".length)(specifier);
  const slash = Str.indexOf("/")(body);
  const name = Option.match(slash, {
    onNone: () => body,
    onSome: (index) => Str.slice(0, index)(body),
  });
  const sub = Option.match(slash, {
    onNone: () => ".",
    onSome: (index) => `./${Str.slice(index + 1)(body)}`,
  });
  const manifestPath = path.resolve(path.resolve(repoRoot, "packages", name), "package.json");
  if (!(yield* fs.exists(manifestPath))) return Option.none();
  const raw = yield* fs.readFileString(manifestPath);
  const manifest = yield* S.decodeEffect(S.fromJsonString(PackageManifest))(raw);
  const target = exportTarget(manifest.exports?.[sub]);
  if (target === undefined) return Option.none();
  return Option.some(path.resolve(path.dirname(manifestPath), target));
});

const reachable = Effect.fnUntraced(function* (roots: ReadonlyArray<string>) {
  const fs = yield* FileSystem.FileSystem;
  const seen = MutableHashSet.empty<string>();
  const files: Array<string> = [];
  const pending = [...roots];
  let index = 0;
  while (index < pending.length) {
    const file = pending[index];
    index += 1;
    if (file === undefined || MutableHashSet.has(seen, file) || !(yield* fs.exists(file))) continue;
    MutableHashSet.add(seen, file);
    files.push(file);
    const source = yield* fs.readFileString(file);
    const specifiers: Array<string> = [];
    const collect = (pattern: RegExp): void => {
      for (const match of Str.matchAll(pattern)(source)) {
        const specifier = match[1];
        if (specifier !== undefined) specifiers.push(specifier);
      }
    };
    collect(/from\s+["']([^"']+)["']/g);
    collect(/import\s*\(\s*["']([^"']+)["']\s*\)/g);
    for (const specifier of specifiers) {
      const next = yield* resolveSpecifier(file, specifier);
      if (Option.isSome(next)) pending.push(next.value);
    }
  }
  return files;
});

it.layer(Layer.mergeAll(NodeFileSystem.layer, Path.layer))((test) => {
  test.effect("the strict dialog and power-save graph excludes import, transcript and queue orchestrators", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const roots = A.map(
        [
          "apps/desktop/src/main/lib/LocalMediaDialog.model.ts",
          "apps/desktop/src/main/lib/DesktopPowerSave.layer.ts",
          "apps/desktop/src/main/lib/DesktopPowerSave.entry.ts",
        ],
        (file) => path.resolve(repoRoot, file)
      );
      const files = yield* reachable(roots);
      const graph = A.map(files, (file) => path.relative(repoRoot, file));
      expect(A.filter(graph, (file) => forbidden(`/${file}`))).toEqual([]);
      expect(graph).toContain("apps/desktop/src/main/lib/LocalMediaDialog.model.ts");
      expect(graph).toContain("apps/desktop/src/main/lib/DesktopPowerSave.layer.ts");
      expect(graph).toContain("packages/task-queue/src/process/Watchdog.service.ts");
      expect(graph).toContain("packages/task-queue/src/QueueTimers.service.ts");
    })
  );

  test.effect("a relative specifier that does not resolve fails the graph walk", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const from = path.resolve(repoRoot, "apps/desktop/src/main/lib/LocalMediaDialog.model.ts");
      const exit = yield* Effect.exit(resolveSpecifier(from, "./missing-power-save-module.js"));
      if (Exit.isSuccess(exit)) return yield* Effect.die("relative specifier resolved");
      expect(Cause.squash(exit.cause)).toBe(
        `unresolved relative specifier ./missing-power-save-module.js from ${from}`
      );
    })
  );
});
