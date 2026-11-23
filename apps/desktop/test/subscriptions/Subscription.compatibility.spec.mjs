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

// Permanent reproduction of independent review finding 1. Execute the existing
// source-extracted invoke, actual core facade and supplied SQLite store unchanged.
for (const [field, value, column, storage, committed] of [
  ["downloadDirectory", Buffer.from("abc"), "download_directory", "blob", Buffer.from("abc")],
  ["downloadDirectory", 123n, "download_directory", "text", "123"],
  ["namingTemplate", 123n, "naming_template", "text", "123"],
  ["checkIntervalMs", 123n, "check_interval_ms", "integer", 123],
]) {
  it(`review finding 1: ${field} ${typeof value} commits and retains its immediate original`, async () => {
    const x = setup();
    try {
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
      const result = await h.instance.update({}, made.id, { [field]: value });
      const keys = Reflect.ownKeys(result);
      const itemKeys = Reflect.ownKeys(result.items[0]);
      const queries = x.queries.length;
      const statements = x.statements.length;
      // Candidate boundary accepts the actual successful original, without decoding.
      assert.equal(isDesktopLegacyMutation(result), true);
      assert.equal(S.is(S.toType(DesktopLegacyMutation))(result), true);
      assert.equal(result[field], value);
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
