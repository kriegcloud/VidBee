import * as A from "effect/Array";
import * as Effect from "effect/Effect";
import * as MutableHashSet from "effect/MutableHashSet";
import * as Result from "effect/Result";
import * as S from "effect/Schema";
import * as M from "../../../shared/Parties.model.js";
import { fileVersion } from "./PartyEvidence.js";
import { fail } from "./PartyStore.js";
import type { CheckedLocation, Evidence, Location } from "./PartyEvidence.js";
import type { Library } from "./PartyLibrary.js";
import type { Session } from "./PartySession.js";
import type { Store } from "./PartyStore.js";

/**
 * Inspect file versions and verify their bytes. A user-requested verification may preempt background work.
 *
 * @category models
 * @since 0.0.0
 */
export interface PartyFiles {
  readonly inspect: (path: string) => Effect.Effect<string | null>;
  readonly probe?: (
    path: string,
    stamp: string
  ) => Effect.Effect<
    { readonly state: "present"; readonly stamp: string } | { readonly state: "missing" | "unavailable" }
  >;
  readonly verify: (path: string, stamp: string, priority: boolean) => Effect.Effect<string, M.PartyFailure>;
}

/**
 * Look for a file at its path. Only a file port with a probe can tell a missing file from an absent drive.
 *
 * **Example** (Look for one saved file)
 *
 * ```ts
 * import { findFile } from "./PartyMedia.js"
 * import type { PartyFiles } from "./PartyMedia.js"
 * export const look = (files: PartyFiles) => findFile({ files, path: "/media/recap.mp4", stamp: "1:2:3:4:5:6" })
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const findFile = ({
  files,
  path,
  stamp,
}: {
  readonly files: PartyFiles;
  readonly path: string;
  readonly stamp: string;
}): ReturnType<NonNullable<PartyFiles["probe"]>> =>
  files.probe?.(path, stamp) ??
  Effect.map(files.inspect(path), (found) =>
    found === null ? { state: "missing" } : { state: "present", stamp: found }
  );

/**
 * Check an indexed version without treating an inaccessible volume as a deleted file. A new drive number alone is
 * saved first, so the returned file and stamp agree whenever the file itself did not change.
 *
 * **Example** (Check the volume before offering recovery)
 *
 * ```ts
 * import { probePartyLocation } from "./PartyMedia.js"
 * export const checkLocation = (input: Parameters<typeof probePartyLocation>[0]) => probePartyLocation(input)
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const probePartyLocation = Effect.fnUntraced(function* ({
  evidence,
  files,
  file,
}: {
  readonly evidence: Evidence;
  readonly files: PartyFiles;
  readonly file: CheckedLocation;
}) {
  const found = yield* findFile({ files, path: file.path, stamp: file.stamp });
  if (found.state !== "present" || found.stamp === file.stamp) return { ...found, file };
  yield* evidence.renumber([{ path: file.path, stamp: file.stamp, found: found.stamp }]);
  const current = yield* evidence.current(file.id);
  return { ...found, file: current?.stamp === found.stamp ? current : file };
});

/**
 * Decode the receipt of one metadata edit. A receipt can name an edit that was prepared and never applied, so it proves
 * nothing until the file itself has the later digest.
 *
 * **Example** (Recognize a receipt)
 *
 * ```ts
 * import { MetadataEdit } from "./PartyMedia.js"
 * import * as S from "effect/Schema"
 * export const known = S.is(MetadataEdit)({ id: 1, path: "/media/one.jpg", before: "a1", after: "b2" })
 * ```
 *
 * @category schemas
 * @since 0.0.0
 */
export const MetadataEdit = S.Struct({ id: S.Int, path: S.String, before: S.String, after: S.String });

/**
 * Read-only access to the receipts that the metadata editor saves beside the library.
 *
 * @category models
 * @since 0.0.0
 */
export interface EditReceipts {
  /** Every version, at any path, that edits turned into this digest. The digest itself can be among them. */
  readonly ancestors: (digest: string) => Effect.Effect<ReadonlyArray<string>, M.PartyFailure>;
  /** Every receipt for the file at this path. The editor names it without symbolic links. */
  readonly at: (path: string) => Effect.Effect<ReadonlyArray<typeof MetadataEdit.Type>, M.PartyFailure>;
  /** The next receipts after this ID. An empty page is the end. */
  readonly page: (after: number) => Effect.Effect<ReadonlyArray<typeof MetadataEdit.Type>, M.PartyFailure>;
}

