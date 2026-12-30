import { isDownloadTaskKind } from "@vidbee/task-queue/types";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as MutableHashMap from "effect/MutableHashMap";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Option from "effect/Option";
import * as References from "effect/References";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { parsePartyProfile } from "../../../shared/PartySourceUrls.model.js";
import { PartyChosenPath } from "./PartyChosenPath.js";
import { curate, curationSource, previewCuration } from "./PartyCuration.js";
import { makeDownloadBatches } from "./PartyDownloadBatches.js";
import { withLost } from "./PartyEvidence.js";
import { faceCommand, faceMedia, processFaceJob } from "./PartyFaces.js";
import { readHealth } from "./PartyHealth.js";
import { makeHealthRecovery } from "./PartyHealthRecovery.js";
import { healthScan } from "./PartyHealthScan.js";
import { makeMaintenanceLog } from "./PartyMaintenanceLog.js";
import { completionState, isCurrentCompletion, scanLibrary } from "./PartyScan.js";
import { makePartyServices } from "./PartyServices.js";
import { isAgent } from "./PartySession.js";
import { fail, failUnexpected, failureDetail, logFailure, TextId } from "./PartyStore.js";
import { decidePartyUpdate, planPartyUpdate, recordPartyUpdate } from "./PartyUpdateFiles.js";
import { interruptUpdates, updateReceipts } from "./PartyUpdateStore.js";
import { makePartyUpdates } from "./PartyUpdates.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type * as ManagedRuntime from "effect/ManagedRuntime";
import type { DesktopChange } from "../../../shared/DesktopEvents.model.js";
import type {
  AddLinksResult,
  DownloadScope,
  LinkResult,
  OriginalCommand,
  OriginalReport,
  PartyFailure,
  Portrait,
  Request,
  Status,
  TilePicture,
  TileRequest,
} from "../../../shared/Parties.model.js";
import type {
  DiscoveryPage,
  DiscoveryRun,
  DiscoveryTools,
  ParticipantData,
} from "../../../shared/PartyDiscovery.model.js";
import type { FaceCommand } from "../../../shared/PartyFaces.model.js";
import type { FolderResult, PartyFolders } from "../../../shared/PartyFolders.model.js";
import type { MaintenanceKind } from "../../../shared/PartyMaintenance.model.js";
import type { MapQueueReading, MapQueueResult } from "../../../shared/PartyMapQueue.model.js";
import type { AccountPicture } from "./AccountPictures.js";
import type { MemberReport } from "./GalleryReports.js";
import type { CollectionJob, SocialEvent } from "./PartyCollection.model.js";
import type { CurationDraft, CurationReview, TrainingExport } from "./PartyCuration.service.js";
import type { Directory } from "./PartyDirectory.js";
import type { DownloadSource } from "./PartyDownloadBatches.js";
import type { DownloadPart } from "./PartyDownloadPort.js";
import type { FaceDriver } from "./PartyFaces.js";
import type { PartyMapQueue } from "./PartyMapQueue.js";
import type { PartyFiles } from "./PartyMedia.js";
import type { StorageOwner } from "./PartyRecovery.js";
import type { PartyQueue } from "./PartyScan.js";
import type { PartyServices } from "./PartyServices.js";
import type { PartyUpdateRef, StagedFile, UpdateRecord } from "./PartyUpdateFiles.js";
import type { UpdatePort } from "./PartyUpdateWork.js";

/** The operations take their folder from PartyChosenPath. Without one they open the dialog themselves. */
interface FolderPort {
  /** Open the native folder dialog. It gives nothing when the user closes it. */
  readonly choose: Effect.Effect<string | undefined, PartyFailure>;
}

/** What the library does before a folder dialog. `refused` is the answer of a job that cannot start. */
interface Prepared<A> {
  readonly cancelled: A;
  readonly refused?: A;
}

/**
 * Desktop adapters borrowed by the library. Queue ownership and the download database remain with the existing application.
 *
 * @category models
 * @since 0.0.0
 */
export interface PartyDesktop {
  readonly changes?: Pick<Directory, "prepare" | "commit">;
  readonly collection?: {
    readonly read: (job: CollectionJob) => Stream.Stream<SocialEvent, PartyFailure>;
    readonly exportGraph: Effect.Effect<{ readonly saved: boolean; readonly nodes: number }, PartyFailure>;
  };
  readonly curation?: {
    readonly layer: Layer.Layer<CurationDraft | CurationReview | TrainingExport>;
    readonly reconcile: (db: PartyServices["db"]) => Effect.Effect<void, PartyFailure>;
  };
  readonly destinations?: FolderPort & {
    /** Refuse what cannot start, and name the selected items that are no longer the reviewed ones. */
    readonly check: (
      db: PartyServices["db"],
      input: Request<"MoveMedia">,
      resolved: PartyServices["session"]["resolved"]
    ) => Effect.Effect<ReadonlyArray<string>, PartyFailure>;
    readonly move: (
      db: PartyServices["db"],
      input: Request<"MoveMedia">,
      resolved: PartyServices["session"]["resolved"]
    ) => Effect.Effect<
      {
        moved: number;
        cancelled: boolean;
        incomplete?: number;
        left?: ReadonlyArray<string>;
        changed?: ReadonlyArray<string>;
      },
      PartyFailure
    >;
    readonly nameImages: (db: PartyServices["db"]) => Effect.Effect<void, PartyFailure>;
    /** Check or repair the original files of one party. A token serves only the client that received it. */
    readonly originals?: (input: OriginalCommand, client: number) => Effect.Effect<OriginalReport, PartyFailure>;
  };
  readonly discovery?: {
    readonly tools: Effect.Effect<DiscoveryTools, PartyFailure>;
    readonly version: (source: Request<"StartDiscoveryJob">["source"]) => string;
    readonly choose: (
      input: Request<"StartDiscoveryJob">
    ) => Effect.Effect<{ readonly file: string } | { readonly status: "unsupported" | "cancelled" }, PartyFailure>;
    readonly read: (input: Request<"StartDiscoveryJob">, site: string) => Effect.Effect<DiscoveryPage, PartyFailure>;
  };
  /** Home hears from the mapping queue which downloads started, so the desktop has to report these too. */
  readonly downloads?: DownloadSource & Required<Pick<DownloadSource, "started">>;
  readonly faces?: FaceDriver;
  readonly files: PartyFiles & { readonly close: Effect.Effect<void> };
  readonly folders?: FolderPort & {
    /** Refuse what cannot start. */
    readonly check: (db: PartyServices["db"], input: Request<"SetFolder">) => Effect.Effect<void, PartyFailure>;
    readonly read: (db: PartyServices["db"], input: Request<"Folders">) => Effect.Effect<PartyFolders, PartyFailure>;
    readonly change: (
      db: PartyServices["db"],
      input: Request<"SetFolder">
    ) => Effect.Effect<FolderResult, PartyFailure>;
    /** Save which accounts follow a party folder, so that a dispatch needs no open library. */
    readonly refresh: (db: PartyServices["db"]) => Effect.Effect<void, PartyFailure>;
  };
  readonly friend?: Parameters<typeof makePartyServices>[0]["friend"];
  readonly links?: {
    /** Start or find the downloads of post links. Each one is linked before the next address is read. */
    readonly add: (
      input: Request<"AddLinks">,
      link: (taskIds: ReadonlyArray<string>) => Effect.Effect<LinkResult, PartyFailure>
    ) => Effect.Effect<AddLinksResult, PartyFailure>;
  };
  /** Runs work that no request waits for, with the application's logger. */
  readonly logging: Pick<ManagedRuntime.ManagedRuntime<never, never>, "runFork">;
  /** The shared mapping queue works without an open library, except for reading a party's accounts at a start. */
  readonly mapQueue?: {
    readonly startUpdate?: PartyMapQueue["startUpdate"];
    readonly status: (input: Request<"MapQueue">) => Effect.Effect<MapQueueReading, PartyFailure>;
    readonly control: (input: Request<"ControlMapQueue">) => Effect.Effect<MapQueueResult, PartyFailure>;
    /** Leave a paused run behind. Quitting waits for this, so it must end within a short time. */
    readonly stop: Effect.Effect<void>;
  };
  /** Call the listener when any mapper has saved and released a profile, whoever started it. */
  readonly observeMaps?: (listener: () => void) => () => void;
  readonly observeReports: (listener: (report: MemberReport) => void) => () => void;
  readonly participant?: (file?: string) => Effect.Effect<ParticipantData, PartyFailure>;
  readonly pictures?: {
    readonly observe: (listener: (picture: AccountPicture) => void) => () => void;
    readonly read: (url: string, source: "network" | "cache") => Effect.Effect<Portrait | null, PartyFailure>;
  };
  readonly portraits?: Parameters<PartyServices["media"]["portrait"]>[1];
  readonly previewDownload?: (
    task: Readonly<Task>,
    paths: ReadonlyArray<{ readonly path: string; readonly stamp: string | null }>
  ) => Effect.Effect<"eligible" | "queued" | "failed" | "unavailable" | "replaced", PartyFailure>;
  readonly queue: PartyQueue & {
    /** Reports every change of a completed task, so the same completion can come more than once. */
    readonly observe: (onComplete: (task: Readonly<Task>) => void, onRemoved: (taskId: string) => void) => () => void;
  };
  readonly reconcileDownloads?: Effect.Effect<void>;
  /** Tell agents what changed in the library. It must not throw. */
  readonly record?: (change: DesktopChange) => void;
  readonly recoverDownload?: (
    task: Readonly<Task>,
    paths: ReadonlyArray<{ readonly path: string; readonly stamp: string | null }>
  ) => Effect.Effect<boolean, PartyFailure>;
  readonly signIn?: UpdatePort["signIn"];
  readonly storage: StorageOwner;
  /** Find or make a smaller copy of a saved picture. */
  readonly tilePicture?: (input: TileRequest) => Effect.Effect<TilePicture, PartyFailure>;
  /** Allow disabling new updates while keeping status and cancellation available. */
  readonly updatesEnabled?: () => boolean;
  readonly userData: string;
}

