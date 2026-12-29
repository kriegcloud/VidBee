"""Publish a completed browser download inside its configured party folder."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import stat
import subprocess
import sys
import tempfile
import uuid
from urllib.parse import urlsplit


IMAGES = {".jpg", ".jpeg", ".webp", ".png", ".heic", ".heif", ".tif", ".tiff", ".avif"}
MEDIA = IMAGES | {".gif", ".mp4", ".mov", ".m4v"}


def browser_source(value):
    """Reject external hosts and signed or unexpected parameters before storing a URL."""
    url = urlsplit(value)
    if (len(value) > 2048 or not value.isprintable() or any(ch.isspace() for ch in value)
            or url.scheme != "https" or url.netloc not in {"onlyfans.com", "fansly.com", "www.fansly.com"}
            or not re.fullmatch(r"/[A-Za-z0-9_./-]+", url.path)):
        raise ValueError("Unexpected source page")
    if url.query or url.fragment:
        if url.netloc != "onlyfans.com":
            raise ValueError("Unexpected source parameters")
        if re.fullmatch("/my/chats/chat/[0-9]+", url.path):
            if url.fragment or not re.fullmatch("firstId=[0-9]+", url.query):
                raise ValueError("Unexpected chat parameters")
        elif re.fullmatch("/my/collections/user-lists/purchased/posts/[0-9]+", url.path):
            if (url.query not in {"", "postType=photos", "postType=videos", "entityType=messages", "entityType=posts"}
                    or not re.fullmatch("media=[0-9]+", url.fragment)):
                raise ValueError("Unexpected purchase parameters")
        else:
            raise ValueError("Unexpected source parameters")
    return value


def source_page(value):
    """Whitelist stable post URLs. CDN addresses must never become additional sources."""
    if not isinstance(value, str):
        raise ValueError("Expected a source page")
    if re.fullmatch(r"https://(?:www\.)?(?:"
                    r"instagram\.com/(?:reel|tv|p)/[\w-]+/?|"
                    r"instagram\.com/stories/(?:highlights/[0-9]+|[\w.]+)/[0-9]+/|"
                    r"tiktok\.com/@[\w.-]+/(?:photo|video)/[0-9]+|"
                    r"x\.com/(?:i/web|[\w]+)/status/[0-9]+|"
                    r"threads\.(?:net|com)/@[\w.-]+/post/[\w-]+/?|"
                    r"facebook\.com/(?:reel/|photo/\?fbid=|watch/\?v=)[0-9]+|"
                    r"vk\.com/(?:photo|clip|video|wall)-?[0-9]+_[0-9]+/?|"
                    r"pinterest\.com/pin/[0-9]+/?|"
                    r"reddit\.com/(?:r/[\w-]+/)?comments/[a-zA-Z0-9]+(?:/[\w-]+)?/?|"
                    r"linkedin\.com/(?:feed/update/urn:li:activity:[0-9]+|in/[\w-]+/overlay/(?:photo|background-image))/?|"
                    r"snapchat\.com/@[\w.-]+/(?:stories\?vidbee_snap=[\w-]+|spotlight/[\w-]+)|"
                    r"vsco\.co/[\w.-]+/(?:media|video)/[\w-]+)", value, re.ASCII):
        return value
    return browser_source(value)


def stamp(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode):
        raise ValueError("Expected a regular file")
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def digest(path):
    before = stamp(path)
    with path.open("rb") as stream:
        checksum = hashlib.sha256()
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            checksum.update(block)
        value = checksum.hexdigest()
    if stamp(path) != before:
        raise ValueError("File changed while comparing")
    return value


def read_tags(tool, path):
    raw = subprocess.check_output(
        [tool, "-config", "", "-j", "-XMP-dc:Source", "-XMP-dc:Relation", "-EXIF:UserComment", str(path)],
        stderr=subprocess.DEVNULL, timeout=30)
    return json.loads(raw)[0]


def embed(path, source, expected, prepare):
    """Prepare and verify a sibling copy before replacing an image. Keep existing fields."""
    if path.suffix.lower() not in IMAGES or path.lstat().st_nlink != 1:
        return
    tool = os.getenv("VIDBEE_EXIFTOOL") or shutil.which("exiftool") or "/usr/bin/vendor_perl/exiftool"
    before = stamp(path)
    tags = read_tags(tool, path)
    changes = []
    if not tags.get("UserComment"):
        changes.append("-EXIF:UserComment=" + source)
    relations = tags.get("Relation", [])
    if not tags.get("Source"):
        changes.append("-XMP-dc:Source=" + source)
    elif tags["Source"] != source and source not in (relations if isinstance(relations, list) else [relations]):
        changes.append("-XMP-dc:Relation+=" + source)
    if not changes:
        return
    with tempfile.TemporaryDirectory(dir=path.parent, prefix=".vidbee-tags-") as folder:
        copy = Path(folder) / path.name
        shutil.copy2(path, copy)
        if digest(copy) != expected:
            raise ValueError("File changed before tagging")
        subprocess.run([tool, "-config", "", "-P", "-overwrite_original", *changes, str(copy)],
                       check=True, capture_output=True, timeout=60)
        result = read_tags(tool, copy)
        linked = result.get("Relation", [])
        if (result.get("UserComment") != (tags.get("UserComment") or source)
                or result.get("Source") != (tags.get("Source") or source)
                or (result.get("Source") != source and source not in (linked if isinstance(linked, list) else [linked]))):
            raise ValueError("Source metadata did not verify")
        if stamp(path) != before:
            raise ValueError("File changed during tagging")
        tagged = digest(copy)
        prepare(tagged, copy.stat().st_size)
        if stamp(path) != before:
            raise ValueError("Original changed before metadata publication")
        os.replace(copy, path)
        return tagged


def candidates(root, size, excluded=()):
    for folder, dirs, names in os.walk(root):
        dirs[:] = sorted(name for name in dirs if not name.startswith(".") and Path(folder, name) not in excluded)
        for name in sorted(names):
            path = Path(folder, name)
            if name.startswith(".") or path.suffix.lower() not in MEDIA:
                continue
            try:
                info = path.lstat()
            except OSError:
                continue
            if stat.S_ISREG(info.st_mode) and info.st_size == size:
                yield path


def receipts(database):
    db = sqlite3.connect(database, timeout=120)
    db.execute("CREATE TABLE IF NOT EXISTS originals (root TEXT, origin TEXT, path TEXT, tagged TEXT, PRIMARY KEY(root,origin))")
    db.execute("CREATE TABLE IF NOT EXISTS sources (path TEXT, source TEXT, tagged TEXT, PRIMARY KEY(path,source))")
    db.execute("""CREATE TABLE IF NOT EXISTS edits (
        path TEXT, before TEXT, after TEXT, size INTEGER, source TEXT,
        PRIMARY KEY(path,before,after))""")
    db.execute("CREATE INDEX IF NOT EXISTS edits_before ON edits(before)")
    db.execute("""CREATE TABLE IF NOT EXISTS gallery_members (
        root TEXT,source TEXT,member TEXT,path TEXT,PRIMARY KEY(root,source,member))""")
    db.execute("CREATE TABLE IF NOT EXISTS preserved (path TEXT, sha TEXT, PRIMARY KEY(path,sha))")
    db.execute("""CREATE TABLE IF NOT EXISTS profile_members (
        root TEXT, source TEXT, member TEXT, path TEXT, tagged TEXT,
        PRIMARY KEY(root,source,member))""")
    db.execute("CREATE INDEX IF NOT EXISTS sources_page ON sources(source)")
    return db


def same(path, root, expected):
    try:
        return path.is_relative_to(root) and path.resolve(strict=True) == path and digest(path) == expected
    except (OSError, ValueError, RuntimeError):
        return False


def locate(db, root, original, size, excluded=()):
    # Receipts are hints only. Even after a folder move, accept only a verified
    # digest in the configured root. A prepared edit may never have been applied.
    rows = db.execute("""
        WITH RECURSIVE versions(sha) AS (
            SELECT ? UNION SELECT after FROM edits JOIN versions ON before=sha
            UNION SELECT tagged FROM originals JOIN versions ON origin=sha
        )
        SELECT path,after,size FROM edits WHERE after IN versions
        UNION ALL SELECT path,tagged,NULL FROM originals WHERE origin IN versions
    """, (original,)).fetchall()
    for path, sha, _ in rows:
        if not any(Path(path).is_relative_to(d) for d in excluded) and same(Path(path), root, sha):
            return Path(path), sha
    sizes = {size: {original}}
    for _, sha, length in rows:
        if length is not None:
            sizes.setdefault(length, set()).add(sha)
    for length, hashes in sizes.items():
        for path in candidates(root, length, excluded):
            try:
                if path.resolve(strict=True) != path:
                    continue
                actual = digest(path)
                if actual in hashes:
                    return path, actual
            except (ValueError, OSError, RuntimeError):
                continue
    return None, original


def backup(db, path, expected):
    """Keep one verified, private pre-edit copy per digest, outside the collection."""
    store = Path(db.execute("PRAGMA database_list").fetchone()[2]).parent / "party-original-backups"
    store.mkdir(mode=0o700, exist_ok=True)
    if store.is_symlink():
        raise ValueError("Unexpected recovery directory")
    saved = store / expected
    if not saved.exists():
        with tempfile.TemporaryDirectory(dir=store) as folder:
            scratch = Path(folder) / "original"
            with path.open("rb") as src, scratch.open("xb") as dst:
                shutil.copyfileobj(src, dst)
                dst.flush()
                os.fsync(dst.fileno())
            scratch.chmod(0o600)
            if digest(scratch) != expected:
                raise ValueError("Backup does not match the original")
            os.replace(scratch, saved)
    elif digest(saved) != expected:
        raise ValueError("Recovery copy has changed")


def annotate(db, root, path, original, expected, source, preserve, check=None, audit=None):
    def prepare(tagged, size):
        # Persist the transition before replacing the image. Recovery only uses
        # it when the actual bytes match, including after a process interruption.
        if preserve:
            backup(db, path, expected)
        db.execute("INSERT OR IGNORE INTO edits VALUES(?,?,?,?,?)",
                   (str(path), expected, tagged, size, source))
        if preserve:
            db.execute("INSERT OR IGNORE INTO preserved VALUES(?,?)", (str(path), tagged))
        if audit:
            audit(tagged)
        db.commit()
        db.execute("BEGIN IMMEDIATE")
        if check:
            check(force=True)

    if preserve:
        db.execute("INSERT OR IGNORE INTO preserved VALUES(?,?)", (str(path), expected))
    changed = None
    try:
        changed = embed(path, source, expected, prepare)
    except (OSError, ValueError, subprocess.SubprocessError):
        print("Could not embed verified source metadata", file=sys.stderr)
    final = changed or expected
    if digest(path) != final:
        raise ValueError("File changed during publication")
    db.execute("UPDATE originals SET tagged=? WHERE root=? AND path=? AND tagged=?",
               (final, str(root), str(path), expected))
    db.execute("INSERT OR REPLACE INTO originals VALUES(?,?,?,?)", (str(root), original, str(path), final))
    db.execute("UPDATE profile_members SET tagged=? WHERE path=? AND tagged=?", (final, str(path), expected))
    db.execute("UPDATE sources SET tagged=? WHERE path=? AND tagged=?", (final, str(path), expected))
    db.execute("INSERT OR REPLACE INTO sources VALUES(?,?,?)", (str(path), source, final))
    return final


def remap(root, images, database):
    """Refresh only a verified library occurrence that the current map identifies."""
    changed = False
    configured = root
    root = root.resolve(strict=True)
    db = receipts(database)
    current = {}
    try:
        for image in images:
            path = Path(image["path"])
            if path.is_relative_to(configured):
                path = root / path.relative_to(configured)
            source, original = browser_source(image["source"]), image["sha"]
            expected = current.get((path, original), original)
            if path.suffix.lower() not in IMAGES:
                continue
            with db:
                db.execute("BEGIN IMMEDIATE")
                if not same(path, root, expected):
                    # The library can still hold the pre-tag hash until the next scan.
                    chain = db.execute("""WITH RECURSIVE versions(sha) AS (
                        SELECT ? UNION SELECT after FROM edits JOIN versions ON before=sha WHERE path=?)
                        SELECT sha FROM versions WHERE sha<>?""", (expected, str(path), expected))
                    expected = next((sha for (sha,) in chain if same(path, root, sha)), None)
                    if expected is None:
                        continue
                final = annotate(db, root, path, original, expected, source, True)
                current[path, original] = final
                changed = changed or final != expected
    finally:
        db.close()
    return changed


def link_member(db, root, source, member, path, tagged):
    """Save the receipt of a browser download. The IDs of gallery files have a table of their own."""
    if re.fullmatch("[0-9]+", member):
        db.execute("INSERT OR REPLACE INTO profile_members VALUES(?,?,?,?,?)",
                   (str(root), source, member, str(path), tagged))


def stage_copy(root, path, stage, expected):
    """Copy a verified original into the private folder of a party update, which takes files only from there.

    Keep its place below the folder of the update, so that a retry recognizes a file that it placed before.
    """
    if (stage.parts[-4:-2] != (".vidbee", "party-update") or not stage.is_relative_to(root)
            or stage.resolve(strict=True) != stage):
        raise ValueError("Unexpected private folder")
    folder = stage.parents[3]
    copy = stage / (path.relative_to(folder) if path.is_relative_to(folder) else path.name)
    copy.parent.mkdir(parents=True, exist_ok=True)
    with path.open("rb") as source, copy.open("xb") as target:
        shutil.copyfileobj(source, target)
    if digest(copy) != expected:
        copy.unlink()
        raise ValueError("Original changed before it was copied")
    return copy


def verified_member(root, source, member, database, single, excluded=(), stage=None):
    """Read a committed receipt only. A page alone cannot identify siblings in a gallery."""
    root = root.resolve(strict=True)
    source = browser_source(source)
    excluded = tuple(Path(d).resolve() for d in excluded)
    if not re.fullmatch("[0-9]+", member) or not Path(database).is_file():
        return None
    db = sqlite3.connect(Path(database).resolve().as_uri() + "?mode=ro", uri=True, timeout=2)
    try:
        exact = None
        if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='profile_members'").fetchone():
            exact = db.execute("SELECT path,tagged FROM profile_members WHERE root=? AND source=? AND member=?",
                               (str(root), source, member)).fetchone()
            if not exact and db.execute("SELECT 1 FROM profile_members WHERE root=? AND source=? LIMIT 1",
                                        (str(root), source)).fetchone():
                return None
        if exact:
            name, expected = exact
        else:
            # Older browser downloads stored the page and digest but no member id.
            if not single:
                return None
            rows = db.execute("SELECT path,tagged FROM sources WHERE source=? LIMIT 2", (source,)).fetchall()
            if len(rows) != 1:
                return None
            name, expected = rows[0]
        path = Path(name)
        if (path.suffix.lower() not in MEDIA or any(path.is_relative_to(d) for d in excluded)
                or not path.is_relative_to(root) or path.resolve(strict=True) != path):
            return None
        before = stamp(path)
        if not before[2] or before[0] != root.stat().st_dev or not same(path, root, expected):
            return None
        if not exact:
            if path.suffix.lower() not in IMAGES:
                return None
            tool = os.getenv("VIDBEE_EXIFTOOL") or shutil.which("exiftool") or "/usr/bin/vendor_perl/exiftool"
            tags = read_tags(tool, path)
            relations = tags.get("Relation", [])
            if tags.get("Source") != source and source not in (relations if isinstance(relations, list) else [relations]):
                return None
        if stamp(path) != before or path.resolve(strict=True) != path:
            return None
        if stage:
            path = stage_copy(root, path, stage, expected)
        return {"path": str(path), "size": before[2]}
    except (OSError, ValueError, RuntimeError, sqlite3.Error, subprocess.SubprocessError):
        return None
    finally:
        db.close()


def publish_result(root, target, source, database, excluded=(), member=None):
    result = publish_staged(root, target, Path(str(target) + ".part"), browser_source(source), database, excluded, member=member)
    return {"path": result["path"], "reused": result["reused"]}


def publish_staged(root, target, part, source, database, excluded=(), *, tag_new_media=None, member=None):
    """Publish privately staged media after the caller validates the provider page."""
    relative = target.relative_to(root)
    staged = part.relative_to(root)
    root = root.resolve(strict=True)
    target = root / relative
    excluded = tuple(Path(d).resolve() for d in excluded)
    if any(target.is_relative_to(d) for d in excluded):
        raise ValueError("Destination belongs to another folder")
    part = root / staged
    if (not relative.parts or ".." in relative.parts or ".." in staged.parts
            or target.parent.resolve() != target.parent or target == part):
        raise ValueError("Unsafe publication path")
    if part.resolve(strict=True) != part or not part.is_relative_to(root):
        raise ValueError("Download outside the party folder")
    before = stamp(part)
    if not before[2] or part.lstat().st_nlink != 1:
        raise ValueError("Expected a non-empty private download")
    original = digest(part)
    db = receipts(database)
    try:
        db.execute("BEGIN IMMEDIATE")
        match, expected = locate(db, root, original, before[2], excluded)
        if match == part:
            raise ValueError("A private download cannot be its own original")
        if stamp(part) != before:
            raise ValueError("Incoming file changed")
        path = match or target
        previous = expected
        if match is None:
            path.parent.mkdir(parents=True, exist_ok=True)
            if path.parent.resolve(strict=True) != path.parent:
                raise ValueError("Unsafe target directory")
            if os.path.lexists(path):
                path = target.with_name(target.stem + "-" + uuid.uuid4().hex + target.suffix)
            if source and tag_new_media and path.suffix.lower() in {".mp4", ".mov", ".m4v", ".gif"}:
                # Only a private, new download can be remuxed. Keep the
                # incoming bytes until the temporary copy verifies.
                with tempfile.TemporaryDirectory(dir=part.parent, prefix=".vidbee-tag-") as folder:
                    copy = Path(folder) / path.name
                    shutil.copy2(part, copy)
                    if digest(copy) != original:
                        raise ValueError("Changed staged download")
                    if tag_new_media(str(copy), source):
                        expected = digest(copy)
                        if stamp(part) != before:
                            raise ValueError("Incoming file changed during tagging")
                        os.replace(copy, part)
                        db.execute("INSERT OR IGNORE INTO edits VALUES(?,?,?,?,?)",
                                   (str(path), original, expected, part.stat().st_size, source))
            # Reserve a fresh name so a pre-existing original is never overwritten.
            path.touch(exist_ok=False)
            try:
                os.replace(part, path)
            except OSError:
                if stamp(path)[2] == 0:
                    path.unlink()
                raise
        if digest(path) != expected:
            raise ValueError("Original changed before publication")
        if source:
            tagged = annotate(db, root, path, original, expected, source, match is not None)
            if member:
                link_member(db, root, source, member, path, tagged)
        verified = stamp(path)
        db.commit()
        if match is not None:
            if stamp(part) != before or stamp(path) != verified:
                raise ValueError("Files changed before reuse")
            part.unlink()
        return {"path": str(path), "reused": match is not None, "previous": previous}
    finally:
        db.close()


def optional_source(value, check=source_page):
    """A page that cannot be stored safely is left out, as a gallery download does."""
    try:
        return check(value)
    except ValueError:
        return None


def inside(configured, root, value):
    """Resolve a name below the configured folder, which can be a symbolic link."""
    path = Path(value)
    return root / path.relative_to(configured) if path.is_relative_to(configured) else path


def tag_private(path, source):
    """Tag a private image that nothing else knows yet. Its former bytes stay the identity of the download."""
    source = optional_source(source)
    if source:
        try:
            embed(path, source, digest(path), lambda *_: None)
        except (OSError, ValueError, subprocess.SubprocessError):
            print("Could not embed verified source metadata", file=sys.stderr)


def find_staged(root, files, database, excluded=()):
    """Find a verified original for each privately staged file. This changes no media file."""
    root = root.resolve(strict=True)
    excluded = tuple(Path(d).resolve() for d in excluded)
    db = receipts(database)
    try:
        found = []
        for file in files:
            match = sha = None
            for known in (file.get("origin"), file):
                if known and match is None:
                    match, sha = locate(db, root, known["sha"], known["size"], excluded)
            found.append({"path": str(match), "sha": sha} if match else None)
        return found
    finally:
        db.close()


def verified_embedding(path, source):
    """Tell how a reused file names its source now. Add no file beside it."""
    location = Path(__file__).resolve().parents[1] / "gallery-dl-extractors" / "source_metadata.py"
    spec = importlib.util.spec_from_file_location("vidbee_source_metadata", location)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    try:
        return module.verify_source(str(path), source, create_sidecar=False)
    except (OSError, subprocess.SubprocessError, ValueError, IndexError):
        return "failed"


def settle_staged(root, files, database, excluded=()):
    """Link sources to files that were reused, or placed from a private stage under a free name."""
    configured, root = root, root.resolve(strict=True)
    excluded = tuple(Path(d).resolve() for d in excluded)
    settled = []
    db = receipts(database)
    try:
        for file in files:
            path = inside(configured, root, file["path"])
            source = optional_source(file.get("source"))
            origin = file.get("origin") or file
            sha = file["sha"]
            if any(path.is_relative_to(d) for d in excluded):
                raise ValueError("The file belongs to another folder")
            with db:
                db.execute("BEGIN IMMEDIATE")
                if not same(path, root, sha):
                    raise ValueError("File changed before its source was linked")
                if file["reused"]:
                    if source:
                        sha = annotate(db, root, path, origin["sha"], sha, source, True)
                else:
                    if origin["sha"] != sha:
                        db.execute("INSERT OR IGNORE INTO edits VALUES(?,?,?,?,?)",
                                   (str(path), origin["sha"], sha, path.stat().st_size, source))
                    if source:
                        db.execute("INSERT OR REPLACE INTO originals VALUES(?,?,?,?)",
                                   (str(root), origin["sha"], str(path), sha))
                        db.execute("INSERT OR REPLACE INTO sources VALUES(?,?,?)", (str(path), source, sha))
                if source and file.get("member"):
                    db.execute("INSERT OR REPLACE INTO gallery_members VALUES(?,?,?,?)",
                               (str(root), source, file["member"], str(path)))
                if source and file.get("browser") and optional_source(source, browser_source):
                    link_member(db, root, source, file["browser"], path, sha)
            result = {"sha": sha, "size": path.stat().st_size}
            if file["reused"] and source:
                result["embedding"] = verified_embedding(path, source)
            settled.append(result)
        return settled
    finally:
        db.close()


def staged(request):
    if request["action"] == "tag":
        return tag_private(Path(request["path"]), request["source"])
    run = {"find": find_staged, "settle": settle_staged}[request["action"]]
    return run(Path(request["root"]), request["files"], request["database"], request["excluded"])


def publish(root, target, source, database):
    return Path(publish_result(root, target, source, database)["path"])


if __name__ == "__main__":
    if sys.argv[1] == "--lookup":
        directory, page, member, index, single, *excluded = sys.argv[2:]
        print(json.dumps(verified_member(Path(directory), page, member, index, single == "single", excluded)))
    elif sys.argv[1] == "--stage-member":
        directory, page, member, index, stage, *excluded = sys.argv[2:]
        print(json.dumps(verified_member(Path(directory), page, member, index, False, excluded, Path(stage))))
    elif sys.argv[1] == "--publish-member":
        directory, output, page, member, index, *excluded = sys.argv[2:]
        print(json.dumps(publish_result(Path(directory), Path(output), page, index, excluded, member)))
    elif sys.argv[1] == "--remap":
        print("changed" if remap(Path(sys.argv[2]), json.load(sys.stdin.buffer), sys.argv[3]) else "unchanged")
    elif sys.argv[1] == "--staged":
        print(json.dumps(staged(json.load(sys.stdin.buffer))))
    else:
        directory, output, page, index, *excluded = sys.argv[1:]
        print(json.dumps(publish_result(Path(directory), Path(output), page, index, excluded)))