/**
 * Whether the receipts of one path lead from one digest to another, directly or through several edits.
 *
 * **Example** (Follow two edits that happened between two scans)
 *
 * ```ts
 * import { leadsTo } from "./PartyMedia.js"
 * export const followed = leadsTo({
 *   edits: [{ before: "a1", after: "b2" }, { before: "b2", after: "c3" }],
 *   before: "a1",
 *   after: "c3"
 * })
 * ```
 *
 * @category predicates
 * @since 0.0.0
 */
export const leadsTo = ({
  edits,
  before,
  after,
}: {
  readonly edits: ReadonlyArray<Pick<typeof MetadataEdit.Type, "before" | "after">>;
  readonly before: string;
  readonly after: string;
}): boolean => {
  const seen = MutableHashSet.make(before);
  const open = [before];
  for (const digest of open) {
    for (const edit of edits) {
      if (edit.before !== digest) continue;
      if (edit.after === after) return true;
      if (MutableHashSet.has(seen, edit.after)) continue;
      MutableHashSet.add(seen, edit.after);
      open.push(edit.after);
    }
  }
  return false;
};

/**
 * Keep the library record of a file whose metadata was edited. The bytes on the disk decide, never the receipt alone.
 *
 * **Example** (Follow all applied edits before a scan)
 *
 * ```ts
 * import { makeEdits } from "./PartyMedia.js"
 * export const follow = (ports: Parameters<typeof makeEdits>[0]) => makeEdits(ports).follow
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makeEdits = ({
  evidence,
  files,
  receipts,
}: {
  readonly evidence: Evidence;
  readonly files: PartyFiles;
  readonly receipts?: EditReceipts | undefined;
}) => {
  /**
   * Whether the record now stands for the edited file. False leaves the file to the usual replacement. A failure means
   * that nobody could tell, so the caller must leave the record alone and try again later.
   */
  const carry = Effect.fnUntraced(function* (file: Location, stamp: string, priority = false) {
    if (receipts === undefined || file.sha === null || fileVersion(stamp) === fileVersion(file.stamp)) return false;
    const before = file.sha;
    const edits = yield* receipts.at(file.path);
    // Most edits have no receipt. Do not read those files.
    if (!A.some(edits, (edit) => edit.before === before)) return false;
    const after = yield* files.verify(file.path, stamp, priority);
    if ((yield* files.inspect(file.path)) !== stamp) return yield* fail("changed");
    // An edit of a version that was forgotten must not bring the picture back under this record.
    const kept: Array<typeof MetadataEdit.Type> = [];
    for (const edit of edits) if ((yield* evidence.listed(edit.after)) === 0) kept.push(edit);
    return leadsTo({ edits: kept, before, after }) && (yield* evidence.carryEdit(file, stamp, after));
  });
  /** Follow every applied edit that the library does not know yet. False when some could not be checked. */
  const follow = Effect.gen(function* () {
    if (receipts === undefined) return true;
    let complete = true;
    let after = 0;
    while (true) {
      const page = yield* Effect.result(receipts.page(after));
      if (Result.isFailure(page)) return false;
      if (page.success.length === 0) return complete;
      for (const { id, before } of page.success) {
        after = id;
        // The library can know the file by a path with a symbolic link, so start from its digest.
        for (const file of yield* evidence.holding(before)) {
          const stamp = yield* files.inspect(file.path);
          if (stamp === null || stamp === file.stamp) continue;
          const carried = yield* Effect.result(carry(file, stamp));
          if (Result.isFailure(carried)) complete = false;
        }
      }
      yield* Effect.sleep(1);
    }
  });
  return { carry, follow };
};
/**
 * Recognition of verified metadata edits, shared by scans, links and the viewer.
 *
 * @category models
 * @since 0.0.0
 */
export type Edits = ReturnType<typeof makeEdits>;

