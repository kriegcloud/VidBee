import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import { vi } from "vitest";
import { makeQualifiedSherpaNativeLoader, SherpaLive } from "../../src/Sherpa.driver.js";
import { Sherpa, SherpaLoader } from "../../src/Sherpa.service.js";
import { speechDenoiseConfig } from "../../src/SpeechDenoise.model.js";
import { TranscriptionTime } from "../../src/TranscriptionTime.service.js";
import type { HostFailure } from "../../src/Transcription.errors.js";

const trace: string[] = [];
let elapsed = 0;
let result: unknown = { text: "fixture", tokens: ["fixture"], timestamps: [0], extra: true };
let thrown: Error | undefined;
class FakeRecognizer {
  createStream() {
    trace.push("createStream");
    elapsed += 10;
    return {
      acceptWaveform: () => {
        trace.push("acceptWaveform");
        elapsed += 20;
      },
      inputFinished: () => {
        trace.push("inputFinished");
        elapsed += 5;
      },
    };
  }
  decode() {
    trace.push("decode");
    elapsed += 94;
    if (thrown !== undefined) throw thrown;
  }
  getResult() {
    trace.push("getResult");
    elapsed += 40;
    return result;
  }
}
class FakeVad {
  acceptWaveform() {}
  isEmpty() {
    return true;
  }
  front() {
    return {};
  }
  pop() {}
  flush() {}
}
class FakeDiarizer {
  process() {
    return [];
  }
}
/** Gives every piece back one piece later, like the real one. */
class FakeDenoiser {
  readonly sampleRate = 48_000;
  private last: Float32Array | undefined;
  reset() {
    this.last = undefined;
  }
  run({
    enableExternalBuffer,
    sampleRate,
    samples,
  }: {
    enableExternalBuffer?: boolean;
    sampleRate: number;
    samples: Float32Array;
  }): unknown {
    expect({ enableExternalBuffer, sampleRate }).toEqual({ enableExternalBuffer: false, sampleRate: 48_000 });
    if (samples.length === 1) return { samples: "broken" };
    const cleaned = this.last ?? new Float32Array();
    this.last = samples;
    return { sampleRate, samples: cleaned };
  }
}
const loader = Layer.succeed(SherpaLoader, {
  load: Effect.succeed({
    OfflineRecognizer: FakeRecognizer,
    Vad: FakeVad,
    OfflineSpeakerDiarization: FakeDiarizer,
    OnlineSpeechDenoiser: FakeDenoiser,
  }),
  readResult: (recognizer, stream) => recognizer.getResult(stream),
});
const time = Layer.succeed(TranscriptionTime, {
  now: Effect.succeed(0),
  monotonicMillis: Effect.sync(() => elapsed),
  readMonotonicMillis: () => {
    trace.push("clock");
    return elapsed;
  },
  sleep: Effect.fn("test.sleep")(() => Effect.void),
  after: Effect.fn("test.after")(() => Effect.succeed(Effect.void)),
  every: Effect.fn("test.every")(() => Effect.succeed(Effect.void)),
  microtask: Effect.fn("test.microtask")((action: Effect.Effect<void, HostFailure>) => action),
});
layer(SherpaLive.pipe(Layer.provide(Layer.mergeAll(loader, time))))((it) => {
  it.effect("measures synchronous decode only and preserves ordinary/probe call distinction", () =>
    Effect.gen(function* () {
      const sherpa = yield* Sherpa;
      const session = yield* sherpa.recognizer({});
      trace.length = 0;
      elapsed = 0;
      const duration = yield* session.probe(new Float32Array(4800));
      expect(duration).toBe(94);
      expect(trace).toEqual([
        "createStream",
        "acceptWaveform",
        "inputFinished",
        "clock",
        "decode",
        "clock",
        "getResult",
      ]);
      trace.length = 0;
      const decoded = yield* session.decode({ sampleRate: 16000, samples: new Float32Array(1) });
      expect(decoded.text).toBe("fixture");
      expect(trace).toEqual(["createStream", "acceptWaveform", "decode", "getResult"]);
    })
  );
  it.effect("cleans a sound piece by piece and forgets it after a reset", () =>
    Effect.gen(function* () {
      const sherpa = yield* Sherpa;
      const session = yield* sherpa.denoiser(speechDenoiseConfig("model.onnx"));
      const first = Float32Array.of(1, 2);
      const nothing = yield* session.run(first);
      const second = yield* session.run(Float32Array.of(3, 4));
      yield* session.reset;
      const afterReset = yield* session.run(first);
      expect([nothing.length, second, afterReset.length]).toEqual([0, first, 0]);
      const broken = yield* session.run(new Float32Array(1)).pipe(Effect.flip);
      expect(broken._tag).toBe("BoundaryDecodeError");
    })
  );
  it.effect("rejects malformed native observations and preserves thrown addon identity", () =>
    Effect.gen(function* () {
      const sherpa = yield* Sherpa;
      const session = yield* sherpa.recognizer({});
      result = { text: 7 };
      const malformed = yield* session.decode({ sampleRate: 16000, samples: new Float32Array(1) }).pipe(Effect.result);
      expect(Result.isFailure(malformed)).toBe(true);
      if (Result.isFailure(malformed)) expect(malformed.failure._tag).toBe("BoundaryDecodeError");
      result = {};
      const issue = new Error("native decode fixture");
      thrown = issue;
      const failed = yield* session.decode({ sampleRate: 16000, samples: new Float32Array(1) }).pipe(Effect.result);
      thrown = undefined;
      expect(Result.isFailure(failed)).toBe(true);
      if (Result.isFailure(failed)) expect(failed.failure.cause).toBe(issue);
    })
  );
});

