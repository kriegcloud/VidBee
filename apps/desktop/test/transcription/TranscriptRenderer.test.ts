import { it } from "@effect/vitest";
import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as R from "effect/Record";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { createStore } from "jotai";
import { expect } from "vitest";
import { makeTranscriptBinding } from "../../src/renderer/src/runtime/TranscriptBinding.entry.js";
import { transcriptAtoms } from "../../src/renderer/src/store/Transcript.atoms.js";
import { bindTranscriptRegistry, transcriptMapAtom } from "../../src/renderer/src/store/transcript-map.atom.js";
import { TranscriptOperationError } from "../../src/shared/Transcript.errors.js";
import { fromPromise } from "../LegacyRejectionTest.driver.js";
import { completion, detail, hasTag, makeBridgeHarness, tick, until } from "./TranscriptRenderer.fixture.js";
import type { TranscriptSnapshotView } from "../../src/renderer/src/store/TranscriptLibrary.model.js";

it.live("completes reverse edits independently, makes fresh registered reads, and rejects on departure", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const world = makeBridgeHarness();
      yield* Effect.addFinalizer(() => fromPromise(() => Promise.resolve(world.document.close())));
      const routes = yield* fromPromise(() => makeTranscriptBinding(world.document));
      if (routes === undefined) throw new Error("Mounted transcript routes missing");
      const rpc = routes.actions;
      const results: string[] = [];
      const first = rpc.updateSegment({ downloadId: "first", segmentId: "s", text: "one" });
      const second = rpc.updateSegment({ downloadId: "second", segmentId: "s", text: "two" });
      void first.then((result) => {
        results.push(result.downloadTaskId);
      });
      void second.then((result) => {
        results.push(result.downloadTaskId);
      });
      yield* until(() => hasTag({ frames: world.frames, tag: "Transcript.UpdateSegment", count: 2 }));
      world.request("Transcript.UpdateSegment", 1).reply(completion({ value: detail("second") }));
      yield* until(() => results.length === 1);
      world.request("Transcript.UpdateSegment").reply(completion({ value: detail("first") }));
      yield* until(() => results.length === 2);
      expect(results).toEqual(["second", "first"]);

      const one = rpc.getDetail("same");
      const two = rpc.getDetail("same");
      yield* until(() => hasTag({ frames: world.frames, tag: "Transcript.WatchChanges" }));
      expect(hasTag({ frames: world.frames, tag: "Transcript.GetDetail" })).toBe(false);
      const token = world.request("Transcript.WatchChanges").register("transcript.changes");
      yield* until(() => hasTag({ frames: world.frames, tag: "Transcript.GetDetail", count: 2 }));
      for (const [index, pending] of [one, two].entries()) {
        const read = world.request("Transcript.GetDetail", index);
        expect(read.payload).toMatchObject({ downloadId: "same", token });
        expect(read.client).toBe(world.request("Transcript.WatchChanges").client);
        read.reply(completion({ value: detail(`fresh-${index}`) }));
        expect((yield* fromPromise(() => pending)).downloadTaskId).toBe(`fresh-${index}`);
      }

      const canceled = rpc.getDetail("pending");
      const reason = canceled.catch((error: unknown) => error);
      yield* until(() => hasTag({ frames: world.frames, tag: "Transcript.GetDetail", count: 3 }));
      yield* fromPromise(() => Promise.resolve(world.document.close()));
      const closed = yield* fromPromise(() => reason);
      expect(closed).toMatchObject({ reason: "DocumentClosed" });
    })
  )
);

