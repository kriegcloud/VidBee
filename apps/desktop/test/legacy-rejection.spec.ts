import { strict as assert } from "node:assert";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcServer from "effect/rpc/RpcServer";
import * as S from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import * as Tracer from "effect/Tracer";
import { makeSubscriptions } from "../src/main/ipc/DocumentSubscriptions.service.js";
import { ElectronRpcAdmission, limits, makeAdmission } from "../src/main/ipc/ElectronRpcAdmission.service.js";
import { ElectronRpcWire, makeServerProtocol } from "../src/main/ipc/ElectronRpcServer.layer.js";
import { observeLegacyOwner } from "../src/main/ipc/LegacyRejectionBoundary.layer.js";
import { LegacyOwnerRejection } from "../src/main/lib/LegacyOwnerRejection.model.js";
import { observeLegacyRejection, tryLegacyHost, tryLegacySync } from "../src/main/lib/LegacyRejection.driver.js";
import { makeOperations } from "../src/main/runtime/ApplicationOperations.layer.js";
import { invokeLegacyCapability } from "../src/renderer/src/runtime/LegacyCapabilityInvocation.entry.js";
import { failure } from "../src/renderer/src/transport/DocumentDelivery.errors.js";
import {
  Input,
  makeCodecOwnership,
  makeRetentionLedger,
  Output,
} from "../src/renderer/src/transport/ElectronRpc.model.js";
import { DesktopRpcConnection, makeClientProtocol } from "../src/renderer/src/transport/ElectronRpcClient.layer.js";
import { pack, unpack } from "../src/renderer/src/transport/RpcObservation.model.js";
import { DownloadsFailure } from "../src/shared/Downloads.model.js";
import { DownloadsRpcs } from "../src/shared/Downloads.rpc.js";
import { RendererTraceSelection } from "../src/shared/RendererTracePolicy.service.js";
import { ThumbnailRpcs } from "../src/shared/Thumbnail.rpc.js";
import { makeLegacyBoundaryOracle, makeTraceOwnerOracle } from "./LegacyBoundaryOracle.driver.js";
import { drain, fromPromise, task } from "./LegacyRejectionTest.driver.js";
import { own } from "./LegacyRejectionTest.entry.js";
import type { Cut } from "../src/renderer/src/transport/DocumentDelivery.model.js";
import type { LegacyRejectionObservation } from "../src/shared/LegacyRejection.model.js";

const outcomes = [
  { label: "Error", make: () => new Error("sentinel"), expected: { _tag: "Text", text: "Error: sentinel" } },
  {
    label: "TypeError",
    make: () => new TypeError("sentinel"),
    expected: { _tag: "Text", text: "TypeError: sentinel" },
  },
  { label: "string", make: () => "sentinel", expected: { _tag: "Text", text: "sentinel" } },
  { label: "false", make: () => false, expected: { _tag: "Text", text: "false" } },
  { label: "zero", make: () => 0, expected: { _tag: "Text", text: "0" } },
  { label: "NaN", make: () => Number.NaN, expected: { _tag: "Text", text: "NaN" } },
  { label: "empty", make: () => "", expected: { _tag: "AbsentResult" } },
  { label: "null", make: () => null, expected: { _tag: "SerializationFailed" } },
  { label: "undefined", make: () => undefined, expected: { _tag: "SerializationFailed" } },
  {
    label: "throwing toString",
    make: () => ({
      toString: () => {
        throw new Error("coercion");
      },
    }),
    expected: { _tag: "SerializationFailed" },
  },
  { label: "noncallable toString", make: () => ({ toString: false }), expected: { _tag: "SerializationFailed" } },
];

for (const kind of ["registrar", "decorator", "directOverride"] satisfies ReadonlyArray<
  "registrar" | "decorator" | "directOverride"
>) {
  for (const outcome of outcomes) {
    it.effect(`${kind}: ${outcome.label} retains diagnostic identity and order before observation`, () =>
      Effect.gen(function* () {
        const original = outcome.make();
        const events: ReadonlyArray<unknown>[] = [];
        const channel = kind === "directOverride" ? "fs.saveMarkdownPdf" : "thumbnail.getThumbnailPath";
        const result = yield* observeLegacyOwner({
          operation: "read",
          kind: "file",
          boundary: { channel, kind },
          body: () =>
            tryLegacySync({
              operation: "read",
              body: () => {
                throw original;
              },
            }),
          diagnostic: (prefix, value) => {
            events.push([prefix, value]);
          },
        });
        assert.equal(result._tag, "Failure");
        if (result._tag !== "Failure") throw new Error("missing rejection");
        assert.deepEqual(result.error.legacyRejection, outcome.expected);
        assert.deepEqual(
          A.map(events, (event) => event[0]),
          kind === "directOverride"
            ? [`Error occurred in handler for '${channel}':`]
            : [`Error in IPC method ${channel}:`, `Error occurred in handler for '${channel}':`]
        );
        for (const event of events) assert.equal(event[1], original);
        const encoded = yield* S.encodeEffect(S.fromJsonString(DownloadsFailure))(result.error);
        const decoded = yield* S.decodeEffect(S.fromJsonString(DownloadsFailure))(encoded);
        assert.deepEqual(decoded.legacyRejection, outcome.expected);
        assert.equal(Str.includes("original")(encoded), false);
      })
    );
  }
  it.effect(`${kind}: counter toString has its original receiver and runs exactly once after diagnostics`, () =>
    Effect.gen(function* () {
      const order: string[] = [];
      const original = {
        count: 0,
        toString() {
          assert.equal(this, original);
          order.push("coerce");
          return `count:${++this.count}`;
        },
      };
      const result = yield* observeLegacyOwner({
        operation: "read",
        kind: "file",
        boundary: { channel: "read", kind },
        body: () => Effect.fail(LegacyOwnerRejection.make({ operation: "read", original })),
        diagnostic: () => {
          order.push("diagnostic");
        },
      });
      assert.equal(original.count, 1);
      assert.deepEqual(
        order,
        kind === "directOverride" ? ["diagnostic", "coerce"] : ["diagnostic", "diagnostic", "coerce"]
      );
      assert.equal(result._tag, "Failure");
      if (result._tag === "Failure") assert.deepEqual(result.error.legacyRejection, { _tag: "Text", text: "count:1" });
    })
  );
}

it.effect("synchronous owner construction throws are observed; successful error-valued results stay successful", () =>
  Effect.gen(function* () {
    const raw = new TypeError("construction");
    const failed = yield* observeLegacyOwner({
      operation: "read",
      kind: "file",
      boundary: { channel: "read", kind: "registrar" },
      body: () => {
        throw raw;
      },
      diagnostic: (_prefix, value) => {
        assert.equal(value, raw);
      },
    });
    assert.equal(failed._tag, "Failure");
    if (failed._tag === "Failure")
      assert.deepEqual(failed.error.legacyRejection, { _tag: "Text", text: "TypeError: construction" });
    const value = { error: raw };
    const succeeded = yield* observeLegacyOwner({
      operation: "read",
      kind: "file",
      boundary: { channel: "read", kind: "registrar" },
      body: () => Effect.succeed(value),
      diagnostic: () => {
        throw new Error("success was diagnosed");
      },
    });
    assert.equal(succeeded._tag, "Success");
    if (succeeded._tag === "Success") assert.equal(succeeded.value, value);
  })
);

it.effect("Promise adoption retains undefined and throwing-toString without eager coercion", () =>
  Effect.gen(function* () {
    const original = {
      toString() {
        throw new Error("must not coerce in carrier");
      },
    };
    for (const raw of [undefined, original]) {
      const exit = yield* Effect.exit(tryLegacyHost({ operation: "read", body: () => Promise.reject(raw) }));
      assert.equal(exit._tag, "Failure");
      if (Exit.isFailure(exit)) {
        const reason = exit.cause.reasons[0];
        assert.equal(reason?._tag, "Fail");
        if (reason?._tag === "Fail") assert.equal(reason.error.original, raw);
      }
    }
  })
);

