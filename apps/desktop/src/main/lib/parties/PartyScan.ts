import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as M from "effect/MutableHashMap";
import * as H from "effect/MutableHashSet";
import * as O from "effect/Option";
import * as R from "effect/Record";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import { SourceProfile } from "../../../shared/PartySources.model.js";
import { parsePartyPost } from "../../../shared/PartySourceUrls.model.js";
import { queueFaces } from "./PartyFaces.js";
import { findFile } from "./PartyMedia.js";
import { matchPartySourceTasks, partySourceInventory, recentPartySourceIndex } from "./PartySources.driver.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { PartyFailure, Portrait } from "../../../shared/Parties.model.js";
import type { SourceIssue, SourcePost } from "../../../shared/PartySources.model.js";
import type { CheckedLocation, FoundGap, ObservationInput, Shortage } from "./PartyEvidence.js";
import type { PartyFiles } from "./PartyMedia.js";
import type { PartyServices } from "./PartyServices.js";
import type { Publication } from "./PartySocial.js";
import type { LocatedFile, PartySourceIndex } from "./PartySources.driver.js";

/**
 * A bounded page of completed tasks with a continuation provided by the desktop queue.
 *
 * @category models
 * @since 0.0.0
 */
export interface TaskPage {
  readonly nextCursor: string | null;
  readonly tasks: readonly Task[];
}
/**
 * Read-only queue and subscription lookups used to validate evidence and reconcile report lifetimes.
 *
 * @category models
 * @since 0.0.0
 */
export interface PartyQueue {
  readonly get: (taskId: string) => Readonly<Task> | undefined;
  readonly list: (cursor: string | null) => TaskPage;
  /** True while an accepted download is still being prepared and has no task yet. */
  readonly starting?: (taskId: string) => boolean;
  readonly subscription: (taskId: string, subscriptionId?: string) => SourceProfile | null;
}
/**
 * The saved profile directory, library services, file reader and optional recovered queue used for one scan.
 *
 * @category models
 * @since 0.0.0
 */
export interface ScanInputs {
  readonly files: PartyFiles;
  /** Read an account picture that is already on this computer. */
  readonly picture?: ((url: string) => Effect.Effect<Portrait | null, PartyFailure>) | undefined;
  readonly queue: PartyQueue | undefined;
  readonly services: PartyServices;
  readonly userData: string;
}
const PendingTask = S.Struct({ taskId: S.String, created: S.Int, completed: S.Int });
/**
 * Require the exact task lifetime and successful status transition before promoting a staged report.
 *
 * **Example** (Reject an already removed task)
 *
 * ```ts
 * import { isCurrentCompletion } from "./PartyScan.js"
 * export const stillLive = isCurrentCompletion({ task: undefined, created: 10, completed: 15 })
 * ```
 *
 * @category guards
 * @since 0.0.0
 */
export const isCurrentCompletion = ({
  task,
  created,
  completed,
}: {
  readonly task: Readonly<Task> | undefined;
  readonly created: number;
  readonly completed: number;
}) => task?.status === "completed" && task.createdAt === created && task.enteredStatusAt === completed;
const encodeState = S.encodeOption(S.fromJsonString(S.Unknown));
/**
 * Everything that a scan reads of a completed task. Two reports with the same text need only one scan.
 *
 * **Example** (Compare two reports of one task)
 *
 * ```ts
 * import { completionState } from "./PartyScan.js"
 * import type { Task } from "@vidbee/task-queue/Task.model"
 * import * as Equal from "effect/Equal"
 * export const same = ([first, second]: readonly [Task, Task]) =>
 *   Equal.equals(completionState(first), completionState(second))
 * ```
 *
 * @category getters
 * @since 0.0.0
 */
export const completionState = ({ createdAt, enteredStatusAt, input, output }: Readonly<Task>) =>
  encodeState([createdAt, enteredStatusAt, input, output]);
