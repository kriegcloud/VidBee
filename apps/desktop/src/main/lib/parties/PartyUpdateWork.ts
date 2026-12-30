import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as H from "effect/HashSet";
import * as O from "effect/Option";
import * as S from "effect/Schema";
import { restrictedListings } from "./PartyCollections.js";
import { checkUpdateFiles } from "./PartyHealthScan.js";
import { fail, key } from "./PartyStore.js";
import { recordCoverage, saveUpdate, updateLinks } from "./PartyUpdateStore.js";
import type * as Fiber from "effect/Fiber";
import type { DownloadBatch, DownloadPreview, PartyFailure, Request } from "../../../shared/Parties.model.js";
import type { MapQueueState } from "../../../shared/PartyMapQueue.model.js";
import type { PartyUpdate } from "../../../shared/PartyUpdate.model.js";
import type { PartyMapQueue } from "./PartyMapQueue.js";
import type { PartyServices } from "./PartyServices.js";
import type { UpdateJob, UpdateLink } from "./PartyUpdateStore.js";

type Work<A> = Effect.Effect<A, PartyFailure>;
type Reader = UpdateJob["readers"][number];
type Issue = PartyUpdate["issues"][number];

/**
 * Desktop operations used by an update. Only the main process supplies the
 * account snapshot, sign-in result and verified file receipts.
 * @category models
 * @since 0.0.0
 */
export interface UpdatePort {
  readonly batch: (id: string) => Work<DownloadBatch | undefined>;
  readonly cancelCollection: (input: Request<"CancelCollection">) => Work<unknown>;
  readonly collect: (job: UpdateJob, reader: Reader, link: UpdateLink) => Work<unknown>;
  readonly control: (input: Request<"ControlDownloads">) => Work<DownloadBatch>;
  readonly enabled: () => boolean;
  readonly launch: (work: Effect.Effect<void>) => Fiber.Fiber<void>;
  readonly maps?: Pick<PartyMapQueue, "status" | "control"> & Partial<Pick<PartyMapQueue, "startUpdate">>;
  readonly preview: (job: UpdateJob, links: ReadonlyArray<UpdateLink>) => Work<DownloadPreview>;
  readonly read: <A>(use: (app: PartyServices) => Work<A>) => Work<A>;
  readonly receipts: (
    app: PartyServices,
    job: UpdateJob
  ) => Work<Pick<PartyUpdate, "added" | "restored"> & { readonly settled: boolean; readonly incomplete: boolean }>;
  readonly signIn?: {
    /** A sign-in window is still open, so a new attempt could neither open one nor trust it. */
    readonly busy?: () => boolean;
    readonly source: () => "dedicated" | "settings" | null;
    readonly confirm: (url: string) => Work<boolean>;
  };
  readonly start: (input: Request<"StartDownloads">) => Work<DownloadBatch>;
  readonly sync: Work<void>;
}

const issue = (link: UpdateLink, reason: Issue["reason"], listing?: string): Issue => ({
  accountId: link.accountId,
  site: link.site,
  account: link.name,
  reason,
  ...(listing === undefined ? {} : { listing }),
});
const restricted = (entry: Issue) =>
  entry.reason === "signIn" ||
  entry.reason === "restricted" ||
  entry.reason === "changed" ||
  (entry.reason === "unsupported" && entry.listing === undefined);
const inScope = (job: UpdateJob, link: UpdateLink) => job.only === null || job.only === link.accountId;
const ready = (job: UpdateJob, links: ReadonlyArray<UpdateLink>) =>
  A.filter(
    links,
    (link) => !A.some(job.result.issues, (entry) => entry.accountId === link.accountId && restricted(entry))
  );
const belongs = (job: UpdateJob, queue: MapQueueState | null): queue is MapQueueState =>
  queue !== null && queue.partyUpdateId === job.result.updateId && queue.partyId === job.result.partyId;
