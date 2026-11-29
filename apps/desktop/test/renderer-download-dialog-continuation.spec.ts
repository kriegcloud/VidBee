import { strict as assert } from "node:assert";
import vm from "node:vm";
import { it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import {
  runOptimisticOneClickDownload,
  runSingleVideoDialogDownload,
} from "../src/renderer/src/components/download/DownloadDialog.strict.js";
import { buildVideoInfoDownloadMetadata } from "../src/shared/utils/video-info-metadata.js";
import { bundleDownloadTsx } from "./renderer-download-tsx-parity.harness.js";

const file = "apps/desktop/src/renderer/src/components/download/DownloadDialog.tsx";
const extract = (kind: "single" | "optimistic", source: string): string => {
  if (kind === "single") {
    const start = source.indexOf("  const handleSingleVideoDownload = useCallback(async () => {");
    const end = source.indexOf("  const handleOpenChange = useCallback(", start);
    assert.ok(start >= 0 && end > start, "git single-video handler boundaries");
    const body = source
      .slice(start, end)
      .replace("const handleSingleVideoDownload = useCallback(async () => {", "return async () => {")
      .replace(
        /}, \[videoInfo, videoInfoSourceUrl, singleVideoState, addDownload, t, url, transferToList\]\)\s*$/,
        "}"
      );
    return `import {buildVideoInfoDownloadMetadata} from '@shared/utils/video-info-metadata';
import {buildSingleVideoFormatSelector,isMuxedVideoFormat} from '@vidbee/downloader-core/format-selector';
import {resolveDownloadTargetUrl} from '../../lib/download-url';
export function make(scope){const {videoInfo,videoInfoSourceUrl,singleVideoState,addDownload,t,url,transferToList,toast,ipcServices,logger,setOpen}=scope;${body}}`;
  }
  const start = source.indexOf(
    "      const id = `download_",
    source.indexOf("toast.error(t('playlist.downloadFailed'))")
  );
  const end = source.indexOf("\n    },\n    [settings, addDownload", start);
  assert.ok(start >= 0 && end > start, "git optimistic handler boundaries");
  return `export function make(scope){const {trimmedUrl,requestedType,format,containerFormat,options,source,addDownload,removeDownload,toast,t,ipcServices,transferToList,setUrl,logger}=scope;return async()=>{${source.slice(start, end)}}}`;
};

const legacyProgram = async (kind: "single" | "optimistic", now: number) => {
  const code = await bundleDownloadTsx(file, "legacy", (source, path) =>
    path === file ? extract(kind, source) : source
  );
  const module = { exports: {} as { make?: (scope: object) => () => Promise<unknown> } };
  const FixedDate = class extends Date {
    static override now() {
      return now;
    }
  };
  const math = Object.create(Math);
  math.random = () => 0.123_456;
  vm.runInNewContext(
    code,
    { module, exports: module.exports, require, Date: FixedDate, Math: math, Error, URL, console },
    { filename: "git-dialog.cjs" }
  );
  assert.ok(module.exports.make, "git handler export");
  return module.exports.make;
};

const randomSuffix = () => (0.123_456).toString(36).slice(7);

