import { expect, it } from "@effect/vitest";
import { Task } from "@vidbee/task-queue/Task.model";
import * as A from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as S from "effect/Schema";
import { TranscriptContent, TranscriptHost } from "../../src/main/lib/DesktopTranscript.service.js";
import {
  makeTranscriptCommands,
  makeTranscriptImporter,
  makeTranscriptLifecycle,
  OnForcedTranscriptRetry,
  projectTranscriptDetail,
  withTranscriptContent,
} from "../../src/main/lib/TranscriptHost.layer.js";
import { listRecordFromHead } from "../../src/main/lib/transcript-list-snapshot.js";
import { Detail, ImportResult } from "../../src/shared/Transcript.model.js";
import type { TaskCreationMetadata } from "@vidbee/task-queue/Task.model";
import type { EnqueueTranscriptionInput } from "@vidbee/transcription/Enqueue.model";

const item = Task.make({
  id: "media",
  kind: "video",
  input: { kind: "video", url: "fixture:media", title: "Fixture" },
  parentId: null,
  priority: 0,
  groupKey: "fixture",
  status: "completed",
  prevStatus: null,
  statusReason: null,
  enteredStatusAt: 0,
  attempt: 0,
  maxAttempts: 1,
  nextRetryAt: null,
  progress: { percent: null, bytesDownloaded: null, bytesTotal: null, speedBps: null, etaMs: null, ticks: 0 },
  output: null,
  lastError: null,
  pid: null,
  pidStartedAt: null,
  createdAt: 0,
  updatedAt: 0,
});

const detail = Detail.make({
  downloadTaskId: item.id,
  transcriptionTaskId: null,
  transcriptId: null,
  title: "Fixture",
  record: null,
  sources: [],
  listState: "none",
  stage: null,
  stageHistory: [],
  updatedAt: 0,
  error: null,
  asrTier: null,
  speakerCount: "auto",
  sourceKind: null,
  rediarize: false,
  sourceFilePath: "/fixture/media",
});

const fixture = () => {
  const calls: unknown[] = [];
  let latest: Task | undefined;
  const mark = Effect.sync(() => {
    calls.push("forced");
  });
  const record = (event: unknown) =>
    Effect.sync(() => {
      calls.push(event);
    });
  const commands = makeTranscriptCommands({
    host: {
      getTranscriptSnapshot: () => record("snapshot").pipe(Effect.as(detail)),
      broadcastTranscript: () => record("broadcast"),
      readUiLanguage: Effect.succeed("es"),
      readActiveAsrTier: Effect.succeed("minimal"),
    },
    ops: {
      queue: Effect.succeed({
        get: () => Effect.succeed(item),
        children: () => Effect.sync(() => (latest === undefined ? [] : [latest])),
        active: () => Effect.sync(() => latest),
        enqueue: (request: EnqueueTranscriptionInput) => record(request),
        retry: (id) => record(["retry", id]),
        cancel: (id) => record(["cancel", id]),
      }),
      prepareStore: record("store"),
      sourceFile: () => Effect.succeed("/fixture/media"),
      latestRecord: () => Effect.succeed(null),
      listHeads: () => Effect.succeed([]),
      activate: () => Effect.void,
      remember: (id, key) => record(["remember", id, key]),
      clearLiveAsrView: () => record("clear"),
      updateDefaultTier: () => Effect.void,
      announceOverlay: () => Effect.void,
      announceRediarize: () => Effect.void,
      provider: Effect.succeed("cloud"),
      cloudModel: Effect.succeed("cloud-model"),
      switchCaption: () => record("caption"),
      awaitCommand: (action) => action,
      adopt: (action) => action,
    },
  });
  return {
    commands,
    mark,
    calls,
    setLatest: (task: Task) => {
      latest = task;
    },
  };
};

