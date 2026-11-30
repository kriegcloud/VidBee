import { Buffer } from "node:buffer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, it } from "@effect/vitest";
import { EMPTY_PROGRESS } from "@vidbee/task-queue/types";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { Path } from "effect/Path";
import * as P from "effect/Predicate";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import { observeLegacyOwner } from "../src/main/ipc/LegacyRejectionBoundary.layer.js";
import { DesktopMetadata } from "../src/main/lib/DesktopMetadata.service.js";
import { projectHistory } from "../src/main/lib/DownloadProjection.program.js";
import { layer as downloadsLayer } from "../src/main/lib/Downloads.layer.js";
import { Downloads } from "../src/main/lib/Downloads.service.js";
import { tryLegacyHost } from "../src/main/lib/LegacyRejection.driver.js";
import { layer as metadataProcessLayer } from "../src/main/lib/MetadataProcess.driver.js";
import { MetadataProcess } from "../src/main/lib/MetadataProcess.service.js";
import { MetadataProcessHost } from "../src/main/lib/MetadataProcessHost.service.js";
import { DownloadItem } from "../src/shared/Downloads.model.js";
import { makeLegacyBoundaryOracle, makeProjectionObservationOracle } from "./LegacyBoundaryOracle.driver.js";
import { fromPromise } from "./LegacyRejectionTest.driver.js";
import {
  makeMetadataProcessOracle,
  makePdfOverrideOracle,
  makeProcessFixture,
  makeQueueSupplierOracle,
} from "./RendererI4SupplierOracle.driver.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { LegacyRejectionObservation } from "../src/shared/LegacyRejection.model.js";

const processCases = [
  "split UTF-8",
  "empty output",
  "stderr on failed close",
  "stdout limit",
  "child error",
  "stdout error",
  "stderr error",
  "abort",
  "preaborted",
  "abort during listener registration",
  "callback after close",
  "signaled close",
  "spawn throw",
  "priority throw",
  "stdout listener throw",
  "stderr listener throw",
  "child listener throw",
] as const;

const failingAcquisitions: Partial<Record<(typeof processCases)[number], Parameters<typeof makeProcessFixture>[0]>> = {
  "spawn throw": "spawn",
  "priority throw": "priority",
  "stdout listener throw": "stdout",
  "stderr listener throw": "stderr",
  "child listener throw": "child",
} as const;

const driveProcess = (name: (typeof processCases)[number], fixture: ReturnType<typeof makeProcessFixture>) => {
  if (name === "preaborted" || name === "abort during listener registration" || failingAcquisitions[name] !== undefined)
    return;
  if (name === "child error") fixture.fail("child");
  else if (name === "stdout error") fixture.fail("stdout");
  else if (name === "stderr error") fixture.fail("stderr");
  else if (name === "abort") fixture.abort();
  else if (name === "stdout limit") {
    const chunk = Buffer.alloc(1024 * 1024);
    for (let index = 0; index < 65; index++) fixture.stdout(chunk);
  } else if (name === "empty output") fixture.close(0);
  else if (name === "signaled close") fixture.close(null, "SIGTERM");
  else if (name === "stderr on failed close") {
    fixture.stderr("first line\n");
    fixture.stderr("final line");
    fixture.close(2);
  } else {
    const bytes = Buffer.from('{"title":"🐝"}');
    fixture.stdout(bytes.subarray(0, 12));
    fixture.stdout(bytes.subarray(12));
    fixture.close(0);
    if (name === "callback after close") {
      fixture.stdout(Buffer.from("stale"));
      fixture.fail("child");
      fixture.abort();
    }
  }
};

const failureOf = <A, E>(exit: Exit.Exit<A, E>): E => {
  if (Exit.isSuccess(exit)) throw new Error("Expected a failed effect");
  const [reason] = exit.cause.reasons;
  if (exit.cause.reasons.length !== 1 || reason === undefined || !Cause.isFailReason(reason))
    throw new Error("Expected one typed failure");
  return reason.error;
};

const acquireProcess = Effect.fnUntraced(function* (fixture: ReturnType<typeof makeProcessFixture>) {
  const context = yield* Layer.build(
    metadataProcessLayer.pipe(Layer.provide(Layer.succeed(MetadataProcessHost, fixture.host)))
  );
  return yield* Effect.provideContext(MetadataProcess, context);
});

