import { fileURLToPath } from "node:url";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import { parseRetryAfterWithDateParser } from "../src/classifier/index.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const frozenParser = Effect.fnUntraced(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const command = ChildProcess.make(
    "node",
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      `import { execFileSync } from "node:child_process";
import { transformSync } from "esbuild";
import * as DateTime from "effect/DateTime";
import { dual } from "effect/Function";
import * as Option from "effect/Option";
import * as P from "effect/Predicate";
import * as Str from "effect/String";
import { classifyWithDateParser, parseRetryAfterWithDateParser } from "./packages/task-queue/src/classifier/index.ts";
const source = execFileSync("git", ["show", "16733cd2:packages/task-queue/src/classifier/index.ts"], { encoding: "utf8" });
const start = source.indexOf("const nativeParseDate");
const end = source.indexOf("const RETRY_AFTER_REGEX");
if (start < 0 || end < 0) throw new Error("frozen parser excerpt missing");
const compiled = transformSync(source.slice(start, end), { loader: "ts" }).code.replace(/^export /gm, "");
const original = new Function("DateTime", "Option", "dual", "P", "Str", compiled + "\\nreturn parseRetryAfter;")(DateTime, Option, dual, P, Str);
const now = Date.parse("2026-01-01T00:00:00Z");
const headers = [undefined, null, "", "  ", "0", " 123 ", "-1", "1.5", "nonsense", "2026-01-02T00:00:00", "Fri, 02 Jan 2026 00:00:00 GMT", "2020-01-01", Str.repeat(500)("9")];
for (const header of headers) {
  const expected = original(header, now);
  const parsed = parseRetryAfterWithDateParser(header, now, Date.parse);
  if (parsed !== expected) { console.error("parser", JSON.stringify(header), parsed, expected); process.exit(1); }
  const classified = classifyWithDateParser({ stderr: "HTTP Error 429", retryAfterHeader: header }, now, Date.parse);
  if (classified.suggestedRetryAfterMs !== (expected ?? 30000)) { console.error("classified", JSON.stringify(header), classified.suggestedRetryAfterMs, expected); process.exit(1); }
}
console.log("frozen-parser-ok");`,
    ],
    { cwd: root, env: { TZ: "UTC" }, extendEnv: true }
  );
  return yield* Effect.scoped(
    Effect.gen(function* () {
      const handle = yield* spawner.spawn(command);
      const [stdout, stderr, code] = yield* Effect.all(
        [
          handle.stdout.pipe(Stream.decodeText, Stream.mkString),
          handle.stderr.pipe(Stream.decodeText, Stream.mkString),
          handle.exitCode,
        ],
        { concurrency: "unbounded" }
      );
      return { stdout, stderr, code };
    })
  );
});
layer(NodeServices.layer)("classifier qualification", (it) => {
  it.effect("explicit host parser preserves the original local-date, invalid and numeric policies", () =>
    Effect.gen(function* () {
      const child = yield* frozenParser();
      expect(child.code, `${child.stdout}\n${child.stderr}`).toBe(ChildProcessSpawner.ExitCode(0));
      expect(child.stdout).toContain("frozen-parser-ok");
      const now = Date.parse("2026-01-01T00:00:00Z");
      let observed: string | undefined;
      expect(
        parseRetryAfterWithDateParser("fixture timestamp", now, (value) => {
          observed = value;
          return now + 17;
        })
      ).toBe(17);
      expect(observed).toBe("fixture timestamp");
    })
  );
});
