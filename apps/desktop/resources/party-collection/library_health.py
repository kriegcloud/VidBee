"""Desktop entry point for the originals panel. The main process owns all paths."""
from contextlib import closing
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import uuid


spec = importlib.util.spec_from_file_location("reconcile", Path(__file__).with_name("reconcile.py"))
reconcile = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reconcile)
inventory = reconcile.inventory
EMPTY = dict(files=0, bytes=0, linked=0, unknown=0, metadataGaps=0, multiSource=0,
             duplicateGroups=0, derivativePairs=0, review=0, rows=[])


def location(root):
    result = subprocess.run(["findmnt", "--json", "--target", str(root), "--output", "TARGET,UUID"],
                            capture_output=True, timeout=20, check=True)
    record = json.loads(result.stdout)["filesystems"][0]
    mount = Path(record["target"])
    device = record.get("uuid")
    if root.is_relative_to("/run/media") or root.is_relative_to("/media") or root.is_relative_to("/mnt"):
        if not device or mount == Path("/") or len(mount.parts) < 3:
            raise ValueError("Mount unavailable")
    return mount, device


def save(path, data):
    with tempfile.TemporaryDirectory(dir=path.parent) as directory:
        out = Path(directory) / "report"
        with out.open("x", encoding="utf-8") as stream:
            json.dump(data, stream, ensure_ascii=True)
        os.replace(out, path)


def recovery(receipts, root):
    """Reissue a restore opportunity after a window closes or a repair stops."""
    if not receipts.is_file():
        return {}
    with closing(sqlite3.connect(receipts.as_uri() + "?mode=ro", uri=True)) as db:
        if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='repair_audit'").fetchone():
            return {}
        for token, path, after, outcome in db.execute("""
                SELECT token,path,after,outcome FROM repair_audit
                WHERE outcome IN ('preparing','tagged','restoring','restored')
                ORDER BY rowid DESC"""):
            if Path(path).is_relative_to(root):
                if outcome == "restored":
                    # A previous path in the same batch may still need recovery.
                    continue
                if db.execute("SELECT 1 FROM repair_audit WHERE token=? AND path=? AND outcome='restored'",
                              (token, path)).fetchone():
                    continue
                if outcome == "preparing" and not reconcile.originals.same(Path(path), root, after):
                    continue
                return {"token": token}
    return {}


def observe(index, root, receipts):
    historical = reconcile.historical(index, root)
    rows = historical["matches"]
    known = {(item["path"], item["source"]) for item in rows}
    if receipts.exists():
        with closing(sqlite3.connect(receipts.as_uri() + "?mode=ro", uri=True)) as db:
            for path, source, sha in db.execute("SELECT path,source,tagged FROM sources ORDER BY path,source"):
                if not Path(path).is_relative_to(root) or (path, source) in known:
                    continue
                try:
                    reconcile.source_page(source)
                except ValueError:
                    continue
                rows.append(dict(path=path, source=source, sha=sha, id=reconcile.fingerprint([path, source])))
    return rows, historical["review"], historical["state"] == "busy"


def report(plan, review, derivatives, busy):
    matches = plan["matches"]
    rows = []
    for group in plan["duplicates"]:
        for other in group["paths"][1:]:
            rows.append(dict(kind="duplicate", path=group["paths"][0], other=other, source=""))
    for pair in derivatives.get("candidates", []):
        rows.append(dict(kind="derivative", path=pair["first"]["relative_paths"][0],
                         other=pair["second"]["relative_paths"][0], source=""))
    for entry in review:
        rows.append(dict(kind="review", path=entry.get("id", ""), other="", source=""))
    for entry in matches:
        rows.append(dict(kind="match", path=entry["path"], source=entry["source"], other=""))
    partial = busy or derivatives.get("state") == "partial"
    return dict(state="partial" if partial else "complete", files=plan["files"], bytes=plan["bytes"],
                linked=plan["files"] - plan["unlinkedFiles"], unknown=plan["unlinkedFiles"],
                metadataGaps=len({m["path"] for m in matches if m["checkMetadata"]}),
                multiSource=plan["multiSourceFiles"], duplicateGroups=len(plan["duplicates"]),
                derivativePairs=len(derivatives.get("candidates", [])), review=len(review),
                rows=rows)


