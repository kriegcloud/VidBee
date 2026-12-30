import vm from "node:vm";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as Social from "@vidbee/downloader-core/social-media";
import { EMPTY_PROGRESS } from "@vidbee/task-queue/types";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as O from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcTest from "effect/rpc/RpcTest";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { transformSync } from "esbuild";
import { expectTypeOf } from "vitest";
import { makeSubscriptions } from "../src/main/ipc/DocumentSubscriptions.service.js";
import { limits, makeAdmission } from "../src/main/ipc/ElectronRpcAdmission.service.js";
import { historyRpcLayer, makeHistoryRpcHandlers } from "../src/main/ipc/HistoryRpc.layer.js";
import { downloadProjectionLayer } from "../src/main/lib/DownloadProjection.layer.js";
import { historyLayer } from "../src/main/lib/History.layer.js";
import { History } from "../src/main/lib/History.service.js";
import { MainFailure } from "../src/main/lib/MainFailure.errors.js";
import { carry, unwrapLegacy } from "../src/main/lib/MediaFiles.driver.js";
import { readSocialManifest } from "../src/main/lib/SocialManifest.driver.js";
import { makeSocialMediaSelection } from "../src/main/lib/SocialMediaSelection.model.js";
import { sourceFilesLayer } from "../src/main/lib/SourceFiles.layer.js";
import { SourceFiles } from "../src/main/lib/SourceFiles.service.js";
import { makeOperations } from "../src/main/runtime/ApplicationOperations.layer.js";
import { DownloadHistoryItem, DownloadHistoryItemInput } from "../src/shared/Downloads.model.js";
import { HistoryRpcs } from "../src/shared/History.rpc.js";
import { runtime } from "./TransportRuntime.entry.js";
import type { AttemptSummary, Task } from "@vidbee/task-queue/Task.model";
import type { ProjectionHost } from "../src/main/lib/DownloadProjection.program.js";
import type { DeliveryError } from "../src/renderer/src/transport/DocumentDelivery.errors.js";
import type { Token } from "../src/renderer/src/transport/DocumentDelivery.model.js";
import type { DownloadsFailure } from "../src/shared/Downloads.model.js";

it("requires the full native add-history write payload", () => {
  expectTypeOf<DownloadHistoryItemInput["brand"]>().toEqualTypeOf<DownloadHistoryItem["brand"]>();
  expectTypeOf<Context.Service.Shape<typeof History>["addHistoryItem"]>()
    .parameter(0)
    .toEqualTypeOf<DownloadHistoryItemInput>();
});

const identity = { document: "history-document", client: "history-client", generation: 1, epoch: "epoch" };
const task = (id: string): Task => ({
  id,
  kind: "video",
  parentId: null,
  input: { kind: "video", url: `https://example.org/${id}`, playlistId: "playlist" },
  priority: 0,
  groupKey: "example.org",
  status: "completed",
  prevStatus: null,
  statusReason: null,
  enteredStatusAt: 1,
  attempt: 0,
  maxAttempts: 0,
  nextRetryAt: null,
  progress: { ...EMPTY_PROGRESS },
  output: null,
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 1,
  updatedAt: 2,
});