/**
 * Repeat a job without repeating its log entry. While it keeps failing only the first failure and then the recovery
 * are logged, and the steps inside the job stay quiet too.
 */
const steadily = (
  job: Effect.Effect<void, PartyFailure>,
  messages: { readonly waiting: string; readonly recovered: string }
) => {
  let failing = false;
  return Effect.suspend(() => (failing ? Effect.provideService(job, References.MinimumLogLevel, "None") : job)).pipe(
    Effect.matchCauseEffect({
      onSuccess: () => {
        const recovered = failing;
        failing = false;
        return recovered ? Effect.logInfo(messages.recovered) : Effect.void;
      },
      onFailure: (cause) => {
        if (failing || Cause.hasInterrupts(cause)) return Effect.void;
        failing = true;
        return Effect.logWarning(messages.waiting, cause.pipe(Cause.squash, failureDetail));
      },
    })
  );
};

/**
 * Manage lazy database acquisition, queued observations, scans and exclusive recovery for one desktop lifetime.
 *
 * **Example** (Read status through the host's access gate)
 *
 * ```ts
 * import { makePartyHost } from "./PartyHost.entry.js"
 * import type { PartyDesktop } from "./PartyHost.entry.js"
 * export const status = (desktop: PartyDesktop) => {
 *   const host = makePartyHost(desktop)
 *   return { read: host.read(host.status), stop: host.stop }
 * }
 * ```
 *
 * @category lifecycle
 * @since 0.0.0
 */
