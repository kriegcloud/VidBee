import { expect, it } from "@effect/vitest";
import { CloudTranscription } from "@vidbee/transcription/CloudTranscription.service";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as R from "effect/Record";
import { cloudSubtitleEvidence } from "../../src/main/lib/CloudSubtitleEvidence.model.js";
import {
  readCloudCatalog,
  readCloudClip,
  readCloudRetryFailure,
} from "../../src/main/lib/DesktopCloudTranscription.driver.js";
import { desktopCloudTranscriptionLayer } from "../../src/main/lib/DesktopCloudTranscription.layer.js";
import { DesktopCloudTranscription } from "../../src/main/lib/DesktopTranscript.service.js";
import type { CloudRunInput } from "@vidbee/transcription/CloudRun.model";
import type { CloudRunSink } from "@vidbee/transcription/CloudTranscription.service";
import type { DesktopCloudHost } from "../../src/main/lib/DesktopCloudTranscription.layer.js";

const session = { accountId: "user", cookie: "fixture", baseUrl: "https://fixture.invalid" };
const upload = { requestId: "clip", modelId: "model", text: "Word", credits: 1, language: 9 };
const input = { taskId: "task", sourceFilePath: "clip.wav", modelId: "model", signal: new AbortController().signal };
const output = {
  resultKind: "no-speech",
  language: 9,
  sourceKind: "asr",
  modelVersion: "cloud:model",
  asrTier: "cloud:model",
  speakers: [],
  segments: [],
} as const;

it("retains original JavaScript null-property failures for catalog and clip responses", () => {
  const read = (status: number) =>
    readCloudClip({ requestId: "clip", modelId: "model", response: new Response(null, { status }), raw: null });
  for (const [readBoundary, property] of [
    [() => readCloudCatalog(null), "models"],
    [() => readCloudCatalog({ defaultModelId: "a", models: [null] }), "id"],
    [() => read(200), "requestId"],
    [() => read(429), "error"],
    [() => readCloudRetryFailure(null), "code"],
  ] as const) {
    expect(readBoundary).toThrow(TypeError);
    expect(readBoundary).toThrow(new RegExp(`reading '${property}'|\\.${property}'`));
  }
});

it("reads catalog getters in the legacy order without replacing the receiver", () => {
  const order: string[] = [];
  const model = {
    get id() {
      order.push("id");
      return "a";
    },
    get name() {
      order.push("name");
      return "";
    },
    get creditsPerSecond() {
      order.push("credits");
      return 1;
    },
  };
  const catalog = {
    get models() {
      order.push("models");
      return [model];
    },
    get defaultModelId() {
      order.push("default");
      return "a";
    },
  };
  expect(readCloudCatalog(catalog)).toBe(catalog);
  expect(order).toEqual([
    "models",
    "models",
    "models",
    "models",
    "id",
    "default",
    "models",
    "id",
    "name",
    "credits",
    "credits",
  ]);
});

it("reads non-OK body error before code, status, and retry header and keeps getter failures", () => {
  const order: string[] = [];
  const response = new (class extends Response {
    override get ok() {
      order.push("ok");
      return false;
    }
    override get status() {
      order.push("status");
      return 429;
    }
    override get headers() {
      order.push("headers");
      return new Headers({ "Retry-After": "1.5" });
    }
  })();
  const failure = new Error("fixture getter");
  const raw = {
    get error() {
      order.push("error");
      return "fixture rate limit";
    },
    get code() {
      order.push("code");
      return "rate_limit";
    },
  };
  const readFailure = (raw: unknown): unknown => {
    try {
      readCloudClip({ requestId: "clip", modelId: "model", response, raw });
      return undefined;
    } catch (error) {
      return error;
    }
  };
  expect(readFailure(raw)).toMatchObject({
    message: "fixture rate limit",
    code: "rate_limit",
    status: 429,
    retryAfterMs: 1500,
  });
  expect(order).toEqual(["ok", "error", "code", "status", "headers"]);
  expect(
    readFailure({
      get error() {
        throw failure;
      },
    })
  ).toBe(failure);
  expect(order).toEqual(["ok", "error", "code", "status", "headers", "ok"]);
});