const failedReply = (observation: LegacyRejectionObservation, cuts: ReadonlyArray<Cut> = []) => ({
  exit: {
    _tag: "Failure",
    error: DownloadsFailure.make({
      operation: "read",
      kind: "file",
      message: "diagnostic",
      legacyRejection: observation,
    }),
  } satisfies { readonly _tag: "Failure"; readonly error: DownloadsFailure },
  cuts,
});

for (const outcome of outcomes) {
  it.effect(`actual document owner abandons held envelope: ${outcome.label}`, () =>
    Effect.gen(function* () {
      const { document, ledger, runtime, disposed } = own();
      const before = ledger.stats();
      let resume: (() => void) | undefined;
      let settled = false;
      const observation = observeLegacyRejection({
        boundary: { channel: "read", kind: "directOverride" },
        original: outcome.make(),
        diagnostic: () => {},
      });
      const promise = invokeLegacyCapability({
        document,
        channel: "read",
        call: () =>
          Effect.callback<ReturnType<typeof failedReply>>((done) => {
            resume = () => done(Effect.succeed(failedReply(observation)));
          }),
      });
      promise.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        }
      );
      yield* drain;
      assert.equal(document.pending(), 1);
      document.close();
      resume?.();
      yield* drain;
      yield* fromPromise(() => runtime.dispose());
      assert.equal(settled, false);
      assert.equal(document.pending(), 0);
      assert.equal(document.taskStats(), 0);
      assert.equal(document.delivery.stats().pending, 0);
      assert.deepEqual(ledger.stats(), { ...before, peak: 256 });
      assert.equal(disposed(), 1);
    })
  );
}

it.effect("failure and false success both wait inclusive cuts before settling", () =>
  Effect.gen(function* () {
    const { document, runtime } = own();
    const cut = {
      token: { document: "document", client: "client", family: "downloads", generation: 1, serial: 1 },
      epoch: "epoch",
      through: 1,
    };
    document.delivery.applied({ ...cut, through: 0 });
    let successes = 0;
    let failures = 0;
    const success = invokeLegacyCapability({
      document,
      channel: "read",
      call: () => Effect.succeed({ exit: { _tag: "Success", value: false }, cuts: [cut] }),
    });
    const failure = invokeLegacyCapability({
      document,
      channel: "read",
      call: () => Effect.succeed(failedReply({ _tag: "Text", text: "TypeError: sentinel" }, [cut])),
    });
    success.then(() => {
      successes++;
    });
    const rejection = failure.catch((error: unknown) => {
      failures++;
      assert.ok(error instanceof Error);
      assert.equal(error.message, "Error invoking remote method 'read': TypeError: sentinel");
    });
    yield* drain;
    assert.equal(successes, 0);
    assert.equal(failures, 0);
    assert.equal(document.delivery.stats().pending, 2);
    document.delivery.applied(cut);
    const value = yield* fromPromise(() => success);
    assert.equal(value, false);
    yield* fromPromise(() => rejection);
    assert.equal(successes, 1);
    assert.equal(failures, 1);
    document.close();
    yield* fromPromise(() => runtime.dispose());
  })
);

it.effect("SerializationFailed settles only on a later macrotask, with exact fallback text", () =>
  Effect.gen(function* () {
    const { document, runtime, ledger } = own();
    const before = ledger.stats();
    let settled = false;
    const promise = invokeLegacyCapability({
      document,
      channel: "thumbnail.getThumbnailPath",
      call: () => Effect.succeed(failedReply({ _tag: "SerializationFailed" })),
    });
    const observed = promise.catch((error: unknown) => {
      settled = true;
      assert.ok(error instanceof Error);
      assert.equal(
        error.message,
        `Error invoking remote method 'thumbnail.getThumbnailPath': ${A.join(["reply", "was", "never", "sent"], " ")}`
      );
    });
    yield* drain;
    assert.equal(settled, false);
    assert.equal(document.taskStats(), 1);
    yield* fromPromise(() => observed);
    assert.equal(document.taskStats(), 0);
    assert.deepEqual(ledger.stats(), { ...before, peak: 384 });
    document.close();
    yield* fromPromise(() => runtime.dispose());
  })
);

it.effect("departure before fallback dispatch removes the task and never settles", () =>
  Effect.gen(function* () {
    const { document, runtime, ledger } = own();
    const before = ledger.stats();
    let settled = false;
    const promise = invokeLegacyCapability({
      document,
      channel: "read",
      call: () => Effect.succeed(failedReply({ _tag: "SerializationFailed" })),
    });
    promise.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );
    yield* drain;
    assert.equal(document.taskStats(), 1);
    document.close();
    yield* task;
    yield* fromPromise(() => runtime.dispose());
    assert.equal(settled, false);
    assert.equal(document.taskStats(), 0);
    assert.equal(document.pending(), 0);
    assert.deepEqual(ledger.stats(), { ...before, peak: 384 });
  })
);

it.effect(
  "closed-before-acceptance rejects asynchronously, while native accepted closure still rejects DocumentClosed",
  () =>
    Effect.gen(function* () {
      const { document, runtime } = own();
      const native = document.invokePromise(Effect.never);
      const rejection = native.catch((error: unknown) => {
        assert.ok(typeof error === "object" && error !== null && "reason" in error);
        assert.equal(error.reason, "DocumentClosed");
      });
      document.close();
      let invoked = false;
      const closed = invokeLegacyCapability({
        document,
        channel: "read",
        call: () => {
          invoked = true;
          return Effect.succeed({ exit: { _tag: "Success", value: 1 }, cuts: [] });
        },
      });
      assert.equal(invoked, false);
      yield* fromPromise(() => assert.rejects(closed, { message: "IPC method called after context was released" }));
      yield* fromPromise(() => rejection);
      yield* fromPromise(() => runtime.dispose());
    })
);

it.effect("local payload construction throws reject the returned Promise instead of escaping synchronously", () =>
  Effect.gen(function* () {
    const { document, runtime } = own();
    const error = new TypeError("payloadSchema.make");
    let promise: Promise<unknown> | undefined;
    let constructionError: unknown;
    assert.doesNotThrow(() => {
      promise = invokeLegacyCapability({
        document,
        channel: "read",
        call: () => {
          for (const rpc of ThumbnailRpcs.requests.values()) {
            if (rpc._tag === "Thumbnail.GetThumbnailPath") {
              try {
                rpc.payloadSchema.make({
                  get url(): string {
                    throw error;
                  },
                });
              } catch (original) {
                constructionError = original;
                throw original;
              }
            }
          }
          return Effect.succeed({ exit: { _tag: "Success", value: 0 }, cuts: [] });
        },
      });
    });
    assert.ok(promise !== undefined);
    const returned = promise;
    yield* fromPromise(() => assert.rejects(returned, (actual: unknown) => actual === constructionError));
    document.close();
    yield* fromPromise(() => runtime.dispose());
  })
);

for (const observation of [
  { _tag: "Text", text: "TypeError: cut" },
  { _tag: "AbsentResult" },
  { _tag: "SerializationFailed" },
] satisfies ReadonlyArray<LegacyRejectionObservation>) {
  it.effect(`actual document departure during cuts abandons ${observation._tag} and releases every waiter`, () =>
    Effect.gen(function* () {
      const { document, runtime, ledger } = own();
      const before = ledger.stats();
      const cut = {
        token: { document: "document", client: "client", family: "downloads", generation: 1, serial: 1 },
        epoch: "epoch",
        through: 1,
      };
      document.delivery.applied({ ...cut, through: 0 });
      let settled = false;
      const promise = invokeLegacyCapability({
        document,
        channel: "read",
        call: () => Effect.succeed(failedReply(observation, [cut])),
      });
      promise.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        }
      );
      yield* drain;
      assert.equal(document.delivery.stats().pending, 1);
      document.close();
      document.delivery.applied(cut);
      yield* task;
      yield* fromPromise(() => runtime.dispose());
      assert.equal(settled, false);
      assert.equal(document.pending(), 0);
      assert.equal(document.taskStats(), 0);
      assert.equal(document.delivery.stats().pending, 0);
      assert.deepEqual(ledger.stats(), { ...before, peak: 804 });
    })
  );
}

