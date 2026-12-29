import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as MutableHashMap from "effect/MutableHashMap";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as M from "../../../shared/Parties.model.js";
import { fileVersion } from "./PartyEvidence.js";
import { fail } from "./PartyStore.js";
import type { Task } from "@vidbee/task-queue/Task.model";
import type { Evidence } from "./PartyEvidence.js";
import type { Library } from "./PartyLibrary.js";
import type { Edits, PartyFiles } from "./PartyMedia.js";
import type { PartyQueue } from "./PartyScan.js";
import type { Session } from "./PartySession.js";
import type { Store } from "./PartyStore.js";

type LinkQueue = Pick<PartyQueue, "get" | "starting">;
type ReadTask = LinkQueue["get"];

const Waiting = S.Struct({ taskId: S.String });
const Copy = S.Struct({ path: S.String });
const LinkedParty = S.Struct({ partyId: S.String });
type LinkedFile = M.LinkResult["restored"][number];
const sidecar = /\.(?:sqlite|json|jsonl|txt|vtt|srt|ass|lrc|nfo|description|part|ytdl)$/i;

const mediaPaths = (paths: ReadonlyArray<string>): ReadonlyArray<string> =>
  A.dedupe(A.filter(paths, (path) => path !== "" && !sidecar.test(path)));

/** Files of one finished download. A profile item lists its members, other downloads name one file. */
const savedPaths = (task: Readonly<Task>): ReadonlyArray<string> => {
  const members = task.output?.memberPaths;
  return mediaPaths(members === undefined || members.length === 0 ? [task.output?.filePath ?? ""] : members);
};

/**
 * The rule of History: a failed or cancelled download has no file to link, and repeating it makes it linkable again.
 * The history names a failed task "error".
 */
const hasEnded = (task: Readonly<Task>): boolean => task.status === "failed" || task.status === "cancelled";