const mappingResult = (job: UpdateJob, queue: MapQueueState, dedicated: boolean): UpdateJob => {
  const issues = A.filter(job.result.issues, (entry) => job.only === null || entry.accountId !== job.only);
  const signIns = A.filter(job.signIns, (entry) => entry.accountId !== job.only);
  const accountFailures = H.fromIterable(
    A.flatMap(queue.errors, (row) => (row.label?.accountId === undefined ? [] : [row.label.accountId]))
  );
  for (const link of job.links) {
    if (!inScope(job, link) || !H.has(accountFailures, link.accountId)) continue;
    const errors = A.filter(queue.errors, (e) => e.label?.accountId === link.accountId);
    const steps = A.flatMap(errors, (e) => (e.stepId === undefined ? [] : [e.stepId]));
    const canSignIn =
      dedicated &&
      link.site === "tiktok" &&
      queue.checkpointId !== undefined &&
      steps.length > 0 &&
      steps.length === errors.length &&
      A.some(errors, (e) => e.code === "authRequired") &&
      A.every(errors, (e) => e.downloadOnly !== true && e.code !== "rateLimited" && e.code !== "unsupported");
    if (canSignIn) signIns.push({ accountId: link.accountId, steps });
    for (const error of errors) {
      const reason =
        error.code === "authRequired"
          ? "signIn"
          : error.code === "rateLimited"
            ? "restricted"
            : error.code === "unsupported"
              ? "unsupported"
              : "incomplete";
      issues.push({
        ...issue(link, reason, error.label?.category ?? undefined),
        ...(reason === "signIn" && canSignIn ? { canSignIn: true } : {}),
      });
    }
  }
  return {
    ...job,
    stage: "verifying",
    signIns,
    mapRun: queue.runId,
    checkpoint: queue.checkpointId ?? null,
    result: { ...job.result, issues, phase: "verifying", checked: job.result.total },
  };
};
const ReaderRow = S.Struct({ id: S.String, listing: S.String, status: S.String, reason: S.NullOr(S.String) });
const active = (row: typeof ReaderRow.Type) => row.status === "running" || row.status === "queued";

/**
 * Advance one saved stage at a time. Network waits and the delay between
 * status reads never hold the library's maintenance permit.
 *
 * **Example** (Look up the current claim before admission)
 * ```ts
 * import { updateWork } from "./PartyUpdateWork.js"
 * export const eligible = (port: Parameters<typeof updateWork>[0]) => updateWork(port).links
 * ```
 * @category services
 * @since 0.0.0
 */