const ordered = (value: unknown): unknown => {
  if (A.isArray(value)) return A.map(value, ordered);
  if (P.isObject(value)) return A.map(R.toEntries(value), ([key, item]) => [key, ordered(item)]);
  return value;
};

const observeValue = (value: unknown, fixture: ReturnType<typeof makeProcessFixture>) => {
  if (value === fixture.error) return ["original", fixture.error.name, fixture.error.message];
  if (value instanceof Error) return [value.name, value.message];
  return ["value", value];
};

it.layer(NodeServices.layer)((it) => {
  for (const name of processCases) {
    it.effect(
      `metadata process callback parity: ${name}`,
      Effect.fnUntraced(function* () {
        const acquisition = failingAcquisitions[name];
        const base = makeProcessFixture(acquisition);
        const selected = makeProcessFixture(acquisition);
        for (const fixture of [base, selected]) {
          if (name === "preaborted") fixture.abort(fixture.error);
          if (name === "abort during listener registration") {
            const add = fixture.signal.addEventListener.bind(fixture.signal);
            fixture.signal.addEventListener = (...args: Parameters<typeof add>) => {
              fixture.abort();
              add(...args);
            };
          }
        }
        const legacy = yield* makeMetadataProcessOracle(base.host);
        const baseFiber = yield* Effect.forkChild(Effect.exit(legacy(base.signal)), { startImmediately: true });
        driveProcess(name, base);
        const expected = yield* Fiber.join(baseFiber);
        const process = yield* acquireProcess(selected);
        const actualFiber = yield* Effect.forkChild(
          Effect.exit(process.runRaw("fixture", ["--fixture"], selected.signal)),
          { startImmediately: true }
        );
        driveProcess(name, selected);
        const actual = yield* Fiber.join(actualFiber);
        assert.deepEqual(selected.trace, base.trace, "child acquisition, listeners, abort cleanup and tree kill order");
        if (Exit.isSuccess(expected)) {
          assert.ok(Exit.isSuccess(actual));
          assert.equal(actual.value, expected.value);
          assert.equal(actual.value, '{"title":"🐝"}');
        } else {
          const original = failureOf(actual).original;
          assert.deepEqual(observeValue(original, selected), observeValue(failureOf(expected).original, base));
          if (failureOf(expected).original === base.error) {
            assert.equal(original, selected.error, "selected process failure retains the exact callback value");
          }
        }
      })
    );
  }

  it.effect(
    "native process uses the original failure carrier and abort cleanup remains single-owner",
    Effect.fnUntraced(function* () {
      const fixture = makeProcessFixture();
      const process = yield* acquireProcess(fixture);
      const native = yield* Effect.forkChild(Effect.exit(process.run("fixture", [], fixture.signal)), {
        startImmediately: true,
      });
      fixture.fail("stderr");
      const exit = yield* Fiber.join(native);
      const error = failureOf(exit);
      assert.equal(error._tag, "MainFailure");
      assert.equal(error.original, fixture.error);
      assert.equal(error.legacyMessage, fixture.error.message);
      const interrupted = makeProcessFixture();
      const interruptProcess = yield* acquireProcess(interrupted);
      const fiber = yield* Effect.forkChild(interruptProcess.runRaw("fixture", [], interrupted.signal), {
        startImmediately: true,
      });
      assert.deepEqual(interrupted.trace.at(-1), ["signal", "add", "abort"]);
      yield* Fiber.interrupt(fiber);
      interrupted.fail("child");
      interrupted.abort();
      interrupted.close(0);
      assert.deepEqual(interrupted.trace.slice(-2), [
        ["signal", "remove", "abort"],
        ["kill", 17],
      ]);
      assert.lengthOf(
        A.filter(interrupted.trace, (event) => event[0] === "kill"),
        1
      );
    })
  );

  for (const [kind, channel] of [
    ["registrar", "download.cancelDownload"],
    ["decorator", "browserCookies.getExtensionConnection"],
    ["directOverride", "fs.saveMarkdownPdf"],
  ] as const) {
    it.effect(
      `installed ${kind} rejection observations and diagnostics`,
      Effect.fnUntraced(function* () {
        const trace: unknown[][] = [];
        const diagnostic = (prefix: string, value: unknown) => {
          trace.push([prefix, value]);
        };
        const custom = {
          toString() {
            assert.equal(this, custom);
            trace.push(["coerce"]);
            return "receiver-bound";
          },
        };
        const outcomes = [
          new Error("original"),
          new TypeError("original"),
          "text",
          false,
          0,
          Number.NaN,
          "",
          null,
          undefined,
          {
            toString: () => {
              trace.push(["coerce"]);
              throw new Error("unserializable");
            },
          },
          { toString: null },
          { toString: () => "" },
          custom,
        ];
        for (const original of outcomes) {
          for (const sync of [false, true]) {
            const body = () => {
              trace.push(["owner", original]);
              if (sync) throw original;
              return Promise.reject(original);
            };
            const invoke =
              kind === "directOverride"
                ? yield* makePdfOverrideOracle(body)
                : yield* makeLegacyBoundaryOracle({ kind, channel, body, diagnostic });
            const outcome = yield* fromPromise(() =>
              Promise.resolve()
                .then(invoke)
                .then(
                  () => {
                    throw new Error("Expected installed handler rejection");
                  },
                  (raw: unknown): LegacyRejectionObservation => {
                    assert.ok(Object.is(raw, original), "installed handler rejected with original");
                    diagnostic(`Error occurred in handler for '${channel}':`, raw);
                    try {
                      if (raw === null || raw === undefined) throw new TypeError("nullish rejection");
                      const method: unknown = Reflect.get(Object(raw), "toString");
                      if (!P.isFunction(method)) throw new TypeError("missing rejection method");
                      const text: unknown = Reflect.apply(method, raw, []);
                      if (typeof text !== "string") throw new Error("Fixture returned non-string");
                      return text.length > 0 ? { _tag: "Text", text } : { _tag: "AbsentResult" };
                    } catch {
                      return { _tag: "SerializationFailed" };
                    }
                  }
                )
            );
            const expectedTrace = trace.splice(0);
            const candidate = yield* observeLegacyOwner({
              operation: channel,
              kind: "process",
              boundary: { kind, channel },
              body: sync
                ? () => {
                    body();
                    return Effect.void;
                  }
                : () => tryLegacyHost({ operation: channel, body }),
              diagnostic,
            });
            assert.ok(candidate._tag === "Failure");
            assert.deepEqual(candidate.error.legacyRejection, outcome, "exact rejection observation");
            assert.deepEqual(trace, expectedTrace, "installed diagnostic and coercion order");
            for (const [prefix, value] of trace) {
              if (prefix !== "coerce") assert.ok(Object.is(value, original), "diagnostic receives the raw value");
            }
            trace.length = 0;
          }
        }
        const output = { error: new TypeError("successful error-valued result") };
        const body = () => Promise.resolve(output);
        const invoke =
          kind === "directOverride"
            ? yield* makePdfOverrideOracle(body)
            : yield* makeLegacyBoundaryOracle({ kind, channel, body, diagnostic });
        const baseline = yield* fromPromise(() => Promise.resolve().then(invoke));
        const success = yield* observeLegacyOwner({
          operation: channel,
          kind: "process",
          boundary: { kind, channel },
          body: () => Effect.succeed(output),
          diagnostic,
        });
        assert.equal(success._tag, "Success");
        assert.equal(success.value, baseline);
        assert.deepEqual(trace, []);
      })
    );
  }

  it.effect(
    "live download supplier shares restore, retained queue pagination, projection and pending cancellation with git base",
    Effect.fnUntraced(function* () {
      const oracle = yield* makeProjectionObservationOracle();
      const path = yield* Path;
      const selectedFormat = { format_id: "retained", extra: [Number.NaN, undefined] };
      const makeTask = (id: string, createdAt: number, status: Task["status"], kind: Task["kind"] = "video"): Task => ({
        id,
        kind,
        parentId: null,
        input: { kind, url: "https://fixture.invalid/media", options: { description: false, selectedFormat } },
        priority: 0,
        groupKey: "fixture",
        status,
        prevStatus: null,
        statusReason: null,
        enteredStatusAt: 1,
        attempt: 0,
        maxAttempts: 5,
        nextRetryAt: null,
        progress: { ...EMPTY_PROGRESS },
        output: null,
        lastError: null,
        pid: null,
        pidStartedAt: null,
        createdAt,
        updatedAt: 2,
      });
      const persisted = makeTask("done", 8, "completed");
      const pages = [
        [makeTask("recover", 2, "running"), persisted],
        [makeTask("queued", 4, "queued"), makeTask("internal", 9, "queued", "transcription")],
      ];
      const base = yield* makeQueueSupplierOracle({ baseline: true, pages });
      const candidate = yield* makeQueueSupplierOracle({ baseline: false, pages });
      const host = yield* candidate.supplier();
      const unexpectedFetch = Effect.fnUntraced(function* () {
        return yield* Effect.die("Unexpected metadata fetch");
      });
      const layer = downloadsLayer.pipe(
        Layer.provide(host),
        Layer.provide(
          Layer.succeed(DesktopMetadata, {
            hydrateDownloadMetadata: Effect.succeed,
            fetchVideoInfo: unexpectedFetch,
            fetchVideoInfoWithCommand: unexpectedFetch,
            fetchPlaylistInfo: unexpectedFetch,
            fetchVideoInfoRaw: unexpectedFetch,
            fetchVideoInfoWithCommandRaw: unexpectedFetch,
            fetchPlaylistInfoRaw: unexpectedFetch,
          })
        )
      );
      const expected = yield* base.run("getActiveDownloads");
      assert.ok(A.isArray(expected));
      for (const row of expected) yield* S.decodeUnknownEffect(S.toType(DownloadItem), { errors: "all" })(row);
      const expectedStats = yield* base.run("getQueueStatus");
      yield* base.run("restoreActiveDownloads");
      yield* base.run("restoreActiveDownloads");
      base.events.emit("snapshot-changed", { task: pages[0]?.[0] });
      const expectedCancellation = yield* base.run("cancelAllDownloads");
      const context = yield* Layer.build(layer);
      const actual = yield* Effect.provideContext(
        Effect.gen(function* () {
          const owner = yield* Downloads;
          const active = yield* owner.getActiveDownloads;
          const stats = yield* owner.getQueueStatus;
          yield* owner.restoreActive;
          yield* owner.restoreActive;
          const payloads: unknown[][] = [];
          const release = owner.registerRaw("download-updated", (id, item) => payloads.push([id, item]));
          candidate.events.emit("snapshot-changed", { task: pages[0]?.[0] });
          release();
          const cancellation = yield* owner.cancelAllDownloads;
          return { active, stats, cancellation, payloads };
        }),
        context
      );
      expect(ordered(actual.active), "retained queue pages and active ordering").toEqual(ordered(expected));
      assert.deepEqual(actual.stats, expectedStats);
      assert.lengthOf(actual.payloads, 1);
      assert.equal(actual.payloads[0]?.[0], "recover");
      assert.deepEqual(ordered(actual.payloads[0]?.[1]), ordered(expected[1]));
      assert.equal(candidate.events.listenerCount("snapshot-changed"), 1);
      assert.deepEqual(actual.cancellation, expectedCancellation);
      assert.deepEqual(actual.cancellation, { cancelled: 2, failed: 1 });
      assert.equal(actual.active[0]?.description, false);
      assert.equal(actual.active[0]?.selectedFormat, selectedFormat);
      assert.deepEqual(candidate.trace, base.trace, "queue acquisitions, restore listeners and cancellation prefix");
      const diagnostic = A.findFirst(candidate.trace, (event) => event[0] === "error");
      assert.equal(diagnostic._tag === "Some" ? diagnostic.value[2] : undefined, candidate.failure);
      assert.deepEqual(candidate.trace.at(-1), ["cancelled-event", "pending", true, false]);
      assert.equal(candidate.pending.cancelled, true);
      const historyBase = oracle.projectTaskForRendererHistory(persisted);
      const history = yield* projectHistory(persisted, { basename: path.basename, social: () => Effect.succeed(null) });
      assert.ok(history !== null);
      assert.deepEqual(ordered(history), ordered(historyBase));
      assert.ok(P.isObject(historyBase));
      assert.deepEqual(Reflect.ownKeys(history), Reflect.ownKeys(historyBase));
      assert.equal(history.description, false);
      assert.equal(history.selectedFormat, selectedFormat);
    })
  );
});