const setup = Effect.fn("HistoryRpcTest.setup")(function* (
  appBytes = limits.appBytes,
  social: ProjectionHost["social"] = () => Effect.succeed(null)
) {
  const pathContext = yield* Layer.build(Path.layer);
  const paths = Context.get(pathContext, Path.Path);
  const trace: unknown[] = [];
  const subscriptions = makeSubscriptions({ identity, onTerminal: () => {} });
  const admission = makeAdmission({ ...limits, appBytes });
  yield* admission.connect(identity.document, "history-window");
  const operations = yield* makeOperations(admission.operationAccount);
  let rows = [task("first"), task("second")];
  let logText = "persisted";
  let recentAttempts: Effect.Effect<ReadonlyArray<AttemptSummary>, MainFailure> = Effect.succeed([]);
  let failId = "";
  let hold: Effect.Effect<void> = Effect.void;
  let entered: Effect.Effect<void> = Effect.void;
  let publishDownloads = (_value: string): void => {};
  let publishTranscript = (_value: string): void => {};
  const original = new Error("remove failed");
  const carried = MainFailure.make({ operation: "history.remove", legacyMessage: original.message, original });
  const native = historyLayer({
    queue: Effect.sync(() => {
      trace.push("queue");
      return {
        get: (id: string) =>
          Effect.sync(() => {
            trace.push(["get", id]);
            return O.getOrUndefined(A.findFirst(rows, (row) => row.id === id));
          }),
        getRecentAttempts: (id: string, limit: number) => {
          trace.push(["attempts", id, limit]);
          return recentAttempts;
        },
        getTaskLog: (id: string) =>
          Effect.sync(() => {
            trace.push(["log", id]);
            return logText;
          }),
        list: (query: unknown) =>
          Effect.sync(() => {
            trace.push(["list", query]);
            return { tasks: rows, nextCursor: null };
          }),
        removeFromHistory: Effect.fn("HistoryRpcTest.remove")(function* (id: string) {
          trace.push(["remove", id]);
          yield* entered;
          yield* hold;
          if (id === failId) return yield* carried;
          rows = A.filter(rows, (row) => row.id !== id);
          publishDownloads(id);
        }),
      };
    }),
    deleteLegacyRows: (ids) =>
      Effect.sync(() => {
        trace.push(["sql", ids]);
      }),
    deleteTranscripts: (id) =>
      Effect.sync(() => {
        trace.push(["transcript", id]);
        publishTranscript(id);
      }),
    warn: (message, metadata) =>
      Effect.sync(() => {
        trace.push(["warn", message, metadata]);
      }),
  }).pipe(Layer.provide(downloadProjectionLayer({ basename: paths.basename, social })));
  const nativeContext = yield* Layer.build(native);
  const history = Context.get(nativeContext, History);
  const owner = { subscriptions, operations, originAccount: "history-window" };
  const handlers = yield* makeHistoryRpcHandlers(owner).pipe(Effect.provideService(History, history));
  const register = Effect.fn("HistoryRpcTest.register")(function* () {
    const downloads = yield* subscriptions.acquire<string>(
      "downloads",
      (publish) => {
        publishDownloads = publish;
      },
      (value) => ({ value, bytes: 8 })
    );
    const transcript = yield* subscriptions.acquire<string>(
      "transcript",
      (publish) => {
        publishTranscript = publish;
      },
      (value) => ({ value, bytes: 8 })
    );
    return { downloads, transcript };
  });
  return {
    trace,
    subscriptions,
    operations,
    admission,
    owner,
    history,
    handlers,
    register,
    original,
    setLog: (value: string) => {
      logText = value;
    },
    setAttempts: (value: typeof recentAttempts) => {
      recentAttempts = value;
    },
    carried,
    fail: (id: string) => {
      failId = id;
    },
    pause: (wait: Effect.Effect<void>, start: Effect.Effect<void>) => {
      hold = wait;
      entered = start;
    },
    rows: () => rows,
    setRows: (value: Task[]) => {
      rows = value;
    },
  };
});

const warnedErrors = (trace: ReadonlyArray<unknown>): ReadonlyArray<unknown> =>
  A.flatMap(trace, (entry) => (A.isArray(entry) && entry[0] === "warn" ? [entry[2]] : []));
const closed = (exit: Exit.Exit<unknown, unknown>) => {
  expect(Exit.isFailure(exit)).toBe(true);
  if (Exit.isFailure(exit)) expect(Cause.squash(exit.cause)).toMatchObject({ reason: "RegistrationClosed" });
};

it.effect(
  "history snapshot rejects wrong-family, foreign, stale, replaced, closed and installing tokens with zero native prefix",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const test = yield* setup();
        const managed = yield* runtime;
        const { downloads, transcript } = yield* test.register();
        for (const token of [
          transcript.token,
          { ...downloads.token, client: "foreign" },
          { ...downloads.token, document: "foreign" },
          { ...downloads.token, generation: 0 },
          { ...downloads.token, serial: 0 },
        ]) {
          const rejected = yield* Effect.exit(test.handlers["History.GetHistory"]({ token }));
          closed(rejected);
        }
        expect(test.trace).toEqual([]);
        let during: Exit.Exit<unknown, unknown> = Exit.die("installer did not invoke the handler");
        const replacement = yield* test.subscriptions.acquire<string>(
          "downloads",
          () => {
            const token: Token = { ...downloads.token, serial: downloads.token.serial + 2 };
            during = managed.runSync(Effect.exit(test.handlers["History.GetHistory"]({ token })));
          },
          (value) => ({ value, bytes: 8 })
        );
        closed(during);
        const replaced = yield* Effect.exit(test.handlers["History.GetHistory"]({ token: downloads.token }));
        closed(replaced);
        expect(test.trace).toEqual([]);
        const valid = yield* test.handlers["History.GetHistory"]({ token: replacement.token });
        expect(valid.exit._tag).toBe("Success");
        expect(valid.cuts).toEqual([]);
        expect(test.trace.length).toBeGreaterThan(0);
        test.trace.length = 0;
        yield* replacement.close;
        const departed = yield* Effect.exit(test.handlers["History.GetHistory"]({ token: replacement.token }));
        closed(departed);
        expect(test.trace).toEqual([]);
        yield* test.operations.drain;
        expect(test.admission.stats().appNative).toBe(0);
      })
    )
);