const collect = async (kind: "single" | "optimistic", mode: string, now: number, legacy: boolean) => {
  const trace: unknown[] = [];
  const error = new Error("start sentinel");
  const format = {
    format_id: "137",
    vcodec: "avc1",
    acodec: mode === "audio" ? "opus" : "none",
    ext: "mp4",
    http_headers: { X: "fixture" },
    filesize: null,
  };
  const request = (label: string, id: string, options: Record<string, unknown>) => {
    trace.push([label, id, options]);
    if (kind === "single") assert.equal(options.selectedFormat, format, "producer format identity");
    if (mode.includes("reject")) throw error;
    return mode !== "false";
  };
  const common = {
    addDownload: (item: Record<string, unknown>) => trace.push(["add", item]),
    removeDownload: (id: string) => trace.push(["remove", id]),
    t: (key: string) => key,
    logger: { error: (...args: unknown[]) => trace.push(["log", ...args]) },
    now: () => now,
    randomSuffix,
  };
  const single = {
    ...common,
    videoInfo:
      mode === "no-info"
        ? null
        : { title: "producer", formats: [format], webpage_url: "https://fixture.invalid/video" },
    videoInfoSourceUrl: mode === "stale" ? "other" : "https://fixture.invalid/video",
    url: " https://fixture.invalid/video ",
    singleVideoState: {
      activeTab: mode === "audio" ? ("audio" as const) : ("video" as const),
      selectedVideoFormat: "137",
      selectedAudioFormat: "137",
      title: "",
      startTime: " 1 ",
      endTime: " ",
      customDownloadPath: " /fixture/output ",
    },
    buildVideoInfoDownloadMetadata,
    transferToList: (id: string) => trace.push(["transfer", id]),
    setOpen: (value: boolean) => trace.push(["open", value]),
    toast: {
      info: (key: string) => trace.push(["toast-info", key]),
      error: (key: string) => trace.push(["toast-error", key]),
    },
    startDownload: (id: string, options: Record<string, unknown>) => Effect.sync(() => request("request", id, options)),
    ipcServices: {
      download: {
        startDownload: async (id: string, options: Record<string, unknown>) => request("request", id, options),
      },
    },
  };
  const optimistic = {
    ...common,
    trimmedUrl: "https://fixture.invalid/video",
    requestedType: "video",
    format: "best",
    containerFormat: "mp4",
    options: { clearInput: true, collection: mode === "collection-reject" },
    source: "source-element",
    toast: {
      error: (key: string) => trace.push(["error", key]),
      info: (key: string) => trace.push(["info", key]),
      success: (key: string) => trace.push(["success", key]),
    },
    transferToList: (...args: unknown[]) => trace.push(["transfer", ...args]),
    setUrl: (value: string) => trace.push(["url", value]),
    startDownload: (id: string, options: Record<string, unknown>) => Effect.sync(() => request("start", id, options)),
    ipcServices: {
      download: {
        startDownload: async (id: string, options: Record<string, unknown>) => request("start", id, options),
      },
    },
  };
  const outcome = legacy
    ? await (await legacyProgram(kind, now))(kind === "single" ? single : optimistic)().then(
        (value) => ({ value }),
        (caught) => ({ error: caught })
      )
    : await Effect.runPromise(
        Effect.exit(
          kind === "single" ? runSingleVideoDialogDownload(single) : runOptimisticOneClickDownload(optimistic)
        )
      ).then((exit) => (exit._tag === "Success" ? { value: exit.value } : { error: Cause.squash(exit.cause) }));
  if (mode === "collection-reject") {
    assert.ok("error" in outcome, "collection rejection is observed");
    assert.equal(outcome.error, error, "original collection rejection identity");
  }
  // Preserve error identity within each run; stacks name the generated bundle and are volatile.
  for (const entry of trace) {
    if (Array.isArray(entry) && entry[0] === "log") assert.equal(entry[2], error, "original logged error identity");
  }
  const observe = (value: unknown): unknown => {
    if (value instanceof Error)
      return {
        ...Object.fromEntries(Object.entries(value).map(([key, part]) => [key, observe(part)])),
        name: value.name,
        message: value.message,
        ...(value.cause === undefined ? {} : { cause: observe(value.cause) }),
      };
    if (Array.isArray(value)) return value.map(observe);
    if (value !== null && typeof value === "object")
      return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, observe(part)]));
    return value;
  };
  return observe({ trace, outcome });
};

for (const now of [1000, 987654321]) {
  for (const kind of ["single", "optimistic"] as const) {
    const modes =
      kind === "single"
        ? ["success", "false", "reject", "stale", "no-info", "audio"]
        : ["success", "false", "reject", "collection-reject"];
    for (const mode of modes) {
      it(`git continuation ${kind} ${mode} at ${now}`, async () => {
        assert.deepEqual(await collect(kind, mode, now, false), await collect(kind, mode, now, true));
      });
    }
  }
}