const locator = (profile: SourceProfile) => `${profile.site}\0${profile.account}`;
const pause = Effect.sleep(1);
const ReceiptPost = S.Struct({ ...SourceProfile.fields, listing: S.String, post: S.String, page: S.String });

// A page from a receipt is acquisition evidence only for the same mapped post.
// Do not infer ownership from a folder, a file name or a tag in the image.
const importOriginals = Effect.fnUntraced(function* ({ files, services }: ScanInputs) {
  const { originals, db, evidence } = services;
  if (originals === undefined) return true;
  const receipts = yield* Effect.result(originals);
  if (Result.isFailure(receipts)) return false;
  for (const batch of A.chunksOf(receipts.success, 32)) {
    for (const receipt of batch) {
      const parsed = parsePartyPost(receipt.source);
      if (parsed === null) continue;
      const posts = yield* db.rows(
        ReceiptPost,
        `SELECT a.site,a.handle account,a.url,m.listing,m.post,m.url page FROM mapped_post m
        JOIN account a ON a.id=m.observed_id JOIN claim c ON c.account_id=coalesce(a.canonical,a.id)
        WHERE a.site=? AND m.post=? AND a.standing='live' AND m.listing<>'tagged'`,
        parsed.site,
        parsed.post
      );
      const matched = A.filter(posts, (row) => row.page === receipt.source || parsed.site === "x");
      if (matched.length === 0 || !A.every(matched, (row) => row.account === matched[0]?.account)) continue;
      const stamp = yield* files.inspect(receipt.path);
      if (stamp === null) continue;
      const known = yield* evidence.location(receipt.path);
      if (known !== undefined && known.stamp !== stamp) continue;
      if (known?.sha !== receipt.tagged) {
        const verified = yield* Effect.result(files.verify(receipt.path, stamp, false));
        if (Result.isFailure(verified) || verified.success !== receipt.tagged) continue;
      }
      if ((yield* files.inspect(receipt.path)) !== stamp) continue;
      yield* evidence.ingest(
        A.map(matched, (row) => ({
          stamp,
          digest: receipt.tagged,
          source: {
            profile: { site: row.site, account: row.account, url: row.url },
            listing: row.listing,
            post: row.post,
            path: receipt.path,
            taskId: `original:${row.site}:${row.post}`,
            reason: "verified-original",
            savedAt: 0,
            uncertain: false,
          },
        }))
      );
    }
    yield* pause;
  }
  return true;
});

const reconcilePending = Effect.fnUntraced(function* (services: PartyServices, queue: PartyQueue) {
  const { db, evidence } = services;
  let after = "";
  while (true) {
    const rows = yield* db.rows(
      PendingTask,
      `SELECT task_id taskId,created,completed FROM pending_member WHERE task_id>?
       UNION SELECT task_id taskId,created,completed FROM pending_gap WHERE task_id>?
       ORDER BY taskId LIMIT 48`,
      after,
      after
    );
    for (const row of rows) {
      after = row.taskId;
      if (!isCurrentCompletion({ task: queue.get(row.taskId), ...row })) yield* evidence.removeTask(row.taskId);
    }
    if (rows.length < 48) break;
    yield* pause;
  }
});

