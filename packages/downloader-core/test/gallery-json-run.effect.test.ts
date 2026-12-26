import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Str from "effect/String";
import { DownloadHost } from "../src/DownloadHost.service.js";
import { DownloadProcess } from "../src/DownloadProcess.service.js";
import { runGalleryDlJson } from "../src/gallery-dl-json-run.js";
import type { ProcessSink } from "../src/DownloadProcess.service.js";
import type { ProcessSpec } from "../src/Process.model.js";

const MIB = 1024 * 1024;
const host = Layer.succeed(DownloadHost, {
  platform: () => "linux",
  homeDirectory: () => "/fixture",
  tempDirectory: () => "/fixture",
  environment: () => ({}),
  setEnvironment: Effect.fn("fixture.setEnvironment")(() => Effect.void),
  makeAbortController: () => new AbortController(),
  uuid: () => "fixture",
});
/** A process that has printed `chunks` and closed before the caller sees it. */
const printing = (chunks: ReadonlyArray<string>) =>
  Layer.succeed(DownloadProcess, {
    start: Effect.fn("fixture.start")(function* (_spec: ProcessSpec, sink: ProcessSink) {
      const utf8 = new TextEncoder();
      for (const chunk of chunks) yield* sink.emit({ _tag: "stdout", chunk: utf8.encode(chunk) });
      yield* sink.emit({ _tag: "complete", outcome: { _tag: "Raw", code: 0, signal: null, killed: false } });
      return {
        _tag: "Acquired" as const,
        run: {
          pid: 1,
          writeStdin: (_bytes: Uint8Array) => Effect.void,
          observeClose: Effect.void,
          signalChild: Effect.fn("fixture.signalChild")(() => Effect.void),
          signalPid: Effect.fn("fixture.signalPid")(() => Effect.void),
          signalGroup: Effect.fn("fixture.signalGroup")(() => Effect.void),
          signalTree: Effect.fn("fixture.signalTree")(() => Effect.void),
        },
      };
    }),
  });

layer(Layer.merge(host, printing(["one\ntw", "o\nthree"])))((it) => {
  it.effect("a caller that reads the lines does not also keep the whole output", () =>
    Effect.gen(function* () {
      const signal = yield* Effect.abortSignal;
      const lines: string[] = [];
      const onLine = (line: string) =>
        Effect.sync(() => {
          lines.push(line);
        });
      const read = yield* runGalleryDlJson("fixture", [], signal, "Fixture", onLine);
      expect(lines).toEqual(["one", "two", "three"]);
      expect(read).toEqual({ stdout: "", stderr: "", error: undefined, complete: true });
      const both = yield* runGalleryDlJson("fixture", [], signal, "Fixture", onLine, true);
      expect(both.stdout).toBe("one\ntwo\nthree");
      const whole = yield* runGalleryDlJson("fixture", [], signal, "Fixture");
      expect(whole.stdout).toBe("one\ntwo\nthree");
    })
  );
});

const half = `${Str.repeat(16 * MIB - 1)("x")}\n`;
layer(Layer.merge(host, printing([half, half, "y\n"])))((it) => {
  it.effect("the output limit still counts text that is not kept", () =>
    Effect.gen(function* () {
      const signal = yield* Effect.abortSignal;
      let lines = 0;
      const result = yield* runGalleryDlJson("fixture", [], signal, "Fixture", () =>
        Effect.sync(() => {
          lines += 1;
        })
      );
      expect(result.complete).toBe(false);
      expect(result.error).toBe("Fixture mapping exceeded its output limit.");
      expect(lines).toBe(2);
    })
  );
});
