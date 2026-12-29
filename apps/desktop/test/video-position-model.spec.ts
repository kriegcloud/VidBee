import { describe, expect, it } from "@effect/vitest";
import * as A from "effect/Array";
import * as R from "effect/Record";
import { parsePlaybackPositions } from "../src/renderer/src/lib/TranscriptPlaybackPosition.model.js";
import { videoPosition, withVideoPosition } from "../src/renderer/src/lib/VideoPosition.model.js";

const path = "/clips/Long talk.mp4";
const LONG = 1200;

/** Watch a video up to `seconds` and return what is stored then. */
const watch = (
  seconds: number,
  change: { duration?: number; now?: number; path?: string; stored?: string | null } = {}
) => withVideoPosition({ duration: LONG, now: 1, path, seconds, stored: null, ...change });

describe("the place in a long video", () => {
  it("is found again", () => {
    const stored = watch(754.5);
    expect(videoPosition({ duration: LONG, path, stored })).toBe(754.5);
    expect(videoPosition({ duration: LONG, path, stored: watch(80, { stored }) })).toBe(80);
  });

  it("belongs to one file", () => {
    const stored = watch(754.5);
    expect(videoPosition({ duration: LONG, path: "/clips/Renamed talk.mp4", stored })).toBeNull();
    // Another video was saved under the same name.
    expect(videoPosition({ duration: LONG + 60, path, stored })).toBeNull();
    expect(videoPosition({ duration: LONG + 0.02, path, stored })).toBe(754.5);
  });

  it("is kept for videos longer than five minutes only", () => {
    expect(watch(120, { duration: 300 })).toBeNull();
    expect(watch(120, { duration: 300.1 })).not.toBeNull();
    expect(watch(120, { duration: Number.NaN })).toBeNull();
    expect(watch(120, { duration: Number.POSITIVE_INFINITY })).toBeNull();
    const stored = `{"${path}":{"duration":200,"seconds":120,"updatedAt":1}}`;
    expect(videoPosition({ duration: 200, path, stored })).toBeNull();
  });

  it("is forgotten at the beginning and at the end", () => {
    const stored = watch(754.5);
    for (const seconds of [0, 4, LONG - 4, LONG]) {
      const after = watch(seconds, { stored });
      expect(after).toBe("{}");
      expect(videoPosition({ duration: LONG, path, stored: after })).toBeNull();
    }
    // Nothing was stored, so nothing has to be written.
    expect(watch(0)).toBeNull();
  });

  it("survives text that is no list of places", () => {
    for (const stored of ["", "{", "[]", "7", `{"${path}":{"seconds":"late"}}`]) {
      expect(videoPosition({ duration: LONG, path, stored })).toBeNull();
      expect(videoPosition({ duration: LONG, path, stored: watch(60, { stored }) })).toBe(60);
    }
    // A place without the length of its video says nothing about the file.
    const stored = `{"${path}":{"seconds":60,"updatedAt":1}}`;
    expect(videoPosition({ duration: LONG, path, stored })).toBeNull();
  });

  it("is kept for the hundred videos that were watched last", () => {
    let stored: string | null = null;
    for (const now of A.range(1, 101)) stored = watch(60, { now, path: `/clips/${now}.mp4`, stored }) ?? stored;
    expect(R.keys(parsePlaybackPositions(stored))).toHaveLength(100);
    expect(videoPosition({ duration: LONG, path: "/clips/1.mp4", stored })).toBeNull();
    expect(videoPosition({ duration: LONG, path: "/clips/2.mp4", stored })).toBe(60);
    expect(videoPosition({ duration: LONG, path: "/clips/101.mp4", stored })).toBe(60);
  });
});
