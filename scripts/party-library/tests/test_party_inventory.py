import errno
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import signal
import sqlite3
import stat
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
import unittest
from unittest.mock import patch
import zlib

SCRIPT = Path(__file__).resolve().parents[3] / "apps/desktop/resources/party-collection/inventory.py"
SPEC = importlib.util.spec_from_file_location("inventory", SCRIPT)
inventory = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(inventory)
TOOL = inventory.find_exiftool()
TOOL = TOOL and shutil.which(TOOL)
UUID = "0000-TEST"
FAKE = """#!{python}
import json, os, sys
with open({log!r}, "a") as log:
    log.write(json.dumps(sys.argv[1:]) + "\\n")
result = []
for name in sys.argv[1:]:
    if name.startswith("/proc/self/fd/"):
        with open(name, "rb") as stream:
            data = stream.read()
        if data == b"crash":
            sys.exit(1)
        result.append({{"SourceFile": name, "ImageWidth": 40, "ImageHeight": 30, "Duration": 1.5,
                       "Source": "https://user:pw@example.com/p/1?token=secret&v=2#x",
                       "UserComment": "private words"}})
print(json.dumps(result))
"""


def png(width, height):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"\0" * (width + 1) * height)) + chunk(b"IEND", b""))


class InventoryTest(unittest.TestCase):
    def setUp(self):
        self.base = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.mount = self.base / "mount"
        self.root = self.mount / "ORIGINAL"
        self.root.mkdir(parents=True)
        self.db = self.base / "inventory.sqlite"
        self.log = self.base / "exiftool.log"
        self.fake = self.base / "exiftool"
        self.fake.write_text(FAKE.format(python=sys.executable, log=str(self.log)))
        self.fake.chmod(0o700)

    def write(self, name, data, root=None):
        path = (root or self.root) / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return path

    def scan(self, root=None, **options):
        options.setdefault("exiftool", str(self.base / "missing"))
        return inventory.scan(root or self.root, self.db, self.mount, **options)

    def files(self, **options):
        with inventory.Inventory(self.db) as items:
            return {item["relative_path"]: item for item in items.files(**options)}

    def state(self):
        return inventory.report(self.db)["roots"][0]["last_scan"]["state"]

    def mounts(self, uuid=UUID, fsroot="/"):
        fd = os.open(self.mount, os.O_RDONLY)
        self.addCleanup(os.close, fd)
        return [{"id": inventory.mount_id(fd), "uuid": uuid, "fsroot": fsroot}]

    def test_incremental_scan(self):
        first = self.write("a/one.jpg", b"one")
        self.write("two.MP4", b"two")
        self.write("notes.txt", b"text")
        self.write(".hidden.jpg", b"hidden")
        result = self.scan()
        self.assertEqual((result["state"], result["files"], result["hashed"], result["other"], result["hidden"]),
                         ("complete", 2, 2, 1, 1))
        item = self.files()["a/one.jpg"]
        self.assertEqual(item["sha256"], hashlib.sha256(b"one").hexdigest())
        self.assertEqual((item["path"], item["kind"], item["removed"]), (str(first), "image", False))
        with patch.object(inventory.Scan, "digest", side_effect=AssertionError("must not hash again")):
            self.assertEqual(self.scan()["reused"], 2)
        # A change that keeps size and mtime still shows in ctime.
        info = first.stat()
        first.write_bytes(b"uno")
        os.utime(first, ns=(info.st_atime_ns, info.st_mtime_ns))
        result = self.scan()
        self.assertEqual((result["hashed"], result["reused"]), (1, 1))
        self.assertEqual(self.files()["a/one.jpg"]["sha256"], hashlib.sha256(b"uno").hexdigest())

    def test_removal_and_return(self):
        path = self.write("one.jpg", b"one")
        self.write("two.jpg", b"two")
        self.scan()
        path.unlink()
        self.assertEqual(self.scan()["removed"], 1)
        self.assertEqual(set(self.files()), {"two.jpg"})
        self.assertTrue(self.files(include_removed=True)["one.jpg"]["removed"])
        self.assertEqual(inventory.report(self.db)["roots"][0]["removed"], 1)
        self.assertEqual(self.scan()["removed"], 0)
        self.write("one.jpg", b"one")
        self.scan()
        self.assertEqual(set(self.files()), {"one.jpg", "two.jpg"})

    def test_interrupted_scan_resumes_without_removals(self):
        for name in "abcd":
            self.write(f"{name}.jpg", name.encode())
        self.scan()
        (self.root / "d.jpg").unlink()
        for name in "abc":
            self.write(f"{name}.jpg", name.encode() * 2)
        digest, calls = inventory.Scan.digest, []

        def stop(scan, fd):
            calls.append(fd)
            if len(calls) == 2:
                raise KeyboardInterrupt
            return digest(scan, fd)

        with patch.object(inventory.Scan, "digest", stop), self.assertRaises(KeyboardInterrupt):
            self.scan()
        self.assertEqual(self.state(), "interrupted")
        files = self.files()
        self.assertEqual(set(files), {"a.jpg", "b.jpg", "c.jpg", "d.jpg"})
        # The interrupted file must not keep the checksum of its old bytes.
        self.assertIsNone(files["b.jpg"]["sha256"])
        result = self.scan()
        self.assertEqual((result["state"], result["reused"], result["hashed"], result["removed"]), ("complete", 1, 2, 1))

    def test_killed_scan_is_reported_and_resumed(self):
        self.write("a.jpg", b"a")
        self.scan()
        with sqlite3.connect(self.db) as db:
            db.execute("UPDATE scans SET state='running'")
        db.close()
        self.scan()
        with sqlite3.connect(self.db) as db:
            self.assertEqual([row[0] for row in db.execute("SELECT state FROM scans ORDER BY id")],
                             ["interrupted", "complete"])
        db.close()

    def test_disconnect_during_scan(self):
        for name in "abc":
            self.write(f"{name}.jpg", name.encode())
        self.scan()
        self.write("b.jpg", b"changed")
        (self.root / "c.jpg").unlink()
        digest = inventory.Scan.digest

        def unplug(scan, fd):
            value = digest(scan, fd)
            self.mount.rename(self.base / "away")
            self.root.mkdir(parents=True)
            return value

        with patch.object(inventory.Scan, "digest", unplug), self.assertRaises(inventory.Disconnected):
            self.scan()
        self.assertEqual(self.state(), "disconnected")
        self.assertEqual(len(self.files()), 3)
        # The empty folder below the lost mount must not count as an empty library.
        with self.assertRaises(inventory.Refused):
            self.scan()
        shutil.rmtree(self.mount)
        with self.assertRaises(inventory.Refused):
            self.scan()
        self.assertEqual(len(self.files()), 3)

    def test_disconnect_while_removing_keeps_files(self):
        self.write("a.jpg", b"a")
        self.write("b.jpg", b"b")
        self.scan()
        (self.root / "a.jpg").unlink()
        finished = []
        check = inventory.Guard.check

        def unplug(guard, force=False):
            if force:
                finished.append(1)
                if len(finished) == 2:
                    raise inventory.Disconnected("gone")
            check(guard, force)

        with patch.object(inventory.Guard, "check", unplug), self.assertRaises(inventory.Disconnected):
            self.scan()
        self.assertEqual(len(self.files()), 2)

    def test_device_errors(self):
        self.write("a.jpg", b"a")
        self.write("b.jpg", b"b")
        self.scan()
        (self.root / "b.jpg").unlink()
        self.write("a.jpg", b"changed")
        with patch.object(inventory.Scan, "digest", side_effect=OSError(errno.EIO, "read")):
            result = self.scan()
        self.assertEqual((result["state"], result["errors"], result["removed"]), ("partial", 1, 0))
        self.assertEqual(self.files()["a.jpg"]["error"], "EIO")
        with patch.object(inventory.Scan, "digest", side_effect=OSError(errno.ENODEV, "gone")), \
                self.assertRaises(inventory.Disconnected):
            self.scan()
        self.assertEqual(len(self.files()), 2)
        self.assertEqual(self.scan()["removed"], 1)
        self.assertIsNone(self.files()["a.jpg"]["error"])

    def test_unread_folder_keeps_its_files(self):
        self.write("a/one.jpg", b"one")
        self.write("b/two.jpg", b"two")
        self.write("b/deep/three.jpg", b"three")
        self.scan()
        shutil.rmtree(self.root / "a")
        opened = inventory.open_folder

        def deny(root, parts):
            if parts[:1] == ("b",):
                raise PermissionError(errno.EACCES, "denied")
            return opened(root, parts)

        with patch.object(inventory, "open_folder", deny):
            result = self.scan()
        self.assertEqual((result["state"], result["errors"], result["removed"]), ("partial", 1, 1))
        self.assertEqual(set(self.files()), {"b/two.jpg", "b/deep/three.jpg"})

    def test_nested_mount_is_not_entered(self):
        self.write("a.jpg", b"a")
        self.write("other/b.jpg", b"b")
        self.scan()
        inode = (self.root / "other").stat().st_ino
        real = inventory.mount_id
        with patch.object(inventory, "mount_id", lambda fd: -1 if os.fstat(fd).st_ino == inode else real(fd)):
            result = self.scan()
        self.assertEqual((result["state"], result["nested_mounts"], result["files"]), ("partial", 1, 1))
        self.assertEqual(len(self.files()), 2)

    def test_file_changed_while_reading(self):
        path = self.write("a.jpg", b"a")
        digest = inventory.Scan.digest

        def change(scan, fd):
            value = digest(scan, fd)
            path.write_bytes(b"longer")
            return value

        with patch.object(inventory.Scan, "digest", change):
            self.assertEqual(self.scan()["state"], "partial")
        item = self.files()["a.jpg"]
        self.assertEqual((item["sha256"], item["error"]), (None, "EBUSY"))
        self.assertEqual(self.scan()["state"], "complete")

    def test_symbolic_links(self):
        outside = self.write("secret.jpg", b"secret", self.base / "outside")
        self.write("a.jpg", b"a")
        (self.root / "link.jpg").symlink_to(outside)
        (self.root / "folder").symlink_to(outside.parent)
        os.mkfifo(self.root / "pipe.jpg")
        result = self.scan()
        self.assertEqual((result["files"], result["symlinks"], result["other"]), (1, 2, 1))
        with self.assertRaises(OSError):
            inventory.open_folder(os.open(self.root, os.O_RDONLY), ("folder",))
        alias = self.mount / "alias"
        alias.symlink_to(self.root)
        with self.assertRaises(inventory.Refused):
            self.scan(alias)

    def test_database_stays_off_the_media(self):
        self.write("a.jpg", b"a")
        (self.base / "alias").symlink_to(self.mount)
        for path in (self.root / "db", self.mount / "db", self.base / "alias/db"):
            with self.assertRaises(inventory.Refused):
                inventory.scan(self.root, path, self.mount)
        self.assertEqual(os.listdir(self.mount), ["ORIGINAL"])
        with self.assertRaises(inventory.Refused):
            inventory.scan(self.root, self.db, self.root / "missing")
        with self.assertRaises(inventory.Refused):
            inventory.scan(self.base, self.db, self.mount)

    def test_foreign_database_is_not_touched(self):
        with sqlite3.connect(self.db) as db:
            db.execute("CREATE TABLE mine (value)")
        db.close()
        before = self.db.read_bytes()
        for path in (self.db, self.write("text", b"not a database", self.base)):
            with self.assertRaises(inventory.Refused):
                inventory.scan(self.root, path, self.mount)
            with self.assertRaises(inventory.Refused):
                inventory.report(path)
        self.assertEqual(self.db.read_bytes(), before)
        with self.assertRaises(inventory.Refused):
            inventory.report(self.base / "absent")
        self.assertFalse((self.base / "absent").exists())

    def test_media_is_unchanged_and_database_private(self):
        path = self.write("a.jpg", b"a")
        os.utime(path, ns=(1, 1))
        before = path.stat()
        self.scan()
        after = path.stat()
        self.assertEqual((before.st_mtime_ns, before.st_ctime_ns, before.st_atime_ns, before.st_ino),
                         (after.st_mtime_ns, after.st_ctime_ns, after.st_atime_ns, after.st_ino))
        self.assertEqual(stat.S_IMODE(self.db.stat().st_mode), 0o600)

    def test_one_scan_at_a_time(self):
        with inventory.scanner_lock(self.db), self.assertRaises(inventory.Refused):
            self.scan()

    def test_device_id(self):
        self.write("a.jpg", b"a")
        with patch.object(inventory, "find_mounts", return_value=self.mounts()):
            self.scan(device_id=UUID.lower())
            self.assertEqual(self.scan(device_id=UUID)["reused"], 1)
            with self.assertRaises(inventory.Refused):
                self.scan(device_id="other")
            with self.assertRaises(inventory.Refused):
                self.scan(device_id="")
        # Leaving out the ID later would drop the protection.
        with self.assertRaises(inventory.Refused):
            self.scan()
        with patch.object(inventory, "find_mounts", return_value=[]), self.assertRaises(inventory.Refused):
            self.scan(device_id=UUID)
        with patch.object(inventory, "find_mounts", side_effect=[self.mounts(), []]), \
                self.assertRaises(inventory.Disconnected):
            self.scan(device_id=UUID)
        self.assertEqual(len(self.files()), 1)

    def test_device_mounted_elsewhere_keeps_its_root(self):
        self.write("a.jpg", b"a")
        with patch.object(inventory, "find_mounts", side_effect=lambda _: self.mounts()):
            self.scan(device_id=UUID)
            self.mount = self.mount.rename(self.base / "second")
            self.root = self.mount / "ORIGINAL"
            self.assertEqual(self.scan(device_id=UUID)["reused"], 1)
        roots = inventory.report(self.db)["roots"]
        self.assertEqual([root["path"] for root in roots], [str(self.root)])

    @unittest.skipUnless(shutil.which("findmnt"), "requires findmnt")
    def test_findmnt_matches_the_kernel_mount(self):
        found = inventory.find_mounts("/")
        fd = os.open("/", os.O_RDONLY)
        self.addCleanup(os.close, fd)
        self.assertIn(inventory.mount_id(fd), [item["id"] for item in found])
        self.assertEqual(inventory.find_mounts(self.root), [])

    def test_duplicates_within_and_across_roots(self):
        second = self.mount / "SECOND"
        self.write("one.jpg", b"same")
        self.write("copy.jpg", b"same")
        os.link(self.root / "one.jpg", self.root / "hardlink.jpg")
        self.write("empty.jpg", b"")
        self.write("empty2.jpg", b"")
        self.write("shared.jpg", b"shared")
        self.write("other.jpg", b"shared", second)
        self.write("unique.jpg", b"unique", second)
        self.scan()
        self.scan(second)
        with self.assertRaises(inventory.Refused):
            self.scan(self.mount)
        with inventory.Inventory(self.db) as items:
            groups = {scope: [(item["copies"], item["roots"]) for item in items.duplicates(scope)]
                      for scope in ("within", "cross")}
            self.assertEqual(len(list(items.duplicates())), 2)
            sha = hashlib.sha256(b"shared").hexdigest()
            self.assertEqual([item["relative_path"] for item in items.files(sha256=sha)], ["shared.jpg", "other.jpg"])
        self.assertEqual(groups, {"within": [(2, 1)], "cross": [(2, 2)]})
        result = inventory.report(self.db)
        self.assertEqual(result["duplicates"], {
            "all": {"groups": 2, "files": 4, "extra_bytes": 10}, "cross_root": {"groups": 1, "files": 2}})
        self.assertEqual([root["duplicates_within"]["groups"] for root in result["roots"]], [1, 0])
        self.assertEqual(result["totals"]["empty"], 2)

    def test_metadata_is_batched_and_filtered(self):
        for index in range(5):
            self.write(f"-{index}\n.jpg", str(index).encode())
        self.write(os.fsdecode(b"bad\xff.mp4"), b"video")
        self.scan()
        self.assertEqual(inventory.report(self.db)["totals"]["metadata_pending"], 6)
        # A later scan adds missing metadata without hashing again.
        result = self.scan(exiftool=str(self.fake), batch=4)
        self.assertEqual((result["reused"], result["hashed"], result["metadata_read"]), (6, 0, 6))
        calls = [json.loads(line) for line in self.log.read_text().splitlines()]
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0][:2], ["-config", ""])
        for item in self.files().values():
            self.assertEqual((item["width"], item["height"], item["duration"]), (40, 30, 1.5))
            self.assertEqual(item["sources"], [{"tag": "XMP-dc:Source", "url": "https://example.com/p/1?v=2"}])
        self.assertNotIn(b"private words", self.db.read_bytes())
        self.scan(exiftool=str(self.fake))
        self.assertEqual(len(self.log.read_text().splitlines()), 2)

    def test_one_bad_file_does_not_block_a_batch(self):
        self.write("a.jpg", b"a")
        self.write("b.jpg", b"crash")
        self.scan(exiftool=str(self.fake))
        files = self.files()
        self.assertEqual((files["a.jpg"]["metadata"], files["b.jpg"]["metadata"]), ("ok", "pending"))

    def test_browser_source_identifiers(self):
        chat = "https://onlyfans.com/my/chats/chat/123"
        purchased = "https://onlyfans.com/my/collections/user-lists/purchased/posts/456"
        self.assertEqual(inventory.source_hint(chat + "?firstId=23&sig=test"), chat + "?firstId=23")
        self.assertEqual(inventory.source_hint(chat + "?firstId=private"), chat)
        self.assertEqual(inventory.source_hint(purchased + "?postType=photos&token=test#media=25"),
                         purchased + "?postType=photos#media=25")
        self.assertEqual(inventory.source_hint(purchased + "#media=private"), purchased)
        self.assertEqual(inventory.source_hint("https://example.com/?firstId=23#media=25"), "https://example.com/")

    def test_source_hints(self):
        self.assertEqual(inventory.source_hint(" https://a:b@example.com:8443/x?fbid=1&sig=2#y "),
                         "https://example.com:8443/x?fbid=1")
        for value in (None, 4, "", "words", "file:///etc/passwd", "javascript:x", "https://a b", "https://x\0y",
                      "https://[bad", "https://x:port/", "https:///path", "https://x/" + "a" * 2048):
            self.assertIsNone(inventory.source_hint(value), value)

    @unittest.skipUnless(TOOL, "requires ExifTool")
    def test_real_exiftool_image(self):
        path = self.write("a.png", png(12, 7))
        url = "https://example.com/post/1"
        subprocess.run([TOOL, "-config", "", "-overwrite_original", f"-XMP-dc:Source={url}",
                        f"-XMP-dc:Relation={url}/2", f"-EXIF:UserComment={url}", str(path)],
                       check=True, capture_output=True)
        self.write("broken.jpg", b"not an image")
        self.assertEqual(self.scan(exiftool=TOOL)["metadata_read"], 2)
        files = self.files()
        self.assertEqual((files["a.png"]["width"], files["a.png"]["height"]), (12, 7))
        self.assertEqual({item["tag"]: item["url"] for item in files["a.png"]["sources"]}, {
            "EXIF:UserComment": url, "XMP-dc:Source": url, "XMP-dc:Relation": url + "/2"})
        self.assertEqual(files["broken.jpg"]["metadata"], "error")

    @unittest.skipUnless(TOOL and shutil.which("ffmpeg"), "requires ExifTool and FFmpeg")
    def test_real_exiftool_video(self):
        path = self.root / "a.mp4"
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=s=64x48:d=2:r=5", str(path)], check=True)
        self.scan(exiftool=TOOL)
        item = self.files()["a.mp4"]
        self.assertEqual((item["width"], item["height"]), (64, 48))
        self.assertAlmostEqual(item["duration"], 2, delta=0.3)

    def command(self, *arguments):
        return [sys.executable, "-I", "-B", str(SCRIPT), *map(str, arguments)]

    def test_command_line(self):
        self.write("private-name.jpg", b"a")
        options = ("scan", "--root", self.root, "--database", self.db, "--mount", self.mount)
        environment = {**os.environ, "VIDBEE_EXIFTOOL": str(self.fake)}
        done = subprocess.run(self.command(*options), env=environment, capture_output=True, text=True)
        self.assertEqual((done.returncode, done.stderr), (0, ""))
        self.assertNotIn("private-name", done.stdout)
        result = json.loads(done.stdout)
        self.assertEqual(result["scan"]["state"], "complete")
        done = subprocess.run(self.command("report", "--database", self.db), capture_output=True, text=True)
        self.assertEqual((done.returncode, json.loads(done.stdout)["inventory"]), (0, result["inventory"]))
        done = subprocess.run(self.command(*options, "--device-id", "wrong"), capture_output=True, text=True)
        self.assertEqual((done.returncode, list(json.loads(done.stdout))), (2, ["error"]))

    def test_stop_signal_saves_progress(self):
        with (self.root / "large.mp4").open("wb") as stream:
            stream.truncate(64 * 1024 ** 3)
        self.write("a.jpg", b"a")
        process = subprocess.Popen(
            self.command("scan", "--root", self.root, "--database", self.db, "--mount", self.mount),
            env={**os.environ, "VIDBEE_EXIFTOOL": str(self.fake)}, stdout=subprocess.PIPE, text=True)
        self.addCleanup(process.kill)
        # Wait until the scan reads the large file.
        limit = time.monotonic() + 20
        while not any(os.path.basename(os.path.realpath(link)) == "large.mp4"
                      for link in Path(f"/proc/{process.pid}/fd").iterdir()):
            self.assertLess(time.monotonic(), limit)
            time.sleep(0.02)
        process.send_signal(signal.SIGTERM)
        output, _ = process.communicate(timeout=20)
        self.assertEqual(process.returncode, 130)
        self.assertEqual(json.loads(output)["inventory"]["roots"][0]["last_scan"]["state"], "interrupted")
        files = self.files()
        self.assertIsNotNone(files["a.jpg"]["sha256"])
        self.assertIsNone(files["large.mp4"]["sha256"])


if __name__ == "__main__":
    unittest.main()