export const makePartyHost = (desktop: PartyDesktop) => {
  const { storage, files, userData } = desktop;
  const record = (change: DesktopChange) => desktop.record?.(change);
  const batches =
    desktop.downloads === undefined
      ? undefined
      : makeDownloadBatches({
          ...desktop.downloads,
          changed: (batchId, phase) => record({ kind: "partyBatchChanged", batchId, phase }),
        });
  const previews = Semaphore.makeUnsafe(1);
  const closing = Deferred.makeUnsafe<void>();
  let downloadWorker: Fiber.Fiber<void> | undefined;
  let downloadChecks: Fiber.Fiber<void> | undefined;
  const healthRecovery = makeHealthRecovery(desktop);
  const healthCommands = Semaphore.makeUnsafe(1);
  let healthWorker: Fiber.Fiber<void, PartyFailure> | undefined;
  let services: PartyServices | undefined;
  let stopped = false;
  let queue: PartyQueue | undefined;
  let unsubscribe: (() => void) | undefined;
  let scan: Fiber.Fiber<void, PartyFailure> | undefined;
  // An update must wait for a scan that began after its mapper or queue
  // released the files. A scan already in progress cannot serve that purpose.
  let indexing: Deferred.Deferred<void, PartyFailure> | undefined;
  let requested: "completion" | "now" | undefined;
  // Runs after a scan for a completed download. Without it, a batch of downloads would keep scans running back to back.
  let rest: Fiber.Fiber<void> | undefined;
  let owed = false;
  // What a scan read of each completed task: reported since the last scan began, in the running scan, in finished ones.
  const reported = MutableHashMap.empty<string, string>();
  let reading = MutableHashMap.empty<string, string>();
  const covered = MutableHashMap.empty<string, string>();
  const repeated = MutableHashSet.empty<string>();
  let reconciliation: Fiber.Fiber<void> | undefined;
  let maintaining = false;
  const maintenance = makeMaintenanceLog();
  let incomplete = false;
  let reader: Fiber.Fiber<boolean, PartyFailure> | undefined;
  let runningId: string | undefined;
  let enqueued = false;
  const opening = Semaphore.makeUnsafe(1);
  const gate = Semaphore.makeUnsafe(64);
  const exclusive = gate.withPermits(64);
  const events = Semaphore.makeUnsafe(1);
  const dialogs = Semaphore.makeUnsafe(1);
  // The download folders are not part of the graph, so an open editor must not see them as a new revision.
  let folderChanges = 0;
  // A stale projection sends new downloads to a former folder. It must not close the library.
  const refreshFolders = (db: PartyServices["db"]) =>
    (desktop.folders?.refresh(db) ?? Effect.void).pipe(
      Effect.catchCause(logFailure("Party folders could not be refreshed"))
    );
  const acquire = opening.withPermit(
    Effect.gen(function* () {
      if (stopped) return yield* fail("cancelled");
      if (services !== undefined) return services;
      const db = yield* storage.open;
      const instance = makePartyServices({
        db,
        ...(desktop.friend === undefined ? {} : { friend: desktop.friend }),
        storage,
        files,
        liveTask: (id, path) => {
          const task = queue?.get(id);
          return task?.status === "completed" && task.output?.filePath === path;
        },
      });
      // Opening a store (including a restored backup) must never resume network access.
      yield* interruptUpdates(db);
      yield* instance.collections.interrupted;
      yield* instance.directory.discovery.interrupted;
      yield* healthScan(instance).pause;
      if (batches !== undefined) yield* batches.interrupt(instance);
      // Draft recovery must not prevent browsing the graph. Resume independently
      // rejects a draft from a different database or cleanup generation.
      if (desktop.curation !== undefined)
        yield* desktop.curation
          .reconcile(db)
          .pipe(Effect.tapCause(logFailure("Curation drafts could not be checked")), Effect.ignore);
      // Also covers a restored backup and a transfer that was interrupted before its refresh.
      yield* refreshFolders(db);
      services = instance;
      return instance;
    })
  );
  let recognition: Fiber.Fiber<void> | undefined;
  const stopFaces = Effect.gen(function* () {
    const running = recognition;
    if (running !== undefined) yield* Fiber.interrupt(running);
  });
  const drainFaces = () => {
    const driver = desktop.faces;
    const app = services;
    if (driver === undefined || app === undefined || stopped || maintaining || recognition !== undefined) return;
    const running = Effect.runFork(
      Effect.gen(function* () {
        while (!stopped && !maintaining && services === app) {
          yield* Effect.sleep(100);
          if (!(yield* processFaceJob(app.db, driver, files.inspect))) break;
        }
      }).pipe(Effect.ignoreCause)
    );
    recognition = running;
    running.addObserver(() => {
      if (recognition === running) recognition = undefined;
    });
  };
  const forgetCompletions = () => {
    MutableHashMap.clear(reported);
    MutableHashMap.clear(reading);
    MutableHashMap.clear(covered);
    MutableHashSet.clear(repeated);
  };
  const stopRest = () => {
    const running = rest;
    rest = undefined;
    owed = false;
    if (running !== undefined) running.pipe(Fiber.interrupt, Effect.runFork);
  };
  /** Let other work run for as long as the scan took. Whatever completes in the meantime shares the next scan. */
  const startRest = (took: Duration.Duration) => {
    const running = Duration.min(took, Duration.seconds(5)).pipe(Effect.sleep, Effect.runFork);
    rest = running;
    running.addObserver(() => {
      if (rest !== running) return;
      rest = undefined;
      if (owed) schedule("completion");
    });
  };
  const schedule = (reason: "completion" | "now" = "now"): void => {
    if (stopped || maintaining) return;
    if (scan !== undefined) {
      if (requested !== "now") requested = reason;
      return;
    }
    if (reason === "completion" && rest !== undefined) {
      owed = true;
      return;
    }
    stopRest();
    let notify: Deferred.Deferred<void, PartyFailure> | undefined;
    let took = Duration.zero;
    let result: Effect.Success<ReturnType<typeof scanLibrary>> | undefined;
    const job = Effect.gen(function* () {
      yield* Effect.sleep(40);
      const app = yield* acquire;
      // All requests received during the debounce or store open are already
      // covered by this scan. Only later events require another pass.
      requested = undefined;
      notify = indexing;
      indexing = undefined;
      MutableHashSet.clear(repeated);
      reading = MutableHashMap.fromIterable(reported);
      MutableHashMap.clear(reported);
      const pictures = desktop.pictures;
      [took, result] = yield* Effect.timed(
        scanLibrary({
          userData,
          files,
          queue,
          services: app,
          picture: pictures && ((url) => pictures.read(url, "cache")),
        })
      );
      drainFaces();
      if (desktop.destinations !== undefined) yield* desktop.destinations.nameImages(app.db);
    }).pipe(
      Effect.tapCause(logFailure("The library scan stopped")),
      Effect.catchDefect(() => fail("unavailable"))
    );
    const fiber = desktop.logging.runFork(job);
    scan = fiber;
    fiber.addObserver((exit) => {
      if (notify !== undefined) Deferred.doneUnsafe(notify, Exit.isFailure(exit) ? fail("unavailable") : Effect.void);
      if (scan !== fiber) return;
      if (Exit.isFailure(exit) && indexing !== undefined && requested === undefined) {
        Deferred.doneUnsafe(indexing, fail("unavailable"));
        indexing = undefined;
      }
      scan = undefined;
      incomplete = Exit.isFailure(exit);
      record({ kind: "partyLibraryChanged", complete: !incomplete });
      // A repeated report can be the only sign that a file is back, so only a scan that read everything covers it.
      if (result?.whole === true && !incomplete) {
        for (const [id, state] of reading) MutableHashMap.set(covered, id, state);
        for (const id of result.wanting) MutableHashMap.remove(covered, id);
      } else MutableHashMap.clear(covered);
      if (A.some(A.fromIterable(repeated), (id) => !MutableHashMap.has(covered, id))) requested ??= "completion";
      MutableHashSet.clear(repeated);
      MutableHashMap.clear(reading);
      if (reason === "completion") startRest(took);
      const next = requested;
      requested = undefined;
      if (next !== undefined) schedule(next);
    });
  };
  const cancelScan = Effect.gen(function* () {
    const active = scan;
    if (indexing !== undefined) {
      Deferred.doneUnsafe(indexing, fail("changed"));
      indexing = undefined;
    }
    scan = undefined;
    requested = undefined;
    stopRest();
    forgetCompletions();
    if (active !== undefined) yield* Fiber.interrupt(active);
  });
  const read = <A>(run: (app: PartyServices) => Effect.Effect<A, PartyFailure>) =>
    gate.withPermit(
      Effect.gen(function* () {
        const initial = services === undefined;
        const app = yield* acquire;
        if (initial && scan === undefined) schedule();
        return yield* run(app);
      })
    );
  // Only an owner action can start a friend session. Reject unknown credentials on a cold
  // desktop without opening, migrating or scanning a library.
  const friendRead = <A>(run: (app: PartyServices) => Effect.Effect<A, PartyFailure>) =>
    gate.withPermit(Effect.suspend(() => (stopped || services === undefined ? fail("missing") : run(services))));
  /** Tell agents of a change that no scan follows. A failed one, or null for a closed dialog, changed nothing. */
  const write = <A>(run: (app: PartyServices) => Effect.Effect<A, PartyFailure>) =>
    read(run).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          if (result !== null) record({ kind: "partyLibraryChanged", complete: !incomplete });
        })
      )
    );
  const jobs = MutableHashMap.empty<string, Fiber.Fiber<void>>();
  const stoppingJobs = Effect.fnUntraced(function* () {
    yield* jobs.pipe(MutableHashMap.values, Fiber.interruptAll);
    MutableHashMap.clear(jobs);
    if (services !== undefined) yield* services.directory.discovery.interrupted.pipe(Effect.ignore);
  });
  const discoveryTools = (input: Request<"DiscoveryTools">) =>
    read((app) =>
      Effect.andThen(app.directory.requireParty(input.partyId), desktop.discovery?.tools ?? fail("unavailable"))
    );
  const discoveryStep = Effect.fnUntraced(function* (
    app: PartyServices,
    client: number,
    input: Request<"StartDiscoveryJob">,
    run: DiscoveryRun,
    sites: readonly string[],
    driver: NonNullable<PartyDesktop["discovery"]>
  ) {
    const update = <A>(body: Effect.Effect<A, PartyFailure>) =>
      write((current) => (current === app ? body : fail("stalePreview")));
    const store = app.directory.discovery;
    const emptyPage = (status: "cancelled" | "unsupported" | "failed"): DiscoveryPage => ({
      status,
      requests: 0,
      bytes: 0,
      observations: [],
    });
    const readPage = Effect.fnUntraced(function* (site: string) {
      let request = input;
      // A reserved desktop job can wait for its file without using up the reader's time.
      // Agent requests already have a path. Neither mode stores the selected path in a checkpoint.
      if ((input.source === "profile" || input.source === "socid") && input.file === undefined) {
        const selection = yield* dialogs.withPermit(driver.choose(input));
        if ("status" in selection) return emptyPage(selection.status);
        request = { ...input, file: selection.file };
      }
      const limit = input.source === "discord" ? Duration.minutes(3) : Duration.seconds(20);
      return yield* driver.read(request, site).pipe(Effect.timeout(limit));
    });
    for (const [index, site] of sites.entries()) {
      const page = yield* readPage(site).pipe(Effect.orElseSucceed(() => emptyPage("failed")));
      const last = index === sites.length - 1 || page.status === "cancelled" || page.status === "rateLimited";
      const checkpoint = yield* update(store.checkpoint(client, run, site, page, last));
      if (checkpoint.status !== "running") return;
    }
  });
  const startDiscoveryJob = (client: number, input: Request<"StartDiscoveryJob">) =>
    write((app) =>
      Effect.gen(function* () {
        const driver = desktop.discovery;
        if (driver === undefined) return yield* fail("unavailable");
        const { source, sites, handle, url, file, clientId } = input;
        const local = source === "socid" || source === "profile";
        if (
          (source === "maigret") !== (sites !== undefined) ||
          (sites !== undefined &&
            (sites.length === 0 || sites.length > 4 || A.dedupe(sites).length !== sites.length)) ||
          (source === "github" || source === "maigret") !== (handle !== undefined) ||
          (source !== "discord" && clientId !== undefined) ||
          local !== (url !== undefined) ||
          (local && isAgent(client)) !== (file !== undefined) ||
          (url !== undefined &&
            (source === "socid"
              ? parsePartyProfile(url) === null
              : !/^https?:\/\/[^/?#@\s]+(?:\/[^?#\s]*)?$/i.test(url)))
        )
          return yield* fail("invalid");
        const { run, created } = yield* app.directory.discovery.reserve(client, input, driver.version(source));
        if (created) {
          const task = discoveryStep(app, client, input, run, sites ?? [source], driver).pipe(
            Effect.tapCause(logFailure("A discovery job stopped")),
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.void
                : write((current) =>
                    current === app ? app.directory.discovery.end(input.partyId, run.id, "failed") : fail("changed")
                  ).pipe(Effect.asVoid, Effect.ignoreCause)
            )
          );
          const fiber = yield* Effect.forkDetach(task, { uninterruptible: false });
          MutableHashMap.set(jobs, run.id, fiber);
          fiber.addObserver(() => {
            MutableHashMap.remove(jobs, run.id);
          });
        }
        return run;
      }).pipe(Effect.uninterruptible)
    );
  const cancelDiscoveryJob = Effect.fnUntraced(function* (input: Request<"CancelDiscoveryJob">) {
    const result = yield* write((app) => app.directory.discovery.end(input.partyId, input.runId, "cancelled"));
    const job = Option.getOrUndefined(MutableHashMap.get(jobs, input.runId));
    if (job !== undefined) yield* Fiber.interrupt(job);
    return result;
  });
  const withDownloads = <A>(
    run: (app: PartyServices, manager: ReturnType<typeof makeDownloadBatches>) => Effect.Effect<A, PartyFailure>
  ) => (batches === undefined ? fail("unavailable") : read((app) => run(app, batches)));
  // A preview can wait for a drive that no longer answers. Closing must not wait with it, because it needs every permit
  // of the gate. A second preview waits before the gate, so that waiting ones cannot use up its permits.
  const previewDownloads = (input: DownloadScope, clientId: number) =>
    withDownloads((app, manager) => manager.preview(app, input, clientId)).pipe(
      previews.withPermit,
      Effect.raceFirst(Effect.andThen(Deferred.await(closing), fail("cancelled")))
    );
  const interruptHealth = Effect.gen(function* () {
    const active = healthWorker;
    healthWorker = undefined;
    if (active !== undefined) yield* Fiber.interrupt(active);
  });
  const pauseHealth = healthCommands.withPermit(
    Effect.gen(function* () {
      if (healthWorker === undefined) return;
      yield* interruptHealth;
      if (services !== undefined) yield* healthScan(services).pause;
    })
  );
  const startHealth = (job: ReturnType<typeof healthScan>) => {
    const worker = desktop.logging.runFork(job.run);
    healthWorker = worker;
    worker.addObserver(() => {
      if (healthWorker === worker) healthWorker = undefined;
      record({ kind: "partyHealthChanged" });
    });
  };
  const scanHealth = (input: Request<"ScanHealth">) =>
    read((app) =>
      healthCommands.withPermit(
        Effect.gen(function* () {
          if (stopped) return yield* fail("cancelled");
          const job = healthScan(app);
          if (input.action !== "resume") {
            yield* interruptHealth;
            if (input.action === "start") yield* job.pause;
          }
          const progress = yield* job.command(input);
          if (progress.phase === "running" && healthWorker === undefined) {
            startHealth(job);
          }
          return progress;
        }).pipe(Effect.uninterruptible)
      )
    );
  // One explicitly admitted listing at a time. Only storage work uses the gate.
  // The reader's scope owns the entire child process group, including on interruption.
  const recordCollection = (collectionId: string | undefined) => {
    if (collectionId !== undefined) record({ kind: "partyCollectionChanged", collectionId });
  };
  const saveEntries = Effect.suspend(() =>
    services === undefined ? Effect.void : Effect.ignore(services.collections.flush)
  );
  const pump = (): void => {
    const port = desktop.collection;
    if (port === undefined || stopped || maintaining) return;
    if (reader !== undefined) {
      enqueued = true;
      return;
    }
    enqueued = false;
    const work = Effect.gen(function* () {
      yield* Effect.yieldNow;
      const next = yield* read((app) => app.collections.next);
      if (next === undefined) return false;
      runningId = next.id;
      yield* Effect.gen(function* () {
        const job = yield* read((app) => app.collections.start(next.id));
        let ended = false;
        yield* Stream.runForEach(port.read(job), (event) =>
          read((app) => app.collections.add(job, event)).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                ended = event.type === "end";
              })
            )
          )
        ).pipe(
          // Save a group that is still open while the reader waits for its site.
          Effect.raceFirst(
            Effect.forever(
              Effect.andThen(
                Effect.sleep(250),
                Effect.suspend(() => read((app) => app.collections.flush))
              )
            )
          )
        );
        if (!ended) yield* read((app) => app.collections.failed(next.id, "incomplete"));
      }).pipe(
        Effect.tapCause(logFailure("Reading an account listing stopped")),
        Effect.catchDefect(() => fail("unavailable")),
        Effect.catch((error) =>
          error.code === "cancelled"
            ? Effect.void
            : read((app) => app.collections.failed(next.id, error.code === "folder" ? "folder" : "reader"))
        )
      );
      return true;
    }).pipe(Effect.tapCause(logFailure("The listing queue stopped")));
    const fiber = desktop.logging.runFork(work);
    reader = fiber;
    fiber.addObserver((exit) => {
      if (reader !== fiber) return;
      reader = undefined;
      recordCollection(runningId);
      runningId = undefined;
      if (enqueued || (Exit.isSuccess(exit) && exit.value)) {
        enqueued = true;
        pump();
      }
    });
  };
  const stopReader = Effect.gen(function* () {
    const active = reader;
    reader = undefined;
    if (active !== undefined) recordCollection(runningId);
    runningId = undefined;
    enqueued = false;
    if (active !== undefined) yield* Fiber.interrupt(active);
    yield* saveEntries;
  });
  const collect = (input: Request<"Collect">) =>
    desktop.collection === undefined
      ? fail("unavailable")
      : read((app) => app.collections.enqueue(input).pipe(Effect.tap(() => Effect.sync(pump))));
  const cancelCollection = (input: Request<"CancelCollection">) =>
    read((app) =>
      app.collections.cancel(input).pipe(
        Effect.tap(() => {
          // The observer of the reader reports the collection that is running.
          if (input.id !== runningId || reader === undefined) return Effect.sync(() => recordCollection(input.id));
          enqueued = true;
          return Fiber.interrupt(reader);
        })
      )
    );
  const setAccountUpdates = (input: Request<"SetAccountUpdates">) =>
    write((app) =>
      Effect.gen(function* () {
        const result = yield* app.directory.setAccountUpdates(input);
        const id = runningId;
        const active = reader;
        if (
          input.stopped &&
          id !== undefined &&
          active !== undefined &&
          (yield* app.db.number(
            `SELECT EXISTS(SELECT 1 FROM social_run r JOIN party_update_reader l ON l.request_id=r.request_id
              WHERE r.id=? AND r.account_id=? AND r.status='cancelled') n`,
            id,
            input.accountId
          )) === 1 &&
          active === reader
        ) {
          enqueued = true;
          yield* Fiber.interrupt(active);
        }
        return result;
      })
    );
  const syncIndex = Effect.gen(function* () {
    if (stopped || maintaining) return yield* fail("changed");
    const signal = Deferred.makeUnsafe<void, PartyFailure>();
    indexing = signal;
    schedule();
    return yield* Deferred.await(signal).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (indexing === signal) indexing = undefined;
        })
      )
    );
  });
  // A renderer cannot redeem a private preview token. In particular, an
  // empty account list must never reach the planner, where it means all.
  const updateClient = Number.MIN_SAFE_INTEGER;
  const updates = makePartyUpdates({
    read,
    launch: (work) => desktop.logging.runFork(work),
    enabled: () => desktop.updatesEnabled?.() ?? true,
    ...(desktop.mapQueue === undefined ? {} : { maps: desktop.mapQueue }),
    ...(desktop.signIn === undefined ? {} : { signIn: desktop.signIn }),
    sync: syncIndex,
    preview: (job, links) => {
      if (links.length === 0 || queue === undefined) return fail("unavailable");
      const scope = {
        policy: "all",
        media: "all",
        partyIds: [job.result.partyId],
        accountIds: A.map(links, (l) => l.accountId),
        listings: [],
        partyUpdateId: job.result.updateId,
      } as const;
      return previewDownloads(scope, updateClient);
    },
    start: (input) => withDownloads((app, manager) => manager.start(app, input, updateClient)),
    batch: (id) =>
      withDownloads((app, manager) => manager.list(app, { id })).pipe(
        Effect.map(A.head),
        Effect.map(Option.getOrUndefined)
      ),
    control: (input) => withDownloads((app, manager) => manager.control(app, input)),
    receipts: (app, job) =>
      batches === undefined
        ? fail("unavailable")
        : batches
            .updateFiles(app, job.result.updateId)
            .pipe(Effect.flatMap((delivery) => updateReceipts(app, job, delivery))),
    collect: (job, reader, link) =>
      desktop.collection === undefined
        ? fail("unavailable")
        : read((app) =>
            app.collections
              .enqueue({ ...reader, partyId: job.result.partyId }, "gallery-dl", "bundled", {
                id: job.result.updateId,
                version: link.accountVersion,
              })
              .pipe(Effect.tap(() => Effect.sync(pump)))
          ),
    cancelCollection,
  });
  const edits = Semaphore.makeUnsafe(1);
  const curation = <A>(
    job: Effect.Effect<
      A,
      PartyFailure,
      CurationDraft | CurationReview | TrainingExport | import("./PartyCuration.service.js").PartyCurationSource
    >
  ) =>
    read((app) =>
      desktop.curation === undefined
        ? fail("unavailable")
        : curationSource({ db: app.db, files }).pipe(
            Layer.merge(desktop.curation.layer),
            Layer.build,
            Effect.flatMap((ctx) => Effect.provide(job, ctx)),
            Effect.scoped
          )
    );
  const exportGraph = read(() => desktop.collection?.exportGraph ?? fail("unavailable"));
  const status = Effect.fnUntraced(function* (app: PartyServices): Effect.fn.Return<Status, PartyFailure> {
    const { db } = app;
    const meta = yield* db.metadata;
    const pending = yield* db.number(`SELECT count(*) n FROM content i WHERE sha IS NULL AND EXISTS(
      SELECT 1 FROM occurrence o WHERE o.item_id=i.id AND o.available=1 AND (
        EXISTS(SELECT 1 FROM observation s JOIN claim c ON c.account_id=s.account_id WHERE s.occurrence_id=o.id)
        OR EXISTS(SELECT 1 FROM party_item WHERE item_id=i.id)))`);
    const total = yield* db.number("SELECT count(*) n FROM content");
    const unverified = yield* db.number("SELECT count(*) n FROM content WHERE sha IS NULL");
    const withheld = yield* db.number("SELECT EXISTS(SELECT 1 FROM ignored) OR EXISTS(SELECT 1 FROM quarantine) n");
    return maintenance.remember({
      revision: meta.revision,
      folders: folderChanges,
      scanning: scan !== undefined || owed,
      partial: meta.partial === 1 || incomplete,
      unattributed: yield* app.evidence.unattributed,
      pending,
      verified: total - unverified,
      withheld: withheld === 1 && pending > 0,
      cleanup: meta.cleanup === 1,
      lastRefresh: meta.last_refresh,
      backup: storage.backupExists(),
    });
  });
  // The window waits for the library as before. An agent would run into its own time limit, so it gets the last
  // known counts together with the operation that holds the library.
  // An operation stops the scan and starts it again at its end, so a scan is owed for as long as it runs.
  const lastStatus = () =>
    maintenance.snapshot({
      folders: folderChanges,
      scanning: scan !== undefined || owed || maintaining,
      backup: storage.backupExists(),
    });
  // The window already polls status. Read just outstanding work, without loading batch history
  // or putting a party's activity in the shared maintenance snapshot.
  const scopedStatus = Effect.fnUntraced(function* (app: PartyServices, partyId?: string) {
    const base = yield* status(app);
    if (partyId === undefined) return base;
    const owns = `(i.party=? OR EXISTS(SELECT 1 FROM download_part p WHERE p.task=i.task AND p.party=?))`;
    const tasks = yield* app.db.rows(
      TextId,
      `SELECT i.task id FROM download_item i WHERE i.state='active' AND ${owns}
       UNION SELECT task_id id FROM party_link WHERE party_id=? AND completed IS NULL`,
      partyId,
      partyId,
      partyId
    );
    let waiting = yield* app.db.number(
      `SELECT count(*) n FROM download_batch b JOIN download_item i ON i.batch=b.id
       WHERE b.phase='running' AND i.state='pending' AND ${owns}`,
      partyId,
      partyId
    );
    let active = 0;
    for (const { id } of tasks) {
      const state = desktop.queue.get(id)?.status;
      if (state === "running" || state === "processing") active++;
      else if (
        state === "queued" ||
        state === "retry-scheduled" ||
        (state === undefined && desktop.queue.starting?.(id) === true)
      )
        waiting++;
    }
    return active + waiting > 0 ? { ...base, downloads: { partyId, active, waiting } } : base;
  });
  const currentStatus = (client: number, partyId?: string) =>
    Effect.suspend(() =>
      isAgent(client) && maintenance.busy()
        ? Effect.sync(lastStatus)
        : read((app) => scopedStatus(app, partyId)).pipe(
            Effect.map(maintenance.annotate),
            // After a failed restore the library cannot be read, yet the result of the restore has to stay readable.
            Effect.catch((failure) =>
              isAgent(client) && !stopped && maintenance.hasResults()
                ? Effect.succeed({ ...lastStatus(), error: failure.code })
                : Effect.fail(failure)
            )
          )
    );
  const maintain = <A>(
    kind: MaintenanceKind,
    body: Effect.Effect<A, PartyFailure>,
    subject: { readonly partyId?: string; readonly accountId?: string } = {}
  ) =>
    maintenance.track<A>(kind, subject, (observe) =>
      exclusive(
        Effect.gen(function* () {
          if (stopped) return yield* fail("cancelled");
          maintaining = true;
          return yield* cancelScan.pipe(
            Effect.andThen(stopFaces),
            Effect.andThen(pauseHealth),
            // A long job must not keep received entries in memory, and unlinking an account ends its listing.
            Effect.andThen(saveEntries),
            Effect.andThen(
              // Later answers come from this count, so it is read after all earlier work. Work on the store file
              // itself must not open the library first.
              Effect.suspend(() =>
                services === undefined && (kind === "backup" || kind === "restore" || kind === "retry")
                  ? Effect.void
                  : Effect.flatMap(acquire, status).pipe(Effect.ignore)
              )
            ),
            Effect.andThen(body),
            Effect.ensuring(
              Effect.sync(() => {
                maintaining = false;
                schedule();
                if (enqueued) pump();
              })
            ),
            observe
          );
        }).pipe(Effect.uninterruptible)
      )
    );
  /** Announce a folder change. A folder can be saved before moving its files fails, so a failure counts too. */
  const announceFolder = <A extends { readonly cancelled: boolean }>(job: Effect.Effect<A, PartyFailure>) =>
    Effect.onExit(job, (exit) =>
      Effect.sync(() => {
        if (Exit.isFailure(exit) || !exit.value.cancelled) folderChanges += 1;
      })
    );
  /**
   * Ask for the folder before the job takes the library, so that agents can work while the dialog is open.
   * An agent has already chosen one. `prepare` refuses what cannot start and gives the answer for a closed dialog.
   * A refusal opens no dialog, because the user would choose a folder for nothing.
   *
   * The dialog stays open when its window goes away, and what the user then chooses is still done. Only a job
   * that has begun holds up the end of the request: quitting must wait for moving files, but not for a dialog.
   */
  const withFolder = Effect.fnUntraced(function* <A>(
    choose: Effect.Effect<string | undefined, PartyFailure>,
    prepare: (app: PartyServices) => Effect.Effect<Prepared<A>, PartyFailure>,
    job: Effect.Effect<A, PartyFailure>
  ): Effect.fn.Return<A, PartyFailure> {
    const chosen = yield* PartyChosenPath;
    if (Option.isSome(chosen)) return yield* job;
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        yield* restore(dialogs.take(1));
        const { cancelled, refused } = yield* restore(read(prepare)).pipe(Effect.onError(() => dialogs.release(1)));
        if (refused !== undefined) {
          yield* dialogs.release(1);
          return refused;
        }
        let begun = false;
        const dialog = yield* choose.pipe(
          Effect.flatMap((path) => {
            if (path === undefined) return Effect.succeed(cancelled);
            begun = true;
            return Effect.provideService(job, PartyChosenPath, Option.some(path));
          }),
          Effect.ensuring(dialogs.release(1)),
          Effect.forkDetach
        );
        return yield* restore(Fiber.join(dialog)).pipe(
          Effect.onInterrupt(() => (begun ? Fiber.await(dialog) : Effect.void))
        );
      })
    );
  });
  const moveMedia = (input: Request<"MoveMedia">) => {
    const port = desktop.destinations;
    if (port === undefined) return fail("unavailable");
    const account = "accountId" in input.scope ? { accountId: input.scope.accountId } : undefined;
    return withFolder(
      port.choose,
      (app) =>
        Effect.map(port.check(app.db, input, app.session.resolved), (changed) => ({
          cancelled: { moved: 0, cancelled: true },
          ...(changed.length > 0 ? { refused: { moved: 0, cancelled: false, changed } } : {}),
        })),
      maintain(
        "moveMedia",
        Effect.flatMap(acquire, (app) => {
          const move = port.move(app.db, input, app.session.resolved);
          // The account keeps the folder even if no file had to move. Selected files change no folder.
          return account === undefined ? move : announceFolder(Effect.tap(move, () => refreshFolders(app.db)));
        }),
        { partyId: input.partyId, ...account }
      )
    );
  };
  const setFolder = (input: Request<"SetFolder">) => {
    const port = desktop.folders;
    if (port === undefined) return fail("unavailable");
    const change = (app: PartyServices) => announceFolder(port.change(app.db, input));
    if (input.action === "clear") return write(change);
    return withFolder(
      port.choose,
      Effect.fnUntraced(function* (app) {
        yield* port.check(app.db, input);
        const folders = yield* port.read(app.db, { partyId: input.partyId });
        return { cancelled: { folders, moved: 0, cancelled: true } };
      }),
      // Only moving files needs the library for itself. The claims behind the projection cannot change under a permit.
      input.moveExisting
        ? maintain("setFolder", Effect.flatMap(acquire, change), {
            partyId: input.partyId,
            ...(input.accountId === undefined ? {} : { accountId: input.accountId }),
          })
        : write(change)
    );
  };
  const recoverStore = (action: Request<"Recovery">["action"]) =>
    maintain(
      action,
      Effect.gen(function* () {
        if (action === "restore") {
          yield* stoppingJobs();
          yield* stopReader;
          batches?.clear();
          healthRecovery.clear();
          services?.session.clear();
          services = undefined;
          yield* storage.restore(
            (id, created, completed) => isCurrentCompletion({ task: desktop.queue.get(id), created, completed }),
            "preserve"
          );
        } else if (action === "backup") yield* storage.backup;
        else {
          yield* stoppingJobs();
          yield* stopReader;
          batches?.clear();
          healthRecovery.clear();
          services?.session.clear();
          services = undefined;
          storage.close();
          yield* storage.finish;
        }
        const app = yield* acquire;
        return yield* status(app);
      })
    );
  const recovery = (action: Request<"Recovery">["action"]) =>
    action === "backup" ? recoverStore(action) : updates.replaceLibrary(recoverStore(action));
  const forget = (client: number, token: string) =>
    maintain(
      "forget",
      Effect.flatMap(acquire, (app) =>
        app.recovery.forget(client, token).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              healthRecovery.clear();
              batches?.clear();
            })
          ),
          Effect.tap(() => desktop.curation?.reconcile(app.db) ?? Effect.void)
        )
      )
    );
  const previewParticipant = Effect.fnUntraced(function* (client: number, input: Request<"PreviewParticipant">) {
    if (isAgent(client) !== (input.file !== undefined)) return yield* fail("invalid");
    if (desktop.participant === undefined) return yield* fail("unavailable");
    const app = yield* read((instance) => Effect.as(instance.directory.requireParty(input.partyId), instance));
    const result = yield* dialogs.withPermit(desktop.participant(input.file));
    return yield* read((current) =>
      current === app ? app.directory.discovery.stage(client, input.partyId, result) : fail("stalePreview")
    );
  });
  const previewAccounts = (client: number, input: Request<"PreviewAccounts">) =>
    // The preview holds for one revision, which a later save of entries would change.
    read((app) => Effect.andThen(saveEntries, app.directory.preview(client, input, desktop.changes?.prepare)));
  const applyAccounts = (client: number, token: string) =>
    maintain(
      "applyAccounts",
      Effect.gen(function* () {
        const app = yield* acquire;
        const result = yield* app.directory.apply(client, token, desktop.changes?.commit);
        yield* refreshFolders(app.db);
        const id = runningId;
        if (
          id !== undefined &&
          (yield* app.db.number("SELECT EXISTS(SELECT 1 FROM social_run WHERE id=? AND status='running') n", id)) === 0
        ) {
          yield* stopReader;
          enqueued = true;
        }
        return result;
      })
    );
  const clearIgnore = (client: number, input: Request<"ClearIgnore">) =>
    maintain(
      "clearIgnore",
      Effect.flatMap(acquire, (app) =>
        app.recovery.clear(client, input).pipe(Effect.tap(() => desktop.curation?.reconcile(app.db) ?? Effect.void))
      )
    );
  const observe = (run: (app: PartyServices) => Effect.Effect<void, PartyFailure>) => {
    if (stopped) return;
    // Never throw from a queue event or perform a synchronous SQLite operation in its dispatch stack.
    desktop.logging.runFork(
      Effect.gen(function* () {
        yield* Effect.yieldNow;
        if (stopped) return;
        yield* gate.withPermit(events.withPermit(Effect.flatMap(acquire, run)));
      }).pipe(
        Effect.tapCause(logFailure("A library event was lost")),
        Effect.catchCause(() =>
          Effect.sync(() => {
            incomplete = true;
          })
        )
      )
    );
  };
  // Links are admitted ahead of the slower library scan and in order with later removals.
  const settleLinks = () => observe((app) => app.links.settle({ get: desktop.queue.get, thorough: false }));
  const linkMedia = (input: Request<"LinkMedia">) =>
    read((app) =>
      app.links.link(input, desktop.queue).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            settleLinks();
            schedule();
          })
        )
      )
    );
  const detach = desktop.observeReports((report) => {
    // Capture the exact immutable completion while the validated dispatch still owns it.
    // A new dispatch can reuse both the task ID and attempt number before the deferred write.
    const completion = desktop.queue.get(report.taskId);
    if (completion?.status !== "completed" || completion.createdAt !== report.createdAt) return;
    observe((app) =>
      Effect.gen(function* () {
        if (desktop.queue.get(report.taskId) !== completion) return;
        yield* app.evidence.stage(report, completion.enteredStatusAt);
        if (desktop.queue.get(report.taskId) !== completion) {
          yield* app.evidence.removeTask(report.taskId);
          return;
        }
        if ((yield* app.db.number("SELECT EXISTS(SELECT 1 FROM claim) n")) === 1) schedule("completion");
      })
    );
  });
  const pictures = desktop.pictures;
  const savedPictures = MutableHashMap.empty<string, number>();
  let announced = 0;
  const detachPictures = pictures?.observe(({ profileUrl, pictureUrl }) => {
    const profile = parsePartyProfile(profileUrl);
    if (stopped || profile === null) return;
    const key = `${profile.site}:${profile.account}`;
    const order = ++announced;
    // Download before taking a permit, even while the library is unopened: its first scan then finds the picture in
    // the cache. A missing picture is cosmetic and never marks the library partial.
    desktop.logging.runFork(
      pictures.read(pictureUrl, "network").pipe(
        Effect.tap((picture) =>
          Effect.sync(() => {
            if (picture === null || (services === undefined && !storage.initialized())) return;
            observe((app) =>
              Effect.suspend(() => {
                // Downloads can finish out of order. Keep the picture that was announced last.
                if (order < Option.getOrElse(MutableHashMap.get(savedPictures, key), () => 0)) return Effect.void;
                MutableHashMap.set(savedPictures, key, order);
                return app.evidence.savePicture(profile, picture).pipe(Effect.ignore);
              })
            );
          })
        ),
        Effect.catchCause(logFailure("Account picture could not be saved"))
      )
    );
  });
  // Mapped posts reach the library only through a scan. An unopened library reads them with its first one.
  let mapped: Fiber.Fiber<void> | undefined;
  const detachMaps = desktop.observeMaps?.(() => {
    if (stopped || mapped !== undefined || !(services !== undefined || storage.initialized())) return;
    // Maps of one account often end close together, so one scan reads them all.
    mapped = Effect.sleep("3 seconds").pipe(
      Effect.andThen(
        Effect.sync(() => {
          mapped = undefined;
          schedule();
        })
      ),
      Effect.runFork
    );
  });
  const reconciliationPaths = (task: Readonly<Task>) =>
    gate.withPermit(
      Effect.suspend(() =>
        services === undefined
          ? Effect.succeed([])
          : services.evidence.reconciliationPaths(task.id, task.createdAt, task.enteredStatusAt, task.output?.filePath)
      )
    );
  const ready = () => {
    if (stopped || queue !== undefined) return;
    queue = desktop.queue;
    if (batches !== undefined) {
      // Always let startup finish opening the queue. An unopened library has no admitted work.
      const step = steadily(
        withDownloads((app, manager) => manager.step(app)),
        { waiting: "Party downloads are waiting", recovered: "Party downloads continue" }
      );
      downloadWorker = Effect.gen(function* () {
        yield* Effect.sleep("1 second");
        if (services === undefined || stopped || maintaining) return;
        yield* step;
      }).pipe(Effect.forever, desktop.logging.runFork);
      // A drive that no longer answers must hold up neither the batches nor their controls.
      const verify = steadily(
        withDownloads((app, manager) => manager.verify(app, files)),
        { waiting: "Checks of downloaded files are waiting", recovered: "Checks of downloaded files continue" }
      );
      downloadChecks = Effect.gen(function* () {
        yield* Effect.sleep("1 second");
        if (services === undefined || stopped || maintaining) return;
        yield* verify;
      }).pipe(Effect.forever, desktop.logging.runFork);
    }
    const reconcileDownloads = desktop.reconcileDownloads;
    if (reconcileDownloads !== undefined) {
      let after = "";
      const pass = steadily(
        Effect.andThen(
          reconcileDownloads,
          gate.withPermit(
            Effect.gen(function* () {
              const app = services;
              if (app === undefined || maintaining || stopped) return;
              const rows = yield* app.evidence.liveBatch(after, 8);
              for (const row of rows) {
                after = row.id;
                yield* app.media.reconcile(row).pipe(Effect.ignore);
              }
              if (rows.length < 8) after = "";
            })
          )
        ),
        { waiting: "File reconciliation is waiting", recovered: "File reconciliation continues" }
      );
      reconciliation = Effect.sleep("5 seconds").pipe(Effect.andThen(pass), Effect.forever, desktop.logging.runFork);
    }
    unsubscribe = desktop.queue.observe(
      (task) => {
        if (services === undefined && !storage.initialized()) return;
        settleLinks();
        const state = completionState(task);
        const last = MutableHashMap.get(MutableHashMap.has(reading, task.id) ? reading : covered, task.id);
        if (
          !incomplete &&
          !MutableHashMap.has(reported, task.id) &&
          Equal.equals(last, state) &&
          Option.isSome(state)
        ) {
          MutableHashSet.add(repeated, task.id);
          return;
        }
        if (Option.isSome(state)) MutableHashMap.set(reported, task.id, state.value);
        schedule("completion");
      },
      (id) => {
        for (const states of [reported, reading, covered]) MutableHashMap.remove(states, id);
        MutableHashSet.remove(repeated, id);
        if (services !== undefined || storage.initialized()) observe((app) => app.evidence.removeTask(id));
      }
    );
    if (services !== undefined || storage.initialized()) schedule();
  };
  const stop = Effect.gen(function* () {
    if (stopped) return;
    stopped = true;
    yield* Deferred.succeed(closing, undefined);
    yield* updates.stop;
    detach();
    detachPictures?.();
    detachMaps?.();
    if (mapped !== undefined) yield* Fiber.interrupt(mapped);
    unsubscribe?.();
    if (desktop.mapQueue !== undefined) yield* desktop.mapQueue.stop;
    if (downloadWorker !== undefined) yield* Fiber.interrupt(downloadWorker);
    if (downloadChecks !== undefined) yield* Fiber.interrupt(downloadChecks);
    if (reconciliation !== undefined) yield* Fiber.interrupt(reconciliation);
    yield* cancelScan;
    yield* stopFaces;
    yield* stoppingJobs();
    yield* stopReader;
    yield* pauseHealth.pipe(Effect.ignore);
    yield* files.close;
    yield* Effect.gen(function* () {
      if (services !== undefined) yield* services.collections.interrupted.pipe(Effect.ignore);
      batches?.clear();
      healthRecovery.clear();
      services?.session.clear();
      services = undefined;
      storage.close();
    }).pipe(exclusive);
  });
  return {
    read,
    friendRead,
    write,
    discoveryTools,
    startDiscoveryJob,
    cancelDiscoveryJob,
    previewParticipant,
    previewDownloads,
    startDownloads: (input: Request<"StartDownloads">, clientId: number) =>
      withDownloads((app, manager) => manager.start(app, input, clientId)),
    downloadBatches: (input: Request<"DownloadBatches">) => withDownloads((app, manager) => manager.list(app, input)),
    controlDownloads: (input: Request<"ControlDownloads">) =>
      withDownloads((app, manager) => manager.control(app, input)),
    /** The verified files and the open posts of one party update, also after a restart. */
    partyUpdateFiles: (updateId: string) => withDownloads((app, manager) => manager.updateFiles(app, updateId)),
    /** What the staging of a party update asks and reports. Nothing else may call these. */
    planPartyUpdate: (ref: PartyUpdateRef) => read((app) => planPartyUpdate(app, ref)),
    decidePartyUpdate: (ref: PartyUpdateRef, staged: ReadonlyArray<StagedFile>) =>
      read((app) => decidePartyUpdate(app, ref, staged)),
    recordPartyUpdate: (taskId: string, result: UpdateRecord) => read((app) => recordPartyUpdate(app, taskId, result)),
    health: (input: Request<"Health">) =>
      read((app) => Effect.flatMap(healthScan(app).status, (scan) => readHealth(app, input, scan))),
    faces: (input: FaceCommand) =>
      read((app) =>
        Effect.gen(function* () {
          const result = yield* faceCommand(app.db, input);
          if (input.action === "pause" || input.action === "disable" || input.action === "delete") yield* stopFaces;
          if (input.action === "enable" || input.action === "scan" || input.action === "resume") schedule();
          if (input.action === "deep" || input.action === "resume") drainFaces();
          return result;
        })
      ),
    faceMedia: (id: string) =>
      read((app) =>
        desktop.faces === undefined ? fail("unavailable") : faceMedia(app.db, id, desktop.faces, files.inspect)
      ),
    // A scan reads every file of a folder, so it does not hold up the library.
    originals: (input: OriginalCommand, clientId: number) => {
      const run = () => desktop.destinations?.originals?.(input, clientId) ?? fail("unavailable");
      if (input.action !== "repair" && input.action !== "restore") return run();
      // Folder changes share this gate. Refresh source links after the worker commits.
      return exclusive(
        Effect.gen(function* () {
          if (stopped) return yield* fail("cancelled");
          maintaining = true;
          return yield* cancelScan.pipe(
            Effect.andThen(run),
            Effect.ensuring(
              Effect.sync(() => {
                maintaining = false;
                schedule();
                if (enqueued) pump();
              })
            )
          );
        })
      );
    },
    // It reads only the picture itself, so it does not wait for the library.
    tilePicture: (input: TileRequest) => desktop.tilePicture?.(input) ?? fail("unavailable"),
    scanHealth,
    previewRecovery: (input: Request<"PreviewRecovery">, clientId: number) =>
      read((app) => healthRecovery.preview(app, input, clientId)),
    applyRecovery: (input: Request<"ApplyRecovery">, clientId: number) =>
      read((app) => healthRecovery.apply(app, input, clientId)),
    reconciliationPaths,
    schedule: () => schedule(),
    status,
    currentStatus,
    recovery,
    recoverPost: (input: Request<"RecoverPost">) =>
      read((app) =>
        Effect.gen(function* () {
          const recover = desktop.recoverDownload;
          if (recover === undefined || queue === undefined) return yield* fail("unavailable");
          const tasks = yield* app.evidence.missingTasks(input);
          let count = 0;
          for (const row of tasks) {
            const task = queue.get(row.id);
            if (task?.status !== "completed" || task.enteredStatusAt !== row.saved) continue;
            if (!isDownloadTaskKind(task.kind) || task.kind === "subtitles" || task.kind === "playlist") continue;
            // Reuse this read permit. Taking another permit here can deadlock a queued recovery writer.
            const paths = yield* app.evidence.reconciliationPaths(
              task.id,
              task.createdAt,
              task.enteredStatusAt,
              task.output?.filePath
            );
            if (yield* recover(task, withLost({ lost: row.lost, named: paths }))) count++;
          }
          return count;
        })
      ),
    moveMedia,
    linkMedia,
    folders: (input: Request<"Folders">) => read((app) => desktop.folders?.read(app.db, input) ?? fail("unavailable")),
    setFolder,
    addLinks: Effect.fn("PartyHost.addLinks")(function* (input: Request<"AddLinks">) {
      yield* read((app) => app.db.one(TextId, "SELECT id FROM party WHERE id=?", input.partyId));
      // Reading an address can take minutes. Library maintenance must not wait for it.
      return yield* desktop.links?.add(input, (taskIds) =>
        linkMedia({ partyIds: [input.partyId], taskIds, linked: true })
      ) ?? fail("unavailable");
    }),
    setAccountUpdates,
    updateParty: updates.command,
    mapQueue: (input: Request<"MapQueue">) => desktop.mapQueue?.status(input) ?? fail("unavailable"),
    controlMapQueue: (input: Request<"ControlMapQueue">) => desktop.mapQueue?.control(input) ?? fail("unavailable"),
    /** An agent started these downloads itself, so no batch and no mapping run tells Home about them. */
    downloadsStarted: (parts: ReadonlyArray<DownloadPart>) => {
      const started = desktop.downloads?.started;
      return started === undefined ? Effect.void : Effect.forEach(parts, started, { concurrency: 1, discard: true });
    },
    previewAccounts,
    applyAccounts,
    forget,
    clearIgnore,
    setPortrait: (input: Request<"SetPortrait">) => write((app) => app.media.portrait(input, desktop.portraits)),
    collect,
    cancelCollection,
    curate: (input: Request<"Curate">) => edits.withPermit(curation(curate(input))),
    previewCrop: (input: Request<"PreviewCrop">) => curation(previewCuration(input)),
    exportGraph,
    ready,
    stop,
  };
};

