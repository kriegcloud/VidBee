import { assert, describe, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as S from "effect/Schema";
import { layer } from "../src/main/lib/VideoWindows.layer.js";
import { VideoWindows, VideoWindowsHost } from "../src/main/lib/VideoWindows.service.js";
import { DesktopOperationError } from "../src/shared/DesktopOperation.errors.js";
import { videoWindowHash } from "../src/shared/VideoWindow.model.js";
import type { VideoWindowsShape } from "../src/main/lib/VideoWindows.service.js";
import type { VideoWindowOpen } from "../src/shared/VideoWindow.model.js";

const request = (path: string, newWindow = false): VideoWindowOpen => ({
  newWindow,
  play: null,
  source: { _tag: "Folder", path, recursive: true },
});
const hash = (path: string) => videoWindowHash({ play: null, source: { _tag: "Folder", path, recursive: true } });

class HostError extends S.TaggedError<HostError, { readonly brand: unique symbol }>()("HostError", {
  message: S.String,
}) {}

/** Windows that remember what they were asked to show. `gone` are closed without a report. */
const fixture = Effect.gen(function* () {
  const calls = yield* Ref.make<ReadonlyArray<string>>([]);
  const gone = yield* Ref.make<ReadonlyArray<number>>([]);
  const next = yield* Ref.make(1);
  const log = (line: string) => Ref.update(calls, A.append(line));
  const start = (create: (id: number) => Effect.Effect<void, HostError>) =>
    Layer.build(
      Layer.provide(
        layer,
        Layer.succeed(VideoWindowsHost, {
          create: Effect.fnUntraced(function* (address) {
            const id = yield* Ref.getAndUpdate(next, (last) => last + 1);
            yield* create(id);
            yield* log(`create ${id} ${address}`);
            return id;
          }),
          show: Effect.fnUntraced(function* (id, address) {
            const closed = yield* Ref.get(gone);
            if (A.contains(closed, id)) return yield* HostError.make({ message: "gone" });
            yield* log(`show ${id} ${address}`);
          }),
        })
      )
    ).pipe(Effect.map(Context.get(VideoWindows)));
  const windows = yield* start(() => Effect.void);
  const expectCalls = Effect.fnUntraced(function* (expected: ReadonlyArray<string>) {
    const seen = yield* Ref.getAndSet(calls, []);
    assert.deepStrictEqual(seen, expected);
  });
  return { expectCalls, gone, start, windows };
});
const expectCount = Effect.fnUntraced(function* (windows: VideoWindowsShape, expected: number) {
  const count = yield* windows.count;
  assert.strictEqual(count, expected);
});

describe("VideoWindows", () => {
  it.effect("shows the next request in the open window", () =>
    Effect.gen(function* () {
      const { expectCalls, windows } = yield* fixture;
      yield* expectCount(windows, 0);
      yield* windows.open(request("/a"));
      yield* windows.open(request("/b"));
      yield* expectCalls([`create 1 ${hash("/a")}`, `show 1 ${hash("/b")}`]);
      yield* expectCount(windows, 1);
    })
  );

  it.effect("makes another window when the request asks for one", () =>
    Effect.gen(function* () {
      const { expectCalls, windows } = yield* fixture;
      yield* windows.open(request("/a", true));
      yield* windows.open(request("/b", true));
      yield* windows.open(request("/c"));
      yield* expectCalls([`create 1 ${hash("/a")}`, `create 2 ${hash("/b")}`, `show 2 ${hash("/c")}`]);
      yield* expectCount(windows, 2);
    })
  );

  it.effect("prefers the window that had the focus last", () =>
    Effect.gen(function* () {
      const { expectCalls, windows } = yield* fixture;
      yield* windows.open(request("/a", true));
      yield* windows.open(request("/b", true));
      yield* windows.open(request("/c", true));
      yield* windows.used(1);
      yield* windows.open(request("/d"));
      yield* expectCalls([
        `create 1 ${hash("/a")}`,
        `create 2 ${hash("/b")}`,
        `create 3 ${hash("/c")}`,
        `show 1 ${hash("/d")}`,
      ]);
      yield* windows.closed(1);
      yield* windows.open(request("/e"));
      yield* expectCalls([`show 3 ${hash("/e")}`]);
    })
  );

  it.effect("uses the last window again when twelve are open, even for a request for a new one", () =>
    Effect.gen(function* () {
      const { expectCalls, windows } = yield* fixture;
      const ids = A.range(1, 12);
      yield* Effect.forEach(ids, (id) => windows.open(request(`/${id}`, true)), { concurrency: 1, discard: true });
      yield* expectCalls(A.map(ids, (id) => `create ${id} ${hash(`/${id}`)}`));
      yield* windows.used(5);
      yield* windows.open(request("/a", true));
      yield* expectCalls([`show 5 ${hash("/a")}`]);
      yield* expectCount(windows, 12);
      yield* windows.closed(7);
      yield* windows.open(request("/b", true));
      yield* expectCalls([`create 13 ${hash("/b")}`]);
    })
  );

  it.effect("forgets closed windows and ignores windows it does not know", () =>
    Effect.gen(function* () {
      const { expectCalls, windows } = yield* fixture;
      yield* windows.open(request("/a"));
      yield* windows.used(99);
      yield* windows.closed(98);
      yield* expectCount(windows, 1);
      yield* windows.closed(1);
      yield* windows.used(1);
      yield* expectCount(windows, 0);
      yield* windows.open(request("/b"));
      yield* expectCalls([`create 1 ${hash("/a")}`, `create 2 ${hash("/b")}`]);
    })
  );

  it.effect("makes a new window when the last one is gone without a report", () =>
    Effect.gen(function* () {
      const { expectCalls, gone, windows } = yield* fixture;
      yield* windows.open(request("/a"));
      yield* Ref.set(gone, [1]);
      yield* windows.open(request("/b"));
      yield* expectCalls([`create 1 ${hash("/a")}`, `create 2 ${hash("/b")}`]);
      yield* expectCount(windows, 1);
    })
  );

  it.effect("puts two quick opens in one window", () =>
    Effect.gen(function* () {
      const { expectCalls, start } = yield* fixture;
      const release = yield* Deferred.make<void>();
      const windows = yield* start(() => Deferred.await(release));
      const first = yield* Effect.forkChild(windows.open(request("/a")), { startImmediately: true });
      const second = yield* Effect.forkChild(windows.open(request("/b")), { startImmediately: true });
      yield* expectCount(windows, 0);
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.joinAll([first, second]);
      yield* expectCalls([`create 1 ${hash("/a")}`, `show 1 ${hash("/b")}`]);
    })
  );

  it.effect("reports a window that cannot be made and stays usable", () =>
    Effect.gen(function* () {
      const { expectCalls, start } = yield* fixture;
      const windows = yield* start((id) => (id === 1 ? HostError.make({ message: "no display" }) : Effect.void));
      const failure = yield* Effect.flip(windows.open(request("/a")));
      assert.deepStrictEqual(
        failure,
        DesktopOperationError.make({ message: "no display", operation: "LocalVideos.Open" })
      );
      yield* expectCount(windows, 0);
      yield* windows.open(request("/a"));
      yield* expectCalls([`create 2 ${hash("/a")}`]);
    })
  );
});