it.effect("retains pinned local tier, speaker count and full agent conversation provenance", () =>
  Effect.gen(function* () {
    const { commands, calls } = fixture();
    const creation: TaskCreationMetadata = {
      origin: "agent",
      agentConversation: { downloadId: "media", threadId: "thread", promptId: "prompt" },
    };
    const result = yield* commands.startTranscriptionForDownload("media", false, "quality", 2, creation);
    expect(result).toBe(detail);
    expect(calls).toEqual([
      "store",
      {
        creation,
        downloadTaskId: "media",
        sourceFilePath: "/fixture/media",
        title: "Fixture",
        trigger: "manual",
        asrTier: "quality",
        provider: "local",
        cloudModelId: "cloud-model",
        language: "es",
        speakerCount: 2,
      },
      ["remember", "media", "asr"],
      "snapshot",
      "broadcast",
    ]);
  })
);

it.effect("marks only a retry that enters forced start before gathering the enqueue inputs", () =>
  Effect.gen(function* () {
    const { commands, mark, calls, setLatest } = fixture();
    const run = commands.retryTranscription("media").pipe(Effect.provideService(OnForcedTranscriptRetry, mark));

    yield* run;
    expect(calls).toContainEqual(expect.objectContaining({ trigger: "manual", provider: "cloud" }));
    expect(calls).not.toContain("forced");
    calls.length = 0;

    const failed = Task.make({
      ...item,
      id: "old",
      kind: "transcription",
      input: {
        kind: "transcription",
        url: "/fixture/media",
        options: { asrTier: "minimal", provider: "cloud", cloudModelId: "cloud-model" },
      },
      parentId: "media",
      status: "failed",
    });
    setLatest(failed);
    yield* run;
    expect(calls).toEqual([["retry", "old"], "snapshot", "broadcast"]);
    calls.length = 0;

    setLatest(
      Task.make({
        ...failed,
        input: { ...failed.input, options: { ...failed.input.options, cloudModelId: "previous" } },
      })
    );
    yield* run;
    expect(calls).toEqual([
      "forced",
      "store",
      expect.objectContaining({ trigger: "force", cloudModelId: "cloud-model" }),
      ["remember", "media", "asr"],
      "snapshot",
      "broadcast",
    ]);
    calls.length = 0;

    yield* commands.cancelTranscription("media");
    expect(calls).toEqual([["cancel", "old"], "clear", "snapshot", "broadcast"]);
    calls.length = 0;

    const result = yield* commands.selectTranscriptSource("media", "unknown");
    expect(result).toBe(detail);
    expect(calls).toEqual(["snapshot"]);
  })
);

it.effect("keeps the synchronous boot and model-fill callback order", () =>
  Effect.gen(function* () {
    const calls: string[] = [];
    let cloud = true;
    const mark = (event: string) =>
      Effect.sync(() => {
        calls.push(event);
      });
    const lifecycle = makeTranscriptLifecycle({
      startHostGpuProbe: mark("gpu"),
      createCoordinator: mark("create").pipe(
        Effect.as({
          start: mark("start"),
          stop: mark("stop"),
          flush: mark("flush"),
        })
      ),
      subscribeModels: (publish) =>
        mark("subscribe").pipe(
          Effect.andThen(publish),
          Effect.as(() => {})
        ),
      publishModels: mark("publish"),
      providerIsCloud: mark("provider").pipe(Effect.andThen(Effect.sync(() => cloud))),
      startFill: (ready) => mark("fill").pipe(Effect.andThen(ready)),
    });

    yield* lifecycle.startIdleMinimalModelFill;
    yield* lifecycle.startAutoTranscription;
    yield* lifecycle.startAutoTranscription;
    cloud = false;
    yield* lifecycle.startIdleMinimalModelFill;
    yield* lifecycle.startIdleMinimalModelFill;
    yield* lifecycle.stopAutoTranscription;
    yield* lifecycle.flushDeferredAutoTranscriptions;
    yield* lifecycle.startAutoTranscription;
    expect(calls).toEqual([
      "subscribe",
      "publish",
      "publish",
      "provider",
      "gpu",
      "create",
      "start",
      "gpu",
      "provider",
      "fill",
      "publish",
      "flush",
      "provider",
      "stop",
      "publish",
      "gpu",
      "create",
      "start",
    ]);
  })
);

