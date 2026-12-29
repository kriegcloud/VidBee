import * as A from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as MutableHashMap from "effect/MutableHashMap";
import * as N from "effect/Number";
import * as Option from "effect/Option";
import * as R from "effect/Record";
import * as S from "effect/Schema";
import * as Str from "effect/String";
import { findFile } from "./PartyMedia.js";
import { logFailure } from "./PartyStore.js";
import type { DownloadFileState } from "../../../shared/Parties.model.js";
import type { DownloadPort, Receipt } from "./PartyDownloadPort.js";
import type { PartyFiles } from "./PartyMedia.js";
import type { PartyServices } from "./PartyServices.js";

const batchSize = 4;
const recheck = 60_000;
const patience = "30 seconds";
const Due = S.Struct({
  task: S.String,
  path: S.String,
  volume: S.NullOr(S.String),
  files: S.NullOr(S.Int),
  receipt: S.NullOr(S.String),
});
type Due = typeof Due.Type;
const File = S.Struct({ path: S.String, stamp: S.NullOr(S.String) });
type File = typeof File.Type & { /** Copies of one file share it. */ readonly name: string };

/**
 * List the files of one download. The library knows files that were renamed or moved since, so its records win. A
 * path that only the queue names counts while the library does not account for the whole download.
 */
const filesOf = Effect.fnUntraced(function* (app: PartyServices, task: string, receipt: Receipt | null) {
  const located = yield* app.evidence.located(task);
  const reported =
    receipt === null
      ? []
      : yield* app.evidence.reconciliationPaths(task, receipt.created, receipt.completed, receipt.primary);
  const known = MutableHashMap.empty<string, File>();
  const add = (file: File) => {
    if (!MutableHashMap.has(known, file.path)) MutableHashMap.set(known, file.path, file);
  };
  A.forEach(located, ({ path, stamp, post, member }) =>
    add({ path, stamp, name: member === "" ? path : `${post} ${member}` })
  );
  const count = receipt?.count ?? null;
  if (located.length === 0 || (count !== null && MutableHashMap.size(known) < count)) {
    A.forEach(reported, (file) => add({ ...file, name: file.path }));
    if (receipt !== null)
      A.forEach([...(receipt.primary === undefined ? [] : [receipt.primary]), ...receipt.paths], (path) =>
        add({ path, stamp: null, name: path })
      );
  }
  return A.fromIterable(known.pipe(MutableHashMap.values));
});

/** Without a recorded version, the drive of the chosen folder tells a deleted file from a drive that is away. */
const stampFor = ({ path, stamp }: File, { path: folder, volume }: Due) => {
  if (stamp !== null) return stamp;
  const inside = Str.startsWith(`${folder}/`)(path) || Str.startsWith(`${folder}\\`)(path);
  return inside && volume !== null && /^\d+$/.test(volume) ? `1:${volume}:0:0:0:0` : "";
};

const look = Effect.fnUntraced(function* (app: PartyServices, files: PartyFiles, file: File, due: Due) {
  const indexed = yield* app.evidence.location(file.path);
  const found =
    indexed === undefined
      ? yield* findFile({ files, path: file.path, stamp: stampFor(file, due) })
      : yield* app.media.checkHealth(indexed);
  return found.state;
});