const ActiveFaces = S.Struct({ since: S.Int });
const PendingMark = S.Struct({ unreadable: S.Int });
const PendingFile = S.Struct({ id: S.Int, path: S.String, stamp: S.String });
// What a scan saw at a path: the stamp of the file, or why it has none. Kept as text, because a library has many files.
type Look = string;
// A file can go away while downloads are compared. After this time the check looks again instead of using what it saw.
const lookMillis = 5000;
// The library already says what this scan saw, so there is nothing to look up or save again.
const isRecorded = (row: CheckedLocation, look: Look) => {
  if (look === "unavailable") return row.probe === "unavailable";
  if (row.probe !== null) return false;
  return look === "missing" ? row.available === 0 : row.available === 1 && row.stamp === look;
};
// Follow new drive numbers before completed downloads are compared with saved versions.
// Otherwise a restart would make every unchanged file look like different bytes.
// Returns what it saw at the paths of known files, so that the check after the comparison need not look again.
const renumberDrives = Effect.fnUntraced(function* ({ services, files }: ScanInputs) {
  const { db, evidence } = services;
  const looks = M.empty<string, Look>();
  const until = (yield* Clock.currentTimeMillis) + lookMillis;
  let after = "";
  while (true) {
    const rows = yield* evidence.liveBatch(after);
    const usable = (yield* Clock.currentTimeMillis) < until;
    const seen = yield* Effect.forEach(
      rows,
      ({ id, path, stamp }) =>
        Effect.map(findFile({ files, path, stamp }), (look) => {
          if (usable) M.set(looks, id, look.state === "present" ? look.stamp : look.state);
          return { path, stamp, found: look.state === "present" ? look.stamp : null };
        }),
      { concurrency: 4 }
    );
    yield* evidence.renumber(seen);
    if (rows.length < 48) break;
    after = rows[rows.length - 1]?.id ?? after;
    yield* pause;
  }
  let last = 0;
  while (true) {
    const rows = yield* db.rows(
      PendingFile,
      "SELECT rowid id,path,stamp FROM pending_member WHERE stamp IS NOT NULL AND rowid>? ORDER BY rowid LIMIT 48",
      last
    );
    const seen = yield* Effect.forEach(
      rows,
      ({ path, stamp }) => Effect.map(files.inspect(path), (found) => ({ path, stamp, found })),
      { concurrency: 4 }
    );
    yield* evidence.renumber(seen);
    if (rows.length < 48) break;
    last = rows[rows.length - 1]?.id ?? last;
    yield* pause;
  }
  return { looks, until };
});

type TaskGap = {
  readonly accounts: ReadonlyArray<SourceProfile>;
  readonly taskId: string;
  readonly shortage?: Shortage | undefined;
};
// Gather what one scan finds incomplete. `transient` marks work that the next scan repeats, so it names no account.
const makeFindings = () => {
  const gaps: FoundGap[] = [];
  const attributed = H.empty<string>();
  const nameless = H.empty<string>();
  const tasks: TaskGap[] = [];
  return {
    transient: false,
    interrupted: false,
    gaps,
    tasks,
    attributed,
    nameless,
    inventory: (issues: ReadonlyArray<SourceIssue>) => {
      for (const { account, listing, reference } of issues) {
        if (account === undefined) H.add(nameless, reference);
        else gaps.push({ account, cause: "map", reference, ...(listing === undefined ? {} : { listing }) });
      }
    },
  };
};
type Findings = ReturnType<typeof makeFindings>;

// Files saved by later downloads are known only after every page, so decide on the missing ones at the end.
const resolveTasks = Effect.fnUntraced(function* ({ services }: ScanInputs, findings: Findings) {
  const { gaps, tasks, attributed, nameless } = findings;
  const open: string[] = [];
  for (const [index, { accounts, taskId, shortage }] of tasks.entries()) {
    if (index > 0 && index % 48 === 0) yield* pause;
    if (shortage !== undefined && (yield* services.evidence.accounted(shortage, taskId, accounts[0]))) continue;
    if (accounts.length === 0) open.push(taskId);
    for (const account of accounts) {
      H.add(attributed, taskId);
      gaps.push({ account, cause: "files", reference: taskId });
    }
  }
  // A download that already names an account needs no second entry.
  for (const taskId of open) if (!H.has(attributed, taskId)) H.add(nameless, taskId);
});