it.live("shares active Downloads, Agent and Account registrations and delivers their cuts before forced failure", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const world = makeBridgeHarness();
      yield* Effect.addFinalizer(() => fromPromise(() => Promise.resolve(world.document.close())));
      const routes = yield* fromPromise(() => makeTranscriptBinding(world.document));
      if (routes === undefined) throw new Error("Mounted transcript routes missing");
      const trace: string[] = [];
      const graph = yield* world.document.capabilityGraph;
      const visible = yield* Effect.forkScoped(
        graph.capabilities.startVisible({
          prefix: () => {
            trace.push("downloads");
          },
          deeplink: () => {},
          iconMenu: () => {},
        })
      );
      yield* until(
        () =>
          hasTag({ frames: world.frames, tag: "Downloads.Watch" }) &&
          hasTag({ frames: world.frames, tag: "Player.WatchIconMenu" }) &&
          hasTag({ frames: world.frames, tag: "Downloads.WatchDeeplink" })
      );
      const downloadWatcher = world.request("Downloads.Watch");
      const downloads = downloadWatcher.register("downloads");
      world.request("Downloads.WatchDeeplink").register("deeplink");
      world.request("Player.WatchIconMenu").register("player");
      yield* Fiber.join(visible);

      const agent = routes.events("ai:agent-event");
      if (agent === undefined) throw new Error("Agent event route missing");
      agent.on("ai:agent-event", () => {
        trace.push("agent");
      });
      yield* until(() => hasTag({ frames: world.frames, tag: "Ai.WatchAgentEvents" }));
      const agentWatcher = world.request("Ai.WatchAgentEvents");
      const agentToken = agentWatcher.register("ai.agent");
      const credits = routes.events("account:credits-updated");
      if (credits === undefined) throw new Error("Credits event route missing");
      credits.on("account:credits-updated", () => {
        trace.push("credits");
      });
      yield* until(() => hasTag({ frames: world.frames, tag: "Account.WatchCreditsUpdated" }));
      const watcher = world.request("Account.WatchCreditsUpdated");
      const account = watcher.register("account.credits");
      yield* tick;
      const failed = routes.actions.start({ downloadId: "d", force: true }).catch((error: unknown) => {
        trace.push("failed");
        return error;
      });
      yield* until(() => hasTag({ frames: world.frames, tag: "Transcript.Start" }));
      const start = world.request("Transcript.Start");
      expect(start.client).toBe(watcher.client);
      expect(start.client).toBe(agentWatcher.client);
      expect(start.client).toBe(downloadWatcher.client);
      expect(start.payload).toMatchObject({ dependencies: { downloads, agent: agentToken, account } });
      start.reply({
        exit: {
          _tag: "Failure",
          error: TranscriptOperationError.make({ operation: "start", legacyName: "Error", message: "rejected" }),
        },
        cuts: [
          { token: account, epoch: world.epoch, through: 1 },
          { token: agentToken, epoch: world.epoch, through: 1 },
          { token: downloads, epoch: world.epoch, through: 1 },
        ],
      });
      yield* tick;
      expect(trace).toEqual([]);
      downloadWatcher.observe(downloads, 1, { _tag: "Removed", id: "gone" });
      agentWatcher.observe(agentToken, 1, {
        kind: "event",
        event: { threadId: "thread", runId: "run", messageId: "message", seq: 1, type: "run-started", createdAt: 0 },
      });
      yield* until(() => trace.length === 2);
      expect(trace).toEqual(["downloads", "agent"]);
      watcher.observe(account, 1, undefined);
      const error = yield* fromPromise(() => failed);
      expect(error).toMatchObject({ message: "Error invoking remote method 'transcript.start': Error: rejected" });
      expect(trace).toEqual(["downloads", "agent", "credits", "failed"]);

      const exports = routes.events("transcript:export-progress");
      if (exports === undefined) throw new Error("Export progress route missing");
      const first = exports.on("transcript:export-progress", () => {});
      const second = exports.on("transcript:export-progress", () => {});
      yield* until(() => hasTag({ frames: world.frames, tag: "Transcript.WatchExportProgress" }));
      const progress = world.request("Transcript.WatchExportProgress");
      progress.register("transcript.export-progress");
      exports.removeListener("transcript:export-progress", first);
      yield* tick;
      const interrupted = () =>
        A.some(world.frames, (frame) => frame.message._tag === "Interrupt" && frame.message.requestId === progress.id);
      expect(interrupted()).toBe(false);
      exports.removeListener("transcript:export-progress", second);
      yield* until(interrupted);
      expect(hasTag({ frames: world.frames, tag: "Transcript.WatchExportProgress", count: 2 })).toBe(false);
    })
  )
);

it.live("a document without mounted transcript support never dispatches transcript or dependency watchers", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const world = makeBridgeHarness(false);
      yield* Effect.addFinalizer(() => fromPromise(() => Promise.resolve(world.document.close())));
      const routes = yield* fromPromise(() => makeTranscriptBinding(world.document));
      expect(routes).toBeUndefined();
      expect(A.filter(world.frames, (frame) => frame.message._tag === "Request")).toEqual([]);
    })
  )
);

it.effect("projects the selected document's transcript map and leaves each unselected store independent", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const registry = AtomRegistry.make();
      const store = createStore();
      const anotherStore = createStore();
      const release = bindTranscriptRegistry({ registry, store });
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          release();
          registry.dispose();
        })
      );
      const projected: string[][] = [];
      const unsubscribe = store.sub(transcriptMapAtom, () => {
        projected.push(R.keys(store.get(transcriptMapAtom)));
      });
      yield* Effect.addFinalizer(() => Effect.sync(unsubscribe));
      const row = {
        downloadTaskId: "video",
        error: null,
        listState: "queued",
        record: null,
        sourceFilePath: null,
        stage: null,
        transcriptId: null,
        transcriptionTaskId: null,
      } satisfies TranscriptSnapshotView;
      registry.set(transcriptAtoms.map, { video: row });
      expect(store.get(transcriptMapAtom)).toEqual({ video: row });
      expect(anotherStore.get(transcriptMapAtom)).toEqual({});
      expect(projected).toContainEqual(["video"]);
      store.set(transcriptMapAtom, {});
      expect(registry.get(transcriptAtoms.map)).toEqual({});
      release();
      expect(store.get(transcriptMapAtom)).toEqual({});
      store.set(transcriptMapAtom, { video: row });
      expect(anotherStore.get(transcriptMapAtom)).toEqual({});
    })
  )
);