it.effect("accepted success abandons during cuts, and retirement while live still settles compatibility callers", () =>
  Effect.gen(function* () {
    const { document, runtime } = own();
    const cut = {
      token: { document: "document", client: "client", family: "downloads", generation: 1, serial: 1 },
      epoch: "epoch",
      through: 1,
    };
    document.delivery.applied({ ...cut, through: 0 });
    let settled = false;
    const pending = invokeLegacyCapability({
      document,
      channel: "read",
      call: () => Effect.succeed({ exit: { _tag: "Success", value: false }, cuts: [cut] }),
    });
    pending.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );
    yield* drain;
    document.close();
    yield* task;
    assert.equal(settled, false);
    assert.equal(document.delivery.stats().pending, 0);
    yield* fromPromise(() => runtime.dispose());
    const live = own();
    let retired = false;
    live.document.invoke({
      client: 4,
      departurePolicy: "AbandonLegacyInvoke",
      effect: Effect.never,
      settle: () => {
        retired = true;
      },
    });
    live.document.retireClient({ id: 4, tokenClient: "client:4" });
    assert.equal(retired, true);
    assert.equal(live.document.pending(), 0);
    live.document.close();
    yield* fromPromise(() => live.runtime.dispose());
  })
);

it.effect("AbsentResult resolves undefined and settlement before departure remains final", () =>
  Effect.gen(function* () {
    const { document, runtime } = own();
    const promise = invokeLegacyCapability({
      document,
      channel: "read",
      call: () => Effect.succeed(failedReply({ _tag: "AbsentResult" })),
    });
    const value = yield* fromPromise(() => promise);
    assert.equal(value, undefined);
    assert.equal(document.pending(), 0);
    document.close();
    assert.equal(value, undefined);
    yield* fromPromise(() => runtime.dispose());
  })
);

it.layer(NodeServices.layer)((it) => {
  for (const kind of ["registrar", "decorator"] satisfies ReadonlyArray<"registrar" | "decorator">) {
    for (const outcome of outcomes) {
      it.effect(`independent ${kind} wrapper preserves ${outcome.label} rejection identity`, () =>
        Effect.gen(function* () {
          const original = outcome.make();
          const logs: ReadonlyArray<unknown>[] = [];
          const run = yield* makeLegacyBoundaryOracle({
            kind,
            channel: "thumbnail.getThumbnailPath",
            body: () => Promise.reject(original),
            diagnostic: (prefix, value) => {
              logs.push([prefix, value]);
            },
          });
          const received = yield* fromPromise(() =>
            run().then(
              () => {
                throw new Error("Expected actual wrapper rejection");
              },
              (raw: unknown) => raw
            )
          );
          assert.equal(received, original);
          assert.deepEqual(logs, [["Error in IPC method thumbnail.getThumbnailPath:", original]]);
        })
      );
    }
  }
});

it.effect("default diagnostics preserve the live console receiver and lookup order", () =>
  Effect.sync(() => {
    const previous = console.error;
    const original = new Error("diagnostic receiver");
    const events: string[] = [];
    const dispatcher = function (this: typeof console, prefix: unknown, value: unknown) {
      assert.equal(this, console);
      assert.equal(value, original);
      assert.equal(prefix, "Error occurred in handler for 'read':");
      events.push("dispatcher");
    };
    console.error = function (this: typeof console, prefix: unknown, value: unknown) {
      assert.equal(this, console);
      assert.equal(value, original);
      assert.equal(prefix, "Error in IPC method read:");
      events.push("registrar");
      console.error = dispatcher;
    };
    try {
      const observation = observeLegacyRejection({ boundary: { channel: "read", kind: "registrar" }, original });
      assert.deepEqual(observation, { _tag: "Text", text: "Error: diagnostic receiver" });
      assert.deepEqual(events, ["registrar", "dispatcher"]);
    } finally {
      console.error = previous;
    }
  })
);

it.effect("raw Promise adoption retains scalar successes and the existing native Promise resolution", () =>
  Effect.gen(function* () {
    const scalar = yield* Effect.exit(tryLegacyHost({ operation: "read", body: () => 42 }));
    assert.deepEqual(scalar, Exit.succeed(42));
    const original = { error: "successful error value" };
    const observed = yield* tryLegacyHost({ operation: "read", body: () => Promise.resolve(original) });
    assert.equal(observed, original);
  })
);
for (const outcome of outcomes) {
  it.effect(`raw Promise adoption preserves ${outcome.label} rejection identity without coercion`, () =>
    Effect.gen(function* () {
      const original = outcome.make();
      const observed = yield* Effect.exit(tryLegacyHost({ operation: "read", body: () => Promise.reject(original) }));
      assert.ok(Exit.isFailure(observed));
      if (Exit.isSuccess(observed)) throw new Error("missing raw rejection");
      const reason = observed.cause.reasons[0];
      assert.ok(reason !== undefined && reason._tag === "Fail");
      if (reason === undefined || reason._tag !== "Fail") throw new Error("wrong rejection reason");
      assert.equal(reason.error.original, original);
    })
  );
}

it.effect("raw Promise adoption visits a foreign thenable once and never formats a raw rejection", () =>
  Effect.gen(function* () {
    let adoptions = 0;
    const thenable: PromiseLike<number> = {
      then: (resolve, reject) => {
        adoptions++;
        return Promise.resolve(42).then(resolve, reject);
      },
    };
    const value = yield* tryLegacyHost({ operation: "read", body: () => thenable });
    assert.equal(value, 42);
    assert.equal(adoptions, 1);
    let coercions = 0;
    const original = {
      toString: () => {
        coercions++;
        return "raw";
      },
    };
    const observed = yield* Effect.exit(tryLegacyHost({ operation: "read", body: () => Promise.reject(original) }));
    assert.equal(Exit.isFailure(observed), true);
    assert.equal(coercions, 0);
  })
);

// This focused owner differential is one part of the section-7 matrix. It does
// not stand in for the merged server/client/codec tracer differential.
const traceOwners = Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
  const spans: Tracer.Span[] = [];
  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options);
      spans.push(span);
      return span;
    },
  });
  const value = yield* effect.pipe(Effect.provideService(Tracer.Tracer, tracer));
  const records = A.map(spans, (span) => ({
    name: span.name,
    parent: Option.map(span.parent, (parent) => (parent._tag === "Span" ? parent.name : "external")),
    externalParent: Option.flatMap(span.parent, (parent) =>
      parent._tag === "ExternalSpan"
        ? Option.some({ traceId: parent.traceId, spanId: parent.spanId, sampled: parent.sampled })
        : Option.none()
    ),
    kind: span.kind,
    attributes: Array.from(span.attributes),
    links: A.map(span.links, (link) => ({
      name: link.span._tag === "Span" ? link.span.name : "external",
      attributes: link.attributes,
    })),
    status: span.status._tag === "Ended" ? span.status.exit._tag : span.status._tag,
  }));
  return { value, records, spans };
});

