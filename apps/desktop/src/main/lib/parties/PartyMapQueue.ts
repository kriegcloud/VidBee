import {
  OnlyFansChatRouteSchema,
  OnlyFansPurchasedRouteSchema,
  onlyFansChatUrl,
  onlyFansPurchasedUrl,
} from "@vidbee/downloader-core/onlyfans-profile";
import { sanitizeOutput } from "@vidbee/task-queue/classifier";
import * as A from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import { uuidV4Unsafe } from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as HashSet from "effect/HashSet";
import * as Match from "effect/Match";
import * as O from "effect/Option";
import * as P from "effect/Predicate";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import { browserRoute, parsePartyProfile } from "../../../shared/PartySourceUrls.model.js";
import { diagnose, makeMapHistory, safeLabel } from "./PartyMapHistory.js";
import { CheckpointProblem, MapProblem, SavedMapQueue, WindowBatch } from "./PartyMapQueue.model.js";
import { fail } from "./PartyStore.js";
import type { PartyFailure, Request } from "../../../shared/Parties.model.js";
import type {
  CheckAttempt,
  MapDownload,
  MapLabel,
  MapQueueChange,
  MapQueueReading,
  MapQueueResult,
  MapQueueState,
  MapQueueStatus,
} from "../../../shared/PartyMapQueue.model.js";
import type { DownloadPart } from "./PartyDownloadPort.js";
import type { MapFile } from "./PartyMapHistory.js";
import type { MapAccount, MapBatch, MapEntry, MapIncident, MapOutcome, MapStep } from "./PartyMapQueue.model.js";

/**
 * One category of an account. `key` is its address when it is mapped on a page of its own. `map` ends when the site is
 * done with it, also after an interruption.
 *
 * @category models
 * @since 0.0.0
 */
export interface MapSource {
  readonly category: string;
  readonly key: string;
  readonly labelKey: string | null;
  readonly map: (wanted: Effect.Effect<boolean, MapProblem>) => Effect.Effect<MapOutcome, MapProblem>;
}
/**
 * Everything the queue borrows from the application: a party's accounts, the mappers, the checkpoint file and the file
 * with recent attempts.
 *
 * @category models
 * @since 0.0.0
 */
export interface MapQueuePort {
  /** The linked accounts of a party, or only the one with this id. */
  readonly accounts: (partyId: string, accountId?: string) => Effect.Effect<ReadonlyArray<MapAccount>, MapProblem>;
  /** The failed and recovered attempts of the last weeks. The queue works without them. */
  readonly attempts: MapFile;
  readonly canMap: (
    partyId: string | null,
    url: string,
    claim?: { readonly id: string; readonly version: number; readonly link: string }
  ) => Effect.Effect<boolean, MapProblem>;
  /** Hear that a run started, ended, paused or was cancelled. It must not throw. */
  readonly changed?: (state: MapQueueState) => void;
  /** True once the application shuts its mappers down. A step that ends after that was cut off, not finished. */
  readonly closing: () => boolean;
  /** Name a category by the key of its source, or null when the address no longer offers it. */
  readonly describe: (url: string, key: string) => Pick<MapSource, "category" | "labelKey"> | null;
  /** Queue the media of one source whose map asked for a later download. False when some of it was not wanted. */
  readonly download: (
    account: MapAccount,
    key: string,
    wanted: Effect.Effect<boolean, MapProblem>,
    retrying: boolean
  ) => Effect.Effect<boolean, MapProblem>;
  readonly sources: (account: MapAccount) => Stream.Stream<MapSource, MapProblem>;
  readonly store: MapFile;
}
/**
 * The shared queue as the host offers it, and the action that leaves a paused run behind when the application quits.
 *
 * @category models
 * @since 0.0.0
 */
export interface PartyMapQueue {
  readonly control: (input: MapQueueChange) => Effect.Effect<MapQueueResult, PartyFailure>;
  /** A party page started a download of this part, so the queue can tell it with the downloads of its own runs. */
  readonly started: (part: DownloadPart) => Effect.Effect<void>;
  /** Host only. Accept a nonempty, versioned plan without giving up any existing checkpoint. */
  readonly startUpdate: (
    partyId: string,
    updateId: string,
    accounts: ReadonlyArray<MapAccount>
  ) => Effect.Effect<MapQueueResult, PartyFailure>;
  readonly status: (input: Request<"MapQueue">) => Effect.Effect<MapQueueReading, PartyFailure>;
  readonly stop: Effect.Effect<void>;
}