it.effect("actual History removals capture ordered D/T committed prefixes on both success and original failure", () =>
  Effect.scoped(
    Effect.gen(function* () {
      for (const failing of [false, true]) {
        const test = yield* setup();
        const { downloads, transcript } = yield* test.register();
        if (failing) test.fail("second");
        const reply = yield* test.handlers["History.RemoveHistoryItems"]({ ids: [" first ", "first", "second"] });
        expect(reply.cuts).toEqual([
          { token: downloads.token, epoch: identity.epoch, through: failing ? 1 : 2 },
          { token: transcript.token, epoch: identity.epoch, through: failing ? 1 : 2 },
        ]);
        if (failing)
          expect(reply.exit).toMatchObject({
            _tag: "Failure",
            error: { operation: "history.remove", message: test.original.message, kind: "persistence" },
          });
        else expect(reply.exit).toEqual({ _tag: "Success", value: 2 });
        expect(A.map(test.rows(), (row) => row.id)).toEqual(failing ? ["second"] : []);
        expect(test.trace).toEqual([
          ["sql", ["first", "second"]],
          "queue",
          ["get", "first"],
          ["remove", "first"],
          ["transcript", "first"],
          "queue",
          ["get", "second"],
          ["remove", "second"],
          ...(failing ? [] : [["transcript", "second"]]),
        ]);
        yield* test.operations.drain;
        expect(test.admission.stats().appNative).toBe(0);
      }
    })
  )
);

it.effect("accepted removal outlives request interruption and remains charged until the native provider settles", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const test = yield* setup();
      yield* test.register();
      const entered = yield* Deferred.make<void>();
      const resume = yield* Deferred.make<void>();
      test.pause(Deferred.await(resume), Deferred.succeed(entered, undefined));
      const request = yield* Effect.forkChild(test.handlers["History.RemoveHistoryItem"]({ id: "first" }));
      yield* Deferred.await(entered);
      expect(test.admission.stats().appNative).toBe(1);
      yield* Fiber.interrupt(request);
      expect(test.rows().length).toBe(2);
      expect(test.admission.stats().appNative).toBe(1);
      yield* Deferred.succeed(resume, undefined);
      yield* test.operations.drain;
      expect(A.map(test.rows(), (row) => row.id)).toEqual(["second"]);
      expect(test.admission.stats().appNative).toBe(0);
    })
  )
);

it.effect(
  "binds the frozen RPC group to the actual native History Layer with empty dependencies for reads and no-op add",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const test = yield* setup();
        const { downloads } = yield* test.register();
        const handlersContext = yield* Layer.build(
          historyRpcLayer(test.owner).pipe(Layer.provide(Layer.succeed(History)(test.history)))
        );
        const client = yield* RpcTest.makeClient(HistoryRpcs).pipe(Effect.provideContext(handlersContext));
        const list = yield* client["History.GetHistory"]({ token: downloads.token });
        expect(list.cuts).toEqual([]);
        if (list.exit._tag !== "Success") return yield* Effect.die("history read failed");
        expect(A.map(list.exit.value, (item) => item.id)).toEqual(["first", "second"]);
        const item = list.exit.value[0];
        if (!S.is(DownloadHistoryItemInput)(item)) return yield* Effect.die("invalid add-history fixture");
        expect((yield* client["History.AddHistoryItem"]({ item })).exit).toEqual({ _tag: "Success", value: undefined });
        expect((yield* client["History.GetHistoryById"]({ id: "first" })).cuts).toEqual([]);
        const count = yield* client["History.GetHistoryCount"]();
        expect(count.cuts).toEqual([]);
        expect(count.exit).toEqual({
          _tag: "Success",
          value: { active: 0, completed: 2, error: 0, cancelled: 0, total: 2 },
        });
        expect((yield* client["History.RemoveHistoryByPlaylistId"]({ playlistId: "playlist" })).exit).toEqual({
          _tag: "Success",
          value: 2,
        });
        expect((yield* client["History.ClearHistory"]()).exit).toEqual({ _tag: "Success", value: undefined });
        expect((yield* client["History.RemoveHistoryItem"]({ id: "missing" })).exit).toEqual({
          _tag: "Success",
          value: false,
        });
        yield* test.operations.drain;
      })
    )
);

