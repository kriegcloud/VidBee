"""Keep a resumable inventory of a media folder. Media is only ever opened for reading.

Command line:
    inventory.py scan --root ORIGINAL --database FILE --mount MOUNT [--device-id UUID]
    inventory.py report --database FILE

Both print one JSON object without file names. Exit codes: 0 complete, 1 partial,
2 refused, 3 disconnected, 130 interrupted. From Python use scan(), report() and Inventory.

The walk starts from descriptors that stay open, never follows a symbolic link and never
enters another mount. A file is marked as removed only after a whole walk, a second look at
the file and a last check of the mount. Linux only.
"""
import argparse
from contextlib import contextmanager
import errno
import fcntl
import hashlib
import json
import math
import os
import re
from pathlib import Path
import shutil
import signal
import sqlite3
import stat
import subprocess
import sys
import time
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit


IMAGES = {".jpg", ".jpeg", ".jfif", ".webp", ".png", ".heic", ".heif", ".tif", ".tiff",
          ".avif", ".bmp", ".jxl", ".gif"}
VIDEOS = {".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi", ".3gp", ".mpg", ".mpeg",
          ".wmv", ".flv", ".ts", ".mts", ".m2ts"}
APPLICATION = 0x56424D49
VERSION = 1
CHUNK = 4 * 1024 * 1024
LOST = {errno.ENODEV, errno.ENXIO, errno.ESTALE, errno.ENOTCONN, errno.ESHUTDOWN}
FOLDER = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
# Other query values can hold access tokens, so a source hint drops them.
QUERY = {"v", "fbid", "story_fbid", "id"}
TAGS = {"UserComment": "EXIF:UserComment", "Source": "XMP-dc:Source", "Relation": "XMP-dc:Relation"}
SCHEMA = f"""
BEGIN;
CREATE TABLE roots (
    id INTEGER PRIMARY KEY, path TEXT NOT NULL, mount TEXT NOT NULL,
    device_id TEXT, fs_path TEXT NOT NULL, dev TEXT NOT NULL, ino TEXT NOT NULL);
CREATE TABLE scans (
    id INTEGER PRIMARY KEY, root_id INTEGER NOT NULL REFERENCES roots(id),
    state TEXT NOT NULL, started REAL NOT NULL, finished REAL, counts TEXT);
CREATE TABLE files (
    id INTEGER PRIMARY KEY, root_id INTEGER NOT NULL REFERENCES roots(id),
    path BLOB NOT NULL, kind TEXT NOT NULL,
    size INTEGER NOT NULL, mtime_ns INTEGER NOT NULL, ctime_ns INTEGER NOT NULL,
    dev TEXT NOT NULL, ino TEXT NOT NULL,
    sha256 TEXT, error TEXT,
    metadata TEXT NOT NULL DEFAULT 'pending',
    width INTEGER, height INTEGER, duration REAL, orientation INTEGER, rotation REAL,
    sources TEXT NOT NULL DEFAULT '[]',
    seen_scan INTEGER NOT NULL, removed_scan INTEGER,
    UNIQUE (root_id, path));
CREATE INDEX files_sha256 ON files(sha256);
PRAGMA application_id={APPLICATION};
PRAGMA user_version={VERSION};
COMMIT;
"""


class Refused(Exception):
    """The scan or report did not start. Nothing in the inventory changed."""


class Disconnected(Exception):
    """The media mount went away or changed during a scan."""


def mount_id(fd):
    with open(f"/proc/self/fdinfo/{fd}", encoding="ascii") as stream:
        for line in stream:
            if line.startswith("mnt_id:"):
                return int(line.split()[1])
    raise Refused("The kernel does not report mount IDs")


def find_mounts(mount):
    """Return findmnt's records for one exact mount point."""
    try:
        done = subprocess.run(
            ["findmnt", "--json", "--mountpoint", str(mount), "--output", "ID,UUID,FSROOT"],
            capture_output=True, timeout=30)
        return json.loads(done.stdout)["filesystems"] if done.returncode == 0 else []
    except (OSError, ValueError, KeyError, subprocess.TimeoutExpired):
        return []