it.layer(NodeServices.layer)((it) => {
  for (const policy of ["Foundation", "LegacyCapability"] satisfies ReadonlyArray<
    typeof RendererTraceSelection.Service
  >) {
    for (const failure of [false, true]) {
      it.effect(`owner tracing admission captures ${policy} native lease and failure=${failure}`, () =>
        Effect.gen(function* () {
          const base = yield* makeTraceOwnerOracle();
          const execute = Effect.fnUntraced(function* (make: typeof makeAdmission) {
            const owner = make(failure ? { ...limits, unary: 0 } : limits);
            yield* owner.connect("trace", "window");
            const accepted = yield* Effect.exit(
              owner.admit({ session: "trace", client: 1, id: "request", stream: false, discard: false })
            );
            if (Exit.isSuccess(accepted)) {
              // Acquisition and native use run in distinct contexts. The accepted
              // lease must keep the first policy, including failed late retain.
              const native = yield* accepted.value
                .retainNative(32)
                .pipe(
                  Effect.provideService(
                    RendererTraceSelection,
                    policy === "Foundation" ? "LegacyCapability" : "Foundation"
                  )
                );
              yield* native.resize(64);
              yield* accepted.value.finalized;
              yield* accepted.value.terminal;
              assert.equal(owner.stats().appUnary, 1);
              yield* native.complete;
              yield* native.complete;
              yield* Effect.exit(accepted.value.retainNative(0));
            }
            yield* owner.disconnect("trace");
            assert.deepEqual(
              { ...owner.stats() },
              {
                sessions: 0,
                accounts: 0,
                appUnary: 0,
                appStreams: 0,
                appBytes: 0,
                controlBytes: 0,
                appNative: 0,
              }
            );
            return accepted._tag;
          });
          const expected = yield* traceOwners(execute(base.admission));
          const actual = yield* traceOwners(
            execute(makeAdmission).pipe(Effect.provideService(RendererTraceSelection, policy))
          );
          assert.equal(actual.value, expected.value);
          if (policy === "Foundation") assert.deepEqual(actual.records, expected.records);
          else assert.deepEqual(actual.records, []);
          assert.equal(expected.records[0]?.name, "ElectronRpcAdmission.admit");
          assert.equal(expected.records[0]?.status, failure ? "Failure" : "Success");
          if (!failure)
            assert.deepEqual(
              A.map(expected.records, (span) => span.name),
              ["ElectronRpcAdmission.admit", "ElectronRpcAdmission.retainNative", "ElectronRpcAdmission.retainNative"]
            );
        })
      );
    }
    for (const ending of ["success", "failure", "incomplete", "interruption"] satisfies ReadonlyArray<
      "success" | "failure" | "incomplete" | "interruption"
    >) {
      it.effect(`owner tracing operations retain ${policy} at detached ${ending}`, () =>
        Effect.gen(function* () {
          const base = yield* makeTraceOwnerOracle();
          const execute = Effect.fnUntraced(function* (make: typeof makeOperations) {
            const scope = yield* Scope.make();
            const entered = yield* Deferred.make<void>();
            const finish = yield* Deferred.make<void>();
            const observations: string[] = [];
            let retained = 0;
            const owner = yield* make({
              reserve: (_origin, bytes) => {
                retained += bytes;
                return true;
              },
              release: (_origin, bytes) => {
                retained -= bytes;
              },
            }).pipe(Effect.provideService(Scope.Scope, scope));
            const handle = yield* owner
              .accept({
                originAccount: "window",
                reserveBytes: 128,
                run: Effect.fnUntraced(function* (
                  operation: import("../src/main/runtime/ApplicationOperations.service.js").OperationHandle<
                    string,
                    string
                  >
                ) {
                  yield* operation.registerCleanup(
                    Effect.gen(function* () {
                      const selected = yield* Effect.serviceOption(RendererTraceSelection);
                      observations.push(Option.getOrElse(selected, () => "Foundation"));
                    })
                  );
                  yield* Deferred.succeed(entered, undefined);
                  yield* Deferred.await(finish);
                  if (ending === "success") yield* operation.complete(Exit.succeed("done"));
                  else if (ending === "failure") yield* operation.complete(Exit.fail("rejected"));
                }, Effect.orDie),
              })
              .pipe(Effect.provideService(RendererTraceSelection, policy));
            yield* Deferred.await(entered);
            if (ending !== "interruption") {
              yield* Deferred.succeed(finish, undefined);
              yield* handle.released;
            }
            yield* Scope.close(scope, Exit.void).pipe(
              Effect.provideService(RendererTraceSelection, policy === "Foundation" ? "LegacyCapability" : "Foundation")
            );
            const logical = yield* handle.logical;
            assert.equal(retained, 0);
            assert.deepEqual(observations, [policy]);
            assert.equal(logical._tag, ending === "success" ? "Success" : "Failure");
            yield* owner.drain;
            return logical._tag;
          });
          // The baseline does not know the new policy service. Supply the same
          // selection around acceptance to compare its captured cleanup context.
          const expected = yield* traceOwners(execute(base.operations));
          const actual = yield* traceOwners(execute(makeOperations));
          assert.equal(actual.value, expected.value);
          if (policy === "Foundation") assert.deepEqual(actual.records, expected.records);
          else
            assert.deepEqual(
              A.map(actual.records, (span) => span.name),
              ["ApplicationOperations.make"]
            );
          assert.deepEqual(
            A.map(expected.records, (span) => span.name),
            [
              "ApplicationOperations.make",
              "ApplicationOperations.accept",
              "ApplicationOperations.settle",
              "ApplicationOperations.settle",
            ]
          );
        })
      );
    }
  }
});

it.layer(NodeServices.layer)((it) => {
  for (const policy of ["Foundation", "LegacyCapability"] satisfies ReadonlyArray<
    typeof RendererTraceSelection.Service
  >) {
    for (const ending of ["replace", "disconnect", "scope-close", "failed-install"] satisfies ReadonlyArray<
      "replace" | "disconnect" | "scope-close" | "failed-install"
    >) {
      it.effect(`owner tracing subscriptions retain ${policy} through ${ending}`, () =>
        Effect.gen(function* () {
          const base = yield* makeTraceOwnerOracle();
          const execute = Effect.fnUntraced(function* (make: typeof makeSubscriptions) {
            const scope = yield* Scope.make();
            const events: string[] = [];
            const owner = make({
              identity: { document: "document", client: "client", generation: 1, epoch: "epoch" },
              onTerminal: (_token, reason) => {
                events.push(reason.reason);
              },
            });
            const install = (_publish: (value: string) => void, own: (release: () => void) => void) => {
              own(() => {
                events.push("released");
              });
              if (ending === "failed-install") throw new Error("installation failed");
            };
            const acquired = yield* Effect.exit(
              owner
                .acquire("downloads", install, (value) => ({ value, bytes: 8 }))
                .pipe(Effect.provideService(Scope.Scope, scope), Effect.provideService(RendererTraceSelection, policy))
            );
            if (Exit.isSuccess(acquired)) {
              const registered = yield* Stream.runHead(owner.watch(acquired.value));
              assert.equal(Option.isSome(registered) && registered.value._tag, "Registered");
              const bound = yield* owner
                .bind([acquired.value.token])
                .pipe(Effect.provideService(RendererTraceSelection, policy));
              const cuts = yield* bound.capture;
              assert.equal(cuts.length, 1);
              assert.equal(cuts[0]?.token, acquired.value.token);
              assert.equal(cuts[0]?.through, 0);
              if (ending === "replace") {
                const replacement = yield* owner
                  .acquire<string>(
                    "downloads",
                    () => {},
                    (value) => ({ value, bytes: 8 })
                  )
                  .pipe(
                    Effect.provideService(Scope.Scope, scope),
                    Effect.provideService(
                      RendererTraceSelection,
                      policy === "Foundation" ? "LegacyCapability" : "Foundation"
                    )
                  );
                assert.equal(replacement.token.serial, acquired.value.token.serial + 1);
                const finalCut = yield* Effect.exit(bound.capture);
                if (make === base.subscriptions) assert.equal(Exit.isFailure(finalCut), true);
                else {
                  assert(Exit.isSuccess(finalCut));
                  assert.deepEqual(finalCut.value, cuts);
                }
                const stale = yield* Effect.exit(owner.requireActive(acquired.value.token));
                assert.equal(Exit.isFailure(stale), true);
              }
            } else assert.equal(ending, "failed-install");
            if (ending === "disconnect")
              yield* owner.disconnect.pipe(
                Effect.provideService(
                  RendererTraceSelection,
                  policy === "Foundation" ? "LegacyCapability" : "Foundation"
                )
              );
            yield* Scope.close(scope, Exit.void).pipe(
              Effect.provideService(RendererTraceSelection, policy === "Foundation" ? "LegacyCapability" : "Foundation")
            );
            assert.equal(owner.stats().registrations, 0);
            assert.equal(owner.stats().bytes, 0);
            assert.equal(owner.stats().failedReleases, 0);
            assert.equal(A.filter(events, (value) => value === "released").length, 1);
            return events;
          });
          const expected = yield* traceOwners(execute(base.subscriptions));
          const actual = yield* traceOwners(execute(makeSubscriptions));
          assert.deepEqual(actual.value, expected.value);
          // Replacement deliberately acquires a second policy; each registration's
          // finalizer must retain its own selection under the shared scope.
          if (policy === "Foundation" && ending !== "replace") assert.deepEqual(actual.records, expected.records);
          if (ending !== "replace" && policy === "LegacyCapability") assert.deepEqual(actual.records, []);
          if (ending === "replace") {
            const names = A.map(actual.records, (span) => span.name);
            assert.equal(A.filter(names, (name) => name === "DocumentSubscriptions.acquire").length, 1);
            assert.equal(
              A.filter(names, (name) => name === "DocumentSubscriptions.bind").length,
              policy === "Foundation" ? 1 : 0
            );
            // Closing an already replaced registration is still an executed close.
            assert.equal(
              A.filter(names, (name) => name === "DocumentSubscriptions.close").length,
              policy === "Foundation" ? 2 : 1
            );
          }
          assert.equal(expected.records[0]?.name, "DocumentSubscriptions.acquire");
        })
      );
    }
  }
});

