import { expect, it } from "@effect/vitest";
import * as Str from "effect/String";
import { classifyWithDateParser, parseRetryAfterWithDateParser } from "../src/classifier/index.js";

// Independent pre-port header parser, frozen from the original algorithm.
const original = (header: string | null | undefined, now: number): number | null => {
  if (header == null || header === "") return null;
  const trimmed = Str.trim(header);
  if (trimmed === "") return null;
  if (/^\d+$/.test(trimmed)) {
    const secs = Number.parseInt(trimmed, 10);
    return Number.isFinite(secs) && secs >= 0 ? secs * 1000 : null;
  }
  const timestamp = Date.parse(trimmed);
  if (!Number.isFinite(timestamp)) return null;
  const delta = timestamp - now;
  return delta > 0 ? delta : 0;
};
it("explicit host parser preserves the original local-date, invalid and numeric policies", () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  const headers = [
    undefined,
    null,
    "",
    "  ",
    "0",
    " 123 ",
    "-1",
    "1.5",
    "nonsense",
    "2026-01-02T00:00:00",
    "Fri, 02 Jan 2026 00:00:00 GMT",
    "2020-01-01",
    Str.repeat(500)("9"),
  ];
  for (const header of headers) {
    expect(parseRetryAfterWithDateParser(header, now, Date.parse)).toBe(original(header, now));
    const classified = classifyWithDateParser({ stderr: "HTTP Error 429", retryAfterHeader: header }, now, Date.parse);
    expect(classified.suggestedRetryAfterMs).toBe(original(header, now) ?? 30_000);
  }
  let observed: string | undefined;
  expect(
    parseRetryAfterWithDateParser("fixture timestamp", now, (value) => {
      observed = value;
      return now + 17;
    })
  ).toBe(17);
  expect(observed).toBe("fixture timestamp");
});