it.effect("mutation dependencies bind before work and do not acquire a registration installed after acceptance", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const test = yield* setup();
      const entered = yield* Deferred.make<void>();
      const resume = yield* Deferred.make<void>();
      test.pause(Deferred.await(resume), Deferred.succeed(entered, undefined));
      const request = yield* Effect.forkChild(test.handlers["History.RemoveHistoryItem"]({ id: "first" }));
      yield* Deferred.await(entered);
      yield* test.register();
      yield* Deferred.succeed(resume, undefined);
      const reply = yield* Fiber.join(request);
      expect(reply.exit).toEqual({ _tag: "Success", value: true });
      expect(reply.cuts).toEqual([]);
      yield* test.operations.drain;
    })
  )
);

it.effect(
  "a bound registration closure fails completion after the committed prefix rather than rebinding a replacement",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const test = yield* setup();
        const { downloads } = yield* test.register();
        const entered = yield* Deferred.make<void>();
        const resume = yield* Deferred.make<void>();
        test.pause(Deferred.await(resume), Deferred.succeed(entered, undefined));
        const request = yield* test.handlers["History.RemoveHistoryItem"]({ id: "first" }).pipe(
          Effect.exit,
          Effect.forkChild
        );
        yield* Deferred.await(entered);
        yield* downloads.close;
        yield* test.register();
        yield* Deferred.succeed(resume, undefined);
        const result = yield* Fiber.join(request);
        closed(result);
        expect(A.map(test.rows(), (row) => row.id)).toEqual(["second"]);
        yield* test.operations.drain;
        expect(test.admission.stats().appNative).toBe(0);
      })
    )
);

it.effect(
  "installing optional mutation dependencies and closed application admission reject before SQL or queue prefixes",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const test = yield* setup();
        const managed = yield* runtime;
        let during: Exit.Exit<unknown, unknown> = Exit.die("installer did not run");
        yield* test.subscriptions.acquire<string>(
          "transcript",
          () => {
            during = managed.runSync(Effect.exit(test.handlers["History.RemoveHistoryItem"]({ id: "first" })));
          },
          (value) => ({ value, bytes: 8 })
        );
        closed(during);
        expect(test.trace).toEqual([]);
        yield* test.operations.closeAdmission;
        const denied = yield* Effect.exit(test.handlers["History.ClearHistory"]());
        expect(Exit.isFailure(denied)).toBe(true);
        if (Exit.isFailure(denied)) expect(Cause.squash(denied.cause)).toMatchObject({ reason: "OperationCapacity" });
        expect(test.trace).toEqual([]);
        expect(test.admission.stats().appNative).toBe(0);
      })
    )
);

it.effect(
  "closed transcript dependency fails a partial application's failure completion without losing native release",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const test = yield* setup();
        const { transcript } = yield* test.register();
        const entered = yield* Deferred.make<void>();
        const resume = yield* Deferred.make<void>();
        test.fail("first");
        test.pause(Deferred.await(resume), Deferred.succeed(entered, undefined));
        const request = yield* test.handlers["History.RemoveHistoryItem"]({ id: "first" }).pipe(
          Effect.exit,
          Effect.forkChild
        );
        yield* Deferred.await(entered);
        yield* transcript.close;
        yield* Deferred.succeed(resume, undefined);
        const rejected = yield* Fiber.join(request);
        closed(rejected);
        expect(A.map(test.rows(), (row) => row.id)).toEqual(["first", "second"]);
        yield* test.operations.drain;
        expect(test.admission.stats().appNative).toBe(0);
      })
    )
);

it.effect(
  "large history details grow the originating account and capacity failure remains a delivery failure with native release",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const test = yield* setup(64 * 1024);
        test.setLog(Str.repeat(128 * 1024)("x"));
        const result = yield* Effect.exit(test.handlers["History.GetHistoryById"]({ id: "first" }));
        expect(Exit.isFailure(result)).toBe(true);
        if (Exit.isFailure(result)) expect(Cause.squash(result.cause)).toMatchObject({ reason: "OperationCapacity" });
        yield* test.operations.drain;
        expect(test.admission.stats().appNative).toBe(0);
        expect(test.admission.stats().appBytes).toBe(0);
      })
    )
);