const Answer = S.Struct({ verdict: M.Tile.fields.verdict, version: S.Int });
const PortraitRow = S.Struct({ picture: M.Portrait });
const TaskLink = S.Struct({ taskId: S.String });
const AnswerIdentity = S.Struct({ partyId: S.String, itemId: S.String, version: S.Int });
type Identity = typeof AnswerIdentity.Type;

/**
 * Recheck eligibility and file versions before opening, judging or referencing media. A judgment belongs to a party and verified content.
 *
 * **Example** (Resolve a selected tile before playback)
 *
 * ```ts
 * import { makeMedia } from "./PartyMedia.js"
 * export const play = (ports: Parameters<typeof makeMedia>[0]) =>
 *   makeMedia(ports).open({ partyId: "band", itemId: "soundcheck", version: 1 })
 * ```
 *
 * @category services
 * @since 0.0.0
 */
export const makeMedia = ({
  db,
  edits,
  evidence,
  library,
  session,
  files,
  liveTask,
}: {
  readonly db: Store;
  readonly edits: Edits;
  readonly evidence: Evidence;
  readonly library: Library;
  readonly session: Session;
  readonly files: PartyFiles;
  readonly liveTask: (id: string, path: string) => boolean;
}) => {
  // Most files answer as they did at the last check. Write only a new answer.
  const saveProbe = (file: CheckedLocation, state: "unavailable" | "changed" | null) =>
    file.probe === state ? Effect.void : evidence.probeState(file, state);
  // A manual check never hashes or imports replacement bytes. Background
  // reconciliation owns that work and uses the same volume-aware observation.
  const checkHealth = Effect.fnUntraced(function* (saved: CheckedLocation) {
    const current = yield* probePartyLocation({ evidence, files, file: saved });
    const { file } = current;
    if (current.state === "unavailable") yield* saveProbe(file, "unavailable");
    else if (current.state === "missing") yield* evidence.replace(file, null);
    else if (current.state === "present") {
      if (current.stamp !== file.stamp) yield* saveProbe(file, "changed");
      else if (file.available === 1) yield* saveProbe(file, null);
      else yield* evidence.replace(file, file.stamp);
    }
    return current;
  });
  const reconcile = Effect.fnUntraced(function* (saved: CheckedLocation) {
    const current = yield* checkHealth(saved);
    if (current.state === "unavailable") return yield* fail("unavailable");
    if (current.state !== "present") return false;
    const { file, stamp } = current;
    if (stamp === file.stamp || (yield* edits.carry(file, stamp))) return true;
    if ((yield* evidence.hasIgnores) === 1) {
      yield* evidence.replace(file, null, undefined, true);
      if ((yield* evidence.linkedFile(file.id)) === 0) return false;
      const digest = yield* files.verify(file.path, stamp, false);
      if ((yield* files.inspect(file.path)) === stamp) yield* evidence.replace(file, stamp, digest);
    } else yield* evidence.replace(file, stamp);
    return false;
  });
  const verifyLocation = Effect.fnUntraced(function* (file: Location, priority: boolean) {
    const digest = yield* files.verify(file.path, file.stamp, priority);
    if ((yield* files.inspect(file.path)) !== file.stamp) return yield* fail("changed");
    const itemId = yield* evidence.publish(file, digest);
    if (itemId !== null && file.sha === null)
      session.rememberVerified(file.itemId, file.version, { itemId, path: file.path });
    return itemId;
  });
  // A selected provisional tile can become a different item between the
  // page read and the viewer request. Only a successful hash creates this alias.
  const resolved = Effect.fnUntraced(function* (input: Identity) {
    const itemId = session.resolved(input.itemId, input.version)?.itemId;
    if (itemId === undefined) return input;
    const tile = yield* library.tile(input.partyId, itemId);
    return { partyId: input.partyId, itemId, version: tile.version };
  });
  // Try every surviving path. A missing or edited copy does not invalidate another copy's identity.
  const check = Effect.fnUntraced(function* (input: Identity) {
    yield* library.eligible(input);
    let after: Location | undefined;
    let changed = false;
    let unavailable = false;
    while (true) {
      const batch = yield* evidence.copies(input.itemId, after);
      for (const saved of batch) {
        after = saved;
        const probeResult = yield* probePartyLocation({ evidence, files, file: saved });
        const { file } = probeResult;
        if (probeResult.state === "unavailable") {
          yield* evidence.probeState(file, "unavailable");
          unavailable = true;
          continue;
        }
        const stamp = probeResult.state === "present" ? probeResult.stamp : null;
        if (stamp === file.stamp) {
          yield* evidence.probeState(file, null);
          const current = yield* evidence.current(file.id);
          if (current?.itemId !== input.itemId || current.available !== 1) return yield* fail("changed");
          yield* library.eligible(input);
          return current;
        }
        const carried = stamp === null ? Result.succeed(false) : yield* Effect.result(edits.carry(file, stamp, true));
        if (Result.isFailure(carried)) {
          unavailable = true;
          continue;
        }
        if (carried.success) {
          const current = yield* evidence.current(file.id);
          if (current?.itemId === input.itemId) {
            yield* library.eligible(input);
            return current;
          }
          // The edited copy has its own item now. Another copy can still answer for this one.
          changed = true;
          continue;
        }
        changed = changed || stamp !== null;
        yield* evidence.replace(file, stamp);
      }
      if (batch.length < 32) return yield* fail(changed ? "changed" : unavailable ? "unavailable" : "missing");
    }
  });
  const open = Effect.fnUntraced(function* (original: M.Request<"OpenMedia">) {
    const input = yield* resolved(original);
    const file = yield* check(input);
    const tile = yield* library.tile(input.partyId, input.itemId);
    const links = yield* db.rows(
      TaskLink,
      `SELECT task_id taskId FROM observation WHERE occurrence_id=? AND state IN ('supported','attached')
      UNION SELECT task_id FROM party_item WHERE item_id=? LIMIT 12`,
      file.id,
      file.itemId
    );
    let taskId: string | null = null;
    for (const link of links) {
      if (liveTask(link.taskId, file.path)) {
        taskId = link.taskId;
        break;
      }
    }
    return { ...tile, path: file.path, taskId };
  });
  const portrait = Effect.fnUntraced(function* (
    input: M.Request<"SetPortrait">,
    source?: {
      readonly pick: Effect.Effect<string | null, M.PartyFailure>;
      readonly read: (path: string, expectedStamp?: string) => Effect.Effect<M.Portrait, M.PartyFailure>;
    }
  ) {
    yield* db.one(M.PartyLabel, "SELECT id,name,kind FROM party WHERE id=?", input.partyId);
    let picture: M.Portrait | null = null;
    let selection: Identity | undefined;
    if (input.action !== "remove") {
      if (source === undefined) return yield* fail("unavailable");
      if (input.action === "file") {
        const path = yield* source.pick;
        if (path === null) return null;
        picture = yield* source.read(path);
      } else {
        selection = yield* resolved(input);
        const item = yield* library.eligible(selection);
        if (item.kind !== "image") return yield* fail("invalid");
        const file = yield* check(selection);
        picture = yield* source.read(file.path, file.stamp);
      }
    }
    return yield* db.write(
      Effect.gen(function* () {
        if (selection !== undefined) yield* library.eligible(selection);
        const current = yield* db.first(
          PortraitRow,
          "SELECT picture FROM party_portrait WHERE party_id=?",
          input.partyId
        );
        const removed = yield* db.number(
          "SELECT EXISTS(SELECT 1 FROM party_portrait_removed WHERE party_id=?) n",
          input.partyId
        );
        if ((current?.picture ?? null) === picture && (picture === null) === (removed === 1))
          return { revision: (yield* db.metadata).revision };
        // Remember a removal so an account's own picture does not take its place.
        if (picture === null) {
          yield* db.exec("DELETE FROM party_portrait WHERE party_id=?", input.partyId);
          yield* db.exec("INSERT OR IGNORE INTO party_portrait_removed(party_id) VALUES(?)", input.partyId);
        } else {
          yield* db.exec("DELETE FROM party_portrait_removed WHERE party_id=?", input.partyId);
          yield* db.exec(
            `INSERT INTO party_portrait(party_id,picture) VALUES(?,?)
            ON CONFLICT(party_id) DO UPDATE SET picture=excluded.picture`,
            input.partyId,
            picture
          );
        }
        return yield* db.advance();
      })
    );
  });
  const verify = Effect.fnUntraced(function* (original: M.Request<"Verify">) {
    const input = yield* resolved(original);
    const file = yield* check(input);
    const itemId = file.sha === null ? yield* verifyLocation(file, true) : input.itemId;
    if (itemId === null) return yield* fail("missing");
    return yield* library.tile(input.partyId, itemId);
  });
  const verified = Effect.fnUntraced(function* (input: Identity) {
    const row = yield* library.eligible(input);
    if (row.sha === null) return yield* fail("pending");
    return row;
  });
  const judge = Effect.fnUntraced(function* (input: M.Request<"Judge">) {
    yield* check(input);
    return yield* db.write(
      Effect.gen(function* () {
        const item = yield* verified(input);
        if (item.kind === "audio") return yield* fail("invalid");
        const answer = yield* db.one(
          Answer,
          `SELECT coalesce(a.verdict,'unjudged') verdict,coalesce(v.version,0) version
        FROM party p LEFT JOIN appearance a ON a.party_id=p.id AND a.item_id=?
        LEFT JOIN answer_version v ON v.party_id=p.id AND v.item_id=? WHERE p.id=?`,
          input.itemId,
          input.itemId,
          input.targetId
        );
        if (answer.version !== input.expectedVersion || answer.verdict !== input.expected)
          return yield* fail("conflict");
        if (input.verdict === "unjudged")
          yield* db.exec("DELETE FROM appearance WHERE party_id=? AND item_id=?", input.targetId, input.itemId);
        else
          yield* db.exec(
            `INSERT INTO appearance(party_id,item_id,verdict) VALUES(?,?,?)
        ON CONFLICT(party_id,item_id) DO UPDATE SET verdict=excluded.verdict`,
            input.targetId,
            input.itemId,
            input.verdict
          );
        yield* db.exec(
          `INSERT INTO answer_version(party_id,item_id,version) VALUES(?,?,1)
        ON CONFLICT(party_id,item_id) DO UPDATE SET version=version+1`,
          input.targetId,
          input.itemId
        );
        return yield* db.advance();
      })
    );
  });
  const reference = Effect.fnUntraced(function* (input: M.Request<"SetReference">) {
    yield* check(input);
    return yield* db.write(
      Effect.gen(function* () {
        const item = yield* verified(input);
        if (item.kind !== "image") return yield* fail("invalid");
        if (input.action === "remove")
          yield* db.exec("DELETE FROM reference WHERE party_id=? AND item_id=?", input.partyId, input.itemId);
        else if (input.action === "uncover")
          yield* db.exec("UPDATE reference SET cover=0 WHERE party_id=? AND item_id=?", input.partyId, input.itemId);
        else {
          if (input.action === "cover")
            yield* db.exec("UPDATE reference SET cover=0 WHERE party_id=? AND cover=1", input.partyId);
          yield* db.exec(
            `INSERT INTO reference(party_id,item_id,cover) VALUES(?,?,?)
          ON CONFLICT(party_id,item_id) DO UPDATE SET cover=max(cover,excluded.cover)`,
            input.partyId,
            input.itemId,
            input.action === "cover" ? 1 : 0
          );
        }
        return yield* db.advance();
      })
    );
  });
  const exclude = Effect.fnUntraced(function* (input: M.Request<"SetExcluded">) {
    if (input.excluded) yield* check(input);
    return yield* db.write(
      Effect.gen(function* () {
        const item = yield* library.eligible(input, true);
        if (item.sha === null) return yield* fail("pending");
        if (input.excluded === item.excluded) return yield* fail("conflict");
        yield* db.exec(
          input.excluded
            ? "INSERT INTO exclusion(party_id,item_id) VALUES(?,?)"
            : "DELETE FROM exclusion WHERE party_id=? AND item_id=?",
          input.partyId,
          input.itemId
        );
        return yield* db.advance();
      })
    );
  });
  return { checkHealth, reconcile, verifyLocation, open, portrait, verify, judge, reference, exclude };
};
/**
 * Media resolution, verification, appearance judgments, reference choices and local exclusions.
 *
 * @category models
 * @since 0.0.0
 */
export type MediaService = ReturnType<typeof makeMedia>;