/**
 * Link chosen downloads to parties without claiming an account or answering whether anyone appears in them.
 *
 * **Example** (Link one download to a party)
 *
 * ```ts
 * import { makeLinks } from "./PartyLinks.js"
 * export const link = (ports: Parameters<typeof makeLinks>[0]) =>
 *   makeLinks(ports).link({ partyIds: ["band"], taskIds: ["download_1"], linked: true }, { get: () => undefined })
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makeLinks = ({
  db,
  edits,
  evidence,
  library,
  files,
  session,
}: {
  readonly db: Store;
  readonly edits: Edits;
  readonly evidence: Evidence;
  readonly library: Library;
  readonly files: PartyFiles;
  readonly session: Session;
}) => {
  /** Older galleries saved no member list with the download. The library still knows the files that were reported. */
  const reportedPaths = Effect.fnUntraced(function* (task: Readonly<Task>) {
    const rows = yield* evidence.reconciliationPaths(task.id, task.createdAt, task.enteredStatusAt);
    return mediaPaths(A.map(rows, ({ path }) => path));
  });

  const taskPaths = Effect.fnUntraced(function* (task: Readonly<Task>) {
    const saved = savedPaths(task);
    const members = task.output?.memberPaths;
    if (members !== undefined && members.length > 0) return saved;
    return A.dedupe([...saved, ...(yield* reportedPaths(task))]);
  });

  /** The library can know the same content at another place, for example after a second download of the post. */
  const hasCopy = Effect.fnUntraced(function* (itemId: string, path: string) {
    const copies = yield* db.rows(
      Copy,
      `SELECT path FROM occurrence WHERE item_id=? AND path<>? AND current=1 AND available=1
      ORDER BY saved DESC,id LIMIT 8`,
      itemId,
      path
    );
    for (const copy of copies) if ((yield* files.inspect(copy.path)) !== null) return true;
    return false;
  });

  /** Whether a finished download still has something to show in a party. One present file is enough. */
  const hasFile = Effect.fnUntraced(function* (task: Readonly<Task>) {
    const saved = yield* taskPaths(task);
    for (const path of saved) if ((yield* files.inspect(path)) !== null) return true;
    for (const path of saved) {
      const known = yield* evidence.location(path);
      if (known !== undefined && (yield* hasCopy(known.itemId, path))) return true;
    }
    return false;
  });

  /** One rule for every way to link: what waits can still save a file, what has ended needs one. */
  const isLinkable = (id: string, queue: LinkQueue) =>
    Effect.suspend(() => {
      const task = queue.get(id);
      if (task === undefined) return Effect.succeed(queue.starting?.(id) === true);
      if (hasEnded(task)) return Effect.succeed(false);
      return task.status === "completed" ? hasFile(task) : Effect.succeed(true);
    });

  /** Files that a party unlinked from this download. Linking it again brings them back, so Undo has to know them. */
  const unlinkedFiles = Effect.fnUntraced(function* (partyIds: ReadonlyArray<string>, task: Readonly<Task>) {
    const settled = yield* db.rows(
      LinkedParty,
      `SELECT party_id partyId FROM party_link WHERE task_id=? AND completed=?
      AND party_id IN (${A.join(
        A.map(partyIds, () => "?"),
        ","
      )})`,
      task.id,
      task.enteredStatusAt,
      ...partyIds
    );
    const restored = MutableHashMap.empty<string, LinkedFile>();
    if (settled.length === 0) return A.empty<LinkedFile>();
    for (const path of yield* taskPaths(task)) {
      const file = yield* evidence.location(path);
      if (file === undefined) continue;
      const missing: string[] = [];
      for (const { partyId } of settled) {
        const shown = yield* db.number(
          "SELECT EXISTS(SELECT 1 FROM party_item WHERE party_id=? AND item_id=?) n",
          partyId,
          file.itemId
        );
        if (shown === 0) missing.push(partyId);
      }
      if (missing.length === 0) continue;
      const stamp = yield* files.inspect(path);
      const present =
        stamp === null ? yield* hasCopy(file.itemId, path) : fileVersion(stamp) === fileVersion(file.stamp);
      if (!present) continue;
      for (const partyId of missing)
        MutableHashMap.set(restored, `${partyId}/${file.itemId}`, {
          partyId,
          itemId: file.itemId,
          version: file.version,
        });
    }
    return restored.pipe(MutableHashMap.values, A.fromIterable);
  });

  const forget = (input: M.Request<"LinkMedia">) =>
    db.write(
      Effect.gen(function* () {
        for (const partyId of input.partyIds) {
          yield* db.one(M.PartyLabel, "SELECT id,name,kind FROM party WHERE id=?", partyId);
          for (const taskId of input.taskIds) {
            yield* db.exec("DELETE FROM party_link WHERE party_id=? AND task_id=?", partyId, taskId);
            yield* db.exec("DELETE FROM party_item WHERE party_id=? AND task_id=?", partyId, taskId);
          }
        }
        yield* db.advance();
      })
    );

  const link = Effect.fnUntraced(function* (input: M.Request<"LinkMedia">, queue: LinkQueue) {
    if (!input.linked) {
      yield* forget(input);
      return { linked: 0, waiting: 0, missing: 0, already: [], restored: [] };
    }
    const ids: string[] = [];
    const partyIds = A.dedupe(input.partyIds);
    const restored = MutableHashMap.empty<string, LinkedFile>();
    let linked = 0;
    const chosen = A.dedupe(input.taskIds);
    // A slow disk answers a few files at a time. No write transaction is open while it does.
    const linkable = yield* Effect.filter(chosen, (id) => isLinkable(id, queue), { concurrency: 8 });
    for (const id of linkable) {
      const task = queue.get(id);
      ids.push(id);
      if (task?.status !== "completed") continue;
      linked++;
      for (const file of yield* unlinkedFiles(partyIds, task))
        MutableHashMap.set(restored, `${file.partyId}/${file.itemId}`, file);
    }
    const now = yield* Clock.currentTimeMillis;
    const already = yield* db.write(
      Effect.gen(function* () {
        const links: { readonly partyId: string; readonly taskIds: ReadonlyArray<string> }[] = [];
        for (const partyId of partyIds) {
          yield* db.one(M.PartyLabel, "SELECT id,name,kind FROM party WHERE id=?", partyId);
          const taskIds: string[] = [];
          for (const id of ids) {
            const had = yield* db.number(
              "SELECT EXISTS(SELECT 1 FROM party_link WHERE party_id=? AND task_id=?) n",
              partyId,
              id
            );
            if (had === 1) taskIds.push(id);
            // Linking again restores files that were unlinked since.
            yield* db.exec(
              `INSERT INTO party_link(party_id,task_id,created) VALUES(?,?,?)
              ON CONFLICT(party_id,task_id) DO UPDATE SET created=excluded.created,completed=NULL`,
              partyId,
              id,
              now
            );
          }
          if (taskIds.length > 0) links.push({ partyId, taskIds });
        }
        return links;
      })
    );
    return {
      linked,
      waiting: ids.length - linked,
      missing: chosen.length - ids.length,
      already,
      restored: restored.pipe(MutableHashMap.values, A.fromIterable),
    };
  });

  const settleTask = Effect.fnUntraced(function* (task: Readonly<Task>, get: ReadTask, thorough: boolean) {
    const guarded = (yield* evidence.hasIgnores) === 1;
    const generation = (yield* db.metadata).generation;
    const found: { readonly path: string; readonly stamp: string; readonly digest?: string }[] = [];
    const copies: string[] = [];
    let deferred = false;
    for (const path of yield* taskPaths(task)) {
      const stamp = yield* files.inspect(path);
      if (stamp === null) {
        const known = yield* evidence.location(path);
        if (known !== undefined && (yield* hasCopy(known.itemId, path))) copies.push(known.itemId);
        continue;
      }
      // This also runs ahead of a scan, so a new drive number must not look like an edited file here.
      const prior = yield* evidence.location(path);
      if (prior !== undefined) yield* evidence.renumber([{ path, stamp: prior.stamp, found: stamp }]);
      let existing = yield* evidence.location(path);
      // A quick pass reads a file with a receipt too, because the replacement below would drop its judgments.
      if (existing !== undefined && existing.stamp !== stamp) {
        const carried = yield* Effect.result(edits.carry(existing, stamp));
        if (Result.isFailure(carried)) {
          deferred = true;
          continue;
        }
        if (carried.success) existing = yield* evidence.location(path);
      }
      if (!guarded || (existing?.stamp === stamp && existing.sha !== null)) {
        found.push({ path, stamp });
        continue;
      }
      // A forgotten file must be recognized by its bytes before it can return.
      if (!thorough) {
        deferred = true;
        continue;
      }
      const digest = yield* Effect.result(files.verify(path, stamp, false));
      if (Result.isFailure(digest) || (yield* files.inspect(path)) !== stamp) {
        deferred = true;
        continue;
      }
      const forgotten = yield* Effect.result(evidence.ignored(digest.success));
      if (Result.isFailure(forgotten)) {
        deferred = true;
        continue;
      }
      found.push({ path, stamp, digest: digest.success });
    }
    if (found.length === 0 && copies.length === 0) return;
    for (const { path, stamp, digest } of found) {
      // An edited file keeps its other parties and sources, as a scan would record it.
      const known = yield* evidence.location(path);
      if (known !== undefined && known.stamp !== stamp) yield* evidence.replace(known, stamp, digest);
    }
    yield* db.write(
      Effect.gen(function* () {
        const current = get(task.id);
        // The download or the library may have been replaced while the files were read.
        if (current?.status !== "completed" || current.enteredStatusAt !== task.enteredStatusAt) return;
        if ((yield* db.metadata).generation !== generation || ((yield* evidence.hasIgnores) === 1) !== guarded) return;
        const waiting = yield* db.number(
          "SELECT count(*) n FROM party_link WHERE task_id=? AND completed IS NOT ?",
          task.id,
          task.enteredStatusAt
        );
        if (waiting === 0) return;
        const show = (itemId: string) =>
          db.exec(
            `INSERT OR IGNORE INTO party_item(party_id,item_id,task_id)
            SELECT l.party_id,c.id,l.task_id FROM party_link l JOIN content c ON c.id=?
            WHERE l.task_id=? AND l.completed IS NOT ?`,
            itemId,
            task.id,
            task.enteredStatusAt
          );
        for (const { path, stamp, digest } of found) {
          if (digest !== undefined && (yield* evidence.ignored(digest)) === 1) continue;
          yield* show((yield* evidence.newOccurrence(path, stamp, task.enteredStatusAt, digest)).itemId);
        }
        yield* Effect.forEach(copies, show, { concurrency: 1, discard: true });
        if (!deferred)
          yield* db.exec("UPDATE party_link SET completed=? WHERE task_id=?", task.enteredStatusAt, task.id);
        yield* db.advance();
      })
    );
  });

  /** A thorough pass also hashes files when content was forgotten, and notices downloads that finished again. */
  const settle = Effect.fnUntraced(function* ({
    get,
    thorough,
  }: {
    readonly get: ReadTask;
    readonly thorough: boolean;
  }) {
    let after = "";
    while (true) {
      const rows = yield* db.rows(
        Waiting,
        `SELECT DISTINCT task_id taskId FROM party_link WHERE task_id>?${thorough ? "" : " AND completed IS NULL"}
        ORDER BY task_id LIMIT 48`,
        after
      );
      for (const { taskId } of rows) {
        after = taskId;
        const task = get(taskId);
        if (task?.status !== "completed") continue;
        const settled = yield* db.number(
          "SELECT NOT EXISTS(SELECT 1 FROM party_link WHERE task_id=? AND completed IS NOT ?) n",
          taskId,
          task.enteredStatusAt
        );
        if (settled === 0) yield* settleTask(task, get, thorough);
      }
      if (rows.length < 48) return;
      yield* Effect.sleep(1);
    }
  });

  /** Reading a file for the first time can change its record under an open page or a waiting Undo. */
  const verifiedItem = Effect.fnUntraced(function* (input: M.Request<"UnlinkMedia">) {
    const { partyId } = input;
    const file = session.resolved(input.itemId, input.version);
    if (file === undefined) return input;
    const { itemId } = file;
    if (itemId === input.itemId) return { partyId, itemId, version: input.version + 1 };
    // The file joined another copy. A later edit moved it to a record of its own, with its links.
    if ((yield* evidence.location(file.path))?.itemId !== itemId) return input;
    // Links that copy already had must survive.
    const links = yield* db.number("SELECT count(*) n FROM party_item WHERE party_id=? AND item_id=?", partyId, itemId);
    return links > 1 ? input : { partyId, itemId };
  });

  const unlink = (request: M.Request<"UnlinkMedia">) =>
    db.write(
      Effect.gen(function* () {
        const input = yield* verifiedItem(request);
        yield* library.eligible(input, true);
        const removed = yield* db.rows(
          Waiting,
          "DELETE FROM party_item WHERE party_id=? AND item_id=? RETURNING task_id taskId",
          input.partyId,
          input.itemId
        );
        if (removed.length === 0) return yield* fail("conflict");
        // A finished link ends with its last file, so linking the download again counts as new.
        for (const { taskId } of removed)
          yield* db.exec(
            `DELETE FROM party_link WHERE party_id=? AND task_id=? AND completed IS NOT NULL
            AND NOT EXISTS(SELECT 1 FROM party_item WHERE party_id=? AND task_id=?)`,
            input.partyId,
            taskId,
            input.partyId,
            taskId
          );
        return yield* db.advance();
      })
    );

  return { link, settle, unlink };
};
/**
 * Manual party links over the shared library store.
 *
 * @category models
 * @since 0.0.0
 */
export type Links = ReturnType<typeof makeLinks>;