it.effect(
  "the frozen RPC codecs preserve missing detail and serialize application failure without the original host Error",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const test = yield* setup();
        const detail = HistoryRpcs.requests.get("History.GetHistoryById");
        const removal = HistoryRpcs.requests.get("History.RemoveHistoryItem");
        if (detail === undefined || removal === undefined) return yield* Effect.die("frozen history procedure missing");
        const detailCodec = RpcSerialization.json.codecFor(detail.successSchema);
        const failureCodec = RpcSerialization.json.codecFor(removal.successSchema);
        const missing = yield* test.handlers["History.GetHistoryById"]({ id: "missing" });
        const encodedMissing = yield* S.encodeUnknownEffect(detailCodec)(missing);
        const decodedMissing = yield* S.decodeUnknownEffect(detailCodec)(encodedMissing);
        expect(decodedMissing).toEqual({ exit: { _tag: "Success", value: undefined }, cuts: [] });
        const retained = task("non-finite-url");
        Object.assign(retained.input, { url: Number.NaN });
        test.setRows([retained, ...test.rows()]);
        const nativeDetail = yield* test.handlers["History.GetHistoryById"]({ id: retained.id });
        const encodedDetail = yield* S.encodeUnknownEffect(detailCodec)(nativeDetail);
        const json = S.fromJsonString(S.Unknown);
        const wireDetail = yield* S.encodeEffect(json)(encodedDetail);
        const parsedDetail = yield* S.decodeEffect(json)(wireDetail);
        const decodedDetail = yield* S.decodeUnknownEffect(detailCodec)(parsedDetail);
        expect(decodedDetail).toStrictEqual(nativeDetail);
        const row = decodedDetail.exit._tag === "Success" ? decodedDetail.exit.value : undefined;
        if (!S.is(DownloadHistoryItem)(row)) {
          return yield* Effect.die("retained native history detail missing");
        }
        expect(Reflect.getOwnPropertyDescriptor(row, "url")).toBeDefined();
        expect(row.url).toBeNaN();
        expect(row.title).toBeNaN();
        test.fail("first");
        const native = yield* Effect.result(test.history.removeHistoryItem("first"));
        if (native._tag !== "Failure") return yield* Effect.die("native provider failure was not observed");
        expect(native.failure.original).toBe(test.original);
        const failed = yield* test.handlers["History.RemoveHistoryItem"]({ id: "first" });
        const encodedFailure = yield* S.encodeUnknownEffect(failureCodec)(failed);
        const decodedFailure = yield* S.decodeUnknownEffect(failureCodec)(encodedFailure);
        expect(decodedFailure).toEqual(failed);
        if (failed.exit._tag !== "Failure") return yield* Effect.die("failure completion was not observed");
        expect(Reflect.ownKeys(failed.exit.error)).not.toContain("original");
        yield* test.operations.drain;
      })
    )
);

