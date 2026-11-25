import { strict as assert } from "node:assert";
import { it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { SurfacedDownloadStatus, shouldSurfaceQueuedDownload } from "../src/main/lib/download-queue-events.js";

it.effect("it.effect runs failing effects", () =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(Effect.die("DownloadsD1.plant"));
    assert.ok(Exit.isFailure(exit));
  })
);

it.effect("shouldSurfaceQueuedDownload matches base queue surfacing", () =>
  Effect.sync(() => {
    const expected = [
      [null, true],
      ["failed", true],
      ["cancelled", true],
      ["paused", false],
      ["running", false],
      ["queued", false],
    ] as const;
    for (const [status, surface] of expected) {
      assert.equal(shouldSurfaceQueuedDownload(status), surface, String(status));
    }
    assert.equal(shouldSurfaceQueuedDownload(null), true);
    assert.equal(shouldSurfaceQueuedDownload("cancelled"), true);
    assert.equal(shouldSurfaceQueuedDownload("failed"), true);
    assert.ok(SurfacedDownloadStatus.literals.includes("cancelled"));
    assert.equal(A.length(expected), 6);
  })
);
