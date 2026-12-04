import { expect, layer as testLayer } from "@effect/vitest";
import { ProcessRequests } from "@vidbee/task-queue/ProcessControl.service";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Tracer from "effect/Tracer";
import { DownloadProcess, RawProcessPrimitive } from "../src/DownloadProcess.service.js";
import { layer, rawLayer } from "../src/Process.driver.js";
import type { ProcessSpec } from "../src/Process.model.js";

const spec: ProcessSpec = {
  command: "fixture",
  argv: [],
  env: undefined,
  extendEnv: false,
  cwd: undefined,
  detached: false,
  windowsHide: true,
  stdin: "ignore",
  stdout: "ignore",
  stderr: "ignore",
};
const requests = Layer.succeed(ProcessRequests, {
  pid: Effect.fn("fixture.pid")(() => Effect.void),
  group: Effect.fn("fixture.group")(() => Effect.void),
  tree: Effect.fn("fixture.tree")(() => Effect.void),
});
const stock = Layer.succeed(
  ChildProcessSpawner.ChildProcessSpawner,
  ChildProcessSpawner.make(Effect.fn("fixture.stock")(() => Effect.die("stock-selected")))
);
const raw = Layer.succeed(
  RawProcessPrimitive,
  DownloadProcess.of({
    start: Effect.fn("fixture.raw")(() => Effect.die("raw-selected")),
  })
);
const sink = { abort: Effect.void, emit: Effect.fn("fixture.emit")(() => Effect.void) };

testLayer(layer.pipe(Layer.provideMerge(Layer.mergeAll(requests, stock, raw))))("stock layer", (it) => {
  it.effect("rawLifecycle false stays on the stock spawner while a raw primitive is provided", () =>
    Effect.gen(function* () {
      const service = yield* DownloadProcess;
      const result = yield* Effect.exit(service.start({ ...spec, rawLifecycle: false }, sink));
      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure") expect(String(result.cause)).toContain("stock-selected");
    })
  );
});

testLayer(rawLayer.pipe(Layer.provideMerge(Layer.mergeAll(requests, stock, raw))))("raw layer", (it) => {
  it.effect("rawLifecycle true uses the required raw primitive", () =>
    Effect.gen(function* () {
      const service = yield* DownloadProcess;
      const result = yield* Effect.exit(service.start({ ...spec, rawLifecycle: true }, sink));
      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure") expect(String(result.cause)).toContain("raw-selected");
    })
  );
  it.effect("rawLifecycle false stays on the stock spawner", () =>
    Effect.gen(function* () {
      const service = yield* DownloadProcess;
      const result = yield* Effect.exit(service.start({ ...spec, rawLifecycle: false }, sink));
      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure") expect(String(result.cause)).toContain("stock-selected");
    })
  );
  it.effect("rawLifecycle omitted stays on the stock spawner and spans DownloadProcess.start", () =>
    Effect.gen(function* () {
      const names: Array<string> = [];
      const tracer = Tracer.make({
        span(options) {
          names.push(options.name);
          return new Tracer.NativeSpan(options);
        },
      });
      const service = yield* DownloadProcess;
      const result = yield* Effect.withTracer(Effect.exit(service.start(spec, sink)), tracer);
      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure") expect(String(result.cause)).toContain("stock-selected");
      expect(names[0]).toBe("DownloadProcess.start");
    })
  );
});