def run(root, data, action, token=None):
    root = inventory.plain_path(root, "Root")
    data = inventory.plain_path(data, "Desktop storage")
    if data.is_relative_to(root):
        raise ValueError("Desktop storage inside the collection")
    identity = reconcile.fingerprint(str(root))
    folder = data / "party-inventory" / identity
    index = folder / "files.sqlite"
    receipts = data / "party-originals.sqlite"
    summary = folder / "summary.json"
    pairs = folder / "pairs.json"
    if folder.resolve() != folder:
        raise ValueError("Unexpected storage location")
    if action == "status" and not summary.exists():
        return dict(EMPTY, state="unscanned")
    if index.exists():
        with inventory.Inventory(index) as inv:
            record = next((item for item in inv.roots() if item["path"] == str(root)), None)
    else:
        record = None
    if record:
        mount, device = record["mount"], record["device_id"]
    elif action == "scan":
        mount, device = location(root)
    else:
        return dict(EMPTY, state="unscanned")
    guard = inventory.Guard(root, mount, device)
    try:
        inventory.outside_media(receipts, guard)
        if action == "status":
            return {**json.loads(summary.read_text()), **recovery(receipts, root)}
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        with inventory.scanner_lock(folder / "operation"):
            result = {}
            if action in ("scan", "repair", "restore"):
                if action == "repair":
                    observations, _, busy = observe(index, root, receipts)
                    if busy:
                        raise ValueError("Manifest is busy")
                    applied = reconcile.apply(index, root, observations, receipts, token)
                    result["repaired"] = len({r["path"] for r in applied if r["outcome"] == "tagged"})
                    if result["repaired"]:
                        result["token"] = token
                elif action == "restore":
                    result.update(reconcile.restore(index, root, receipts, token))
                counts = inventory.scan(root, index, mount, device)
                if counts["state"] != "complete":
                    partial = dict(EMPTY, state="partial", files=counts["files"], unknown=counts["files"])
                    save(summary, partial)
                    return {**partial, **result}
            observations, review, busy = observe(index, root, receipts)
            plan = reconcile.preview(index, root, observations, receipts)
            if action == "derivatives":
                engine = reconcile.sibling("derivatives")
                found = engine.find(index, root, folder / "visual.sqlite")
                save(pairs, found)
            else:
                found = json.loads(pairs.read_text()) if pairs.exists() else {}
                if found.get("inventory_scan", {}).get("id") != plan["scan"]:
                    found = {}
            complete = report(plan, review, found, busy)
            if action == "preview" and not busy and plan["matches"]:
                result["token"] = plan["token"]
            if action == "export":
                path = folder / ("originals-" + uuid.uuid4().hex + ".json")
                save(path, dict(report=complete, inventory=inventory.report(index), matches=plan["matches"],
                                review=review, derivatives=found))
                result["exported"] = str(path)
            # Keep each category visible when a collection has thousands of matches.
            visible = []
            for kind in ("duplicate", "derivative", "review", "match"):
                visible.extend([row for row in complete["rows"] if row["kind"] == kind][:50])
            limited = {**complete, "rows": visible, "truncated": len(visible) < len(complete["rows"])}
            guard.check(force=True)
            save(summary, limited)
            if action == "preview":
                # The window paginates these rows. Never authorize editing a
                # source omitted from the confirmation by the status row cap.
                rows = [row for row in complete["rows"] if row["kind"] == "match"]
                return {**complete, "rows": rows, **result}
            return {**limited, **result}
    finally:
        guard.close()


if __name__ == "__main__":
    os.umask(0o077)
    request = json.load(sys.stdin.buffer)
    try:
        print(json.dumps(run(Path(request["root"]), Path(request["data"]), request["action"], request.get("token"))))
    except (OSError, ValueError, sqlite3.DatabaseError, inventory.Refused, inventory.Disconnected,
            subprocess.SubprocessError):
        print(json.dumps(dict(EMPTY, state="unavailable")))