it.layer(NodeServices.layer)((it) => {
  it.effect("owner tracing omitted policy preserves foundation named owners", () =>
    Effect.gen(function* () {
      const base = yield* makeTraceOwnerOracle();
      const execute = Effect.fnUntraced(function* (owners: {
        readonly operations: typeof makeOperations;
        readonly admission: typeof makeAdmission;
        readonly subscriptions: typeof makeSubscriptions;
      }) {
        return yield* Effect.scoped(
          Effect.gen(function* () {
            const admission = owners.admission();
            yield* admission.connect("default", "window");
            const lease = yield* admission.admit({
              session: "default",
              client: 1,
              id: "request",
              stream: false,
              discard: false,
            });
            const native = yield* lease.retainNative(0);
            yield* native.complete;
            yield* lease.finalized;
            yield* lease.terminal;
            yield* admission.disconnect("default");
            const operations = yield* owners.operations({ reserve: () => true, release: () => {} });
            const handle = yield* operations.accept({
              originAccount: "window",
              reserveBytes: 0,
              run: Effect.fnUntraced(function* (
                operation: import("../src/main/runtime/ApplicationOperations.service.js").OperationHandle<void, never>
              ) {
                yield* operation.complete(Exit.void).pipe(Effect.orDie);
              }),
            });
            yield* handle.released;
            const subscriptions = owners.subscriptions({
              identity: { document: "default", client: "client", generation: 1, epoch: "epoch" },
              onTerminal: () => {},
            });
            const sub = yield* subscriptions.acquire<never>(
              "downloads",
              () => {},
              (value) => ({ value, bytes: 0 })
            );
            const bound = yield* subscriptions.bind([sub.token]);
            yield* bound.capture;
            yield* subscriptions.disconnect;
          })
        );
      });
      const expected = yield* traceOwners(execute(base));
      const actual = yield* traceOwners(
        execute({ operations: makeOperations, admission: makeAdmission, subscriptions: makeSubscriptions })
      );
      assert.deepEqual(actual.records, expected.records);
      assert.equal(A.filter(actual.records, (span) => span.name === "ApplicationOperations.accept").length, 1);
      assert.equal(A.filter(actual.records, (span) => span.name === "DocumentSubscriptions.acquire").length, 1);
      assert.equal(A.filter(actual.records, (span) => span.name === "ElectronRpcAdmission.admit").length, 1);
    })
  );
});

it.layer(NodeServices.layer)((it) => {
  for (const policy of ["Foundation", "LegacyCapability"] satisfies ReadonlyArray<
    typeof RendererTraceSelection.Service
  >) {
    for (const sample of [
      { label: "undefined", value: undefined },
      { label: "null", value: null },
      { label: "false", value: false },
      { label: "zero", value: 0 },
      { label: "negative-zero", value: -0 },
      { label: "NaN", value: Number.NaN },
      { label: "infinity", value: Number.POSITIVE_INFINITY },
      { label: "string", value: "text" },
      { label: "bigint", value: 100n },
      { label: "tree", value: { z: [undefined, -0, Number.NaN, { deep: "value" }], a: { second: true }, empty: [] } },
    ]) {
      it.effect(`observation tracing ${policy} preserves ${sample.label}`, () =>
        Effect.gen(function* () {
          const base = yield* makeTraceOwnerOracle();
          const expectedPack = yield* traceOwners(base.observation.pack(sample.value));
          const actualPack = yield* traceOwners(
            pack(sample.value).pipe(Effect.provideService(RendererTraceSelection, policy))
          );
          assert.deepEqual(actualPack.value, structuredClone(expectedPack.value));
          const expectedUnpack = yield* traceOwners(base.observation.unpack(expectedPack.value));
          const actualUnpack = yield* traceOwners(
            unpack(actualPack.value).pipe(Effect.provideService(RendererTraceSelection, policy))
          );
          assert.deepEqual(actualUnpack.value, structuredClone(expectedUnpack.value));
          assert.deepEqual(actualUnpack.value, sample.value);
          if (policy === "Foundation") {
            assert.deepEqual(actualPack.records, expectedPack.records);
            assert.deepEqual(actualUnpack.records, expectedUnpack.records);
          } else {
            assert.deepEqual(actualPack.records, []);
            assert.deepEqual(actualUnpack.records, []);
          }
          assert.equal(expectedPack.records[0]?.name, "RpcObservation.pack");
          assert.equal(expectedUnpack.records[0]?.name, "RpcObservation.unpack");
          assert.equal(
            A.some(expectedPack.records, (record) => record.name === "RpcObservation.packNode"),
            true
          );
          assert.equal(
            A.some(expectedUnpack.records, (record) => record.name === "RpcObservation.unpackNode"),
            true
          );
          if (sample.label === "tree")
            assert.equal(
              A.some(expectedUnpack.records, (record) => record.name === "RpcObservation.entry"),
              true
            );
        })
      );
    }
    for (const invalid of ["unsupported", "sparse", "getter", "duplicate", "number"] satisfies ReadonlyArray<
      "unsupported" | "sparse" | "getter" | "duplicate" | "number"
    >) {
      it.effect(`observation tracing ${policy} preserves failure ${invalid}`, () =>
        Effect.gen(function* () {
          const base = yield* makeTraceOwnerOracle();
          const execute = (observations: Pick<typeof base.observation, "pack" | "unpack">) => {
            if (invalid === "duplicate")
              return observations.unpack({
                t: "o",
                v: [
                  ["key", { t: "u" }],
                  ["key", { t: "null" }],
                ],
              });
            if (invalid === "number") return observations.unpack({ t: "n", v: "01" });
            if (invalid === "getter")
              return observations.pack({
                get key() {
                  throw new Error("getter must not execute");
                },
              });
            if (invalid === "sparse") return observations.pack(new Array(2));
            return observations.pack(Symbol.for("unsupported"));
          };
          const expected = yield* traceOwners(execute(base.observation).pipe(Effect.exit));
          const actual = yield* traceOwners(
            execute({ pack, unpack }).pipe(Effect.exit, Effect.provideService(RendererTraceSelection, policy))
          );
          assert.equal(Exit.isFailure(actual.value), true);
          assert.equal(Exit.isFailure(expected.value), true);
          if (Exit.isFailure(actual.value) && Exit.isFailure(expected.value)) {
            assert.deepEqual(
              A.map(actual.value.cause.reasons, (reason) =>
                reason._tag === "Fail" ? reason.error.reason : reason._tag
              ),
              A.map(expected.value.cause.reasons, (reason) =>
                reason._tag === "Fail" ? reason.error.reason : reason._tag
              )
            );
          }
          if (policy === "Foundation") assert.deepEqual(actual.records, expected.records);
          else assert.deepEqual(actual.records, []);
          assert.equal(expected.records[0]?.status, "Failure");
        })
      );
    }
  }
});

