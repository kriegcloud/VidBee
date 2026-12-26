import { assert, describe, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as O from "effect/Option";
import * as Str from "effect/String";
import { maxNamedVideos } from "../src/shared/LocalVideos.model.js";
import { isVideoWindowHash, videoWindowHash, videoWindowRequest } from "../src/shared/VideoWindow.model.js";
import type { LocalVideoSource } from "../src/shared/LocalVideos.model.js";
import type { VideoWindowRequest } from "../src/shared/VideoWindow.model.js";

const paths = [
  "/videos/clip.mp4",
  "/videos/a #1 100% & more?=+.mp4",
  "/videos/b%20c.mp4",
  '/videos/"quoted" \\ back.mp4',
  "/videos/Straße 東京 🎬.mp4",
  "C:\\Videos\\clip.mp4",
];

describe("address of a video window", () => {
  it("brings every request back", () => {
    const sources: ReadonlyArray<LocalVideoSource> = [
      ...A.flatMap(paths, (path) => [
        { _tag: "Folder" as const, path, recursive: false },
        { _tag: "Folder" as const, path, recursive: true },
      ]),
      { _tag: "Files", paths },
    ];
    for (const source of sources) {
      for (const play of [null, ...paths]) {
        const request: VideoWindowRequest = { play, source };
        const hash = videoWindowHash(request);
        assert.deepStrictEqual(videoWindowRequest(hash), O.some(request));
        assert.deepStrictEqual(videoWindowRequest(`#${hash}`), O.some(request));
      }
    }
  });

  it("survives the way through the address of a document", () => {
    for (const entry of ["vidbee://renderer/index.html", "http://localhost:5173", "file:///app/index.html"]) {
      for (const path of paths) {
        const request: VideoWindowRequest = { play: path, source: { _tag: "Files", paths } };
        const address = new URL(entry);
        address.hash = videoWindowHash(request);
        assert.strictEqual(address.hash, `#${videoWindowHash(request)}`);
        assert.deepStrictEqual(videoWindowRequest(new URL(address.href).hash), O.some(request));
      }
    }
  });

  it("belongs to a video window and to no other page", () => {
    const hash = videoWindowHash({ play: null, source: { _tag: "Folder", path: "/videos", recursive: true } });
    assert.isTrue(isVideoWindowHash(hash));
    assert.isTrue(isVideoWindowHash(`#${hash}`));
    for (const other of ["", "#", "#/", "#/downloads?request=x", "#/videos-other?request=x", "#/share-capture"]) {
      assert.isFalse(isVideoWindowHash(other), other);
      assert.isTrue(O.isNone(videoWindowRequest(other)), other);
    }
  });

  it("gives nothing for a damaged address", () => {
    const text = (request: string) => `#/videos?${new URLSearchParams([["request", request]]).toString()}`;
    const folder = '{"_tag":"Folder","path":"/videos","recursive":true}';
    for (const damaged of [
      "#/videos",
      "#/videos?",
      "#/videos?request=",
      "#/videos?request=%7B",
      text("null"),
      text('{"play":null}'),
      text(`{"source":${folder}}`),
      text(`{"play":1,"source":${folder}}`),
      text('{"play":null,"source":{"_tag":"Folder","path":"","recursive":true}}'),
      text('{"play":null,"source":{"_tag":"Other","path":"/videos","recursive":true}}'),
    ])
      assert.isTrue(O.isNone(videoWindowRequest(damaged)), damaged);
    assert.isTrue(O.isSome(videoWindowRequest(text(`{"play":null,"source":${folder}}`))));
  });

  it("keeps to the limits of a request", () => {
    const files = (count: number) =>
      videoWindowRequest(
        videoWindowHash({ play: null, source: { _tag: "Files", paths: A.makeBy(count, (index) => `/${index}.mp4`) } })
      );
    assert.isTrue(O.isSome(files(maxNamedVideos)));
    assert.isTrue(O.isNone(files(maxNamedVideos + 1)));
    const folder = (length: number) =>
      videoWindowRequest(
        videoWindowHash({
          play: null,
          source: { _tag: "Folder", path: `/${Str.repeat(length - 1)("v")}`, recursive: false },
        })
      );
    assert.isTrue(O.isSome(folder(4096)));
    assert.isTrue(O.isNone(folder(4097)));
  });
});