it.effect(
  "source lookup and History RPC share the social cache and retain an original filesystem failure until the adapter",
  () =>
    Effect.scoped(
      Effect.gen(function* () {
        const io: unknown[] = [];
        const original = Object.assign(new TypeError("manifest access denied"), { code: "EACCES" });
        let failing = true;
        const exists = (path: string) => {
          io.push(["exists", path]);
          if (path === "/manifest" && failing) throw original;
          return true;
        };
        const social = makeSocialMediaSelection({
          exists,
          warn: (message, error) => {
            io.push(["warn", message, error]);
          },
          read: (manifest, prefix) =>
            readSocialManifest(manifest, {
              prefix,
              exists,
              open: (path, options) => {
                io.push(["open", path, options]);
                return {
                  prepare: (sql) => {
                    io.push(["prepare", sql]);
                    return {
                      all: (pattern) => {
                        io.push(["all", pattern]);
                        return [{ id: "twitter:1:1:video", path: "/clip.mp4" }];
                      },
                    };
                  },
                  close: () => {
                    io.push(["close"]);
                  },
                };
              },
            }),
        });
        const test = yield* setup(limits.appBytes, social);
        const row: Task = {
          ...task("social"),
          kind: "social-media",
          input: { kind: "social-media", url: "https://x.com/owner/status/1" },
          output: {
            filePath: "/manifest",
            outputDirectory: "/collection",
            size: 1,
            durationMs: null,
            sha256: null,
            collectionSummary: {
              posts: 1,
              videos: 1,
              images: 0,
              downloaded: 1,
              existing: 0,
              failed: 0,
              totalSize: 1,
              reason: "exhausted",
              manifestPath: "/manifest",
              startedAt: 0,
              finishedAt: 1,
            },
          },
        };
        test.setRows([row]);
        const sourceContext = yield* Layer.build(
          sourceFilesLayer({
            social,
            exists,
            size: () => 1,
            extension: () => ".mp4",
            join: (directory, name) => `${directory}/${name}`,
          })
        );
        const source = Context.get(sourceContext, SourceFiles);
        const { downloads } = yield* test.register();
        for (const action of [Effect.asVoid(source.resolve(row)), Effect.asVoid(test.history.getHistory)]) {
          const exit = yield* Effect.exit(action);
          expect(Exit.isFailure(exit)).toBe(true);
          if (Exit.isFailure(exit)) expect(unwrapLegacy(Cause.squash(exit.cause))).toBe(original);
        }
        const failed = yield* test.handlers["History.GetHistory"]({ token: downloads.token });
        expect(failed).toMatchObject({
          exit: {
            _tag: "Failure",
            error: {
              operation: "manifest.exists",
              message: original.message,
              kind: "persistence",
            },
          },
          cuts: [],
        });
        expect(io).toEqual([
          ["exists", "/manifest"],
          ["exists", "/manifest"],
          ["exists", "/manifest"],
        ]);
        failing = false;
        io.length = 0;
        const selected = yield* source.resolve(row);
        expect(selected).toBe("/clip.mp4");
        const acquired = [...io];
        expect(acquired).toEqual([
          ["exists", "/manifest"],
          ["open", "/manifest", { readonly: true, fileMustExist: true }],
          ["prepare", "SELECT id, path FROM assets WHERE id LIKE ? ESCAPE '\\' ORDER BY id"],
          ["all", "twitter:1:%"],
          ["exists", "/clip.mp4"],
          ["close"],
          ["exists", "/clip.mp4"],
        ]);
        io.length = 0;
        const success = yield* test.handlers["History.GetHistory"]({ token: downloads.token });
        expect(success.exit._tag).toBe("Success");
        if (success.exit._tag === "Success") {
          expect(success.exit.value).toHaveLength(1);
          expect(success.exit.value[0]).toMatchObject({
            id: "social",
            filePath: "/clip.mp4",
            savedFileName: "clip.mp4",
          });
        }
        expect(io).toEqual([]);
        yield* test.operations.drain;
        expect(test.admission.stats().appNative).toBe(0);
        // A fresh task identity receives its own cache entry, even for the same URL.
        const fresh = { ...row, id: "fresh" };
        const selectedFresh = yield* source.resolve(fresh);
        expect(selectedFresh).toBe("/clip.mp4");
        expect(io).toEqual(acquired);
      })
    )
);