type Failure = MapQueueState["errors"][number];
type Owner = Pick<MapQueueState, "runId" | "partyId" | "url" | "partyUpdateId" | "checkpointId">;
type View = Omit<MapQueueState, keyof Owner | "stopping" | "errorCount" | "errors">;
const shownDownloads = 500;
const shownText = 1000;
const partyScope = "party:";
const separator = " · ";
const encode = S.encodeEffect(SavedMapQueue);
const decode = S.decodeUnknownOption(SavedMapQueue);
const decodeChoice = S.decodeUnknownOption(S.fromJsonString(S.Struct({ autoDownload: S.NullOr(S.Boolean) })));
const decodeWindow = S.decodeUnknownOption(WindowBatch);
const newEntry = (account: MapAccount): MapEntry => ({ account, complete: false, done: [], failed: [], pending: [] });
const accountLabel = ({ name, site, accountId, accountVersion }: MapAccount): MapLabel => ({
  ...(accountId === undefined || accountVersion === undefined ? {} : { accountId }),
  account: name,
  site,
  category: null,
  labelKey: null,
});
const isChatRoute = S.is(OnlyFansChatRouteSchema);
const isPurchasedRoute = S.is(OnlyFansPurchasedRouteSchema);
/** The pages that a map reads to find this part. The listing of a chat or of purchases names a page of its own. */
const pagesOf = ({ listing, profile }: DownloadPart): ReadonlyArray<string> => {
  const [kind, id, route] = Str.split(":")(listing);
  if (kind === "chat" && id !== undefined && isChatRoute(route)) return [onlyFansChatUrl(id, route)];
  if (kind === "purchased" && id !== undefined && isPurchasedRoute(route)) return [onlyFansPurchasedUrl(id, route)];
  // A Fansly profile is mapped by its posts or by its media, and the listing is the same for both.
  return browserRoute(profile)?.site === "fansly" ? [`${profile}/posts`, `${profile}/media`] : [profile];
};
// The id lives in memory only: a client that saw a run before a restart has to read the queue again.
const newOwner = (partyId: string | null, url: string | null): Owner => ({ runId: uuidV4Unsafe(), partyId, url });
const has = (steps: ReadonlyArray<MapStep>, key: string) => A.some(steps, (step) => step.key === key);
const without = (steps: ReadonlyArray<MapStep>, key: string) => A.filter(steps, (step) => step.key !== key);
const retried = (entry: MapEntry) => entry.retry ?? [];
/** The steps that have to visit the account again. A failed download has its map already. */
const unmapped = (entry: MapEntry) => A.filter(retried(entry), ({ key }) => !A.contains(entry.done, key));
/** The cause of a step that an earlier version saved without one. */
const unknownIncident = (mapped: boolean): MapIncident => ({
  incidentId: uuidV4Unsafe(),
  sequence: 0,
  stage: mapped ? "download" : "map",
  code: "previousFailure",
  state: null,
  message: null,
  saved: mapped ? "map" : null,
});
/** The ids are random, because a report shows them and must not lead to the account. */
const identified = (entry: MapEntry): MapEntry => ({
  ...entry,
  failed: A.map(entry.failed, (step) => ({
    ...step,
    id: step.id ?? uuidV4Unsafe(),
    incident: step.incident ?? unknownIncident(A.contains(entry.done, step.key)),
  })),
});
const unexpected = MapProblem.make({ code: "failed", state: null, message: null });
// The message of an error can hold a name, an address or a path, so only its code reaches the log.
const errorCode = (error: unknown) =>
  P.hasProperty(error, "code") && P.isString(error.code) ? error.code : P.isError(error) ? error.name : "unknown";
const guarded = <Value, Error>(job: Effect.Effect<Value, Error>) =>
  Effect.catchDefect(job, (defect) =>
    Effect.logWarning("A mapping step ended unexpectedly", { code: errorCode(defect) }).pipe(
      Effect.andThen(Effect.fail(unexpected))
    )
  );
const anyFailed = (batch: MapBatch | null) => A.some(batch?.entries ?? [], (entry) => entry.failed.length > 0);
// Only failures are left when every account is settled and each waiting download has already failed.
const onlyFailures = (batch: MapBatch) =>
  anyFailed(batch) &&
  A.every(
    batch.entries ?? [],
    (entry) =>
      entry.complete && retried(entry).length === 0 && A.every(entry.pending, (step) => has(entry.failed, step.key))
  );

const fromWindow = (saved: WindowBatch, describe: MapQueuePort["describe"]): MapBatch => {
  const party = Str.startsWith(partyScope)(saved.scope);
  const entry = (old: NonNullable<WindowBatch["entries"]>[number]): MapEntry => {
    const { url, label, destination } = old.account;
    // The window stored a party account as its handle followed by the name of the site.
    const account: MapAccount = {
      url,
      name: party
        ? O.match(Str.lastIndexOf(separator)(label), { onNone: () => label, onSome: (end) => Str.slice(0, end)(label) })
        : label,
      site: party ? (parsePartyProfile(url)?.site ?? null) : null,
      ...(destination === undefined ? {} : { destination }),
    };
    const step = ({ key, label: text }: { readonly key: string; readonly label: string }) => {
      const known = key === "" ? null : describe(url, key);
      const category = key === "" ? null : Str.replace(`${label}${separator}`, "")(text);
      return { key, label: { ...accountLabel(account), category, ...known } };
    };
    return {
      account,
      complete: old.complete,
      done: old.done,
      failed: A.map(old.failed, step),
      pending: A.map(old.pending, step),
    };
  };
  return {
    partyId: party ? Str.slice(partyScope.length)(saved.scope) : null,
    url: party ? null : saved.scope,
    enabled: saved.enabled,
    entries: saved.entries === null ? null : A.map(saved.entries, entry),
  };
};