def plain_path(value, label):
    path = Path(os.path.abspath(value))
    try:
        str(path).encode()
        if path.resolve(strict=True) != path:
            raise Refused(f"{label} must not contain a symbolic link")
        if not path.is_dir():
            raise Refused(f"{label} must be a folder")
    except UnicodeEncodeError:
        raise Refused(f"{label} must be valid UTF-8") from None
    except (OSError, RuntimeError):
        raise Refused(f"{label} is not available") from None
    return path


class Guard:
    """Hold the mount and root open, and prove that their paths still lead to them."""

    def __init__(self, root, mount, device_id):
        self.root = plain_path(root, "Root")
        self.mount = plain_path(mount, "Mount")
        if not self.root.is_relative_to(self.mount):
            raise Refused("Root must be inside the mount")
        if device_id is not None and not device_id.strip():
            raise Refused("Device ID must not be empty")
        self.device_id = device_id.strip().casefold() if device_id is not None else None
        self.fds = []
        self.quick = self.full = time.monotonic()
        try:
            for path in (self.mount, self.root):
                self.fds.append(os.open(path, FOLDER))
            self.fd = self.fds[1]
            self.id = mount_id(self.fds[0])
            if mount_id(self.fd) != self.id:
                raise Refused("Root is on a different mount")
            info = os.fstat(self.fd)
            self.dev, self.ino = str(info.st_dev), str(info.st_ino)
            self.fs_path = str(self.root)
            if self.device_id is not None:
                record = self.record()
                if record is None:
                    raise Refused("The filesystem UUID at the mount is not the expected device ID")
                self.fs_path = os.path.normpath(os.path.join(
                    record.get("fsroot") or "/", self.root.relative_to(self.mount)))
        except OSError:
            self.close()
            raise Refused("Root or mount is not available") from None
        except BaseException:
            self.close()
            raise

    def record(self):
        for item in find_mounts(self.mount):
            if str(item.get("id")) == str(self.id) and (item.get("uuid") or "").casefold() == self.device_id:
                return item

    def check(self, force=False):
        now = time.monotonic()
        if not force and now - self.quick < 1:
            return
        self.quick = now
        for path, held in zip((self.mount, self.root), self.fds):
            try:
                fd = os.open(path, FOLDER)
            except OSError:
                raise Disconnected("The media mount is not available") from None
            try:
                same = os.path.samestat(os.fstat(fd), os.fstat(held)) and mount_id(fd) == self.id
            except OSError:
                same = False
            finally:
                os.close(fd)
            if not same:
                raise Disconnected("The media mount changed")
        if self.device_id is not None and (force or now - self.full >= 30):
            self.full = now
            if self.record() is None:
                raise Disconnected("The media device changed")

    def close(self):
        while self.fds:
            os.close(self.fds.pop())


def outside_media(database, guard):
    """Resolve the database path and refuse any place on the scanned media."""
    path = Path(os.path.abspath(database))
    try:
        path = path.resolve()
        parents = [path.parent, *path.parent.parents]
        blocked = [os.fstat(guard.fd)]
        # When the media is on the system disk, only the root itself is media.
        if guard.mount != Path("/"):
            blocked.append(os.fstat(guard.fds[0]))
        if any(os.path.samestat(parent.stat(), item) for parent in parents for item in blocked):
            raise Refused("Database must be outside the media mount")
    except (OSError, RuntimeError):
        raise Refused("Database folder is not available") from None
    return path