it.layer(NodeServices.layer)((it) => {
  it.effect(
    "compares immutable social failures and cache traces through native History and both RPC read adapters",
    Effect.fnUntraced(function* () {
      const source = yield* (yield* ChildProcessSpawner).string(
        ChildProcess.make("git", ["show", "1427e7aa:apps/desktop/src/main/lib/social-media-file.ts"])
      );
      const code = transformSync(source, { loader: "ts", format: "cjs" }).code;
      const original = Object.assign(new Error("manifest read sentinel"), { code: "EIO" });
      const closing = Object.assign(new TypeError("manifest close sentinel"), { code: "ECLOSE" });
      const warning = Object.assign(new Error("warning sink sentinel"), { code: "EWARN" });
      for (const mode of [
        "ok",
        "exists",
        "open",
        "prepare",
        "query",
        "probe",
        "close",
        "query-close",
        "probe-close",
        "warn",
      ]) {
        for (const endpoint of ["native-list", "native-detail", "rpc-list", "rpc-detail"]) {
          yield* Effect.scoped(
            Effect.gen(function* () {
              const io: unknown[] = [];
              const exists = (path: string) => {
                io.push(["exists", path]);
                if (mode === "exists" && path === "/manifest") throw original;
                if ((mode === "probe" || mode === "probe-close") && path === "/clip.mp4") throw original;
                return true;
              };
              const warn = (message: string, error: unknown) => {
                io.push(["warn", message, error]);
                if (mode === "warn") throw warning;
              };
              const open = (path: string, options: { readonly: true; fileMustExist: true }) => {
                io.push(["open", path, options]);
                if (mode === "open") throw original;
                const database = {
                  prepare(sql: string) {
                    expect(this).toBe(database);
                    io.push(["prepare", sql]);
                    if (mode === "prepare") throw original;
                    const statement = {
                      all(pattern: string) {
                        expect(this).toBe(statement);
                        io.push(["all", pattern]);
                        if (mode === "query" || mode === "query-close" || mode === "warn") throw original;
                        return [{ id: "twitter:1:1:video", path: "/clip.mp4" }];
                      },
                    };
                    return statement;
                  },
                  close() {
                    expect(this).toBe(database);
                    io.push(["close"]);
                    if (mode === "close" || mode === "query-close" || mode === "probe-close") throw closing;
                  },
                };
                return database;
              };
              const missing = (): never => {
                throw new Error("Missing immutable social export");
              };
              const base: { exports: { resolveLegacySocialMediaFile: (row: Task) => string | null } } = {
                exports: { resolveLegacySocialMediaFile: missing },
              };
              vm.runInNewContext(code, {
                module: base,
                exports: base.exports,
                require: (id: string) => {
                  if (id === "node:fs") return { existsSync: exists };
                  if (id === "@vidbee/downloader-core/social-media") return Social;
                  if (id === "better-sqlite3")
                    return function Database(path: string, options: { readonly: true; fileMustExist: true }) {
                      return open(path, options);
                    };
                  if (id === "../logging/ElectronLog.driver") return { electronLog: { warn } };
                  throw new Error(`Unexpected immutable dependency: ${id}`);
                },
              });
              const social = makeSocialMediaSelection({
                exists,
                warn,
                read: (manifest, prefix) => readSocialManifest(manifest, { prefix, exists, open }),
              });
              const test = yield* setup(limits.appBytes, social);
              const row: Task = {
                ...task("social"),
                kind: "social-media",
                input: { kind: "social-media", url: "https://x.com/owner/status/1" },
                output: {
                  filePath: "/manifest",
                  size: 1,
                  durationMs: null,
                  sha256: null,
                  collectionSummary: {
                    posts: 1,
                    videos: 1,
                    images: 0,
                    downloaded: 1,
                    existing: 0,
                    failed: 0,
                    totalSize: 1,
                    reason: "exhausted",
                    manifestPath: "/manifest",
                    startedAt: 0,
                  },
                },
              };
              test.setRows([row]);
              const { downloads } = yield* test.register();
              for (let repeat = 0; repeat < 2; repeat += 1) {
                io.length = 0;
                const expected = yield* Effect.result(
                  Effect.try({
                    try: () => base.exports.resolveLegacySocialMediaFile(row),
                    catch: (error) => carry("immutable.social", error),
                  })
                );
                const expectedTrace = [...io];
                io.length = 0;
                const action: Effect.Effect<unknown, MainFailure | DeliveryError | DownloadsFailure> =
                  endpoint === "native-list"
                    ? test.history.getHistory.pipe(Effect.map((items) => items[0]?.filePath ?? null))
                    : endpoint === "native-detail"
                      ? test.history.getHistoryById(row.id).pipe(Effect.map((item) => item?.filePath ?? null))
                      : endpoint === "rpc-list"
                        ? test.handlers["History.GetHistory"]({ token: downloads.token }).pipe(
                            Effect.flatMap((reply) => {
                              expect(reply.cuts).toEqual([]);
                              return reply.exit._tag === "Failure"
                                ? Effect.fail(reply.exit.error)
                                : Effect.succeed(reply.exit.value[0]?.filePath ?? null);
                            })
                          )
                        : test.handlers["History.GetHistoryById"]({ id: row.id }).pipe(
                            Effect.flatMap((reply) => {
                              expect(reply.cuts).toEqual([]);
                              return reply.exit._tag === "Failure"
                                ? Effect.fail(reply.exit.error)
                                : Effect.succeed(reply.exit.value?.filePath ?? null);
                            })
                          );
                const actual = yield* Effect.result(action);
                expect(actual._tag, `${mode}/${endpoint}/${repeat}`).toBe(expected._tag);
                if (expected._tag === "Success") {
                  expect(actual).toEqual(expected);
                } else {
                  if (actual._tag !== "Failure") return yield* Effect.die("connected failure disappeared");
                  if (endpoint === "native-list" || endpoint === "native-detail") {
                    expect(unwrapLegacy(actual.failure)).toBe(expected.failure.original);
                    expect(S.is(MainFailure)(actual.failure)).toBe(true);
                  } else {
                    expect(actual.failure).toMatchObject({
                      message: expected.failure.legacyMessage,
                      kind: "persistence",
                    });
                    expect(Reflect.ownKeys(actual.failure)).not.toContain("original");
                  }
                }
                expect(io, `${mode}/${endpoint}/${repeat}`).toEqual(expectedTrace);
                // Structural equality cannot tell a forwarded error from a clone of it.
                const warned = warnedErrors(io);
                const expectedWarned = warnedErrors(expectedTrace);
                expect(warned.length, `${mode}/${endpoint}/${repeat}`).toBe(expectedWarned.length);
                for (const [index, error] of warned.entries())
                  expect(error, `${mode}/${endpoint}/${repeat}`).toBe(expectedWarned[index]);
                yield* test.operations.drain;
                expect(test.admission.stats().appNative).toBe(0);
                expect(test.admission.stats().appBytes).toBe(0);
              }
            })
          );
        }
      }
    })
  );
});