it.layer(NodeServices.layer)((it) => {
  for (const policy of ["Foundation", "LegacyCapability"] satisfies ReadonlyArray<
    typeof RendererTraceSelection.Service
  >) {
    for (const scenario of ["close", "control", "encoding"] as const) {
      it.effect(`client tracing retains ${policy} through ${scenario}`, () =>
        Effect.gen(function* () {
          const base = yield* makeTraceOwnerOracle();
          const execute = Effect.fnUntraced(function* (make: typeof makeClientProtocol) {
            return yield* Effect.scoped(
              Effect.gen(function* () {
                let receive: (frame: unknown) => void = () => {};
                const frames: string[] = [];
                const delivered: string[] = [];
                const client = yield* make().pipe(
                  Effect.provideService(DesktopRpcConnection, {
                    session: "trace-client",
                    listen: (callback) =>
                      Effect.sync(() => {
                        receive = callback;
                      }),
                    send: (frame) =>
                      Effect.sync(() => {
                        frames.push(frame);
                      }),
                  })
                );
                const running = yield* Effect.forkScoped(
                  client.protocol
                    .run(1, (message) =>
                      Effect.sync(() => {
                        delivered.push(message._tag);
                      })
                    )
                    .pipe(Effect.provideService(RendererTraceSelection, policy))
                );
                yield* task;
                if (scenario === "encoding") {
                  const encoded = yield* Effect.exit(
                    client.protocol.send(1, {
                      _tag: "Request",
                      id: "request",
                      tag: "trace",
                      payload: Object.defineProperty({}, "toJSON", {
                        value: () => {
                          throw new Error("encoding failed");
                        },
                      }),
                      headers: [],
                      spanId: "span-without-trace",
                    })
                  );
                  assert.ok(Exit.isFailure(encoded));
                } else {
                  yield* client.protocol.send(1, {
                    _tag: "Request",
                    id: "request",
                    tag: "trace",
                    payload: {},
                    headers: [],
                  });
                  if (scenario === "control") {
                    const terminalFrame = yield* S.encodeEffect(S.fromJsonString(S.Unknown))({
                      version: 1,
                      session: "trace-client",
                      client: 1,
                      message: { _tag: "Defect", defect: "terminal" },
                    });
                    receive(terminalFrame);
                    yield* task;
                  }
                }
                yield* Fiber.interrupt(running);
                assert.equal(client.stats().workers, 0);
                return { frames, delivered };
              })
            );
          });
          const expected = yield* traceOwners(execute(base.client));
          const actual = yield* traceOwners(execute(makeClientProtocol));
          assert.deepEqual(actual.value, expected.value);
          const names = [
            "ElectronRpcClient.run",
            ...(scenario === "control" ? ["ElectronRpcClient.control"] : []),
            "ElectronRpcClient.send",
            "ElectronRpcClient.close",
            ...(scenario === "encoding" ? ["ElectronRpcClient.rollbackEncoding"] : []),
          ];
          for (const name of names)
            assert.ok(
              A.some(expected.records, (record) => record.name === name),
              name
            );
          if (policy === "Foundation") assert.deepEqual(actual.records, expected.records);
          else {
            for (const name of names)
              assert.equal(
                A.some(actual.records, (record) => record.name === name),
                false,
                name
              );
            assert.deepEqual(
              A.map(actual.records, (record) => record.name),
              ["ElectronRpcClient.make"]
            );
          }
        })
      );
    }
  }
});

it.effect("client construction policy survives opposite call context on one shared Protocol", () =>
  Effect.gen(function* () {
    const actual = yield* traceOwners(
      Effect.gen(function* () {
        const messages: string[] = [];
        const owner = yield* makeClientProtocol().pipe(
          Effect.provideService(DesktopRpcConnection, {
            session: "constructed-policy",
            listen: () => Effect.void,
            send: (frame) =>
              Effect.sync(() => {
                messages.push(frame);
              }),
          })
        );
        const foundation = yield* owner.makeClient(ThumbnailRpcs, { disableTracing: true });
        const capability = yield* owner
          .makeClient(ThumbnailRpcs, { disableTracing: true })
          .pipe(Effect.provideService(RendererTraceSelection, "LegacyCapability"));
        const first = yield* Effect.forkScoped(
          foundation["Thumbnail.GetThumbnailPath"]({ url: "foundation" }).pipe(
            Effect.provideService(RendererTraceSelection, "LegacyCapability")
          )
        );
        const second = yield* Effect.forkScoped(
          capability["Thumbnail.GetThumbnailPath"]({ url: "capability" }).pipe(
            Effect.provideService(RendererTraceSelection, "Foundation")
          )
        );
        yield* task;
        assert.equal(owner.stats().clients, 2);
        assert.equal(messages.length, 2);
        yield* Fiber.interrupt(first);
        yield* Fiber.interrupt(second);
        yield* task;
      }).pipe(Effect.scoped)
    );
    const count = (name: string) => A.filter(actual.records, (span) => span.name === name).length;
    assert.equal(count("ElectronRpcClient.make"), 1);
    assert.equal(count("ElectronRpcClient.run"), 1);
    assert.ok(count("ElectronRpcClient.close") > 0);
    assert.equal(count("ElectronRpcClient.send"), 2);
  })
);

it.layer(NodeServices.layer)((it) => {
  for (const policy of ["Foundation", "LegacyCapability"] satisfies ReadonlyArray<
    typeof RendererTraceSelection.Service
  >) {
    for (const direction of ["encode", "decode"] as const) {
      for (const ending of ["success", "invalid", "capacity"] as const) {
        it.effect(`codec tracing ${policy}/${direction}/${ending} retains exact lease accounting`, () =>
          Effect.gen(function* () {
            const base = yield* makeTraceOwnerOracle();
            const execute = Effect.fnUntraced(function* (make: typeof makeCodecOwnership) {
              const ledger = makeRetentionLedger();
              ledger.connect("codec", "window");
              const owner = make({ account: () => (ending === "capacity" ? undefined : ledger.document("codec")) });
              const codec = owner.codecFor(S.String);
              const input: unknown = ending === "invalid" ? 1 : "value";
              const effect =
                direction === "encode" ? S.encodeUnknownEffect(codec)(input) : S.decodeUnknownEffect(codec)(input);
              const exit = yield* Effect.exit(effect);
              assert.equal(exit._tag, ending === "success" ? "Success" : "Failure");
              owner.release();
              owner.close();
              const stats = ledger.stats();
              assert.equal(stats.data, 0);
              assert.equal(stats.control, 0);
              assert.equal(stats.leases, 0);
              return exit._tag;
            });
            const expected = yield* traceOwners(execute(base.codec));
            const actual = yield* traceOwners(
              execute(makeCodecOwnership).pipe(Effect.provideService(RendererTraceSelection, policy))
            );
            assert.equal(actual.value, expected.value);
            assert.deepEqual(
              A.map(expected.records, (record) => record.name),
              direction === "encode" && ending === "invalid" ? [] : ["ElectronRpc.codec"]
            );
            assert.deepEqual(actual.records, policy === "Foundation" ? expected.records : []);
          })
        );
      }
    }
  }
});

