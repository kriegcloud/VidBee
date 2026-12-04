import { Buffer } from "node:buffer";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { createBoundedTextBuffer } from "../src/main/lib/bounded-output-buffer.js";

const notice = "\n[VidBeep] Output truncated to keep memory usage bounded.\n";

it.effect("the historical byte cap counts UTF-16 units and retains leading content", () =>
  Effect.sync(() => {
    const buffer = createBoundedTextBuffer(3);
    buffer.append("😀abc");
    expect(buffer.get()).toBe(`😀a${notice}`);
    expect(buffer.isTruncated()).toBe(true);
    buffer.append("later");
    expect(buffer.get()).toBe(`😀a${notice}`);
  })
);

it.effect("an exact fit remains untruncated until a later nonempty append", () =>
  Effect.sync(() => {
    const buffer = createBoundedTextBuffer(3);
    buffer.append("abc");
    buffer.append(null);
    buffer.append(undefined);
    buffer.append("");
    buffer.append(Buffer.alloc(0));
    expect(buffer.get()).toBe("abc");
    expect(buffer.isTruncated()).toBe(false);
    buffer.append("d");
    expect(buffer.get()).toBe(`abc${notice}`);
    expect(buffer.isTruncated()).toBe(true);
    buffer.append("e");
    expect(buffer.get()).toBe(`abc${notice}`);
  })
);

it.effect("chunks decode independently, preserving BOM and replacement characters", () =>
  Effect.sync(() => {
    const buffer = createBoundedTextBuffer();
    buffer.append(Buffer.from([0xef, 0xbb, 0xbf]));
    buffer.append(Buffer.from([0xe2]));
    buffer.append(Buffer.from([0x82, 0xac]));
    expect(buffer.get()).toBe("\ufeff\ufffd\ufffd\ufffd");
    expect(buffer.isTruncated()).toBe(false);
  })
);

it.effect("zero capacity and a split surrogate preserve the original slice policy", () =>
  Effect.sync(() => {
    const empty = createBoundedTextBuffer(0);
    empty.append("");
    expect(empty.get()).toBe("");
    expect(empty.isTruncated()).toBe(false);
    empty.append("x");
    expect(empty.get()).toBe(notice);
    const split = createBoundedTextBuffer(1);
    split.append("😀");
    expect(split.get()).toBe(`\ud83d${notice}`);
  })
);