it.effect("only the detail of a failed download carries bounded attempt data next to its latest log", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const test = yield* setup();
      const attempts = A.makeBy(
        6,
        (index): AttemptSummary => ({
          id: `attempt-${6 - index}`,
          attemptNumber: 6 - index,
          startedAt: 1000 * (6 - index),
          endedAt: index === 5 ? null : 1000 * (6 - index) + 500,
          exitCode: null,
          errorCategory: index === 5 ? null : index === 4 ? "cancelled-by-user" : "network-transient",
        })
      );
      const base = task("broken");
      const failed: Task = {
        ...base,
        status: "failed",
        statusReason: "network-transient",
        attempt: 3,
        maxAttempts: 5,
        input: { ...base.input, options: { onlyFansMediaId: "media-7" } },
        lastError: {
          category: "network-transient",
          exitCode: 1,
          rawMessage: "raw",
          uiMessageKey: "key",
          uiActionHints: [],
          retryable: true,
          suggestedRetryAfterMs: null,
        },
      };
      test.setRows([failed, task("first")]);
      test.setLog("latest stderr tail");
      test.setAttempts(Effect.succeed(attempts));

      const reply = yield* test.handlers["History.GetHistoryById"]({ id: "broken" });
      const schema = HistoryRpcs.requests.get("History.GetHistoryById");
      if (schema === undefined) return yield* Effect.die("frozen history procedure missing");
      const codec = RpcSerialization.json.codecFor(schema.successSchema);
      const wire = yield* S.encodeUnknownEffect(codec)(reply);
      const decoded = yield* S.decodeUnknownEffect(codec)(wire);
      expect(decoded).toStrictEqual(reply);
      expect(test.trace).toContainEqual(["attempts", "broken", 6]);
      expect(reply.exit).toMatchObject({
        _tag: "Success",
        value: {
          attempt: 3,
          maxAttempts: 5,
          attemptId: "attempt-6",
          errorCategory: "network-transient",
          statusReason: "network-transient",
          mediaId: "media-7",
          ytDlpLog: "latest stderr tail",
          previousAttempts: A.join(
            [
              "#5 attempt-5 failed category=network-transient started=1970-01-01T00:00:05.000Z ended=1970-01-01T00:00:05.500Z",
              "#4 attempt-4 failed category=network-transient started=1970-01-01T00:00:04.000Z ended=1970-01-01T00:00:04.500Z",
              "#3 attempt-3 failed category=network-transient started=1970-01-01T00:00:03.000Z ended=1970-01-01T00:00:03.500Z",
              "#2 attempt-2 stopped category=cancelled-by-user started=1970-01-01T00:00:02.000Z ended=1970-01-01T00:00:02.500Z",
              "#1 attempt-1 unfinished started=1970-01-01T00:00:01.000Z",
            ],
            "\n"
          ),
        },
      });

      const added = [
        "attempt",
        "maxAttempts",
        "attemptId",
        "errorCategory",
        "statusReason",
        "mediaId",
        "previousAttempts",
      ];
      const historyRows = yield* test.history.getHistory;
      const listed = A.findFirst(historyRows, (row) => row.id === "broken");
      const completed = yield* test.history.getHistoryById("first");
      for (const key of added) {
        expect(O.getOrThrow(listed)).not.toHaveProperty(key);
        expect(completed).not.toHaveProperty(key);
      }

      test.setAttempts(Effect.fail(test.carried));
      const partial = yield* test.history.getHistoryById("broken");
      expect(partial).toMatchObject({ ytDlpLog: "latest stderr tail", attempt: 3, mediaId: "media-7" });
      expect(partial).not.toHaveProperty("attemptId");
      expect(partial).not.toHaveProperty("previousAttempts");
      expect(warnedErrors(test.trace)).toEqual([{ id: "broken", error: test.original }]);
      yield* test.operations.drain;
    })
  )
);
