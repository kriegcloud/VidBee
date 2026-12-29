"""Preview party source matches from a completed inventory and trusted desktop observations.

Input is scoped by the desktop to one party. Only verified acquisition hashes can
authorize a write. Embedded URLs and mapped pages alone are review hints.
"""
import argparse
from collections import defaultdict
import hashlib
import importlib.util
import json
import os
import shutil
import tempfile
from pathlib import Path
import re
import sqlite3
import sys


def sibling(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


inventory = sibling("inventory")
originals = sibling("originals")


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


source_page = originals.source_page


def historical(database, root):
    """Cross-check saved social manifest entries with hashed files and stable post tags.

    Never follow paths from the old manifest. A live WAL or an ambiguous match
    means review, not a write to the collection.
    """
    with inventory.Inventory(database) as inv:
        inv.db.execute("BEGIN")
        record = next((r for r in inv.roots() if r["path"] == str(root)), None)
        if not record or record["last_scan"]["state"] != "complete":
            raise ValueError("A complete folder scan is required")
        guard = inventory.Guard(root, record["mount"], record["device_id"])
        try:
            manifest = guard.root / ".vidbee" / "social-media.sqlite"
            if not manifest.exists():
                return {"matches": [], "review": [], "state": "absent"}
            if manifest.resolve() != manifest or not manifest.is_file():
                raise ValueError("Manifest outside the collection")
            wal = Path(str(manifest) + "-wal")
            if wal.is_symlink() or (wal.exists() and wal.stat().st_size):
                return {"matches": [], "review": [], "state": "busy"}
            before = originals.stamp(manifest)
            found, review = [], []
            db = sqlite3.connect(manifest.as_uri() + "?mode=ro&immutable=1", uri=True)
            try:
                db.execute("PRAGMA trusted_schema=OFF")
                if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='assets'").fetchone():
                    raise ValueError("Missing asset table")
                for key, path, sha, size in db.execute(
                        "SELECT id,path,sha256,size FROM assets WHERE quality='highest-v1' ORDER BY id"):
                    guard.check()
                    match = re.fullmatch(r"(tiktok|twitter):([0-9]+):[a-zA-Z0-9_-]+:(image|video)", str(key))
                    if not match or not re.fullmatch("[a-f0-9]{64}", str(sha)):
                        review.append({"reason": "unsupported"})
                        continue
                    site, post, kind = match.groups()
                    if site == "twitter":
                        pattern = rf"https://x\.com/(?:i/web|[a-zA-Z0-9_]+)/status/{post}"
                    else:
                        category = "photo" if kind == "image" else "video"
                        pattern = rf"https://www\.tiktok\.com/@[a-zA-Z0-9_.-]+/{category}/{post}"
                    candidates = []
                    for item in inv.files(record["id"], sha):
                        if item["kind"] != kind or item["size"] != size or not size:
                            continue
                        pages = {s["url"] for s in item["sources"] if re.fullmatch(pattern, s["url"])}
                        if len(pages) == 1:
                            candidates.append((item["path"], pages.pop()))
                    # Retain an existing, verified placement. An old path is never
                    # sufficient to choose among several displaced matches.
                    current = [c for c in candidates if c[0] == path]
                    selected = current or candidates
                    if len(selected) != 1:
                        review.append({"id": key, "reason": "ambiguous" if selected else "unverified"})
                        continue
                    actual, page = selected[0]
                    found.append({"id": key, "source": page, "sha": sha, "path": actual,
                                  "relocated": actual != path})
            finally:
                db.close()
            guard.check(force=True)
            if originals.stamp(manifest) != before or (wal.exists() and wal.stat().st_size):
                raise ValueError("Manifest changed during preview")
            return {"matches": found, "review": review, "state": "complete"}
        finally:
            guard.close()


def aliases(database, root):
    edges = defaultdict(set)
    linked = set()
    if database is None or not Path(database).exists():
        return edges, linked
    db = sqlite3.connect(Path(database).resolve().as_uri() + "?mode=ro", uri=True)
    try:
        for path, source, tagged in db.execute("SELECT path,source,tagged FROM sources"):
            if Path(path).is_relative_to(root):
                linked.add((path, tagged, source))
        for before, after in db.execute("SELECT origin,tagged FROM originals WHERE root=?", (str(root),)):
            edges[before].add(after)
        if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='edits'").fetchone():
            for path, before, after in db.execute("SELECT path,before,after FROM edits"):
                if Path(path).is_relative_to(root):
                    edges[before].add(after)
    finally:
        db.close()
    return edges, linked


def versions(edges, digest):
    seen = set()
    todo = [digest]
    while todo:
        sha = todo.pop()
        if sha not in seen:
            seen.add(sha)
            todo.extend(edges.get(sha, ()))
    return seen


def preview(database, root, observations, receipts=None):
    """Match every source to a canonical occurrence. Keep exact siblings for review."""
    with inventory.Inventory(database) as inv:
        inv.db.execute("BEGIN")
        record = next((r for r in inv.roots() if r["path"] == str(root)), None)
        if not record or record["last_scan"]["state"] != "complete":
            raise ValueError("A complete folder scan is required")
        files = list(inv.files(record["id"]))
    by_hash, by_page = defaultdict(list), defaultdict(set)
    for item in files:
        if item["size"] and item["sha256"]:
            by_hash[item["sha256"]].append(item)
        for tag in item["sources"]:
            by_page[tag["url"]].add(item["relative_path"])
    edges, linked = aliases(receipts, root)
    established = {(path, sha) for path, sha, _ in linked}
    actions, review, unresolved = [], [], []
    source_sets = defaultdict(set)
    for observation in observations:
        page = source_page(observation["source"])
        identity = observation["id"]
        sha = observation.get("sha")
        if sha is not None and not re.fullmatch("[0-9a-f]{64}", sha):
            raise ValueError("Invalid acquisition digest")
        matches = [f for digest in sorted(versions(edges, sha)) for f in by_hash.get(digest, ())] if sha else []
        if not matches:
            hints = sorted(by_page.get(page, ()))
            if hints:
                review.append({"id": identity, "paths": hints})
            else:
                unresolved.append(identity)
            continue
        preferred = observation.get("path")
        # Tagging changes the bytes. Keep the established occurrence even if an
        # untouched sibling still matches the incoming digest exactly.
        item = min(matches, key=lambda f: (
            f["path"] != preferred,
            (f["path"], f["sha256"], page) not in linked,
            (f["path"], f["sha256"]) not in established, f["sha256"] != sha, f["relative_path"]))
        name = item["relative_path"]
        source_sets[name].add(page)
        tags = {s["tag"] for s in item["sources"] if s["url"] == page}
        supported = Path(name).suffix.lower() in originals.IMAGES
        actions.append({"id": identity, "path": name, "sha": item["sha256"], "source": page,
                        "evidence": "exact" if sha == item["sha256"] else "tagged",
                        "checkMetadata": supported and not ({"XMP-dc:Source", "EXIF:UserComment"} <= tags
                                                             or "XMP-dc:Relation" in tags)})
    duplicates = [{"sha": sha, "paths": [f["relative_path"] for f in group]}
                  for sha, group in by_hash.items() if len(group) > 1]
    report = {"root": record["path"], "scan": record["last_scan"]["id"],
              "mount": record["mount"], "device": record["device_id"],
              "files": len(files), "bytes": sum(f["size"] for f in files),
              "unlinkedFiles": len(files) - len(source_sets),
              "withSourceHint": sum(bool(f["sources"]) for f in files),
              "multiSourceFiles": sum(len(pages) > 1 for pages in source_sets.values()),
              "matches": actions, "duplicates": duplicates, "review": review, "unresolved": unresolved}
    return {**report, "token": fingerprint(report)}


def apply(database, root, observations, receipts, token):
    """Recompute the plan from the desktop's observations and recheck each file before use."""
    plan = preview(database, root, observations, receipts)
    if token != plan["token"]:
        raise ValueError("The preview has changed. Scan and review again")
    guard = inventory.Guard(root, plan["mount"], plan["device"])
    results = []
    try:
        index = inventory.outside_media(receipts, guard)
        paths = defaultdict(list)
        for action in plan["matches"]:
            paths[action["path"]].append(action)
        # Fail before the first write on a stale selection. Recheck again inside each transaction.
        for name, group in paths.items():
            guard.check()
            if not originals.same(guard.root / name, guard.root, group[0]["sha"]):
                raise ValueError("A matched file changed. Scan and review again")
        db = originals.receipts(index)
        try:
            db.execute("""CREATE TABLE IF NOT EXISTS repair_audit (
                token TEXT, observation TEXT, path TEXT, source TEXT, before TEXT, after TEXT,
                outcome TEXT, applied TEXT DEFAULT CURRENT_TIMESTAMP)""")
            for name, group in paths.items():
                path = guard.root / name
                expected = group[0]["sha"]
                for action in group:
                    guard.check()
                    with db:
                        db.execute("BEGIN IMMEDIATE")
                        if not originals.same(path, guard.root, expected):
                            raise ValueError("A matched file changed during repair")
                        # A crash between committing intent and replacing the file
                        # leaves the original digest on disk. Retire that unused
                        # attempt before recording the retry of the same preview.
                        db.execute("""UPDATE repair_audit SET outcome='abandoned'
                                      WHERE token=? AND path=? AND before=? AND outcome='preparing'""",
                                   (token, str(path), expected))
                        intent = None

                        def prepare(tagged):
                            nonlocal intent
                            intent = db.execute("""INSERT INTO repair_audit
                                (token,observation,path,source,before,after,outcome)
                                VALUES(?,?,?,?,?,?,'preparing')""",
                                (token, action["id"], str(path), action["source"], expected, tagged)).lastrowid

                        final = originals.annotate(db, guard.root, path, expected, expected,
                                                   action["source"], True, guard.check, prepare)
                        outcome = "tagged" if final != expected else "linked"
                        if intent is None:
                            db.execute("""INSERT INTO repair_audit(token,observation,path,source,before,after,outcome)
                                          VALUES(?,?,?,?,?,?,?)""",
                                       (token, action["id"], str(path), action["source"], expected, final, outcome))
                        else:
                            db.execute("UPDATE repair_audit SET outcome=?,after=? WHERE rowid=?",
                                       (outcome, final, intent))
                        results.append({"id": action["id"], "path": name, "outcome": outcome})
                        expected = final
                for result in results[-len(group):]:
                    result["sha"] = expected
            guard.check(force=True)
        finally:
            db.close()
    finally:
        guard.close()
    return results


def restore(database, root, receipts, token):
    """Restore pre-edit bytes for one preview. Preserve the association history."""
    with inventory.Inventory(database) as inv:
        record = next((r for r in inv.roots() if r["path"] == str(root)), None)
    if not record or not Path(receipts).is_file():
        raise ValueError("No known recovery location")
    guard = inventory.Guard(root, record["mount"], record["device_id"])
    try:
        index = inventory.outside_media(receipts, guard)
        db = sqlite3.connect(index.as_uri() + "?mode=rw", uri=True)
        try:
            db.execute("BEGIN IMMEDIATE")
            groups = defaultdict(list)
            restoring = {}
            finished = set()
            for path, before, after, outcome in db.execute(
                    "SELECT path,before,after,outcome FROM repair_audit WHERE token=? ORDER BY rowid", (token,)):
                path = Path(path)
                if outcome in ("tagged", "preparing"):
                    groups[path].append((before, after, outcome))
                elif outcome == "restoring":
                    restoring[path] = before
                elif outcome == "restored":
                    finished.add(path)
            if not groups:
                raise ValueError("No metadata changes for this preview")
            pending = []
            for path, steps in groups.items():
                if path in finished:
                    continue
                guard.check()
                if steps[-1][2] == "preparing" and originals.same(path, guard.root, steps[-1][0]):
                    steps.pop()
                    if not steps:
                        continue
                if any(first[1] != second[0] for first, second in zip(steps, steps[1:])):
                    raise ValueError("Discontinuous repair history")
                original, final = steps[0][0], steps[-1][1]
                if not re.fullmatch("[a-f0-9]{64}", original):
                    raise ValueError("Invalid backup digest")
                backup = index.parent / "party-original-backups" / original
                if originals.same(path, guard.root, original):
                    if path in restoring:
                        pending.append((path, None, original, restoring[path]))
                    continue
                if not originals.same(path, guard.root, final) or path.lstat().st_nlink != 1:
                    raise ValueError("Image changed since repair")
                if not originals.same(backup, index.parent, original):
                    raise ValueError("Recovery bytes unavailable")
                pending.append((path, backup, original, final))
            restored = 0
            for path, backup, original, final in pending:
                guard.check(force=True)
                if backup is not None:
                    before = originals.stamp(path)
                    with tempfile.TemporaryDirectory(dir=path.parent, prefix=".vidbee-restore-") as folder:
                        copy = Path(folder) / path.name
                        shutil.copyfile(backup, copy)
                        shutil.copystat(path, copy)
                        if originals.digest(copy) != original or not originals.same(path, guard.root, final):
                            raise ValueError("Recovery verification failed")
                        db.execute("INSERT OR IGNORE INTO edits VALUES(?,?,?,?,?)",
                                   (str(path), final, original, copy.stat().st_size, ""))
                        db.execute("""INSERT INTO repair_audit(token,path,before,after,outcome)
                                      VALUES(?,?,?,?,'restoring')""", (token, str(path), final, original))
                        db.commit()
                        db.execute("BEGIN IMMEDIATE")
                        guard.check(force=True)
                        if originals.stamp(path) != before:
                            raise ValueError("File changed during recovery")
                        os.replace(copy, path)
                        restored += 1
                if originals.digest(path) != original:
                    raise ValueError("Restored image changed")
                db.execute("""INSERT INTO repair_audit(token,path,before,after,outcome)
                              VALUES(?,?,?,?,'restored')""", (token, str(path), final, original))
                # An interrupted multi-source repair may have recorded only the
                # intermediate hash. Restore all associations proved by this chain.
                for _, digest, _ in groups[path]:
                    db.execute("UPDATE originals SET tagged=? WHERE path=? AND tagged=?", (original, str(path), digest))
                    db.execute("UPDATE sources SET tagged=? WHERE path=? AND tagged=?", (original, str(path), digest))
                    db.execute("""INSERT OR REPLACE INTO sources(path,source,tagged)
                                  SELECT path,source,? FROM repair_audit WHERE token=? AND path=? AND after=?
                                  AND outcome IN ('tagged','preparing') AND source IS NOT NULL""",
                               (original, token, str(path), digest))
                db.commit()
                db.execute("BEGIN IMMEDIATE")
            return {"restored": restored}
        finally:
            db.close()
    finally:
        guard.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True)
    parser.add_argument("--root", required=True)
    parser.add_argument("--receipts")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--apply", metavar="PREVIEW_TOKEN")
    mode.add_argument("--historical", action="store_true")
    mode.add_argument("--restore", metavar="PREVIEW_TOKEN")
    args = parser.parse_args()
    if args.historical:
        print(json.dumps(historical(args.database, args.root)))
        sys.exit(0)
    if args.restore:
        if not args.receipts:
            parser.error("Recovery requires a private receipt database")
        print(json.dumps(restore(args.database, args.root, args.receipts, args.restore)))
        sys.exit(0)
    observations = json.load(sys.stdin.buffer)
    if args.apply:
        if not args.receipts:
            parser.error("Repair requires a private receipt database")
        print(json.dumps(apply(args.database, args.root, observations, args.receipts, args.apply)))
    else:
        print(json.dumps(preview(args.database, args.root, observations, args.receipts)))