for (const policy of ["Foundation", "LegacyCapability"] satisfies ReadonlyArray<
  typeof RendererTraceSelection.Service
>) {
  it.effect(`client codec uses constructed ${policy} with opposite caller policy`, () =>
    Effect.gen(function* () {
      const observed = yield* traceOwners(
        Effect.gen(function* () {
          const frames: string[] = [];
          const owner = yield* makeClientProtocol().pipe(
            Effect.provideService(DesktopRpcConnection, {
              session: "fixed-codec",
              listen: () => Effect.void,
              send: (frame) =>
                Effect.sync(() => {
                  frames.push(frame);
                }),
            })
          );
          const client = yield* owner
            .makeClient(DownloadsRpcs, { disableTracing: true })
            .pipe(Effect.provideService(RendererTraceSelection, policy));
          const call = yield* Effect.forkScoped(
            client["Downloads.UpdateDownloadInfo"]({ id: "item", updates: { title: "codec" } }).pipe(
              Effect.provideService(RendererTraceSelection, policy === "Foundation" ? "LegacyCapability" : "Foundation")
            )
          );
          yield* task;
          assert.equal(frames.length, 1);
          yield* Fiber.interrupt(call);
        }).pipe(Effect.scoped)
      );
      assert.equal(
        A.filter(observed.records, (span) => span.name === "ElectronRpc.codec").length,
        policy === "Foundation" ? 1 : 0
      );
      const packs = A.filter(observed.records, (span) => span.name === "RpcObservation.pack").length;
      assert.equal(packs > 0, policy === "Foundation");
    })
  );
}

it.layer(NodeServices.layer)((it) => {
  for (const policy of ["Foundation", "LegacyCapability"] satisfies ReadonlyArray<
    typeof RendererTraceSelection.Service
  >) {
    for (const scenario of [
      "response",
      "transport-failure",
      "force",
      "admission",
      "closed-record",
      "unauthorized",
      "authorization-defect",
    ] as const) {
      it.effect(`server tracing ${policy}/${scenario} retains authenticated lifetime policy`, () =>
        Effect.gen(function* () {
          const base = yield* makeTraceOwnerOracle();
          const execute = Effect.fnUntraced(function* (make: typeof makeServerProtocol) {
            return yield* Effect.scoped(
              Effect.gen(function* () {
                let receive: (frame: unknown, session: string, account: string) => void = () => {};
                const frames: string[] = [];
                const policies: string[] = [];
                const counts = { documentClosed: 0 };
                let authorizations = 0;
                const accepted = yield* Deferred.make<{
                  readonly id: number;
                  readonly headers: Readonly<Record<string, string>>;
                }>();
                const admission = makeAdmission();
                admission.connectNow("server-trace", "window");
                const owner = yield* make({
                  isStream: () => scenario === "force",
                  tracePolicy: () => policy,
                  encodeFailure: () => Effect.succeed({ _tag: "Failure", cause: [] }),
                }).pipe(
                  Effect.provideService(ElectronRpcAdmission, admission),
                  Effect.provideService(ElectronRpcWire, {
                    account: () => Effect.succeed("window"),
                    authorize: () =>
                      Effect.sync(() => {
                        authorizations++;
                        if (scenario === "authorization-defect") throw new Error("authorization failed");
                        return scenario !== "unauthorized";
                      }),
                    listen: (callback) =>
                      Effect.sync(() => {
                        receive = callback;
                      }),
                    send: (_session, frame) =>
                      Effect.sync(() => {
                        frames.push(frame);
                        const decoded = S.decodeResult(S.fromJsonString(Output))(frame);
                        if (Result.isFailure(decoded)) throw decoded.failure;
                        if (decoded.success.message._tag === "DocumentClosed") counts.documentClosed++;
                        if (scenario === "transport-failure" && decoded.success.message._tag === "Exit")
                          throw failure("TransportClosed");
                      }),
                  })
                );
                const run = yield* Effect.forkScoped(
                  owner.protocol.run((id, message) =>
                    Effect.gen(function* () {
                      if (message._tag !== "Request") return;
                      const headers = Record.fromEntries(message.headers);
                      const request = { id, headers };
                      if (scenario === "closed-record")
                        yield* owner.onRequest(
                          Effect.gen(function* () {
                            const selected = yield* Effect.serviceOption(RendererTraceSelection);
                            policies.push(Option.getOrElse(selected, () => "Foundation"));
                            if (scenario === "closed-record")
                              yield* owner.protocol.send(id, {
                                _tag: "Exit",
                                requestId: message.id,
                                exit: { _tag: "Success", value: "ok" },
                              });
                          }),
                          request
                        );
                      Deferred.doneUnsafe(accepted, Exit.succeed(request));
                    })
                  )
                );
                yield* task;
                // Admission failure uses an ended admission client before any
                // protocol request record or logical client is constructed.
                if (scenario === "admission") {
                  const held = yield* admission.admit({
                    session: "server-trace",
                    client: 1,
                    id: "held",
                    stream: false,
                    discard: false,
                  });
                  yield* admission.endInput("server-trace", 1);
                  yield* held.finalized;
                  yield* held.terminal;
                }
                const frame = yield* S.encodeEffect(S.fromJsonString(Input))({
                  version: 1,
                  session: "server-trace",
                  client: 1,
                  message: { _tag: "Request", id: "request", tag: "App.GetVersion", payload: {}, headers: [] },
                });
                receive(frame, "server-trace", "window");
                if (scenario !== "admission" && scenario !== "unauthorized" && scenario !== "authorization-defect") {
                  const request = yield* Deferred.await(accepted);
                  if (scenario === "response" || scenario === "transport-failure") {
                    yield* owner.protocol.send(request.id, {
                      _tag: "Exit",
                      requestId: "request",
                      exit: { _tag: "Success", value: "ok" },
                    });
                  } else if (scenario === "force") {
                    yield* owner.terminate({
                      session: "server-trace",
                      client: 1,
                      requestId: "request",
                      error: failure("RegistrationClosed"),
                    });
                  }
                  yield* owner.protocol.end(request.id);
                } else {
                  for (let turns = 0; turns < 20 && frames.length === 0; turns++) yield* task;
                }
                assert.ok(frames.length > 0);
                yield* Fiber.interrupt(run);
                return {
                  policies,
                  counts,
                  authorizations,
                  clients: owner.stats().clients,
                  executions: owner.stats().executions,
                  completedFrames: owner.stats().completedFrames,
                  kinds: yield* Effect.forEach(
                    frames,
                    (frame) =>
                      S.decodeEffect(S.fromJsonString(Output))(frame).pipe(Effect.map((value) => value.message._tag)),
                    { concurrency: 1 }
                  ),
                };
              })
            );
          });
          const expected = yield* traceOwners(execute(base.server));
          const actual = yield* traceOwners(execute(makeServerProtocol));
          assert.deepEqual(actual.value.kinds, expected.value.kinds);
          assert.equal(actual.value.authorizations, expected.value.authorizations);
          assert.deepEqual(actual.value.counts, expected.value.counts);
          assert.equal(actual.value.clients, 0);
          assert.equal(actual.value.executions, 0);
          assert.equal(actual.value.completedFrames, expected.value.completedFrames);
          assert.deepEqual(actual.value.policies, scenario === "closed-record" ? [policy] : []);
          if (policy === "Foundation" || scenario === "unauthorized")
            assert.deepEqual(actual.records, expected.records);
          else {
            for (const name of [
              "ElectronRpcServer.send",
              "ElectronRpcServer.drop",
              "ElectronRpcServer.reject",
              "ElectronRpcServer.response",
              "ElectronRpcServer.force",
              "ElectronRpcServer.terminate",
              "ElectronRpcAdmission.admit",
            ]) {
              const documentOrSetup: number =
                name === "ElectronRpcServer.send"
                  ? scenario === "transport-failure"
                    ? 2
                    : 1
                  : name === "ElectronRpcAdmission.admit" && scenario === "admission"
                    ? 1
                    : 0;
              assert.equal(A.filter(actual.records, (record) => record.name === name).length, documentOrSetup, name);
            }
            assert.ok(A.some(expected.records, (record) => record.name === "ElectronRpcServer.send"));
          }
        })
      );
    }
  }
});