const refreshLocations = Effect.fnUntraced(function* (
  { services }: ScanInputs,
  findings: Findings,
  { looks, until }: Effect.Success<ReturnType<typeof renumberDrives>>
) {
  const { evidence, media } = services;
  let after = "";
  while (true) {
    const rows = yield* evidence.liveBatch(after);
    if ((yield* Clock.currentTimeMillis) >= until) M.clear(looks);
    for (const row of rows) {
      after = row.id;
      const look = O.getOrUndefined(M.get(looks, row.id));
      if (look !== undefined && isRecorded(row, look)) {
        if (look === "unavailable") findings.transient = true;
        continue;
      }
      const result = yield* Effect.result(media.reconcile(row));
      if (Result.isFailure(result)) findings.transient = true;
    }
    if (rows.length < 48) break;
    yield* pause;
  }
});

const matchCompleted = Effect.fnUntraced(function* (
  input: ScanInputs,
  queue: PartyQueue,
  index: PartySourceIndex,
  findings: Findings
) {
  const { services, files } = input;
  const { edits, evidence, db, media } = services;
  const seen = H.empty<string>();
  let cursor: string | null = null;
  do {
    const page: TaskPage = queue.list(cursor);
    const members = M.empty<string, readonly string[]>();
    const publications = M.empty<string, readonly Publication[]>();
    const located = M.empty<string, readonly LocatedFile[]>();
    const priorStamps = M.empty<string, string>();
    const edited = H.empty<string>();
    const tasks = M.empty<string, Task>();
    const marked = M.empty<string, boolean>();
    const unproven: string[] = [];
    for (const task of page.tasks) {
      M.set(tasks, task.id, task);
      const pending = yield* evidence.pending(task.id, task.createdAt, task.enteredStatusAt);
      const proven: string[] = [];
      for (const { path, stamp } of pending) {
        // Keep the observed version through attribution and file I/O. Pre-v3
        // staging has no stamp and cannot attest to today's bytes.
        if (stamp === null) {
          if ((yield* evidence.location(path)) === undefined) unproven.push(task.id);
          continue;
        }
        M.set(priorStamps, `${task.id}\0${path}`, stamp);
        proven.push(path);
      }
      const promoted = yield* evidence.promoted(task.id, task.createdAt, task.enteredStatusAt);
      for (const member of promoted) {
        if (member.path === task.output?.filePath || proven.includes(member.path)) continue;
        // A previous completion cannot vouch for new bytes at the same path.
        if ((yield* files.inspect(member.path)) !== member.stamp) continue;
        proven.push(member.path);
        M.set(priorStamps, `${task.id}\0${member.path}`, member.stamp);
      }
      if (pending.length > 0 || promoted.length > 0) {
        const receipts = yield* evidence.social.publications(task.id, task.createdAt, task.enteredStatusAt);
        for (const receipt of receipts) {
          const identity = `${task.id}\0${receipt.path}`;
          if (!M.has(priorStamps, identity)) M.set(priorStamps, identity, receipt.stamp);
        }
        M.set(publications, task.id, receipts);
      }
      if (proven.length > 0) M.set(members, task.id, proven);
      const mark = yield* db.first(PendingMark, "SELECT unreadable FROM pending_gap WHERE task_id=?", task.id);
      if (mark !== undefined) M.set(marked, task.id, mark.unreadable === 1);
      // The downloader's own list does not follow a file to another folder or name. The library does.
      if (task.output?.collectionSummary?.manifestPath !== undefined) {
        const found: LocatedFile[] = [];
        const queued = H.fromIterable([task.output.filePath, ...(task.output.memberPaths ?? [])]);
        for (const { member, path, post, stamp } of yield* evidence.located(task.id)) {
          const key = `${task.id}\0${path}`;
          const current = yield* files.inspect(path);
          if (current === stamp) M.set(priorStamps, key, stamp);
          // An edited file keeps its post and member only while the queue still names it.
          else if (current === null || !H.has(queued, path)) continue;
          else {
            // Replace the known version first. Only that keeps the member and the parties it was linked to by hand.
            const known = yield* evidence.location(path);
            if (known !== undefined) yield* Effect.result(media.reconcile(known));
            if ((yield* evidence.location(path))?.stamp === current) M.set(priorStamps, key, current);
            else H.add(edited, key);
          }
          found.push({ path, post, ...(member === "" ? {} : { member }) });
        }
        if (found.length > 0) M.set(located, task.id, found);
      }
    }
    // Without any ignored file nothing was forgotten. A named file that the library never held is then
    // one whose report got lost.
    const unread = H.empty<string>();
    if ((yield* evidence.hasIgnores) === 0) {
      for (const path of A.flatMap(page.tasks, (task) => task.output?.memberPaths ?? []))
        if ((yield* evidence.location(path)) === undefined) H.add(unread, path);
    }
    const batch = yield* matchPartySourceTasks(index, {
      tasks: page.tasks,
      unread: (path) => H.has(unread, path),
      members: (id) => O.getOrElse(M.get(members, id), () => []),
      publications: (id) => O.getOrElse(M.get(publications, id), () => []),
      located: (id) => O.getOrElse(M.get(located, id), () => []),
      subscription: queue.subscription,
    });
    for (const { account, reference, shortage } of batch.issues)
      findings.tasks.push({ accounts: account === undefined ? [] : [account], taskId: reference, shortage });
    const certain = (taskId: string) =>
      M.fromIterable(
        A.filterMap(batch.files, ({ profile, taskId: id, uncertain }) =>
          id === taskId && !uncertain ? Result.succeed([locator(profile), profile] as const) : Result.fail(null)
        )
      ).pipe(M.values, A.fromIterable);
    for (const taskId of A.dedupe(unproven)) findings.tasks.push({ accounts: certain(taskId), taskId });
    for (const [taskId, unreadable] of marked) {
      const reported = O.getOrUndefined(M.get(tasks, taskId))?.output?.fileCount ?? undefined;
      findings.tasks.push({
        accounts: unreadable ? [] : certain(taskId),
        taskId,
        shortage:
          unreadable || reported === undefined ? undefined : { expected: reported, forgotten: 0, found: 0, lost: [] },
      });
    }
    const linkedProfiles = yield* evidence.linked;
    const linked = H.fromIterable(A.map(linkedProfiles, locator));
    for (const candidates of A.chunksOf(batch.files, 16)) {
      const guarded = (yield* evidence.hasIgnores) === 1;
      const generation = (yield* db.metadata).generation;
      const inputs: ObservationInput[] = [];
      for (const source of candidates) {
        // Its known version could not be replaced. The check of the known files tries again.
        if (H.has(edited, `${source.taskId}\0${source.path}`)) continue;
        const stamp = yield* files.inspect(source.path);
        const prior = O.getOrUndefined(M.get(priorStamps, `${source.taskId}\0${source.path}`));
        if (stamp === null) {
          findings.transient = true;
          continue;
        }
        if (prior !== undefined && prior !== stamp) {
          // Changed since the download reported it. A file that the library follows is updated in place.
          if ((yield* evidence.location(source.path)) === undefined)
            findings.tasks.push({ accounts: source.uncertain ? [] : [source.profile], taskId: source.taskId });
          continue;
        }
        // An edit of the metadata alone must be followed before the new version is recorded as a different file.
        const known = yield* evidence.location(source.path);
        if (known !== undefined && known.stamp !== stamp) {
          const carried = yield* Effect.result(edits.carry(known, stamp));
          if (Result.isFailure(carried)) {
            findings.transient = true;
            continue;
          }
        }
        if (!guarded) {
          inputs.push({ source, stamp });
          continue;
        }
        const existing = yield* evidence.location(source.path);
        if (existing?.stamp === stamp && existing.sha !== null) {
          inputs.push({ source, stamp });
          continue;
        }
        if (!H.has(linked, locator(source.profile))) continue;
        const verified = yield* Effect.result(files.verify(source.path, stamp, false));
        if (Result.isFailure(verified) || (yield* files.inspect(source.path)) !== stamp) {
          findings.transient = true;
          continue;
        }
        // Nobody can tell yet whether these bytes were forgotten under a former digest.
        const forgotten = yield* Effect.result(evidence.ignored(verified.success));
        if (Result.isFailure(forgotten)) {
          findings.transient = true;
          continue;
        }
        inputs.push({ source, stamp, digest: verified.success });
      }
      if ((yield* db.metadata).generation !== generation) {
        findings.transient = true;
        continue;
      }
      // The queue is authoritative until promotion commits. Check the exact completion
      // after all file I/O and before entering the synchronous SQLite transaction.
      const valid = A.filter(inputs, ({ source }) => {
        const task = O.getOrUndefined(M.get(tasks, source.taskId));
        return (
          task !== undefined &&
          isCurrentCompletion({ task: queue.get(task.id), created: task.createdAt, completed: task.enteredStatusAt })
        );
      });
      if (valid.length !== inputs.length) findings.transient = true;
      if (valid.length > 0) yield* evidence.ingest(valid);
      yield* pause;
    }
    // Standalone downloads may have no account observations or party links.
    const active = yield* db.first(ActiveFaces, "SELECT since FROM face_settings WHERE enabled=1 AND paused=0");
    if (active !== undefined)
      for (const task of page.tasks) {
        if (task.status !== "completed" || task.enteredStatusAt < active.since) continue;
        const paths = task.output?.memberPaths;
        for (const path of paths !== undefined && paths.length > 0 ? paths : [task.output?.filePath]) {
          if (
            path === undefined ||
            !/\.(?:jpe?g|png|webp|bmp|tiff?|avif|hei[cf]|mp4|mov|mkv|avi|webm|m4v|mpg|mpeg|ts|flv)$/i.test(path)
          )
            continue;
          if ((yield* evidence.location(path)) !== undefined) continue;
          const stamp = yield* files.inspect(path);
          if (stamp === null) continue;
          const digest = yield* Effect.result(files.verify(path, stamp, false));
          if (Result.isFailure(digest) || (yield* files.inspect(path)) !== stamp) continue;
          const forgotten = yield* Effect.result(evidence.ignored(digest.success));
          if (Result.isFailure(forgotten)) {
            findings.transient = true;
            continue;
          }
          yield* db.write(
            Effect.gen(function* () {
              if ((yield* evidence.ignored(digest.success)) === 1 || (yield* evidence.location(path)) !== undefined)
                return;
              if (
                !isCurrentCompletion({
                  task: queue.get(task.id),
                  created: task.createdAt,
                  completed: task.enteredStatusAt,
                })
              )
                return;
              if (
                (yield* db.number(
                  "SELECT enabled AND NOT paused AND since<=? n FROM face_settings",
                  task.enteredStatusAt
                )) !== 1
              )
                return;
              yield* evidence.newOccurrence(path, stamp, task.enteredStatusAt, digest.success);
              yield* db.advance();
            })
          );
        }
      }
    cursor = page.nextCursor;
    if (cursor !== null) {
      if (H.has(seen, cursor) || page.tasks.length === 0) {
        findings.interrupted = true;
        break;
      }
      H.add(seen, cursor);
      yield* pause;
    }
  } while (cursor !== null);
});

