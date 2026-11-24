import { strict as assert } from "node:assert";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { buildVideoInfoDownloadMetadata } from "../src/shared/utils/video-info-metadata.js";
import {
  runOptimisticOneClickDownload,
  runSingleVideoDialogDownload,
} from "../src/renderer/src/components/download/DownloadDialog.strict.js";
import { rCases } from "./desktop-downloads-characterization/continuation-r.mjs";

const format = {
  format_id: "137",
  vcodec: "avc1",
  acodec: "none" as string,
  ext: "mp4",
  http_headers: { X: "fixture" },
  filesize: null,
};

const collectStrictSingleVideoTrace = async (mode: string) => {
  const trace: unknown[] = [];
  const videoInfo =
    mode === "no-info"
      ? null
      : {
          title: "producer",
          formats: [{ ...format, acodec: mode === "audio" ? "opus" : "none" }],
          webpage_url: "https://fixture.invalid/video",
        };
  if (videoInfo === null) {
    return trace;
  }
  await Effect.runPromise(
    runSingleVideoDialogDownload({
      videoInfo,
      videoInfoSourceUrl: mode === "stale" ? "other" : "https://fixture.invalid/video",
      url: " https://fixture.invalid/video ",
      singleVideoState: {
        activeTab: mode === "audio" ? "audio" : "video",
        selectedVideoFormat: "137",
        selectedAudioFormat: "137",
        title: "",
        startTime: " 1 ",
        endTime: " ",
        customDownloadPath: " /fixture/output ",
      },
      buildVideoInfoDownloadMetadata,
      addDownload: (item) => trace.push(["add", item]),
      t: (key) => key,
      transferToList: (id) => trace.push(["transfer", id]),
      setOpen: (value) => trace.push(["open", value]),
      toast: {
        info: (key) => trace.push(["toast-info", key]),
        error: (key) => trace.push(["toast-error", key]),
      },
      logger: { error: (...args) => trace.push(["log", ...args]) },
      startDownload: (id, options) =>
        Effect.gen(function* () {
          assert.equal(options.selectedFormat?.format_id, "137");
          trace.push(["request", id, options]);
          if (mode === "reject") {
            return yield* Effect.die(new Error("start sentinel"));
          }
          return mode !== "false";
        }),
      now: () => 1000,
      randomSuffix: legacyRandomSuffix,
    })
  );
  return trace;
};

const collectStrictOptimisticTrace = async (mode: string) => {
  const trace: unknown[] = [];
  let result: unknown;
  try {
    result = {
      value: await Effect.runPromise(
        runOptimisticOneClickDownload({
          trimmedUrl: "https://fixture.invalid/video",
          requestedType: "video",
          format: "best",
          containerFormat: "mp4",
          options: { clearInput: true, collection: mode === "collection-reject" },
          source: "source-element",
          addDownload: (item) => trace.push(["add", item]),
          removeDownload: (id) => trace.push(["remove", id]),
          toast: {
            error: (key) => trace.push(["error", key]),
            info: (key) => trace.push(["info", key]),
            success: (key) => trace.push(["success", key]),
          },
          t: (key) => key,
          transferToList: (...args) => trace.push(["transfer", ...args]),
          setUrl: (value) => trace.push(["url", value]),
          logger: { error: (...args) => trace.push(["log", ...args]) },
          startDownload: (...args) => {
            trace.push(["start", ...args]);
            if (mode.includes("reject")) {
              return Effect.die(new Error("start sentinel"));
            }
            return Effect.succeed(mode !== "false");
          },
          now: () => 1000,
          randomSuffix: legacyRandomSuffix,
        })
      ),
    };
  } catch (error) {
    result = { error: error instanceof Error ? error.message : String(error) };
  }
  return { trace, result };
};

const legacyRandomSuffix = () => (0.123_456).toString(36).slice(7);
const fixtureDownloadId = `download_1000_${legacyRandomSuffix()}`;

const stripRequestIds = (trace: unknown[]) =>
  trace.map((entry) => {
    if (!Array.isArray(entry)) return entry;
    const head = entry[0];
    if (head === "request" || head === "start") {
      return [head, fixtureDownloadId, ...(entry.slice(2) as unknown[])];
    }
    if (head === "transfer") {
      return ["transfer", fixtureDownloadId, ...entry.slice(2)];
    }
    if (head === "remove" && typeof entry[1] === "string") {
      return ["remove", fixtureDownloadId];
    }
    if (head === "add" && typeof entry[1] === "object" && entry[1] !== null && "id" in entry[1]) {
      return ["add", { ...(entry[1] as object), id: fixtureDownloadId, createdAt: 1000 }];
    }
    if (head === "log") {
      return [entry[0], entry[1], {}];
    }
    return entry;
  });

const normalizeTrace = (trace: unknown[]) => JSON.parse(JSON.stringify(stripRequestIds(trace))) as unknown[];

it("single-video dialog strict traces match continuation-r legacy", async () => {
  const legacyRows = await rCases["R/single-dialog-false-start-selected-format-next-request"](null);
  for (const { mode, trace: legacyTrace } of legacyRows) {
    if (mode === "no-info") continue;
    const strictTrace = normalizeTrace(await collectStrictSingleVideoTrace(mode));
    const legacy = normalizeTrace(legacyTrace);
    assert.deepEqual(strictTrace, legacy, `single-video mode ${mode}`);
  }
});

it("optimistic one-click strict traces match continuation-r legacy", async () => {
  const legacyRows = await rCases["R/optimistic-one-click-false-start"](null);
  for (const { mode, trace: legacyTrace, result: legacyResult } of legacyRows) {
    const { trace: strictTrace, result: strictResult } = await collectStrictOptimisticTrace(mode);
    assert.deepEqual(normalizeTrace(strictTrace), normalizeTrace(legacyTrace), `optimistic mode ${mode}`);
    if (legacyResult.error !== undefined) {
      assert.match(String(strictResult.error), /start sentinel|collection-reject/);
    } else {
      assert.deepEqual(strictResult, legacyResult);
    }
  }
});