it.effect("keeps originally accepted raw catalogs independent of the dense RPC wire codec", () =>
  Effect.gen(function* () {
    const metadata = { retained: undefined, infinite: Number.POSITIVE_INFINITY };
    const model = {
      id: "a",
      get name() {
        return "";
      },
      creditsPerSecond: 1,
      metadata,
    };
    const models = Object.assign([model], { metadata });
    const original = { defaultModelId: "a", models, metadata };
    const unused = Effect.die("Unexpected cloud run");
    const context = yield* Layer.build(
      desktopCloudTranscriptionLayer({
        catalogSession: Effect.succeed(session),
        catalogResponse: () => Effect.succeed(new Response("unused")),
        json: () => Effect.succeed(original),
        attachCancellation: () => unused,
        ffmpegPath: unused,
        refreshCredits: unused,
        session: unused,
        upload: () => unused,
        workRoot: unused,
      }).pipe(
        Layer.provide(
          Layer.succeed(CloudTranscription, {
            run: Effect.fnUntraced(function* () {
              return yield* unused;
            }),
          })
        )
      )
    );
    const catalog = yield* Context.get(context, DesktopCloudTranscription).loadCloudTranscriptionModels;
    expect(catalog).toBe(original);
    expect(catalog.models).toBe(models);
    expect(catalog.models[0]).toBe(model);
  })
);

it("publishes matching subtitle segments and preserves own absent provenance fields", () => {
  const input = {
    agentModelVersion: "agent-subtitles-v1",
    record: {
      modelVersion: "agent-subtitles-v1",
      updatedAt: 1,
      createdAt: 1,
      sourceKind: "captions",
      language: "ai_en",
      segments: [
        {
          id: "cue",
          startMs: 100,
          endMs: 1250,
          text: " Caption ",
          speakerId: null,
          confidence: null,
          sortIndex: 0,
          words: [],
        },
      ],
    },
    sources: [{ selected: true, auto: true, key: "caption", kind: "captions", language: "en", languageCode: "en" }],
    task: undefined,
  } satisfies Omit<Parameters<typeof cloudSubtitleEvidence>[0], "text">;
  const matching = cloudSubtitleEvidence({ ...input, text: " Caption " });
  expect(matching).toMatchObject({ edited: true, privateContext: true, track: "automatic", language: "en" });
  expect(matching.segments).toEqual([{ text: "Caption", start: 0.1, end: 1.25 }]);
  const matchedFields: Record<string, unknown> = matching;
  const changedFields: Record<string, unknown> = cloudSubtitleEvidence({ ...input, text: "edited" });
  expect(R.has(matchedFields, "duration")).toBe(true);
  expect(R.has(changedFields, "segments")).toBe(false);
});

it.effect("uses one captured desktop session and preserves fresh response identity and credit publication order", () =>
  Effect.gen(function* () {
    const trace: string[] = [];
    const mark = (value: string) =>
      Effect.sync(() => {
        trace.push(value);
      });
    const host: DesktopCloudHost = {
      catalogSession: Effect.succeed(session),
      session: mark("session").pipe(Effect.as(session)),
      catalogResponse: () => Effect.die("Unexpected catalog"),
      upload: ({ session: captured, requestId }) => {
        expect(captured).toBe(session);
        expect(requestId).toBe("clip");
        return mark("upload").pipe(Effect.as(new Response("unused")));
      },
      json: () => mark("json").pipe(Effect.as(upload)),
      attachCancellation: () => mark("listen").pipe(Effect.as(mark("unlisten"))),
      ffmpegPath: mark("ffmpeg").pipe(Effect.as("ffmpeg")),
      workRoot: Effect.succeed("scratch"),
      refreshCredits: mark("credits"),
    };
    const packageRunner = Layer.succeed(CloudTranscription, {
      run: Effect.fnUntraced(function* (runInput: CloudRunInput, sink: CloudRunSink) {
        expect(runInput.accountId).toBe(session.accountId);
        const accepted = yield* sink.transcribe(new Uint8Array(), "clip", runInput.signal);
        expect(accepted).toBe(upload);
        return { cleanup: Effect.void, durationMs: 1, result: { ...output, speakers: [], segments: [] } };
      }),
    });
    const context = yield* Layer.build(desktopCloudTranscriptionLayer(host).pipe(Layer.provide(packageRunner)));
    const { runDesktopCloudTranscription } = Context.get(context, DesktopCloudTranscription);
    const result = yield* runDesktopCloudTranscription(input, {
      partial: () => Effect.void,
      progress: () => Effect.void,
    });
    expect(result._tag).toBe("CloudObserved");
    expect(result.result.language).toBe(9);
    expect(trace).toEqual(["session", "ffmpeg", "listen", "upload", "json", "credits", "unlisten", "credits"]);
  })
);
