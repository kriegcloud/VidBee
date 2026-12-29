"""Publish routed gallery members before gallery-dl emits its final path."""
import importlib.util
from pathlib import Path
import tempfile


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


def prepare(data):
    if getattr(data.get("_extr"), "category", None) == "vidbee-social":
        return
    fmt = paths(data)
    options = data["_extr"].config("vidbee-publication")
    root = Path(options["root"]).resolve(strict=True)
    if Path(options["database"]).resolve().is_relative_to(root):
        raise ValueError("Receipt store inside collection")
    # A name collision says nothing about content. Give this member a fresh
    # scratch file even if a previous download left a partial at the target.
    fmt.vidbee_stage = tempfile.TemporaryDirectory(dir=root, prefix=".vidbee-incoming-")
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
        source = originals.source_page(page)
    except ValueError:
        source = None
    result = originals.publish_staged(root.resolve(strict=True), target, part, source,
                                      options["database"], options["excluded"], fresh_video=metadata.tag_file)
    # Finalization must neither replace the reused file nor reset its timestamp.
    fmt.temppath = fmt.realpath = fmt.path = result["path"]
    if result["reused"]:
        data.pop("_mtime_meta", None)
        data.pop("_mtime_http", None)
    fmt.vidbee_stage.cleanup()
    metadata.tag_asset(data, result["path"], existing=True)