/**
 * One desktop's shared library access gate, scan scheduler and shutdown action.
 *
 * @category models
 * @since 0.0.0
 */
export type PartyHost = ReturnType<typeof makePartyHost>;
let host: PartyHost | undefined;
/**
 * Register the desktop host after the complete transport is ready. Subsequent calls leave the current host intact.
 *
 * **Example** (Supply adapters created by desktop boot)
 *
 * ```ts
 * import { startPartyHost } from "./PartyHost.entry.js"
 * import type { PartyDesktop } from "./PartyHost.entry.js"
 * export const start = (makeAdapters: () => PartyDesktop) => startPartyHost(makeAdapters())
 * ```
 *
 * @category lifecycle
 * @since 0.0.0
 */
export const startPartyHost = (desktop: PartyDesktop): void => {
  host ??= makePartyHost(desktop);
};
/**
 * Attach queue listeners only after task recovery has completed. A cold store stays closed until needed.
 *
 * **Example** (Connect the queue-ready callback)
 *
 * ```ts
 * import { partyQueueReady } from "./PartyHost.entry.js"
 * export const subscribe = (onReady: (listener: () => void) => void) =>
 *   onReady(partyQueueReady)
 * ```
 *
 * @category lifecycle
 * @since 0.0.0
 */
export const partyQueueReady = (): void => {
  host?.ready();
};
/**
 * Detach task observers and await the scan, file reader and database shutdown before the app quits.
 *
 * **Example** (Release the host before running the final quit hook)
 *
 * ```ts
 * import { stopPartyHost } from "./PartyHost.entry.js"
 * export const dispose = (finish: () => void) => stopPartyHost().then(finish)
 * ```
 *
 * @category lifecycle
 * @since 0.0.0
 */
export const stopPartyHost = (): Promise<void> => {
  const active = host;
  host = undefined;
  return Effect.runPromise(active?.stop ?? Effect.void);
};
/**
 * Resolve the active desktop host when the effect runs. Convert a missing host or an unexpected defect to a library error.
 *
 * **Example** (Read current indexing status for an RPC)
 *
 * ```ts
 * import { withPartyHost } from "./PartyHost.entry.js"
 * export const status = withPartyHost(host => host.read(host.status))
 * ```
 *
 * @category lifecycle
 * @since 0.0.0
 */
export const withPartyHost = <A>(run: (host: PartyHost) => Effect.Effect<A, PartyFailure>) =>
  Effect.suspend(() => (host === undefined ? fail("unavailable") : run(host))).pipe(
    Effect.catchDefect(failUnexpected("A library request ended unexpectedly"))
  );
