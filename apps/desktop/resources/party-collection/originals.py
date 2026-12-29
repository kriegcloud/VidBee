"""Publish a completed browser download inside its configured party folder."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import stat
import subprocess
import sys
import tempfile
import uuid


IMAGES = {".jpg", ".jpeg", ".webp", ".png", ".heic", ".heif", ".tif", ".tiff", ".avif"}
MEDIA = IMAGES | {".gif", ".mp4", ".mov", ".m4v"}


def stamp(path):
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode):
        raise ValueError("Expected a regular file")
    return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns


def digest(path):
    before = stamp(path)
    with path.open("rb") as stream:
        value = hashlib.file_digest(stream, "sha256").hexdigest()
    if stamp(path) != before:
        raise ValueError("File changed while comparing")
    return value


def read_tags(tool, path):
    raw = subprocess.check_output(
        [tool, "-j", "-XMP-dc:Source", "-XMP-dc:Relation", "-EXIF:UserComment", str(path)],
        stderr=subprocess.DEVNULL, timeout=30)
    return json.loads(raw)[0]


def embed(path, source, expected):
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
        subprocess.run([tool, "-P", "-overwrite_original", *changes, str(copy)],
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
        os.replace(copy, path)
        return tagged


def candidates(root, size):
    for folder, dirs, names in os.walk(root):
        dirs[:] = sorted(name for name in dirs if not name.startswith("."))
        for name in sorted(names):
            path = Path(folder, name)
            if name.startswith(".") or path.suffix.lower() not in MEDIA:
                continue
            info = path.lstat()
            if stat.S_ISREG(info.st_mode) and info.st_size == size:
                yield path


def receipts(database):
    db = sqlite3.connect(database, timeout=120)
    db.execute("CREATE TABLE IF NOT EXISTS originals (root TEXT, origin TEXT, path TEXT, tagged TEXT, PRIMARY KEY(root,origin))")
    db.execute("CREATE TABLE IF NOT EXISTS sources (path TEXT, source TEXT, tagged TEXT, PRIMARY KEY(path,source))")
    return db


def remember(db, root, path, original, final, source):
    db.execute("UPDATE originals SET tagged=? WHERE root=? AND path=? AND tagged=?",
               (final, str(root), str(path), original))
    db.execute("INSERT OR REPLACE INTO originals VALUES(?,?,?,?)", (str(root), original, str(path), final))
    if source:
        db.execute("INSERT OR REPLACE INTO sources VALUES(?,?,?)", (str(path), source, final))


def remap(root, images, database):
    """Refresh only a verified library occurrence that the current map identifies."""
    changed = False
    root = root.resolve(strict=True)
    db = receipts(database)
    try:
        for image in images:
            path = Path(image["path"])
            source, expected = image["source"], image["sha"]
            if (not path.is_relative_to(root) or path.suffix.lower() not in IMAGES
                    or path.resolve() != path or not path.is_file()):
                continue
            with db:
                db.execute("BEGIN IMMEDIATE")
                if db.execute("SELECT 1 FROM sources WHERE path=? AND source=? AND tagged=?",
                              (str(path), source, expected)).fetchone():
                    continue
                try:
                    if digest(path) != expected:
                        continue
                    final = embed(path, source, expected)
                    if final is not None and digest(path) != final:
                        raise ValueError("Tagged image changed")
                    remember(db, root, path, expected, final or expected, source)
                    changed = changed or final is not None
                except (OSError, ValueError, subprocess.SubprocessError):
                    print("Could not embed verified source metadata", file=sys.stderr)
    finally:
        db.close()
    return changed


def publish(root, target, source, database):
    root = root.resolve(strict=True)
    part = Path(str(target) + ".part")
    if part.resolve(strict=True) != part or not part.is_relative_to(root):
        raise ValueError("Download outside the party folder")
    before = stamp(part)
    if not before[2] or part.lstat().st_nlink != 1:
        raise ValueError("Expected a non-empty private download")
    original = digest(part)
    db = receipts(database)
    try:
        db.execute("BEGIN IMMEDIATE")
        # An embedded source changes the digest. Trust a previous match only while the
        # actual tagged bytes still agree with the receipt in the application directory.
        row = db.execute("SELECT path,tagged FROM originals WHERE root=? AND origin=?",
                         (str(root), original)).fetchone()
        expected = original
        match = None
        if row:
            saved = Path(row[0])
            if (saved.is_relative_to(root) and saved.exists() and saved.resolve() == saved
                    and digest(saved) == row[1]):
                match = saved
                expected = row[1]
        if match is None:
            match = next((p for p in candidates(root, before[2]) if digest(p) == original), None)
        if stamp(part) != before:
            raise ValueError("Incoming file changed")
        path = match or target
        if match is None:
            if os.path.lexists(path):
                path = target.with_name(target.stem + "-" + uuid.uuid4().hex + target.suffix)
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
        try:
            expected = embed(path, source, expected) or expected
        except (OSError, ValueError, subprocess.SubprocessError):
            source = None
            print("Could not embed verified source metadata", file=sys.stderr)
        final = digest(path)
        if final != expected:
            raise ValueError("File changed during publication")
        verified = stamp(path)
        remember(db, root, path, original, final, source)
        db.commit()
        if match is not None:
            if stamp(part) != before or stamp(path) != verified:
                raise ValueError("Files changed before reuse")
            part.unlink()
        return path
    finally:
        db.close()


if __name__ == "__main__":
    if sys.argv[1] == "--remap":
        print("changed" if remap(Path(sys.argv[2]), json.load(sys.stdin), sys.argv[3]) else "unchanged")
    else:
        directory, output, page, index = sys.argv[1:]
        print(json.dumps(str(publish(Path(directory), Path(output), page, index))))
