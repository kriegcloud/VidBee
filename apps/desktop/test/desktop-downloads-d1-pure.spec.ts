import { strict as assert } from "node:assert";
import { it } from "@effect/vitest";
import { OneClickContainerOption } from "@vidbee/downloader-core/format-preferences";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as S from "effect/Schema";
import { SurfacedDownloadStatus, shouldSurfaceQueuedDownload } from "../src/main/lib/download-queue-events.js";
import { DownloadOptions, PlaylistDownloadOptions } from "../src/shared/Downloads.model.js";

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

it.effect("download option wire contracts carry every container preference the application offers", () =>
  Effect.gen(function* () {
    assert.deepEqual([...OneClickContainerOption.literals], ["auto", "mp4", "mkv", "webm", "original"]);
    for (const containerFormat of OneClickContainerOption.literals) {
      const single = yield* S.encodeUnknownEffect(DownloadOptions)({
        url: "https://fixture.invalid/v",
        type: "video",
        containerFormat,
      });
      const decodedSingle = yield* S.decodeEffect(DownloadOptions)(single);
      assert.equal(decodedSingle.containerFormat, containerFormat);
      const playlist = yield* S.encodeUnknownEffect(PlaylistDownloadOptions)({
        url: "https://fixture.invalid/p",
        type: "video",
        containerFormat,
      });
      const decodedPlaylist = yield* S.decodeEffect(PlaylistDownloadOptions)(playlist);
      assert.equal(decodedPlaylist.containerFormat, containerFormat);
    }
  })
);
