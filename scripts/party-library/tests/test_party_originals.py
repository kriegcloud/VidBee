"""Offline party publication checks. No desktop profile or network required."""
import importlib.util
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[3] / "apps/desktop/resources/party-collection/originals.py"
SPEC = importlib.util.spec_from_file_location("originals", SCRIPT)
originals = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(originals)
TOOL = shutil.which("exiftool") or shutil.which("/usr/bin/vendor_perl/exiftool")
SOURCE = "https://onlyfans.com/123/example"


class OriginalTest(unittest.TestCase):
    def setUp(self):
        base = Path(self.enterContext(TemporaryDirectory())).resolve()
        self.db = base / "receipts.sqlite"
        self.root = base / "ORIGINAL"
        self.target = self.root / "OnlyFans/example/photos/123_2.jpg"
        self.target.parent.mkdir(parents=True)
        self.part = Path(str(self.target) + ".part")

    def publish(self, data, source=SOURCE):
        self.part.write_bytes(data)
        return originals.publish(self.root, self.target, source, self.db)

    @unittest.skipUnless(TOOL and shutil.which("magick"), "requires ExifTool and ImageMagick")
    def test_reuse_and_cross_post(self):
        original = self.root / "old.jpg"
        subprocess.run(["magick", "-size", "8x8", "xc:green", str(original)], check=True)
        data = original.read_bytes()
        self.assertEqual(self.publish(data), original)
        self.assertFalse(self.part.exists())
        self.assertFalse(self.target.exists())
        tags = originals.read_tags(TOOL, original)
        self.assertEqual(tags["Source"], SOURCE)
        self.assertEqual(tags["UserComment"], SOURCE)
        second = "https://onlyfans.com/456/example"
        self.assertEqual(self.publish(data, second), original)
        tags = originals.read_tags(TOOL, original)
        self.assertEqual(tags["UserComment"], SOURCE)
        self.assertIn(second, tags["Relation"])
        tagged = original.read_bytes()
        self.assertEqual(self.publish(data, second), original)
        self.assertEqual(original.read_bytes(), tagged)
        original.write_bytes(b"unrelated")
        self.assertEqual(self.publish(data), self.target)
        self.assertEqual(original.read_bytes(), b"unrelated")

    def test_existing_name_and_unrelated_files_are_preserved(self):
        self.target.write_bytes(b"1111")
        outside = self.root.parent / "outside.jpg"
        outside.write_bytes(b"2222")
        (self.root / "alias.jpg").symlink_to(outside)
        with patch.dict(os.environ, VIDBEE_EXIFTOOL="/missing/tool"):
            saved = self.publish(b"2222")
        self.assertNotEqual(saved, self.target)
        self.assertEqual(saved.read_bytes(), b"2222")
        self.assertEqual(self.target.read_bytes(), b"1111")
        self.assertTrue((self.root / "alias.jpg").is_symlink())

    def test_nested_video_is_reused(self):
        video = self.root / "VIDEOS/old.mp4"
        video.parent.mkdir()
        video.write_bytes(b"original")
        self.target = self.target.with_suffix(".mp4")
        self.part = Path(str(self.target) + ".part")
        self.assertEqual(self.publish(b"original"), video)
        self.assertFalse(self.part.exists())

    def test_changed_original_does_not_consume_incoming_file(self):
        old = self.root / "prior.jpg"
        old.write_bytes(b"file")
        with patch.object(originals, "embed", side_effect=lambda *_: old.write_bytes(b"changed")):
            with self.assertRaises(ValueError):
                self.publish(b"file")
        self.assertEqual(self.part.read_bytes(), b"file")


    @unittest.skipUnless(TOOL and shutil.which("magick"), "requires ExifTool and ImageMagick")
    def test_remap_verifies_before_tagging_and_preserves_a_comment(self):
        original = self.root / "old.jpg"
        subprocess.run(["magick", "-size", "8x8", "xc:red", str(original)], check=True)
        subprocess.run([TOOL, "-q", "-overwrite_original", "-EXIF:UserComment=keep", str(original)], check=True)
        raw = original.read_bytes()
        item = {"path": str(original), "sha": "0" * 64, "source": SOURCE}
        self.assertFalse(originals.remap(self.root, [item], self.db))
        self.assertEqual(original.read_bytes(), raw)
        item["sha"] = originals.digest(original)
        self.assertTrue(originals.remap(self.root, [item], self.db))
        tags = originals.read_tags(TOOL, original)
        self.assertEqual(tags["Source"], SOURCE)
        self.assertEqual(tags["UserComment"], "keep")
        self.assertFalse(originals.remap(self.root, [item], self.db))
        self.assertEqual(self.publish(raw), original)