/**
 * Map every category of a list of accounts, one source at a time, for the window and for agents alike. The checkpoint
 * is the last settled source: an interrupted source runs again. The queue never starts by itself, so a run left by a
 * quit waits as paused.
 *
 * **Example** (Start a run for one party)
 *
 * ```ts
 * import * as Effect from "effect/Effect"
 * import { makePartyMapQueue } from "./PartyMapQueue.js"
 * import type { MapQueuePort } from "./PartyMapQueue.js"
 * export const start = (port: MapQueuePort) => {
 *   const queue = makePartyMapQueue(port)
 *   return Effect.map(queue.control({ action: "start", partyId: "party-quartz" }), (result) => result.accepted)
 * }
 * ```
 *
 * @category queue
 * @since 0.0.0
 */
export const makePartyMapQueue = (port: MapQueuePort): PartyMapQueue => {
  const opening = Semaphore.makeUnsafe(1);
  const commands = Semaphore.makeUnsafe(1);
  const writes = Semaphore.makeUnsafe(1);
  let opened = false;
  let stopped = false;
  let choice: boolean | null = null;
  let batch: MapBatch | null = null;
  // The owner outlives its batch: a finished or cancelled run stays visible until it is discarded.
  let owner = newOwner(null, null);
  let view: View | null = null;
  let errors: ReadonlyArray<Failure> = [];
  const history = makeMapHistory(port.attempts);
  // The latest one of every part, oldest first. A window that was closed or reads another run still finds them here.
  let downloads: ReadonlyArray<MapDownload> = [];
  const latest = () => O.match(A.last(downloads), { onNone: () => 0, onSome: ({ at }) => at });
  let worker: Fiber.Fiber<void> | undefined;
  let stopping = false;
  let discarding = false;
  let unsaved = false;

  const ending = () => stopped || port.closing();
  // A mapper can ask to download several times after it started. Check the
  // current claim each time, including after a pause or a library change.
  // A standalone chat can discover a creator whose standing differs from the chat's.
  const linked = (partyId: string | null, account: MapAccount) =>
    batch?.partyUpdateId === undefined
      ? port.canMap(partyId, account.url)
      : account.accountId === undefined || account.accountVersion === undefined || account.link === undefined
        ? Effect.succeed(false)
        : port.canMap(partyId, account.url, {
            id: account.accountId,
            version: account.accountVersion,
            link: account.link,
          });
  const eligible = Effect.fnUntraced(function* (account: MapAccount, key: string) {
    const partyId = batch?.partyId ?? null;
    if (!(yield* linked(partyId, account))) return false;
    if (key !== account.url && Str.includes("://")(key) && parsePartyProfile(key) !== null)
      return yield* port.canMap(partyId, key);
    return true;
  });
  const wanted = (account: MapAccount, key: string) =>
    Effect.suspend(() =>
      !(stopping || ending()) && batch?.enabled === true && (choice ?? true)
        ? eligible(account, key)
        : Effect.succeed(false)
    );
  const counts = () => {
    if (batch === null) return { total: view?.total ?? 0, processed: view?.processed ?? 0 };
    const entries = batch.entries ?? [];
    return { total: entries.length, processed: A.countBy(entries, (entry) => entry.complete) };
  };
  const show = (change: Partial<View>) => {
    view = { phase: "paused", current: null, problem: null, ...counts(), ...change };
  };
  const report = (): MapQueueStatus => ({
    autoDownload: choice ?? true,
    queue: view === null ? null : { ...owner, ...view, ...counts(), stopping, errorCount: errors.length, errors },
    ...(history.attempts().length === 0 ? {} : { history: history.attempts() }),
  });
  const announce = (change: Partial<MapQueueState> = {}) => {
    const { queue } = report();
    if (queue !== null) port.changed?.({ ...queue, ...change });
  };
  const save = writes.withPermit(
    Effect.suspend(() => encode({ version: 1, autoDownload: choice, batch: discarding ? null : batch })).pipe(
      Effect.mapError(() => CheckpointProblem.make({})),
      Effect.flatMap(port.store.write),
      Effect.uninterruptible
    )
  );
  const trySave = Effect.isSuccess(save);
  const addError = (error: Omit<Failure, "id">) => {
    errors = A.append(errors, {
      ...error,
      id: O.match(A.last(errors), { onNone: () => 0, onSome: ({ id }) => id + 1 }),
    });
  };
  const dropErrors = (steps: ReadonlyArray<MapStep>) => {
    errors = A.filter(errors, ({ stepId }) => !A.some(steps, ({ id }) => id !== undefined && id === stepId));
  };
  /** Show a failure of an earlier session, with the cause that was kept. */
  const recall = ({ id, incident, label }: MapStep) =>
    addError({
      label,
      code: incident?.code ?? "previousFailure",
      ...(incident?.stage === "download" ? { downloadOnly: true } : {}),
      state: incident?.state ?? null,
      message: incident?.message ?? null,
      ...(id === undefined ? {} : { stepId: id }),
    });
  const adopt = (saved: MapBatch) => {
    // An earlier version saved failures without an id.
    const entries = saved.entries === null ? null : A.map(saved.entries, identified);
    batch = { ...saved, entries };
    owner = {
      ...newOwner(saved.partyId, saved.url),
      ...(saved.partyUpdateId === undefined
        ? {}
        : { partyUpdateId: saved.partyUpdateId, checkpointId: uuidV4Unsafe() }),
    };
    errors = [];
    if (saved.problem?.incident !== undefined) {
      const { code, message, state } = saved.problem.incident;
      addError({
        label: null,
        code,
        state,
        message,
        ...(saved.problem.id !== undefined ? { stepId: saved.problem.id } : {}),
      });
    }
    A.forEach(
      A.flatMap(entries ?? [], (entry) => A.appendAll(entry.failed, retried(entry))),
      recall
    );
    show({ phase: onlyFailures(batch) ? "finished" : "paused" });
    return A.some(saved.entries ?? [], (entry) => A.some(entry.failed, ({ id }) => id === undefined));
  };
  const open = Effect.gen(function* () {
    // The next request reads again. Only a file that was read and makes no sense is set aside.
    const text = yield* Effect.catch(port.store.read, () => fail("unavailable"));
    const saved = text === null ? O.some<SavedMapQueue>({ version: 1, autoDownload: null, batch: null }) : decode(text);
    if (O.isSome(saved)) {
      choice = saved.value.autoDownload;
      // The new ids have to be the same after the next restart.
      if (saved.value.batch !== null && adopt(saved.value.batch)) yield* trySave;
    } else {
      choice = O.getOrElse(
        O.map(decodeChoice(text), (value) => value.autoDownload),
        () => null
      );
      yield* Effect.logWarning("The mapping checkpoint failed", { action: "read", code: "invalid" });
      yield* port.store.setAside;
      if (choice !== null) yield* trySave;
      show({ problem: "invalid" });
    }
    opened = true;
  });
  const load = opening.withPermit(
    Effect.suspend(() => (opened ? Effect.void : open)).pipe(Effect.andThen(history.load), Effect.uninterruptible)
  );

  const change = (index: number, edit: (entry: MapEntry) => MapEntry) => {
    if (batch === null || batch.entries === null) return;
    batch = {
      ...batch,
      entries: A.map(batch.entries, (entry, position) => (position === index ? edit(entry) : entry)),
    };
  };
  const entryAt = (index: number) => A.get(batch?.entries ?? [], index);
  const shown = ({ message }: MapProblem) =>
    message === null || message === "" ? null : Str.slice(0, shownText)(sanitizeOutput(message));
  const complain = (
    label: MapLabel | null,
    problem: MapProblem,
    code: MapIncident["code"],
    stepId?: string,
    downloadOnly = false
  ) =>
    Effect.suspend(() => {
      const { state } = problem;
      addError({
        label,
        code,
        state,
        message: shown(problem),
        ...(downloadOnly ? { downloadOnly } : {}),
        ...(stepId === undefined ? {} : { stepId }),
      });
      // Without a key the category is a text the window saved, which can hold the name of the account.
      const category = label === null || label.labelKey === null ? null : label.category;
      return Effect.logWarning("A mapping step failed", { category, code, state });
    });
  const attempt = Effect.fnUntraced(function* (
    run: MapBatch,
    step: MapStep,
    outcome: CheckAttempt["outcome"],
    accountId?: string
  ) {
    const { sequence, ...cause } = step.incident ?? unknownIncident(false);
    const solved = { state: null, message: null, omitted: false, saved: cause.stage === "accounts" ? null : "map" };
    const { omitted, ...kept } = outcome === "succeeded" ? { ...cause, ...solved } : cause;
    const made: CheckAttempt = {
      ...kept,
      ...(omitted === true ? { omitted } : {}),
      attemptId: uuidV4Unsafe(),
      stepId: step.id ?? uuidV4Unsafe(),
      sequence: outcome === "failed" ? sequence : sequence + 1,
      at: yield* Clock.currentTimeMillis,
      partyId: run.partyId,
      accountId: accountId ?? run.accountId ?? null,
      label: safeLabel(step.label),
      outcome,
    };
    return made;
  });
  /** Add how a step ended that had failed before. A step without an earlier failure is no news. */
  const conclude = Effect.fnUntraced(function* (
    account: MapAccount,
    steps: ReadonlyArray<MapStep>,
    outcome: "succeeded" | "discarded"
  ) {
    const run = batch;
    if (run === null) return;
    const ended = yield* Effect.forEach(steps, (step) => attempt(run, step, outcome, account.accountId), {
      concurrency: 1,
    });
    yield* history.record(ended);
  });
  /** The recovery of everything that still failed in this run is gone. */
  const abandon = Effect.fnUntraced(function* (run: MapBatch) {
    const steps = A.flatMap(run.entries ?? [], (entry) =>
      A.map(A.appendAll(entry.failed, retried(entry)), (step) => ({ accountId: entry.account.accountId, step }))
    );
    const lost = run.problem === undefined ? steps : A.append(steps, { accountId: undefined, step: run.problem });
    const ended = yield* Effect.forEach(lost, ({ accountId, step }) => attempt(run, step, "discarded", accountId), {
      concurrency: 1,
    });
    yield* history.record(ended);
  });
  /** The cause of a failure as another attempt of the same incident, unless another stage failed before. */
  const incidentOf = (
    problem: MapProblem,
    stage: MapIncident["stage"],
    before: MapIncident | undefined
  ): MapIncident => {
    const same = before?.stage === stage ? before : undefined;
    const partial = problem.state === "partial" ? "partial" : null;
    const mapped = problem.code === "downloadFailed";
    return {
      ...diagnose(problem),
      incidentId: same?.incidentId ?? uuidV4Unsafe(),
      sequence: (same?.sequence ?? 0) + 1,
      stage,
      saved: mapped ? "map" : partial,
    };
  };
  const remember = Effect.fnUntraced(function* (account: MapAccount, { key, label }: MapStep, message: string | null) {
    const url = Str.includes("://")(key) ? key : account.url;
    // Two within a millisecond, or a clock that was set back, must not hide the later one from a reader.
    const now = yield* Clock.currentTimeMillis;
    // A page in the browser is one part, whatever its category is called. Home names it the same way.
    const page = browserRoute(url) !== null;
    const others = A.filter(
      downloads,
      (known) => known.url !== url || !(page || known.label.category === label.category)
    );
    downloads = A.append(others, { at: Math.max(now, latest() + 1), label, message, url });
  });
  const failStep = Effect.fnUntraced(function* (
    index: number,
    account: MapAccount,
    { id, key, label }: MapStep,
    problem: MapProblem,
    stage: MapIncident["stage"]
  ) {
    const before = O.flatMap(entryAt(index), (entry) => A.findFirst(retried(entry), (step) => step.key === key));
    const last = O.getOrUndefined(before);
    const incident = incidentOf(problem, stage, last?.incident);
    // The map that failed before has worked now. Only its download is left.
    if (last !== undefined && stage === "download" && last.incident?.stage === "map")
      yield* conclude(account, [last], "succeeded");
    const step = { key, label, id: last?.id ?? id ?? uuidV4Unsafe(), incident };
    change(index, (entry) => ({ ...entry, failed: A.append(entry.failed, step), retry: without(retried(entry), key) }));
    dropErrors([step]);
    yield* complain(label, problem, incident.code, step.id, stage === "download");
    if (batch !== null) yield* history.record([yield* attempt(batch, step, "failed", account.accountId)]);
    if (problem.code === "downloadFailed") yield* remember(account, step, shown(problem) ?? "");
  }, Effect.uninterruptible);
  /** A step that failed before is settled. A step that never failed needs nothing. */
  const settleStep = Effect.fnUntraced(function* (
    index: number,
    account: MapAccount,
    key: string,
    outcome: "succeeded" | "discarded"
  ) {
    const steps = O.match(entryAt(index), {
      onNone: () => [],
      onSome: (entry) => A.filter(retried(entry), (step) => step.key === key),
    });
    if (steps.length === 0) return;
    change(index, (entry) => ({ ...entry, retry: without(retried(entry), key) }));
    dropErrors(steps);
    yield* conclude(account, steps, outcome);
  }, Effect.uninterruptible);
  /** The accounts can be read again. */
  const settleProblem = Effect.gen(function* () {
    if (batch?.problem === undefined) return;
    const { problem, ...run } = batch;
    batch = run;
    yield* history.record([yield* attempt(run, problem, "succeeded")]);
  }).pipe(Effect.uninterruptible);
  // Mappers stop before this queue does when the application quits. What they then return is not a result.
  const unlessEnding = Effect.suspend(() => (ending() ? Effect.interrupt : Effect.void));

  const mapSource = Effect.fnUntraced(function* (index: number, account: MapAccount, source: MapSource) {
    yield* unlessEnding;
    const { key } = source;
    const skip = O.exists(
      entryAt(index),
      (entry) =>
        A.contains(entry.done, key) || has(entry.failed, key) || (entry.only === true && !has(retried(entry), key))
    );
    if (skip) return;
    if (!(yield* eligible(account, key))) return yield* settleStep(index, account, key, "discarded");
    // A single chat URL can expand to several pages, including the creator timeline.
    const label = {
      ...accountLabel(account),
      account: account.site === null && browserRoute(key) !== null ? key : account.name,
      category: source.category,
      labelKey: source.labelKey,
    };
    // Its download is still the same step when its map had failed before.
    const known = O.flatMap(entryAt(index), (entry) => A.findFirst(retried(entry), (old) => old.key === key));
    const id = O.getOrUndefined(known)?.id;
    const step = { key, label, ...(id === undefined ? {} : { id }) };
    show({ phase: "mapping", current: label });
    const mapped = yield* source.map(wanted(account, key)).pipe(guarded, Effect.result);
    yield* unlessEnding;
    // At a provider restriction, stop asking for more from this account. Save the
    // account step. A selected retry can then discover only its unfinished listings.
    if (batch?.partyUpdateId !== undefined && Result.isFailure(mapped)) {
      const { code } = diagnose(mapped.failure);
      if (code === "authRequired" || code === "rateLimited") return yield* mapped.failure;
    }
    const started = Result.isSuccess(mapped) && mapped.success === "started";
    // The map worked, so a retry only has to start its downloads.
    const unstarted = Result.isFailure(mapped) && mapped.failure.code === "downloadFailed";
    const later = unstarted || (Result.isSuccess(mapped) && mapped.success === "later");
    if (Result.isSuccess(mapped) || unstarted)
      change(index, (entry) => ({
        ...entry,
        done: A.append(entry.done, key),
        pending: later ? A.append(entry.pending, step) : entry.pending,
      }));
    if (Result.isFailure(mapped)) yield* failStep(index, account, step, mapped.failure, unstarted ? "download" : "map");
    else yield* settleStep(index, account, key, "succeeded");
    if (started) yield* remember(account, step, null);
    yield* save;
  });
  const mapAccount = Effect.fnUntraced(function* (index: number, { account, complete, only }: MapEntry) {
    if (complete) return;
    if (!(yield* linked(batch?.partyId ?? null, account))) {
      const lost = O.match(entryAt(index), {
        onNone: () => [],
        onSome: (entry) => A.appendAll(entry.failed, retried(entry)),
      });
      change(index, (entry) => ({ ...entry, complete: true, pending: [], failed: [], retry: [] }));
      dropErrors(lost);
      yield* conclude(account, lost, "discarded");
      yield* save;
      return;
    }
    yield* unlessEnding;
    yield* settleProblem;
    const label = accountLabel(account);
    show({ phase: "mapping", current: label });
    const left = () => O.match(entryAt(index), { onNone: () => [], onSome: unmapped });
    const visit = port.sources(account).pipe(
      Stream.runForEachWhile((source) =>
        // What the account offers after the chosen steps is not looked at.
        Effect.map(mapSource(index, account, source), () => only !== true || left().length > 0)
      )
    );
    const failure = yield* visit.pipe(guarded, Effect.flip, Effect.option);
    if (O.isSome(failure)) {
      const problem = failure.value;
      if (problem._tag === "CheckpointProblem") return yield* problem;
      yield* unlessEnding;
      // A visit for chosen steps fails for those that it did not reach, any other one for the account.
      for (const step of only === true ? left() : [{ key: "", label }])
        yield* failStep(index, account, step, problem, "map");
    } else yield* settleStep(index, account, "", "succeeded");
    // The account did not offer these again, so nothing was tried and they still fail for the same reason.
    const unreached = left();
    change(index, (entry) => ({
      ...entry,
      complete: true,
      failed: A.appendAll(entry.failed, unreached),
      retry: A.filter(retried(entry), ({ key }) => A.contains(entry.done, key)),
    }));

    yield* save;
  });
  // Browser downloads share the mapper's session, so they wait until every map has ended.
  const downloadPending = Effect.fnUntraced(function* (index: number, entry: MapEntry) {
    const { account, failed, pending } = entry;
    for (const step of pending) {
      const { key, label } = step;
      if (has(failed, key)) continue;
      yield* unlessEnding;
      const check = wanted(account, key);
      const queued = yield* check.pipe(
        Effect.flatMap((allowed) => {
          if (!allowed) return Effect.succeed(false);
          show({ phase: "downloading", current: label });
          return port.download(account, key, check, has(retried(entry), key));
        }),
        guarded,
        Effect.result
      );
      yield* unlessEnding;
      if (Result.isFailure(queued)) {
        const { code, state, message } = queued.failure;
        // The map worked, so an unknown failure is about the download. A map that is not whole keeps its own reason.
        const reason = code === "failed" ? "downloadFailed" : code;
        yield* failStep(index, account, step, MapProblem.make({ code: reason, state, message }), "download");
        yield* save;
        continue;
      }
      // A preference change during a retry or paused restart must leave the download recoverable.
      if (!queued.success && (choice === false || batch?.enabled === false) && has(retried(entry), key)) {
        change(index, (current) => ({
          ...current,
          failed: A.appendAll(
            current.failed,
            A.filter(retried(current), (item) => item.key === key)
          ),
          retry: without(retried(current), key),
        }));
        yield* save;
        continue;
      }
      if (queued.success) yield* remember(account, step, null);
      change(index, (entry) => ({ ...entry, pending: without(entry.pending, key) }));
      // Nothing started when the download was not wanted any more.
      yield* settleStep(index, account, key, queued.success ? "succeeded" : "discarded");
      yield* save;
    }
  });
  const run = Effect.gen(function* () {
    yield* save;
    if (batch !== null && batch.entries === null) {
      const { accountId, partyId } = batch;
      if (partyId === null) return yield* MapProblem.make({ code: "invalid", state: null, message: null });
      const accounts = yield* guarded(port.accounts(partyId, accountId));
      yield* unlessEnding;
      batch = { ...batch, entries: A.map(accounts, newEntry) };
      yield* settleProblem;
      yield* save;
    }
    yield* Effect.forEach(batch?.entries ?? [], (entry, index) => mapAccount(index, entry), {
      concurrency: 1,
      discard: true,
    });
    yield* Effect.forEach(batch?.entries ?? [], (entry, index) => downloadPending(index, entry), {
      concurrency: 1,
      discard: true,
    });
  });

  const settle = Effect.fnUntraced(function* (exit: Exit.Exit<void, MapProblem | CheckpointProblem>) {
    const failure = Exit.isFailure(exit) ? exit.cause.pipe(Cause.findErrorOption, O.getOrUndefined) : undefined;
    let phase: View["phase"] = Exit.isSuccess(exit) ? "finished" : "paused";
    let problem = unsaved || failure?._tag === "CheckpointProblem" ? ("storageError" as const) : null;
    if (discarding) phase = "cancelled";
    else if (failure?._tag === "MapProblem" && batch !== null && !ending()) {
      const { url } = batch;
      const label = { account: url ?? "", site: null, category: null, labelKey: null };
      const incident = incidentOf(failure, "accounts", batch.problem?.incident);
      const step = { key: "", label, id: batch.problem?.id ?? uuidV4Unsafe(), incident };
      batch = { ...batch, problem: step };
      yield* complain(null, failure, incident.code, step.id);
      yield* history.record([yield* attempt(batch, step, "failed")]);
      if (!(yield* trySave)) problem = "storageError";
    }
    if (discarding || (phase === "finished" && !anyFailed(batch))) {
      const settled = counts();
      const kept = batch;
      batch = null;
      const saved = yield* trySave;
      if (!saved) {
        batch = kept;
        phase = "paused";
        problem = "storageError";
      } else {
        problem = null;
        show(settled);
        if (kept !== null) yield* abandon(kept);
      }
    }
    show({ phase, problem });
    discarding = false;
    stopping = false;
    worker = undefined;
    announce();
  });
  const begin = Effect.gen(function* () {
    if (batch?.partyUpdateId !== undefined) owner = { ...owner, checkpointId: uuidV4Unsafe() };
    stopping = false;
    discarding = false;
    unsaved = false;
    // The one error without a label is that the accounts could not be read, and this run reads them again.
    errors = A.filter(errors, ({ label }) => label !== null);
    show({ phase: batch?.entries === null ? "loading" : "mapping" });
    // Started at once so that a pause always reaches `settle`, but the first step waits until `worker` is set.
    worker = yield* Effect.andThen(Effect.yieldNow, run).pipe(
      Effect.onExit(settle),
      Effect.catchCause((cause) =>
        Cause.hasInterrupts(cause)
          ? Effect.void
          : Effect.logWarning("The mapping queue is waiting", { code: cause.pipe(Cause.squash, errorCode) })
      ),
      Effect.forkDetach({ startImmediately: true })
    );
    announce();
    return true;
  });
  const running = () => worker;
  // The mapper may need a moment to let go of its site. The run stays visible as stopping until then.
  const interrupt = (active: Fiber.Fiber<void>) => {
    stopping = true;
    active.interruptUnsafe();
    return true;
  };
  const start = Effect.fnUntraced(function* (partyId: string | null, account: MapAccount | null, accountId?: string) {
    if (worker !== undefined || view?.phase === "paused" || ending()) return false;
    const replaced = batch;
    errors = [];
    view = null;
    const url = account?.url ?? null;
    owner = newOwner(partyId, url);
    batch = {
      partyId,
      ...(accountId === undefined ? {} : { accountId }),
      url,
      enabled: choice ?? true,
      entries: account === null ? null : [newEntry(account)],
    };
    // Only one run is kept, so what failed in the last one can no longer be retried.
    if (replaced !== null) yield* abandon(replaced);
    return yield* begin;
  });
  const startUpdate = (partyId: string, updateId: string, accounts: ReadonlyArray<MapAccount>) =>
    commands.withPermit(
      Effect.uninterruptible(
        Effect.gen(function* () {
          yield* load;
          if (
            batch !== null ||
            worker !== undefined ||
            ending() ||
            view?.phase === "paused" ||
            accounts.length === 0 ||
            A.some(
              accounts,
              (account) =>
                account.accountId === undefined || account.accountVersion === undefined || account.link === undefined
            )
          )
            return { ...report(), accepted: false };
          // Only the durable download batch owns writes. Leave the shared check preference alone.
          batch = { partyId, partyUpdateId: updateId, url: null, enabled: false, entries: A.map(accounts, newEntry) };
          if (!(yield* trySave)) {
            batch = null;
            return yield* fail("unavailable");
          }
          owner = { ...newOwner(partyId, null), partyUpdateId: updateId };
          view = null;
          errors = [];
          yield* begin;
          return { ...report(), accepted: true };
        })
      )
    );
  const retry = Effect.fnUntraced(function* ({
    runId,
    stepIds,
  }: Extract<MapQueueChange, { readonly action: "retry" }>) {
    if (worker !== undefined || ending() || batch === null || batch.entries === null) return false;
    if (!anyFailed(batch)) return false;
    const chosen = stepIds === undefined ? undefined : HashSet.fromIterable(stepIds);
    const picked = ({ id }: MapStep) => chosen === undefined || (id !== undefined && HashSet.has(chosen, id));
    const taken = A.filter(
      A.flatMap(batch.entries, (entry) => entry.failed),
      picked
    );
    // The checkpoint owns download recovery even after every diagnostic has expired.
    if (
      (choice === false || !batch.enabled) &&
      A.some(batch.entries, (entry) => A.some(entry.failed, (step) => picked(step) && A.contains(entry.done, step.key)))
    )
      return false;
    // A choice made on an outdated view is refused as a whole, and so is one that would also continue other work.
    if (chosen !== undefined) {
      const known = taken.length > 0 && taken.length === HashSet.size(chosen);
      if (runId === undefined || !known || !onlyFailures(batch)) return false;
    }
    batch = {
      ...batch,
      entries: A.map(batch.entries, (entry) => {
        const again = A.filter(entry.failed, picked);
        if (again.length === 0) return entry;
        return {
          ...entry,
          // A failed download keeps its map. Every other failure has to visit the account again.
          complete: entry.complete && A.every(again, (step) => A.contains(entry.done, step.key)),
          failed: A.filter(entry.failed, (step) => !picked(step)),
          retry: A.appendAll(retried(entry), again),
          // The account itself failed, so its other categories may not have had their turn.
          only: chosen !== undefined && !has(again, ""),
        };
      }),
    };
    // Retrying steps stay unresolved until they settle, including through a paused restart.
    return yield* begin;
  });
  const discard = Effect.gen(function* () {
    if (view === null) return false;
    discarding = true;
    const saved = yield* trySave;
    discarding = false;
    if (!saved) {
      if (view !== null) view = { ...view, problem: "storageError" };
      return false;
    }
    // A run that waited as paused ends here. One that had ended was announced then.
    if (view?.phase === "paused") announce({ phase: "cancelled" });
    if (batch !== null) yield* abandon(batch);
    batch = null;
    view = null;
    errors = [];
    return true;
  });
  const cancel = Effect.gen(function* () {
    if (worker === undefined) return yield* discard;
    if (stopping) return false;
    discarding = true;
    // Without this write a restart would bring the cancelled run back, so keep it as paused instead.
    const saved = yield* trySave;
    unsaved = !saved;
    if (unsaved) discarding = false;
    // The run may have ended by itself during the write.
    const active = running();
    return active === undefined ? yield* discard : interrupt(active);
  });
  // After a failed write the choice still counts until the application closes, but the caller has to know.
  const choose = (enabled: boolean) =>
    Effect.suspend(() => {
      choice = enabled;
      return save;
    }).pipe(
      Effect.catch(() => fail("unavailable")),
      Effect.as(true)
    );
  const adoptWindow = Effect.fnUntraced(function* (input: Extract<MapQueueChange, { readonly action: "import" }>) {
    // An agent may have started a run before the window's first request. The choice of the window counts for it too.
    const chosen = choice === null && input.autoDownload !== undefined;
    const free = worker === undefined && batch === null && view?.phase !== "paused";
    const taken = free && input.batch !== undefined;
    if (!(chosen || taken)) return false;
    const before = { owner, view, errors };
    if (chosen) choice = input.autoDownload;
    if (taken) {
      const saved = decodeWindow(input.batch);
      if (O.isSome(saved)) adopt(fromWindow(saved.value, port.describe));
      else {
        owner = newOwner(null, null);
        view = null;
        errors = [];
        show({ problem: "invalid" });
      }
    }
    const kept = yield* trySave;
    if (kept) return true;
    // The window keeps its copy after a failure and offers it again.
    if (chosen) choice = null;
    if (taken) {
      batch = null;
      ({ owner, view, errors } = before);
    }
    return yield* fail("unavailable");
  });
  const apply = Match.type<MapQueueChange>().pipe(
    Match.withReturnType<Effect.Effect<boolean, PartyFailure>>(),
    Match.discriminatorsExhaustive("action")({
      start: (input) =>
        "partyId" in input
          ? start(input.partyId, null, input.accountId)
          : start(null, {
              url: input.url,
              name: input.url,
              site: null,
              ...(input.destination === undefined ? {} : { destination: input.destination }),
            }),
      resume: () =>
        Effect.suspend(() =>
          batch !== null && worker === undefined && view?.phase === "paused" && !ending()
            ? begin
            : Effect.succeed(false)
        ),
      retry,
      pause: () => Effect.sync(() => worker !== undefined && !stopping && interrupt(worker)),
      cancel: () => cancel,
      autoDownload: (input) => choose(input.enabled),
      import: adoptWindow,
    })
  );
  return {
    startUpdate,
    status: ({ after }) =>
      Effect.map(load, () => {
        if (after === undefined) return report();
        // A window keeps its time when the application restarts. One later than all of these comes from a clock that
        // was ahead at the time, so everything here is new to that window.
        if (after > latest()) downloads = A.map(downloads, (known, index) => ({ ...known, at: after + 1 + index }));
        const news = A.filter(downloads, ({ at }) => at > after);
        return { ...report(), downloads: A.take(news, shownDownloads) };
      }),
    control: Effect.fn("PartyMapQueue.control")(function* (input: MapQueueChange) {
      const known = Effect.suspend(() =>
        ("runId" in input && input.runId !== owner.runId) ||
        ("checkpointId" in input &&
          (input.checkpointId !== owner.checkpointId ||
            input.runId === undefined ||
            input.stepIds === undefined ||
            input.stepIds.length === 0)) ||
        ("replaceRunId" in input && input.replaceRunId !== (batch !== null && errors.length > 0 ? owner.runId : null))
          ? Effect.succeed(false)
          : apply(input)
      );
      const change = Effect.map(Effect.andThen(load, known), (accepted) => ({ ...report(), accepted }));
      return yield* commands.withPermit(Effect.uninterruptible(change));
    }),
    started: Effect.fn("PartyMapQueue.started")(function* (part: DownloadPart) {
      const { listing, profile: url, site } = part;
      const account = { url, name: parsePartyProfile(url)?.account ?? url, site };
      const label = { ...accountLabel(account), category: listing };
      for (const key of pagesOf(part)) yield* remember(account, { key, label }, null);
    }),
    // A mapper that does not let go in time dies with the application. The last settled source is already on disk.
    stop: Effect.suspend(() => {
      stopped = true;
      return worker === undefined ? Effect.void : Fiber.interrupt(worker);
    }).pipe(Effect.timeoutOption("1500 millis"), Effect.asVoid),
  };
};
