import { strict as assert } from "node:assert";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import { it } from "@effect/vitest";
import { SocialMediaOptionsSchema } from "@vidbee/downloader-core/social-media";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { MainFailure } from "../src/main/lib/MainFailure.errors.js";
import { BrowserCookiesRpcs } from "../src/shared/BrowserCookies.rpc.js";
import { DownloadOptions, DownloadProgress as ObservedProgress } from "../src/shared/Downloads.model.js";
import {
  DownloadsRpcs,
  ProcedureDependency,
  procedureDependencies,
  StreamDependency,
  streamDependencies,
} from "../src/shared/Downloads.rpc.js";
import { FilesRpcs } from "../src/shared/Files.rpc.js";
import { HistoryRpcs } from "../src/shared/History.rpc.js";
import { PlayerRpcs } from "../src/shared/Player.rpc.js";
import { ShareCaptureRpcs } from "../src/shared/ShareCapture.rpc.js";
import { ThumbnailRpcs } from "../src/shared/Thumbnail.rpc.js";
import {
  DownloadProgress as ConstructionProgress,
  VideoInfo as ConstructionVideoInfo,
} from "../src/shared/types/Desktop.model.js";
import { ObservedDownloadProgress } from "../src/shared/types/index.js";
import type { BrowserCookies } from "../src/main/lib/BrowserCookies.service.js";
import type { Downloads } from "../src/main/lib/Downloads.service.js";
import type { Files } from "../src/main/lib/Files.service.js";
import type { History } from "../src/main/lib/History.service.js";
import type { Player } from "../src/main/lib/Player.service.js";
import type { ShareCapture } from "../src/main/lib/ShareCapture.service.js";
import type { Thumbnail } from "../src/main/lib/Thumbnail.service.js";
import type { DownloadsFailure } from "../src/shared/Downloads.errors.js";

const owners = [
  ["apps/desktop/src/shared/Downloads.rpc.ts", "../src/shared/Downloads.rpc.ts", DownloadsRpcs],
  ["apps/desktop/src/shared/History.rpc.ts", "../src/shared/History.rpc.ts", HistoryRpcs],
  ["apps/desktop/src/shared/Thumbnail.rpc.ts", "../src/shared/Thumbnail.rpc.ts", ThumbnailRpcs],
  ["apps/desktop/src/shared/Player.rpc.ts", "../src/shared/Player.rpc.ts", PlayerRpcs],
  ["apps/desktop/src/shared/Files.rpc.ts", "../src/shared/Files.rpc.ts", FilesRpcs],
  ["apps/desktop/src/shared/BrowserCookies.rpc.ts", "../src/shared/BrowserCookies.rpc.ts", BrowserCookiesRpcs],
  ["apps/desktop/src/shared/ShareCapture.rpc.ts", "../src/shared/ShareCapture.rpc.ts", ShareCaptureRpcs],
] as const;

type EffectError<T> = T extends Effect.Effect<infer _A, infer E, infer _R> ? E : never;
type MethodError<T> = T extends (...args: never[]) => Effect.Effect<infer _A, infer E, infer _R> ? E : EffectError<T>;
type NativeIsMain<T> = [MethodError<T>] extends [MainFailure] ? true : never;
type PublicFailureExcluded<T> = [DownloadsFailure] extends [MethodError<T>] ? never : true;

const downloadChannel: NativeIsMain<Downloads["Service"]["startDownload"]> = true;
const downloadUnmapped: PublicFailureExcluded<Downloads["Service"]["startDownload"]> = true;
const historyChannel: NativeIsMain<History["Service"]["removeHistoryItem"]> = true;
const historyUnmapped: PublicFailureExcluded<History["Service"]["removeHistoryItem"]> = true;
const filesChannel: NativeIsMain<Files["Service"]["deleteFile"]> = true;
const filesUnmapped: PublicFailureExcluded<Files["Service"]["deleteFile"]> = true;
const playerChannel: NativeIsMain<Player["Service"]["attach"]> = true;
const playerUnmapped: PublicFailureExcluded<Player["Service"]["attach"]> = true;
const thumbnailChannel: NativeIsMain<Thumbnail["Service"]["getThumbnailPath"]> = true;
const thumbnailUnmapped: PublicFailureExcluded<Thumbnail["Service"]["getThumbnailPath"]> = true;
const cookiesChannel: NativeIsMain<BrowserCookies["Service"]["inspectCookieHealth"]> = true;
const cookiesUnmapped: PublicFailureExcluded<BrowserCookies["Service"]["inspectCookieHealth"]> = true;
const captureChannel: NativeIsMain<ShareCapture["Service"]["captureCardPng"]> = true;
const captureUnmapped: PublicFailureExcluded<ShareCapture["Service"]["captureCardPng"]> = true;
const rawUnsubscribe: ReturnType<Downloads["Service"]["registerRaw"]> extends () => void ? true : never = true;
const activeHasNoToken: Downloads["Service"]["getActiveDownloads"] extends Effect.Effect<unknown, MainFailure, unknown>
  ? true
  : never = true;
const historyHasNoToken: History["Service"]["getHistory"] extends Effect.Effect<unknown, MainFailure, unknown>
  ? true
  : never = true;
const mermaidKeepsSignal: Parameters<ShareCapture["Service"]["exportMermaidDiagram"]>[1] extends AbortSignal
  ? true
  : never = true;

const pathOf = (relative: string) => new URL(relative, import.meta.url).pathname;

const runtime = NodeFileSystem.layer;