const abiFixture = vi.hoisted(() => ({ raw: "", handles: [] as unknown[] }));
vi.mock("sherpa-onnx-node", () => ({
  default: {
    OfflineRecognizer: class extends FakeRecognizer {
      override createStream() {
        return { ...super.createStream(), handle: "fixture stream" };
      }
    },
    Vad: FakeVad,
    OfflineSpeakerDiarization: FakeDiarizer,
  },
}));
vi.mock("sherpa-onnx-node/addon.js", () => ({
  default: {
    getOfflineStreamResultAsJson: (handle: unknown) => {
      abiFixture.handles.push(handle);
      return abiFixture.raw;
    },
  },
}));

const broken = '{"text":"two\nlines","extra":true}';
const repaired = '{"text":"two\\nlines","extra":true}';
const invalid = '{"text":';
const syntaxFailure = new SyntaxError("Unexpected end of JSON input");
const parseInputs: string[] = [];
const qualifiedLoader = makeQualifiedSherpaNativeLoader((input) => {
  parseInputs.push(input);
  if (input === broken) throw new SyntaxError("Bad control character in string literal in JSON");
  if (input === repaired) return { text: "two\nlines", extra: true };
  throw syntaxFailure;
});

layer(SherpaLive.pipe(Layer.provide(Layer.mergeAll(qualifiedLoader, time))))((it) => {
  it.effect("uses the injected parser for actual raw ABI output in the qualified loader", () =>
    Effect.gen(function* () {
      const sherpa = yield* Sherpa;
      const session = yield* sherpa.recognizer({});
      abiFixture.raw = broken;
      const wave = { sampleRate: 16000, samples: new Float32Array(1) };
      const decoded = yield* session.decode(wave);
      expect(decoded).toEqual({ text: "two\nlines", extra: true });
      expect(parseInputs).toEqual([broken, repaired]);
      abiFixture.raw = invalid;
      const failed = yield* session.decode(wave).pipe(Effect.result);
      expect(Result.isFailure(failed) && failed.failure._tag === "HostFailure" && failed.failure.cause).toBe(
        syntaxFailure
      );
      expect(parseInputs).toEqual([broken, repaired, invalid]);
      expect(abiFixture.handles).toEqual(["fixture stream", "fixture stream"]);
    })
  );
});
