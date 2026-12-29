import errno
from functools import lru_cache
import importlib.util
import json
import os
from pathlib import Path
import random
import shutil
import signal
import sqlite3
import stat
import struct
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import zlib

SCRIPT = Path(__file__).resolve().parents[3] / "apps/desktop/resources/party-collection/derivatives.py"
SPEC = importlib.util.spec_from_file_location("derivatives", SCRIPT)
derivatives = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(derivatives)
inventory = derivatives.inventory
FFMPEG = shutil.which("ffmpeg")
REAL = derivatives.find_decoders()


class Picture:
    """An invented gray scene. All fixtures are made here."""

    def __init__(self, rows):
        self.rows = rows
        self.width, self.height = len(rows[0]), len(rows)

    @classmethod
    def scene(cls, seed, width=640, height=480):
        choose = random.Random(seed)
        rows = [bytearray(60 + (x * seed + y * 2) // 16 % 90 for x in range(width)) for y in range(height)]
        for _ in range(70):
            x, y = choose.randrange(width), choose.randrange(height)
            w, h = choose.randint(12, 130), choose.randint(12, 130)
            shade, round_ = choose.randrange(256), choose.random() < 0.5
            for row in range(max(0, y - h // 2), min(height, y + h // 2)):
                half = w / 2
                if round_:
                    half *= max(0, 1 - ((row - y) / (h / 2)) ** 2) ** 0.5
                left, right = max(0, int(x - half)), min(width, int(x + half))
                if right > left:
                    rows[row][left:right] = bytes([shade]) * (right - left)
        return cls(rows)

    def crop(self, left, top, width, height):
        return Picture([row[left:left + width] for row in self.rows[top:top + height]])

    def resize(self, width, height):
        gray = derivatives.Gray(self.width, self.height, b"".join(self.rows))
        x, y = self.width / width, self.height / height
        return Picture([bytearray(min(255, round(value / (x * y))) for value in row)
                        for row in gray.grid(0, 0, x, y, width, height)])

    def noise(self, seed):
        """Change every pixel a little, as a new compression does."""
        choose = random.Random(seed)
        return Picture([bytearray(min(255, max(0, value + change % 13 - 6))
                                  for value, change in zip(row, choose.randbytes(self.width))) for row in self.rows])

    def mark(self, left, top):
        rows = [bytearray(row) for row in self.rows]
        for letter in range(6):
            for row in range(top, top + 44):
                start = left + letter * 28
                rows[row][start:start + 14] = (b"\xff" if (row - top) // 11 % 2 else b"\0") * 14
        return Picture(rows)

    def frame(self, border):
        side = b"\xf0" * border
        edge = [bytearray(b"\xf0" * (self.width + 2 * border)) for _ in range(border)]
        return Picture([*edge, *(bytearray(side + row + side) for row in self.rows), *edge])

    def png(self):
        def chunk(kind, data):
            return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
        return (b"\x89PNG\r\n\x1a\n"
                + chunk(b"IHDR", struct.pack(">IIBBBBB", self.width, self.height, 8, 0, 0, 0, 0))
                + chunk(b"IDAT", zlib.compress(b"".join(b"\0" + row for row in self.rows), 1)) + chunk(b"IEND", b""))


def read_png(fd):
    """Decode the PNG files above, so most tests need no image tool."""
    return decode_png(os.pread(fd, os.fstat(fd).st_size, 0))


@lru_cache(maxsize=None)
def decode_png(data):
    try:
        width, height = struct.unpack(">II", data[16:24])
        size = struct.unpack(">I", data[33:37])[0]
        raw = zlib.decompress(data[41:41 + size])
    except (struct.error, zlib.error):
        raise derivatives.Undecodable from None
    picture = Picture([raw[start + 1:start + width + 1] for start in range(0, len(raw), width + 1)])
    scale = derivatives.SIZE / max(width, height)
    small = picture.resize(max(1, round(width * scale)), max(1, round(height * scale)))
    return width, height, small.width, small.height, b"".join(small.rows)


class DerivativesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.scenes = {seed: Picture.scene(seed) for seed in range(1, 5)}

    def setUp(self):
        self.base = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.mount = self.base / "mount"
        self.root = self.mount / "ORIGINAL"
        self.root.mkdir(parents=True)
        self.db = self.base / "inventory.sqlite"
        self.cache = self.base / "derivatives.sqlite"

    def write(self, name, data):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data.png() if isinstance(data, Picture) else data)
        return path

    def scan(self):
        return inventory.scan(self.root, self.db, self.mount, exiftool=str(self.base / "missing"))

    def find(self, decoders=None):
        return derivatives.find(self.db, self.root, self.cache, decoders=decoders or {"test": read_png})

    def found(self, result):
        return {(item["first"]["relative_paths"][0], item["second"]["relative_paths"][0]): item["evidence"]
                for item in result["candidates"]}

    def test_kinds_of_derivatives(self):
        one, two, three, four = self.scenes.values()
        self.write("a.png", one)
        self.write("b-small.png", one.resize(320, 240).noise(1))
        self.write("c.png", two)
        self.write("d-marked.png", two.mark(300, 330).noise(2))
        self.write("e.png", three)
        self.write("f-crop.png", three.crop(120, 60, 420, 330).noise(3))
        self.write("g.png", four)
        self.write("h-framed.png", four.frame(70))
        self.scan()
        result = self.find()
        found = self.found(result)
        self.assertEqual({pair: item["kind"] for pair, item in found.items()}, {
            ("a.png", "b-small.png"): "recompression_or_resize",
            ("c.png", "d-marked.png"): "watermark_or_overlay",
            ("e.png", "f-crop.png"): "crop",
            ("g.png", "h-framed.png"): "crop"})
        self.assertEqual((result["state"], result["counts"]["candidates"]), ("complete", 4))
        self.assertEqual({item["status"] for item in result["candidates"]}, {"needs_review"})
        crop = found["e.png", "f-crop.png"]
        self.assertEqual((crop["contained"], crop["overlay_suspected"]), ("second", False))
        for value, expected in zip(crop["overlap"]["first"], (120 / 640, 60 / 480, 540 / 640, 390 / 480)):
            self.assertAlmostEqual(value, expected, delta=0.02)
        # The original of a framed copy is the smaller picture, so this is a place and not a parent.
        self.assertEqual(found["g.png", "h-framed.png"]["contained"], "first")
        marked = found["c.png", "d-marked.png"]
        self.assertIn("x", "".join(marked["block_map"][5:7]))
        self.assertNotIn("x", "".join(marked["block_map"][:5]))
        first = result["candidates"][0]["first"]
        self.assertEqual((first["width"], first["height"], len(first["sha256"])), (640, 480, 64))

    def test_marked_crop(self):
        picture = self.scenes[1]
        self.write("a.png", picture)
        self.write("b.png", picture.crop(60, 40, 500, 400).mark(200, 250).noise(1))
        self.scan()
        evidence = self.found(self.find())["a.png", "b.png"]
        self.assertEqual((evidence["kind"], evidence["contained"], evidence["overlay_suspected"]), ("crop", "second", True))

    def test_exact_copies_flat_and_unrelated_images(self):
        for seed, picture in self.scenes.items():
            self.write(f"scene-{seed}.png", picture)
        self.write("copy.png", self.scenes[1])
        self.write("copy-small.png", self.scenes[1].resize(400, 300))
        for shade in (0, 128, 255):
            self.write(f"flat-{shade}.png", Picture([bytearray([shade]) * 300] * 200))
        self.write("ramp.png", Picture([bytearray(x * 255 // 300 for x in range(300))] * 200))
        self.scan()
        result = self.find()
        # Equal files are one side of a pair and never a pair of their own.
        self.assertEqual([(item["first"]["relative_paths"], item["second"]["relative_paths"])
                          for item in result["candidates"]], [(["copy-small.png"], ["copy.png", "scene-1.png"])])
        counts = result["counts"]
        self.assertEqual((counts["images"], counts["fingerprinted"], counts["exact_copies"], counts["uninformative"]),
                         (10, 9, 1, 4))

    def test_second_run_reads_no_media(self):
        self.write("a.png", self.scenes[1])
        self.write("b.png", self.scenes[1].noise(1))
        self.scan()
        first = self.find()

        def fail(_):
            raise AssertionError("must not decode again")

        second = self.find({"test": fail})
        self.assertEqual((second["counts"]["reused"], second["counts"]["fingerprinted"]), (2, 0))
        self.assertEqual((second["counts"]["pairs_reused"], second["counts"]["pairs_compared"]), (1, 0))
        self.assertEqual(second["candidates"], first["candidates"])
        # A file that left the inventory leaves the results as well.
        (self.root / "b.png").unlink()
        self.scan()
        self.assertEqual(self.find({"test": fail})["candidates"], [])

    def test_interrupted_run_continues(self):
        for index in range(4):
            self.write(f"{index}.png", self.scenes[1].noise(index))
        self.scan()
        calls = []

        def stop(fd):
            calls.append(fd)
            if len(calls) == 3:
                raise KeyboardInterrupt
            return read_png(fd)

        with self.assertRaises(KeyboardInterrupt):
            self.find({"test": stop})
        verify, compared = derivatives.verify, []

        def stop_later(*images):
            compared.append(1)
            if len(compared) == 3:
                raise KeyboardInterrupt
            return verify(*images)

        with patch.object(derivatives, "verify", stop_later), self.assertRaises(KeyboardInterrupt):
            self.find()
        counts = self.find()["counts"]
        self.assertEqual((counts["reused"], counts["pairs_reused"], counts["pairs_compared"], counts["candidates"]),
                         (4, 2, 4, 6))

    def test_only_stable_files_are_read(self):
        self.write("a.png", self.scenes[1])
        changed = self.write("b.png", self.scenes[1].noise(1))
        gone = self.write("c.png", self.scenes[1].noise(2))
        linked = self.write("d.png", self.scenes[1].noise(3))
        self.write("e.png", self.scenes[1].noise(4))
        self.write("video.mp4", b"video")
        self.scan()
        with sqlite3.connect(self.db) as db:
            db.execute("UPDATE files SET sha256=NULL,error='EIO' WHERE path=?", (b"e.png",))
        db.close()
        changed.write_bytes(self.scenes[2].png())
        gone.unlink()
        linked.rename(self.base / "d.png")
        linked.symlink_to(self.base / "d.png")
        result = self.find()
        self.assertEqual(result["state"], "partial")
        self.assertEqual(result["unavailable"], {"not_hashed": 1, "changed": 3, "no_decoder": 0})
        self.assertEqual((result["counts"]["images"], result["counts"]["fingerprinted"], result["candidates"]), (5, 1, []))

    def test_reassigned_inode_needs_the_same_bytes_even_with_cached_fingerprint(self):
        first = self.write("a.png", self.scenes[1])
        second = self.write("b.png", self.scenes[2])
        self.scan()
        with sqlite3.connect(self.db) as db:
            db.execute("UPDATE files SET ino='0'")
        db.close()
        result = self.find()
        self.assertEqual(result["state"], "complete")
        self.assertEqual(result["counts"]["reverified"], 2)
        self.assertEqual(result["counts"]["fingerprinted"], 2)
        second.write_bytes(bytes(second.stat().st_size))
        # Simulate a replacement with identical size and coarse timestamps.
        with sqlite3.connect(self.db) as db:
            db.execute("UPDATE files SET mtime_ns=?,ctime_ns=? WHERE path=?",
                       (second.stat().st_mtime_ns, second.stat().st_ctime_ns, b"b.png"))
        db.close()
        result = self.find()
        self.assertEqual(result["state"], "partial")
        self.assertEqual(result["counts"]["reverified"], 1)
        self.assertEqual(result["counts"]["reused"], 1)
        self.assertEqual(result["unavailable"]["changed"], 1)
        self.assertTrue(first.exists())

    def test_file_changed_while_decoding(self):
        path = self.write("a.png", self.scenes[1])
        self.scan()

        def change(fd):
            picture = read_png(fd)
            path.write_bytes(b"new")
            return picture

        result = self.find({"test": change})
        self.assertEqual((result["unavailable"]["changed"], result["counts"]["fingerprinted"]), (1, 0))

    def test_errors_and_missing_decoders_are_counted_and_retried(self):
        self.write("a.png", self.scenes[1])
        self.write("broken.png", b"not an image")
        self.scan()

        def unavailable(_):
            raise derivatives.Unavailable

        result = self.find({"test": unavailable})
        self.assertEqual((result["state"], result["unavailable"]["no_decoder"]), ("partial", 2))
        with patch.object(derivatives, "find_decoders", return_value={}):
            result = derivatives.find(self.db, self.root, self.cache)
        self.assertEqual((result["decoders"], result["unavailable"]["no_decoder"]), ([], 2))
        result = self.find({"first": unavailable, "second": read_png})
        self.assertEqual((result["state"], result["errors"]), ("partial", {"read": 0, "decode": 1}))
        self.assertEqual(result["counts"]["fingerprinted"], 1)
        with patch.object(inventory, "open_media", side_effect=OSError(errno.EIO, "read")):
            self.assertEqual(self.find()["errors"], {"read": 1, "decode": 0})

    def test_disconnect(self):
        self.write("a.png", self.scenes[1])
        self.write("b.png", self.scenes[2])
        self.scan()
        with patch.object(inventory, "open_media", side_effect=OSError(errno.ENODEV, "gone")), \
                self.assertRaises(derivatives.Disconnected):
            self.find()

        def unplug(_):
            self.mount.rename(self.base / "away")
            raise derivatives.Undecodable

        with self.assertRaises(derivatives.Disconnected):
            self.find({"test": unplug})
        with self.assertRaises(derivatives.Refused):
            self.find()
        # The empty folder below a lost mount is not the root from the inventory.
        self.root.mkdir(parents=True)
        with self.assertRaises(derivatives.Refused):
            self.find()

    def test_device_id_is_checked(self):
        self.write("a.png", self.scenes[1])
        fd = os.open(self.mount, os.O_RDONLY)
        self.addCleanup(os.close, fd)
        mounts = [{"id": inventory.mount_id(fd), "uuid": "0000-TEST", "fsroot": "/"}]
        with patch.object(inventory, "find_mounts", return_value=mounts):
            inventory.scan(self.root, self.db, self.mount, "0000-TEST", exiftool=str(self.base / "missing"))
            self.assertEqual(self.find()["state"], "complete")
        with patch.object(inventory, "find_mounts", return_value=[]), self.assertRaises(derivatives.Refused):
            self.find()

    def test_cache_place_and_owner(self):
        self.write("a.png", self.scenes[1])
        self.scan()
        (self.base / "alias").symlink_to(self.mount)
        for path in (self.root / "cache", self.mount / "cache", self.base / "alias/cache"):
            with self.assertRaises(derivatives.Refused):
                derivatives.find(self.db, self.root, path)
        self.assertEqual(os.listdir(self.mount), ["ORIGINAL"])
        self.assertEqual(os.listdir(self.root), ["a.png"])
        before = self.db.read_bytes()
        text = self.base / "text"
        text.write_bytes(b"not a database")
        for path in (self.db, text):
            with self.assertRaises(derivatives.Refused):
                derivatives.find(self.db, self.root, path)
        self.assertEqual((self.db.read_bytes(), text.read_bytes()), (before, b"not a database"))
        with inventory.scanner_lock(self.cache), self.assertRaises(derivatives.Refused):
            self.find()
        with self.assertRaises(derivatives.Refused):
            derivatives.find(self.db, self.mount, self.cache)
        self.find()
        self.assertEqual(stat.S_IMODE(self.cache.stat().st_mode), 0o600)

    def test_search_stays_bounded(self):
        for index in range(8):
            self.write(f"{index}.png", self.scenes[1].noise(index))
        self.scan()
        with patch.object(derivatives, "NEIGHBORS", 2):
            counts = self.find()["counts"]
        self.assertEqual((counts["pairs_compared"], counts["limited_searches"]), (1 + 2 * 6, 5))

    def check_decoder(self, name):
        """Compare real files and prove that a decoder leaves the media alone."""
        path = self.write("a.png", self.scenes[1])
        self.write("damaged.png", self.scenes[2].png()[:3000])
        self.write("photo.heic", b"not a picture")
        if FFMPEG:
            for output, options in (("b.jpg", ["-vf", "scale=400:-2", "-q:v", "12"]), ("c.webp", ["-vf", "crop=440:340:90:70"])):
                subprocess.run([FFMPEG, "-v", "error", "-i", str(path), *options, "-frames:v", "1", str(self.root / output)],
                               check=True)
            photo = (self.root / "b.jpg").read_bytes()
            self.write("half.jpg", photo[:len(photo) // 2])
        for item in self.root.iterdir():
            os.utime(item, ns=(1, 1))
        self.scan()
        before = {item.name: item.stat() for item in self.root.iterdir()}
        result = self.find({name: REAL[name]})
        for item in self.root.iterdir():
            self.assertEqual([getattr(before[item.name], key) for key in ("st_atime_ns", "st_mtime_ns", "st_ctime_ns", "st_ino")],
                             [getattr(item.stat(), key) for key in ("st_atime_ns", "st_mtime_ns", "st_ctime_ns", "st_ino")])
        self.assertEqual((result["unavailable"]["no_decoder"], result["errors"]["decode"]), (1, 2 if FFMPEG else 1))
        if FFMPEG:
            kinds = {pair: item["kind"] for pair, item in self.found(result).items()}
            self.assertEqual(kinds, {("a.png", "b.jpg"): "recompression_or_resize", ("a.png", "c.webp"): "crop",
                                     ("b.jpg", "c.webp"): "crop"})

    @unittest.skipUnless("ffmpeg" in REAL, "requires FFmpeg")
    def test_ffmpeg(self):
        self.check_decoder("ffmpeg")

    @unittest.skipUnless("pillow" in REAL, "requires Pillow")
    def test_pillow(self):
        self.check_decoder("pillow")

    @unittest.skipUnless("ffmpeg" in REAL, "requires FFmpeg")
    def test_ffmpeg_does_not_open_other_files(self):
        secret = self.base / "secret.png"
        secret.write_bytes(self.scenes[1].png())
        self.write("list.png", f"#EXTM3U\n#EXTINF:1,\nfile://{secret}\n".encode())
        self.write("concat.png", f"ffconcat version 1.0\nfile '{secret}'\n".encode())
        self.write("vector.png", f'<svg xmlns="http://www.w3.org/2000/svg"><image href="{secret}"/></svg>'.encode())
        self.scan()
        result = self.find({"ffmpeg": REAL["ffmpeg"]})
        self.assertEqual((result["errors"]["decode"], result["counts"]["fingerprinted"]), (3, 0))

    @unittest.skipUnless(REAL, "requires Pillow or FFmpeg")
    def test_command_line(self):
        self.write("a.png", self.scenes[1])
        self.write("b.png", self.scenes[1].noise(1))
        self.scan()
        scripts = self.base / "scripts"
        scripts.mkdir()
        for name in ("derivatives.py", "inventory.py"):
            shutil.copyfile(SCRIPT.with_name(name), scripts / name)

        def run(root, *flags):
            return subprocess.run([sys.executable, "-I", *flags, str(scripts / "derivatives.py"), "--database", str(self.db),
                                   "--root", str(root), "--cache", str(self.cache)], cwd="/", capture_output=True, text=True)

        done = run(self.root, "-B")
        self.assertEqual((done.returncode, done.stderr), (0, ""))
        self.assertEqual(len(json.loads(done.stdout)["candidates"]), 1)
        self.assertEqual(run(self.root).returncode, 0)
        self.assertEqual(sorted(os.listdir(scripts)), ["derivatives.py", "inventory.py"])
        done = run(self.base / "absent", "-B")
        self.assertEqual((done.returncode, list(json.loads(done.stdout))), (2, ["error"]))
        self.write("broken.png", b"broken")
        self.scan()
        self.assertEqual(run(self.root, "-B").returncode, 1)

    def test_exit_codes(self):
        options = ["--database", str(self.db), "--root", str(self.root), "--cache", str(self.cache)]

        def stop(*_):
            os.kill(os.getpid(), signal.SIGTERM)
            signal.pause()

        for effect, code in ((derivatives.Disconnected("gone"), 3), (stop, 130)):
            with patch.object(derivatives, "find", side_effect=effect), patch("builtins.print") as printed:
                self.assertEqual(derivatives.main(options), code)
            self.assertEqual(list(json.loads(printed.call_args.args[0])), ["error"])


if __name__ == "__main__":
    unittest.main()