// Maps saved before the library kept pictures still name one. Its signed URL has
// usually expired, so use only a copy that this computer already downloaded.
const savePictures = Effect.fnUntraced(function* ({ picture, services }: ScanInputs, index: PartySourceIndex) {
  if (picture === undefined) return;
  for (const { profile, url } of M.values(index.pictures)) {
    if ((yield* services.evidence.hasPicture(profile)) === 1) continue;
    const saved = yield* Effect.result(picture(url));
    if (Result.isSuccess(saved) && saved.success !== null) yield* services.evidence.fillPicture(profile, saved.success);
    yield* pause;
  }
});

/**
 * Refresh from saved maps and completed tasks, then verify linked files in the background. Scanning cannot enqueue a download or initiate mapping.
 *
 * **Example** (Refresh the local inventory while queue recovery is pending)
 *
 * ```ts
 * import { scanLibrary } from "./PartyScan.js"
 * import type { ScanInputs } from "./PartyScan.js"
 * export const localOnly = (input: ScanInputs) => scanLibrary({ ...input, queue: undefined })
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const scanLibrary = Effect.fnUntraced(function* (input: ScanInputs) {
  const { files, services, userData, queue } = input;
  const { edits, evidence, media } = services;
  // Every later step compares files with their saved versions.
  const followed = yield* edits.follow;
  if (queue !== undefined) {
    yield* reconcilePending(services, queue);
    // Runs before sources are matched so that a linked file can also record where it came from.
    yield* services.links.settle({ get: queue.get, thorough: true });
  }
  const knownProfiles = yield* evidence.known;
  const index = yield* recentPartySourceIndex({ userData, inspect: files.inspect, knownProfiles });
  const inventory = partySourceInventory({ index });
  // Compare first. Almost every scan finds the same maps, and one import statement per post takes seconds.
  const current = yield* evidence.known;
  const live = H.fromIterable(A.map(current, locator));
  const unknown = A.filter(inventory.profiles, (profile) => !H.has(live, locator(profile)));
  for (const batch of A.chunksOf(unknown, 32)) {
    yield* evidence.importInventory(batch, []);
    yield* pause;
  }
  const changed = A.empty<SourcePost>();
  for (const posts of R.values(A.groupBy(inventory.posts, ({ profile }) => locator(profile)))) {
    for (const post of yield* evidence.changedPosts(posts[0].profile, posts)) changed.push(post);
    yield* pause;
  }
  for (const batch of A.chunksOf(changed, 32)) {
    yield* evidence.importInventory([], batch);
    yield* pause;
  }
  yield* savePictures(input, index);
  const seen = yield* renumberDrives(input);
  const findings = makeFindings();
  findings.transient = !followed;
  findings.inventory(index.issues);
  if (queue === undefined) findings.interrupted = true;
  else yield* matchCompleted(input, queue, index, findings);
  if (followed && (yield* importOriginals(input)) === false) findings.transient = true;
  yield* refreshLocations(input, findings, seen);
  yield* evidence.projectLinks;
  yield* resolveTasks(input, findings);
  const open = H.fromIterable(
    A.filterMap(index.issues, ({ account }) =>
      account === undefined ? Result.fail(null) : Result.succeed(locator(account))
    )
  );
  const refreshedAt = yield* Clock.currentTimeMillis;
  yield* evidence.refresh(
    refreshedAt,
    findings.transient || findings.interrupted,
    findings.interrupted
      ? undefined
      : {
          gaps: findings.gaps,
          checked: index.mapped.pipe(
            M.values,
            A.fromIterable,
            A.filter((profile) => !H.has(open, locator(profile)))
          ),
          unattributed: H.size(findings.nameless),
        }
  );
  let after = "";
  let unverified = false;
  while (true) {
    const next = yield* evidence.toVerify(after);
    if (next === undefined) break;
    after = next.id;
    const result = yield* Effect.result(media.verifyLocation(next, false));
    if (Result.isFailure(result)) {
      unverified = true;
      yield* Effect.result(media.reconcile(next));
    }
    yield* pause;
  }
  if (unverified) yield* evidence.refresh(refreshedAt, true);
  yield* queueFaces(services.db);
  // The caller can skip a repeated report only for a task whose files were all found by a scan that read everything.
  const wanting = H.fromIterable(findings.nameless);
  for (const { cause, reference } of findings.gaps) if (cause === "files") H.add(wanting, reference);
  return { whole: !(findings.transient || findings.interrupted || unverified), wanting };
});