def connect(path, readonly):
    """Open an inventory. Never change a database that something else made."""
    try:
        size = path.stat().st_size if path.is_file() else None
        if size is None and (readonly or path.exists()):
            raise Refused("Database is not an inventory file")
        if size is None:
            os.close(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
        if size or readonly:
            db = sqlite3.connect(f"{path.as_uri()}?mode=ro", uri=True, timeout=30)
            try:
                found = (db.execute("PRAGMA application_id").fetchone()[0],
                         db.execute("PRAGMA user_version").fetchone()[0])
            except BaseException:
                db.close()
                raise
            if found != (APPLICATION, VERSION):
                db.close()
                raise Refused("Database is not an inventory of this version")
            if readonly:
                db.row_factory = sqlite3.Row
                return db
            db.close()
        db = sqlite3.connect(path, timeout=30)
        db.row_factory = sqlite3.Row
        if not size:
            db.executescript(SCHEMA)
        db.execute("PRAGMA journal_mode=WAL")
        return db
    except (OSError, sqlite3.DatabaseError) as error:
        raise Refused(f"Database cannot be opened ({type(error).__name__})") from None


@contextmanager
def scanner_lock(path):
    # SQLite's own locks would be lost if this process opened and closed the database file.
    try:
        fd = os.open(f"{path}.lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    except OSError:
        raise Refused("Database folder is not writable") from None
    with os.fdopen(fd, "r+") as stream:
        try:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise Refused("Another scan is using this database") from None
        yield


def overlaps(first, second):
    return Path(first).is_relative_to(second) or Path(second).is_relative_to(first)


def register(db, guard):
    """Find or add this root. Refuse a root whose files could be counted twice."""
    match = None
    for row in db.execute("SELECT * FROM roots"):
        if row["device_id"] is None or guard.device_id is None:
            if row["device_id"] == guard.device_id and row["path"] == str(guard.root):
                match = row
            elif overlaps(row["path"], guard.root):
                raise Refused("This path was scanned with a different device ID setting, or overlaps another root")
        elif row["device_id"] == guard.device_id:
            if row["fs_path"] == guard.fs_path:
                match = row
            elif overlaps(row["fs_path"], guard.fs_path):
                raise Refused("Root overlaps another root in this inventory")
    if match is None:
        return db.execute(
            "INSERT INTO roots(path,mount,device_id,fs_path,dev,ino) VALUES(?,?,?,?,?,?)",
            (str(guard.root), str(guard.mount), guard.device_id, guard.fs_path, guard.dev, guard.ino)).lastrowid
    if guard.device_id is None and (match["dev"], match["ino"]) != (guard.dev, guard.ino):
        # It may be the empty folder below a disk that is not mounted.
        raise Refused("Root is a different folder than before. Use a device ID and a new database")
    db.execute("UPDATE roots SET path=?,mount=?,dev=?,ino=? WHERE id=?",
               (str(guard.root), str(guard.mount), guard.dev, guard.ino, match["id"]))
    return match["id"]


def stamp(info):
    return info.st_size, info.st_mtime_ns, info.st_ctime_ns, str(info.st_dev), str(info.st_ino)


def open_media(name, folder):
    flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC
    try:
        return os.open(name, flags | os.O_NOATIME, dir_fd=folder)
    except PermissionError:
        return os.open(name, flags, dir_fd=folder)


def open_folder(root, parts):
    """Open a folder below root one name at a time, so no link can redirect it."""
    fd = os.dup(root)
    try:
        for part in parts:
            child = os.open(part, FOLDER, dir_fd=fd)
            os.close(fd)
            fd = child
        return fd
    except BaseException:
        os.close(fd)
        raise


def source_hint(value):
    """Return a web address without credentials or signed parameters, or None."""
    if not isinstance(value, str):
        return None
    value = value.strip()
    if not value or len(value) > 2048 or not value.isprintable() or any(c.isspace() for c in value):
        return None
    try:
        url = urlsplit(value)
        port = url.port
    except ValueError:
        return None
    if url.scheme not in ("http", "https") or not url.hostname:
        return None
    host = f"[{url.hostname}]" if ":" in url.hostname else url.hostname
    pairs = parse_qsl(url.query)
    query = [(key, val) for key, val in pairs if key in QUERY and re.fullmatch(r"[a-zA-Z0-9_-]+", val)]
    fragment = ""
    if host == "onlyfans.com":
        if re.fullmatch(r"/my/chats/chat/[0-9]+/?", url.path):
            query.extend((k, v) for k, v in pairs if k == "firstId" and re.fullmatch("[0-9]+", v))
        if re.fullmatch(r"/my/collections/user-lists/purchased/posts/[0-9]+/?", url.path):
            if re.fullmatch("media=[0-9]+", url.fragment):
                fragment = url.fragment
            query.extend((k, v) for k, v in pairs if (k, v) in {
                ("postType", "photos"), ("postType", "videos"), ("entityType", "posts"), ("entityType", "messages")})
    return urlunsplit((url.scheme, host + (f":{port}" if port else ""), url.path, urlencode(query), fragment))


def number(value, minimum):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return None
    return value if minimum <= value < 2 ** 53 else None


def whole(value):
    value = number(value, 1)
    return int(value) if value is not None else None


def facts(item):
    """Keep only validated measurements and web addresses from one ExifTool record."""
    sources = []
    for key, tag in TAGS.items():
        values = item.get(key)
        for value in (values if isinstance(values, list) else [values])[:32]:
            url = source_hint(value)
            if url and {"tag": tag, "url": url} not in sources:
                sources.append({"tag": tag, "url": url})
    width, height = whole(item.get("ImageWidth")), whole(item.get("ImageHeight"))
    return {
        # ExifTool reads a text file named .jpg without an error, but it finds no dimensions.
        "metadata": "ok" if width and height and "Error" not in item else "error",
        "width": width, "height": height,
        "duration": number(item.get("Duration"), 0),
        "orientation": whole(item.get("Orientation")),
        "rotation": number(item.get("Rotation"), -360),
        "sources": json.dumps(sources),
    }


def find_exiftool():
    return (os.getenv("VIDBEE_EXIFTOOL") or shutil.which("exiftool")
            or shutil.which("/usr/bin/vendor_perl/exiftool"))


def read_metadata(tool, fds, timeout=120):
    """Read a batch through open descriptors, so file names never reach ExifTool."""
    names = {f"/proc/self/fd/{fd}": fd for fd in fds}
    command = [tool, "-config", "", "-j", "-n", "-ImageWidth", "-ImageHeight", "-Duration", "-Orientation",
               "-Rotation", "-Error", *(f"-{tag}" for tag in TAGS.values()), *names]
    try:
        raw = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, pass_fds=fds, timeout=timeout).stdout
        return {names[item["SourceFile"]]: facts(item) for item in json.loads(raw.decode(errors="replace"))
                if item.get("SourceFile") in names}
    except (OSError, ValueError, TypeError, KeyError, AttributeError, subprocess.TimeoutExpired):
        return {}


class Scan:
    def __init__(self, db, guard, tool, batch):
        self.db, self.guard, self.tool, self.batch = db, guard, tool, batch
        self.counts = dict.fromkeys((
            "files", "hashed", "reused", "bytes_hashed", "metadata_read", "removed", "errors",
            "symlinks", "hidden", "other", "nested_mounts"), 0)
        self.unread = []
        self.queue = []
        self.io_error = self.removing = False
        self.saved = time.monotonic()
        with db:
            self.root_id = register(db, guard)
            # The lock proves that no other scan is alive.
            db.execute("UPDATE scans SET state='interrupted' WHERE state='running'")
            self.id = db.execute("INSERT INTO scans(root_id,state,started) VALUES(?,'running',?)",
                                 (self.root_id, time.time())).lastrowid

    def finish(self, state):
        self.db.execute("UPDATE scans SET state=?,finished=?,counts=? WHERE id=?",
                        (state, time.time(), json.dumps(self.counts), self.id))
        self.db.commit()

    def run(self):
        try:
            self.walk()
            self.flush()
            self.db.commit()
            self.removing = True
            # A folder that could not be read keeps its files, and so does any scan with a read fault.
            if not self.io_error:
                self.remove()
            self.guard.check(force=True)
            state = "partial" if self.unread or self.io_error or self.counts["errors"] else "complete"
            self.finish(state)
            return {"id": self.id, "root": str(self.guard.root), "state": state, **self.counts}
        except BaseException as error:
            if self.removing:
                self.db.rollback()
                self.counts["removed"] = 0
            self.finish("disconnected" if isinstance(error, Disconnected) else "interrupted")
            raise
        finally:
            for _, fd, _ in self.queue:
                os.close(fd)

    def fault(self, error):
        """Count one unreadable item, or stop when the whole device is gone."""
        if error.errno in LOST:
            raise Disconnected("The media device stopped responding") from None
        self.guard.check(force=error.errno == errno.EIO)
        self.io_error |= error.errno == errno.EIO
        self.counts["errors"] += 1
        return errno.errorcode.get(error.errno, "OSError")

    def walk(self):
        pending = [()]
        while pending:
            parts = pending.pop()
            self.guard.check()
            try:
                fd = open_folder(self.guard.fd, parts)
            except OSError as error:
                self.fault(error)
                self.unread.append(parts)
                continue
            try:
                if mount_id(fd) != self.guard.id:
                    self.counts["nested_mounts"] += 1
                    self.unread.append(parts)
                    continue
                try:
                    with os.scandir(fd) as entries:
                        names = sorted(entry.name for entry in entries)
                except OSError as error:
                    self.fault(error)
                    self.unread.append(parts)
                    continue
                folders = []
                for name in names:
                    if name.startswith("."):
                        self.counts["hidden"] += 1
                        continue
                    self.guard.check()
                    try:
                        info = os.stat(name, dir_fd=fd, follow_symlinks=False)
                    except OSError as error:
                        self.fault(error)
                        self.unread.append((*parts, name))
                        continue
                    if stat.S_ISLNK(info.st_mode):
                        self.counts["symlinks"] += 1
                    elif stat.S_ISDIR(info.st_mode):
                        folders.append((*parts, name))
                    else:
                        suffix = os.path.splitext(name)[1].lower()
                        kind = "image" if suffix in IMAGES else "video" if suffix in VIDEOS else None
                        if kind and stat.S_ISREG(info.st_mode):
                            self.file(fd, parts, name, kind, stamp(info))
                        else:
                            self.counts["other"] += 1
                pending.extend(reversed(folders))
            finally:
                os.close(fd)

    def file(self, folder, parts, name, kind, now):
        self.counts["files"] += 1
        path = os.fsencode("/".join((*parts, name)))
        row = self.db.execute("SELECT * FROM files WHERE root_id=? AND path=?", (self.root_id, path)).fetchone()
        same = row and now == (row["size"], row["mtime_ns"], row["ctime_ns"], row["dev"], row["ino"])
        if same:
            key = row["id"]
            self.db.execute("UPDATE files SET seen_scan=?,removed_scan=NULL,error=NULL WHERE id=?", (self.id, key))
        else:
            # Drop the old checksum first. A stop from here on can never pair it with new bytes.
            key = self.db.execute(
                """INSERT INTO files(root_id,path,kind,size,mtime_ns,ctime_ns,dev,ino,seen_scan)
                VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(root_id,path) DO UPDATE SET
                size=excluded.size, mtime_ns=excluded.mtime_ns, ctime_ns=excluded.ctime_ns,
                dev=excluded.dev, ino=excluded.ino, seen_scan=excluded.seen_scan,
                sha256=NULL, error=NULL, metadata='pending', width=NULL, height=NULL, duration=NULL,
                orientation=NULL, rotation=NULL, sources='[]', removed_scan=NULL RETURNING id""",
                (self.root_id, path, kind, *now, self.id)).fetchone()[0]
        hashed = same and row["sha256"]
        self.counts["reused"] += bool(hashed)
        if hashed and (row["metadata"] != "pending" or not self.tool):
            return self.save()
        fd = None
        try:
            fd = open_media(name, folder)
            if mount_id(fd) != self.guard.id:
                self.counts["nested_mounts"] += 1
                self.unread.append((*parts, name))
                return
            if not hashed:
                value = self.digest(fd)
                if stamp(os.fstat(fd)) != now:
                    raise OSError(errno.EBUSY, "File changed while reading")
                self.db.execute("UPDATE files SET sha256=?,error=NULL WHERE id=?", (value, key))
                self.counts["hashed"] += 1
                self.counts["bytes_hashed"] += now[0]
            if self.tool:
                self.queue.append((key, fd, now))
                fd = None
        except OSError as error:
            self.db.execute("UPDATE files SET error=? WHERE id=?", (self.fault(error), key))
        finally:
            if fd is not None:
                os.close(fd)
        self.save()
        if len(self.queue) >= self.batch:
            self.flush()

    def digest(self, fd):
        value = hashlib.sha256()
        while block := os.read(fd, CHUNK):
            value.update(block)
            self.guard.check()
        return value.hexdigest()

    def save(self):
        if time.monotonic() - self.saved >= 1:
            self.db.commit()
            self.saved = time.monotonic()

    def flush(self):
        """Read metadata for the queued files. Files without an answer stay pending."""
        if not self.queue:
            return
        self.db.commit()
        fds = [fd for _, fd, _ in self.queue]
        found = read_metadata(self.tool, fds)
        for fd in fds:
            if fd not in found and len(fds) > 1:
                # One bad file must not cost the rest of its batch.
                self.guard.check()
                found.update(read_metadata(self.tool, [fd], timeout=30))
        if not found and len(fds) > 1:
            # The tool itself fails. Do not start it again for every other file.
            self.tool = None
        self.guard.check()
        while self.queue:
            key, fd, before = self.queue.pop()
            try:
                if fd in found and stamp(os.fstat(fd)) == before:
                    self.db.execute(
                        """UPDATE files SET metadata=:metadata,width=:width,height=:height,duration=:duration,
                        orientation=:orientation,rotation=:rotation,sources=:sources WHERE id=:id""",
                        {**found[fd], "id": key})
                    self.counts["metadata_read"] += 1
            finally:
                os.close(fd)
        self.db.commit()

    def remove(self):
        """Mark files as removed, but only where the walk saw the whole folder."""
        seen = None
        gone = []
        for row in self.db.execute("SELECT id,path FROM files WHERE root_id=? AND removed_scan IS NULL "
                                   "AND seen_scan!=?", (self.root_id, self.id)).fetchall():
            self.guard.check()
            text = os.fsdecode(row["path"])
            parts = tuple(text.split("/"))
            if any(parts[:len(prefix)] == prefix for prefix in self.unread):
                continue
            info = self.look(parts)
            if info is False:
                continue
            if info is not None and stat.S_ISREG(info.st_mode):
                # Without case sensitivity the old spelling still opens a file that was renamed.
                if seen is None:
                    seen = {(item["dev"], item["ino"], os.fsdecode(item["path"]).casefold())
                            for item in self.db.execute("SELECT dev,ino,path FROM files WHERE seen_scan=?", (self.id,))}
                if (str(info.st_dev), str(info.st_ino), text.casefold()) not in seen:
                    self.unread.append(parts)
                    continue
            gone.append((self.id, row["id"]))
        if gone and not self.io_error:
            self.guard.check(force=True)
            self.db.executemany("UPDATE files SET removed_scan=? WHERE id=?", gone)
            self.counts["removed"] = len(gone)

    def look(self, parts):
        """Return the current stat result, None when it is gone, or False when that is unknown."""
        try:
            fd = open_folder(self.guard.fd, parts[:-1])
            try:
                return os.stat(parts[-1], dir_fd=fd, follow_symlinks=False)
            finally:
                os.close(fd)
        except (FileNotFoundError, NotADirectoryError):
            return None
        except OSError as error:
            if error.errno == errno.ELOOP:
                return None
            self.fault(error)
            self.unread.append(parts)
            return False


def scan(root, database, mount, device_id=None, *, exiftool=None, batch=64):
    """Bring the inventory of one root up to date and return this scan's counts.

    Finished work is saved as it goes, so a later call continues after a stop. Raises Refused
    before any change, or Disconnected when the mount goes away. KeyboardInterrupt passes through.
    """
    if not 1 <= batch <= 256:
        raise Refused("Batch must be from 1 to 256")
    guard = Guard(root, mount, device_id)
    try:
        path = outside_media(database, guard)
        tool = shutil.which(exiftool or find_exiftool() or "")
        with scanner_lock(path):
            db = connect(path, readonly=False)
            try:
                return Scan(db, guard, tool, batch).run()
            finally:
                db.close()
    finally:
        guard.close()


class Inventory:
    """Read-only queries over an inventory. Use it as a context manager."""

    def __init__(self, database):
        self.db = connect(Path(os.path.abspath(database)).resolve(), readonly=True)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def close(self):
        self.db.close()

    def roots(self):
        """Return each root with its last scan and the time of its last complete scan."""
        result = []
        for row in self.db.execute("SELECT * FROM roots ORDER BY id").fetchall():
            last = self.db.execute("SELECT * FROM scans WHERE root_id=? ORDER BY id DESC LIMIT 1", (row["id"],)).fetchone()
            complete = self.db.execute("SELECT MAX(finished) FROM scans WHERE root_id=? AND state='complete'",
                                       (row["id"],)).fetchone()[0]
            result.append({
                "id": row["id"], "path": row["path"], "mount": row["mount"], "device_id": row["device_id"],
                "last_scan": {"id": last["id"], "state": last["state"], "started": last["started"],
                              "finished": last["finished"], **json.loads(last["counts"] or "{}")},
                "last_complete": complete})
        return result

    def files(self, root_id=None, sha256=None, include_removed=False):
        """Yield file records in root and path order. Path is absolute, relative_path is below the root."""
        where, values = ["1"], []
        if root_id is not None:
            where.append("f.root_id=?")
            values.append(root_id)
        if sha256 is not None:
            where.append("f.sha256=?")
            values.append(sha256.lower())
        if not include_removed:
            where.append("f.removed_scan IS NULL")
        for row in self.db.execute(
                "SELECT f.*, r.path AS root FROM files f JOIN roots r ON r.id=f.root_id "
                f"WHERE {' AND '.join(where)} ORDER BY f.root_id, f.path", values):
            item = dict(row)
            item["relative_path"] = os.fsdecode(item["path"])
            item["path"] = os.path.join(item["root"], item["relative_path"])
            item["sources"] = json.loads(item["sources"])
            item["removed"] = item.pop("removed_scan") is not None
            del item["seen_scan"]
            yield item

    def duplicates(self, scope="all"):
        """Yield groups of equal, non-empty files: "within" one root, "cross" roots, or "all".

        Copies counts separate files. Hard links to one file count once.
        """
        having = {"all": "COUNT(*)>1", "within": "MAX(per_root)>1", "cross": "COUNT(DISTINCT root_id)>1"}
        # The inner query has one row per physical file, the middle one adds copies per root.
        for row in self.db.execute(
                f"""SELECT sha256, size, COUNT(*) AS copies, COUNT(DISTINCT root_id) AS roots FROM (
                    SELECT *, COUNT(*) OVER (PARTITION BY sha256, root_id) AS per_root FROM (
                        SELECT DISTINCT sha256, size, root_id, dev, ino FROM files
                        WHERE removed_scan IS NULL AND sha256 IS NOT NULL AND size>0))
                GROUP BY sha256, size HAVING {having[scope]} ORDER BY sha256"""):
            yield dict(row)

    def summary(self):
        """Return totals without file names."""
        def totals(where="", values=()):
            row = self.db.execute(
                f"""SELECT COUNT(*) AS files, COALESCE(SUM(size),0) AS bytes,
                COALESCE(SUM(kind='image'),0) AS images, COALESCE(SUM(kind='video'),0) AS videos,
                COALESCE(SUM(size=0),0) AS empty, COALESCE(SUM(sha256 IS NULL),0) AS unhashed,
                COALESCE(SUM(error IS NOT NULL),0) AS errors,
                COALESCE(SUM(metadata='pending'),0) AS metadata_pending,
                COALESCE(SUM(metadata='error'),0) AS metadata_errors,
                COALESCE(SUM(width IS NOT NULL AND height IS NOT NULL),0) AS with_dimensions,
                COALESCE(SUM(duration),0) AS duration_seconds,
                COALESCE(SUM(sources!='[]'),0) AS with_source
                FROM files WHERE removed_scan IS NULL {where}""", values).fetchone()
            return dict(row)

        def duplicate_totals(where="", values=()):
            row = self.db.execute(
                f"""SELECT COUNT(*) AS "groups", COALESCE(SUM(copies),0) AS files,
                COALESCE(SUM((copies-1)*size),0) AS extra_bytes FROM (
                    SELECT size, COUNT(*) AS copies FROM (
                        SELECT DISTINCT sha256, size, root_id, dev, ino FROM files
                        WHERE removed_scan IS NULL AND sha256 IS NOT NULL AND size>0 {where})
                    GROUP BY sha256, size HAVING COUNT(*)>1)""", values).fetchone()
            return dict(row)

        self.db.execute("BEGIN")
        try:
            roots = self.roots()
            for root in roots:
                root["totals"] = totals("AND root_id=?", (root["id"],))
                root["removed"] = self.db.execute(
                    "SELECT COUNT(*) FROM files WHERE root_id=? AND removed_scan IS NOT NULL", (root["id"],)).fetchone()[0]
                root["duplicates_within"] = duplicate_totals("AND root_id=?", (root["id"],))
            cross = list(self.duplicates("cross"))
            return {"version": VERSION, "roots": roots, "totals": totals(), "duplicates": {
                "all": duplicate_totals(),
                "cross_root": {"groups": len(cross), "files": sum(item["copies"] for item in cross)}}}
        finally:
            self.db.rollback()


def report(database):
    """Return the summary of an inventory. The media does not have to be connected."""
    with Inventory(database) as inventory:
        return inventory.summary()


def main(arguments=None):
    parser = argparse.ArgumentParser(description="Keep a read-only inventory of party media")
    commands = parser.add_subparsers(dest="command", required=True)
    command = commands.add_parser("scan", help="add new and changed files of one media folder")
    command.add_argument("--root", required=True, help="the ORIGINAL media folder")
    command.add_argument("--database", required=True, help="inventory file outside the media mount")
    command.add_argument("--mount", required=True, help="mount point that holds the root")
    command.add_argument("--device-id", help="expected filesystem UUID of the mount")
    command = commands.add_parser("report", help="print the current totals")
    command.add_argument("--database", required=True)
    options = parser.parse_args(arguments)

    def stop(*_):
        raise KeyboardInterrupt

    code, result = 0, {}
    try:
        if options.command == "scan":
            previous = signal.signal(signal.SIGTERM, stop)
            try:
                result["scan"] = scan(options.root, options.database, options.mount, options.device_id)
                code = 0 if result["scan"]["state"] == "complete" else 1
            except Disconnected as error:
                code, result["error"] = 3, str(error)
            except KeyboardInterrupt:
                code, result["error"] = 130, "Scan interrupted. Run it again to continue"
            finally:
                signal.signal(signal.SIGTERM, previous)
        try:
            result["inventory"] = report(options.database)
        except Refused:
            # An interrupt can arrive before the first scan has made the database.
            if "error" not in result:
                raise
    except Refused as error:
        code, result = 2, {"error": str(error)}
    print(json.dumps(result, indent=2))
    return code


if __name__ == "__main__":
    sys.exit(main())
