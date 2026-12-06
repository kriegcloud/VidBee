import { strict as assert } from "node:assert";
import { describe, it } from "@effect/vitest";
import * as S from "effect/Schema";
import {
  describeSourcePost,
  fileExtensionOf,
  MediaKind,
  MediaKindFacts,
  mediaKindFromExtension,
  mediaKindFromMime,
  postKeyOf,
  resolveMediaKind,
} from "../src/renderer/src/lib/MediaKind.model.js";

describe("MediaKind", () => {
  it("is a three-value literal schema", () => {
    assert.deepEqual(MediaKind.literals, ["image", "video", "audio"]);
    assert.equal(S.is(MediaKind)("image"), true);
    assert.equal(S.is(MediaKind)("photo"), false);
    assert.equal(S.is(MediaKindFacts)({ filePath: null, collectionSummary: { images: 1, videos: 0 } }), true);
  });

  it("reads extensions from paths, file names and URLs", () => {
    assert.equal(fileExtensionOf("/d/a.JPG"), "jpg");
    assert.equal(fileExtensionOf("C:\\d\\b.webp"), "webp");
    assert.equal(fileExtensionOf("https://x.test/c.png?size=1#f"), "png");
    assert.equal(fileExtensionOf("/d/.hidden"), null);
    assert.equal(fileExtensionOf("/d/no-extension"), null);
    assert.equal(fileExtensionOf("/d.dir/file"), null);
    assert.equal(mediaKindFromExtension(".HEIC"), "image");
    assert.equal(mediaKindFromExtension("mkv"), "video");
    assert.equal(mediaKindFromExtension("opus"), "audio");
    assert.equal(mediaKindFromExtension("txt"), null);
    assert.equal(mediaKindFromExtension(undefined), null);
    assert.equal(mediaKindFromMime(" Image/JPEG "), "image");
    assert.equal(mediaKindFromMime("video/mp4"), "video");
    assert.equal(mediaKindFromMime("audio/mpeg"), "audio");
    assert.equal(mediaKindFromMime("application/json"), null);
  });

  it("trusts the saved file over the stored task kind", () => {
    // OnlyFans photos are stored as social-media tasks projected with type "video".
    assert.equal(
      resolveMediaKind({ taskKind: "social-media", type: "video", filePath: "/dl/@c/photos/1.jpg" }),
      "image"
    );
    assert.equal(resolveMediaKind({ type: "video", savedFileName: "post.png" }), "image");
    assert.equal(resolveMediaKind({ type: "audio", filePath: "/dl/a.mp4" }), "video");
    assert.equal(resolveMediaKind({ type: "video", filePath: "/dl/a.m4a" }), "audio");
    assert.equal(resolveMediaKind({ filePath: "/dl/unknown.bin", mimeType: "image/avif" }), "image");
  });

  it("falls back to the stored kind, then the URL, then title hints, then video", () => {
    assert.equal(resolveMediaKind({ type: "audio" }), "audio");
    assert.equal(resolveMediaKind({ sourceMediaKind: "image" }), "image");
    assert.equal(resolveMediaKind({ sourceMediaKind: "mixed", mediaKind: "photo" }), "image");
    assert.equal(resolveMediaKind({ mediaKind: "recording" }), "video");
    assert.equal(resolveMediaKind({ collectionSummary: { images: 3, videos: 0 } }), "image");
    assert.equal(resolveMediaKind({ collectionSummary: { images: 0, videos: 2 } }), "video");
    assert.equal(resolveMediaKind({ collectionSummary: { images: 2, videos: 2 } }), "video");
    assert.equal(resolveMediaKind({ url: "https://cdn.test/media/a.jpeg?x=1" }), "image");
    // A failed OnlyFans photo has no file; its mapper title is the only signal.
    assert.equal(
      resolveMediaKind({
        taskKind: "social-media",
        type: "video",
        url: "https://onlyfans.com/123/creator",
        title: "@creator · photos · 456",
      }),
      "image"
    );
    assert.equal(resolveMediaKind({ title: "@creator · videos · 456" }), "video");
    assert.equal(resolveMediaKind({ title: "My photos of the trip" }), "video");
    assert.equal(resolveMediaKind({}), "video");
  });

  it("derives one post key for every item of a gallery post", () => {
    assert.equal(postKeyOf("https://onlyfans.com/123/creator"), "onlyfans.com/123/creator");
    assert.equal(postKeyOf("https://OnlyFans.com/123/creator/"), "onlyfans.com/123/creator");
    assert.equal(postKeyOf("https://www.instagram.com/p/abc/?img_index=2"), "instagram.com/p/abc");
    assert.equal(postKeyOf("https://instagram.com/p/abc#x"), "instagram.com/p/abc");
    assert.equal(postKeyOf("https://example.test/"), null);
    assert.equal(postKeyOf("file:///tmp/a.jpg"), null);
    assert.equal(postKeyOf("not a url"), null);
    assert.equal(postKeyOf(undefined), null);
  });

  it("describes the creator, post and media id of a source", () => {
    assert.deepEqual(describeSourcePost({ url: "https://onlyfans.com/42/someone", title: "@someone · photos · 7" }), {
      creator: "@someone",
      postId: "42",
      mediaId: "7",
    });
    assert.deepEqual(describeSourcePost({ url: "https://onlyfans.com/42/someone", title: "Untitled" }), {
      creator: "@someone",
      postId: "42",
      mediaId: null,
    });
    assert.deepEqual(describeSourcePost({ url: "https://www.instagram.com/p/Cx1/", title: null }), {
      creator: null,
      postId: "Cx1",
      mediaId: null,
    });
    assert.deepEqual(describeSourcePost({ url: "https://www.tiktok.com/@maker/photo/99", title: undefined }), {
      creator: "@maker",
      postId: "99",
      mediaId: null,
    });
    assert.deepEqual(describeSourcePost({ url: "nope", title: "a · b" }), {
      creator: null,
      postId: null,
      mediaId: null,
    });
  });
});