it.layer(runtime)((test) => {
  test.effect(
    "downloads contract census keeps the frozen codecs and separate declarations",
    Effect.fnUntraced(function* () {
      assert.equal(downloadChannel && downloadUnmapped && historyChannel && historyUnmapped, true);
      assert.equal(filesChannel && filesUnmapped && playerChannel && playerUnmapped, true);
      assert.equal(thumbnailChannel && thumbnailUnmapped && cookiesChannel && cookiesUnmapped, true);
      assert.equal(captureChannel && captureUnmapped && rawUnsubscribe && activeHasNoToken, true);
      assert.equal(historyHasNoToken && mermaidKeepsSignal, true);

      const fs = yield* FileSystem.FileSystem;
      const decodedLedger = yield* S.decodeEffect(S.Array(ProcedureDependency))([...procedureDependencies]);
      const decodedStreams = yield* S.decodeEffect(S.Array(StreamDependency))([...streamDependencies]);
      assert.equal(decodedLedger.length, 72);
      assert.equal(decodedStreams.length, 5);
      const start = A.findFirst(decodedLedger, (row) => row.procedure === "Downloads.StartDownload");
      const info = A.findFirst(decodedLedger, (row) => row.procedure === "Downloads.GetVideoInfo");
      const ready = A.findFirst(decodedLedger, (row) => row.procedure === "ShareCapture.Ready");
      assert.equal(Option.isSome(start) && Option.isSome(info) && Option.isSome(ready), true);
      if (Option.isSome(start)) assert.deepEqual(start.value.families, ["downloads", "transcript"]);
      if (Option.isSome(info)) assert.deepEqual(info.value.families, []);
      if (Option.isSome(ready)) assert.deepEqual(ready.value.requiredTokens, ["capture-card", "capture-mermaid"]);
      assert.equal(
        A.some(
          decodedLedger,
          (row) => row.procedure === "Downloads.GetActiveDownloads" && row.requiredTokens[0] === "downloads"
        ),
        true
      );

      const census = yield* Effect.forEach(
        owners,
        ([file, relative, group]) =>
          Effect.map(fs.readFileString(pathOf(relative)), (text) => {
            const source = Str.split(text, "\n");
            return A.map([...group.requests.keys()], (procedure) => {
              const line = A.findFirstIndex(source, (item) => Str.includes(`Rpc.make("${procedure}"`)(item));
              assert.equal(Option.isSome(line), true, procedure);
              const proven = Option.isSome(line) ? line.value + 1 : 0;
              return { procedure, producer: `${file}:${proven}`, wire: `${file}:${proven}` };
            });
          }),
        { concurrency: 1 }
      );
      const flatCensus = A.flatten(census);
      assert.equal(flatCensus.length, 77);
      const typesText = yield* fs.readFileString(pathOf("../src/shared/types/index.ts"));
      const types = Str.split(typesText, "\n");
      const consumerLine = A.findFirstIndex(types, (item) => Str.includes("ObservedDownloadProgress")(item));
      const corpusText = yield* fs.readFileString(pathOf("./transport-corpus/Downloads.spec.mjs"));
      const corpus = Str.split(corpusText, "\n");
      const corpusLine = A.findFirstIndex(corpus, (item) => Str.includes("census/Downloads.rpc.js")(item));
      assert.equal(Option.isSome(consumerLine) && Option.isSome(corpusLine), true);
      assert.equal(Str.startsWith("apps/desktop/src/shared/")(flatCensus[0]?.producer ?? ""), true);

      const nanProgress = { percent: { t: "n", v: "NaN" } } as const;
      const observed = yield* S.decodeEffect(ObservedProgress)(nanProgress);
      const reexported = yield* S.decodeEffect(ObservedDownloadProgress)(nanProgress);
      assert.equal(Number.isNaN(observed.percent) && Number.isNaN(reexported.percent), true);
      const rejectedProgress = yield* Effect.result(S.decodeEffect(ConstructionProgress)({ percent: Number.NaN }));
      assert.equal(Result.isFailure(rejectedProgress), true);

      const constructed = yield* S.decodeEffect(ConstructionVideoInfo)({ id: "1", title: "clip", formats: [] });
      constructed.formats.push({ format_id: "18", ext: "mp4" });
      assert.equal(constructed.formats.length, 1);
      assert.equal(constructed.formats[0]?.format_id, "18");

      const options = yield* S.decodeEffect(DownloadOptions)({
        url: "https://example.test/watch",
        type: "video",
        socialMedia: { _tag: "RpcValue", value: { t: "o", v: [] } },
      });
      const admitted = yield* S.decodeEffect(SocialMediaOptionsSchema)({});
      assert.equal(admitted.media, "all");
      assert.equal(admitted.linkedMedia, true);
      const social = options.socialMedia ?? {};
      assert.equal("media" in social, false);
      assert.equal("scope" in social, false);
      assert.equal("authorOnly" in social, false);
      assert.equal("expandThreads" in social, false);
      assert.equal("linkedMedia" in social, false);
      assert.equal("slideshowAudio" in social, false);

      const original = Object.assign(new Error("filesystem"), { code: "EIO" });
      const carried = MainFailure.make({ operation: "read", legacyMessage: original.message, original });
      assert.equal(carried.original, original);
      assert.equal(carried._tag, "MainFailure");
      const encoded = yield* S.encodeEffect(MainFailure)(carried);
      const roundTripped = yield* S.decodeEffect(MainFailure)(encoded);
      assert.notEqual(roundTripped.original, original);
      assert.equal(roundTripped.legacyMessage, "filesystem");
    })
  );
});