export const updateWork = (port: UpdatePort) => {
  const { read, maps } = port;
  const save = (job: UpdateJob) => read((app) => saveUpdate(app.db, job));
  const links = (job: UpdateJob) => read((app) => updateLinks(app, job));
  const paused = (job: UpdateJob, reason: PartyUpdate["reason"]) =>
    save({ ...job, result: { ...job.result, phase: "paused", reason, noticeId: null } });
  const current = Effect.fnUntraced(function* (job: UpdateJob) {
    const valid = yield* links(job);
    const ids = H.fromIterable(A.map(valid, (l) => l.accountId));
    const changed = A.filter(job.links, (l) => inScope(job, l) && !H.has(ids, l.accountId));
    const gone = H.fromIterable(A.map(changed, (l) => l.accountId));
    const next =
      changed.length === 0
        ? job
        : yield* save({
            ...job,
            signIns: A.filter(job.signIns, (e) => !H.has(gone, e.accountId)),
            result: {
              ...job.result,
              issues: [
                ...A.filter(job.result.issues, (e) => !H.has(gone, e.accountId)),
                ...A.map(changed, (l) => issue(l, "changed")),
              ],
            },
          });
    return { job: next, valid, eligible: ready(next, valid) };
  });
  const checking = Effect.fnUntraced(function* (
    stored: UpdateJob,
    resume: boolean
  ): Effect.fn.Return<UpdateJob, PartyFailure> {
    if (maps?.startUpdate === undefined) return yield* fail("unavailable");
    const { job, valid } = yield* current(stored);
    const { partyId, updateId } = job.result;
    let { queue } = yield* maps.status({});
    if (!belongs(job, queue)) {
      // A consumed or replaced checkpoint cannot authorize another sweep.
      if (job.mapRun !== null || job.only !== null) return yield* paused(job, "changed");
      if (valid.length === 0)
        return yield* save({ ...job, stage: "verifying", result: { ...job.result, phase: "verifying" } });
      const started = yield* maps.startUpdate(partyId, updateId, valid);
      if (!started.accepted) return yield* paused(job, "checks");
      queue = started.queue;
    }
    let latest = job;
    let resuming = resume;
    while (belongs(job, queue)) {
      if (queue.phase === "cancelled") return yield* fail("cancelled");
      // A paused mapper needs a moment to let go of its site. A resume that comes first waits for it.
      if (resuming && !queue.stopping) {
        resuming = false;
        if (queue.phase === "paused") {
          const continued = yield* maps.control({ action: "resume", runId: queue.runId });
          if (!continued.accepted) return yield* paused(latest, "checks");
          queue = continued.queue;
          continue;
        }
      }
      if (!resuming && (queue.phase === "paused" || queue.problem !== null)) return yield* paused(latest, "checks");
      if (queue.phase === "finished") {
        if (A.some(queue.errors, (e) => e.label?.accountId === undefined)) return yield* paused(latest, "checks");
        return yield* save(mappingResult(latest, queue, port.signIn?.source() === "dedicated"));
      }
      const checked = job.only === null ? queue.processed : job.result.checked;
      if (
        latest.mapRun !== queue.runId ||
        latest.checkpoint !== queue.checkpointId ||
        latest.result.checked !== checked
      ) {
        latest = yield* save({
          ...latest,
          mapRun: queue.runId,
          checkpoint: queue.checkpointId ?? null,
          result: { ...latest.result, checked },
        });
      }
      yield* Effect.sleep(300);
      queue = (yield* maps.status({})).queue;
    }
    return yield* paused(latest, "changed");
  });
  const verify = Effect.fnUntraced(function* (stored: UpdateJob) {
    yield* port.sync;
    const { job, eligible } = yield* current(stored);
    for (const { accountId } of eligible) {
      const scope = { partyId: job.result.partyId, accountId };
      let cursor: string | null = "";
      while (cursor !== null) {
        const after: string = cursor;
        cursor = yield* read((app) => checkUpdateFiles(app, scope, after));
        if (cursor !== null) yield* Effect.yieldNow;
      }
    }
    return yield* save({ ...job, stage: "saving", result: { ...job.result, phase: "saving" } });
  });
  const reconcile = Effect.fnUntraced(function* (stored: UpdateJob) {
    const { job, valid } = yield* current(stored);
    const receipts = read((app) => port.receipts(app, job));
    let files = yield* receipts;
    // An item hidden between publication and indexing can never verify. Do
    // not hold the library gate during backoff or wait forever for it.
    for (let attempt = 0; !files.settled && attempt < 6; attempt++) {
      yield* Effect.sleep(500);
      if (attempt === 2) yield* port.sync;
      files = yield* receipts;
    }
    const { added, restored, settled, incomplete } = files;
    const coverage = yield* read((app) => recordCoverage(app, job, valid));
    return yield* save({
      ...job,
      stage: "collecting",
      batch: null,
      result: {
        ...job.result,
        added,
        restored,
        ...coverage,
        reason: !settled || incomplete ? "downloads" : job.result.reason,
        phase: "collecting",
        pending: 0,
      },
    });
  });
  const saving = Effect.fnUntraced(function* (
    stored: UpdateJob,
    resume: boolean
  ): Effect.fn.Return<UpdateJob, PartyFailure> {
    const selected = yield* current(stored);
    let job = selected.job;
    let batch = job.batch === null ? undefined : yield* port.batch(job.batch);
    if (batch === undefined) {
      if (selected.eligible.length === 0) return yield* reconcile(job);
      // Before confirmation the preview is disposable. Persist the token first.
      // After a crash the same ID either owns a durable batch or was never admitted.
      const preview = yield* port.preview(job, selected.eligible);
      const checked = yield* current(job);
      // An account can stop while the preview reads its posts. Preview the others again. The set only gets smaller.
      if (checked.eligible.length !== selected.eligible.length) return yield* saving(checked.job, resume);
      // This action includes the original transfer when a single missing member cannot be fetched alone.
      const pending = preview.eligible + preview.repairs.downloads;
      if (pending === 0)
        return yield* reconcile({
          ...job,
          batch: null,
          result: { ...job.result, reason: preview.unavailable > 0 ? "downloads" : job.result.reason },
        });
      const token = preview.token;
      job = yield* save({
        ...job,
        batch: token,
        batches: A.append(job.batches, token),
        result: {
          ...job.result,
          pending,
          reason: preview.unavailable > 0 ? "downloads" : job.result.reason,
        },
      });
      batch = yield* port.start({ token, galleries: "all" });
    } else if (resume && batch.phase === "paused") {
      batch = yield* port.control({ action: "resume", id: batch.id });
    }
    while (batch !== undefined) {
      if (batch.phase === "paused") return yield* paused(job, batch.reason === "space" ? "space" : "downloads");
      if (batch.phase === "cancelled") return yield* fail("cancelled");
      if (batch.phase === "complete") {
        yield* port.sync;
        if (batch.review > 0) job = { ...job, result: { ...job.result, reason: "downloads" } };
        return yield* reconcile(job);
      }
      const pending = batch.pending + batch.active;
      if (job.result.pending !== pending) job = yield* save({ ...job, result: { ...job.result, pending } });
      yield* Effect.sleep(500);
      batch = yield* port.batch(batch.id);
    }
    return yield* paused(job, "downloads");
  });
  const readGroup = (reader: Reader) =>
    read((app) =>
      app.db.rows(
        ReaderRow,
        "SELECT id,listing,status,reason FROM social_run WHERE request_id=? AND account_id=? ORDER BY rowid",
        reader.requestId,
        reader.accountId
      )
    );
  const collect = Effect.fnUntraced(function* (
    stored: UpdateJob,
    resume: boolean
  ): Effect.fn.Return<UpdateJob, PartyFailure> {
    let job = stored;
    for (const planned of stored.readers) {
      if ((job.only !== null && planned.accountId !== job.only) || A.contains(job.completedReaders, planned.requestId))
        continue;
      const checked = yield* current(job);
      job = checked.job;
      const link = O.getOrUndefined(A.findFirst(checked.eligible, (entry) => entry.accountId === planned.accountId));
      if (link === undefined) continue;
      // A site restriction applies to this update. Do not discard another
      // request's entries, or enqueue further accounts on the same site.
      const blocked = A.some(
        job.result.issues,
        (e) => e.site === link.site && (e.reason === "restricted" || e.reason === "signIn")
      );
      let reader = planned;
      let rows = yield* readGroup(reader);
      if (resume && rows.length > 0) {
        const remains = A.filter(reader.listings, (listing) =>
          A.some(
            rows,
            (row) =>
              row.listing === listing && (row.status === "cancelled" || row.reason === "incomplete" || active(row))
          )
        );
        if (remains.length > 0 && !A.some(rows, active)) {
          reader = { ...reader, requestId: key(), listings: remains };
          job = yield* save({
            ...job,
            readers: A.map(job.readers, (r) => (r.requestId === planned.requestId ? reader : r)),
          });
          rows = [];
        }
      }
      let issues: ReadonlyArray<Issue> = [];
      if (blocked) issues = [issue(link, "restricted")];
      else if (rows.length === 0) {
        // Only one account group can be outstanding. This also keeps the
        // comments reader behind the index pass for its own downloaded media.
        const added = yield* port.collect(job, reader, link).pipe(
          Effect.as(true),
          Effect.catch((error) =>
            error.code === "queueFull" || error.code === "collecting" ? fail(error.code) : Effect.succeed(false)
          )
        );
        if (!added) issues = [issue(link, "unavailable")];
        else rows = yield* readGroup(reader);
      }
      while (A.some(rows, active)) {
        yield* Effect.sleep(350);
        rows = yield* readGroup(reader);
      }
      if (rows.length === 0 && issues.length === 0) issues = [issue(link, "incomplete")];
      for (const row of rows) {
        if (row.status === "observed") continue;
        const restrictedSite = row.reason !== null && A.contains(restrictedListings, row.reason);
        issues = A.append(
          issues,
          issue(
            link,
            restrictedSite ? "restricted" : row.status === "unavailable" ? "unavailable" : "incomplete",
            row.listing
          )
        );
      }
      job = yield* save({
        ...job,
        completedReaders: A.append(job.completedReaders, reader.requestId),
        result: { ...job.result, issues: A.appendAll(job.result.issues, issues) },
      });
    }
    const finishedAt = yield* Clock.currentTimeMillis;
    const completed = yield* current(job);
    const { queue } = maps !== undefined ? yield* maps.status({}) : { queue: null };
    const notice =
      completed.job.signIns.length > 0 &&
      port.signIn?.source() === "dedicated" &&
      belongs(job, queue) &&
      queue.phase === "finished" &&
      queue.runId === job.mapRun &&
      queue.checkpointId === job.checkpoint;
    // A pause or a restart replaced the reason that the saving stage left behind, so ask its batches again.
    const batches = yield* Effect.forEach(job.batches, port.batch, { concurrency: 1 });
    // A failed transfer can mean another post restored the file or the owner excluded it.
    const unsaved =
      A.some(batches, (batch) => (batch?.review ?? 0) > 0) ||
      (A.some(batches, (batch) => (batch?.failed ?? 0) > 0) &&
        (yield* read((app) => port.receipts(app, completed.job))).incomplete);
    return yield* save({
      ...completed.job,
      stage: "finished",
      only: null,
      result: {
        ...completed.job.result,
        phase: "finished",
        reason: unsaved ? "downloads" : completed.job.result.reason,
        noticeId: notice ? key() : null,
        finishedAt,
      },
    });
  });
  const stopChildren = Effect.fnUntraced(function* (job: UpdateJob, action: "pause" | "cancel") {
    if (job.stage === "checking" && maps !== undefined) {
      let { queue } = yield* maps.status({});
      // The mapper refuses to cancel while it lets go of a site. Without this wait the paused run would stay behind
      // and block every later update.
      const cancels = action === "cancel" && job.only === null;
      for (let turn = 0; turn < 50 && cancels && belongs(job, queue) && queue.stopping; turn++) {
        yield* Effect.sleep(100);
        queue = (yield* maps.status({})).queue;
      }
      if (
        belongs(job, queue) &&
        queue.phase !== "cancelled" &&
        (queue.phase !== "finished" || action === "cancel") &&
        !queue.stopping
      ) {
        // A selected retry shares its checkpoint with the other failed
        // accounts. Cancelling the whole map would throw their steps away.
        if (job.only === null) {
          yield* maps.control({ action, runId: queue.runId });
        } else if (queue.phase !== "finished" && queue.phase !== "paused") {
          yield* maps.control({ action: "pause", runId: queue.runId });
        }
      }
    }
    if (job.stage === "saving" && job.batch !== null) {
      const batch = yield* port.batch(job.batch);
      if (batch !== undefined && (batch.phase === "running" || (batch.phase === "paused" && action === "cancel"))) {
        yield* port.control({ action, id: batch.id });
      }
    }
    if (job.stage === "collecting") {
      for (const reader of job.readers) {
        if ((job.only !== null && reader.accountId !== job.only) || A.contains(job.completedReaders, reader.requestId))
          continue;
        const entries = yield* readGroup(reader);
        for (const row of entries) {
          if (active(row))
            yield* port.cancelCollection({ id: row.id, partyId: job.result.partyId }).pipe(Effect.ignore);
        }
      }
    }
  });
  const advance = Effect.fnUntraced(function* (initial: UpdateJob, resume: boolean) {
    let job = initial;
    if (job.stage === "checking") job = yield* checking(job, resume);
    if (job.result.phase === "verifying") job = yield* verify(job);
    if (job.result.phase === "saving") job = yield* saving(job, resume);
    if (job.result.phase === "collecting") job = yield* collect(job, resume);
    return job;
  });
  return { save, links, advance, stopChildren, paused };
};