it.layer(NodeServices.layer)((it) => {
  for (const tag of ["App.GetVersion", "Files.ReadClipboardFilePaths"]) {
    for (const scenario of ["success", "failure", "deferred", "no-parent", "unsampled", "missing-traceId"]) {
      it.effect(`server reconstruction ${tag}/${scenario}`, () =>
        Effect.gen(function* () {
          const base = yield* makeTraceOwnerOracle();
          const execute = Effect.fnUntraced(function* (make: typeof makeServerProtocol, candidate: boolean) {
            return yield* Effect.scoped(
              Effect.gen(function* () {
                let receive: (frame: unknown, session: string, account: string) => void = () => {};
                const completed = yield* Deferred.make<void>();
                const eventual = yield* Deferred.make<string, string>();
                const events: string[] = [];
                const admission = makeAdmission();
                admission.connectNow("request-trace", "window");
                const owner = yield* make({
                  isStream: () => false,
                  tracePolicy: (tag) => (tag === "App.GetVersion" ? "Foundation" : "LegacyCapability"),
                  encodeFailure: () => Effect.succeed(null),
                }).pipe(
                  Effect.provideService(ElectronRpcAdmission, admission),
                  Effect.provideService(ElectronRpcWire, {
                    authorize: () => Effect.succeed(true),
                    account: () => Effect.succeed("window"),
                    listen: (callback) =>
                      Effect.sync(() => {
                        receive = callback;
                      }),
                    send: (_session, frame) =>
                      S.decodeEffect(S.fromJsonString(Output))(frame).pipe(
                        Effect.orDie,
                        Effect.tap((value) =>
                          Effect.sync(() => {
                            if (value.message._tag === "Exit") {
                              events.push("reply");
                              Deferred.doneUnsafe(completed, Exit.void);
                            }
                          })
                        ),
                        Effect.asVoid
                      ),
                  })
                );
                const group = RpcGroup.make(Rpc.make(tag, { payload: S.Unknown, success: S.String, error: S.String }));
                const handlers = yield* Layer.build(
                  group.toLayerHandler(tag, () => {
                    events.push("construct");
                    const runHandler = Effect.fnUntraced(function* (): Effect.fn.Return<
                      string | Deferred.Deferred<string, string>,
                      string
                    > {
                      events.push("run");
                      if (scenario === "failure") return yield* Effect.fail("failed");
                      if (scenario === "deferred") return eventual;
                      return "ok";
                    });
                    return runHandler();
                  })
                );
                const run = yield* Effect.forkScoped(
                  RpcServer.make(group, {
                    disableFatalDefects: true,
                    disableTracing: candidate,
                    onRequest: candidate ? owner.traceRequest : owner.onRequest,
                  }).pipe(Effect.provideContext(handlers), Effect.provideService(RpcServer.Protocol, owner.protocol))
                );
                yield* task;
                const frame = yield* S.encodeEffect(S.fromJsonString(Input))({
                  version: 1,
                  session: "request-trace",
                  client: 1,
                  message: {
                    _tag: "Request",
                    id: "request",
                    tag,
                    payload: {},
                    headers: [],
                    ...(scenario === "missing-traceId" || scenario === "no-parent"
                      ? {}
                      : { traceId: "0123456789abcdef0123456789abcdef" }),
                    ...(scenario === "no-parent"
                      ? {}
                      : { spanId: "0123456789abcdef", sampled: scenario !== "unsampled" }),
                  },
                });
                receive(frame, "request-trace", "window");
                if (scenario === "deferred") {
                  yield* task;
                  yield* Deferred.succeed(eventual, "later");
                }
                if (scenario !== "deferred") yield* Deferred.await(completed);
                yield* task;
                yield* Fiber.interrupt(run);
                return events;
              })
            );
          });
          const expected = yield* traceOwners(execute(base.server, false));
          const actual = yield* traceOwners(execute(makeServerProtocol, true));
          assert.deepEqual(actual.value, expected.value);
          if (tag === "App.GetVersion" && scenario === "missing-traceId") {
            const baselineSpan = Option.getOrUndefined(A.findFirst(expected.records, (record) => record.name === tag));
            const candidateSpan = Option.getOrUndefined(A.findFirst(actual.records, (record) => record.name === tag));
            assert.ok(baselineSpan !== undefined && candidateSpan !== undefined);
            assert.deepEqual(baselineSpan.parent, Option.some("external"));
            assert.deepEqual(
              baselineSpan.externalParent,
              Option.some({ traceId: undefined, spanId: "0123456789abcdef", sampled: true })
            );
            assert.deepEqual(
              candidateSpan.parent,
              Option.none(),
              "the malformed request must not inherit the document parent"
            );
            assert.deepEqual(candidateSpan.externalParent, Option.none());
            assert.deepEqual(baselineSpan.links, [{ name: "ElectronRpcServer.document", attributes: {} }]);
            assert.deepEqual(
              actual.records,
              A.map(expected.records, (record) =>
                record === baselineSpan ? { ...record, parent: Option.none(), externalParent: Option.none() } : record
              )
            );
            const root = Option.getOrUndefined(A.findFirst(actual.spans, (span) => span.name === tag));
            const document = Option.getOrUndefined(
              A.findFirst(actual.spans, (span) => span.name === "ElectronRpcServer.document")
            );
            assert.ok(root !== undefined && document !== undefined);
            assert.equal(root.links[0]?.span, document);
            assert.match(root.traceId, /^[0-9a-f]{32}$/);
            assert.notEqual(root.traceId, document.traceId);
          } else if (tag === "App.GetVersion") {
            assert.deepEqual(actual.records, expected.records);
            const requestSpan = A.findFirst(actual.records, (record) => record.name === tag);
            assert.ok(Option.isSome(requestSpan));
            if (Option.isSome(requestSpan)) {
              assert.equal(requestSpan.value.kind, "server");
              const span = Option.getOrUndefined(A.findFirst(actual.spans, (entry) => entry.name === tag));
              const baseSpan = Option.getOrUndefined(A.findFirst(expected.spans, (entry) => entry.name === tag));
              assert.ok(span !== undefined && baseSpan !== undefined);
              assert.equal(span.sampled, baseSpan.sampled);
              if (scenario === "unsampled") assert.equal(span.sampled, false);
              assert.deepEqual(requestSpan.value.attributes, [
                ["rpc.system.name", "effect_rpc"],
                ["rpc.method", tag],
              ]);
            }
          } else {
            assert.equal(
              A.some(actual.records, (record) => record.name === tag),
              false
            );
            assert.ok(A.some(expected.records, (record) => record.name === tag));
          }
        })
      );
    }
  }
});