it.effect("publishes only after local import finishes and follows the returned row order", () =>
  Effect.gen(function* () {
    const calls: Array<string | string[]> = [];
    const input = ["second", "first", "missing"];
    const result = yield* S.decodeUnknownEffect(S.toType(ImportResult))({
      imported: [
        {
          path: "second",
          downloadId: "second",
          created: false,
          reused: true,
          historyItem: { id: "second", url: "", title: "", type: "audio", status: "completed", downloadedAt: 1 },
        },
        {
          path: "first",
          downloadId: "first",
          created: true,
          reused: false,
          historyItem: { id: "first", url: "", title: "", type: "audio", status: "completed", downloadedAt: 2 },
        },
      ],
      rejected: [{ path: "missing", reason: "missing" }],
    });
    const mark = (event: string | string[]) =>
      Effect.sync(() => {
        calls.push(event);
      });
    const importPaths = makeTranscriptImporter({
      importPaths: (paths) => mark(paths).pipe(Effect.as(result)),
      host: {
        getTranscriptSnapshot: (id) =>
          mark(["snapshot", id]).pipe(Effect.as(Detail.make({ ...detail, downloadTaskId: id }))),
        broadcastTranscript: (snapshot) => mark(["publish", snapshot.downloadTaskId]),
      },
    });
    const actual = yield* importPaths(input);
    expect(actual).toBe(result);
    expect(calls).toEqual([
      input,
      ["snapshot", "second"],
      ["publish", "second"],
      ["snapshot", "first"],
      ["publish", "first"],
    ]);
  })
);

it.effect("publishes the same library update without loading segments unless a skill may need them", () =>
  Effect.gen(function* () {
    const head = {
      id: "transcript",
      downloadTaskId: "media",
      transcriptionTaskId: "task",
      resultKind: "transcript",
      modelVersion: "fixture",
      asrTier: null,
      language: "en",
      sourceFilePath: "/fixture/media",
      sourceKind: "asr" as const,
      supersededAt: null,
      createdAt: 1,
      updatedAt: 2,
    };
    const segment = {
      id: "segment",
      speakerId: null,
      startMs: 0,
      endMs: 1,
      text: "text",
      words: [],
      confidence: null,
      sortIndex: 0,
    };
    const loaded: string[] = [];
    const published: Detail[] = [];
    let selected: typeof head | null = head;
    let needed = false;
    const services = yield* Layer.build(
      Layer.mergeAll(
        Layer.mock(TranscriptHost, {
          broadcastTranscript: (snapshot) =>
            Effect.sync(() => {
              published.push(snapshot);
            }),
        }),
        Layer.mock(TranscriptContent, {
          getById: (id) =>
            Effect.sync(() => {
              loaded.push(id);
              return { ...head, speakers: [], segments: [segment] };
            }),
        })
      )
    );
    const host = withTranscriptContent({
      host: Context.get(services, TranscriptHost),
      content: Effect.succeed(Context.get(services, TranscriptContent)),
      readView: () =>
        Effect.succeed({
          active: undefined,
          download: item,
          downloadTaskId: "media",
          latest: selected,
          selected,
          sourceFilePath: "/fixture/media",
          sources: [],
          task: undefined,
          title: "Fixture",
        }),
      project: (view, record) => Effect.succeed(Detail.make(projectTranscriptDetail({ view, record, partial: null }))),
      projectCues: () => expect.unreachable("cues"),
      scanSidecars: () => Effect.succeed([]),
      skillsNeedText: (id, kind) => {
        expect([id, kind]).toEqual(["media", "transcript"]);
        return Effect.succeed(needed);
      },
      originalStoreFailure: (cause) => cause,
    });
    yield* host.broadcastTranscriptForDownload("media");
    expect(loaded).toEqual([]);
    needed = true;
    yield* host.broadcastTranscriptForDownload("media");
    expect(loaded).toEqual(["transcript"]);
    expect(published[1]?.record?.segments).toHaveLength(1);
    expect(published[0]?.transcriptId).toBe("transcript");
    // The window gets the record without its segments and speakers.
    const [light, full] = A.map(published, (snapshot) => ({
      ...snapshot,
      record: listRecordFromHead(snapshot.record),
    }));
    expect(light).toEqual(full);
    selected = null;
    yield* host.broadcastTranscriptForDownload("media");
    expect(published[2]?.record).toBeNull();
    expect(loaded).toEqual(["transcript"]);
  })
);