type Result = {
  readonly state: DownloadFileState;
  readonly present: number;
  readonly missing: number;
  readonly expected: number | null;
};
type Seen = { readonly name: string; readonly state: "present" | "missing" | "unavailable" };
/** Judge only what was seen. A total comes from the downloader or the map, never from the files that were found. */
const judge = (copies: ReadonlyArray<Seen>, receipt: Receipt | null, due: Due): Result => {
  // One copy that is here is enough. A copy on a drive that is away can still be here.
  const states = A.map(R.values(A.groupBy(copies, ({ name }) => name)), (group) =>
    A.some(group, ({ state }) => state === "present")
      ? "present"
      : A.some(group, ({ state }) => state === "unavailable")
        ? "unavailable"
        : "missing"
  );
  const count = receipt?.count ?? null;
  // The map tells how many files a post has. The approved number of a repair is only a limit.
  const mapped = due.receipt === null || count === null ? due.files : null;
  const expected = count === null ? mapped : N.max(count, mapped ?? 0);
  const present = A.filter(states, (state) => state === "present").length;
  const gone = A.filter(states, (state) => state === "missing").length;
  // A file that was renamed can leave its old path behind in the queue.
  const missing = expected === null ? gone : N.min(gone, N.max(expected - present, 0));
  const result = { present, missing, expected };
  if (A.contains(states, "unavailable")) return { ...result, state: "unavailable" };
  if (states.length === 0) return { ...result, state: "unknown" };
  if (expected !== null && present >= expected) return { ...result, state: "complete" };
  // Fewer paths than reported files means that nobody knows where the rest is.
  if (expected !== null && (count === null || states.length >= count))
    return { ...result, missing: expected - present, state: "incomplete" };
  return { ...result, state: missing > 0 ? "incomplete" : "unknown" };
};

const check = Effect.fnUntraced(function* (app: PartyServices, files: PartyFiles, due: Due, receipt: Receipt | null) {
  const paths = yield* filesOf(app, due.task, receipt);
  const seen = yield* Effect.forEach(
    paths,
    (file) => Effect.map(look(app, files, file, due), (state): Seen => ({ name: file.name, state })),
    { concurrency: 1 }
  );
  // A scan or a move can change the paths while the files are read.
  const after = yield* filesOf(app, due.task, receipt);
  const namesOf = A.map((file: File) => file.path);
  return Equal.equals(namesOf(paths), namesOf(after)) ? judge(seen, receipt, due) : undefined;
});

/**
 * Look for the files of a few finished downloads. Each download reads only its own files, and nothing is downloaded
 * again. A drive that is away is tried again after a minute.
 *
 * **Example** (Check the files of finished downloads)
 * ```ts
 * import { checkDownloads } from "./PartyDownloadChecks.js"
 * export const check = (...input: Parameters<typeof checkDownloads>) => checkDownloads(...input)
 * ```
 * @category services
 * @since 0.0.0
 */
export const checkDownloads = Effect.fnUntraced(function* (app: PartyServices, files: PartyFiles, port: DownloadPort) {
  const now = yield* Clock.currentTimeMillis;
  const due = yield* app.db.rows(
    Due,
    `SELECT task,path,target->>'$.volume' volume,files,candidate->>'$.receipt' receipt FROM download_item
    WHERE checked IN ('waiting','unavailable') AND (looked IS NULL OR looked<=?)
    ORDER BY checked DESC,looked,rowid LIMIT ?`,
    now - recheck,
    batchSize
  );
  for (const item of due) {
    const receipt = port.receipt === undefined ? null : port.receipt(item.task);
    // The queue has not recovered its tasks yet.
    if (receipt === undefined) return;
    const result = yield* check(app, files, item, receipt).pipe(
      Effect.tapCause(logFailure("The files of a download could not be checked")),
      Effect.option,
      Effect.timeoutOption(patience)
    );
    const seen: Result | undefined = Option.match(result, {
      onNone: (): Result => ({ state: "unavailable", present: 0, missing: 0, expected: null }),
      onSome: Option.getOrUndefined,
    });
    const time = yield* Clock.currentTimeMillis;
    if (seen === undefined)
      yield* app.db.exec(
        "UPDATE download_item SET looked=? WHERE task=? AND checked='waiting'",
        time - recheck,
        item.task
      );
    else
      yield* app.db.exec(
        `UPDATE download_item SET checked=?,looked=?,found=?,gone=?,expected=?
        WHERE task=? AND state='completed' AND checked IN ('waiting','unavailable')`,
        seen.state,
        time,
        seen.present,
        seen.missing,
        seen.expected,
        item.task
      );
  }
});
