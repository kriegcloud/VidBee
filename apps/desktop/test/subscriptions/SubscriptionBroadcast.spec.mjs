import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "@effect/vitest";
import { transformSync } from "esbuild";

// Runs the broadcast part of the main entry with a fake list, clock and window.
const start = () => {
  const source = readFileSync(new URL("../../src/main/index.ts", import.meta.url), "utf8");
  const from = source.indexOf("let listingSubscriptions");
  const part = source.slice(from, source.indexOf("/**", from));
  const host = { now: 10_000, reads: [], sent: [], events: 0, warnings: 0, window: true };
  new Function(
    "getDesktopSubscriptions",
    "listDesktopSubscriptionsSnapshot",
    "recordDesktopEvent",
    "sendToRenderer",
    "log",
    "Date",
    transformSync(part, { loader: "ts" }).code
  )(
    () => ({
      on: (_name, listener) => {
        host.change = listener;
      },
    }),
    () => new Promise((resolve, reject) => host.reads.push({ resolve, reject })),
    () => {
      host.events++;
    },
    (_channel, snapshot) => host.window && host.sent.push(snapshot) > 0,
    {
      warn: () => {
        host.warnings++;
      },
    },
    { now: () => host.now }
  );
  host.finish = async (list) => {
    host.reads.shift().resolve(list);
    await new Promise(setImmediate);
  };
  return host;
};

it("reads and sends once more for all changes that arrive during a read", async () => {
  const host = start();
  host.change();
  host.change();
  host.change();
  assert.equal(host.events, 3);
  assert.equal(host.reads.length, 1);
  await host.finish([{ id: "a" }]);
  assert.equal(host.reads.length, 1);
  await host.finish([{ id: "b" }]);
  assert.equal(host.reads.length, 0);
  assert.deepEqual(host.sent, [[{ id: "a" }], [{ id: "b" }]]);
});

it("does not send an unchanged list twice for one change, but sends it again later", async () => {
  const host = start();
  host.change();
  host.change();
  await host.finish([{ id: "a" }]);
  await host.finish([{ id: "a" }]);
  assert.equal(host.sent.length, 1);
  host.now += 5000;
  host.change();
  await host.finish([{ id: "a" }]);
  assert.equal(host.sent.length, 2);
});

it("still sends the last state after a failed read", async () => {
  const host = start();
  host.change();
  host.change();
  host.reads.shift().reject(new Error("read failed"));
  await new Promise(setImmediate);
  await host.finish([{ id: "a" }]);
  assert.equal(host.warnings, 1);
  assert.deepEqual(host.sent, [[{ id: "a" }]]);
  host.change();
  assert.equal(host.reads.length, 1);
});

it("sends an unchanged list again when no window got it before", async () => {
  const host = start();
  host.window = false;
  host.change();
  await host.finish([{ id: "a" }]);
  assert.equal(host.sent.length, 0);
  host.window = true;
  host.change();
  await host.finish([{ id: "a" }]);
  assert.deepEqual(host.sent, [[{ id: "a" }]]);
});
