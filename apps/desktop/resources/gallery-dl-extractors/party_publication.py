"""Publish routed gallery members before gallery-dl emits its final path."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
from contextlib import closing


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


here = Path(__file__).resolve().parent
originals = load("vidbee_originals", here.parent / "party-collection" / "originals.py")
metadata = load("vidbee_source_metadata", here / "source_metadata.py")


def paths(data):
    # The pinned gallery-dl Python hook receives a PathfmtProxy. The downloader
    # and its progress hooks must see the same PathFormat after publication.
    return object.__getattribute__(data["_path"], "job").pathfmt


def stable_source(data):
    record = metadata.party.collect(data)
    page = record["page"] if record and metadata.party.stable_page(record) else metadata.page_url(data)
    site = metadata.party.site_of(data)
    if site == "linkedin" and data.get("vidbee_item_url"):
        page = data["vidbee_item_url"]
    if site == "snapchat" and data.get("user"):
        if data.get("spotlight_id"):
            page = f"https://www.snapchat.com/@{data['user']}/spotlight/{data['spotlight_id']}"
        elif data.get("vidbee_category") == "stories" and data.get("file_id"):
            page = f"https://www.snapchat.com/@{data['user']}/stories?vidbee_snap={data['file_id']}"
    if site == "pinterest" and data.get("pin_id"):
        page = f"https://www.pinterest.com/pin/{data['pin_id']}/"
    if site == "threads" and data.get("username") and data.get("shortcode"):
        page = f"https://www.threads.com/@{data['username']}/post/{data['shortcode']}"
    try:
        return originals.source_page(page)
    except ValueError:
        return None


def verified_member(options, source, member):
    """Skip a repeat transfer only for an identified member with current bytes."""
    if not source or not member or not Path(options["database"]).is_file():
        return
    root = Path(options["root"]).resolve(strict=True)
    with closing(originals.receipts(options["database"])) as db:
        row = db.execute("""SELECT g.path,s.tagged FROM gallery_members g
                          JOIN sources s ON s.path=g.path AND s.source=g.source
                          WHERE g.root=? AND g.source=? AND g.member=?""",
                         (str(root), source, member)).fetchone()
        if not row:
            return
        path = Path(row[0])
        if any(path.is_relative_to(Path(d).resolve()) for d in options["excluded"]):
            return
        if originals.same(path, root, row[1]):
            return str(path)


def prepare(data):
    if getattr(data.get("_extr"), "category", None) == "vidbee-social":
        return
    fmt = paths(data)
    options = data["_extr"].config("vidbee-publication")
    root = Path(options["root"]).resolve(strict=True)
    if Path(options["database"]).resolve().is_relative_to(root):
        raise ValueError("Receipt store inside collection")
    # A failed transfer may not have reached the file hook.
    if getattr(fmt, "vidbee_stage", None) is not None:
        if fmt.realdirectory == fmt.vidbee_stage.name + os.sep:
            fmt.realdirectory = fmt.vidbee_directory
        fmt.vidbee_stage.cleanup()
        fmt.vidbee_stage = None
    fmt.vidbee_source = stable_source(data)
    fmt.vidbee_member = metadata.party.identifier(data.get("media_id") or data.get("file_id"))
    saved = verified_member(options, fmt.vidbee_source, fmt.vidbee_member)
    if saved and fmt.extension:
        def reuse(*_):
            fmt.temppath = fmt.realpath = fmt.path = saved
            metadata.tag_asset(data, saved, existing=True)
            return True
        fmt.exists = reuse
        return
    # A name collision says nothing about content. Give this member a fresh
    # scratch file even if a previous download left a partial at the target.
    fmt.vidbee_stage = tempfile.TemporaryDirectory(dir=root, prefix=".vidbee-incoming-")
    # The ytdl downloader builds a new filename from realdirectory. Its
    # logical directory still supplies the final name for the queue.
    fmt.vidbee_directory = fmt.realdirectory
    fmt.realdirectory = fmt.vidbee_stage.name + os.sep
    fmt.temppath = str(Path(fmt.vidbee_stage.name) / "download")
    fmt.exists = lambda *_: False


def publish(data):
    if getattr(data.get("_extr"), "category", None) == "vidbee-social":
        return
    fmt = paths(data)
    options = data["_extr"].config("vidbee-publication")
    root = Path(options["root"])
    destination = Path(fmt.path)
    stage = Path(fmt.vidbee_stage.name)
    part = Path(fmt.temppath)
    if part.parent != stage or not part.is_relative_to(root.resolve(strict=True)):
        raise ValueError("Unexpected temporary file")
    target = root.resolve(strict=True) / destination.relative_to(root)
    source = fmt.vidbee_source
    result = originals.publish_staged(root.resolve(strict=True), target, part, source,
                                      options["database"], options["excluded"], tag_new_media=metadata.tag_staged)
    if source and fmt.vidbee_member:
        with closing(originals.receipts(options["database"])) as db, db:
            db.execute("INSERT OR REPLACE INTO gallery_members VALUES(?,?,?,?)",
                       (str(root.resolve()), source, fmt.vidbee_member, result["path"]))
    # Finalization must neither replace the reused file nor reset its timestamp.
    fmt.temppath = fmt.realpath = fmt.path = result["path"]
    if result["reused"]:
        data.pop("_mtime_meta", None)
        data.pop("_mtime_http", None)
    fmt.realdirectory = fmt.vidbee_directory
    fmt.vidbee_stage.cleanup()
    fmt.vidbee_stage = None
    metadata.tag_asset(data, result["path"], existing=True)


def stage_file(data, path, source):
    """Tag a file in the private folder of a party update as a published one, and note the bytes it arrived with.

    The desktop compares those bytes with the originals of the party. Nothing outside the folder is read or changed.
    """
    path = Path(path)
    try:
        source = originals.source_page(source)
    except ValueError:
        source = None
    note = {"sha": originals.digest(path), "size": path.stat().st_size, "source": source,
            "member": metadata.party.identifier(data.get("media_id") or data.get("file_id"))}
    suffix = path.suffix.lower()
    if suffix in originals.IMAGES:
        originals.tag_private(path, source)
    elif source and suffix in {".mp4", ".mov", ".m4v", ".gif"}:
        metadata.tag_staged(str(path), source)
    # A format without embedded fields gets its usual source note.
    metadata.tag_asset(data, str(path), existing=suffix[1:] in metadata.WRITABLE_EXTENSIONS)
    name = originals.hashlib.sha256(path.name.encode("utf-8")).hexdigest()
    path.with_name(".vidbee-origin-" + name).write_text(json.dumps(note), encoding="utf-8")


def stage(data):
    """gallery-dl entry point for a download of a party update, instead of prepare and publish."""
    if getattr(data.get("_extr"), "category", None) != "vidbee-social":
        stage_file(data, str(data["_path"]), stable_source(data))
