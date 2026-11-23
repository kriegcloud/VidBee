import assert from "node:assert/strict";
import { it } from "@effect/vitest";
import { SubscriptionsApi } from "@vidbee/subscriptions-core-legacy/api";
import * as S from "effect/Schema";
import { baseInput, setup } from "../../../../packages/subscriptions-core-legacy/test/fixtures/store-scenario.ts";
import { invokeHarness } from "../../scripts/port/subscriptions/harness.mjs";
import {
  DesktopLegacyMutation,
  DesktopSubscription,
  isDesktopLegacyMutation,
} from "../../src/shared/subscriptions/Subscription.model.js";

let getterReads = 0;
class GetterFlag {
  get on() {
    getterReads++;
    return true;
  }
}
class Keyword {
  get label() {
    getterReads++;
    return "keyword";
  }
  trim() {
    return this;
  }
}
const keyword = new Keyword();
const identity = (field, value) => (result) => assert.equal(result[field], value);

// Execute the existing source-extracted invoke, actual core facade and supplied SQLite store unchanged.
const updateUsing = async (x, patch) => {
  const made = await x.store.add(baseInput);
  await x.store.replaceItems(made.id, [{ id: "i", url: "u", title: "t", publishedAt: -0, thumbnail: "thumb" }]);
  await x.store.markItemQueued(made.id, "i", "task");
  const api = new SubscriptionsApi({
    kind: "desktop",
    pid: 1,
    store: x.store,
    metaStore: x.meta,
    fetcher: { fetch: async () => ({ items: [] }) },
    enqueueItem: async () => null,
  });
  const h = invokeHarness();
  h.api.update = (input) => api.update(input);
  return h.instance.update({}, made.id, patch);
};

// [name, field, value, column, committed SQLite kind, committed value, retained-value assertion]
for (const [name, field, value, column, storage, committed, retains = identity(field, value)] of [
  ["Buffer directory", "downloadDirectory", Buffer.from("abc"), "download_directory", "blob", Buffer.from("abc")],
  ["bigint directory", "downloadDirectory", 123n, "download_directory", "text", "123"],
  ["bigint template", "namingTemplate", 123n, "naming_template", "text", "123"],
  ["bigint interval", "checkIntervalMs", 123n, "check_interval_ms", "integer", 123],
  ["object enabled", "enabled", { retained: true }, "enabled", "integer", 1],
  ["Date autoDownload", "autoDownload", new Date(0), "auto_download", "integer", 1],
  [
    "Uint16Array directory",
    "downloadDirectory",
    new Uint16Array([97]),
    "download_directory",
    "blob",
    Buffer.from([97, 0]),
  ],
  ["array template", "namingTemplate", ["retained"], "naming_template", "text", "retained"],
  [
    "Uint8ClampedArray interval",
    "checkIntervalMs",
    new Uint8ClampedArray([97]),
    "check_interval_ms",
    "blob",
    Buffer.from([97]),
  ],
  ["Int32Array lastError", "lastError", new Int32Array([1]), "last_error", "blob", Buffer.from([1, 0, 0, 0])],
  [
    "Float64Array createdAt",
    "createdAt",
    new Float64Array([1]),
    "created_at",
    "blob",
    Buffer.from(new Float64Array([1]).buffer),
  ],
  ["getter instance onlyDownloadLatest", "onlyDownloadLatest", new GetterFlag(), "only_latest", "integer", 1],
  ["function autoDownload", "autoDownload", () => false, "auto_download", "integer", 1],
  ["symbol enabled", "enabled", Symbol("on"), "enabled", "integer", 1],
  ["nested object onlyDownloadLatest", "onlyDownloadLatest", { nested: { deep: [0] } }, "only_latest", "integer", 1],
  [
    "duck-typed keyword instance",
    "keywords",
    [keyword],
    "keywords",
    "text",
    "[]",
    (result) => assert.deepEqual(result.keywords, [keyword]),
  ],
]) {
  it(`successful update with ${name} commits and retains its immediate original`, async () => {
    const x = setup();
    try {
      const result = await updateUsing(x, { [field]: value });
      const keys = Reflect.ownKeys(result);
      const itemKeys = Reflect.ownKeys(result.items[0]);
      const queries = x.queries.length;
      const statements = x.statements.length;
      const reads = getterReads;
      // Candidate boundary accepts the actual successful original, without decoding.
      assert.equal(isDesktopLegacyMutation(result), true);
      assert.equal(S.is(S.toType(DesktopLegacyMutation))(result), true);
      retains(result);
      assert.equal(getterReads, reads, "guard must not read caller getters");
      assert.deepEqual(Reflect.ownKeys(result), keys);
      assert.deepEqual(Reflect.ownKeys(result.items[0]), itemKeys);
      assert.equal(result.items[0].thumbnail, "thumb");
      assert.equal(result.items[0].downloadId, "task");
      assert.equal(x.queries.length, queries, "guard must not reread");
      assert.equal(x.statements.length, statements, "guard must not perform SQL");
      const row = x.handle.prepare(`SELECT typeof(${column}) kind, ${column} value FROM subscriptions`).get();
      assert.equal(row.kind, storage);
      assert.deepEqual(row.value, committed);
      assert.equal(S.is(S.toType(DesktopSubscription))(result), false, "typed renderer contract remains narrow");
    } finally {
      x.handle.close();
    }
  });
}

it("the producer, not the guard, rejects an unbindable direct column value before any result exists", async () => {
  const x = setup();
  try {
    await assert.rejects(updateUsing(x, { downloadQuality: { nested: { deep: ["best"] } } }), {
      name: "TypeError",
      message: "You cannot specify named parameters in two different objects",
    });
    const row = x.handle.prepare("SELECT typeof(download_quality) kind FROM subscriptions").get();
    assert.equal(row.kind, "null");
  } finally {
    x.handle.close();
  }
});

it("main compatibility preference fields preserve exact key presence and explicit undefined", () => {
  for (const field of ["downloadType", "downloadQuality", "downloadContainer"]) {
    const codec = S.Struct({ [field]: DesktopLegacyMutation.fields[field] });
    for (const value of [{}, { [field]: undefined }, { [field]: "future-preference" }]) {
      const encoded = S.encodeUnknownResult(codec)(value);
      assert.equal(encoded._tag, "Success");
      const decoded = S.decodeUnknownResult(codec)(encoded.success);
      assert.equal(decoded._tag, "Success");
      assert.deepEqual(decoded.success, value);
    }
  }
});
